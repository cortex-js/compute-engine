// CE-3462: a finite `map` whose function gives an unknown as a bare argument
// of an operator (`polynomialDegree(x^n, x)`, `Rule(x, 2)`) computes its
// elements again at each read, where a `let`, a `const` or a parameter holds
// it. The script counts the calls of `f` for two reads of three elements.
// Run from the repository root:
//   npx tsx scripts/repros/2026-12-18-ce3462-lazy-map-bare-symbol-recomputed.mts
// WAITING while a line marked "witness" shows 6 calls. Controls: the lines
// marked "control" show 3 calls.
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

const bodies: [kind: string, body: string][] = [
  ['control', 'n * x'],
  ['control', 'x^n'],
  ['control', 'polynomialDegree(n, n)'],
  ['control', 'D(n * x, x)'],
  ['witness', 'polynomialDegree(x^n, x)'],
  ['witness', 'polynomialQuotient(x^n, x, x)'],
  ['witness', 'replaceAll(x^n, Rule(x, 2))'],
];

for (const [kind, body] of bodies) {
  const ce: any = new ComputeEngine();
  let calls = 0;
  // Count the calls of `f`. The definition of a function can be replaced
  // while the program is loaded, so each one is wrapped when a statement runs.
  const wrapped = new Set<object>();
  const state = ce._boxingState;
  const asProgramStatement = state.asProgramStatement;
  state.asProgramStatement = function (fn: unknown) {
    const op = ce.lookupDefinition('f')?.operator;
    if (op && !wrapped.has(op) && typeof op.evaluate === 'function') {
      wrapped.add(op);
      const evaluate = op.evaluate;
      op.evaluate = function (ops: unknown, options: unknown) {
        calls++;
        return evaluate.call(this, ops, options);
      };
    }
    return asProgramStatement.call(this, fn);
  };
  const result = executeEpsil(
    ce,
    `function f(n) { ${body} }
let r = map(n => f(n), 1..3)
[listFrom(r), listFrom(r)]`
  ).value.toString();
  console.log(`${kind}  ${body.padEnd(30)} calls of f: ${calls}  ${result}`);
}
