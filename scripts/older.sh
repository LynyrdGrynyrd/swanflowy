#!/usr/bin/env bash
# Builds the versions that phones may still have, for e2e/older.spec.ts: the last one that is published, an old one, and
# the last one without tables and the last one with Home. Prints their folders. They stay in a cache outside this repository, so this takes a minute only once for each version.
set -euo pipefail
repository=$(git -C "$(dirname "$0")" remote get-url origin)
half=
trap 'rm -rf "$half"' EXIT
cache=${XDG_CACHE_HOME:-$HOME/.cache}/swanflowy-older
# scripts/publish.sh makes a tag for each version that is out.
tags=$(git ls-remote --tags --refs "$repository" 'v*' | sed 's|.*/||' | sort -V)
last=$(tail -n 1 <<< "$tags")
home=$(awk -F. '$1 == "v0" && $2 < 29 { version=$0 } END { print version }' <<< "$tags")
for version in "${last:?No published version found}" v0.9.0 v0.20.0 "${home:?No Home version found}"; do
  if [ ! -d "$cache/$version" ]; then
    echo "Building $version" >&2
    mkdir -p "$cache"
    half=$(mktemp -d "$cache/half.XXXXXX")
    git -c advice.detachedHead=false clone -q --depth 1 --branch "$version" "$repository" "$half"
    (cd "$half" && npm ci --no-audit --no-fund && npm run build) >&2
    rm -rf "$half/node_modules" "$half/.git"
    mv "$half" "$cache/$version"
  fi
  echo "$cache/$version"
done
