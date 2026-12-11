import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';
import type { OperatorDefinition } from '../../../src/compute-engine/global-types';

// CE-2728. `Solve`, `NSolve`, `Integrate` and `Limit` hold their operand and
// have no rule for an operator that the host declares with a JavaScript
// `evaluate` handler: the expression that such a call stands for is known
// only to the handler. A notebook declares `Out(n)` as "the value of cell
// n". These operators read the value of such a call before they work, as
// they read the value of a symbol (`p := 3x^2 - 2x - 4`, then
// `Solve(p, x)`), when the call is pure and has no symbol in its operands
// (`reduceHostCall()` in boxed-expression/utils.ts). Every other call of a
// host operator stays as it is: the second and third groups give the cases.

const ROOTS = [
  'List',
  ['Add', ['Rational', 1, 3], ['Divide', ['Sqrt', 13], 3]],
  ['Add', ['Rational', 1, 3], ['Negate', ['Divide', ['Sqrt', 13], 3]]],
];

/** An engine where `Out(n)` is the polynomial `3x^2 - 2x - 4`. `calls.n`
 * counts the calls of the handler. */
function engine(flags: Partial<OperatorDefinition> = {}) {
  const ce = new ComputeEngine();
  const value = ce.parse('3x^2 - 2x - 4');
  const calls = { n: 0 };
  ce.declare('Out', {
    signature: '(integer) -> any',
    evaluate: () => {
      calls.n += 1;
      return value.evaluate();
    },
    ...flags,
  });
  return { ce, calls };
}

/** An engine with two numeric operators: `Halve` gives `NaN` for a symbol,
 * and `Twice` accepts one. */
function numericEngine() {
  const ce = new ComputeEngine();
  ce.declare('Halve', {
    signature: '(number) -> number',
    evaluate: ([a], { engine }) => engine.number(a.re / 2),
  });
  ce.declare('Twice', {
    signature: '(number) -> number',
    evaluate: ([x]) => x.mul(2),
  });
  return ce;
}

describe('a call of a host operator with no symbol in its operands', () => {
  test.each([
    ['Solve, the call is the equation', ['Solve', ['Out', 2], 'x'], ROOTS],
    [
      'Solve, one side of an Equal',
      ['Solve', ['Equal', ['Out', 2], 0], 'x'],
      ROOTS,
    ],
    [
      'Solve, a system',
      [
        'Solve',
        ['List', ['Equal', ['Out', 2], 'y'], ['Equal', 'y', 1]],
        ['List', 'x', 'y'],
      ],
      ['List', ['Tuple', ['Rational', 5, 3], 1], ['Tuple', -1, 1]],
    ],
    [
      'Integrate',
      ['Integrate', ['Out', 2], 'x'],
      [
        'Add',
        ['Power', 'x', 3],
        ['Negate', ['Power', 'x', 2]],
        ['Multiply', -4, 'x'],
      ],
    ],
    ['a definite Integrate', ['Integrate', ['Out', 2], ['Limits', 'x', 0, 1]], -4],
    ['Limit', ['Limit', ['Out', 2], 'x', 1], -3],
  ])('%s', (_, expr, expected) => {
    const { ce } = engine();
    expect(ce.box(expr as never).evaluate().json).toEqual(expected);
  });

  test('Solve, from LaTeX', () => {
    const { ce } = engine();
    expect(
      ce.parse('\\operatorname{Solve}(\\operatorname{Out}(2), x)').evaluate()
        .json
    ).toEqual(ROOTS);
  });

  test('NSolve', () => {
    const { ce } = engine();
    const roots = ce.box(['NSolve', ['Out', 2], 'x'] as never).evaluate();
    expect(roots.operator).toBe('List');
    expect(roots.nops).toBe(2);
  });

  // The variable keeps no value while the call is evaluated: with the value
  // of `x`, the handler gives the number 61, and `Solve` answers `[]`, which
  // states that the equation has no solution.
  test.each([
    ['Solve', ['Solve', ['Out', 2], 'x'], ROOTS],
    ['Limit', ['Limit', ['Out', 2], 'x', 1], -3],
  ])('%s with a variable that has a value', (_, expr, expected) => {
    const { ce } = engine();
    ce.assign('x', 5);
    expect(ce.box(expr as never).evaluate().json).toEqual(expected);
  });

  test('a factor of the equation', () => {
    const ce = numericEngine();
    const solve = ['Solve', ['Equal', ['Multiply', 'x', ['Halve', 4]], 6], 'x'];
    expect(ce.box(solve as never).evaluate().json).toEqual(['List', 3]);
  });

  // The value that the handler returns is not canonical.
  test('a handler that returns a parsed expression', () => {
    const ce = new ComputeEngine();
    ce.declare('Raw', {
      signature: '(integer) -> any',
      evaluate: (_ops, { engine }) =>
        engine.parse('x^2-4', { canonical: false }),
    });
    expect(ce.box(['Solve', ['Raw', 2], 'x']).evaluate().json).toEqual([
      'List',
      2,
      -2,
    ]);
    expect(ce.box(['Integrate', ['Raw', 2], 'x']).evaluate().json).toEqual([
      'Add',
      ['Multiply', ['Rational', 1, 3], ['Power', 'x', 3]],
      ['Multiply', -4, 'x'],
    ]);
  });
});

describe('a call of a host operator with a symbol in its operands stays as it is', () => {
  // `Halve(x)` evaluates to `NaN`: `Solve` of that value is `[]`, and the
  // integral is `NaN`.
  test('a handler that gives NaN for a symbol', () => {
    const ce = numericEngine();
    const solve = ['Solve', ['Equal', ['Halve', 'x'], 1], 'x'];
    expect(ce.box(solve as never).evaluate().json).toEqual(solve);
    expect(
      ce.box(['Integrate', ['Halve', 'x'], 'x']).evaluate().operator
    ).toBe('Integrate');
    expect(ce.box(['Limit', ['Halve', 'x'], 'x', 4]).evaluate().json).toEqual(2);
  });

  test('a handler that accepts a symbol', () => {
    const ce = numericEngine();
    const solve = ['Solve', ['Equal', ['Twice', 'x'], 4], 'x'];
    expect(ce.box(solve as never).evaluate().json).toEqual(solve);
  });

  // The index `k` has a value only while the sum is evaluated.
  test('the index of a Sum', () => {
    const ce = numericEngine();
    const sum = ['Sum', ['Halve', 'k'], ['Limits', 'k', 1, 4]];
    expect(
      ce.box(['Solve', ['Equal', sum, 'x'], 'x'] as never).evaluate().json
    ).toEqual(['List', { num: '5.0' }]);
  });

  // The local `a` has its value only while the block is evaluated.
  test('a local of a Block', () => {
    const ce = numericEngine();
    const block = [
      'Block',
      ['Declare', 'a', { str: 'integer' }],
      ['Assign', 'a', 3],
      ['Twice', 'a'],
    ];
    expect(
      ce.box(['Integrate', ['Multiply', 'x', block], 'x'] as never).evaluate()
        .json
    ).toEqual(['Multiply', 3, ['Power', 'x', 2]]);
  });
});

describe('a call of a host operator that stays as it is for another reason', () => {
  test('a handler that gives NaN', () => {
    const ce = new ComputeEngine();
    ce.declare('Undefined', {
      signature: '(number) -> number',
      evaluate: (_ops, { engine }) => engine.number(NaN),
    });
    const solve = ['Solve', ['Equal', ['Add', 'x', ['Undefined', 1]], 6], 'x'];
    expect(ce.box(solve as never).evaluate().json).toEqual(solve);
  });

  test('a handler that gives an error', () => {
    const ce = new ComputeEngine();
    ce.declare('Bad', {
      signature: '(number) -> number',
      evaluate: (_ops, { engine }) => engine.error('incompatible-type'),
    });
    const solve = ['Solve', ['Equal', ['Bad', 1], 4], 'x'];
    expect(ce.box(solve as never).evaluate().json).toEqual(solve);
    expect(ce.box(['Integrate', ['Bad', 1], 'x']).evaluate().json).toEqual([
      'Multiply',
      'x',
      ['Bad', 1],
    ]);
  });

  test('an operator that is not pure', () => {
    const pure = engine();
    const impure = engine({ pure: false });
    const solve = ['Solve', ['Out', 2], 'x'];
    expect(pure.ce.box(solve as never).evaluate().json).toEqual(ROOTS);
    expect(impure.ce.box(solve as never).evaluate().json).toEqual(solve);
  });

  // The value is an error only in its canonical form: `Sin` has one operand.
  test('a handler that gives an invalid expression, not canonical', () => {
    const ce = new ComputeEngine();
    ce.declare('RawError', {
      signature: '() -> any',
      evaluate: (_ops, { engine }) =>
        engine.box(['Sin', 'x', 'x'], { canonical: false }),
    });
    const solve = ['Solve', ['Equal', ['RawError'], 1], 'x'];
    expect(ce.box(solve as never).evaluate().json).toEqual(solve);
    expect(ce.box(['Integrate', ['RawError'], 'x']).evaluate().json).toEqual([
      'Multiply',
      'x',
      ['RawError'],
    ]);
  });

  // `Expand`, `Factor` and the polynomial operators do not read the value
  // of the call (CE-2758): under `Expand`, the call reaches `Solve` as it is.
  test('a call in the operand of Expand', () => {
    const { ce, calls } = engine();
    const product = ['Multiply', 'x', ['Out', 2]];
    expect(ce.box(['Expand', product] as never).evaluate().json).toEqual(
      product
    );
    expect(calls.n).toBe(0);
    const solve = ['Solve', ['Expand', ['Out', 2]], 'x'];
    expect(ce.box(solve as never).evaluate().json).toEqual(solve);
  });

  // A call of a member of a protocol with no symbol in its operands is read
  // as its value, and the `k` of the body is the unknown
  // (`docs/SCOPING-MODEL.md`, "The variable of a formula"): `4k = 1`.
  test('a member of a protocol', () => {
    const ce = new ComputeEngine();
    const result = executeEpsil(
      ce,
      `protocol Area { function area(self: Self) -> number }
type Circle = tuple<radius: number> is Area {
  function area(self: Circle) -> number { k * self.radius^2 }
}
solve(area(Circle(2)) == 1, k)`
    );
    expect(result.value.json).toEqual(['List', ['Rational', 1, 4]]);
  });
});
