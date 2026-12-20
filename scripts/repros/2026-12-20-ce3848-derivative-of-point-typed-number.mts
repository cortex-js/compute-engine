// CE-3848: the static type of `D(q, u)` for a point-typed `q` was `number`,
// where the value is a point; for a `broadcastable` point the value was the
// scalar `0`, which is not a zero for a point.
// Run from the repository root:
//   npx tsx scripts/repros/2026-12-20-ce3848-derivative-of-point-typed-number.mts
// WAITING while a line shows the type `number` or the value `0`.
import { ComputeEngine } from '../../src/compute-engine';

for (const decl of [
  'tuple<number, number, number>',
  'broadcastable<tuple<number, number, number>>',
]) {
  const ce = new ComputeEngine();
  ce.declare('q', decl);
  ce.declare('u', 'real');
  const d = ce.box(['D', 'q', 'u']);
  const f = ce.parse(
    `(p: ${decl}) \\mapsto \\frac{\\mathrm{d}}{\\mathrm{d}u} p`
  );
  const call = ce.box(['Apply', f, ['Tuple', 1, 2, 3]]);
  console.log(
    [
      decl,
      `type of D(q, u): ${d.type.toString()}`,
      `value: ${d.evaluate().toString()}`,
      `type of f = p ↦ D(p, u): ${f.type.toString()}`,
      `f((1, 2, 3)): ${call.evaluate().toString()}`,
    ].join(' | ')
  );
}
