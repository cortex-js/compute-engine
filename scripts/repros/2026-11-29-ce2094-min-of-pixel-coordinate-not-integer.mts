/**
 * CE-2094: a pixel function that clamps a coordinate with `min` or `max`
 * before it calls a protocol member whose parameters are `integer`.
 * Compiles to JavaScript the loop
 * `for x in 0..3 { out[y * 4 + x + 1] = kernel(x, y) }` with each kernel
 * (its parameters untyped), runs it with `y = 1`, and prints the cells or
 * the decline. The last line is `CE-2094: READY` when every arm compiles
 * and gives the interpreter's cells.
 *
 *   npx tsx scripts/repros/2026-11-29-ce2094-min-of-pixel-coordinate-not-integer.mts
 */
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';
import { compile } from '../../src/compile';

console.warn = () => {};

const ARMS: [string, string][] = [
  ['[1] control, x - 1', '(x, y) => grid.get(x - 1, y)'],
  ['[2] min (the witness)', '(x, y) => grid.get(min(x, 2), y)'],
  ['[3] max', '(x, y) => grid.get(max(x - 1, 0), y)'],
  ['[4] min of max', '(x, y) => grid.get(min(max(x - 1, 0), 2), max(y, 0))'],
  ['[5] min of three', '(x, y) => grid.get(min(x, 2, y + 5), y)'],
];

let ready = true;
for (const [label, kernel] of ARMS) {
  const ce = new ComputeEngine();
  const buf = new Int32Array(8);
  ce.assign('out', ce.array(buf, 'integer<-2147483648..2147483647>') as never);
  const src = `
protocol GridOps { function get(self: Self, x: integer, y: integer) -> integer }
type Grid = tuple<w: integer> is GridOps {
  function get(self: Grid, x: integer, y: integer) -> integer { self.w * y + x }
}
let grid = Grid(10)
let kernel = ${kernel}
let frame = (y: integer) => do { for x in 0..3 { out[y * 4 + x + 1] = kernel(x, y) }; 0 }`;
  const r = executeEpsil(ce, src);
  for (const d of r.diagnostics)
    if (d.severity === 'error') console.log('  diag', d.message);
  const expected: number[] = [];
  for (let x = 0; x <= 3; x++)
    expected.push(
      Number(
        ce
          .function('Apply', [ce.expr('kernel'), ce.number(x), ce.number(1)])
          .evaluate().re
      )
    );
  let c: any;
  try {
    c = compile(
      ce.expr('frame').evaluate() as never,
      {
        to: 'javascript',
        fallback: false,
      } as never
    );
  } catch (e: any) {
    c = { success: false, diagnostic: e.diagnostic ?? { message: String(e) } };
  }
  if (!c.success) {
    console.log(
      `${label}: declines: ${c.diagnostic?.message}; interpreter [${expected}]`
    );
    ready = false;
    continue;
  }
  c.run(1);
  const cells = [...buf.slice(4, 8)].map(Number);
  const same = cells.every((v, i) => v === expected[i]);
  if (!same) ready = false;
  console.log(
    `${label}: compiles, cells [${cells}]; interpreter [${expected}]${same ? '' : '  MISMATCH'}`
  );
}
console.log(ready ? 'CE-2094: READY' : 'CE-2094: NOT READY');
