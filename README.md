# Swanflowy

An offline-first outliner for your notes, tasks and daily journal. Start on Android without a server or
run your own sync server with Docker.

[**Get the Android app**](#android) · [**Install the server**](#install-the-server) ·
[**Take the tour**](docs/tour.md) · [**Download the demo**](docs/showcase/one-task.mp4?raw=true) (20 seconds, MP4)

![A Lisbon trip in Swanflowy. Pick up train tickets is due today at 3 PM, next to the packing list and the weekend plans.](docs/showcase/lisbon.png)

Give “Pick up train tickets” a time in your trip plan. It appears in *Today* and on that day's journal page.
Check it off on your phone and the same task updates on your laptop.
[See it happen on two screens](docs/tour.md#one-task-on-two-screens).

## Where to start

- **Just your phone.** [Install the Android app](#android) and start writing. If your phone holds the only copy,
  [save a backup somewhere else](#android).
- **A browser or several devices.** [Install the server](#install-the-server) on a computer or NAS.
  Set up [HTTPS](#reach-it-with-https) to connect your phone or [install the web app on a laptop](#laptop).
  You can connect an existing Android outline later.

Swanflowy is for one person. Each device keeps your outline so you can keep writing offline.
Changes sync when your server is reachable again.

## What you can do

- **Organize a project.** Open any [bullet as a page](docs/guide.md#the-outline), add pictures and files, or turn
  a list into a [board](docs/tour.md#see-the-trip-as-a-board) or a table. Link two bullets or show the same one in several places.
- **Plan the day.** Type `Call Ana every Friday at 3pm p1` in [Quick add](docs/guide.md#to-dos). Check *Today* for
  your next task or [appointment](docs/guide.md#calendars). Open *To-dos* to see every open task, including those
  without a date. [Close the day](docs/guide.md#close-the-day) when you’re ready.
- **Keep a [journal](docs/guide.md#journal).** Track a habit or mood, answer a question of your own and see how it
  changes in *Trends*.
- **Bring your notes along.** [Import](docs/guide.md#import-and-restore) from WorkFlowy, Todoist or Google Keep.
  Export OPML, plain text or a spreadsheet. Save a ZIP of your outline and attachments in
  [Settings → Copy and export](docs/guide.md#import-and-restore).

<details>
<summary>More ways to capture, find and use your notes</summary>

- Start a list in *Notes*. Quick add sends notes and to-dos to *Inbox* unless you choose a list. Ideas and
  [links](docs/guide.md#links) go to *Ideas*. You can also turn [voice notes](docs/guide.md#voice-notes) into text.
- Star a list for quick access. Use [Reorder menu](docs/guide.md#the-menu) to put *Starred* first on your phone.
- Collapse, drag and undo in the outline. Search as you type, even with a typo, or follow a `#tag`.
- Mention people from your [Google contacts](docs/guide.md#google-contacts) with `@`, and see their birthdays.
  Add a bullet to your [Google Calendar](docs/guide.md#adding-to-google-calendar).
- Keep [goals, values and moments](docs/guide.md#goals-values-and-moments), track [fill-ups](docs/guide.md#fill-ups)
  or write on a [private page](docs/guide.md#the-private-page-and-pages-to-give-away) that agents can’t see.
- Connect [agents](#agents) through MCP or the web API. Choose what each agent can do and undo its changes.

</details>

[User guide](docs/guide.md) · [Backups](#backups) · [Agents](#agents) · [Development](#development) · [License](#license)

Press `Ctrl` + `/` in the app for shortcuts and search words. On a phone, open *Search help* in the menu.

## Install the server

You need Docker with Compose. On Unraid, install *Compose Manager Plus* from the Apps tab first. Then, on a NAS, another
Linux machine or a Mac:

```sh
curl -fsSL https://raw.githubusercontent.com/lynyrdgrynyrd/swanflowy/main/install.sh | sh
```

It asks where to keep everything and for your time zone, starts the server, and shows its address and a **setup code**.
Open the address, enter the code and choose a password. When it says that Docker does not answer, and Docker does run, put
`sudo` in front of `sh`; TrueNAS needs that.

**For the app on a phone or another computer**, it needs an https address. Then end the command with
`sh -s -- --behind-proxy` instead. The server only answers this machine then, never your whole network. Now
[make the https address](#reach-it-with-https), and choose the password there.

**To update, run it again**, without anything behind `sh`. It keeps your notes and settings. Do that once a month, also
when there is no new version: the ready-made server is made again every month, on a Node and Linux that are up to date.
Update the server before the app: an app that is ahead of it may wait with syncing until the server is updated too.

Everything is in the one folder that you chose: what you write in `data`, which only the server can read, and your settings
in `.env`. Keep it on a local disk or pool: SQLite is not safe on a network share. For a script or an agent, there are also
`--folder <folder>`, `--time-zone <Area/City>` and `--port <port>`. With the first two, it asks nothing.

**An agent can do it for you.** Tell Claude Code, or another one that runs on that machine or can reach it with SSH:
*Install Swanflowy from github.com/lynyrdgrynyrd/swanflowy there, and connect yourself.* It finds the steps in
[AGENTS.md](AGENTS.md).

### By hand

With git, and for a change of your own. The first two settings in `.env` have to be right before the first start:

| | `DATA_FOLDER` | `OWNER` |
| --- | --- | --- |
| Unraid | `/mnt/user/appdata/swanflowy` | `99:100` |
| TrueNAS SCALE | `/mnt/<pool>/apps/swanflowy` | `568:568` |
| Other NAS | Next to your other Docker apps, such as `/volume1/docker/swanflowy` | See `id` |
| Other Linux | `./data` | `1000:1000`, or see `id` |

```sh
git clone https://github.com/lynyrdgrynyrd/swanflowy.git
cd swanflowy
cp .env.example .env                              # then set DATA_FOLDER, OWNER and TZ in it
mkdir -p -m 700 data && sudo chown 1000:1000 data # or your folder and its owner
docker compose up -d --wait
docker compose logs                               # shows the setup code
```

To update: `git pull && docker compose pull && docker compose up -d`. Leave `docker-compose.yml` as it is, or git refuses
to update it. `docker compose up -d --build` makes the server from the files in this folder instead.

### When an update breaks something

Go back to the [version](https://github.com/lynyrdgrynyrd/swanflowy/releases) before it: name that one in a file
`docker-compose.override.yml` next to `docker-compose.yml`, and run the installer again.

```yaml
services:
  swanflowy:
    image: ghcr.io/lynyrdgrynyrd/swanflowy:0.13.0
```

Your notes and settings stay. Take these lines out to update again. The app on a phone can't go back. Versions up to 0.13.0
don't know *Only allow passkeys*, and take the password again.

### When Docker has no networks left

On a machine with many Docker apps, the start can end with *all predefined address pools have been fully subnetted*. Then
give Swanflowy a small range of its own, in a file `docker-compose.override.yml` next to `docker-compose.yml`. Choose one
that `ip route` does not show on that machine, and run the installer again:

```yaml
networks:
  default:
    ipam:
      config:
        - subnet: 10.123.45.0/28
```

## Reach it with HTTPS

Over plain `http://` the site works, but your password crosses the network unprotected, browsers refuse to install the site
or open it offline, and the Android app does not connect at all. So do this before you choose the password. Who has to
reach it?

| | |
| --- | --- |
| Only your own devices | Tailscale |
| Any device, without Tailscale on it | Your own domain, with a Cloudflare Tunnel or a reverse proxy. **The password is then the only lock**, until you [only allow passkeys](#passkeys) |
| Only agents on the web, such as Claude and ChatGPT | A public address with [nothing but what they need](#agents) |

If what you choose runs on the same machine, run the installer with `--behind-proxy`. It sets `TRUST_PROXY=true` and
`LISTEN=127.0.0.1:8420` in `.env`, so that nothing can go around it. If it runs on another machine, or in a container without
`network_mode: host`, it can't reach that `127.0.0.1`. Then set only `TRUST_PROXY=true`, and point it at the address of this
machine in your network.

**Tailscale.** First look whether another app has the address already. On Linux and a NAS this needs `sudo`:

```sh
sudo tailscale serve status
sudo tailscale serve --bg 8420                 # when nothing is on port 443 yet: this would replace it
sudo tailscale serve --bg --https=8446 8420    # when something is
```

It prints the address, `https://<machine>.<tailnet>.ts.net`, in the second case with `:8446` behind it. HTTPS certificates
have to be enabled for the tailnet. `sudo tailscale serve --https=8446 off` takes it away again (or `443`). Don't use
`tailscale serve reset`: it takes away the addresses of all your apps.

**A Cloudflare Tunnel** needs no open port on your router. Give the tunnel a public hostname that points to
`http://127.0.0.1:8420`. Don't put Cloudflare Access in front of it: the Android app and agents can't get past its sign-in
page. *Bot Fight Mode* can stop agents too.

**A reverse proxy.** Point it at port 8420. With Caddy this is all of it:

```
notes.example.com {
    reverse_proxy 127.0.0.1:8420
}
```

With nginx or Nginx Proxy Manager, also allow large uploads: `client_max_body_size 100m;`. The proxy must add
`X-Forwarded-For` and `X-Forwarded-Proto`; Caddy, Nginx Proxy Manager, Tailscale and Cloudflare do so by themselves. For
passkeys it must also pass on the `Host` that the browser asked for, which nginx only does with
`proxy_set_header Host $http_host;`.

On the open internet, make the password a long one: it has no second factor. Guessing is slowed down after five tries, for
each visitor and for whole networks. Without `TRUST_PROXY` all visitors count as one, and somebody who guesses can keep you
out too; the log says so when it is missing.

## Passkeys

*Settings → Signing in → Add a passkey* lets you sign in with your fingerprint, your face or a PIN in place of the password.
The passkey stays on the device, or in a password manager such as Bitwarden. It needs https, and an address with a name
in place of numbers.

- **A passkey belongs to one address**, with its port. When you use Swanflowy at two addresses, make one at each. The
  settings show which is for which.
- **The Android app** signs in through the phone's browser: enter the address, then *Sign in with a passkey*. The browser
  brings you back.
- ***Only allow passkeys*** refuses the password everywhere. You can turn it on after you signed in with a passkey once.
  Agents on the web then need a passkey at the address that you gave them. When that is an address of their own, which has
  none, allow the password for the moment that you connect one. Have a second passkey on another device, or in a password
  manager.
- **When a phone is lost**, remove it under *Signed-in devices*, and its passkey under *Signing in*. Changing the password
  signs out every other device, but passkeys go on working.
- **When you can't get in**, [`reset-password`](#backups) on the server removes the password and all passkeys, and prints a
  new setup code.

## Laptop

Open the HTTPS address in Chrome or Edge and choose *Install* in the address bar. In Safari: *File → Add to Dock*.

To save the web page you are reading, drag *Save to Swanflowy* from *Settings → Save a web page* to your bookmarks bar
once, or press it and paste what it copies as the address of a new bookmark. It opens quick add with the title, the link,
and the text you selected on that page.

## Android

You need Android 8 or later and an up-to-date Android System WebView.

1. Open the [latest release](https://github.com/LynyrdGrynyrd/swanflowy/releases/latest) on your phone.
   Under *Assets*, download the file ending in `.apk` and open it. Android asks once whether you allow
   installation from that source.
2. Start writing on the phone, or enter your server’s HTTPS address. You can also enter it later under
   *Settings*. Swanflowy adds the outline on your phone to the one on the server.

For update notifications, you can also install the app with [Obtainium](https://github.com/ImranR98/Obtainium).
Add `https://github.com/LynyrdGrynyrd/swanflowy` as the source.

To write something down without opening the outline first, there are the *Add something…* widget on the home screen, a tile in
the quick settings, holding the app's icon, and sharing a text, link or picture from another app. *Settings → Add from
anywhere* has a button for the first two.

For a shortcut to your day, choose [*Open Today*](docs/guide.md#open-today-from-the-android-home-screen)
under *Widgets → Swanflowy*. Your to-dos stay inside the app.

**Without a server, new changes stay on the phone.** The app asks you to save a copy when your oldest bullet is
a week old, or sooner if you reach 20 bullets. Choosing *Ask me next week* or preparing a copy with no files missing
gives you another week.

You can save one at any time under *Settings → Copy and export → Save a copy*. Android can close the share sheet
without saving the file. Check the other app for the .zip and open it before relying on it. Keep it somewhere private
off the phone. Anyone with the file can read it.

On a new phone, use *Settings → Import and restore → Restore from a Swanflowy ZIP*. Choose the ZIP, review the counts
and select *Restore from ZIP*. Deleted lists go to *Trash* with their contents. Choose *Restore* there to bring
back a list. [How a restore works](docs/guide.md#import-and-restore).

If you sync, update the server first. Until it understands the new restore, the updated app keeps edits on the
device. Keep the ZIP and the old phone until you have checked the lists and opened a few attachments on the new one.

**In the course of 2027, Android begins to refuse apps whose maker is not registered with Google**, and their updates too. To go
on with this one, turn on *Developer options* and choose *Settings → System → Developer options → Allow apps from unverified
developers*. The phone restarts, and a day later you can allow them *indefinitely*
([how it works](https://support.google.com/android/answer/17588095)). Then *Developer options* can be off again. Don't uninstall
Swanflowy to get around it: without a server, the phone has the only copy.

Reminders come from the phone itself, also when the app is closed. A reminder that you set on another device reaches a
closed app within about 15 minutes, or later when Android is saving battery, so set last-minute ones on the phone.
On the notification you can mark it as done, or have it come back in an hour.
The phone keeps your *Done* until the app or server saves it. Completing the task elsewhere clears the
notification when the phone catches up. For a late snooze, the phone checks the last 50 reminders from the past week.
If you sync, update the server too. Earlier servers only check the past day.
While offline, the phone keeps the IDs and times of reminders you add, change or remove in its private settings.
This lets it keep those changes when it learns about other reminders from the server. The list clears after sync.
With *Settings → Reminders → Also remind me earlier*, they come some minutes earlier and again at their time, on that device.
When the phone was signed out, for example by a new password, a notification says so once.
In a browser, reminders also come while no window of Swanflowy is open, as long as the browser itself is running. The server
sends them through the maker of the browser, such as Google, Apple, Microsoft or Mozilla, who sees that something comes and when, but not
what it says. A laptop that was asleep gets them up to an hour late.

*Settings → Lock* asks for your fingerprint, face or PIN when the app starts and when it was away for a minute. It also
hides the app's picture in the list of recent apps. It keeps out somebody who holds your unlocked phone; it does not
encrypt anything beyond what Android does for the whole phone. Reminders still show their text, which Android can hide
on the lock screen. Without a screen lock on the phone, this lock is off too.

## Backups

Every night the server writes the outline to `data/backups`, both as a database and as OPML, and checks that all of it is
there. It keeps the last 14 days and the first backup of each of the last 12 months. Attachments are in `data/files`, and
stay there for 400 days after the last bullet that used them is gone. **In no backup** are the settings in `.env`, the
addresses of your calendars, and the keys for Google, voice notes, LubeLogger, Paperless, Mealie, Homebox and Linkding. After
a restore on a new server, open Swanflowy once in each browser that reminds you.

That is all on one disk. **Give the server a second folder on another disk.** Make it first, for nobody but the
owner that `.env` has as `OWNER`. Then set `BACKUP_FOLDER` in `.env`, and run the installer again:

```sh
sudo mkdir -p -m 700 /mnt/disk2/swanflowy && sudo chown -R 1000:1000 /mnt/disk2/swanflowy
```

Check on the host that the second folder is on another disk. The server can tell if both paths lead to the same
folder, even through a link. Two different folders can still be on the same disk.

Every hour the server copies there what is missing: backups and attachments. It never removes an attachment there.
The server checks the contents of each attachment it copies, and checks again when the copy changes or a week has passed.
If the copy is damaged, only a file with the right contents can replace it.
The server compares the contents of databases and OPML files when copying them, when either file changes, and at least
once a week. If two backups with the same name differ, it warns you and leaves both in place. Check each database with
`check-backup` before choosing one. Even two matching copies can share the same damage.
*Settings → Backups* shows when it last worked, and the app warns you when it does not.

In the folder of the server:

```sh
docker compose exec swanflowy swanflowy backup            # make one now, in both folders
docker compose exec swanflowy swanflowy reset-password    # when you can't get in

# check a backup on the first or second disk
docker compose exec swanflowy swanflowy check-backup /data/backups/<file>.db
docker compose exec swanflowy swanflowy check-backup /backup/backups/<file>.db

# go back to a backup
docker compose stop
docker compose run --rm swanflowy swanflowy restore /data/backups/<file>.db
docker compose start
```

`check-backup` reads the database and checks the size and contents of each attachment it refers to, including those in the
trash. It reads the files again every time, uses only the disk you chose and changes nothing. Replace `<file>.db` with
a name from that disk's `backups` folder. For a missing or damaged file it lists the IDs of the bullets that need it.
Check the other disk or an earlier backup before restoring.

The `restore` command checks the database. Use `check-backup` first to check its attachments too. When the current
database is readable and set up, going back keeps your current access settings. On a fresh installation or when
the database is unreadable, the password, devices, passkeys and agents come from the backup. Review them after
restoring and remove any you no longer use.

Your devices still have what you wrote after the backup. After a plain `restore` they put it in a list called *Newer
versions*, so that you can compare; no agent sees that list. With `--keep-newer` they bring everything up to date again. What
two of them changed in one bullet is merged, or one version goes to that list. The same happens when an older copy of the
`data` folder was put back. Words that were replaced are also in the bullet's *History…*.

**Before another restore, open Swanflowy on every device and wait for *Everything is synced*.** A device that is still
catching up may have a different starting point, and words can be lost. When Swanflowy recognizes this, it keeps the two
copies apart. Check *Newer versions* even with `--keep-newer`. For example, one copy may still have a file that you removed
on another device. Compare the text, notes and files before deleting either copy.

### After a broken disk

1. Install the server on the new disk like the first time, with the same https address as before: your devices and passkeys
   only know that one. Don't choose a password: the old one comes back.
2. Stop the server. Check your chosen backup on the second disk before you copy it. Substitute your own path and
   the actual file name. Keep `BACKUP_FOLDER` unset until recovery is complete.

   ```sh
   docker compose stop
   sudo ls /mnt/disk2/swanflowy/backups
   snapshot=swanflowy-2026-12-25.db
   docker compose run --rm -v /mnt/disk2/swanflowy:/source:ro swanflowy swanflowy check-backup "/source/backups/$snapshot"
   ```

3. If the check passes, copy the folder and check the copy before restoring. In the same shell, use the `OWNER` from
   `.env` and replace `data` on the host with your `DATA_FOLDER` if you set one. Choose an unused name for `data-empty`.

   ```sh
   sudo mv data data-empty &&
     sudo mkdir -m 700 data &&
     sudo cp -r /mnt/disk2/swanflowy/. data/ &&
     sudo chown -R 1000:1000 data &&
     docker compose run --rm swanflowy swanflowy check-backup "/data/backups/$snapshot" &&
     docker compose run --rm swanflowy swanflowy restore --keep-newer "/data/backups/$snapshot" &&
     docker compose up -d
   ```

4. Review who can get in. Open Swanflowy on your devices so they bring what is newer than that backup. Check the
   outline and open an attachment. Set `BACKUP_FOLDER` again, as above, and enter what is in no backup. `data-empty` can go.

**Without a second folder**, a device that you used can bring back what it has: every bullet, and the attachments that were
added or opened there. Install the server as in step 1, open Swanflowy on that device, and enter the setup code and a
password. Until then, don't sign out there, clear the browser's data or remove the app.

## Agents

Under *Settings → Agents* you give each agent access of its own: to only read, to read and add, or to change things too.
The journal and the moments are hidden from them, unless you tick *May see the journal and moments*. The page *Private*
always is. What an agent adds carries its name, and *What they did* in the same place can undo each change, or all that an
agent did in one go. Unless it names a place, its to-dos go to *Inbox*, its notes to *Notes* and its ideas to *Ideas*.
All three levels can open files attached to visible bullets. *Only read* cannot edit the outline. *Read and add* can
add entries and undo its own work. *Read and change* can also edit, complete, move and delete existing bullets. A key
starts without journal access. Turning it on extends the selected level to the journal, including daily plans, check-ins
and moments. *Private* and *Newer versions* stay hidden. Changes to a key take effect on the server once saved.

*Undo all* keeps later edits. Expand the group to inspect the individual changes and the name on each. Undo cannot
retrieve words or files an agent has already read. Removing a key stops its future use after the server confirms it.

Changing the password disconnects all agents unless you untick that; `reset-password` always does.

- An agent that may see the journal can check something in for a day, also when it may only add. The other check-ins of that
  day stay as they are, and so does an answer that you wrote yourself.
- An agent can open what is attached to a bullet that it sees. It gets pictures and text as they are, and for other files, and
  for large ones, a link that works once, within ten minutes.
- An agent that may change things can sort your inbox. Say "Sort my inbox": it shows a table of where it would put each thing
  and why, and moves nothing until you agree. Claude also has this as *Sort the inbox*, behind `/` in Claude Code and behind
  *+* in its apps.
- An agent can take back what it did itself, by the number in the answer, while all that it changed is just as it left it.
  When the server starts again, only you still can.
- When an answer gets lost and the agent asks for the same again within five minutes, nothing is added or completed twice.
- Its search takes words as they are spelled, and asks whether you meant another one. Only yours forgives a typo.

**Programs on your computer or network**, such as Claude Code, Codex, Gemini CLI or a script. Make a key; the page then
shows the command for Claude Code. Give every agent or chat a key of its own: two that share one can overwrite each other's
newer words. On the server itself, this does the same without a browser:
`docker compose exec swanflowy swanflowy add-agent "Claude Code" https://<your server>`. For others, give the address
`https://<your server>/mcp` as an HTTP (streamable) MCP server with the header `Authorization: Bearer <key>`.

**Claude and ChatGPT on the web and phone.** They connect from the internet, so an address that only exists inside your
network or tailnet does not work for them. Give them a public address of their own that passes on only what they need, and set
`PUBLIC_URL=https://agents.example.com`. The page that asks for your password does not have to be on the internet for this.

- **Claude takes a key.** Make one under *Settings → Agents*. [Add a custom connector](https://claude.com/docs/connectors/custom/remote-mcp.md)
  with the address `https://agents.example.com/mcp`, and choose *API key*, sent as `Authorization: Bearer <key>`. Only `/mcp`
  has to be public. In a Cloudflare Tunnel, that is a public hostname with the path `^/mcp$`.
- **ChatGPT wants you to sign in,** and OpenAI offers this
  [for Business, Enterprise and Edu](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt).
  Let the public address send you on to your private one, which needs `https`, for that page. There you say what it may do, with
  your password or a passkey, while your device is in your network or tailnet. With Caddy:

```
agents.example.com {
    @signin path /authorize /oauth/authorize
    redir @signin https://<your private address>/oauth/authorize?{query}
    @agents path /mcp /oauth/register /oauth/token /.well-known/oauth-*
    reverse_proxy @agents 127.0.0.1:8420
}
```

In a Cloudflare Tunnel, the path is `^/(mcp$|oauth/(register|token)$|\.well-known/oauth-)`, and a
[redirect rule](https://developers.cloudflare.com/rules/url-forwarding/) does the rest. Pass on `/api/v1/files/*` too if the links to
attachments should work there; nobody gets a file from it without such a link.

**Without MCP**, the same tools are a web API: `POST /api/v1/<tool>` with JSON. `/api/v1/openapi.json` describes it;
ask for it with the key to see all that this agent can do. `attachment` answers with the file itself.

```sh
curl https://<your server>/api/v1/add -H "Authorization: Bearer <key>" -H "Content-Type: application/json" \
  -d '{"text": "Compare heat pumps", "kind": "idea"}'
```

The tools are `search`, `fetch`, `attachment`, `tasks`, `add`, `update`, `complete`, `move`, `delete` and `undo`. A work date goes into
`due` or behind an `@` in the text, in words such as "every friday 3pm". With `update`, `"due": "none"` clears that date.
A separate line such as `Deadline @2027-04-15` stays in the note. Clients that used `due` to read or change that line
should fetch the note and edit just the deadline there, sending back the full note. Deleted bullets go to
the trash; agents cannot empty it. An agent that can read your outline can also be told things by it: be careful with one that
can write here and also reads mail or web pages of strangers.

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
| `PUBLIC_URL` | from the request | The address agents connect to, when it differs from the one you use yourself. Without a path |

Without Docker, the server itself reads `DATA_DIR`, `BACKUP_DIR`, `HOST` and `PORT` in place of the first ones.

## Development

`npm ci`, then `npm run dev`: the server is on port 8420, and the app on 5173. [CLAUDE.md](CLAUDE.md) has the rules, and the
checks to run before a push.

- `core/` holds the outline and the merging of edits, shared by server and app. A client shows the server's rows plus its
  own unsent edits. The server puts edits in order; the last one wins per field, except that text is merged word by word.
- `server/` is one Node process with a SQLite file and no dependencies outside this repository.
- `app/` is the web app (React), and the Android app around it (Capacitor). `app/android/.../Reminders.java` shows
  reminders without the web part; `PhonePlugin.java` has speech, sharing and the shortcuts; `Lock.java` is the lock.
- `server/src/tools.ts` has the tools for agents; MCP, the web API and its description are all made from them.
- `core/test/sync.test.ts` plays random stories: weeks offline, undo, an emptied trash, a backup that is put back. For a long run:
  `FC_RUNS=20000 npx vitest run core/test/sync.test.ts -t "weeks offline"`. It names the stories in which something was lost;
  with `FC_STORY=9` in place of `FC_RUNS` it plays one of them again, and makes it as short as it can.
- `e2e/older.spec.ts` brings this version together with the last one that is out, and with an old one, as phones do that were
  offline for weeks. `scripts/older.sh` builds those in `~/.cache/swanflowy-older`; without a network it says `NOT CHECKED`.
- `e2e/accessibility.spec.ts` looks at every page with [axe](https://github.com/dequelabs/axe-core), by day and by night, on a
  phone and on a computer. A new page has to be added to the list in it.
- `e2e/speed.spec.ts` compares 30,000 bullets with 900, and has a limit for the size of the app. A comment at each says what to do
  when it is reached.

### The Android app

To build the APK you need Node 24, Java 21 and the Android SDK:

```sh
npm ci
ANDROID_HOME=~/Android/Sdk npm run apk
```

The first build makes a signing key, `app/android/swanflowy.jks` and `app/android/keystore.properties`. Git ignores both.
**Back them up**: Android only accepts an update that is signed with the same key. Without it you have to uninstall the
app first, which also deletes edits that were not synced. Every new APK needs a higher version, see [CLAUDE.md](CLAUDE.md).

### Updates of what it is made with

Once a week, Dependabot opens a pull request with newer versions of the packages and of the GitHub actions
(`.github/dependabot.yml`). Once a month, *Checks* also runs by itself on `main`, and publishes the image again under the same
version, with what was merged since. The Android app only changes with a new version. GitHub stops monthly runs when nothing
has happened in a repository for 60 days, and tells the owner; *Actions → Checks* turns them on again.

### Publishing

When a push to `main` passes all checks and its `version` is new, GitHub publishes the server as
`ghcr.io/lynyrdgrynyrd/swanflowy`, for everyone like this repository, and the Android app on a release page
(`scripts/publish.sh`). For the app, set this up once:

1. Under *Settings → Environments* of the repository, make an environment `release`. Under *Deployment branches and tags*
   choose *Selected branches and tags* and add `main`, so that no other branch can read what is in it.
2. Add the secret `SIGNING_KEY` to that environment: a zip of `swanflowy.jks` and `keystore.properties`, in base64
   (`base64 -w0 key.zip`). Until it is there, only the server is published. After you add it, run *Checks* again on `main`
   under *Actions*, and the app joins the release.

## License

There is none: you may read this, but not reuse it. It comes without any warranty. The packages in it have their own
licenses: see *Licenses* at the bottom of the settings.
