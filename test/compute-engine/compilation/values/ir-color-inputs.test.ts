/**
 * The compiled colour at a call and at the entry (CE-1952 stage 2, item D;
 * `src/compute-engine/compilation/ir/lower-functions.ts`, `input()` of
 * `lower.ts`, `_SYS.colorIn` of `javascript-runtime.ts`).
 *
 * - A colour parameter (declared `color`, or of no stated type) has the
 *   space of its argument: one compiled copy of the function per space.
 * - A colour input of the root (a name declared `color` with no value, or a
 *   name of `inputs: { tint: 'color' }`) is held in sRGB: on JavaScript the
 *   host passes the colour object of any space, which `_SYS.colorIn`
 *   converts once; on GLSL one `vec4` of the sRGB channels and the alpha.
 *   A user function that reads it takes it as a parameter.
 * - The conversion of an input in a loop is computed before the loop.
 * - `ColorToColorspace` follows a call to the colour of the function.
 * - A function of the host receives the engine's colour head.
 */

import { existsSync } from 'node:fs';
import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine';
import { isFunction } from '../../../../src/compute-engine/boxed-expression/type-guards';
import { colorHelpers } from '../../../../src/compute-engine/compilation/javascript-runtime';
import { executeEpsil } from '../../../../src/epsil';
import { GlslDriver } from '../../../../scripts/glsl-check/glsl-driver';

type Json = unknown;
type Color = {
  space: string;
  c0: number;
  c1: number;
  c2: number;
  alpha: number | undefined;
};

const HEADS: Record<string, string> = {
  Rgb: 'rgb',
  Hsl: 'hsl',
  Hsv: 'hsv',
  Oklab: 'oklab',
  Oklch: 'oklch',
};

/** An engine with the definitions of the Epsil `source`. */
function engine(source: string): ComputeEngine {
  const ce = new ComputeEngine();
  const program = executeEpsil(ce, source);
  const errors = program.diagnostics.filter((d) => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map((d) => d.message).join());
  return ce;
}

/** The colour of a colour expression of the interpreter, or `undefined`. */
function colorOf(v: Expression): Color | undefined {
  if (!isFunction(v) || HEADS[v.operator] === undefined) return undefined;
  return {
    space: HEADS[v.operator],
    c0: v.ops[0].re,
    c1: v.ops[1].re,
    c2: v.ops[2].re,
    alpha: v.nops > 3 ? v.ops[3].re : undefined,
  };
}

/** The differences of the compiled colour `got` and the colour `want`, in
 *  the same space, within `tolerance` (relative above 1). */
function differences(got: unknown, want: Color, tolerance: number): string[] {
  const c = got as Color;
  if (c?.space !== want.space) return [`space ${c?.space} vs ${want.space}`];
  const near = (x: number, y: number) =>
    x === y || Math.abs(x - y) <= tolerance * Math.max(1, Math.abs(y));
  const out: string[] = [];
  (['c0', 'c1', 'c2'] as const).forEach((k) => {
    if (!near(c[k], want[k])) out.push(`${k}: ${c[k]} vs ${want[k]}`);
  });
  if (!near(c.alpha ?? 1, want.alpha ?? 1))
    out.push(`alpha: ${c.alpha} vs ${want.alpha}`);
  return out;
}

/** The diagnostic message of a compilation that throws, or `undefined`. */
function failure(f: () => unknown): string | undefined {
  try {
    f();
  } catch (x) {
    return (x as { diagnostic?: { message: string } }).diagnostic?.message ?? String(x);
  }
  return undefined;
}

const JS = { to: 'javascript', fallback: false } as const;
const GLSL = { to: 'glsl', fallback: false } as const;

/** Tints of each of the five spaces, one with an alpha and one outside the
 *  sRGB gamut. */
const TINTS: Json[] = [
  ['Rgb', 0.9, 0.2, 0.1],
  ['Hsl', 200, 0.6, 0.4],
  ['Hsv', 300, 0.5, 0.8],
  ['Oklab', 0.7, -0.1, 0.12],
  ['Oklch', 0.55, 0.12, 140],
  ['Hsl', 30, 1, 0.5, 0.4],
  ['Oklch', 0.7, 0.4, 30],
];

describe('CE-1952 item D: a colour parameter', () => {
  const ce = engine(`function mixT(c: color) -> color { colorMix(c, oklch(0.6, 0.15, 200), 0.3) }
function mixU(c) { colorMix(c, oklch(0.6, 0.15, 200), 0.3) }
function keep(c) { c }
function keepT(c: color) -> color { c }
`);
  ce.declare('x', 'real');

  test.each(['mixT', 'mixU', 'keep', 'keepT'])(
    '%s of two spaces in one program: one copy per space, the values of the interpreter',
    (f) => {
      const json = ['Tuple', [f, ['Rgb', 'x', 0.2, 0.4]], [f, ['Hsl', 120, 0.5, 'x']]];
      const r = compile(ce.box(json as never), JS);
      expect(r.success).toBe(true);
      // One function for each space of the argument.
      const copies = new Set(
        `${r.preamble ?? ''}\n${r.code}`.match(new RegExp(`u\\d+_${f}\\b`, 'g'))
      );
      expect(copies.size).toBe(2);
      for (const x of [0.25, 0.75]) {
        const got = r.run!({ x } as never) as Color[];
        const want = ce.box(json as never).subs({ x }).evaluate();
        expect(isFunction(want, 'Tuple')).toBe(true);
        (want as Expression & { ops: Expression[] }).ops.forEach((w, k) =>
          expect(differences(got[k], colorOf(w)!, 1e-12)).toEqual([])
        );
      }
    }
  );

  test('a mixed colour is a copy of its own', () => {
    const json = [
      'Tuple',
      ['keep', ['Rgb', 'x', 0.2, 0.4]],
      ['keep', ['If', ['Greater', 'x', 0.5], ['Rgb', 'x', 0, 0], ['Hsv', 10, 0.5, 0.5]]],
    ];
    const r = compile(ce.box(json as never), JS);
    const copies = new Set(`${r.preamble ?? ''}\n${r.code}`.match(/u\d+_keep\b/g));
    expect(copies.size).toBe(2);
    const got = r.run!({ x: 0.75 } as never) as Color[];
    expect(got.map((c) => c.space)).toEqual(['rgb', 'oklch']);
  });

  test('a parameter declared color with an argument that is not a colour declines', () => {
    expect(failure(() => compile(ce.box(['mixT', 'x'] as never), JS))).toBeDefined();
  });

  test('on GLSL, a parameter declared color and one of no stated type compile', () => {
    for (const f of ['mixT', 'mixU']) {
      const r = compile(ce.box(['AsRgb', [f, ['Rgb', 'x', 0.2, 0.4]]] as never), GLSL);
      expect(r.success).toBe(true);
      expect(r.resultColorSpace).toBe('rgb');
    }
  });
});

/** The engine of the witness of 5.6 of the plan: a pixel function reads the
 *  colour `tint` through a user function. `declared`: `tint` is declared
 *  `color` with no value; otherwise it has a value, and `inputs` makes it an
 *  input. */
function tintEngine(declared: boolean): ComputeEngine {
  const ce = engine(`${declared ? 'let tint: color' : 'let tint = hsl(30, 1, 0.5)'}
function shade(c: color) -> color { colorMix(c, tint) }
`);
  ce.declare('x', 'real');
  return ce;
}

/** The interpreter's value of `json` with `tint` of the value `tint`. */
function withTint(
  ce: ComputeEngine,
  json: Json,
  tint: Json,
  vars: Record<string, number>
): Expression {
  ce.assign('tint', ce.box(tint as never).evaluate());
  return ce.box(json as never).subs(vars).evaluate();
}

/** The colour object of the result of a compilation of `tint` (the form of
 *  a result, which the host passes as an input). */
const tintObject = (ce: ComputeEngine, tint: Json): Color =>
  compile(ce.box(tint as never), JS).run!() as Color;

const SHADE: Json = ['shade', ['Rgb', 'x', 0.3, 0.7]];

describe('CE-1952 item D: a colour input on JavaScript', () => {
  test.each([
    ['declared with no value', true],
    ['inputs: { tint: "color" }', false],
  ])('%s: one compilation, the interpreter\'s colour for each tint', (_, declared) => {
    const ce = tintEngine(declared);
    const r = compile(
      ce.box(SHADE as never),
      declared ? JS : { ...JS, inputs: { tint: 'color' } }
    );
    expect(r.success).toBe(true);
    // A number input and a colour input.
    expect(r.freeSymbolTypes!.x).toMatchObject({ type: 'real', lowered: 'number' });
    expect(r.freeSymbolTypes!.tint).toMatchObject({ type: 'color', lowered: 'color' });
    // The user function takes the input as a parameter.
    expect(r.code).toMatch(/_SYS\.colorIn\(_\.tint\)/);
    const results = new Set<string>();
    for (const tint of TINTS)
      for (const x of [0.2, 0.9]) {
        const got = r.run!({ x, tint: tintObject(ce, tint) } as never);
        const want = colorOf(withTint(ce, SHADE, tint, { x }))!;
        expect(differences(got, want, 1e-12)).toEqual([]);
        results.add(JSON.stringify(got));
      }
    // The same function gives a result for each tint.
    expect(results.size).toBe(TINTS.length * 2);
  });

  test('a result passed back as an input gives the same colour', () => {
    const ce = tintEngine(true);
    const r = compile(ce.box(SHADE as never), JS);
    const f = compile(ce.box(['AsHsv', ['Oklch', 'x', 0.1, 200]] as never), JS);
    const tint = f.run!({ x: 0.6 } as never) as Color;
    expect(tint.space).toBe('hsv');
    const want = colorOf(withTint(ce, SHADE, ['AsHsv', ['Oklch', 0.6, 0.1, 200]], { x: 0.4 }))!;
    expect(differences(r.run!({ x: 0.4, tint } as never), want, 1e-12)).toEqual([]);
  });

  // The host gives the input in a space of its choice, and the code holds
  // it in sRGB. An operator whose value depends on the space the colour was
  // given in declines: `AsHsv` of the input `Hsv(270, 1, 0)` is that colour
  // for the interpreter and `Hsv(0, 0, 0)` from its sRGB form, and
  // `ColorToString` and `GamutMap` map an OKLCh colour and an sRGB colour
  // with two algorithms.
  test.each([
    ['AsHsv', ['AsHsv', 'tint']],
    ['AsHsl', ['AsHsl', 'tint']],
    ['ColorToString', ['ColorToString', 'tint']],
    ['the field hex', ['Field', 'tint', { str: 'hex' }]],
    ['GamutMap', ['GamutMap', 'tint']],
  ])('%s of a colour input declines', (_, json) => {
    const ce = tintEngine(true);
    expect(failure(() => compile(ce.box(json as never), JS))).toMatch(
      /several spaces/
    );
  });

  test('the fields, a conversion to sRGB, OKLab or OKLCh and a comparison of a colour input compile', () => {
    const ce = tintEngine(true);
    // Black in HSV, with a hue: the colour whose sRGB form has lost it.
    const tint = ['Hsv', 270, 1, 0];
    for (const json of [
      ['Field', 'tint', { str: 'r' }],
      ['Field', 'tint', { str: 'l' }],
      ['Field', 'tint', { str: 'alpha' }],
      ['At', ['ColorToColorspace', ['AsOklab', 'tint'], { str: 'oklab' }], 1],
      ['ColorDelta', 'tint', ['Rgb', 0, 0, 0]],
    ]) {
      const r = compile(ce.box(json as never), JS);
      const want = withTint(ce, json, tint, {}).re;
      expect(r.run!({ tint: tintObject(ce, tint) } as never)).toBeCloseTo(want, 12);
    }
    const equal = ['Equal', 'tint', ['Rgb', 0, 0, 0]];
    expect(
      compile(ce.box(equal as never), JS).run!({ tint: tintObject(ce, tint) } as never)
    ).toBe(true);
  });

  // An operator that answers its operand with one part replaced, or one of
  // its operands, keeps the sRGB form of the input: the same colour as the
  // interpreter's, which has the head the host gave.
  test.each([
    ['ColorUpdate of the alpha', ['AsOklab', ['ColorUpdate', 'tint', { dict: { alpha: 0.5 } }]]],
    ['ContrastingColor of an input and an sRGB colour', ['AsOklab', ['ContrastingColor', ['Rgb', 'x', 'x', 'x'], 'tint', ['Rgb', 1, 1, 0.9]]]],
    ['ContrastingColor of two inputs', ['AsOklab', ['ContrastingColor', ['Rgb', 'x', 'x', 'x'], 'tint', 'tint']]],
  ])('%s compiles to the colour of the interpreter', (_, json) => {
    const ce = tintEngine(true);
    const r = compile(ce.box(json as never), JS);
    for (const tint of TINTS)
      for (const x of [0.1, 0.9]) {
        const got = r.run!({ x, tint: tintObject(ce, tint) } as never);
        const want = colorOf(withTint(ce, json, tint, { x }))!;
        expect(differences(got, want, 1e-12)).toEqual([]);
      }
  });

  // The head of the result of a conversion is known: `AsRgb(tint)` is an
  // `Rgb` colour for the interpreter too, so the operators that decline the
  // input take its conversion.
  test('a conversion of a colour input has a known space', () => {
    const ce = tintEngine(true);
    const strings = [
      ['ColorToString', ['AsRgb', 'tint']],
      ['Field', ['AsRgb', 'tint'], { str: 'hex' }],
      ['ColorToString', ['AsOklch', 'tint'], { str: 'oklch' }],
    ];
    const mapped = ['GamutMap', ['AsRgb', 'tint']];
    // Every compilation comes first: `withTint()` gives `tint` a value, and
    // a name with a value is a constant of the code.
    const compiled = strings.map((json) => compile(ce.box(json as never), JS));
    const r = compile(ce.box(mapped as never), JS);
    const objects = TINTS.map((tint) => tintObject(ce, tint));
    TINTS.forEach((tint, k) => {
      strings.forEach((json, j) =>
        expect(compiled[j].run!({ tint: objects[k] } as never)).toBe(
          withTint(ce, json, tint, {}).string
        )
      );
      expect(
        differences(
          r.run!({ tint: objects[k] } as never),
          colorOf(withTint(ce, mapped, tint, {}))!,
          1e-12
        )
      ).toEqual([]);
    });
  });

  test('a result that is the input itself is an sRGB colour', () => {
    const ce = tintEngine(true);
    const r = compile(ce.box('tint' as never), JS);
    const got = r.run!({ tint: { space: 'oklch', c0: 0.6, c1: 0.1, c2: 200, alpha: undefined } } as never);
    const want = colorOf(ce.box(['AsRgb', ['Oklch', 0.6, 0.1, 200]] as never).evaluate())!;
    expect(differences(got, want, 1e-12)).toEqual([]);
  });

  // CE-2078: an If of the input, held in sRGB, and an sRGB colour is a
  // colour held in sRGB, of a head that the code does not know.
  const JOIN: Json = ['If', ['Greater', 'x', 0.5], 'tint', ['Rgb', 0.1, 0.2, 0.3]];
  test.each([
    ['the field r', ['Field', JOIN, { str: 'r' }]],
    ['the field l', ['Field', JOIN, { str: 'l' }]],
    ['the field alpha', ['Field', JOIN, { str: 'alpha' }]],
    ['ColorDelta', ['ColorDelta', JOIN, ['Rgb', 0, 0, 0]]],
  ])('%s of an If of a colour input and an sRGB colour compiles to the value of the interpreter', (_, json) => {
    const ce = tintEngine(true);
    const r = compile(ce.box(json as never), JS);
    expect(r.code).not.toMatch(/Math\.cbrt\(_/);
    for (const tint of TINTS)
      for (const x of [0.1, 0.9]) {
        const got = r.run!({ x, tint: tintObject(ce, tint) } as never);
        expect(got).toBeCloseTo(withTint(ce, json, tint, { x }).re, 12);
      }
  });

  test('a conversion of an If of a colour input and an sRGB colour gives the colour of the interpreter', () => {
    const ce = tintEngine(true);
    const forms = [['AsOklab', JOIN], ['AsRgb', JOIN], JOIN];
    // Every compilation comes first: `withTint()` gives `tint` a value.
    const compiled = forms.map((json) => compile(ce.box(json as never), JS));
    for (const [j, json] of forms.entries()) {
      const r = compiled[j];
      for (const tint of TINTS)
        for (const x of [0.1, 0.9]) {
          const got = r.run!({ x, tint: tintObject(ce, tint) } as never);
          // The result of the join itself is held in sRGB, as an input is.
          const want = colorOf(
            withTint(ce, json === JOIN ? ['AsRgb', JOIN] : json, tint, { x })
          )!;
          expect(differences(got, want, 1e-12)).toEqual([]);
        }
    }
  });

  test.each([
    ['AsHsv', ['AsHsv', JOIN]],
    ['the field hex', ['Field', JOIN, { str: 'hex' }]],
  ])('%s of an If of a colour input and an sRGB colour declines', (_, json) => {
    const ce = tintEngine(true);
    expect(failure(() => compile(ce.box(json as never), JS))).toMatch(
      /several spaces/
    );
  });

  test('a value that is not a colour object throws a TypeError', () => {
    const ce = tintEngine(true);
    const r = compile(ce.box(SHADE as never), JS);
    expect(() => r.run!({ x: 0.5, tint: 3 } as never)).toThrow(TypeError);
  });

  test('a list of colours as an input, and the bigint mode, decline', () => {
    const ce = tintEngine(true);
    ce.declare('tints', 'list<color>');
    expect(
      failure(() => compile(ce.box(['At', 'tints', 1] as never), JS))
    ).toBeDefined();
    expect(
      failure(() => compile(ce.box('tint' as never), { ...JS, mode: 'bigint' } as never))
    ).toMatch(/tint/);
  });
});

describe('CE-1952 item D: _SYS.colorIn', () => {
  const ce = new ComputeEngine();
  /** The interpreter's sRGB channels and alpha of `c` (the fields `r`, `g`,
   *  `b`, `alpha`). */
  const fields = (c: Json) =>
    ['r', 'g', 'b', 'alpha'].map(
      (f) => ce.box(['Field', c, `'${f}'`] as never).evaluate().re
    );

  test.each(TINTS.map((t) => [JSON.stringify(t), t]))(
    'an object of %s is the sRGB colour of the interpreter',
    (_, tint) => {
      const [head, c0, c1, c2, alpha] = tint as [string, number, number, number, number?];
      const got = colorHelpers.colorIn({ space: HEADS[head], c0, c1, c2, alpha });
      const [r, g, b, a] = fields(tint);
      expect(got.space).toBe('rgb');
      expect(differences(got, { space: 'rgb', c0: r, c1: g, c2: b, alpha: a }, 1e-12)).toEqual([]);
      expect(got.alpha).toBe(alpha);
    }
  );

  test('an sRGB object keeps its channels, unclipped', () => {
    expect(colorHelpers.colorIn({ space: 'rgb', c0: 1.5, c1: -0.25, c2: 0.5, alpha: 0.5 })).toEqual({
      space: 'rgb',
      c0: 1.5,
      c1: -0.25,
      c2: 0.5,
      alpha: 0.5,
    });
    expect(colorHelpers.colorIn({ space: 'rgb', c0: 1, c1: 0, c2: 0 }).alpha).toBeUndefined();
  });

  test.each([3, 'red', {}, null, { space: 'lab', c0: 0.5, c1: 0, c2: 0 }, { space: 'rgb', c0: 1, c1: 0 }])(
    '%p throws a TypeError',
    (x) => {
      expect(() => colorHelpers.colorIn(x)).toThrow(TypeError);
    }
  );
});

describe('CE-1952 item D: the form that Tycho compiles', () => {
  const PRELUDE = `type alias Byte = integer<0..255>
type Pixel = tuple<r: Byte, g: Byte, b: Byte, a: Byte>
function toPixel(c: color) -> Pixel { Pixel(max(0, min(255, round(c.r * 255))), max(0, min(255, round(c.g * 255))), max(0, min(255, round(c.b * 255))), max(0, min(255, round(c.alpha * 255)))) }
function shade(c: color, t: real) -> color { colorMix(c, tint, t) }
let tint = hsl(30, 1, 0.5)
`;
  /** The cell `px[x]` as a colour. */
  const cell = [
    'Rgb255',
    ['Field', ['At', 'px', 'x'], "'r'"],
    ['Field', ['At', 'px', 'x'], "'g'"],
    ['Field', ['At', 'px', 'x'], "'b'"],
  ];
  /** `for x in 1..n { px[x] = toPixel(<pixel>) }; 0` */
  const pass = (pixel: Json): Json => [
    'Block',
    [
      'Loop',
      ['Block', ['Assign', 'px', ['ReplaceAt', 'px', 'x', ['toPixel', pixel]]]],
      ['Element', 'x', ['Range', 1, 'n', 1]],
    ],
    0,
  ];
  const BYTES = Array.from({ length: 4 * 16 }, (_, k) => (k * 37 + 11) % 256);

  test('an array<Pixel> input that it stores into, a number input and a colour input read through a user function', () => {
    const ce = engine(PRELUDE);
    ce.declare('px', 'array<Pixel>');
    const root = ce.box(pass(['shade', cell, 't']) as never);
    const r = compile(root, {
      ...JS,
      inputs: { px: 'array<Pixel>', n: 'integer', t: 'real', tint: 'color' },
    } as never);
    expect(r.success).toBe(true);
    expect(r.freeSymbolTypes!.tint).toMatchObject({ type: 'color', lowered: 'color' });
    expect(r.freeSymbolTypes!.t).toMatchObject({ lowered: 'number' });
    for (const [tint, t] of [
      [['Hsl', 30, 1, 0.5], 0.5],
      [['Oklch', 0.7, 0.4, 30, 0.5], 0.25],
    ] as [Json, number][]) {
      const compiled = ce.array(new Uint8Array(BYTES), 'Pixel');
      r.run!({ px: compiled, n: 16, t, tint: tintObject(ce, tint) } as never);
      const interpreted = ce.array(new Uint8Array(BYTES), 'Pixel');
      ce.assign('px', interpreted as never);
      ce.assign('n', 16);
      ce.assign('t', t);
      ce.assign('tint', ce.box(tint as never).evaluate());
      root.evaluate();
      const bytes = (a: unknown) =>
        Array.from((a as { cells: ArrayLike<number> }).cells);
      expect(bytes(compiled)).toEqual(bytes(interpreted));
      expect(bytes(compiled)).not.toEqual(BYTES);
    }
  });

  test('the conversion of the input in a loop is computed before the loop', () => {
    const ce = engine(PRELUDE);
    ce.declare('px', 'array<Pixel>');
    const r = compile(ce.box(pass(['ColorMix', cell, 'tint', 't']) as never), {
      ...JS,
      inputs: { px: 'array<Pixel>', n: 'integer', t: 'real', tint: 'color' },
    } as never);
    expect(r.success).toBe(true);
    const loop = r.code.indexOf('for (');
    expect(loop).toBeGreaterThan(0);
    const [before, inside] = [r.code.slice(0, loop), r.code.slice(loop)];
    // The read of the input and its conversion to OKLab (three cube roots),
    // before the loop; in the loop, the conversion of the cell only.
    expect(before).toMatch(/_SYS\.colorIn\(_\.tint\)/);
    expect(before.match(/Math\.cbrt\(/g)?.length).toBe(3);
    expect(inside.match(/Math\.cbrt\(/g)?.length).toBe(3);
  });
});

describe('CE-1952 item D: the alpha through a call', () => {
  const ce = engine(`function f(t: real) -> color { rgb(t, 0.5, 0) }
function g(c: color) -> color { c }
let tint: color
`);
  ce.declare('x', 'real');

  test('ColorToColorspace of a colour of a call that is proved opaque compiles', () => {
    for (const space of ['rgb', 'oklch', 'hsl']) {
      const json = ['ColorToColorspace', ['f', 'x'], `'${space}'`];
      const r = compile(ce.box(json as never), JS);
      expect(r.success).toBe(true);
      const got = r.run!({ x: 0.3 } as never) as number[];
      const want = ce.box(json as never).subs({ x: 0.3 }).evaluate();
      expect(isFunction(want, 'Tuple')).toBe(true);
      const w = (want as Expression & { ops: Expression[] }).ops.map((y) => y.re);
      expect(got.length).toBe(w.length);
      got.forEach((y, k) => expect(Math.abs(y - w[k])).toBeLessThanOrEqual(1e-12));
    }
  });

  test('ColorToColorspace of a colour input or of a colour parameter declines', () => {
    expect(
      failure(() => compile(ce.box(['ColorToColorspace', 'tint', "'rgb'"] as never), JS))
    ).toMatch(/alpha is known at run time only/);
    expect(
      failure(() =>
        compile(ce.box(['ColorToColorspace', ['g', 'tint'], "'rgb'"] as never), JS)
      )
    ).toMatch(/alpha is known at run time only/);
  });
});

describe('CE-1952 item D: a colour argument of a function of the host', () => {
  test('the function receives the colour head that the interpreter passes', () => {
    const ce = new ComputeEngine();
    const seen: unknown[] = [];
    ce.declare('probe', {
      signature: '(any) -> real',
      evaluate: (ops) => {
        seen.push(ops[0].json);
        return ce.number(0);
      },
    });
    ce.declare('x', 'real');
    for (const json of [
      ['probe', ['Rgb', 'x', 0.25, 0]],
      ['probe', ['Hsl', 120, 0.5, 'x', 0.5]],
      ['probe', ['AsOklch', ['Rgb', 'x', 0.25, 0]]],
    ]) {
      const r = compile(ce.box(json as never), JS);
      expect(r.success).toBe(true);
      seen.length = 0;
      r.run!({ x: 0.5 } as never);
      ce.box(json as never).subs({ x: 0.5 }).evaluate();
      expect(seen.length).toBe(2);
      expect(seen[0]).toEqual(seen[1]);
    }
  });

  // The interpreter passes the colour in the space the host gave it, and
  // the code holds its sRGB form.
  test('a colour input declines', () => {
    const ce = new ComputeEngine();
    ce.declare('probe', {
      signature: '(any) -> real',
      evaluate: () => ce.number(0),
    });
    ce.declare('tint', 'color');
    expect(
      failure(() => compile(ce.box(['probe', 'tint'] as never), JS))
    ).toBeDefined();
  });

  test('a colour that can be of two spaces declines', () => {
    const ce = new ComputeEngine();
    ce.declare('probe', {
      signature: '(any) -> real',
      evaluate: () => ce.number(0),
    });
    ce.declare('x', 'real');
    expect(
      failure(() =>
        compile(
          ce.box([
            'probe',
            ['If', ['Greater', 'x', 0], ['Rgb', 'x', 0, 0], ['Hsv', 10, 0.5, 0.5]],
          ] as never),
          JS
        )
      )
    ).toMatch(/several spaces at run time/);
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

(chromiumAvailable() ? describe : describe.skip)(
  'CE-1952 item D: a colour input on GLSL, in WebGL2',
  () => {
    let driver: GlslDriver;
    beforeAll(async () => {
      driver = await GlslDriver.start();
    }, 60_000);
    afterAll(async () => driver?.stop());

    test.each([
      ['declared with no value', true],
      ['inputs: { tint: "color" }', false],
    ])('%s: one vec4 input, the interpreter\'s colour within single precision', async (_, declared) => {
      const ce = tintEngine(declared);
      const r = compile(
        ce.box(SHADE as never),
        declared ? GLSL : { ...GLSL, inputs: { tint: 'color' } }
      );
      expect(r.success).toBe(true);
      expect(r.freeSymbolTypes!.x).toMatchObject({ type: 'real', lowered: 'float' });
      expect(r.freeSymbolTypes!.tint).toMatchObject({ type: 'color', lowered: 'vec4' });
      const space = r.resultColorSpace!;
      const inputs = r.freeSymbols!;
      const lowered = (n: string) => r.freeSymbolTypes![n].lowered;
      // The `vec4` of the input from four `float` uniforms (the driver binds
      // floats), the sRGB channels and the alpha of the interpreter.
      const arg = (n: string) =>
        lowered(n) === 'vec4' ? `vec4(u_${n}0, u_${n}1, u_${n}2, u_${n}3)` : `u_${n}`;
      const body = r.code.includes(';') ? r.code : `return ${r.code};`;
      const source = (k: number) =>
        [
          '#version 300 es',
          'precision highp float;',
          'precision highp int;',
          ...inputs.flatMap((n) =>
            lowered(n) === 'vec4'
              ? [0, 1, 2, 3].map((j) => `uniform float u_${n}${j};`)
              : [`uniform float u_${n};`]
          ),
          'out vec4 fragColor;',
          r.preamble ?? '',
          `vec4 userFn(${inputs.map((n) => `${lowered(n)} ${n}`).join(', ')}) {`,
          body,
          '}',
          'void main() {',
          `  fragColor = vec4(userFn(${inputs.map(arg).join(', ')})[${k}], 0.0, 0.0, 0.0);`,
          '}',
        ].join('\n');
      const items: {
        name: string;
        source: string;
        uniforms: Record<string, number>;
        expected: number;
      }[] = [];
      for (const tint of TINTS)
        for (const x of [0.2, 0.9]) {
          const want = colorOf(withTint(ce, SHADE, tint, { x }))!;
          expect(want.space).toBe(space);
          const [c0, c1, c2, c3] = ['r', 'g', 'b', 'alpha'].map(
            (f) => ce.box(['Field', tint, `'${f}'`] as never).evaluate().re
          );
          [want.c0, want.c1, want.c2, want.alpha ?? 1].forEach((expected, k) =>
            items.push({
              name: `${JSON.stringify(tint)}, x = ${x}, part ${k}`,
              source: source(k),
              uniforms: { u_x: x, u_tint0: c0, u_tint1: c1, u_tint2: c2, u_tint3: c3 },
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
