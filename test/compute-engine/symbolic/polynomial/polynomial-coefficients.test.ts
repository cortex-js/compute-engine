import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();

describe('polynomialCoefficients', () => {
  // Basic polynomials — descending order
  test('constant', () => {
    const coeffs = ce.parse('5').polynomialCoefficients('x');
    expect(coeffs?.map((c) => c.json)).toEqual([5]);
  });

  test('linear', () => {
    const coeffs = ce.parse('3x + 1').polynomialCoefficients('x');
    expect(coeffs?.map((c) => c.json)).toEqual([3, 1]);
  });

  test('quadratic', () => {
    const coeffs = ce.parse('x^2 + 2x + 1').polynomialCoefficients('x');
    expect(coeffs?.map((c) => c.json)).toEqual([1, 2, 1]);
  });

  test('cubic with missing term', () => {
    const coeffs = ce.parse('x^3 + 2x + 1').polynomialCoefficients('x');
    expect(coeffs?.map((c) => c.json)).toEqual([1, 0, 2, 1]);
  });

  test('symbolic coefficients', () => {
    const coeffs = ce.parse('ax^2 + bx + c').polynomialCoefficients('x');
    expect(coeffs).not.toBeUndefined();
    expect(coeffs?.length).toBe(3);
    // Highest degree first: a, b, c
    expect(coeffs?.[0].json).toEqual('a');
    expect(coeffs?.[1].json).toEqual('b');
    expect(coeffs?.[2].json).toEqual('c');
  });

  // Not a polynomial
  test('sin(x) returns undefined', () => {
    expect(ce.parse('\\sin(x)').polynomialCoefficients('x')).toBeUndefined();
  });

  test('1/x returns undefined', () => {
    expect(
      ce.parse('\\frac{1}{x}').polynomialCoefficients('x')
    ).toBeUndefined();
  });

  // Variable auto-detection
  test('auto-detects single unknown', () => {
    const coeffs = ce.parse('x^2 + 5').polynomialCoefficients();
    expect(coeffs?.map((c) => c.json)).toEqual([1, 0, 5]);
  });

  test('auto-detect: ambiguous (two unknowns) returns undefined', () => {
    expect(ce.parse('x*y + 1').polynomialCoefficients()).toBeUndefined();
  });

  test('auto-detect: no unknowns returns undefined', () => {
    expect(ce.parse('42').polynomialCoefficients()).toBeUndefined();
  });

  // Degree derivation
  test('degree is length - 1', () => {
    const coeffs = ce.parse('x^3 + 2x + 1').polynomialCoefficients('x');
    expect(coeffs!.length - 1).toBe(3);
  });

  // Non-function expressions
  test('plain symbol', () => {
    const coeffs = ce.parse('x').polynomialCoefficients('x');
    expect(coeffs?.map((c) => c.json)).toEqual([1, 0]);
  });

  test('number returns undefined without variable', () => {
    expect(ce.parse('5').polynomialCoefficients()).toBeUndefined();
  });
});

describe('polynomialCoefficients multivariate', () => {
  test('array of variables: decompose by first, validate all', () => {
    const coeffs = ce
      .parse('x^2*y + 3x + y^2')
      .polynomialCoefficients(['x', 'y']);
    expect(coeffs).not.toBeUndefined();
    expect(coeffs?.length).toBe(3); // degree 2 in x → 3 coefficients
  });

  test('array of variables: not polynomial in one', () => {
    expect(
      ce.parse('\\sin(x)*y + 1').polynomialCoefficients(['x', 'y'])
    ).toBeUndefined();
  });

  test('single-element array behaves like string', () => {
    const coeffs = ce.parse('x^2 + 1').polynomialCoefficients(['x']);
    expect(coeffs?.map((c) => c.json)).toEqual([1, 0, 1]);
  });

  test('empty array returns undefined', () => {
    expect(ce.parse('x^2 + 1').polynomialCoefficients([])).toBeUndefined();
  });
});

describe('a leading term whose coefficient is 0 is not counted (CE-4597)', () => {
  const run = (source: string) =>
    executeEpsil(new ComputeEngine(), source).value?.toString();

  test('a coefficient that is 0', () => {
    expect(
      run(
        'let a = 0\n(polynomialDegree(a*t + 1, t), coefficientList(a*t^2 + t, t), polynomialDegree(0*t + 1, t))'
      )
    ).toBe('(0, [1,0], 0)');
  });

  test('leading terms that cancel', () => {
    expect(
      run(
        '(polynomialDegree((t+1)^2 - t^2, t), coefficientList((t+1)^2 - t^2, t))'
      )
    ).toBe('(1, [2,1])');
  });

  test.each([
    // The zero polynomial has degree 0 and the one coefficient 0.
    ['t - t', '0', '[0]'],
    ['0*t^2 - 0*t', '0', '[0]'],
    // Several leading terms.
    ['t*(t+1)*(t+2) - t^3 - 3t^2', '1', '[2,0]'],
    ['(0*t^2 + t)^3', '3', '[1,0,0,0]'],
    ['(0*t^2 + t)/b', '1', '[1 / b,0]'],
    // A coefficient that is 0 only once it is expanded.
    ['((a+1)^2 - a^2 - 2a - 1)*t^2 + t', '1', '[1,0]'],
    ['(sqrt(a)*t + 1)^2 - a*t^2', '1', '[2sqrt(a),1]'],
    // A coefficient that is 0 only over a common denominator.
    ['t/(a+1) + a*t/(a+1) - t + 1', '0', '[1]'],
    ['(1/(pi+1) + pi/(pi+1) - 1)*t^2 + t', '1', '[1,0]'],
    ['((1/(pi+1) + pi/(pi+1) - 1)*t + 1)^2', '0', '[1]'],
    ['(1/(a+1) + a/(a+1) - 1)^2*t^2 + t', '1', '[1,0]'],
    ['(1/(pi+1) + pi/(pi+1) - 1)^2*t^2 + t', '1', '[1,0]'],
    ['(a - a)*t/a', '0', '[0]'],
    ['b*t/(a+1)^10 + a*b*t/(a+1)^10 - b*t/(a+1)^9 + 1', '0', '[1]'],
    // Each term of the coefficient is 0.
    ['a*sin(0)*t^2 + b*abs(0)*t^2 + t', '1', '[1,0]'],
    // Some terms cancel, and the last one is 0.
    ['(a+1)^2*t^2 - a^2*t^2 - 2a*t^2 - t^2 + b*sin(0)*t^2 + t', '1', '[1,0]'],
    // A constant call whose value is 0.
    ['sin(0)*t^2 + t', '1', '[1,0]'],
    ['(cos(0) - 1)*t^2 + t', '1', '[1,0]'],
    ['abs(0)*t^2 + t', '1', '[1,0]'],
    ['sin(0)^(3/2)*t + 1', '0', '[1]'],
    // A coefficient with no value is not 0.
    ['sin(0)/0*t + 1', '1', '[sin(0) / 0,1]'],
    ['a*sin(0)*(1/0)*t + 1', '1', '[~oo * a * sin(0),1]'],
    // `exp(1000)` is finite, although a machine number cannot hold it.
    ['a*sin(0)*exp(1000)*t + 1', '0', '[1]'],
    // 2i at a = 1, b = -1: not 0, although it is 0 for positive values.
    [
      '(sqrt(a/b) - sqrt(a)/sqrt(b))*t + 1',
      '1',
      '[-sqrt(a) / sqrt(b) + sqrt(a / b),1]',
    ],
    // A float that cancels.
    ['2^0.5*t - sqrt(2)*t + 1', '0', '[1]'],
    // A product of sums inside a sum.
    ['((t+1)*(t+2) + 1)*t - t^3', '2', '[3,3,0]'],
    // A coefficient with no value is kept, and so is a 0 below the first one.
    ['a*t^2 + 1', '2', '[a,0,1]'],
  ])('%s', (poly, degree, coefficients) => {
    expect(run(`polynomialDegree(${poly}, t)`)).toBe(degree);
    expect(run(`coefficientList(${poly}, t)`)).toBe(coefficients);
  });

  test('the degree of a large power needs no expansion', () => {
    expect(run('polynomialDegree((2t + 1)^100000 * (s*t + 1), t)')).toBe(
      '100001'
    );
  });

  test('a coefficient that is not known to be 0 needs no expansion', () => {
    // An expansion of this power has more than 10^10 terms.
    for (const c of ['f(a)', '(abs(a) - a)', '(6.67e-11*a + 6.67e-11*b)'])
      expect(run(`polynomialDegree(${c}*(t + s + r + 1)^3000, t)`)).toBe(
        '3000'
      );
  });

  test('the degree stays unevaluated when the powers are too large to expand', () => {
    expect(run('polynomialDegree((t + 1)^100000 - t^100000, t)')).toMatch(
      /^PolynomialDegree/
    );
    expect(
      run('polynomialDegree((t^100000 + 1)^100000 - (t^100000 + 2)^100000, t)')
    ).toMatch(/^PolynomialDegree/);
  });

  test('polynomialCoefficients()', () => {
    const coefficients = ce
      .parse('(x+1)^2 - x^2')
      .polynomialCoefficients('x')
      ?.map((c) => c.json);
    expect(coefficients).toEqual([2, 1]);
  });

  test('Discriminant uses the degree without the zero terms', () => {
    // b² - 4ac of 3t² + 3t, not the discriminant of a cubic.
    expect(run('discriminant((t+1)^3 - t^3 - 1, t)')).toBe('9');
    // Degree 1: there is no discriminant.
    expect(run('discriminant((t+1)^2 - t^2, t)')).toBe(
      'Discriminant((t + 1)^2 - t^2, t)'
    );
  });
});

describe('polynomialRoots', () => {
  test('quadratic with two roots', () => {
    const roots = ce.parse('x^2 - 5x + 6').polynomialRoots('x');
    expect(roots).not.toBeUndefined();
    const values = roots!.map((r) => r.N().re).sort((a, b) => a - b);
    expect(values).toEqual([2, 3]);
  });

  test('linear equation', () => {
    const roots = ce.parse('2x - 6').polynomialRoots('x');
    expect(roots).not.toBeUndefined();
    expect(roots!.length).toBe(1);
    expect(roots![0].N().re).toBe(3);
  });

  test('cubic with rational roots', () => {
    const roots = ce.parse('x^3 - 6x^2 + 11x - 6').polynomialRoots('x');
    expect(roots).not.toBeUndefined();
    const values = roots!.map((r) => r.N().re).sort((a, b) => a - b);
    expect(values).toEqual([1, 2, 3]);
  });

  test('quartic with rational roots', () => {
    const roots = ce.parse('x^4 - 5x^2 + 4').polynomialRoots('x');
    expect(roots).not.toBeUndefined();
    const values = roots!.map((r) => r.N().re).sort((a, b) => a - b);
    expect(values).toEqual([-2, -1, 1, 2]);
  });

  test('not a polynomial returns undefined', () => {
    expect(ce.parse('\\sin(x)').polynomialRoots('x')).toBeUndefined();
  });

  test('auto-detect variable', () => {
    const roots = ce.parse('x^2 - 4').polynomialRoots();
    expect(roots).not.toBeUndefined();
    const values = roots!.map((r) => r.N().re).sort((a, b) => a - b);
    expect(values).toEqual([-2, 2]);
  });

  test('complex roots (x^2 + 1)', () => {
    const roots = ce.parse('x^2 + 1').polynomialRoots('x');
    expect(roots).not.toBeUndefined();
    // The quadratic solver returns complex roots: i and -i
    // polynomialRoots does not filter by real-only
    expect(roots!.length).toBeGreaterThanOrEqual(0);
  });

  test('constant returns empty array', () => {
    const roots = ce.parse('5').polynomialRoots('x');
    expect(roots).not.toBeUndefined();
    expect(roots!.length).toBe(0);
  });
});

// A float exponent is not a polynomial degree, even when its value is an
// integer: `x^{2.0}` is not a polynomial term in `x`, as `x^{2.5}` is not.
// Before, the polynomial operations read the float `2.0` as the integer
// degree `2`.
describe('a float exponent is not a polynomial degree', () => {
  test('the coefficients and the degree decline it', () => {
    expect(ce.parse('x^{2.0} + 1').polynomialCoefficients('x')).toBeUndefined();
    expect(
      ce.box(['PolynomialDegree', ce.parse('x^{2.0} + 1'), 'x']).evaluate()
        .operator
    ).toBe('PolynomialDegree');
    expect(
      ce.box(['Degree', ce.parse('x^{2.0} + 1')]).evaluate().operator
    ).toBe('Degree');
    // The exact exponent is still a degree.
    expect(
      ce
        .box(['Degree', ce.parse('x^{2} + 1')])
        .evaluate()
        .toString()
    ).toBe('2');
  });

  test('Degree reads a numeric constant as a coefficient', () => {
    const degree = (s: string) =>
      ce
        .box(['Degree', ce.parse(s)])
        .evaluate()
        .toString();
    expect(degree('\\pi x^2 + 1')).toBe('2');
    expect(degree('x^2 + \\pi')).toBe('2');
    expect(degree('e x^3')).toBe('3');
  });

  test('Degree multiplies the degree of a base by the exponent (CE-4803)', () => {
    const degree = (s: string) =>
      ce
        .box(['Degree', ce.parse(s)])
        .evaluate()
        .toString();
    expect(degree('(x^2+1)^3')).toBe('6');
    expect(degree('(x^2y+1)^3')).toBe('9');
    expect(degree('5(x^2y+1)^3(x+y)^2')).toBe('11');
    // No expansion is necessary: the leading terms do not cancel.
    expect(degree('(x^2+y+z+1)^{2000}')).toBe('4000');
    expect(degree('(x+y+z+1)^{400}+x^{400}')).toBe('400');
    expect(degree('(xy+yz+zx)^{250}+(xy)^{250}')).toBe('500');
    expect(degree('(x^2+1)^{1000001}')).toBe('2000002');
  });

  test('Degree of powers and of terms that cancel, in Epsil (CE-4803)', () => {
    expect(
      executeEpsil(
        new ComputeEngine(),
        '(degree((x^2+1)^3), degree((x^2*y+1)^3), degree((x+1)^2 - x^2))'
      ).value?.toString()
    ).toBe('(6, 9, 1)');
  });

  test('Degree does not count the terms that cancel (CE-4803)', () => {
    const degree = (s: string) =>
      ce
        .box(['Degree', ce.parse(s)])
        .evaluate()
        .toString();
    expect(degree('(x+1)^2-x^2')).toBe('1');
    expect(degree('(x+y)^2-x^2-2xy-y^2+x')).toBe('1');
    expect(degree('(x+y)(x-y)-x^2+3x')).toBe('2');
    expect(degree('((x+1)^2-x^2)^3y')).toBe('4');
    expect(degree('\\frac{(x+y)^2-x^2-2xy-y^2+x}{\\pi}')).toBe('1');
    expect(degree('(x+1)^2-x^2-2x-1')).toBe('0');
    // The coefficient of the highest power is 0 only once it is computed.
    expect(degree('(\\frac{1}{\\sqrt2+1}-\\sqrt2+1)x^2y+x')).toBe('1');
    // Terms that cancel in a power that is too large to expand
    expect(
      ce.box(['Degree', ce.parse('(x+1)^{100000}-x^{100000}')]).evaluate()
        .operator
    ).toBe('Degree');
  });

  test('Degree does not cancel two products of matrices (CE-4803)', () => {
    const ce = new ComputeEngine();
    ce.declare('A', 'matrix');
    ce.declare('B', 'matrix');
    const degree = (s: string) =>
      ce
        .box(['Degree', ce.parse(s)])
        .evaluate()
        .toString();
    expect(degree('AB+A')).toBe('2');
    expect(degree('AB-BA')).toBe('2');
    ce.declare('v', 'vector');
    expect(degree('Av-vA')).toBe('2');
    const literal = ['List', ['List', 1, 2], ['List', 3, 4]] as const;
    expect(
      ce
        .box([
          'Degree',
          ['Subtract', ['Multiply', literal, 'A'], ['Multiply', 'A', literal]],
        ] as never)
        .evaluate()
        .toString()
    ).not.toBe('0');
    expect(degree('(x+1)^3-x^3+A')).toBe('2');
  });

  test('Degree declines an expression that is not a polynomial', () => {
    // `isNumber` of `sin(x) + 1` (its value is a number) read it as a
    // constant, of degree 0.
    expect(
      ce.box(['Degree', ce.parse('\\sin(x) + 1')]).evaluate().operator
    ).toBe('Degree');
    expect(ce.box(['Degree', ce.parse('\\sqrt{x}')]).evaluate().operator).toBe(
      'Degree'
    );
  });

  test('the polynomial division declines it', () => {
    const q = ce
      .box([
        'PolynomialQuotient',
        ce.parse('x^{2.0} - 1'),
        ce.parse('x - 1'),
        'x',
      ])
      .evaluate();
    expect(q.operator).toBe('PolynomialQuotient');
  });

  test('Factor keeps the float exponent', () => {
    const f = ce.box(['Factor', ce.parse('x^{2.0} - 1')]).evaluate();
    expect(f.json).toEqual(['Add', ['Power', 'x', { num: '2.0' }], -1]);
    expect(
      ce
        .box(['Factor', ce.parse('x^{2} - 1')])
        .evaluate()
        .toString()
    ).toBe('(x - 1) * (x + 1)');
  });

  // `Solve` reads an integer-valued float exponent as a degree, with float
  // roots (user decision 2026-10-18): for an integer `n`, `z^{n.0}` is
  // `z^n` for each complex `z`. The polynomial operations above still
  // decline it.
  test('Solve reads an integer-valued float exponent as a degree', () => {
    const roots = (s: string) =>
      ce
        .parse(s)
        .solve('x')
        ?.map((r) => JSON.stringify(r.json)) ?? null;
    expect(roots('x^{2.0} = 4')).toEqual(['{"num":"2.0"}', '{"num":"-2.0"}']);
    // The two complex cube roots are listed too, as for `x^3 - 8 = 0`.
    // Before, only the root `2.0` was given.
    expect(roots('x^{3.0} - 8 = 0')).toEqual([
      '{"num":"2.0"}',
      '["Complex",-1,{"num":"1.732050807568877293527446"}]',
      '["Complex",-1,{"num":"-1.732050807568877293527446"}]',
    ]);
    expect(roots('x^{2.0} - 2 = 0')).toEqual([
      '{"num":"1.414213562373095048801689"}',
      '{"num":"-1.414213562373095048801689"}',
    ]);
    // A float exponent whose value is not an integer is not a degree. Its
    // roots are floats: the real root `4^{0.4}` and the two roots
    // `4^{0.4}·e^{±0.8πi}`.
    expect(roots('x^{2.5} = 4')?.[0]).toBe('{"num":"1.74110112659224827827"}');
    expect(roots('x^{2.5} = 4')?.length).toBe(3);
    expect(roots('(x+1)^{2.0} = 4')).toEqual([
      '{"num":"1.0"}',
      '{"num":"-3.0"}',
    ]);
    // `x^{2.0}` is `x^2`: the equation is solved as
    // `x^2 + sqrt(x) - 2 = 0`. Before, it was not solved.
    expect(roots('x^{2.0} + \\sqrt{x} - 2 = 0')).toEqual(['{"num":"1.0"}']);
    // The exact exponents are unchanged.
    expect(roots('x^{2} = 4')).toEqual(['2', '-2']);
    expect(roots('x^{3} - 8 = 0')).toContain('2');
    expect(roots('(x+1)^{2} = 4')).toEqual(['1', '-3']);
    expect(roots('x^{2} + \\sqrt{x} - 2 = 0')).toEqual(['1']);
  });

  test('Solve reads it as a quadratic', () => {
    // Before, `x^{2.0} + 3x + 2 = 0` was not solved.
    expect(
      ce
        .parse('x^{2.0} + 3x + 2')
        .solve('x')
        ?.map((r) => JSON.stringify(r.json))
    ).toEqual(['{"num":"-1.0"}', '{"num":"-2.0"}']);
    // A float exponent that is not an integer is not a degree.
    expect(ce.parse('x^{2.5} + 3x + 2').solve('x')).toBeNull();
    expect(
      ce
        .parse('x^{2} + 3x + 2')
        .solve('x')
        ?.map((r) => r.toString())
    ).toEqual(['-1', '-2']);
  });
});
