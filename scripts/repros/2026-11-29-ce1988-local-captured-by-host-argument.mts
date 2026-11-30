/**
 * CE-1988: a function value that compiled code gives to a function of the
 * host and that reads a local of the compiled code. Prints the facts that
 * `docs/plans/2026-11-29-ce1988-function-value-bindings.md` cites: the
 * interpreter's values (sections A, C, D), the declines of compiled
 * JavaScript (B), and what a host gets when it compiles the function value
 * that it received (E, F). The last line is `CE-1988: READY` when the
 * witness of the issue compiles.
 *
 *   npx tsx scripts/repros/2026-11-29-ce1988-local-captured-by-host-argument.mts
 */
import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../src/epsil';

const ce = new ComputeEngine() as any;
const received: any[] = [];
// `hostApply` applies its function argument only before it returns
// (`keeps: false`); `hostKeep` keeps it (the default).
ce.declare('hostApply', {
  signature: '(any) -> real',
  keeps: false,
  evaluate: ([f]: any[], { engine }: any) => {
    received.push(f);
    return engine.function('Apply', [f, engine.number(1)]).evaluate();
  },
});
const kept: any[] = [];
ce.declare('hostKeep', {
  signature: '(any) -> nothing',
  evaluate: ([f]: any[], { engine }: any) => {
    kept.push(f);
    return engine.symbol('Nothing');
  },
});
const apply = (f: any, x: number): string =>
  ce.function('Apply', [f, ce.number(x)]).evaluate().toString();
const value = (source: string): string =>
  executeEpsil(ce, source).value.toString();
const oneLine = (code: string): string => code.replace(/\s+/g, ' ');
/** The code of a compilation, or its decline. */
const compiled = (expr: unknown, options: object = {}): string => {
  const deps = new Set<string>();
  const r = compile(expr as never, { ...options, symbolDeps: deps }) as any;
  return r.success
    ? `${oneLine(r.code)} | free ${JSON.stringify(r.freeSymbols)} | symbolDeps [${[...deps]}]`
    : `declines: ${r.diagnostic?.message}`;
};
// The declines print a line on the console; this script prints them itself.
console.warn = () => {};

console.log('A. The interpreter reads and writes the local by reference');
console.log(
  '  the outer code writes the local after the function is made (201):',
  value(`let a1 = (t: real) => do { let turn = t; let g = (x: real) => x + turn; turn = 200; hostApply(g) }
a1(10)`)
);
console.log(
  '  the function writes the local (11):',
  value(`let a2 = (t: real) => do { let turn = t; hostApply((x: real) => do { turn = turn + x; turn }); turn }
a2(10)`)
);
console.log(
  '  the function writes a parameter of the outer function (11):',
  value(`let a3 = (t: real) => do { hostApply((x: real) => do { t = t + x; t }); t }
a3(10)`)
);

console.log('B. Compiled JavaScript');
let ready = false;
for (const [label, source, options] of [
  ['control, a function that reads no name', '(t: real) => hostApply((x: real) => x + 1)'],
  ['a local of the block (the witness)', '(t: real) => do { let turn = t / 10; hostApply((x: real) => x + turn) }'],
  ['a parameter', '(t: real) => hostApply((x: real) => x + t)'],
  ['a loop variable', '(t: real) => do { let acc = 0; for i in 1..3 { acc = acc + hostApply((x: real) => x + i) }; acc }'],
  ['a parameter of a user function', '(t: real) => paint(t / 10)'],
  ['an input of the compilation', '(t: real) => hostApply((x: real) => x + q)', { inputs: { q: 'real' } }],
  ['a function value held in a local', '(t: real) => do { let g = (x: real) => x + 1; hostApply(g) }'],
] as [string, string, object?][]) {
  if (label.includes('user function'))
    executeEpsil(ce, 'function paint(turn: real) -> real { hostApply((x: real) => x + turn) }');
  if (label.includes('input')) executeEpsil(ce, 'let q: real');
  const text = compiled(executeEpsil(ce, source).value, options);
  if (label.includes('witness')) ready = !text.startsWith('declines');
  console.log(`  ${label}: ${text}`);
}

console.log('C. The function values of two calls of the outer function (interpreter)');
received.length = 0;
executeEpsil(
  ce,
  `let c = (t: real) => do { let turn = t / 10; hostApply((x: real) => x + turn) }
[c(10), c(20)]`
);
const [g1, g2] = received;
console.log('  the same json:', JSON.stringify(g1.json) === JSON.stringify(g2.json), JSON.stringify(g1.json));
console.log('  the same object:', g1 === g2, '| isSame:', g1.isSame(g2));

console.log('D. A host that keeps the function (interpreter)');
kept.length = 0;
executeEpsil(
  ce,
  `let d = (t: real) => do { let turn = t; hostKeep((x: real) => do { turn = turn + x; turn }); hostKeep((x: real) => x + turn); turn = turn + 100; turn }
d(10)`
);
console.log(
  '  after the outer call returned: read (110), write (111), write (112), read (112):',
  [apply(kept[1], 0), apply(kept[0], 1), apply(kept[0], 1), apply(kept[1], 0)].join(', ')
);
kept.length = 0;
executeEpsil(
  ce,
  `let d2 = (t: real) => do { for i in 1..3 { let k = i * t; hostKeep((x: real) => x + k + i) }; 0 }
d2(10)`
);
console.log('  one function for each pass of a loop (11, 22, 33):', kept.map((f) => apply(f, 0)).join(', '));
kept.length = 0;
executeEpsil(
  ce,
  `let d3 = (t: real) => do { let k = t; hostKeep((x: real) => x + k); 0 }
d3(1); d3(2)`
);
console.log('  one function for each call of the outer function (1, 2):', kept.map((f) => apply(f, 0)).join(', '));

console.log('E. The host compiles the function value that it received (C), as the root');
console.log('  first call: ', compiled(g1));
console.log('  second call:', compiled(g2));
console.log('  with inputs:', compiled(g1, { inputs: { turn: 'real' } }));

console.log('F. The host compiles a loop that calls the function value (the form of a pixel loop)');
const rows: string[] = [];
ce.declare('hostFill', {
  signature: '(any) -> real',
  evaluate: ([f]: any[]) => {
    for (const inputs of [{}, { turn: 'real' }]) {
      ce.pushScope();
      try {
        ce.declare('kernelFn', { value: f });
        const loop = executeEpsil(
          ce,
          '(kernelY: integer) => do { let acc = 0; for kernelX in 0..3 { acc = acc + kernelFn(kernelX, kernelY) }; acc }'
        ).value;
        const text = compiled((loop as any).op1, { inputs: { kernelY: 'integer', ...inputs } });
        // The body of the loop: only the read of the function is of interest.
        rows.push(`inputs ${JSON.stringify(inputs)}: ${text.replace(/^.*?(v\d+ = \(v\d+ \+ [^;]*;).*?(\| free)/, '… $1 … $2')}`);
        // The same call as a shader expression.
        ce.declare('kernelX', 'integer');
        ce.declare('kernelY', 'integer');
        const call = ce.function('kernelFn', [ce.symbol('kernelX'), ce.symbol('kernelY')]);
        rows.push(`glsl, inputs ${JSON.stringify(inputs)}: ${compiled(call, { to: 'glsl', inputs })}`);
      } finally {
        ce.popScope();
      }
    }
    return ce.number(0);
  },
});
for (const [label, source] of [
  ['a local written once', `let f1 = (t: real) => do { let turn = t / 10; hostFill((x, y) => x + y + turn) }
f1(10)`],
  ['a local written twice', `let f2 = (t: real) => do { let turn = t / 10; turn = turn + 1; hostFill((x, y) => x + y + turn) }
f2(10)`],
]) {
  rows.length = 0;
  executeEpsil(ce, source);
  console.log(`  ${label}`);
  for (const row of rows) console.log(`    ${row}`);
}

console.log(ready ? 'CE-1988: READY' : 'CE-1988: NOT READY (the witness of section B declines)');
