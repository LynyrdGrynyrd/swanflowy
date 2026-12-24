#!/bin/sh
# Installs the Swanflowy server with Docker, or updates it. Everything is in one folder: docker-compose.yml, your
# settings in .env, and what you write in data/.
#
#   curl -fsSL https://raw.githubusercontent.com/lynyrdgrynyrd/swanflowy/main/install.sh | sh
#
# It asks for what it needs to know, unless you say it: … | sh -s -- --folder ~/swanflowy --time-zone America/New_York
set -eu

source=https://raw.githubusercontent.com/lynyrdgrynyrd/swanflowy/main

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

# Writes a setting into .env, in place of the one that is there.
put() {
  settings=$(grep -v "^$1=" .env || true)
  say "$settings" "$1=$2" > .env
}

# All of it is read before anything runs, also when the connection breaks off.
main() {
  folder="" zone="" port="" first=""
  while [ $# -gt 0 ]; do
    [ $# -gt 1 ] || stop "Nothing follows $1."
    case $1 in
      --folder) folder=$2 ;;
      --time-zone) zone=$2 ;;
      --port) port=$2 ;;
      *) stop "Unknown: $1. There are --folder, --time-zone and --port." ;;
    esac
    shift 2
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

  running=$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}' swanflowy 2> /dev/null || true)
  [ -n "$folder" ] || folder=${running:-$(ask "Where should Swanflowy keep everything? On a disk of this machine, not on a network share." "$best")}
  case $folder in "~"*) folder=$HOME${folder#"~"} ;; esac
  mkdir -p "$folder"
  cd "$folder"
  folder=$(pwd -P)
  if [ -n "$running" ] && [ "$running" != "$folder" ]; then stop "Swanflowy already runs on this machine, from the folder $running."; fi
  if [ -f swanflowy.db ]; then stop "There is an outline in $folder already, from an installation by hand. Update it where its docker-compose.yml is."; fi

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
    mkdir -p data
    chown "$owner" data
    say "# Your own settings. All that there are: https://github.com/lynyrdgrynyrd/swanflowy#settings-of-the-server" > .env
    put OWNER "$owner"
  fi
  [ -z "$zone" ] || put TZ "$zone"
  [ -z "$port" ] || put LISTEN "$port"

  # PULL is for the tests, which bring a version of their own.
  docker compose up -d --wait --no-build --pull "${PULL:-always}" ||
    stop "" "It did not start. The reason is above, or in the log: cd \"$folder\" && docker compose logs" \
      "When another program has the port, run this again with another one: … | sh -s -- --port 8421"

  listen=$(sed -n 's/^LISTEN=//p' .env | tail -n 1)
  machine=$(ip route get 1.1.1.1 2> /dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true)
  case $listen in 127.0.0.1:*) machine= ;; esac
  listen=${listen:-8420}
  address=http://${machine:-localhost}:${listen##*:}
  status=$(docker compose exec -T swanflowy wget -qO- http://127.0.0.1:8420/api/status)
  say ""
  case $status in
    *'"setUp":true'*) say "Swanflowy is up to date and running: $address" ;;
    *) say "Swanflowy is running. Open it, and choose your password with this setup code:" "" \
      "    $address" "    $(docker compose logs --no-log-prefix | grep -oE '[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}' | tail -n 1)" ;;
  esac
  say "" "Everything is in $folder. Run this again to update it." \
    "For the app on a phone or another computer it needs an https address: https://github.com/lynyrdgrynyrd/swanflowy#reach-it-with-https"
}

# Next to its docker-compose.yml when it is run from a copy of the repository, and nowhere when it comes from curl.
here=/nowhere
[ "$(basename "$0")" != install.sh ] || here=$(cd "$(dirname "$0")" && pwd -P)
main "$@"
