import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import type { Expression } from '../../../src/compute-engine/global-types';
import { BoxedFunction } from '../../../src/compute-engine/boxed-expression/boxed-function';
import { opsReads } from '../../utils';

/**
 * CE-1673: under `.N()`, a function of an exact operand (`Sin(1/3)`,
 * `Sqrt(√2 + 1)`) evaluates the operand at the working precision, then
 * again at a raised precision (`guardDigitsN()`,
 * `exact-operands-under-n.ts`). The memo of the shared nodes
 * (`shared-evaluation-memo.ts`) kept one entry for each node, so each of the
 * two evaluations replaced the entry of the other, and a node that the
 * expression uses at many places was evaluated again at each path to it.
 * The test that a guarded operand needs (`isExactConstantExpression()`)
 * also walked each path. A loop that reads its variable twice in each pass,
 * run exactly on integer inputs, makes such an expression: the black-hole
 * function of the Tycho showcase took about 21 seconds for one point.
 *
 * As in `ce-601-shared-evaluation.test.ts`, the tests count the reads of the
 * operands of a node (`opsReads()`), not the time: a walk of each path reads
 * them 2^depth times.
 */

/**
 * The number of calls of `evaluate()` of a function expression that `f`
 * makes. Two tests count these, not the reads of operands: other walks of
 * the exact value read each path, at little cost at these sizes (CE-2158
 * removed the largest, `isSame()` of two copies of it).
 */
function evaluations(f: () => void): number {
  const proto = BoxedFunction.prototype;
  const original = proto.evaluate;
  let count = 0;
  proto.evaluate = function (this: BoxedFunction, ...args) {
    count += 1;
    return original.apply(this, args);
  };
  try {
    f();
  } finally {
    proto.evaluate = original;
  }
  return count;
}

/** `Sin(Max(t, t))` nested `depth` deep over `1/3`: every level holds the
 * same node twice, and each `Sin` reads its exact operand with guard
 * digits. */
function tower(ce: ComputeEngine, depth: number): Expression {
  let t: Expression = ce.number([1, 3]);
  for (let i = 0; i < depth; i++)
    t = ce.function('Sin', [ce.function('Max', [t, t])]);
  return t;
}

describe('CE-1673: SHARED NODES UNDER THE GUARD DIGITS OF N()', () => {
  test('A tower of 2^16 paths of guarded exact operands', () => {
    const ce = new ComputeEngine();
    const value = (depth: number) => {
      let x = 1 / 3;
      for (let i = 0; i < depth; i++) x = Math.sin(x);
      return x;
    };
    const short = opsReads(() =>
      expect(tower(ce, 8).N().re).toBeCloseTo(value(8), 12)
    );
    expect(
      opsReads(() => expect(tower(ce, 16).N().re).toBeCloseTo(value(16), 12))
    ).toBeLessThan(4 * short);
  });

  test('An exact recursive result that holds one value three times', () => {
    // The witness of CE-2132: `f(k)` holds the node of `f(k - 1)` three
    // times, so its value has about `k` distinct nodes and `3^k` paths.
    const ce = new ComputeEngine();
    const c = () => ['f', ['Subtract', 'k', 1]] as const;
    ce.declare('f', '(integer) -> real');
    ce.assign(
      'f',
      ce.box([
        'Function',
        [
          'If',
          ['Equal', 'k', 0],
          1,
          ['Add', c(), ['Multiply', ['Sin', c()], ['Cos', c()]]],
        ],
        'k',
      ])
    );
    const values = [8, 16].map((k) => ce.box(['f', k]).evaluate());
    const short = evaluations(() =>
      expect(values[0].N().re).toBeCloseTo(Math.PI / 2, 12)
    );
    // About 3 times the evaluations of depth 8; 3^8 times for a walk of
    // each path.
    expect(
      evaluations(() => expect(values[1].N().re).toBeCloseTo(Math.PI / 2, 12))
    ).toBeLessThan(6 * short);
  });

  test('A loop that reads its variable twice in each pass, on integer inputs', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      `function f(x: real, n: integer) -> real {
        let r = x
        for k in 1..n {
          let c = sqrt(1 + 1/r)
          r = max(sqrt(r + c), 1.01)
        }
        r
      }`
    );
    const run = (n: number) =>
      ce.function('f', [ce.number(5), ce.number(n)]).N().re;
    const short = evaluations(() => run(6));
    let value = 0;
    const long = evaluations(() => {
      value = run(12);
    });
    // About 4 times the evaluations of 6 passes; about 40 times before.
    expect(long).toBeLessThan(8 * short);
    let r = 5;
    for (let k = 0; k < 12; k++)
      r = Math.max(Math.sqrt(r + Math.sqrt(1 + 1 / r)), 1.01);
    expect(value).toBeCloseTo(r, 12);
  });
});
