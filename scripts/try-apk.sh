#!/usr/bin/env bash
# Starts the Android app on an emulator, with a network and without one, and waits until its own words are on the screen.
# What makes the app small can take out a class that is only looked up by its name. Such an app builds, passes the unit tests,
# and closes when it is opened.
#
# It takes what `./gradlew assembleRelease` made without the signing key, and signs it with one that is thrown away. Needs
# Java, the Android SDK (ANDROID_HOME) and a machine with KVM. The first time it downloads an Android of 2 GB.
set -euo pipefail
cd "$(dirname "$0")/.."
apk=app/android/app/build/outputs/apk/release/app-release-unsigned.apk
image='system-images;android-36;google_apis;x86_64'
# On the first page of the app, and nowhere else in Android.
words='Use it on this phone only for now'
sdk=$ANDROID_HOME/cmdline-tools/latest/bin
signer=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)/apksigner
# Not the usual port, so that an emulator which is open already is left alone.
port=5580
export ANDROID_SERIAL=emulator-$port
temp=$(mktemp -d)
export ANDROID_AVD_HOME=$temp
emulator=

adb() { timeout 120 "$ANDROID_HOME/platform-tools/adb" "$@" < /dev/null; }

finish() {
  code=$?
  set +e
  if [ $code != 0 ] && [ -n "$emulator" ]; then
    # adb would wait for one that is gone.
    if kill -0 "$emulator" 2> /dev/null; then
      echo '--- What is on the screen'
      grep -oE '(text|content-desc)="[^"]+"|^ERROR.*' "$temp/screen.xml"
      echo '--- What crashed'
      adb logcat -d -b crash | tail -n 100
      echo '--- The log of the app'
      adb logcat -d | grep -E 'swanflowy|AndroidRuntime|Capacitor|chromium|WebView' | tail -n 200
    fi
    echo '--- The emulator'
    tail -n 40 "$temp/emulator.txt"
  fi
  # At once: nothing in it is worth saving.
  if [ -n "$emulator" ]; then { kill -9 "$emulator"; wait "$emulator"; } 2> /dev/null; fi
  rm -rf "$temp"
  exit $code
}
trap finish EXIT

stop() { echo "::error::$1"; exit 1; }

# wait_for <seconds> <what> <command>: until the command succeeds.
wait_for() {
  local end=$((SECONDS + $1))
  until $3; do
    kill -0 "$emulator" 2> /dev/null || stop "The emulator stopped, while waiting for $2"
    [ $SECONDS -lt $end ] || stop "Waited $1 seconds for $2"
    sleep 2
  done
  echo "After $SECONDS seconds: $2"
}
has_booted() { [ "$(adb shell getprop sys.boot_completed 2> /dev/null)" = 1 ]; }
is_offline() { adb shell dumpsys connectivity | grep 'Active default network: none' > /dev/null; }
shows_words() {
  local file=/data/local/tmp/screen.xml
  # What it says when this fails, such as while the page still changes, goes into the file too.
  adb exec-out "rm -f $file; uiautomator dump $file 2>&1; cat $file" > "$temp/screen.xml" 2>&1
  grep -F "$words" "$temp/screen.xml" > /dev/null
}
start() {
  adb shell am force-stop app.swanflowy
  adb shell am start -n app.swanflowy/.MainActivity
  wait_for 180 "the first page of the app $1" shows_words
}

keytool -genkeypair -keystore "$temp/key.jks" -storetype PKCS12 -storepass throwaway -alias test -keyalg RSA -dname CN=Test
"$signer" sign --ks "$temp/key.jks" --ks-pass pass:throwaway --out "$temp/app.apk" "$apk"
"$signer" verify "$temp/app.apk"

if [ ! -x "$ANDROID_HOME/emulator/emulator" ] || [ ! -d "$ANDROID_HOME/${image//;//}" ]; then
  # Says yes to the licenses.
  timeout 600 "$sdk/sdkmanager" --install emulator "$image" < <(yes) > /dev/null
fi
# A phone with little space, because GitHub's machines have not much left.
timeout 120 "$sdk/avdmanager" create avd --name try --package "$image" --device pixel <<< no
"$ANDROID_HOME/emulator/emulator" -avd try -port $port -accel on -cores 4 -memory 4096 -partition-size 4096 \
  -no-window -gpu swiftshader -no-audio -no-boot-anim -no-snapshot -no-metrics > "$temp/emulator.txt" 2>&1 &
emulator=$!
wait_for 480 'Android to start' has_booted
# A box that says that something else in Android is slow would be in front of the app.
adb shell settings put global hide_error_dialogs 1
adb shell svc power stayon true
adb shell wm dismiss-keyguard

adb install "$temp/app.apk"
start 'with a network'
adb shell cmd connectivity airplane-mode enable
wait_for 60 'the network to be gone' is_offline
start 'without a network'
