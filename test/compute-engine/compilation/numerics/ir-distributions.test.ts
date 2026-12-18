/**
 * `PDF(dist, x)` and `CDF(dist, x)` of a distribution constructor compile to
 * the closed form that the interpreter gives for the application at compile
 * time (`distributionFormInDoubles()`, `library/distributions.ts`), so the
 * compiled value is the interpreter's (`N()`, at the default precision)
 * within the error of the double kernels. A distribution whose closed form
 * leaves the doubles where its value does not (the density or mass of the
 * Poisson, binomial, negative binomial, chi-square, gamma, beta and F
 * distributions), and a hypergeometric distribution, decline. A parameter
 * outside the domain of its distribution is an error of the interpreter that
 * the static type does not show: its compiled value is not specified, and
 * no case here reads one.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compile';

const ce = new ComputeEngine();
for (const v of ['x', 'a', 'b', 't']) ce.declare(v, 'real');
for (const v of ['k', 'n']) ce.declare(v, 'integer');

type Json = unknown;
type Point = Record<string, number>;
type Run = (inputs: Point) => unknown;

/** The double `v` as an exact rational: a decimal is not the double that
 *  compiled code reads. */
function exact(v: number) {
  if (!Number.isFinite(v) || Number.isInteger(v) || Math.abs(v) < 1e-6)
    return ce.number(v);
  let k = 0;
  while (!Number.isInteger(v * 2 ** k)) k++;
  return ce.number([BigInt(v * 2 ** k), 2n ** BigInt(k)] as never);
}

/** The interpreter's value of `json` at `p`. */
function interpret(json: Json, p: Point): number {
  const subs = Object.fromEntries(
    Object.entries(p).map(([k, v]) => [k, exact(v)])
  );
  return ce
    .box(json as never)
    .subs(subs)
    .N().re;
}

function compiled(json: Json, options: object = {}) {
  return compile(ce.box(json as never), {
    fallback: false,
    ...options,
  } as never);
}

const run = (json: Json, options: object = {}): Run =>
  compiled(json, options).run as unknown as Run;

/** The reason of the decline of `json`, or `undefined` when it compiles. */
function declined(json: Json, options: object = {}): string | undefined {
  try {
    compiled(json, options);
    return undefined;
  } catch (e) {
    return (e as { diagnostic?: { message?: string } }).diagnostic?.message;
  }
}

/** The points where the compiled value is not the interpreter's within
 *  `tolerance`, relative to the value: none expected. */
function differences(json: Json, points: Point[], tolerance: number) {
  const f = run(json);
  const out: string[] = [];
  for (const p of points) {
    const want = interpret(json, p);
    const got = f(p) as number;
    if (!(Math.abs(got - want) <= tolerance * Math.abs(want)))
      out.push(`${JSON.stringify(p)}: ${got}, interpreter ${want}`);
  }
  return out;
}

/** Every combination of the values of each name. */
function grid(values: Record<string, number[]>): Point[] {
  return Object.entries(values).reduce<Point[]>(
    (points, [name, vs]) =>
      points.flatMap((p) => vs.map((v) => ({ ...p, [name]: v }))),
    [{}]
  );
}

const X = [-3, -0.5, 0, 0.2, 0.5, 1, 2.5, 8, 40];
const K = [-2, 0, 1, 3, 5, 12, 30];
const POSITIVE = [0.5, 1, 2.5, 7];
const PROBABILITY = [0.1, 0.3, 0.5, 1];

// prettier-ignore
const CASES: [name: string, json: Json, points: Point[], tolerance?: number][] = [
  ['PDF, normal', ['PDF', ['NormalDistribution', 'a', 'b'], 'x'], grid({ a: [-1, 0, 2.5], b: POSITIVE, x: X })],
  // Not far in the lower tail, where the interpreter's value loses its
  // digits and the compiled one keeps them (the test of the tail below).
  ['CDF, normal', ['CDF', ['NormalDistribution', 'a', 'b'], 'x'], grid({ a: [-1, 0, 2.5], b: [1, 2.5, 7], x: X })],
  // The ends of the interval have the density of its inside.
  ['PDF, uniform', ['PDF', ['UniformDistribution', 'a', 'b'], 'x'], grid({ a: [-3, 0, 0.5], b: [1, 2.5, 8], x: X })],
  ['CDF, uniform', ['CDF', ['UniformDistribution', 'a', 'b'], 'x'], grid({ a: [-3, 0, 0.5], b: [1, 2.5, 8], x: X })],
  ['PDF, exponential', ['PDF', ['ExponentialDistribution', 'a'], 'x'], grid({ a: POSITIVE, x: X })],
  ['CDF, exponential', ['CDF', ['ExponentialDistribution', 'a'], 'x'], grid({ a: POSITIVE, x: X })],
  ['PDF, Student t', ['PDF', ['StudentTDistribution', 'a'], 'x'], grid({ a: [...POSITIVE, 30, 340], x: X })],
  ['CDF, Student t', ['CDF', ['StudentTDistribution', 'a'], 'x'], grid({ a: [...POSITIVE, 30, 340], x: X })],
  ['PDF, geometric', ['PDF', ['GeometricDistribution', 'a'], 'k'], grid({ a: PROBABILITY, k: K })],
  ['CDF, geometric', ['CDF', ['GeometricDistribution', 'a'], 'k'], grid({ a: PROBABILITY, k: K })],
  // A regularized incomplete gamma or beta function, whose double kernel has
  // an error of about 2e-13 at an order of 200 and 3e-12 in the tail of an
  // order of 2000.
  ['CDF, Poisson', ['CDF', ['PoissonDistribution', 'a'], 'k'], grid({ a: [...POSITIVE, 200], k: [...K, 200] }), 1e-12],
  ['CDF, binomial', ['CDF', ['BinomialDistribution', 'n', 'a'], 'k'], grid({ n: [0, 1, 5, 12, 2000], a: [0, ...PROBABILITY], k: [...K, 1000] }), 1e-11],
  ['CDF, negative binomial', ['CDF', ['NegativeBinomialDistribution', 'n', 'a'], 'k'], grid({ n: [1, 5, 12], a: PROBABILITY, k: K })],
  ['CDF, F', ['CDF', ['FRatioDistribution', 'a', 'b'], 'x'], grid({ a: POSITIVE, b: POSITIVE, x: X })],
  ['CDF, beta', ['CDF', ['BetaDistribution', 'a', 'b'], 'x'], grid({ a: POSITIVE, b: POSITIVE, x: [-0.5, 0, 0.2, 0.5, 0.9, 1, 2.5] })],
  // `1 - GammaRegularized(α, x/θ)`: the digits of a lower tail are a known
  // limitation (`docs/COMPILATION-MODEL.md`), so the points are not in one.
  ['CDF, chi-square', ['CDF', ['ChiSquareDistribution', 'a'], 'x'], grid({ a: POSITIVE, x: [-3, 0, 1, 2.5, 8, 40] })],
  ['CDF, gamma', ['CDF', ['GammaDistribution', 'a', 'b'], 'x'], grid({ a: [0.5, 1, 2.5], b: POSITIVE, x: [-3, 0, 1, 2.5, 8, 40] })],
];

describe('PDF and CDF on JavaScript give the interpreter value', () => {
  test.each(CASES)('%s', (_, json, points, tolerance = 1e-13) => {
    expect(differences(json, points, tolerance)).toEqual([]);
  });

  test('the lower tail of a normal CDF keeps its digits', () => {
    // The closed form is written with `Erfc`. The references are mpmath at
    // 50 digits, `erfc(-z/sqrt(2))/2`.
    const f = run(['CDF', ['NormalDistribution', 'a', 'b'], 'x']);
    const relative = (got: number, want: number) => Math.abs(got - want) / want;
    expect(
      relative(f({ a: 0, b: 1, x: -6 }) as number, 9.86587645037698e-10)
    ).toBeLessThan(1e-13);
    expect(
      relative(f({ a: 0, b: 1, x: -9 }) as number, 1.1285884059538405e-19)
    ).toBeLessThan(1e-13);
    expect(
      relative(f({ a: 1, b: 0.5, x: -3 }) as number, 6.220960574271784e-16)
    ).toBeLessThan(1e-13);
    expect(f({ a: 0, b: 1, x: 9 })).toBe(1);
  });

  test('a discrete distribution at a point that is not an integer', () => {
    // The mass is 0 off the integers, and the CDF is that of the floor.
    const mass = run(['PDF', ['GeometricDistribution', 'a'], 'x']);
    expect(mass({ a: 0.25, x: 2 })).toBe(0.140625);
    expect(mass({ a: 0.25, x: 2.5 })).toBe(0);
    expect(mass({ a: 0.25, x: -1 })).toBe(0);
    const cdf = run(['CDF', ['PoissonDistribution', 'a'], 'x']);
    expect(cdf({ a: 2, x: 2.5 })).toBe(cdf({ a: 2, x: 2 }));
    expect(cdf({ a: 2, x: -0.5 })).toBe(0);
    const top = run(['CDF', ['BinomialDistribution', 'n', 'a'], 'x']);
    expect(top({ n: 5, a: 0.3, x: 5 })).toBe(1);
    expect(top({ n: 5, a: 0.3, x: 7.5 })).toBe(1);
  });

  test('the code is the closed form, with no call of the interpreter', () => {
    expect(
      compiled(['PDF', ['ExponentialDistribution', 'a'], 'x']).code
    ).toContain('_.a * Math.exp((-(_.a * _.x)))');
    expect(
      compiled(['CDF', ['NormalDistribution', 'a', 'b'], 'x']).code
    ).toContain('_SYS.ir.erfc(');
    expect(compiled(['CDF', ['PoissonDistribution', 'a'], 'k']).code).toContain(
      '_SYS.ir.gammareg((_.k + 1), _.a)'
    );
  });

  test('literal parameters, a literal point and a point that is an expression', () => {
    const density = run(['PDF', ['NormalDistribution', 0, 1], 'x']);
    expect(density({ x: 0.5 })).toBeCloseTo(0.3520653267642995, 15);
    const closed = compiled(['CDF', ['NormalDistribution', 0, 1], 2]);
    expect((closed.run as unknown as () => number)()).toBeCloseTo(
      0.9772498680518208,
      15
    );
    const json = [
      'PDF',
      ['ExponentialDistribution', ['Add', 'a', 1]],
      ['Multiply', 2, ['Sin', 't']],
    ];
    expect(
      differences(json, grid({ a: [0.5, 2], t: [-1, 0.3, 1.2] }), 1e-13)
    ).toEqual([]);
    // The point at an infinity is the limit.
    expect(
      compiled(['CDF', ['NormalDistribution', 'a', 'b'], 'PositiveInfinity'])
        .code
    ).toBe('1');
  });

  test('a sum of masses', () => {
    const json = [
      'Sum',
      ['PDF', ['GeometricDistribution', 'a'], 'k'],
      ['Limits', 'k', 0, 10],
    ];
    const f = run(json);
    // 1 - (1 - a)^11
    expect(f({ a: 0.25 })).toBeCloseTo(1 - 0.75 ** 11, 14);
  });

  test('a parameter or a point that an enclosing form binds', () => {
    // The closed form is taken at compile time and reads the index of a
    // sum, the parameter of a function and the local of a block where the
    // application does.
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    engine.declare('a', 'real');
    engine.declare('L', 'list<real>');
    const f = (json: unknown) =>
      compile(engine.box(json as never), { fallback: false })
        .run as unknown as (p: object) => unknown;
    const density = (s: number, x: number) =>
      Math.exp(-(x * x) / (2 * s * s)) / (s * Math.sqrt(2 * Math.PI));
    expect(
      f([
        'Sum',
        ['PDF', ['NormalDistribution', 0, 'k'], 'x'],
        ['Limits', 'k', 1, 3],
      ])({ x: 0.5 })
    ).toBeCloseTo(density(1, 0.5) + density(2, 0.5) + density(3, 0.5), 14);
    const each = f([
      'Map',
      ['Function', ['PDF', ['NormalDistribution', 0, 't'], 'x'], 't'],
      'L',
    ])({ x: 0.5, L: [1, 2.5] }) as number[];
    expect(each[0]).toBeCloseTo(density(1, 0.5), 14);
    expect(each[1]).toBeCloseTo(density(2.5, 0.5), 14);
    // The parameter of the function is a real: the mass is 0 off the
    // integers, and the CDF is that of the floor.
    expect(
      f([
        'Map',
        ['Function', ['PDF', ['GeometricDistribution', 'a'], 't'], 't'],
        'L',
      ])({ a: 0.25, L: [0, 1.5, 3, -1] })
    ).toEqual([0.25, 0, 0.10546875, 0]);
    const steps = f([
      'Map',
      ['Function', ['CDF', ['PoissonDistribution', 'a'], 't'], 't'],
      'L',
    ])({ a: 2, L: [0, 1.5, 3, -1] }) as number[];
    // e^-2, 3 e^-2, 19/3 e^-2
    expect(steps[0]).toBeCloseTo(Math.exp(-2), 14);
    expect(steps[1]).toBeCloseTo(3 * Math.exp(-2), 14);
    expect(steps[2]).toBeCloseTo((19 / 3) * Math.exp(-2), 14);
    expect(steps[3]).toBe(0);
    expect(
      f([
        'Block',
        ['Declare', 'u', "'real'", ['Add', 'a', 1]],
        ['PDF', ['NormalDistribution', 0, 'u'], 'x'],
      ])({ x: 0.5, a: 2 })
    ).toBeCloseTo(density(3, 0.5), 14);
  });

  test('a distribution held by a symbol is read from its value', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    engine.declare('d', 'expression');
    engine.assign('d', engine.box(['NormalDistribution', 0, 2]));
    const r = compile(engine.box(['PDF', 'd', 'x']), { fallback: false });
    expect((r.run as unknown as Run)({ x: 1 })).toBeCloseTo(
      0.17603266338214976,
      15
    );
  });

  test('a parameter that is a `vars` name is read where the code runs', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    engine.declare('s', 'real');
    engine.assign('s', 3);
    const json = ['PDF', ['NormalDistribution', 0, 's'], 'x'];
    // The value that the engine holds is a constant of the code.
    const held = compile(engine.box(json), { fallback: false });
    expect(held.code).not.toContain('_.s');
    expect((held.run as unknown as Run)({ x: 0 })).toBeCloseTo(
      0.1329807601338109,
      15
    );
    const read = compile(engine.box(json), {
      fallback: false,
      vars: { s: '_.s' },
    } as never);
    expect(read.code).toContain('_.s');
  });
});

describe('PDF and CDF on the other targets', () => {
  test('GLSL compiles the closed forms of elementary functions and Erfc', () => {
    expect(
      compiled(['PDF', ['NormalDistribution', 'a', 'b'], 'x'], { to: 'glsl' })
        .code
    ).toContain('exp(');
    expect(
      compiled(['CDF', ['NormalDistribution', 'a', 'b'], 'x'], { to: 'glsl' })
        .code
    ).toBe('(0.5 * _gpu_ir_erfc(((1.4142135 * (a - x)) / (2.0 * b))))');
    for (const json of [
      ['PDF', ['UniformDistribution', 'a', 'b'], 'x'],
      ['CDF', ['UniformDistribution', 'a', 'b'], 'x'],
      ['PDF', ['ExponentialDistribution', 'a'], 'x'],
      ['CDF', ['ExponentialDistribution', 'a'], 'x'],
      ['PDF', ['GeometricDistribution', 'a'], 'x'],
      ['CDF', ['GeometricDistribution', 'a'], 'x'],
      ['PDF', ['StudentTDistribution', 'a'], 'x'],
    ])
      expect(declined(json, { to: 'glsl' })).toBeUndefined();
  });

  test('GLSL declines a CDF that is a regularized incomplete function', () => {
    expect(
      declined(['CDF', ['StudentTDistribution', 'a'], 'x'], { to: 'glsl' })
    ).toContain('`BetaRegularized`');
    expect(
      declined(['CDF', ['PoissonDistribution', 'a'], 'k'], { to: 'glsl' })
    ).toContain('`GammaRegularized`');
  });

  test('the interval mode encloses the closed form', () => {
    const r = compiled(['PDF', ['NormalDistribution', 0, 1], 'x'], {
      to: 'interval-js',
    });
    const { value } = (
      r.run as unknown as (p: object) => { value: { lo: number; hi: number } }
    )({ x: { lo: 0.5, hi: 0.5 } });
    expect(value.lo).toBeLessThanOrEqual(0.3520653267642995);
    expect(value.hi).toBeGreaterThanOrEqual(0.3520653267642995);
    expect(value.hi - value.lo).toBeLessThan(1e-12);
  });
});

describe('PDF and CDF that decline', () => {
  const NO_FORM =
    'of a distribution with no closed form that is computed in doubles';

  // The closed form of each multiplies and divides factors that leave the
  // doubles at parameters of a few hundred.
  test.each([
    ['Poisson', ['PoissonDistribution', 'a'], 'k'],
    ['binomial', ['BinomialDistribution', 'n', 'a'], 'k'],
    ['negative binomial', ['NegativeBinomialDistribution', 'n', 'a'], 'k'],
    ['chi-square', ['ChiSquareDistribution', 'a'], 'x'],
    ['gamma', ['GammaDistribution', 'a', 'b'], 'x'],
    ['beta', ['BetaDistribution', 'a', 'b'], 'x'],
    ['F', ['FRatioDistribution', 'a', 'b'], 'x'],
  ])('the PDF of a %s distribution', (_, dist, point) => {
    expect(declined(['PDF', dist, point])).toContain(`a \`PDF\` ${NO_FORM}`);
  });

  test('a hypergeometric distribution', () => {
    const dist = ['HypergeometricDistribution', 5, 10, 20];
    expect(declined(['PDF', dist, 'k'])).toContain(`a \`PDF\` ${NO_FORM}`);
    expect(declined(['CDF', dist, 'k'])).toContain(`a \`CDF\` ${NO_FORM}`);
  });

  test('a distribution that is not the operand of PDF or CDF', () => {
    expect(declined(['NormalDistribution', 'a', 'b'])).toContain(
      'the operator `NormalDistribution` is not supported by the compiler'
    );
  });

  test('a point that is a draw', () => {
    expect(
      declined(['PDF', ['NormalDistribution', 0, 1], ['Random']])
    ).toContain('a `PDF` of a draw');
    expect(
      declined(['PDF', ['NormalDistribution', 0, 1], ['Random']])
    ).not.toContain('angular unit');
  });

  test('an angular unit other than radians', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    engine.angularUnit = 'deg';
    expect(() =>
      compile(engine.box(['PDF', ['NormalDistribution', 0, 1], 'x']), {
        fallback: false,
      })
    ).toThrow('a `PDF` under an angular unit other than radians');
  });

  test('a literal parameter outside the domain is an error of the canonical form', () => {
    expect(declined(['PDF', ['NormalDistribution', 0, -1], 'x'])).toContain(
      'the static type error'
    );
  });
});
