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
     * @param of the time it has in the outline; a later `at` means that it was snoozed, which only this phone knows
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
     * One that was snoozed stays for as long as the bullet still has that time.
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
            boolean isSnoozed = !item.at().equals(item.of()) && freshKeys.contains(item.origin());
            if ((isSnoozed || keep.test(item)) && !freshKeys.contains(item.key())) out.add(item);
        }
        return out;
    }

    /** "2026-12-25 10:00" for a point in time. */
    static String wall(long time, ZoneId zone) {
        return LocalDateTime.ofInstant(Instant.ofEpochMilli(time), zone).format(WALL);
    }

    /** What has to be shown now. After a week it is not worth mentioning any more. */
    static List<Item> due(List<Item> items, long now, ZoneId zone) {
        List<Item> out = new ArrayList<>();
        for (Item item : items) {
            Long time = item.time(zone);
            if (time != null && time <= now && time > now - WEEK) out.add(item);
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
