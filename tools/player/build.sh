#!/bin/sh
# Builds player.exe (the Windows game player) with zig: pip install ziglang
set -e
cd "$(dirname "$0")"
python3 make_icon.py .
ZIG="${ZIG:-python3 -m ziglang}"
$ZIG cc -target x86_64-windows-gnu -Os -s -municode -Wl,--subsystem,windows player.c player.rc -o player.exe -ladvapi32 -lshell32 -luser32
rm -f player.pdb
cp player.exe ../../app/src/main/assets/web/export/player.exe
echo "player.exe: $(wc -c < player.exe) bytes"
