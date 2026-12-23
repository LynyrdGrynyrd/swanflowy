package app.swanflowy;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Woken by the alarm, by everything that makes Android forget alarms or that changes when they are due, and by the buttons on a reminder. */
public class ReminderReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (Reminders.DONE.equals(action) || Reminders.SNOOZE.equals(action)) Reminders.press(context, intent);
        else Reminders.run(context);
    }
}
