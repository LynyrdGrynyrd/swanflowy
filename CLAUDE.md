# Working on Swanflowy

A self-hosted outliner for one person. The [README](README.md) says what it is, how to run it, and what is in each folder;
[docs/guide.md](docs/guide.md) how each part is used; and [docs/knots.md](docs/knots.md) what was untangled in the code, and
what was left as it is on purpose. For interface work, see [DESIGN.md](DESIGN.md) for the patterns and checks.

## The plan

Everything that is open is in the project *Swanflowy* in the owner's Kaneo, reached through its connected tools: the ones
that can `list_projects` and `list_tasks`, whatever their server is called. Look there before starting something. Move an
issue along as the work goes, and add one for work that you find and leave for later. Without these tools, do what you were
asked, and tell the owner what should be written down there.
There is no plan or to-do file in this repository.

## Rules

- **The owner merges.** Work on a branch, and never push to `main`: every new version there is published.
- **Ask first** before you change a public interface (the web API, the agents' tools, the `#/…` addresses), stored data
  (tables, kinds of edits, the shape of a backup), or anything outside this repository.
- **The repository is public.** No personal details, private addresses or names of other private projects, in code,
  commits or pull requests. Never commit or print the signing key (`app/android/swanflowy.jks`, `keystore.properties`).
  Without them, `npm run apk` makes a new key, and phones refuse an update that is signed with it. GitHub has the right one.
- **If a check fails, fix it or undo that change.** Never skip a test. Say what you could not check.
- **Simple and elegant.** The smallest change that does it, no new dependency without a good reason, American spelling,
  and short comments that say why. In the app: plain words, no jargon.

## Commands

Needs the Node version in `.nvmrc`; in a cloud session it is in `/opt/node24/bin`, and another one may come first in the
`PATH`. On a new machine, run `npm ci` and `npx playwright install chromium` first; a cloud session has that browser. Run
all of these before a push. GitHub runs the same (`.github/workflows/checks.yml`), and some browser tests also in WebKit and
Firefox. It builds the Android app and starts it on an emulator, and installs the server with `install.sh`.

```sh
npm run typecheck && npm test
npm run test:days                              # the unit tests again, as if it were another day in another time zone
npm run build && npm run e2e -- --trace off    # the browser tests run on what was built
```

One test: `npx vitest run core/test/text.test.ts`, or `npm run e2e -- --trace off -g "part of its name"`.
After a change to typing, storage, signing in or out, or the service worker, also run those in WebKit and Firefox. They come
in Playwright's Docker image, also in a cloud session (start `dockerd` there first):

```sh
docker run --rm --init --ipc=host -v "$PWD:$PWD" -w "$PWD" \
  "mcr.microsoft.com/playwright:v$(node -p "require('@playwright/test/package.json').version")-noble" \
  npx playwright test --config e2e/other-browsers.config.ts --trace off
```

`npm run apk` also rebuilds `app/dist`, so don't run the browser tests at the same time.

## A new version

A merge to `main` publishes the server and the app only when the number is new. So raise it once in every pull request that
changes what either of them does, but not for docs or tests alone: the last part for fixes, the middle one for something new.
When the number in `package.json` is higher than what `git ls-remote --tags --sort=v:refname origin | tail -1` shows, that was
done already. It is in five files: `package.json`, the one of `core`, `server` and `app`, and `package-lock.json`, also where
they name each other. Android's version follows from it. What changed since the last one goes into the pull request.

## Taking a feature out

- Ask first, and say what happens to what its owner wrote with it. Never delete words: a list becomes an ordinary bullet.
- Begin with what can be seen: the page (`PLACES`), the part of the settings (`PartName`), lines in menus, keys (`KEYS`) and the
  guide. Then come the routes and the agents' tools, and the core at the end.
- Keep reading what is old: edits of phones that were offline, tables in old backups, `#/…` addresses. Leave a table empty
  rather than dropping it.
- Take a line out of `OWN` (`core/src/types.ts`) or `ACCESS` (`server/src/db.ts`) last. Agents see what is in a list that is no longer
  in `OWN`, and a restore brings back who was removed when their table is not in `ACCESS`. Then run `private.test.ts` and
  `e2e/older.spec.ts`.
- One pull request for one feature, so that one revert brings it back. The middle number goes up.

## There is one of these already

New features often brought their own copy of something, and then only one of the two was right. Before you write one of
these:

- **A finished file on the server** gets its name with `putInPlace` (`server/src/files.ts`). The address and the key of a
  service go through `readAddress`, `readKey`, `keepSecret` and `readSecret` (`server/src/secrets.ts`), and it is
  asked with `askService` (`server/src/service.ts`).
- **A code or a link that works only once** is a `Once` (`server/src/once.ts`).
- **Another website** is opened by `open` (`server/src/webpage.ts`). It stays out of the home network, unless the owner
  chose the address.
- **What agents may not see:** `hiddenFrom` and `isWithin` (`core/src/lists.ts`), and `without` (`server/src/private.ts`).
- **A date in words:** `describeDate`, and `dateInside` in the middle of a sentence. `splitDue` and `joinDue` take one
  with its repeat apart (all in `core/src/dates.ts`).
- **A list by its name:** `insideNamed` (`core/src/commands.ts`). **Which reminder rings when:** `ringsOf` (`core/src/text.ts`).
- **What a bullet is called, and where it is:** `nameOf`, `labelOf` and `pathOf` (`app/src/outline/names.ts`).
- **A link** to a bullet is made by `nodeLink` and read by `linkedId` (`core/src/text.ts`). One to a page of the app takes
  `linkProps` (`app/src/address.ts`).
- **A form that waits for the server** is an `AskForm`, and a part of the settings asks with `useServer`
  (`app/src/panels/Part.tsx`). In a box that is filled in, `Veil` gets `form`, so a tap beside it loses nothing. What went
  wrong is said by `fail` (`app/src/ui.ts`).
- **What is in one of the app's lists:** `inList` (`core/src/lists.ts`), which knows when the list is in the trash.
- **Files:** `chooseFiles` and `saveFile` (`app/src/data/files.ts`), on the phone too.

## Easy to get wrong

- Phones that were offline for weeks still send edits in the form of their old version, and an app and a server of different
  versions talk to each other. Keep reading the old form, and think about what the other side does with a new one.
- An edit goes through `outline.run` with drafts, never straight into the rows. Everything one action does is one undo.
- The help in the app (`KEYS` in `app/src/panels/overlays.tsx`) lists the keys and the search words. A new one goes in there.
- The app works without a server and without a network. Don't wait for the server where the local outline has the answer.
- The journal and the moments are hidden from agents unless their owner allowed it, and the private page always is. A new way to read
  bullets has to keep to that, and so does anything that sends them elsewhere.
