package app.swanflowy;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import app.swanflowy.Agenda.Item;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.function.Predicate;
import org.junit.Test;

public class AgendaTest {

    private static final ZoneId ZONE = ZoneId.of("Europe/Amsterdam");
    private static final Predicate<Item> NOTHING = (item) -> false, ALL = (item) -> true;
    private final Item call = new Item("a", "2026-12-25 09:00", "Call");
    private final Item tea = new Item("b", "2026-12-25 16:30", "Tea");

    private static long at(String time) {
        return LocalDateTime.parse(time).atZone(ZONE).toInstant().toEpochMilli();
    }

    @Test
    public void waitsForTheFirstOne() {
        assertEquals(Long.valueOf(at("2026-12-25T09:00")), Agenda.next(List.of(tea, call), at("2026-12-25T08:00"), ZONE));
        assertEquals(Long.valueOf(at("2026-12-25T16:30")), Agenda.next(List.of(tea, call), at("2026-12-25T09:00"), ZONE));
        assertNull(Agenda.next(List.of(tea, call), at("2026-12-26T09:00"), ZONE));
    }

    @Test
    public void showsEachReminderOnce() {
        long now = at("2026-12-25T09:02");
        List<Item> known = Agenda.update(List.of(), List.of(call, tea), NOTHING, at("2026-12-24T12:00"), ZONE);
        // The page sends its list between the time and the (late) alarm: still to be shown.
        known = Agenda.update(known, List.of(call, tea), NOTHING, now, ZONE);
        assertEquals(List.of(call), Agenda.due(known, now, ZONE));
        known = Agenda.later(known, now, ZONE);
        known = Agenda.update(known, List.of(call, tea), NOTHING, now, ZONE);
        assertEquals(List.of(), Agenda.due(known, now, ZONE));
        assertEquals(List.of(tea), known);
    }

    @Test
    public void ignoresWhatWasAlreadyInThePastWhenItWasWritten() {
        assertEquals(List.of(tea), Agenda.update(List.of(), List.of(call, tea), NOTHING, at("2026-12-25T10:00"), ZONE));
    }

    @Test
    public void forgetsWhatWasCompletedUnlessTheServerDoesNotKnowIt() {
        long now = at("2026-12-24T12:00");
        assertEquals(List.of(tea), Agenda.update(List.of(call, tea), List.of(tea), NOTHING, now, ZONE));
        assertEquals(List.of(tea, call), Agenda.update(List.of(call, tea), List.of(tea), ALL, now, ZONE));
    }

    @Test
    public void keepsWhatWasSnoozedUntilTheBulletHasAnotherTime() {
        long now = at("2026-12-25T09:05");
        Item snoozed = new Item("a", Agenda.wall(at("2026-12-25T10:05"), ZONE), "Call", call.at());
        assertEquals("2026-12-25 10:05", snoozed.at());
        List<Item> known = List.of(tea, snoozed);
        // The time that has passed is still in the outline. It is not shown again itself.
        assertEquals(List.of(tea, snoozed), Agenda.update(known, List.of(call, tea), NOTHING, now, ZONE));
        assertEquals(List.of(snoozed), Agenda.due(Agenda.update(known, List.of(call, tea), NOTHING, now, ZONE), at("2026-12-25T10:05"), ZONE));
        assertEquals(List.of(tea), Agenda.update(known, List.of(tea), NOTHING, now, ZONE));
        assertEquals(List.of(tea, snoozed), Agenda.update(known, List.of(tea), ALL, now, ZONE));
    }

    /** What becomes of the known ones with a fresh list, on a phone that also reminds some minutes earlier. */
    private static List<Item> update(List<Item> known, List<Item> fresh, Predicate<Item> keep, int minutes, String now) {
        return Agenda.withEarly(Agenda.update(known, fresh, keep, at(now), ZONE), minutes, known, at(now), ZONE);
    }

    private static Item ringsAt(Item item, String at) {
        return new Item(item.id(), at, item.title(), item.of());
    }

    @Test
    public void ringsSomeMinutesEarlierAsWell() {
        Item early = ringsAt(call, "2026-12-25 08:50");
        List<Item> known = update(List.of(), List.of(call), NOTHING, 10, "2026-12-25T08:00");
        assertEquals(List.of(call, early), known);
        assertEquals(Long.valueOf(at("2026-12-25T08:50")), Agenda.next(known, at("2026-12-25T08:00"), ZONE));

        // A new list between the time and the (late) alarm: still to be shown. Then not again.
        known = update(known, List.of(call), NOTHING, 10, "2026-12-25T08:51");
        assertEquals(List.of(early), Agenda.due(known, at("2026-12-25T08:51"), ZONE));
        known = Agenda.later(known, at("2026-12-25T08:51"), ZONE);
        known = update(known, List.of(call), NOTHING, 10, "2026-12-25T08:52");
        assertEquals(List.of(call), known);
        assertEquals(List.of(call), Agenda.due(known, at("2026-12-25T09:00"), ZONE));

        // The day before, when it is just after midnight.
        Item late = new Item("n", "2026-12-26 00:05", "Night");
        assertEquals(List.of(late, ringsAt(late, "2026-12-25 23:05")), update(List.of(), List.of(late), NOTHING, 60, "2026-12-25T08:00"));
    }

    @Test
    public void ringsOnlyAtItsTimeWhenItIsTooLateForEarlier() {
        assertEquals(List.of(call), update(List.of(), List.of(call), NOTHING, 10, "2026-12-25T08:55"));
        // The phone was off at both times.
        List<Item> known = update(List.of(), List.of(call), NOTHING, 10, "2026-12-25T08:00");
        assertEquals(List.of(call), Agenda.due(known, at("2026-12-25T09:30"), ZONE));
        // Another date of the same bullet is at that very minute.
        Item sooner = new Item("a", "2026-12-25 08:50", "Call");
        assertEquals(List.of(call, sooner, ringsAt(sooner, "2026-12-25 08:40")), update(List.of(), List.of(call, sooner), NOTHING, 10, "2026-12-25T08:00"));
    }

    @Test
    public void anotherChoiceTakesTheEarlyOnesAway() {
        List<Item> known = update(List.of(), List.of(call), NOTHING, 10, "2026-12-25T08:00");
        assertEquals(List.of(call), update(known, List.of(call), NOTHING, 0, "2026-12-25T08:01"));
        List<Item> other = List.of(call, ringsAt(call, "2026-12-25 08:30"));
        assertEquals(other, update(known, List.of(call), NOTHING, 30, "2026-12-25T08:01"));
        // Also for what only the closed app has fetched.
        assertEquals(List.of(call), update(known, List.of(), ALL, 0, "2026-12-25T08:01"));
        assertEquals(other, update(known, List.of(), ALL, 30, "2026-12-25T08:01"));
        // Completed or moved, both are gone.
        assertEquals(List.of(), update(known, List.of(), NOTHING, 10, "2026-12-25T08:01"));
    }

    @Test
    public void whatWasSnoozedStaysAndDoesNotRingEarlier() {
        Item snoozed = ringsAt(call, "2026-12-25 10:05");
        assertEquals(List.of(snoozed), update(List.of(snoozed), List.of(call), NOTHING, 10, "2026-12-25T09:05"));
    }

    @Test
    public void showsWhatWasMissedWhileThePhoneWasOff() {
        assertEquals(List.of(call, tea), Agenda.due(List.of(call, tea), at("2026-12-27T10:00"), ZONE));
        assertEquals(List.of(), Agenda.due(List.of(call, tea), at("2027-02-01T10:00"), ZONE));
    }

    @Test
    public void survivesNonsenseAndTheNightTheClockChanges() {
        assertEquals(List.of(), Agenda.update(List.of(), List.of(new Item("c", "2026-13-45 99:99", "?")), NOTHING, 0, ZONE));
        // 02:30 does not exist on this night; it becomes 03:30.
        assertEquals(Long.valueOf(at("2027-03-28T03:30")), new Item("d", "2027-03-28 02:30", "x").time(ZONE));
    }
}
