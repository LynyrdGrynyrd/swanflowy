package app.swanflowy;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.content.Intent;
import android.net.Uri;
import java.io.ByteArrayInputStream;
import java.io.IOException;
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
        assertNull(Incoming.read(Incoming.add(app, "todo", true).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY), OWN));
        assertTrue(Incoming.read(Incoming.add(app, "todo", true), OWN).voice());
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
