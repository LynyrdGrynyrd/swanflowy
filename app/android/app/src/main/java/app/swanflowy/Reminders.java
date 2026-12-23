package app.swanflowy;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.text.format.DateFormat;
import android.util.Log;
import app.swanflowy.Agenda.Item;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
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

    private Reminders() {}

    static SharedPreferences store(Context context) {
        return context.getSharedPreferences("reminders", Context.MODE_PRIVATE);
    }

    static List<Item> parse(JSONArray array) throws JSONException {
        List<Item> items = new ArrayList<>();
        for (int i = 0; i < array.length(); i++) {
            JSONObject o = array.getJSONObject(i);
            items.add(new Item(o.getString("id"), o.getString("at"), o.getString("title")));
        }
        return items;
    }

    static synchronized void update(Context context, List<Item> fresh, boolean keep) {
        save(context, Agenda.update(load(context), fresh, keep, System.currentTimeMillis(), ZoneId.systemDefault()));
        run(context);
    }

    /** Shows what is due and sets the alarm for what comes next. */
    static synchronized void run(Context context) {
        long now = System.currentTimeMillis();
        ZoneId zone = ZoneId.systemDefault();
        List<Item> items = load(context);
        for (Item item : Agenda.due(items, now, zone)) show(context, item, item.time(zone));
        List<Item> later = Agenda.later(items, now, zone);
        if (later.size() != items.size()) save(context, later);

        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent wake = PendingIntent.getBroadcast(
            context, 0, new Intent(context, ReminderReceiver.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Long next = Agenda.next(later, now, zone);
        if (next == null) alarms.cancel(wake);
        else if (isExact(context)) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, wake);
        else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, wake);
    }

    static boolean isExact(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S || context.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }

    private static void show(Context context, Item item, long time) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(
            CHANNEL, context.getString(R.string.reminders), NotificationManager.IMPORTANCE_HIGH
        );
        channel.enableVibration(true);
        manager.createNotificationChannel(channel);

        int number = item.key().hashCode();
        Intent open = new Intent(context, MainActivity.class)
            .putExtra(REVEAL, item.id())
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        manager.notify(
            number,
            new android.app.Notification.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_reminder)
                .setColor(context.getColor(R.color.ic_launcher_background))
                .setContentTitle(item.title())
                .setContentText(DateFormat.getTimeFormat(context).format(new Date(time)))
                .setCategory(android.app.Notification.CATEGORY_REMINDER)
                .setWhen(time)
                .setShowWhen(true)
                .setAutoCancel(true)
                .setContentIntent(
                    PendingIntent.getActivity(context, number, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
                )
                .build()
        );
    }

    private static List<Item> load(Context context) {
        try {
            return parse(new JSONArray(store(context).getString(LIST, "[]")));
        } catch (JSONException e) {
            Log.e("Swanflowy", "Could not read the reminders", e);
            return new ArrayList<>();
        }
    }

    private static void save(Context context, List<Item> items) {
        JSONArray array = new JSONArray();
        try {
            for (Item item : items) array.put(new JSONObject().put("id", item.id()).put("at", item.at()).put("title", item.title()));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        store(context).edit().putString(LIST, array.toString()).commit();
    }
}
