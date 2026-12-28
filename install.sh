#!/bin/sh
# Installs the Swanflowy server with Docker, or updates it. Everything is in one folder: docker-compose.yml, your
# settings in .env, and what you write in data/.
#
#   curl -fsSL https://raw.githubusercontent.com/lynyrdgrynyrd/swanflowy/main/install.sh | sh
#
# It asks for what it needs to know, unless you say it: … | sh -s -- --folder ~/swanflowy --time-zone America/New_York
# With --behind-proxy it only answers a proxy on this machine, such as `tailscale serve`, and nobody else on the network.
set -eu

source=https://raw.githubusercontent.com/lynyrdgrynyrd/swanflowy/main
readme=https://github.com/lynyrdgrynyrd/swanflowy

say() { printf '%s\n' "$@"; }
stop() { say "$@" >&2; exit 1; }

# Asks the person, or takes the suggestion when nobody is there. The script itself may come in through the usual input.
ask() {
  answer=
  if (: < /dev/tty) 2> /dev/null; then
    printf '%s\n[%s] ' "$1" "$2" > /dev/tty
    read -r answer < /dev/tty || true
  fi
  say "${answer:-$2}"
}

time_zone() {
  if [ -n "${TZ:-}" ]; then say "$TZ"
  elif [ -f /etc/timezone ]; then cat /etc/timezone
  elif [ -f /boot/config/ident.cfg ]; then sed -n 's/^timeZone="\(.*\)".*/\1/p' /boot/config/ident.cfg # Unraid
  else readlink /etc/localtime | sed 's|.*/zoneinfo/||'
  fi
}

setting() { sed -n "s/^$1=//p" .env | tail -n 1; }

# Writes a setting into .env, in place of the one that is there.
put() {
  settings=$(grep -v "^$1=" .env || true)
  say "$settings" "$1=$2" > .env
}

# Tries once more, to read what Docker says: the first time it went straight to the screen.
explain() {
  case $(docker compose up -d --no-build --pull never 2>&1 || true) in
    *"fully subnetted"*) stop "" "Docker has no network addresses left on this machine. What to do: $readme#when-docker-has-no-networks-left" ;;
    *"address already in use"* | *"port is already allocated"*)
      stop "" "Another program has the port. Run this again with another one: … | sh -s -- --port 8421" ;;
    *) stop "" "It did not start. The reason is above, or in the log: cd \"$folder\" && docker compose logs" ;;
  esac
}

# All of it is read before anything runs, also when the connection breaks off.
main() {
  folder="" zone="" port="" proxy="" first="" closed=""
  while [ $# -gt 0 ]; do
    case $1 in
      --behind-proxy) proxy=yes ;;
      --folder | --time-zone | --port)
        case ${2:-} in "" | -*) stop "Nothing follows $1." ;; esac
        case $1 in --folder) folder=$2 ;; --time-zone) zone=$2 ;; --port) port=$2 ;; esac
        shift ;;
      *) stop "Unknown: $1. There are --folder, --time-zone, --port and --behind-proxy." ;;
    esac
    shift
  done

  command -v docker > /dev/null || stop "This needs Docker: https://docs.docker.com/get-started/get-docker/"
  docker compose version > /dev/null 2>&1 ||
    stop "This needs Docker Compose. On Unraid, install Compose Manager Plus from the Apps tab; elsewhere: https://docs.docker.com/compose/install/"
  docker info > /dev/null 2>&1 ||
    stop "Docker does not answer. Start it first. When only an administrator may use it, put sudo in front of sh."

  # Where it is best kept, and the user that it runs as.
  if [ -f /etc/unraid-version ]; then best=/mnt/user/appdata/swanflowy owner=99:100
  elif command -v midclt > /dev/null; then best=/mnt/$(zpool list -H -o name | grep -v '^boot-pool$' | head -n 1)/apps/swanflowy owner=568:568 # TrueNAS
  elif [ "$(id -u)" = 0 ]; then best=/opt/swanflowy owner=${SUDO_UID:-1000}:${SUDO_GID:-1000}
  else best=$HOME/swanflowy owner=$(id -u):$(id -g)
  fi
  # Where a NAS of UGREEN or Synology has the folders of other Docker apps.
  if [ -w /volume1/docker ]; then best=/volume1/docker/swanflowy; fi

  running=$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}' swanflowy 2> /dev/null || true)
  [ -n "$folder" ] || folder=${running:-$(ask "Where should Swanflowy keep everything? On a disk of this machine, not on a network share." "$best")}
  case $folder in "~"*) folder=$HOME${folder#"~"} ;; esac
  mkdir -p "$folder"
  cd "$folder"
  folder=$(pwd -P)
  if [ -n "$running" ] && [ "$running" != "$folder" ]; then stop "Swanflowy already runs on this machine, from the folder $running."; fi
  if [ -f swanflowy.db ]; then stop "There is an outline in $folder already, from an installation by hand. Update it where its docker-compose.yml is."; fi
  # Compose creates missing folders. An update must not start an empty outline in place of a missing disk.
  if [ -f .env ] && [ ! -d data ]; then
    path=${DATA_FOLDER-$(sed -En 's/^[[:space:]]*(export[[:space:]]+)?DATA_FOLDER[[:space:]]*[:=][[:space:]]*//p' .env | tail -n 1)}
    case $path in
      "" | "''" | '""' | data | ./data | "$folder/data")
        stop "The data folder $folder/data is missing. Check that the disk is mounted before updating." \
          "To recover from a backup: $readme#after-a-broken-disk" ;;
    esac
  fi

  if [ -d .git ]; then git pull --ff-only
  elif [ -f "$here/install.sh" ]; then cp "$here/docker-compose.yml" .
  else curl -fsSL "$source/docker-compose.yml" -o docker-compose.yml
  fi

  # Answers count at the first start. What is said behind the command counts every time.
  if [ ! -f .env ]; then
    guess=$(time_zone || true)
    [ -n "$zone" ] || zone=$(ask "Your time zone? It decides when a day begins." "${guess:-Etc/UTC}")
    first=yes
  fi
  if [ -n "$zone" ] && [ -d /usr/share/zoneinfo ] && [ ! -f "/usr/share/zoneinfo/$zone" ]; then
    stop "There is no time zone \"$zone\". They look like America/New_York."
  fi
  if [ -n "$first" ]; then
    # Only for the server: on a NAS, other accounts can often read what is in the folders of apps.
    mkdir -p data
    chmod 700 data
    chown "$owner" data
    say "# Your own settings. All that there are: $readme#settings-of-the-server" > .env
    put OWNER "$owner"
  elif [ -n "$(find data -prune -perm -005 2> /dev/null)" ]; then
    # Versions before 0.12 left it as the system makes a folder: open to every account of the machine.
    if chmod 700 data 2> /dev/null; then closed="Other accounts of this machine could read what you wrote, in $folder/data. Now only the server can."
    else closed="Other accounts of this machine can read what you write. To close that: sudo chmod 700 $folder/data"
    fi
  fi
  [ -z "$zone" ] || put TZ "$zone"
  # Another port must not open a server to the network that only listened to this machine.
  listen=$(setting LISTEN)
  listen=${listen:-8420}
  case $listen in *:*) from=${listen%:*}: ;; *) from="" ;; esac
  if [ -n "$proxy" ]; then
    from=127.0.0.1:
    put TRUST_PROXY true
  fi
  if [ -n "$port$proxy" ]; then put LISTEN "$from${port:-${listen##*:}}"; fi

  # PULL is for the tests, which bring a version of their own.
  docker compose up -d --wait --no-build --pull "${PULL:-always}" || explain

  listen=$(setting LISTEN)
  listen=${listen:-8420}
  machine=$(ip route get 1.1.1.1 2> /dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true)
  open="open http://${machine:-localhost}:${listen##*:}"
  https="For the app on a phone or another computer it needs an https address: $readme#reach-it-with-https"
  case $listen:$(setting TRUST_PROXY) in
    127.0.0.1:* | *:true)
      open="open the https address of your proxy, which passes it on to port ${listen##*:} of this machine"
      https="No https address yet? $readme#reach-it-with-https" ;;
  esac
  status=$(docker compose exec -T swanflowy wget -qO- http://127.0.0.1:8420/api/status)
  say ""
  case $status in
    *'"setUp":true'*) say "Swanflowy is up to date and running. To use it, $open." ;;
    *) say "Swanflowy is running. Now $open," "and choose your password with this setup code:" "" \
      "    $(docker compose logs --no-log-prefix | grep -oE '[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}' | tail -n 1)" ;;
  esac
  say "" "Everything is in $folder. Run this again to update it." "$https"
  [ -z "$closed" ] || say "" "$closed"
}

# Next to its docker-compose.yml when it is run from a copy of the repository, and nowhere when it comes from curl.
here=/nowhere
[ "$(basename "$0")" != install.sh ] || here=$(cd "$(dirname "$0")" && pwd -P)
main "$@"
