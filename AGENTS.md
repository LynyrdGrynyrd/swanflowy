# For agents

**Working on the code:** read [CLAUDE.md](CLAUDE.md). It is for every agent, not only for Claude.

**Installing the server for somebody, and connecting yourself:** follow these steps on the machine that it should run on. The
[README](README.md) has the details of each.

1. **Look first.** Which system is it, does Docker with Compose work, and does Swanflowy run there already? What does https
   there: Tailscale (`tailscale serve status`), `cloudflared`, Caddy, nginx? Which of these run in a container with a network
   of its own? Change nothing of what other apps use.

2. **Ask who has to reach it.** Don't assume Tailscale. [Reach it with HTTPS](README.md#reach-it-with-https) has the steps
   for each.
   - Only their own devices: Tailscale.
   - Any device, without Tailscale on it: their own domain, with a Cloudflare Tunnel or a reverse proxy. Say before they
     choose that the password is the only lock then.
   - Claude or ChatGPT on the web: these can't reach a private address. Give them a public one for
     [only the paths of agents](README.md#agents), and keep the app private.

3. **Install it**, with the folder and the time zone that they want. The README says which folder is best on a NAS. With both
   given, it asks nothing. Leave out `--behind-proxy` when the proxy is not on this machine, or in a container with a network
   of its own, or when they want no https. When another program has port 8420, add `--port <another>`, and have the https
   address lead to that one. Inside the container it is still 8420.

   ```sh
   curl -fsSL https://raw.githubusercontent.com/lynyrdgrynyrd/swanflowy/main/install.sh | sh -s -- --folder ~/swanflowy --time-zone America/New_York --behind-proxy
   ```

4. **Make the https address**, before there is a password. Look at `tailscale serve status` before you add to it: without
   `--https=<another port>` it replaces the app on port 443. Never use `tailscale serve reset`. A command that needs `sudo`
   and a password is for the person to run: give it to them, and wait.

5. **Give them the address and the setup code** that the installer printed. They open the address and choose the password.
   Don't choose it for them, and don't ask for it. This says `"setUp":true` when they are done; run it, and what follows, in
   the folder of the server:

   ```sh
   docker compose exec -T swanflowy wget -qO- http://127.0.0.1:8420/api/status
   ```

6. **Make a key for yourself**, with the name that they will see on what you add, and the address at which you reach the
   server. It may read and add. Put `write` behind it only when they want you to change, move and delete things too.

   ```sh
   docker compose exec -T swanflowy swanflowy add-agent "Claude Code" https://<the address>
   ```

   It prints the key once, and the command that connects Claude Code. Other programs need the address and the key. Keep the
   key out of files that others can read. Then ask for the tasks. When the session that is running does not have the tools
   yet, the next one will. Until then, this shows whether the key works:

   ```sh
   curl https://<the address>/api/v1/tasks -H "Authorization: Bearer <key>" -H "Content-Type: application/json" -d '{}'
   ```

7. **Say what is left for them:** the app on the [phone](README.md#android) and the [laptop](README.md#laptop), and a
   [second disk for the backups](README.md#backups).

To update it later, run the command of step 3 again without anything behind `sh`. The README also says how to
[go back when an update breaks something](README.md#when-an-update-breaks-something), and what to do
[after a broken disk](README.md#after-a-broken-disk).
