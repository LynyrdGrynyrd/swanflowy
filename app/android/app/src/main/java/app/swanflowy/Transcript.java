package app.swanflowy;

/** What was said so far. Android reports it in parts, and corrects the last part until that is finished. */
final class Transcript {

    private String done = "";
    private String partial = "";

    void partial(String text) {
        // At the end of a part, some versions report nothing before they report the result.
        if (!text.isBlank()) partial = text.strip();
    }

    void finished(String text) {
        if (!text.isBlank()) partial = text.strip();
        done = text();
        partial = "";
    }

    String text() {
        return done.isEmpty() ? partial : partial.isEmpty() ? done : done + " " + partial;
    }
}
