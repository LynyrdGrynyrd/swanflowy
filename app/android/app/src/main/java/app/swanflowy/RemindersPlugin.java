package app.swanflowy;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONException;

/** The web page's side of the reminders; see app/src/reminders.ts. */
@CapacitorPlugin(
    name = "Reminders",
    permissions = @Permission(alias = RemindersPlugin.NOTIFICATIONS, strings = { Manifest.permission.POST_NOTIFICATIONS })
)
public class RemindersPlugin extends Plugin {

    static final String NOTIFICATIONS = "notifications";

    @Override
    public void load() {
        reveal(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        reveal(intent);
    }

    /** Someone tapped a notification: tell the page which bullet it was about, as soon as the page listens. */
    private void reveal(Intent intent) {
        String id = intent == null ? null : intent.getStringExtra(Reminders.REVEAL);
        if (id == null) return;
        intent.removeExtra(Reminders.REVEAL);
        // Reopening the app from the list of recent apps repeats the intent it was first started with.
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        notifyListeners("opened", new JSObject().put("id", id), true);
    }

    @PluginMethod
    public void schedule(PluginCall call) {
        try {
            JSArray reminders = call.getArray("reminders");
            Reminders.store(getContext()).edit()
                .putBoolean("unsent", Boolean.TRUE.equals(call.getBoolean("unsent", false))).putInt("ahead", call.getInt("ahead", 0)).apply();
            Reminders.handOver(getContext(), Reminders.parse(reminders), Boolean.TRUE.equals(call.getBoolean("behind", false)));
            call.resolve();
        } catch (JSONException e) {
            call.reject("Could not read the reminders", e);
        }
    }

    /** What was marked as done on a notification. The page puts it in the outline; if the server knows already, that changes nothing. */
    @PluginMethod
    public void answered(PluginCall call) {
        call.resolve(new JSObject().put("done", Reminders.answered(getContext())));
    }

    /** These are in the outline now. */
    @PluginMethod
    public void arrived(PluginCall call) {
        Reminders.arrived(getContext(), call.getArray("done"));
        call.resolve();
    }

    @PluginMethod
    public void connect(PluginCall call) {
        String url = call.getString("url", "");
        Reminders.connect(getContext(), url, call.getString("token", ""));
        if (url.isEmpty()) RefreshWorker.stop(getContext());
        else RefreshWorker.start(getContext());
        call.resolve();
    }

    @PluginMethod
    public void permission(PluginCall call) {
        call.resolve(new JSObject().put("state", state()));
    }

    /** Asks for whatever is still missing. */
    @PluginMethod
    public void request(PluginCall call) {
        switch (state()) {
            case "ask" -> requestPermissionForAlias(NOTIFICATIONS, call, "decided");
            case "denied" -> {
                getActivity().startActivity(
                    new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName())
                );
                permission(call);
            }
            case "inexact" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    Uri app = Uri.parse("package:" + getContext().getPackageName());
                    getActivity().startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, app));
                }
                permission(call);
            }
            default -> permission(call);
        }
    }

    @PermissionCallback
    private void decided(PluginCall call) {
        permission(call);
    }

    private String state() {
        Context context = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            PermissionState notifications = getPermissionState(NOTIFICATIONS);
            if (notifications == PermissionState.PROMPT || notifications == PermissionState.PROMPT_WITH_RATIONALE) return "ask";
        }
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return "denied";
        return Reminders.isExact(context) ? "granted" : "inexact";
    }
}
