/** Where the song was, in milliseconds, and when that was read (milliseconds since 1970). */
export type Position = { ms: number; at: number };

export type Track = {
  status: "playing" | "paused";
  title: string;
  artist: string | null;
  album: string | null;
  lengthMs: number | null;
  /** Read from Music, never worked out; `null` when Music gave none or may not be read. */
  position: Position | null;
  /** This song's own cover as a small inline picture, or `null`. */
  cover: string | null;
  /** When Music last said this, in milliseconds since 1970. */
  heardAt: number;
  /** False once the panel stopped listening for a while, so a change may have been missed. */
  current: boolean;
  musicPid: number | null;
};

/** What the panel shows, kept under the store key `now`. Only the current song: never a history. */
export type Now = Track | { status: "closed" | "waiting" | "stopped" | "unavailable" };

/** Whether Music may be read for the cover and the position, kept under the store key `access`. */
export type Access = "granted" | "ask" | "asking" | "denied" | "missing" | "error";

type Line = Record<string, unknown>;

const words = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value.trim().slice(0, 300) : null;

const amount = (value: unknown): number | null => {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
};

export const isTrack = (now: Now | null): now is Track => now !== null && "title" in now;

export const sameSong = (a: Now | null, b: Now | null): boolean =>
  isTrack(a) && isTrack(b) && a.title === b.title && a.artist === b.artist && a.album === b.album;

export function positionOf(line: Line): Position | null {
  const ms = amount(line.positionMs);
  const at = amount(line.at);
  return ms === null || at === null ? null : { ms, at };
}

/** How far into the song it is at `when`: moving only while it plays, never past its end. */
export function elapsedMs(track: Track, when: number): number | null {
  if (!track.position || !track.current) return null;
  const moved = track.status === "playing" ? Math.max(0, when - track.position.at) : 0;
  const ms = track.position.ms + moved;
  return track.lengthMs === null ? ms : Math.min(ms, track.lengthMs);
}

/** What Music said, announced or read, or `null` when it names no state this panel knows. */
export function fromMusic(line: Line, heardAt: number): Now | null {
  const state = words(line.state)?.toLowerCase();
  if (state === "stopped") return { status: "stopped" };
  if (state !== "playing" && state !== "paused") return null;
  const title = words(line.name);
  if (!title) return { status: "waiting" };
  const cover = typeof line.cover === "string" ? line.cover : null;
  return {
    status: state,
    title,
    artist: words(line.artist),
    album: words(line.album),
    lengthMs: amount(line.totalMs) || null,
    position: positionOf(line),
    cover: cover ? `data:image/jpeg;base64,${cover}` : null,
    heardAt,
    current: true,
    musicPid: typeof line.pid === "number" ? line.pid : null,
  };
}

/**
 * An announcement carries no cover and no position. The same song keeps its cover, and stays where
 * it was when it paused or went on; another song starts with neither, so nothing old is left.
 */
export function announced(before: Now | null, next: Now): Now {
  if (!isTrack(before) || !isTrack(next) || !before.current || !sameSong(before, next)) return next;
  const ms = before.status === next.status ? null : elapsedMs(before, next.heardAt);
  return { ...next, cover: before.cover, position: ms === null ? null : { ms, at: next.heardAt } };
}

/** What is still true when listening starts again, given what was kept and whether Music is open. */
export function onListening(kept: Now | null, musicPid: number | null): Now {
  if (musicPid === null) return { status: "closed" };
  if (isTrack(kept) && kept.musicPid === musicPid) {
    return { ...kept, current: false, position: null, cover: null };
  }
  return { status: "waiting" };
}

const QUIET = ["closed", "waiting", "stopped", "unavailable"];

/** A stored value read back, or `null` when it is not one of ours. */
export function asNow(value: unknown): Now | null {
  if (!value || typeof value !== "object") return null;
  const kept = value as Track;
  if (kept.status === "playing" || kept.status === "paused") {
    if (typeof kept.title !== "string") return null;
    const picture = typeof kept.cover === "string" && kept.cover.startsWith("data:image/jpeg;base64,");
    return { ...kept, position: kept.position ?? null, cover: picture ? kept.cover : null };
  }
  return QUIET.includes(kept.status) ? ({ status: kept.status } as Now) : null;
}

export function timeText(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0
    ? `${hours}:${two(minutes)}:${two(seconds % 60)}`
    : `${minutes}:${two(seconds % 60)}`;
}
