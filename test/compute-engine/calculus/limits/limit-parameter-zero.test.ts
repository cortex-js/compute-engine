/**
 * A part with a parameter that is 0 at the point, although its value does not
 * fold to the number 0: `(2 + c)(2 − c) − 4 + c²`. Read as a value that is not
 * 0, it gave the limit 0 for a quotient that is `0/0`, and a residue of 0 at a
 * pole.
 */
import { ComputeEngine } from '../../../../src/compute-engine.js';

const limit = (
  body: string,
  point: string | number,
  ce = new ComputeEngine()
): string =>
  ce
    .box(['Limit', ['Function', ce.parse(body).json, 'x'], point] as never)
    .evaluate()
    .toString();

describe('a divisor with a parameter that expands to 0 at the point', () => {
  test.each([
    ['\\frac{x-k}{x^2-(3+k)x+3k}', 'k', '-1 / (3 - k)'],
    ['\\frac{x-k}{x^2-(k+m)x+km}', 'k', '-1 / (-k + m)'],
    ['\\frac{x^2-k^2}{x^2-(k+1)x+k}', 'k', '(-2k) / (1 - k)'],
    ['\\frac{x-1}{(x+c)^2-1-2c-c^2}', 1, '1 / (2(c + 1))'],
    ['\\frac{x-2}{(x+c)(x-c)-4+c^2}', 2, '1/4'],
    ['\\frac{x-1}{\\exp(c\\cdot(x-1))-1}', 1, '1 / c'],
    ['\\frac{(x+c)(x-c)-4+c^2}{cx-2c}', 2, '4 / c'],
    // A factor next to the part that is 0
    ['\\frac{x^2-4}{2((x+c)(x-c)-4+c^2)}', 2, '1/2'],
    ['\\frac{\\sin(x-2)}{b\\cdot((x+c)(x-c)-4+c^2)}', 2, '1 / (4b)'],
  ])('the limit of %s at %s', (body, point, expected) => {
    expect(limit(body, point)).toBe(expected);
  });

  test('a parameter that has a value', () => {
    const ce = new ComputeEngine();
    ce.assign('c', 1);
    expect(limit('\\frac{x-2}{(x+c)(x-c)-4+c^2}', 2, ce)).toBe('1/4');
  });

  test('a divisor that is not 0 at the point', () => {
    expect(limit('\\frac{x-1}{x^2+c}', 1)).toBe('0');
    expect(limit('\\frac{x-k}{x+m}', 'k')).toBe('0');
    expect(limit('\\frac{x-1}{\\sin(c)+x}', 1)).toBe('0');
    const ce = new ComputeEngine();
    ce.assume(ce.parse('b\\ge 0'));
    ce.assume(ce.parse('c\\ge 0'));
    expect(limit('\\sqrt{\\frac{x-b}{x-c}}', 1, ce)).toBe(
      'sqrt((1 - b) / (1 - c))'
    );
    expect(limit('|\\frac{x-b}{x-c}|', 1, ce)).toBe('|(1 - b) / (1 - c)|');
  });

  test('a small value that is not 0', () => {
    expect(limit('\\frac{x}{\\exp(-20c)+x}', 0)).toBe('0');
    const ce = new ComputeEngine();
    const f = ce.parse('\\frac{1}{x(x+a-b)^{20}}').json;
    expect(ce.box(['Residue', f, 'x', 0]).evaluate().toString()).toBe(
      '(a - b)^(-20)'
    );
    const g = ce.parse('\\frac{1}{x+\\cos(\\frac{a}{1000000})-1}').json;
    expect(ce.box(['Series', g, 'x', 0, 1]).evaluate().operator).not.toBe(
      'Series'
    );
  });

  test('a divisor that is 0 for each value that the parameter can have', () => {
    const ce = new ComputeEngine();
    ce.declare('a', 'real<..0>');
    // The limit is −1/a.
    expect(limit('\\frac{x-1}{\\sqrt{a^2}x+a}', 1, ce)).not.toBe('0');
    expect(limit('\\frac{x-1}{|a|x+a}', 1, ce)).not.toBe('0');
  });

  test('a divisor that is 0 with no proof by expansion gives no value', () => {
    // The limits are not 0.
    expect(limit('\\frac{x-1}{\\cos(c\\cdot x)^2+\\sin(c)^2-1}', 1)).toMatch(
      /^lim_/
    );
    expect(limit('\\frac{x-1}{\\frac{1}{x-k}-\\frac{1+k}{1-k^2}}', 1)).toMatch(
      /^lim_/
    );
  });

  test('the residue and the series at the pole', () => {
    const ce = new ComputeEngine();
    const f = ce.parse('\\frac{1}{(x+c)(x-c)-4+c^2}').json;
    expect(ce.box(['Residue', f, 'x', 2]).evaluate().toString()).toBe('1/4');
    const g = ce.parse('\\frac{1}{a\\cdot((x+c)(x-c)-4+c^2)}').json;
    expect(ce.box(['Residue', g, 'x', 2]).evaluate().toString()).toBe(
      '1 / (4a)'
    );
    expect(ce.box(['Series', f, 'x', 2, 1]).evaluate().toString()).toBe(
      '1 / (4(x - 2)) - 1/16 + 1/64 * (x - 2) + BigO((x - 2)^2)'
    );
  });
});

test('a host function named Sqrt is not read as a power', () => {
  const ce = new ComputeEngine();
  ce.declare('Sqrt', {
    signature: '(number) -> number',
    pure: true,
    evaluate: ([t], { engine }) =>
      Number.isFinite(t.re) ? engine.number(1 / (1 + t.re ** 2)) : undefined,
  });
  // The limit is 0. It was `+oo`, the limit of the library square root.
  const e = ce.box([
    'Limit',
    ['Function', ['Sqrt', ['Divide', 1, 'x']], 'x'],
    0,
    1,
  ]);
  expect(e.evaluate().toString()).not.toBe('+oo');
});
