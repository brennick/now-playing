#!/bin/sh
# Builds the sound helper beside its source. Needs Apple's command line tools (swiftc).
# Signed to run only on this Mac (no key, no keychain). macOS ties the audio permission to the
# exact build, so after a rebuild it asks again.
set -eu
cd "$(dirname "$0")"
app="Now playing sound.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
cp Info.plist "$app/Contents/Info.plist"
swiftc -O -o "$app/Contents/MacOS/NowPlayingSound" main.swift
codesign --force --sign - "$app"
echo "built $app"
