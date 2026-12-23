# Swanflowy

An endless outline of bullets that lives on your own server. It works in the browser, as an installed app on a laptop,
and as an Android app. Every device holds the whole outline, so it opens at once and works without a connection; edits
are exchanged through the server when there is one.

- Nest without end, zoom into any bullet, collapse, drag, undo
- Notes under bullets, to-dos, hiding what is completed, stars
- Search as you type, `#tags` and `@people`, `is:done`, `has:file` and more
- Mirrors: the same bullet in several places
- Boards: show any bullet's children as columns
- Dates in the text, an agenda, and reminders
- Images and files
- Import and export of OPML and plain text

Press `Ctrl` `/` in the app for all keys and search words.

## Install the server

You need Docker with Compose. On Unraid, install *Compose Manager Plus* from the Apps tab first.

```sh
git clone https://github.com/lynyrdgrynyrd/swanflowy.git
cd swanflowy
mkdir -p data && sudo chown 1000:1000 data
docker compose up -d --build
docker compose logs
```

The log shows a **setup code**. Open `http://<address of the server>:8420`, enter the code and choose a password.

On a NAS, edit `docker-compose.yml` first:

| | Folder (`volumes`) | Owner (`user`) |
| --- | --- | --- |
| Unraid | `/mnt/user/appdata/swanflowy:/data` | `99:100` |
| TrueNAS SCALE | `/mnt/<pool>/apps/swanflowy:/data` | `568:568` |
| Other Linux | `./data:/data` | `1000:1000`, or see `id` |

The folder has to belong to that user (`chown -R 99:100 /mnt/user/appdata/swanflowy`); the log says so when it does not.
Keep it on a local disk or pool: SQLite is not safe on a network share.

To update: `git pull && docker compose up -d --build`.

## Reach it with HTTPS

Over plain `http://` the site works, but browsers then refuse to install it or open it offline, and the Android app does
not connect at all. Use one of these, or both. For either one set `TRUST_PROXY: "true"`, and change the port line to
`"127.0.0.1:8420:8420"` if the proxy runs on the same machine, so that nothing can go around it.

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

On the open internet the password is the only lock, so make it a long one. Guessing is slowed down after five tries. There
is no second factor.

## Laptop

Open the HTTPS address in Chrome or Edge and choose *Install* in the address bar. In Safari: *File → Add to Dock*.

## Android

Copy the APK to the phone and open it; Android asks once whether you allow installing from that source. It needs
Android 8 or later and an up-to-date Android System WebView. The app works on its own. To connect it, enter the HTTPS
address at the start or later under *Settings*; what is on the phone is added to what is on the server.

Reminders come from the phone itself, also when the app is closed. A reminder that you set on another device reaches a
closed app within about 15 minutes, or later when Android is saving battery, so set last-minute ones on the phone.
In a browser, reminders only appear while Swanflowy is open.

To build the APK you need Node 24, Java 21 and the Android SDK:

```sh
npm ci
ANDROID_HOME=~/Android/Sdk npm run apk
```

The first build makes a signing key, `app/android/swanflowy.jks` and `app/android/keystore.properties`. Git ignores both.
**Back them up**: Android only accepts an update that is signed with the same key. Without it you have to uninstall the
app first, which also deletes edits that were not synced. Raise `version` in `package.json` for every new APK.

## Backups

Every night the server writes the outline to `data/backups`, both as a database and as OPML. Attachments are in
`data/files`. Copy the whole `data` folder somewhere else now and then; the backups do not help when the disk is gone.

```sh
docker compose exec swanflowy swanflowy backup            # make one now
docker compose exec swanflowy swanflowy reset-password    # forgotten password; prints a new setup code

# go back to a backup
docker compose stop
docker compose run --rm swanflowy swanflowy restore /data/backups/<file>.db
docker compose start
```

## Bring your outline from WorkFlowy

Export it as OPML there, then use *Settings → Import OPML or text* here. Notes and completed items come along. Files,
mirrors and sharing do not, because they are not in the OPML.

## Settings of the server

| Variable | Default | |
| --- | --- | --- |
| `DATA_DIR` | `/data` | Where everything is kept |
| `PORT`, `HOST` | `8420`, all | Where to listen |
| `TRUST_PROXY` | `false` | Take the visitor's address from the reverse proxy |
| `MAX_UPLOAD_MB` | `95` | Largest attachment. Cloudflare's free plans stop at 100 |
| `TZ` | UTC | Time zone for the nightly backup |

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
  reminders without the web part.
