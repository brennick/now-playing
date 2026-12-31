#!/bin/sh
# Rebuilding can invalidate the Automation grant for the previous binary.
set -eu
cd "$(dirname "$0")"
app="Now playing cover.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
cp Info.plist "$app/Contents/Info.plist"
swiftc -O -o "$app/Contents/MacOS/NowPlayingCover" main.swift
echo "built $app"
