package app.swanflowy;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** Something to add that comes from outside the app: a button on the home screen, or another app that shares. */
record Incoming(String as, boolean voice, String text, List<Uri> streams, int fileCount) {

    Incoming(String as, boolean voice, String text, List<Uri> streams) {
        this(as, voice, text, streams, streams.size());
    }

    static final String ADD = "app.swanflowy.ADD";
    private static final String TODAY = "app.swanflowy.TODAY";

    record Copy(String path, String name, String type) {}

    static Intent add(Context context, boolean voice) {
        return new Intent(ADD).setClass(context, MainActivity.class).putExtra("voice", String.valueOf(voice))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    static Intent today(Context context) {
        return new Intent(TODAY).setClass(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    private static boolean fresh(Intent intent) {
        // Recents repeats the intent the app was first started with.
        return intent != null && intent.getAction() != null && (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0;
    }

    static boolean opensToday(Intent intent) {
        return fresh(intent) && TODAY.equals(intent.getAction());
    }

    /** Null when there is nothing to add. */
    static Incoming read(Intent intent, String ownPackage) {
        if (!fresh(intent)) return null;
        switch (intent.getAction()) {
            case ADD -> {
                String as = intent.getStringExtra("as");
                // Shortcuts in a resource file can only have text as extras.
                return new Incoming(as == null ? "todo" : as, "true".equals(intent.getStringExtra("voice")), "", List.of());
            }
            case Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> {
                List<Uri> streams = new ArrayList<>();
                if (intent.getAction().equals(Intent.ACTION_SEND)) {
                    if (intent.getParcelableExtra(Intent.EXTRA_STREAM) instanceof Uri one) streams.add(one);
                } else {
                    ArrayList<Uri> several = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                    if (several != null) streams.addAll(several);
                }
                // Count rejected files too, but never let another app share this one's own files.
                int fileCount = streams.size();
                streams.removeIf((u) -> u == null || !ContentResolver.SCHEME_CONTENT.equals(u.getScheme())
                    || (u.getAuthority() != null && u.getAuthority().substring(u.getAuthority().lastIndexOf('@') + 1).startsWith(ownPackage)));
                CharSequence body = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
                String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
                String text = body == null ? "" : body.toString().strip();
                if (subject != null && !subject.isBlank() && !text.contains(subject.strip())) text = (subject.strip() + "\n" + text).strip();
                if (text.isEmpty() && fileCount == 0) return null;
                return new Incoming("note", false, text, streams, fileCount);
            }
            default -> {
                return null;
            }
        }
    }

    /** Copies what was shared to where the page can read it; the permission to read the original ends with this visit. */
    static List<Copy> copy(Context context, List<Uri> streams) {
        File folder = new File(context.getCacheDir(), "shared");
        File[] old = folder.listFiles();
        // The page has read the last ones long ago.
        if (old != null) for (File f : old) if (f.lastModified() < System.currentTimeMillis() - 3_600_000) f.delete();
        folder.mkdirs();
        List<Copy> out = new ArrayList<>();
        ContentResolver resolver = context.getContentResolver();
        for (Uri uri : streams) {
            File file = new File(folder, UUID.randomUUID().toString());
            try {
                // Closing the stream can still fail. Only offer the copy once it has closed.
                try (InputStream in = resolver.openInputStream(uri)) {
                    if (in == null) continue;
                    Files.copy(in, file.toPath());
                }
                String type = resolver.getType(uri);
                out.add(new Copy(file.getAbsolutePath(), nameOf(resolver, uri), type == null ? "" : type));
            } catch (IOException | RuntimeException e) {
                // It is gone, or the other app did not allow it. The rest can still be added.
                file.delete();
            }
        }
        return out;
    }

    private static String nameOf(ContentResolver resolver, Uri uri) {
        try (Cursor c = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0);
        } catch (RuntimeException e) {
            // Some apps do not answer this; the name is not important.
        }
        return "Shared file";
    }
}
