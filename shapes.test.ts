// The three menu choices share one strip and must work with or without Sound sync.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asStyle, barCount, barPaths, capsUp, frameMs, HEIGHT, ribbonLines, stepBars, STYLES, tracePath, type Bars } from "./shapes.ts";

const run = (seconds: number, level: number, bands: number[] | null, from: Bars | null = null, width = 500) => {
  let bars = from;
  for (let i = 1; i <= seconds * 30; i++) bars = stepBars(bars, width, 5 + i / 30, level, bands, 1 / 30);
  return bars!;
};
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const heights = (path: string) => [...path.matchAll(/[ML][\d.]+ ([\d.]+)/g)].map((m) => Number(m[1]));
const swing = (bands: number[] | null, level = 1) =>
  Math.max(...heights(tracePath(5.05, level, bands, 500)).map((y) => Math.abs(y - HEIGHT / 2)));

test("three styles, the ribbon until another was chosen", () => {
  assert.deepEqual(STYLES.map((s) => s.label), ["Flowing ribbon", "Spectrum bars", "Oscilloscope trace"]);
  for (const value of [undefined, null, "", "wave", 2]) assert.equal(asStyle(value), "ribbon");
  for (const { id } of STYLES) assert.equal(asStyle(id), id);
  assert.equal(frameMs("ribbon"), 50);
  for (const id of ["bars", "trace"] as const) assert.ok(1000 / frameMs(id) <= 30);
});

test("the ribbon keeps its 15 strands inside the strip and follows levels", () => {
  const lines = ribbonLines(5.05, 1, null, 300);
  assert.equal(lines.length, 15);
  for (const point of lines.join(" ").split(" ")) {
    const y = Number(point.split(",")[1]);
    assert.ok(y >= 0 && y <= HEIGHT);
  }
  assert.notDeepEqual(ribbonLines(5.05, 1, [1, 1, 1], 300), ribbonLines(5.05, 1, [0, 0, 0], 300));
  assert.ok(ribbonLines(5.05, 0, null, 300).join(" ").split(" ").every((p) => Math.abs(Number(p.split(",")[1]) - HEIGHT / 2) < 1e-9));
});

test("bars follow bass at the left and treble at the right", () => {
  const bass = run(1, 1, [1, 0, 0]).h;
  const treble = run(1, 1, [0, 0, 1]).h;
  assert.ok(mean(bass.slice(0, 5)) > 3 * mean(bass.slice(-5)));
  assert.ok(mean(treble.slice(-5)) > 3 * mean(treble.slice(0, 5)));
  assert.ok(mean(run(1, 1, [1, 1, 1]).h) > 3 * mean(run(1, 1, [0, 0, 0]).h));
});

test("caps hang above falling columns, then drop", () => {
  const loud = stepBars(null, 500, 5, 1, [1, 1, 1], 0.05);
  const soon = run(0.2, 1, [0, 0, 0], loud);
  soon.p.forEach((p, i) => assert.equal(p, loud.p[i]));
  assert.ok(soon.h.every((h, i) => h < soon.p[i]!));
  assert.ok(mean(run(0.6, 1, [0, 0, 0], loud).p) < mean(loud.p));
});

test("paused bars settle to one row with no caps within about a second", () => {
  let bars: Bars = run(1, 1, null);
  let level = 1, frames = 0;
  while ((level > 0 || capsUp(bars)) && frames < 90) {
    level = Math.max(0, level - 1.8 / 30);
    bars = stepBars(bars, 500, 6 + ++frames / 30, level, null, 1 / 30);
  }
  assert.ok(frames <= 36, `${frames} frames`);
  const { rows, caps } = barPaths(bars, 500);
  assert.equal(caps, "");
  assert.equal(rows[0]!.split("M").length - 1, barCount(500));
  assert.ok(rows.slice(1).every((row) => row === ""));
});

test("bars refit a narrow strip", () => {
  assert.ok(barCount(256) < barCount(500));
  assert.equal(stepBars(run(1, 1, null), 256, 6, 1, null, 0).h.length, barCount(256));
});

test("the trace follows levels, stays inside, ends at the middle and lies flat paused", () => {
  assert.ok(swing([1, 1, 1]) > 2 * swing([0, 0, 0]));
  for (const bands of [null, [1, 1, 1]]) {
    const y = heights(tracePath(5.05, 1, bands, 501));
    assert.ok(y.every((v) => v >= 0 && v <= HEIGHT));
    assert.equal(y[0], HEIGHT / 2);
    assert.equal(y.at(-1), HEIGHT / 2);
  }
  assert.equal(swing(null, 0), 0);
});
