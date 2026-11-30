import { ComputeEngine } from '../../src/compute-engine';
import type { MathJsonExpression } from '../../src/math-json/types';

//
// CE-1611: with `z` a constant of value 0, an operand that holds `z` as a
// factor (`-z`, `2z`, `z·x`, `z^n`, `z/x`, `√z`) is not known to be nonzero:
// its value is 0, an infinity or NaN. The rules `0/a -> 0`, `a/a -> 1` and
// `a^0 -> 1` do not apply to it. A sum that holds `z` and a product that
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
  test('the power is NaN', () => {
    expect(json(['Power', ['Negate', 'z'], 0])).toEqual('NaN');
    expect(json(['Power', ['Multiply', 'z', 'x'], 0])).toEqual('NaN');
    expect(json(['Power', ['Divide', 'z', 'x'], 0])).toEqual('NaN');
    expect(json(['Power', ['Divide', 'x', 'z'], 0])).toEqual('NaN');
    expect(json(['Power', ['Sqrt', 'z'], 0])).toEqual('NaN');
    expect(simplify(['Power', ['Multiply', 'z', 'x'], 0])).toEqual('NaN');
    expect(simplify(['Power', ['Multiply', 2, 'z'], 0])).toEqual('NaN');
    expect(ce.parse('(-z)^0').json).toEqual('NaN');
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
    expect(evaluate(x)).toEqual(['List', 'NaN', 'NaN']);
  });

  test('a root of index 0 is not read through', () => {
    expect(json(['Power', ['Root', 'z', 0], 0])).not.toEqual('NaN');
    expect(json(['Power', ['Root', 'z', 3], 0])).toEqual('NaN');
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
