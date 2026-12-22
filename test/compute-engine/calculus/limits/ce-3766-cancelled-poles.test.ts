import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

//
// CE-3766: the limit at a finite point of a sum whose terms have poles that
// cancel is the constant term of its Laurent expansion about the point.
//

const ce = new ComputeEngine();

/** The limit of `body` at `point`: two-sided, or from the side `dir`. */
function lim(body: string, point: number | string, dir?: 1 | -1): string {
  return ce
    .expr([
      'Limit',
      ['Function', ce.parse(body).json, 'x'],
      point,
      ...(dir ? [dir] : []),
    ])
    .evaluate()
    .toString();
}

describe('CE-3766 LIMIT OF A SUM WITH CANCELLED POLES', () => {
  test('the program of the issue', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      '[limit(1/sin(x) - 1/x, x, 0), limit((x - sin(x))/(x*sin(x)), x, 0)]'
    );
    expect(value?.json).toEqual(['List', 0, 0]);
  });

  test.each([
    ['\\frac{1}{\\sin x}-\\frac1x', 0, '0'],
    ['\\frac1x-\\frac{1}{e^x-1}', 0, '1/2'],
    ['\\frac{1}{x^2}-\\frac{1}{\\sin^2 x}', 0, '-1/3'],
    ['\\frac{1}{x^2}-\\cot^2 x', 0, '2/3'],
    ['\\frac{x}{x-1}-\\frac{1}{\\ln x}', 1, '1/2'],
    ['\\frac{1}{x-a}-\\frac{1}{\\sin(x-a)}', 'a', '0'],
  ])('%s at %s', (body, point, expected) => {
    expect(lim(body, point)).toBe(expected);
    expect(lim(body, point, 1)).toBe(expected);
    expect(lim(body, point, -1)).toBe(expected);
  });

  test('a pole that does not cancel is still a pole', () => {
    expect(lim('\\frac{1}{\\sin x}+\\frac1x', 0)).toMatch(/^lim_/);
    expect(lim('\\frac{1}{\\sin x}+\\frac1x', 0, 1)).toBe('+oo');
    expect(lim('\\frac{1}{\\sin x}+\\frac1x', 0, -1)).toBe('-oo');
  });

  // `√(x² + x³)` is `x·√(1 + x)` above 0 and `−x·√(1 + x)` below it.
  test('the expansion of a root above the point is not used below it', () => {
    const ratio = '\\frac{\\sqrt{x^2+x^3}}{x}';
    expect(lim(ratio, 0, 1)).toBe('1');
    expect(lim(ratio, 0)).toMatch(/^lim_/);
    expect(lim(ratio, 0, -1)).toMatch(/^lim_/);
    // These gave 1, 1 and −1: the limits from below are −1, 1 and 0.
    expect(lim('\\Gamma(x)\\sqrt{x^2+x^3}', 0, -1)).toMatch(/^lim_/);
    expect(lim('\\Gamma(x)\\sqrt{x^2+x^3}', 0)).toMatch(/^lim_/);
    expect(lim('\\lfloor\\sqrt{x^2+x^3}\\rfloor', 0, -1)).not.toBe('-1');
  });

  // `0^x` is 0 above 0. It was expanded as `1 − ∞·x + …`.
  test('a power of 0 with the variable in its exponent has no expansion', () => {
    expect(lim('\\frac{1}{\\sin x}-\\frac1x+0^x', 0, 1)).toMatch(/^lim_/);
    expect(
      ce.expr(['Series', ['Power', 0, 'x'], 'x', 0]).evaluate().operator
    ).toBe('Series');
  });

  test('an infinite leading coefficient is not a limit of 0', () => {
    expect(lim('\\frac{1}{\\sin x}-\\frac1x+\\infty x', 0, 1)).toMatch(/^lim_/);
  });

  // The substitution gives `0/(a − a)`, which folded to 0.
  test.each([
    ['\\frac{x-1}{ax-a}', 1, '1 / a'],
    ['\\frac{x^2}{a-a\\cos x}', 0, '2 / a'],
    ['\\frac{x^3}{\\sin(ax)-ax}', 0, '-6 / a^3'],
    ['\\frac{x^2}{e^{ax}-1-ax}', 0, '2 / a^2'],
  ])('%s at %s: a divisor that is 0 at the point', (body, point, expected) => {
    expect(lim(body, point)).toBe(expected);
  });

  test.each([
    [['Divide', ['tick', 'x'], ['Add', 'x', 1]], '1'],
    [['Divide', ['tick', 'x'], ['Add', 'x', 'b']], '1 / b'],
    [['Divide', 1, ['Add', ['tick', 'x'], 'b']], '1 / (b + 1)'],
  ])('the host function of %j is called once', (body, expected) => {
    const engine = new ComputeEngine();
    let calls = 0;
    engine.declare('tick', {
      signature: '(number) -> number',
      evaluate: () => engine.number(++calls),
    });
    const e = engine.expr(['Limit', ['Function', body, 'x'], 0] as never);
    expect(e.evaluate().toString()).toBe(expected);
    expect(calls).toBe(1);
  });

  // `one(x)·(x − 1)/(c·x − c)` is `1/c` for each x other than 1.
  test('a divisor of 0 below a host function is not a limit of 0', () => {
    const engine = new ComputeEngine();
    engine.declare('one', {
      signature: '(number) -> number',
      evaluate: () => engine.One,
    });
    const num = ['Multiply', ['one', 'x'], ['Subtract', 'x', 1]];
    const den = ['Subtract', ['Multiply', 'c', 'x'], 'c'];
    const body = ['Function', ['Divide', num, den], 'x'];
    const r = engine.expr(['Limit', body, 1] as never).evaluate();
    expect(r.is(0)).not.toBe(true);
  });

  // L'Hôpital does not end for these. The function of the second program has
  // no value at any point: its divisor is 0 everywhere.
  test('a quotient of roots is decided without a chain of derivatives', () => {
    expect(lim('\\frac{\\sqrt[3]{x^3+x^4}}{x}', 0, 1)).toBe('1');
    const zero = '\\sqrt{x^2+x^3}-\\sqrt{x^2+x^3}';
    expect(lim(`\\frac{\\sqrt{x^2-x^3}(ax-\\sin(ax))}{${zero}}`, 0, 1)).toMatch(
      /^lim_/
    );
  });

  // The expansion reads `|x|` and `sgn x` at their value at 0.
  test('a kink or a jump at the point is not expanded', () => {
    const cancelled = '\\frac{1}{\\sin x}-\\frac1x';
    expect(lim(`${cancelled}+\\frac{|x|}{x}+5`, 0)).toMatch(/^lim_/);
    expect(lim(`${cancelled}+\\operatorname{sgn}(x)`, 0)).toMatch(/^lim_/);
    // This gave 1: the limits are 2 from above and 0 from below.
    expect(lim('\\Gamma(x)(|x|+x)', 0)).toMatch(/^lim_/);
  });
});
