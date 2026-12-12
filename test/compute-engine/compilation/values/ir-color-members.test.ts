/**
 * The members of a compiled colour and its alpha (CE-1952 stage 2, item C;
 * `src/compute-engine/compilation/ir/lower-colors.ts`).
 *
 * - JavaScript: `Field` of each name, `ColorMatches`, `Equal`, `NotEqual`
 *   and `ColorUpdate` of colours of each of the five spaces, with and with
 *   no alpha, against the interpreter (`colorFieldValue()`, `colorsMatch()`,
 *   `colorUpdate()` of `library/colors.ts`).
 * - The alpha: each colour operator of operands with an alpha gives the
 *   alpha of the interpreter's value; the `alpha` of the result object is
 *   `undefined` where the interpreter's head reads as opaque
 *   (`normalizeAlpha()`).
 * - The emitted JavaScript of the members makes no colour object.
 * - The compiled rows of the witness table of `issues/CE-1952.md`.
 * - GLSL: the members within single precision of the JavaScript value (in
 *   WebGL2, through `scripts/glsl-check/glsl-driver.ts`; skipped without
 *   the browser).
 */

import { existsSync } from 'node:fs';
import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';
import { GlslDriver } from '../../../../scripts/glsl-check/glsl-driver';
import {
  isFunction,
  isString,
  isSymbol,
} from '../../../../src/compute-engine/boxed-expression/type-guards';
import { normalizeAlpha } from '../../../../src/compute-engine/numerics/color-conversion';

type Json = unknown;
type Color = {
  space: string;
  c0: number;
  c1: number;
  c2: number;
  alpha: number | undefined;
};
type Value = number | string | boolean | number[] | Color;

const ce = new ComputeEngine();
for (const n of ['a', 'b', 'c', 'w', 'p', 'q', 'r', 's', 'x', 'y'])
  ce.declare(n, 'real');
ce.declare('d', 'dictionary');

const IR = { profile: 'ir', fallback: false } as const;
const js = (json: Json) => compile(ce.box(json as never), IR);
const glsl = (json: Json) =>
  compile(ce.box(json as never), { ...IR, to: 'glsl' });

/** The diagnostic of a compilation that throws, or `undefined`. */
function failure(f: () => unknown): { message: string } | undefined {
  try {
    f();
  } catch (x) {
    return (x as { diagnostic?: { message: string } }).diagnostic;
  }
  return undefined;
}

const HEADS: Record<string, string> = {
  rgb: 'Rgb',
  hsl: 'Hsl',
  hsv: 'Hsv',
  oklab: 'Oklab',
  oklch: 'Oklch',
};

/** Colours of each space: in the gamut, outside it (or with channels out of
 *  their range), grey, black, white. */
const FINITE: [string, [number, number, number]][] = [
  ['rgb', [0.2, 0.4, 0.6]],
  ['rgb', [1.2, -0.1, 0.5]],
  ['rgb', [0.5, 0.5, 0.5]],
  ['rgb', [0, 0, 0]],
  ['rgb', [1, 1, 1]],
  ['hsl', [210, 0.5, 0.4]],
  ['hsl', [370, 1.5, 0.5]],
  ['hsl', [0, 0, 0.5]],
  ['hsl', [0, 0, 0]],
  ['hsl', [0, 0, 1]],
  ['hsv', [30, 0.8, 0.9]],
  ['hsv', [-30, 1.2, 0.5]],
  ['hsv', [120, 0, 0.5]],
  ['hsv', [0, 0, 0]],
  ['hsv', [0, 0, 1]],
  ['oklab', [0.6, 0.1, -0.05]],
  ['oklab', [0.7, 0.3, 0.2]],
  ['oklab', [0.5, 0, 0]],
  ['oklab', [0, 0, 0]],
  ['oklab', [1, 0, 0]],
  ['oklch', [0.7, 0.1, 30]],
  ['oklch', [0.7, 0.4, 30]],
  ['oklch', [0.5, 0, 0]],
  ['oklch', [0, 0, 0]],
  ['oklch', [1, 0, 0]],
  // A hue outside [0, 360).
  ['oklch', [0.6, 0.1, 400]],
  ['oklch', [0.6, 0.1, -30]],
];

/** Channels that make no colour (a `NaN`, an infinite channel that is not
 *  clamped), and an infinite saturation, which is clamped. */
const NONFINITE: [string, [number, number, number]][] = [
  ['rgb', [NaN, 0.5, 0.2]],
  ['rgb', [Infinity, 0.5, 0.2]],
  ['hsl', [NaN, 0.5, 0.5]],
  ['hsv', [30, Infinity, 0.5]],
  ['oklab', [0.5, Infinity, 0]],
  ['oklab', [NaN, 0.1, 0]],
  ['oklch', [0.5, 0.1, NaN]],
  ['oklch', [NaN, 0.1, 30]],
];

/** The alphas: none, and the values of the fourth operand. */
const ALPHAS = [undefined, 0.5, 0, 1, 1 - 1e-12, NaN];

/** The colour of `space` of the inputs `a`, `b`, `c` and, with `alpha`, of
 *  the alpha `w`. */
const color = (space: string, alpha: boolean): Json =>
  alpha ? [HEADS[space], 'a', 'b', 'c', 'w'] : [HEADS[space], 'a', 'b', 'c'];

/** The value of `json` in the interpreter at `point`: a number, a string, a
 *  boolean, the elements of a tuple, or a colour (its space, its channels
 *  and its alpha as `normalizeAlpha()` reads the head). */
function interpreted(json: Json, point: Record<string, number>): Value {
  const v = ce
    .box(json as never)
    .subs(point as never)
    .evaluate();
  if (isString(v)) return v.string;
  if (isSymbol(v, 'True')) return true;
  if (isSymbol(v, 'False')) return false;
  if (isFunction(v, 'Tuple')) return v.ops.map((x) => x.re);
  if (isFunction(v) && Object.values(HEADS).includes(v.operator))
    return {
      space: v.operator.toLowerCase(),
      c0: v.ops[0].re,
      c1: v.ops[1].re,
      c2: v.ops[2].re,
      alpha: normalizeAlpha(v.ops[3]?.re),
    };
  if (isFunction(v)) throw new Error(`${JSON.stringify(json)}: ${v}`);
  return v.re;
}

/** `x` and `y` are equal (0 and -0, two NaN), or within `tolerance`. */
const same = (x: number, y: number, tolerance: number) =>
  x === y ||
  (Number.isNaN(x) && Number.isNaN(y)) ||
  Math.abs(x - y) <= tolerance * Math.max(1, Math.abs(y));

/** The differences of the compiled `got` and the interpreter's `want`. */
function compare(got: unknown, want: Value, tolerance: number): string[] {
  if (typeof want === 'string' || typeof want === 'boolean')
    return got === want ? [] : [`${JSON.stringify(got)} vs ${want}`];
  if (typeof want === 'number')
    return typeof got === 'number' && same(got, want, tolerance)
      ? []
      : [`${got} vs ${want}`];
  if (Array.isArray(want)) {
    const g = got as number[];
    if (!Array.isArray(g) || g.length !== want.length)
      return [`${JSON.stringify(g)} vs ${want}`];
    return g.flatMap((x, k) =>
      same(x, want[k], tolerance) ? [] : [`${k}: ${x} vs ${want[k]}`]
    );
  }
  const c = got as Color;
  if (c?.space !== want.space) return [`space ${c?.space} vs ${want.space}`];
  const out: string[] = [];
  if (c.alpha !== want.alpha) out.push(`alpha ${c.alpha} vs ${want.alpha}`);
  (['c0', 'c1', 'c2'] as const).forEach((k) => {
    if (!same(c[k], want[k], tolerance)) out.push(`${k}: ${c[k]} vs ${want[k]}`);
  });
  return out;
}

/** The points of each colour of `corpus` of `space`, with each alpha of
 *  `alphas` (`undefined`: the colour of three operands). */
function points(
  corpus: [string, [number, number, number]][],
  space: string,
  alphas: (number | undefined)[]
): [boolean, Record<string, number>][] {
  return corpus
    .filter(([s]) => s === space)
    .flatMap(([, [a, b, c]]) =>
      alphas.map((w): [boolean, Record<string, number>] =>
        w === undefined ? [false, { a, b, c }] : [true, { a, b, c, w }]
      )
    );
}

const FIELDS = ['r', 'g', 'b', 'l', 'c', 'h', 'alpha'];

describe('CE-1952 item C: the fields of a colour, on JavaScript', () => {
  test.each(FIELDS)('the field %s of a colour of each space, to the bit', (name) => {
    const failures: string[] = [];
    for (const space of Object.keys(HEADS))
      for (const alpha of [false, true]) {
        const json = ['Field', color(space, alpha), { str: name }];
        const f = js(json);
        for (const [a, point] of points([...FINITE, ...NONFINITE], space, ALPHAS)) {
          if (a !== alpha) continue;
          failures.push(
            ...compare(f.run!(point as never), interpreted(json, point), 0).map(
              (m) => `${name} of ${space}${JSON.stringify(point)}: ${m}`
            )
          );
        }
      }
    expect(failures).toEqual([]);
  });

  test('the field hex is the string of the interpreter', () => {
    const failures: string[] = [];
    for (const space of Object.keys(HEADS))
      for (const alpha of [false, true]) {
        const json = ['Field', color(space, alpha), { str: 'hex' }];
        const f = js(json);
        for (const [a, point] of points(FINITE, space, ALPHAS)) {
          if (a !== alpha) continue;
          failures.push(
            ...compare(f.run!(point as never), interpreted(json, point), 0).map(
              (m) => `hex of ${space}${JSON.stringify(point)}: ${m}`
            )
          );
        }
      }
    expect(failures).toEqual([]);
  });

  test('a field of a colour of two spaces is the field of its colour in OKLCh', () => {
    const mixed = ['If', ['Greater', 'x', 0], ['Rgb', 'a', 'b', 'c'], ['Oklch', 0.6, 0.1, 400]];
    for (const name of ['r', 'l', 'h', 'alpha'])
      for (const x of [1, -1]) {
        const json = ['Field', mixed, { str: name }];
        const p = { x, a: 0.2, b: 0.4, c: 0.6 };
        expect(compare(js(json).run!(p as never), interpreted(json, p), 1e-12)).toEqual([]);
      }
    // The field hex formats the colour in its space: of two spaces, it
    // declines, as ColorToString does.
    for (const f of [js, glsl])
      expect(failure(() => f(['Field', mixed, { str: 'hex' }]))?.message).toMatch(
        /several spaces at run time/
      );
  });

  test('a field of a colour that reads a complex channel as written declines', () => {
    // With a negative input the interpreter rejects the channel before
    // either field access. Compare compiled values on the real domain.
    const options = { ...IR, mode: 'complex', inputs: { x: 'real' } } as never;
    const channel = ['Field', ['Rgb', ['Sqrt', 'x'], 0, 0], { str: 'r' }];
    expect(failure(() => compile(ce.box(channel as never), options))?.message).toMatch(
      /complex channel/
    );
    const converted = ['Field', ['Rgb', ['Sqrt', 'x'], 0, 0], { str: 'l' }];
    const r = compile(ce.box(converted as never), options);
    for (const x of [0.25, 4])
      expect(r.run!({ x } as never)).toBe(interpreted(converted, { x }));
    expect(ce.box(converted as never).subs({ x: -4 }).evaluate().toString())
      .toContain('incompatible-type');
  });

  // The same refusal where the real part is not the part itself, or where
  // the constructor is not in sight: a channel of `Rgb255` (the real part
  // divided by 255), the hue of an `Oklch` colour, and a colour of an `If`.
  test.each([
    ['a channel of Rgb255', ['Field', ['Rgb255', ['Sqrt', 'x'], 0, 0], { str: 'r' }]],
    ['the hue of an Oklch colour', ['Field', ['Oklch', 0.5, 0.1, ['Sqrt', 'x']], { str: 'h' }]],
    [
      'a colour of an If',
      ['Field', ['If', ['Greater', 'x', 0], ['Rgb', ['Sqrt', 'x'], 0, 0], ['Rgb', 0, 0, 0]], { str: 'r' }],
    ],
  ] as const)('%s of a complex operand declines', (_, json) => {
    const options = { ...IR, mode: 'complex', inputs: { x: 'real' } } as never;
    expect(failure(() => compile(ce.box(json as never), options))?.message).toMatch(
      /complex channel/
    );
  });

  test('outside the complex mode, a field of a colour of an If is its channel', () => {
    const json = ['Field', ['If', ['Greater', 'x', 0], ['Rgb', 'a', 0, 0], ['Rgb', 0, 'b', 0]], { str: 'r' }];
    const r = js(json);
    for (const p of [
      { x: 1, a: 0.3, b: 0.6 },
      { x: -1, a: 0.3, b: 0.6 },
    ])
      expect(r.run!(p as never)).toBe(interpreted(json, p));
  });
});

/** The pairs of colours of `Equal`: an sRGB colour and a colour of each
 *  space, at points where they are the same colour, differ in one channel,
 *  differ in the alpha only, and where a channel is NaN. */
const PAIR_BASES: [number, number, number][] = [
  [0.2, 0.4, 0.6],
  [0.9, 0.1, 0.3],
  [0.5, 0.5, 0.5],
];

/** The channels of the sRGB colour `rgb` in `space`, as the interpreter
 *  converts it. */
function channelsIn(rgb: [number, number, number], space: string): number[] {
  const v = ce
    .box(['ColorToColorspace', ['Rgb', ...rgb], { str: space }] as never)
    .evaluate();
  return (v as unknown as { ops: { re: number }[] }).ops.map((x) => x.re);
}

describe('CE-1952 item C: ColorMatches, Equal and NotEqual, on JavaScript', () => {
  const programs = (space: string): [string, Json][] => [
    ['Equal', ['Equal', ['Rgb', 'a', 'b', 'c', 'w'], [HEADS[space], 'p', 'q', 'r', 's']]],
    ['NotEqual', ['NotEqual', ['Rgb', 'a', 'b', 'c', 'w'], [HEADS[space], 'p', 'q', 'r', 's']]],
    ['ColorMatches', ['ColorMatches', ['Rgb', 'a', 'b', 'c', 'w'], [HEADS[space], 'p', 'q', 'r', 's'], 0.005]],
    ['Equal with no alpha', ['Equal', ['Rgb', 'a', 'b', 'c'], [HEADS[space], 'p', 'q', 'r']]],
  ];

  test.each(Object.keys(HEADS))('of an sRGB colour and a colour of %s', (space) => {
    const failures: string[] = [];
    const verdicts = new Set<unknown>();
    for (const [label, json] of programs(space)) {
      const f = js(json);
      for (const rgb of PAIR_BASES)
        for (const w of [1, 0.5]) {
          const [p, q, r] = channelsIn(rgb, space);
          const [a, b, c] = rgb;
          for (const point of [
            { a, b, c, w, p, q, r, s: w },
            // One channel.
            { a: a + 0.01, b, c, w, p, q, r, s: w },
            // The alpha only.
            { a, b, c, w, p, q, r, s: w - 0.1 },
            // A NaN channel.
            { a, b, c, w, p: NaN, q, r, s: w },
            { a: NaN, b, c, w, p, q, r, s: w },
          ]) {
            const got = f.run!(point as never);
            verdicts.add(got);
            failures.push(
              ...compare(got, interpreted(json, point), 0).map(
                (m) => `${label} ${space} at ${JSON.stringify(point)}: ${m}`
              )
            );
          }
        }
    }
    expect(failures).toEqual([]);
    expect([...verdicts].sort()).toEqual([false, true]);
  });

  test('a colour is equal to itself with an alpha that reads as opaque, and a NaN colour to none', () => {
    const json = ['Equal', ['Rgb', 'a', 'b', 'c', 'w'], ['Rgb', 'a', 'b', 'c']];
    const f = js(json);
    for (const w of [1, 1 - 1e-7, 0.5, NaN])
      for (const a of [0.3, NaN]) {
        const p = { a, b: 0.2, c: 0.1, w };
        expect(compare(f.run!(p as never), interpreted(json, p), 0)).toEqual([]);
      }
  });
});

/** The dictionaries of `ColorUpdate`, of the inputs `x` and `y`. */
const UPDATES: [string, Json][] = [
  ['{g -> x}', ['Dictionary', ['Tuple', { str: 'g' }, 'x']]],
  ['{r -> x, b -> y}', ['Dictionary', ['Tuple', { str: 'r' }, 'x'], ['Tuple', { str: 'b' }, 'y']]],
  ['{l -> x}', ['Dictionary', ['Tuple', { str: 'l' }, 'x']]],
  ['{h -> x, c -> y}', ['Dictionary', ['Tuple', { str: 'h' }, 'x'], ['Tuple', { str: 'c' }, 'y']]],
  ['{c -> y}', ['Dictionary', ['Tuple', { str: 'c' }, 'y']]],
  ['{alpha -> y}', ['Dictionary', ['Tuple', { str: 'alpha' }, 'y']]],
  ['{l -> x, alpha -> y}', ['Dictionary', ['Tuple', { str: 'l' }, 'x'], ['Tuple', { str: 'alpha' }, 'y']]],
  ['{g -> 0.25, alpha -> 1}', ['Dictionary', ['Tuple', { str: 'g' }, 0.25], ['Tuple', { str: 'alpha' }, 1]]],
];

describe('CE-1952 item C: ColorUpdate, on JavaScript', () => {
  test.each(UPDATES)('ColorUpdate of %s, of a colour of each space', (label, dict) => {
    const failures: string[] = [];
    for (const space of Object.keys(HEADS))
      for (const alpha of [false, true]) {
        const json = ['ColorUpdate', color(space, alpha), dict];
        const f = js(json);
        for (const [a, point] of points(FINITE, space, [undefined, 0.5, NaN])) {
          if (a !== alpha) continue;
          for (const [x, y] of [
            [0.3, 0.7],
            [400, 0.05],
          ]) {
            const p = { ...point, x, y };
            failures.push(
              ...compare(f.run!(p as never), interpreted(json, p), 1e-12).map(
                (m) => `${label} of ${space}${JSON.stringify(p)}: ${m}`
              )
            );
          }
        }
      }
    expect(failures).toEqual([]);
  });

  test('a field of an update reads the channel given', () => {
    const json = ['Field', ['ColorUpdate', ['Hsl', 'a', 'b', 'c'], UPDATES[2][1]], { str: 'l' }];
    expect(js(json).run!({ a: 30, b: 0.5, c: 0.5, x: 0.8 } as never)).toBe(0.8);
  });

  test.each([
    ['keys of two models', ['ColorUpdate', ['Rgb', 'a', 'b', 'c'], ['Dictionary', ['Tuple', { str: 'r' }, 'x'], ['Tuple', { str: 'l' }, 'y']]], /two models/],
    ['a key that is not a channel', ['ColorUpdate', ['Rgb', 'a', 'b', 'c'], ['Dictionary', ['Tuple', { str: 'z' }, 'x']]], /./],
    ['a value that is not a real number', ['ColorUpdate', ['Rgb', 'a', 'b', 'c'], ['Dictionary', ['Tuple', { str: 'r' }, { str: 'one' }]]], /./],
    ['an operand that is not a dictionary literal', ['ColorUpdate', ['Rgb', 'a', 'b', 'c'], 'd'], /./],
    [
      'l of a colour of two spaces, with c and h not replaced',
      ['ColorUpdate', ['If', ['Greater', 'x', 0], ['Rgb', 'a', 'b', 'c'], ['Oklch', 0.6, 0.1, 400]], UPDATES[2][1]],
      /several spaces at run time/,
    ],
  ] as const)('%s declines', (_, json, cause) => {
    for (const f of [js, glsl]) expect(failure(() => f(json))?.message).toMatch(cause);
  });

  test('alpha alone of a colour of two spaces keeps its colour in OKLCh', () => {
    const json = ['ColorUpdate', ['If', ['Greater', 'x', 0], ['Rgb', 'a', 'b', 'c'], ['Oklch', 0.6, 0.1, 30]], UPDATES[5][1]];
    for (const x of [1, -1]) {
      const p = { x, y: 0.5, a: 0.2, b: 0.4, c: 0.6 };
      const got = js(json).run!(p as never) as Color;
      expect(got.space).toBe('oklch');
      expect(compare(got, interpreted(['AsOklch', json], p), 1e-12)).toEqual([]);
    }
  });
});

/** The colour operators, of the colour `C`, and whether the compiled value
 *  is the interpreter's to the bit (the kernels of
 *  `numerics/color-kernels.ts`) or within 1e-12 (a kernel of the runtime). */
const OPERATORS: [string, (c: Json) => Json, boolean][] = [
  ['the constructor', (c) => c, true],
  ['AsRgb', (c) => ['AsRgb', c], true],
  ['AsOklab', (c) => ['AsOklab', c], true],
  ['AsOklch', (c) => ['AsOklch', c], true],
  ['AsHsl', (c) => ['AsHsl', c], false],
  ['AsHsv', (c) => ['AsHsv', c], false],
  ['ColorMix', (c) => ['ColorMix', c, ['Oklch', 0.5, 0.2, 200, 0.3], 0.3], true],
  ['ColorMix of an opaque colour', (c) => ['ColorMix', c, ['Hsv', 300, 0.5, 0.5]], true],
  ['ColorDelta', (c) => ['ColorDelta', c, ['Rgb', 0.1, 0.8, 0.3, 0.5]], true],
  ['ColorContrast', (c) => ['ColorContrast', c, ['Rgb', 1, 1, 1, 0.5]], false],
  ['ContrastingColor', (c) => ['ContrastingColor', c], false],
  ['ContrastingColor of candidates', (c) => ['ContrastingColor', ['Rgb', 0.5, 0.5, 0.5], c, ['Rgb', 0.2, 0, 0.5, 0.25]], false],
  ['GamutMap', (c) => ['GamutMap', c], false],
  ['GamutMap to Display-P3', (c) => ['GamutMap', c, { str: 'display-p3' }], false],
  ...['hex', 'rgb', 'hsl', 'oklch', 'display-p3'].map(
    (f): [string, (c: Json) => Json, boolean] => [
      `ColorToString ${f}`,
      (c) => ['ColorToString', c, { str: f }],
      true,
    ]
  ),
];

describe('CE-1952 item C: the alpha in each operator, on JavaScript', () => {
  test.each(OPERATORS)('%s of a colour with an alpha', (label, op, exact) => {
    const failures: string[] = [];
    for (const space of Object.keys(HEADS)) {
      const json = op(color(space, true));
      const alpha = ['Field', json, { str: 'alpha' }];
      const f = js(json);
      // The field `alpha` of a colour result.
      const g = typeof interpreted(json, { a: 0, b: 0, c: 0, w: 1 }) === 'object' ? js(alpha) : undefined;
      for (const [, point] of points(FINITE, space, [0.5, 0, 1, 1 - 1e-12, NaN, Infinity])) {
        // Candidates of two spaces: the colour in OKLCh (`mixed`).
        const two = label.endsWith('candidates') && space !== 'rgb';
        failures.push(
          ...compare(
            f.run!(point as never),
            interpreted(two ? ['AsOklch', json] : json, point),
            exact ? 0 : 1e-12
          ).map(
            (m) => `${label} of ${space}${JSON.stringify(point)}: ${m}`
          )
        );
        if (g !== undefined)
          failures.push(
            ...compare(g.run!(point as never), interpreted(alpha, point), 0).map(
              (m) => `alpha of ${label} of ${space}${JSON.stringify(point)}: ${m}`
            )
          );
      }
    }
    expect(failures).toEqual([]);
  });

  test('a mix whose alpha is within 1e-9 of 1 is opaque', () => {
    const json = ['ColorMix', ['Rgb', 'a', 'b', 'c', 'w'], ['Rgb', 0, 0, 1], 'x'];
    for (const [w, x] of [
      [1 - 1.5e-9, 0.5],
      [1 - 4e-9, 0.5],
      [0.5, 1],
    ]) {
      const p = { a: 0.2, b: 0.4, c: 0.6, w, x };
      expect(compare(js(json).run!(p as never), interpreted(json, p), 0)).toEqual([]);
      const alpha = ['Field', json, { str: 'alpha' }];
      expect(js(alpha).run!(p as never)).toBe(interpreted(alpha, p));
    }
  });

  test('Color of a string with an alpha, and Rgb255', () => {
    for (const json of [
      ['Color', { str: '#ff000080' }],
      ['Color', { str: 'oklch(0.5 0.3 240 / 0.5)' }],
      ['Color', { str: 'hsl(30 100% 50% / 0.25)' }],
      ['Rgb255', 255, 128, 'x', 'y'],
      ['Rgb255', 'x', 12, 300],
    ]) {
      const p = { x: 64, y: 0.5 };
      expect(compare(js(json).run!(p as never), interpreted(json, p), 0)).toEqual([]);
    }
  });

  test('ColorToColorspace of a colour of a constant alpha is a tuple of four', () => {
    for (const space of ['rgb', 'hsl', 'oklch']) {
      const json = ['ColorToColorspace', ['Rgb', 'x', 'y', 0.2, 0.5], { str: space }];
      const p = { x: 0.7, y: 0.3 };
      expect(compare(js(json).run!(p as never), interpreted(json, p), 1e-12)).toEqual([]);
    }
    // An alpha of 1 (within 1e-9) is no fourth element.
    const json = ['ColorToColorspace', ['Rgb', 'x', 'y', 0.2, 1], { str: 'rgb' }];
    expect(js(json).run!({ x: 0.7, y: 0.3 } as never)).toEqual([0.7, 0.3, 0.2]);
  });

  // No colour of a palette has an alpha, so the tuple has three elements.
  test('ColorToColorspace of a colour of a palette', () => {
    const engine = new ComputeEngine();
    engine.declare('t', 'real<0..1>');
    const json = ['ColorToColorspace', ['Colormap', { str: 'viridis' }, 't'], { str: 'rgb' }];
    const r = compile(engine.box(json as never), IR);
    for (const t of [0, 0.3, 1]) {
      const want = engine.box(json as never).subs({ t }).evaluate();
      const got = r.run!({ t } as never) as number[];
      expect(got).toHaveLength(3);
      got.forEach((x, k) =>
        expect(x).toBeCloseTo((want as unknown as { ops: { re: number }[] }).ops[k].re, 12)
      );
    }
  });

  test('ColorToColorspace of a colour whose alpha is not a constant declines', () => {
    for (const f of [js, glsl])
      expect(
        failure(() => f(['ColorToColorspace', ['Rgb', 'x', 'y', 0.2, 'w'], { str: 'rgb' }]))
          ?.message
      ).toMatch(/alpha is not a constant/);
  });
});

describe('CE-1952 item C: the emitted JavaScript', () => {
  test.each([
    ['Field', ['Field', ['Hsv', 'x', 'y', 0.5], { str: 'l' }]],
    ['Field of an If', ['Field', ['If', ['Greater', 'x', 0.5], ['Rgb', 'x', 'y', 0.2], ['Oklch', 0.6, 0.1, 'y']], { str: 'r' }]],
    ['ColorMatches', ['ColorMatches', ['Rgb', 'x', 'y', 0.2, 'y'], ['Oklch', 'x', 0.1, 'y'], 0.01]],
    ['Equal', ['Equal', ['Rgb', 'x', 'y', 0], ['Hsl', 0, 1, 0.5]]],
    ['NotEqual', ['NotEqual', ['Oklab', 'x', 'y', 0], ['Color', { str: '#ff8000' }]]],
    ['ColorUpdate', ['Field', ['ColorUpdate', ['Rgb', 'x', 'y', 0], UPDATES[2][1]], { str: 'r' }]],
    ['ColorUpdate of the alpha', ['Field', ['ColorUpdate', ['Rgb', 'x', 'y', 0, 'x'], UPDATES[5][1]], { str: 'alpha' }]],
  ])('%s makes no colour object', (_, json) => {
    const r = js(json);
    expect(r.code).not.toMatch(/_SYS\.color\(/);
    expect(r.preamble ?? '').not.toMatch(/_SYS\.color\(/);
    const p = { x: 0.7, y: 0.3 };
    expect(compare(r.run!(p as never), interpreted(json, p), 1e-12)).toEqual([]);
  });
});

describe('CE-1952 item C: the witness table of the issue', () => {
  test.each([
    ['(x: real, y: real) => rgb(x, y, 0).r', [0.25, 0.5], 0.25],
    ['(x: real, y: real) => rgb(x, y, 0).l', [1, 0], 0.6279553606145515],
    ['(x: real, y: real) => rgb(x, y, 0) == hsl(0, 1, 0.5)', [1, 0], true],
    ['(x: real, y: real) => rgb(x, y, 0) == hsl(0, 1, 0.5)', [0.9, 0], false],
  ] as const)('%s at %p', (lambda, args, want) => {
    const e = new ComputeEngine();
    executeEpsil(e, `let f = ${lambda}`);
    const r = compile(e.expr('f').evaluate() as never, { fallback: false } as never);
    expect(r.success).toBe(true);
    expect((r.run as (...xs: number[]) => unknown)(...args)).toBe(want);
  });
});

//
// GLSL
//

function chromiumAvailable(): boolean {
  try {
    const { chromium } = require('playwright-core');
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
}

/** The fragment shader of a host that reads the element `k` of the result
 *  of the type `result`. */
function shader(r: ReturnType<typeof glsl>, k: number, result: string): string {
  const inputs = r.freeSymbols!;
  const type = (n: string) => r.freeSymbolTypes![n].lowered;
  const body = r.code.includes(';') ? r.code : `return ${r.code};`;
  const call = `userFn(${inputs.map((n) => `u_${n}`).join(', ')})`;
  const read =
    result === 'float' ? call : result === 'bool' ? `float(${call})` : `${call}[${k}]`;
  return [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    ...inputs.map((n) => `uniform ${type(n)} u_${n};`),
    'out vec4 fragColor;',
    r.preamble ?? '',
    `${result} userFn(${inputs.map((n) => `${type(n)} ${n}`).join(', ')}) {`,
    body,
    '}',
    'void main() {',
    `  fragColor = vec4(${read}, 0.0, 0.0, 0.0);`,
    '}',
  ].join('\n');
}

/** The chromatic colours of the corpus inside the gamut (a hue of a grey is
 *  noise in single precision). */
const CHROMATIC = FINITE.filter((_, k) => k % 5 === 0 && k < 25);

(chromiumAvailable() ? describe : describe.skip)(
  'CE-1952 item C: the members on GLSL, in WebGL2',
  () => {
    let driver: GlslDriver;
    beforeAll(async () => {
      driver = await GlslDriver.start();
    }, 60_000);
    afterAll(async () => driver?.stop());

    test('within single precision of JavaScript', async () => {
      const items: {
        name: string;
        source: string;
        uniforms: Record<string, number>;
        expected: number;
      }[] = [];
      const programs: [string, (c: Json) => Json][] = [
        ...FIELDS.map((f): [string, (c: Json) => Json] => [
          `field ${f}`,
          (c) => ['Field', c, { str: f }],
        ]),
        // Clearly true or clearly false in single precision.
        ['Equal of itself', (c) => ['Equal', c, c]],
        ['Equal of another', (c) => ['Equal', c, ['Rgb', 0.1, 0.9, 0.2]]],
        ['NotEqual of another', (c) => ['NotEqual', c, ['Rgb', 0.1, 0.9, 0.2]]],
        ['ColorMatches across spaces', (c) => ['ColorMatches', c, ['AsOklab', c], 0.01]],
        ['ColorMatches of another', (c) => ['ColorMatches', c, ['Hsl', 120, 1, 0.5, 0.5], 0.01]],
        ['ColorUpdate of l', (c) => ['ColorUpdate', c, UPDATES[2][1]]],
        ['ColorUpdate of g', (c) => ['ColorUpdate', c, UPDATES[0][1]]],
        ['ColorUpdate of alpha', (c) => ['ColorUpdate', c, UPDATES[5][1]]],
      ];
      for (const [label, op] of programs)
        for (const [space, [a, b, c]] of CHROMATIC) {
          const json = op(color(space, true));
          const u = { a, b, c, w: 0.5, x: 0.6, y: 0.25 };
          const v = js(json).run!(u as never) as unknown;
          const r = glsl(json);
          const kind =
            typeof v === 'number' ? 'float' : typeof v === 'boolean' ? 'bool' : 'vec4';
          const values: number[] =
            kind === 'float'
              ? [v as number]
              : kind === 'bool'
                ? [v ? 1 : 0]
                : [(v as Color).c0, (v as Color).c1, (v as Color).c2, (v as Color).alpha ?? 1];
          if (kind === 'vec4') expect(r.resultColorSpace).toBe((v as Color).space);
          values.forEach((expected, k) =>
            items.push({
              name: `${label} of ${space}(${a}, ${b}, ${c}, 0.5), element ${k}`,
              source: shader(r, k, kind),
              uniforms: Object.fromEntries(
                r.freeSymbols!.map((n) => [`u_${n}`, u[n as keyof typeof u]])
              ),
              expected,
            })
          );
        }
      const values = await driver.evaluate(items);
      const failures: string[] = [];
      values.forEach((v, k) => {
        const { name, expected } = items[k];
        if (!v.ok) return failures.push(`${name}: ${v.log}`);
        if (!(Math.abs(v.value - expected) <= 2e-3 * Math.max(1, Math.abs(expected))))
          failures.push(`${name}: ${v.value} vs ${expected}`);
      });
      expect(failures).toEqual([]);
    }, 120_000);
  }
);
