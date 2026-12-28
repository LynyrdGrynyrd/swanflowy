# Check an Android upgrade and ZIP restore

Use test data on devices you can spare. Keep a copy outside the app before updating. Use APKs signed
with the same key for an in-place upgrade. Uninstalling clears local data.

1. In the older app create a list with a child and a photo. Let it sync, go offline, edit the child
   and save a ZIP. Confirm another app can open the ZIP. Record the title and the file you expect.
2. Install the update over that app. Open it offline, check the edit and photo, then close and reopen
   it. Update the test server, reconnect and confirm both the edit and the file from a second device.
3. Delete the list and save another ZIP. On a different device use a fresh profile connected to a
   second, empty test server. Go offline, choose this ZIP and cancel. Check that no list was added.
   Choose the same ZIP and select *Restore from ZIP*.
4. Reconnect and check the second server from a fresh reader. Home should be empty. Trash should show
   one list. Select *Restore* on it and open the photo in the child. Compare it with the original.
5. Repeat with a device that still points to an older test server. Check the update message, restart
   the app and check that the edits are still waiting. Upgrade the server and repeat step 4.

With TalkBack on, check the list names on *Restore* and *Delete forever*, the announcement after
restore and where focus lands. With the keyboard open, check that you can edit the restored child,
move the caret and close the keyboard without losing words. Record the Android and WebView versions.
