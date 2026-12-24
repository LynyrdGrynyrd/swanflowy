#!/usr/bin/env bash
# Publishes the version in package.json, unless it is out already: the server as an image on ghcr.io, and the Android app
# on a release page. GitHub runs this for `main`, after all checks passed (.github/workflows/checks.yml).
#
# The app is only made when there is a signing key: SIGNING_KEY is a zip with swanflowy.jks and keystore.properties, in
# base64. When the key comes later, the next run adds the app to the release that is there.
#
# With AGAIN=yes, which is once a month, a version that is out gets a new image, on the newest Node and Linux. The release
# and the app stay as they are.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p "require('./package.json').version")
image=ghcr.io/lynyrdgrynyrd/swanflowy
apk=dist/swanflowy-$version.apk
# Android only installs an update that is signed with this key.
certificate=ae021b3819c2056bef3e2b9934bc52d18b389de11bd57ae2b893cde575a97435

# In steps, so that a hiccup at GitHub stops this here, and does not look like a version that is not out yet.
versions=$(gh release list --limit 1000 --json tagName --jq '.[].tagName')
files=
released=no
image_made=no
if grep -qx "v$version" <<< "$versions"; then
  released=yes
  files=$(gh release view "v$version" --json assets --jq '.assets[].name')
fi

# First make everything, then publish it: a mistake in one of the two leaves nothing half out.
if [ $released = no ] || [ "${AGAIN:-no}" = yes ]; then
  image_made=yes
  docker build --pull --platform linux/amd64,linux/arm64 --label org.opencontainers.image.source=https://github.com/lynyrdgrynyrd/swanflowy -t "$image:$version" -t "$image:latest" .
fi

made=()
if [ -z "${SIGNING_KEY:-}" ]; then
  echo "::notice::No signing key, so no Android app. See Publishing in the README."
elif ! grep -qx "$(basename "$apk")" <<< "$files"; then
  zip=$(mktemp)
  base64 -d <<< "$SIGNING_KEY" > "$zip"
  unzip -qo "$zip" swanflowy.jks keystore.properties -d app/android
  rm "$zip"
  unset SIGNING_KEY
  npm run apk
  signer=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)/apksigner
  if ! "$signer" verify --print-certs "$apk" | grep "SHA-256 digest: $certificate" > /dev/null; then
    echo "::error::The app is signed with another key than before. Phones would refuse the update."
    exit 1
  fi
  made=("$apk")
fi

if [ $image_made = yes ]; then
  docker push "$image:$version"
  docker push "$image:latest"
fi
if [ $released = no ]; then
  gh release create "v$version" --target "$(git rev-parse HEAD)" --title "Swanflowy $version" --generate-notes "${made[@]}"
elif [ ${#made[@]} -gt 0 ]; then
  gh release upload "v$version" "${made[@]}"
else
  echo "Version $version is out already."
fi
