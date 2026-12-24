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
- A log of something that repeats, such as a filter to change: *Keep a log* in its menu puts a bullet *Log* in it. From then on,
  each time you finish it adds the date there, and you can write behind it what it cost
- The appointments of your calendars on *Today* and in *Upcoming*, only to look at: from Google, Outlook.com, iCloud and others
- *Today* also asks one thing at most, such as a moment with someone you wrote nothing about for a month. When it has
  nothing to ask, it shows what you wrote on this day in earlier years. *Not today* takes it away until tomorrow
- From 5pm it offers to [close the day](#close-the-day): what is left, and three things for tomorrow
- *Ideas*: what you are curious about, not what you have to do. One that you left alone for long comes back with a question
- *Journal*: check in with a tap on *Today* (a mood, a habit, a count, minutes of exercise), answer a question of your own in
  a line, and look back on it all
- *Focus*, a tap at the top right: only the page, with music of your own if you like
- *Trends*: every check-in by the week or the month, and how your goals are going
- Links: save the page you are reading, or twenty open tabs at once. They get their titles by themselves,
  and with a key from OpenAI also a tag and a line about the page
- Pages for your goals, for what matters to you, and for little moments with someone, such as a child
- Fill-ups: the car's odometer, gallons and price in ten seconds at the pump, handed on to LubeLogger if you have that
- A private page that no agent sees, with pages ready to fill in: for a sitter, an emergency binder, the house, and your plans
- Any page as one file, for somebody who does not have Swanflowy: every browser opens it, and prints it
- Voice notes, turned into text by the phone itself or by a service such as OpenAI
- Agents: an MCP server and a web API, with access per agent and undo for everything they do
- Notes under bullets, hiding what is completed, stars
- Select several bullets to move, complete or delete them together: by dragging across them, or on a phone with *Select
  several* in a bullet's menu
- *History…* after *More…* in a bullet's menu: what it said before, for a year, to put back
- Search as you type, also for words that are spread over a list and what is in it, and with a typo; `#tags` and `@people`, `is:done`,
  `has:file` and more. *Keep this search* puts one that you need again in the menu, under a name of its own
- Links between bullets with `[[`; an opened bullet shows what links to it
- Mirrors: the same bullet in several places
- Boards: show any bullet's children as columns
- Images and files
- Paste from web pages and documents: lists stay nested, and links and headings stay. `Ctrl` `Shift` `V` pastes only the text
- Import from Todoist, Google Keep and WorkFlowy, and a journal from a spreadsheet; export as OPML or plain text,
  and the journal for a spreadsheet
- A copy of everything in one file, photos included, that Swanflowy can bring back
- Sign in with a [passkey](#passkeys) in place of the password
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
[AGENTS.md](AGENTS.md). The password is yours to choose.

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

### When Docker has no networks left

On a machine with many Docker apps, the start can end with *all predefined address pools have been fully subnetted*. Then
give Swanflowy a small range of its own, in a file `docker-compose.override.yml` next to `docker-compose.yml`. Choose one
that `ip route` does not show on that machine:

```yaml
networks:
  default:
    ipam:
      config:
        - subnet: 10.123.45.0/28
```

Then run the installer again. It leaves this file alone.

## Reach it with HTTPS

Over plain `http://` the site works, but your password crosses the network unprotected, browsers refuse to install the site
or open it offline, and the Android app does not connect at all. So do this before you choose the password. Who has to
reach it?

| | |
| --- | --- |
| Only your own devices | Tailscale |
| Any device, without Tailscale on it | Your own domain, with a Cloudflare Tunnel or a reverse proxy. **The password is then the only lock**, until you [only allow passkeys](#passkeys) |
| Only agents on the web, such as Claude and ChatGPT | A public address with [nothing but what they need](#agents) |

You can combine them, such as Tailscale for yourself and a tunnel for agents.

If what you choose runs on the same machine, run the installer with `--behind-proxy`. It sets `TRUST_PROXY=true` and
`LISTEN=127.0.0.1:8420` in `.env`, so that nothing can go around it. If it runs on another machine, or in a container with a
network of its own, it can't reach that `127.0.0.1`. Then set only `TRUST_PROXY=true`, and point it at the address of this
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
`http://127.0.0.1:8420`. That works when `cloudflared` runs on the machine itself, or in a container with
`network_mode: host`.

- Don't put Cloudflare Access in front of it: the Android app and agents can't get past its sign-in page. *Bot Fight Mode*
  can stop agents too.
- Cloudflare takes uploads of up to 100 MB on its free plan, so leave `MAX_UPLOAD_MB` below that.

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

On the open internet the password is the only lock, so make it a long one, or [only allow passkeys](#passkeys). There is no
second factor for the password. Guessing is slowed down after five tries, for each visitor and for whole networks. Without
`TRUST_PROXY` all visitors count as one, and somebody who guesses can keep you out too; the log says so when it is missing.

## Passkeys

*Settings → Passkeys → Add a passkey* lets you sign in with your fingerprint, your face or a PIN in place of the password.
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
- **When a phone is lost**, remove it under *Signed-in devices*, and its passkey under *Passkeys*. Changing the password
  signs out every other device, but passkeys go on working.
- **When you can't get in**, `reset-password` on the server removes the password and all passkeys, and prints a new setup
  code. See [Backups](#backups) for the command.

## Laptop

Open the HTTPS address in Chrome or Edge and choose *Install* in the address bar. In Safari: *File → Add to Dock*.

To save the web page you are reading, drag *Save to Swanflowy* from *Settings → Save a web page* to your bookmarks bar
once. It opens quick add with the title, the link, and the text you selected on that page.

## Links

What you share with the app goes to *Ideas* when it is nothing but links, and each link becomes an idea of its own. So you can
clear out a phone full of tabs: in Chrome, open the tabs, choose *Select tabs* in the menu, then *Share tabs*, and pick
Swanflowy. A list of links that you paste into quick add as an idea works the same. A page that is an open idea already is not
added twice. *Links* at the top of *Ideas* shows only these.

An idea that is only an address gets the title of its page. Your server opens the page once for that, a few seconds after it
got the idea; the site sees a visit from the server's address, and nothing about you. It only goes to addresses on the
internet, never to one inside your network, and it leaves out what is in the journal, the moments and the private page. Some
sites do not tell their title to a server; an idea for one of those keeps the address. Sharing the page itself, from its own
app or with the bookmark, brings the title along. *Settings → Links* turns this off.

With a key from OpenAI, the same one as for [voice notes](#voice-notes), each link can also get a tag and a line about the
page. This is off until you turn it on in the same place. Then your server sends the title and the first words of the page to
OpenAI, which [does not train on them, but may keep them for up to 30 days](https://developers.openai.com/api/docs/guides/your-data).
It never sends the address, your notes or your tags: the server itself picks from the answer the tags that you use already, or
one new one. A page that anybody can open who knows its address, such as a shared document, is sent like any other. Links that
have a tag or a note are left alone. In December 2026, about forty pages cost a cent. *What they did* under *Settings → Agents*
undoes one, or all of them at once.

## Calendars

Under *Settings → Calendars* you enter the address of a calendar, and its appointments are on *Today*, and for the next four
weeks in *Upcoming*. Nothing is written back. Any address of a calendar in the iCal format (`.ics`) works, also one inside your
network:

- **Google Calendar**: on a computer, open the settings, click the calendar, and copy the *Secret address in iCal format* under
  [*Integrate calendar*](https://support.google.com/calendar/answer/37648). At work or school it may be switched off.
- **Outlook.com**: *Settings → Calendar → Shared calendars → Publish a calendar*, and copy the ICS link.
- **iCloud**: at icloud.com, turn on *Public Calendar* for the calendar, and copy the link.

Whoever has such an address sees the calendar. So the server keeps it in `data/calendars.json`, which only the server can read
and which is not part of the nightly backups, and never shows it again. Agents see neither the address nor the appointments.

The server asks for a calendar again when it is older than 15 minutes and you have the app open. How soon a change is there also
depends on the provider. Each device keeps the last answer, for when there is no connection. A rule for repeating that hardly
any calendar app makes, such as "in week 20 of every year", shows only the first time.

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

## Close the day

After the shutdown ritual of Cal Newport: five minutes at the end of the day, so that the evening is free. *Today* offers it
from 5pm, on the weekend too, and *Close the day…* below the to-dos starts it at any other time. One step comes after the
other, and only those that have something to show:

1. What is left of today: done, tomorrow, another day, or let it go. That takes only the date away. What repeats is skipped
   until the next time
2. A look at the newest in the inbox
3. Three for tomorrow. They get that date and priority 1, so they come first on *Today* in the morning, after what has a time.
   What has both already is one of the three; tap it to put something else first, and it stays for tomorrow with priority 2
4. The check-ins and questions of the [journal](#journal) that are still open

*Next* passes over a step, and *Stop here* keeps what you did until then. There is no reminder, and nobody counts the days
that you did not close. That a day is closed is only known on the device where you did it.

## Journal

Open *Journal* and choose what to check in: that you did it, how many, how much, how it was (five faces), or an answer in
words, with a goal if you like. From then on they are on the *Today* page, one tap each, with a place to write about the
day. The *Journal* page has a calendar in the colors of one check-in, by month or a whole year, with how its goal is going
and the days in words. With a goal of *at most*, the days over it are orange.
Click a day there to read it, or to fill it in later; a dot means that something was written.
When a check-in is clearly higher or lower on days with another one, it says so. That is not proof that one causes the other.

A check-in *in words* is a question that you answer in a line, such as "What are you grateful for today?". One of those to
begin with is after *Homework for Life* by Matthew Dicks: if you had to tell a five-minute story about today, what moment
would you choose? Choose a question on the *Journal* page to read only its answers, one day after the other.

*Trends* has a chart for each check-in, over twelve weeks or twelve months and by day of the week, with how often you kept
its goal, for how long in a row, and the last four weeks next to the four before.

It is all made of ordinary bullets, so search, sync, export and backups include it. A day is a bullet in the list
*Journal*, with its check-ins as tags in the note, such as `#mood:4 #walk #sleep:7.5`; `#mood:4` in the search box finds
those days. What can be checked in is the list *Check-ins*: search for it, and move its bullets to change their order.

Agents do not see any of this until you allow it for each one under *Settings → Agents*. It is not encrypted in any
other way than the rest of the outline. On the phone, the lock under *Settings* covers all of it.

### The weather

Choose a town under *Settings → Weather*, and your server adds the weather there to each day of the journal that has something
in it, within an hour after the day is over: sun, clouds, fog, rain, snow or storm, and the highest temperature in °F. *Trends*
then shows whether your mood goes along with it. The last three months are filled in at once, and so is a day that you write
in later, up to 92 days back. On a trip it is still the weather at home.

These are check-ins like any other, such as `#rain #daily-high:71`. What you take out of a day stays out, and a day where you
typed the weather yourself is left as it is. A check-in has no numbers below zero, so on a day that cold there is only the word.

[Weather data by Open-Meteo.com](https://open-meteo.com/), which is free for personal use, under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); the word is made from its numbers. The names of places are from
[GeoNames](https://www.geonames.org/). Open-Meteo hears which place it is about and how many days back, from the address of
your server, and [may keep that for up to 90 days](https://open-meteo.com/en/terms).

## Focus

The button at the top right leaves only the page, for writing in peace. `Esc`, Back on a phone, or the × in the same corner
ends it.

Music goes with it when you have chosen some: attach songs to a bullet, or to several inside one, and choose *Play as music*
in its menu. From then on Focus plays them on that device, in a random order, until you pause it. It goes on when you open
another page or end Focus, and waits while you speak or play a recording. Songs that were played before also play without a
connection, for as long as there is room for them. The buttons of a lock screen or a headset work in a browser, but not in
the Android app. The lock of the app covers the page, not the music.

## Goals, values and moments

*Add a page…* in the menu adds what not everybody wants:

- **Goals**: what you want to get done, with the goals of your check-ins on top
- **Values**: what matters to you
- **Moments**: a page for each person, for the little things that you want to keep: a line, a photo, your voice. Each has its
  date. The microphone there keeps the recording itself, and adds what you said in words when
  [a service](#voice-notes) can write it down

*Goals* and *Values* begin with *Mine* and *Ours*, which you can change like any other bullet. All of these can be deleted in
the menu behind their title. *Goals* and *Values* come back as they were when you add them again, for as long as they are in
the *Trash*. Agents do not see the moments, unless you allow them to see the journal.

**A new year.** From December 26 until the end of January, *Today* offers to begin again with your goals and your values. *Start
a new year* in the menu behind their title does it at another time, once a year. What is there goes under the old year, folded,
with all that is in it. You begin with only the headings, or with a copy to change; dates, and what is done already, stay with
the old year. The goals of your check-ins go on as they were.

## Fill-ups

*Add a page… → Fill-ups* makes a list for your car, with a line for each time at the pump, such as
`41,200 mi · 11.3 gal · $38.00 · Dec 24, 2026`. From then on *Fill-up* is in quick add, and a button for it is on the page of
the car. It takes the car of last time, asks when the odometer went back, and works without a connection. The lines are
ordinary bullets. One that you change by hand still counts for as long as it has this form.

Do you run [LubeLogger](https://lubelogger.com)? Enter its address and a key under *Settings → LubeLogger*, and choose the
list of each car. Your server then hands on every fill-up in it, also those from before, and adds *In LubeLogger* to the line.
It sends each one once, however often the line is changed, moved or copied after that, and what you change here later does not
change it there. A copy says *In LubeLogger* too: take that out if you made it to write down another fill-up. LubeLogger may be
at home, over `http`. Fill-ups in *Private* are not sent. What connects a list with a car is the link in its note.

The key is kept in `data/lubelogger.json`, which only the server can read and which is not part of the nightly backups. This
was tried with LubeLogger 1.7.5.

## The private page, and pages to give away

*Private*, also under *Add a page…*, is for what no agent is to see. There is no setting that shows it to one. It is not
encrypted: who can read the server's disk or its backups can read it, so passwords belong in a password manager.

*Ready to fill in*, in the same place, puts a page there that asks for what is worth writing down: *For a sitter*, an
*Emergency binder* after [Ready.gov](https://www.ready.gov/financial-preparedness), and *House*, with what is in it and what
needs care now and then. *Plans* has a place for this quarter and this week, and *Plan the week* with its steps, for every
Sunday evening; tap its date for another day. They are ordinary bullets: change them as you like, and move one out of
*Private* when an agent may help with it.

*Share as a file* in the menu of any bullet makes one file of it and all that is in it. It opens in every browser, on any
phone, without a connection, and prints well. Phone numbers in it can be tapped. Pictures are in it, made smaller and without
the place where they were taken, and other files up to 18 MB together. It is a copy: what you change later is not in it, and
you can't take it back.

## Backups

Every night the server writes the outline to `data/backups`, both as a database and as OPML. It keeps the last 14 days
and the first backup of each of the last 12 months. Attachments are in `data/files`, and stay there for 400 days after
the last bullet that used them is gone. After writing a backup the server opens it and counts what is in it. One that is
damaged or not complete is not kept, and an hour later the server tries again.

That is all on one disk. **Give the server a second folder on another disk.** Make it first, for nobody but the
owner that `.env` has as `OWNER`. Then set `BACKUP_FOLDER` in `.env`, and run the installer again:

```sh
sudo mkdir -p -m 700 /mnt/disk2/swanflowy && sudo chown 1000:1000 /mnt/disk2/swanflowy
```

Every hour the server copies there what is missing: backups and attachments. It never removes an attachment there.
*Settings → Backups* shows when it last worked, and the app warns you when it does not.

In the folder of the server:

```sh
docker compose exec swanflowy swanflowy backup            # make one now, in both folders
docker compose exec swanflowy swanflowy reset-password    # forgotten password or lost passkey; prints a new setup code

# go back to a backup
docker compose stop
docker compose run --rm swanflowy swanflowy restore /data/backups/<file>.db
docker compose start

# after a broken disk: copy the second folder's `files` and `backups` into an empty data folder first
docker compose stop
docker compose run --rm swanflowy swanflowy restore --keep-newer /data/backups/<file>.db
docker compose up -d
```

Going back to a backup changes the outline, not who may get in: devices, passkeys and agents that you removed since stay out.
Your devices still have what you wrote after the backup. After a plain `restore` they put it in a list called *Newer
versions*, so that you can compare; with `--keep-newer` they bring everything up to date again. The same happens when
the server notices that an older copy of the `data` folder was put back. No agent sees that list, because some of it can
come from the page *Private*.

## Agents

Under *Settings → Agents* you give each agent access of its own: to only read, to read and add, or to change things too.
The journal and the moments are hidden from them, unless you tick *May see the journal and moments*. The page *Private*
always is. What an agent adds carries its name, and *What they did* in the same place can undo each change, or all that an
agent did in one go. Unless it names a place, its to-dos go to *Inbox*, its notes to *Notes* and its ideas to *Ideas*. Changing the password disconnects all agents unless you untick that;
`reset-password` always does.

- An agent that may see the journal can check something in for a day, also when it may only add. The other check-ins of that
  day stay as they are, and so does an answer that you wrote yourself.
- An agent can open what is attached to a bullet that it sees. It gets pictures and text as they are, and for other files, and
  for large ones, a link that works once, within ten minutes.

**Programs on your computer or network**, such as Claude Code, Codex, Gemini CLI or a script. Make a key; the page then
shows the command for Claude Code. On the server itself, this does the same without a browser:
`docker compose exec swanflowy swanflowy add-agent "Claude Code" https://<your server>`. For others, give the address
`https://<your server>/mcp` as an HTTP (streamable) MCP server with the header `Authorization: Bearer <key>`.

**Claude and ChatGPT on the web and phone.** Add a custom connector with the address `https://<your server>/mcp`. It
opens a page of your server that asks for your password or a passkey, and what it may do. These connect from the internet,
so an address that only exists inside your network or tailnet does not work for them. To keep the rest private, give them a
public address of their own that passes on only what they need. In a Cloudflare Tunnel, that is a public hostname with this
as its path: `^/(mcp$|oauth/|\.well-known/oauth-)`. With Caddy:

```
agents.example.com {
    @agents path /mcp /oauth/* /.well-known/oauth-*
    reverse_proxy @agents 127.0.0.1:8420
}
```

Set `PUBLIC_URL=https://agents.example.com` for this. Pass on `/api/v1/files/*` too if the links to attachments should work
there; nobody gets a file from it without such a link. A proxy that asks for a sign-in of its own, such as Cloudflare Access,
has to leave it out for these paths. The page that asks for your password is on the internet then.

**Without MCP**, the same tools are a web API: `POST /api/v1/<tool>` with JSON. `/api/v1/openapi.json` describes it;
ask for it with the key to see all that this agent can do. `attachment` answers with the file itself.

```sh
curl https://<your server>/api/v1/add -H "Authorization: Bearer <key>" -H "Content-Type: application/json" \
  -d '{"text": "Compare heat pumps", "kind": "idea"}'
```

The tools are `search`, `fetch`, `attachment`, `tasks`, `add`, `update`, `complete`, `move` and `delete`. A date goes into `due`, in words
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

You can add several keys and services. The first one is used, and the next one when that does not work, for example because
its credit is used up; the settings show what went wrong last time.

The keys are kept in `data/voice.json`, which only the server can read and which is not part of the nightly backups.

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
column with words is added to the text. A question has its answers in a column such as `Thanks (words: What was good?)`.
Days that you already have only get what they miss, so the same file can be imported twice.

*Settings → Copy and export → Export the journal* makes such a file of yours, and importing it brings back every day. Not in
it are photos, files, voice notes, stars, and when something was written or done; quotes and code become ordinary bullets, and
what the note of a day says besides its check-ins becomes one too. In front of a cell that begins with `=`, `+`, `-` or `@`
stands a `'`, so that no spreadsheet takes it for a formula. The import takes it off again. Dates have to stay like
2026-12-31 when you save the file: Excel likes to change them.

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
- `core/test/sync.test.ts` plays random stories: weeks offline, undo, an emptied trash, a backup that is put back. For a long run:
  `FC_RUNS=20000 npx vitest run core/test/sync.test.ts -t "weeks offline"`. It names the stories in which something was lost;
  with `FC_STORY=9` in place of `FC_RUNS` it plays one of them again, and makes it as short as it can.
- `e2e/older.spec.ts` brings this version together with the last one that is out, and with an old one, as phones do that were
  offline for weeks. `scripts/older.sh` builds those in `~/.cache/swanflowy-older`; without a network it says `NOT CHECKED`.
- `e2e/accessibility.spec.ts` looks at every page with [axe](https://github.com/dequelabs/axe-core), by day and by night, on a
  phone and on a computer. A new page has to be added to the list in it.
- `e2e/speed.spec.ts` compares 30,000 bullets with 900, and has a limit for the size of the app. A comment at each says what to do
  when it is reached.
- GitHub runs all tests on every push (`.github/workflows/checks.yml`). It also builds the Android app, without the
  signing key, and installs the server with Docker Compose as described above.
- `docs/knots.md` lists the knots that were untangled in the code, and the ones left as they are.

### Updates of what it is made with

Once a week, Dependabot opens a pull request with newer versions of the packages and of the GitHub actions, when there are
any (`.github/dependabot.yml`). The checks run on it, and merging it is up to the owner. Once a month, *Checks* also runs by
itself on `main`. When everything passes, it publishes the image again under the same version, with the newest Node and Linux,
and with what was merged since. The Android app only changes with a new version. GitHub stops monthly runs when nothing has
happened in a repository for 60 days, and tells the owner; *Actions → Checks* turns them on again.

### Publishing

When a push to `main` passes all checks and its `version` is new, GitHub publishes the server as
`ghcr.io/lynyrdgrynyrd/swanflowy`, for everyone like this repository, and the Android app on a release page
(`scripts/publish.sh`). For the app, set this up once:

1. Under *Settings → Environments* of the repository, make an environment `release`. Under *Deployment branches and tags*
   choose *Selected branches and tags* and add `main`, so that no other branch can read what is in it.
2. Add the secret `SIGNING_KEY` to that environment: a zip of `swanflowy.jks` and `keystore.properties`, in base64
   (`base64 -w0 key.zip`). Until it is there, only the server is published. After you add it, run *Checks* again on `main`
   under *Actions*, and the app joins the release.
