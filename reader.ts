import { spawn } from "node:child_process";
import { access, mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

/** The built helper (`helper/build.sh`). The app runs a copy of this code from elsewhere, so by its place. */
const HELPER = join(
  homedir(),
  "Library/Application Support/infinitary/fleet/personal/now-playing/helper/Now playing cover.app",
);

/**
 * The helper app that may read Music, started when first asked and ended by closing its socket.
 * macOS gives the permission to the app that `open` starts, not to this process.
 */
export class Reader {
  private socket: Socket | null = null;
  private server: Server | null = null;
  private waiting: string[] = [];
  private starting = false;

  constructor(
    private readonly hear: (line: Record<string, unknown>) => void,
    private readonly log: (message: string) => void,
  ) {}

  /** Sends a command, starting the helper when none runs; false when it is not built on this Mac. */
  async send(command: "read" | "ask"): Promise<boolean> {
    if (this.socket) {
      this.socket.write(`${command}\n`);
      return true;
    }
    if (!this.waiting.includes(command)) this.waiting.push(command);
    if (this.server || this.starting) return true;
    this.starting = true;
    try {
      await access(HELPER);
      await this.start();
      return true;
    } catch (error) {
      this.waiting = [];
      this.log(`the helper could not be started: ${error}`);
      return false;
    } finally {
      this.starting = false;
    }
  }

  get running(): boolean {
    return this.starting || this.server !== null;
  }

  stop(): void {
    this.waiting = [];
    this.socket?.destroy();
    this.server?.close();
    this.socket = null;
    this.server = null;
  }

  private async start(): Promise<void> {
    const folder = await mkdtemp(join(tmpdir(), "now-playing-"));
    const tidy = () => void rm(folder, { recursive: true, force: true });
    const server = createServer((socket) => {
      if (this.server !== server || this.socket) return void socket.destroy();
      this.socket = socket;
      // One helper connects once: the socket's place is not needed after that.
      server.close();
      tidy();
      socket.on("error", () => {});
      socket.once("close", () => {
        if (this.socket === socket) this.stop();
      });
      createInterface({ input: socket }).on("line", (text) => {
        if (this.socket !== socket) return;
        try {
          this.hear(JSON.parse(text) as Record<string, unknown>);
        } catch (error) {
          this.log(`the helper's line could not be used: ${error}`);
        }
      });
      for (const command of this.waiting.splice(0)) socket.write(`${command}\n`);
    });
    this.server = server;
    server.once("close", tidy);
    const path = join(folder, "s");
    server.on("error", (error) => this.log(`the helper's socket failed: ${error.message}`));
    server.listen(path, () => {
      const open = spawn("/usr/bin/open", ["-g", "-j", "-n", HELPER, "--args", path], {
        stdio: "ignore",
      });
      const failed = (why: string) => {
        this.log(`the helper did not start (${why})`);
        if (this.server === server) this.stop();
      };
      open.once("error", (error) => failed(error.message));
      open.once("exit", (code) => {
        if (code !== 0) failed(`code ${code}`);
      });
    });
  }
}
