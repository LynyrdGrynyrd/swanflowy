package app.swanflowy;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * While the app is closed: tells the server what was marked as done on a notification, and asks it for reminders that
 * were added on other devices.
 */
public class RefreshWorker extends Worker {

    private static final String NAME = "refresh";
    private static final Constraints ONLINE = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();

    public RefreshWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    static void start(Context context) {
        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(RefreshWorker.class, 15, TimeUnit.MINUTES)
            .setConstraints(ONLINE)
            .build();
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.UPDATE, request);
    }

    /** Right away, or as soon as there is a connection. If the server does not answer then, the next regular turn tries again. */
    static void soon(Context context) {
        if (Reminders.store(context).getString("url", "").isEmpty()) return;
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(RefreshWorker.class).setConstraints(ONLINE).build();
        WorkManager.getInstance(context).enqueueUniqueWork("answer", ExistingWorkPolicy.APPEND_OR_REPLACE, request);
    }

    static void stop(Context context) {
        WorkManager.getInstance(context).cancelUniqueWork(NAME);
    }

    @NonNull
    @Override
    public Result doWork() {
        SharedPreferences store = Reminders.store(getApplicationContext());
        String url = store.getString("url", "");
        if (url.isEmpty()) return Result.success();
        try {
            JSONArray done = Reminders.answered(getApplicationContext());
            JSONArray answer = fetch(url + "/api/reminders", store.getString("token", ""), done);
            if (answer == null) return Result.success();
            // Edits that the server does not have yet may include reminders; keep those too. What was done may be about
            // such a bullet, so the app has to look at it as well.
            boolean unsent = store.getBoolean("unsent", false);
            if (!unsent) Reminders.arrived(getApplicationContext(), done);
            Reminders.update(getApplicationContext(), Reminders.parse(answer), (item) -> unsent);
        } catch (IOException | JSONException e) {
            Log.i("Swanflowy", "The server could not be reached for reminders: " + e.getMessage());
        }
        return Result.success(); // there is always a next time
    }

    private JSONArray fetch(String address, String token, JSONArray done) throws IOException, JSONException {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        try {
            connection.setConnectTimeout(20_000);
            connection.setReadTimeout(20_000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.setRequestProperty("X-Swanflowy", "1");
            if (done.length() > 0) {
                connection.setDoOutput(true); // makes it a POST
                connection.setRequestProperty("Content-Type", "application/json");
                byte[] body = new JSONObject().put("done", done).toString().getBytes(StandardCharsets.UTF_8);
                connection.getOutputStream().write(body);
            }
            int status = connection.getResponseCode();
            if (status == 401) Reminders.signedOut(getApplicationContext(), token);
            if (status != 200) return null;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = connection.getInputStream()) {
                byte[] buffer = new byte[8192];
                for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
            }
            return new JSONArray(new String(out.toByteArray(), StandardCharsets.UTF_8));
        } finally {
            connection.disconnect();
        }
    }
}
