import { ComputeEngine } from '../../../src/compute-engine';

// The canonical form keeps `0·x`, because `x` can get a list as its value.
// An operation that reads `x` as a number reads `0·x` as 0
// (`foldZeroProducts()`).
describe('A PRODUCT OF 0 IN THE OPERAND OF AN OPERATION', () => {
  const at0 = (ce: ComputeEngine, latex: string) =>
    ce.parse(latex).subs({ a: 0 });

  test.each([
    ['\\sqrt{ax}+x', '1'],
    ['\\sqrt[3]{ax}+x', '1'],
    ['\\sqrt{2ax}+x', '1'],
  ])('the derivative of %s at a = 0 is %s', (latex, expected) => {
    const ce = new ComputeEngine();
    const d = ce.box(['D', at0(ce, latex).json, 'x']).evaluate();
    expect(d.toString()).toBe(expected);
  });

  test.each([
    ['x+ae^x', '[0]'],
    ['a\\sin(x)+x', '[0]'],
    ['\\cos(ax)+x', '[-1]'],
  ])('Solve of %s at a = 0 is %s', (latex, expected) => {
    const ce = new ComputeEngine();
    const e = at0(ce, latex);
    expect(ce.box(['Solve', e.json, 'x']).evaluate().toString()).toBe(expected);
    expect(`[${e.solve('x')}]`).toBe(expected);
  });

  // The equation is evaluated first: the value of `0·ln(x) + x` is `x`.
  test.each([
    ['a\\ln(x)+x', '[0]'],
    ['a\\ln(x)+x(x-1)', '[1,0]'],
    ['\\frac{ax}{x-1}+x-1', '[1]'],
    ['a\\tan(x)+\\cos(x)', '[1/2 * pi + pi * ArbitraryInteger(1)]'],
  ])('Solve of the value of %s at a = 0 is %s', (latex, expected) => {
    const ce = new ComputeEngine();
    const e = at0(ce, latex);
    expect(ce.box(['Solve', e.json, 'x']).evaluate().toString()).toBe(expected);
  });

  test('a function divided by 0 has no derivative', () => {
    const ce = new ComputeEngine();
    const d = ce.box(['D', at0(ce, '\\frac{1}{ax}+x').json, 'x']).evaluate();
    expect(d.isNaN).toBe(true);
  });

  test('the variable of the operation has a value', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const run = (op: string, latex: string) =>
      ce
        .box([op, at0(ce, latex).json, 'x'] as any)
        .evaluate()
        .toString();
    expect(run('Solve', 'x+ae^x')).toBe('[0]');
    expect(run('PolynomialDegree', 'x+a\\sin(x)')).toBe('1');
    expect(run('D', '\\sqrt{ax}+x')).toBe('1');
  });

  test.each([
    ['\\lim_{x\\to\\infty}\\sqrt{ax+b}', 'sqrt(b)'],
    ['\\lim_{x\\to\\infty}\\sin(ax+b)', 'sin(b)'],
    ['\\lim_{x\\to\\infty}\\frac{1}{x(ax)}', '~oo'],
    ['\\lim_{x\\to\\infty}\\frac{ax}{ax^2}', 'NaN'],
    ['\\sum_{n=1}^{\\infty}\\frac{an+1}{n^5}', 'Zeta(5)'],
    ['\\sum_{n=1}^{\\infty}an', '0'],
    ['\\prod_{n=1}^{\\infty}(1+an)', '1'],
  ])('a limit, a series: %s', (latex, expected) => {
    const ce = new ComputeEngine();
    expect(at0(ce, latex).evaluate().toString()).toBe(expected);
  });

  test('a sum of 0 with a bound that may not be a number', () => {
    const ce = new ComputeEngine();
    ce.declare('y', 'number | string');
    ce.assign('y', ce.string('abc'));
    const sum = ['Sum', ['Multiply', 0, 'n'], ['Limits', 'n', 1, 'y']];
    expect(ce.box(sum as any).evaluate().operator).toBe('Sum');
  });

  test('the limit of a list divided by 0 is a list', () => {
    const ce = new ComputeEngine();
    const f = ['Function', ['Divide', ['List', 1, 2], 0], 'x'];
    const limit = ce.box(['Limit', f, 1] as any).evaluate();
    expect(limit.type.matches('number')).toBe(false);
  });

  test('a divisor that is not 0', () => {
    const ce = new ComputeEngine();
    const simplified = (latex: string) => at0(ce, latex).simplify().toString();
    expect(simplified('\\frac{x}{ax+1}')).toBe('x');
    expect(simplified('\\frac{1}{ax}')).toBe('1 / (0 * x)');
  });

  test('the methods of an expression', () => {
    const ce = new ComputeEngine();
    const e = at0(ce, 'x+a\\sin(x)');
    expect(e.polynomialCoefficients('x')?.map(String)).toEqual(['1', '0']);
    expect(e.polynomialRoots('x')?.map(String)).toEqual(['0']);
    // `y` is not an unknown of `x + 0·y`
    expect(String(at0(ce, 'x+ay').solve())).toBe('0');
  });

  test('explain() shows the expression and the step', () => {
    const ce = new ComputeEngine();
    const { initial, steps } = ce.parse('0x+1').explain('simplify')!;
    expect(initial.toString()).toBe('0 * x + 1');
    expect(steps.map((x) => x.value.toString())).toEqual(['1']);
  });

  test('each number solves (0x)^3 = 0', () => {
    const ce = new ComputeEngine();
    expect(
      ce.box(['Solve', at0(ce, '(ax)^3').json, 'x']).evaluate().json
    ).toEqual(['List', ['ArbitraryConstant', 1]]);
  });

  test('the other operations', () => {
    const ce = new ComputeEngine();
    const run = (op: string, latex: string) =>
      ce
        .box([op, at0(ce, latex).json, 'x'] as any)
        .evaluate()
        .toString();
    expect(run('CoefficientList', 'x+ae^x')).toBe('[1,0]');
    expect(run('PolynomialDegree', '\\cos(ax)+x')).toBe('1');
    expect(run('Series', '\\sqrt{ax}+x')).toBe('x');
    expect(run('Factor', '(ax)^2')).toBe('0');
    expect(at0(ce, '\\frac{1}{x^2+ax}').simplify().json).toEqual([
      'Power',
      'x',
      -2,
    ]);
    expect(at0(ce, 'a\\sin(x)').isEqual(0)).toBe(true);
    expect(ce.assume(at0(ce, 'ax+1=2'))).toBe('contradiction');
  });

  test('the product is kept where the factor is not a finite number', () => {
    const ce = new ComputeEngine();
    ce.declare('L', 'list<real>');
    for (const factor of ['L', ['Sec', ['Divide', 'Pi', 2]]] as any[]) {
      const product = ce.box(['Multiply', 0, factor]);
      expect(product.isEqual(0)).not.toBe(true);
      expect(product.simplify().isSame(0)).toBe(false);
    }
    // The variable of the operation is a list
    const e = ce.box(['Factor', ['Cos', ['Multiply', 0, 'L']], 'L']);
    expect(e.evaluate().has('L')).toBe(true);
    // A divisor that is not written out
    const spread = ['Divide', 1, ['Divide', ['Spread', 'xs']]];
    expect(() =>
      ce.box(['Multiply', 0, spread] as any).simplify()
    ).not.toThrow();
    expect(ce.box(['Factor', ['Multiply', 0, 'L']]).evaluate().json).toEqual([
      'Multiply',
      0,
      'L',
    ]);
  });

  test('a stored formula is a list when its variable gets a list later', () => {
    const ce = new ComputeEngine();
    const e = ce.parse('0x+1');
    expect(e.json).toEqual(['Add', ['Multiply', 0, 'x'], 1]);
    ce.assign('x', ce.box(['List', 1, 2, 3]));
    expect(e.evaluate().toString()).toBe('[1,1,1]');
  });
});
