/**
 * The lowering of the colour operators (README, "The colour lane").
 *
 * A colour is four parts, its three channels and its alpha, in the space of
 * the interpreter's value (`IRType.space`): `color.<space>` makes a colour
 * of its parts, `color.c0` to `color.alpha` read a part, and `fold` reads a
 * part of a colour that `color.<space>` makes as its operand. The
 * conversions among sRGB, OKLab and OKLCh, `ColorMix` and `ColorDelta` are
 * the kernels of `numerics/color-kernels.ts` over the IR (an `Arithmetic`
 * of IR values), so the compiled doubles are the interpreter's; the
 * conversions to and from HSV and HSL, `GamutMap` and the APCA contrast are
 * kernels of the runtime (`color.to.*`, `color.via.*`, `color.gamut.*`,
 * `color.contrast.*`), which compute as the interpreter does.
 *
 * A colour that can be of several spaces at run time (an `If` of an `Rgb`
 * and an `Oklch`) is the same colour in OKLCh, marked `mixed`: an operator
 * whose value depends on the space of its operand (`AsHsv`, `AsHsl`,
 * `ColorToString`, `GamutMap`) declines on it.
 *
 * The alpha is the fourth part: the constant 1 for a constructor of three
 * operands, the fourth operand as written otherwise. An operator reads it
 * as the interpreter does (`opaque()`, `normalizeAlpha()`), and gives the
 * alpha of its value as the interpreter's head does.
 *
 * The members of a colour (`Field`, `ColorMatches`, `Equal`, `NotEqual`,
 * `ColorUpdate`) read the parts, after the conversion that their space
 * needs, with the rules of `colorFieldValue()`, `colorsMatch()` and
 * `colorUpdate()` of `library/colors.ts`.
 */

import type { Expression } from '../../global-types.js';
import {
  isDictionary,
  isFunction,
  isNumber,
  isString,
} from '../../boxed-expression/type-guards.js';
import {
  ACHROMATIC_CHROMA,
  DOUBLES,
  deltaOklab,
  mixOklch,
  oklabToOklch,
  oklabToSrgb,
  oklchToOklab,
  srgbToOklab,
  type Arithmetic,
} from '../../numerics/color-kernels.js';
import {
  CHANNEL_MAX,
  COLORMAP_NAMES,
  readColorGamut,
} from '../../numerics/color-conversion.js';
import { colorStringToExpr } from '../../library/colors.js';
import { colorHelpers } from '../javascript-runtime.js';
import type { CompiledColor } from '../types.js';
import {
  decline,
  UNSETTLED_SHAPE,
  type Fn,
  type Lowering,
} from './lower-context.js';
import {
  sameShape,
  SEVERAL_SPACES,
  type ColorSpace,
  type IRType,
  type V,
} from './ir.js';
import { row, rowOfOp, type OperatorRow } from './operators.js';

/** A colour operand: its space and its four parts; `v`, the colour value
 *  when there is one (not for a tuple of three numbers). */
type Color = {
  readonly space: ColorSpace;
  readonly parts: readonly V[];
  readonly mixed: boolean;
  readonly v?: V;
};

const R = 'real' as const;
const B = 'boolean' as const;

/** The rows of the arithmetic of the kernels: the real signature only, with
 *  no rule of a head (no angle, no complex mode, no constant operand). */
const KERNEL: Readonly<Record<string, OperatorRow>> = Object.freeze({
  add: row(undefined, 2, [[[R, R], R, 'add']], {}),
  sub: row(undefined, 2, [[[R, R], R, 'sub']], {}),
  mul: row(undefined, 2, [[[R, R], R, 'mul']], {}),
  div: row(undefined, 2, [[[R, R], R, 'div']], {}),
  abs: row(undefined, 1, [[[R], R, 'abs']], {}),
  sqrt: row(undefined, 1, [[[R], R, 'sqrt']], {}),
  cbrt: row(undefined, 1, [[[R], R, 'cbrt']], {}),
  pow: row(undefined, 2, [[[R, R], R, 'pow']], {}),
  sin: row(undefined, 1, [[[R], R, 'sin']], {}),
  cos: row(undefined, 1, [[[R], R, 'cos']], {}),
  atan2: row(undefined, 2, [[[R, R], R, 'atan2']], {}),
  rem: row(undefined, 2, [[[R, R], R, 'rem']], {}),
  lt: row(undefined, 2, [[[R, R], B, 'lt']], {}),
  le: row(undefined, 2, [[[R, R], B, 'le']], {}),
  select: row(undefined, 3, [[[B, R, R], R, 'select']], {}),
  real: row(undefined, 1, [[['complex'], R, 'cre']], {}),
});

/** A value of the type `t` holds no colour. */
const holdsNoColor = (t: IRType): boolean =>
  ['real', 'integer', 'boolean', 'string', 'complex', 'nothing'].includes(
    t.lane
  );

/** The reads of an element of a list or of a field of a record. */
const READS: ReadonlySet<string> = new Set([
  'elem',
  'field',
  'at',
  'atu',
  'atp',
  'get',
]);

/** The constructors of a colour of three channels. */
export const COLOR_CONSTRUCTORS: Readonly<Record<string, ColorSpace>> =
  Object.freeze({
    Rgb: 'rgb',
    Hsl: 'hsl',
    Hsv: 'hsv',
    Oklab: 'oklab',
    Oklch: 'oklch',
  });

/** The heads that `lowerColor()` lowers. */
export const COLOR_HEADS: ReadonlySet<string> = new Set([
  ...Object.keys(COLOR_CONSTRUCTORS),
  'AsRgb',
  'AsHsl',
  'AsHsv',
  'AsOklab',
  'AsOklch',
  'ColorMix',
  'ColorDelta',
  'ColorContrast',
  'ContrastingColor',
  'GamutMap',
  'Colormap',
  'Color',
  'Rgb255',
  'ColorMatches',
  'ColorUpdate',
]);

/** The tolerance of `Equal` of two colours (`COLOR_EQUALITY_TOLERANCE` of
 *  `library/colors.ts`). */
const COLOR_EQUALITY_TOLERANCE = 1e-6;

/** The fields of a colour that are channels of sRGB and of OKLCh, in the
 *  order of the operands of `Rgb` and `Oklch` (`library/colors.ts`). */
const SRGB_FIELDS = ['r', 'g', 'b'];
const OKLCH_FIELDS = ['l', 'c', 'h'];

export type ColorLowering = {
  /** The colour operator `e` (`COLOR_HEADS`). */
  operator(e: Fn): V;
  /** The channels of `ColorToColorspace(c, space)`: three, and the alpha
   *  when it is a constant that is not opaque. */
  channelsIn(e: Fn): V[];
  /** The space and the four parts of the colour of `x` that
   *  `ColorToString` formats, or `undefined` (a colour that can be of
   *  several spaces, a list of colours). */
  formatted(x: Expression): [string, V[]] | undefined;
  /** `Field(c, name)` of the colour value `v`: a real number, or the
   *  string of `hex`. */
  field(e: Fn, v: V, name: string | undefined): V;
  /** `Equal(x, y)` of two colour values: a boolean. */
  equal(e: Expression, x: V, y: V): V;
  /** The colour `v` in OKLCh, made in the open region. */
  oklch(node: Expression, v: V): V;
  /** The colour `v` in OKLCh, marked `mixed`. */
  mixed(node: Expression, v: V): V;
  /** The colour `v` in its space, marked `mixed` when the space is sRGB or
   *  OKLCh (CE-2292). */
  marked(node: Expression, v: V): V;
  /** The colour of a `color` cell of an array (`lower-arrays.ts`) of its
   *  four bytes R, G, B, A: an sRGB colour of the parts `byte /
   *  CHANNEL_MAX`, as the interpreter reads a cell. */
  cell(e: Expression, bytes: readonly V[]): V;
  /** The four values that a store of the colour `v` in a `color` cell
   *  writes, each as its byte (`cbyte`): the fields `r`, `g`, `b` and the
   *  alpha as written, as the interpreter stores them (`colorCellBytes()`
   *  of `numerics/color-conversion.ts`). */
  stored(e: Expression, v: V): V[];
};

/** The conversions to OKLCh of the arms of joins, in a program, that are
 *  the operations of the kernels; the others call the kernel of the
 *  runtime. */
const INLINE_JOINS = 16;

export function colorLowering(cx: Lowering): ColorLowering {
  const { b } = cx;
  /** The conversions of joins so far (`INLINE_JOINS`). */
  let joins = 0;
  const type = (v: V): IRType => cx.type(v);
  const opRow = (op: string): OperatorRow => rowOfOp(cx.rows, op)!.row;

  /** The arithmetic of the kernels over IR values: an operation of
   *  constants is its double, as `DOUBLES` computes it. */
  const arithmetic = (e: Expression): Arithmetic<V, V> => {
    const k = (x: number) => b.constant(x, 'real');
    const op =
      (name: string, f: (...xs: number[]) => number) =>
      (...args: V[]): V => {
        const cs = args.map((a) => cx.constant(a));
        if (cs.every((c) => c !== undefined)) return k(f(...(cs as number[])));
        return cx.apply(e, KERNEL[name], args);
      };
    const test =
      (name: string, f: (x: number, y: number) => boolean) =>
      (x: V, y: V): V => {
        const [cx0, cy] = [cx.constant(x), cx.constant(y)];
        if (cx0 !== undefined && cy !== undefined)
          return b.constant(f(cx0, cy), 'boolean');
        return cx.apply(e, KERNEL[name], [x, y]);
      };
    return {
      constant: k,
      add: op('add', DOUBLES.add),
      sub: op('sub', DOUBLES.sub),
      mul: op('mul', DOUBLES.mul),
      div: op('div', DOUBLES.div),
      abs: op('abs', DOUBLES.abs),
      sqrt: op('sqrt', DOUBLES.sqrt),
      cbrt: op('cbrt', DOUBLES.cbrt),
      pow: op('pow', DOUBLES.pow),
      sin: op('sin', DOUBLES.sin),
      cos: op('cos', DOUBLES.cos),
      atan2: op('atan2', DOUBLES.atan2),
      less: test('lt', DOUBLES.less),
      lessEqual: test('le', DOUBLES.lessEqual),
      select: (c, then, otherwise) => {
        const known = b.constants.get(c);
        if (typeof known === 'boolean') return known ? then() : otherwise();
        const [x, y] = [then(), otherwise()];
        return x === y ? x : cx.apply(e, KERNEL.select, [c, x, y]);
      },
    };
  };

  /** The colour of `space` of the parts `parts`. */
  const make = (e: Expression, space: ColorSpace, parts: readonly V[]): V =>
    cx.apply(e, opRow(`color.${space}`), [...parts]);

  /** The kernel of the runtime `op` of the operands `args`. Of constant
   *  operands, when constants are folded (`Lowering.fold`), its value is
   *  computed now, by the member of `_SYS` that the code would call (the
   *  same doubles): a colour of constant parts, or a real constant. */
  const runtime = (e: Expression, op: string, args: readonly V[]): V => {
    const cs = args.map((a) => cx.constant(a));
    if (cx.fold && cs.every((c) => c !== undefined)) {
      const r = evaluated(op, cs as number[]);
      if (typeof r === 'number') return b.constant(r, 'real');
      return make(
        e,
        r.space as ColorSpace,
        [r.c0, r.c1, r.c2, r.alpha ?? 1].map((x) => b.constant(x, 'real'))
      );
    }
    return cx.apply(e, opRow(op), [...args]);
  };

  /** The values whose colours are proved opaque (`opaqueColors()`). */
  const proved = new Map<V, boolean>();

  /** Every colour that `v` holds (`v` itself, the elements of a list, the
   *  fields of a record) has the alpha 1, as the code proves it: a colour
   *  made of the constant alpha 1, a colour of an opaque kernel, and
   *  a value made of such colours (a list, a join of an `if` or a `loop`, an
   *  element or a field read of them, the result of a call of a function
   *  whose value is such a colour). A parameter (also the carried value of
   *  a loop), the result of a region and an input are not proved: their
   *  alpha is known at run time only. */
  const opaqueColors = (v: V): boolean => {
    const known = proved.get(v);
    if (known !== undefined) return known;
    // A value is not read again while it is proved: the values are made
    // once, and a parameter is not followed.
    proved.set(v, false);
    const r = provedOpaque(v);
    proved.set(v, r);
    return r;
  };
  const provedOpaque = (v: V): boolean => {
    const t = type(v);
    if (holdsNoColor(t)) return true;
    const i = b.defs.get(v);
    if (i !== undefined) {
      if (/^color\.(rgb|hsl|hsv|oklab|oklch)$/.test(i.op))
        return i.args.length === 4 && cx.constant(i.args[3]) === 1;
      // A whole-colour conversion preserves alpha. The kernels of real
      // operands below give a colour with no alpha.
      if (i.op.startsWith('color.oklab.')) return opaqueColors(i.args[0]);
      if (/^(color\.(to|via|gamut|oklch)\.|colormap$)/.test(i.op)) return true;
      // A read of an element or of a field holds the colours of its
      // operand.
      return (
        READS.has(i.op) &&
        i.args.every((a) => holdsNoColor(type(a)) || opaqueColors(a))
      );
    }
    const p = b.producers.get(v);
    if (p === undefined) return false;
    switch (p.k) {
      case 'list':
        return p.args.every(opaqueColors);
      case 'if': {
        const k = p.outs.indexOf(v);
        return opaqueColors(p.then.yields[k]) && opaqueColors(p.else.yields[k]);
      }
      case 'loop': {
        const k = p.outs.indexOf(v);
        return opaqueColors(p.init[k]) && opaqueColors(p.body.yields[k]);
      }
      // A result of a call of a user function: its value in the body of
      // the function, which is lowered before the call (a function being
      // lowered has no value yet, and is not proved).
      case 'call': {
        const k = p.outs.indexOf(v);
        const f = b.functions.find((g) => g.name === p.fn);
        const y = f?.body.yields[k];
        return y !== undefined && opaqueColors(y);
      }
      default:
        return false;
    }
  };

  /** The part `k` of the colour `v`. */
  const part = (e: Expression, v: V, k: number): V => {
    if (k === 3 && type(v).shape.length === 0 && opaqueColors(v)) return one();
    const i = b.defs.get(v);
    if (
      i !== undefined &&
      i.args.length === 4 &&
      /^color\.(rgb|hsl|hsv|oklab|oklch)$/.test(i.op) &&
      sameShape(type(i.args[k]).shape, type(v).shape)
    )
      return i.args[k];
    return cx.apply(e, opRow(`color.${['c0', 'c1', 'c2', 'alpha'][k]}`), [v]);
  };

  /** The colour value `v`, read as an operand. */
  const ofValue = (e: Expression, v: V): Color => {
    const t = type(v);
    if (t.space === undefined)
      decline(e, `${operatorOf(e)} of a colour whose space is not known`);
    return {
      space: t.space,
      parts: [0, 1, 2, 3].map((k) => part(e, v, k)),
      mixed: t.mixed === true,
      v,
    };
  };

  const operatorOf = (e: Expression) =>
    isFunction(e) ? e.operator : 'An operator';

  /** The colour of the operand `x` of `e`: a colour, or a tuple of three
   *  numbers, the channels of `Rgb` (`extractRgb()` of `library/colors.ts`). */
  const operand = (e: Fn, x: Expression): Color => {
    const v = cx.value(x)!;
    const t = type(v);
    const tuple = cx.tuples.get(v);
    if (
      tuple === 0 &&
      sameShape(t.shape, [3]) &&
      (t.lane === 'real' || t.lane === 'integer')
    ) {
      const channels = [1, 2, 3].map((k) =>
        cx.apply(e, 'At', [v, b.constant(k, 'integer')])
      );
      return {
        space: 'rgb',
        parts: [...channels, b.constant(1, 'real')],
        mixed: false,
      };
    }
    if (tuple !== undefined)
      decline(
        e,
        tuple === 1
          ? `\`${e.operator}\` of a list of tuples (a colour from a tuple compiles from one tuple of three real numbers only)`
          : `\`${e.operator}\` of a tuple that is not three real numbers (a colour from a tuple compiles from three sRGB channels only)`
      );
    if (t.lane !== 'color')
      decline(e, `\`${e.operator}\` of an operand that is not a colour`);
    return ofValue(e, v);
  };

  /** A kernel of the runtime of the three channels `args`: its parts. */
  const kernel = (e: Expression, op: string, args: readonly V[]): V[] =>
    [0, 1, 2].map((k) => part(e, runtime(e, op, args), k));

  const channels = (c: Color): V[] => c.parts.slice(0, 3);

  /** The extended sRGB channels of `c` (`channelsToSrgb()`). */
  const srgb = (e: Expression, c: Color): V[] => {
    const m = arithmetic(e);
    const [x, y, z] = channels(c);
    switch (c.space) {
      case 'rgb':
        return [x, y, z];
      case 'oklab':
        return oklabToSrgb(m, x, y, z);
      case 'oklch':
        return oklabToSrgb(m, ...oklchToOklab(m, x, y, z));
      default:
        return kernel(e, `color.to.rgb.${c.space}`, [x, y, z]);
    }
  };

  /** The OKLCh channels of `c` (`colorExprToOklch()`). */
  const lch = (e: Expression, c: Color): V[] => {
    const m = arithmetic(e);
    const [x, y, z] = channels(c);
    if (c.space === 'oklch') return [x, y, z];
    if (c.space === 'oklab') return oklabToOklch(m, x, y, z);
    return oklabToOklch(m, ...srgbToOklab(m, ...(srgb(e, c) as [V, V, V])));
  };

  /** The OKLab channels of `AsOklab(c)`. */
  const lab = (e: Expression, c: Color): V[] => {
    const m = arithmetic(e);
    const [x, y, z] = channels(c);
    if (c.space === 'oklab') return [x, y, z];
    if (c.space === 'oklch') return oklchToOklab(m, x, y, z);
    return srgbToOklab(m, ...(srgb(e, c) as [V, V, V]));
  };

  const one = () => b.constant(1, 'real');

  /** `x` and `y` are one value: the same value, or two equal constants. */
  const same = (x: V, y: V): boolean =>
    x === y ||
    (cx.constant(x) !== undefined && cx.constant(x) === cx.constant(y));

  /** The alpha `a` as an operator of the interpreter reads it, and as the
   *  head of its value holds it (`normalizeAlpha()`): 1 within 1e-9 of 1
   *  and for a value that is not finite, `a` otherwise. `a - a` is NaN for
   *  an `a` that is not finite, so the test is false for it. */
  const opaque = (e: Expression, a: V): V => {
    const m = arithmetic(e);
    const d = m.add(m.abs(m.sub(a, m.constant(1))), m.sub(a, a));
    return m.select(
      m.lessEqual(m.constant(1e-9), d),
      () => a,
      () => m.constant(1)
    );
  };

  /** The colour `space` of the three channels of the colour `k` that a
   *  kernel of the runtime gives (of the alpha 1), and of the alpha
   *  `alpha`: `k` itself for an alpha of 1. */
  const withAlpha = (e: Expression, space: ColorSpace, k: V, alpha: V): V =>
    cx.constant(alpha) === 1
      ? k
      : make(e, space, [part(e, k, 0), part(e, k, 1), part(e, k, 2), alpha]);

  /** The colour `c` as a colour of `space` (`As<space>`). The alpha is
   *  read as the interpreter reads it (`opaque()`). */
  const convert = (e: Fn, c: Color, space: ColorSpace): V => {
    const alpha = opaque(e, c.parts[3]);
    // A colour already in the space is the value itself. Not a `mixed`
    // one: the head of the result of a conversion is known, so the result
    // is a new value of the same parts with no flag.
    if (
      c.space === space &&
      c.v !== undefined &&
      !c.mixed &&
      space !== 'hsv' &&
      space !== 'hsl' &&
      same(alpha, c.parts[3])
    )
      return c.v;
    // On JavaScript a list operation costs a loop and a new list. Convert
    // each colour in one pass, keeping the scalar arithmetic for one colour.
    if (
      space === 'oklab' &&
      c.v !== undefined &&
      type(c.v).shape.length > 0 &&
      cx.runtimeLengths &&
      !cx.interval &&
      !cx.bigint
    )
      return cx.apply(e, opRow(`color.oklab.${c.space}`), [c.v]);
    switch (space) {
      case 'rgb':
        return make(e, 'rgb', [...srgb(e, c), alpha]);
      case 'oklab':
        return make(e, 'oklab', [...lab(e, c), alpha]);
      case 'oklch':
        return make(e, 'oklch', [...lch(e, c), alpha]);
      default:
        if (c.mixed) decline(e, `\`${e.operator}\` of ${SEVERAL_SPACES}`);
        return withAlpha(
          e,
          space,
          runtime(e, `color.to.${space}.${c.space}`, channels(c)),
          alpha
        );
    }
  };

  /** The condition that the channels of `c` make a colour
   *  (`readColorChannels()`): of sRGB, OKLab and OKLCh, three finite
   *  channels; of HSV and HSL, whose saturation and value are clamped, the
   *  sRGB channels of the kernel of the runtime, which are NaN where the
   *  channels make no colour. `x * 0` is NaN for an `x` that is not
   *  finite. */
  const valid = (e: Expression, c: Color): V => {
    const m = arithmetic(e);
    const xs =
      c.space === 'hsv' || c.space === 'hsl' ? srgb(e, c) : channels(c);
    const z = xs
      .map((x) => m.mul(x, m.constant(0)))
      .reduce((x, y) => m.add(x, y));
    return m.lessEqual(z, m.constant(0));
  };

  /** `x` where `ok` holds, else NaN: a field of a colour whose channels
   *  make no colour is NaN (`colorFieldValue()`). */
  const guarded = (e: Expression, ok: V, x: V): V =>
    arithmetic(e).select(
      ok,
      () => x,
      () => b.constant(NaN, 'real')
    );

  /** The remainder `x % y` of JavaScript, of a sign of `x`. */
  const rem = (e: Expression, x: V, y: V): V => {
    const [cx0, cy] = [cx.constant(x), cx.constant(y)];
    if (cx0 !== undefined && cy !== undefined)
      return b.constant(cx0 % cy, 'real');
    return cx.apply(e, KERNEL.rem, [x, y]);
  };

  /** The field of OKLCh `j` (0 `l`, 1 `c`, 2 `h`) of the colour `c`, as
   *  `colorFieldValue()`: the channel as written of the space of `c` (the
   *  lightness of an OKLab colour too); else the converted channel, NaN
   *  where the channels make no colour, and for the hue 0 under a chroma of
   *  `ACHROMATIC_CHROMA` and the hue reduced into [0, 360). */
  const lchField = (e: Expression, c: Color, j: number): V => {
    const [x, y] = channels(c);
    if (j === 0 && (c.space === 'oklch' || c.space === 'oklab')) return x;
    if (j === 1 && c.space === 'oklch') return y;
    const m = arithmetic(e);
    const [L, C, H] = lch(e, c);
    const ok = valid(e, c);
    if (j < 2) return guarded(e, ok, j === 0 ? L : C);
    const [zero, turn] = [m.constant(0), m.constant(360)];
    let reduced: V | undefined;
    const reduce = () =>
      (reduced ??= rem(e, m.add(rem(e, H, turn), turn), turn));
    const hue = m.select(
      m.less(C, m.constant(ACHROMATIC_CHROMA)),
      () => zero,
      () =>
        m.select(
          m.lessEqual(zero, H),
          () => m.select(m.less(H, turn), () => H, reduce),
          reduce
        )
    );
    return guarded(e, ok, hue);
  };

  /** The sRGB field `i` (0 `r`, 1 `g`, 2 `b`) of the colour `c`
   *  (`colorFieldValue()`): the channel as written of an `Rgb` colour; else
   *  the converted channel, NaN where the channels make no colour. */
  const srgbField = (e: Expression, c: Color, i: number): V =>
    c.space === 'rgb' ? c.parts[i] : guarded(e, valid(e, c), srgb(e, c)[i]);

  /** `ColorMatches(a, d, tolerance)` (`colorsMatch()`): each sRGB channel
   *  and the alpha as written differ by at most `tolerance`. A colour whose
   *  channels make no colour has NaN channels, so each test is false. */
  const matches = (e: Expression, a: Color, d: Color, tolerance: V): V => {
    const m = arithmetic(e);
    // Of an sRGB colour and a finite constant tolerance, the channels as
    // they are: a channel that is not finite makes its own test false
    // (`abs(x - y)` is NaN or infinite), so the conjunction is false, as
    // with the NaN channels of the guard. So the test of a cell of an
    // `array<color>` is a test of its bytes (`colorCellRule()` of
    // `passes.ts`).
    const t = cx.constant(tolerance);
    const plain = t !== undefined && Number.isFinite(t);
    const srgbOf = (c: Color): V[] => {
      if (plain && c.space === 'rgb') return channels(c);
      const ok = valid(e, c);
      return srgb(e, c).map((x) => guarded(e, ok, x));
    };
    const [p, q] = [srgbOf(a), srgbOf(d)];
    const near = (x: V, y: V) => m.lessEqual(m.abs(m.sub(x, y)), tolerance);
    return [
      ...[0, 1, 2].map((k) => near(p[k], q[k])),
      near(a.parts[3], d.parts[3]),
    ].reduce((x, y) => cx.apply(e, 'And', [x, y]));
  };

  /** A channel or an alpha operand `x` of the constructor `e`: a real
   *  number. In complex mode a real value can use complex storage.
   *  A non-real value gives an interpreter error (CE-2836). */
  const channelOf = (e: Fn, x: Expression, alpha = false): V => {
    const v = cx.value(x)!;
    const lane = type(v).lane;
    if (cx.tuples.has(v)) decline(e, `\`${e.operator}\` of a tuple channel`);
    // The alpha field exposes its operand directly. Keep a complex
    // representation out of that field.
    if (lane === 'complex' && alpha)
      decline(e, `\`${e.operator}\` of an alpha that is not a real number`);
    if (lane === 'complex') return cx.apply(e, KERNEL.real, [v]);
    if (lane !== 'real' && lane !== 'integer')
      decline(e, `\`${e.operator}\` of a channel that is not a number`);
    return v;
  };

  /** The four parts of the constructor `e`: three channels and the alpha
   *  as written, 1 when it is absent. */
  const constructorParts = (e: Fn): V[] => {
    if (e.nops !== 3 && e.nops !== 4)
      decline(e, `\`${e.operator}\` of ${e.nops} operands`);
    return [
      ...e.ops.slice(0, 3).map((x) => channelOf(e, x)),
      e.nops === 4 ? channelOf(e, e.ops[3], true) : one(),
    ];
  };

  /** `color.contrast.<a>.<b>`: the APCA contrast `apca(a, bg)` of the
   *  colour `a` against the background `bg`. APCA is not symmetric: the
   *  colour comes first, as in the interpreter's `ContrastingColor`, and
   *  `ColorContrast(bg, fg)` passes its operands in the order written. */
  const contrast = (e: Expression, a: Color, bg: Color): V =>
    runtime(e, `color.contrast.${a.space}.${bg.space}`, [
      ...channels(a),
      ...channels(bg),
    ]);

  /** The operand `x` of `e`, a colour value: `ColorMatches` and
   *  `ColorUpdate` take a colour, not a tuple of channels. */
  const colorOperand = (e: Fn, x: Expression): Color => {
    const v = cx.value(x)!;
    const t = type(v);
    if (t.lane !== 'color' || t.shape.length > 0 || cx.tuples.has(v))
      decline(e, `\`${e.operator}\` of an operand that is not a colour`);
    return ofValue(e, v);
  };

  /** `ColorUpdate(c, {…})` of a dictionary literal, whose keys are read
   *  when the code is compiled, as `colorUpdate()` of `library/colors.ts`:
   *  `r`, `g`, `b` give an sRGB colour, `l`, `c`, `h` an OKLCh colour, and
   *  `alpha` alone the space of `c`. A channel that is not replaced is the
   *  part of `c` of that space, else its field (`srgbField()`,
   *  `lchField()`). The alpha is read as the head of the interpreter's
   *  value holds it (`opaque()`). */
  const update = (e: Fn): V => {
    if (e.nops !== 2) decline(e, `\`ColorUpdate\` of ${e.nops} operands`);
    const c = colorOperand(e, e.ops[0]);
    const d = e.ops[1];
    if (!isDictionary(d))
      decline(
        e,
        '`ColorUpdate` of channels that are not a dictionary literal (the keys are read when the code is compiled)'
      );
    const keys = d.keys;
    const unknown = keys.find(
      (k) =>
        k !== 'alpha' && !SRGB_FIELDS.includes(k) && !OKLCH_FIELDS.includes(k)
    );
    if (unknown !== undefined)
      decline(
        e,
        `\`ColorUpdate\` of the key \`${unknown}\`, which is not a channel`
      );
    const srgbKeys = keys.some((k) => SRGB_FIELDS.includes(k));
    const lchKeys = keys.some((k) => OKLCH_FIELDS.includes(k));
    if (srgbKeys && lchKeys)
      decline(e, '`ColorUpdate` of keys of two models (r, g, b and l, c, h)');
    const given = new Map(
      keys.map((k) => {
        const v = cx.value(d.get(k)!)!;
        const t = type(v);
        if (
          !['real', 'integer'].includes(t.lane) ||
          t.shape.length > 0 ||
          cx.tuples.has(v)
        )
          decline(
            e,
            `\`ColorUpdate\` of a value of ${k} that is not a real number`
          );
        return [k, v];
      })
    );
    const alpha = opaque(e, given.get('alpha') ?? c.parts[3]);
    if (!srgbKeys && !lchKeys) {
      const v = make(e, c.space, [...channels(c), alpha]);
      return c.mixed ? mixedColor(e, v) : v;
    }
    if (srgbKeys)
      return make(e, 'rgb', [
        ...SRGB_FIELDS.map((k, i) => given.get(k) ?? srgbField(e, c, i)),
        alpha,
      ]);
    // The interpreter's colour of a `mixed` value has the space of the arm
    // taken: a channel of an OKLCh arm as written, the field of another.
    if (c.mixed && OKLCH_FIELDS.some((k) => !given.has(k)))
      decline(
        e,
        `\`ColorUpdate\` of l, c or h, with a channel that is not replaced, of ${SEVERAL_SPACES}`
      );
    return make(e, 'oklch', [
      ...OKLCH_FIELDS.map(
        (k, j) =>
          given.get(k) ?? (c.space === 'oklch' ? c.parts[j] : lchField(e, c, j))
      ),
      alpha,
    ]);
  };

  /** `i` makes a colour of its four parts (`color.<space>`). */
  const isMake = (i: { op: string; args: readonly V[] } | undefined): boolean =>
    i !== undefined &&
    i.args.length === 4 &&
    /^color\.(rgb|hsl|hsv|oklab|oklch)$/.test(i.op);

  /** The value `x` is computed from the real part of a complex value
   *  (`cre`), through at most 8 operations. */
  const fromRealPart = (x: V, depth = 8): boolean => {
    const d = b.defs.get(x);
    if (d === undefined) return false;
    if (d.op === 'cre') return true;
    return depth > 0 && d.args.some((a) => fromRealPart(a, depth - 1));
  };

  /** `Field(c, name)` of the colour value `v` (`colorFieldValue()`). */
  const field = (e: Fn, v: V, name: string | undefined): V => {
    const c = ofValue(e, v);
    const i = name === undefined ? -1 : SRGB_FIELDS.indexOf(name);
    const j = name === undefined ? -1 : OKLCH_FIELDS.indexOf(name);
    // The part that the field reads as written, which is the operand: the
    // constructor stores only a real component. For a channel of
    // complex type the field conservatively declines when it is computed
    // from a real part (`Rgb255(Sqrt(x), 0, 0).r`), and in the complex mode
    // when the constructor is not in sight (a colour of a call, of a join,
    // of a list), since its channel can be one.
    let read = name === 'alpha' ? 3 : -1;
    if (c.space === 'rgb' && i >= 0) read = i;
    if (c.space === 'oklch' && j >= 0) read = j;
    if (c.space === 'oklab' && j === 0) read = 0;
    if (
      read >= 0 &&
      read < 3 &&
      (fromRealPart(c.parts[read]) ||
        (cx.wide === 'complex' && !isMake(b.defs.get(v))))
    )
      decline(e, 'a field of a colour of a complex channel');
    if (name === 'alpha') return c.parts[3];
    if (name === 'hex') {
      if (c.mixed) decline(e, `the field hex of ${SEVERAL_SPACES}`);
      return cx.apply(e, opRow(`colortostring.${c.space}.hex`), [...c.parts]);
    }
    if (i >= 0) return srgbField(e, c, i);
    if (j >= 0) return lchField(e, c, j);
    decline(
      e,
      `the field ${name === undefined ? '(not a string literal)' : `\`${name}\``} of a colour`
    );
  };

  const operator = (e: Fn): V => {
    const space = COLOR_CONSTRUCTORS[e.operator];
    if (space !== undefined) return make(e, space, constructorParts(e));
    switch (e.operator) {
      case 'Rgb255': {
        // `Rgb(r/255, g/255, b/255, alpha)`: the alpha is not scaled.
        const [r, g, bl, alpha] = constructorParts(e);
        const m = arithmetic(e);
        return make(e, 'rgb', [
          ...[r, g, bl].map((x) => m.div(x, m.constant(255))),
          alpha,
        ]);
      }
      case 'Color': {
        // `Color` of a string literal: the colour of the interpreter, in
        // the space of the string (`colorStringToExpr()`).
        const s =
          e.nops === 1 && isString(e.ops[0]) ? e.ops[0].string : undefined;
        const x = s === undefined ? undefined : colorStringToExpr(e.engine, s);
        if (x === undefined || !isFunction(x))
          decline(
            e,
            '`Color` of an operand that is not a literal colour string'
          );
        return operator(x as Fn);
      }
      case 'ColorMatches': {
        if (e.nops !== 3) decline(e, `\`ColorMatches\` of ${e.nops} operands`);
        const [a, d] = [colorOperand(e, e.ops[0]), colorOperand(e, e.ops[1])];
        const tolerance = cx.value(e.ops[2])!;
        if (
          !['real', 'integer'].includes(type(tolerance).lane) ||
          type(tolerance).shape.length > 0 ||
          cx.tuples.has(tolerance)
        )
          decline(e, '`ColorMatches` of a tolerance that is not a real number');
        return matches(e, a, d, tolerance);
      }
      case 'ColorUpdate':
        return update(e);
      case 'AsRgb':
      case 'AsHsl':
      case 'AsHsv':
      case 'AsOklab':
      case 'AsOklch': {
        if (e.nops !== 1) decline(e, `\`${e.operator}\` of ${e.nops} operands`);
        const to = e.operator.slice(2).toLowerCase() as ColorSpace;
        // A literal list of colours: each element by itself, in its space.
        const l = e.ops[0];
        if (isFunction(l, 'List') && l.nops > 0)
          return cx.list(
            l,
            l.ops.map((x) => convert(e, operand(e, x), to))
          );
        return convert(e, operand(e, e.ops[0]), to);
      }
      case 'ColorMix': {
        if (e.nops !== 2 && e.nops !== 3)
          decline(e, `ColorMix of ${e.nops} operands`);
        const [a, c] = [operand(e, e.ops[0]), operand(e, e.ops[1])];
        // `ColorMix(a, b)` mixes at the ratio 0.5; the ratio is clamped
        // into [0, 1], as the interpreter. A ratio that is not finite (an
        // error of the interpreter) gives the NaN colour: `t * 0` is NaN
        // for it and 0 otherwise.
        const m = arithmetic(e);
        const t = e.nops === 2 ? m.constant(0.5) : cx.value(e.ops[2])!;
        if (
          !['real', 'integer'].includes(type(t).lane) ||
          type(t).shape.length > 0
        )
          decline(e, '`ColorMix` of a ratio that is not a real number');
        const ratio = m.select(
          m.less(t, m.constant(0)),
          () => m.constant(0),
          () =>
            m.select(
              m.less(m.constant(1), t),
              () => m.constant(1),
              () => t
            )
        );
        const finite = m.add(ratio, m.mul(t, m.constant(0)));
        // The alphas as the interpreter reads them, mixed; the alpha of the
        // mix is read again (`lerpOklchColor()`). Two equal constants mix
        // to that constant: `x + 0 * t` is `x` for a finite `t`.
        const [p, q] = [opaque(e, a.parts[3]), opaque(e, c.parts[3])];
        const [L, C, H, A] = mixOklch(
          m,
          [...lch(e, a), p],
          [...lch(e, c), q],
          finite
        );
        return make(e, 'oklch', [L, C, H, same(p, q) ? p : opaque(e, A)]);
      }
      case 'ColorDelta': {
        if (e.nops !== 2) decline(e, `\`ColorDelta\` of ${e.nops} operands`);
        const m = arithmetic(e);
        // The distance in OKLab of the two colours, each converted there
        // directly, as the interpreter does (`toOklab()` of
        // `library/colors.ts`).
        const [x, y] = e.ops.map((op) => lab(e, operand(e, op)));
        return deltaOklab(m, x, y);
      }
      case 'ColorContrast': {
        if (e.nops !== 2) decline(e, `\`ColorContrast\` of ${e.nops} operands`);
        const [bg, fg] = [operand(e, e.ops[0]), operand(e, e.ops[1])];
        return runtime(e, `color.contrast.${bg.space}.${fg.space}`, [
          ...channels(bg),
          ...channels(fg),
        ]);
      }
      case 'ContrastingColor': {
        const m = arithmetic(e);
        const bg = operand(e, e.ops[0]);
        if (e.nops === 1) {
          // White or black, the better against the background, an `Rgb`.
          const rgb = (x: number): Color => ({
            space: 'rgb',
            parts: [x, x, x, 1].map((y) => m.constant(y)),
            mixed: false,
          });
          const white = m.abs(contrast(e, rgb(1), bg));
          const black = m.abs(contrast(e, rgb(0), bg));
          // A background of no finite contrast (an error of the
          // interpreter) gives the NaN colour: `white * 0` is NaN for it.
          const x = m.add(
            m.select(
              m.lessEqual(black, white),
              () => m.constant(1),
              () => m.constant(0)
            ),
            m.mul(white, m.constant(0))
          );
          return make(e, 'rgb', [x, x, x, one()]);
        }
        if (e.nops !== 3)
          decline(e, `\`ContrastingColor\` of ${e.nops} operands`);
        let [p, q] = [operand(e, e.ops[1]), operand(e, e.ops[2])];
        // The candidate of the larger absolute contrast against the
        // background, the first at a tie, as it is.
        const [cq, cp] = [m.abs(contrast(e, q, bg)), m.abs(contrast(e, p, bg))];
        const first = m.lessEqual(cq, cp);
        // A contrast that is not finite (a colour of non-finite channels,
        // an error of the interpreter) gives the NaN colour.
        const nan = m.mul(m.add(cp, cq), m.constant(0));
        const mixed = p.space !== q.space || p.mixed || q.mixed;
        if (p.space !== q.space) {
          const toLch = (c: Color): Color => ({
            space: 'oklch',
            parts: [...lch(e, c), c.parts[3]],
            mixed: true,
          });
          [p, q] = [toLch(p), toLch(q)];
        }
        const parts = p.parts.map((x, k) =>
          k === 3
            ? m.select(
                first,
                () => x,
                () => q.parts[k]
              )
            : m.add(
                m.select(
                  first,
                  () => x,
                  () => q.parts[k]
                ),
                nan
              )
        );
        const v = make(e, p.space, parts);
        return mixed ? mixedColor(e, v) : v;
      }
      case 'GamutMap': {
        if (e.nops !== 1 && e.nops !== 2)
          decline(e, `GamutMap of ${e.nops} operands`);
        // The gamut is a string literal: `srgb` when it is absent.
        const gamut =
          e.nops === 1
            ? 'srgb'
            : isString(e.ops[1])
              ? readColorGamut(e.ops[1].string)
              : undefined;
        if (gamut === undefined)
          decline(
            e,
            '`GamutMap` of a gamut that is not the literal `"srgb"` or `"display-p3"`'
          );
        const c = operand(e, e.ops[0]);
        if (c.mixed) decline(e, `GamutMap of ${SEVERAL_SPACES}`);
        // A tuple is not an `Rgb` head: the interpreter maps it with no
        // test of the gamut first.
        const from = c.v === undefined ? 'tuple' : c.space;
        const g = gamut === 'srgb' ? 'srgb' : 'p3';
        // The result has the alpha of the operand, as the interpreter reads
        // it.
        return withAlpha(
          e,
          'rgb',
          runtime(e, `color.gamut.${g}.${from}`, channels(c)),
          opaque(e, c.parts[3])
        );
      }
      case 'Colormap': {
        // `Colormap(name, t)` of a palette named by a string literal. Its
        // value is a list of colours when `t` is an integer of 2 or more,
        // so it compiles only when the position is a literal that is not
        // one, or when its static type is a range below 2 (`real<0..1>`):
        // the shape is settled at compile time (R1 of
        // docs/COMPILATION-MODEL.md).
        const name =
          e.nops === 2 && isString(e.ops[0]) ? e.ops[0].string : undefined;
        const k = name === undefined ? -1 : COLORMAP_NAMES.indexOf(name);
        if (k < 0)
          decline(
            e,
            '`Colormap` of a name that is not a literal palette name, or with no position'
          );
        const t = e.ops[1];
        const range = t.type.type;
        if (
          !(isNumber(t)
            ? !(Number.isInteger(t.re) && t.re >= 2)
            : typeof range === 'object' &&
              range.kind === 'numeric' &&
              range.upper !== undefined &&
              range.upper < 2)
        )
          decline(
            e,
            '`Colormap` of a position that can be an integer of 2 or more (a list of colours): declare its type as a range below 2, such as `real<0..1>`',
            UNSETTLED_SHAPE
          );
        return runtime(e, 'colormap', [b.constant(k, 'integer'), cx.value(t)!]);
      }
    }
    decline(
      e,
      `the operator \`${e.operator}\` is not supported by the compiler`
    );
  };

  /** The colour `v` in OKLCh. */
  const oklchOf = (node: Expression, v: V): V => {
    const c = ofValue(node, v);
    if (c.space === 'oklch') return v;
    // Past `INLINE_JOINS` conversions of a join, the kernel of the runtime
    // (the same doubles), so that the code of a `Which` of many arms grows
    // by a call per arm.
    if (joins++ >= INLINE_JOINS) {
      // The kernel gives the three channels; the alpha is that of `v`.
      const k = runtime(node, `color.oklch.${c.space}`, channels(c));
      return make(node, 'oklch', [
        part(node, k, 0),
        part(node, k, 1),
        part(node, k, 2),
        c.parts[3],
      ]);
    }
    return make(node, 'oklch', [...lch(node, c), c.parts[3]]);
  };

  /** The colour `v` marked `mixed`, in its space (OKLCh for a colour of
   *  several spaces, sRGB for a colour made from a colour input): a new
   *  value, so that the colour of the same parts that is not mixed keeps
   *  its type. */
  const mixedColor = (node: Expression, v: V): V => {
    const op = `color.${type(v).space ?? 'oklch'}`;
    const i = b.defs.get(v);
    const args =
      i?.op === op && i.args.length === 4
        ? [...i.args]
        : [0, 1, 2, 3].map((k) => part(node, v, k));
    const out = b.newValue({ ...type(v), mixed: true });
    b.emit({ k: 'op', out, op, args });
    return out;
  };

  return {
    operator,
    channelsIn: (e: Fn): V[] => {
      // The channels of the colour in the space named by a string literal
      // (`lab` is `oklab`), as the interpreter: `oklab` through OKLCh,
      // `hsl` and `hsv` through the 8-bit sRGB, also of a colour of that
      // space.
      const name =
        e.nops === 2 && isString(e.ops[1])
          ? e.ops[1].string.toLowerCase()
          : undefined;
      const space = name === 'lab' ? 'oklab' : name;
      if (
        space === undefined ||
        !['rgb', 'hsl', 'hsv', 'oklab', 'oklch'].includes(space)
      )
        decline(
          e,
          '`ColorToColorspace` of a space that is not a literal colour space name'
        );
      const c = operand(e, e.ops[0]);
      // The interpreter's tuple has a fourth element, the alpha, when the
      // colour is not opaque: its length is settled at compile time only
      // when the alpha is a constant (R1 of docs/COMPILATION-MODEL.md).
      const alpha = opaque(e, c.parts[3]);
      const a = cx.constant(alpha);
      if (a === undefined)
        decline(
          e,
          '`ColorToColorspace` of a colour whose alpha is not a constant, such as a colour parameter or a colour input, whose alpha is known at run time only (the tuple has a fourth element, the alpha, when the colour is not opaque)',
          UNSETTLED_SHAPE
        );
      const m = arithmetic(e);
      const three = (): V[] => {
        switch (space) {
          case 'oklch':
            return lch(e, c);
          case 'oklab':
            return oklchToOklab(m, ...(lch(e, c) as [V, V, V]));
          case 'rgb':
            return srgb(e, c);
          default:
            return kernel(
              e,
              c.space === space
                ? `color.via.${space}`
                : `color.to.${space}.${c.space}`,
              channels(c)
            );
        }
      };
      return a === 1 ? three() : [...three(), alpha];
    },
    formatted: (x: Expression): [string, V[]] | undefined => {
      const v = cx.value(x)!;
      const t = type(v);
      const tuple = cx.tuples.get(v);
      if (
        tuple === 0 &&
        sameShape(t.shape, [3]) &&
        (t.lane === 'real' || t.lane === 'integer')
      )
        return [
          'rgb',
          [
            ...[1, 2, 3].map((k) =>
              cx.apply(x, 'At', [v, b.constant(k, 'integer')])
            ),
            one(),
          ],
        ];
      if (
        t.lane !== 'color' ||
        t.shape.length > 0 ||
        t.space === undefined ||
        t.mixed === true
      )
        return undefined;
      return [t.space, [0, 1, 2, 3].map((k) => part(x, v, k))];
    },
    field,
    equal: (e: Expression, x: V, y: V): V =>
      matches(
        e,
        ofValue(e, x),
        ofValue(e, y),
        b.constant(COLOR_EQUALITY_TOLERANCE, 'real')
      ),
    oklch: (node: Expression, v: V): V => oklchOf(node, v),
    mixed: (node: Expression, v: V): V => {
      const x = oklchOf(node, v);
      return type(x).mixed === true ? x : mixedColor(node, x);
    },
    // Only a colour of sRGB or OKLCh is marked (`verify()`). A colour of
    // another space is a value that a write replaces before the loop: the
    // loop that carries it in that space widens the local to OKLCh.
    marked: (node: Expression, v: V): V =>
      type(v).mixed === true ||
      (type(v).space !== 'rgb' && type(v).space !== 'oklch')
        ? v
        : mixedColor(node, v),
    cell: (e: Expression, bytes: readonly V[]): V => {
      const m = arithmetic(e);
      return make(
        e,
        'rgb',
        bytes.map((x) => m.div(x, m.constant(CHANNEL_MAX)))
      );
    },
    stored: (e: Expression, v: V): V[] => {
      const c = ofValue(e, v);
      // The compiled colour of a join of two spaces is the colour in OKLCh,
      // where the interpreter converts the arm taken: a channel at a half
      // level can round to another byte. A colour input is held in sRGB,
      // converted as the interpreter converts it.
      if (c.mixed && c.space !== 'rgb')
        decline(
          e,
          'a store in an `array<color>` of a colour that can be of several spaces at run time (an `If` or a loop of colours of two spaces): its byte can differ from the interpreter at a half level; convert each arm with `asRgb`'
        );
      return [...[0, 1, 2].map((i) => srgbField(e, c, i)), c.parts[3]].map(
        (x) => cx.apply(e, opRow('cbyte'), [x])
      );
    },
  };
}

/** The value of the kernel of the runtime `op` (`runtime()` of
 *  `colorLowering()`) of the constant operands `xs`: the member of `_SYS`
 *  that the printer spells for it (`print-js.ts`). */
function evaluated(op: string, xs: number[]): CompiledColor | number {
  const [x, y, z] = xs;
  const [, kind, a, f] = op.split('.');
  type Space = Parameters<typeof colorHelpers.colorTo>[1];
  if (op === 'colormap') return colorHelpers.colormap(x, y);
  switch (kind) {
    case 'to':
      return colorHelpers.colorTo(a as 'rgb', f as Space, x, y, z);
    case 'via':
      return colorHelpers.colorTo(a as 'hsv', a as Space, x, y, z, true);
    case 'oklch':
      return colorHelpers.colorTo('oklch', a as Space, x, y, z);
    case 'gamut':
      return colorHelpers.colorGamutMap(
        a === 'p3' ? 'display-p3' : 'srgb',
        f as Space | 'tuple',
        x,
        y,
        z
      );
    case 'contrast':
      return colorHelpers.colorContrast(
        a as Space,
        f as Space,
        ...(xs as [number, number, number, number, number, number])
      );
  }
  throw new Error(`no kernel of the runtime \`${op}\``);
}
