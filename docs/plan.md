# Plan

What is still open, in phases. A phase starts when the one before it is done, except where it says so. Paste this into
Swanflowy and the boxes become to-dos.

## 1. Move in

No code. Until this is done, new features are guesses.

- [ ] Merge the first pull request; the install steps in the README need it
- [ ] Update the server first, then the app on the phone
- [ ] Give the backups a second folder on another disk (`BACKUP_DIR`)
- [ ] Go back to a backup once, on a copy, before it is needed
- [ ] Keep the signing key of the Android app in two places
- [ ] Bring over Todoist, Google Keep and old journals
- [ ] Use it next to the old apps for two weeks, and write down each time that an old one is still needed

**On a real phone**, where none of this was tried yet:

- [ ] Lock: turn on, start, come back after a minute, cancel, share something while it is locked
- [ ] Reminders with the app closed, and their two buttons
- [ ] Sharing a text and a picture to it, the widget, the quick settings tile
- [ ] Speech without a connection
- [ ] Attaching a photo, and choosing files to import

**With real accounts and machines**

- [ ] Speech through OpenAI
- [ ] Claude or ChatGPT on the web, connected to a public address
- [ ] Keyboard shortcuts on a Mac

## 2. Make changes safe

Can go together with phase 1.

- [ ] Fix what phase 1 brings up
- [ ] Run all tests by themselves on every push
- [ ] Build the Android app there too, without the signing key

## 3. Signing in

Needs a decision: only reachable through Tailscale, or on a domain of its own.

- [ ] Decide that
- [ ] On a domain: passkeys, no password from outside, and a one-time code to connect the phone
- [ ] Only Tailscale: nothing to do

## 4. What is missed

Pick from this list by what phase 1 wrote down, not all of it.

- [ ] Agents can check something in, for those that may see the journal
- [ ] Searches to keep in the sidebar
- [ ] A summary in the morning: what is due, and a question for the journal
- [ ] Reminders some minutes ahead
- [ ] *On this day* in the journal
- [ ] The journal as a spreadsheet, the other way around
- [ ] Agents can open attachments
- [ ] Appointments of a calendar on *Today*, only to look at
- [ ] Attachments in the OPML export

## Known, and left alone

- The first search in a huge outline takes about a second on a slow phone.
- On a phone without a server every edit is kept, so starting takes longer over time. Better needs a change to how unsent edits are stored.
- Undoing the first check-in of a day leaves that day, empty: another device may have written in it.
- The knots at the end of `knots.md`.

## Not planned

Encryption from end to end (search, agents and backups would stop working), CalDAV, time tracking, a query language,
several users, another database than SQLite.
