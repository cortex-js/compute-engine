import { ComputeEngine, compile } from '../../../../src/compute-engine.js';

// `Differences`, `Quantile`, `LinearRegression`, `PolynomialFit`,
// `BinCounts` and `Histogram`: each compiled value is the interpreter's.

type Json = unknown;

const ce = new ComputeEngine();
ce.jit = 'off';
for (const [name, type] of Object.entries({
  L: 'list<real>',
  M: 'list<real>',
  K: 'list<integer>',
  F: 'list<real^4>',
  P: 'list<tuple<real, real>>',
  n: 'integer',
  x: 'real',
}))
  ce.declare(name, type);

const js = (json: Json, options: object = {}) =>
  compile(ce.box(json as never), { fallback: false, ...options } as never);

const DATA: Record<string, unknown> = {
  L: [1, 2.5, 3.1, 4.8, 5.2, 6],
  M: [2.1, 2.9, 3.6, 5.1, 5, 7.2],
  K: [4, -1, 7, 7],
  F: [1, 2, 4, 8],
  P: [
    [1, 2],
    [2, 4],
    [3, 7],
    [5, 8],
  ],
  n: 3,
  x: 0.3,
};

const list = (v: unknown, tuple = false): Json =>
  Array.isArray(v)
    ? [tuple ? 'Tuple' : 'List', ...v.map((y) => list(y, true))]
    : v;

/** The interpreter's value with the inputs `vars`, as numbers and arrays. */
function interpreted(json: Json, vars = DATA): unknown {
  const substituted = JSON.parse(
    JSON.stringify(json, (_key, v) =>
      typeof v === 'string' && v in vars ? list(vars[v]) : v
    )
  );
  const read = (e: any): unknown =>
    e.operator === 'Tuple'
      ? e.ops.map(read)
      : e.isCollection
        ? [...e.each()].map(read)
        : e.re;
  return read(ce.box(substituted).N());
}

function expectClose(actual: unknown, expected: unknown): void {
  if (Array.isArray(expected)) {
    expect(actual).toHaveLength(expected.length);
    expected.forEach((x, i) => expectClose((actual as unknown[])[i], x));
  } else expect(actual).toBeCloseTo(expected as number, 10);
}

describe('operators of a data set on JavaScript', () => {
  test.each<[Json]>([
    [['Differences', 'L']],
    [['Differences', 'K']],
    [['Differences', ['Differences', 'K']]],
    [['Max', ['Differences', 'L']]],
    [['Quantile', 'L', 'x']],
    [['WithRandomSeed', 7, ['Quantile', 'L', ['Random']]]],
    [['WithRandomSeed', 7, ['Histogram', 'L', ['Add', 2, ['Floor', ['Multiply', 10, ['Random']]]]]]],
    [['Quantile', 'L', 0.5]],
    [['Quantile', 'K', 1]],
    [['Quantile', 'L', ['List', 0.25, 0.5, 'x']]],
    // A quantile is a number, not a list of the length of the data.
    [['Add', 1, ['Quantile', 'L', 'x']]],
    [['Subtract', ['Quantile', 'L', 0.75], ['Quantile', 'L', 0.25]]],
    [['Max', ['Quantile', 'L', 'x'], 0]],
    [['If', ['Less', ['Quantile', 'F', 'x'], 3], 1, 2]],
    [['At', ['Quantile', 'L', ['List', 0.25, 0.5]], 1]],
    [['Add', ['Quantile', 'L', ['List', 0.25, 0.5]], 1]],
    [['Sum', ['Quantile', 'K', ['List', 0.25, 0.5]]]],
    [['Multiply', 2, ['Differences', 'L']]],
    [['Multiply', 'x', ['PolynomialFit', 'L', 'M', 'n']]],
    [['Add', ['BinCounts', 'L', 'n'], 1]],
    [['LinearRegression', 'L', 'M']],
    [['LinearRegression', 'P']],
    [['At', ['LinearRegression', 'L', 'M'], 2]],
    [['PolynomialFit', 'L', 'M', 2]],
    [['PolynomialFit', 'L', 'M', 'n']],
    [['PolynomialFit', 'P', 2]],
    [['BinCounts', 'L', 'n']],
    [['BinCounts', 'L', 4]],
    [['BinCounts', 'L', ['List', 0, 2, 5]]],
    [['Sum', ['BinCounts', 'L', 4]]],
    [['Histogram', 'L', 'n']],
    [['Histogram', 'K', 2]],
    [['Histogram', 'L', ['List', 0, 2, 5]]],
  ])('%j', (json) => {
    expectClose(js(json).run!(DATA as never), interpreted(json));
  });

  test('an element of a list of none, or of one', () => {
    const { run } = js(['Differences', 'L']);
    expect(run!({ L: [] })).toEqual([]);
    expect(run!({ L: [3] })).toEqual([]);
  });

  test('a quantile of no data, of a NaN, and out of range is NaN', () => {
    const { run } = js(['Quantile', 'L', 'x']);
    expect(run!({ L: [], x: 0.5 })).toBeNaN();
    expect(run!({ L: [1, NaN, 2], x: 0 })).toBeNaN();
    expect(run!({ L: [1, 2], x: 1.5 })).toBeNaN();
    // At an order statistic, the datum, also next to an infinity.
    expect(run!({ L: [1, Infinity, 5], x: 0.5 })).toBe(5);
    expect(run!({ L: [-Infinity, Infinity], x: 0.5 })).toBeNaN();
  });

  test('throws where the interpreter has an error or no value', () => {
    const fit = js(['PolynomialFit', 'L', 'M', 'n']).run!;
    expect(() => fit({ L: [1, 2], M: [1, 2], n: 2 })).toThrow(RangeError);
    expect(() => fit({ L: [1, 2], M: [1, 2, 3], n: 1 })).toThrow(RangeError);
    expect(() => fit({ L: [1, 2], M: [1, 2], n: -1 })).toThrow(RangeError);
    expect(() => fit({ L: [2, 2, 2], M: [1, 2, 3], n: 1 })).toThrow(RangeError);
    const bins = js(['BinCounts', 'L', 'n']).run!;
    expect(() => bins({ L: [], n: 2 })).toThrow(RangeError);
    expect(() => bins({ L: [1, 2], n: 0 })).toThrow(RangeError);
    expect(() => bins({ L: [1, Infinity], n: 2 })).toThrow(RangeError);
  });

  test('a fit of a point that is not finite is NaN', () => {
    expect(
      js(['LinearRegression', 'L', 'M']).run!({ L: [1, NaN], M: [1, 2] })
    ).toEqual([NaN, NaN]);
  });

  test.each<[Json]>([
    // The interpreter refuses the variable when it has a value.
    [['LinearRegression', 'L', 'M', 'x']],
    [['PolynomialFit', 'L', 'M', 2, 'x']],
    [['PolynomialFit', 'L', 'M', 13]],
    [['BinCounts', 'L', 0]],
  ])('%j declines', (json) => {
    expect(() => js(json)).toThrow('Could not compile');
  });

  test('`Differences` in the `bigint` mode', () => {
    const { run } = js(['Differences', 'K'], { mode: 'bigint' });
    expect(run!({ K: [1n, 10n ** 30n, 0n] } as never)).toEqual([
      10n ** 30n - 1n,
      -(10n ** 30n),
    ]);
  });
});

describe('other targets', () => {
  test('`Differences` of a list of stated length', () => {
    expect(js(['Differences', 'F'], { to: 'glsl' }).code).toContain('vec3(');
    expect(
      js(['Sum', ['Differences', 'F']], { to: 'interval-js' }).success
    ).toBe(true);
  });

  test.each(['glsl', 'interval-js'])('the kernels decline on %s', (to) => {
    expect(() => js(['Quantile', 'F', 0.5], { to })).toThrow(
      'only on JavaScript'
    );
  });
});
