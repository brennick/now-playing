import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { BackgroundTask, ServerAction, ServerContext } from "@infinitary/contracts";
import { LISTENER } from "./listener";
import {
  type Access,
  announced,
  asNow,
  fromMusic,
  isTrack,
  type Now,
  onListening,
  positionOf,
  sameSong,
} from "./playing";
import { Reader } from "./reader";
import { type Failure, type Levels, Sound } from "./sound";

/** When to read again while Music has not caught up with its own announcement, or has no cover yet. */
const AGAIN_MS = [500, 1_500, 4_000];
/** How long after an announcement Music may still answer with the song before it. */
const CATCH_UP_MS = 3_000;

let listening: ChildProcess | null = null;
let reader: Reader | null = null;
let now: Now | null = null;
let again: NodeJS.Timeout | null = null;
let tries = 0;
let announcedAt = 0;
let granted = false;

function keep(context: ServerContext, key: string, value: unknown): void {
  context.db.set(key, value).catch((error) => context.log(`could not keep ${key}: ${error}`));
}

/** Sound sync: off until the captain turns it on, kept under the store key `sync`. */
let syncOn: boolean | null = null;
let sound: Sound | null = null;

const playing = () => isTrack(now) && now.current && now.status === "playing";

function syncFailed(context: ServerContext, why: Failure): void {
  syncOn = false;
  keep(context, "sync", false);
  keep(context, "syncNote", why);
}

function show(context: ServerContext, next: Now): void {
  now = next;
  if (!playing()) sound?.stop();
  keep(context, "now", next);
}

const allow = (context: ServerContext, access: Access) => keep(context, "access", access);

/** Reads the song, its cover and its position, where the captain allowed it. */
async function read(context: ServerContext, command: "read" | "ask" = "read"): Promise<void> {
  reader ??= new Reader(
    (line) => told(context, line),
    (message) => context.log(message),
  );
  if (!(await reader.send(command))) allow(context, "missing");
}

function readAgain(context: ServerContext): void {
  const wait = AGAIN_MS[tries];
  if (wait === undefined) return;
  tries += 1;
  if (again) clearTimeout(again);
  again = setTimeout(() => void read(context), wait);
}

function readAfresh(context: ServerContext): void {
  tries = 0;
  if (again) clearTimeout(again);
  void read(context);
}

/** A line from the helper. */
function told(context: ServerContext, line: Record<string, unknown>): void {
  if (line.kind === "changed") {
    tries = 0;
    return readAgain(context);
  }
  if (line.kind === "position") {
    if (!isTrack(now) || !now.current) return;
    const status = line.state === "Playing" ? "playing" : line.state === "Paused" ? "paused" : null;
    if (status) show(context, { ...now, status, position: positionOf(line) });
    return;
  }
  if (line.access !== "granted") {
    granted = false;
    if (line.access !== "closed") allow(context, line.access as Access);
    if (line.access === "error") context.log(`macOS answered ${line.code} for reading Music`);
    reader?.stop();
    if (isTrack(now)) show(context, { ...now, position: null, cover: null });
    return;
  }
  granted = true;
  allow(context, "granted");
  const next = fromMusic(line, Date.now());
  if (!next) return;
  if (!isTrack(next)) {
    // Music names no song for some streams: what it announced stands, with the position it gave.
    if (next.status === "stopped") show(context, next);
    else if (isTrack(now) && now.current) show(context, { ...now, position: positionOf(line) });
    return;
  }
  if (isTrack(now) && now.current && !sameSong(now, next)) {
    if (Date.now() - announcedAt < CATCH_UP_MS) return readAgain(context);
    tries = 0;
  }
  show(context, next);
  if (!next.cover) readAgain(context);
}

/** A line from the listener. */
function heard(context: ServerContext, text: string): void {
  let line: Record<string, unknown>;
  try {
    line = JSON.parse(text) as Record<string, unknown>;
  } catch {
    context.log("the listener printed a line that is not JSON");
    return;
  }
  const pid = typeof line.pid === "number" ? line.pid : null;
  if (line.kind === "ready") show(context, onListening(now, pid));
  else if (line.kind === "music") show(context, { status: pid === null ? "closed" : "waiting" });
  else if (line.kind === "player") {
    const next = fromMusic(line, Date.now());
    if (!next) return;
    announcedAt = Date.now();
    show(context, announced(now, next));
  } else return;
  if (pid === null) reader?.stop();
  else readAfresh(context);
}

/**
 * Starts the listener when none runs, and the helper when it ended by itself: the timer calls this
 * again, so either comes back, and a position is never carried on for long without a new reading.
 */
async function listen(context: ServerContext): Promise<void> {
  if (listening) {
    if (granted && isTrack(now) && now.current && !reader?.running) readAfresh(context);
    return;
  }
  now ??= asNow(await context.db.get("now"));
  const child = spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", LISTENER], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  listening = child;
  createInterface({ input: child.stdout }).on("line", (text) => heard(context, text));
  createInterface({ input: child.stderr }).on("line", (text) => context.log(`listener: ${text}`));
  const ended = (why: string) => {
    if (listening !== child) return;
    listening = null;
    reader?.stop();
    sound?.stop();
    context.log(`the listener ended (${why})`);
    show(context, { status: "unavailable" });
  };
  child.once("error", (error) => ended(error.message));
  child.once("exit", (code, signal) => ended(signal ?? `code ${code}`));
}

process.once("exit", () => {
  listening?.kill();
  sound?.stop();
});

export const actions: Record<string, ServerAction> = {
  /** The captain's click: macOS shows its question about Music. */
  ask: async (_input, context) => {
    allow(context, "asking");
    await read(context, "ask");
  },
  /** The captain's switch. Off releases the sound helper before anything else is waited for. */
  sync: async (input, context) => {
    syncOn = input === true;
    if (!syncOn) sound?.stop();
    await context.db.set("sync", syncOn);
    await context.db.delete("syncNote");
  },
  /** The panel asks 20 times a second, only while it is in sight and a song plays. */
  levels: async (_input, context): Promise<Levels> => {
    if (syncOn === null) {
      const kept = (await context.db.get("sync")) === true;
      syncOn ??= kept;
    }
    if (!syncOn || !playing()) {
      sound?.stop();
      return { state: "off" };
    }
    sound ??= new Sound(
      (why) => syncFailed(context, why),
      (message) => context.log(message),
    );
    return sound.levels();
  },
  /** The panel is collapsed, hidden or gone. */
  rest: async () => {
    sound?.stop();
  },
};

export const background: Record<string, BackgroundTask> = {
  listen: { everyMs: 60_000, run: listen },
};
