package app.swanflowy;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

/** Only the two buttons belong on the home screen. Note content stays behind the app's lock. */
public class NoteWidget extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.note_widget);
        views.setOnClickPendingIntent(R.id.add, opening(context, false));
        views.setOnClickPendingIntent(R.id.speak, opening(context, true));
        manager.updateAppWidget(ids, views);
    }

    private static PendingIntent opening(Context context, boolean voice) {
        Intent note = Incoming.add(context, voice).putExtra("as", "note");
        // Android ignores extras when matching pending intents. AddTile and AddWidget use 10–12.
        return PendingIntent.getActivity(context, voice ? 14 : 13, note, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
}
