package app.swanflowy;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.view.View;
import android.widget.TextView;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URISyntaxException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;

@RunWith(RobolectricTestRunner.class)
public class IncomingTest {

    private static final String OWN = "app.swanflowy";
    private final Application app = RuntimeEnvironment.getApplication();

    @Test
    public void readsSharedTextAndLinks() {
        Intent link = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, "Boats").putExtra(Intent.EXTRA_TEXT, "https://example.org/boats");
        assertEquals("Boats\nhttps://example.org/boats", Incoming.read(link, OWN).text());
        assertEquals("note", Incoming.read(link, OWN).as());
        link.putExtra(Intent.EXTRA_TEXT, "Boats: https://example.org/boats");
        assertEquals("Boats: https://example.org/boats", Incoming.read(link, OWN).text());
    }

    @Test
    public void ignoresWhatIsNotNew() {
        assertNull(Incoming.read(new Intent(Intent.ACTION_MAIN), OWN));
        assertNull(Incoming.read(new Intent(Intent.ACTION_SEND), OWN));
        assertNull(Incoming.read(Incoming.add(app, true).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY), OWN));
        assertTrue(Incoming.read(Incoming.add(app, true), OWN).voice());
    }

    @Test
    public void bothHomeScreenWidgetsKeepTheirOwnDestinationAndVoiceButtons() {
        var widgets = shadowOf(AppWidgetManager.getInstance(app));
        View general = widgets.getViewFor(widgets.createWidget(AddWidget.class, R.layout.add_widget));
        View notes = widgets.getViewFor(widgets.createWidget(NoteWidget.class, R.layout.note_widget));
        TextView write = notes.findViewById(R.id.add);
        assertEquals(app.getString(R.string.add_note), write.getText().toString());
        assertEquals(app.getString(R.string.speak_note), notes.findViewById(R.id.speak).getContentDescription());
        assertCapture(notes, R.id.add, "note", false);
        assertCapture(notes, R.id.speak, "note", true);
        assertCapture(general, R.id.add, "todo", false);
        assertCapture(general, R.id.speak, "todo", true);
    }

    private void assertCapture(View widget, int button, String as, boolean voice) {
        assertTrue(widget.findViewById(button).performClick());
        Intent intent = shadowOf(app).getNextStartedActivity();
        assertEquals(MainActivity.class.getName(), intent.getComponent().getClassName());
        assertEquals(new Incoming(as, voice, "", List.of()), Incoming.read(intent, OWN));
    }

    /** The link of server/src/phone.ts, read as browsers do. The page gets it from Capacitor's own plugin. */
    @Test
    public void isOpenedByTheBrowserAfterSigningIn() throws URISyntaxException {
        Intent back = Intent.parseUri("intent://signed-in?code=abc&state=def#Intent;scheme=app.swanflowy;package=app.swanflowy;end", Intent.URI_INTENT_SCHEME)
            .addCategory(Intent.CATEGORY_BROWSABLE);
        assertEquals(Intent.ACTION_VIEW, back.getAction());
        assertEquals("app.swanflowy://signed-in?code=abc&state=def", back.getDataString());
        assertEquals(MainActivity.class.getName(), app.getPackageManager().resolveActivity(back, PackageManager.MATCH_DEFAULT_ONLY).activityInfo.name);
        back.setData(Uri.parse("app.swanflowy://something-else"));
        assertNull(app.getPackageManager().resolveActivity(back, PackageManager.MATCH_DEFAULT_ONLY));
        assertNull(Incoming.read(back, OWN));
    }

    @Test
    public void copiesSharedFilesButNeverItsOwn() throws IOException {
        Uri picture = Uri.parse("content://photos/1");
        shadowOf(app.getContentResolver()).registerInputStream(picture, new ByteArrayInputStream(new byte[] { 1, 2, 3 }));
        ArrayList<Uri> several = new ArrayList<>(List.of(
            picture, Uri.parse("file:///data/data/app.swanflowy/shared_prefs/reminders.xml"), Uri.parse("content://app.swanflowy.fileprovider/x"),
            Uri.parse("content://0@app.swanflowy.fileprovider/x")
        ));
        Incoming incoming = Incoming.read(new Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, several), OWN);
        assertEquals(List.of(picture), incoming.streams());
        List<Incoming.Copy> copies = Incoming.copy(app, incoming.streams());
        assertEquals(1, copies.size());
        assertEquals(3, Files.size(Path.of(copies.get(0).path())));
    }

    @Test
    public void aShareWithOnlyRejectedFilesReportsThatNothingCouldBeRead() {
        var streams = new ArrayList<>(List.of(Uri.parse("file:///example.txt"), Uri.parse("content://app.swanflowy.fileprovider/x")));
        var intent = new Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, streams);
        var incoming = Incoming.read(intent, OWN);
        assertNotNull(incoming);
        assertTrue(incoming.streams().isEmpty());
        var add = PhonePlugin.addition(app, incoming);
        assertEquals(0, add.optJSONArray("files").length());
        assertEquals(2, add.optInt("unreadable"));
    }

    @Test
    public void anUnreadableFileDoesNotHideTheRestOfTheShare() {
        Uri missing = Uri.parse("content://photos/1");
        Uri photo = Uri.parse("content://photos/2");
        shadowOf(app.getContentResolver()).registerInputStream(missing, new InputStream() {
            @Override public int read() throws IOException { throw new IOException("File gone"); }
        });
        shadowOf(app.getContentResolver()).registerInputStream(photo, new ByteArrayInputStream(new byte[] { 1, 2, 3 }));
        var add = PhonePlugin.addition(app, new Incoming("note", false, "Trip", List.of(missing, photo)));
        assertEquals("Trip", add.getString("text"));
        assertEquals(1, add.optJSONArray("files").length());
        assertEquals(1, add.optInt("unreadable"));
    }

    @Test
    public void aCopyThatFailsOnCloseIsNotOfferedAsAFile() {
        Uri photo = Uri.parse("content://photos/3");
        shadowOf(app.getContentResolver()).registerInputStream(photo, new ByteArrayInputStream(new byte[] { 1 }) {
            @Override public void close() throws IOException { throw new IOException("Read failed"); }
        });
        var add = PhonePlugin.addition(app, new Incoming("note", false, "", List.of(photo)));
        assertEquals(0, add.optJSONArray("files").length());
        assertEquals(1, add.optInt("unreadable"));
    }

    @Test
    public void putsTogetherWhatWasSaid() {
        Transcript t = new Transcript();
        t.partial("call");
        t.partial("call Anna");
        assertEquals("call Anna", t.text());
        t.partial("");
        t.finished("Call Ana.");
        t.partial("and buy");
        assertEquals("Call Ana. and buy", t.text());
        t.finished("");
        assertEquals("Call Ana. and buy", t.text());
    }
}
