/**
 * The walks of boxing, typing and compilation visit a node that several
 * operands share once, not once per path (CE-1240, CE-1426).
 *
 * Each test builds a tower `t_k = F(t_(k-1), t_(k-1))` with ONE node object
 * as both operands: about `d` nodes and `2^d` paths. A walk with no visited
 * set takes time exponential in `d`. The depths are chosen so that such a
 * walk takes minutes, and the linear walk a few milliseconds. The bound of
 * each test is a hang guard (`HANG_GUARD_MS`), not a measure of speed.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine/global-types';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { typeMayHoldMatrix } from '../../../../src/compute-engine/boxed-expression/matrix-operand';
import { provenShapeMismatch } from '../../../../src/compute-engine/collection-utils';

const HANG_GUARD_MS = 30_000;

function tower(
  depth: number,
  base: Expression,
  step: (t: Expression) => Expression
): Expression {
  let t = base;
  for (let k = 0; k < depth; k++) t = step(t);
  return t;
}

/** The value of the tower `t_k = sin(t_(k-1)) + cos(t_(k-1))`, `t_0 = x`. */
function sinCosTower(depth: number, x: number): number {
  let t = x;
  for (let k = 0; k < depth; k++) t = Math.sin(t) + Math.cos(t);
  return t;
}

function timed<T>(f: () => T): T {
  const start = Date.now();
  const result = f();
  expect(Date.now() - start).toBeLessThan(HANG_GUARD_MS);
  return result;
}

describe('WALKS OF A TREE WITH SHARED OPERANDS', () => {
  it('boxes a tower of If whose condition compares the shared node', () => {
    // The type of `Greater` asks whether its operand holds a restriction
    // (`descriptorMayHoldRestriction()`). The old walk took 43 s at depth 20.
    const ce = new ComputeEngine();
    const t = timed(() =>
      tower(22, ce.symbol('x'), (t) =>
        ce.function('If', [
          ce.function('Greater', [t, ce.number(0)]),
          t,
          ce.function('Negate', [t]),
        ])
      )
    );
    expect(t.operator).toBe('If');
  });

  it('compiles a comparison of a tower over a list', () => {
    const ce = new ComputeEngine();
    ce.declare('L', 'list<real>');
    const t = tower(34, ce.symbol('L'), (t) => ce._fn('Add', [t, t]));
    const result = timed(() => compile(ce._fn('Less', [t, ce.number(1)])));
    expect(result.success).toBe(true);
    expect(result.run!({ L: [0, -1] })).toEqual([true, true]);
  });

  it('compiles a tower of If over a list', () => {
    const ce = new ComputeEngine();
    ce.declare('L', 'list<real>');
    const result = timed(() =>
      compile(
        tower(24, ce.symbol('L'), (t) =>
          ce._fn('If', [
            ce._fn('Greater', [t, ce.number(0)]),
            t,
            ce._fn('Negate', [t]),
          ])
        )
      )
    );
    expect(result.success).toBe(true);
    expect(result.run!({ L: [2, -3] })).toEqual([2, 3]);
  });

  it('compiles a loop whose body holds a tower', () => {
    // The type of the `Loop` searches its body for a `Return` or a `Break`
    // with a value (`loopBodyYieldsValue()`), and the canonical form of each
    // rebuilt `Add` asks whether its operands are scalars
    // (`isProvablyScalarNumber()`).
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    const t = tower(28, ce.symbol('x'), (t) =>
      ce._fn('Add', [ce._fn('Sin', [t]), ce._fn('Cos', [t])])
    );
    const result = timed(() =>
      compile(
        ce.function('Block', [
          ce.function('Declare', ['s', "'real'", 0]),
          ce.function('Loop', [
            ce.function('Assign', [
              's',
              ce._fn('Add', [
                ce.symbol('s'),
                ce._fn('Multiply', [ce.symbol('k'), t]),
              ]),
            ]),
            ce.function('Element', ['k', ce.function('Range', [1, 3])]),
          ]),
          's',
        ])
      )
    );
    expect(result.success).toBe(true);
    // `s = 1·t + 2·t + 3·t`.
    expect(result.run!({ x: 0.5 })).toBeCloseTo(6 * sinCosTower(28, 0.5), 10);
  });

  it('assigns and compiles a user function whose body holds a tower', () => {
    // The signature of the function asks whether each unary application
    // reaches the parameter (`wholeCollectionParameterType()`).
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    const t = tower(30, ce.symbol('x'), (t) =>
      ce._fn('Add', [ce._fn('Sin', [t]), ce._fn('Cos', [t])])
    );
    timed(() =>
      ce.assign(
        'hx',
        ce.function('Function', [ce._fn('Add', [ce.symbol('s'), t]), 's'])
      )
    );
    const result = timed(() => compile(ce.box(['hx', 'x'])));
    expect(result.success).toBe(true);
    expect(result.run!({ x: 0.5 })).toBeCloseTo(0.5 + sinCosTower(30, 0.5), 10);
  });

  it('tells whether a tower is constant (CE-1426)', () => {
    const ce = new ComputeEngine();
    ce.declare('y', 'real');
    const step = (t: Expression) =>
      ce._fn('Add', [ce._fn('Sin', [t]), ce._fn('Cos', [t])]);
    expect(timed(() => tower(40, ce.number(1), step).isConstant)).toBe(true);
    // The free variable is the last operand, so the walk reaches it after it
    // has examined the whole constant tower.
    expect(
      timed(
        () =>
          ce._fn('Add', [tower(40, ce.number(1), step), ce.symbol('y')])
            .isConstant
      )
    ).toBe(false);
  });

  it('evaluates a function that calls itself three times (CE-1426)', () => {
    // Each call returns the same result object for its three calls, and the
    // sum and the product of each level ask whether their operands are
    // constant. The old walk did not return in 40 s at k = 20.
    const ce = new ComputeEngine();
    const call = () => ['f', ['Subtract', 'k', 1]];
    ce.declare('f', '(integer) -> real');
    ce.assign(
      'f',
      ce.box([
        'Function',
        [
          'If',
          ['Equal', 'k', 0],
          1,
          ['Add', call(), ['Multiply', ['Sin', call()], ['Cos', call()]]],
        ],
        'k',
      ])
    );
    const value = timed(() =>
      ce.withTimeLimit({ ms: HANG_GUARD_MS }, () =>
        ce.box(['f', 20]).evaluate()
      )
    );
    expect(value.operator).toBe('Add');
    expect(value.isConstant).toBe(true);
  });

  it('reads a shared node again at another depth (CE-2134)', () => {
    // `typeMayHoldMatrix()` reads the operands of an element-wise call to
    // depth 8 and the type below. `sin(g(x))` is not a matrix by its
    // operand (`g(x)` is typed `unknown`), but its type admits a matrix. So
    // the shared node answers false at depth 1 and true at depth 8, and a
    // walk that skips a node it has seen at another depth gives false.
    const ce = new ComputeEngine();
    const sines = (x: Expression, n: number): Expression =>
      tower(n, x, (t) => ce._fn('Sin', [t]));
    const shared = ce._fn('Sin', [ce.function('g', [ce.symbol('x')])]);
    expect(typeMayHoldMatrix(ce._fn('Add', [shared, shared]))).toBe(false);
    expect(typeMayHoldMatrix(ce._fn('Add', [shared, sines(shared, 7)]))).toBe(
      true
    );
    expect(typeMayHoldMatrix(ce._fn('Add', [sines(shared, 7), shared]))).toBe(
      true
    );
  });

  it('reads the shape of a product of shared factors (CE-2134)', () => {
    // The shape of a sum's operand is read through `Negate` and `Multiply`
    // (`provenListShape()`). A tower of products with the same node as both
    // factors has 2^40 paths.
    const ce = new ComputeEngine();
    ce.declare('p', 'list<real^2>');
    ce.declare('q', 'list<real^3>');
    ce.declare('y', 'real');
    const scalar = tower(40, ce.symbol('y'), (t) => ce._fn('Multiply', [t, t]));
    expect(
      timed(() => provenShapeMismatch(ce, [scalar, ce.symbol('p')]))
    ).toBeUndefined();
    const scaled = tower(40, ce.symbol('p'), (t) =>
      ce._fn('Multiply', [ce._fn('Negate', [t]), ce.symbol('y')])
    );
    expect(
      timed(() => provenShapeMismatch(ce, [scaled, ce.symbol('q')]))?.toString()
    ).toBe('Error("incompatible-dimensions", "2 vs 3")');
    expect(provenShapeMismatch(ce, [scaled, ce.symbol('p')])).toBeUndefined();
  });
});
