package app.swanflowy;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.widget.RemoteViews;

/** A bar for the home screen: write or say something without opening the outline first. */
public class AddWidget extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.add_widget);
        views.setOnClickPendingIntent(R.id.add, opening(context, 11, false));
        views.setOnClickPendingIntent(R.id.speak, opening(context, 12, true));
        manager.updateAppWidget(ids, views);
    }

    private static PendingIntent opening(Context context, int code, boolean voice) {
        return PendingIntent.getActivity(context, code, Incoming.add(context, "todo", voice), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
}
