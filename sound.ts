import { spawn } from "node:child_process";
import { access, mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

/** The built helper (`sound/build.sh`). The app runs a copy of this code from elsewhere, so by its place. */
const HELPER = join(
  homedir(),
  "Library/Application Support/infinitary/fleet/personal/now-playing/sound/Now playing sound.app",
);

/** The helper is released when the panel has not asked for levels for this long. */
const LEASE_MS = 1_500;
/** Exact silence this long, with no sound ever heard, is taken as refused or silent. */
const GIVE_UP_MS = 45_000;
/** Exact silence this long, after sound was heard, rests the ribbon on its made-up motion. */
const QUIET_MS = 6_000;
/** A frame older than this is not shown. */
const STALE_MS = 500;

export type Levels = {
  state: "off" | "starting" | "live" | "quiet" | "failed";
  bass?: number;
  middle?: number;
  treble?: number;
  /** When the last samples behind these levels arrived, in milliseconds since 1970. */
  at?: number;
};

export type Failure = "silent" | "refused" | "missing" | "failed";

type Line = Record<string, unknown>;

type Run = {
  server: Server;
  socket: Socket | null;
  keep: NodeJS.Timeout | null;
  lease: NodeJS.Timeout | null;
  from: number;
  heard: number | null;
  frame: Levels | null;
  frames: number;
  peak: [number, number, number];
  reads: number;
  age: number;
  cpuMs: number;
  connected: number | null;
};

const level = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;

/**
 * The helper app that measures Music's sound. It runs only between a `levels` call and `stop`, a
 * lapsed lease, or a failure; nothing here starts it on its own.
 */
export class Sound {
  private run: Run | null = null;
  private starting = false;
  private wanted = false;
  private heardOnce = false;
  private lost: number[] = [];

  constructor(
    private readonly fail: (why: Failure) => void,
    private readonly log: (message: string) => void,
  ) {}

  /** The latest levels, starting the helper when none runs. */
  async levels(): Promise<Levels> {
    this.wanted = true;
    if (!this.run) {
      await this.start();
      return { state: "starting" };
    }
    const run = this.run;
    if (run.lease) clearTimeout(run.lease);
    run.lease = setTimeout(() => this.stop(), LEASE_MS);
    const now = Date.now();
    if (run.connected === null) return { state: "starting" };
    const silentFor = now - (run.heard ?? run.connected);
    if (!this.heardOnce && silentFor > GIVE_UP_MS) {
      this.giveUp("silent");
      return { state: "failed" };
    }
    if (run.heard === null) return { state: silentFor > QUIET_MS && this.heardOnce ? "quiet" : "starting" };
    if (silentFor > QUIET_MS) return { state: "quiet" };
    const frame = run.frame;
    if (!frame?.at || now - frame.at > STALE_MS) return { state: "quiet" };
    run.reads += 1;
    run.age += now - frame.at;
    return frame;
  }

  /** Releases the tap and ends the helper, by closing its socket. */
  stop(): void {
    this.wanted = false;
    const run = this.run;
    if (!run) return;
    this.run = null;
    if (run.keep) clearInterval(run.keep);
    if (run.lease) clearTimeout(run.lease);
    run.socket?.destroy();
    run.server.close();
    if (run.connected === null) return;
    const seconds = Math.max(0.001, (Date.now() - run.connected) / 1000);
    this.log(
      `sound sync ran ${seconds.toFixed(1)} s: ${run.frames} frames, sound ${run.heard === null ? "not heard" : "heard"}, ` +
        `peak ${run.peak.map((n) => n.toFixed(2)).join(" ")}, ` +
        `age at hand-off ${run.reads ? Math.round(run.age / run.reads) : "-"} ms over ${run.reads} reads, ` +
        `helper CPU ${(run.cpuMs / seconds / 10).toFixed(1)}%`,
    );
  }

  private giveUp(why: Failure): void {
    this.stop();
    this.fail(why);
  }

  private async start(): Promise<void> {
    if (this.starting) return;
    this.starting = true;
    try {
      await access(HELPER);
      const folder = await mkdtemp(join(tmpdir(), "now-playing-sound-"));
      const tidy = () => void rm(folder, { recursive: true, force: true });
      // Turned off or paused while this was getting ready.
      if (!this.wanted || this.run) return tidy();
      this.open(folder, tidy);
    } catch (error) {
      this.log(`the sound helper could not be started: ${error}`);
      this.giveUp("missing");
    } finally {
      this.starting = false;
    }
  }

  private open(folder: string, tidy: () => void): void {
    const server = createServer((socket) => {
      if (this.run !== run || run.socket) return void socket.destroy();
      run.socket = socket;
      run.connected = Date.now();
      server.close();
      tidy();
      socket.on("error", () => {});
      socket.once("close", () => this.closed(run));
      createInterface({ input: socket }).on("line", (text) => this.hear(run, text));
      run.keep = setInterval(() => socket.write("keep\n"), 500);
    });
    const run: Run = {
      server,
      socket: null,
      keep: null,
      lease: setTimeout(() => this.stop(), LEASE_MS),
      from: Date.now(),
      heard: null,
      frame: null,
      frames: 0,
      peak: [0, 0, 0],
      reads: 0,
      age: 0,
      cpuMs: 0,
      connected: null,
    };
    this.run = run;
    server.once("close", tidy);
    const failed = (why: string) => {
      if (this.run !== run) return;
      this.log(`the sound helper did not start (${why})`);
      this.giveUp("failed");
    };
    server.on("error", (error) => failed(error.message));
    const path = join(folder, "s");
    server.listen(path, () => {
      if (this.run !== run) return;
      const open = spawn("/usr/bin/open", ["-g", "-j", "-n", HELPER, "--args", path], { stdio: "ignore" });
      open.once("error", (error) => failed(error.message));
      open.once("exit", (code) => {
        if (code !== 0) failed(`code ${code}`);
      });
    });
  }

  /** The helper ended by itself: Music may have closed. Three times in a minute is a failure. */
  private closed(run: Run): void {
    if (this.run !== run) return;
    this.stop();
    const now = Date.now();
    this.lost = [...this.lost.filter((at) => now - at < 60_000), now];
    this.log("the sound helper ended by itself");
    if (this.lost.length >= 3) {
      this.lost = [];
      this.fail("failed");
    }
  }

  private hear(run: Run, text: string): void {
    if (this.run !== run) return;
    let line: Line;
    try {
      line = JSON.parse(text) as Line;
    } catch {
      return;
    }
    if (line.kind === "failed") {
      this.log(`the sound helper failed at ${String(line.step)} with ${String(line.code)}`);
      // Music closing is not a fault: the panel stops asking once it hears of it.
      if (line.step === "music") return this.stop();
      return this.giveUp(line.step === "tap" || line.step === "start" ? "refused" : "failed");
    }
    if (line.kind !== "levels") return;
    run.frames += 1;
    run.cpuMs = typeof line.cpuMs === "number" ? line.cpuMs : run.cpuMs;
    if (line.heard === true) {
      run.heard = Date.now();
      this.heardOnce = true;
    }
    if (typeof line.at !== "number") return;
    const bands: [number, number, number] = [level(line.bass), level(line.middle), level(line.treble)];
    if (line.heard === true) run.peak = run.peak.map((n, i) => Math.max(n, bands[i])) as Run["peak"];
    run.frame = { state: "live", bass: bands[0], middle: bands[1], treble: bands[2], at: line.at };
  }
}
