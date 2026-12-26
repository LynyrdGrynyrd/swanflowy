package app.swanflowy;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewGroup.LayoutParams;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import androidx.activity.OnBackPressedCallback;
import androidx.biometric.BiometricManager.Authenticators;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import java.util.ArrayList;
import java.util.List;

/**
 * Asks for a fingerprint, a face or the code of the phone before the app shows anything, when the owner wants that: each
 * time it starts, and when it was away for a while. It keeps out who holds the phone unlocked. The outline is not
 * encrypted by it; Android does that for the whole phone.
 */
class Lock {

    static final long AWAY = 60_000;

    /** Shows Android's own question. One of the two is called at the end. */
    interface Question {
        void ask(int title, Runnable yes, Runnable no);
    }

    private final FragmentActivity activity;
    private final SharedPreferences saved;
    private final List<Runnable> waiting = new ArrayList<>();
    private Question question;
    private boolean isLocked;
    private boolean isAsking;
    /** Once for each time that the app comes to the front, so that "cancel" is not answered with the same question. */
    private boolean shouldAsk;
    private long leftAt = -1;
    private View cover;
    private OnBackPressedCallback back;

    /** To be made before the page, which may want to know. */
    Lock(FragmentActivity activity) {
        this.activity = activity;
        saved = activity.getSharedPreferences("lock", Context.MODE_PRIVATE);
        isLocked = isOn();
    }

    /** When the activity is there. */
    void create(Question question) {
        this.question = question;
        hideFromRecents();
    }

    /** Without a code on the phone itself there is nothing to ask for, and nothing left to protect. */
    boolean isPossible() {
        return activity.getSystemService(KeyguardManager.class).isDeviceSecure();
    }

    boolean isOn() {
        return saved.getBoolean("on", false) && isPossible();
    }

    /** Only the owner turns it on or off. `done` gets to know what it is now. */
    void set(boolean on, Runnable done) {
        if (isAsking) {
            done.run();
            return;
        }
        ask(on ? R.string.lock_on : R.string.lock_off, () -> {
            saved.edit().putBoolean("on", on).apply();
            hideFromRecents();
            done.run();
        }, done);
    }

    /** Runs it now, or as soon as the owner has unlocked the app. */
    void whenOpen(Runnable then) {
        check();
        if (isLocked) waiting.add(then);
        else then.run();
    }

    void onStart() {
        check();
        leftAt = -1; // Time back on screen does not count towards the minute away.
        if (!isLocked) return;
        if (cover == null) cover();
        shouldAsk = !isAsking;
    }

    void onResume() {
        if (isLocked && shouldAsk) unlock();
    }

    void onStop() {
        if (!isLocked) leftAt = SystemClock.elapsedRealtime();
    }

    private void check() {
        boolean wasAway = leftAt >= 0 && SystemClock.elapsedRealtime() - leftAt >= AWAY;
        if (wasAway) leftAt = -1;
        if (wasAway && isOn()) isLocked = true;
        // The code of the phone was taken off in the meantime, which takes that code.
        if (isLocked && !isPossible()) open();
    }

    private void unlock() {
        shouldAsk = false;
        if (!isAsking) ask(R.string.lock_open, () -> {}, () -> {});
    }

    /** Whoever answers this right is the owner, whatever it was for. */
    private void ask(int title, Runnable yes, Runnable no) {
        isAsking = true;
        question.ask(title, () -> {
            isAsking = false;
            open();
            yes.run();
        }, () -> {
            isAsking = false;
            no.run();
        });
    }

    private void open() {
        isLocked = false;
        leftAt = -1;
        if (cover != null) {
            ((ViewGroup) cover.getParent()).removeView(cover);
            cover = null;
            back.remove();
            page().setVisibility(View.VISIBLE);
        }
        List<Runnable> now = new ArrayList<>(waiting);
        waiting.clear();
        now.forEach(Runnable::run);
    }

    private View page() {
        return ((ViewGroup) activity.findViewById(android.R.id.content)).getChildAt(0);
    }

    /** Something over the page, which is also out of reach for a keyboard and a screen reader then. */
    private void cover() {
        page().setVisibility(View.INVISIBLE);
        ImageView icon = new ImageView(activity);
        icon.setImageResource(R.mipmap.ic_launcher_round);
        Button button = new Button(activity);
        button.setText(R.string.unlock);
        button.setTextSize(16);
        button.setAllCaps(false);
        button.setTextColor(activity.getColor(R.color.background));
        button.setBackgroundTintList(activity.getColorStateList(R.color.accent));
        button.setOnClickListener((v) -> unlock());
        LinearLayout all = new LinearLayout(activity);
        all.setOrientation(LinearLayout.VERTICAL);
        all.setGravity(Gravity.CENTER);
        all.setBackgroundColor(activity.getColor(R.color.background));
        all.setClickable(true); // so that nothing behind it is
        all.setFocusable(false);
        int size = Math.round(72 * activity.getResources().getDisplayMetrics().density);
        LinearLayout.LayoutParams place = new LinearLayout.LayoutParams(size, size);
        place.bottomMargin = size / 3;
        all.addView(icon, place);
        all.addView(button, new LinearLayout.LayoutParams(size * 2, LayoutParams.WRAP_CONTENT));
        cover = all;
        activity.addContentView(all, new ViewGroup.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
        // Going back would otherwise do something in the page.
        back = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                activity.moveTaskToBack(true);
            }
        };
        activity.getOnBackPressedDispatcher().addCallback(back);
    }

    /** The list of recent apps shows a picture of each one. */
    private void hideFromRecents() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) activity.setRecentsScreenshotEnabled(!isOn());
        else if (isOn()) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    /** With what Android has for this. */
    static Question byAndroid(FragmentActivity activity) {
        return new Question() {
            private Runnable yes = () -> {};
            private Runnable no = () -> {};

            // Made together with the activity, so that an answer also arrives when Android has made the screen anew.
            private final BiometricPrompt prompt = new BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    yes.run();
                }

                @Override
                public void onAuthenticationError(int code, CharSequence message) {
                    no.run();
                }
            });

            @Override
            public void ask(int title, Runnable yes, Runnable no) {
                this.yes = yes;
                this.no = no;
                prompt.authenticate(new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(activity.getString(title))
                    // The only pair that all versions of Android can do.
                    .setAllowedAuthenticators(Authenticators.BIOMETRIC_WEAK | Authenticators.DEVICE_CREDENTIAL)
                    // Looking at the phone is enough; no need to press "confirm" after that.
                    .setConfirmationRequired(false)
                    .build());
            }
        };
    }
}
