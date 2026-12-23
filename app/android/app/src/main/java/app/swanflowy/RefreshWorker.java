package app.swanflowy;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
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

/** Now and then asks the server for reminders that were added on other devices while the app is closed. */
public class RefreshWorker extends Worker {

    private static final String NAME = "refresh";

    public RefreshWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    static void start(Context context) {
        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(RefreshWorker.class, 15, TimeUnit.MINUTES)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build();
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.UPDATE, request);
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
            JSONArray answer = fetch(url + "/api/reminders", store.getString("token", ""));
            // Edits that the server does not have yet may include reminders; keep those too.
            if (answer != null) Reminders.update(getApplicationContext(), Reminders.parse(answer), store.getBoolean("unsent", false));
        } catch (IOException | JSONException e) {
            Log.i("Swanflowy", "The server could not be reached for reminders: " + e.getMessage());
        }
        return Result.success(); // there is always a next time
    }

    private static JSONArray fetch(String address, String token) throws IOException, JSONException {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        try {
            connection.setConnectTimeout(20_000);
            connection.setReadTimeout(20_000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.setRequestProperty("X-Swanflowy", "1");
            if (connection.getResponseCode() != 200) return null;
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
