# Knots

Knotted code that was looked for and untangled. A next run starts with what was rolled back, then with what was left out.

## Run 1, December 2026 (starting from `4bba2bd`)

**Fixed: 15.** One commit each, worst first. After each one the type checks, the unit tests, the build and the browser tests passed.

1. Four editor files imported each other in a ring → `app/src/keys.ts`, `outline/spot.ts`. On a Mac, menus said “Ctrl”, and `npm run dev` showed a blank page.
2. Three server files knew the attachments folder → `server/src/files.ts`. A half-finished upload stopped the nightly clean-up.
3. Links to bullets were made and read by hand in six places → `nodeLink`, `linkedId`, `relink`, `link` in the core. Links to the Ideas list did not open.
4. Which box is open was listed in three places → `openBox`, `closeBox` in `ui.ts`. Keys changed the bullets behind some of the boxes.
5. Dates in a text were cut up by hand → `splitDue`, `joinDue`, `datesWritten` in the core.
6. `ui.ts` did six jobs → `address.ts` and `screen.ts`.
7. One function of 445 lines handled all input → `typing.ts`, `shortcuts.ts`, `clipboard.ts`, `pointer.ts`.
8. The server's answers were described on both sides → `core/src/answers.ts`.
9. Half of backing up was in `db.ts` → all of it in `backups.ts`; each part clears out its own old rows.
10. Storage code showed messages and started itself when imported → `app/src/backups.ts`, started by `main.tsx`.
11. Names and paths of bullets were worked out in eight ways → `outline/names.ts`.
12. Errors were turned into words in 15 places → `messageOf`, `fail`.
13. Three file choosers → `chooseFiles`.
14. Every caller had to know what the page title cannot do → the actions refuse it themselves.
15. Leftovers: unused code, settings kept in two ways, three ways to get today's date. An export late in the evening had the wrong date in its name.

**Rolled back: none.** Part of knot 3 was: Keep's titles go on replacing brackets with spaces, because a test wants them that way.

**Left out on purpose**

- `core/src/merge.ts` has its own pattern for dates. It is looser, so that a “9:00” typed by hand stays in one piece when two edits are merged.
- `server/src/tools.ts` writes names and paths in its own way. Agents see those, so it is a public interface.
- `core`: `search.ts` and `rows.ts` import from each other, but one of them only a type. Nothing happens at run time.

**Known limits, left alone**

- The first search in a huge outline takes about a second on a slow phone.
- On a phone without a server every edit is kept, so starting takes longer over time. Better needs a change to how unsent
  edits are stored.
- Undoing the first check-in of a day leaves that day, empty: another device may have written in it.

**Could not be checked here**

- 1: on a real Mac (tested in a browser that says it is one).
- 13: Android's own file chooser. Also not on a real phone: speech, reminders, sharing and the widget. No Android code was changed, but the app around it was.

## Run 2, December 2026 (starting from `ebcb7fc`)

What was knotted this time were mostly lists that each new feature had to be added to by hand: what agents may not see, who may get in,
which lists and pages there are. The code did not get shorter by this. But what is forgotten in one of them now fails a test or the type check.

**Fixed: 15.** The first three and the last two were behind bugs.

1. What agents may not see depended on each tool → tools look things up in `without()` and edit in the whole outline (`desk.change`). `private.test.ts` goes
   through all that an outline can do. Agents could read the newer versions of private bullets after a restore.
2. *Undo* in a message took back whatever was last → it is about what the message says.
3. A to-do with two dates lost one of them in its sheet → one function takes the date out and puts it back.
4. What is different about each of the app's own lists was spread over the core, the server and the app → `OWN` in `core/src/types.ts`.
5. Who may get in was listed in three places, for a restore and for `reset-password` → `ACCESS` in `db.ts`, and a test for a new table.
6. Whether a route is open depended on where it stood in one long function → two tables in `app.ts`, `open` and `signedIn`. The files of the app are in `static.ts`.
7. Pages were listed in three places, and the parts of the settings were any text → `Page` from `PLACES`, `PartName` in `ui.ts`.
8. Whether something was completed was guessed from the edits → `toggleDoneRows` looks at the bullets.
9. The search decided twice which operator asks for completed bullets → `isDone` in `core/src/search.ts`.
10. `Voice` also kept the keys and wrote the tags of links → `keys.ts`, and the tags are in `links.ts`. Files with secrets are written in `secrets.ts`.
11. Each part of the settings asked the server in its own way → `useServer`, `useDevice`, `useAttempt` in `Part.tsx`.
12. What an answer of a check-in means was worked out in many places → `isYesOrNo`, `toFace`, `questions` in `core/src/journal.ts`.
13. The journal and the panels imported each other, and `address.ts` was in a ring with the suggestions → `Veil.tsx`, `Empty.tsx`, `places.ts`, and `suggest` in `screen.ts`.
14. Only links were kept out of the home network → calendars are opened by the same `open` in `webpage.ts`.
15. Which reminders a device has to know was decided once in the app and once in the server → `remindersAround` in `core/src/text.ts`.

**Left out on purpose**

- What Escape and Back close is not one list. They differ on purpose for the menu, the suggestions, a selection and a search, and a list with
  those exceptions is as long as the code now.
- Commands ask which page is on the screen, and `OUTLINE_ONLY` lists those that only do something in the outline. As a flag of each command it was longer.
- `Picker` does four things: go to, move, mirror and add.
- The jobs in the background have no common system. They differ in what they do after a failure, and when they try again.
- `Outline` fills its lookups in `load` and in `setView`. A new one has to go into both.
- “Kept 5 of the last 7” is put together in three places, and “1 day, 2 days” in many.

**Still to decide by the owner**

- *Overdue* is any date that has passed in a search, but only a to-do on *Today* and for agents.


## Run 3, December 2026 (starting from `347b509`)

Most knots of this run came with the features of 0.13.0 and 0.14.0: each had brought its own copy of something that was there before.
Most of them were behind something that went wrong.

**Fixed: 16.** One commit each, worst first. After each one the type checks, the unit tests, the build and the browser tests passed.

1. Four ways to give a finished file its name, and two were not safe → `putInPlace` in `server/src/files.ts`. After a power cut, the copy in the
   second backup folder could stay empty for good.
2. When a search by an agent found nothing, a second one looked for some of the words and forgot the rest of the question → both keep to `-word`,
   `has:file` and completed to-dos now, in `server/src/tools.ts`. This changes what agents find, so the owner decided it.
3. Links to other pages of the app were made by hand in six places → `linkProps`, `isForBrowser` in `address.ts`. Five of them ignored Ctrl-click.
4. The fields of a bullet were listed twice → `readNode` takes them from `SCALARS`, and a test fails for one that is forgotten.
5. An import took attachments that the server refuses → `readFileRef`. Such a bullet never got off the device.
6. A log line that came back from a copy had an id that nothing knows → `fromCopy` gives it the id of its day.
7. Three services read their keys and addresses by themselves → `readSecret`, `readAddress`, `readKey` in `secrets.ts`. Two of them printed a piece
   of the key when the file was damaged.
8. Four places knew when the menu lies over the page → `isNarrow` in `ui.ts`. Closing it in a small window hid it in the next wide one.
9. What counts as typing was decided in three places → `isTyping` in `keys.ts`. After a click on a checkbox, Ctrl+Z did nothing.
10. A day in the middle of a sentence was written in three ways → `dateInside` in `core/src/dates.ts`. It said “Moved to fri, Jan 1”.
11. The app's own lists were written out by hand again → `isWithin`, `hiddenFrom` in `core/src/lists.ts`, for the server and the app.
12. The server signs what it adds as `OpenAI`, and an agent could have the same name → `WRITER` in `agents.ts` is taken.
13. Of seven forms that wait for the server, four did not show that they do → `AskForm` in `Part.tsx`.
14. Restoring a backup knew the insides of the database → `goOnFrom` in `db.ts`. What is stored is the same.
15. The name of a to-do was put together in four places → `labelOf`.
16. Three lists of what counts as a dash → `DASHES` in `formats.ts`.

**Rolled back: none that stayed so.** Knot 3 was, once: the import from Todoist failed in the browser tests, because a request got past what stands in
for the server there. It never happened again in 90 runs without knot 3, nor since that test waits for the service worker. Why it happened is
not certain.

**Not a knot, but in the way of the checks**

- A name that is not a text, such as `{"toString": 1}`, was an error 500 of the server. A test with random input met it in about 3 of 100 runs.
  `textOf` in `server/src/http.ts` reads such fields now.
- A test about links packed 200 MB while the page had 3 seconds to answer. On a busy computer that was not enough.

**Left out: small, or not worth it**

- How far a goal has come is said in two ways (`JournalPage.tsx`, `Tracked.tsx`), and so is “1 day, 2 days” in a dozen places.
- Moving a to-do to another day, with its time and rhythm, is put together in three places. They do the same.
- *Other services* are listed twice in `Settings.tsx`, and once more in the browser tests.
- Links, weather and LubeLogger each have a loop that waits, asks and tries again. See run 2 about a common system.
- `again: true` means two things in edits. Another name would be another kind of edit.
- The link to a car in LubeLogger is made by hand (`fillups.ts`), and the tag of an answer in two places (`Capture.tsx`, `tools.ts`).
- `matchMedia('(pointer: coarse)')` is asked in nine places.
- Helpers of the browser tests (`go`, `press`, `box`) are repeated in several of them.

**Could not be checked here**

- 1: a real power cut.
- 7, 13: a real LubeLogger and a real OpenAI. The tests have stand-ins for them.
- 8, 9: a real phone. The tests have a browser that says it is one.

## Run 4, December 2026 (starting from `a65d2fe`, which is 0.14.0)

Four readers went over everything: one for copies of what is there already, one for more than is needed, one for repairs in the wrong
place, and one for work that is done for nothing. The pages look the same: 76 pictures of them, light and dark, on a phone and a laptop, showed no
difference to 0.14.0.

**Fixed: what was behind something that went wrong**

1. The box to jump to a bullet built a pattern from each word, and stopped the whole app at `don't`, `co-op` or `#read` → `findBullets` builds them once,
   and escapes only the characters that need it.
2. When one device wrote next to a word that another one changed, both versions stayed: a to-do with two dates → `around` in `core/src/merge.ts`.
   In 600,000 made-up pairs of edits nothing was lost, and a word was there twice in 0.08 % instead of 0.48 %.
3. Without https there are no locks, and a tab that stood still could add words to an edit that another tab had already sent for it. They were lost → after
   a pause in which that can have happened, the next edit is one of its own (`closesAfter` in `core/src/outline.ts`). It no longer matters which messages arrive.
4. A link to a bullet that this device did not have yet stayed on Home → it opens as soon as the bullet arrives (`address.ts`).
5. What is in one of the app's lists was asked without looking whether that list is in the trash → `inList` in `lists.ts`. The to-dos of a deleted Inbox were
   still in *Close the day*.
6. Whether an agent may put something in a place was asked in two ways → `Desk.hides`. One without the journal could add to a list that lies in a day which
   the owner had moved out of the journal.

**Fixed: copies and leftovers**

- Three lists of keys that work once → `Once` in `server/src/once.ts`. `isObject`, `sha256`, `hasSomething` and `isPage` are there once, too.
- What is stored knows by itself when files have to be sent again (`disk.ts`).
- The browser tests share how to choose a file, wait for the server, name a day, and be a phone (`fixtures.ts`).
- Gone: files of the Android template that nothing used, parameters that were always the same, checks for what can't be.

**Fixed: work for nothing** (measured by the reader with 30,000 bullets, in a browser on a computer, once each)

- A letter in the box of a to-do on *Today*: 62 → 24 ms. Each date made its own formatter, completed to-dos were sorted, and the closed menu was drawn.
- A letter in a list with the menu closed: 13.5 → 9.5 ms. A letter in the box to jump: 61 → 34 ms.
- What an agent may not see is found in one climb: a search by an agent takes about half as long. For 29,600 made-up questions the answer was the same as before.

**Left out on purpose**

- One constant for the *Undo* of a message (17 places), and splitting `Agents.tsx`, `createApp` or the date box: more names, not less code.
- A Journal that is deleted for good and made again right then, while another tab takes over, can end differently: one in 30,000 made-up stories. The repair
  would change how edits are put together.
- Emptying the trash saves once per bullet: 0.6 s for 2,000. All in one go is a risk that this is not worth.
- Going back to a backup twice, while a device is still catching up from the first time, can lose words: in 2 of 6,000 made-up stories,
  and in none of 5,900 more. The server can't tell a device that saw the first time from one that did not. The repair would change
  what every device sends, and the README says how to do it safely. In 2 of 140,000 stories a list that was restored or mirrored
  ended up in the trash, with all its words. This plays 5,000 of them, always the same ones, in about a minute:
  `FC_RUNS=5000 npx vitest run core/test/sync.test.ts -t "come together without losing a word"`

**Could not be checked here**

- A real phone, and Safari. The times are from Chromium on a computer.

## Run 5, December 2026 (starting from `ed9d930`, which is 0.18.0)

A new wiring diagram, one reader for the code, and one person's first hour with the app, compared with 0.14.1 without knowing which was which.

**Fixed: knots**

1. Which reminder rings when was worked out by the browser and again by the server → `ringsOf` in `core/src/text.ts`.
2. Paperless and LubeLogger each had their own address, key, time limit and errors → `askService` and `homeOf` in `server/src/service.ts`.
3. A tap beside a form that is half filled in: two boxes stayed open, and the one for a check-in threw the words away → `form` of `Veil`.
4. The files of a page were read by two loops, one for each way to share it → `readFiles`.
5. *Today* and the plans each picked and sorted what is due → `agendaOfDates`.
6. The form that connects a service was there twice → `Connection`.
7. A button that asks for a name was there twice, and one took a name of only spaces → `NameForm`.
8. `desk.ts` did four things. What an undo may touch is in `undo.ts` now, without the database. It guessed from a second picture of the tree
   what each step would leave. Now each step is done before the next one is asked for, and it looks at the tree itself.
9. The desk and the tools of the agents needed each other. Now only the tools need the desk.
10. A list was found by its name in two ways. A fill-up and a car from LubeLogger missed one that was on Home as a mirror, or had a colon after
    its name, and made it again → `insideNamed`.

**Fixed: what was wrong besides**

- The line *In LubeLogger* under a fill-up counted as somebody going on with it, and then neither the agent nor its owner could undo it.
- An undo left an empty list behind when another agent had deleted something that was moved there.
- A new notebook begins with its first line. Its button is quieter, and is not there before the first note.
- Quick add goes on at the end of what was kept, and says the date that it took. A new card is in view on a phone.
- What was typed after `((` to find a bullet was in the trash afterward.
- Priorities are after *More…* in the menu of what is no to-do.

**Rolled back:** nothing.

**Left out on purpose**

- One loop for the weather, the links, LubeLogger and the reminders. See run 2.
- Splitting `tools.ts`, `createApp` and `overlays.tsx`: more files, not less to know.
- Small copies: the end of a sentence after a date (`tasks.ts`, `tools.ts`), HTML in a text (`formats.ts`, `Editable.tsx`), the name of a passkey and of an
  app that signs in, and the keys and weekdays of the two calendars.
- An undo by an agent of a check-in does not wait for the weather that the server wrote there. If it did, the weather would go too.

**Could not be checked here**

- 1: a reminder that arrives in a real browser. Google's push service took a real message, but nobody was there to see it.
- 2, 6: a real Paperless and a real LubeLogger. The tests have stand-ins.
- 3, 7: a real phone, Safari and Firefox. GitHub runs some of the tests in WebKit and Firefox.
- 8: only made-up stories. In 39,000 of them the new undo ended like the old one but for 3, which looked right or did not happen again.

## Following up on run 4 (starting from `cbb8ed9`, which is 0.18.2)

- A phone had a title, note or attachment from before a restore. The laptop edited the same bullet, and the owner made
  and restored a **new** backup before the phone finished syncing. Both devices then agreed on the laptop's version alone.
  Making a backup in the tests used to give it a new name, which hid this case. Now only putting it back does that.
  In `goOnFrom`, keep the earlier contents of changed bullets that still exist, with their time marked unknown.
  In `compare`, an older copy that cannot be accounted for goes to *Newer versions*. Two different copies can have
  the same time. A known stale copy, including a file removed since then, can be recognized by its contents.
  The history is limited and a device still does not say which backup each copy came from. Keep the precaution in the README.
- With a reply lost or another tab taking over, a check-in could come back after emptying the trash, replacing a new one on
  the same day. The server had the old day past the device's cursor, so it passed over the purge. For a day or another
  bullet that can be made again with the same id, `nextRequest` fetches the earlier change before sending that purge.
- A tab reopening offline with 50,000 waiting edits used to write them all before showing the first bullet. With one previous
  owner and Web Locks it now holds that owner's lock and sends the edits as they are. When ownership has to be written,
  the editor still waits. Showing it sooner lost a new edit when a tab closed while that transaction was blocked.
- An already open tab could do the same long write on reconnect. Where Web Locks and BroadcastChannel are available,
  it claims closed owners and checks what reached disk before they closed. Compare the contents as well as the id.
  One more character can change an edit without changing its id. Keep this lock separate from the one for draft text.
- Drafts stay on this device. Open or create the draft session in one IndexedDB transaction so tabs starting together
  share an id. Deleting the copies gives the session a fresh id so a late write cannot bring back older text.
  On Add, wait for the edit to reach disk before removing the draft. A crash between the two can leave both copies.
- The app made its fingerprint prompt even with the lock off. Android 8 had no `getMainExecutor`, so the app failed to
  launch. Use the AndroidX equivalent. Clear the departure time on return so an incoming share after a short absence
  is not left waiting for a prompt that never opens.
- A second backup may predate both edits. A device that offers an earlier copy as the server tells it to start over
  has yet to finish the previous restore. Treat those copies as coming from more than one starting point. If a reset
  arrives between pages, try the acknowledged offers once more so the server can see them. Older clients may omit them.
- A failed write could leave the cursor ahead of a changed row. After a reload the device never asked for that row
  again. Abort the whole transaction on a thrown write, also during a retry. For several edits in one action, let the
  browser commit after the last request succeeds. In Firefox, committing early can keep part of a failed batch.
- A first check-in writes both the day and its note. A read in another tab can keep the write waiting even after the
  check-in appears on screen. Reloading then could lose it. Warn before leaving until the write finishes or the server
  confirms the edit. Being offline alone is no reason to warn.
- That warning does not come on an iPhone, and anybody can tap *Leave*. WebKit writes each letter to the disk before it
  begins with the next. On a busy disk it was up to three seconds behind the typing, and a reload dropped all of that.
  The page now puts what is not stored yet in `localStorage` when it goes or gets out of sight, and the next one shows it
  and stores it. What the server confirms goes from there too: kept any longer, old words would be merged into newer
  ones. In WebKit's private windows, which most tests use, the database is only in memory, so they never saw this.
- A long upload could outlast the next attachment and the sync of its bullet. Check the queue again in that case.
  Count the upload index directly, load one file at a time and check the server identity before clearing the upload flag.
  Check the count again when signing out. A second tab may already have saved another file.
- Another tab can write while the server is signing the browser out. Before clearing the device, check again for
  unsent work. Without tab messages, look in the shared journal for edits that only the other tab knows about.
- A sync may finish just before the phone learns it was signed out. When handing over reminders, the page can
  no longer assume it knows about all the reminders that Android fetched while the app was closed.
- Quick add used the text from the start of a recording even after someone typed more. Append to the latest words
  or merge an edited phone preview. Canceling a transcription retry still leaves the recording available to attach.

## Searching large outlines (starting from `f6404d4`, which is 0.19.0)

- Each letter used to look up the contents and children of every bullet again. Keep the lists already read for
  this outline and this version. Only a complete list can be reused. A mirror keeps its own row key even when
  it shares the original's children. An edit during a pause starts the search over, since a word high in the
  outline can change what matches below it. The words and filters are still checked for each new query.
- A combining accent can leave no letters after folding. A highlight of length zero would never advance.
  Ignore it when marking the results, and clear earlier marks even if no letters remain.

## Offline work and updates (starting from `6c506f0`, which is 0.19.1)

- Chromium can abort a write with `QuotaExceededError` and no message. An empty message used to mean that the
  device had saved everything. Give every failure a message so the warning before closing works. Remove the
  warning when the device catches up, without dismissing a newer message.
- An empty page after a restart only offered to start writing. Look for a draft with the same destination as
  Quick add and offer to open it, without showing its words. A draft being edited in another tab stays there.
- After leaving search, its result count was still in the live region on the next page. Remove the count only
  if nothing else has been announced since.
- On each keystroke, the list of links back to the open bullet checked the parents of every tagged bullet.
  Look for the link first. Only a match needs a walk up the tree to see if it is in the trash.

## Restoring a ZIP when another device has newer work

- Normal typing in a deleted list can bring it back. Restoring a ZIP used to do the same thing, even if the
  deletion was still on its way to the device. Sync version 6 gives restores their own edit. The server checks
  each row against the current tree. Old edits and old ZIP files still read as before.
- Send parents before children and originals before mirrors. A deleted list needs just one deletion at the top.
  An empty day shown in the journal can be a preview. Treat it as missing until someone writes in it.
- Acknowledging a restore may mean the bullet was already there. Only an insertion gets an Undo receipt in
  `applied_ops`. The operation ID and server revision have to match, and a list with a new child stays visible.
  Redo gets the same check. Receipts expire along with the other operation IDs.
- Keep later edits waiting until the last sync page. If a purged parent prevented a child from being added,
  save new words and files in that child under the nearest surviving parent. Leave the rest in the ZIP.

## When siblings have the same position

- Ids decide which sibling comes first when their sort keys match. Inserting between them used to put the
  new line after the entire group. Give the neighbors distinct positions in id order. Use the original
  move stamp so a later move on another device wins. Keep room after the group for a concurrent append.
- Undo and Restore from Trash may bring a bullet back to a group whose keys changed while it was away.
  Look for a sibling with the matching id-based position before placing the returning bullet.
- Separate ties in a ZIP before sending new rows when there is room between existing siblings. Sending
  a move afterward changes the server revision and would prevent Undo from taking the restored row back.
  Existing rows stay where they are, including those in Trash.

## On a Mac (starting from `c322336`, which is 0.19.4)

- Option and an arrow go through a text word by word there, but opened a bullet or went up instead. On a Mac those are
  now ⌘. and ⌘, as in other outliners.
- After a search, results only follow other devices while nobody is busy in them. That used to be a list of places where
  the focus may be, and it could also be on a hidden heading or a link in the menu. Now it is anywhere but in the outline,
  while no box is open and the search is not being given a name; the press on Keep ends that. The focus says nothing when
  it goes back to no place in particular, so a box tells that it closed. Looking again at every key kept a long search
  from ending. Enter in the field for the name says nothing either, nor does any press on Keep in Safari on a Mac: there
  the results wait for the next click, as before.
- A line in a chart has the class `line`, like a row of the outline, and got its padding. So a goal stood higher than the
  columns that reached it.
- The browser tests press `ControlOrMeta`, and `OPEN` and `UP` from `e2e/fixtures.ts`. In WebKit on a Mac, five of
  them still fail: Tab passes over buttons there, and Home and End leave the caret where it is. On Linux they pass.

## Lists (starting from `c98f918`, which is 0.19.5)

- A bullet that was moved out went below its old neighbors, and what was inside them. Now it stays on its line, and what is
  shown below it goes into it. What is hidden stays where it was, and so do the cards of a board. Out of a mirror,
  or when a mirror is moved out, only that one moves: the rest would also move at the original. Nor does anything go into a
  board, where it would become columns.
- `.selected` is only on the outermost of the selected bullets, because actions work on those. What is in them has `.along`.
- A drag that begins outside of the list goes by the bullet at the same height. What a browser selects by itself then is
  often nothing, and has no levels when it is copied. Safari goes on selecting words during a drag across bullets. It then
  put the caret in one, which ended the selection.
- Copied bullets are also on the clipboard as a list in HTML, for documents and mails. It says to which plain
  text it belongs, so that pasting both into an outline takes the text, which has the to-dos, dates and notes. *Copy* in the
  menu gives both too, but no attachments: a page may only write text, HTML and pictures by itself, while `Ctrl+C` adds the outline.

## Tables (starting from `90f79a8`, which is 0.20.0)

- A table is one more `view` of a bullet, like a board. The text of a row is its first cell, and the bullets in it are the
  others, by their order. So a cell has no column of its own, and nothing may take one out of the middle: `remove` and
  `moveTo` put a blank bullet in its place, for the app and for agents. Only `removeColumn` does not.
- A completed cell is shown where completed bullets are hidden, and so is the header. The others would move up.
- A cell that comes back from the trash is one more. Its blank stays. *Undo* takes that away too, unless another device
  has put something in it. Two devices clearing the same cell make the same replacement, so only one blank stays. Its
  edits travel separately from its creation so that either device can fill it. An older writer still makes its own blank.
- Going by order has its price. When two devices change the same row while one of them is offline, or an older app deletes a cell,
  what is behind it can end up a column further. No words are lost. A row that is mirrored in a second table has the same cells
  there, so a column that is added or deleted in one of them moves those in the other.
- Before a column is deleted, what is in it is looked for in all rows, also in completed ones that are hidden. Only then is
  *Undo* offered.
- Older apps show a table as a list, and it stays a table. An older server refuses it, so `SYNC_VERSION` went up. In a copy,
  older apps would leave its bullets out as damaged. A copy with a table in it has a higher number, and they refuse all of it.
- The layout knows every row. A long table or board column draws nearby rows and keeps the editor in use, with its own key
  even when a row arrives above it. Printing and *Show all* draw the rest.
- Pasting and Undo place the caret again after the text changes. In the same editor, that used to rebuild all 12,000 rows
  or cells and set the tab order again. Now the edited text updates through its own subscription. A tree change still
  rebuilds the layout. Moving to another editor or working in a search can also need rows that are not on screen yet.
- *Close the day* is loaded when it is opened, to make room.
- The date picker has the class `grid`. A table that had it too was as narrow as it could be.
