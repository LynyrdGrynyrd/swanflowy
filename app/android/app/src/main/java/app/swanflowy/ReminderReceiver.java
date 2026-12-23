package app.swanflowy;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Woken by the alarm, and by everything that makes Android forget alarms or that changes when they are due. */
public class ReminderReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        Reminders.run(context);
    }
}
