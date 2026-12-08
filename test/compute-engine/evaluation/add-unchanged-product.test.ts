import { ComputeEngine } from '../../../src/compute-engine';
import { add, Terms } from '../../../src/compute-engine/boxed-expression/arithmetic-add';
import { factorComputationCount } from '../../../src/compute-engine/boxed-expression/factor';
import { isFunction } from '../../../src/compute-engine/boxed-expression/type-guards';
import type { MathJsonExpression } from '../../../src/math-json/types';

it('keeps the canonical product when addition does not combine its coefficient', () => {
  const ce = new ComputeEngine();
  const term = ce.parse('\\frac{1}{8}\\operatorname{abs}(\\sin(8x))').evaluate();
  const result = new Terms(ce, [term, ce.One]).asExpression();
  expect(isFunction(result, 'Add')).toBe(true);
  expect(result.ops?.some((x) => x === term)).toBe(true);
});

it('combines, cancels and changes signs of like terms', () => {
  const ce = new ComputeEngine();
  const term = ce.parse('\\frac{1}{8}\\operatorname{abs}(\\sin(8x))').evaluate();
  expect(new Terms(ce, [term, term]).asExpression().isSame(term.mul(2))).toBe(true);
  expect(new Terms(ce, [term, term.neg()]).asExpression().isSame(0)).toBe(true);
  expect(new Terms(ce, [term, term.mul(-3)]).asExpression().isSame(term.mul(-2))).toBe(true);
});

it('preserves inexact coefficients and special numeric sums', () => {
  const ce = new ComputeEngine();
  expect(ce.parse('0.5x + 0.5x').evaluate().json).toEqual(['Multiply', { num: '1.0' }, 'x']);
  expect(ce.parse('0.5x - 0.5x').evaluate().json).toEqual({ num: '0.0' });
  expect(new Terms(ce, [ce.PositiveInfinity, ce.NegativeInfinity]).asExpression().isNaN).toBe(true);
  expect(new Terms(ce, [ce.NaN, ce.symbol('x')]).asExpression().isNaN).toBe(true);
});

// CE-1287. A term of a sum that is itself a sum.
describe('a term that is a sum', () => {
  type Sum = [string, ...MathJsonExpression[]];
  const float = (s: string): MathJsonExpression => ({ num: s });
  const sixXPlusFourY: Sum = ['Add', ['Multiply', 6, 'x'], ['Multiply', float('4.0'), 'y']];

  it('keeps an exact coefficient beside a float with an integer value', () => {
    const ce = new ComputeEngine();
    // The result was `6.0x + 4.0y + z`.
    expect(ce.expr(sixXPlusFourY).add(ce.expr('z')).json).toEqual([
      'Add',
      ['Multiply', 6, 'x'],
      ['Multiply', float('4.0'), 'y'],
      'z',
    ]);
    // The result was `8.0x + 4.0y`.
    expect(ce.expr(sixXPlusFourY).add(ce.expr(['Multiply', 2, 'x'])).json).toEqual([
      'Add',
      ['Multiply', 8, 'x'],
      ['Multiply', float('4.0'), 'y'],
    ]);
    // The result was `6.0x + 4.0√x + 1 + 2.0`.
    const withConstant: MathJsonExpression = ['Add', ['Multiply', 6, 'x'], ['Multiply', float('4.0'), ['Sqrt', 'x']], 2];
    expect(ce.expr(withConstant).add(ce.One).json).toEqual([
      'Add',
      ['Multiply', 6, 'x'],
      ['Multiply', float('4.0'), ['Sqrt', 'x']],
      3,
    ]);
  });

  it('gives the value of the same terms in one sum', () => {
    const ce = new ComputeEngine();
    const cases: [Sum, MathJsonExpression][] = [
      [sixXPlusFourY, 'z'],
      [sixXPlusFourY, ['Multiply', 2, 'x']],
      [sixXPlusFourY, ['Multiply', float('0.5'), 'x']],
      [['Add', ['Multiply', 2, 'x'], 4], 1],
      [['Add', ['Divide', 'x', 2], ['Divide', 'y', 3]], ['Rational', 1, 6]],
      [['Add', ['Multiply', 4, ['Add', 'x', 1]], ['Multiply', 2, 'y']], 'x'],
      [['Add', ['Multiply', 6, 'x'], ['Multiply', 4, 'y']], ['Multiply', -6, 'x']],
    ];
    for (const [sum, term] of cases) {
      const nested = ce.expr(sum).add(ce.expr(term));
      const flat = ce.expr(['Add', ...sum.slice(1), term]).evaluate();
      expect(nested.json).toEqual(flat.json);
    }
  });

  it('keeps the form of a sum of exact terms', () => {
    const ce = new ComputeEngine();
    const sum = ce.expr(['Add', ['Multiply', 4, 'x', ['Sqrt', 'x']], ['Multiply', 2, ['Sqrt', 'x']]]);
    expect(ce.One.add(sum).json).toEqual([
      'Add',
      ['Multiply', 2, ['Sqrt', 'x']],
      ['Multiply', 4, ['Power', 'x', ['Rational', 3, 2]]],
      1,
    ]);
  });

  // CE-2579. The result was `−∞` for each sum.
  it('reads the infinities inside the sum', () => {
    const ce = new ComputeEngine();
    const infC: MathJsonExpression = ['Multiply', 'PositiveInfinity', 'c'];
    const cases: [Sum, MathJsonExpression][] = [
      [['Add', infC, 'x'], 'NegativeInfinity'],
      [['Add', infC, 'PositiveInfinity'], 'NegativeInfinity'],
    ];
    for (const [sum, term] of cases) {
      const nested = ce.expr(sum).add(ce.expr(term));
      const flat = ce.expr(['Add', ...sum.slice(1), term]).evaluate();
      expect(nested.json).toEqual(flat.json);
    }
    const withInf = ce.expr(['Add', infC, 'PositiveInfinity']);
    expect(withInf.add(ce.NegativeInfinity).isNaN).toBe(true);
    // A multiple of the sum.
    const twice = ce
      .expr(['Add', ['Multiply', 2, ['Add', infC, 'x']], 'NegativeInfinity'])
      .evaluate();
    expect(twice.json).toEqual([
      'Add',
      infC,
      ['Multiply', 2, 'x'],
      'NegativeInfinity',
    ]);
    // The terms of an infinite multiple of a sum are not read as signed
    // infinities: `−∞·(x + 1)` is `+∞` at `x = −2`, so the sum with `+∞` is
    // not settled as `NaN`. (Its form is distributed, CE-2602.)
    const infTimesSum = ce.expr([
      'Multiply',
      'NegativeInfinity',
      ['Add', 'x', 1],
    ]);
    expect(infTimesSum.add(ce.PositiveInfinity).json).toEqual([
      'Add',
      ['Multiply', 'NegativeInfinity', 'x'],
      'NegativeInfinity',
      'PositiveInfinity',
    ]);
  });

  it('is not factored', () => {
    const ce = new ComputeEngine();
    const sum = ce.expr(['Add', ['Multiply', 6, 'x'], ['Multiply', 4, 'y'], ['Multiply', 2, ['Sqrt', 'x']]]);
    const one = ce.One;
    const before = factorComputationCount();
    add(one, sum);
    expect(factorComputationCount() - before).toBe(0);
  });
});
