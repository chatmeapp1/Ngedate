#!/usr/bin/env bash
# Mengunduh AAR Nosmai Effects (proprietary, TIDAK boleh di-commit) dari rilis resmi, memverifikasi SHA-256,
# lalu membongkarnya ke modul native app (modul library Gradle tidak boleh bergantung langsung pada .aar).
# Kunci lisensi (secret NOSMAI_LICENSE_KEY) ditulis ke aset modul; tanpa kunci APK tetap jadi tapi beauty Nosmai mati.
# Pemakaian: .github/scripts/fetch-nosmai-aar.sh <folder android modul>
set -euo pipefail
VER=3.0.7
SHA=8e72c0b7a95fd477c3256d67f1c6721fecd3d3cde43d1ca9078eee895425faa8
URL="https://github.com/nosmai/nosmai_effects_sdk_android/releases/download/v${VER}/nosmai-sdk-${VER}.aar"
DEST="$(realpath -m "${1:?folder android modul}")"
WORK="${RUNNER_TEMP:-/tmp}/nosmai"
rm -rf "$WORK" && mkdir -p "$WORK"
curl -fsSL --retry 4 --retry-delay 5 -o "$WORK/nosmai.aar" "$URL"
echo "$SHA  $WORK/nosmai.aar" | sha256sum -c -
X="$WORK/x"; mkdir -p "$X" && unzip -q "$WORK/nosmai.aar" -d "$X"
rm -rf "$DEST/libs/nosmai-classes.jar" "$DEST/src/main/jniLibs" "$DEST/src/main/assets" "$DEST/consumer-rules.pro"
mkdir -p "$DEST/libs" "$DEST/src/main/assets"
cp "$X/classes.jar" "$DEST/libs/nosmai-classes.jar"
# Hanya arm64-v8a (sama dengan filter ABI app)
mkdir -p "$DEST/src/main/jniLibs" && cp -r "$X/jni/arm64-v8a" "$DEST/src/main/jniLibs/"
if [ -d "$X/assets" ]; then cp -r "$X/assets/." "$DEST/src/main/assets/"; fi
cp "$X/proguard.txt" "$DEST/consumer-rules.pro"
if [ -n "${NOSMAI_LICENSE_KEY:-}" ]; then
  printf '%s' "$NOSMAI_LICENSE_KEY" > "$DEST/src/main/assets/nosmai_license.txt"
  echo "Kunci lisensi Nosmai dipasang dari secret"
else
  echo "::notice::NOSMAI_LICENSE_KEY tidak diisi: beauty Nosmai tidak akan aktif"
fi
ls -l "$DEST/libs"; du -sh "$DEST/src/main/jniLibs" "$DEST/src/main/assets"
