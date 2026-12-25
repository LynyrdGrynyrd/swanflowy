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
- `core`: `commands.ts`, `apply.ts` and `outline.ts` import types from each other, and so do `search.ts` and `rows.ts`. Nothing happens at run time.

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

**Fixed: 15.** One commit each, worst first. After each one the type checks, the unit tests, the build and the browser tests passed.

1. Four ways to give a finished file its name, and two were not safe → `putInPlace` in `server/src/files.ts`. After a power cut, the copy in the
   second backup folder could stay empty for good.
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

**Skipped: 2**, because it changes what agents find, and that is for the owner to decide. When a search by an agent finds nothing, a second one looks
for bullets with only some of the words (`server/src/tools.ts`, `core/src/search.ts`). It drops `-word`
and `has:file`, and shows completed to-dos, although the description of the tool says that these are left out.

**Not a knot, but in the way of the checks**

- A name that is not a text, such as `{"toString": 1}`, was an error 500 of the server. A test with random input met it in about 3 of 100 runs.
  `textOf` in `server/src/http.ts` reads such fields now.
- A test about links packed 200 MB while the page had 3 seconds to answer. On a busy computer that was not enough.

**Left out: small, or not worth it**

- How far a goal has come is said in two ways (`JournalPage.tsx`, `Tracked.tsx`), and so is “1 day, 2 days” in a dozen places.
- Moving a to-do to another day, with its time and rhythm, is put together in four places. They do the same.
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
