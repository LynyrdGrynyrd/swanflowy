package app.swanflowy;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private Lock lock;

    Lock lock() {
        return lock;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        lock = new Lock(this);
        registerPlugin(RemindersPlugin.class);
        registerPlugin(PhonePlugin.class);
        super.onCreate(savedInstanceState);
        lock.create(Lock.byAndroid(this));
        EdgeToEdge.enable(this);
        // Without this the page flashes white while it loads in the dark theme.
        getBridge().getWebView().setBackgroundColor(getColor(R.color.background));
    }

    @Override
    public void onStart() {
        super.onStart();
        lock.onStart();
    }

    @Override
    public void onResume() {
        super.onResume();
        lock.onResume();
    }

    @Override
    public void onStop() {
        lock.onStop();
        super.onStop();
    }
}
