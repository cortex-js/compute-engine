/**
 * The `PDF` of the Poisson, binomial, negative binomial, chi-square, gamma,
 * beta and F distributions on `interval-js`: a call of the enclosure of its
 * double kernel (`interval/densities.ts`). For every point of the box where
 * the interpreter has a value, the result holds that value: the
 * interpreter at the default precision (the closed form, in bignums) and at
 * machine precision (the double kernel).
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compile';
import { IntervalArithmetic as IA } from '../../../../src/compute-engine/interval/index';

const ce = new ComputeEngine();
const machine = new ComputeEngine();
machine.precision = 'machine';
for (const engine of [ce, machine]) {
  for (const v of ['x', 'a', 'b']) engine.declare(v, 'real');
  engine.declare('n', 'integer');
}

type Json = unknown;
type Box = { lo: number; hi: number };
type Inputs = Record<string, number | Box>;
type Result = {
  kind: string;
  value?: Box;
  at?: number;
  domainClipped?: string;
};

const NIGHTLY = process.env.CE_NIGHTLY === '1';

/** The double `v` as an exact rational: a decimal is not the double that
 *  compiled code reads. */
function exact(engine: ComputeEngine, v: number) {
  if (!Number.isFinite(v) || Number.isInteger(v)) return engine.number(v);
  let k = 0;
  while (!Number.isInteger(v * 2 ** k)) k++;
  return engine.number([BigInt(v * 2 ** k), 2n ** BigInt(k)] as never);
}

/** The interpreter's value of `json` at `p`, `undefined` where it has none
 *  (a parameter outside the domain). */
function interpret(
  engine: ComputeEngine,
  json: Json,
  p: Record<string, number>
): number | undefined {
  const subs = Object.fromEntries(
    Object.entries(p).map(([k, v]) => [k, exact(engine, v)])
  );
  const v = engine
    .box(json as never)
    .subs(subs)
    .N().re;
  return Number.isNaN(v) ? undefined : v;
}

function run(json: Json): (inputs: Inputs) => Result {
  const r = compile(ce.box(json as never), {
    to: 'interval-js',
    fallback: false,
  } as never);
  return r.run as unknown as (inputs: Inputs) => Result;
}

const asBox = (v: number | Box): Box =>
  typeof v === 'number' ? { lo: v, hi: v } : v;

/** Points of `b`: its ends, points inside, and the integers next to them
 *  when `integers` (the only values of `n`, the masses' values off 0). */
function samples(b: Box, integers: boolean, onlyIntegers: boolean): number[] {
  const { lo, hi } = b;
  const inside = [0.31, 0.5, 0.77].map((t) =>
    Math.min(hi, Math.max(lo, lo + (hi - lo) * t))
  );
  let vs = [lo, hi, ...inside];
  if (integers && Number.isFinite(lo) && Number.isFinite(hi)) {
    const ks = [Math.ceil(lo), Math.ceil(lo) + 1, Math.floor(hi)];
    ks.push(Math.round((lo + hi) / 2));
    vs = onlyIntegers ? ks : [...vs, ...ks];
  }
  return [...new Set(vs.filter((v) => v >= lo && v <= hi))];
}

/** The points of the box `inputs` (every combination of the samples of each
 *  name) where the result does not hold the interpreter's value. */
function misses(
  json: Json,
  inputs: Inputs,
  discrete: boolean,
  everyPoint: boolean
): string[] {
  const r = run(json)(inputs);
  const values = Object.entries(inputs).map(
    ([name, v]) =>
      [name, samples(asBox(v), discrete || name === 'n', name === 'n')] as const
  );
  let points: Record<string, number>[] = [{}];
  for (const [name, vs] of values)
    points = points.flatMap((p) => vs.map((v) => ({ ...p, [name]: v })));
  if (!everyPoint) points = points.filter((_, i) => i % 7 === 0);
  const out: string[] = [];
  for (const p of points)
    for (const engine of [ce, machine]) {
      const v = interpret(engine, json, p);
      if (v === undefined) continue;
      // A pole (`singular` with no value) or `entire` bounds nothing.
      if (r.kind === 'entire' || (r.kind === 'singular' && !r.value)) continue;
      const b = r.value;
      if (r.kind === 'empty' || !b || !(b.lo <= v && v <= b.hi))
        out.push(
          `${JSON.stringify(inputs)} at ${JSON.stringify(p)}: ${v} not in ${JSON.stringify(r)}`
        );
    }
  return out;
}

/** A box of width `w` centered at `c`. */
const around = (c: number, w: number): Box => ({
  lo: c - w / 2,
  hi: c + w / 2,
});
/** A box of relative width `w` around `c`. */
const near = (c: number, w: number): Box => around(c, c * w);

type Family = {
  name: string;
  json: Json;
  discrete: boolean;
  /** Point parameters, with a mode and a spread of the point. */
  settings: {
    p: Record<string, number>;
    mode: number;
    spread: number;
  }[];
  /** The ends of the support. */
  ends: number[];
};

// prettier-ignore
const FAMILIES: Family[] = [
  { name: 'Poisson', json: ['PDF', ['PoissonDistribution', 'a'], 'x'], discrete: true, ends: [0],
    settings: [
      { p: { a: 0.7 }, mode: 0, spread: 1 },
      { p: { a: 3 }, mode: 3, spread: 1.7 },
      { p: { a: 1000 }, mode: 1000, spread: 32 },
    ] },
  { name: 'binomial', json: ['PDF', ['BinomialDistribution', 'n', 'a'], 'x'], discrete: true, ends: [0],
    settings: [
      { p: { n: 10, a: 0.3 }, mode: 3, spread: 1.5 },
      { p: { n: 12, a: 0.95 }, mode: 12, spread: 0.75 },
      { p: { n: 2000, a: 0.5 }, mode: 1000, spread: 22 },
    ] },
  { name: 'negative binomial', json: ['PDF', ['NegativeBinomialDistribution', 'a', 'b'], 'x'], discrete: true, ends: [0],
    settings: [
      { p: { a: 0.5, b: 0.3 }, mode: 0, spread: 3 },
      { p: { a: 5, b: 0.3 }, mode: 9, spread: 6 },
      { p: { a: 600, b: 0.5 }, mode: 599, spread: 35 },
    ] },
  { name: 'chi-square', json: ['PDF', ['ChiSquareDistribution', 'a'], 'x'], discrete: false, ends: [0],
    settings: [
      { p: { a: 1.5 }, mode: 0.2, spread: 1.7 },
      { p: { a: 2 }, mode: 0.5, spread: 2 },
      { p: { a: 7 }, mode: 5, spread: 3.7 },
      { p: { a: 400 }, mode: 398, spread: 28 },
    ] },
  { name: 'gamma', json: ['PDF', ['GammaDistribution', 'a', 'b'], 'x'], discrete: false, ends: [0],
    settings: [
      { p: { a: 0.5, b: 2 }, mode: 0.3, spread: 1.4 },
      { p: { a: 1, b: 2.5 }, mode: 0.5, spread: 2.5 },
      { p: { a: 2.5, b: 0.5 }, mode: 0.75, spread: 0.8 },
      { p: { a: 200, b: 1 }, mode: 199, spread: 14 },
    ] },
  { name: 'beta', json: ['PDF', ['BetaDistribution', 'a', 'b'], 'x'], discrete: false, ends: [0, 1],
    settings: [
      { p: { a: 0.5, b: 0.5 }, mode: 0.5, spread: 0.35 },
      { p: { a: 0.5, b: 3 }, mode: 0.1, spread: 0.15 },
      { p: { a: 1, b: 3 }, mode: 0.1, spread: 0.2 },
      { p: { a: 2, b: 5 }, mode: 0.2, spread: 0.16 },
      { p: { a: 600, b: 600 }, mode: 0.5, spread: 0.014 },
    ] },
  { name: 'F', json: ['PDF', ['FRatioDistribution', 'a', 'b'], 'x'], discrete: false, ends: [0],
    settings: [
      { p: { a: 1, b: 7 }, mode: 0.3, spread: 1 },
      { p: { a: 2, b: 30 }, mode: 0.3, spread: 1 },
      { p: { a: 5, b: 20 }, mode: 0.55, spread: 0.7 },
      { p: { a: 2000, b: 2000 }, mode: 1, spread: 0.045 },
    ] },
];

/** The boxes of a setting: of the point (a point, widths 1e-3 and 1e-1 at
 *  the mode and in a tail, wide, across the mode, across an end of the
 *  support), of one parameter (relative widths 1e-3 and 1e-1, the point at
 *  the mode and in a tail), and of the point and a parameter. */
function boxes(f: Family, s: Family['settings'][number]): Inputs[] {
  const tail = s.mode + 3 * s.spread;
  const pointAt = (t: number) =>
    f.discrete ? Math.round(t) : f.ends.includes(1) ? Math.min(t, 0.999) : t;
  const xs: (number | Box)[] = [
    pointAt(s.mode),
    pointAt(tail),
    ...[1e-3, 1e-1].flatMap((w) => [
      around(pointAt(s.mode), w),
      around(pointAt(tail), w),
    ]),
    { lo: f.ends[0] - 1, hi: s.mode + 6 * s.spread },
    { lo: s.mode - s.spread, hi: s.mode + s.spread },
    ...f.ends.map((e) => around(e, Math.min(1, s.spread))),
  ];
  const out: Inputs[] = xs.map((x) => ({ ...s.p, x }));
  for (const name of Object.keys(s.p)) {
    if (name === 'n') {
      // A box of trials: the integers of the box.
      out.push({
        ...s.p,
        n: { lo: s.p.n - 2, hi: s.p.n + 2 },
        x: pointAt(s.mode),
      });
      continue;
    }
    for (const w of [1e-3, 1e-1])
      for (const x of [pointAt(s.mode), pointAt(tail)])
        out.push({ ...s.p, [name]: near(s.p[name], w), x });
    out.push({
      ...s.p,
      [name]: near(s.p[name], 1e-2),
      x: around(pointAt(s.mode), 0.5),
    });
  }
  // Every parameter a box (not the trials), the point a point and a box.
  const all = Object.fromEntries(
    Object.entries(s.p).map(([k, v]) => [k, k === 'n' ? v : near(v, 1e-2)])
  );
  out.push(
    { ...all, x: pointAt(s.mode) },
    { ...all, x: around(pointAt(s.mode), 0.1) }
  );
  return out;
}

describe('the PDF of a distribution with a double kernel holds the interpreter values', () => {
  // The whole grid in the nightly tier, and one point in 7 otherwise.
  for (const f of FAMILIES)
    test(f.name, () => {
      const out: string[] = [];
      for (const s of f.settings)
        for (const inputs of boxes(f, s))
          out.push(...misses(f.json, inputs, f.discrete, NIGHTLY));
      expect(out).toEqual([]);
    });
});

describe('the PDF on interval-js', () => {
  const poisson = run(['PDF', ['PoissonDistribution', 'a'], 'x']);
  const gamma = run(['PDF', ['GammaDistribution', 'a', 'b'], 'x']);
  const beta = run(['PDF', ['BetaDistribution', 'a', 'b'], 'x']);
  const binomial = run(['PDF', ['BinomialDistribution', 'n', 'a'], 'x']);

  test('a point gives the value within 1e-10', () => {
    for (const [r, want] of [
      [poisson({ a: 1000, x: 1000 }), 0.012614611348721499718],
      [binomial({ n: 2000, a: 0.5, x: 1000 }), 0.01783901114585432073],
      [gamma({ a: 200, b: 1, x: 200 }), 0.028197727685920821799],
      [beta({ a: 600, b: 600, x: 0.5 }), 27.633774322323219161],
    ] as const) {
      expect(r.kind).toBe('interval');
      expect(r.value!.lo).toBeLessThanOrEqual(want);
      expect(r.value!.hi).toBeGreaterThanOrEqual(want);
      expect((r.value!.hi - r.value!.lo) / want).toBeLessThan(1e-10);
    }
  });

  test('a mass over a box with other points than integers is a jump', () => {
    // The masses at 2 and 3, and 0.
    const r = poisson({ a: 3, x: { lo: 1.5, hi: 3.5 } });
    expect(r).toMatchObject({ kind: 'singular', at: 2 });
    expect(r.value!.lo).toBe(0);
    expect(r.value!.hi).toBeGreaterThanOrEqual(0.22404180765538775);
    expect(r.value!.hi).toBeLessThan(0.2241);
    // No integer: 0.
    expect(poisson({ a: 3, x: { lo: 1.2, hi: 1.8 } })).toEqual({
      kind: 'interval',
      value: { lo: 0, hi: 0 },
    });
    // An integer above the number of trials: 0.
    expect(binomial({ n: 5, a: 0.3, x: 7 })).toEqual({
      kind: 'interval',
      value: { lo: 0, hi: 0 },
    });
  });

  test('a pole next to an end of the support', () => {
    expect(gamma({ a: 0.5, b: 1, x: { lo: -1, hi: 1 } })).toEqual({
      kind: 'singular',
      at: 0,
    });
    expect(beta({ a: 2, b: 0.5, x: { lo: 0.5, hi: 1 } })).toEqual({
      kind: 'singular',
      at: 1,
    });
    // A shape of 1: a jump from 0 to 1/θ.
    const r = gamma({ a: 1, b: 2, x: { lo: -1, hi: 1 } });
    expect(r).toMatchObject({ kind: 'singular', at: 0, continuity: 'left' });
    expect(r.value!.lo).toBe(0);
    expect(r.value!.hi).toBeGreaterThanOrEqual(0.5);
  });

  test('a parameter outside the domain', () => {
    // No value over the box: `empty`; over part of it: `partial`.
    expect(poisson({ a: { lo: -2, hi: -1 }, x: 1 })).toEqual({ kind: 'empty' });
    expect(binomial({ n: 5, a: { lo: 1.5, hi: 2 }, x: 1 })).toEqual({
      kind: 'empty',
    });
    const r = poisson({ a: { lo: -1, hi: 3 }, x: 2 });
    expect(r).toMatchObject({ kind: 'partial', domainClipped: 'both' });
    // The largest value, at a = 2.
    expect(r.value!.hi).toBeGreaterThanOrEqual(0.2706705664732254);
    expect(r.value!.lo).toBe(0);
  });

  test('the kernels of the interval library', () => {
    // An absent operand gives an absent value; `empty` propagates.
    expect(
      IA.poissonMass({ lo: NaN, hi: NaN }, { lo: 3, hi: 3 })
    ).toMatchObject({
      value: { lo: NaN, hi: NaN },
    });
    expect(
      IA.gammaDensity({ kind: 'empty' }, { lo: 1, hi: 1 }, { lo: 1, hi: 1 })
    ).toEqual({
      kind: 'empty',
    });
    // The U-shaped beta density: its smallest value at the antimode 1/2.
    const r = IA.betaDensity(
      { lo: 0.2, hi: 0.9 },
      { lo: 0.5, hi: 0.5 },
      { lo: 0.5, hi: 0.5 }
    );
    expect(r.kind).toBe('interval');
    const v = (r as { value: Box }).value;
    expect(v.lo).toBeLessThanOrEqual(2 / Math.PI);
    expect(v.lo).toBeGreaterThan(0.6366);
  });

  test('a jump or a pole keeps its mark when a parameter is a box', () => {
    const at = (v: number): Box => ({ lo: v, hi: v });
    // A gamma density of shape 1 steps from 0 to 1/θ at 0 for every scale
    // of the box, and a shape box that holds 1 holds such a density.
    for (const [a, t] of [
      [at(1), { lo: 1, hi: 2 }],
      [{ lo: 1, hi: 2 }, at(1)],
      [
        { lo: 1, hi: 2 },
        { lo: 1, hi: 2 },
      ],
    ]) {
      const r = IA.gammaDensity({ lo: -1, hi: 1 }, a, t);
      expect(r).toMatchObject({ kind: 'singular', at: 0, continuity: 'left' });
      expect((r as { value: Box }).value.lo).toBe(0);
      expect((r as { value: Box }).value.hi).toBeGreaterThanOrEqual(1);
    }
    // A shape box above 1 has no jump.
    expect(
      IA.gammaDensity({ lo: -1, hi: 1 }, { lo: 1.5, hi: 2 }, at(1)).kind
    ).toBe('interval');
    // A box of the count of a binomial mass is clipped to its integers:
    // the jump of the mass in the point keeps its mark.
    expect(
      IA.binomialMass({ lo: 1.5, hi: 2.5 }, { lo: 4, hi: 6 }, at(0.5))
    ).toMatchObject({ kind: 'singular', at: 2 });
    // A box of the mean partly below 0 and a point: `partial`.
    expect(IA.poissonMass(at(2), { lo: -1, hi: 3 }).kind).toBe('partial');
  });

  test('a box of integers above 2^53 with a parameter box has a result', () => {
    // The integers above 2^53 are not all doubles: no loop over them.
    const k = { lo: 2 ** 53, hi: 2 ** 53 + 2 };
    const r = IA.poissonMass(k, k);
    expect(r.kind).toBe('singular');
    const v = (r as { value: Box }).value;
    expect(v.lo).toBe(0);
    // The largest mass, at the mean: 1/√(2π 2^53).
    expect(v.hi).toBeGreaterThanOrEqual(4.2e-9);
    expect(v.hi).toBeLessThanOrEqual(1);
  });

  test('an unbounded box of the point and a parameter box has a bound', () => {
    // The error of a kernel grows with the parameters, not with the point.
    // The bound is the one of the logarithm in intervals, `e^354`: wide,
    // and finite.
    const r = IA.gammaDensity(
      { lo: 1, hi: Infinity },
      { lo: 1, hi: 1.5 },
      { lo: 1, hi: 1 }
    );
    const v = (r as { value: Box }).value;
    expect(v.lo).toBe(0);
    // The largest value: 1/e, at a shape of 1 and a point of 1.
    expect(v.hi).toBeGreaterThanOrEqual(Math.exp(-1));
    expect(Number.isFinite(v.hi)).toBe(true);
  });

  // References: mpmath at 90 digits, at these doubles. The error of the
  // double kernel there is up to 1.8e7 ulps: the rounding of the centre of
  // the deviance, which grows with the parameters.
  test.each([
    [
      'binomialMass',
      [10000021166010, 33333333333333, 0.3],
      1.9096046999275566e-21,
    ],
    [
      'negativeBinomialMass',
      [30333383610344, 13000000000000, 0.3],
      1.4785432631800774e-13,
    ],
    [
      'gammaDensity',
      [100000252.98221283, 10000000000000, 1e-5],
      1.5977505816188328e-16,
    ],
    [
      'betaDensity',
      [0.500000894427191, 10000000000000, 10000000000000],
      4.518888640184069e-8,
    ],
    [
      'fRatioDensity',
      [1.0000023904572473, 10000000000000, 70000000000000],
      3.1097582986794737,
    ],
  ] as const)(
    'at parameters of 1e13, %s holds the exact value',
    (name, operands, reference) => {
      const kernel = IA[name] as (...boxes: Box[]) => { value: Box };
      const { value } = kernel(...operands.map((v) => ({ lo: v, hi: v })));
      expect(value.lo).toBeLessThanOrEqual(reference);
      expect(value.hi).toBeGreaterThanOrEqual(reference);
      // And is narrow: within 1e-6 of it.
      expect(value.hi - value.lo).toBeLessThan(1e-6 * reference);
    }
  );
});
