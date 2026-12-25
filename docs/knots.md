# Knots

Knotted code that was looked for and untangled, three times in December 2026. This page only has what helps with the next
change. What was fixed is in git: `git log --grep=Knot` has a commit for each knot of run 3, and the lists of all runs are in
`git log -p docs/knots.md`.

| Run | Starting from | Fixed | What they were |
| --- | --- | --- | --- |
| 1 | `4bba2bd` | 15 | Files that did several jobs, or imported each other in a ring |
| 2 | `ebcb7fc` | 15 | Lists that each new feature had to be added to by hand. What is forgotten in one now fails a test or the type check |
| 3 | `347b509` | 16 | Copies of something that was there before. [CLAUDE.md](../CLAUDE.md#there-is-one-of-these-already) says what to use |

## Left as it is on purpose

- `core/src/merge.ts` has its own pattern for dates. It is looser, so that a “9:00” typed by hand stays in one piece when
  two edits are merged.
- `server/src/tools.ts` writes names and paths in its own way. Agents see those, so it is a public interface.
- `core/src/search.ts` and `core/src/rows.ts` import types from each other. Nothing happens at run time.
- What Escape and Back close is not one list (`app/src/App.tsx`, `closeTop` in `app/src/address.ts`). They differ on
  purpose for the menu, the suggestions, a selection and a search, and a list with those exceptions is as long as the code
  now.
- Commands ask which page is on the screen, and `OUTLINE_ONLY` in `app/src/outline/commands.ts` lists those that only do
  something in the outline. As a flag of each command it was longer.
- `Picker` in `app/src/panels/overlays.tsx` does four things: go to, move, mirror and add.
- `Outline` in `core/src/outline.ts` fills its lookups in `load` and in `setView`. A new one has to go into both.
- The jobs in the background have no common system. `server/src/links.ts`, `server/src/weather.ts` and
  `server/src/lubelogger.ts` each have a loop that waits, asks and tries again. They differ in what they do after a
  failure, and when they try again.
- `again: true` means two things in edits (`core/src/apply.ts`). Another name would be another kind of edit.

## Small, or not worth it

- “Kept 5 of the last 7” is put together in `JournalPage.tsx`, `Tracked.tsx` and `Trends.tsx` in `app/src/journal/`, and
  “1 day, 2 days” in many places.
- Moving a to-do to another day, with its time and rhythm, is put together around `moveDue` in `core/src/commands.ts`,
  `core/src/closing.ts`, `app/src/panels/pages.tsx` and `app/src/panels/overlays.tsx`. They do the same.
- *Other services* are listed twice in `app/src/panels/Settings.tsx`, and once more in `e2e/fixtures.ts`.
- `matchMedia('(pointer: coarse)')` is asked in nine places.
- Helpers of the browser tests (`go`, `press`, `box`) are repeated in several of them.

## Known limits

- The first search in a huge outline takes about a second on a slow phone.
- On a phone without a server every edit is kept, so starting takes longer over time. Better needs a change to how unsent
  edits are stored.
- Undoing the first check-in of a day leaves that day, empty: another device may have written in it.

## To decide by the owner

- *Overdue* is any date that has passed in a search, but only a to-do on *Today* and for agents.
