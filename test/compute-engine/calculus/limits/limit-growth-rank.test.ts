/**
 * Limits at infinity where a growth comparison must rank a factor that tends to
 * 0, and the series products that the ranking relies on (ce-wz9, ce-mrn).
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import * as series from '../../../../src/compute-engine/symbolic/series';

const ce = new ComputeEngine();

function limitOf(body: any): string {
  return ce
    .expr(['Limit', ['Function', body, 'x'], 'PositiveInfinity'])
    .evaluate()
    .toString();
}

const add = (...a: any[]) => ['Add', ...a];
const minus = (a: any, b: any) => ['Subtract', a, b];
const times = (...a: any[]) => ['Multiply', ...a];
const div = (a: any, b: any) => ['Divide', a, b];
const pow = (a: any, b: any) => ['Power', a, b];
const exp = (a: any) => pow('ExponentialE', a);
const ln = (a: any) => ['Ln', a];
const tan = (a: any) => ['Tan', a];
const sin = (a: any) => ['Sin', a];
const atan = (a: any) => ['Arctan', a];

/** A seeded linear congruential generator, so that a failure is repeatable. */
function sample(seed: number, count: number): [number, number][] {
  let s = seed;
  const next = (n: number) => {
    s = (s * 48271) % 2147483647;
    return 1 + (s % n);
  };
  return Array.from({ length: count }, () => [next(7), next(3)]);
}

describe('a factor that tends to 0 as a power', () => {
  test.each([
    [times('x', pow(ln(add(1, div(2, 'x'))), 2)), '0'],
    [times(pow('x', 2), pow(tan(div(1, 'x')), 2)), '1'],
    [times('x', pow(minus(exp(div(1, 'x')), 1), 2)), '0'],
  ])('%j tends to %s', (body, expected) => {
    expect(limitOf(body)).toBe(expected);
  });

  test.each([
    [
      add(
        times(
          pow('x', 5),
          minus(sin(div(1, 'x')), div(1, 'x')),
          ln(add(1, div(2, 'x')))
        ),
        div('x', 4)
      ),
      '-oo',
    ],
    [times(pow('x', 3), pow(ln(add(1, div(1, ['Sqrt', 'x']))), 2)), '+oo'],
    [times(exp('x'), pow(tan(div(1, 'x')), 2)), '+oo'],
    [times(exp('x'), pow(minus('Pi', times(2, atan('x'))), 2)), '+oo'],
  ])('%j still tends to %s', (body, expected) => {
    expect(limitOf(body)).toBe(expected);
  });

  test.each(sample(20261226, 3))(
    'with the constant %i and power %i',
    (c, k) => {
      const u = div(c, 'x');
      expect(limitOf(times(pow('x', k), pow(tan(u), k)))).toBe(`${c ** k}`);
      expect(limitOf(times('x', pow(ln(add(1, u)), 2)))).toBe('0');
      expect(limitOf(times('x', pow(minus(exp(u), 1), 2)))).toBe('0');
    }
  );

  test.each([
    [times(exp('x'), pow(tan(div('a', 'x')), 2))],
    [times(exp('x'), pow(minus('Pi', times('a', atan('x'))), 2))],
  ])('%j with a parameter has no decided limit', (body) => {
    expect(limitOf(body)).toMatch(/^lim/);
  });
});

describe('a step or a kink at the limit point', () => {
  const u = div(1, 'x');
  const twice = times(2, pow('x', 2));

  // The series reads a step at the point itself, so it gives no value.
  test('a step is not decided', () => {
    expect(limitOf(minus('x', times(pow('x', 2), ['Ceil', u])))).toMatch(
      /^lim/
    );
  });

  // `|·|` with a sign that is proved for large x is dropped instead.
  test.each([
    [minus('x', times(twice, ['Abs', sin(u)])), '-oo'],
    [times(pow('x', 2), pow(add(u, ['Abs', sin(u)]), 2)), '4'],
  ])('%j tends to %s', (body, expected) => {
    expect(limitOf(body)).toBe(expected);
  });
});

describe('a series product with an operand that is 0 in the window', () => {
  const sinDiff = minus(sin('x'), 'x');
  const cosDiff = minus(['Cos', 'x'], 1);
  const csc = ['Csc', 'x'];

  // Each case is `product + term`: the term has the same power as the leading
  // term of the product, so a product that claims too much reads as the term.
  test.each([
    [add(times(sinDiff, csc), pow('x', 2)), 2, '5/6'],
    [add(times(sinDiff, ['Cot', 'x']), pow('x', 2)), 2, '5/6'],
    [add(times(sinDiff, ['Gamma', 'x']), pow('x', 2)), 2, '5/6'],
    [add(times(cosDiff, csc), 'x'), 1, '1/2'],
  ])('%j starts at (x^%i) times %s or is not known', (body, v, lead) => {
    const f = ce.expr(body as any);
    let known = 0;
    for (const w of [1, 2, 3, 4, 6]) {
      const L = series.laurentData(f, 'x', ce.Zero, ce, w);
      if (L === null) continue;
      known += 1;
      expect([w, L.v, L.coeff(L.v).toString()]).toEqual([w, v, lead]);
    }
    expect(known).toBeGreaterThan(0);
  });
});

describe('the arctangent difference of ce-mrn', () => {
  test('is solved with few series comparisons', () => {
    const names = ['laurentData', 'leadingTermAbove'].filter(
      (name) => name in series
    );
    const spies = names.map((name) => jest.spyOn(series, name as any));
    try {
      expect(
        limitOf(times(2, 'x', minus(div('Pi', 2), atan(times(3, 'x')))))
      ).toBe('2/3');
      const calls = spies.reduce((n, spy) => n + spy.mock.calls.length, 0);
      expect(calls).toBeGreaterThan(0);
      expect(calls).toBeLessThanOrEqual(20);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
