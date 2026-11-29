/**
 * A Game of Life step as Tycho writes it, compiled to JavaScript, on a
 * raster of `array<Pixel>` (a tuple of four bytes) and on a raster of
 * `array<color>` (CE-1952 stage 3; the speed bar of
 * `docs/plans/2026-11-28-ce1952-color-fields-and-cell.md`, section 7: the
 * color raster takes at most twice the time of the byte raster).
 *
 * Run: npx tsx scripts/repros/2026-11-28-ce1952-life-color-raster.mts [side] [code]
 *
 * The cells are read and stored through the protocol methods `get` and
 * `set` of the raster, which the compiler does not inline (they read an
 * array), so each read of a cell crosses a call as a tuple or as a color
 * object, and the test `get(x, y) == live` of a color is the four tests
 * within 1e-6, not the test of the four bytes that the same test written
 * on `px[i]` compiles to. The script prints the median and the minimum of
 * 21 steps of a board of `side` × `side` cells (1024 by default) after 4
 * warm-up steps, the ratio, whether the two boards hold the same bytes
 * after the 25 steps, and the load average. With `code` it prints the
 * emitted code too.
 */
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';
import { compile } from '../../src/compile';
import os from 'node:os';

const N = Number(process.argv[2] ?? 1024);
const SHOW = process.argv[3] === 'code';

function program(cell: 'Pixel' | 'color'): string {
  const P = cell === 'Pixel';
  const zero = P ? 'Pixel(0, 0, 0, 0)' : 'rgb(0, 0, 0, 0)';
  return `
type alias Byte = integer<0..255>
type Pixel = tuple<r: Byte, g: Byte, b: Byte, a: Byte>
protocol Rasterish {
  function get(self: Self, x: integer, y: integer) -> ${cell}
  function set(self: Self, x: integer, y: integer, p: ${cell}) -> integer
}
type Raster = tuple<width: integer, height: integer, pixels: array<${cell}>> is Rasterish {
  function get(self: Raster, x: integer, y: integer) -> ${cell} {
    if x >= 0 && x < self.width && y >= 0 && y < self.height { self.pixels[y * self.width + x + 1] } else { ${zero} }
  }
  function set(self: Raster, x: integer, y: integer, p: ${cell}) -> integer {
    if x >= 0 && x < self.width && y >= 0 && y < self.height { self.pixels[y * self.width + x + 1] = p }
    0
  }
}
let live = ${P ? 'Pixel(255, 255, 255, 255)' : 'color("white")'}
let dead = ${P ? 'Pixel(0, 0, 0, 255)' : 'color("black")'}
let cur = Raster(${N}, ${N}, curCells)
let nxt = Raster(${N}, ${N}, nxtCells)
function alive(x: integer, y: integer) -> integer { if cur.get((x + ${N}) % ${N}, (y + ${N}) % ${N}) == live { 1 } else { 0 } }
let lifeStep = (t: integer) => do {
  for y in 0..${N - 1} {
    for x in 0..${N - 1} {
      let k = alive(x - 1, y - 1) + alive(x, y - 1) + alive(x + 1, y - 1) + alive(x - 1, y) + alive(x + 1, y) + alive(x - 1, y + 1) + alive(x, y + 1) + alive(x + 1, y + 1)
      nxt.set(x, y, if k == 3 || (k == 2 && alive(x, y) == 1) { live } else { dead })
    }
  }
  swap(cur.pixels, nxt.pixels)
  0
}`;
}

function seed(): Uint8Array {
  const b = new Uint8Array(4 * N * N);
  let s = 12345;
  for (let k = 0; k < N * N; k++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const on = (s >> 16) % 3 === 0;
    b.set(on ? [255, 255, 255, 255] : [0, 0, 0, 255], 4 * k);
  }
  return b;
}

function median(ts: number[]) { const s = [...ts].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; }

const out: Record<string, { ms: number; min: number; bytes: Uint8Array }> = {};
for (const cell of ['Pixel', 'color'] as const) {
  const ce = new ComputeEngine();
  const d0 = executeEpsil(ce, 'type alias Byte = integer<0..255>\ntype Pixel = tuple<r: Byte, g: Byte, b: Byte, a: Byte>');
  for (const d of d0.diagnostics) if (d.severity === 'error') console.log('diag', d.message);
  const cur = seed();
  ce.assign('curCells', ce.array(cur, cell as never) as never);
  ce.assign('nxtCells', ce.array(new Uint8Array(4 * N * N), cell as never) as never);
  const src = program(cell).replace(/^type alias Byte.*\n/m, '').replace(/^type Pixel.*\n/m, '');
  const r = executeEpsil(ce, src);
  for (const d of r.diagnostics) if (d.severity === 'error') console.log('diag', cell, d.message);
  let c: any;
  try { c = compile(ce.expr('lifeStep').evaluate() as never, { to: 'javascript', fallback: false } as never); }
  catch (e) { console.log(cell, 'DECLINED:', String(e).slice(0, 300)); continue; }
  if (SHOW) console.log(`--- ${cell}\n${c.code}\n`);
  for (let k = 0; k < 4; k++) c.run(0);
  const ts: number[] = [];
  for (let k = 0; k < 21; k++) { const s = performance.now(); c.run(0); ts.push(performance.now() - s); }
  const a = (ce.expr('cur').evaluate() as any).ops[2];
  out[cell] = { ms: median(ts), min: Math.min(...ts), bytes: Uint8Array.from(a.cells) };
  console.log(`${cell}: life ${N} x ${N}, median ${median(ts).toFixed(2)} ms, min ${Math.min(...ts).toFixed(2)} ms (21 runs), code ${c.code.length} chars, objects ${(c.code.match(/_SYS\.color\(/g) ?? []).length}`);
}
if (out.Pixel && out.color) {
  let same = out.Pixel.bytes.length === out.color.bytes.length;
  for (let i = 0; same && i < out.Pixel.bytes.length; i++) same = out.Pixel.bytes[i] === out.color.bytes[i];
  console.log(`same bytes after 25 steps: ${same}; ratio color/Pixel: median ${(out.color.ms / out.Pixel.ms).toFixed(2)}, min ${(out.color.min / out.Pixel.min).toFixed(2)}; load ${os.loadavg().map((x) => x.toFixed(1)).join(' / ')}`);
}
