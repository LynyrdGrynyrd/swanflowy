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
