# Swanflowy

Notes, to-dos and ideas in one endless outline of bullets that lives on your own server. It works in the browser, as an
installed app on a laptop, and as an Android app, and your AI agents can work with it too. Every device holds the whole
outline, so it opens at once and works without a connection; edits are exchanged through the server when there is one.

- Nest without end, zoom into any bullet, collapse, drag, undo
- Quick add (`Ctrl` `J`, or the + on a phone): type "call Ana every friday 3pm p1" and it understands
- What you write down in a hurry has its place in the menu: to-dos go to *Inbox*, notes to *Notes*, ideas to *Ideas*.
  *Home* is for the lists that you make yourself, and *Move to…* in a bullet's menu brings one there
- To-dos with dates, repeats, priorities and reminders; *Today* and *Upcoming* show them from everywhere in the outline.
  Tap one there to change it, or swipe it: to the right it is done, to the left it is for tomorrow. A phone starts on *Today*
- *Ideas*: what you are curious about, not what you have to do. One that you left alone for long comes back with a question
- *Journal*: check in with a tap on *Today* (a mood, a habit, a count, hours of sleep), write a line, and look back on half a year
- Voice notes, turned into text by the phone itself or by a service such as OpenAI
- Agents: an MCP server and a web API, with access per agent and undo for everything they do
- Notes under bullets, hiding what is completed, stars
- Select several bullets to move, complete or delete them together: by dragging across them, or on a phone with *Select
  several* in a bullet's menu
- *History…* after *More…* in a bullet's menu: what it said before, for a year, to put back
- Search as you type, also for words that are spread over a list and what is in it, and with a typo; `#tags` and `@people`, `is:done`,
  `has:file` and more
- Links between bullets with `[[`; an opened bullet shows what links to it
- Mirrors: the same bullet in several places
- Boards: show any bullet's children as columns
- Images and files
- Paste from web pages and documents: lists stay nested, and links and headings stay. `Ctrl` `Shift` `V` pastes only the text
- Import from Todoist, Google Keep and WorkFlowy, and a journal from a spreadsheet; export as OPML or plain text
- A copy of everything in one file, photos included, that Swanflowy can bring back
- A lock for the Android app: fingerprint, face or PIN

Press `Ctrl` `/` in the app for all keys and search words.

## Install the server

You need Docker with Compose. On Unraid, install *Compose Manager Plus* from the Apps tab first. Then, on a NAS, another
Linux machine or a Mac:

```sh
curl -fsSL https://raw.githubusercontent.com/lynyrdgrynyrd/swanflowy/main/install.sh | sh
```

It asks where to keep everything and for your time zone, starts the server, and shows its address and a **setup code**.
Open the address, enter the code and choose a password. When it says that Docker does not answer, and Docker does run, put
`sudo` in front of `sh`; TrueNAS needs that.

**To update, run it again.** It keeps your notes and settings.

Everything is in the one folder that you chose: what you write in `data`, and your settings in `.env`. Keep it on a local
disk or pool: SQLite is not safe on a network share. For a script or an agent, there are
`… | sh -s -- --folder <folder> --time-zone <Area/City> --port <port>`, and then it asks nothing.

**An agent can do it for you.** Tell Claude Code, or another one that runs on that machine: *Install Swanflowy from
github.com/lynyrdgrynyrd/swanflowy here, and connect yourself.* It finds the steps in [AGENTS.md](AGENTS.md). The password
is yours to choose.

### By hand

With git, and for a change of your own. The first two settings in `.env` have to be right before the first start:

| | `DATA_FOLDER` | `OWNER` |
| --- | --- | --- |
| Unraid | `/mnt/user/appdata/swanflowy` | `99:100` |
| TrueNAS SCALE | `/mnt/<pool>/apps/swanflowy` | `568:568` |
| Other Linux | `./data` | `1000:1000`, or see `id` |

```sh
git clone https://github.com/lynyrdgrynyrd/swanflowy.git
cd swanflowy
cp .env.example .env                              # then set DATA_FOLDER, OWNER and TZ in it
mkdir -p data && sudo chown 1000:1000 data        # or your folder and its owner
docker compose up -d --wait
docker compose logs                               # shows the setup code
```

To update: `git pull && docker compose pull && docker compose up -d`. Leave `docker-compose.yml` as it is, or git refuses
to update it. `docker compose up -d --build` makes the server from the files in this folder instead.

## Reach it with HTTPS

Over plain `http://` the site works, but browsers then refuse to install it or open it offline, and the Android app does
not connect at all. Use one of these, or both. For either one set `TRUST_PROXY=true` in `.env`, and also
`LISTEN=127.0.0.1:8420` if the proxy runs on the same machine, so that nothing can go around it.

**Tailscale**, reachable only from your own devices:

```sh
tailscale serve --bg 8420
```

It prints the address, `https://<machine>.<tailnet>.ts.net`. HTTPS certificates have to be enabled for the tailnet.

**Your own domain**, reachable from anywhere. Point a reverse proxy at port 8420. With Caddy this is all of it:

```
notes.example.com {
    reverse_proxy 127.0.0.1:8420
}
```

With nginx or Nginx Proxy Manager, also allow large uploads: `client_max_body_size 100m;`. The proxy must add
`X-Forwarded-For` and `X-Forwarded-Proto`; Caddy and Nginx Proxy Manager do so by themselves.

On the open internet the password is the only lock, so make it a long one. Guessing is slowed down after five tries, for
whole networks as well. There is no second factor. Set `TRUST_PROXY`, or all visitors count as one and somebody who
guesses can keep you out too; the log says so when it is missing.

## Laptop

Open the HTTPS address in Chrome or Edge and choose *Install* in the address bar. In Safari: *File → Add to Dock*.

To save the web page you are reading, drag *Save to Swanflowy* from *Settings → Save a web page* to your bookmarks bar
once. It opens quick add with the title, the link, and the text you selected on that page.

## Android

Install [Obtainium](https://github.com/ImranR98/Obtainium) and add the address of this repository in it. It gets the app
from the [releases](https://github.com/lynyrdgrynyrd/swanflowy/releases) and says when there is a new version. Or copy
the APK from there to the phone and open it; Android asks once whether you allow installing from that source. It needs
Android 8 or later and an up-to-date Android System WebView. The app works on its own. To connect it, enter the HTTPS
address at the start or later under *Settings*; what is on the phone is added to what is on the server.

There are several ways to write something down without opening the outline first: the *Add something…* widget on the home
screen, a tile in the quick settings, holding the app's icon, or sharing a text, link or picture from another app to
Swanflowy. *Settings → Add from anywhere* has a button for the first two.

**Without a server, the phone has the only copy of what you write.** Once a week the app asks you to save one somewhere
else. *Settings → Copy and export → Save a copy* makes one .zip with everything in it, also the attached files, and
*Bring things over* adds what is missing from it on any device, without changing what is there. Anyone who has the file
can read it.

Reminders come from the phone itself, also when the app is closed. A reminder that you set on another device reaches a
closed app within about 15 minutes, or later when Android is saving battery, so set last-minute ones on the phone.
On the notification you can mark it as done, or have it come back in an hour, without opening the app.
In a browser, reminders only appear while Swanflowy is open.

*Settings → Lock* asks for your fingerprint, face or PIN when the app starts and when it was away for a minute. It also
hides the app's picture in the list of recent apps. It keeps out somebody who holds your unlocked phone; it does not
encrypt anything beyond what Android does for the whole phone. Reminders still show their text, which Android can hide
on the lock screen. Without a screen lock on the phone, this lock is off too.

To build the APK you need Node 24, Java 21 and the Android SDK:

```sh
npm ci
ANDROID_HOME=~/Android/Sdk npm run apk
```

The first build makes a signing key, `app/android/swanflowy.jks` and `app/android/keystore.properties`. Git ignores both.
**Back them up**: Android only accepts an update that is signed with the same key. Without it you have to uninstall the
app first, which also deletes edits that were not synced. Every new APK needs a higher version, see [CLAUDE.md](CLAUDE.md).

## Journal

Open *Journal* and choose what to check in: five faces, yes or no, a count, or a number, with a goal if you like. From
then on they are on the *Today* page, one tap each, with a place to write about the day. The *Journal* page has a
calendar in the colors of one check-in, by month or a whole year, with how its goal is going and the days in words. With
a goal of *at most*, the days over it are orange.
Click a day there to read it, or to fill it in later; a dot means that something was written.
When a check-in is clearly higher or lower on days with another one, it says so. That is not proof that one causes the other.

It is all made of ordinary bullets, so search, sync, export and backups include it. A day is a bullet in the list
*Journal*, with its check-ins as tags in the note, such as `#mood:4 #walk #sleep:7.5`; `#mood:4` in the search box finds
those days. What can be checked in is the list *Check-ins*: search for it, and move its bullets to change their order.

Agents do not see any of this until you allow it for each one under *Settings → Agents*. It is not encrypted in any
other way than the rest of the outline. On the phone, the lock under *Settings* covers all of it.

## Backups

Every night the server writes the outline to `data/backups`, both as a database and as OPML. It keeps the last 14 days
and the first backup of each of the last 12 months. Attachments are in `data/files`, and stay there for 400 days after
the last bullet that used them is gone.

That is all on one disk. **Give the server a second folder on another disk**: set `BACKUP_FOLDER` in `.env`, then
`docker compose up -d`. Every hour it copies there what is missing: backups and attachments. It
never removes an attachment there. *Settings → Backups* shows when it last worked, and the app warns you when it does
not.

In the folder of the server:

```sh
docker compose exec swanflowy swanflowy backup            # make one now
docker compose exec swanflowy swanflowy reset-password    # forgotten password; prints a new setup code

# go back to a backup
docker compose stop
docker compose run --rm swanflowy swanflowy restore /data/backups/<file>.db
docker compose start

# after a broken disk: copy the second folder's `files` and `backups` into an empty data folder first
docker compose stop
docker compose run --rm swanflowy swanflowy restore --keep-newer /data/backups/<file>.db
docker compose up -d
```

Going back to a backup changes the outline, not who may get in: devices and agents that you removed since stay out.
Your devices still have what you wrote after the backup. After a plain `restore` they put it in a list called *Newer
versions*, so that you can compare; with `--keep-newer` they bring everything up to date again. The same happens when
the server notices that an older copy of the `data` folder was put back.

## Agents

Under *Settings → Agents* you give each agent access of its own: to only read, to read and add, or to change things too.
The journal is hidden from them, unless you tick *May see the journal*. What an agent adds carries its name, and *What
they did* in the same place can undo each change, or all that an agent did in one go. Unless it names a place, its to-dos go to *Inbox*, its notes to *Notes*
and its ideas to *Ideas*. Changing the password disconnects all agents unless you untick that;
`reset-password` always does.

**Programs on your computer or network**, such as Claude Code, Codex, Gemini CLI or a script. Make a key; the page then
shows the command for Claude Code. On the server itself, `docker compose exec swanflowy swanflowy add-agent "Claude Code"`
does the same without a browser. For others, give the address `https://<your server>/mcp` as an HTTP (streamable) MCP
server with the header `Authorization: Bearer <key>`.

**Claude and ChatGPT on the web and phone.** Add a custom connector with the address `https://<your server>/mcp`. It
opens a page of your server that asks for your password and what it may do. These connect from the internet, so an
address that only exists inside your network or tailnet does not work for them. To keep the rest private, a public proxy
can pass on only what they need, here with Caddy:

```
agents.example.com {
    @agents path /mcp /oauth/* /.well-known/oauth-*
    reverse_proxy @agents 127.0.0.1:8420
}
```

Set `PUBLIC_URL=https://agents.example.com` for this. A proxy that asks for a sign-in of its own has to leave it out
for these paths.

**Without MCP**, the same tools are a web API: `POST /api/v1/<tool>` with JSON. `/api/v1/openapi.json` describes it.

```sh
curl https://<your server>/api/v1/add -H "Authorization: Bearer <key>" -H "Content-Type: application/json" \
  -d '{"text": "Compare heat pumps", "kind": "idea"}'
```

The tools are `search`, `fetch`, `tasks`, `add`, `update`, `complete`, `move` and `delete`. A date goes into `due`, in words
such as "every friday 3pm"; in the text it stays text. Deleted bullets go to the
trash; agents cannot empty it. An agent that can read your outline can also be told things by it: be careful with one
that can write here and also reads mail or web pages of strangers.

## Voice notes

The microphone in quick add turns speech into text, and dates in what you say are understood as if you had typed them.
It is there once one of these can do it:

- **On the phone.** Android 12 and later can do it without a connection, on phones that have on-device speech
  recognition, such as Pixels. The app uses this when it is there.
- **With a service.** Under *Settings → Voice notes*, enter a key from OpenAI. It uses `gpt-transcribe`, which
  [costs $0.0045 a minute](https://developers.openai.com/api/docs/models/gpt-transcribe) as of December 2026. A ChatGPT
  subscription does not include the API, but some plans come with
  [monthly API credit that you have to claim](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions).
- **With your own server.** *Another service*, in the same place, takes the address of any Whisper server that has OpenAI's
  `/v1/audio/transcriptions`, for example `http://192.168.1.10:8000/v1`.

The key is kept in `data/voice.json`, which only the server can read and which is not part of the nightly backups.

## Bring things over

*Settings → Bring things over* imports into one new bullet, and changes nothing in the other app. A copy that Swanflowy
made goes back to where everything was.

- **Todoist**: open tasks with projects, sections, subtasks, dates, repeats, priorities, labels and comments. Not
  completed tasks, attachments (they become links) and reminders at another time than the task itself.
- **Google Keep**: the .zip from Google Takeout, with checklists, labels and pictures. Google leaves out reminders.
- **WorkFlowy**: its OPML export, with notes and completed items. Files, mirrors and sharing are not in it.

A **journal** goes into the days of yours. It is a .csv file with a line for each day, from any spreadsheet:

```csv
date,Mood,"Coffee (count, at most 3 a day)",Walk,Sleep (number in h),text
2026-12-20,4,2,yes,7.5,First snow
2026-12-21,3,0,no,,
```

Each column other than `date` and `text` is a check-in. Behind its name you can say what kind it is, in the words that
the list *Check-ins* uses: `faces`, `yes or no`, `count` or `number`, with a goal. Otherwise the values decide, and a
column with words is added to the text. Days that you already have only get what they miss, so the same file can be
imported twice.

## Settings of the server

They go into `.env`, and count from the next `docker compose up -d`, or the next time you run the installer.

| Variable | Default | |
| --- | --- | --- |
| `DATA_FOLDER` | `./data` | Where everything is kept |
| `OWNER` | `1000:1000` | Who that folder belongs to |
| `LISTEN` | `8420` | The port, or an address and a port |
| `TRUST_PROXY` | `false` | Take the visitor's address from the reverse proxy |
| `MAX_UPLOAD_MB` | `95` | Largest attachment. Cloudflare's free plans stop at 100 |
| `BACKUP_FOLDER` | none | A second place for backups and attachments, on another disk |
| `TZ` | UTC | Your time zone: decides what "today" is for agents, and when the nightly backup runs |
| `PUBLIC_URL` | from the request | The address agents connect to, when it differs from the one you use yourself |

Without Docker, the server itself reads `DATA_DIR`, `BACKUP_DIR`, `HOST` and `PORT` in place of the first ones.

## Development

```sh
npm ci
npm run dev        # server on 8420, app on 5173
npm test           # core, server and app
npm run e2e        # in a real browser; run `npm run build` first
npm run typecheck
```

- `core/` holds the outline and the merging of edits, shared by server and app. A client shows the server's rows plus its
  own unsent edits. The server puts edits in order; the last one wins per field, except that text is merged word by word.
- `server/` is one Node process with a SQLite file and no dependencies outside this repository.
- `app/` is the web app (React), and the Android app around it (Capacitor). `app/android/.../Reminders.java` shows
  reminders without the web part; `PhonePlugin.java` has speech, sharing and the shortcuts; `Lock.java` is the lock.
- `server/src/tools.ts` has the tools for agents; MCP, the web API and its description are all made from them.
- GitHub runs all tests on every push (`.github/workflows/checks.yml`). It also builds the Android app, without the
  signing key, and installs the server with Docker Compose as described above.
- `docs/knots.md` lists the knots that were untangled in the code, and the ones left as they are.

### Publishing

When a push to `main` passes all checks and its `version` is new, GitHub publishes the server as
`ghcr.io/lynyrdgrynyrd/swanflowy`, for everyone like this repository, and the Android app on a release page
(`scripts/publish.sh`). For the app, set this up once:

1. Under *Settings → Environments* of the repository, make an environment `release`. Under *Deployment branches and tags*
   choose *Selected branches and tags* and add `main`, so that no other branch can read what is in it.
2. Add the secret `SIGNING_KEY` to that environment: a zip of `swanflowy.jks` and `keystore.properties`, in base64
   (`base64 -w0 key.zip`). Until it is there, only the server is published. After you add it, run *Checks* again on `main`
   under *Actions*, and the app joins the release.
