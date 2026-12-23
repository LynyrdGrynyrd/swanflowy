package app.swanflowy;

import java.time.DateTimeException;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Decides which reminders to keep, show and wait for. No Android in here, so that it can be tested by itself. */
final class Agenda {

    private static final long WEEK = 7L * 24 * 60 * 60 * 1000;

    private Agenda() {}

    /** @param at wall-clock time, as in "2026-12-25 09:00" */
    record Item(String id, String at, String title) {
        String key() {
            return id + " " + at;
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
     * @param keep also keep known reminders that are not in the fresh list
     */
    static List<Item> update(List<Item> known, List<Item> fresh, boolean keep, long now, ZoneId zone) {
        Set<String> knownKeys = keys(known);
        List<Item> out = new ArrayList<>();
        for (Item item : fresh) {
            Long time = item.time(zone);
            if (time != null && (time > now || knownKeys.contains(item.key()))) out.add(item);
        }
        if (keep) {
            Set<String> freshKeys = keys(fresh);
            for (Item item : known) if (!freshKeys.contains(item.key())) out.add(item);
        }
        return out;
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
