#!/bin/sh
# Ad hoc signing needs no developer identity. Rebuilding can invalidate audio access.
set -eu
cd "$(dirname "$0")"
app="Now playing sound.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
cp Info.plist "$app/Contents/Info.plist"
swiftc -O -o "$app/Contents/MacOS/NowPlayingSound" main.swift
codesign --force --sign - "$app"
echo "built $app"
