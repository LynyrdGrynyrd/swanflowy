package app.swanflowy;

import java.time.DateTimeException;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Predicate;

/** Decides which reminders to keep, show and wait for. No Android in here, so that it can be tested by itself. */
final class Agenda {

    private static final DateTimeFormatter WALL = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm");
    private static final long WEEK = 7L * 24 * 60 * 60 * 1000;

    private Agenda() {}

    /**
     * @param at wall-clock time, as in "2026-12-25 09:00"
     * @param of the time it has in the outline; a later `at` means that it was snoozed, which only this phone knows, and
     *     a sooner one that it rings earlier as well
     */
    record Item(String id, String at, String title, String of) {
        Item(String id, String at, String title) {
            this(id, at, title, at);
        }

        String key() {
            return id + " " + at;
        }

        /** The bullet and the time that it has there. */
        String origin() {
            return id + " " + of;
        }

        /** Of its notification. The one at its time takes the place of the early one. */
        int number() {
            return numberOf(origin());
        }

        static int numberOf(String origin) {
            return origin.hashCode();
        }

        boolean isEarly() {
            return at.compareTo(of) < 0;
        }

        boolean isSnoozed() {
            return at.compareTo(of) > 0;
        }

        /** The time to show. An early one says when it is for, and not when it rings. */
        Long shown(ZoneId zone) {
            return isEarly() ? new Item(id, of, title).time(zone) : time(zone);
        }

        /** Epoch milliseconds, or null when `at` is not a time. */
        Long time(ZoneId zone) {
            try {
                return LocalDateTime.parse(at.replace(' ', 'T')).atZone(zone).toInstant().toEpochMilli();
            } catch (DateTimeException e) {
                return null;
            }
        }
    }

    /**
     * Replaces the known reminders by a fresh list. A time that has passed is only kept when it was already known and so
     * is still to be shown; a date typed in the past is no reminder, and one that was shown is not shown again.
     *
     * One that was snoozed stays for as long as the bullet still has that time. The early ones are left out: `withEarly`
     * adds them.
     *
     * @param keep which known reminders to keep although they are not in the fresh list
     */
    static List<Item> update(List<Item> known, List<Item> fresh, Predicate<Item> keep, long now, ZoneId zone) {
        Set<String> knownKeys = keys(known);
        List<Item> out = new ArrayList<>();
        for (Item item : fresh) {
            Long time = item.time(zone);
            if (time != null && (time > now || knownKeys.contains(item.key()))) out.add(item);
        }
        Set<String> freshKeys = keys(fresh);
        for (Item item : known) {
            boolean isSnoozed = item.isSnoozed() && freshKeys.contains(item.origin());
            if ((isSnoozed || keep.test(item)) && !item.isEarly() && !freshKeys.contains(item.key())) out.add(item);
        }
        return out;
    }

    /**
     * Adds one that rings some minutes earlier for each that is still to come at its own time. As with the others, when
     * its time has passed, it is only there if it was known and so is still to be shown.
     */
    static List<Item> withEarly(List<Item> items, int minutes, List<Item> known, long now, ZoneId zone) {
        List<Item> out = new ArrayList<>(items);
        if (minutes == 0) return out;
        Set<String> knownKeys = keys(known), taken = keys(items);
        for (Item item : later(items, now, zone)) {
            long time = item.time(zone) - minutes * 60_000L;
            Item early = new Item(item.id(), wall(time, zone), item.title(), item.of());
            if (!item.isSnoozed() && (time > now || knownKeys.contains(early.key())) && !taken.contains(early.key())) out.add(early);
        }
        return out;
    }

    /** "2026-12-25 10:00" for a point in time. */
    static String wall(long time, ZoneId zone) {
        return LocalDateTime.ofInstant(Instant.ofEpochMilli(time), zone).format(WALL);
    }

    /** What has to be shown now, and not an early one when it is time already. After a week it is not worth mentioning any more. */
    static List<Item> due(List<Item> items, long now, ZoneId zone) {
        List<Item> out = new ArrayList<>();
        for (Item item : items) {
            Long time = item.time(zone);
            if (time != null && time <= now && time > now - WEEK && !(item.isEarly() && item.shown(zone) <= now)) out.add(item);
        }
        return out;
    }

    static List<Item> later(List<Item> items, long now, ZoneId zone) {
        List<Item> out = new ArrayList<>();
        for (Item item : items) {
            Long time = item.time(zone);
            if (time != null && time > now) out.add(item);
        }
        return out;
    }

    /** When to wake up next, or null when there is nothing to wait for. */
    static Long next(List<Item> items, long now, ZoneId zone) {
        Long first = null;
        for (Item item : later(items, now, zone)) {
            Long time = item.time(zone);
            if (first == null || time < first) first = time;
        }
        return first;
    }

    private static Set<String> keys(List<Item> items) {
        Set<String> keys = new HashSet<>();
        for (Item item : items) keys.add(item.key());
        return keys;
    }
}
