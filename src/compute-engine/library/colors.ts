import type {
  Expression,
  FunctionInterface,
  IComputeEngine as ComputeEngine,
  SymbolDefinitions,
} from '../global-types.js';
import {
  parseColor,
  apca,
  hsvToRgb,
  CATEGORICAL_PALETTES,
} from '@arnog/colors';
import type { OklchColor, RgbColor } from '@arnog/colors';
import type { FunctionSignature } from '../../common/type/types.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import { operandLiteralValue } from './type-handlers.js';
import { parseType } from '../../common/type/parse.js';
import {
  isDictionary,
  isFunction,
  isNumber,
  isString,
} from '../boxed-expression/type-guards.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { MAX_COLORMAP_SAMPLES } from '../numerics/value-scaled-caps.js';
import {
  readColorChannels,
  hslToRgb255,
  channelsToRgb255,
  channelsToSrgb,
  formatColorString,
  rgb255ToHsl,
  rgb255ToHsv,
  gamutMapOklch,
  gamutMapSrgb,
  gamutToSrgb,
  srgbToGamut,
  inGamut,
  readColorGamut,
  isParseColorSpelling,
  parseOkColorString,
  normalizeAlpha,
  lerpOklchColor,
  packedToOklchColor,
  COLORMAP_PALETTES,
  samplePaletteOklch,
  colormapColor,
  ACHROMATIC_CHROMA,
} from '../numerics/color-conversion.js';
import {
  deltaOklabDoubles,
  oklabToOklchDoubles,
  oklchToOklabDoubles,
  srgbToOklabDoubles,
  srgbToOklchDoubles,
} from '../numerics/color-kernels.js';
import type {
  ColorChannelSpace,
  ColorGamut,
} from '../numerics/color-conversion.js';

/**
 * For a typed color head with a 4th alpha argument, drop alpha when it's a
 * number literal that normalizes to undefined (i.e. effectively 1, or
 * non-finite). Used by `As*` short-circuits so that e.g. `AsRgb(Rgb(1,0,0,1))`
 * returns the 3-component form, consistent with how every other emit site
 * handles alpha. Symbolic alphas (variables, expressions) are left in place.
 *
 * The numeric channels are read here exactly as the conversion path reads
 * them (`readColorExpr`, which applies `readColorChannels`): the same-head
 * shortcut must not answer a color that changing the head would answer
 * differently. So HSV saturation and value and HSL saturation and lightness
 * are clamped into `[0, 1]` (an infinite one reads as its bound), and the
 * HSV/HSL hue is reduced into `[0, 360)`: `AsHsv(Hsv(30, 2, 1))` and
 * `AsHsv(Hsv(390, +oo, 1))` are both `Hsv(30, 1, 1)`. A finite `Rgb`
 * channel outside `[0, 1]` is extended sRGB and is kept. A `NaN` channel, or
 * an infinite channel that is not clamped (an sRGB channel, a hue, an
 * OKLab/OKLCh channel), is `incompatible-type`, as it is when the head
 * changes. Symbolic channels are left in place.
 */
function normalizeColorHead(ce: any, expr: any): any {
  if (!isFunction(expr) || !expr.ops || expr.ops.length < 3) return expr;
  const channels = expr.ops.slice(0, 3);
  if (channels.some((c: any) => isNumber(c))) {
    // A symbolic channel is read as 0, a finite value, and is not written
    // back: only the numeric channels are checked and replaced here.
    const [c0, c1, c2] = channels.map((c: any) => (isNumber(c) ? c.re : 0));
    const read = readColorChannels(
      expr.operator.toLowerCase() as ColorChannelSpace,
      c0,
      c1,
      c2
    );
    if (read === undefined) return notAColor(ce, expr);
    // Only a channel that the rule changed is replaced, so an exact channel
    // such as `1/2` stays exact.
    if (channels.some((c: any, i: number) => isNumber(c) && c.re !== read[i])) {
      const ops = [...expr.ops];
      channels.forEach((c: any, i: number) => {
        if (isNumber(c) && c.re !== read[i]) ops[i] = ce.number(read[i]);
      });
      expr = ce.function(expr.operator, ops);
    }
  }
  if (expr.ops.length < 4) return expr;
  const alphaExpr = expr.ops[3];
  if (!isNumber(alphaExpr)) return expr;
  if (normalizeAlpha(alphaExpr.re) === undefined) {
    return ce.function(expr.operator, [expr.ops[0], expr.ops[1], expr.ops[2]]);
  }
  return expr;
}

/**
 * A `#` color with exactly 3, 4, 6 or 8 hexadecimal digits. `parseColor()`
 * does not check the digits of a `#` form — it reads `#gg0000` as opaque
 * black — so the shape is checked here.
 */
const HEX_COLOR_FORM = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/;

/** A `#` color with exactly 4 hexadecimal digits (`#rgba`). */
const FOUR_DIGIT_HEX_FORM = /^#[0-9a-f]{4}$/;

/**
 * Expand a four-digit `#rgba` spelling to the eight-digit `#rrggbbaa` form by
 * doubling each digit. Returns `undefined` for any other spelling.
 *
 * `parseColor()` reads a `#` form of 3, 6 or 8 digits only and answers its
 * zero sentinel for every other length, so `#f00f` — opaque red in CSS — was
 * read as transparent black. The expansion is done before the call so the
 * parser sees a length it handles.
 */
function expandFourDigitHex(spelling: string): string | undefined {
  if (!FOUR_DIGIT_HEX_FORM.test(spelling)) return undefined;
  return `#${[...spelling.slice(1)].map((d) => d + d).join('')}`;
}

/**
 * A COMPLETE functional color notation: one of the spellings `parseColor()`
 * understands, with a non-empty argument list closed by a parenthesis.
 *
 * Measured against `@arnog/colors`, not assumed: `hsla(`, `lab(`, `lch(`,
 * `hwb(` and `color(` are NOT among them and are refused like any other
 * unknown spelling.
 *
 * The whole form is anchored, not just the opening prefix: an unterminated or
 * empty spelling (`rgb(255,0,0`, `rgba()`) also packs to the parser's zero
 * sentinel, and reading it as transparent black turned a typing mistake into
 * a color. An alpha written inside the parentheses (`rgb(0 0 0 / 0)`) is part
 * of the argument list, so the form still admits it.
 */
const COLOR_FUNCTION_FORM = /^(rgba?|hsl|oklch|oklab)\s*\(\s*[^()]+\s*\)$/;

/**
 * Parse a CSS-style color string to a packed `0xRRGGBBAA` integer. Returns
 * `null` when the string does not name a color.
 *
 * Every operator that accepts a color string goes through this function, so a
 * misspelled color is refused the same way everywhere instead of silently
 * becoming transparent black in some operators and an error in others.
 *
 * `parseColor()` answers 0 both for a string that is not a color and for
 * transparent black, whose packing is 0. The two are told apart by the
 * SPELLING: a well-formed color notation that lands on 0 is transparent
 * black and is accepted, so `#00000000` and `rgba(0, 0, 0, 0)` are colors
 * just as the keyword `transparent` is. Only a string that is not a color
 * notation at all is refused. A COMPUTED color with a zero alpha is a color
 * value, not a string, and never reaches this predicate.
 *
 * An `oklch(…)` or `oklab(…)` string is a color when `parseOkColorString()`
 * reads it. Its packing is an 8-bit sRGB value, clipped to the sRGB gamut,
 * so a reader of the color's value takes the channels from
 * `parseOkColorString()` (see `readColorExpr`), not from the packing.
 */
export function parseColorString(s: string | undefined | null): number | null {
  if (!s) return null;
  if (parseOkColorString(s) === null) return null;
  const spelling = s.trim().toLowerCase();
  if (spelling.startsWith('#') && !HEX_COLOR_FORM.test(spelling)) return null;
  // A string that `parseColor()` does not read is refused before the call,
  // which would write a warning to the console.
  if (!isParseColorSpelling(s)) return null;
  let color: number;
  try {
    color = parseColor(expandFourDigitHex(spelling) ?? s);
  } catch {
    // A malformed functional notation throws inside the parser.
    return null;
  }
  if (color !== 0) return color;
  if (spelling === 'transparent' || spelling.startsWith('#')) return 0;
  return COLOR_FUNCTION_FORM.test(spelling) ? 0 : null;
}

/** Convert a 0xRRGGBBAA packed integer to an `OklchColor`. */
const colorNumberToOklchColor = packedToOklchColor;

/** Convert a 0xRRGGBBAA packed integer to an Oklch boxed expression. */
function colorNumberToOklch(ce: any, color: number): any {
  return oklchToExpr(ce, colorNumberToOklchColor(color));
}

const ALL_PALETTES = COLORMAP_PALETTES;

/** Sample a palette at position t in [0,1], returning an Oklch expression. */
function samplePalette(ce: any, palette: readonly string[], t: number): any {
  if (palette.length === 0) return ce.error('expected-value');
  // The kernel the compiled runtime also calls (`samplePaletteOklch`).
  return oklchToExpr(ce, samplePaletteOklch(palette, t));
}

/** Heads recognized as color values. */
const COLOR_OPERATORS = new Set(['Rgb', 'Hsv', 'Hsl', 'Oklab', 'Oklch']);

/**
 * Read the components of a typed color expression (`Rgb`/`Hsv`/`Hsl`/`Oklab`/`Oklch`).
 * Returns `null` if the expression isn't a recognized color head or the
 * components do not make a color.
 *
 * The channels are read by `readColorChannels`, the rule the compiled
 * runtime also applies. HSV saturation and value and HSL saturation and
 * lightness are clamped into `[0, 1]`, an infinite one included (`+oo` reads
 * as 1 and `-oo` as 0), and the HSV/HSL hue is reduced into `[0, 360)`. Any
 * other channel is kept when it is finite: an `Rgb` channel outside `[0, 1]`
 * is an extended sRGB channel. A `NaN` channel, or an infinite channel that
 * is not clamped (an sRGB channel, a hue, an OKLab/OKLCh channel), makes the
 * expression not a color.
 *
 * An `oklch(…)` or `oklab(…)` string is read as the `Oklch` or `Oklab` head
 * with the channels of `parseOkColorString()`, so it is the same color as
 * that head on every operator, with no clip to the sRGB gamut.
 */
function readColorExpr(arg: any): {
  space: string;
  c0: number;
  c1: number;
  c2: number;
  alpha?: number;
} | null {
  if (isString(arg)) {
    const ok = parseOkColorString(arg.string);
    if (!ok) return null;
    const space = ok.space === 'oklch' ? 'Oklch' : 'Oklab';
    return { space, c0: ok.c0, c1: ok.c1, c2: ok.c2, alpha: ok.alpha };
  }
  if (!isFunction(arg)) return null;
  if (!COLOR_OPERATORS.has(arg.operator)) return null;
  if (!arg.ops || arg.ops.length < 3) return null;
  const channels = readColorChannels(
    arg.operator.toLowerCase() as ColorChannelSpace,
    arg.ops[0].re,
    arg.ops[1].re,
    arg.ops[2].re
  );
  if (channels === undefined) return null;
  const [c0, c1, c2] = channels;
  const alpha = arg.ops.length >= 4 ? normalizeAlpha(arg.ops[3].re) : undefined;
  return { space: arg.operator, c0, c1, c2, alpha };
}

/**
 * Convert a typed color expression to an `RgbColor` with channels in [0, 255].
 * Used by routines that need a single internal representation regardless of
 * the user-supplied colorspace. Returns `null` for non-color expressions.
 */
function colorExprToRgb(arg: any): RgbColor | null {
  const c = readColorExpr(arg);
  if (!c) return null;
  // c.alpha is already normalized by readColorExpr — undefined ↔ opaque.
  const withAlpha = (rgb: { r: number; g: number; b: number }): RgbColor =>
    c.alpha !== undefined ? { ...rgb, alpha: c.alpha } : rgb;
  // The conversion that the compiled `ColorToString` also applies
  // (`channelsToRgb255()`). Rgb head components are 0-1 sRGB;
  // `@arnog/colors`'s RgbColor is 0-255, so it scales at the boundary.
  return withAlpha(
    channelsToRgb255(c.space.toLowerCase() as ColorChannelSpace, [
      c.c0,
      c.c1,
      c.c2,
    ])
  );
}

/**
 * Convert a typed color expression to an `OklchColor`, preserving wide-gamut
 * components for Oklab/Oklch inputs (no sRGB pinch point). Returns `null` for
 * expressions that aren't a recognized color head.
 */
function colorExprToOklch(arg: any): OklchColor | null {
  const c = readColorExpr(arg);
  if (!c) return null;
  // The kernels of `numerics/color-kernels.ts`, on the scale of 0 to 1.
  // HSV and HSL convert to sRGB on the scale of 0 to 255.
  switch (c.space) {
    case 'Oklch':
      return oklchColor(c.c0, c.c1, c.c2, c.alpha);
    case 'Oklab':
      return oklchColor(...oklabToOklchDoubles(c.c0, c.c1, c.c2), c.alpha);
    case 'Rgb':
      return srgbToOklchColor([c.c0, c.c1, c.c2], c.alpha);
    case 'Hsv': {
      const rgb = hsvToRgb(c.c0, c.c1, c.c2);
      return srgbToOklchColor([rgb.r / 255, rgb.g / 255, rgb.b / 255], c.alpha);
    }
    case 'Hsl': {
      const rgb = hslToRgb255(c.c0, c.c1, c.c2);
      return srgbToOklchColor([rgb.r / 255, rgb.g / 255, rgb.b / 255], c.alpha);
    }
  }
  return null;
}

/** The `OklchColor` of the channels `L`, `C`, `H`, with `alpha` when it is
 * defined. */
function oklchColor(
  L: number,
  C: number,
  H: number,
  alpha: number | undefined
): OklchColor {
  return alpha !== undefined ? { L, C, H, alpha } : { L, C, H };
}

/** The `OklchColor` of the extended sRGB channels `rgb` (0-1 scale). */
function srgbToOklchColor(
  rgb: readonly [number, number, number],
  alpha: number | undefined
): OklchColor {
  return oklchColor(...srgbToOklchDoubles(rgb[0], rgb[1], rgb[2]), alpha);
}

/**
 * Convert any accepted color input — typed color head, color string, or 0-1
 * sRGB Tuple — to an `OklchColor`. Typed heads take the wide-gamut path;
 * strings/Tuples route through sRGB via `extractRgb`. Returns `null` if the
 * input isn't a recognized color form.
 */
function toOklch(ce: any, arg: any): OklchColor | null {
  const direct = colorExprToOklch(arg);
  if (direct) return direct;
  const srgb = extractSrgb(ce, arg);
  return srgb ? srgbToOklchColor(srgb.rgb, srgb.alpha) : null;
}

/**
 * The OKLab channels of the color `arg` (a color head, a color string, a
 * tuple of sRGB channels), or `null` when `arg` is not a color: the
 * channels of an `Oklab` head as written, of an `Oklch` head by one
 * conversion, and of any other color from its extended sRGB channels, with
 * no passage through OKLCh.
 */
function toOklab(ce: any, arg: any): [number, number, number] | null {
  const c = readColorExpr(arg);
  if (c?.space === 'Oklab') return [c.c0, c.c1, c.c2];
  if (c?.space === 'Oklch') return oklchToOklabDoubles(c.c0, c.c1, c.c2);
  const srgb = extractSrgb(ce, arg);
  return srgb ? srgbToOklabDoubles(...srgb.rgb) : null;
}

/**
 * The `Oklch` or `Oklab` head of an `oklch(…)` or `oklab(…)` string, or
 * `arg` itself for any other expression. Used where an operator takes a
 * shortcut on its own head, so that the string takes it too.
 */
function okStringAsHead(ce: any, arg: any): any {
  if (!isString(arg)) return arg;
  const ok = parseOkColorString(arg.string);
  if (!ok) return arg;
  const args = [ce.number(ok.c0), ce.number(ok.c1), ce.number(ok.c2)];
  if (ok.alpha !== undefined) args.push(ce.number(ok.alpha));
  return ce.function(ok.space === 'oklch' ? 'Oklch' : 'Oklab', args);
}

/** Build an Oklch boxed expression from an OklchColor. */
function oklchToExpr(ce: any, c: OklchColor): any {
  const args = [ce.number(c.L), ce.number(c.C), ce.number(c.H)];
  if (c.alpha !== undefined) args.push(ce.number(c.alpha));
  return ce.function('Oklch', args);
}

/** An `hsl(…)` or `hsla(…)` color string, in lower case. */
const HSL_STRING_FORM = /^hsla?\s*\(/;

/**
 * The color of a CSS-style color string, as the color head of the color
 * space the string is written in, or `undefined` when the string does not
 * name a color (`parseColorString`):
 *
 * - an `oklch(…)` or `oklab(…)` string is the `Oklch` or `Oklab` head of its
 *   own channels (`parseOkColorString`);
 * - an `hsl(…)` string is an `Hsl` head;
 * - any other string (a hex code, `rgb(…)`, a color name, a palette shade)
 *   is an `Rgb` head.
 *
 * The `Rgb` and `Hsl` heads hold the 8-bit sRGB color that every color
 * operator reads from the string (the packing of `parseColorString`), so
 * `Color(s)` and `s` are the same color at every color parameter. Each
 * channel of the `Rgb` head is a whole level `k/255`: the green channel of
 * `Color("#ff8000")` is the double `128/255`. The `Hsl` head is that 8-bit
 * color converted to HSL, so `Color("hsl(30 100% 50%)")`, whose green
 * channel rounds to the level 128, has a hue a little above 30.
 */
export function colorStringToExpr(
  ce: ComputeEngine,
  s: string
): Expression | undefined {
  const ok = parseOkColorString(s);
  if (ok === null) return undefined;
  if (ok !== undefined) return okStringAsHead(ce, ce.string(s));

  const color = parseColorString(s);
  if (color === null) return undefined;
  const r = (color >>> 24) & 0xff;
  const g = (color >>> 16) & 0xff;
  const b = (color >>> 8) & 0xff;
  const alpha = normalizeAlpha((color & 0xff) / 255);

  let head = 'Rgb';
  let channels = [r / 255, g / 255, b / 255];
  if (HSL_STRING_FORM.test(s.trim().toLowerCase())) {
    const hsl = rgb255ToHsl(r, g, b);
    head = 'Hsl';
    channels = [hsl.h, hsl.s, hsl.l];
  }
  const args = channels.map((x) => ce.number(x));
  if (alpha !== undefined) args.push(ce.number(alpha));
  return ce.function(head, args);
}

/**
 * Extract an RgbColor (0-255) from a Color string, an sRGB Tuple (0-1), or
 * a typed color expression (`Rgb`/`Hsv`/`Hsl`/`Oklab`/`Oklch`).
 *
 * A Tuple is a color when it has EXACTLY 3 components, or 4 with the fourth
 * read as alpha. A wider tuple is not a color: reading the first three
 * components and dropping the rest accepted `(1, 0, 0, 0.5, 0.2)` as red at
 * half alpha, which no other route did.
 *
 * The components of a tuple are read exactly as the channels of an `Rgb`
 * head are read (`readColorChannels`): `(2, 0, 0)` and `Rgb(2, 0, 0)` are the
 * same extended sRGB color, and a tuple with a `NaN` or an infinite
 * component is refused, as the head is.
 */
function extractRgb(ce: any, arg: any): RgbColor | undefined {
  // A typed color head, or an `oklch(…)`/`oklab(…)` string (`readColorExpr`).
  const fromTyped = colorExprToRgb(arg);
  if (fromTyped) return fromTyped;
  if (isString(arg)) {
    const color = parseColorString(arg.string);
    if (color === null) return undefined;
    const rgb: RgbColor = {
      r: (color >>> 24) & 0xff,
      g: (color >>> 16) & 0xff,
      b: (color >>> 8) & 0xff,
    };
    const alpha = normalizeAlpha((color & 0xff) / 255);
    if (alpha !== undefined) rgb.alpha = alpha;
    return rgb;
  }
  if (
    arg.operator === 'Tuple' &&
    arg.ops &&
    (arg.ops.length === 3 || arg.ops.length === 4)
  ) {
    const channels = readColorChannels(
      'rgb',
      arg.ops[0].re,
      arg.ops[1].re,
      arg.ops[2].re
    );
    if (channels === undefined) return undefined;
    const [c0, c1, c2] = channels;
    const rgb: RgbColor = { r: c0 * 255, g: c1 * 255, b: c2 * 255 };
    if (arg.ops.length >= 4) {
      const alpha = normalizeAlpha(arg.ops[3].re);
      if (alpha !== undefined) rgb.alpha = alpha;
    }
    return rgb;
  }
  return undefined;
}

/**
 * The extended sRGB channels, on the scale of 0 to 1, and the alpha of the
 * color `arg`, read as `extractRgb` reads it (a color head, a color string,
 * a tuple of sRGB channels), or `undefined` when `arg` is not a color.
 *
 * The channels of an `Rgb` head and of a tuple are answered as they are,
 * with no round trip through the scale of 0 to 255, and OKLab and OKLCh
 * convert with the kernels of `numerics/color-kernels.ts`. The alpha is
 * absent when the color is opaque.
 */
function extractSrgb(
  ce: any,
  arg: any
): { rgb: [number, number, number]; alpha?: number } | undefined {
  const c = readColorExpr(arg);
  if (c) {
    const rgb = channelsToSrgb(c.space.toLowerCase() as ColorChannelSpace, [
      c.c0,
      c.c1,
      c.c2,
    ]);
    return c.alpha !== undefined ? { rgb, alpha: c.alpha } : { rgb };
  }
  if (isString(arg)) {
    const color = parseColorString(arg.string);
    if (color === null) return undefined;
    const rgb: [number, number, number] = [
      ((color >>> 24) & 0xff) / 255,
      ((color >>> 16) & 0xff) / 255,
      ((color >>> 8) & 0xff) / 255,
    ];
    const alpha = normalizeAlpha((color & 0xff) / 255);
    return alpha !== undefined ? { rgb, alpha } : { rgb };
  }
  if (
    arg.operator === 'Tuple' &&
    arg.ops &&
    (arg.ops.length === 3 || arg.ops.length === 4)
  ) {
    const rgb = readColorChannels(
      'rgb',
      arg.ops[0].re,
      arg.ops[1].re,
      arg.ops[2].re
    );
    if (rgb === undefined) return undefined;
    const alpha =
      arg.ops.length >= 4 ? normalizeAlpha(arg.ops[3].re) : undefined;
    return alpha !== undefined ? { rgb, alpha } : { rgb };
  }
  return undefined;
}

/**
 * The `incompatible-type` error of the operand `arg`, which is not a color:
 * its payload is the expected `color` and the operand as written, so the
 * message reads "expected `color`, got `"nosuchcolor"`".
 */
function notAColor(ce: any, arg: any): any {
  return ce.error([
    'incompatible-type',
    'color',
    arg === undefined ? 'Nothing' : arg.toString(),
  ]);
}

/**
 * A `ContrastingColor` candidate, as a color expression.
 *
 * A typed color head is answered VERBATIM, so the caller gets back the space
 * and the gamut it wrote: re-encoding an `Oklch` candidate as an `Rgb` head
 * pinched it through the sRGB gamut and threw its color space away. A string
 * or a tuple has no color head of its own and both denote 0-1 sRGB, so those
 * are answered as an `Rgb` head.
 */
function asColorExpr(ce: any, arg: any, rgb: RgbColor): any {
  if (isFunction(arg) && COLOR_OPERATORS.has(arg.operator)) return arg;
  const args = [
    ce.number(rgb.r / 255),
    ce.number(rgb.g / 255),
    ce.number(rgb.b / 255),
  ];
  if (rgb.alpha !== undefined) args.push(ce.number(rgb.alpha));
  return ce.function('Rgb', args);
}

/** Build a Tuple expression from components, appending alpha when defined. */
function componentsTuple(ce: any, components: number[], alpha?: number): any {
  const args = components.map((v) => ce.number(v));
  if (alpha !== undefined) args.push(ce.number(alpha));
  return ce.tuple(...args);
}

/**
 * The color head whose components are the channels of the named color space.
 * `lab` is the alternate spelling of `oklab` the color-space operators also
 * accept. An unknown name has no head.
 *
 * A `Map` rather than an object, because the name comes from the expression:
 * a plain object answers an INHERITED value for a name such as `constructor`
 * or `__proto__`, which would pass an `undefined` check and reach
 * `ce.function()` with something that is not an operator name. Every name
 * that is not one of the six below is an unknown space.
 */
const SPACE_COLOR_HEAD: ReadonlyMap<string, string> = new Map([
  ['rgb', 'Rgb'],
  ['hsl', 'Hsl'],
  ['hsv', 'Hsv'],
  ['oklab', 'Oklab'],
  ['lab', 'Oklab'],
  ['oklch', 'Oklch'],
]);

/**
 * Build the color head of the named space from its channels, appending alpha
 * when it is not the opaque default.
 *
 * This is the same shape the constructor of that space builds, so
 * `ColorFromColorspace((r, g, b), "rgb")` and `Rgb(r, g, b)` are the same
 * expression. Alpha is normalized as every other emit site normalizes it — an
 * absent, non-finite or effectively-1 alpha is dropped — so an opaque color
 * has three operands whichever way it was written.
 */
function colorHeadFromSpace(
  ce: any,
  head: string,
  components: number[],
  alpha?: number
): any {
  const args = components.map((v) => ce.number(v));
  const a = normalizeAlpha(alpha);
  if (a !== undefined) args.push(ce.number(a));
  return ce.function(head, args);
}

/**
 * Map a color into `gamut` with the CSS Color 4 gamut mapping, and answer
 * its gamma-encoded coordinates in that gamut (0-1 scale), each in [0, 1].
 *
 * An `Oklab` or `Oklch` head is mapped from its own OKLCh channels, so its
 * chroma does not go through sRGB first. Any other color is mapped from its
 * extended sRGB channels `rgb` (0-255 scale), as `extractRgb` read them.
 */
function gamutMapColor(
  arg: any,
  rgb: RgbColor,
  gamut: ColorGamut
): [number, number, number] {
  const space = readColorExpr(arg)?.space;
  if (space === 'Oklch' || space === 'Oklab') {
    const c = colorExprToOklch(arg);
    if (c) return gamutMapOklch(c.L, c.C, c.H, gamut);
  }
  return gamutMapSrgb(rgb.r / 255, rgb.g / 255, rgb.b / 255, gamut);
}

/**
 * The string of `ColorToString(arg, format)`, with `format` in lower case:
 * an `incompatible-type` error when `arg` is not a color, and
 * `expected-value` for a format that is not one of `COLOR_STRING_FORMATS`.
 */
function colorString(
  ce: ComputeEngine,
  arg: Expression,
  format: string
): Expression {
  const rgb = extractRgb(ce, arg);
  if (!rgb) return notAColor(ce, arg);

  // The formatting of `numerics/color-conversion.ts`, which the compiled
  // runtime shares: an `Oklch` or `Oklab` colour is mapped and written from
  // its own OKLCh channels.
  const space = readColorExpr(arg)?.space;
  const ok =
    space === 'Oklch' || space === 'Oklab'
      ? (colorExprToOklch(arg) ?? undefined)
      : undefined;
  const s = formatColorString(rgb, ok, format);
  if (s !== undefined) return ce.string(s);

  return ce.error('expected-value');
}

// ---------------------------------------------------------------------------
// The built-in members of the type `color`: the fields that `Field` reads
// (`c.r`), and the functions that a member call reaches (`c.matches(d, tol)`).
// A member belongs to the type, whatever head the color was written with.
// ---------------------------------------------------------------------------

/** A built-in member of the type `color`. */
export type ColorMember =
  | {
      kind: 'field';
      /** The type of the field. */
      type: 'real' | 'string';
      description: string;
    }
  | {
      kind: 'function';
      /** The library operator that a call of the member is, with the
       * receiver as its first argument. */
      operator: string;
      /** The signature of `operator`. The signature of the member is this
       * one without its first parameter, the receiver
       * (`colorFunctionMemberSignature`). */
      signature: string;
      description: string;
    };

/** The signatures of the operators of the function members of a color. */
const COLOR_MATCHES_SIGNATURE =
  '(color: color, other: color, tolerance: number) -> boolean';
// The channels are a `dictionary` of any values, not a `dictionary<number>`:
// a dictionary whose static type does not state its values (a parameter
// `opts: dictionary` of a function that passes it on) is accepted, and each
// value is checked when the update is evaluated (`colorUpdate`).
const COLOR_UPDATE_SIGNATURE = '(color: color, channels: dictionary) -> color';

/**
 * The built-in members of the type `color`, by name.
 *
 * A `Map`, because a member name comes from the expression: a plain object
 * answers an inherited value for a name such as `constructor`.
 */
export const COLOR_MEMBERS: ReadonlyMap<string, ColorMember> = new Map<
  string,
  ColorMember
>([
  [
    'r',
    {
      kind: 'field',
      type: 'real',
      description:
        'The red channel in sRGB, from 0 to 1 for a color in the sRGB gamut.',
    },
  ],
  [
    'g',
    {
      kind: 'field',
      type: 'real',
      description:
        'The green channel in sRGB, from 0 to 1 for a color in the sRGB gamut.',
    },
  ],
  [
    'b',
    {
      kind: 'field',
      type: 'real',
      description:
        'The blue channel in sRGB, from 0 to 1 for a color in the sRGB gamut.',
    },
  ],
  [
    'l',
    {
      kind: 'field',
      type: 'real',
      description: 'The OKLCh lightness, from 0 (black) to 1 (white).',
    },
  ],
  [
    'c',
    {
      kind: 'field',
      type: 'real',
      description: 'The OKLCh chroma, from 0 (a gray) to about 0.4.',
    },
  ],
  [
    'h',
    {
      kind: 'field',
      type: 'real',
      description:
        'The OKLCh hue, in degrees, in [0, 360); 0 for a gray, which has no hue.',
    },
  ],
  [
    'alpha',
    {
      kind: 'field',
      type: 'real',
      description:
        'The opacity, from 0 (transparent) to 1 (opaque); 1 for a color with no alpha.',
    },
  ],
  [
    'hex',
    {
      kind: 'field',
      type: 'string',
      description:
        'The hex string of the color, `"#rrggbb"`, or `"#rrggbbaa"` with an alpha.',
    },
  ],
  [
    'matches',
    {
      kind: 'function',
      operator: 'ColorMatches',
      signature: COLOR_MATCHES_SIGNATURE,
      description:
        'Whether each sRGB channel and the alpha of the two colors differ by at most the tolerance.',
    },
  ],
  [
    'update',
    {
      kind: 'function',
      operator: 'ColorUpdate',
      signature: COLOR_UPDATE_SIGNATURE,
      description: 'A copy of the color with the named channels replaced.',
    },
  ],
]);

/** The names of the built-in fields of a color, in the order of
 * `COLOR_MEMBERS`. */
export const COLOR_FIELD_NAMES: readonly string[] = [...COLOR_MEMBERS]
  .filter(([, member]) => member.kind === 'field')
  .map(([name]) => name);

/** The sRGB channel fields and the OKLCh channel fields, in the order of
 * the operands of `Rgb` and of `Oklch`. */
const SRGB_FIELDS: readonly string[] = ['r', 'g', 'b'];
const OKLCH_FIELDS: readonly string[] = ['l', 'c', 'h'];

/**
 * The tolerance of `==` between two colors, on each sRGB channel and on the
 * alpha. It is above the difference that a conversion to another color space
 * and back makes in doubles (about 2e-15 for an sRGB channel) and below half
 * a step of an 8-bit channel (1/510), so one color written in two spaces is
 * equal to itself, and two 8-bit colors are equal only when their bytes are.
 */
const COLOR_EQUALITY_TOLERANCE = 1e-6;

/**
 * Whether `x` is a color value: a call of one of the five library color
 * constructors, with three channels and an optional alpha.
 */
export function isColorValue(
  x: Expression | undefined
): x is Expression & FunctionInterface {
  return (
    isFunction(x) &&
    COLOR_OPERATORS.has(x.operator) &&
    (x.nops === 3 || x.nops === 4) &&
    isLibraryOperator(x, x.operator)
  );
}

/** Whether `x` has a numeric value: a number literal (`NaN` included), or a
 * constant expression such as `Sqrt(2) / 2`. A symbol with no value does
 * not. */
function hasNumericValue(x: Expression): boolean {
  return isNumber(x) || !Number.isNaN(x.re);
}

/** The channels of a color value, as the built-in members read them. */
type ColorReading = {
  space: ColorChannelSpace;
  /** The three channels as `readColorChannels()` reads them, or `undefined`
   * when they do not make a color (a `NaN` channel, an infinite channel
   * that is not clamped). */
  channels: [number, number, number] | undefined;
  /** The alpha as written; 1 for a color with no alpha. */
  alpha: number;
};

/**
 * Read the channels and the alpha of the color value `color`, or answer
 * `undefined` when one of them has no numeric value (`Rgb(x, 0, 0)` with no
 * value for `x`): a member of such a color stays unevaluated.
 */
function readColorValue(
  color: Expression & FunctionInterface
): ColorReading | undefined {
  if (!color.ops.every(hasNumericValue)) return undefined;
  const [c0, c1, c2, alpha] = color.ops;
  const space = color.operator.toLowerCase() as ColorChannelSpace;
  return {
    space,
    channels: readColorChannels(space, c0.re, c1.re, c2.re),
    alpha: alpha === undefined ? 1 : alpha.re,
  };
}

/**
 * The sRGB channels, on the scale of 0 to 1, of the channels `channels` of
 * `space`. A color outside the sRGB gamut has a channel under 0 or over 1:
 * the channels are not clipped.
 */
function srgbChannelsOf(
  space: ColorChannelSpace,
  channels: [number, number, number]
): [number, number, number] {
  return channelsToSrgb(space, channels);
}

/**
 * The value of the built-in field `name` (one of `COLOR_FIELD_NAMES`) of
 * `color`, or `undefined` when the field stays unevaluated: `color` is not a
 * color value yet (a symbol of the type `color` with no value), or one of
 * its channels has no numeric value.
 *
 * A field of the color space the color is written in is the operand as
 * written, so an exact channel stays exact: `Rgb(1/3, 0, 0).r` is `1/3`. A
 * field of another space is a machine number, and `NaN` when the channels do
 * not make a color.
 *
 * The hue of a gray is 0: the hue that a conversion gives for a chroma
 * under `ACHROMATIC_CHROMA` is rounding noise (`AsOklch("#808080")` has the
 * hue 89.88 of a chroma of 2e-8).
 */
export function colorFieldValue(
  ce: ComputeEngine,
  color: Expression,
  name: string
): Expression | undefined {
  if (!isColorValue(color)) return undefined;
  const reading = readColorValue(color);
  if (reading === undefined) return undefined;
  const { space, channels } = reading;

  if (name === 'alpha') return color.ops[3] ?? ce.One;
  if (name === 'hex') return colorString(ce, color, 'hex');

  const srgbIndex = SRGB_FIELDS.indexOf(name);
  if (srgbIndex >= 0) {
    if (space === 'rgb') return color.ops[srgbIndex];
    if (channels === undefined) return ce.NaN;
    return ce.number(srgbChannelsOf(space, channels)[srgbIndex]);
  }

  const oklchIndex = OKLCH_FIELDS.indexOf(name);
  if (oklchIndex < 0) return undefined;
  // The lightness of an `Oklab` color is its OKLCh lightness.
  if (name !== 'h' && space === 'oklch') return color.ops[oklchIndex];
  if (name === 'l' && space === 'oklab') return color.ops[0];
  const oklch = channels === undefined ? null : colorExprToOklch(color);
  if (oklch === null) return ce.NaN;
  if (name === 'l') return ce.number(oklch.L);
  if (name === 'c') return ce.number(oklch.C);
  if (oklch.C < ACHROMATIC_CHROMA) return ce.Zero;
  if (oklch.H >= 0 && oklch.H < 360)
    return space === 'oklch' ? color.ops[2] : ce.number(oklch.H);
  return ce.number(((oklch.H % 360) + 360) % 360);
}

/**
 * Whether the two color values are the same color within `tolerance`: each
 * sRGB channel and the alpha differ by at most `tolerance`. A color with no
 * alpha has the alpha 1. The channels are compared as they are, also
 * outside the sRGB gamut.
 *
 * A color whose channels do not make a color (a `NaN` channel) matches no
 * color, itself included. `undefined` when a channel of either color has no
 * numeric value: the comparison is not decided.
 */
function colorsMatch(
  a: Expression & FunctionInterface,
  b: Expression & FunctionInterface,
  tolerance: number
): boolean | undefined {
  const x = readColorValue(a);
  const y = readColorValue(b);
  if (x === undefined || y === undefined) return undefined;
  if (x.channels === undefined || y.channels === undefined) return false;
  const p = srgbChannelsOf(x.space, x.channels);
  const q = srgbChannelsOf(y.space, y.channels);
  return (
    p.every((v, i) => Math.abs(v - q[i]) <= tolerance) &&
    Math.abs(x.alpha - y.alpha) <= tolerance
  );
}

/**
 * The `eq` handler of the five color heads: `==` of two color values is
 * `colorsMatch` with `COLOR_EQUALITY_TOLERANCE`, and `!=` is its negation.
 * A pair that is not two color values is left to the generic comparison:
 * an operand that is not evaluated yet (`Color("#ff0000")`) is compared
 * again after its evaluation. A color value and a string are not equal
 * (`color("navy") == "navy"` is `False`), as a tuple and a string are not
 * (CE-2084). A color and a value of another type have no rule here.
 */
function colorEq(a: Expression, b: Expression): boolean | undefined {
  if (isColorValue(a) && isString(b)) return false;
  if (!isColorValue(a) || !isColorValue(b)) return undefined;
  return colorsMatch(a, b, COLOR_EQUALITY_TOLERANCE);
}

/**
 * `ColorUpdate(color, changes)`: a copy of `color` with the channels named
 * by the keys of the dictionary `changes` replaced.
 *
 * The keys are of one model: `r`, `g`, `b` (the result is an `Rgb` color),
 * or `l`, `c`, `h` (an `Oklch` color). `alpha` goes with either, or alone,
 * and then the result keeps the head of `color`. Keys of two models, a key
 * that is not a channel, and a value that is not a number, are errors.
 *
 * A channel that is not replaced is the operand of `color` when the result
 * has the head of `color`, and otherwise the field of that name
 * (`colorFieldValue`).
 *
 * `undefined` when the operands are not a color value and a dictionary yet,
 * or when a field that the result needs is not evaluated.
 */
function colorUpdate(
  ce: ComputeEngine,
  color: Expression,
  changes: Expression
): Expression | undefined {
  if (!isColorValue(color) || !isDictionary(changes)) return undefined;
  const keys = changes.keys;
  const unknown = keys.find(
    (key) =>
      key !== 'alpha' &&
      !SRGB_FIELDS.includes(key) &&
      !OKLCH_FIELDS.includes(key)
  );
  if (unknown !== undefined)
    return ce.error(
      [
        'unknown-field',
        unknown,
        [...SRGB_FIELDS, ...OKLCH_FIELDS, 'alpha'].join(', '),
      ],
      changes.toString()
    );
  // A channel is a number. A value of another type is refused here: the
  // type of the dictionary does not state its values.
  for (const key of keys) {
    const given = changes.get(key)!;
    if (!given.type.matches('number') && given.type.type !== 'unknown')
      return ce.typeError('number', given.type, given);
  }
  const srgb = keys.some((key) => SRGB_FIELDS.includes(key));
  const oklch = keys.some((key) => OKLCH_FIELDS.includes(key));
  if (srgb && oklch)
    return ce.error(
      [
        'expected-value',
        'the keys of one model: `r`, `g`, `b`, or `l`, `c`, `h`',
      ],
      changes.toString()
    );

  const head = srgb ? 'Rgb' : oklch ? 'Oklch' : color.operator;
  const channels: Expression[] = [];
  for (const [i, name] of (srgb ? SRGB_FIELDS : OKLCH_FIELDS).entries()) {
    const channel =
      (srgb || oklch ? changes.get(name) : undefined) ??
      (head === color.operator
        ? color.ops[i]
        : colorFieldValue(ce, color, name));
    if (channel === undefined) return undefined;
    channels.push(channel);
  }
  // An alpha that reads as opaque is left out, as every color operator
  // leaves it out of its result.
  const alpha = changes.get('alpha') ?? color.ops[3];
  if (
    alpha !== undefined &&
    !(isNumber(alpha) && normalizeAlpha(alpha.re) === undefined)
  )
    channels.push(alpha);
  return ce.function(head, channels);
}

/**
 * The signature of the built-in function member `name` of a color
 * (`matches`, `update`), without its receiver: the signature of the
 * operator of the member after its first parameter. `undefined` when `name`
 * is not a function member.
 */
export function colorFunctionMemberSignature(
  name: string
): FunctionSignature | undefined {
  const member = COLOR_MEMBERS.get(name);
  if (member?.kind !== 'function') return undefined;
  let signature = MEMBER_SIGNATURES.get(name);
  if (signature === undefined) {
    const operator = parseType(member.signature);
    if (typeof operator !== 'object' || operator.kind !== 'signature')
      return undefined;
    signature = { ...operator, args: (operator.args ?? []).slice(1) };
    MEMBER_SIGNATURES.set(name, signature);
  }
  return signature;
}

/** The parsed signature of each function member, without its receiver. */
const MEMBER_SIGNATURES = new Map<string, FunctionSignature>();

/**
 * The value of a read `color.name` of a built-in function member (`matches`,
 * `update`): a function of the other arguments of the member, or `undefined`
 * when `name` is not a function member.
 *
 * A member call on a receiver of the static type `color` does not read this
 * value: it is the call of the operator of the member. This value answers a
 * member call whose receiver has no static type (`c => c.matches(d, 0.1)`),
 * which is a call of the field read `c.matches`.
 */
export function colorFunctionMemberValue(
  ce: ComputeEngine,
  color: Expression,
  name: string
): Expression | undefined {
  const member = COLOR_MEMBERS.get(name);
  const signature = colorFunctionMemberSignature(name);
  if (member?.kind !== 'function' || signature === undefined) return undefined;
  // A parameter takes the name of the signature, with a suffix while the
  // receiver has a symbol of that name (`Rgb(other, 0, 0)`), which the
  // parameter would capture.
  const parameters = (signature.args ?? []).map((arg, i) => {
    let parameter = arg.name ?? `x${i + 1}`;
    while (color.has(parameter)) parameter += '_';
    return parameter;
  });
  // The function is boxed in the scope of the library, so that its body
  // calls the library operator also where a definition of the program has
  // the name of the operator, as the member call of a receiver of the type
  // `color` does.
  return ce._inScope(ce.contextStack[0]?.lexicalScope, () =>
    ce.box([
      'Function',
      [member.operator, color, ...parameters],
      ...parameters,
    ] as Parameters<ComputeEngine['box']>[0])
  );
}

export const COLORS_LIBRARY: SymbolDefinitions = {
  Color: {
    description:
      'Parse a CSS-style color string to a color in the color space of the ' +
      'string: an Rgb color for a hex code, an `rgb()` spelling or a color ' +
      'name, an Hsl color for an `hsl()` spelling, and an Oklch or Oklab ' +
      'color for an `oklch()` or `oklab()` spelling',
    examples: ['Color("#ff8000")', 'Color("hsl(120 100% 50%)")'],
    complexity: 8000,
    signature: '(string) -> color',
    parameters: [
      {
        description:
          'A CSS color: a hex code, an `rgb()`, `hsl()`, `oklch()` or `oklab()` spelling, or a color name; a string that is not a color is an `incompatible-type` error.',
        sample: '"#ff8000"',
      },
    ],
    evaluate: (ops, { engine: ce }) => {
      const input = isString(ops[0]) ? ops[0].string : undefined;
      if (!input) return notAColor(ce, ops[0]);

      return colorStringToExpr(ce, input) ?? notAColor(ce, ops[0]);
    },
  },

  ColorToString: {
    description:
      'Convert a color to a string in the specified format: "hex" (the ' +
      'default), "rgb", "hsl", "oklch", "srgb" (the same as "hex") or ' +
      '"display-p3" (the CSS spelling `color(display-p3 r g b)`). The ' +
      'hex, rgb, hsl and srgb formats map the color into the sRGB gamut, ' +
      'and display-p3 maps it into the Display-P3 gamut, with the CSS Color ' +
      '4 gamut mapping: the OKLCh chroma is reduced at constant lightness ' +
      'and hue. The channels are not clipped one by one. The oklch format ' +
      'has no gamut and is not mapped',
    examples: [
      'ColorToString(Rgb(1, 0.5, 0))',
      'ColorToString(Oklch(0.7, 0.15, 30), "oklch")',
    ],
    complexity: 8000,
    signature: '(color: color | string | tuple, format: string?) -> string',
    parameters: {
      color: {
        description:
          'The color: a color head, a CSS color string or a tuple of sRGB channels in [0, 1].',
        sample: 'rgb(1, 0.5, 0)',
      },
      format: {
        description:
          'The output format, "hex" when omitted: "hex", "rgb", "hsl", "oklch", "srgb" or "display-p3", in any case; another name is an `expected-value` error.',
        sample: '"hsl"',
      },
    },
    evaluate: (ops, { engine: ce }) =>
      colorString(
        ce,
        ops[0],
        ops.length >= 2 && isString(ops[1])
          ? (ops[1].string?.toLowerCase() ?? '')
          : 'hex'
      ),
  },

  GamutMap: {
    description:
      'Map a color into a target gamut, "srgb" (the default) or ' +
      '"display-p3", with the CSS Color 4 gamut-mapping algorithm: the ' +
      'OKLCh chroma is reduced, at constant lightness and hue, until the ' +
      'color is inside the gamut or until clipping each channel changes the ' +
      'color by less than a just noticeable difference (ΔE_OK 0.02). A ' +
      'lightness of 1 or more gives white, and 0 or less gives black. A ' +
      'color already inside the gamut is returned unchanged. The result is ' +
      'an Rgb color, in sRGB coordinates also for "display-p3": its ' +
      'channels are in [0, 1] for "srgb", and for "display-p3" they can be ' +
      'outside [0, 1] (extended sRGB) for a color that is inside the ' +
      'Display-P3 gamut but outside the sRGB gamut. Color values themselves ' +
      'have no gamut: only this operator and the string output map a color',
    examples: [
      'GamutMap(Oklch(0.7, 0.4, 30))',
      'GamutMap(Oklch(0.7, 0.4, 30), "display-p3")',
    ],
    complexity: 8000,
    signature: '(color: color | string | tuple, gamut: string?) -> color',
    parameters: {
      color: {
        description:
          'The color to map: a color head, a CSS color string or a tuple of sRGB channels in [0, 1].',
        sample: 'oklch(0.7, 0.4, 30)',
      },
      gamut: {
        description:
          'The target gamut, "srgb" when omitted, or "display-p3", in any case; another name is an `expected-value` error.',
        sample: '"display-p3"',
      },
    },
    evaluate: (ops, { engine: ce }) => {
      let gamut: ColorGamut = 'srgb';
      if (ops.length >= 2 && ops[1] !== undefined) {
        const name = isString(ops[1]) ? ops[1].string : undefined;
        if (name === undefined) return ce.error('incompatible-type');
        const g = readColorGamut(name);
        if (g === undefined) return ce.error('expected-value');
        gamut = g;
      }

      const arg = ops[0];
      const rgb = extractRgb(ce, arg);
      if (!rgb) return notAColor(ce, arg);

      // An `Rgb` color already inside the gamut is returned as it is, so an
      // exact channel such as `1/2` stays exact. For `srgb` this requires
      // every channel in [0, 1]: a channel a little outside [0, 1] (within
      // the tolerance of the gamut test) goes to `gamutMapColor`, which
      // clips it, so the result is always in [0, 1].
      if (isFunction(arg) && arg.operator === 'Rgb') {
        const channels: [number, number, number] = [
          rgb.r / 255,
          rgb.g / 255,
          rgb.b / 255,
        ];
        const inside =
          gamut === 'srgb'
            ? channels.every((x) => x >= 0 && x <= 1)
            : inGamut(srgbToGamut(channels, gamut));
        if (inside) return normalizeColorHead(ce, arg);
      }

      const [r, g, b] = gamutToSrgb(gamutMapColor(arg, rgb, gamut), gamut);
      const args = [ce.number(r), ce.number(g), ce.number(b)];
      if (rgb.alpha !== undefined) args.push(ce.number(rgb.alpha));
      return ce.function('Rgb', args);
    },
  },

  ColorMix: {
    description: 'Mix two colors in OKLCh space',
    examples: [
      'ColorMix("#ff0000", "#0000ff")',
      'ColorMix("#ff0000", "#0000ff", 0.25)',
    ],
    complexity: 8000,
    signature:
      '(a: color | string | tuple, b: color | string | tuple, ratio: number?) -> color',
    parameters: {
      a: {
        description:
          'The first color: a color head, a CSS color string or a tuple of sRGB channels in [0, 1].',
        sample: '"#ff0000"',
      },
      b: {
        description: 'The second color, in the same spellings.',
        sample: '"#0000ff"',
      },
      ratio: {
        description:
          'The weight of the second color, from 0 (the first color) to 1 (the second color), clamped into that range; 0.5 when omitted.',
        sample: '0.25',
      },
    },
    evaluate: (ops, { engine: ce }) => {
      let ratio = 0.5;
      if (ops.length >= 3 && ops[2] !== undefined) {
        ratio = ops[2].re;
        if (!Number.isFinite(ratio)) return ce.error('expected-value');
        ratio = Math.max(0, Math.min(1, ratio));
      }

      // Both inputs converge on OklchColor (typed heads via wide-gamut path,
      // strings/Tuples via sRGB), then lerp in OKLCh and return as Oklch.
      const oklch1 = toOklch(ce, ops[0]);
      const oklch2 = toOklch(ce, ops[1]);
      if (!oklch1) return notAColor(ce, ops[0]);
      if (!oklch2) return notAColor(ce, ops[1]);

      return oklchToExpr(ce, lerpOklchColor(oklch1, oklch2, ratio));
    },
  },

  Colormap: {
    description:
      'Sample colors from a named palette. With no second argument, the colors of the palette. ' +
      'With an integer n >= 2, a list of n colors. With a number t in [0, 1] (clamped), the color at position t. ' +
      'The result type is `color` or `list<color>` when the selector determines which form applies. Otherwise it includes both. ' +
      'A sequential or diverging palette is a gradient: n gives n evenly spaced samples, and t an interpolated color. ' +
      'A categorical palette (such as "tycho11" or "tableau10") is a list of distinct colors and is never interpolated: ' +
      'n gives its first n colors, repeated from the start past the length of the palette, and t the nearest color, ' +
      'the color at index round(t × (length − 1))',
    examples: ['Colormap("viridis", 0.5)', 'Colormap("tableau10", 3)'],
    complexity: 8000,
    signature: '(string, number?) -> color | list<color>',
    type: ([, selector], context) => {
      if (!selector) return BoxedType.forResult('list<color>');
      const value = operandLiteralValue(selector);
      if (value !== undefined)
        return BoxedType.forResult(
          isPaletteCount(value) ? 'list<color>' : 'color'
        );
      const t = context.engine.type(selector.type);
      if (t.matches('integer<2..>')) return BoxedType.forResult('list<color>');
      if (t.matches('real') && t.isDisjointFrom('integer<2..>'))
        return BoxedType.forResult('color');
      return undefined;
    },
    // By position: the second argument is a count or a position depending
    // on its value, so no one name fits it.
    parameters: [
      {
        description:
          'The name of the palette, such as "viridis", "tableau10" or "tycho11"; an unknown name is an `expected-value` error.',
        sample: '"viridis"',
      },
      {
        description:
          'An integer n from 2 to 10000 gives a list of n colors (a larger n stays unevaluated); any other number is a position in [0, 1], clamped, and gives one color (1 is the last color, not a count).',
        sample: '0.5',
      },
    ],
    evaluate: (ops, { engine: ce }) => {
      const name = isString(ops[0]) ? ops[0].string : undefined;
      if (!name) return ce.error('incompatible-type');

      const palette = ALL_PALETTES[name];
      if (!palette) return ce.error('expected-value', name);

      // Variant 1: no second arg -> return full palette
      if (ops.length < 2 || ops[1] === undefined) {
        const colors = palette.map((hex) =>
          colorNumberToOklch(ce, parseColor(hex))
        );
        return ce.function('List', colors);
      }

      const val = ops[1].re;
      if (!Number.isFinite(val)) return ce.error('expected-value');

      // A categorical palette is a list of distinct colors, not a gradient:
      // it is indexed, never interpolated.
      const categorical = name in CATEGORICAL_PALETTES;

      // Variant 2: integer >= 2 -> n colors: the first n colors of a
      // categorical palette (repeated from the start past its length), or n
      // evenly spaced samples of a gradient
      if (isPaletteCount(val)) {
        const n = val;
        // One sample per requested color: the loop scales with the operand
        // VALUE, so past the cap the resampling stays symbolic.
        if (n > MAX_COLORMAP_SAMPLES) return undefined;
        const colors: any[] = [];
        for (let i = 0; i < n; i++) {
          colors.push(
            categorical
              ? colorNumberToOklch(ce, parseColor(palette[i % palette.length]))
              : samplePalette(ce, palette, i / (n - 1))
          );
        }
        return ce.function('List', colors);
      }

      // Variant 3: real in [0,1] -> the color at that position: the nearest
      // category of a categorical palette, an interpolated color of a
      // gradient (`colormapColor`, which the compiled runtime also calls)
      const color = colormapColor(name, val);
      return color ? oklchToExpr(ce, color) : ce.error('expected-value');
    },
  },

  ColorToColorspace: {
    description: 'Convert a color to components in a target color space',
    examples: [
      'ColorToColorspace(Rgb(1, 0.5, 0), "hsl")',
      'ColorToColorspace(Oklab(0.7, 0.1, 0.1), "oklch")',
    ],
    complexity: 8000,
    signature: '(color: color | string | tuple, space: string) -> tuple',
    parameters: {
      color: {
        description:
          'The color: a color head, a CSS color string or a tuple of sRGB channels in [0, 1].',
        sample: 'rgb(1, 0.5, 0)',
      },
      space: {
        description:
          'The target color space: "rgb", "hsl", "hsv", "oklab" (or "lab") or "oklch", in any case; another name is an `expected-value` error.',
        sample: '"hsl"',
      },
    },
    evaluate: (ops, { engine: ce }) => {
      const space = isString(ops[1]) ? ops[1].string?.toLowerCase() : undefined;
      if (!space) return ce.error('incompatible-type');

      // Wide-gamut path: if the input is a typed color head and the target
      // is OKLab or OKLCh, route directly without going through sRGB.
      if (space === 'oklch' || space === 'oklab' || space === 'lab') {
        const oklch = colorExprToOklch(ops[0]);
        if (oklch) {
          if (space === 'oklch')
            return componentsTuple(
              ce,
              [oklch.L, oklch.C, oklch.H],
              oklch.alpha
            );
          return componentsTuple(
            ce,
            oklchToOklabDoubles(oklch.L, oklch.C, oklch.H),
            oklch.alpha
          );
        }
      }

      const srgb = extractSrgb(ce, ops[0]);
      if (!srgb) return notAColor(ce, ops[0]);

      const alpha = srgb.alpha;
      const [r, g, b] = srgb.rgb;

      switch (space) {
        case 'rgb':
          return componentsTuple(ce, [r, g, b], alpha);

        // HSV and HSL convert from sRGB on the scale of 0 to 255.
        case 'hsl': {
          const rgb = extractRgb(ce, ops[0])!;
          const hsl = rgb255ToHsl(rgb.r, rgb.g, rgb.b);
          return componentsTuple(ce, [hsl.h, hsl.s, hsl.l], alpha);
        }

        case 'hsv': {
          const rgb = extractRgb(ce, ops[0])!;
          const hsv = rgb255ToHsv(rgb.r, rgb.g, rgb.b);
          return componentsTuple(ce, [hsv.h, hsv.s, hsv.v], alpha);
        }

        case 'oklch':
          return componentsTuple(ce, srgbToOklchDoubles(r, g, b), alpha);

        case 'oklab':
        case 'lab':
          return componentsTuple(ce, srgbToOklabDoubles(r, g, b), alpha);

        default:
          return ce.error('expected-value');
      }
    },
  },

  ColorFromColorspace: {
    description:
      'Build a color from channel values in a named color space. The result ' +
      'is a color on every route — the color head of the named space when ' +
      "evaluated, the target's color value when compiled. To read the " +
      'channels back out, call ColorToColorspace(color, space)',
    examples: [
      'ColorFromColorspace((120, 1, 0.5), "hsl")',
      'ColorFromColorspace((0.7, 0.15, 30, 0.5), "oklch")',
    ],
    complexity: 8000,
    signature: '(channels: color | tuple, space: string) -> color',
    parameters: {
      channels: {
        description:
          'Three channel values in the order of the space, and an optional alpha in [0, 1]; the channels of a color head are read as they are, ignoring its own space.',
        sample: '(120, 1, 0.5)',
      },
      space: {
        description:
          'The color space of the channels: "rgb", "hsl", "hsv", "oklab" (or "lab") or "oklch", in any case; another name is an `expected-value` error.',
        sample: '"hsl"',
      },
    },
    evaluate: (ops, { engine: ce }) => {
      const space = isString(ops[1]) ? ops[1].string?.toLowerCase() : undefined;
      if (!space) return ce.error('incompatible-type');
      const head = SPACE_COLOR_HEAD.get(space);
      if (head === undefined) return ce.error('expected-value');

      // Accept typed color heads (Rgb/Hsv/Hsl/Oklab/Oklch) directly: their
      // component layout matches the named colorspace, so unwrap and use them
      // as if they were a Tuple of the same components. The head's OWN space
      // is ignored at this position — `ColorFromColorspace(Rgb(0.5, 0.1, 20),
      // "oklch")` reads (0.5, 0.1, 20) as L, C and H.
      const arg = ops[0];
      if (
        !isFunction(arg) ||
        !(arg.operator === 'Tuple' || COLOR_OPERATORS.has(arg.operator)) ||
        arg.ops.length < 3
      )
        return notAColor(ce, arg);
      // The channels are read by the rule of the NAMED space
      // (`readColorChannels`), the rule a head of that space applies to its
      // own channels: the result of this operator is a head of that space.
      // So `ColorFromColorspace((30, +oo, 1), "hsv")` is `Hsv(30, 1, 1)`,
      // `ColorFromColorspace((2, 0, 0), "rgb")` is `Rgb(2, 0, 0)`, and a
      // `NaN`, an infinite hue or an infinite sRGB channel is
      // `incompatible-type`.
      const channels = readColorChannels(
        head.toLowerCase() as ColorChannelSpace,
        arg.ops[0].re,
        arg.ops[1].re,
        arg.ops[2].re
      );
      if (channels === undefined) return notAColor(ce, arg);
      const alpha = arg.ops.length >= 4 ? arg.ops[3].re : undefined;

      return colorHeadFromSpace(ce, head, channels, alpha);
    },
  },

  ColorContrast: {
    description: 'APCA contrast ratio between two colors',
    examples: [
      'ColorContrast("#ffffff", "#000000")',
      'ColorContrast("#000000", "#ffffff")',
    ],
    complexity: 8000,
    signature:
      '(background: color | string | tuple, foreground: color | string | tuple) -> number',
    parameters: {
      background: {
        description:
          'The background color: a color head, a CSS color string or a tuple of sRGB channels in [0, 1]; APCA is not symmetric, so dark text on a light background gives a positive contrast and light text on a dark one a negative contrast.',
        sample: '"#ffffff"',
      },
      foreground: {
        description: 'The text color, in the same spellings.',
        sample: '"#000000"',
      },
    },
    evaluate: (ops, { engine: ce }) => {
      const bgRgb = extractRgb(ce, ops[0]);
      const fgRgb = extractRgb(ce, ops[1]);
      if (!bgRgb) return notAColor(ce, ops[0]);
      if (!fgRgb) return notAColor(ce, ops[1]);
      return ce.number(apca(bgRgb, fgRgb));
    },
  },

  ContrastingColor: {
    description:
      'Choose the foreground color with better APCA contrast against a ' +
      'background, answered as given: the interpreter keeps the color head ' +
      'the candidate was written with, and a compiled target answers the ' +
      'same color in its canonical form',
    examples: [
      'ContrastingColor("#000080")',
      'ContrastingColor("#000080", "#ffd700", "#800080")',
    ],
    complexity: 8000,
    signature:
      '(background: color | string | tuple, a: (color | string | tuple)?, b: (color | string | tuple)?) -> color',
    parameters: {
      background: {
        description:
          'The background color: a color head, a CSS color string or a tuple of sRGB channels in [0, 1].',
        sample: '"#000080"',
      },
      a: {
        description:
          'The first candidate foreground color; it is used only with `b`, and without both candidates the result is white or black.',
        sample: '"#ffd700"',
      },
      b: {
        description:
          'The second candidate foreground color; on equal contrast the first candidate wins.',
        sample: '"#800080"',
      },
    },
    evaluate: (ops, { engine: ce }) => {
      const bgRgb = extractRgb(ce, ops[0]);
      if (!bgRgb) return notAColor(ce, ops[0]);

      // The comparison `contrastingColor()` of `@arnog/colors` makes: the
      // candidate with the larger ABSOLUTE APCA contrast against the
      // background wins, and the candidate is the FIRST argument of the
      // contrast. APCA is not symmetric in its two arguments, so that order
      // is part of the comparison, not an accident of spelling.
      const firstWins = (fg1: RgbColor, fg2: RgbColor): boolean =>
        Math.abs(apca(fg1, bgRgb)) >= Math.abs(apca(fg2, bgRgb));

      if (ops.length >= 3 && ops[1] !== undefined && ops[2] !== undefined) {
        const fg1 = extractRgb(ce, ops[1]);
        const fg2 = extractRgb(ce, ops[2]);
        if (!fg1) return notAColor(ce, ops[1]);
        if (!fg2) return notAColor(ce, ops[2]);
        return firstWins(fg1, fg2)
          ? asColorExpr(ce, ops[1], fg1)
          : asColorExpr(ce, ops[2], fg2);
      }

      // Default: the better of white and black, as `Rgb` heads.
      const white: RgbColor = { r: 255, g: 255, b: 255 };
      const black: RgbColor = { r: 0, g: 0, b: 0 };
      const chosen = firstWins(white, black) ? 1 : 0;
      return ce.function('Rgb', [
        ce.number(chosen),
        ce.number(chosen),
        ce.number(chosen),
      ]);
    },
  },

  // ---------------------------------------------------------------------------
  // Color constructors. Each preserves its colorspace on evaluation; the
  // operator name is the discriminator. Components are interpreted per
  // colorspace conventions (Rgb channels 0-1, Hsv/Hsl hue in degrees with
  // sat/value 0-1, Oklab/Oklch L 0-1 with standard a/b/C/H ranges). The
  // optional 4th argument is alpha in [0, 1]. A constructor does not change
  // its channels at evaluation time. The conversions read them by the rule of
  // `readColorChannels` (`numerics/color-conversion.ts`): an `Rgb` channel
  // outside [0, 1] is extended sRGB and is kept, HSV/HSL saturation, value
  // and lightness are clamped into [0, 1], and a `NaN` or an infinite
  // channel that is not clamped is `incompatible-type`.
  //
  // Two color values are equal when they are the same color, whatever heads
  // they were written with (`colorEq`).
  // ---------------------------------------------------------------------------

  Rgb: {
    description: 'sRGB color (channels 0-1, optional alpha 0-1)',
    examples: ['Rgb(1, 0.5, 0)', 'ColorToString(Rgb(1, 0.5, 0, 0.5))'],
    complexity: 8000,
    signature:
      '(r: broadcastable<real | signed_infinity | nan>, g: broadcastable<real | signed_infinity | nan>, b: broadcastable<real | signed_infinity | nan>, alpha: broadcastable<real | signed_infinity | nan>?) -> color',
    eq: colorEq,
    parameters: {
      r: {
        description:
          'The red channel, from 0 to 1; a value outside [0, 1] is extended sRGB and is kept.',
        sample: '1',
      },
      g: { description: 'The green channel, from 0 to 1.', sample: '0.5' },
      b: { description: 'The blue channel, from 0 to 1.', sample: '0' },
      alpha: {
        description:
          'The opacity, from 0 (transparent) to 1 (opaque, the default).',
        sample: '0.5',
      },
    },
  },
  Hsv: {
    description:
      'HSV color (hue degrees, saturation/value 0-1, optional alpha)',
    examples: ['AsRgb(Hsv(30, 1, 1))'],
    complexity: 8000,
    signature:
      '(h: broadcastable<real | signed_infinity | nan>, s: broadcastable<real | signed_infinity | nan>, v: broadcastable<real | signed_infinity | nan>, alpha: broadcastable<real | signed_infinity | nan>?) -> color',
    eq: colorEq,
    parameters: {
      h: { description: 'The hue, in degrees, read modulo 360.', sample: '30' },
      s: {
        description: 'The saturation, from 0 to 1; a value outside is clamped.',
        sample: '1',
      },
      v: {
        description:
          'The value (brightness), from 0 to 1; a value outside is clamped.',
        sample: '1',
      },
      alpha: {
        description:
          'The opacity, from 0 (transparent) to 1 (opaque, the default).',
        sample: '0.5',
      },
    },
  },
  Hsl: {
    description:
      'HSL color (hue degrees, saturation/lightness 0-1, optional alpha)',
    examples: ['AsRgb(Hsl(120, 1, 0.5))'],
    complexity: 8000,
    signature:
      '(h: broadcastable<real | signed_infinity | nan>, s: broadcastable<real | signed_infinity | nan>, l: broadcastable<real | signed_infinity | nan>, alpha: broadcastable<real | signed_infinity | nan>?) -> color',
    eq: colorEq,
    parameters: {
      h: {
        description: 'The hue, in degrees, read modulo 360.',
        sample: '120',
      },
      s: {
        description: 'The saturation, from 0 to 1; a value outside is clamped.',
        sample: '1',
      },
      l: {
        description:
          'The lightness, from 0 (black) to 1 (white); a value outside is clamped.',
        sample: '0.5',
      },
      alpha: {
        description:
          'The opacity, from 0 (transparent) to 1 (opaque, the default).',
        sample: '0.5',
      },
    },
  },
  Oklab: {
    description: 'OKLab color (L 0-1, a/b ~ -0.4..0.4, optional alpha)',
    examples: ['AsOklch(Oklab(0.7, 0.1, 0.1))'],
    complexity: 8000,
    signature:
      '(l: broadcastable<real | signed_infinity | nan>, a: broadcastable<real | signed_infinity | nan>, b: broadcastable<real | signed_infinity | nan>, alpha: broadcastable<real | signed_infinity | nan>?) -> color',
    eq: colorEq,
    parameters: {
      l: {
        description: 'The perceptual lightness, from 0 (black) to 1 (white).',
        sample: '0.7',
      },
      a: {
        description: 'The green-red axis, about -0.4 (green) to 0.4 (red).',
        sample: '0.1',
      },
      b: {
        description: 'The blue-yellow axis, about -0.4 (blue) to 0.4 (yellow).',
        sample: '0.1',
      },
      alpha: {
        description:
          'The opacity, from 0 (transparent) to 1 (opaque, the default).',
        sample: '0.5',
      },
    },
  },
  Oklch: {
    description: 'OKLCh color (L 0-1, C 0-~0.4, hue degrees, optional alpha)',
    examples: ['ColorToString(Oklch(0.7, 0.15, 30))'],
    complexity: 8000,
    signature:
      '(l: broadcastable<real | signed_infinity | nan>, c: broadcastable<real | signed_infinity | nan>, h: broadcastable<real | signed_infinity | nan>, alpha: broadcastable<real | signed_infinity | nan>?) -> color',
    eq: colorEq,
    parameters: {
      l: {
        description: 'The perceptual lightness, from 0 (black) to 1 (white).',
        sample: '0.7',
      },
      c: {
        description: 'The chroma, from 0 (gray) to about 0.4.',
        sample: '0.15',
      },
      h: { description: 'The hue angle, in degrees.', sample: '30' },
      alpha: {
        description:
          'The opacity, from 0 (transparent) to 1 (opaque, the default).',
        sample: '0.5',
      },
    },
  },

  Rgb255: {
    description:
      'sRGB color with channels on the scale of 0 to 255 (optional alpha ' +
      '0-1): `Rgb255(r, g, b, alpha)` is `Rgb(r/255, g/255, b/255, alpha)`',
    examples: [
      'Rgb255(255, 128, 0)',
      'ColorToString(Rgb255(255, 128, 0, 0.5))',
    ],
    complexity: 8000,
    signature:
      '(r: broadcastable<real | signed_infinity | nan>, g: broadcastable<real | signed_infinity | nan>, b: broadcastable<real | signed_infinity | nan>, alpha: broadcastable<real | signed_infinity | nan>?) -> color',
    parameters: {
      r: {
        description:
          'The red channel, from 0 to 255; a value outside [0, 255] is extended sRGB and is kept.',
        sample: '255',
      },
      g: { description: 'The green channel, from 0 to 255.', sample: '128' },
      b: { description: 'The blue channel, from 0 to 255.', sample: '0' },
      alpha: {
        description:
          'The opacity, from 0 (transparent) to 1 (opaque, the default): it is not on the scale of 0 to 255.',
        sample: '0.5',
      },
    },
    evaluate: (ops, { engine: ce, numericApproximation }) => {
      // An exact channel stays exact (`128/255`); `N()` gives a machine
      // number.
      const channel = (x: Expression): Expression => {
        const q = x.div(255);
        return numericApproximation ? q.N() : q;
      };
      const args = ops.slice(0, 3).map(channel);
      if (ops[3] !== undefined) args.push(ops[3]);
      return ce.function('Rgb', args);
    },
  },

  // ---------------------------------------------------------------------------
  // The function members of the type `color`. In Epsil each has a dot form:
  // `c.matches(d, tol)` is `ColorMatches(c, d, tol)`, and `c.update(…)` is
  // `ColorUpdate(c, …)` (`COLOR_MEMBERS`).
  // ---------------------------------------------------------------------------

  ColorMatches: {
    description:
      'Whether two colors are the same within a tolerance: True when each ' +
      'sRGB channel and the alpha of the two colors differ by at most the ' +
      'tolerance, whatever color space each color is written in. A color ' +
      'with no alpha has the alpha 1. A color with a NaN channel matches no ' +
      'color. `a == b` is this test with a tolerance of 1e-6. For a ' +
      'perceptual distance, use `ColorDelta`',
    examples: [
      'ColorMatches(Rgb(1, 0, 0), Hsl(0, 1, 0.5), 0.01)',
      'ColorMatches(Rgb(1, 0, 0), Rgb(0.9, 0, 0), 0.05)',
    ],
    complexity: 8000,
    signature: COLOR_MATCHES_SIGNATURE,
    parameters: {
      color: { description: 'The first color.', sample: 'rgb(1, 0, 0)' },
      other: { description: 'The second color.', sample: 'hsl(0, 1, 0.5)' },
      tolerance: {
        description:
          'The largest difference of an sRGB channel (on the scale of 0 to 1) or of the alpha between the two colors; one step of an 8-bit channel is 1/255.',
        sample: '0.01',
      },
    },
    evaluate: ([a, b, tolerance], { engine: ce }) => {
      if (!isColorValue(a) || !isColorValue(b)) return undefined;
      if (!hasNumericValue(tolerance)) return undefined;
      const matches = colorsMatch(a, b, tolerance.re);
      if (matches === undefined) return undefined;
      return matches ? ce.True : ce.False;
    },
  },

  ColorUpdate: {
    description:
      'A copy of a color with some channels replaced. The keys of the ' +
      'dictionary are of one model: `r`, `g`, `b` (sRGB, the result is an ' +
      'Rgb color) or `l`, `c`, `h` (OKLCh, the result is an Oklch color); ' +
      '`alpha` goes with either, or alone, and then the result is in the ' +
      'color space of the color. Keys of the two models together are an ' +
      '`expected-value` error, a key that is not a channel is an ' +
      '`unknown-field` error, and a value that is not a number is an ' +
      '`incompatible-type` error',
    examples: [
      'ColorUpdate(Rgb(1, 0, 0), {l -> 0.8})',
      'ColorUpdate(Rgb(1, 0, 0), {alpha -> 0.5})',
    ],
    complexity: 8000,
    signature: COLOR_UPDATE_SIGNATURE,
    parameters: {
      color: { description: 'The color to copy.', sample: 'rgb(1, 0, 0)' },
      channels: {
        description:
          'The channels to replace and their values: `{l -> 0.8}`, `{r -> 0, b -> 1}`, `{alpha -> 0.5}`.',
        sample: '{l -> 0.8}',
      },
    },
    evaluate: ([color, channels], { engine: ce }) =>
      colorUpdate(ce, color, channels),
  },

  // ---------------------------------------------------------------------------
  // Color-space conversions. Each accepts any of the five color heads, a color
  // string, or a 0-1 sRGB tuple — the same argument spellings as `ColorMix`
  // and the other color operators — and returns the same color in the named
  // space. If the input is already in the target space, returns the input
  // unchanged.
  //
  // Each one is `broadcastable`, so `AsRgb([c1, c2])` maps over a list of
  // colors. A numeric TUPLE at the parameter is one color in 0-1 sRGB
  // instead, consumed whole by the handler, so every definition below exempts
  // that shape from the generic broadcast (`broadcastExemptions: ['tuples']`).
  // Without the exemption `AsRgb((1, 0, 0))` was fanned into three one-number
  // applications and answered a tuple of three `incompatible-type` errors.
  // ---------------------------------------------------------------------------

  AsRgb: {
    examples: ['AsRgb(Hsl(120, 1, 0.5))', 'AsRgb("#ff8000")'],
    parameters: [
      {
        description:
          'The color: a color head, a CSS color string or a tuple of sRGB channels in [0, 1]; a list of colors gives a list.',
        sample: 'hsl(120, 1, 0.5)',
      },
    ],
    description: 'Convert any color to sRGB (channels 0-1)',
    complexity: 8000,
    // A numeric tuple is one color, not three colors — see the block comment
    // above.
    broadcastExemptions: ['tuples'],
    signature: '(broadcastable<color | string | tuple>) -> color',
    evaluate: (ops, { engine: ce }) => {
      const arg = ops[0];
      if (isFunction(arg) && arg.operator === 'Rgb')
        return normalizeColorHead(ce, arg);
      const srgb = extractSrgb(ce, arg);
      if (!srgb) return notAColor(ce, ops[0]);
      const args = srgb.rgb.map((x) => ce.number(x));
      if (srgb.alpha !== undefined) args.push(ce.number(srgb.alpha));
      return ce.function('Rgb', args);
    },
  },
  AsHsv: {
    examples: ['AsHsv(Rgb(1, 0.5, 0))'],
    parameters: [
      {
        description:
          'The color: a color head, a CSS color string or a tuple of sRGB channels in [0, 1]; a list of colors gives a list.',
        sample: 'rgb(1, 0.5, 0)',
      },
    ],
    description: 'Convert any color to HSV (hue degrees, s/v 0-1)',
    complexity: 8000,
    // A numeric tuple is one color, not three colors — see the block comment
    // above.
    broadcastExemptions: ['tuples'],
    signature: '(broadcastable<color | string | tuple>) -> color',
    evaluate: (ops, { engine: ce }) => {
      const arg = ops[0];
      if (isFunction(arg) && arg.operator === 'Hsv')
        return normalizeColorHead(ce, arg);
      const rgb = extractRgb(ce, arg);
      if (!rgb) return notAColor(ce, ops[0]);
      const hsv = rgb255ToHsv(rgb.r, rgb.g, rgb.b);
      const args = [ce.number(hsv.h), ce.number(hsv.s), ce.number(hsv.v)];
      if (rgb.alpha !== undefined) args.push(ce.number(rgb.alpha));
      return ce.function('Hsv', args);
    },
  },
  AsHsl: {
    examples: ['AsHsl(Rgb(1, 0.5, 0))'],
    parameters: [
      {
        description:
          'The color: a color head, a CSS color string or a tuple of sRGB channels in [0, 1]; a list of colors gives a list.',
        sample: 'rgb(1, 0.5, 0)',
      },
    ],
    description: 'Convert any color to HSL (hue degrees, s/l 0-1)',
    complexity: 8000,
    // A numeric tuple is one color, not three colors — see the block comment
    // above.
    broadcastExemptions: ['tuples'],
    signature: '(broadcastable<color | string | tuple>) -> color',
    evaluate: (ops, { engine: ce }) => {
      const arg = ops[0];
      if (isFunction(arg) && arg.operator === 'Hsl')
        return normalizeColorHead(ce, arg);
      const rgb = extractRgb(ce, arg);
      if (!rgb) return notAColor(ce, ops[0]);
      const hsl = rgb255ToHsl(rgb.r, rgb.g, rgb.b);
      const args = [ce.number(hsl.h), ce.number(hsl.s), ce.number(hsl.l)];
      if (rgb.alpha !== undefined) args.push(ce.number(rgb.alpha));
      return ce.function('Hsl', args);
    },
  },
  AsOklab: {
    examples: ['AsOklab(Oklch(0.7, 0.15, 30))'],
    parameters: [
      {
        description:
          'The color: a color head, a CSS color string or a tuple of sRGB channels in [0, 1]; a list of colors gives a list.',
        sample: 'oklch(0.7, 0.15, 30)',
      },
    ],
    description: 'Convert any color to OKLab',
    complexity: 8000,
    // A numeric tuple is one color, not three colors — see the block comment
    // above.
    broadcastExemptions: ['tuples'],
    signature: '(broadcastable<color | string | tuple>) -> color',
    evaluate: (ops, { engine: ce }) => {
      const arg = okStringAsHead(ce, ops[0]);
      if (isFunction(arg) && arg.operator === 'Oklab')
        return normalizeColorHead(ce, arg);
      // Wide-gamut path: Oklch → Oklab without an sRGB pinch.
      if (isFunction(arg) && arg.operator === 'Oklch') {
        const c = readColorExpr(arg);
        if (!c) return notAColor(ce, ops[0]);
        const lab = oklchToOklabDoubles(c.c0, c.c1, c.c2);
        const args = lab.map((x) => ce.number(x));
        if (c.alpha !== undefined) args.push(ce.number(c.alpha));
        return ce.function('Oklab', args);
      }
      const srgb = extractSrgb(ce, arg);
      if (!srgb) return notAColor(ce, ops[0]);
      const lab = srgbToOklabDoubles(...srgb.rgb);
      const args = lab.map((x) => ce.number(x));
      if (srgb.alpha !== undefined) args.push(ce.number(srgb.alpha));
      return ce.function('Oklab', args);
    },
  },
  AsOklch: {
    examples: ['AsOklch(Oklab(0.7, 0.1, 0.1))', 'AsOklch(Rgb(1, 0, 0))'],
    parameters: [
      {
        description:
          'The color: a color head, a CSS color string or a tuple of sRGB channels in [0, 1]; a list of colors gives a list.',
        sample: 'oklab(0.7, 0.1, 0.1)',
      },
    ],
    description: 'Convert any color to OKLCh',
    complexity: 8000,
    // A numeric tuple is one color, not three colors — see the block comment
    // above.
    broadcastExemptions: ['tuples'],
    signature: '(broadcastable<color | string | tuple>) -> color',
    evaluate: (ops, { engine: ce }) => {
      const arg = okStringAsHead(ce, ops[0]);
      if (isFunction(arg) && arg.operator === 'Oklch')
        return normalizeColorHead(ce, arg);
      // Wide-gamut path: Oklab → Oklch without an sRGB pinch.
      if (isFunction(arg) && arg.operator === 'Oklab') {
        const c = readColorExpr(arg);
        if (!c) return notAColor(ce, ops[0]);
        const oklch = oklabToOklchDoubles(c.c0, c.c1, c.c2);
        const args = oklch.map((x) => ce.number(x));
        if (c.alpha !== undefined) args.push(ce.number(c.alpha));
        return ce.function('Oklch', args);
      }
      const srgb = extractSrgb(ce, arg);
      if (!srgb) return notAColor(ce, ops[0]);
      const oklch = srgbToOklchDoubles(...srgb.rgb);
      const args = oklch.map((x) => ce.number(x));
      if (srgb.alpha !== undefined) args.push(ce.number(srgb.alpha));
      return ce.function('Oklch', args);
    },
  },

  // ---------------------------------------------------------------------------
  // Perceptual difference. Returns ΔE_OK (Euclidean distance in OKLab),
  // an approximately perceptually uniform scalar.
  // ---------------------------------------------------------------------------

  ColorDelta: {
    description: 'Perceptual color difference (ΔE_OK) between two colors',
    examples: [
      'ColorDelta(Rgb(1, 0, 0), Rgb(0.9, 0, 0))',
      'ColorDelta("#ffffff", "#000000")',
    ],
    complexity: 8000,
    // By position: the difference is symmetric.
    parameters: [
      {
        description:
          'The first color: a color head, a CSS color string or a tuple of sRGB channels in [0, 1].',
        sample: 'rgb(1, 0, 0)',
      },
      {
        description:
          'The second color; the result is 0 for the same color and about 1 between white and black.',
        sample: 'rgb(0.9, 0, 0)',
      },
    ],
    signature: '(color | string | tuple, color | string | tuple) -> number',
    evaluate: (ops, { engine: ce }) => {
      // The distance of the two colors in OKLab, each converted there
      // directly (`toOklab()`): a wide-gamut color is not clipped, and no
      // color goes through OKLCh and back.
      const a = toOklab(ce, ops[0]);
      const b = toOklab(ce, ops[1]);
      if (!a) return notAColor(ce, ops[0]);
      if (!b) return notAColor(ce, ops[1]);
      return ce.number(deltaOklabDoubles(a, b));
    },
  },
};

function isPaletteCount(value: number): boolean {
  return Number.isInteger(value) && value >= 2;
}
