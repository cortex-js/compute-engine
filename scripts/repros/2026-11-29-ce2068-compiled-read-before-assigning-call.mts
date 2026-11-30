/**
 * CE-2068: a compiled expression that calls a user function which assigns a variable
 * of the engine, and reads that variable in the same expression.
 *
 *   npx tsx scripts/repros/2026-11-29-ce2068-compiled-read-before-assigning-call.mts
 */
import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../src/epsil';

console.warn = () => {};
for (const [label, source] of [
  ['the call first', '(t: real) => bump(t) + total'],
  ['the read first', '(t: real) => total + bump(t)'],
  ['two statements', '(t: real) => do { let a = bump(t); a + total }'],
] as [string, string][]) {
  const run = (compiled: boolean): string => {
    const ce = new ComputeEngine() as any;
    executeEpsil(
      ce,
      'let total: real = 0\nlet bump = (t: real) => do { total = total + t; total }'
    );
    const f = executeEpsil(ce, source).value;
    if (!compiled)
      return `${ce.function('Apply', [f, ce.number(3)]).N().re} (${JSON.stringify(f.json)})`;
    const r = compile(f) as any;
    const v = r.run(3);
    return r.success
      ? `${JSON.stringify(v)} | ${String(r.code).replace(/\s+/g, ' ')}`
      : `declines: ${r.diagnostic?.message}`;
  };
  console.log(`${label}: interpreter ${run(false)}`);
  console.log(`  compiled ${run(true)}`);
}
