/**
 * The compiled colour in the space of the interpreter's value (CE-1952
 * stage 2, item B; `src/compute-engine/compilation/ir/lower-colors.ts`).
 *
 * - JavaScript: each colour operator, of a colour of each of the five spaces
 *   (in the gamut, outside it, grey, black, white), against the interpreter:
 *   the space of a colour result is the head of the interpreter's value; the
 *   conversions among sRGB, OKLab and OKLCh, `ColorMix` and `ColorDelta`
 *   give the interpreter's doubles; the kernels of the runtime (HSV, HSL,
 *   the gamut mapping, the contrast) agree within 1e-12.
 * - A colour that can be of two spaces (an `If` of an `Rgb` and an `Oklch`)
 *   is the same colour in OKLCh; `AsHsv`, `AsHsl` and `ColorToString` of it
 *   decline.
 * - The emitted JavaScript of the kernels makes no colour object.
 * - GLSL: the result is a `vec4` in the space of the value
 *   (`resultColorSpace`), within single precision of the JavaScript value
 *   (in WebGL2, through `scripts/glsl-check/glsl-driver.ts`; skipped
 *   without the browser).
 */

import { existsSync } from 'node:fs';
import { compile } from '../../src/compile';
import { ComputeEngine } from '../../src/compute-engine';
import { GlslDriver } from '../../scripts/glsl-check/glsl-driver';
import { isFunction } from '../../src/compute-engine/boxed-expression/type-guards';
import {
  oklchToOklabDoubles,
  srgbToOklchDoubles,
} from '../../src/compute-engine/numerics/color-kernels';

type Json = unknown;
type Color = {
  space: string;
  c0: number;
  c1: number;
  c2: number;
  alpha: number | undefined;
};

const ce = new ComputeEngine();
for (const n of ['a', 'b', 'c', 'x', 'y']) ce.declare(n, 'real');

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
const CORPUS: [string, [number, number, number]][] = [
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
];

/** The operators, of the colour `C`, and whether the compiled value is the
 *  interpreter's to the bit (`exact`: the kernels of
 *  `numerics/color-kernels.ts`) or within 1e-12 (a kernel of the runtime). */
const OPERATORS: [string, (c: Json) => Json, boolean][] = [
  ['AsRgb', (c) => ['AsRgb', c], true],
  ['AsOklab', (c) => ['AsOklab', c], true],
  ['AsOklch', (c) => ['AsOklch', c], true],
  ['AsHsl', (c) => ['AsHsl', c], false],
  ['AsHsv', (c) => ['AsHsv', c], false],
  ['ColorMix', (c) => ['ColorMix', c, ['Oklch', 0.5, 0.2, 200], 0.3], true],
  ['ColorMix of two', (c) => ['ColorMix', c, ['Hsv', 300, 0.5, 0.5]], true],
  ['ColorDelta', (c) => ['ColorDelta', c, ['Rgb', 0.1, 0.8, 0.3]], true],
  ['ColorContrast', (c) => ['ColorContrast', c, ['Rgb', 1, 1, 1]], false],
  ['ContrastingColor', (c) => ['ContrastingColor', c], false],
  [
    'ContrastingColor of candidates',
    (c) => ['ContrastingColor', c, ['Rgb', 1, 1, 0], ['Rgb', 0.2, 0, 0.5]],
    false,
  ],
  ['GamutMap', (c) => ['GamutMap', c], false],
  ['GamutMap to Display-P3', (c) => ['GamutMap', c, "'display-p3'"], false],
  ...['rgb', 'hsl', 'hsv', 'oklab', 'oklch'].map(
    (s): [string, (c: Json) => Json, boolean] => [
      `ColorToColorspace ${s}`,
      (c) => ['ColorToColorspace', c, `'${s}'`],
      s !== 'hsl' && s !== 'hsv',
    ]
  ),
  ['ColorToString hex', (c) => ['ColorToString', c], true],
  ['ColorToString oklch', (c) => ['ColorToString', c, "'oklch'"], true],
];

/** The colour `C` of `space`, of the inputs `a`, `b`, `c`. */
const color = (space: string): Json => [HEADS[space], 'a', 'b', 'c'];

/** The value of `json` in the interpreter at `point`: a number, a string,
 *  the elements of a tuple, or a colour (its space and its channels). */
function interpreted(
  json: Json,
  point: Record<string, number>
): number | string | number[] | Color {
  const v = ce
    .box(json as never)
    .subs(point as never)
    .evaluate();
  if (v.string !== null && v.string !== undefined) return v.string;
  if (isFunction(v, 'Tuple')) return v.ops.map((x) => x.re);
  if (isFunction(v) && Object.values(HEADS).includes(v.operator))
    return {
      space: v.operator.toLowerCase(),
      c0: v.ops[0].re,
      c1: v.ops[1].re,
      c2: v.ops[2].re,
      alpha: undefined,
    };
  return v.re;
}

/** `x` and `y` are equal (0 and -0, two NaN), or within `tolerance`. */
const same = (x: number, y: number, tolerance: number) =>
  x === y ||
  (Number.isNaN(x) && Number.isNaN(y)) ||
  Math.abs(x - y) <= tolerance * Math.max(1, Math.abs(y));

/** The numbers of a value. */
const numbers = (v: unknown): number[] =>
  typeof v === 'number'
    ? [v]
    : Array.isArray(v)
      ? (v as number[])
      : [(v as Color).c0, (v as Color).c1, (v as Color).c2];

/** The differences of the compiled `got` and the interpreter's `want`. */
function compare(
  got: unknown,
  want: ReturnType<typeof interpreted>,
  tolerance: number
): string[] {
  if (typeof want === 'string')
    return got === want ? [] : [`${JSON.stringify(got)} vs ${want}`];
  const out: string[] = [];
  if (typeof want === 'object' && !Array.isArray(want)) {
    const c = got as Color;
    if (c?.space !== want.space) return [`space ${c?.space} vs ${want.space}`];
    if (c.alpha !== undefined) out.push(`alpha ${c.alpha}`);
  }
  const [g, w] = [numbers(got), numbers(want)];
  if (g.length !== w.length) return [`${g} vs ${w}`];
  g.forEach((x, k) => {
    if (!same(x, w[k], tolerance)) out.push(`${k}: ${x} vs ${w[k]}`);
  });
  return out;
}

describe('CE-1952 item B: a colour in the space of the interpreter, on JavaScript', () => {
  test('a constructor is its own space and channels', () => {
    const failures: string[] = [];
    for (const space of Object.keys(HEADS)) {
      const f = js(color(space));
      for (const [s, [a, b, c]] of CORPUS) {
        if (s !== space) continue;
        const got = f.run!({ a, b, c } as never);
        failures.push(
          ...compare(got, interpreted(color(space), { a, b, c }), 0).map(
            (m) => `${space}(${a}, ${b}, ${c}): ${m}`
          )
        );
      }
    }
    expect(failures).toEqual([]);
  });

  test.each(OPERATORS)('%s of a colour of each space', (label, op, exact) => {
    const failures: string[] = [];
    for (const space of Object.keys(HEADS)) {
      const json = op(color(space));
      const f = js(json);
      for (const [s, [a, b, c]] of CORPUS) {
        if (s !== space) continue;
        const got = f.run!({ a, b, c } as never);
        failures.push(
          ...compare(got, interpreted(json, { a, b, c }), exact ? 0 : 1e-12).map(
            (m) => `${label} of ${space}(${a}, ${b}, ${c}): ${m}`
          )
        );
      }
    }
    expect(failures).toEqual([]);
  });

  test('Color of a string is the colour of the interpreter, in its space', () => {
    for (const s of ['#ff8000', 'hsl(30 100% 50%)', 'oklch(50% 0.3 240)', 'red']) {
      const json = ['Color', `'${s}'`];
      expect(compare(js(json).run!({} as never), interpreted(json, {}), 0)).toEqual([]);
    }
    const json = ['ColorToString', ['Color', "'#100100'"], "'hsl'"];
    expect(js(json).run!({} as never)).toBe('hsl(3.8 100% 3.1%)');
    expect(interpreted(json, {})).toBe('hsl(3.8 100% 3.1%)');
  });
});

/** An `If` of an `Rgb` and an `Oklch`: a colour of either space. */
const MIXED = ['If', ['Greater', 'x', 0], ['Rgb', 'a', 'b', 'c'], ['Oklch', 0.6, 0.1, 200]];

describe('CE-1952 item B: a colour that can be of two spaces', () => {
  test('is the colour of the interpreter, in OKLCh, within 1e-12', () => {
    const f = js(MIXED);
    for (const x of [1, -1])
      for (const [s, [a, b, c]] of CORPUS) {
        if (s !== 'rgb') continue;
        const got = f.run!({ x, a, b, c } as never) as Color;
        expect(got.space).toBe('oklch');
        const want = interpreted(['AsOklch', MIXED], { x, a, b, c });
        expect(compare(got, want, 1e-12)).toEqual([]);
      }
  });

  test('a local that a loop writes with a colour of another space', () => {
    const json = [
      'Block',
      ['Declare', 'k', { str: 'unknown' }, ['Rgb', 'a', 'b', 'c']],
      ['Loop', ['Assign', 'k', ['Oklch', ['Divide', 'i', 10], 0.1, 'x']], ['Element', 'i', ['Range', 1, 'y']]],
      'k',
    ];
    const f = js(json);
    for (const y of [0, 3]) {
      const p = { a: 0.2, b: 0.4, c: 0.6, x: 120, y };
      const got = f.run!(p as never) as Color;
      expect(got.space).toBe('oklch');
      expect(compare(got, interpreted(['AsOklch', json], p), 1e-12)).toEqual([]);
    }
  });

  test('a list of colours of two spaces', () => {
    const json = ['List', ['Rgb', 'a', 'b', 'c'], ['Hsv', 30, 0.5, 0.5]];
    const got = js(json).run!({ a: 0.2, b: 0.4, c: 0.6 } as never) as Color[];
    expect(got.map((c) => c.space)).toEqual(['oklch', 'oklch']);
    got.forEach((c, k) =>
      expect(
        compare(c, interpreted(['AsOklch', json[k + 1]], { a: 0.2, b: 0.4, c: 0.6 }), 1e-12)
      ).toEqual([])
    );
  });

  test.each([
    ['AsHsv', ['AsHsv', MIXED]],
    ['AsHsl', ['AsHsl', MIXED]],
    ['ColorToString', ['ColorToString', MIXED]],
  ])('%s of it declines', (_, json) => {
    for (const f of [js, glsl])
      expect(failure(() => f(json))?.message).toMatch(/several spaces at run time/);
  });
});

describe('CE-1952 item B: the emitted JavaScript', () => {
  // A literal of an object: a key and a colon after a brace.
  const OBJECT = /\{\s*\w+\s*:/;

  test('the kernels make no colour object', () => {
    for (const json of [
      ['ColorDelta', ['Rgb', 'x', 'y', 0.2], ['AsOklch', ['Oklab', 'x', 0.1, 'y']]],
      ['At', ['ColorToColorspace', ['If', ['Greater', 'x', 0.5], ['Rgb', 'x', 'y', 0.2], ['Oklch', 0.6, 0.1, 200]], "'oklch'"], 1],
    ]) {
      const r = js(json);
      expect(r.code).not.toMatch(/_SYS\.color\(/);
      expect(r.code).not.toMatch(OBJECT);
      expect(r.preamble ?? '').not.toMatch(/_SYS\.color\(/);
      const p = { x: 0.7, y: 0.3 };
      expect(compare(r.run!(p as never), interpreted(json, p), 0)).toEqual([]);
    }
  });

  test('a colour string is the OKLab constants of its colour', () => {
    const json = ['ColorDelta', ['Rgb', 'x', 'y', 0.2], ['Color', "'#ff8000'"]];
    const r = js(json);
    const lab = oklchToOklabDoubles(...srgbToOklchDoubles(1, 128 / 255, 0));
    for (const x of lab) expect(r.code).toContain(String(x));
    const p = { x: 0.7, y: 0.3 };
    expect(compare(r.run!(p as never), interpreted(json, p), 0)).toEqual([]);
  });
});

/** Programs whose colour side is constants: the kernels of the runtime of it
 *  are computed when the code is compiled. */
const FOLDED: [string, Json][] = [
  ['AsOklab of a name of HSV constants', ['AsOklab', 'Cv']],
  ['ColorDelta with an HSL colour of constants', ['ColorDelta', ['Rgb', 'x', 'y', 0.2], ['Hsl', 30, 1, 0.5]]],
  ['ColorContrast with a GamutMap of constants', ['ColorContrast', ['Rgb', 'x', 'y', 0.2], ['GamutMap', ['Oklch', 0.7, 0.4, 30]]]],
  ['ColorContrast of two colours of constants', ['ColorContrast', ['Hsv', 30, 1, 1], ['Rgb', 1, 1, 1]]],
  ['GamutMap to Display-P3 of constants', ['AsOklch', ['GamutMap', ['Oklch', 0.7, 0.4, 30], "'display-p3'"]]],
  ['ContrastingColor of constants', ['ContrastingColor', ['Hsl', 200, 0.5, 0.3]]],
  ['AsHsl and AsHsv of constants', ['ColorDelta', ['AsHsl', ['Rgb', 0.2, 0.5, 0.9]], ['AsHsv', ['Oklab', 0.6, 0.1, 0]]]],
  ['Colormap of a constant position', ['AsOklab', ['Colormap', "'viridis'", 0.3]]],
];
ce.assign('Cv', ce.box(['Hsv', 270, 0.4, 0.95]));

describe('CE-1952 item B: a colour of constants is folded', () => {
  test.each(FOLDED)('%s: no kernel of the runtime at each call', (_, json) => {
    const r = js(json);
    // The per-call code makes no colour and converts none; a colour result
    // of constants is made once, in the preamble. The contrast of a colour
    // that reads an input is a call, which makes no colour.
    expect(r.code).not.toMatch(/_SYS\.color(To|GamutMap)?\(|_SYS\.colormap\(/);
    if (!JSON.stringify(json).includes('"x"'))
      expect(r.code).not.toMatch(/_SYS\.colorContrast\(/);
    expect(r.preambleOnce ?? '').not.toMatch(/_SYS\.color(To|GamutMap|Contrast)\(|_SYS\.colormap\(/);
    for (const p of [{ x: 0.7, y: 0.3 }, { x: 0.1, y: 0.9 }]) {
      const want = interpreted(json, p);
      expect(compare(r.run!(p as never), want, 1e-12)).toEqual([]);
    }
    // GLSL: the colour side is constants in the shader text.
    expect(glsl(json).code).not.toMatch(/_gpu_ir_(gamut_map|hsv|hsl|apca_y\(vec)/);
  });

  test('with constantFold: false, the kernels of the runtime are called', () => {
    for (const [json, call] of [
      [FOLDED[0][1], /_SYS\.colorTo\('rgb', 'hsv', 270, 0\.4, 0\.95\)/],
      [FOLDED[2][1], /_SYS\.colorGamutMap\('srgb', 'oklch', 0\.7, 0\.4, 30\)/],
    ] as const) {
      const r = compile(ce.box(json as never), { ...IR, constantFold: false });
      expect(r.code + (r.preambleOnce ?? '')).toMatch(call);
      const p = { x: 0.7, y: 0.3 };
      expect(compare(r.run!(p as never), interpreted(json, p), 1e-12)).toEqual([]);
    }
  });
});

describe('CE-1952 item B: a colour in a tuple that an If joins', () => {
  const tupleOf = (other: Json) => [
    'ColorToColorspace',
    ['At', ['If', ['Greater', 'x', 0], ['Tuple', ['Rgb', 'y', 0, 0], 0], ['Tuple', other, 1]], 1],
    { str: 'rgb' },
  ];

  // The field of the joined tuple has one type. With two spaces a read of
  // the field would convert the channels of one arm from the space of the
  // other: `(120, 1, 1)` read as sRGB where the colour is `(0, 1, 0)`.
  test('fields of two spaces decline', () => {
    expect(
      failure(() => js(tupleOf(['Hsv', 120, 1, 1])))?.message
    ).toMatch(/arms of two types/);
    expect(
      failure(() => glsl(tupleOf(['Oklch', 0.6, 0.2, 30])))
    ).toBeDefined();
  });

  test('fields of one space give the colour of the arm taken', () => {
    const json = tupleOf(['Rgb', 0, 'y', 0]);
    const r = js(json);
    for (const p of [
      { x: 1, y: 0.5 },
      { x: -1, y: 0.5 },
    ])
      expect(compare(r.run!(p as never), interpreted(json, p), 0)).toEqual([]);
  });
});

describe('CE-1952 item B: a kernel of the runtime of constant operands', () => {
  // With no folding in the lowering, the call is left in the program: the
  // printer computes it once, when the code is loaded, and every call of the
  // code shares the colour.
  test('is computed once when the code is loaded', () => {
    const json = ['AsOklab', ['Hsv', 270, 0.4, 0.95]];
    const r = compile(ce.box(json as never), { ...IR, constantFold: false });
    expect(r.preambleOnce ?? '').toMatch(/_SYS\.colorTo\('rgb', 'hsv', 270, 0\.4, 0\.95\)/);
    expect(r.code).not.toMatch(/_SYS\.colorTo\(/);
    expect(compare(r.run!({} as never), interpreted(json, {}), 1e-12)).toEqual([]);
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
    `  fragColor = vec4(${result === 'float' ? call : `${call}[${k}]`}, 0.0, 0.0, 0.0);`,
    '}',
  ].join('\n');
}

/** The chromatic colours of the corpus inside the gamut (a hue of a grey is
 *  noise in single precision). */
const CHROMATIC = CORPUS.filter((_, k) => k % 5 === 0);

(chromiumAvailable() ? describe : describe.skip)(
  'CE-1952 item B: the colour on GLSL, in WebGL2',
  () => {
    let driver: GlslDriver;
    beforeAll(async () => {
      driver = await GlslDriver.start();
    }, 60_000);
    afterAll(async () => driver?.stop());

    test('each operator within single precision of JavaScript, a vec4 in the space of the value', async () => {
      const items: {
        name: string;
        source: string;
        uniforms: Record<string, number>;
        expected: number;
      }[] = [];
      const ops = OPERATORS.filter(
        ([l]) => !l.startsWith('ColorToString')
      );
      for (const [label, op] of [['constructor', (c: Json) => c] as const, ...ops])
        for (const [space, [a, b, c]] of CHROMATIC) {
          const json = op(color(space));
          const v = js(json).run!({ a, b, c } as never) as unknown;
          const r = glsl(json);
          const scalar = typeof v === 'number';
          const tuple = Array.isArray(v);
          if (!scalar && !tuple) {
            expect(r.resultColorSpace).toBe((v as Color).space);
          } else expect(r.resultColorSpace).toBeUndefined();
          numbers(v).forEach((expected, k) =>
            items.push({
              name: `${label} of ${space}(${a}, ${b}, ${c}), element ${k}`,
              source: shader(r, k, scalar ? 'float' : tuple ? 'vec3' : 'vec4'),
              uniforms: { u_a: a, u_b: b, u_c: c },
              expected,
            })
          );
        }
      const values = await driver.evaluate(items);
      const failures: string[] = [];
      values.forEach((v, k) => {
        const { name, expected } = items[k];
        if (!v.ok) return failures.push(`${name}: ${v.log}`);
        // The gamut mapping searches the chroma to 1e-4, and the float32
        // round trip through OKLab is off by up to 5e-4 near a primary.
        if (!(Math.abs(v.value - expected) <= 2e-3 * Math.max(1, Math.abs(expected))))
          failures.push(`${name}: ${v.value} vs ${expected}`);
      });
      expect(failures).toEqual([]);
    }, 120_000);
  }
);
