package app.swanflowy;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.app.KeyguardManager;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.view.View;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.ServiceWorkerWebSettings;
import android.widget.TextView;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.Implementation;
import org.robolectric.annotation.Implements;
import org.robolectric.shadows.ShadowSystemClock;
import org.robolectric.shadows.ShadowWebView;
import org.xmlpull.v1.XmlPullParser;

/** From a tap on the home screen through MainActivity to the event that phone.ts listens for. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = { 26, 37 }, shadows = WidgetTest.Worker.class)
public class WidgetTest {

    // Capacitor installs a service worker client even on Robolectric's WebView.
    @Implements(ServiceWorkerController.class)
    public static class Worker {
        @Implementation
        protected static ServiceWorkerController getInstance() {
            return new ServiceWorkerController() {
                @Override public void setServiceWorkerClient(ServiceWorkerClient client) {}
                @Override public ServiceWorkerWebSettings getServiceWorkerWebSettings() { return null; }
            };
        }
    }

    private final Application app = RuntimeEnvironment.getApplication();
    private final List<JSObject> received = new ArrayList<>();
    private int prompts;
    private Runnable unlock, cancel;
    private View notes, tasks, today;
    private int opened;
    private ActivityController<MainActivity> screen;

    private View widget(Class<? extends AppWidgetProvider> type, int layout) throws Exception {
        // Discover the widgets as a launcher would, including their initial layouts.
        var packages = app.getPackageManager();
        Intent update = new Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE).setPackage(app.getPackageName());
        var info = packages.queryBroadcastReceivers(update, PackageManager.GET_META_DATA).stream()
            .map(match -> match.activityInfo).filter(receiver -> type.getName().equals(receiver.name)).findFirst().orElseThrow();
        try (var xml = info.loadXmlMetaData(packages, AppWidgetManager.META_DATA_APPWIDGET_PROVIDER)) {
            if (xml.next() == XmlPullParser.START_DOCUMENT) xml.nextTag();
            assertEquals("appwidget-provider", xml.getName());
            assertEquals(layout, xml.getAttributeResourceValue("http://schemas.android.com/apk/res/android", "initialLayout", 0));
        }
        var widgets = shadowOf(AppWidgetManager.getInstance(app));
        return widgets.getViewFor(widgets.createWidget(type, layout));
    }

    @Before
    public void homeScreen() throws Exception {
        notes = widget(NoteWidget.class, R.layout.note_widget);
        tasks = widget(AddWidget.class, R.layout.add_widget);
        today = widget(TodayWidget.class, R.layout.today_widget);
        PackageInfo web = new PackageInfo();
        web.packageName = "org.chromium.webview";
        web.versionName = "144.0";
        ShadowWebView.setCurrentWebViewPackage(web);
    }

    private Intent tap(View widget, int button) {
        assertTrue(widget.findViewById(button).performClick());
        Intent next = shadowOf(app).getNextStartedActivity();
        assertEquals(MainActivity.class.getName(), next.getComponent().getClassName());
        // Android delivers a copy. Robolectric shares the saved intent, which the activity marks as handled.
        return new Intent(next);
    }

    private void start(Intent intent) {
        screen = Robolectric.buildActivity(MainActivity.class, intent).create();
        screen.get().lock().create((title, yes, no) -> {
            prompts++;
            unlock = yes;
            cancel = no;
        });
        screen.start().resume().visible();
        // The first tap can be handled before the page is ready to listen.
        listen("add", received::add);
        listen("today", event -> {
            assertEquals(0, event.length());
            opened++;
        });
    }

    private void listen(String name, Consumer<JSObject> receive) {
        var bridge = screen.get().getBridge();
        var phone = bridge.getPlugin("Phone").getInstance();
        PluginCall listener = new PluginCall(null, "Phone", name, "addListener", new JSObject().put("eventName", name)) {
            @Override public void resolve(JSObject event) {
                receive.accept(event);
            }
        };
        bridge.execute(() -> phone.addListener(listener));
    }

    @After
    public void close() {
        if (screen != null) screen.close();
    }

    private void expectCount(int count) throws InterruptedException {
        // PhonePlugin sends each event on Capacitor's thread.
        CountDownLatch sent = new CountDownLatch(1);
        screen.get().getBridge().execute(sent::countDown);
        assertTrue(sent.await(5, TimeUnit.SECONDS));
        assertEquals(count, received.size());
    }

    private void expect(int count, String as, boolean voice) throws Exception {
        expectCount(count);
        JSObject event = received.get(count - 1);
        assertEquals(as, event.getString("as"));
        assertEquals(voice, event.getBoolean("voice"));
        assertEquals("", event.getString("text"));
        assertEquals(0, event.getJSONArray("files").length());
    }

    @Test
    public void eachButtonReachesThePageOnceEvenOnTheFirstTap() throws Exception {
        start(tap(notes, R.id.add));
        expect(1, "note", false);
        screen.newIntent(tap(tasks, R.id.speak));
        expect(2, "todo", true);
        screen.newIntent(tap(tasks, R.id.add));
        expect(3, "todo", false);
        screen.newIntent(tap(notes, R.id.speak));
        expect(4, "note", true);
    }

    @Test
    public void openTodaySurvivesStartupButDoesNotReplayFromRecents() throws Exception {
        assertEquals("Open Today", today.<TextView>findViewById(R.id.today).getText().toString());
        Intent first = tap(today, R.id.today);
        assertTrue(first.getExtras() == null || first.getExtras().isEmpty());
        start(first);
        assertEquals(Intent.ACTION_MAIN, first.getAction());
        expectCount(0);
        assertEquals(1, opened);
        screen.newIntent(tap(today, R.id.today).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY));
        expectCount(0);
        assertEquals(1, opened);
        screen.newIntent(tap(today, R.id.today));
        expectCount(0);
        assertEquals(2, opened);
    }

    @Test
    public void todayWaitsForUnlockOnFirstTapAndAfterAMinuteAway() throws Exception {
        shadowOf(app.getSystemService(KeyguardManager.class)).setIsDeviceSecure(true);
        app.getSharedPreferences("lock", Context.MODE_PRIVATE).edit().putBoolean("on", true).commit();
        start(tap(today, R.id.today));
        cancel.run();
        screen.pause().stop().restart().start().resume();
        expectCount(0);
        assertEquals(0, opened);
        unlock.run();
        expectCount(0);
        assertEquals(1, opened);

        screen.pause().stop();
        ShadowSystemClock.advanceBy(Duration.ofSeconds(60));
        screen.newIntent(tap(today, R.id.today));
        screen.restart().start().resume();
        expectCount(0);
        assertEquals(1, opened);
        unlock.run();
        expectCount(0);
        assertEquals(2, opened);
    }

    @Test
    public void waitsForUnlockAtStartupAndAfterAMinuteAway() throws Exception {
        shadowOf(app.getSystemService(KeyguardManager.class)).setIsDeviceSecure(true);
        app.getSharedPreferences("lock", Context.MODE_PRIVATE).edit().putBoolean("on", true).commit();
        start(tap(notes, R.id.speak));
        assertEquals(1, prompts);
        cancel.run();
        screen.pause().stop().restart().start().resume();
        expectCount(0);
        assertEquals(2, prompts);
        unlock.run();
        expect(1, "note", true);

        screen.pause().stop();
        ShadowSystemClock.advanceBy(Duration.ofSeconds(59));
        screen.restart().start().resume();
        ShadowSystemClock.advanceBy(Duration.ofSeconds(3));
        screen.newIntent(tap(tasks, R.id.add));
        expect(2, "todo", false);
        assertEquals(2, prompts);

        screen.pause().stop();
        ShadowSystemClock.advanceBy(Duration.ofSeconds(60));
        screen.newIntent(tap(notes, R.id.add));
        screen.restart().start().resume();
        expectCount(2);
        assertEquals(3, prompts);
        unlock.run();
        expect(3, "note", false);
    }
}
