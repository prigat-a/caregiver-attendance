#!/bin/zsh
# Rebuild after changing files in www/: an APK to install directly and an AAB for Google Play.
# Before uploading a new AAB to Play, raise versionCode in android/app/build.gradle.
set -e
cd "$(dirname "$0")"
export JAVA_HOME=${JAVA_HOME:-/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home}
export ANDROID_HOME=${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}
export PATH=$JAVA_HOME/bin:$PATH
npx cap sync android
(cd android && ./gradlew assembleRelease bundleRelease -q)
out=android/app/build/outputs/apk/release
mkdir -p dist
if [ -f $out/app-release.apk ]; then cp $out/app-release.apk dist/caregiver-attendance.apk
else cp $out/app-release-unsigned.apk dist/caregiver-attendance-unsigned.apk; echo "No signing/keystore.properties – the APK is unsigned"; fi
[ -f android/app/build/outputs/bundle/release/app-release.aab ] && cp android/app/build/outputs/bundle/release/app-release.aab dist/caregiver-attendance.aab
echo "APK: $(ls -t $(pwd)/dist/*.apk | head -1)"
echo "AAB: $(pwd)/dist/caregiver-attendance.aab"
