#!/usr/bin/env bash
# Membuild AAR GPUPixel (Apache 2.0) dari commit yang dipatok dan menaruhnya di modul native app.
# AAR dibongkar (classes.jar, jni, assets) ke modul native karena modul library Gradle tidak boleh bergantung langsung pada file .aar.
# Pemakaian: .github/scripts/build-gpupixel-aar.sh <folder android modul>
set -euo pipefail
REF=ef552bf8ce2d0d41fa9b979bfb5c7cf79374ca88
DEST="$(realpath -m "${1:?folder android modul}")"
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
AAR="$WORK/src/android/java/gpupixel/build/outputs/aar/gpupixel-release.aar"
X="$WORK/aar-extract"
rm -rf "$X" && mkdir -p "$X" && unzip -q "$AAR" -d "$X"
echo "Isi AAR:"; (cd "$X" && find . -maxdepth 2 | sort | head -40)
rm -rf "$DEST/libs/gpupixel-classes.jar" "$DEST/src/main/jniLibs" "$DEST/src/main/assets"
mkdir -p "$DEST/libs"
cp "$X/classes.jar" "$DEST/libs/gpupixel-classes.jar"
# Hanya arm64-v8a (sama dengan filter ABI app)
if [ -d "$X/jni" ]; then mkdir -p "$DEST/src/main/jniLibs" && cp -r "$X/jni/arm64-v8a" "$DEST/src/main/jniLibs/"; fi
if [ -d "$X/assets" ]; then mkdir -p "$DEST/src/main/assets" && cp -r "$X/assets/." "$DEST/src/main/assets/"; fi
ls -lR "$DEST/libs" "$DEST/src/main/jniLibs" | head -20
du -sh "$DEST/src/main/assets" 2>/dev/null || true
