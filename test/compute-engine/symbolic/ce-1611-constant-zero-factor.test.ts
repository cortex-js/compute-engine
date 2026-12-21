import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

//
// CE-1611: with `z` a constant of value 0, an operand that holds `z` as a
// factor (`-z`, `2z`, `z·x`, `z^n`, `z/x`, `√z`) is not known to be nonzero:
// its value is 0, an infinity or NaN. The rules `0/a -> 0` and `a/a -> 1` do
// not apply to it. `a^0 -> 1` applies when the value of `a` is 0 (`0^0` is 1,
// CE-3146), and not when it may be an infinity (`(x/z)^0` is NaN). A sum that holds `z` and a product that
// holds a constant with a nonzero value keep the rules.
//

const ce = new ComputeEngine();
ce.declare('z', { value: 0, isConstant: true });
ce.declare('w', { value: 3, isConstant: true });
ce.declare('q', { value: NaN, isConstant: true });
ce.declare('L', { value: ['List', 1, 2], isConstant: true });
ce.declare('t', 'real');

const json = (x: MathJsonExpression) => ce.box(x).json;
const evaluate = (x: MathJsonExpression) => ce.box(x).evaluate().json;
const simplify = (x: MathJsonExpression) => ce.box(x).simplify().json;

describe('CE-1611: a power 0 of an operand that holds a constant zero', () => {
  test('the power is 1 for the value 0 and NaN for an infinity (CE-3146)', () => {
    expect(json(['Power', ['Negate', 'z'], 0])).toEqual(1);
    expect(json(['Power', ['Sqrt', 'z'], 0])).toEqual(1);
    expect(simplify(['Power', ['Multiply', 2, 'z'], 0])).toEqual(1);
    expect(ce.parse('(-z)^0').json).toEqual(1);
    // `x` may be infinite: the power is kept, and its value is the generic 1
    const zx: MathJsonExpression = ['Power', ['Multiply', 'z', 'x'], 0];
    expect(json(zx)).toEqual(zx);
    expect(evaluate(zx)).toEqual(1);
    expect(simplify(zx)).toEqual(1);
    const zOverX: MathJsonExpression = ['Power', ['Divide', 'z', 'x'], 0];
    expect(json(zOverX)).toEqual(zOverX);
    expect(evaluate(zOverX)).toEqual(1);
    // `x/z` is `~oo`
    expect(json(['Power', ['Divide', 'x', 'z'], 0])).toEqual('NaN');
  });

  test('a factor whose value may be zero keeps the power', () => {
    expect(json(['Power', ['Multiply', 'q', 't'], 0])).toEqual([
      'Power',
      ['Multiply', 'q', 't'],
      0,
    ]);
    expect(evaluate(['Power', ['Multiply', 'q', 't'], 0])).toEqual('NaN');
  });

  test('a base that is a list is not the number NaN', () => {
    const x: MathJsonExpression = ['Power', ['Multiply', 'z', 'L'], 0];
    expect(json(x)).toEqual(['Power', ['Multiply', 'L', 'z'], 0]);
    expect(evaluate(x)).toEqual(['List', 1, 1]);
  });

  test('a root of index 0 is not read through', () => {
    expect(json(['Power', ['Root', 'z', 0], 0])).not.toEqual('NaN');
    expect(json(['Power', ['Root', 'z', 3], 0])).toEqual(1);
  });
});

describe('CE-1611: a quotient by an operand that holds a constant zero', () => {
  test('0 divided by it is kept, and its value is NaN', () => {
    const x: MathJsonExpression = ['Divide', 0, ['Multiply', 'z', 'x']];
    expect(json(x)).toEqual(['Divide', 0, ['Multiply', 'z', 'x']]);
    expect(evaluate(x)).toEqual('NaN');
    expect(simplify(x)).toEqual('NaN');
    expect(json(['Divide', 0, ['Power', 'z', 'n']])).toEqual([
      'Divide',
      0,
      ['Power', 'z', 'n'],
    ]);
  });

  test('the operand divided by itself is kept', () => {
    const zx: MathJsonExpression = ['Multiply', 'z', 'x'];
    expect(json(['Divide', zx, zx])).toEqual(['Divide', zx, zx]);
    expect(evaluate(['Divide', zx, zx])).toEqual('NaN');
    expect(simplify(['Divide', zx, zx])).toEqual('NaN');
    const zn: MathJsonExpression = ['Power', 'z', 'n'];
    expect(json(['Divide', zn, zn])).toEqual(['Divide', zn, zn]);
  });
});

describe('CE-1611: the rules apply to the other operands', () => {
  test('a product with a constant of nonzero value', () => {
    expect(json(['Power', ['Negate', 'w'], 0])).toEqual(1);
    expect(json(['Divide', 0, ['Multiply', 'w', 'x']])).toEqual(0);
    expect(
      json(['Divide', ['Multiply', 'w', 'x'], ['Multiply', 'w', 'x']])
    ).toEqual(1);
    expect(simplify(['Power', ['Multiply', 2, 'w'], 0])).toEqual(1);
  });

  test('a sum that holds a constant zero', () => {
    // `x + z` is `x`, which is not zero in general.
    expect(simplify(['Power', ['Add', 'x', 'z'], 0])).toEqual(1);
    expect(json(['Divide', 0, ['Add', 'x', 'z']])).toEqual(0);
  });

  test('a constant zero as an exponent', () => {
    expect(json(['Divide', 0, ['Power', 't', 'z']])).toEqual(0);
  });
});

//
// CE-2130: the number 0 written as a factor (`0·x`, `0^n`, `-(0^n)`, `√(0·x)`,
// `x/0`) is read as the constant `z` is. The canonical form keeps these
// operands, because their value is 0, an infinity or NaN.
//
describe('CE-2130: a quotient by an operand that holds the number 0', () => {
  // Its own engine: `n` gets a value in the last test.
  const ce = new ComputeEngine();
  ce.declare('L', 'list<real>');
  const json = (x: MathJsonExpression) => ce.box(x).json;
  const evaluate = (x: MathJsonExpression) => ce.box(x).evaluate().json;
  const simplify = (x: MathJsonExpression) => ce.box(x).simplify().json;
  const simplifiedValue = (x: MathJsonExpression) =>
    ce.box(x).simplify().evaluate().json;

  const zx: MathJsonExpression = ['Multiply', 0, 'x'];
  const zn: MathJsonExpression = ['Power', 0, 'n'];

  test('the operand divided by itself is kept, and its value is NaN', () => {
    expect(json(['Divide', zx, zx])).toEqual(['Divide', zx, zx]);
    expect(evaluate(['Divide', zx, zx])).toEqual('NaN');
    expect(ce.box(['Divide', zx, zx]).N().json).toEqual('NaN');
    // The simplified form is a quotient: its value is the value of `0/0`
    expect(simplifiedValue(['Divide', zx, zx])).toEqual('NaN');
    expect(ce.parse('\\frac{0x}{0x}').evaluate().json).toEqual('NaN');

    // `0^n` has no value until `n` has one: the quotient is kept
    expect(json(['Divide', zn, zn])).toEqual(['Divide', zn, zn]);
    expect(evaluate(['Divide', zn, zn])).toEqual(['Divide', zn, zn]);
    // `0/0`, `NaN/NaN` or `∞/∞`, for each `n`
    expect(simplify(['Divide', zn, zn])).toEqual('NaN');
    expect(ce.parse('\\frac{0^n}{0^n}').json).toEqual(['Divide', zn, zn]);
  });

  test('a float 0, a negation, a square root and a quotient by 0', () => {
    const f: MathJsonExpression = ['Multiply', { num: '0.0' }, 'x'];
    expect(evaluate(['Divide', f, f])).toEqual('NaN');
    const nzn: MathJsonExpression = ['Negate', zn];
    expect(json(['Divide', nzn, nzn])).toEqual(['Divide', nzn, nzn]);
    expect(evaluate(['Divide', ['Sqrt', zx], ['Sqrt', zx]])).toEqual('NaN');
    const x0: MathJsonExpression = ['Divide', 'x', 0];
    expect(json(['Divide', x0, x0])).toEqual(['Divide', x0, x0]);
  });

  test('a common factor does not hide it', () => {
    const xzn: MathJsonExpression = ['Multiply', 'x', zn];
    expect(json(['Divide', xzn, xzn])).toEqual(['Divide', xzn, xzn]);
    expect(evaluate(['Divide', xzn, xzn])).toEqual(['Divide', zn, zn]);
    expect(evaluate(['Divide', ['Multiply', 2, 'x', zn], xzn])).toEqual([
      'Divide',
      ['Multiply', 2, zn],
      zn,
    ]);
  });

  test('0 divided by it is kept, and its value is NaN', () => {
    expect(json(['Divide', 0, zx])).toEqual(['Divide', 0, zx]);
    expect(evaluate(['Divide', 0, zx])).toEqual('NaN');
    expect(simplifiedValue(['Divide', 0, zx])).toEqual('NaN');
    expect(json(['Divide', 0, zn])).toEqual(['Divide', 0, zn]);
    expect(evaluate(['Divide', 0, zn])).toEqual(['Divide', 0, zn]);
    expect(ce.parse('\\frac{0}{0x}').evaluate().json).toEqual('NaN');
  });

  test('its power 0 is kept, and its value is the generic 1 (CE-3146)', () => {
    // `x` and `n` may make the operand infinite: the power is kept
    expect(json(['Power', zx, 0])).toEqual(['Power', zx, 0]);
    expect(json(['Power', ['Negate', zn], 0])).toEqual([
      'Power',
      ['Negate', zn],
      0,
    ]);
    expect(evaluate(['Power', zx, 0])).toEqual(1);
    expect(simplify(['Power', zx, 0])).toEqual(1);
    // A base that is a list is not the number NaN
    const zL: MathJsonExpression = ['Multiply', 0, 'L'];
    expect(json(['Power', zL, 0])).toEqual(['Power', zL, 0]);
  });

  test('the rules apply to the other operands', () => {
    const tx: MathJsonExpression = ['Multiply', 2, 'x'];
    expect(json(['Divide', tx, tx])).toEqual(1);
    expect(json(['Divide', 0, tx])).toEqual(0);
    expect(json(['Divide', ['Power', 2, 'n'], ['Power', 2, 'n']])).toEqual(1);
    // A sum and an exponent do not hold the factor
    expect(json(['Divide', ['Add', 'x', 0], ['Add', 'x', 0]])).toEqual(1);
    expect(json(['Divide', ['Power', 'x', 0], ['Power', 'x', 0]])).toEqual(1);
    expect(simplify(['Power', tx, 0])).toEqual(1);
  });

  test('the kept quotient of powers of 0 is NaN for each exponent', () => {
    ce.declare('n', 'integer');
    // `0^0/0^0` is `1/1` (CE-3146)
    for (const [value, expected] of [
      [2, 'NaN'],
      [0, 1],
      [-1, 'NaN'],
    ] as const) {
      ce.assign('n', value);
      expect(evaluate(['Divide', zn, zn])).toEqual(expected);
    }
    // `(-(0^{-1}))^0` is `(~oo)^0`
    ce.assign('n', -1);
    expect(evaluate(['Power', ['Negate', zn], 0])).toEqual('NaN');
    expect(evaluate(['Power', zn, 0])).toEqual('NaN');
    expect(ce.box(['Power', ['Negate', zn], 0]).N().json).toEqual('NaN');
    ce.assign('n', 2);
    expect(evaluate(['Divide', 0, zn])).toEqual('NaN');
  });
});

//
// CE-2203: the number 0 as a factor of a divisor is the factor `0^(-1)`,
// whose value is `~oo`, not 0. A product that holds it is not 0.
//
describe('CE-2203: a quotient by a product with the factor 0', () => {
  const ce = new ComputeEngine();
  const zx: MathJsonExpression = ['Multiply', 0, 'x'];
  const simplify = (x: MathJsonExpression) => ce.box(x).simplify().json;

  test('the simplified quotient is not 0', () => {
    expect(simplify(['Divide', 1, zx])).toEqual(['Divide', 1, zx]);
    expect(simplify(['Divide', 'y', zx])).toEqual(['Divide', 'y', zx]);
    const fx: MathJsonExpression = ['Multiply', { num: '0.0' }, 'x'];
    expect(simplify(['Divide', 1, fx])).toEqual(['Divide', 1, fx]);
    expect(ce.box(['Divide', 1, zx]).simplify().evaluate().json).toEqual(
      'ComplexInfinity'
    );
  });

  test('a quotient made by div() is not 0', () => {
    expect(ce.box('y').div(ce.box(zx)).json).toEqual([
      'Divide',
      ['Multiply', 'ComplexInfinity', 'y'],
      'x',
    ]);
  });

  test('a product of the factor 0 and its reciprocal is NaN', () => {
    const p: MathJsonExpression = ['Multiply', 0, 'x', ['Divide', 1, zx]];
    expect(simplify(p)).toEqual('NaN');
    expect(ce.box(p).evaluate().json).toEqual('NaN');
  });

  test('a power of 0 with a negative exponent is ~oo in a product', () => {
    expect(simplify(['Multiply', ['Power', 0, -2], 'x'])).toEqual([
      'Multiply',
      'ComplexInfinity',
      'x',
    ]);
  });

  test('an infinity divided by it is ~oo', () => {
    const q: MathJsonExpression = ['Divide', 'PositiveInfinity', zx];
    expect(simplify(q)).toEqual(['Divide', 'ComplexInfinity', 'x']);
    expect(ce.box(q).simplify().subs({ x: 2 }).evaluate().json).toEqual(
      'ComplexInfinity'
    );
    expect(
      ce.One.div(ce.box(zx))
        .div(ce.box(['Multiply', 0, 'y']))
        .subs({ x: 2, y: 3 })
        .evaluate().json
    ).toEqual('ComplexInfinity');
  });
});
