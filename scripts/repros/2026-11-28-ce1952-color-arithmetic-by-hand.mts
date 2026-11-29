/**
 * The compiled JavaScript of a function that makes, converts and compares
 * colours against the same arithmetic written by hand (CE-1952 stage 2,
 * `docs/plans/2026-11-28-ce1952-color-fields-and-cell.md`, section 12).
 *
 * Run: npx tsx scripts/repros/2026-11-28-ce1952-color-arithmetic-by-hand.mts
 *
 * Two functions of `x` and `y`:
 *
 *   distance: `ColorDelta(Rgb(x, y, 0.2), Oklab(x, 0.1, y))`, the distance
 *             in OKLab of an sRGB colour and an OKLab colour;
 *   near:     `ColorDelta(…) < 0.25 && Rgb(x, y, 0.2).l > 0.5`, a test.
 *
 * `byHand` is the arithmetic of the interpreter for them
 * (`numerics/color-kernels.ts`), written as a JavaScript function with no
 * call of the engine: `ColorDelta` converts each operand to OKLCh and back
 * to OKLab, as the interpreter does, so the compiled code gives the
 * interpreter's doubles. `direct` is the distance with no passage through
 * OKLCh, which differs from the interpreter in the last digits: the cost
 * of that passage. Each function is called 300,000 times in a batch; the
 * script prints the minimum of 9 batches in ns for a call, the ratios,
 * whether the emitted code makes an object (`_SYS.color(` or an object
 * literal) and whether the compiled code and `byHand` give the same doubles
 * on the points of the batch.
 */
import os from 'node:os';
import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compile';

const linear = (c: number): number => {
  const a = Math.abs(c);
  return a <= 0.04045
    ? c / 12.92
    : (c < 0 ? -1 : 1) * Math.pow((a + 0.055) / 1.055, 2.4);
};

/** The OKLab channels of the sRGB colour `(r, g, b)`. */
function oklab(r: number, g: number, b: number, out: Float64Array): void {
  const R = linear(r);
  const G = linear(g);
  const B = linear(b);
  const l = Math.cbrt(0.41222147079999993 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034981999999 * R + 0.6806995450999999 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.08830246189999998 * R + 0.2817188376 * G + 0.6299787005000002 * B);
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
}

/** The hue in degrees of the OKLab `(a, b)`, as `oklabToOklch`. */
const hue = (a: number, b: number): number => {
  if (Math.abs(b) <= 0) return a < 0 ? 180 : 0;
  const h = (Math.atan2(b, a) * 180) / Math.PI;
  return h < 0 ? h + 360 : 0 <= h ? h : 0;
};

const lab = new Float64Array(3);
/** The distance by the interpreter's route: each colour to OKLCh, then
 *  back to OKLab. */
function distance(x: number, y: number): number {
  oklab(x, y, 0.2, lab);
  const c1 = Math.sqrt(lab[1] * lab[1] + lab[2] * lab[2]);
  const h1 = (hue(lab[1], lab[2]) * Math.PI) / 180;
  const c2 = Math.sqrt(0.1 * 0.1 + y * y);
  const h2 = (hue(0.1, y) * Math.PI) / 180;
  const dL = lab[0] - x;
  const da = c1 * Math.cos(h1) - c2 * Math.cos(h2);
  const db = c1 * Math.sin(h1) - c2 * Math.sin(h2);
  return Math.sqrt(dL * dL + da * da + db * db);
}
const byHand = {
  distance,
  near: (x: number, y: number): boolean => {
    const d = distance(x, y);
    return d < 0.25 && lab[0] > 0.5;
  },
};
const direct = {
  distance: (x: number, y: number): number => {
    oklab(x, y, 0.2, lab);
    const dL = lab[0] - x;
    const da = lab[1] - 0.1;
    const db = lab[2] - y;
    return Math.sqrt(dL * dL + da * da + db * db);
  },
  near: (x: number, y: number): boolean => {
    oklab(x, y, 0.2, lab);
    const dL = lab[0] - x;
    const da = lab[1] - 0.1;
    const db = lab[2] - y;
    return Math.sqrt(dL * dL + da * da + db * db) < 0.25 && lab[0] > 0.5;
  },
};

const ce = new ComputeEngine();
const delta = ['ColorDelta', ['Rgb', 'x', 'y', 0.2], ['Oklab', 'x', 0.1, 'y']];
const programs = {
  distance: ['Function', delta, 'x', 'y'],
  near: [
    'Function',
    ['And', ['Less', delta, 0.25], ['Greater', ['Field', ['Rgb', 'x', 'y', 0.2], { str: 'l' }], 0.5]],
    'x',
    'y',
  ],
};

const CALLS = 300_000;
function time(f: (x: number, y: number) => unknown): number {
  let sink: unknown;
  for (let i = 0; i < 60_000; i++) sink = f((i % 97) / 97, (i % 89) / 89);
  let best = Infinity;
  for (let b = 0; b < 9; b++) {
    const s = performance.now();
    for (let i = 0; i < CALLS; i++) sink = f((i % 97) / 97, (i % 89) / 89);
    best = Math.min(best, performance.now() - s);
  }
  void sink;
  return (best / CALLS) * 1e6;
}

for (const name of ['distance', 'near'] as const) {
  const c = compile(ce.box(programs[name] as never), { to: 'javascript', fallback: false });
  const run = c.run as unknown as (x: number, y: number) => unknown;
  const hand = byHand[name] as (x: number, y: number) => unknown;
  let same = true;
  for (let i = 0; i < 9000 && same; i++)
    same = run((i % 97) / 97, (i % 89) / 89) === hand((i % 97) / 97, (i % 89) / 89);
  const a = time(run);
  const b = time(hand);
  const d = time(direct[name] as (x: number, y: number) => unknown);
  const objects = /_SYS\.color\(|\{\s*space:/.test(c.code);
  console.log(
    `${name.padEnd(9)} compiled ${a.toFixed(1)} ns, by hand ${b.toFixed(1)} ns (ratio ${(a / b).toFixed(2)}), direct ${d.toFixed(1)} ns; an object in the code: ${objects}; the same doubles as by hand: ${same}`
  );
}
console.log(`load ${os.loadavg().map((x) => x.toFixed(1)).join(' / ')}`);
