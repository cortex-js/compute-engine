/**
 * CE-2066: a function literal given to a host function that reads a local
 * of the compiled code whose value is a tuple of numbers (a point). The
 * last line is `CE-2066: READY` when the witness compiles.
 *
 *   npx tsx scripts/repros/2026-11-29-ce2066-captured-tuple-declines.mts
 */
import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../src/epsil';

console.warn = () => {};
const ce = new ComputeEngine() as any;
ce.declare('hostApply', {
  signature: '(any) -> real',
  keeps: false,
  evaluate: ([f]: any[], { engine }: any) =>
    engine.function('Apply', [f, engine.number(1)]).evaluate(),
});
let ready = false;
for (const [label, source] of [
  [
    'control, two real locals',
    '(t: real) => do { let px = cos(t); let py = sin(t); hostApply((x: real) => x + px + py) }',
  ],
  [
    'the witness, a point',
    '(t: real) => do { let p = (cos(t), sin(t)); hostApply((x: real) => x + p[1] + p[2]) }',
  ],
] as [string, string][]) {
  const f = executeEpsil(ce, source).value;
  const r = compile(f) as any;
  const interpreted = ce.function('Apply', [f, ce.number(0)]).N().re;
  console.log(
    `${label}: ${r.success ? `compiles, run(0) = ${r.run(0)}` : `declines: ${r.diagnostic?.message}`}; interpreter ${interpreted}`
  );
  if (label.startsWith('the witness')) ready = r.success;
}
console.log(ready ? 'CE-2066: READY' : 'CE-2066: NOT READY (the witness declines)');
