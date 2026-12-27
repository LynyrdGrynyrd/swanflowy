# Designing Swanflowy

Swanflowy is a place to write. Open a list, read it, change a line and keep going. A useful change
makes one of those steps easier or makes the writer more confident that their words are safe.

## Keep the outline easy to read

- Let the words carry the page. Use indentation, the bullet and a quiet vertical guide to show the tree.
  Keep a steady left edge as controls appear and disappear. Reserve panels for tools and decisions.
- Use the theme in [styles.css](app/src/styles.css). The starting point is Figtree at 16 px with a
  line height of 1.5 and a 28 px indent. Follow the smaller screen rules and the writer’s text size.
- Use `--ink` for words, `--soft` for supporting details and `--line` for boundaries. Keep teal for
  focus, selection and the main action. Pair color with words or a symbol. Give irreversible actions
  a separate confirmation that names the consequence.
- Show the location of a search result, a mirror or a restored list. A change arriving from another
  device should leave the caret and the selection where the writer put them.

## Make decisions clear

- Use the same name in a menu, a dialog and the guide. Write buttons as actions. *Restore from ZIP*
  adds the missing bullets. *Restore* on a list in *Trash* makes it visible again.
- Use [Veil](app/src/Veil.tsx) for a modal decision. Give it a heading, keep keyboard focus inside,
  let Escape cancel and return focus to the control that opened it. If that control disappeared,
  choose a safe destination. Avoid putting focus on a destructive action.
- Before a restore, say how many bullets will be added, which ones go to Trash and what will be left
  out. Cancel leaves the data alone. If a second device changes the outline while the dialog is open,
  ask for a fresh review. A sync confirmation on its own should leave the review open.
- Use a short message for a finished action. Offer Undo only when the action has something to undo.
  Keep problems that still need attention visible after a reload. Explain where the data is and what
  the writer can do next. Keep private words and filenames out of global warnings.

## Check with real tasks

1. Start with an empty outline. Write a line, indent a child, collapse its parent and find the child
   again. Repeat with a long title, a note, a file and a mirror.
2. Use only the keyboard. Check the order of Tab, Shift+Tab, Enter and Escape, visible focus, and
   the caret after a dialog closes. Give repeated buttons distinct names that include the item.
3. Check light and dark themes, enlarged text, a 320 px wide screen and a desktop. Keep the main
   action reachable above the keyboard. Let the title, date and item count wrap before actions crowd
   them. Give touch controls room, especially beside a permanent deletion.
4. Restore a ZIP with a deleted list. Check it from a second device after sync. Then restore the list
   from Trash and open its attachment. Repeat offline and after canceling once.
5. Run the relevant browser tests. [Restore tests](e2e/restore.spec.ts) run in Chromium, Firefox and
   WebKit. For changes to native input or storage, also check [Android recovery](docs/android-recovery.md).
