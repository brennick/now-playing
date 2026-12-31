#!/bin/sh
# Builds the cover helper beside its source. Needs Apple's command line tools (swiftc).
# macOS ties the Music permission to the exact build, so after a rebuild it asks again.
set -eu
cd "$(dirname "$0")"
app="Now playing cover.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
cp Info.plist "$app/Contents/Info.plist"
swiftc -O -o "$app/Contents/MacOS/NowPlayingCover" main.swift
echo "built $app"
