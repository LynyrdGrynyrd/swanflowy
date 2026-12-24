#!/usr/bin/env bash
# Builds the Android app and puts it in dist/. Needs Node 24, Java 21 and the Android SDK (ANDROID_HOME).
#
# The first time it makes a signing key in app/android/. KEEP that key (swanflowy.jks and keystore.properties):
# Android only installs an update over the app you have when it is signed with the same key.
set -euo pipefail
cd "$(dirname "$0")/.."
android=app/android

if [ ! -f $android/keystore.properties ]; then
  password=$(node -p "require('crypto').randomBytes(18).toString('base64url')")
  keytool -genkeypair -keystore $android/swanflowy.jks -alias swanflowy -keyalg RSA -keysize 4096 -validity 36500 \
    -storetype PKCS12 -storepass "$password" -dname "CN=Swanflowy"
  (umask 077; printf 'storeFile=swanflowy.jks\nalias=swanflowy\npassword=%s\n' "$password" > $android/keystore.properties)
  echo "Made a new signing key in $android. Back up swanflowy.jks and keystore.properties."
fi

npm run build -w app
(cd app && npx cap sync android)
(cd $android && ./gradlew --console=plain testDebugUnitTest assembleRelease)

version=$(node -p "require('./package.json').version")
mkdir -p dist
cp $android/app/build/outputs/apk/release/app-release.apk "dist/swanflowy-$version.apk"
echo "Built dist/swanflowy-$version.apk"
