/**
 * The script macOS's own `osascript` runs to hear Music. It only listens: Music announces each
 * play, pause, stop and track change to the whole Mac, and macOS announces an app opening or
 * closing. It sends Music nothing, so it needs no permission, cannot change playback and never
 * opens Music. It prints one JSON line per announcement and ends when the panel's process does.
 */
export const LISTENER = String.raw`
ObjC.import("AppKit");
ObjC.import("unistd");
const MUSIC = "com.apple.Music";
const parent = $.getppid();
function say(line) {
  const text = $.NSString.alloc.initWithUTF8String(JSON.stringify(line) + "\n");
  $.NSFileHandle.fileHandleWithStandardOutput.writeData(text.dataUsingEncoding($.NSUTF8StringEncoding));
}
function musicPid() {
  const open = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(MUSIC);
  return open.count > 0 ? Number(open.objectAtIndex(0).processIdentifier) : null;
}
ObjC.registerSubclass({
  name: "NowPlayingListener",
  methods: {
    "heard:": {
      types: ["void", ["id"]],
      implementation: function (note) {
        const info = ObjC.deepUnwrap(note.userInfo) || {};
        say({
          kind: "player",
          state: info["Player State"],
          name: info.Name,
          artist: info.Artist,
          album: info.Album,
          totalMs: info["Total Time"],
          pid: musicPid(),
        });
      },
    },
    "app:": {
      types: ["void", ["id"]],
      implementation: function (note) {
        const app = note.userInfo.objectForKey("NSWorkspaceApplicationKey");
        if (ObjC.unwrap(app.bundleIdentifier) !== MUSIC) return;
        const closed = ObjC.unwrap(note.name) === "NSWorkspaceDidTerminateApplicationNotification";
        say({ kind: "music", pid: closed ? null : Number(app.processIdentifier) });
      },
    },
  },
});
const listener = $.NowPlayingListener.alloc.init;
$.NSDistributedNotificationCenter.defaultCenter.addObserverSelectorNameObject(
  listener, "heard:", MUSIC + ".playerInfo", $());
const apps = $.NSWorkspace.sharedWorkspace.notificationCenter;
apps.addObserverSelectorNameObject(listener, "app:", "NSWorkspaceDidLaunchApplicationNotification", $());
apps.addObserverSelectorNameObject(listener, "app:", "NSWorkspaceDidTerminateApplicationNotification", $());
say({ kind: "ready", pid: musicPid() });
while ($.getppid() === parent) {
  $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(2));
}
`;
