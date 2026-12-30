#!/usr/bin/env bash
# Starts the Android app on an emulator, with a network and without one, then upgrades older apps offline.
# What makes the app small can take out a class that is only looked up by its name. Such an app builds, passes the unit tests,
# and closes when it is opened.
#
# It takes what `./gradlew assembleRelease` made without the signing key, and signs it with one that is thrown away. Needs
# Java, Python 3, the Android SDK (ANDROID_HOME) and a machine with KVM. The first time it downloads an Android of 2 GB.
# The app and server must be built, and Playwright Chromium installed, as for the browser tests.
# To also try a published update and the four latest releases, set TEST_SIGNED_UPDATE to the absolute path of a published APK.
set -euo pipefail
cd "$(dirname "$0")/.."
apk=app/android/app/build/outputs/apk/release/app-release-unsigned.apk
image='system-images;android-36;google_apis;x86_64'
# On the first page of the app, and nowhere else in Android.
welcome='Use it on this phone only for now'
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
  local end=$((SECONDS + $1)) what=$2
  shift 2
  until "$@"; do
    kill -0 "$emulator" 2> /dev/null || stop "The emulator stopped, while waiting for $what"
    [ $SECONDS -lt $end ] || stop "Timed out waiting for $what"
    sleep 2
  done
  echo "After $SECONDS seconds: $what"
}
has_booted() { [ "$(adb shell getprop sys.boot_completed 2> /dev/null)" = 1 ]; }
is_offline() { adb shell dumpsys connectivity | grep 'Active default network: none' > /dev/null; }
shows_words() {
  local file=/data/local/tmp/screen.xml
  adb exec-out "rm -f $file; uiautomator dump $file >/dev/null 2>&1 && cat $file" > "$temp/screen.xml" || return 1
  grep -F "$1" "$temp/screen.xml" > /dev/null
}
start() {
  adb shell am force-stop app.swanflowy
  adb shell am start -n app.swanflowy/.MainActivity
  wait_for 180 "$1" shows_words "${2:-$welcome}"
}
# Tap the named button that Android just showed, wherever the WebView put it.
tap() {
  local x y
  read -r x y < <(python3 - "$temp/screen.xml" "$1" <<'PY'
import re, sys, xml.etree.ElementTree as xml
for node in xml.parse(sys.argv[1]).iter('node'):
    if sys.argv[2] in (node.get('text'), node.get('content-desc')):
        left, top, right, bottom = map(int, re.findall(r'-?\d+', node.get('bounds')))
        if right > left and bottom > top:
            print((left + right) // 2, (top + bottom) // 2)
            break
PY
  ) || stop "No button for $1"
  adb shell input tap "$x" "$y"
}
version() {
  adb shell dumpsys package app.swanflowy | sed -n 's/.*versionCode=\([0-9]*\).*/\1/p' | head -n 1
}
# The WebView can leave the dialog out of the accessibility dump even when its text field has focus.
keyboard_open() {
  local state
  state=$(adb shell dumpsys input_method) || return 1
  grep -Fq 'packageName=app.swanflowy' <<< "$state" && grep -Eq '(mInputShown|mIsInputViewShown)=true' <<< "$state"
}
# The same numbering as app/android/app/build.gradle.
version_code() { awk -F. '{print ($1 * 100 + $2) * 100 + $3}' <<< "$1"; }
upgrade() {
  local before=$3 task=$4
  # Start this trial from scratch. Only the in-place update below may follow the edit.
  adb uninstall app.swanflowy
  adb install "$1"
  [ "$(version)" = "$(version_code "$before")" ] || stop "Expected $before"
  start "$before without a network"
  tap "$welcome"
  wait_for 60 'Today' shows_words 'Add to-do'
  tap 'Add to-do'
  wait_for 60 'the keyboard for Quick add' keyboard_open
  adb shell input text "$task"
  adb shell input keyevent KEYCODE_ENTER
  # Quick add stays open for a second task. Check the first one on Today, then after a cold start.
  adb shell input keyevent KEYCODE_ESCAPE
  wait_for 60 'the saved to-do' shows_words "$task"
  start "the to-do after restarting $before" "$task"

  install_over "$2" "$before" "$task" "${5:-}"
  tap 'Add to-do'
  wait_for 60 'the keyboard after updating' keyboard_open
  adb shell input text FreshOrder
  adb shell input keyevent KEYCODE_ENTER
  adb shell input keyevent KEYCODE_ESCAPE
  wait_for 60 'a new to-do while still offline' shows_words FreshOrder
  start 'the new to-do after restarting' FreshOrder
  wait_for 60 'the original to-do after adding another' shows_words "$task"
  is_offline || stop 'The network came back'
}

# No uninstall or clearing data between any of the releases on a signed upgrade path.
install_over() {
  local before=$2 task=$3 after=$4 code
  adb shell am force-stop app.swanflowy
  adb install -r "$1"
  code=$(version)
  [ "$code" -gt "$(version_code "$before")" ] || stop "The app was not updated from $before"
  if [ -n "$after" ]; then
    [ "$code" = "$(version_code "$after")" ] || stop "Expected $after after updating"
  fi
  is_offline || stop 'The network came back'
  start "the to-do after updating to $code offline" "$task"
  start 'the to-do after restarting the updated app' "$task"
}

# When the candidate is already out, start one release earlier. Exclude prereleases and newer versions.
repository=https://github.com/LynyrdGrynyrd/swanflowy
releases=$(git ls-remote --tags --refs "$repository.git" 'v*' | sed -nE 's|.*/v([0-9]+\.[0-9]+\.[0-9]+)$|\1|p' | sort -V)
candidate=$(node -p "require('./package.json').version")
previous=$(printf '%s\n' "$releases" "$candidate" | sort -Vu | awk -v target="$candidate" '$0 == target {print last} {last=$0}')
[ -n "$previous" ] || stop "No published version before $candidate"

# As in scripts/publish.sh, check the public certificate before using a downloaded app.
published() {
  local file=$temp/$1.apk
  if [ -f "$file" ]; then return; fi
  curl -fsSL --retry 2 --max-time 90 -o "$file" "$repository/releases/download/v$1/swanflowy-$1.apk"
  "$signer" verify --print-certs "$file" | grep -F 'certificate SHA-256 digest: ae021b3819c2056bef3e2b9934bc52d18b389de11bd57ae2b893cde575a97435'
}
published "$previous"
if [ -n "${TEST_SIGNED_UPDATE:-}" ]; then
  mapfile -t recent < <(tail -n 4 <<< "$releases")
  [ "${#recent[@]}" = 4 ] || stop 'The last four published versions are needed'
  for v in "${recent[@]}"; do published "$v"; done
fi

# Keep the long jump from 0.19.0 as well.
curl -fsSL --retry 2 --max-time 90 -o "$temp/old.apk" "$repository/releases/download/v0.19.0/swanflowy-0.19.0.apk"
echo "ef9cae720f2c9cf962256557b78fadb0b8f343438174c8d7ba4a1553fbe89c8f  $temp/old.apk" | sha256sum --check

keytool -genkeypair -keystore "$temp/key.jks" -storetype PKCS12 -storepass throwaway -alias test -keyalg RSA -dname CN=Test
# Only the test copies use this key. Android requires the same signer on both sides of an update.
test_copy() {
  "$signer" sign --ks "$temp/key.jks" --ks-pass pass:throwaway --out "$temp/$2.apk" "$1"
  "$signer" verify "$temp/$2.apk"
}
test_copy "$apk" app
test_copy "$temp/old.apk" test-old
test_copy "$temp/$previous.apk" test-previous

# Exercise the two bundled apps with the same storage and a second device, before starting the emulator.
echo "Checking offline edits from $previous to $candidate"
unzip -q "$temp/test-previous.apk" 'assets/public/*' -d "$temp/before"
unzip -q "$temp/app.apk" 'assets/public/*' -d "$temp/after"
APK_UPGRADE="$temp" npm run e2e -- firstday.spec.ts -g 'an APK update'

if [ ! -x "$ANDROID_HOME/emulator/emulator" ] || [ ! -d "$ANDROID_HOME/${image//;//}" ]; then
  # Says yes to the licenses.
  timeout 600 "$sdk/sdkmanager" --install emulator "$image" < <(yes) > /dev/null
fi
# A phone with little space, because GitHub's machines have not much left.
if adb devices | grep -q "^$ANDROID_SERIAL[[:space:]]"; then stop "$ANDROID_SERIAL is in use"; fi
timeout 120 "$sdk/avdmanager" create avd --name try --package "$image" --device pixel <<< no
"$ANDROID_HOME/emulator/emulator" -avd try -port $port -accel on -cores 4 -memory 4096 -partition-size 4096 \
  -no-window -gpu swiftshader -no-audio -no-boot-anim -no-snapshot -no-metrics > "$temp/emulator.txt" 2>&1 &
emulator=$!
wait_for 480 'Android to start' has_booted
# A box that says that something else in Android is slow would be in front of the app.
adb shell settings put global hide_error_dialogs 1
adb shell settings put secure show_ime_with_hard_keyboard 1
adb shell svc power stayon true
adb shell wm dismiss-keyguard

adb install "$temp/app.apk"
start 'with a network'
adb shell cmd connectivity airplane-mode enable
wait_for 60 'the network to be gone' is_offline
start 'without a network'
if [ -n "${TEST_SIGNED_UPDATE:-}" ]; then
  upgrade "$temp/old.apk" "$TEST_SIGNED_UPDATE" 0.19.0 HazelOrchard
  echo "Checking the signed upgrades through ${recent[*]}"
  upgrade "$temp/${recent[0]}.apk" "$temp/${recent[1]}.apk" "${recent[0]}" ApricotBasket "${recent[1]}"
  for i in 2 3; do
    install_over "$temp/${recent[i]}.apk" "${recent[i-1]}" ApricotBasket "${recent[i]}"
    wait_for 60 "the second to-do on ${recent[i]}" shows_words FreshOrder
  done
  # Hardware key events through the upgraded WebView. Insert at the start, not just at the end.
  tap 'Add to-do'
  wait_for 60 'the keyboard after the signed upgrades' keyboard_open
  adb shell input text Train
  adb shell input keyevent KEYCODE_MOVE_HOME
  adb shell input text Early
  adb shell input keyevent KEYCODE_ENTER
  adb shell input keyevent KEYCODE_ESCAPE
  wait_for 60 'the word at the beginning' shows_words EarlyTrain
  start 'the edited to-do after the signed upgrades' EarlyTrain
  is_offline || stop 'The network came back'
fi
upgrade "$temp/test-old.apk" "$temp/app.apk" 0.19.0 CiderParcel "$candidate"
upgrade "$temp/test-previous.apk" "$temp/app.apk" "$previous" CherryGrove "$candidate"
