# Security

Swanflowy keeps the outline of one person on their own server.

**Three promises**, each with tests that try to break it:

- No word is lost when your devices come together, also after weeks offline (`core/test/sync.test.ts`). One exception: going back
  to a backup a second time before every device [has caught up](README.md#backups) with the first.
- A backup comes back, and a damaged one is refused (`server/test/server.test.ts`).
- Hidden pages stay hidden from agents: *Private* always, the journal and the moments unless you allow them
  (`server/test/private.test.ts`, `server/test/agents.test.ts`).

**It protects against**

- strangers who reach the address, and guessing: after five tries, each one has to wait longer
- other websites that are open in the same browser
- files with something hostile in them: what is attached is never run as a part of Swanflowy
- agents that go beyond what you allowed them: to read, to add, or to change things too

**It does not protect against**

- somebody who can read the server's disk, a backup or a saved copy. None of them is encrypted. The disk also has the
  keys to what you connected. Only what opens your contacts and your calendar at Google is encrypted there, and its
  key is in the same folder: somebody with just one of the files `data/google.json` and `data/google.key` can do
  nothing with it, somebody with the whole `data` folder can.
- somebody at a device that is signed in and unlocked. In the Android app, *Settings → Lock* asks for a
  fingerprint, a face or a PIN.
- listening in on plain `http://`. [Use HTTPS](README.md#reach-it-with-https).
- somebody who knows your password. There is no second factor, but you can [only allow passkeys](README.md#passkeys).
- an agent that is talked into something by a mail or a web page. *What they did* under *Settings → Agents* undoes what it
  changed in the outline, for three months. What it read and passed on can't be taken back.

**Report a problem** privately: *Security → Report a vulnerability* on GitHub. Only the newest version is repaired.
