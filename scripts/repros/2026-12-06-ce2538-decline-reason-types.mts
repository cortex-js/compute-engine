// CE-2538: the decline of a store of a value of another type in an array
// cell. Prints the `error` string and the structured `diagnostic`.
// Run: npx tsx scripts/repros/2026-12-06-ce2538-decline-reason-types.mts
import { compile } from '../../src/compile';
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

const ce = new ComputeEngine();
const program = executeEpsil(
  ce,
  `let b = arrayFrom(repeat(rgb(0, 0, 0), 4), "color")
let paint = (i: integer, x: real, y: real) => do { b[i] = if x > y { "red" } else { "blue" }; 0 }`
);
for (const d of program.diagnostics) console.log('diagnostic:', d.message);
const result = compile(ce.box('paint').evaluate(), { to: 'javascript' });
console.log('success:', result.success);
console.log('error:', result.error);
console.log('diagnostic:', JSON.stringify(result.diagnostic));
