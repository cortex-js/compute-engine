/**
 * CE-2068: an expression that calls a user function which assigns a variable
 * of the engine, and reads that variable in the same expression. The value of
 * such an expression is not specified (user decision 2026-11-29), but the
 * routes of one engine must agree: `N()`, `evaluate()`, an Epsil program and
 * compiled JavaScript.
 *
 * On 0.207.0, `N()` gives another number than the three other routes for a
 * sum and a product. The script prints the four routes of each form and reads
 * READY when they agree for every form.
 *
 *   npx tsx scripts/repros/2026-11-29-ce2068-compiled-read-before-assigning-call.mts
 */
import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../src/epsil';

console.warn = () => {};

const SETUP = `let total: real = 0
let bump = (t: real) => do { total = total + t; total }
function pair(a: real, b: real) -> real { 10 * a + b }`;

/** A new engine with the declarations: each route starts with `total` 0. */
function engine(): any {
  const ce = new ComputeEngine() as any;
  executeEpsil(ce, SETUP);
  return ce;
}

/** The value of the function `source` at 3, by each route. */
function routes(source: string): Record<string, string> {
  const show = (v: unknown): string =>
    typeof v === 'number' ? String(v) : JSON.stringify(v);

  let ce = engine();
  let f = executeEpsil(ce, source).value;
  const n = show(ce.function('Apply', [f, ce.number(3)]).N().re);

  ce = engine();
  f = executeEpsil(ce, source).value;
  const evaluated = show(ce.function('Apply', [f, ce.number(3)]).evaluate().re);

  ce = engine();
  const program = show(
    (executeEpsil(ce, `let f = ${source}\nf(3)`).value as any).re
  );

  ce = engine();
  f = executeEpsil(ce, source).value;
  const result = compile(f) as any;
  let compiled: string;
  if (!result.success) compiled = `declines: ${result.diagnostic?.message}`;
  else {
    // A function that writes a variable back returns the value first.
    const value = result.run(3);
    compiled = show(Array.isArray(value) ? value[0] : value);
  }
  return { 'N()': n, 'evaluate()': evaluated, program, compiled };
}

const forms: [string, string][] = [
  [
    '[control] two statements',
    '(t: real) => do { let a = bump(t); a + total }',
  ],
  [
    '[control] a call, then the variable, as arguments',
    '(t: real) => pair(bump(t), total)',
  ],
  ['[case] a sum, the call first', '(t: real) => bump(t) + total'],
  ['[case] a sum, the read first', '(t: real) => total + bump(t)'],
  [
    '[case] a sum of two calls and the variable',
    '(t: real) => bump(t) + bump(t) + total',
  ],
  ['[case] a product', '(t: real) => bump(t) * total'],
];

let ready = true;
let controls = true;
for (const [label, source] of forms) {
  const values = routes(source);
  const same = new Set(Object.values(values)).size === 1;
  if (!same) {
    if (label.startsWith('[control]')) controls = false;
    else ready = false;
  }
  console.log(
    `${label}: ${Object.entries(values)
      .map(([route, value]) => `${route} ${value}`)
      .join('; ')}${same ? '' : '  (the routes differ)'}`
  );
}
if (!controls)
  console.log('CE-2068: CONTROL BROKEN (the routes of a control differ)');
else console.log(ready ? 'CE-2068: READY' : 'CE-2068: NOT READY');
