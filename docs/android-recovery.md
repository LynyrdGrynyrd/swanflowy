# Check an Android upgrade and ZIP restore

Use test data on devices you can spare. Keep a copy outside the app before updating. Use APKs signed
with the same key for an in-place upgrade. Uninstalling clears local data.

1. Start with the previous release. Create a list with a child and a table. Let it sync. Go offline,
   edit a cell, change the child’s text and add a photo and a timed reminder to it. Save a ZIP.
   Share it with another app and open it there. Record the cell, file and reminder time you expect.
2. Force-stop the app and install the update over it. Still offline, open the app twice, force-stopping
   it between launches. Each time check the cell, open the photo and check the reminder. Update the
   test server, reconnect and confirm exactly one of each from a second device. Let the reminder ring.
3. Delete the list and save another ZIP. On a different device use a fresh profile connected to a
   second, empty test server. Go offline, choose this ZIP and cancel. Check that no list was added.
   Choose the same ZIP and select *Restore from ZIP*.
4. Reconnect and check the second server from a fresh reader. Home should be empty. Trash should show
   one list. Select *Restore* on it and open the photo in the child. Compare it with the original.
5. Repeat with a device that still points to an older test server. Check the update message, restart
   the app and check that the edits are still waiting. Upgrade the server and repeat step 4.

With TalkBack on, check the list names on *Restore* and *Delete forever*, the announcement after
restore and where focus lands. In the restored child, compose a word using suggestions, move the caret
and press Android Back to close the keyboard. Check that the new word is still there. Record the
Android and WebView versions.

## Open Today

Add the *Open Today* widget. Check its preview and resize the button with large text and TalkBack on.
Only the button should appear, even with a to-do due today. Try it offline with the app locked.
Cancel the unlock prompt, return and unlock. Check that Today opens once. Open Notes, leave for a
minute and try the widget again. Check that it waits for unlock. Return through Recents after
navigating away from Today and make sure the earlier tap does not take you back there.

## What runs automatically

On each push, `scripts/try-apk.sh` tests updates from 0.19.0 and the newest release below the candidate.
It checks the public certificate on recent downloads and signs test copies with a disposable key.
An emulator saves an offline to-do, updates in place, restarts twice and adds a second to-do. Manual
and monthly runs also install the original signed APKs for 0.19.0 to 0.19.1 and the latest four releases.
The latter go on one emulator in order without clearing app data. It checks the original and new
to-dos across the remaining updates and inserts a word at the start of a third one with Android key
events. It then checks the new text after another cold start.

For the recent update, Chromium loads the web files from the two APKs with a simulated Android bridge.
The test edits a table, adds an attachment and a timed reminder offline, then reopens the updated app
twice. After reconnecting it checks the rows and file contents on a second device. The steps above
cover the real keyboard, notification, share sheet and TalkBack on a phone.
