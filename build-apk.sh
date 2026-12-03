#!/bin/zsh
# Rebuild the APK after changing files in www/
set -e
cd "$(dirname "$0")"
export JAVA_HOME=${JAVA_HOME:-/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home}
export ANDROID_HOME=${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}
export PATH=$JAVA_HOME/bin:$PATH
npx cap sync android
(cd android && ./gradlew assembleRelease -q)
out=android/app/build/outputs/apk/release
mkdir -p dist
if [ -f $out/app-release.apk ]; then cp $out/app-release.apk dist/caregiver-attendance.apk
else cp $out/app-release-unsigned.apk dist/caregiver-attendance-unsigned.apk; echo "No signing/keystore.properties – the APK is unsigned"; fi
echo "APK: $(ls -t $(pwd)/dist/*.apk | head -1)"
