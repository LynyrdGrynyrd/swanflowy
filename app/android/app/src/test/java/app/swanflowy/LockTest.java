package app.swanflowy;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.KeyguardManager;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import androidx.fragment.app.FragmentActivity;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowSystemClock;

@RunWith(RobolectricTestRunner.class)
public class LockTest {

    /** Like MainActivity, with a page that is not a web page. */
    public static class Screen extends FragmentActivity {

        final List<Runnable[]> asked = new ArrayList<>();
        Lock lock;

        @Override
        protected void onCreate(Bundle state) {
            lock = new Lock(this);
            super.onCreate(state);
            setContentView(new FrameLayout(this));
            lock.create((title, yes, no) -> asked.add(new Runnable[] { yes, no }));
        }

        @Override
        protected void onStart() {
            super.onStart();
            lock.onStart();
        }

        @Override
        protected void onResume() {
            super.onResume();
            lock.onResume();
        }

        @Override
        protected void onStop() {
            lock.onStop();
            super.onStop();
        }

        void answer(boolean isOwner) {
            asked.get(asked.size() - 1)[isOwner ? 0 : 1].run();
        }

        ViewGroup all() {
            return findViewById(android.R.id.content);
        }

        boolean isCovered() {
            boolean isHidden = all().getChildAt(0).getVisibility() == View.INVISIBLE;
            assertEquals(isHidden ? 2 : 1, all().getChildCount());
            return isHidden;
        }
    }

    @Before
    public void phoneHasCode() {
        secure(true);
    }

    private static void secure(boolean is) {
        shadowOf(RuntimeEnvironment.getApplication().getSystemService(KeyguardManager.class)).setIsDeviceSecure(is);
    }

    private static ActivityController<Screen> start() {
        return Robolectric.buildActivity(Screen.class).setup();
    }

    private static void turnOn() {
        Screen screen = start().get();
        screen.lock.set(true, () -> {});
        screen.answer(true);
        assertTrue(screen.lock.isOn());
    }

    private static void away(ActivityController<Screen> app, int seconds) {
        app.pause().stop();
        ShadowSystemClock.advanceBy(Duration.ofSeconds(seconds));
        app.restart().start().resume();
    }

    @Test
    @Config(sdk = 26)
    public void canPrepareTheAndroidPromptOnTheOldestSupportedPhone() {
        // MainActivity prepares the prompt on every launch, even with the lock off.
        Screen screen = Robolectric.buildActivity(Screen.class).create().get();
        assertNotNull(Lock.byAndroid(screen));
    }

    @Test
    public void isOffUntilTheOwnerTurnsItOn() {
        ActivityController<Screen> app = start();
        Screen screen = app.get();
        away(app, 1000);
        assertFalse(screen.isCovered());
        assertEquals(0, screen.asked.size());
        List<Boolean> told = new ArrayList<>();
        screen.lock.set(true, () -> told.add(screen.lock.isOn()));
        screen.answer(false);
        screen.lock.set(true, () -> told.add(screen.lock.isOn()));
        screen.answer(true);
        assertFalse(screen.isCovered());
        // Someone else cannot turn it off either.
        screen.lock.set(false, () -> told.add(screen.lock.isOn()));
        screen.answer(false);
        assertEquals(List.of(false, true, true), told);
    }

    @Test
    public void asksWhenItStartsAndHoldsBackWhatCameIn() {
        turnOn();
        Screen screen = start().get();
        List<String> done = new ArrayList<>();
        screen.lock.whenOpen(() -> done.add("shared"));
        assertTrue(screen.isCovered());
        assertEquals(1, screen.asked.size());
        screen.answer(true);
        assertFalse(screen.isCovered());
        assertEquals(List.of("shared"), done);
        screen.lock.whenOpen(() -> done.add("now"));
        assertEquals(List.of("shared", "now"), done);
    }

    @Test
    public void staysShutAfterCancelUntilTheButtonIsPressed() {
        turnOn();
        ActivityController<Screen> app = start();
        Screen screen = app.get();
        screen.answer(false);
        app.pause().resume(); // the question itself can do this
        assertTrue(screen.isCovered());
        assertEquals(1, screen.asked.size());
        ViewGroup cover = (ViewGroup) screen.all().getChildAt(1);
        ((Button) cover.getChildAt(1)).performClick();
        assertEquals(2, screen.asked.size());
        cover.getChildAt(1).performClick(); // while it is asking
        assertEquals(2, screen.asked.size());
        screen.getOnBackPressedDispatcher().onBackPressed();
        assertTrue(screen.isCovered());
        screen.answer(true);
        assertFalse(screen.isCovered());
    }

    @Test
    public void asksAgainAfterAMinuteAway() {
        turnOn();
        ActivityController<Screen> app = start();
        Screen screen = app.get();
        screen.answer(true);
        away(app, 59);
        assertFalse(screen.isCovered());
        away(app, 60);
        assertTrue(screen.isCovered());
        assertEquals(2, screen.asked.size());
        // Leaving while it asks: Android takes the question away, and it comes back.
        app.pause().stop();
        screen.answer(false);
        app.restart().start().resume();
        assertTrue(screen.isCovered());
        assertEquals(3, screen.asked.size());
    }

    @Test
    public void onlyTimeAwayCountsWhenSomethingComesIn() {
        turnOn();
        ActivityController<Screen> app = start();
        Screen screen = app.get();
        screen.answer(true);
        List<String> done = new ArrayList<>();
        away(app, 59);
        ShadowSystemClock.advanceBy(Duration.ofSeconds(3));
        screen.lock.whenOpen(() -> done.add("first"));
        assertEquals(List.of("first"), done);

        // An intent can arrive before onStart on the way back.
        app.pause().stop();
        ShadowSystemClock.advanceBy(Duration.ofSeconds(60));
        screen.lock.whenOpen(() -> done.add("second"));
        app.restart().start().resume();
        assertTrue(screen.isCovered());
        assertEquals(2, screen.asked.size());
        assertEquals(List.of("first"), done);
        screen.answer(true);
        assertEquals(List.of("first", "second"), done);
    }

    @Test
    public void opensWhenThePhoneHasNoCodeAnyMore() {
        turnOn();
        ActivityController<Screen> app = start();
        Screen screen = app.get();
        app.pause().stop();
        secure(false);
        app.restart().start().resume();
        assertFalse(screen.isCovered());
        assertFalse(screen.lock.isPossible());
        assertNull(start().get().all().getChildAt(1));
    }
}
