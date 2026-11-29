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
 * In this item the alpha is the constant 1: a colour with an alpha
 * declines.
 */

import type { Expression } from '../../global-types.js';
import {
  isFunction,
  isNumber,
  isString,
} from '../../boxed-expression/type-guards.js';
import {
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
import { sameShape, type ColorSpace, type IRType, type V } from './ir.js';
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
  lt: row(undefined, 2, [[[R, R], B, 'lt']], {}),
  le: row(undefined, 2, [[[R, R], B, 'le']], {}),
  select: row(undefined, 3, [[[B, R, R], R, 'select']], {}),
  real: row(undefined, 1, [[['complex'], R, 'cre']], {}),
});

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
]);

export type ColorLowering = {
  /** The colour operator `e` (`COLOR_HEADS`). */
  operator(e: Fn): V;
  /** The three channels of `ColorToColorspace(c, space)`. */
  channelsIn(e: Fn): V[];
  /** The space and the three channels of the colour of `x` that
   *  `ColorToString` formats, or `undefined` (a colour that can be of
   *  several spaces, a list of colours). */
  formatted(x: Expression): [string, V[]] | undefined;
  /** The colour `v` in OKLCh, made in the open region. */
  oklch(node: Expression, v: V): V;
  /** The colour `v` in OKLCh, marked `mixed`. */
  mixed(node: Expression, v: V): V;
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

  /** The part `k` of the colour `v`. */
  const part = (e: Expression, v: V, k: number): V => {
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
          ? `${e.operator} of a list of tuples (a colour from a tuple compiles from one tuple of three real numbers only)`
          : `${e.operator} of a tuple that is not three real numbers (a colour from a tuple compiles from three sRGB channels only)`
      );
    if (t.lane !== 'color')
      decline(e, `${e.operator} of an operand that is not a colour`);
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

  /** The colour `c` as a colour of `space` (`As<space>`). */
  const convert = (e: Fn, c: Color, space: ColorSpace): V => {
    if (c.space === space && c.v !== undefined && space !== 'hsv' && space !== 'hsl')
      return c.v;
    const alpha = c.parts[3];
    switch (space) {
      case 'rgb':
        return make(e, 'rgb', [...srgb(e, c), alpha]);
      case 'oklab':
        return make(e, 'oklab', [...lab(e, c), alpha]);
      case 'oklch':
        return make(e, 'oklch', [...lch(e, c), alpha]);
      default:
        if (c.mixed)
          decline(
            e,
            `${e.operator} of a colour that can be of several spaces at run time (an If or a loop of colours of two spaces)`
          );
        // The colour of the kernel, of the alpha 1 (no colour has another
        // alpha in this item).
        return runtime(e, `color.to.${space}.${c.space}`, channels(c));
    }
  };

  /** The alpha of a colour that a kernel makes of two colours: 1 when both
   *  are 1 (no colour has another alpha in this item). */
  const one = () => b.constant(1, 'real');

  /** `color.contrast.<a>.<b>`: the APCA contrast `apca(a, bg)` of the
   *  colour `a` against the background `bg`. APCA is not symmetric: the
   *  colour comes first, as in the interpreter's `ContrastingColor`, and
   *  `ColorContrast(bg, fg)` passes its operands in the order written. */
  const contrast = (e: Expression, a: Color, bg: Color): V =>
    runtime(e, `color.contrast.${a.space}.${bg.space}`, [
      ...channels(a),
      ...channels(bg),
    ]);

  const operator = (e: Fn): V => {
    const space = COLOR_CONSTRUCTORS[e.operator];
    if (space !== undefined) {
      if (e.nops === 4)
        decline(e, `${e.operator} with an alpha (a colour compiles with no alpha)`);
      if (e.nops !== 3) decline(e, `${e.operator} of ${e.nops} operands`);
      const parts = e.ops.map((x) => {
        const v = cx.value(x)!;
        const lane = type(v).lane;
        if (cx.tuples.has(v))
          decline(e, `${e.operator} of a tuple channel`);
        // The interpreter reads the real part of a complex channel (`.re`
        // in `library/colors.ts`): `Hsv(Sqrt(z), 1, 1)` of the `complex`
        // mode.
        if (lane === 'complex') return cx.apply(e, KERNEL.real, [v]);
        if (lane !== 'real' && lane !== 'integer')
          decline(e, `${e.operator} of a channel that is not a number`);
        return v;
      });
      return make(e, space, [...parts, one()]);
    }
    switch (e.operator) {
      case 'Color': {
        // `Color` of a string literal: the colour of the interpreter, in
        // the space of the string (`colorStringToExpr()`).
        const s =
          e.nops === 1 && isString(e.ops[0]) ? e.ops[0].string : undefined;
        const x = s === undefined ? undefined : colorStringToExpr(e.engine, s);
        if (x === undefined || !isFunction(x))
          decline(e, 'Color of an operand that is not a literal colour string');
        if (x.nops !== 3) decline(e, 'Color of a colour string with an alpha');
        return operator(x as Fn);
      }
      case 'AsRgb':
      case 'AsHsl':
      case 'AsHsv':
      case 'AsOklab':
      case 'AsOklch': {
        if (e.nops !== 1) decline(e, `${e.operator} of ${e.nops} operands`);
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
        const t =
          e.nops === 2 ? m.constant(0.5) : cx.value(e.ops[2])!;
        if (!['real', 'integer'].includes(type(t).lane) || type(t).shape.length > 0)
          decline(e, 'ColorMix of a ratio that is not a real number');
        const ratio = m.select(
          m.less(t, m.constant(0)),
          () => m.constant(0),
          () => m.select(m.less(m.constant(1), t), () => m.constant(1), () => t)
        );
        const finite = m.add(ratio, m.mul(t, m.constant(0)));
        const [L, C, H] = mixOklch(
          m,
          [...lch(e, a), one()],
          [...lch(e, c), one()],
          finite
        );
        return make(e, 'oklch', [L, C, H, one()]);
      }
      case 'ColorDelta': {
        if (e.nops !== 2) decline(e, `ColorDelta of ${e.nops} operands`);
        const m = arithmetic(e);
        // The interpreter converts each colour to OKLCh, then to OKLab.
        const [x, y] = e.ops.map((op) =>
          oklchToOklab(m, ...(lch(e, operand(e, op)) as [V, V, V]))
        );
        return deltaOklab(m, x, y);
      }
      case 'ColorContrast': {
        if (e.nops !== 2) decline(e, `ColorContrast of ${e.nops} operands`);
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
        if (e.nops !== 3) decline(e, `ContrastingColor of ${e.nops} operands`);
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
            ? m.select(first, () => x, () => q.parts[k])
            : m.add(m.select(first, () => x, () => q.parts[k]), nan)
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
            'GamutMap of a gamut that is not the literal "srgb" or "display-p3"'
          );
        const c = operand(e, e.ops[0]);
        if (c.mixed)
          decline(
            e,
            'GamutMap of a colour that can be of several spaces at run time (an If or a loop of colours of two spaces)'
          );
        // A tuple is not an `Rgb` head: the interpreter maps it with no
        // test of the gamut first.
        const from = c.v === undefined ? 'tuple' : c.space;
        const g = gamut === 'srgb' ? 'srgb' : 'p3';
        return runtime(e, `color.gamut.${g}.${from}`, channels(c));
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
            'Colormap of a name that is not a literal palette name, or with no position'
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
            'Colormap of a position that can be an integer of 2 or more (a list of colours): declare its type as a range below 2, such as real<0..1>',
            UNSETTLED_SHAPE
          );
        return runtime(e, 'colormap', [
          b.constant(k, 'integer'),
          cx.value(t)!,
        ]);
      }
    }
    decline(e, `the operator ${e.operator} is not supported by the compiler`);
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

  /** The OKLCh colour `v` marked `mixed`: a new value, so that the colour
   *  of the same parts that is not mixed keeps its type. */
  const mixedColor = (node: Expression, v: V): V => {
    const i = b.defs.get(v);
    const args =
      i?.op === 'color.oklch' && i.args.length === 4
        ? [...i.args]
        : [0, 1, 2, 3].map((k) => part(node, v, k));
    const out = b.newValue({ ...type(v), mixed: true });
    b.emit({ k: 'op', out, op: 'color.oklch', args });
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
          'ColorToColorspace of a space that is not a literal colour space name'
        );
      const c = operand(e, e.ops[0]);
      const m = arithmetic(e);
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
            c.space === space ? `color.via.${space}` : `color.to.${space}.${c.space}`,
            channels(c)
          );
      }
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
          [1, 2, 3].map((k) => cx.apply(x, 'At', [v, b.constant(k, 'integer')])),
        ];
      if (
        t.lane !== 'color' ||
        t.shape.length > 0 ||
        t.space === undefined ||
        t.mixed === true
      )
        return undefined;
      return [t.space, [0, 1, 2].map((k) => part(x, v, k))];
    },
    oklch: (node: Expression, v: V): V => oklchOf(node, v),
    mixed: (node: Expression, v: V): V => {
      const x = oklchOf(node, v);
      return type(x).mixed === true ? x : mixedColor(node, x);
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
  throw new Error(`no kernel of the runtime ${op}`);
}
