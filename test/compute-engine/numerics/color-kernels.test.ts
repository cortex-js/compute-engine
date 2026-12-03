import {
  ACHROMATIC_CHROMA,
  DOUBLES,
  deltaOklab,
  deltaOklabDoubles,
  mixOklch,
  mixOklchDoubles,
  oklabToOklch,
  oklabToOklchDoubles,
  oklabToSrgb,
  oklabToSrgbDoubles,
  oklchToOklab,
  oklchToOklabDoubles,
  srgbToOklab,
  srgbToOklabDoubles,
  srgbToOklchDoubles,
} from '../../../src/compute-engine/numerics/color-kernels';
import type { Arithmetic } from '../../../src/compute-engine/numerics/color-kernels';

//
// The conversions among sRGB, OKLab and OKLCh, written once over an
// arithmetic (CE-1952, stage 2, item A of
// `docs/plans/2026-11-28-ce1952-stage2-implementation-plan.md`).
//

type Triple = [number, number, number];

function expectClose(actual: readonly number[], expected: readonly number[]) {
  expect(actual.length).toBe(expected.length);
  actual.forEach((x, i) => {
    if (Math.abs(x - expected[i]) > 1e-12)
      throw new Error(`[${actual}] is not within 1e-12 of [${expected}]`);
  });
}

/** sRGB colors (0-1 scale): in the gamut, outside it, grays, black, white. */
const SRGB: Triple[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0.5, 0],
  [0.2, 0.4, 0.6],
  [0.123456789, 0.987654321, 0.5],
  [0.003, 0.002, 0.04],
  [1.2, -0.1, 0.5],
  [-0.3, 0.2, 1.4],
  [0.5, 0.5, 0.5],
  [0, 0, 0],
  [1, 1, 1],
];

/** OKLab colors, some outside the sRGB gamut. */
const OKLAB: Triple[] = [
  [0.7, 0.1, 0.1],
  [0.5, -0.2, 0.05],
  [0.9, 0.3, 0.3],
  [0.4, 0, -0.1],
  [0.62, -0.1, 0.0001],
  [0.3, 0.02, -0.25],
];

describe('ROUND TRIPS', () => {
  test.each(SRGB)('sRGB (%p, %p, %p) to OKLab and back', (r, g, b) => {
    expectClose(oklabToSrgbDoubles(...srgbToOklabDoubles(r, g, b)), [r, g, b]);
  });

  test.each(OKLAB)('OKLab (%p, %p, %p) to sRGB and back', (L, a, b) => {
    expectClose(srgbToOklabDoubles(...oklabToSrgbDoubles(L, a, b)), [L, a, b]);
  });

  test.each(OKLAB)('OKLab (%p, %p, %p) to OKLCh and back', (L, a, b) => {
    expectClose(oklchToOklabDoubles(...oklabToOklchDoubles(L, a, b)), [L, a, b]);
  });

  test.each([
    [0.7, 0.15, 30],
    [0.5, 0.3, 240],
    [0.2, 0.05, 359.5],
  ])('OKLCh (%p, %p, %p) to OKLab and back', (L, C, H) => {
    expectClose(oklabToOklchDoubles(...oklchToOklabDoubles(L, C, H)), [L, C, H]);
  });
});

describe('KNOWN VALUES', () => {
  test('sRGB red is OKLCh (0.628, 0.258, 29.23)', () => {
    expectClose(srgbToOklchDoubles(1, 0, 0), [
      0.6279553606145515, 0.25768330773615683, 29.2338851923426,
    ]);
  });

  test('white has the lightness 1 and a chroma of a gray', () => {
    const [L, C] = srgbToOklchDoubles(1, 1, 1);
    expect(Math.abs(L - 1)).toBeLessThan(1e-7);
    expect(C).toBeLessThan(ACHROMATIC_CHROMA);
  });

  test('black is OKLCh (0, 0, 0)', () => {
    expect(srgbToOklchDoubles(0, 0, 0)).toEqual([0, 0, 0]);
  });

  test('an sRGB gray has a chroma under ACHROMATIC_CHROMA', () => {
    expect(srgbToOklchDoubles(0.5, 0.5, 0.5)[1]).toBeLessThan(
      ACHROMATIC_CHROMA
    );
  });

  test('an OKLab gray has the hue 0, also with signed zeros', () => {
    expect(oklabToOklchDoubles(0.5, 0, 0)).toEqual([0.5, 0, 0]);
    expect(oklabToOklchDoubles(0.5, -0, 0)[2]).toBe(0);
    expect(oklabToOklchDoubles(0.5, -0, -0)[2]).toBe(0);
    expect(Object.is(oklabToOklchDoubles(0.5, 0.1, -0)[2], 0)).toBe(true);
  });

  test('the hue of a = -0.1, b = 0 is 180', () => {
    expect(oklabToOklchDoubles(0.5, -0.1, 0)[2]).toBe(180);
    expect(oklabToOklchDoubles(0.5, -0.1, -0)[2]).toBe(180);
  });

  test('a negative angle is a hue in [0, 360)', () => {
    const [, , H] = oklabToOklchDoubles(0.5, 0.1, -0.1);
    expect(H).toBeCloseTo(315, 12);
  });

  test('white and black are about 1 apart', () => {
    const d = deltaOklabDoubles(
      srgbToOklabDoubles(1, 1, 1),
      srgbToOklabDoubles(0, 0, 0)
    );
    expect(Math.abs(d - 1)).toBeLessThan(1e-7);
  });
});

describe('THE SNAP OF A CHANNEL', () => {
  test('a channel within 1e-12 of 0 or 1 is that bound', () => {
    expect(oklabToSrgbDoubles(...srgbToOklabDoubles(1, 0, 0))).toEqual([
      1, 0, 0,
    ]);
    expect(oklabToSrgbDoubles(...srgbToOklabDoubles(1, 1, 1))).toEqual([
      1, 1, 1,
    ]);
    expect(oklabToSrgbDoubles(...srgbToOklabDoubles(5e-13, 0, 0))[0]).toBe(0);
  });

  test('a channel farther than 1e-12 from 0 and 1 is kept', () => {
    const [r] = oklabToSrgbDoubles(...srgbToOklabDoubles(1e-10, 0, 0));
    expect(r).not.toBe(0);
    expect(Math.abs(r - 1e-10)).toBeLessThan(1e-15);
    const [r2] = oklabToSrgbDoubles(...srgbToOklabDoubles(1.2, 0, 0));
    expect(Math.abs(r2 - 1.2)).toBeLessThan(1e-12);
  });
});

describe('THE MIX', () => {
  const red: [number, number, number, number] = [
    ...srgbToOklchDoubles(1, 0, 0),
    1,
  ];
  const blue: [number, number, number, number] = [
    ...srgbToOklchDoubles(0, 0, 1),
    0.5,
  ];
  const white: [number, number, number, number] = [
    ...srgbToOklchDoubles(1, 1, 1),
    1,
  ];

  test('the ends of the mix are the two colors', () => {
    expectClose(mixOklchDoubles(red, blue, 0), red);
    expectClose(mixOklchDoubles(red, blue, 1), blue);
  });

  test('the hue takes the shorter way around the wheel', () => {
    const a: [number, number, number, number] = [0.5, 0.1, 350, 1];
    const b: [number, number, number, number] = [0.5, 0.1, 10, 1];
    expectClose(mixOklchDoubles(a, b, 0.25), [0.5, 0.1, 355, 1]);
    expectClose(mixOklchDoubles(a, b, 0.75), [0.5, 0.1, 5, 1]);
    expectClose(mixOklchDoubles(b, a, 0.75), [0.5, 0.1, 355, 1]);
  });

  test('a gray takes the hue of the other color', () => {
    expect(mixOklchDoubles(red, white, 0.5)[2]).toBe(red[2]);
    expect(mixOklchDoubles(white, red, 0.5)[2]).toBe(red[2]);
  });

  test('the alpha is mixed', () => {
    expect(mixOklchDoubles(red, blue, 0.5)[3]).toBe(0.75);
  });
});

describe('NAN', () => {
  test('a NaN channel gives NaN', () => {
    expect(srgbToOklabDoubles(NaN, 0, 0).every(Number.isNaN)).toBe(true);
    expect(oklabToSrgbDoubles(NaN, 0, 0).every(Number.isNaN)).toBe(true);
    expect(oklchToOklabDoubles(0.5, NaN, 30).slice(1).every(Number.isNaN)).toBe(
      true
    );
    expect(Number.isNaN(oklchToOklabDoubles(NaN, 0.1, 30)[0])).toBe(true);
    expect(
      Number.isNaN(deltaOklabDoubles([NaN, 0, 0], srgbToOklabDoubles(1, 0, 0)))
    ).toBe(true);
    expect(Number.isNaN(mixOklchDoubles([NaN, 0.1, 0, 1], [0.5, 0.1, 0, 1], 0.5)[0])).toBe(true);
  });

  test('the hue of a NaN OKLab color is 0, as `@arnog/colors` reads it', () => {
    const [L, C, H] = oklabToOklchDoubles(0.5, NaN, 0.1);
    expect(L).toBe(0.5);
    expect(Number.isNaN(C)).toBe(true);
    expect(H).toBe(0);
  });
});

// An arithmetic that is not doubles: each value is the text of a JavaScript
// expression, and each operation is recorded. Evaluating the text gives the
// doubles of `DOUBLES`, as an arithmetic that emits code must.
type Recorder = Arithmetic<string, string> & { ops: string[] };

function recorder(): Recorder {
  const ops: string[] = [];
  const op =
    (name: string, f: (...xs: string[]) => string) =>
    (...xs: string[]) => {
      ops.push(name);
      return f(...xs);
    };
  return {
    ops,
    constant: (x) => (Object.is(x, -0) ? '(-0)' : `(${String(x)})`),
    add: op('add', (a, b) => `(${a} + ${b})`),
    sub: op('sub', (a, b) => `(${a} - ${b})`),
    mul: op('mul', (a, b) => `(${a} * ${b})`),
    div: op('div', (a, b) => `(${a} / ${b})`),
    abs: op('abs', (a) => `Math.abs(${a})`),
    sqrt: op('sqrt', (a) => `Math.sqrt(${a})`),
    cbrt: op('cbrt', (a) => `Math.cbrt(${a})`),
    pow: op('pow', (a, b) => `Math.pow(${a}, ${b})`),
    sin: op('sin', (a) => `Math.sin(${a})`),
    cos: op('cos', (a) => `Math.cos(${a})`),
    atan2: op('atan2', (y, x) => `Math.atan2(${y}, ${x})`),
    less: op('less', (a, b) => `(${a} < ${b})`),
    lessEqual: op('lessEqual', (a, b) => `(${a} <= ${b})`),
    select: (c, then, otherwise) => {
      ops.push('select');
      return `(${c} ? ${then()} : ${otherwise()})`;
    },
  };
}

/** The doubles of the expressions `texts` of the variables `x`, `y`, `z`. */
function run(texts: string[], x: number, y: number, z: number): number[] {
  return new Function('x', 'y', 'z', `return [${texts.join(', ')}];`)(
    x,
    y,
    z
  ) as number[];
}

describe('AN ARITHMETIC THAT IS NOT DOUBLES', () => {
  test('the sRGB to OKLCh conversion as text gives the same doubles', () => {
    const m = recorder();
    const texts = oklabToOklch(m, ...srgbToOklab(m, 'x', 'y', 'z'));
    for (const c of SRGB)
      expect(run(texts, ...c)).toEqual(
        oklabToOklch(DOUBLES, ...srgbToOklab(DOUBLES, ...c))
      );
    expect(m.ops).toContain('cbrt');
    expect(m.ops).toContain('atan2');
  });

  test('the OKLCh to sRGB conversion as text gives the same doubles', () => {
    const m = recorder();
    const texts = oklabToSrgb(m, ...oklchToOklab(m, 'x', 'y', 'z'));
    for (const c of [
      [0.7, 0.15, 30],
      [0.6279553606145515, 0.25768330773615683, 29.2338851923426],
      [0.9, 0.4, 150],
      [0, 0, 0],
    ] as Triple[])
      expect(run(texts, ...c)).toEqual(
        oklabToSrgb(DOUBLES, ...oklchToOklab(DOUBLES, ...c))
      );
  });

  test('a cube is two products, not a power', () => {
    const m = recorder();
    const pows: string[] = [];
    const pow = m.pow;
    m.pow = (a, b) => {
      pows.push(b);
      return pow(a, b);
    };
    oklabToSrgb(m, 'x', 'y', 'z');
    srgbToOklab(m, 'x', 'y', 'z');
    // The only powers are those of the transfer function.
    expect(new Set(pows)).toEqual(new Set([`(${1 / 2.4})`, '(2.4)']));
  });

  test('the mix and the distance as text give the same doubles', () => {
    const m = recorder();
    const mix = mixOklch(m, ['(0.5)', '(0.1)', 'x', '(1)'], ['(0.7)', 'y', '(10)', '(0.5)'], 'z');
    const delta = deltaOklab(m, ['x', '(0.1)', '(0.2)'], ['(0.4)', 'y', 'z']);
    for (const [x, y, z] of [
      [350, 0.2, 0.25],
      [100, 0.0000001, 0.5],
      [20, 0.3, 0.9],
    ] as Triple[]) {
      expect(run(mix, x, y, z)).toEqual(
        mixOklch(DOUBLES, [0.5, 0.1, x, 1], [0.7, y, 10, 0.5], z)
      );
      expect(run([delta], x / 1000, y, z)).toEqual([
        deltaOklab(DOUBLES, [x / 1000, 0.1, 0.2], [0.4, y, z]),
      ]);
    }
  });
});
