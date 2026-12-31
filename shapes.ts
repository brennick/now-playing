/**
 * The geometry of the three visualizers, with no screen or timer in it. All draw in a strip 40 px
 * high at 50% movement. `bands` is Music's bass, middle and treble from Sound sync, or `null` for
 * the simulated motion. Either way the shapes are stylized, never the song's waveform.
 */

export const STYLES = [
  { id: "ribbon", label: "Flowing ribbon" },
  { id: "bars", label: "Spectrum bars" },
  { id: "trace", label: "Oscilloscope trace" },
] as const;

export type Style = (typeof STYLES)[number]["id"];

/** Unknown saved values fall back to the same style as a fresh install. */
export const asStyle = (value: unknown): Style => STYLES.find((style) => style.id === value)?.id ?? "ribbon";

/** Milliseconds between frames: 20 a second for the ribbon, under 30 for the others. */
export const frameMs = (style: Style): number => (style === "ribbon" ? 50 : 34);

export type Bands = readonly number[] | null;

export const HEIGHT = 40;
const MOVE = 50 / 60;
const ROWS = Math.floor((HEIGHT + 1) / 4);

/** A beat made from a clock, never from sound: 1 at each hit, fading after it. */
const hit = (t: number, every: number, sharp: number) => Math.exp(-sharp * ((t % every) / every));

export function ribbonLines(t: number, level: number, bands: Bands, width: number): string[] {
  const time = t * (0.55 + 0.45 * MOVE);
  const k = Math.min(1.15, 0.55 + 0.45 * MOVE);
  const breath = 0.82 + 0.18 * Math.sin(time * 0.7);
  // Real levels size the two waves (bass the long one, middle the short one) and treble adds a
  // fine third one.
  const [bass = 0, middle = 0, treble = 0] = bands ?? [];
  const long = bands ? 0.68 * (0.15 + 0.85 * bass) : 0.68 * breath;
  const short = bands ? 0.36 * (0.15 + 0.85 * middle) : 0.36 * breath;
  const fine = bands ? 0.1 * treble : 0;
  const edge = (x: number, a: number) =>
    20 +
    (Math.sin(x * 0.0135 - time * 0.85 + a * 1.5) * long +
      Math.sin(x * 0.0262 + time * 0.52 + a * 2.6) * short +
      Math.sin(x * 0.09 - time * 3.1 + a * 2) * fine) *
      18 * k * level;
  return Array.from({ length: 15 }, (_, i) => {
    const u = i / 14;
    const points: string[] = [];
    for (let x = 0; x < width; x += 6) points.push(`${x},${edge(x, 0) * (1 - u) + edge(x, 1) * u}`);
    points.push(`${width},${edge(width, 0) * (1 - u) + edge(width, 1) * u}`);
    return points.join(" ");
  });
}

/** Each column's height, its cap, how long the cap still hangs and how fast it falls. */
export type Bars = { h: number[]; p: number[]; wait: number[]; speed: number[] };

export const barCount = (width: number) => Math.max(8, Math.floor((width + 3) / 12));

/** The columns `dt` seconds on. A new or resized strip starts flat. */
export function stepBars(before: Bars | null, width: number, t: number, level: number, bands: Bands, dt: number): Bars {
  const n = barCount(width);
  const zeros = () => new Array<number>(n).fill(0);
  const from = before?.h.length === n ? before : { h: zeros(), p: zeros(), wait: zeros(), speed: zeros() };
  const next: Bars = { h: [...from.h], p: [...from.p], wait: [...from.wait], speed: [...from.speed] };
  const beat = 0.56;
  const low = hit(t, beat, 5), snare = hit(t + beat, beat * 2, 6), hat = hit(t, beat / 2, 7);
  const [bass = 0, middle = 0, treble = 0] = bands ?? [];
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    const seed = Math.sin(i * 12.9) * 43758.5;
    const wob = seed - Math.floor(seed);
    const drift = 0.5 + 0.3 * Math.sin(t * (1.7 + wob * 2.6) + i * 1.9) + 0.2 * Math.sin(t * (4.1 + wob * 3) + i * 0.7);
    // Real levels set the height from bass at the left to treble at the right.
    const band = x < 0.5 ? bass + (middle - bass) * x * 2 : middle + (treble - middle) * (x - 0.5) * 2;
    const want = Math.min(
      1,
      (bands
        ? 0.08 + band * (0.55 + 0.65 * drift)
        : 0.16 + (0.62 - 0.34 * x) * drift + 0.42 * low * Math.exp(-x * 5) +
          0.34 * snare * Math.exp(-(((x - 0.42) * 4) ** 2)) + 0.2 * hat * x) * MOVE * level,
    );
    const h = next.h[i]!;
    next.h[i] = want > h ? h + (want - h) * Math.min(1, dt * 24) : Math.max(want, h - dt * 1.7);
    if (next.h[i]! >= next.p[i]!) {
      next.p[i] = next.h[i]!;
      next.wait[i] = 0.32;
      next.speed[i] = 0;
    } else if ((next.wait[i] = next.wait[i]! - dt) < 0) {
      next.speed[i] = next.speed[i]! + dt * 2.4;
      next.p[i] = Math.max(next.h[i]!, next.p[i]! - next.speed[i]! * dt);
    }
  }
  return next;
}

export const capsUp = (bars: Bars | null) => !!bars && bars.p.some((p) => p > 0.02);

/** One path per row of segments, bottom row first, and one for the caps. */
export function barPaths(bars: Bars, width: number): { rows: string[]; caps: string } {
  const n = bars.h.length;
  const pitch = (width + 3) / n;
  const block = (i: number, y: number, high: number) => `M${i * pitch} ${y}h${pitch - 3}v${high}h${3 - pitch}z`;
  const lit = bars.h.map((h) => Math.max(1, Math.round(h * ROWS)));
  const rows = Array.from({ length: ROWS }, (_, r) =>
    lit.map((count, i) => (count > r ? block(i, HEIGHT - 4 * r - 3, 3) : "")).join(""),
  );
  const caps = bars.p
    .map((p, i) => {
      const r = Math.round(p * ROWS);
      return r > 1 ? block(i, Math.max(0, HEIGHT - 4 * r - 2), 2) : "";
    })
    .join("");
  return { rows, caps };
}

export function tracePath(t: number, level: number, bands: Bands, width: number): string {
  const kick = 0.55 + 0.45 * hit(t, 0.56, 3.2);
  const swell = 0.75 + 0.25 * Math.sin(t * 0.9);
  // Real levels size the three ripples in place of the made-up kick and swell.
  const size = (band: number) => 0.15 + 0.85 * band;
  const [a, b, c] = bands
    ? [size(bands[0] ?? 0), size(bands[1] ?? 0), size(bands[2] ?? 0)]
    : [kick * swell, kick * swell, kick * swell];
  let path = "";
  for (let x = 0; ; x = Math.min(width, x + 2)) {
    const u = width ? x / width : 0;
    const ends = Math.min(1, Math.sin(Math.PI * u) * 1.6);
    const y =
      Math.sin(x * 0.047 + t * 7.1) * (0.5 + 0.2 * Math.sin(t * 1.3)) * a +
      Math.sin(x * 0.113 - t * 10.3) * 0.27 * (1 + Math.sin(t * 2.1 + u * 4)) * b +
      Math.sin(x * 0.29 + t * 17) * 0.13 * (1 + Math.sin(t * 3.7 - u * 7)) * c;
    const at = HEIGHT / 2 - Math.max(-1, Math.min(1, y * MOVE * 1.7)) * ends * level * (HEIGHT / 2 - 3);
    path += `${x ? "L" : "M"}${x} ${at.toFixed(2)}`;
    if (x >= width) return path;
  }
}
