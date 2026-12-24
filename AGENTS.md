# For agents

**Working on the code:** read [CLAUDE.md](CLAUDE.md). It is for every agent, not only for Claude.

**Installing the server for somebody, and connecting yourself:** follow these steps on the machine that it should run on.

1. Ask where it should keep everything and for the time zone, unless you know. Then install it. With both given, it asks
   nothing. The [README](README.md#install-the-server) says which folder is best on a NAS.

   ```sh
   curl -fsSL https://raw.githubusercontent.com/lynyrdgrynyrd/swanflowy/main/install.sh | sh -s -- --folder ~/swanflowy --time-zone America/New_York
   ```

2. It prints an address and a setup code. Give both to the person: they open the address and choose the password. Don't choose
   it for them, and don't ask for it. This says `"setUp":true` when they are done; run it, and what follows, in that folder:

   ```sh
   docker compose exec -T swanflowy wget -qO- http://127.0.0.1:8420/api/status
   ```

3. Make a key for yourself, with the name that the person will see on what you add. It may read and add. Put `write` behind
   the name only when they want you to change, move and delete things too.

   ```sh
   docker compose exec -T swanflowy swanflowy add-agent "Claude Code"
   ```

4. It prints the key once, and the command that connects Claude Code. Other programs need the address and the key, see
   [Agents](README.md#agents) in the README. Keep the key out of files that others can read. Then check it: ask for the
   tasks, or add a note that says hello.

5. Tell the person what is left for them: an [https address](README.md#reach-it-with-https), which the app on a phone or another
   computer needs, and a [second disk for the backups](README.md#backups).

To update it later, run the command of step 1 again without anything behind `sh`.
