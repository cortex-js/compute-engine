import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';
import { withRandomSeedFrame } from '../../../src/compute-engine/boxed-expression/utils';

// `checkIdentity()` tells a pair that differs at a point from a pair that the
// engine could not decide, where `isIdenticallyEqual()` gives `undefined` for
// both (CE-2398).

function point(
  result: ReturnType<Expression['checkIdentity']>
): Record<string, number> | undefined {
  if (result.result !== 'different' || result.at === undefined)
    return undefined;
  return Object.fromEntries(
    Object.entries(result.at).map(([k, v]) => [k, v.re])
  );
}

describe('CHECK IDENTITY', () => {
  const ce = new ComputeEngine();

  test.each([
    ['x+1', 'x+2'],
    ['x^2', 'x^3'],
    ['\\sin x', '\\cos x'],
    ['(a+b)^2', 'a^2+b^2'],
    ['\\sqrt{x^2}', 'x'],
    ['x', 'y'],
  ])('%s and %s are different at a point', (a, b) => {
    const lhs = ce.parse(a);
    const rhs = ce.parse(b);
    expect(lhs.isIdenticallyEqual(rhs)).toBeUndefined();
    const result = lhs.checkIdentity(rhs);
    expect(result.result).toBe('different');
    // The two values at the point are finite and differ
    const at = point(result)!;
    expect(Object.keys(at).sort()).toEqual(
      [...new Set([...lhs.unknowns, ...rhs.unknowns])].sort()
    );
    const va = lhs.subs(at).N();
    const vb = rhs.subs(at).N();
    expect(Number.isFinite(va.re) && Number.isFinite(vb.re)).toBe(true);
    expect(va.isEqual(vb)).toBe(false);
  });

  test('the point of x+1 and x+2 is a well-known point', () => {
    expect(point(ce.parse('x+1').checkIdentity(ce.parse('x+2')))).toEqual({
      x: 0,
    });
  });

  test('an identity is identical', () => {
    expect(ce.parse('(a+b)^2').checkIdentity(ce.parse('a^2+2ab+b^2'))).toEqual({
      result: 'identical',
    });
    expect(ce.parse('\\sin^2 x + \\cos^2 x').checkIdentity(1)).toEqual({
      result: 'identical',
    });
  });

  test('two different constants are different with no point', () => {
    expect(ce.parse('2').checkIdentity(3)).toEqual({ result: 'different' });
  });

  test('a point is in the type of each variable', () => {
    const ce = new ComputeEngine();
    ce.declare('n', 'integer');
    // Equal for each integer, different for most real numbers
    expect(ce.parse('(-1)^{2n}').checkIdentity(1)).toEqual({
      result: 'undecided',
    });
    expect(point(ce.parse('(-1)^{n}').checkIdentity(1))).toEqual({ n: -1 });

    ce.declare('r', 'real<0..>');
    // Equal for each r ≥ 0, different for r < 0
    expect(ce.parse('\\sqrt{r^2}').checkIdentity(ce.parse('r'))).toEqual({
      result: 'undecided',
    });
    const at = point(ce.parse('\\sqrt{r^2}').checkIdentity(ce.parse('-r')))!;
    expect(at.r).toBeGreaterThan(0);
  });

  test('an assumption on a variable gives no point', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    try {
      ce.assume(ce.parse('t > 0'));
      expect(ce.parse('\\sqrt{t^2}').checkIdentity(ce.parse('-t'))).toEqual({
        result: 'undecided',
      });
      // An assumption on another variable does not apply
      expect(point(ce.parse('x+1').checkIdentity(ce.parse('x+2')))).toEqual({
        x: 0,
      });
    } finally {
      ce.popScope();
    }
  });

  test('a random draw gives no point', () => {
    const a = ce.expr(['Add', 'x', ['Random']]);
    expect(a.checkIdentity(ce.expr(['Add', 'x', 2]))).toEqual({
      result: 'undecided',
    });
  });

  test('a pair with no finite value at a sample point is undecided', () => {
    // `f` is not defined: no sample point gives a number
    expect(ce.parse('f(x)').checkIdentity(ce.parse('x'))).toEqual({
      result: 'undecided',
    });
  });

  test('a bound variable does not give its type to a free variable', () => {
    const ce = new ComputeEngine();
    ce.declare('n', 'real<0..>');
    // Both are 0 for each n ≥ 0. The index `n` of the sum is an integer
    // from -1 to 1, and `n = -1` is not in the type of the free `n`.
    const sum = ce.expr(['Sum', 'n', ['Limits', 'n', -1, 1]]);
    const rhs = ce.expr(['Subtract', ['Sqrt', ['Power', 'n', 2]], 'n']);
    expect(
      ce.expr(['Add', sum, 'n']).checkIdentity(ce.expr(['Add', rhs, 'n']))
    ).toEqual({ result: 'undecided' });
  });

  test('a rounding error is not a difference, at machine precision', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    // At the random points of these seeds, x ≈ -y, and the sum of the
    // expanded form cancels terms near 1e6
    const a = ce.parse('(x+y)^2');
    const b = ce.parse('x^2 + 2xy + y^2');
    for (const seed of [316, 360, 391, 752, 845])
      expect(
        withRandomSeedFrame(ce, seed, () => a.checkIdentity(b)).result
      ).not.toBe('different');

    // A float literal (a JavaScript number above 2^53) is read as its exact
    // value: at x = π, the second form cancels terms near 1e16
    const x2 = ce.expr(['Power', 'x', 2]);
    const expanded = ce.expr([
      'Subtract',
      ['Subtract', ['Power', ['Add', 'x', 1e8], 2], 1e16],
      ['Multiply', 2e8, 'x'],
    ]);
    expect(x2.checkIdentity(expanded).result).not.toBe('different');

    // A complex float literal stays a float: the point is not confirmed
    const complex = ce.expr([
      'Subtract',
      ['Add', ['Power', ['Add', 'x', ['Complex', 0, 1e8]], 2], 1e16],
      ['Multiply', ['Complex', 0, 2e8], 'x'],
    ]);
    expect(x2.checkIdentity(complex).result).not.toBe('different');

    // A symbol whose value is a float stays a float too
    ce.assign('k', 1e16);
    const withSymbol = ce.expr([
      'Subtract',
      ['Subtract', ['Power', ['Add', 'x', 1e8], 2], 'k'],
      ['Multiply', 2e8, 'x'],
    ]);
    expect(x2.checkIdentity(withSymbol).result).not.toBe('different');

    // So does a constant that `evaluate()` holds, whose value is a float
    ce.declare('h', {
      type: 'real',
      isConstant: true,
      holdUntil: 'N',
      value: 1e16,
    });
    const withConstant = ce.expr([
      'Subtract',
      ['Subtract', ['Power', ['Add', 'x', 1e8], 2], 'h'],
      ['Multiply', 2e8, 'x'],
    ]);
    expect(x2.checkIdentity(withConstant).result).not.toBe('different');

    // The cancelled terms of the degree 4 are near 1e12, and the rounding
    // error at these seeds is larger than any margin: the exact value at
    // the point decides
    const c = ce.parse('(x+y)^4');
    const d = ce.parse('x^4+4x^3y+6x^2y^2+4xy^3+y^4');
    for (const seed of [4, 8, 21, 28, 33])
      expect(
        withRandomSeedFrame(ce, seed, () => c.checkIdentity(d)).result
      ).not.toBe('different');
  });

  test('an answer with decimal numbers is different from another', () => {
    for (const precision of ['machine', 300] as const) {
      const ce = new ComputeEngine();
      ce.precision = precision;
      expect(ce.parse('0.5x').checkIdentity(ce.parse('0.6x')).result).toBe(
        'different'
      );
      expect(ce.parse('0.5x').checkIdentity(ce.parse('x/2')).result).toBe(
        'identical'
      );
      expect(
        ce.expr(['Multiply', 0.1, 'x']).checkIdentity(ce.parse('x')).result
      ).toBe('different');
    }
    // A decimal with a large exponent is not made exact (its denominator
    // would have 100000 digits): the point is not confirmed
    expect(
      ce
        .expr(['Multiply', { num: '1e-100000' }, 'x'])
        .checkIdentity(ce.parse('x')).result
    ).toBe('undecided');
    // A constant of the library is exact: `π x` against `2x` is different
    expect(ce.parse('\\pi x').checkIdentity(ce.parse('2x')).result).toBe(
      'different'
    );
  });
});
