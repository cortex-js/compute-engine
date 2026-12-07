import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import type { Expression } from '../../../src/compute-engine/global-types';
import { opsReads } from '../../utils';

/**
 * CE-2158: `isSame()` (`same()`, `compare.ts`) of two expressions that hold
 * the same node at many places walked each path to that node. Two such
 * expressions built separately are distinct objects with the same
 * structure, so the `a === b` exit does not stop the walk. A loop that reads
 * its variable twice in each pass, run exactly on integer inputs, makes such
 * an expression, and the memo of `factor()` compares two copies of it: 24
 * passes took 7.4 seconds. `same()` now remembers the answer for each pair
 * of nodes during one call.
 *
 * As in `ce-1673-shared-nodes-guard-digits.test.ts`, the tests count the
 * reads of the operands of a node (`opsReads()`), not the time.
 */

/** `Sin(Max(t, t))` nested `depth` deep over `leaf`: every level holds the
 * same node twice, so the expression has 2^depth paths. */
function tower(ce: ComputeEngine, leaf: Expression, depth: number): Expression {
  let t = leaf;
  for (let i = 0; i < depth; i++)
    t = ce.function('Sin', [ce.function('Max', [t, t])]);
  return t;
}

describe('CE-2158: ISSAME OF EXPRESSIONS WITH SHARED NODES', () => {
  test('Two copies of a tower of 2^40 paths', () => {
    const ce = new ComputeEngine();
    const third = () => ce.number([1, 3]);
    const a = tower(ce, third(), 40);
    const b = tower(ce, third(), 40);
    const c = tower(ce, ce.number([1, 4]), 40);
    expect(a).not.toBe(b);
    let same = false;
    // A walk of each path reads about 2^40 operand lists.
    const first = opsReads(() => (same = a.isSame(b)));
    expect(first).toBeLessThan(1000);
    expect(same).toBe(true);
    // Each call starts with an empty memo: a memo kept from the call before
    // would answer at once and read fewer operand lists.
    expect(opsReads(() => a.isSame(b))).toBe(first);
    expect(opsReads(() => (same = a.isSame(c)))).toBeLessThan(1000);
    expect(same).toBe(false);
    expect(b.isSame(a)).toBe(true);
    expect(c.isSame(b)).toBe(false);
  });

  test('Two towers that differ only at one deep node', () => {
    const ce = new ComputeEngine();
    const x = ce.symbol('x');
    const a = tower(ce, x, 30);
    // The same tower, with `Cos` in place of `Sin` at level 5.
    let t = x;
    for (let i = 0; i < 30; i++)
      t = ce.function(i === 5 ? 'Cos' : 'Sin', [ce.function('Max', [t, t])]);
    expect(a.isSame(t)).toBe(false);
    expect(a.isSame(tower(ce, ce.symbol('x'), 30))).toBe(true);
  });

  test('One shared node against many separate copies of it', () => {
    const ce = new ComputeEngine();
    const x = ce.symbol('x');
    const shared = ce.function('Sin', [x]);
    const n = 500;
    const a = ce.function(
      'List',
      Array.from({ length: n }, () => shared)
    );
    const b = ce.function(
      'List',
      Array.from({ length: n }, () => ce.function('Sin', [x]))
    );
    expect(a.isSame(b)).toBe(true);
    expect(b.isSame(a)).toBe(true);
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
    const short = opsReads(() => run(10));
    let value = 0;
    const long = opsReads(() => {
      value = run(20);
    });
    // About 4 times the reads of 10 passes; about 400 times before.
    expect(long).toBeLessThan(10 * short);
    let r = 5;
    for (let k = 0; k < 20; k++)
      r = Math.max(Math.sqrt(r + Math.sqrt(1 + 1 / r)), 1.01);
    expect(value).toBeCloseTo(r, 12);
  });
});
