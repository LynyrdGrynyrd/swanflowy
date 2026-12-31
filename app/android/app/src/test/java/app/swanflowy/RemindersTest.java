package app.swanflowy;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.AlarmManager;
import android.app.Application;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Intent;
import androidx.work.ListenableWorker;
import androidx.work.WorkInfo;
import androidx.work.WorkManager;
import androidx.work.testing.TestWorkerBuilder;
import androidx.work.testing.WorkManagerTestInitHelper;
import app.swanflowy.Agenda.Item;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.TimeZone;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

/** The reminders together with Android's own alarms and notifications. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 36)
public class RemindersTest {

    private Application app;
    private NotificationManager notifications;

    @Before
    public void start() {
        app = RuntimeEnvironment.getApplication();
        notifications = app.getSystemService(NotificationManager.class);
        WorkManagerTestInitHelper.initializeTestWorkManager(app);
    }

    @After
    public void close() {
        WorkManagerTestInitHelper.closeWorkDatabase();
    }

    private static String minutesFromNow(int minutes) {
        return LocalDateTime.now().plusMinutes(minutes).format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm"));
    }

    private static Item item(String id, int minutes) {
        return new Item(id, minutesFromNow(minutes), "Title of " + id);
    }

    /** As if the item had been handed over before its time. */
    private void know(Item... items) throws Exception {
        JSONArray array = new JSONArray();
        for (Item i : items) array.put(json(i));
        Reminders.store(app).edit().putString("list", array.toString()).commit();
    }

    private static JSONObject json(Item item) throws Exception {
        return new JSONObject().put("id", item.id()).put("at", item.at()).put("title", item.title()).put("of", item.of());
    }

    private Long alarm() {
        var next = shadowOf(app.getSystemService(AlarmManager.class)).peekNextScheduledAlarm();
        return next == null ? null : next.getTriggerAtMs();
    }

    private List<String> shown() {
        List<String> titles = new ArrayList<>();
        for (Notification n : shadowOf(notifications).getAllNotifications()) titles.add(n.extras.getString(Notification.EXTRA_TITLE));
        return titles;
    }

    @Test
    public void setsOneAlarmForTheFirstReminder() {
        Item soon = item("soon", 10);
        Reminders.handOver(app, List.of(item("later", 60), soon), false);
        assertEquals(soon.time(ZoneId.systemDefault()), alarm());
        assertEquals(1, shadowOf(app.getSystemService(AlarmManager.class)).getScheduledAlarms().size());
        assertEquals(List.of(), shown());
        Reminders.handOver(app, List.of(), false);
        assertNull(alarm());
    }

    @Test
    public void theAlarmShowsWhatIsDueOnceAndSetsTheNext() throws Exception {
        Item now = item("now", -1), later = item("later", 60);
        know(now, later);
        new ReminderReceiver().onReceive(app, new Intent());
        assertEquals(List.of("Title of now"), shown());
        assertEquals(later.time(ZoneId.systemDefault()), alarm());

        notifications.cancelAll();
        Reminders.handOver(app, List.of(now, later), false);
        new ReminderReceiver().onReceive(app, new Intent(Intent.ACTION_BOOT_COMPLETED));
        assertEquals(List.of(), shown());
        assertEquals(later.time(ZoneId.systemDefault()), alarm());
    }

    @Test
    public void tappingOpensTheBullet() throws Exception {
        know(item("one", -1), item("two", -2));
        Reminders.run(app);
        assertEquals(2, shown().size());
        List<String> ids = new ArrayList<>();
        for (Notification n : shadowOf(notifications).getAllNotifications()) {
            Intent open = shadowOf(n.contentIntent).getSavedIntent();
            assertEquals(MainActivity.class.getName(), open.getComponent().getClassName());
            ids.add(open.getStringExtra(Reminders.REVEAL));
        }
        ids.sort(null);
        assertEquals(List.of("one", "two"), ids);
    }

    /** Presses a button on the only notification there is. */
    private void press(String label) {
        for (Notification.Action a : shadowOf(notifications).getAllNotifications().get(0).actions) {
            if (label.equals(a.title.toString())) new ReminderReceiver().onReceive(app, shadowOf(a.actionIntent).getSavedIntent());
        }
        assertEquals(List.of(), shown());
    }

    private int waiting() throws Exception {
        return (int) WorkManager.getInstance(app).getWorkInfosForUniqueWork("answer").get().stream().filter((w) -> w.getState() == WorkInfo.State.ENQUEUED).count();
    }

    @Test
    public void snoozesForAnHourAsOftenAsYouLike() throws Exception {
        Item now = item("tea", -1);
        know(now);
        Reminders.run(app);
        press("In an hour");
        JSONObject later = stored().getJSONObject(0);
        assertEquals(1, stored().length());
        assertEquals(now.at(), later.getString("of"));
        long wait = alarm() - System.currentTimeMillis();
        assertTrue(wait > 58 * 60_000 && wait <= 60 * 60_000);
        assertEquals(0, Reminders.answered(app).length());

        // An hour later.
        know(new Item("tea", item("tea", 0).at(), "Tea", now.at()));
        Reminders.run(app);
        assertEquals(List.of("Tea"), shown());
        press("Done");
        assertEquals(0, stored().length());
        // It is about the time that the bullet has, not about when it was shown.
        assertEquals(now.at(), Reminders.answered(app).getJSONObject(0).getString("at"));
    }

    @Test
    public void snoozingADayLateStillRingsUnlessCompletedOrMoved() throws Exception {
        Item call = item("call", -25 * 60);
        know(call);
        Reminders.run(app);
        press("In an hour");
        Long snooze = alarm();
        assertNotNull(snooze);
        Reminders.handOver(app, List.of(call), false);
        Reminders.fetched(app, List.of(call), false);
        assertEquals(snooze, alarm());
        assertEquals(List.of(), shown());
        Reminders.fetched(app, List.of(), false);
        assertNull(alarm());

        Item later = item("call", 180);
        know(new Item(call.id(), minutesFromNow(60), call.title(), call.at()));
        Reminders.handOver(app, List.of(later), false);
        assertEquals(later.time(ZoneId.systemDefault()), alarm());
        assertEquals(List.of(later.id()), ids());

        // When the alarm and the refresh come together the snooze still rings, just once.
        know(new Item(call.id(), minutesFromNow(-1), call.title(), call.at()));
        Reminders.fetched(app, List.of(call), false);
        assertEquals(List.of(call.title()), shown());
        assertNull(alarm());
        Reminders.handOver(app, List.of(call), false);
        assertEquals(List.of(call.title()), shown());
        Reminders.fetched(app, List.of(), false);
        assertEquals(List.of(), shown());
    }

    @Test
    public void aCompletedReminderDisappearsFromThePhoneButTheOthersStay() throws Exception {
        Item call = item("call", -1), tea = item("tea", -2);
        know(call, tea);
        Reminders.run(app);
        assertEquals(2, shown().size());
        assertEquals(0, stored().length());
        Reminders.fetched(app, List.of(tea), false);
        assertEquals(List.of(tea.title()), shown());
        Reminders.handOver(app, List.of(), false);
        assertEquals(List.of(), shown());
    }

    @Test
    public void aMovedReminderLeavesNoOldNotificationEvenWhenItRangEarly() throws Exception {
        Item tea = ringEarly();
        Item later = item(tea.id(), 180);
        Reminders.handOver(app, List.of(later), false);
        assertEquals(List.of(), shown());
        assertEquals(Long.valueOf(later.time(ZoneId.systemDefault()) - 10 * 60_000), alarm());
    }

    @Test
    public void dismissesAReminderFromBeforeAnUpgradeButNotTheSignInNotice() {
        Reminders.connect(app, "http://127.0.0.1", "old");
        Reminders.signedOut(app, "old");
        Item tea = item("tea", -1);
        notifications.notify(tea.number(), new Notification.Builder(app, "reminders")
            .setSmallIcon(R.drawable.ic_reminder).setContentTitle(tea.title()).setCategory(Notification.CATEGORY_REMINDER).build());
        Reminders.handOver(app, List.of(), true);
        assertEquals(2, shown().size());
        Reminders.handOver(app, List.of(), false);
        assertEquals(List.of("Swanflowy is signed out"), shown());
    }

    @Test
    public void anAppThatIsBehindDoesNotDismissAnUnfamiliarNotification() throws Exception {
        Item tea = item("tea", -1);
        know(tea);
        Reminders.run(app);
        Reminders.handOver(app, List.of(), true);
        assertEquals(List.of(tea.title()), shown());
        Reminders.handOver(app, List.of(tea), false);
        Reminders.handOver(app, List.of(), true);
        assertEquals(List.of(), shown());
    }

    @Test
    public void tellsTheServerWhatWasDone() throws Exception {
        Item water = item("water", -1);
        String next = item("water", 1440).at();
        int[] status = { 200 };
        List<String> asked = new ArrayList<>();
        ServerSocket server = serve(status, "[{\"id\":\"water\",\"at\":\"" + next + "\",\"title\":\"Water\"}]", asked);
        know(water);
        Reminders.run(app);
        press("Done");
        assertEquals("without a server the app has to do it", 0, waiting());

        Reminders.store(app).edit().putString("url", "http://127.0.0.1:1").putString("token", "secret").commit();
        refresh(); // nobody is there
        assertEquals(1, Reminders.answered(app).length());
        Reminders.store(app).edit().putString("url", "http://127.0.0.1:" + server.getLocalPort()).commit();
        try {
            status[0] = 404; // a server from before there were buttons
            refresh();
            assertEquals(1, Reminders.answered(app).length());

            status[0] = 200;
            Reminders.store(app).edit().putBoolean("unsent", true).commit();
            refresh();
            assertEquals("the app may know more about it", 1, Reminders.answered(app).length());
            Reminders.store(app).edit().putBoolean("unsent", false).commit();
            refresh();
            assertEquals(0, Reminders.answered(app).length());
            assertEquals(new Item("water", next, "Water").time(ZoneId.systemDefault()), alarm());
            refresh();
            assertEquals(List.of("POST", "POST", "POST", "GET"), asked.stream().map((a) -> a.split(" ")[0]).toList());
        } finally {
            server.close();
        }

        know(water);
        Reminders.run(app);
        press("Done");
        assertEquals(1, waiting());
        JSONArray sent = Reminders.answered(app);
        know(item("other", -1));
        Reminders.run(app);
        press("Done");
        Reminders.arrived(app, new JSONArray(sent.toString())); // the page got a copy
        assertEquals("other", Reminders.answered(app).getJSONObject(0).getString("id"));
        assertEquals(1, Reminders.answered(app).length());
    }

    @Test
    public void fetchesRemindersOfOtherDevices() throws Exception {
        Item mine = item("mine", 30), theirs = item("theirs", 20);
        int[] status = { 200 };
        List<String> asked = new ArrayList<>();
        ServerSocket server = serve(status, "[{\"id\":\"theirs\",\"at\":\"" + theirs.at() + "\",\"title\":\"Thé 🍵\"}]", asked);
        try {
            know(mine);
            Reminders.store(app).edit().putString("url", "http://127.0.0.1:" + server.getLocalPort())
                .putString("token", "secret").putBoolean("unsent", true).commit();

            status[0] = 401;
            refresh();
            assertEquals(1, stored().length());

            status[0] = 200;
            refresh();
            assertEquals(theirs.time(ZoneId.systemDefault()), alarm());
            assertEquals(2, stored().length()); // mine is not on the server yet
            assertEquals("Thé 🍵", stored().getJSONObject(0).getString("title"));

            Reminders.store(app).edit().putBoolean("unsent", false).commit();
            refresh();
            assertEquals(1, stored().length());
            String request = "GET /api/reminders HTTP/1.1, Authorization: Bearer secret, X-Swanflowy: 1";
            assertEquals(List.of(request, request, request), asked);
        } finally {
            server.close();
        }
        refresh(); // without a server nothing is lost
        assertEquals(1, stored().length());
        assertNotNull(alarm());
    }

    @Test
    public void keepsWhatWasFetchedWhileTheAppIsBehind() throws Exception {
        Item mine = item("mine", 30), theirs = item("theirs", 20);
        String both = "[" + json(mine) + "," + json(theirs) + "]";
        Reminders.handOver(app, List.of(mine), false);
        try (ServerSocket server = serve(new int[] { 200 }, both, new ArrayList<>())) {
            Reminders.store(app).edit().putString("url", "http://127.0.0.1:" + server.getLocalPort()).commit();
            refresh();

            // The app opens without a connection, and only knows its own.
            Reminders.handOver(app, List.of(mine), true);
            assertEquals(List.of("mine", "theirs"), ids());
            assertEquals(theirs.time(ZoneId.systemDefault()), alarm());

            // What is completed in it does not come back, also when the server still has it.
            Reminders.handOver(app, List.of(), true);
            assertEquals(List.of("theirs"), ids());
            refresh();
            Reminders.handOver(app, List.of(), true);
            assertEquals(List.of("theirs"), ids());
        }
        // One that was snoozed is still the same one.
        Item snoozed = new Item("theirs", minutesFromNow(60), "Title of theirs", theirs.at());
        know(snoozed);
        Reminders.handOver(app, List.of(), true);
        assertEquals(List.of("theirs"), ids());

        // As soon as the app has heard from the server, it knows better.
        Reminders.handOver(app, List.of(theirs), false);
        assertEquals(2, stored().length());
        Reminders.handOver(app, List.of(), true);
        assertEquals(List.of(), ids());
        know(theirs);
        Reminders.handOver(app, List.of(mine), false);
        assertEquals(List.of("mine"), ids());
    }

    @Test
    public void whatWasCompletedInTheAppDoesNotComeBackBeforeItIsSent() throws Exception {
        Item mine = item("mine", 30), theirs = item("theirs", 20);
        String both = "[" + json(mine) + "," + json(theirs) + "]";
        Reminders.handOver(app, List.of(mine), false);
        try (ServerSocket server = serve(new int[] { 200 }, both, new ArrayList<>())) {
            Reminders.store(app).edit().putString("url", "http://127.0.0.1:" + server.getLocalPort()).putBoolean("unsent", true).commit();
            Reminders.handOver(app, List.of(), false);
            refresh();
            assertEquals(List.of("theirs"), ids());

            // Undone in the app, it is a reminder like before.
            Reminders.handOver(app, List.of(mine), false);
            refresh();
            assertEquals(List.of("mine", "theirs"), ids());

            // Once everything is sent, the server is right.
            Reminders.handOver(app, List.of(), false);
            Reminders.store(app).edit().putBoolean("unsent", false).commit();
            refresh();
            assertEquals(List.of("mine", "theirs"), ids());
        }
    }

    @Test
    public void whatWasFetchedRingsEarlierAsWell() throws Exception {
        Item theirs = item("theirs", 20);
        long time = theirs.time(ZoneId.systemDefault());
        try (ServerSocket server = serve(new int[] { 200 }, "[" + json(theirs) + "]", new ArrayList<>())) {
            Reminders.store(app).edit().putString("url", "http://127.0.0.1:" + server.getLocalPort()).putInt("ahead", 10).commit();
            refresh();
            assertEquals(Long.valueOf(time - 10 * 60_000), alarm());
            assertEquals(2, stored().length());

            // The app opens without a connection and does not know it.
            Reminders.handOver(app, List.of(), true);
            assertEquals(Long.valueOf(time - 10 * 60_000), alarm());
            assertEquals(List.of("theirs", "theirs"), ids());
            Reminders.store(app).edit().putInt("ahead", 0).commit();
            Reminders.handOver(app, List.of(), true);
            assertEquals(Long.valueOf(time), alarm());
            assertEquals(List.of("theirs"), ids());
        }
    }

    /** Rang early a minute ago, and is for in nine minutes. */
    private Item ringEarly() throws Exception {
        Item tea = item("tea", 9);
        Reminders.store(app).edit().putInt("ahead", 10).commit();
        know(tea, new Item("tea", minutesFromNow(-1), tea.title(), tea.at()));
        Reminders.run(app);
        return tea;
    }

    private List<String> buttons() {
        List<String> labels = new ArrayList<>();
        for (Notification.Action a : shadowOf(notifications).getAllNotifications().get(0).actions) labels.add(a.title.toString());
        return labels;
    }

    @Test
    public void theSecondRingTakesThePlaceOfTheFirst() throws Exception {
        Item tea = ringEarly();
        assertEquals(List.of("Title of tea"), shown());
        Notification first = shadowOf(notifications).getAllNotifications().get(0);
        assertEquals("the time it is for", (long) tea.time(ZoneId.systemDefault()), first.when);
        assertEquals("in an hour is too late", List.of("Done"), buttons());

        // An hour to the east, it is time.
        TimeZone home = TimeZone.getDefault();
        try {
            TimeZone.setDefault(TimeZone.getTimeZone(ZoneOffset.ofTotalSeconds(home.getOffset(System.currentTimeMillis()) / 1000 + 3600)));
            new ReminderReceiver().onReceive(app, new Intent(Intent.ACTION_TIMEZONE_CHANGED));
        } finally {
            TimeZone.setDefault(home);
        }
        assertEquals(List.of("Title of tea"), shown());
        assertEquals(List.of("Done", "In an hour"), buttons());
        assertEquals(0, stored().length());
    }

    @Test
    public void doneOnTheFirstRingStopsTheSecond() throws Exception {
        Item tea = ringEarly();
        press("Done");
        assertNull(alarm());
        assertEquals(tea.at(), Reminders.answered(app).getJSONObject(0).getString("at"));
        // The app opens, and hands over its list before it has heard of that.
        Reminders.handOver(app, List.of(tea, item("other", 30)), false);
        assertEquals(List.of("other", "other"), ids());
        // It was opened again in the app.
        Reminders.arrived(app, Reminders.answered(app));
        Reminders.handOver(app, List.of(tea), false);
        assertEquals(List.of("tea"), ids());
    }

    @Test
    public void saysOnceThatThePhoneWasSignedOut() throws Exception {
        int[] status = { 401 };
        try (ServerSocket server = serve(status, "[]", new ArrayList<>())) {
            String url = "http://127.0.0.1:" + server.getLocalPort();
            Reminders.connect(app, url, "old");
            refresh();
            assertEquals(List.of("Swanflowy is signed out"), shown());
            Notification told = shadowOf(notifications).getAllNotifications().get(0);
            assertEquals("Sign in again to get new reminders", told.extras.getString(Notification.EXTRA_TEXT));
            assertNull(told.actions);
            Intent open = shadowOf(told.contentIntent).getSavedIntent();
            assertEquals(MainActivity.class.getName(), open.getComponent().getClassName());
            assertNull("it is not about a bullet", open.getStringExtra(Reminders.REVEAL));

            notifications.cancelAll();
            refresh();
            assertEquals(List.of(), shown());

            // The next time that it happens is news again. Until somebody signs in, opening the app changes nothing.
            Reminders.connect(app, url, "new");
            refresh();
            Reminders.connect(app, url, "new");
            assertEquals(List.of("Swanflowy is signed out"), shown());
            Reminders.connect(app, url, "newest");
            assertEquals(List.of(), shown());

            // Somebody signed in while the server was asked with the old one.
            Reminders.signedOut(app, "new");
            assertEquals(List.of(), shown());
            status[0] = 500;
            refresh();
            assertEquals(List.of(), shown());
        }
    }

    /** Gives everyone who asks the same answer, until it is closed. */
    private static ServerSocket serve(int[] status, String json, List<String> asked) throws IOException {
        ServerSocket server = new ServerSocket(0, 5, InetAddress.getLoopbackAddress());
        new Thread(() -> {
            try {
                for (;;) answer(server.accept(), status[0], json, asked);
            } catch (IOException e) {
                // closed: the test is over
            }
        }).start();
        return server;
    }

    private static void answer(Socket socket, int status, String json, List<String> asked) throws IOException {
        try (socket) {
            BufferedReader in = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
            List<String> lines = new ArrayList<>();
            for (String line; !(line = in.readLine()).isEmpty(); ) {
                if (line.matches("(GET|POST|Authorization:|X-Swanflowy:) .*")) lines.add(line);
            }
            asked.add(String.join(", ", lines));
            byte[] body = json.getBytes(StandardCharsets.UTF_8);
            String head = "HTTP/1.1 " + status + " x\r\nConnection: close\r\nContent-Length: " + body.length + "\r\n\r\n";
            socket.getOutputStream().write(head.getBytes(StandardCharsets.UTF_8));
            socket.getOutputStream().write(body);
        }
    }

    private JSONArray stored() throws Exception {
        return new JSONArray(Reminders.store(app).getString("list", "[]"));
    }

    private List<String> ids() throws Exception {
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < stored().length(); i++) ids.add(stored().getJSONObject(i).getString("id"));
        return ids;
    }

    private void refresh() {
        var result = TestWorkerBuilder.from(app, RefreshWorker.class, Executors.newSingleThreadExecutor()).build().doWork();
        assertEquals(ListenableWorker.Result.success(), result);
    }
}
