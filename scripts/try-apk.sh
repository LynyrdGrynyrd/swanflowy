#!/usr/bin/env bash
# Starts the Android app on an emulator, with a network and without one, then updates an older app with an unsynced to-do.
# What makes the app small can take out a class that is only looked up by its name. Such an app builds, passes the unit tests,
# and closes when it is opened.
#
# It takes what `./gradlew assembleRelease` made without the signing key, and signs it with one that is thrown away. Needs
# Java, Python 3, the Android SDK (ANDROID_HOME) and a machine with KVM. The first time it downloads an Android of 2 GB.
# To also try a published update, set TEST_SIGNED_UPDATE to the absolute path of its downloaded APK.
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
upgrade() {
  # Start this trial from scratch. Only the in-place update below may follow the edit.
  adb uninstall app.swanflowy
  adb install "$1"
  [ "$(version)" = 1900 ] || stop 'Expected 0.19.0'
  start '0.19.0 without a network'
  tap "$welcome"
  wait_for 60 'Today' shows_words 'Add to-do'
  tap 'Add to-do'
  wait_for 60 'the keyboard for Quick add' keyboard_open
  adb shell input text "$3"
  adb shell input keyevent KEYCODE_ENTER
  # Quick add stays open for a second task. Check the first one on Today, then after a cold start.
  adb shell input keyevent KEYCODE_ESCAPE
  wait_for 60 'the saved to-do' shows_words "$3"
  start 'the to-do after restarting 0.19.0' "$3"

  adb install -r "$2"
  local code
  code=$(version)
  [ "$code" -gt 1900 ] || stop 'The app was not updated'
  is_offline || stop 'The network came back'
  start "the to-do after updating to $code offline" "$3"
  start 'the to-do after restarting the updated app' "$3"
  tap 'Add to-do'
  wait_for 60 'the keyboard after updating' keyboard_open
  adb shell input text "Fresh$3"
  adb shell input keyevent KEYCODE_ENTER
  adb shell input keyevent KEYCODE_ESCAPE
  wait_for 60 'a new to-do while still offline' shows_words "Fresh$3"
  start 'the new to-do after restarting' "Fresh$3"
  is_offline || stop 'The network came back'
}

# A known version of the phone app, before the changes being tested.
curl -fsSL --retry 2 --max-time 90 -o "$temp/old.apk" https://github.com/LynyrdGrynyrd/swanflowy/releases/download/v0.19.0/swanflowy-0.19.0.apk
echo "ef9cae720f2c9cf962256557b78fadb0b8f343438174c8d7ba4a1553fbe89c8f  $temp/old.apk" | sha256sum --check

keytool -genkeypair -keystore "$temp/key.jks" -storetype PKCS12 -storepass throwaway -alias test -keyalg RSA -dname CN=Test
"$signer" sign --ks "$temp/key.jks" --ks-pass pass:throwaway --out "$temp/app.apk" "$apk"
"$signer" verify "$temp/app.apk"
# Only the test copies use this key. Android requires the same signer on both sides of an update.
"$signer" sign --ks "$temp/key.jks" --ks-pass pass:throwaway --out "$temp/test-old.apk" "$temp/old.apk"
"$signer" verify "$temp/test-old.apk"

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
  upgrade "$temp/old.apk" "$TEST_SIGNED_UPDATE" HazelOrchard
fi
upgrade "$temp/test-old.apk" "$temp/app.apk" CiderParcel
