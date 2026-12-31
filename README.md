# Now playing

See what’s playing in Apple Music without leaving Infinitary. This macOS panel shows the current track, cover and progress, with a visualizer that can follow the music.

![Illustration of a fictional track with sunset artwork, a progress bar and three visualizers: Flowing ribbon, Spectrum bars and Oscilloscope trace](docs/now-playing.svg)

Use the **three-dot menu** to switch from **Flowing ribbon** to **Spectrum bars** or **Oscilloscope trace**. The panel remembers your choice. Changing styles never turns on **Sound sync**.

## Install on macOS

This is a **personal panel** for the Infinitary desktop app, not a standalone player. It runs local code, so review it before installing.

- **Required:** Music, Infinitary with personal panels enabled (API 2), and Apple’s Command Line Tools for Xcode (`swiftc`). The cover helper requires macOS 13 or later.
- **Optional:** Sound sync requires macOS 14.2 or later and an SDK with Core Audio process taps. Skip the last build command if you only want simulated motion.

Launch Infinitary once to create its personal workspace, then quit it. Run this block from the repository root. It stops if `now-playing` already exists. Keep the exact path: the panel looks for both helpers there.

```sh
(
  set -eu
  panel="$HOME/Library/Application Support/infinitary/fleet/personal/now-playing"
  mkdir "$panel"
  cp .gitignore manifest.json panel.tsx visualizer.tsx shapes.ts room.ts \
     listener.ts playing.ts reader.ts server.ts sound.ts "$panel/"
  for dir in helper sound; do
    mkdir "$panel/$dir"
    cp "$dir/build.sh" "$dir/Info.plist" "$dir/main.swift" "$panel/$dir/"
  done
  cd "$panel"
  ./helper/build.sh
  ./sound/build.sh
)
```

The scripts build local app bundles beside their Swift sources. The sound helper uses an ad hoc signature, not a developer certificate. Rebuilding a helper can make macOS ask for permission again. Infinitary compiles the panel itself; there’s no `npm install` step.

Reopen Infinitary and play a track in **Music**. Look for **Now playing** in the side rail. If Music was already playing, the first update may wait for a pause, resume or track change.

## Permissions

**Track details** come from Music’s playback notifications. The panel neither launches Music nor controls playback. Two optional features use separate macOS permissions under **System Settings → Privacy & Security**:

- **Cover and progress.** Choose **Allow cover and progress** in the panel, then allow **Now playing cover** to access Music under **Automation**. The helper reads the current track, artwork and playback position. Without access, you can still see information from notifications. Some streams provide no cover, duration or position.
- **Sound sync.** Turn it on in the **three-dot menu** and allow **Now playing sound** to capture system audio. If denied, check **Screen & System Audio Recording**, then turn Sound sync back on. The helper uses a private Core Audio tap on Music only, not the microphone or other apps.

## How Sound sync works

Sound sync is **off by default**. All three styles use simulated motion until live levels arrive. The helper measures bass, midrange and treble about 20 times a second. The drawings respond to those three values; even the oscilloscope is an illustration, not a waveform.

- **Start:** With sync enabled, capture starts only during playback while the visualizer is visible, expanded and allowed to move.
- **Stop:** Turning sync off, pausing, quitting Music, hiding or collapsing the panel, or enabling Reduce Motion releases the tap. Unless you turn sync off, it can resume when the visualizer becomes active again.
- **Disconnect:** The server stops the helper after 1.5 seconds without a request for levels. The helper also exits after two seconds without a keepalive.
- **No signal:** Stale levels or sustained silence bring back simulated motion. If no sound has ever arrived, about 45 seconds of silence disables sync. A silent source and denied capture can look identical. Check the menu for status or errors.

## Privacy

Infinitary’s panel store holds one current or last-known track, not a listening history. This can include a cover thumbnail, position, timestamp and Music process ID. The panel also saves the visualizer choice, permission status, sync setting and last sync failure.

Both helpers communicate over local Unix sockets. The sound helper discards audio samples after measuring them. Diagnostics include errors, session duration, peak levels and timing, not recordings. The panel and helpers make no network requests. Track details can still be visible wherever you display the panel.

## Test the visualizers

With Node.js 24, run `node --test shapes.test.ts` from the repository root. The seven tests cover style selection, level response, falling caps, pause behavior and narrow layouts. They don’t start Music, run either helper or request permissions.
