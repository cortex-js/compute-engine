/**
 * The interpreter fallback of a body taken out of its function literal,
 * compiled with `inputs` that names a parameter of that function.
 *
 *   npx tsx scripts/repros/2026-11-29-fallback-body-out-of-function-input.mts
 */
import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../src/epsil';

const ce = new ComputeEngine() as any;
console.warn = () => {};
// A function of the host that applies its argument to 1. A function literal
// that reads a parameter of the compiled code, given to it, declines.
ce.declare('hostApply1', {
  signature: '(any) -> real',
  evaluate: ([f]: any[], { engine }: any) =>
    engine.function('Apply', [f, engine.number(1)]).evaluate(),
});
// The second program declines (see the `success` field), so its `run` is
// the interpreter fallback; the control compiles.
for (const [label, source] of [
  ['control, compiles', '(k: integer) => k + 1'],
  ['declines, fallback', '(k: integer) => k + hostApply1((x: real) => x + k)'],
] as [string, string][]) {
  const f = executeEpsil(ce, source).value as any;
  const whole = compile(f, { fallback: true }) as any;
  const body = compile(f.op1, { inputs: { k: 'integer' }, fallback: true }) as any;
  console.log(
    `${label}: whole function success=${whole.success} run(2)=${whole.run(2)};`,
    `body with inputs success=${body.success} run({k: 2})=${body.run({ k: 2 })}`
  );
}
