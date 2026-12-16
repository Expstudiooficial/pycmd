#!/bin/sh
# Builds the Android game player template into app/src/main/assets/web/export/player.apk.
set -e
cd "$(dirname "$0")/../.."
gradle --no-daemon -q -Ppycmd.player=1 :player:assembleRelease
cp tools/player/android/build/outputs/apk/release/player-release.apk app/src/main/assets/web/export/player.apk
echo "player.apk: $(wc -c < app/src/main/assets/web/export/player.apk) bytes"
