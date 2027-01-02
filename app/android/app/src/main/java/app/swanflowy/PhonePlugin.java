package app.swanflowy;

import android.Manifest;
import android.app.StatusBarManager;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;

/** What the page needs from the phone to write something down quickly; see app/src/phone.ts. */
@CapacitorPlugin(
    name = "Phone",
    permissions = @Permission(alias = PhonePlugin.MICROPHONE, strings = { Manifest.permission.RECORD_AUDIO })
)
public class PhonePlugin extends Plugin {

    static final String MICROPHONE = "microphone";

    @Override
    public void load() {
        accept(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        accept(intent);
    }

    private void accept(Intent intent) {
        Runnable send;
        if (Incoming.opensToday(intent)) {
            send = () -> notifyListeners("today", new JSObject(), true);
        } else {
            Incoming incoming = Incoming.read(intent, getContext().getPackageName());
            if (incoming == null) return;
            send = () -> notifyListeners("add", addition(getContext(), incoming), true);
        }
        // Once is enough, also when Android makes the screen anew.
        intent.setAction(Intent.ACTION_MAIN);
        lock().whenOpen(() -> getBridge().execute(send));
    }

    static JSObject addition(Context context, Incoming incoming) {
        JSArray files = new JSArray();
        for (Incoming.Copy c : Incoming.copy(context, incoming.streams())) {
            files.put(new JSObject().put("path", c.path()).put("name", c.name()).put("type", c.type()));
        }
        JSObject add = new JSObject().put("as", incoming.as()).put("voice", incoming.voice()).put("text", incoming.text()).put("files", files);
        int unreadable = incoming.fileCount() - files.length();
        if (unreadable > 0) add.put("unreadable", unreadable);
        return add;
    }

    // ---- the lock --------------------------------------------------------------------

    private Lock lock() {
        return ((MainActivity) getActivity()).lock();
    }

    private JSObject lockNow() {
        return new JSObject().put("available", lock().isPossible()).put("on", lock().isOn());
    }

    @PluginMethod
    public void lock(PluginCall call) {
        call.resolve(lockNow());
    }

    @PluginMethod
    public void setLock(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on"));
        getActivity().runOnUiThread(() -> lock().set(on, () -> call.resolve(lockNow())));
    }

    // ---- adding without opening the app -----------------------------------------------

    private AppWidgetManager widgets() {
        return AppWidgetManager.getInstance(getContext());
    }

    @PluginMethod
    public void ways(PluginCall call) {
        call.resolve(new JSObject().put("widget", widgets().isRequestPinAppWidgetSupported()).put("tile", Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU));
    }

    @PluginMethod
    public void addWidget(PluginCall call) {
        if (widgets().requestPinAppWidget(new ComponentName(getContext(), AddWidget.class), null, null)) call.resolve();
        else call.reject("Your home screen does not allow that. Hold an empty spot on it, and choose Widgets.");
    }

    @PluginMethod
    public void addTile(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            call.reject("This phone cannot do that by itself");
            return;
        }
        getContext().getSystemService(StatusBarManager.class).requestAddTileService(
            new ComponentName(getContext(), AddTile.class), getContext().getString(R.string.tile), Icon.createWithResource(getContext(), R.drawable.ic_add),
            getContext().getMainExecutor(),
            (result) -> {
                if (result >= StatusBarManager.TILE_ADD_REQUEST_ERROR_MISMATCHED_PACKAGE) call.reject("Android did not allow that (error " + result + ")");
                else call.resolve(new JSObject().put("added", result != StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_NOT_ADDED));
            }
        );
    }

    // ---- speech, by Android itself ---------------------------------------------------

    /** Everything about it happens on the main thread, as Android wants it. */
    private Session session;

    @PluginMethod
    public void speech(PluginCall call) {
        boolean available = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && SpeechRecognizer.isOnDeviceRecognitionAvailable(getContext());
        call.resolve(new JSObject().put("available", available));
    }

    @PluginMethod
    public void listen(PluginCall call) {
        if (getPermissionState(MICROPHONE) == PermissionState.GRANTED) begin(call);
        else requestPermissionForAlias(MICROPHONE, call, "answered");
    }

    @PermissionCallback
    private void answered(PluginCall call) {
        if (getPermissionState(MICROPHONE) == PermissionState.GRANTED) begin(call);
        else call.reject("Swanflowy is not allowed to use the microphone");
    }

    private void begin(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            call.reject("This phone cannot do that by itself");
            return;
        }
        String language = call.getString("language", "en-US");
        getActivity().runOnUiThread(() -> {
            if (session != null) session.close();
            session = new Session(SpeechRecognizer.createOnDeviceSpeechRecognizer(getContext()), request(language));
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (session != null) session.recognizer.stopListening();
            call.resolve();
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (session != null) session.close();
            call.resolve();
        });
    }

    @Override
    protected void handleOnStop() {
        // Never listen without being on the screen. What was said until now is kept.
        if (session != null) session.recognizer.stopListening();
        super.handleOnStop();
    }

    @Override
    protected void handleOnDestroy() {
        if (session != null) session.close();
        super.handleOnDestroy();
    }

    private static Intent request(String language) {
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent
                .putExtra(RecognizerIntent.EXTRA_ENABLE_FORMATTING, RecognizerIntent.FORMATTING_OPTIMIZE_QUALITY)
                // Go on through short pauses, and end after a long one.
                .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 5000)
                .putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS);
        }
        return intent;
    }

    private class Session implements RecognitionListener {

        final SpeechRecognizer recognizer;
        final Intent request;
        final Transcript transcript = new Transcript();

        Session(SpeechRecognizer recognizer, Intent request) {
            this.recognizer = recognizer;
            this.request = request;
            recognizer.setRecognitionListener(this);
            recognizer.startListening(request);
        }

        void close() {
            recognizer.destroy();
            if (session == this) session = null;
        }

        private void end(String problem) {
            if (session != this) return;
            close();
            JSObject data = new JSObject().put("text", transcript.text());
            if (problem != null) data.put("problem", problem);
            notifyListeners("ended", data);
        }

        private String heard(Bundle results) {
            ArrayList<String> best = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            return best == null || best.isEmpty() ? "" : best.get(0);
        }

        @Override
        public void onPartialResults(Bundle results) {
            if (session != this) return;
            transcript.partial(heard(results));
            notifyListeners("words", new JSObject().put("text", transcript.text()));
        }

        @Override
        public void onSegmentResults(Bundle results) {
            if (session != this) return;
            transcript.finished(heard(results));
            notifyListeners("words", new JSObject().put("text", transcript.text()));
        }

        @Override
        public void onEndOfSegmentedSession() {
            end(null);
        }

        @Override
        public void onResults(Bundle results) {
            transcript.finished(heard(results));
            end(null);
        }

        @Override
        public void onError(int error) {
            switch (error) {
                case SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT, SpeechRecognizer.ERROR_CLIENT -> end(null);
                case SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED -> end("This phone cannot do your language by itself. Choose the service in the settings.");
                case SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) recognizer.triggerModelDownload(request);
                    end("language");
                }
                case SpeechRecognizer.ERROR_RECOGNIZER_BUSY, SpeechRecognizer.ERROR_AUDIO -> end("Another app is using the microphone");
                default -> end("Android could not turn that into text (error " + error + ")");
            }
        }

        @Override
        public void onReadyForSpeech(Bundle params) {}

        @Override
        public void onBeginningOfSpeech() {}

        @Override
        public void onRmsChanged(float level) {}

        @Override
        public void onBufferReceived(byte[] buffer) {}

        @Override
        public void onEndOfSpeech() {}

        @Override
        public void onEvent(int type, Bundle params) {}
    }
}
