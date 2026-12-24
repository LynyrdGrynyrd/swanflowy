# Working on Swanflowy

A self-hosted outliner for one person. The [README](README.md) says what it does, how it is installed, and what is in
each folder; [docs/knots.md](docs/knots.md) lists what was untangled in the code, and what was left as it is on purpose. This page has what
neither of them says.

## The plan

Everything that is open is in the project *Swanflowy* in the owner's Kaneo, reached through its connected tools. Look there
before starting something. Move an issue along as the work goes, and add one for work that you find and leave for later.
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
`PATH`. Run all of these before a push; GitHub runs the same.

```sh
npm run typecheck && npm test
npm run build && npm run e2e -- --trace off    # the browser tests run on what was built
```

One test: `npx vitest run core/test/text.test.ts`, or `npm run e2e -- --trace off -g "part of its name"`.
`npm run apk` also rebuilds `app/dist`, so don't run the browser tests at the same time.

## A new version

The number is in five files: `package.json`, the one of `core`, `server` and `app`, and `package-lock.json`, also where they
name each other. Android's version follows from it. What changed since the last one goes into the pull request.

## Easy to get wrong

- Phones that were offline for weeks still send edits in the form of their old version, and an app and a server of different
  versions talk to each other. Keep reading the old form, and think about what the other side does with a new one.
- An edit goes through `outline.run` with drafts, never straight into the rows. Everything one action does is one undo.
- The app works without a server and without a network. Don't wait for the server where the local outline has the answer.
- The journal is hidden from agents unless its owner allowed it. A new way to read bullets has to keep to that.
