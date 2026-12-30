/**
 * One-sided limits at JUMP discontinuities.
 *
 * Direct substitution used to claim the value AT the point for a
 * jump-discontinuous subterm: `lim_{x→0⁻} |x|/x` reached `sgn(x)/1` through
 * L'Hôpital and answered `sgn(0) = 0` — where the one-sided limits are ∓1
 * and the two-sided limit does not exist. `withoutJumps` (`symbolic/limit.ts`)
 * replaces a function with jumps by an expression that is equal to it on one
 * side of the point, and a two-sided limit over a jump combines the two
 * directions — equal sides are the limit, unequal sides stay inert.
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';

const ce = new ComputeEngine();

function limitOf(body: unknown, point: number, dir?: number): string {
  const ops: unknown[] = [['Function', body, 'x'], point];
  if (dir !== undefined) ops.push(dir);
  return ce
    .box(['Limit', ...ops] as any)
    .evaluate()
    .toString();
}

describe('one-sided limits at jump discontinuities', () => {
  test('|x|/x — the L’Hôpital-to-Sign witness', () => {
    expect(
      ce.parse('\\lim_{x\\to 0^-}\\frac{|x|}{x}').evaluate().toString()
    ).toBe('-1');
    expect(
      ce.parse('\\lim_{x\\to 0^+}\\frac{|x|}{x}').evaluate().toString()
    ).toBe('1');
    // Sides disagree: the two-sided limit stays inert.
    expect(ce.parse('\\lim_{x\\to 0}\\frac{|x|}{x}').evaluate().operator).toBe(
      'Limit'
    );
  });

  test('Sign', () => {
    expect(limitOf(['Sign', 'x'], 0, -1)).toBe('-1');
    expect(limitOf(['Sign', 'x'], 0, 1)).toBe('1');
    expect(
      ce.box(['Limit', ['Function', ['Sign', 'x'], 'x'], 0]).evaluate().operator
    ).toBe('Limit');
    // Equal sides resolve the two-sided limit.
    expect(limitOf(['Power', ['Sign', 'x'], 2], 0)).toBe('1');
  });

  test('Heaviside', () => {
    expect(limitOf(['Heaviside', 'x'], 0, -1)).toBe('0');
    expect(limitOf(['Heaviside', 'x'], 0, 1)).toBe('1');
  });

  test('Floor and Ceil at an integer', () => {
    expect(limitOf(['Floor', 'x'], 1, -1)).toBe('0');
    expect(limitOf(['Floor', 'x'], 1, 1)).toBe('1');
    // `Ceil` is the engine's ceiling operator (`Ceiling` is an inert
    // name and gets NO invented limit semantics).
    expect(limitOf(['Ceil', 'x'], 1, -1)).toBe('1');
    expect(limitOf(['Ceil', 'x'], 1, 1)).toBe('2');
    expect(limitOf(['Floor', 'x'], -1, -1)).toBe('-2');
    expect(limitOf(['Floor', 'x'], -1, 1)).toBe('-1');
    // Off the jump, substitution is direct, as before.
    expect(limitOf(['Floor', 'x'], 0.5)).toBe('0');
  });

  test('unclassifiable shapes decline instead of substituting', () => {
    // Two-operand Round jumps on a scaled lattice this analysis does not
    // model: the limit stays inert rather than claim the point value.
    expect(
      ce.box(['Limit', ['Function', ['Round', 'x', 1], 'x'], 0.5, 1]).evaluate()
        .operator
    ).toBe('Limit');
  });

  test('a negative modulus swaps the plateaus', () => {
    // The engine's Mod takes the divisor's sign: for m = −3 the value is
    // in (−3, 0], decaying to −3 from ABOVE a multiple.
    expect(limitOf(['Mod', 'x', -3], 0, 1)).toBe('-3');
    expect(limitOf(['Mod', 'x', -3], 0, -1)).toBe('0');
    expect(limitOf(['Mod', 'x', 3], -3, -1)).toBe('3');
    expect(limitOf(['Mod', 'x', 3], -3, 1)).toBe('0');
  });

  test('nested jumps resolve innermost first', () => {
    expect(limitOf(['Sign', ['Sign', 'x']], 0, 1)).toBe('1');
    expect(limitOf(['Sign', ['Sign', 'x']], 0, -1)).toBe('-1');
    expect(limitOf(['Power', ['Sign', ['Sign', 'x']], 2], 0)).toBe('1');
  });

  test('Round at a half-integer', () => {
    expect(limitOf(['Round', 'x'], 0.5, -1)).toBe('0');
    expect(limitOf(['Round', 'x'], 0.5, 1)).toBe('1');
    expect(limitOf(['Round', 'x'], -0.5, -1)).toBe('-1');
    expect(limitOf(['Round', 'x'], -0.5, 1)).toBe('0');
  });

  test('Mod at a multiple of the modulus', () => {
    expect(limitOf(['Mod', 'x', 3], 3, -1)).toBe('3');
    expect(limitOf(['Mod', 'x', 3], 3, 1)).toBe('0');
  });

  test('a jump under a composite argument reads the argument’s approach', () => {
    // sgn(x³): the offset x³ has odd valuation, so the left side is still
    // negative — the Laurent sign, not a naive "direction of x", decides.
    expect(limitOf(['Sign', ['Power', 'x', 3]], 0, -1)).toBe('-1');
    // sgn(x²): both sides approach 0 from above — the two-sided limit is 1.
    expect(limitOf(['Sign', ['Power', 'x', 2]], 0)).toBe('1');
  });

  test('Sign at ±∞ (CE-2664)', () => {
    const lim = (latex: string) => ce.parse(latex).evaluate().toString();
    expect(lim('\\lim_{x\\to\\infty}\\operatorname{sgn}(x)')).toBe('1');
    expect(lim('\\lim_{x\\to-\\infty}\\operatorname{sgn}(x)')).toBe('-1');
    expect(lim('\\lim_{x\\to\\infty}\\operatorname{sgn}(1-x)')).toBe('-1');
    // A nonzero finite limit of the argument.
    expect(lim('\\lim_{x\\to\\infty}\\operatorname{sgn}(2+1/x)')).toBe('1');
    expect(
      lim('\\lim_{x\\to\\infty}(\\operatorname{sgn}(x)+1)(1-e^{-x})')
    ).toBe('2');
    // The argument tends to 0 from a side that is known (CE-5386).
    expect(lim('\\lim_{x\\to\\infty}\\operatorname{sgn}(1/x)')).toBe('1');
    // The argument has no limit, or its sign is not known: no value.
    for (const latex of [
      '\\lim_{x\\to\\infty}\\operatorname{sgn}(\\sin x)',
      '\\lim_{x\\to\\infty}\\operatorname{sgn}(a x)',
    ])
      expect(ce.parse(latex).evaluate().operator).toBe('Limit');
  });

  test('a user function named Sign gets no Sign rule at ∞', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('Sign', 'function');
    const v = ce2
      .box(['Limit', ['Function', ['Sign', 'x'], 'x'], 'PositiveInfinity'])
      .evaluate();
    expect(v.operator).toBe('Limit');
  });

  test('continuous cases are untouched', () => {
    expect(
      ce.parse('\\lim_{x\\to 0}\\frac{\\sin x}{x}').evaluate().toString()
    ).toBe('1');
    // |x| itself is kink-continuous, not a jump.
    expect(limitOf(['Abs', 'x'], 0)).toBe('0');
  });
});

describe('CE-5386: a function with jumps is not read as continuous', () => {
  const epsil = (source: string) => {
    const { value } = executeEpsil(new ComputeEngine(), source);
    return value!.operator === 'Limit' ? 'no value' : value!.toString();
  };

  test.each([
    ['limit(x => floor(1 - 1/x), oo)', '0'],
    ['limit(x => floor(x/(x + 1)), oo)', '0'],
    ['limit(x => ceil(1 + 1/x), oo)', '2'],
    ['limit(x => truncate(1 - 1/x), oo)', '0'],
    ['limit(x => fract(x), 1, -1)', '1'],
    ['limit(x => truncate(x), 1, -1)', '0'],
    ['limit(x => fract(x), 1)', 'no value'],
    ['limit(x => floor(x), 1, -1)', '0'],
  ])('the witness %s is %s', (source, expected) => {
    expect(epsil(source)).toBe(expected);
  });

  test.each([
    // The other side of the jump, and an operand away from a jump.
    ['limit(x => floor(1 + 1/x), oo)', '1'],
    ['limit(x => floor(1 + 1/x), -oo)', '0'],
    ['limit(x => floor(1/2 + 1/x), oo)', '0'],
    ['limit(x => floor(pi + 1/x), oo)', '3'],
    ['limit(x => round(2.5 - 1/x), oo)', '2'],
    ['limit(x => round(2.5 + 1/x), oo)', '3'],
    // An operand with no expansion in powers of 1/x.
    ['limit(x => floor(1 - ln(x)/x), oo)', '0'],
    ['limit(x => ceil(exp(-x)), oo)', '1'],
    // The operand tends to infinity.
    ['limit(x => floor(x)/x, oo)', '1'],
    // The side is not known, or changes for ever.
    ['limit(x => floor(1 + sin(x)/x), oo)', 'no value'],
    ['limit(x => floor(1 - a/x), oo)', 'no value'],
    ['limit(x => 1/x + sum(floor(x/2), x in 1..3), oo)', '2'],
    // 1/0 for every large x.
    ['limit(x => 1/floor(1 - 1/x), oo)', 'no value'],
  ])('at infinity, %s is %s', (source, expected) => {
    expect(epsil(source)).toBe(expected);
  });

  test.each([
    ['limit(x => truncate(x), -1, 1)', '0'],
    ['limit(x => truncate(x), -1, -1)', '-1'],
    ['limit(x => truncate(x), 0)', '0'],
    ['limit(x => truncate(cos(x)), 0)', '0'],
    ['limit(x => floor(sin(x)/x), 0)', '0'],
    ['limit(x => fract(x), 1/2)', '1/2'],
    ['limit(x => fract(x)^2 - fract(x), 1)', '0'],
    ['limit(x => remainder(x, 2), 1, -1)', '1'],
    ['limit(x => remainder(x, 2), 1, 1)', '-1'],
    ['limit(x => remainder(x, -2), 1, 1)', '-1'],
    ['limit(x => remainder(x, 2), 1)', 'no value'],
    ['limit(x => remainder(x, 2)/x, 0)', '1'],
    ['limit(x => PrimePi(x), 3, -1)', '1'],
    ['limit(x => PrimePi(x), 3)', 'no value'],
    ['limit(x => PrimePi(x), 4)', '2'],
    ['limit(x => NextPrime(x), 3, -1)', '3'],
    ['limit(x => NextPrime(x), 3, 1)', '5'],
    ['limit(x => arg(x), 0, -1)', 'pi'],
    ['limit(x => arg(x), 0, 1)', '0'],
    ['limit(x => arg(x), 0)', 'no value'],
    ['limit(x => arg(1 + i*x), 0)', '0'],
    // The operand is not real below 0, and its argument tends to -pi.
    ['limit(x => arg(-1 - sqrt(x)), 0, -1)', 'no value'],
    ['limit(x => arg(-1 - sqrt(x)), 0, 1)', 'pi'],
    // The square root tends to -i, and its value at 0 is i.
    ['limit(x => round(arg(sqrt(-1 - sqrt(x)))), 0, -1)', 'no value'],
    ['limit(x => NextPrime(x, 2), 4)', '7'],
    ['limit(x => NextPrime(x, -1), 5, -1)', '3'],
    ['limit(x => NextPrime(x, -1), 5, 1)', '5'],
    // A modulus that is not a number literal.
    ['limit(x => remainder(x, 2*pi), 0)', '0'],
    ['limit(x => Mod(x, pi), 1)', '1'],
    ['limit(x => Mod(x, pi), 0, -1)', 'pi'],
    // The double of this half-integer is an integer.
    ['limit(x => fract(9007199254740993/2 + x), 0, -1)', 'no value'],
    // The index of the sum is another variable with the same name.
    ['limit(x => x + sum(floor(x/2), x in 1..3), 1, -1)', '3'],
    ['limit(x => x*sum(fract(x/2), x in 1..3), 1)', '1'],
  ])('at a finite point, %s is %s', (source, expected) => {
    expect(epsil(source)).toBe(expected);
  });

  test('a remainder keeps its slope next to the jump', () => {
    const quotient = (f: unknown, point: number, value: number) => [
      'Divide',
      ['Subtract', f, value],
      ['Subtract', 'x', point],
    ];
    expect(limitOf(quotient(['Mod', 'x', 3], 3, 3), 3, -1)).toBe('1');
    expect(limitOf(quotient(['Fract', 'x'], 1, 1), 1, -1)).toBe('1');
  });
});
