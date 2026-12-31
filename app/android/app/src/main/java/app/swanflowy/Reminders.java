package app.swanflowy;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.text.format.DateFormat;
import android.util.Log;
import app.swanflowy.Agenda.Item;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Predicate;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Keeps the reminders on the phone and shows them on time, also when the app is closed. There is one alarm, for the
 * first reminder; when it goes off, the next one is set.
 */
final class Reminders {

    static final String REVEAL = "app.swanflowy.REVEAL";
    private static final String CHANNEL = "reminders";
    private static final String LIST = "list";
    /** What the app last handed over. A closed phone can have newer times than that. */
    private static final String HANDED = "handed";
    /** Unsent changes to a reminder, including its old time if moved or removed. */
    private static final String PENDING = "pending";
    /** Only an in-flight request can be out of date. No need to keep this across restarts. */
    private static long revision;
    /** The buttons on a notification. */
    static final String DONE = "app.swanflowy.DONE";
    static final String SNOOZE = "app.swanflowy.SNOOZE";
    private static final long HOUR = 60 * 60 * 1000;
    private static final String ANSWERED = "answered";
    /** The token that the server did not accept, once that was said. Also the name of the notification that says so. */
    private static final String REFUSED = "refused";

    private Reminders() {}

    static SharedPreferences store(Context context) {
        return context.getSharedPreferences("reminders", Context.MODE_PRIVATE);
    }

    static List<Item> parse(JSONArray array) throws JSONException {
        List<Item> items = new ArrayList<>();
        for (int i = 0; i < array.length(); i++) {
            JSONObject o = array.getJSONObject(i);
            items.add(new Item(o.getString("id"), o.getString("at"), o.getString("title"), o.optString("of", o.getString("at"))));
        }
        return items;
    }

    /**
     * The app's own list. When the app is `behind` the server, what it never handed over can only have been fetched, and
     * stays. What it handed over and has no more was completed or moved in it, and goes.
     */
    static synchronized void handOver(Context context, List<Item> fresh, boolean behind, boolean unsent, int ahead, Set<String> pending) {
        SharedPreferences store = store(context);
        Set<String> previous = store.getStringSet(HANDED, Set.of());
        Set<String> handed = new HashSet<>();
        // Only a page without per-reminder changes needs the full history to recognize removals.
        if (pending == null && (behind || unsent)) handed.addAll(previous);
        for (Item item : fresh) handed.add(item.origin());
        Set<String> mayRemove = behind ? previous : null;
        if (behind && pending != null) {
            mayRemove = new HashSet<>(previous);
            mayRemove.addAll(pending);
            // The server may already have removed an alarm the offline page still sees. An offline
            // change or Undo takes precedence, and past times can still belong to a notification.
            Set<String> gone = new HashSet<>(previous);
            gone.removeAll(pending);
            gone.removeAll(store.getStringSet(PENDING, Set.of()));
            for (Item item : load(context)) gone.remove(item.origin());
            String now = Agenda.wall(System.currentTimeMillis(), ZoneId.systemDefault());
            fresh = new ArrayList<>(fresh);
            fresh.removeIf((item) -> item.at().compareTo(now) > 0 && gone.contains(item.origin()));
        }
        // Keep the alarms and the changes that protect them together, even on a restart.
        SharedPreferences.Editor changes = store.edit().putStringSet(HANDED, handed)
            .putBoolean("unsent", unsent).putInt("ahead", ahead).putStringSet(PENDING, pending);
        update(context, fresh, mayRemove, Set.of(), changes, ahead);
    }

    record Request(long revision, String url, String token, JSONArray done) {}

    static synchronized Request request(Context context) {
        SharedPreferences store = store(context);
        return new Request(revision, store.getString("url", ""), store.getString("token", ""), answered(context));
    }

    /** A newer handover or refresh wins over a slow reply, including which Done actions it can acknowledge. */
    static synchronized void fetched(Context context, List<Item> fresh, Request request) {
        if (request.revision() != revision) return;
        SharedPreferences store = store(context);
        boolean unsent = store.getBoolean("unsent", false);
        // The app still needs to see Done for a bullet the server might not know yet.
        if (!unsent && request.done().length() > 0) arrived(context, request.done());
        Set<String> pending = unsent ? store.getStringSet(PENDING, null) : Set.of();
        fresh = new ArrayList<>(fresh);
        if (pending == null) {
            // Upgraded with unsent edits. Until the page next opens, protect the old list as before.
            Set<String> gone = new HashSet<>(store.getStringSet(HANDED, Set.of()));
            for (Item item : load(context)) gone.remove(item.origin());
            fresh.removeIf((item) -> gone.contains(item.origin()));
            update(context, fresh, Set.of(), Set.of(), store.edit(), store.getInt("ahead", 0));
            return;
        }
        // For pending times, what the phone has (or removed) is more recent.
        fresh.removeIf((item) -> pending.contains(item.origin()));
        update(context, fresh, null, pending, store.edit(), store.getInt("ahead", 0));
    }

    /** @param mayRemove which missing origins this list can rule out. A complete list (null) can rule out any. */
    private static void update(Context context, List<Item> fresh, Set<String> mayRemove, Set<String> protectedOrigins,
                               SharedPreferences.Editor changes, int ahead) {
        revision++;
        long now = System.currentTimeMillis();
        ZoneId zone = ZoneId.systemDefault();
        List<Item> known = load(context);
        Predicate<Item> keep = (item) -> protectedOrigins.contains(item.origin()) || (mayRemove != null && !mayRemove.contains(item.origin()));
        List<Item> items = Agenda.withEarly(Agenda.update(known, fresh, keep, now, zone), ahead, known, now, zone);
        // Marked as done when it rang early, it may still be on a list that did not hear of that.
        JSONArray answered = answered(context);
        for (int i = 0; i < answered.length(); i++) {
            JSONObject done = answered.optJSONObject(i);
            items.removeIf((item) -> item.origin().equals(done.optString("id") + " " + done.optString("at")));
        }
        save(changes, items);
        dismissMissing(context, fresh, mayRemove, protectedOrigins);
        run(context);
    }

    /** Once a reminder has rung it is no longer in the alarm list, but it can still be on the screen. */
    private static void dismissMissing(Context context, List<Item> fresh, Set<String> mayRemove, Set<String> protectedOrigins) {
        if (mayRemove != null && mayRemove.isEmpty()) return;
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        var active = notifications.getActiveNotifications();
        if (active.length == 0) return;
        Set<Integer> current = new HashSet<>(), removable = new HashSet<>();
        for (Item item : fresh) current.add(item.number());
        for (String origin : protectedOrigins) current.add(Item.numberOf(origin));
        if (mayRemove != null) {
            for (String origin : mayRemove) removable.add(Item.numberOf(origin));
        }
        for (var shown : active) {
            var notification = shown.getNotification();
            if (shown.getTag() != null || !CHANNEL.equals(notification.getChannelId())) continue;
            if (!android.app.Notification.CATEGORY_REMINDER.equals(notification.category)) continue;
            int number = shown.getId();
            if (!current.contains(number) && (mayRemove == null || removable.contains(number))) notifications.cancel(number);
        }
    }

    /** Shows what is due and sets the alarm for what comes next. */
    static synchronized void run(Context context) {
        long now = System.currentTimeMillis();
        ZoneId zone = ZoneId.systemDefault();
        List<Item> items = load(context);
        for (Item item : Agenda.due(items, now, zone)) show(context, item, item.shown(zone));
        List<Item> later = Agenda.later(items, now, zone);
        if (later.size() != items.size()) save(store(context).edit(), later);

        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent wake = PendingIntent.getBroadcast(
            context, 0, new Intent(context, ReminderReceiver.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Long next = Agenda.next(later, now, zone);
        if (next == null) alarms.cancel(wake);
        else if (isExact(context)) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, wake);
        else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, wake);
    }

    /** One of the buttons was pressed. */
    static synchronized void press(Context context, Intent intent) {
        Item item = new Item(intent.getStringExtra("id"), intent.getStringExtra("at"), intent.getStringExtra("title"), intent.getStringExtra("of"));
        context.getSystemService(NotificationManager.class).cancel(item.number());
        long now = System.currentTimeMillis();
        List<Item> items = load(context);
        items.removeIf((other) -> other.origin().equals(item.origin()));
        if (SNOOZE.equals(intent.getAction())) items.add(new Item(item.id(), Agenda.wall(now + HOUR, ZoneId.systemDefault()), item.title(), item.of()));
        save(store(context).edit(), items);
        run(context);
        if (!DONE.equals(intent.getAction())) return;
        try {
            JSONArray answered = answered(context);
            answered.put(
                new JSONObject().put("id", item.id()).put("at", item.of()).put("time", now).put("now", Agenda.wall(now, ZoneId.systemDefault()))
            );
            store(context).edit().putString(ANSWERED, answered.toString()).commit();
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        RefreshWorker.soon(context);
    }

    /** What was marked as done here and is not in the outline yet, as far as this side knows. */
    static synchronized JSONArray answered(Context context) {
        try {
            return new JSONArray(store(context).getString(ANSWERED, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    /** These have arrived. Others may have been added meanwhile. */
    static synchronized void arrived(Context context, JSONArray done) {
        Set<String> gone = new HashSet<>();
        for (int i = 0; i < done.length(); i++) gone.add(done.opt(i).toString());
        JSONArray left = new JSONArray(), answered = answered(context);
        for (int i = 0; i < answered.length(); i++) if (!gone.contains(answered.opt(i).toString())) left.put(answered.opt(i));
        store(context).edit().putString(ANSWERED, left.toString()).commit();
    }

    /** Where to ask for new reminders. With another token, that the phone was signed out is old news. */
    static synchronized void connect(Context context, String url, String token) {
        SharedPreferences store = store(context);
        if (!url.equals(store.getString("url", "")) || !token.equals(store.getString("token", ""))) revision++;
        if (!token.equals(store.getString("token", ""))) context.getSystemService(NotificationManager.class).cancel(REFUSED, 0);
        store.edit().putString("url", url).putString("token", token).apply();
    }

    /** Says so once, unless somebody signed in again while the server was asked. */
    static synchronized void signedOut(Context context, String token) {
        SharedPreferences store = store(context);
        if (!token.equals(store.getString("token", "")) || token.equals(store.getString(REFUSED, null))) return;
        store.edit().putString(REFUSED, token).commit();
        context.getSystemService(NotificationManager.class).notify(
            REFUSED, 0, notification(context, 0, new Intent(context, MainActivity.class), context.getString(R.string.signed_out), context.getString(R.string.sign_in)).build()
        );
    }

    static boolean isExact(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S || context.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }

    private static void show(Context context, Item item, long time) {
        int number = item.number();
        Intent open = new Intent(context, MainActivity.class).putExtra(REVEAL, item.id());
        android.app.Notification.Builder notification = notification(context, number, open, item.title(), DateFormat.getTimeFormat(context).format(new Date(time)))
            .setCategory(android.app.Notification.CATEGORY_REMINDER)
            .setWhen(time)
            .setShowWhen(true)
            .addAction(button(context, item, DONE, R.string.done));
        // For an early one, in an hour may be too late.
        if (!item.isEarly()) notification.addAction(button(context, item, SNOOZE, R.string.snooze));
        context.getSystemService(NotificationManager.class).notify(number, notification.build());
    }

    /** What all notifications have in common. A tap opens the app. */
    private static android.app.Notification.Builder notification(Context context, int number, Intent open, String title, String text) {
        NotificationChannel channel = new NotificationChannel(
            CHANNEL, context.getString(R.string.reminders), NotificationManager.IMPORTANCE_HIGH
        );
        channel.enableVibration(true);
        context.getSystemService(NotificationManager.class).createNotificationChannel(channel);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return new android.app.Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_reminder)
            .setColor(context.getColor(R.color.accent))
            .setContentTitle(title)
            .setContentText(text)
            .setAutoCancel(true)
            .setContentIntent(
                PendingIntent.getActivity(context, number, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
            );
    }

    private static android.app.Notification.Action button(Context context, Item item, String action, int label) {
        Intent press = new Intent(context, ReminderReceiver.class)
            .setAction(action)
            .putExtra("id", item.id()).putExtra("at", item.at()).putExtra("title", item.title()).putExtra("of", item.of());
        PendingIntent intent = PendingIntent.getBroadcast(
            context, item.number(), press, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        return new android.app.Notification.Action.Builder(Icon.createWithResource(context, R.drawable.ic_reminder), context.getString(label), intent).build();
    }

    private static List<Item> load(Context context) {
        try {
            return parse(new JSONArray(store(context).getString(LIST, "[]")));
        } catch (JSONException e) {
            Log.e("Swanflowy", "Could not read the reminders", e);
            return new ArrayList<>();
        }
    }

    private static void save(SharedPreferences.Editor changes, List<Item> items) {
        JSONArray array = new JSONArray();
        try {
            for (Item item : items) {
                array.put(new JSONObject().put("id", item.id()).put("at", item.at()).put("title", item.title()).put("of", item.of()));
            }
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        changes.putString(LIST, array.toString()).commit();
    }
}
