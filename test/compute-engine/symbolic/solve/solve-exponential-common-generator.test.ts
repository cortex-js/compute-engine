import { ComputeEngine } from '../../../../src/compute-engine.js';

// An equation in several exponentials `b^(aᵢ·t)` of one base, for a real
// unknown, is solved with the substitution `u = b^(s·t)`, where each power is
// an integer power of `u` (`commonExponentialGenerator()` in `solve.ts`).
// CE-3547.

const ce = new ComputeEngine();
ce.declare('t', 'real');

// The roots of the equation `s` in `t`, as strings, or `null` when the
// equation is not solved.
function roots(s: string): string[] | null {
  return (
    ce
      .parse(s)
      .solve('t')
      ?.map((r) => r.toString()) ?? null
  );
}

// The numeric values of the roots of the equation `s` in `t`.
function values(s: string): number[] | null {
  return (
    ce
      .parse(s)
      .solve('t')
      ?.map((r) => r.N().re) ?? null
  );
}

describe('Solve of two exponentials of a real unknown (CE-3547)', () => {
  test('the witness: exact coefficients give 10/3·ln(5/2)', () => {
    const r = ce
      .box([
        'Solve',
        [
          'Equal',
          [
            'Multiply',
            ['Rational', 1, 2],
            ['Exp', ['Divide', ['Negate', 't'], 2]],
          ],
          [
            'Multiply',
            ['Rational', 1, 5],
            ['Exp', ['Divide', ['Negate', 't'], 5]],
          ],
        ],
        't',
      ])
      .evaluate();
    expect(r.operator).toBe('List');
    expect(r.nops).toBe(1);
    const expected = ce.box([
      'Multiply',
      ['Rational', 10, 3],
      ['Ln', ['Rational', 5, 2]],
    ]);
    // An exact root: a logarithm, not a decimal.
    expect(r.ops![0].has('Ln')).toBe(true);
    expect(r.ops![0].isEqual(expected)).toBe(true);
    expect(r.ops![0].N().re).toBeCloseTo(3.054302439580517, 12);
  });

  test('the witness with the decimal coefficients 0.5 and 0.2', () => {
    const r = ce
      .box([
        'Solve',
        [
          'Equal',
          ['Multiply', 0.5, ['Exp', ['Divide', ['Negate', 't'], 2]]],
          ['Multiply', 0.2, ['Exp', ['Divide', ['Negate', 't'], 5]]],
        ],
        't',
      ])
      .evaluate();
    expect(r.operator).toBe('List');
    expect(r.nops).toBe(1);
    expect(r.ops![0].N().re).toBeCloseTo(3.054302439580517, 12);
  });

  test('exponents of opposite signs give negative powers of u', () => {
    expect(roots('e^{t} = 2e^{-t}')).toEqual(['ln(sqrt(2))']);
    expect(roots('e^{2t} = 3e^{-t}')).toEqual(['1/3 * ln(3)']);
  });

  test('another base: 2^{t/2} = 3·2^{t/3}', () => {
    expect(roots('2^{t/2} = 3\\cdot 2^{t/3}')).toEqual(['6log(3, 2)']);
  });

  test('a polynomial of a higher degree in u', () => {
    // u = e^{t/77}: u^11 + u^7 = 2, whose only positive root is 1.
    expect(roots('e^{t/7} + e^{t/11} = 2')).toEqual(['0']);
    // u = e^{t/6}: u^5 - u^2 - 1 = 0.
    const v = values('e^{t/2} = e^{-t/3} + 1');
    expect(v).not.toBeNull();
    expect(v!.length).toBe(1);
    expect(Math.exp(v![0] / 2)).toBeCloseTo(Math.exp(-v![0] / 3) + 1, 12);
  });

  test('many denominators whose common denominator is large give no answer', () => {
    // The common denominator of 1/p for the first 170 primes p is not a finite
    // number.
    const primes: number[] = [];
    for (let n = 2; primes.length < 170; n++)
      if (primes.every((p) => n % p !== 0)) primes.push(n);
    const sum = primes.map((p) => `e^{t/${p}}`).join('+');
    expect(roots(`${sum} = 1`)).toBeNull();
  });

  test('an exponent of a very large degree gives no answer, not an error', () => {
    expect(roots('e^{(t^{65536}+1)^{65536}} + e^{t} = 2')).toBeNull();
  });

  test('a coefficient that can be 0 gives no answer', () => {
    // At k = 0 the equation reduces to 1 = 3.
    expect(roots('e^{-kt/2} = 3e^{-kt/5}')).toBeNull();
  });

  test('a generator in the equation can have zero rate (CE-3685)', () => {
    const engine = new ComputeEngine();
    engine.declare('t', 'real');
    engine.declare('k', 'real');
    // At k = 0 both equations hold for every t.
    expect(engine.parse('e^{kt}+e^{-kt}=2').solve('t')).toBeNull();
    expect(engine.parse('e^{kt}+e^{2kt}=2').solve('t')).toBeNull();
  });

  test.each(['real<0<..>', 'real<..<0>'])(
    'the generator has nonzero rate for k of type %s (CE-3685)',
    (type) => {
      const engine = new ComputeEngine();
      engine.declare('t', 'real');
      engine.declare('k', type);
      const result = engine.parse('e^{kt}+e^{-kt}=2').solve('t');
      expect(result?.map((r) => r.toString())).toEqual(['0']);
    }
  );

  test('an unknown with no type still gets the families of complex roots', () => {
    const ce2 = new ComputeEngine();
    const r = ce2
      .box([
        'Solve',
        [
          'Equal',
          [
            'Multiply',
            ['Rational', 1, 2],
            ['Exp', ['Divide', ['Negate', 't'], 2]],
          ],
          [
            'Multiply',
            ['Rational', 1, 5],
            ['Exp', ['Divide', ['Negate', 't'], 5]],
          ],
        ],
        't',
      ])
      .evaluate();
    expect(r.operator).toBe('List');
    expect(r.nops).toBe(3);
    expect(r.has('ArbitraryInteger')).toBe(true);
  });
});
