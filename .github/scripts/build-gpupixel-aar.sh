#!/usr/bin/env bash
# Membuild AAR GPUPixel (Apache 2.0) dari commit yang dipatok dan menaruhnya di modul native app.
# Pemakaian: .github/scripts/build-gpupixel-aar.sh <tujuan.aar>
set -euo pipefail
REF=ef552bf8ce2d0d41fa9b979bfb5c7cf79374ca88
DEST="$(realpath -m "${1:?tujuan aar}")"
WORK="${RUNNER_TEMP:-/tmp}/gpupixel"
rm -rf "$WORK"
git clone --quiet https://github.com/pixpark/gpupixel "$WORK"
git -C "$WORK" checkout --quiet "$REF"
SDKM="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
yes | "$SDKM" --licenses >/dev/null || true
"$SDKM" "platforms;android-31" "ndk;23.2.8568313" "cmake;3.18.1" "build-tools;30.0.3"
# Gradle proyek GPUPixel masih butuh JDK 11
J11="${JAVA_HOME_11_X64:?JDK 11 tidak ada di runner}"
(cd "$WORK" && JAVA_HOME="$J11" PATH="$J11/bin:$PATH" ./script/build_android.sh)
mkdir -p "$(dirname "$DEST")"
cp "$WORK"/src/android/java/gpupixel/build/outputs/aar/gpupixel-release.aar "$DEST"
ls -l "$DEST"
