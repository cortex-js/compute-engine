/**
 * The `color` cell of a mutable array (CE-1952 stage 3,
 * `docs/plans/2026-11-28-ce1952-color-fields-and-cell.md`, section 6): an
 * `array<color>` stores four bytes R, G, B, A of sRGB for each cell, in one
 * `Uint8Array`, the storage of the tuple cell of four bytes.
 *
 * - The host: `ce.array(bytes, "color")` adopts the bytes (6.5).
 * - The interpreter: a read is `Rgb(r/255, g/255, b/255, a/255)` with no
 *   alpha operand for the byte 255, `Rgb(NaN, NaN, NaN)` out of range
 *   (6.2); a store converts to sRGB and stores `floor(255 v + 0.5)` clipped,
 *   0 for NaN (6.3).
 * - Compiled JavaScript stores the interpreter's bytes, and the three rules
 *   of 6.4 show in the emitted code.
 * - GLSL reads an `array<color>` input from a normalized and from an
 *   integer texture (6.6), in WebGL2 through
 *   `scripts/glsl-check/glsl-driver.ts` (skipped without the browser).
 */

import { existsSync } from 'node:fs';
import { ComputeEngine, isMutableArray } from '../../../src/compute-engine';
import type { ArrayInterface, Expression } from '../../../src/compute-engine';
import { compile } from '../../../src/compile';
import { executeEpsil } from '../../../src/epsil';
import { GlslDriver } from '../../../scripts/glsl-check/glsl-driver';
import {
  channelByte,
  colorCellBytes,
} from '../../../src/compute-engine/numerics/color-conversion';

const SPACES = ['rgb', 'hsl', 'hsv', 'oklab', 'oklch'] as const;
type Space = (typeof SPACES)[number];
const HEAD: Record<Space, string> = {
  rgb: 'Rgb',
  hsl: 'Hsl',
  hsv: 'Hsv',
  oklab: 'Oklab',
  oklch: 'Oklch',
};

function run(ce: ComputeEngine, source: string): Expression {
  const r = executeEpsil(ce, source);
  const error = r.diagnostics.find((d) => d.severity === 'error');
  if (error) throw new Error(`${source}: ${error.message}`);
  return r.value!;
}

function asArray(x: Expression): Expression & ArrayInterface {
  if (!isMutableArray(x)) throw new Error(`no array: ${x.toString()}`);
  return x;
}

/** The error code of an error expression, or `undefined`. */
function errorCode(x: Expression | undefined): string | undefined {
  if (x === undefined || x.operator !== 'Error') return undefined;
  const code = (x.json as any)?.[1];
  return (typeof code === 'string' ? code : code?.[1])?.replace(/'/g, '');
}

/** An engine with `px`, an `array<color>` of `n` cells on `bytes`. */
function engineWith(bytes: Uint8Array): ComputeEngine {
  const ce = new ComputeEngine();
  ce.assign('px', ce.array(bytes, 'color') as never);
  return ce;
}

/** The compiled JavaScript of the function `name` of `ce`. */
function compiled(ce: ComputeEngine, name: string) {
  const c = compile(ce.expr(name).evaluate() as never, {
    to: 'javascript',
    fallback: false,
  } as never) as {
    success: boolean;
    code: string;
    run: (...args: unknown[]) => unknown;
  };
  expect(c.success).toBe(true);
  return c;
}

/** The interpreter's store of the colour `head(c0, c1, c2[, alpha])` in the
 *  cell 1 of `px`, through `Assign(At(px, 1), …)`. */
function interpretedStore(
  ce: ComputeEngine,
  head: string,
  channels: readonly number[]
): void {
  const color = ce.function(
    head,
    channels.map((x) => ce.number(x))
  );
  const r = ce
    .function('Assign', [ce.function('At', [ce.symbol('px'), ce.number(1)]), color])
    .evaluate();
  if (errorCode(r) !== undefined) throw new Error(r.toString());
}

/** The channel values of the corpus: every level, every half level, values
 *  just under and just over a half, values outside 0..1. */
const VALUES: number[] = (() => {
  const xs: number[] = [];
  for (let k = 0; k < 256; k++) xs.push(k / 255);
  for (let k = 0; k < 255; k++) {
    const h = (k + 0.5) / 255;
    xs.push(h, h - 2 ** -52 * h, h + 2 ** -52 * h, (k + 0.4999999) / 255, (k + 0.5000001) / 255);
  }
  xs.push(-0.1, -1e-9, -5, 1 + 1e-9, 1.2, 7, 0.3, 0.7);
  return xs;
})();

/** The channels of a colour of `space` from three values of the corpus, in
 *  the ranges of the channels of the space. */
function channelsOf(space: Space, x: number, y: number, z: number): number[] {
  switch (space) {
    case 'rgb':
      return [x, y, z];
    case 'hsl':
    case 'hsv':
      return [x * 360, y, z];
    case 'oklab':
      return [x, (y - 0.5) * 0.5, (z - 0.5) * 0.5];
    case 'oklch':
      return [x, y * 0.4, z * 360];
  }
}

describe('THE HOST', () => {
  test('ce.array(bytes, "color") adopts the bytes, four for each cell', () => {
    const bytes = new Uint8Array(16);
    const ce = engineWith(bytes);
    const a = asArray(ce.expr('px').evaluate());
    expect(a.cells).toBe(bytes);
    expect(a.count).toBe(4);
    expect(a.cellType.toString()).toBe('color');
    expect(a.type.toString()).toBe('array<color>');
    // A store through the engine shows in the bytes.
    const v0 = a.version;
    run(ce, 'px[2] = rgb(1, 0.5, 0)');
    expect([...bytes.slice(4, 8)]).toEqual([255, 128, 0, 255]);
    expect(a.version).toBe(v0 + 1);
    // A write of the host, then noteStore(), shows in a read.
    bytes.set([0, 51, 255, 128], 8);
    a.noteStore();
    expect(run(ce, 'px[3]').json).toEqual(['Rgb', 0, 0.2, 1, 128 / 255]);
    // A fetch of markStale() shows in the next read.
    a.markStale((x) => (x.cells as Uint8Array).set([255, 255, 255, 255], 0));
    expect(a.stale).toBe(true);
    expect(run(ce, 'px[1]').json).toEqual(['Rgb', 1, 1, 1]);
    expect(a.stale).toBe(false);
  });

  test('a length that is not a multiple of 4 is refused, as for the tuple cell', () => {
    const ce = new ComputeEngine();
    expect(() => ce.array(new Uint8Array(5), 'color')).toThrow(
      /holds 4 bytes for each cell: its length, 5, is not a multiple of 4/
    );
    expect(() => ce.array(new Float64Array(4), 'color')).toThrow(TypeError);
  });

  test('swapCells() exchanges the bytes, and a store writes the new ones', () => {
    const first = new Uint8Array(8);
    const ce = engineWith(first);
    const a = asArray(ce.expr('px').evaluate());
    const second = new Uint8Array(8);
    expect(a.swapCells(second)).toBe(first);
    run(ce, 'px[1] = rgb(0, 0, 1)');
    expect([...second.slice(0, 4)]).toEqual([0, 0, 255, 255]);
    expect([...first.slice(0, 4)]).toEqual([0, 0, 0, 0]);
    // A compiled store writes the cells that the array holds now.
    run(ce, 'let put = (c: real) => do { px[2] = rgb(c, 0, 0); 0 }');
    const put = compiled(ce, 'put');
    put.run(1);
    expect([...second.slice(4, 8)]).toEqual([255, 0, 0, 255]);
    a.swapCells(first);
    put.run(0.5);
    expect([...first.slice(4, 8)]).toEqual([128, 0, 0, 255]);
  });

  test('Swap exchanges the cells and their clamped views, in compiled code too', () => {
    const ce = engineWith(new Uint8Array(4));
    const b = new Uint8Array(4);
    ce.assign('qx', ce.array(b, 'color') as never);
    run(
      ce,
      'let f = (c: real) => do { swap(px, qx); px[1] = rgb(c, c, c); 0 }'
    );
    compiled(ce, 'f').run(1);
    expect([...b]).toEqual([255, 255, 255, 255]);
  });

  test('toMathJson({ objects }) gives the reference form; the default form lists the colours', () => {
    const ce = engineWith(new Uint8Array([255, 0, 0, 255, 0, 0, 0, 0]));
    const a = asArray(ce.expr('px').evaluate());
    expect(
      a.toMathJson({ objects: (v) => (v === a ? ['HostRaster', 1] : undefined) })
    ).toEqual(['HostRaster', 1]);
    expect(a.toMathJson({ objects: () => undefined })).toEqual([
      'Object',
      ['List', ['Rgb', 1, 0, 0], ['Rgb', 0, 0, 0, 0]],
      "'array<color>'",
    ]);
  });
});

describe('THE INTERPRETER', () => {
  test('a read is Rgb of machine numbers, with no alpha operand for the byte 255', () => {
    const ce = engineWith(new Uint8Array([255, 128, 0, 255, 1, 2, 3, 4]));
    const c = run(ce, 'px[1]');
    expect(c.operator).toBe('Rgb');
    expect(c.nops).toBe(3);
    expect(c.ops!.map((x) => x.re)).toEqual([1, 128 / 255, 0]);
    expect(run(ce, 'px[1].g').re).toBe(128 / 255);
    expect(run(ce, 'px[2]').json).toEqual([
      'Rgb',
      1 / 255,
      2 / 255,
      3 / 255,
      4 / 255,
    ]);
    expect(run(ce, 'px[-1].alpha').re).toBe(4 / 255);
  });

  test('a read out of range is Rgb(NaN, NaN, NaN), which matches no colour', () => {
    const ce = engineWith(new Uint8Array(8));
    expect(run(ce, 'px[3]').toString()).toBe('Rgb(NaN, NaN, NaN)');
    expect(run(ce, 'px[0]').toString()).toBe('Rgb(NaN, NaN, NaN)');
    expect(run(ce, 'px[-3]').toString()).toBe('Rgb(NaN, NaN, NaN)');
    expect(run(ce, 'px[3] == rgb(0, 0, 0)').symbol).toBe('False');
  });

  test('a store of a colour of each of the five spaces converts it to sRGB', () => {
    const ce = engineWith(new Uint8Array(4));
    const bytes = asArray(ce.expr('px').evaluate()).cells as Uint8Array;
    for (const [program, expected] of [
      ['rgb(1, 0.5, 0)', [255, 128, 0, 255]],
      ['hsl(120, 1, 0.5)', [0, 255, 0, 255]],
      ['hsv(240, 1, 1)', [0, 0, 255, 255]],
      ['oklab(1, 0, 0)', [255, 255, 255, 255]],
      ['oklch(0, 0, 0)', [0, 0, 0, 255]],
      // An alpha, as written.
      ['rgb(0.1, 0.3, 0.7, 0.5)', [26, 77, 179, 128]],
      ['hsl(0, 1, 0.5, 0.25)', [255, 0, 0, 64]],
      // Outside the gamut: clipped channel by channel, not gamut mapped.
      ['rgb(1.5, -0.25, 0.5)', [255, 0, 128, 255]],
      ['oklch(0.7, 0.4, 30)', [255, 0, 0, 255]],
      // A NaN channel stores 0; of another space, every channel is NaN.
      ['rgb(NaN, 0.5, 1)', [0, 128, 255, 255]],
      ['oklch(NaN, 0.1, 30)', [0, 0, 0, 255]],
      ['rgb(1, 1, 1, NaN)', [255, 255, 255, 0]],
    ] as const) {
      run(ce, `px[1] = ${program}`);
      expect([program, ...bytes]).toEqual([program, ...expected]);
    }
    // The bytes of `oklch(0.7, 0.4, 30)` clip its sRGB channels: r is 1.32.
    expect(run(ce, 'oklch(0.7, 0.4, 30).r').re).toBeGreaterThan(1.3);
  });

  test('after a[i] = c, a[i].hex is c.hex, and a[i].matches(c, 1/255) holds', () => {
    const ce = engineWith(new Uint8Array(4));
    for (const c of [
      'rgb(0.1, 0.3, 0.7)',
      'rgb(1, 0.5, 0)',
      'rgb(0.2, 0.4, 0.6, 0.5)',
      'hsl(30, 1, 0.5)',
      'hsv(200, 0.5, 0.25)',
      'oklch(0.7, 0.1, 140)',
      'oklab(0.5, 0.05, -0.05)',
      'color("#1a4db3")',
      'rgb255(12, 34, 56)',
    ]) {
      run(ce, `let c = ${c}\npx[1] = c`);
      expect([c, run(ce, 'px[1].hex').string]).toEqual([
        c,
        run(ce, 'c.hex').string,
      ]);
      expect([c, run(ce, 'px[1].matches(c, 1/255)').symbol]).toEqual([
        c,
        'True',
      ]);
    }
    // A colour of an 8-bit form is equal to the cell.
    run(ce, 'px[1] = rgb255(12, 34, 56)');
    expect(run(ce, 'px[1] == rgb255(12, 34, 56)').symbol).toBe('True');
  });

  test('a[j] = a[i] copies the cell', () => {
    const ce = engineWith(new Uint8Array([1, 2, 3, 4, 0, 0, 0, 0]));
    const bytes = asArray(ce.expr('px').evaluate()).cells as Uint8Array;
    run(ce, 'px[2] = px[1]');
    expect([...bytes]).toEqual([1, 2, 3, 4, 1, 2, 3, 4]);
  });

  test('ArrayFrom(colors, "color") stores each colour by the rule of the store', () => {
    const ce = new ComputeEngine();
    const a = asArray(
      run(ce, 'arrayFrom([rgb(1, 0.5, 0), hsl(0, 1, 0.5, 0.5), oklch(0.7, 0.4, 30)], "color")')
    );
    expect([...(a.cells as Uint8Array)]).toEqual([
      255, 128, 0, 255, 255, 0, 0, 128, 255, 0, 0, 255,
    ]);
    const b = asArray(run(ce, 'arrayFrom(repeat(color("white"), 3), "color")'));
    expect([...(b.cells as Uint8Array)]).toEqual(Array(12).fill(255));
  });

  test('a store of a value that is not a colour is incompatible-type', () => {
    const ce = engineWith(new Uint8Array(4));
    expect(errorCode(run(ce, 'px[1] = 3'))).toBe('incompatible-type');
    expect(errorCode(run(ce, 'px[1] = "red"'))).toBe('incompatible-type');
    expect(errorCode(run(ce, 'px[1] = (1, 0, 0)'))).toBe('incompatible-type');
    expect(errorCode(run(ce, 'arrayFrom([1, 2], "color")'))).toBe(
      'incompatible-type'
    );
  });

  test('an array<any> keeps each colour as written', () => {
    const ce = new ComputeEngine();
    const a = run(ce, 'let a = arrayFrom([oklch(0.7, 0.1, 30)], "any")\na[1]');
    expect(a.json).toEqual(['Oklch', 0.7, 0.1, 30]);
  });
});

describe('THE BYTES OF THE INTERPRETER AND OF COMPILED JAVASCRIPT', () => {
  test('a read then a store keeps each of the 256 values of a byte', () => {
    const bytes = new Uint8Array(4 * 256);
    for (let k = 0; k < 256; k++) bytes.set([k, 255 - k, k, 255 - k], 4 * k);
    const original = bytes.slice();
    const ce = engineWith(bytes);
    // Interpreted: a store of the colour read, which is not the same cell.
    run(ce, 'for k in 1..256 { let c = px[k]; px[k] = rgb(c.r, c.g, c.b, c.alpha) }');
    expect([...bytes]).toEqual([...original]);
    // Compiled, through the general rule (the fields read and the colour
    // made again) and through the copy of rule 1.
    run(
      ce,
      `let f = (t: integer) => do { for k in 1..256 { let c = px[k]; px[k] = rgb(c.r + 0 * t, c.g, c.b, c.alpha) }; 0 }
let g = (t: integer) => do { for k in 1..256 { px[k] = px[k] }; 0 }`
    );
    const f = compiled(ce, 'f');
    expect(f.code).toContain('Math.floor(255 *');
    f.run(0);
    expect([...bytes]).toEqual([...original]);
    compiled(ce, 'g').run(0);
    expect([...bytes]).toEqual([...original]);
  });

  test.each(SPACES)(
    'the same four bytes for a corpus of colours of %s, at the half levels too',
    (space) => {
      const head = HEAD[space];
      const interp = new Uint8Array(4);
      const ceI = engineWith(interp);
      const comp = new Uint8Array(4);
      const ceC = engineWith(comp);
      run(
        ceC,
        `let f = (x: real, y: real, z: real, w: real) => do { px[1] = ${space}(x, y, z, w); 0 }`
      );
      const f = compiled(ceC, 'f');
      const failures: string[] = [];
      const n = VALUES.length;
      for (let k = 0; k < n; k++) {
        const channels = [
          ...channelsOf(space, VALUES[k], VALUES[(k * 7 + 3) % n], VALUES[(k * 13 + 5) % n]),
          VALUES[(k * 5 + 1) % n],
        ];
        interpretedStore(ceI, head, channels);
        f.run(...channels);
        const expected = colorCellBytes(
          space,
          channels[0],
          channels[1],
          channels[2],
          channels[3]
        );
        if (
          [...interp].join() !== [...comp].join() ||
          [...interp].join() !== expected.join()
        )
          failures.push(
            `${head}(${channels.join(', ')}): ${[...interp]} ${[...comp]} ${expected}`
          );
      }
      expect(failures).toEqual([]);
    }
  );

  test('NaN, a negative value and a value over 1, as constants and as computed', () => {
    for (const program of [
      'rgb(NaN, 0.5, 1)',
      'rgb(0.3, 0.7, 1.2, 0.5)',
      'rgb(-0.2, 2, 0.5 / 255, 1.5 / 255)',
      'hsl(30, 2, 0.5, NaN)',
      'oklch(NaN, 0.1, 30)',
      'rgb(0 / s, 1, 1)',
      'rgb(s - 1, s, s * 2)',
    ]) {
      const interp = new Uint8Array(4);
      const ceI = engineWith(interp);
      run(ceI, `let s = 0\npx[1] = ${program}`);
      const comp = new Uint8Array(4);
      const ceC = engineWith(comp);
      run(ceC, `let f = (s: real) => do { px[1] = ${program}; 0 }`);
      compiled(ceC, 'f').run(0);
      expect([program, ...comp]).toEqual([program, ...interp]);
    }
  });

  test('channelByte rounds half up and clips, 0 for NaN', () => {
    expect(channelByte(0.5 / 255)).toBe(1);
    expect(channelByte(0.3)).toBe(77);
    expect(channelByte(0.7)).toBe(179);
    expect(channelByte(-1)).toBe(0);
    expect(channelByte(2)).toBe(255);
    expect(channelByte(Infinity)).toBe(255);
    expect(channelByte(-Infinity)).toBe(0);
    expect(channelByte(NaN)).toBe(0);
    for (let b = 0; b < 256; b++) expect(channelByte(b / 255)).toBe(b);
  });
});

describe('A CHANNEL OF A CELL IS THE BYTE DIVIDED BY 255', () => {
  // Not the byte times 1/255, which has another last digit for 24 bytes:
  // in compiled code a channel scaled back is the byte, and the channel is
  // that of `rgb255()`. (The interpreter multiplies the decimal value of
  // the machine number with more digits than a double has, so its
  // `px[i].r * 255` is under the byte for some bytes with either read: the
  // precision of the target, `docs/COMPILATION-MODEL.md`.)
  const bytes = new Uint8Array(4 * 256);
  for (let b = 0; b < 256; b++) bytes.set([b, b, b, b], 4 * b);
  const ce = engineWith(bytes);
  run(
    ce,
    `let level = (i: integer) => floor(px[i].r * 255)
let levelOfAlpha = (i: integer) => floor(px[i].alpha * 255)
let sameAsRgb255 = (i: integer) => px[i].g == rgb255(0, i - 1, 0).g`
  );

  test('the interpreter and compiled code read the same channel', () => {
    run(ce, 'let green = (i: integer) => px[i].g');
    const green = compiled(ce, 'green');
    for (let b = 0; b < 256; b++) {
      expect([b, green.run(b + 1)]).toEqual([b, b / 255]);
      expect([b, run(ce, `px[${b + 1}].g`).re]).toEqual([b, b / 255]);
    }
  });

  test('compiled, floor(c.r * 255) is the byte of the cell, for each byte', () => {
    const level = compiled(ce, 'level');
    const alpha = compiled(ce, 'levelOfAlpha');
    for (let b = 0; b < 256; b++)
      expect([b, level.run(b + 1), alpha.run(b + 1)]).toEqual([b, b, b]);
  });

  test('compiled, the channel of a cell is the channel of rgb255()', () => {
    const same = compiled(ce, 'sameAsRgb255');
    for (let b = 0; b < 256; b++)
      expect([b, same.run(b + 1)]).toEqual([b, true]);
  });
});

describe('THE RULES OF THE COMPILED CODE (6.4)', () => {
  const bytes = new Uint8Array([
    255, 255, 255, 255, 77, 77, 77, 255, 1, 2, 3, 4, 0, 0, 0, 0,
  ]);
  const ce = engineWith(bytes);
  run(
    ce,
    `let copy = (i: integer, j: integer) => do { px[j] = px[i]; 0 }
let copyLocal = (i: integer, j: integer) => do { let c = px[i]; px[j] = c; 0 }
let isWhite = (i: integer) => px[i] == color("white")
let notWhite = (i: integer) => px[i] != color("white")
let isLevel = (i: integer) => px[i] == rgb255(77, 77, 77)
let isGray = (i: integer) => px[i] == rgb(0.3, 0.3, 0.3)
let notGray = (i: integer) => px[i] != rgb(0.3, 0.3, 0.3)
let paint = (i: integer) => do { px[i] = hsl(210, 0.5, 0.3, 0.5); 0 }`
  );

  test('a copy of a cell is four byte reads and four stores, with no product', () => {
    for (const name of ['copy', 'copyLocal']) {
      const c = compiled(ce, name);
      expect(c.code).not.toMatch(/\/ 255/);
      expect(c.code).not.toContain('Math.floor');
      expect(c.code).not.toContain('_SYS.color(');
      bytes.set([9, 8, 7, 6], 12);
      c.run(3, 4);
      expect([...bytes.slice(12, 16)]).toEqual([1, 2, 3, 4]);
      // Out of range, the interpreter's Rgb(NaN, NaN, NaN): the bytes 0, 0,
      // 0 and 255.
      c.run(9, 4);
      expect([...bytes.slice(12, 16)]).toEqual([0, 0, 0, 255]);
    }
    const interp = new Uint8Array(8);
    run(engineWith(interp), 'px[2] = px[5]');
    expect([...interp.slice(4, 8)]).toEqual([0, 0, 0, 255]);
  });

  test('a test against a constant of an 8-bit form is a test of the four bytes', () => {
    for (const [name, expected] of [
      ['isWhite', [true, false, false, false, false]],
      ['notWhite', [false, true, true, true, true]],
      ['isLevel', [false, true, false, false, false]],
    ] as const) {
      const c = compiled(ce, name);
      expect(c.code).not.toMatch(/\/ 255/);
      expect(c.code).not.toContain('Math.abs');
      expect(c.code).not.toContain('_SYS.color(');
      expect([name, ...[1, 2, 3, 4, 5].map((i) => c.run(i))]).toEqual([
        name,
        ...expected,
      ]);
      // The interpreter's value.
      for (const i of [1, 2, 3, 4, 5])
        expect([name, i, run(ce, `${name}(${i})`).symbol]).toEqual([
          name,
          i,
          expected[i - 1] ? 'True' : 'False',
        ]);
    }
  });

  test('a test against a constant with no 8-bit form is the constant false', () => {
    const is = compiled(ce, 'isGray');
    expect(is.code).toMatch(/return false;/);
    expect([1, 2, 3, 4].map((i) => is.run(i))).toEqual([false, false, false, false]);
    const not = compiled(ce, 'notGray');
    expect(not.code).toMatch(/return true;/);
    // The interpreter: the cell 2 holds 77, and 0.3 is the level 76.5.
    expect(run(ce, 'isGray(2)').symbol).toBe('False');
    expect(run(ce, 'notGray(2)').symbol).toBe('True');
  });

  test('a constant stored is its four bytes, computed when the code is compiled', () => {
    const c = compiled(ce, 'paint');
    expect(c.code).not.toContain('Math.floor');
    expect(c.code).not.toContain('_SYS');
    const expected = colorCellBytes('hsl', 210, 0.5, 0.3, 0.5);
    for (const b of expected) expect(c.code).toContain(`] = ${b})`);
    c.run(1);
    expect([...bytes.slice(0, 4)]).toEqual(expected);
    const interp = new Uint8Array(4);
    run(engineWith(interp), 'px[1] = hsl(210, 0.5, 0.3, 0.5)');
    expect([...interp]).toEqual(expected);
  });

  test('a channel of a cell is one byte read and one division', () => {
    run(ce, 'let red = (i: integer) => px[i].r');
    const c = compiled(ce, 'red');
    expect(c.code.match(/_cells\[/g)?.length).toBe(1);
    expect(c.code.match(/\/ 255/g)?.length).toBe(1);
    expect(c.run(2)).toBe(77 / 255);
    expect(c.run(7)).toBeNaN();
  });

  test('a field of a cell of a constructed array constructs the array once', () => {
    for (const name of ['l', 'h', 'r', 'alpha']) {
      const cell = (i: unknown) => [
        'Field',
        ['At', ['ArrayFrom', 'px', "'color'"], i],
        `'${name}'`,
      ];
      const c = compile(ce.expr(['Function', cell('i'), 'i'] as never), {
        to: 'javascript',
        fallback: false,
      } as never) as { code: string; run: (i: number) => unknown };
      expect([name, c.code.match(/arrays\.make\[/g)?.length]).toEqual([name, 1]);
      expect([name, c.run(2)]).toEqual([
        name,
        ce.expr(cell(2) as never).evaluate().re,
      ]);
    }
  });

  test('a cell read and returned is the colour object of the interpreter', () => {
    const own = engineWith(new Uint8Array([255, 255, 255, 255, 0, 0, 0, 0, 1, 2, 3, 4]));
    run(own, 'let at = (i: integer) => px[i]');
    const c = compiled(own, 'at');
    expect(c.run(3)).toEqual({
      space: 'rgb',
      c0: 1 / 255,
      c1: 2 / 255,
      c2: 3 / 255,
      alpha: 4 / 255,
    });
    expect(c.run(1)).toEqual({ space: 'rgb', c0: 1, c1: 1, c2: 1, alpha: undefined });
  });

  test('a colour input is stored with the bytes of the interpreter', () => {
    // The code holds an input in sRGB, converted as the interpreter
    // converts the colour that it stores (`ir-color-inputs.test.ts`).
    const own = new Uint8Array(4);
    const ceI = engineWith(own);
    ceI.declare('tint', 'color');
    ceI.declare('k', 'integer');
    const c = compile(
      ceI.expr(['Block', ['Assign', ['At', 'px', 'k'], 'tint'], 0] as never),
      { to: 'javascript', fallback: false } as never
    ) as unknown as { run: (vars: Record<string, unknown>) => unknown };
    const failures: string[] = [];
    let n = 0;
    for (const space of SPACES)
      for (let i = 0; i < VALUES.length; i += 7) {
        const [x, y, z] = [VALUES[i], VALUES[(i * 5 + 3) % VALUES.length], VALUES[(i * 11 + 1) % VALUES.length]];
        const ch = channelsOf(space, x, y, z);
        const alpha = n++ % 3 === 0 ? undefined : VALUES[(i * 3) % VALUES.length];
        c.run({ k: 1, tint: { space, c0: ch[0], c1: ch[1], c2: ch[2], alpha } });
        const expected = colorCellBytes(space, ch[0], ch[1], ch[2], alpha ?? 1);
        if ([...own].join() !== expected.join())
          failures.push(`${space}(${ch.join(', ')}, ${alpha}): ${[...own]} vs ${expected}`);
      }
    expect(n).toBeGreaterThan(900);
    expect(failures).toEqual([]);
  });

  test('an If of a colour input and an sRGB colour is stored with the bytes of the interpreter, with no conversion to OKLCh (CE-2078)', () => {
    // Both arms are held in sRGB: the join is in sRGB too, and the store
    // reads the parts of the arm taken.
    const own = new Uint8Array(4);
    const ceI = engineWith(own);
    ceI.declare('tint', 'color');
    ceI.declare('k', 'integer');
    ceI.declare('x', 'real');
    const c = compile(
      ceI.expr([
        'Block',
        [
          'Assign',
          ['At', 'px', 'k'],
          ['If', ['Greater', 'x', 0], 'tint', ['Rgb255', 10, 20, 30]],
        ],
        0,
      ] as never),
      { to: 'javascript', fallback: false } as never
    ) as unknown as {
      code: string;
      run: (vars: Record<string, unknown>) => unknown;
    };
    expect(c.code).not.toMatch(/Math\.cbrt|_SYS\.ir\.pow/);
    const failures: string[] = [];
    let n = 0;
    for (const space of SPACES)
      for (let i = 0; i < VALUES.length; i += 29) {
        const [x, y, z] = [VALUES[i], VALUES[(i * 5 + 3) % VALUES.length], VALUES[(i * 11 + 1) % VALUES.length]];
        const ch = channelsOf(space, x, y, z);
        const alpha = n++ % 3 === 0 ? undefined : VALUES[(i * 3) % VALUES.length];
        const tint = { space, c0: ch[0], c1: ch[1], c2: ch[2], alpha };
        c.run({ k: 1, x: 1, tint });
        const expected = colorCellBytes(space, ch[0], ch[1], ch[2], alpha ?? 1);
        if ([...own].join() !== expected.join())
          failures.push(`${space}(${ch.join(', ')}, ${alpha}): ${[...own]} vs ${expected}`);
        c.run({ k: 1, x: -1, tint });
        if ([...own].join() !== '10,20,30,255')
          failures.push(`the literal arm: ${[...own]}`);
      }
    expect(n).toBeGreaterThan(100);
    expect(failures).toEqual([]);
  });

  test('the elements of a list literal of an sRGB colour and a colour input are stored with the bytes of the interpreter (CE-2078)', () => {
    // `for c in [Rgb255(10, 20, 30), tint] { px[k] = c }`: the list is of
    // sRGB colours, marked `mixed`, and the last store is the input.
    const own = new Uint8Array(4);
    const ceI = engineWith(own);
    ceI.declare('tint', 'color');
    ceI.declare('k', 'integer');
    const c = compile(
      ceI.expr([
        'Block',
        [
          'Loop',
          ['Block', ['Assign', ['At', 'px', 'k'], 'c']],
          ['Element', 'c', ['List', ['Rgb255', 10, 20, 30], 'tint']],
        ],
        0,
      ] as never),
      { to: 'javascript', fallback: false } as never
    ) as unknown as {
      code: string;
      run: (vars: Record<string, unknown>) => unknown;
    };
    expect(c.code).not.toMatch(/Math\.cbrt|_SYS\.ir\.pow/);
    const tint = { space: 'oklch', c0: 0.7, c1: 0.4, c2: 30, alpha: 0.5 };
    c.run({ k: 1, tint });
    expect([...own]).toEqual(colorCellBytes('oklch', 0.7, 0.4, 30, 0.5));
  });

  test('with the option references, a colour variable in one arm of an If and an sRGB colour in the other is a reference (CE-2078)', () => {
    // The witness: the function that Tycho's `fill` calls for each pixel.
    const W = 4;
    const ceI = new ComputeEngine();
    run(ceI, 'let ink = rgb255(200, 0, 0)');
    const kernel = run(
      ceI,
      '(x, y) => if x > y { ink } else { rgb255(0, 0, 0) }'
    );
    ceI.pushScope();
    ceI.declare('kernel', { value: kernel });
    const loop = run(
      ceI,
      `(y: integer, out: array<color>) => do {
        for x in 0..${W - 1} { out[y * ${W} + x + 1] = kernel(x, y) }
        0
      }`
    );
    const c = compile((loop as unknown as { op1: never }).op1, {
      inputs: { y: 'integer', out: 'array<color>' },
      references: true,
      fallback: false,
    } as never) as unknown as {
      success: boolean;
      code: string;
      references?: { name: string }[];
      readReferences: (f: unknown) => Record<string, unknown>;
      run: (vars: Record<string, unknown>) => unknown;
    };
    ceI.popScope();
    expect(c.success).toBe(true);
    expect((c.references ?? []).map((r) => r.name)).toEqual(['ink']);
    expect(c.code).not.toMatch(/Math\.cbrt|_SYS\.ir\.pow/);
    const out = ceI.array(new Uint8Array(W * W * 4), 'color');
    const bytes = () => Array.from(asArray(out).cells as ArrayLike<number>);
    for (const red of [100, 250]) {
      run(ceI, `ink = rgb255(${red}, 0, 0)`);
      const values = c.readReferences(kernel);
      for (let y = 0; y < W; y++) c.run({ ...values, y, out });
      // The pixel (x, y) = (1, 0) is ink; (0, 1) is black.
      expect(bytes().slice(4, 8)).toEqual([red, 0, 0, 255]);
      expect(bytes().slice(16, 20)).toEqual([0, 0, 0, 255]);
    }
  });

  test('with the option references, a colour local that a loop sets to a colour variable is a reference (CE-2292)', () => {
    // The local starts as an sRGB colour, and the loop writes it with the
    // reference, held in sRGB and marked `mixed`: the local stays in sRGB,
    // marked `mixed`, and its store reads the parts of the value taken.
    const ceI = new ComputeEngine();
    run(ceI, 'let ink = rgb255(200, 0, 0)');
    const loop = run(
      ceI,
      `(k: integer, n: integer, out: array<color>) => do {
        let c = rgb255(0, 0, 0)
        for i in 1..n { c = if i > 1 { ink } else { c } }
        out[k] = c
        0 }`
    );
    const c = compile((loop as unknown as { op1: never }).op1, {
      inputs: { k: 'integer', n: 'integer', out: 'array<color>' },
      references: true,
      fallback: false,
    } as never) as unknown as {
      success: boolean;
      code: string;
      references?: { name: string }[];
      readReferences: (f: unknown) => Record<string, unknown>;
      run: (vars: Record<string, unknown>) => unknown;
    };
    expect(c.success).toBe(true);
    expect((c.references ?? []).map((r) => r.name)).toEqual(['ink']);
    expect(c.code).not.toMatch(/Math\.cbrt|_SYS\.ir\.pow/);
    const out = ceI.array(new Uint8Array(8), 'color');
    const bytes = () => Array.from(asArray(out).cells as ArrayLike<number>);
    for (const red of [100, 250]) {
      run(ceI, `ink = rgb255(${red}, 0, 0)`);
      const values = c.readReferences(loop);
      c.run({ ...values, k: 1, n: 1, out });
      c.run({ ...values, k: 2, n: 3, out });
      // One pass keeps the black; three passes take ink.
      expect(bytes()).toEqual([0, 0, 0, 255, red, 0, 0, 255]);
    }
    // A value of another space: the store converts it as the interpreter.
    run(ceI, 'ink = oklch(0.7, 0.1, 30, 0.5)');
    c.run({ ...c.readReferences(loop), k: 2, n: 3, out });
    expect(bytes().slice(4)).toEqual(colorCellBytes('oklch', 0.7, 0.1, 30, 0.5));
  });

  test('with the option references, a colour local of another space before the loop (CE-2292)', () => {
    // The local is an HSL colour first: written with an sRGB colour before
    // the loop, it is marked `mixed` in sRGB; carried into the loop as an
    // HSL colour, it is held in OKLCh. An operator whose value depends on
    // the space of the colour declines on the marked local, and the value
    // of `ink` is held.
    const ceI = new ComputeEngine();
    run(ceI, 'let ink = rgb255(200, 0, 0)');
    const references = (before: string, store: string): string[] => {
      const f = run(
        ceI,
        `(k: integer, n: integer, h: real, out: array<color>) => do {
          let c = hsl(h, 1, 0.5)
          ${before}
          for i in 1..n { c = if i > 1 { ink } else { c } }
          out[k] = ${store}
          0 }`
      );
      const c = compile((f as unknown as { op1: never }).op1, {
        inputs: { k: 'integer', n: 'integer', h: 'real', out: 'array<color>' },
        references: true,
        fallback: false,
      } as never) as unknown as {
        success: boolean;
        references?: { name: string }[];
      };
      expect(c.success).toBe(true);
      return (c.references ?? []).map((r) => r.name);
    };
    expect(references('c = asRgb(c)', 'c')).toEqual(['ink']);
    expect(references('', 'asRgb(c)')).toEqual(['ink']);
    expect(references('c = asRgb(c)', 'asHsv(c)')).toEqual([]);
  });

  test('a store of a colour of two spaces declines', () => {
    run(
      ce,
      'let mix = (i: integer, x: real) => do { px[i] = if x > 0 { rgb(x, 0, 0) } else { hsl(120, 1, 0.5) }; 0 }'
    );
    expect(() =>
      compile(ce.expr('mix').evaluate() as never, {
        to: 'javascript',
        fallback: false,
      } as never)
    ).toThrow(/several spaces at run time/);
  });
});

describe('A COMPILED PASS OF A RASTER', () => {
  const N = 12;
  /** A Game of Life step as Tycho writes it, and a pass that reads `c.r`
   *  and `c.l`, compares and stores. */
  const PROGRAM = `let live = color("white")
let dead = color("black")
function get(x: integer, y: integer) -> color { cur[((y + ${N}) % ${N}) * ${N} + ((x + ${N}) % ${N}) + 1] }
function alive(x: integer, y: integer) -> integer { if get(x, y) == live { 1 } else { 0 } }
let life = (t: integer) => do {
  for y in 0..${N - 1} { for x in 0..${N - 1} {
    let k = alive(x - 1, y - 1) + alive(x, y - 1) + alive(x + 1, y - 1) + alive(x - 1, y) + alive(x + 1, y) + alive(x - 1, y + 1) + alive(x, y + 1) + alive(x + 1, y + 1)
    nxt[y * ${N} + x + 1] = if k == 3 || (k == 2 && get(x, y) == live) { live } else { dead }
  } };
  0 }
let shade = (t: integer) => do {
  for k in 1..${N * N} {
    let c = shades[k]
    shades[k] = if c.l > 0.5 && c != live { rgb(c.r, 0.5 * c.g, 0, c.alpha) } else { c }
  };
  0 }`;

  function boards(): { cur: Uint8Array; nxt: Uint8Array; shades: Uint8Array } {
    const cur = new Uint8Array(4 * N * N);
    const shades = new Uint8Array(4 * N * N);
    for (let k = 0; k < N * N; k++) {
      const on = (k * 7 + Math.floor(k / N) * 13) % 5 === 0;
      cur.set(on ? [255, 255, 255, 255] : [0, 0, 0, 255], 4 * k);
      shades.set([(k * 37) % 256, (k * 91) % 256, (k * 53) % 256, (k * 11) % 256], 4 * k);
    }
    return { cur, nxt: new Uint8Array(4 * N * N), shades };
  }

  function engine(b: ReturnType<typeof boards>): ComputeEngine {
    const ce = new ComputeEngine();
    ce.assign('cur', ce.array(b.cur, 'color') as never);
    ce.assign('nxt', ce.array(b.nxt, 'color') as never);
    ce.assign('shades', ce.array(b.shades, 'color') as never);
    run(ce, PROGRAM);
    return ce;
  }

  test('a Game of Life step and a shading pass give the bytes of the interpreter', () => {
    const interpreted = boards();
    const ceI = engine(interpreted);
    run(ceI, 'life(0)');
    run(ceI, 'shade(0)');
    const fast = boards();
    const ceC = engine(fast);
    compiled(ceC, 'life').run(0);
    compiled(ceC, 'shade').run(0);
    expect([...fast.nxt]).toEqual([...interpreted.nxt]);
    expect([...fast.shades]).toEqual([...interpreted.shades]);
    // The step changed something.
    expect([...interpreted.nxt]).not.toEqual([...interpreted.cur]);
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
  'GLSL: an array<color> input, in WebGL2',
  () => {
    let driver: GlslDriver;
    beforeAll(async () => {
      driver = await GlslDriver.start();
    }, 60_000);
    afterAll(async () => driver?.stop());

    const N = 11;
    const WIDTH = 4;
    const CELLS: number[] = [];
    for (let k = 0; k < N; k++)
      CELLS.push((k * 37) % 256, (k * 91 + 7) % 256, (k * 53 + 255) % 256, (k * 11) % 256);

    /** The fragment shader of a host that reads the channel `k` of the
     *  colour of the compiled code `r`. */
    function shader(r: { code: string; preamble?: string }, sampler: string, k: number) {
      const body = r.code.includes(';') ? r.code : `return ${r.code};`;
      return [
        '#version 300 es',
        'precision highp float;',
        'precision highp int;',
        `uniform highp ${sampler} C;`,
        'uniform int C_count;',
        'uniform float i;',
        'out vec4 fragColor;',
        r.preamble ?? '',
        'vec4 userFn() {',
        body,
        '}',
        'void main() {',
        `  fragColor = vec4(userFn()[${k}], 0.0, 0.0, 0.0);`,
        '}',
      ].join('\n');
    }

    test('the colour of each cell, from a normalized and from an integer texture', async () => {
      const ce = new ComputeEngine();
      ce.declare('C', 'array<color>');
      ce.declare('i', 'real');
      // The JavaScript read of the same cells.
      const js = engineWith(new Uint8Array(CELLS));
      run(js, 'let at = (i: integer) => px[i]');
      const at = compiled(js, 'at');
      const items: {
        name: string;
        source: string;
        uniforms: Record<string, number>;
        ints: Record<string, number>;
        textures: Record<string, { width: number; values: number[]; format: 'RGBA8' | 'RGBA8UI' }>;
        expected: number;
      }[] = [];
      for (const [format, sampler, storage] of [
        ['RGBA8', 'sampler2D', { C: 'sampler2D' }],
        ['RGBA8UI', 'usampler2D', undefined],
      ] as const) {
        const r = compile(ce.box(['At', 'C', 'i']), {
          to: 'glsl',
          fallback: false,
          ...(storage ? { storage } : {}),
        } as never) as { success: boolean; code: string; preamble?: string; resultColorSpace?: string };
        expect(r.success).toBe(true);
        expect(r.resultColorSpace).toBe('rgb');
        if (format === 'RGBA8') expect(r.preamble).not.toContain('255.0');
        for (const i of [1, 2, 5, N, -1, N + 1, 0]) {
          const c = at.run(i) as { c0: number; c1: number; c2: number; alpha?: number };
          const expected = [c.c0, c.c1, c.c2, c.alpha ?? 1];
          for (let k = 0; k < 4; k++)
            items.push({
              name: `${format} cell ${i} channel ${k}`,
              source: shader(r, sampler, k),
              uniforms: { i },
              ints: { C_count: N },
              textures: { C: { width: WIDTH, values: CELLS, format } },
              expected: expected[k],
            });
        }
      }
      const values = await driver.evaluate(items);
      const failures: string[] = [];
      values.forEach((v, k) => {
        const { name, expected } = items[k];
        if (!v.ok) return failures.push(`${name}: ${v.log}`);
        if (Number.isNaN(expected)) {
          if (!Number.isNaN(v.value)) failures.push(`${name}: ${v.value} vs NaN`);
          return;
        }
        // A channel that is a multiple of 1/255: the same level.
        if (Math.round(v.value * 255) !== Math.round(expected * 255) || Math.abs(v.value - expected) > 1e-6)
          failures.push(`${name}: ${v.value} vs ${expected}`);
      });
      expect(failures).toEqual([]);
    }, 120_000);
  }
);
