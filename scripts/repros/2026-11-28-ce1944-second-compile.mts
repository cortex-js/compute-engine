/**
 * CE-1944, option (a): an integral whose antiderivative search ended
 * without a closed form is not searched again. Each witness compiles twice
 * in one process, as a Tycho row does (javascript, then interval-js), then
 * the javascript target once more. Prints the time of each compile; the
 * second and third should be near the `NIntegrate` time (about 20 ms), and
 * the code of each target must be the same as on the first compile.
 *
 *   npx tsx scripts/repros/2026-11-28-ce1944-second-compile.mts
 */
import { loadavg } from 'node:os';
import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compute-engine/compilation/compile-expression';

const fn = (body: unknown, ...params: unknown[]) => ['Function', ['Block', body], ...params];
function declare(ce: any, name: string, type: string, value?: unknown) {
  ce.declare(name, { type, inferred: false, constant: false });
  if (value !== undefined) ce.assign(name, ce.box(value));
}

const witnesses: Record<string, (ce: any) => unknown> = {
  jejjp: (ce) => {
    declare(ce, 'x', 'real');
    declare(ce, 't', 'real');
    declare(ce, 'K', '(x: number) -> number',
      fn(['If', ['LessEqual', ['Abs', 'x'], 1], ['Add', ['Multiply', 0.5, ['Cos', ['Multiply', 3.14, 'x']]], 0.5]], ['Typed', 'x', "'number'"]));
    declare(ce, 's', '(x: unknown) -> number',
      fn(['Multiply', ['Add', ['Multiply', 0.5, ['Cos', ['Multiply', 3.14, ['Add', ['Negate', 't'], 'x']]]], 0.5], ['K', 'x']], 'x'));
    return ['Divide', ['s', 'x'], ['Integrate', fn(['s', 'x'], 'x'), ['Limits', 'x', -1, 1]]];
  },
  trqr: (ce) => {
    declare(ce, 'x', 'real');
    declare(ce, 'f', '(x: number, a: number) -> number',
      fn(['Multiply', ['Divide', 1, ['Multiply', 'a', ['Add', ['Negate', 'a'], 1]]], ['ElementMax', 0, ['Add', ['Negate', ['ElementMax', 0, ['Add', ['Negate', 'a'], 'x']]], ['ElementMin', ['Add', ['Negate', 'a'], 1], 'x']]]],
        ['Typed', 'x', "'number'"], ['Typed', 'a', "'number'"]));
    declare(ce, 'm_2', '(a: unknown) -> number',
      fn(['Integrate', fn(['Multiply', ['f', 'x', 'a'], ['Power', 'x', 2]], 'x'), ['Limits', 'x', 0, 1]], 'a'));
    return ['m_2', 'x'];
  },
};

console.log(`load ${loadavg()[0].toFixed(1)}`);
for (const [name, build] of Object.entries(witnesses)) {
  const ce = new ComputeEngine();
  ce.pushScope();
  const expr = ce.box(build(ce) as any);
  const js = { to: 'javascript', mode: 'strict', iterationBudget: 1_000_000, inputs: { x: 'real', t: 'real' } };
  const iv = { to: 'interval-js', iterationBudget: 1_000_000, symbolic: ['x', 't'] };
  const codes: Record<string, string> = {};
  const row: string[] = [];
  for (const [label, opts] of [['js', js], ['iv', iv], ['js', js]] as const) {
    const t0 = performance.now();
    const r = compile(expr, opts as never) as unknown as { success: boolean; code: string };
    row.push(`${label} ${(performance.now() - t0).toFixed(0)} ms`);
    if (codes[label] !== undefined && codes[label] !== r.code) row.push('CODE DIFFERS');
    codes[label] ??= r.code;
  }
  // The interval-js code of a fresh engine, where that target searches.
  const fresh = new ComputeEngine();
  fresh.pushScope();
  const ivFirst = (compile(fresh.box(build(fresh) as any), iv as never) as unknown as { code: string }).code;
  if (ivFirst !== codes.iv) row.push('IV CODE DIFFERS FROM A FRESH ENGINE');
  console.log(`${name}: ${row.join(', ')}`);
}
