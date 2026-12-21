/**
 * The GLSL ES 3.00 printer of the slice compiler: a function whose
 * parameters are the inputs, in the order of the entry's parameters.
 *
 * Both numeric lanes are `float`: an integer is exact up to 2^24 on this
 * target. A complex value is a `vec2` (re, im), a colour an OKLCh `vec3`.
 * `pow` of a negative base and a non-integer exponent is NaN (GLSL leaves
 * the builtin undefined there; `_gpu_ir_pow`). The driver may reorder and
 * round: no bits are promised. A boolean is `bool`; a list is a vector of
 * 2 to 4 elements, `vec3`, or an array, `float[5]` (GLSL ES 3.00 has no
 * array of arrays, and the target declines a nested list other than an
 * array of vectors, `vec2[3]`: a list of points). A loop counts
 * with an `int`. The target has no element-wise operations: the
 * `scalarize` pass runs first.
 */

import { entryOf, vectorRecord, type IRType, type Program } from './ir.js';
import { GLSL_ZETA_HELPERS } from './glsl-zeta-helpers.js';
import { GLSL_COMPLEX_SPECIAL_HELPERS } from './glsl-complex-special-helpers.js';
import { COLOR_SPACES, deepFreeze, type OperatorRow } from './operators.js';
import { MAX_NUMERIC_DEGREE } from '../../numerics/orthogonal-polynomials.js';
import {
  ARITHMETIC,
  calls,
  COMPARISONS,
  LOGIC,
  printProgram,
  type Printed,
  type Spelling,
  type Syntax,
} from './print.js';

const NAN = 'uintBitsToFloat(0x7fc00000u)';

/** A list of rank 2 of constant lengths whose rows have 2 to 4 elements:
 *  an array of vectors (`vec2[3]`, a list of points;
 *  `Profile.vectorArrays`). */
export function isVectorArray(t: IRType): boolean {
  const [n, k] = t.shape;
  return (
    t.shape.length === 2 &&
    typeof n === 'number' &&
    typeof k === 'number' &&
    k >= 2 &&
    k <= 4
  );
}

/** `float`, `bool`; a list of 2 to 4 elements is a vector (`vec2`,
 *  `bvec3`: a point of the host), another list an array (`float[5]`), a
 *  list of such vectors an array of vectors (`vec2[3]`); a list in storage
 *  the kind of the storage (`sampler2D`); an array the sampler of its
 *  texture (`highp usampler2D` for integer cells and tuple cells,
 *  `highp sampler2D` for `real` cells, or that of `IRType.storage`); a
 *  record of a nominal type of two to four numbers a `vec2` to a `vec4`
 *  (`vectorRecord()`). */
export function typeName(t: IRType): string {
  if (t.lane === 'array')
    return `highp ${
      t.storage ?? (t.array?.lane === 'real' ? 'sampler2D' : 'usampler2D')
    }`;
  if (t.storage !== undefined) return t.storage;
  if (t.lane === 'color' && t.shape.length === 0) return 'vec4';
  if (t.lane === 'complex' && t.shape.length === 0) return 'vec2';
  const fields = vectorRecord(t);
  if (fields !== undefined) return `vec${fields}`;
  const scalar = t.lane === 'boolean' ? 'bool' : 'float';
  const n = t.shape[0];
  if (isVectorArray(t))
    return `${t.lane === 'boolean' ? 'b' : ''}vec${t.shape[1]}[${n}]`;
  if (t.shape.length > 1 || typeof n === 'object')
    throw new Error(
      `slice GLSL printer: no type for ${JSON.stringify(t.shape)}`
    );
  if (n === undefined) return scalar;
  if (n >= 2 && n <= 4) return `${t.lane === 'boolean' ? 'b' : ''}vec${n}`;
  return `${scalar}[${n}]`;
}

/** A declarator: `float x` or `float x[3]`; for an array, its sampler and
 *  its count (`highp usampler2D A, int A_count`). */
function declarator(t: IRType, name: string): string {
  if (t.lane === 'array') return `${typeName(t)} ${name}, int ${name}_count`;
  const [base, length] = typeName(t).split('[');
  return length === undefined ? `${base} ${name}` : `${base} ${name}[${length}`;
}

function float(x: number): string {
  const f = Math.fround(x);
  if (Number.isNaN(f)) return NAN;
  if (!Number.isFinite(f))
    return f > 0
      ? 'uintBitsToFloat(0x7f800000u)'
      : 'uintBitsToFloat(0xff800000u)';
  // The shortest decimal that reads back as the same float32 (`0.1`, not
  // `0.10000000149011612`); `String()` of its double drops the exponent of
  // `toPrecision()` where it can (`250`, not `2.5e+2`).
  let s = Object.is(f, -0) ? '-0.0' : String(f);
  for (let p = 1; p <= 9 && !Object.is(f, -0); p++) {
    const d = Number(f.toPrecision(p));
    // Not a decimal above the largest float (`3.4028235e+38`), which a
    // compiler can read as Infinity.
    if (Math.fround(d) === f && Math.abs(d) <= 3.4028234663852886e38) {
      s = String(d);
      break;
    }
  }
  const literal = /[.e]/.test(s) ? s : `${s}.0`;
  return f < 0 || Object.is(f, -0) ? `(${literal})` : literal;
}

/** The `int` of a loop bound `text`, clamped to ±2^30 (`int()` truncates
 *  toward zero): the number itself for a literal (`15.0`, `(-3.0)`). */
function loopBound(text: string): string {
  const literal = /^\(?(-?\d+(?:\.\d*)?(?:e[+-]?\d+)?)\)?$/.exec(text);
  if (literal !== null) {
    // The float32 that GLSL reads, which differs from the double of the
    // decimal at 2^24 and above.
    const x = Math.fround(Number(literal[1]));
    if (Number.isFinite(x))
      return String(Math.trunc(Math.min(Math.max(x, -1073741824), 1073741824)));
  }
  return `int(clamp(${text}, -1073741824.0, 1073741824.0))`;
}

/** The name of the parameter `index` of the entry for the input `name`:
 *  ASCII letters and digits only (GLSL reserves `__` and `gl_`). */
function glslParameterName(name: string, index: number): string {
  return `in${index}_${name.replace(/[^A-Za-z0-9]/g, '')}`;
}

/** The complex functions of a `vec2` (re, im) that GLSL's vectors do not
 *  have, one helper `_gpu_ir_c<name>` each: whether it has a second operand
 *  `b`, and its body over `a` (and `b`). The textbook formulas of the
 *  principal branch, with no guard (README, "The complex lane"). A body
 *  that reads the argument calls `_gpu_ir_carg`. */
// prettier-ignore
const COMPLEX: Record<string, [binary: boolean, ...body: string[]]> = {
  mul: [true, 'return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);'],
  div: [true, 'return vec2(a.x * b.x + a.y * b.y, a.y * b.x - a.x * b.y) / dot(b, b);'],
  // A product for an integer exponent from 1 to 16, as `_gpu_ir_pow` (no
  // `ln` of the base: `z^2 + c` at `z = 0`); `1` for `0^0`; otherwise
  // `exp(b·ln(a))`.
  pow: [true,
    'if (a == vec2(0.0) && b == vec2(0.0)) return vec2(1.0, 0.0);',
    'if (b.y == 0.0 && b.x == floor(b.x) && b.x >= 1.0 && b.x <= 16.0) {',
    '  vec2 r = a;',
    '  for (int i = 1; i < int(b.x); i++) r = vec2(r.x * a.x - r.y * a.y, r.x * a.y + r.y * a.x);',
    '  return r;',
    '}',
    'vec2 l = vec2(log(length(a)), _gpu_ir_carg(a));',
    'vec2 w = vec2(b.x * l.x - b.y * l.y, b.x * l.y + b.y * l.x);',
    'return exp(w.x) * vec2(cos(w.y), sin(w.y));'],
  // The interpreter's `Sign` of a complex, `z/|z|`, and 0 at 0; the parts
  // are scaled by the larger one first (`csign` of `javascript-runtime.ts`).
  sign: [false,
    'float s = max(abs(a.x), abs(a.y));',
    'if (s == 0.0) return vec2(0.0);',
    'vec2 u = a / s;',
    'return u / length(u);'],
  exp: [false, 'return exp(a.x) * vec2(cos(a.y), sin(a.y));'],
  sin: [false, 'return vec2(sin(a.x) * cosh(a.y), cos(a.x) * sinh(a.y));'],
  cos: [false, 'return vec2(cos(a.x) * cosh(a.y), -sin(a.x) * sinh(a.y));'],
  // `tan`, `sec` and the hyperbolic `tanh`, `sech` (and `cot`, `csc`,
  // `csch`, `coth` of `COMPLEX_HELPERS`): a quotient by a sum of squares,
  // `|cos(a)|^2 = cos²x + sinh²y` and the like: no cancellation
  // near a pole (`cos 2x + cosh 2y` had it, CE-1506). Past an imaginary
  // part (a real part for the hyperbolic ones) of 20, where `sinh²`
  // overflows from 44, the first term of the expansion in `e^-|y|`, exact
  // to float precision there.
  tan: [false,
    'if (abs(a.y) > 20.0) return vec2(4.0 * sin(a.x) * cos(a.x) * exp(-2.0 * abs(a.y)), sign(a.y));',
    // Next to 0, a + a³/3: a renderer's `sin` is 0 below about 1e-8.
    'vec2 a2 = vec2(a.x * a.x - a.y * a.y, 2.0 * a.x * a.y);',
    'if (abs(a.x) + abs(a.y) < 0.01) return a + vec2(a2.x * a.x - a2.y * a.y, a2.x * a.y + a2.y * a.x) / 3.0;',
    'float s = sin(a.x), c = cos(a.x), sh = sinh(a.y), ch = cosh(a.y);',
    'return vec2(s * c, sh * ch) / (c * c + sh * sh);'],
  sec: [false,
    'if (abs(a.y) > 20.0) return 2.0 * exp(-abs(a.y)) * vec2(cos(a.x), sign(a.y) * sin(a.x));',
    'float s = sin(a.x), c = cos(a.x), sh = sinh(a.y), ch = cosh(a.y);',
    'return vec2(c * ch, s * sh) / (c * c + sh * sh);'],
  sinh: [false, 'return vec2(sinh(a.x) * cos(a.y), cosh(a.x) * sin(a.y));'],
  cosh: [false, 'return vec2(cosh(a.x) * cos(a.y), sinh(a.x) * sin(a.y));'],
  tanh: [false,
    'if (abs(a.x) > 20.0) return vec2(sign(a.x), 4.0 * sin(a.y) * cos(a.y) * exp(-2.0 * abs(a.x)));',
    'vec2 a2 = vec2(a.x * a.x - a.y * a.y, 2.0 * a.x * a.y);',
    'if (abs(a.x) + abs(a.y) < 0.01) return a - vec2(a2.x * a.x - a2.y * a.y, a2.x * a.y + a2.y * a.x) / 3.0;',
    'float sh = sinh(a.x), ch = cosh(a.x), s = sin(a.y), c = cos(a.y);',
    'return vec2(sh * ch, s * c) / (sh * sh + c * c);'],
  sech: [false,
    'if (abs(a.x) > 20.0) return 2.0 * exp(-abs(a.x)) * vec2(cos(a.y), -sign(a.x) * sin(a.y));',
    'float sh = sinh(a.x), ch = cosh(a.x), s = sin(a.y), c = cos(a.y);',
    'return vec2(ch * c, -sh * s) / (sh * sh + c * c);'],
};

/** The helpers of the gamut mapping of a colour (CE-1535), each after the
 *  helpers it calls, then `last`. */
const GAMUT_HELPERS = (last: string): string[] => [
  '_gpu_ir_lab',
  '_gpu_ir_lab_srgb',
  '_gpu_ir_srgb_lab',
  '_gpu_ir_srgb_lin',
  '_gpu_ir_lin_srgb',
  '_gpu_ir_p3',
  '_gpu_ir_p3_srgb',
  '_gpu_ir_gamut_map',
  last,
];

/** The helpers of the APCA contrast of two colours (CE-1535). */
const APCA_HELPERS = [
  '_gpu_ir_lab',
  '_gpu_ir_lab_srgb',
  '_gpu_ir_apca_y',
  '_gpu_ir_apca',
];

/** The OKLCh `vec3` of the channels `$k`, `$k+1`, `$k+2` of a colour of
 *  `space` (a tuple of three numbers is sRGB), with its helpers. */
function lchOf(space: string, k = 0): { text: string; helpers: string[] } {
  const v = `vec3($${k}, $${k + 1}, $${k + 2})`;
  switch (space) {
    case 'oklch':
      return { text: v, helpers: [] };
    case 'oklab':
      return { text: `_gpu_ir_lch(${v})`, helpers: ['_gpu_ir_lch'] };
    case 'hsv':
    case 'hsl':
      return {
        text: `_gpu_ir_lch(_gpu_ir_srgb_lab(_gpu_ir_${space}(${v})))`,
        helpers: ['_gpu_ir_lch', '_gpu_ir_srgb_lab', `_gpu_ir_${space}`],
      };
    default:
      return {
        text: `_gpu_ir_lch(_gpu_ir_srgb_lab(${v}))`,
        helpers: ['_gpu_ir_lch', '_gpu_ir_srgb_lab'],
      };
  }
}

/** The spellings of the colour operations (`lower-colors.ts`): a colour is
 *  a `vec4` of its four parts. The conversions to HSV and HSL, the gamut
 *  mapping and the contrast are the helpers of the OKLCh of the colour, in
 *  single precision. */
const COLOR_SPELLINGS: Record<string, Spelling> = {
  ...Object.fromEntries(
    COLOR_SPACES.map((s) => [`color.${s}`, 'vec4($0, $1, $2, $3)'])
  ),
  'color.c0': '($0).x',
  'color.c1': '($0).y',
  'color.c2': '($0).z',
  'color.alpha': '($0).w',
  'select': '($0 ? $1 : $2)',
  'cbrt': '(sign($0) * pow(abs($0), 1.0 / 3.0))',
  'rem': '(($0) - ($1) * trunc(($0) / ($1)))',
  ...Object.fromEntries(
    COLOR_SPACES.map((from) => [
      `color.oklch.${from}`,
      { text: `vec4(${lchOf(from).text}, 1.0)`, helpers: lchOf(from).helpers },
    ])
  ),
  'color.to.rgb.hsv': {
    text: 'vec4(_gpu_ir_hsv(vec3($0, $1, $2)), 1.0)',
    helpers: ['_gpu_ir_hsv'],
  },
  'color.to.rgb.hsl': {
    text: 'vec4(_gpu_ir_hsl(vec3($0, $1, $2)), 1.0)',
    helpers: ['_gpu_ir_hsl'],
  },
  ...Object.fromEntries(
    (['hsv', 'hsl'] as const).flatMap((to) => [
      [
        `color.via.${to}`,
        {
          text: `vec4(_gpu_ir_${to}_of(${lchOf(to).text}), 1.0)`,
          helpers: [...lchOf(to).helpers, ...GAMUT_HELPERS(`_gpu_ir_${to}_of`)],
        },
      ],
      ...COLOR_SPACES.map((from) => [
        `color.to.${to}.${from}`,
        from === to
          ? 'vec4(mod($0, 360.0), clamp($1, 0.0, 1.0), clamp($2, 0.0, 1.0), 1.0)'
          : {
              text: `vec4(_gpu_ir_${to}_of(${lchOf(from).text}), 1.0)`,
              helpers: [
                ...lchOf(from).helpers,
                ...GAMUT_HELPERS(`_gpu_ir_${to}_of`),
              ],
            },
      ]),
    ])
  ),
  ...Object.fromEntries(
    [...COLOR_SPACES, 'tuple'].flatMap((from) => [
      [
        `color.gamut.srgb.${from}`,
        {
          text: `vec4(_gpu_ir_gamut_map(${lchOf(from).text}, false), 1.0)`,
          helpers: [...lchOf(from).helpers, ...GAMUT_HELPERS('_gpu_ir_lch')],
        },
      ],
      [
        `color.gamut.p3.${from}`,
        {
          text: `vec4(_gpu_ir_p3_srgb(_gpu_ir_gamut_map(${lchOf(from).text}, true)), 1.0)`,
          helpers: [...lchOf(from).helpers, ...GAMUT_HELPERS('_gpu_ir_lch')],
        },
      ],
    ])
  ),
  ...Object.fromEntries(
    COLOR_SPACES.flatMap((a) =>
      COLOR_SPACES.map((b) => [
        `color.contrast.${a}.${b}`,
        {
          text: `_gpu_ir_apca(_gpu_ir_apca_y(${lchOf(a).text}), _gpu_ir_apca_y(${lchOf(b, 3).text}))`,
          helpers: [...lchOf(a).helpers, ...lchOf(b).helpers, ...APCA_HELPERS],
        },
      ])
    )
  ),
};

/** The complex helpers that call other helpers (`helpersOf()` finds them
 *  in the text): the inverse trigonometric and hyperbolic functions of a
 *  `vec2`, ported from the deleted GPU target (`gpu-complex-functions.ts`
 *  of 384222963), with the formulas of W. Kahan, "Branch Cuts for Complex
 *  Elementary Functions" (1987), as the interpreter's `complexAsin()` and
 *  the others of `numerics/numeric-complex.ts`: a product of two square
 *  roots in place of `√(1 - z²)`, so no cancellation, and no overflow below
 *  |z| = 1e37 (above, the value at z/16, whose logarithmic part differs by
 *  ln 16). A shader cannot rely on the sign of a zero: a third operand `s`
 *  (±1) is the sign of a zero part, chosen so that the side of each cut is
 *  the interpreter's (`asin 2` is `π/2 - 1.317i`, `acosh(-2)` is
 *  `1.317 + πi`, `atan 2i` is `π/2 + 0.549i`). A two-operand `atan(y, x)`
 *  is `_gpu_ir_carg(vec2(x, y))`, written on an axis. Also `Log` of base
 *  10 and `Root`. */
// prettier-ignore
const COMPLEX_HELPERS: Record<string, string> = {
  // √(x² + y²) with no overflow of x².
  _gpu_ir_chypot: `float _gpu_ir_chypot(float x, float y) {
  float ax = abs(x);
  float ay = abs(y);
  float m = max(ax, ay);
  if (m == 0.0) return 0.0;
  float n = min(ax, ay) / m;
  return m * sqrt(1.0 + n * n);
}`,
  // ln(1 + x) for x > -0.25: 2 atanh(x / (2 + x)) by its series below 0.5
  // (the builtin `log` has an absolute error of 2^-21 on [0.5, 2]).
  _gpu_ir_clog1p: `float _gpu_ir_clog1p(float x) {
  if (x >= 0.5) return log(1.0 + x);
  float s = x / (2.0 + x);
  float t = s * s;
  return 2.0 * s * (1.0 + t * (0.3333333333333333 + t * (0.2 + t * (0.14285714285714285 + t * (0.1111111111111111 + t * 0.09090909090909091)))));
}`,
  // asinh of a real, for a small and a large value.
  _gpu_ir_casinhr: `float _gpu_ir_casinhr(float v) {
  float a = abs(v);
  float r = a > 1.0e9 ? log(a) + 0.6931471805599453 : _gpu_ir_clog1p(a + a * a / (1.0 + sqrt(1.0 + a * a)));
  return v < 0.0 ? -r : r;
}`,
  // The sign of y, with s as the sign of a zero.
  _gpu_ir_czsign: `float _gpu_ir_czsign(float y, float s) {
  return (y < 0.0 || (y == 0.0 && s < 0.0)) ? -1.0 : 1.0;
}`,
  // The principal √(x + iy), with s as the sign of a zero y.
  _gpu_ir_csqrts: `vec2 _gpu_ir_csqrts(float x, float y, float s) {
  if (x == 0.0 && y == 0.0) return vec2(0.0);
  float h = _gpu_ir_chypot(x, y);
  if (x >= 0.0) {
    float t = sqrt(0.5 * x + 0.5 * h);
    return vec2(t, y / (2.0 * t));
  }
  float t = sqrt(0.5 * h - 0.5 * x);
  return vec2(abs(y) / (2.0 * t), _gpu_ir_czsign(y, s) * t);
}`,
  // asin(x + iy), with s the sign of a zero y. Re: atan2(x, Re(√(1 - z)
  // √(1 + z))); Im: asinh(Im(conj(√(1 - z)) √(1 + z))).
  _gpu_ir_casin_core: `vec2 _gpu_ir_casin_core(float x0, float y0, float s) {
  float x = x0;
  float y = y0;
  float k = 0.0;
  if (max(abs(x), abs(y)) > 1.0e37) {
    x = x * 0.0625;
    y = y * 0.0625;
    k = 2.772588722239781;
  }
  vec2 a = _gpu_ir_csqrts(1.0 - x, -y, -s);
  vec2 b = _gpu_ir_csqrts(1.0 + x, y, s);
  float im = _gpu_ir_casinhr(a.x * b.y - a.y * b.x);
  return vec2(_gpu_ir_carg(vec2(a.x * b.x - a.y * b.y, x)), im < 0.0 ? im - k : im + k);
}`,
  _gpu_ir_casin: `vec2 _gpu_ir_casin(vec2 z) {
  return _gpu_ir_casin_core(z.x, z.y, z.x > 0.0 ? -1.0 : 1.0);
}`,
  // Re: 2 atan2(Re √(1 - z), Re √(1 + z)); Im: asinh(Im(conj(√(1 + z))
  // √(1 - z))).
  _gpu_ir_cacos: `vec2 _gpu_ir_cacos(vec2 z) {
  float x = z.x;
  float y = z.y;
  float k = 0.0;
  if (max(abs(x), abs(y)) > 1.0e37) {
    x = x * 0.0625;
    y = y * 0.0625;
    k = 2.772588722239781;
  }
  float s = z.x > 0.0 ? -1.0 : 1.0;
  vec2 a = _gpu_ir_csqrts(1.0 - x, -y, -s);
  vec2 b = _gpu_ir_csqrts(1.0 + x, y, s);
  float im = _gpu_ir_casinhr(b.x * a.y - b.y * a.x);
  return vec2(2.0 * _gpu_ir_carg(vec2(b.x, a.x)), im < 0.0 ? im - k : im + k);
}`,
  // atanh(x + iy), with s the sign of a zero y. Re: ln(1 + 4|x| /
  // |1 - |x| - iy|²) / 4, with the sign of x; Im: atan2(2y, (1 - x)(1 + x)
  // - y²) / 2. Above |z| = 1e18, 1/z (|z|/4 in place of |z|); next to ±1,
  // a difference of two logarithms.
  _gpu_ir_catanh_core: `vec2 _gpu_ir_catanh_core(float x, float y, float s) {
  if (_gpu_ir_chypot(x, y) > 1.0e18) {
    float h4 = _gpu_ir_chypot(0.25 * x, 0.25 * y);
    float q = y / 8.0 / h4 / h4;
    return vec2(x / 16.0 / h4 / h4, q == 0.0 ? _gpu_ir_czsign(y, s) * 1.5707963267948966 : 0.5 * _gpu_ir_carg(vec2(-1.0, q)));
  }
  float ax = abs(x);
  float u = 1.0 - ax;
  float d = u * u + y * y;
  float re = d < 1.0e-30 ? 0.5 * (log(_gpu_ir_chypot(1.0 + ax, y)) - log(_gpu_ir_chypot(u, y))) : 0.25 * _gpu_ir_clog1p(4.0 * ax / d);
  float m = u * (1.0 + ax) - y * y;
  float im = 2.0 * y == 0.0 ? (m < 0.0 ? _gpu_ir_czsign(y, s) * 1.5707963267948966 : 0.0) : 0.5 * _gpu_ir_carg(vec2(m, 2.0 * y));
  return vec2(x < 0.0 ? -re : re, im);
}`,
  _gpu_ir_catanh: `vec2 _gpu_ir_catanh(vec2 z) {
  return _gpu_ir_catanh_core(z.x, z.y, z.x > 0.0 ? -1.0 : 1.0);
}`,
  // atan z = -i atanh(iz); the poles ±i are (∞, ∞), the interpreter's
  // unsigned infinity.
  _gpu_ir_catan: `vec2 _gpu_ir_catan(vec2 z) {
  if (z.x == 0.0 && abs(z.y) == 1.0) return vec2(uintBitsToFloat(0x7f800000u));
  vec2 r = _gpu_ir_catanh_core(-z.y, z.x, z.y < 0.0 ? -1.0 : 1.0);
  return vec2(r.y, -r.x);
}`,
  // asinh z = -i asin(iz).
  _gpu_ir_casinh: `vec2 _gpu_ir_casinh(vec2 z) {
  vec2 r = _gpu_ir_casin_core(-z.y, z.x, z.y < 0.0 ? -1.0 : 1.0);
  return vec2(r.y, -r.x);
}`,
  // Re: asinh(Re(conj(√(z - 1)) √(z + 1))); Im: 2 atan2(Im √(z - 1),
  // Re √(z + 1)); a zero y is the side above the cut.
  _gpu_ir_cacosh: `vec2 _gpu_ir_cacosh(vec2 z) {
  float x = z.x;
  float y = z.y;
  float k = 0.0;
  if (max(abs(x), abs(y)) > 1.0e37) {
    x = x * 0.0625;
    y = y * 0.0625;
    k = 2.772588722239781;
  }
  vec2 a = _gpu_ir_csqrts(x - 1.0, y, 1.0);
  vec2 b = _gpu_ir_csqrts(x + 1.0, y, 1.0);
  return vec2(_gpu_ir_casinhr(a.x * b.x + a.y * b.y) + k, 2.0 * _gpu_ir_carg(vec2(b.x, a.y)));
}`,
  // 1/z by Smith's method, with no |z|².
  _gpu_ir_cinv: `vec2 _gpu_ir_cinv(vec2 z) {
  if (abs(z.x) >= abs(z.y)) {
    float r = z.y / z.x;
    float d = z.x + z.y * r;
    return vec2(1.0 / d, -r / d);
  }
  float r = z.x / z.y;
  float d = z.x * r + z.y;
  return vec2(r / d, -1.0 / d);
}`,
  // The inverse reciprocal functions: arccsc z = asin(1/z), arcsec z =
  // acos(1/z), arsech z = acosh(1/z), arcoth z = atanh(1/z), with
  // 1 ± 1/z computed as (z ± 1)/z for |z| <= 2 (no cancellation next to
  // ±1), as the interpreter's `complexAcsc()` and the others. Below
  // |z| = 1e-18 the first term of the expansion at 1/z = ∞, with
  // ln(2/|z|) (`_gpu_ir_cln2z`, z scaled by 2^64 so that a subnormal |z|
  // keeps its digits).
  _gpu_ir_cln2z: `float _gpu_ir_cln2z(vec2 z) {
  return 45.054566736396445 - log(_gpu_ir_chypot(z.x * 18446744073709551616.0, z.y * 18446744073709551616.0));
}`,
  // 1 + t/z, for t = ±1.
  _gpu_ir_cinvpm: `vec2 _gpu_ir_cinvpm(vec2 z, float t) {
  vec2 w = _gpu_ir_cinv(z);
  if (_gpu_ir_chypot(z.x, z.y) > 2.0) return vec2(1.0 + t * w.x, t * w.y);
  float nx = z.x + t;
  return vec2(nx * w.x - z.y * w.y, nx * w.y + z.y * w.x);
}`,
  _gpu_ir_cacsc: `vec2 _gpu_ir_cacsc(vec2 z) {
  float s = z.y == 0.0 ? (z.x > 0.0 ? -1.0 : 1.0) : (z.y > 0.0 ? -1.0 : 1.0);
  if (_gpu_ir_chypot(z.x, z.y) < 1.0e-18 && (z.x != 0.0 || z.y != 0.0)) return vec2(_gpu_ir_carg(vec2(abs(z.y), z.x)), s * _gpu_ir_cln2z(z));
  vec2 w = _gpu_ir_cinv(z);
  vec2 p = _gpu_ir_cinvpm(z, -1.0);
  vec2 q = _gpu_ir_cinvpm(z, 1.0);
  vec2 a = _gpu_ir_csqrts(p.x, p.y, -s);
  vec2 b = _gpu_ir_csqrts(q.x, q.y, s);
  return vec2(_gpu_ir_carg(vec2(a.x * b.x - a.y * b.y, w.x)), _gpu_ir_casinhr(a.x * b.y - a.y * b.x));
}`,
  _gpu_ir_casec: `vec2 _gpu_ir_casec(vec2 z) {
  float s = z.y == 0.0 ? (z.x > 0.0 ? -1.0 : 1.0) : (z.y > 0.0 ? -1.0 : 1.0);
  if (_gpu_ir_chypot(z.x, z.y) < 1.0e-18 && (z.x != 0.0 || z.y != 0.0)) return vec2(_gpu_ir_carg(vec2(z.x, abs(z.y))), -s * _gpu_ir_cln2z(z));
  vec2 p = _gpu_ir_cinvpm(z, -1.0);
  vec2 q = _gpu_ir_cinvpm(z, 1.0);
  vec2 a = _gpu_ir_csqrts(p.x, p.y, -s);
  vec2 b = _gpu_ir_csqrts(q.x, q.y, s);
  return vec2(2.0 * _gpu_ir_carg(vec2(b.x, a.x)), _gpu_ir_casinhr(b.x * a.y - b.y * a.x));
}`,
  // arsech 0 is +∞, as in the interpreter.
  _gpu_ir_casech: `vec2 _gpu_ir_casech(vec2 z) {
  if (z.x == 0.0 && z.y == 0.0) return vec2(uintBitsToFloat(0x7f800000u), 0.0);
  if (_gpu_ir_chypot(z.x, z.y) < 1.0e-18) return vec2(_gpu_ir_cln2z(z), z.y == 0.0 && z.x < 0.0 ? 3.141592653589793 : -_gpu_ir_carg(z));
  float s = z.y > 0.0 ? -1.0 : 1.0;
  vec2 p = _gpu_ir_cinvpm(z, -1.0);
  vec2 q = _gpu_ir_cinvpm(z, 1.0);
  vec2 a = _gpu_ir_csqrts(-p.x, -p.y, s);
  vec2 b = _gpu_ir_csqrts(q.x, q.y, s);
  return vec2(_gpu_ir_casinhr(a.x * b.x + a.y * b.y), 2.0 * _gpu_ir_carg(vec2(b.x, a.y)));
}`,
  // arcoth z = ln((z + 1)/(z - 1)) / 2, as `_gpu_ir_catanh_core`; a real z
  // in (-1, 1) has the imaginary part -π/2 for z > 0, π/2 otherwise.
  _gpu_ir_cacoth: `vec2 _gpu_ir_cacoth(vec2 z) {
  float x = z.x;
  float y = z.y;
  if (_gpu_ir_chypot(x, y) > 1.0e18) {
    float h4 = _gpu_ir_chypot(0.25 * x, 0.25 * y);
    return vec2(x / 16.0 / h4 / h4, -y / 16.0 / h4 / h4);
  }
  float ax = abs(x);
  float u = 1.0 - ax;
  float d = u * u + y * y;
  float re = d < 1.0e-30 ? 0.5 * (log(_gpu_ir_chypot(1.0 + ax, y)) - log(_gpu_ir_chypot(u, y))) : 0.25 * _gpu_ir_clog1p(4.0 * ax / d);
  float m = (ax - 1.0) * (ax + 1.0) + y * y;
  float im = 2.0 * y == 0.0 ? (m < 0.0 ? (x > 0.0 ? -1.5707963267948966 : 1.5707963267948966) : 0.0) : 0.5 * _gpu_ir_carg(vec2(m, -2.0 * y));
  return vec2(x < 0.0 ? -re : re, im);
}`,
  // `Ln` and `Sqrt`, with the modulus by `_gpu_ir_chypot` (no overflow or
  // underflow of |a|²); `Sqrt` in the form with no cancellation of
  // `|a| - |re a|`.
  _gpu_ir_cln: `vec2 _gpu_ir_cln(vec2 a) {
  return vec2(log(_gpu_ir_chypot(a.x, a.y)), _gpu_ir_carg(a));
}`,
  _gpu_ir_csqrt: `vec2 _gpu_ir_csqrt(vec2 a) {
  float t = sqrt(0.5 * _gpu_ir_chypot(a.x, a.y) + 0.5 * abs(a.x));
  if (a.x >= 0.0) return vec2(t, 0.5 * a.y / t);
  return vec2(0.5 * abs(a.y) / t, a.y < 0.0 ? -t : t);
}`,
  // `cot`, `csc`, `csch` and `coth` (see `COMPLEX.tan`); `cot` is
  // `cos(a)·conj(sin(a)) / |sin(a)|^2`. Next to 0, `1/a` and the
  // next term of the Laurent series (error below 1e-9 under |a| = 0.01):
  // a renderer's `sin` and `sinh` are 0 below about 1e-8 (SwiftShader), so
  // `Csc(Sec(z))` was NaN where `Sec(z)` is small.
  _gpu_ir_ccot: `vec2 _gpu_ir_ccot(vec2 a) {
  if (abs(a.y) > 20.0) return vec2(4.0 * sin(a.x) * cos(a.x) * exp(-2.0 * abs(a.y)), -sign(a.y));
  if (abs(a.x) + abs(a.y) < 0.01) return _gpu_ir_cinv(a) - a / 3.0;
  float s = sin(a.x), c = cos(a.x), sh = sinh(a.y), ch = cosh(a.y);
  return vec2(s * c, -sh * ch) / (s * s + sh * sh);
}`,
  _gpu_ir_ccsc: `vec2 _gpu_ir_ccsc(vec2 a) {
  if (abs(a.y) > 20.0) return 2.0 * exp(-abs(a.y)) * vec2(sin(a.x), -sign(a.y) * cos(a.x));
  if (abs(a.x) + abs(a.y) < 0.01) return _gpu_ir_cinv(a) + a / 6.0;
  float s = sin(a.x), c = cos(a.x), sh = sinh(a.y), ch = cosh(a.y);
  return vec2(s * ch, -c * sh) / (s * s + sh * sh);
}`,
  _gpu_ir_ccsch: `vec2 _gpu_ir_ccsch(vec2 a) {
  if (abs(a.x) > 20.0) return 2.0 * exp(-abs(a.x)) * vec2(sign(a.x) * cos(a.y), -sin(a.y));
  if (abs(a.x) + abs(a.y) < 0.01) return _gpu_ir_cinv(a) - a / 6.0;
  float sh = sinh(a.x), ch = cosh(a.x), s = sin(a.y), c = cos(a.y);
  return vec2(sh * c, -ch * s) / (sh * sh + s * s);
}`,
  _gpu_ir_ccoth: `vec2 _gpu_ir_ccoth(vec2 a) {
  if (abs(a.x) > 20.0) return vec2(sign(a.x), -4.0 * sin(a.y) * cos(a.y) * exp(-2.0 * abs(a.x)));
  if (abs(a.x) + abs(a.y) < 0.01) return _gpu_ir_cinv(a) + a / 3.0;
  float sh = sinh(a.x), ch = cosh(a.x), s = sin(a.y), c = cos(a.y);
  return vec2(sh * ch, -s * c) / (sh * sh + s * s);
}`,
  // `Log(a)` of base 10: the modulus by `_gpu_ir_chypot`, with no overflow
  // of |a|².
  _gpu_ir_clog10: `vec2 _gpu_ir_clog10(vec2 a) {
  return vec2(log(_gpu_ir_chypot(a.x, a.y)), _gpu_ir_carg(a)) * 0.4342944819032518;
}`,
  // `Root(a, b)`: the real root of a real radicand for an odd integer
  // index, as the interpreter (`Root(-8, 3)` is -2); otherwise the
  // principal exp(ln(a) / b), with the modulus by `_gpu_ir_chypot`; 0 at
  // a = 0 for an exponent 1/b of positive real part.
  _gpu_ir_croot: `vec2 _gpu_ir_croot(vec2 a, vec2 b) {
  if (a.y == 0.0 && b.y == 0.0 && b.x == floor(b.x) && mod(b.x, 2.0) == 1.0) return vec2(_gpu_ir_root(a.x, b.x), 0.0);
  vec2 e = _gpu_ir_cinv(b);
  if (a.x == 0.0 && a.y == 0.0) return e.x > 0.0 ? vec2(0.0) : vec2(${NAN});
  vec2 l = vec2(log(_gpu_ir_chypot(a.x, a.y)), _gpu_ir_carg(a));
  vec2 w = vec2(e.x * l.x - e.y * l.y, e.x * l.y + e.y * l.x);
  return exp(w.x) * vec2(cos(w.y), sin(w.y));
}`,
};

/** The helpers that a helper calls, by name, which `helpersOf()` does not
 *  find in `COMPLEX_HELPERS`, `GLSL_ZETA_HELPERS` or
 *  `GLSL_COMPLEX_SPECIAL_HELPERS`. */
const CALLED: Record<string, string[]> = {
  _gpu_ir_carg: ['_gpu_ir_carg'],
  _gpu_ir_root: ['_gpu_ir_root'],
  _gpu_ir_sincospi: ['_gpu_ir_sincospi'],
  _gpu_ir_gamma: ['_gpu_ir_sincospi', '_gpu_ir_gamma'],
  _gpu_ir_gammaln: ['_gpu_ir_sincospi', '_gpu_ir_gammaln'],
  _gpu_ir_digamma: ['_gpu_ir_sincospi', '_gpu_ir_digamma'],
  _gpu_ir_trigamma: ['_gpu_ir_sincospi', '_gpu_ir_trigamma'],
  _gpu_ir_zeta: [
    '_gpu_ir_sincospi',
    '_gpu_ir_gamma',
    '_gpu_ir_gammaln',
    '_gpu_ir_zeta',
  ],
};

/** The helper `name` of `COMPLEX_HELPERS`, `GLSL_ZETA_HELPERS` or
 *  `GLSL_COMPLEX_SPECIAL_HELPERS`, after the helpers that it calls (found
 *  in its text, less its comments), each before its first call. */
function helpersOf(name: string, out: string[] = []): string[] {
  const text =
    COMPLEX_HELPERS[name] ??
    GLSL_ZETA_HELPERS[name] ??
    GLSL_COMPLEX_SPECIAL_HELPERS[name];
  if (text === undefined) {
    const known = CALLED[name];
    if (known === undefined)
      throw new Error(`slice GLSL printer: no helper ${name}`);
    for (const h of known) if (!out.includes(h)) out.push(h);
    return out;
  }
  const code = text.replace(/\/\/[^\n]*/g, '');
  for (const [, h] of code.matchAll(/\b(_gpu_ir_\w+)\(/g))
    if (h !== name && !out.includes(h)) helpersOf(h, out);
  if (!out.includes(name)) out.push(name);
  return out;
}

/** The spelling of a call of the helper `name` with `n` operands. */
const helperCall = (name: string, n: number) => ({
  text: `${name}(${Array.from({ length: n }, (_, k) => `$${k}`).join(', ')})`,
  helpers: helpersOf(name),
});

/** The helpers of the Poisson term (`_gpu_ir_dpois`) and of the binomial
 *  term (`_gpu_ir_dbinom`), each after the helpers it calls. */
const POISSON_HELPERS = [
  '_gpu_ir_stirlerr',
  '_gpu_ir_bd0',
  '_gpu_ir_scaledexp',
  '_gpu_ir_dpois',
];
const BINOMIAL_HELPERS = [
  '_gpu_ir_stirlerr',
  '_gpu_ir_bd0',
  '_gpu_ir_scaledexp',
  '_gpu_ir_dbinom',
];

/** `At`: the element read by `read` of its index from 0 in range, NaN
 *  outside. */
const at = (read: (k: string) => string) =>
  `($1 == floor($1) && $1 != 0.0 && abs($1) <= float($#0) ? ${read('$1 > 0.0 ? int($1) - 1 : $#0 + int($1)')} : ${NAN})`;

/** `At` of an array (`$0`, a sampler): the rule of `at`, with the count
 *  of the cells in the uniform `$0_count`; the texel `k` from 0 read by
 *  the helper `helper`, of a `float` (`nan` the NaN of its value). */
const cellAt = (helper: string, nan = NAN) => ({
  text: `($1 == floor($1) && $1 != 0.0 && abs($1) <= float($0_count) ? ${helper}($0, $1 > 0.0 ? int($1) - 1 : $0_count + int($1)) : ${nan})`,
  helpers: [helper],
});

/** The spellings of the read of a cell of an array, of an index on each
 *  lane (`.r`: the test is the same). */
const cellReads = (op: string, helper: string) => ({
  [op]: cellAt(helper),
  [op.replace(/^arr\.get(\.int)?/, (x) => `${x}.r`)]: cellAt(helper),
});

export const GLSL: Syntax = deepFreeze({
  nativeVectors: true,
  ops: {
    ...ARITHMETIC,
    'div.q': { text: '_gpu_ir_quot($0, $1)', helpers: ['_gpu_ir_quot'] },
    'pow': { text: '_gpu_ir_pow($0, $1)', helpers: ['_gpu_ir_pow'] },
    // A base `>= 0` (`print.ts`, `nonnegative()`): the builtin, NaN at
    // `0^b` for `b <= 0` (where it is undefined).
    'pow.nonnegative': {
      text: '_gpu_ir_pow_nonnegative($0, $1)',
      helpers: ['_gpu_ir_pow_nonnegative'],
    },
    ...calls('', ['sqrt', 'abs', 'exp']),
    // A builtin that GLSL ES 3.00 leaves undefined at some reals is spelled
    // with its domain: NaN outside it, where the interpreter's real value
    // is not real (or is a pole), so no value depends on the driver.
    'ln': `($0 > 0.0 ? log($0) : ${NAN})`,
    'log10': `($0 > 0.0 ? log($0) * 0.4342944819032518 : ${NAN})`,
    'log2': `($0 > 0.0 ? log2($0) : ${NAN})`,
    // An operand `> 0` (`print.ts`, `positive()`): the builtin.
    'ln.positive': 'log($0)',
    'log10.positive': '(log($0) * 0.4342944819032518)',
    'log2.positive': 'log2($0)',
    ...calls('', ['sin', 'cos', 'tan']),
    'cot': '(1.0 / tan($0))',
    'sec': '(1.0 / cos($0))',
    'csc': '(1.0 / sin($0))',
    ...calls('', ['sinh', 'cosh']),
    // A renderer can compute `tanh` as a quotient of exponentials, NaN
    // from |x| = 89: it is ±1 to float precision from |x| = 20.
    'tanh': '(abs($0) > 20.0 ? sign($0) : tanh($0))',
    'coth': '(1.0 / (abs($0) > 20.0 ? sign($0) : tanh($0)))',
    'sech': '(1.0 / cosh($0))',
    'csch': '(1.0 / sinh($0))',
    'asin': `(abs($0) <= 1.0 ? asin($0) : ${NAN})`,
    'acos': `(abs($0) <= 1.0 ? acos($0) : ${NAN})`,
    'acosh': `($0 >= 1.0 ? acosh($0) : ${NAN})`,
    'atanh': `(abs($0) < 1.0 ? atanh($0) : ${NAN})`,
    // The reciprocal inverse functions, as `REAL_FUNCTIONS` computes them:
    // `Arccot` in (0, π), with no cancellation of `π/2 - atan(x)` for a
    // large positive `x`; a pole is ±∞, a value that is not real NaN.
    'acot': '($0 > 0.0 ? atan(1.0 / $0) : 1.5707964 - atan($0))',
    // \`acos\` of SwiftShader is wrong by 5e-5 (\`acos(0.5)\`): arccos y is
    // atan(√((1 - y)(1 + y)), y).
    'asec': {
      text: `(abs($0) >= 1.0 ? _gpu_ir_acos(1.0 / $0) : ${NAN})`,
      helpers: ['_gpu_ir_acos'],
    },
    'acsc': `(abs($0) >= 1.0 ? asin(1.0 / $0) : ${NAN})`,
    'acoth': {
      text: '_gpu_ir_acoth($0)',
      helpers: ['_gpu_ir_acoth'],
    },
    'asech': {
      text: '_gpu_ir_asech($0)',
      helpers: ['_gpu_ir_log1p', '_gpu_ir_asech'],
    },
    'acsch': {
      text: '_gpu_ir_acsch($0)',
      helpers: ['_gpu_ir_log1p', '_gpu_ir_acsch'],
    },
    'hav': {
      text: '_gpu_ir_hav($0)',
      helpers: ['_gpu_ir_sincospi', '_gpu_ir_hav'],
    },
    // `Arctan2(y, x)`; the interpreter's value at (0, 0) is 0.
    'atan2': '($0 == 0.0 && $1 == 0.0 ? 0.0 : atan($0, $1))',
    'hypot': 'length(vec2($0, $1))',
    'chop': '(abs($0) <= $1 ? 0.0 : $0)',
    'root': { text: '_gpu_ir_root($0, $1)', helpers: ['_gpu_ir_root'] },
    // A real operand declines (no `factorial` spelling): `Gamma(x + 1)`.
    'factorial.int': {
      text: '_gpu_ir_factorial($0)',
      helpers: ['_gpu_ir_factorial'],
    },
    'gcd': { text: '_gpu_ir_gcd($0, $1)', helpers: ['_gpu_ir_gcd'] },
    'lcm': {
      text: '_gpu_ir_lcm($0, $1)',
      helpers: ['_gpu_ir_gcd', '_gpu_ir_lcm'],
    },
    'rgcd': { text: '_gpu_ir_rgcd($0, $1)', helpers: ['_gpu_ir_rgcd'] },
    'rlcm': {
      text: '_gpu_ir_rlcm($0, $1)',
      helpers: ['_gpu_ir_rgcd', '_gpu_ir_rlcm'],
    },
    'binomial': {
      text: '_gpu_ir_binomial($0, $1)',
      helpers: ['_gpu_ir_binomial'],
    },
    // `n!` of a real: the product at an integer, `Γ(x + 1)` elsewhere.
    'factorial': {
      text: '(($0) == floor($0) ? _gpu_ir_factorial($0) : _gpu_ir_gamma(($0) + 1.0))',
      helpers: ['_gpu_ir_factorial', '_gpu_ir_sincospi', '_gpu_ir_gamma'],
    },
    'factorial2': {
      text: '_gpu_ir_factorial2($0)',
      helpers: ['_gpu_ir_factorial2'],
    },
    'gamma': {
      text: '_gpu_ir_gamma($0)',
      helpers: ['_gpu_ir_sincospi', '_gpu_ir_gamma'],
    },
    'gammaln': {
      text: '_gpu_ir_gammaln($0)',
      helpers: ['_gpu_ir_sincospi', '_gpu_ir_gammaln'],
    },
    'loggamma': {
      text: '_gpu_ir_loggamma($0)',
      helpers: ['_gpu_ir_sincospi', '_gpu_ir_gammaln', '_gpu_ir_loggamma'],
    },
    'pochhammer': {
      text: '_gpu_ir_pochhammer($0, $1)',
      helpers: [
        '_gpu_ir_sincospi',
        '_gpu_ir_gamma',
        '_gpu_ir_gammaln',
        '_gpu_ir_pochhammer',
      ],
    },
    // The `PDF` of the distributions whose closed form leaves the floats
    // where the value does not (`DENSITY_KERNELS` of `lower.ts`): of the
    // point, then the parameters of the constructor.
    'poissonmass': {
      text: '_gpu_ir_poissonmass($0, $1)',
      helpers: [...POISSON_HELPERS, '_gpu_ir_poissonmass'],
    },
    'binomialmass': {
      text: '_gpu_ir_binomialmass($0, $1, $2)',
      helpers: [...BINOMIAL_HELPERS, '_gpu_ir_binomialmass'],
    },
    'nbinomialmass': {
      text: '_gpu_ir_nbinomialmass($0, $1, $2)',
      helpers: [...BINOMIAL_HELPERS, '_gpu_ir_nbinomialmass'],
    },
    'gammadensity': {
      text: '_gpu_ir_gammadensity($0, $1, $2)',
      helpers: [...POISSON_HELPERS, '_gpu_ir_gammadensity'],
    },
    // Of `k` degrees of freedom: the gamma density of shape `k/2`, scale 2.
    'chisquaredensity': {
      text: '_gpu_ir_gammadensity($0, 0.5 * ($1), 2.0)',
      helpers: [...POISSON_HELPERS, '_gpu_ir_gammadensity'],
    },
    'betadensity': {
      text: '_gpu_ir_betadensity($0, $1, $2)',
      helpers: [...BINOMIAL_HELPERS, '_gpu_ir_betadensity'],
    },
    'fratiodensity': {
      text: '_gpu_ir_fratiodensity($0, $1, $2)',
      helpers: [...BINOMIAL_HELPERS, '_gpu_ir_fratiodensity'],
    },
    'erf': {
      text: '_gpu_ir_erf($0)',
      helpers: ['_gpu_ir_erfc_pos', '_gpu_ir_erf'],
    },
    'erfc': {
      text: '_gpu_ir_erfc($0)',
      helpers: ['_gpu_ir_erfc_pos', '_gpu_ir_erf', '_gpu_ir_erfc'],
    },
    'zeta': {
      text: '_gpu_ir_zeta($0)',
      helpers: [
        '_gpu_ir_sincospi',
        '_gpu_ir_gamma',
        '_gpu_ir_gammaln',
        '_gpu_ir_zeta',
      ],
    },
    'heaviside': {
      text: '_gpu_ir_heaviside($0)',
      helpers: ['_gpu_ir_heaviside'],
    },
    'remainder.int': {
      text: '_gpu_ir_iremainder($0, $1)',
      helpers: ['_gpu_ir_iremainder'],
    },
    'remainder': {
      text: '_gpu_ir_remainder($0, $1)',
      helpers: ['_gpu_ir_fmod', '_gpu_ir_remainder'],
    },
    'smoothstep': {
      text: '_gpu_ir_smoothstep($0, $1, $2)',
      helpers: ['_gpu_ir_smoothstep'],
    },
    // InverseHaversine: 2 arcsin √x, real on [0, 1].
    'invhav': `($0 >= 0.0 && $0 <= 1.0 ? 2.0 * asin(sqrt($0)) : ${NAN})`,
    'erfinv': { text: '_gpu_ir_erfinv($0)', helpers: ['_gpu_ir_erfinv'] },
    'lambertw': {
      text: '_gpu_ir_lambertw($0)',
      helpers: ['_gpu_ir_lambertw'],
    },
    'beta': {
      text: '_gpu_ir_beta($0, $1)',
      helpers: [
        '_gpu_ir_sincospi',
        '_gpu_ir_gamma',
        '_gpu_ir_gammaln',
        '_gpu_ir_beta',
      ],
    },
    'besselj': {
      text: '_gpu_ir_besselj($0, $1)',
      helpers: ['_gpu_ir_sincospi', '_gpu_ir_besselj'],
    },
    // The orthogonal polynomials, by the kind number of `_gpu_ir_orthopoly`.
    'chebyshevt': {
      text: '_gpu_ir_orthopoly(0, $0, $1)',
      helpers: ['_gpu_ir_orthopoly'],
    },
    'chebyshevu': {
      text: '_gpu_ir_orthopoly(1, $0, $1)',
      helpers: ['_gpu_ir_orthopoly'],
    },
    'legendrep': {
      text: '_gpu_ir_orthopoly(2, $0, $1)',
      helpers: ['_gpu_ir_orthopoly'],
    },
    'hermiteh': {
      text: '_gpu_ir_orthopoly(3, $0, $1)',
      helpers: ['_gpu_ir_orthopoly'],
    },
    'laguerrel': {
      text: '_gpu_ir_orthopoly(4, $0, $1)',
      helpers: ['_gpu_ir_orthopoly'],
    },
    'alegendrep': {
      text: '_gpu_ir_alegendre($0, $1, $2)',
      helpers: ['_gpu_ir_alegendre'],
    },
    'sphharmy': {
      text: '_gpu_ir_sphharm($0, $1, $2, $3)',
      helpers: ['_gpu_ir_sincospi', '_gpu_ir_sphharm'],
    },
    'digamma': {
      text: '_gpu_ir_digamma($0)',
      helpers: ['_gpu_ir_sincospi', '_gpu_ir_digamma'],
    },
    'trigamma': {
      text: '_gpu_ir_trigamma($0)',
      helpers: ['_gpu_ir_sincospi', '_gpu_ir_trigamma'],
    },
    // Below 0.5 its Taylor polynomial (error 2e-11): a renderer's `sin` is
    // wrong by 3e-5 there (`Sinc(1e-6)` was 1.03, `Sinc(1e-30)` 0).
    'sinc':
      '(abs($0) < 0.5 ? 1.0 - $0 * $0 * (0.16666666666666666 - $0 * $0 * (0.008333333333333333 - $0 * $0 * (0.0001984126984126984 - $0 * $0 * 2.7557319223985893e-6))) : sin($0) / $0)',
    'fresnelc': {
      text: '_gpu_ir_fresnelc($0)',
      helpers: ['_gpu_ir_polevl', '_gpu_ir_fresnel_fg', '_gpu_ir_fresnelc'],
    },
    'fresnels': {
      text: '_gpu_ir_fresnels($0)',
      helpers: ['_gpu_ir_polevl', '_gpu_ir_fresnel_fg', '_gpu_ir_fresnels'],
    },
    'deg': 'radians($0)',
    ...calls('', ['floor', 'ceil']),
    'round': { text: '_gpu_ir_round($0)', helpers: ['_gpu_ir_round'] },
    'mod': { text: '_gpu_ir_fmod($0, $1)', helpers: ['_gpu_ir_fmod'] },
    'mod.int': { text: '_gpu_ir_imod($0, $1)', helpers: ['_gpu_ir_imod'] },
    'max': 'max($0, $1)',
    'min': 'min($0, $1)',
    'emax': 'max($0, $1)',
    'emin': 'min($0, $1)',
    ...COMPARISONS,
    'eq': '($0 == $1)',
    'ne': '($0 != $1)',
    ...LOGIC,
    'boole': '($0 ? 1.0 : 0.0)',
    'elem': '$0[int($1)]',
    'field': '$0[int($1)]',
    'isnan': 'isnan($0)',
    // `At`: from 1, from the end when negative, NaN for an index that is 0,
    // not an integer or out of range; the arm that reads is taken only in
    // range. `$#0` is the length of the list (an `int` literal). The index
    // is clamped too: a compiler folds a constant index and rejects one out
    // of range, also in an arm that is not taken (`At(L, 7)` of a
    // `float[6]`).
    'at': at((k) => `$0[clamp(${k}, 0, $#0 - 1)]`),
    // A list in a sampler (`storage`): the texel of the element, read as
    // `elem` and `at` read an array (`_gpu_ir_texel`).
    'elem.sampler2D': {
      text: '_gpu_ir_texel($0, int($1))',
      helpers: ['_gpu_ir_texel'],
    },
    'at.sampler2D': {
      text: at((k) => `_gpu_ir_texel($0, ${k})`),
      helpers: ['_gpu_ir_texel'],
    },
    // An array input (`holdArrays()` of `index.ts`): a cell is a texel, row
    // by row from texel (0, 0), the red channel of a cell of one number and
    // the four channels of a tuple cell; the suffix of an operation is the
    // texture of its array when it is not the one of its cells (signed
    // integers in an `isampler2D`, bytes in a normalized `sampler2D`).
    ...cellReads('arr.get', '_gpu_ir_cell_f'),
    ...cellReads('arr.get.int', '_gpu_ir_cell_u'),
    ...cellReads('arr.get.int.isampler2D', '_gpu_ir_cell_i'),
    ...cellReads('arr.get.int.sampler2D', '_gpu_ir_cell_n'),
    'arr.get4': cellAt('_gpu_ir_cell4_u', `vec4(${NAN})`),
    'arr.get4.sampler2D': cellAt('_gpu_ir_cell4_n', `vec4(${NAN})`),
    // A `color` cell: an sRGB colour, the texel of an `RGBA8UI` texture
    // divided by 255, the texel of a normalized `RGBA8` one as it is; the
    // colour of NaN channels and the alpha 1 where the index names no cell,
    // as the interpreter's `Rgb(NaN, NaN, NaN)`.
    'arr.getcolor': cellAt(
      '_gpu_ir_cellc_u',
      `vec4(${NAN}, ${NAN}, ${NAN}, 1.0)`
    ),
    'arr.getcolor.sampler2D': cellAt(
      '_gpu_ir_cellc_n',
      `vec4(${NAN}, ${NAN}, ${NAN}, 1.0)`
    ),
    'arr.len': 'float($0_count)',
    'arr.len.isampler2D': 'float($0_count)',
    'arr.len.sampler2D': 'float($0_count)',
    'rangestep': '($1 >= $0 ? 1.0 : -1.0)',
    ...calls('', ['trunc', 'sign', 'fract', 'atan']),
    // Odd: the builtin loses `x + sqrt(x^2 + 1)` for a negative `x`.
    'asinh': '(sign($0) * asinh(abs($0)))',
    // A colour is a `vec4` of its four parts in its space (`IRType.space`,
    // `lower-colors.ts`); the kernels of the runtime read the OKLCh of a
    // colour of their space (`LCH_OF`) and give a `vec4`.
    ...COLOR_SPELLINGS,
    // A complex value is a `vec2` (re, im): the ring operations of GLSL's
    // vectors where they are the complex ones, a helper for the others
    // (the textbook formulas; no fidelity at a pole, a branch point or cut,
    // or on overflow of an intermediate).
    'cplx': 'vec2($0, 0.0)',
    'cadd': '($0 + $1)',
    'csub': '($0 - $1)',
    'cneg': '(-$0)',
    'cre': '$0.x',
    'cim': '$0.y',
    'cconj': '($0 * vec2(1.0, -1.0))',
    'cabs': 'length($0)',
    'carg': { text: '_gpu_ir_carg($0)', helpers: ['_gpu_ir_carg'] },
    'mandelbrot': {
      text: '_gpu_ir_julia(vec2(0.0), $0, $1)',
      helpers: ['_gpu_ir_fractal_smooth', '_gpu_ir_julia'],
    },
    'julia': {
      text: '_gpu_ir_julia($0, $1, $2)',
      helpers: ['_gpu_ir_fractal_smooth', '_gpu_ir_julia'],
    },
    'ceq': '($0 == $1)',
    'cne': '($0 != $1)',
    // A helper that calls `_gpu_ir_carg` lists it first, so that it is
    // defined before.
    ...Object.fromEntries(
      Object.entries(COMPLEX).map(([f, [b, ...body]]) => [
        `c${f}`,
        {
          text: `_gpu_ir_c${f}($0${b ? ', $1' : ''})`,
          helpers: [
            ...(body.some((s) => s.includes('_gpu_ir_carg('))
              ? ['_gpu_ir_carg']
              : []),
            `_gpu_ir_c${f}`,
          ],
        },
      ])
    ),
    // The inverse trigonometric and hyperbolic functions, `Log` and `Root`
    // of a complex (`COMPLEX_HELPERS`).
    ...Object.fromEntries(
      [
        'asin',
        'acos',
        'atan',
        'asinh',
        'acosh',
        'atanh',
        'acsc',
        'asec',
        'asech',
        'acoth',
      ].map((f) => [`c${f}`, helperCall(`_gpu_ir_c${f}`, 1)])
    ),
    'cln': helperCall('_gpu_ir_cln', 1),
    'csqrt': helperCall('_gpu_ir_csqrt', 1),
    'ccot': helperCall('_gpu_ir_ccot', 1),
    'ccsc': helperCall('_gpu_ir_ccsc', 1),
    'ccsch': helperCall('_gpu_ir_ccsch', 1),
    'ccoth': helperCall('_gpu_ir_ccoth', 1),
    'clog10': helperCall('_gpu_ir_clog10', 1),
    'croot': helperCall('_gpu_ir_croot', 2),
    // The zeta family of real operands (`GLSL_ZETA_HELPERS`).
    'polygamma': helperCall('_gpu_ir_polygamma', 2),
    'hurwitzzeta': helperCall('_gpu_ir_hurwitz_zeta', 2),
    'zetagen': helperCall('_gpu_ir_zeta_generalized', 2),
    'lerchphi': helperCall('_gpu_ir_lerch_phi', 3),
    'polylog': helperCall('_gpu_ir_poly_log', 2),
    'harmonic': helperCall('_gpu_ir_harmonic', 1),
    'harmonic2': helperCall('_gpu_ir_harmonic2', 2),
    // `Gamma`, `Zeta`, `HurwitzZeta`, `PolyGamma`, `LerchPhi` and `PolyLog`
    // of a complex operand (`GLSL_COMPLEX_SPECIAL_HELPERS`, CE-1600).
    'cgamma': helperCall('_gpu_ir_cgamma', 1),
    'czeta': helperCall('_gpu_ir_czeta', 1),
    'churwitzzeta': helperCall('_gpu_ir_churwitz_zeta', 2),
    'cpolygamma': helperCall('_gpu_ir_cpolygamma', 2),
    // `Zeta(s, a)` of a complex `s` and a real `a`, and `Digamma(z)` as
    // `PolyGamma(0, z)` (CE-1732).
    'czetagen': helperCall('_gpu_ir_czeta_generalized', 2),
    'cdigamma': {
      text: '_gpu_ir_cpolygamma(0.0, $0)',
      helpers: helpersOf('_gpu_ir_cpolygamma'),
    },
    'clerchphi': helperCall('_gpu_ir_clerch_phi', 3),
    'cpolylog': helperCall('_gpu_ir_cpolylog', 2),
  },
  helpers: {
    // The real power: an exact product for an integer exponent from 1 to 16
    // (the builtin is off by ulps: `10^3` is 999.99994), the sign of an
    // integer exponent of a negative base, NaN for a non-integer one, 1 at
    // 0^0, NaN at ∞^0 and for a NaN operand (SwiftShader's `pow(NaN, 0.5)`
    // is finite), ∞ at 0^b for b < 0 (where `pow` is undefined). Each case is a select
    // of `mix`, with no branch and no loop, which SwiftShader renders
    // faster.
    _gpu_ir_pow: `float _gpu_ir_pow(float a, float b) {
  int n = int(clamp(b, 0.0, 16.0));
  float a2 = a * a, a4 = a2 * a2, a8 = a4 * a4;
  float q = mix(1.0, a, (n & 1) != 0) * mix(1.0, a2, (n & 2) != 0) * mix(1.0, a4, (n & 4) != 0) * mix(1.0, a8, n >= 8) * mix(1.0, a8, n == 16);
  bool k = b == floor(b);
  float r = pow(abs(a), b);
  r = mix(r, mix(${NAN}, mix(-r, r, mod(b, 2.0) == 0.0), k), a < 0.0);
  r = mix(r, 1.0, b == 0.0);
  r = mix(r, uintBitsToFloat(0x7f800000u), a == 0.0 && b < 0.0);
  r = mix(r, ${NAN}, isnan(a) || isnan(b) || (b == 0.0 && isinf(a)));
  return mix(r, q, k && b >= 1.0 && b <= 16.0);
}`,
    // A base `>= 0` or NaN: the builtin, within a few ulps also for an
    // integer exponent (the product costs half the render time of a loop
    // that calls it), 1 at `0^0` (where `pow` is undefined), NaN at `0^b`
    // for `b < 0` and for a NaN operand (`!(a >= 0.0)` is the NaN test of
    // such a base, cheaper than `isnan`).
    _gpu_ir_pow_nonnegative: `float _gpu_ir_pow_nonnegative(float a, float b) {
  float r = mix(pow(a, b), ${NAN}, !(a >= 0.0) || isnan(b) || (a == 0.0 && b < 0.0));
  return mix(r, 1.0, a == 0.0 && b == 0.0);
}`,
    // Half away from zero, with no addition of 0.5 (which rounds up just
    // below 0.5 and near 2^23).
    _gpu_ir_round: `float _gpu_ir_round(float x) {
  float a = abs(x);
  float r = floor(a);
  if (a - r >= 0.5) r += 1.0;
  return x < 0.0 ? -r : r;
}`,
    // `mod` rounds its quotient: `mod(1e8, 3.0)` is -2 on ANGLE Metal.
    _gpu_ir_fmod: `float _gpu_ir_fmod(float x, float y) {
  float r = mod(mod(x, y), y);
  r = r + y * (1.0 - step(0.0, r * sign(y)));
  return r - y * step(abs(y), r * sign(y));
}`,
    // The floored modulo of integers, on `int`s: exact for every operand
    // within 2^24, intermediate values included (a `float` product `b * q`
    // rounds: `Mod(-15000000, 6000001)`).
    _gpu_ir_imod: `float _gpu_ir_imod(float a, float b) {
  if (b == 0.0) return ${NAN};
  int ia = int(a), ib = int(b);
  int r = ia - ib * (ia / ib);
  if (r != 0 && (r < 0) != (ib < 0)) r += ib;
  return float(r);
}`,
    // `Root(x, n)`: the real root of a negative radicand for an odd
    // integer index, as `root` of `REAL_FUNCTIONS`; NaN for another index of
    // a negative radicand (the interpreter's real root of an odd
    // denominator, `Root(-8, 2.5)`, is not computed).
    _gpu_ir_root: `float _gpu_ir_root(float x, float n) {
  if (x == 0.0 && n > 0.0) return 0.0;
  if (n == 0.0) return ${NAN};
  if (x >= 0.0) return pow(x, 1.0 / n);
  return n == floor(n) && mod(n, 2.0) == 1.0 ? -pow(-x, 1.0 / n) : ${NAN};
}`,
    // `a / q` by the denominator `q` of a rational factor. A GLSL division
    // need not be correctly rounded (SwiftShader gives `(29.0 * -14.0) /
    // 7.0` just below -58): a quotient that is an integer or a half of one
    // is that value, as the correctly rounded division gives it, for a
    // dividend below 2^23, where `m * q` is exact.
    _gpu_ir_quot: `float _gpu_ir_quot(float a, float q) {
  float r = a / q;
  float m = floor(2.0 * r + 0.5);
  return abs(a) < 8388608.0 && m * q == 2.0 * a ? 0.5 * m : r;
}`,
    // `n!` of an integer: +∞ for a negative operand (a pole) and over 34
    // (35! is over the largest float).
    _gpu_ir_factorial: `float _gpu_ir_factorial(float n) {
  if (n < 0.0 || n > 34.0) return uintBitsToFloat(0x7f800000u);
  float r = 1.0;
  for (int i = 2; i <= 34; i++) if (float(i) <= n) r *= float(i);
  return r;
}`,
    // The greatest common divisor of two integers, on `int`s.
    _gpu_ir_gcd: `float _gpu_ir_gcd(float a, float b) {
  int x = abs(int(a)), y = abs(int(b));
  for (int i = 0; i < 64 && y != 0; i++) { int t = x % y; x = y; y = t; }
  return float(x);
}`,
    // The least common multiple of two integers; 0 when one is 0.
    _gpu_ir_lcm: `float _gpu_ir_lcm(float a, float b) {
  if (a == 0.0 || b == 0.0) return 0.0;
  return abs(a) / _gpu_ir_gcd(a, b) * abs(b);
}`,
    // `GCD` of two reals, as `realGcd` of the interpreter. NaN for an
    // operand that is not finite, tested by its bits (a compiler may remove
    // `isnan(x)`). Of two integers, Euclid's algorithm on `int`s; NaN when
    // one is 2^31 or more, which an `int` does not hold. Of other operands,
    // the remainders while one is above 1e-6 of the larger operand; the
    // result is the last divisor, and at most the smaller operand. A
    // remainder halves in two steps, so 41 steps reach that bound. The
    // builtin `mod` is enough: its quotient is below 2^24, so it is wrong by
    // at most one. A quotient that is one too small gives a remainder next
    // to the divisor, where the exact one is next to 0, and the loop ends on
    // that divisor two steps later. A quotient that is one too large gives a
    // negative remainder, and the loop ends on the divisor at once, where
    // the interpreter goes on to a divisor that is smaller by less than one
    // ulp of the dividend.
    _gpu_ir_rgcd: `float _gpu_ir_rgcd(float a, float b) {
  a = abs(a); b = abs(b);
  if ((floatBitsToUint(a) & 0x7FFFFFFFu) >= 0x7F800000u || (floatBitsToUint(b) & 0x7FFFFFFFu) >= 0x7F800000u) return ${NAN};
  if (a == 0.0) return b;
  if (b == 0.0) return a;
  if (a == floor(a) && b == floor(b)) {
    if (max(a, b) >= 2147483648.0) return ${NAN};
    int x = int(a), y = int(b);
    for (int i = 0; i < 64 && y != 0; i++) { int t = x % y; x = y; y = t; }
    return float(x);
  }
  float mn = min(a, b), tol = 1e-6 * max(a, b);
  for (int i = 0; i < 64 && b > tol; i++) { float t = mod(a, b); a = b; b = t; }
  return min(a, mn);
}`,
    // `LCM` of two reals, as `realLcm` of the interpreter: 0 when one is 0,
    // else |a| / gcd · |b|. Of two integers the quotient is an integer, and
    // it is rounded to it: a GLSL division need not be correctly rounded.
    // From 2^23 every float is an integer, and `q + 0.5` would round an odd
    // one to its even neighbour.
    _gpu_ir_rlcm: `float _gpu_ir_rlcm(float a, float b) {
  if (a == 0.0 || b == 0.0) return 0.0;
  float q = abs(a) / _gpu_ir_rgcd(a, b);
  if (a == floor(a) && b == floor(b) && q < 8388608.0) q = floor(q + 0.5);
  return q * abs(b);
}`,
    // `C(n, k)` of integers, as `binomial()` of the runtime: a negative `k`
    // or `n` is reflected to `C(m, j)` with a sign, then the product
    // `C(n - j + i, i)` for i = 1..j, each quotient an integer (rounded to
    // it below 2^24, where a GLSL division need not be exact). From j = 131
    // the value is over the largest float.
    _gpu_ir_binomial: `float _gpu_ir_binomial(float n, float k) {
  float s = 1.0;
  if (k < 0.0) {
    if (n >= 0.0 || n < k) return 0.0;
    s = mod(n - k, 2.0) == 0.0 ? 1.0 : -1.0;
    float m = -k - 1.0;
    k = min(-n - 1.0, n - k);
    n = m;
  } else if (n < 0.0) {
    s = mod(k, 2.0) == 0.0 ? 1.0 : -1.0;
    float m = k - n - 1.0;
    k = min(k, -n - 1.0);
    n = m;
  }
  if (k > n) return 0.0;
  float j = min(k, n - k);
  if (j > 130.0) return s * uintBitsToFloat(0x7f800000u);
  float r = 1.0;
  for (int i = 1; i <= 130; i++) {
    if (float(i) > j) break;
    float p = r * (n - j + float(i));
    r = p < 16777216.0
      ? floor(p / float(i) + 0.5)
      : r * ((n - j + float(i)) / float(i));
  }
  return s * r;
}`,
    // n!! of a real, as `factorial2` of the runtime: NaN for a non-integer,
    // +∞ at a negative even integer (a pole), ±1/(m - 2)!! for a negative
    // odd -m, and +∞ from 57!! (over the largest float).
    _gpu_ir_factorial2: `float _gpu_ir_factorial2(float n) {
  if (n != floor(n)) return ${NAN};
  if (n < 0.0) {
    if (mod(n, 2.0) == 0.0) return uintBitsToFloat(0x7f800000u);
    float m = -n;
    float r = mod((m - 1.0) * 0.5, 2.0) == 0.0 ? 1.0 : -1.0;
    for (int k = 3; k < 200; k += 2) {
      if (float(k) > m - 2.0 || r == 0.0) break;
      r /= float(k);
    }
    return r;
  }
  if (n > 128.0) return uintBitsToFloat(0x7f800000u);
  float r = 1.0;
  for (int k = 0; k < 64; k++) {
    float v = n - 2.0 * float(k);
    if (v <= 1.0) break;
    r *= v;
  }
  return r;
}`,
    // Γ(x): +∞ at a pole (a non-positive integer); the product (x - 1)! at a
    // positive integer; for x >= 0.5 the Lanczos sum (g = 7, n = 9) at the
    // fraction of x in [1, 2), times the product of the steps up to x; for
    // x < 0.5 the reflection π / (sin(πx) Γ(1 - x)), the sine taken at the
    // exact distance of x to the nearest integer.
    _gpu_ir_gamma: `float _gpu_ir_gamma(float z) {
  if (z <= 0.0 && z == floor(z)) return uintBitsToFloat(0x7f800000u);
  if (z > 35.5) return uintBitsToFloat(0x7f800000u);
  float x = z < 0.5 ? 1.0 - z : z;
  float g;
  if (x == floor(x)) {
    g = 1.0;
    for (int i = 2; i < 36; i++) if (float(i) < x) g *= float(i);
  } else {
    float w = fract(x);
    float q = 1.0;
    for (int i = 1; i < 36; i++) if (float(i) + w < x) q *= float(i) + w;
    float a = 0.99999999999980993 + 676.5203681218851 / (w + 1.0) - 1259.1392167224028 / (w + 2.0) + 771.32342877765313 / (w + 3.0) - 176.61502916214059 / (w + 4.0) + 12.507343278686905 / (w + 5.0) - 0.13857109526572012 / (w + 6.0) + 9.9843695780195716e-6 / (w + 7.0) + 1.5056327351493116e-7 / (w + 8.0);
    float t = w + 7.5;
    g = 2.5066282746310002 * pow(t, w + 0.5) * exp(-t) * a * q;
    // The sum is Γ(w + 1): below 1, x is w.
    if (x < 1.0) g /= x;
  }
  if (z >= 0.5) return g;
  return 3.14159265 / (_gpu_ir_sincospi(z).x * g);
}`,
    // ln|Γ(x)|: +∞ at a pole; for x > 0 the Stirling series at x + n >= 8,
    // less the logarithm of the product x (x + 1) ... (x + n - 1); for
    // x < 0 the reflection ln π - ln|sin(πx)| - ln Γ(1 - x).
    _gpu_ir_gammaln: `float _gpu_ir_gammaln(float z) {
  if (z <= 0.0 && z == floor(z)) return uintBitsToFloat(0x7f800000u);
  float x = z < 0.0 ? 1.0 - z : z;
  float p = 1.0;
  for (int i = 0; i < 8; i++) {
    if (x >= 8.0) break;
    p *= x;
    x += 1.0;
  }
  float x2 = 1.0 / (x * x);
  float r = (x - 0.5) * log(x) - x + 0.91893853320467274 + (1.0 / 12.0 - x2 * (1.0 / 360.0 - x2 * (1.0 / 1260.0 - x2 / 1680.0))) / x - log(p);
  if (z > 0.0) return r;
  return 1.1447298858494002 - log(abs(_gpu_ir_sincospi(z).x)) - r;
}`,
    // `LogGamma(x)`, the continuous branch of ln Γ: ln Γ(x) for x > 0, +∞ at
    // a pole of Γ, and NaN for another negative x (the value is complex)
    // and at -∞.
    _gpu_ir_loggamma: `float _gpu_ir_loggamma(float x) {
  if (x > 0.0) return _gpu_ir_gammaln(x);
  return x == floor(x) && x >= -3.4028234663852886e38 ? uintBitsToFloat(0x7f800000u) : uintBitsToFloat(0x7fc00000u);
}`,
    // The rising factorial (a)_k, as `pochhammer()` of
    // `numerics/special-functions.ts`: the product of the |k| factors for
    // an integer k up to 20 in size (+∞ where a factor of the denominator is
    // 0); otherwise Γ(a + k)/Γ(a), which is 0 at a pole a, +∞ at a pole
    // a + k and NaN at both. The quotient of the two Γ values where neither
    // leaves the floats, and the exponential of the difference of their
    // logarithms elsewhere, with the sign of each Γ (negative where the
    // floor of a negative argument is odd).
    _gpu_ir_pochhammer: `float _gpu_ir_pochhammer(float a, float k) {
  if (k == floor(k) && abs(k) <= 20.0) {
    float p = 1.0;
    for (int i = 0; i < 20; i++) {
      if (float(i) >= abs(k)) break;
      p *= k > 0.0 ? a + float(i) : a - float(i + 1);
    }
    if (k >= 0.0) return p;
    return p == 0.0 ? uintBitsToFloat(0x7f800000u) : 1.0 / p;
  }
  float s = a + k;
  bool ap = a <= 0.0 && a == floor(a);
  bool sp = s <= 0.0 && s == floor(s);
  if (ap) return sp ? uintBitsToFloat(0x7fc00000u) : 0.0;
  if (sp) return uintBitsToFloat(0x7f800000u);
  if (abs(s) < 33.0 && abs(a) < 33.0) return _gpu_ir_gamma(s) / _gpu_ir_gamma(a);
  bool ns = s < 0.0 && mod(floor(s), 2.0) != 0.0;
  bool na = a < 0.0 && mod(floor(a), 2.0) != 0.0;
  return (ns != na ? -1.0 : 1.0) * exp(_gpu_ir_gammaln(s) - _gpu_ir_gammaln(a));
}`,
    // The densities of `numerics/densities.ts` in floats, by the same
    // saddle-point method: each mass is `exp(−δ(…) − D(…))` over a square
    // root, of terms that are ordinary floats where the mass is. The closed
    // form, `exp(k ln λ − λ − ln Γ(k + 1))`, would lose 6e-8 times the size
    // of its terms (4e-4 at k = λ = 1000).
    //
    // δ(n) = ln Γ(n + 1) − ln(√(2πn) (n/e)^n), for n > 0: the table at the
    // halves up to 15, the series from 15, and between, the series at
    // n + m >= 15 plus the m differences δ(j) − δ(j + 1) =
    // (j + 1/2) ln(1 + 1/j) − 1, which is t²/3 + t⁴/5 + … with
    // t = 1/(2j + 1) from j = 1/2 (no difference of numbers next to 1).
    _gpu_ir_stirlerr: `float _gpu_ir_stirlerr(float n) {
  float sum = 0.0;
  float j = n;
  if (n <= 15.0) {
    float twice = n + n;
    if (twice == floor(twice)) {
      const float t[31] = float[31](0.0, 0.15342640972002734529, 0.08106146679532725822, 0.054814121051917653896, 0.041340695955409294094, 0.033162873519936287485, 0.027677925684998339149, 0.023746163656297495971, 0.020790672103765093112, 0.018488450532673185231, 0.016644691189821192163, 0.015134973221917378874, 0.013876128823070747999, 0.012810465242920226924, 0.011896709945891770095, 0.011104559758206917327, 0.010411265261972096497, 0.0097994161261588032984, 0.0092554621827127329177, 0.008768700134139385463, 0.0083305634333628712565, 0.0079341145643140205472, 0.007573675487951840795, 0.0072445543013203831795, 0.0069428401072095298657, 0.0066652470327076824424, 0.0064089941880042070684, 0.0061717122630394576475, 0.0059513701127588477356, 0.005746216513010115682, 0.005554733551962801371);
      return t[int(twice)];
    }
    for (int i = 0; i < 16; i++) {
      if (j >= 15.0) break;
      if (j < 0.5) {
        sum += (j + 0.5) * log(1.0 + 1.0 / j) - 1.0;
      } else {
        float t2 = 1.0 / ((2.0 * j + 1.0) * (2.0 * j + 1.0));
        float p = t2;
        float d = 0.0;
        for (int k = 0; k < 16; k++) {
          float term = p / float(2 * k + 3);
          if (term <= d * 1e-9) break;
          d += term;
          p *= t2;
        }
        sum += d;
      }
      j += 1.0;
    }
  }
  float j2 = 1.0 / (j * j);
  return sum + (1.0 / 12.0 - j2 * (1.0 / 360.0 - j2 * (1.0 / 1260.0 - j2 / 1680.0))) / j;
}`,
    // D(x, m) = x ln(x/m) + m − x for x > 0 and m > 0: next to x = m, where
    // the three terms cancel, the series in v = (x − m)/(x + m); elsewhere
    // the closed form, with ln x − ln m where x/m is not a normal float.
    _gpu_ir_bd0: `float _gpu_ir_bd0(float x, float m) {
  float d = x - m;
  float a = x + m;
  if (!isinf(a) && abs(d) < 0.1 * a) {
    float v = d / a;
    float s = d * v;
    float e = 2.0 * x * v;
    v *= v;
    for (int j = 1; j < 16; j++) {
      e *= v;
      float next = s + e / float(2 * j + 1);
      if (next == s) break;
      s = next;
    }
    return s;
  }
  float r = x / m;
  if (r >= 1.1754944e-38 && !isinf(r)) return x * log(r) - d;
  return x * (log(x) - log(m)) - d;
}`,
    // c e^e for c > 0, with no overflow or underflow of e^e where the
    // product is a float.
    _gpu_ir_scaledexp: `float _gpu_ir_scaledexp(float e, float c) {
  return e > -87.0 && e < 88.0 ? c * exp(e) : exp(e + log(c));
}`,
    // c λ^x e^(−λ) / Γ(x + 1), the Poisson term at a real x >= 0 (R's
    // \`dpois_raw\`), for λ > 0 and c > 0. No test of the operands.
    _gpu_ir_dpois: `float _gpu_ir_dpois(float x, float lambda, float c) {
  if (x / lambda < 1.1754944e-38) return _gpu_ir_scaledexp(-lambda, c);
  float e = -_gpu_ir_stirlerr(x) - _gpu_ir_bd0(x, lambda);
  float s = 2.5066283 * sqrt(x);
  float f = c / s;
  return f > 1e-37 && f < 1e37 ? _gpu_ir_scaledexp(e, f) : exp(e + log(c) - log(s));
}`,
    // c C(x + y, x) p^x q^y, the binomial term for reals x >= 0, y >= 0,
    // p + q = 1 and c > 0 (R's \`dbinom_raw\`). The caller gives y and q,
    // which it knows more exactly than n − x and 1 − p. No test of the
    // operands.
    _gpu_ir_dbinom: `float _gpu_ir_dbinom(float x, float y, float p, float q, float c) {
  if (p == 0.0) return x == 0.0 ? c : 0.0;
  if (q == 0.0) return y == 0.0 ? c : 0.0;
  float n = x + y;
  if (x == 0.0) {
    if (n == 0.0) return c;
    return _gpu_ir_scaledexp(p < 0.1 ? -_gpu_ir_bd0(n, n * q) - n * p : n * log(q), c);
  }
  if (y == 0.0) return _gpu_ir_scaledexp(q < 0.1 ? -_gpu_ir_bd0(n, n * p) - n * q : n * log(p), c);
  if (x < 0.0 || y < 0.0) return 0.0;
  float e = _gpu_ir_stirlerr(n) - _gpu_ir_stirlerr(x) - _gpu_ir_stirlerr(y) - _gpu_ir_bd0(x, n * p) - _gpu_ir_bd0(y, n * q);
  // ln(2π x y/n)
  float scale = 1.8378771 + log(x) + log(y / n);
  return _gpu_ir_scaledexp(e - 0.5 * scale, c);
}`,
    // The mass of a Poisson distribution: 0 off the nonnegative integers,
    // NaN for a NaN operand or a mean that is not positive and finite.
    _gpu_ir_poissonmass: `float _gpu_ir_poissonmass(float k, float lambda) {
  if (!(lambda > 0.0) || isinf(lambda) || isnan(k)) return ${NAN};
  if (k < 0.0 || k != floor(k) || isinf(k)) return 0.0;
  return _gpu_ir_dpois(k, lambda, 1.0);
}`,
    // The mass of a binomial distribution of n trials: 0 off the integers
    // of 0..n, NaN for a NaN operand, an n that is not a nonnegative
    // integer or a p outside [0, 1].
    _gpu_ir_binomialmass: `float _gpu_ir_binomialmass(float k, float n, float p) {
  if (!(n >= 0.0) || isinf(n) || n != floor(n) || !(p >= 0.0 && p <= 1.0) || isnan(k)) return ${NAN};
  if (k < 0.0 || k > n || k != floor(k)) return 0.0;
  return _gpu_ir_dbinom(k, n - k, p, 1.0 - p, 1.0);
}`,
    // The mass of a negative binomial distribution (the failures before
    // the n-th success): n/(n + k) C(n + k, n) p^n (1 − p)^k; 0 off the
    // nonnegative integers, NaN for a NaN operand, an n that is not
    // positive and finite or a p outside (0, 1].
    _gpu_ir_nbinomialmass: `float _gpu_ir_nbinomialmass(float k, float n, float p) {
  if (!(n > 0.0) || isinf(n) || !(p > 0.0 && p <= 1.0) || isnan(k)) return ${NAN};
  if (k < 0.0 || k != floor(k) || isinf(k)) return 0.0;
  return _gpu_ir_dbinom(n, k, p, 1.0 - p, n / (n + k));
}`,
    // The density of a gamma distribution of shape a and scale t: 0 for
    // x <= 0, NaN for a NaN operand, a parameter that is not positive and
    // finite, or an x/t below the normal floats (where the density is not
    // the constant 1/t of the shape 1).
    _gpu_ir_gammadensity: `float _gpu_ir_gammadensity(float x, float a, float t) {
  if (!(a > 0.0) || isinf(a) || !(t > 0.0) || isinf(t) || isnan(x)) return ${NAN};
  if (x <= 0.0 || isinf(x)) return 0.0;
  float rate = x / t;
  if (rate < 1.1754944e-38) return a == 1.0 ? 1.0 / t : ${NAN};
  if (a < 1.0) return _gpu_ir_dpois(a, rate, a / x);
  return _gpu_ir_dpois(a - 1.0, rate, 1.0 / t);
}`,
    // The density of a beta distribution: 0 outside 0 < x < 1, NaN for a
    // NaN operand or a shape that is not positive and finite.
    _gpu_ir_betadensity: `float _gpu_ir_betadensity(float x, float a, float b) {
  if (!(a > 0.0) || isinf(a) || !(b > 0.0) || isinf(b) || isnan(x)) return ${NAN};
  if (x <= 0.0 || x >= 1.0) return 0.0;
  float y = 1.0 - x;
  if (a < 1.0 && b < 1.0) return _gpu_ir_dbinom(a, b, x, y, a * b / ((a + b) * x * y));
  if (a < 1.0) return _gpu_ir_dbinom(a, b - 1.0, x, y, a / x);
  if (b < 1.0) return _gpu_ir_dbinom(a - 1.0, b, x, y, b / y);
  return _gpu_ir_dbinom(a - 1.0, b - 1.0, x, y, a + b - 1.0);
}`,
    // The density of an F distribution: 0 for x <= 0, NaN for a NaN
    // operand or a parameter that is not positive and finite. p =
    // d1 x/(d2 + d1 x) and q = 1 − p, each from its own quotient.
    _gpu_ir_fratiodensity: `float _gpu_ir_fratiodensity(float x, float d1, float d2) {
  if (!(d1 > 0.0) || isinf(d1) || !(d2 > 0.0) || isinf(d2) || isnan(x)) return ${NAN};
  if (x <= 0.0 || isinf(x)) return 0.0;
  float f = 1.0 / (d2 + x * d1);
  float q = d2 * f;
  float p = x * d1 * f;
  if (d1 >= 2.0) return _gpu_ir_dbinom(0.5 * d1 - 1.0, 0.5 * d2, p, q, 0.5 * d1 * q);
  return _gpu_ir_dbinom(0.5 * d1, 0.5 * d2, p, q, d1 * d1 * q / (2.0 * p * (d1 + d2)));
}`,
    // erfc(y) for y >= 0, to a relative error of about 1.2e-7 (the
    // Chebyshev fit `erfcc` of Numerical Recipes); e^{-y²} is the product
    // of e^{-h²}, h = y rounded down to 1/16 (h² exact), and e^{-(y-h)(y+h)},
    // so the rounding of y² is not lost; 0 from y = 10 (below the smallest
    // float).
    _gpu_ir_erfc_pos: `float _gpu_ir_erfc_pos(float y) {
  if (y >= 10.0) return 0.0;
  float t = 1.0 / (1.0 + 0.5 * y);
  float p = -1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))));
  float h = floor(y * 16.0) / 16.0;
  return t * exp(-h * h) * exp(p - (y - h) * (y + h));
}`,
    // erf(x): its Taylor polynomial below 0.5, 1 - erfc(|x|) above, odd.
    _gpu_ir_erf: `float _gpu_ir_erf(float x) {
  float y = abs(x);
  if (y < 0.5) {
    float s = x * x;
    return 1.1283791670955126 * x * (1.0 - s * (1.0 / 3.0 - s * (0.1 - s * (1.0 / 42.0 - s * (1.0 / 216.0 - s / 1320.0)))));
  }
  float r = 1.0 - _gpu_ir_erfc_pos(y);
  return x < 0.0 ? -r : r;
}`,
    _gpu_ir_erfc: `float _gpu_ir_erfc(float x) {
  if (abs(x) < 0.5) return 1.0 - _gpu_ir_erf(x);
  return x > 0.0 ? _gpu_ir_erfc_pos(x) : 2.0 - _gpu_ir_erfc_pos(-x);
}`,
    // ζ(s) of a real s: +∞ at the pole s = 1, 0 at a negative even integer;
    // for s >= 1/2 the Euler-Maclaurin sum with N = 10 and six Bernoulli
    // terms; below, the reflection 2 (2π)^(s-1) sin(πs/2) Γ(1 - s) ζ(1 - s).
    _gpu_ir_zeta: `float _gpu_ir_zeta(float s) {
  if (s == 1.0) return uintBitsToFloat(0x7f800000u);
  if (s == 0.0) return -0.5;
  if (s < 0.0 && mod(s, 2.0) == 0.0) return 0.0;
  float t = s < 0.5 ? 1.0 - s : s;
  float sum = 0.0;
  for (int k = 1; k < 10; k++) sum += pow(float(k), -t);
  float nt = pow(10.0, -t);
  // t - 1 exactly: 1 - s rounds next to s = 0, where the pole term is
  // about 1/s (ζ(-1e-6) was -0.5243).
  sum += 10.0 * nt / (s < 0.5 ? -s : t - 1.0) + 0.5 * nt;
  float b[6] = float[6](1.0 / 12.0, -1.0 / 720.0, 1.0 / 30240.0, -1.0 / 1209600.0, 1.0 / 47900160.0, -691.0 / 1307674368000.0);
  float c = t * nt * 0.1;
  for (int k = 0; k < 6; k++) {
    sum += b[k] * c;
    float m = t + float(2 * k);
    c *= (m + 1.0) * (m + 2.0) * 0.01;
  }
  if (s >= 0.5) return sum;
  float sn = _gpu_ir_sincospi(0.5 * s).x;
  // (2π)^(s-1) Γ(1 - s), in log form where Γ(1 - s) overflows.
  float m = t > 34.0 ? exp(_gpu_ir_gammaln(t) + (s - 1.0) * 1.8378771) : pow(6.2831853, s - 1.0) * _gpu_ir_gamma(t);
  return 2.0 * sn * m * sum;
}`,
    // arcoth x = artanh(1/x) for |x| > 1, ±∞ at ±1, NaN between: the odd
    // series of artanh below 0.1 (the builtin is a quotient of logarithms
    // that loses the digits of a small operand), the logarithm above.
    _gpu_ir_acoth: `float _gpu_ir_acoth(float x) {
  float a = abs(x);
  if (!(a >= 1.0)) return ${NAN};
  float r;
  if (a == 1.0) r = uintBitsToFloat(0x7f800000u);
  else {
    float u = 1.0 / a;
    if (u < 0.1) {
      float u2 = u * u;
      r = u * (1.0 + u2 * (1.0 / 3.0 + u2 * (0.2 + u2 * (1.0 / 7.0 + u2 * (1.0 / 9.0 + u2 * (1.0 / 11.0 + u2 / 13.0))))));
    } else r = 0.5 * log((a + 1.0) / (a - 1.0));
  }
  return x < 0.0 ? -r : r;
}`,
    // arsech x = log1p(√((1 - x)(1 + x))) - ln x for 0 < x <= 1, +∞ at 0,
    // NaN outside.
    _gpu_ir_asech: `float _gpu_ir_asech(float x) {
  if (!(x >= 0.0 && x <= 1.0)) return ${NAN};
  if (x == 0.0) return uintBitsToFloat(0x7f800000u);
  return _gpu_ir_log1p(sqrt((1.0 - x) * (1.0 + x))) - log(x);
}`,
    // arcsch x = arsinh(1/x), odd, +∞ at 0: log1p(v) with
    // v = u + u²/(1 + √(1 + u²)), u = 1/|x|; ln 2 - ln|x| below 1e-10.
    _gpu_ir_acsch: `float _gpu_ir_acsch(float x) {
  if (x == 0.0) return uintBitsToFloat(0x7f800000u);
  float a = abs(x);
  float r;
  if (a < 1e-10) r = 0.69314718 - log(a);
  else {
    float u = 1.0 / a;
    r = _gpu_ir_log1p(u + u * u / (1.0 + sqrt(1.0 + u * u)));
  }
  return x < 0.0 ? -r : r;
}`,
    // H(x): 0 below 0, 1/2 at 0, 1 above; a NaN is returned as it is, tested
    // by its bits (a compiler may remove `isnan(x)` or `x != x`; ANGLE
    // Metal gave 0.5 for `0.5 + 0.0 * x` of a NaN, CE-520).
    _gpu_ir_heaviside: `float _gpu_ir_heaviside(float x) {
  if ((floatBitsToUint(x) & 0x7FFFFFFFu) > 0x7F800000u) return x;
  if (x < 0.0) return 0.0;
  if (x > 0.0) return 1.0;
  return 0.5;
}`,
    // The remainder of a / b with the quotient rounded to the nearest
    // integer, a tie toward +∞ (the interpreter's `Remainder`), from the
    // remainder of the truncated quotient r: |r| - |b| where 2|r| > |b|,
    // and at a tie where r / b > 0. On `int`s (`%` of a negative operand is
    // undefined in GLSL ES 3.00), exact within 2^24; NaN for b = 0.
    _gpu_ir_iremainder: `float _gpu_ir_iremainder(float a, float b) {
  if (b == 0.0) return ${NAN};
  int ia = int(a), ib = abs(int(b));
  int r = abs(ia) % ib;
  if (ia < 0) r = -r;
  int h = 2 * abs(r);
  if (h > ib || (h == ib && (r > 0) == (b > 0.0))) r -= r > 0 ? ib : -ib;
  return float(r);
}`,
    // The same of reals, the truncated remainder from `_gpu_ir_fmod`.
    _gpu_ir_remainder: `float _gpu_ir_remainder(float a, float b) {
  if (b == 0.0) return ${NAN};
  float ib = abs(b);
  float r = _gpu_ir_fmod(abs(a), ib);
  if (a < 0.0) r = -r;
  float h = 2.0 * abs(r);
  if (h > ib || (h == ib && (r > 0.0) == (b > 0.0))) r -= r > 0.0 ? ib : -ib;
  return r;
}`,
    // smoothstep(e0, e1, x) of the interpreter: t²(3 - 2t), t the clamped
    // (x - e0)/(e1 - e0); the step at x = e0 when e0 = e1; NaN for a NaN
    // operand (tested by its bits: the builtin gives 0 on Apple GPUs, CE-520).
    _gpu_ir_smoothstep: `float _gpu_ir_smoothstep(float e0, float e1, float x) {
  if ((floatBitsToUint(e0) & 0x7FFFFFFFu) > 0x7F800000u || (floatBitsToUint(e1) & 0x7FFFFFFFu) > 0x7F800000u || (floatBitsToUint(x) & 0x7FFFFFFFu) > 0x7F800000u) return ${NAN};
  if (e0 == e1) return x < e0 ? 0.0 : 1.0;
  float t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}`,
    // erf⁻¹(x) for |x| < 1 (Giles, "Approximating the erfinv function",
    // the single-precision fit); ±∞ at ±1, NaN outside.
    _gpu_ir_erfinv: `float _gpu_ir_erfinv(float x) {
  if (abs(x) == 1.0) return x * uintBitsToFloat(0x7f800000u);
  if (!(abs(x) < 1.0)) return ${NAN};
  float w = -log((1.0 - x) * (1.0 + x));
  float p;
  if (w < 5.0) {
    w = w - 2.5;
    p = 2.81022636e-08;
    p = 3.43273939e-07 + p * w;
    p = -3.5233877e-06 + p * w;
    p = -4.39150654e-06 + p * w;
    p = 0.00021858087 + p * w;
    p = -0.00125372503 + p * w;
    p = -0.00417768164 + p * w;
    p = 0.246640727 + p * w;
    p = 1.50140941 + p * w;
  } else {
    w = sqrt(w) - 3.0;
    p = -0.000200214257;
    p = 0.000100950558 + p * w;
    p = 0.00134934322 + p * w;
    p = -0.00367342844 + p * w;
    p = 0.00573950773 + p * w;
    p = -0.0076224613 + p * w;
    p = 0.00943887047 + p * w;
    p = 1.00167406 + p * w;
    p = 2.83297682 + p * w;
  }
  return p * x;
}`,
    // W₀(x), the principal branch of the Lambert W function: NaN below
    // -1/e, +∞ at +∞. Next to -1/e (d = x + 1/e < 0.01) the series about
    // the branch point to p⁹, p = √(2e·d); above e, Newton's iteration on
    // w + ln w = ln x, as w·e^w would overflow; between, Halley's iteration
    // on w·e^w = x from Winitzki's estimate (from the series to p³ below
    // -0.25). Each converges in at most 4 passes. The float of 1/e,
    // 0.36787945, is above 1/e: x is in the domain when x > -0.36787945.
    // In d, 1/e is that float less 9.15e-9, and 9.15e-9 is written
    // -x·2.4871612e-8, its value next to -1/e: a renderer adds two
    // constants into one float (SwiftShader), and that float is again
    // 0.36787945.
    _gpu_ir_lambertw: `float _gpu_ir_lambertw(float x) {
  if (!(x > -0.36787945)) return ${NAN};
  if (x >= uintBitsToFloat(0x7f800000u)) return x;
  float d = (x + 0.36787945) + x * 2.4871612e-8;
  if (x == 0.0) return 0.0;
  if (d < 0.01) {
    float p = sqrt(5.4365637 * d);
    return -1.0 + p * (1.0 + p * (-0.33333333 + p * (0.15277778 + p * (-0.07962963 + p * (0.044502314 + p * (-0.025984716 + p * (0.015635632 + p * (-0.0096168919 + p * 0.0060145431))))))));
  }
  float w;
  if (x > 2.7182818) {
    float l = log(x);
    float ll = log(l);
    w = x < 100.0 ? l - ll : l - ll + ll / l;
    for (int i = 0; i < 8; i++) {
      float next = w / (1.0 + w) * (1.0 + l - log(w));
      bool done = abs(next - w) <= 1e-7 * w;
      w = next;
      if (done) break;
    }
    return w;
  }
  if (x < -0.25) {
    float p = sqrt(5.4365637 * d);
    w = -1.0 + p * (1.0 + p * (-0.33333333 + p * 0.15277778));
  } else {
    float l = log(1.0 + x);
    w = l * (1.0 - log(1.0 + l) / (2.0 + l));
  }
  for (int i = 0; i < 8; i++) {
    float ew = exp(w);
    float f = w * ew - x;
    float delta = f / (ew * (w + 1.0) - f * (w + 2.0) / (2.0 * (w + 1.0)));
    w -= delta;
    if (abs(delta) <= 1e-7 * abs(w)) break;
  }
  return w;
}`,
    // B(a, b) = Γ(a) Γ(b) / Γ(a + b); in log form for a, b > 0 with
    // a + b > 30 (an error of about 2e-7 per unit of |ln B| there); for
    // integers -n <= 0 < m, the finite value of the cancelling poles
    // (-1/n) Π k/(k - n) when n >= m, a pole (NaN, as the runtime) when
    // n < m.
    _gpu_ir_beta: `float _gpu_ir_beta(float a, float b) {
  if (a == floor(a) && b == floor(b) && (a <= 0.0) != (b <= 0.0)) {
    float n = -min(a, b), m = max(a, b);
    if (n < m) return ${NAN};
    if (m <= 100.0) {
      float r = -1.0 / n;
      for (int k = 1; k < 100; k++) {
        if (float(k) >= m) break;
        r *= float(k) / (float(k) - n);
      }
      return r;
    }
  }
  if (a > 0.0 && b > 0.0 && a + b > 30.0)
    return exp(_gpu_ir_gammaln(a) + _gpu_ir_gammaln(b) - _gpu_ir_gammaln(a + b));
  return _gpu_ir_gamma(a) * _gpu_ir_gamma(b) / _gpu_ir_gamma(a + b);
}`,
    // ψ(x) and ψ₁(x) of a real x (the deleted GPU target's
    // helpers, measured there against the double kernels): +∞ at a pole (a
    // non-positive integer), NaN at -∞. ψ: the reflection for x < 0, the
    // recurrence up to 6, the asymptotic series to B₈; ψ₁ the same way.
    _gpu_ir_digamma: `float _gpu_ir_digamma(float x) {
  const float PI = 3.14159265358979;
  if (x <= 0.0 && x == floor(x))
    return x >= -3.4028234663852886e38 ? uintBitsToFloat(0x7f800000u) : ${NAN};
  float result = 0.0;
  float z = x;
  if (x < 0.0) {
    float r = x - floor(x + 0.5);
    vec2 sc = _gpu_ir_sincospi(x);
    result = -PI * sc.y / sc.x;
    z = 1.0 - x;
  }
  for (int k = 0; k < 6; k++) {
    if (z >= 6.0) break;
    result -= 1.0 / z;
    z += 1.0;
  }
  float z2 = 1.0 / (z * z);
  return result + (log(z) - 0.5 / z -
    z2 * (1.0 / 12.0 - z2 * (1.0 / 120.0 - z2 * (1.0 / 252.0 - z2 / 240.0))));
}`,
    _gpu_ir_trigamma: `float _gpu_ir_trigamma(float x) {
  const float PI = 3.14159265358979;
  if (x <= 0.0 && x == floor(x))
    return x >= -3.4028234663852886e38 ? uintBitsToFloat(0x7f800000u) : ${NAN};
  float result = 0.0;
  float sgn = 1.0;
  float z = x;
  if (x < 0.0) {
    float sr = _gpu_ir_sincospi(x).x;
    result = PI * PI / (sr * sr);
    sgn = -1.0;
    z = 1.0 - x;
  }
  float t = 0.0;
  for (int k = 0; k < 6; k++) {
    if (z >= 6.0) break;
    t += 1.0 / (z * z);
    z += 1.0;
  }
  float z2 = 1.0 / (z * z);
  t += 1.0 / z + 0.5 * z2 +
    z2 / z * (1.0 / 6.0 - z2 * (1.0 / 30.0 - z2 * (1.0 / 42.0 - z2 / 30.0)));
  return result + sgn * t;
}`,
    // J_n(x) of an integer order: the power series only for x² < 4(n + 1),
    // where its terms do not cancel in single precision; Hankel's
    // asymptotic expansion for x > 25 + n²/2, or where the recurrence would
    // need more than 400 steps; Miller's backward recurrence between
    // (normalized by J₀ + 2 Σ J₂ₖ = 1, rescaled to stay in range);
    // J₋ₙ = (-1)ⁿ Jₙ and Jₙ(-x) = (-1)ⁿ Jₙ(x). The deleted GPU target took
    // the series up to x < 5 + n, which is wrong by up to 175% near there
    // in single precision (J₂₅(29.9)).
    _gpu_ir_besselj: `float _gpu_ir_besselj(float order, float x) {
  int n = int(order);
  if (x == 0.0) return n == 0 ? 1.0 : 0.0;
  float sgn = 1.0;
  if (n < 0) {
    n = -n;
    if (n % 2 != 0) sgn = -1.0;
  }
  if (x < 0.0) {
    x = -x;
    if (n % 2 != 0) sgn = -sgn;
  }
  int M = max(n + 20, int(ceil(x)) + 30);
  if (M % 2 != 0) M += 1;
  if (x > 25.0 + float(n * n) / 2.0 || M > 400) {
    float mu = 4.0 * float(n) * float(n);
    float P = 1.0, Q = 0.0, ak = 1.0, kf = 1.0;
    for (int k = 1; k <= 12; k++) {
      float c = float(2 * k - 1);
      ak *= mu - c * c;
      kf *= float(k);
      float contrib = ak / (kf * pow(8.0 * x, float(k)));
      if (k % 2 == 1) {
        if (((k - 1) / 2) % 2 == 0) Q += contrib;
        else Q -= contrib;
      } else {
        if ((k / 2) % 2 == 1) P -= contrib;
        else P += contrib;
      }
      if (abs(contrib) < 1e-7) break;
    }
    vec2 sc = _gpu_ir_sincospi(x * 0.31830988618379067 - (float(n) / 2.0 + 0.25));
    return sgn * sqrt(2.0 / (3.14159265358979 * x)) * (P * sc.y - Q * sc.x);
  }
  if (x * x < 4.0 * float(n + 1)) {
    float negQ = -(x * x) / 4.0;
    float term = 1.0;
    for (int i = 1; i <= n; i++) term *= (x / 2.0) / float(i);
    float s = term;
    for (int k = 1; k <= 60; k++) {
      term *= negQ / (float(k) * float(n + k));
      s += term;
      if (abs(term) < abs(s) * 1e-7) break;
    }
    return sgn * s;
  }
  float jp1 = 0.0;
  float jk = 1.0;
  float jn = M == n ? 1.0 : 0.0;
  float norm = 2.0;
  for (int i = 0; i < 400; i++) {
    int k = M - i;
    if (k < 1) break;
    float jm1 = (2.0 * float(k) / x) * jk - jp1;
    jp1 = jk;
    jk = jm1;
    if (k - 1 == n) jn = jk;
    if (k - 1 == 0) norm += jk;
    else if ((k - 1) % 2 == 0) norm += 2.0 * jk;
    if (abs(jk) > 1e15) {
      jk *= 1e-15; jp1 *= 1e-15; jn *= 1e-15; norm *= 1e-15;
    }
  }
  return sgn * jn / norm;
}`,
    // The orthogonal polynomial of the integer degree `order` at x, by the
    // three-term recurrences of `numerics/orthogonal-polynomials.ts`, as
    // the interpreter computes it. `kind`: 0 ChebyshevT, 1 ChebyshevU,
    // 2 LegendreP, 3 HermiteH, 4 LaguerreL. A negative degree of a
    // Chebyshev or Legendre polynomial maps to a nonnegative one; of a
    // Hermite or Laguerre polynomial, and a degree past
    // `MAX_NUMERIC_DEGREE`, it is NaN.
    _gpu_ir_orthopoly: `float _gpu_ir_orthopoly(int kind, float order, float x) {
  // A float outside the range of an int has no defined conversion, and a
  // degree that is not an integer has no value.
  if (abs(order) > ${MAX_NUMERIC_DEGREE + 2}.0 || order != floor(order)) return ${NAN};
  int n = int(order);
  float sgn = 1.0;
  if (n < 0) {
    if (kind == 0) n = -n;
    else if (kind == 1) {
      if (n == -1) return 0.0;
      n = -n - 2;
      sgn = -1.0;
    } else if (kind == 2) n = -n - 1;
    else return ${NAN};
  }
  if (n > ${MAX_NUMERIC_DEGREE}) return ${NAN};
  float p0 = 1.0;
  if (n == 0) return sgn;
  float p1 = kind == 1 || kind == 3 ? 2.0 * x : kind == 4 ? 1.0 - x : x;
  for (int k = 1; k < n; k++) {
    float fk = float(k);
    float p2;
    if (kind <= 1) p2 = 2.0 * x * p1 - p0;
    else if (kind == 2) p2 = ((2.0 * fk + 1.0) * x * p1 - fk * p0) / (fk + 1.0);
    else if (kind == 3) p2 = 2.0 * x * p1 - 2.0 * fk * p0;
    else p2 = ((2.0 * fk + 1.0 - x) * p1 - fk * p0) / (fk + 1.0);
    p0 = p1;
    p1 = p2;
  }
  return sgn * p1;
}`,
    // The associated Legendre function Pₙᵐ(x) of an integer degree and
    // order, as `associatedLegendre()` of `numerics/associated-legendre.ts`
    // computes it: the recurrence in the degree from Pₘᵐ. NaN for an order
    // below -n (of the normalized degree n), for an odd order at |x| > 1
    // (the value is imaginary), for a degree past `MAX_NUMERIC_DEGREE` and
    // for a value past the floats.
    _gpu_ir_alegendre: `float _gpu_ir_alegendre(float n, float m, float x) {
  // A degree or an order that is not an integer has no value, and a float
  // outside the range of an int has no defined conversion.
  if (n != floor(n) || m != floor(m)) return ${NAN};
  float d = n < 0.0 ? -n - 1.0 : n;
  if (m > d) return 0.0;
  if (m < -d || d > ${MAX_NUMERIC_DEGREE}.0) return ${NAN};
  int l = int(d);
  int mm = int(m);
  int k = abs(mm);
  // The value is p1 · 2^(60e), p1 rescaled when it leaves [2^-60, 2^60]: a
  // start past the floats does not become 0 or inf before the recurrence
  // brings the value back.
  const float B = 1152921504606846976.0;
  const float S = 8.673617379884035e-19;
  int e = 0;
  float w = (1.0 - x) * (1.0 + x);
  float p1 = 1.0;
  if (w >= 0.0) {
    float s = sqrt(w);
    for (int i = 1; i <= k; i++) {
      p1 *= -float(2 * i - 1) * s;
      if (abs(p1) > B) { p1 *= S; e++; } else if (p1 != 0.0 && abs(p1) < S) { p1 *= B; e--; }
    }
  } else {
    if (k % 2 == 1) return ${NAN};
    for (int i = 1; 2 * i <= k; i++) {
      p1 *= float(4 * i - 3) * float(4 * i - 1) * w;
      if (abs(p1) > B) { p1 *= S; e++; } else if (p1 != 0.0 && abs(p1) < S) { p1 *= B; e--; }
    }
  }
  if (l > k) {
    float p0 = p1;
    p1 = float(2 * k + 1) * x * p0;
    for (int j = k + 1; j < l; j++) {
      float p2 = (float(2 * j + 1) * x * p1 - float(j + k) * p0) / float(j - k + 1);
      p0 = p1;
      p1 = p2;
      if (abs(p1) > B) { p0 *= S; p1 *= S; e++; }
      else if (p1 != 0.0 && abs(p1) < S && abs(p0) < S) { p0 *= B; p1 *= B; e--; }
    }
  }
  if (mm < 0) {
    if (k % 2 == 1) p1 = -p1;
    for (int j = l - k + 1; j <= l + k; j++) {
      p1 /= float(j);
      if (p1 != 0.0 && abs(p1) < S) { p1 *= B; e--; }
    }
  }
  while (e > 0 && !isinf(p1)) { p1 *= B; e--; }
  while (e < 0 && p1 != 0.0) { p1 *= S; e++; }
  return isinf(p1) ? ${NAN} : p1;
}`,
    // The spherical harmonic Yₗᵐ(θ, φ) as (re, im), as `sphericalHarmonic()`
    // of `numerics/associated-legendre.ts` computes it: the normalized
    // recurrence in the degree, which does not overflow. 0 for |m| > l; NaN
    // for a negative or non-integer degree, a non-integer order and a
    // degree past `MAX_NUMERIC_DEGREE`.
    _gpu_ir_sphharm: `vec2 _gpu_ir_sphharm(float l, float m, float theta, float phi) {
  // A float outside the range of an int has no defined conversion.
  if (l < 0.0 || l != floor(l) || m != floor(m)) return vec2(${NAN});
  if (abs(m) > l) return vec2(0.0);
  if (l > ${MAX_NUMERIC_DEGREE}.0) return vec2(${NAN});
  int n = int(l);
  int mm = int(m);
  int k = abs(mm);
  vec2 sc = _gpu_ir_sincospi(theta * 0.3183098861837907);
  float fk = float(k);
  // Yₖᵏ(θ, 0) = (-1)ᵏ √((2k+1)/(4π) Πᵢ (2i-1)/(2i)) sinᵏθ, as y · 2^(-60 ex):
  // y is rescaled when sinᵏθ leaves the floats, and back as the recurrence
  // grows.
  const float B = 1152921504606846976.0;
  const float S = 8.673617379884035e-19;
  int ex = 0;
  float y = 0.07957747154594767;
  for (int i = 1; i <= k; i++) y *= float(2 * i - 1) / float(2 * i);
  y = sqrt((2.0 * fk + 1.0) * y);
  for (int i = 1; i <= k; i++) {
    y *= -sc.x;
    if (y != 0.0 && abs(y) < S) { y *= B; ex++; }
  }
  if (n > k) {
    float y0 = y;
    y = sqrt(2.0 * fk + 3.0) * sc.y * y0;
    for (int j = k + 2; j <= n; j++) {
      float fj = float(j);
      float a = sqrt((4.0 * fj * fj - 1.0) / (fj * fj - fk * fk));
      float b = sqrt(((fj - 1.0) * (fj - 1.0) - fk * fk) / (4.0 * (fj - 1.0) * (fj - 1.0) - 1.0));
      float y2 = a * (sc.y * y - b * y0);
      y0 = y;
      y = y2;
      if (ex > 0 && abs(y) > B) { y0 *= S; y *= S; ex--; }
    }
  }
  while (ex > 0 && y != 0.0) { y *= S; ex--; }
  if (mm < 0 && k % 2 == 1) y = -y;
  vec2 e = _gpu_ir_sincospi(m * phi * 0.3183098861837907);
  return y * vec2(e.y, e.x);
}`,
    // hav x = sin²(x/2).
    _gpu_ir_hav: `float _gpu_ir_hav(float x) {
  float s = _gpu_ir_sincospi(x * 0.15915494309189535).x;
  return s * s;
}`,
    // (sin πu, cos πu) of a finite u: the Taylor polynomials at the exact
    // distance f of u to the nearest integer k (|πf| <= π/2, an error below
    // 1e-9), the signs of k's parity. The builtins of a renderer are exact
    // to an absolute 1e-4 only (SwiftShader: \`sin(1.25)\`), and the product
    // π·x loses the fraction of a large x.
    _gpu_ir_sincospi: `vec2 _gpu_ir_sincospi(float u) {
  float k = floor(u + 0.5);
  float t = 3.14159265358979 * (u - k);
  float t2 = t * t;
  float s = t * (1.0 - t2 / 6.0 * (1.0 - t2 / 20.0 * (1.0 - t2 / 42.0 * (1.0 - t2 / 72.0 * (1.0 - t2 / 110.0 * (1.0 - t2 / 156.0))))));
  float c = 1.0 - t2 / 2.0 * (1.0 - t2 / 12.0 * (1.0 - t2 / 30.0 * (1.0 - t2 / 56.0 * (1.0 - t2 / 90.0 * (1.0 - t2 / 132.0 * (1.0 - t2 / 182.0))))));
  return mod(k, 2.0) == 0.0 ? vec2(s, c) : -vec2(s, c);
}`,
    // ln(1 + v) for v >= 0: its series below 0.1 (the builtin \`log\` is
    // exact to an absolute 1e-7 only, so ln of 1 + v loses a small v).
    _gpu_ir_log1p: `float _gpu_ir_log1p(float v) {
  if (v >= 0.1) return log(1.0 + v);
  return v * (1.0 - v * (0.5 - v * (1.0 / 3.0 - v * (0.25 - v * (0.2 - v * (1.0 / 6.0 - v * (1.0 / 7.0 - v * 0.125)))))));
}`,
    // arccos y = atan(√((1 - y)(1 + y)), y) for |y| <= 1.
    _gpu_ir_acos: `float _gpu_ir_acos(float y) {
  return atan(sqrt((1.0 - y) * (1.0 + y)), y);
}`,
    // The Fresnel integrals: the rational approximations of the kernels
    // `fresnelC` and `fresnelS` (Cephes). GLSL has no conversion between
    // array sizes, so every table is a `float[12]`, padded with zeros after
    // its `n` coefficients.
    _gpu_ir_polevl: `float _gpu_ir_polevl(float x, float c[12], int n) {
  float r = c[0];
  for (int i = 1; i < n; i++) r = r * x + c[i];
  return r;
}`,
    // For x >= 1.6: (f·sin z - g·cos z, f·cos z + g·sin z), z = πx²/2 of
    // the asymptotic expansion. The phase is reduced as (π/2)·(x² mod 4),
    // from x = n + r: n² mod 4 on `int`s, 2nr mod 4 (n·r is exact in
    // float) and r²: the float `(π/2)·x²` loses the phase as x grows. Then
    // (π/2)·q + w, q an integer, |w| <= π/4: the sine and cosine of w are
    // their Taylor polynomials (an error below 2e-9), not the builtins,
    // which a renderer can compute to 1e-5 only (SwiftShader).
    _gpu_ir_fresnel_fg: `vec2 _gpu_ir_fresnel_fg(float x) {
  float fn[12] = float[12](4.21543555043677546506e-1, 1.43407919780758885261e-1, 1.15220955073585758835e-2, 3.450179397825740279e-4, 4.63613749287867322088e-6, 3.05568983790257605827e-8, 1.02304514164907233465e-10, 1.72010743268161828879e-13, 1.34283276233062758925e-16, 3.76329711269987889006e-20, 0.0, 0.0);
  float fd[12] = float[12](1.0, 7.51586398353378947175e-1, 1.16888925859191382142e-1, 6.44051526508858611005e-3, 1.55934409164153020873e-4, 1.8462756734893054587e-6, 1.12699224763999035261e-8, 3.60140029589371370404e-11, 5.8875453362157841001e-14, 4.52001434074129701496e-17, 1.25443237090011264384e-20, 0.0);
  float gn[12] = float[12](5.04442073643383265887e-1, 1.97102833525523411709e-1, 1.87648584092575249293e-2, 6.84079380915393090172e-4, 1.15138826111884280931e-5, 9.82852443688422223854e-8, 4.45344415861750144738e-10, 1.08268041139020870318e-12, 1.37555460633261799868e-15, 8.36354435630677421531e-19, 1.86958710162783235106e-22, 0.0);
  float gd[12] = float[12](1.0, 1.47495759925128324529, 3.37748989120019970451e-1, 2.53603741420338795122e-2, 8.14679107184306179049e-4, 1.27545075667729118702e-5, 1.04314589657571990585e-7, 4.60680728146520428211e-10, 1.10273215066240270757e-12, 1.38796531259578871258e-15, 8.39158816283118707363e-19, 1.86958710162783236342e-22);
  float t = 3.14159265 * x * x;
  float u = 1.0 / (t * t);
  float f = 1.0 - u * _gpu_ir_polevl(u, fn, 10) / _gpu_ir_polevl(u, fd, 11);
  float g = _gpu_ir_polevl(u, gn, 11) / (t * _gpu_ir_polevl(u, gd, 12));
  float n = floor(x);
  float r = x - n;
  int k = int(mod(n, 4.0));
  float m = mod(float((k * k) % 4) + 2.0 * mod(n * r, 2.0) + r * r, 4.0);
  float q = floor(m + 0.5);
  float w = 1.57079633 * (m - q);
  float w2 = w * w;
  float s0 = w * (1.0 - w2 / 6.0 * (1.0 - w2 / 20.0 * (1.0 - w2 / 42.0 * (1.0 - w2 / 72.0))));
  float c0 = 1.0 - w2 / 2.0 * (1.0 - w2 / 12.0 * (1.0 - w2 / 30.0 * (1.0 - w2 / 56.0 * (1.0 - w2 / 90.0))));
  int j = int(q) % 4;
  float s = j == 0 ? s0 : j == 1 ? c0 : j == 2 ? -s0 : -c0;
  float c = j == 0 ? c0 : j == 1 ? -s0 : j == 2 ? -c0 : s0;
  return vec2(f * s - g * c, f * c + g * s);
}`,
    // C(x) and S(x), odd; ±1/2 from |x| = 1e7, where the oscillation
    // 1/(πx) is about one ulp of 1/2.
    _gpu_ir_fresnelc: `float _gpu_ir_fresnelc(float x_in) {
  float x = abs(x_in);
  float v;
  if (x < 1.6) {
    float cn[12] = float[12](-4.98843114573573548651e-8, 9.50428062829859605134e-6, -6.45191435683965050962e-4, 1.88843319396703850064e-2, -2.05525900955013891793e-1, 9.99999999999999998822e-1, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
    float cd[12] = float[12](3.99982968972495980367e-12, 9.15439215774657478799e-10, 1.25001862479598821474e-7, 1.22262789024179030997e-5, 8.68029542941784300606e-4, 4.12142090722199792936e-2, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0);
    float t = x * x * x * x;
    v = x * _gpu_ir_polevl(t, cn, 6) / _gpu_ir_polevl(t, cd, 7);
  } else if (x < 1e7) {
    v = 0.5 + _gpu_ir_fresnel_fg(x).x / (3.14159265 * x);
  } else v = 0.5;
  return x_in < 0.0 ? -v : v;
}`,
    _gpu_ir_fresnels: `float _gpu_ir_fresnels(float x_in) {
  float x = abs(x_in);
  float v;
  if (x < 1.6) {
    float sn[12] = float[12](-2.99181919401019853726e3, 7.08840045257738576863e5, -6.29741486205862506537e7, 2.54890880573376359104e9, -4.42979518059697779103e10, 3.18016297876567817986e11, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
    float sd[12] = float[12](1.0, 2.81376268889994315696e2, 4.55847810806532581675e4, 5.1734388877009640073e6, 4.19320245898111231129e8, 2.2441179564534092094e10, 6.07366389490084914091e11, 0.0, 0.0, 0.0, 0.0, 0.0);
    float t = x * x * x * x;
    v = x * x * x * _gpu_ir_polevl(t, sn, 6) / _gpu_ir_polevl(t, sd, 7);
  } else if (x < 1e7) {
    v = 0.5 - _gpu_ir_fresnel_fg(x).y / (3.14159265 * x);
  } else v = 0.5;
  return x_in < 0.0 ? -v : v;
}`,
    // CE-1535: the colour operators of the interpreter
    // (`numerics/color-conversion.ts`, `@arnog/colors`) on an OKLCh colour.
    // The sign-extended sRGB transfer function and its inverse.
    _gpu_ir_srgb_lin: `vec3 _gpu_ir_srgb_lin(vec3 c) {
  vec3 a = abs(c);
  return sign(c) * mix(pow((a + 0.055) / 1.055, vec3(2.4)), a / 12.92, lessThanEqual(a, vec3(0.04045)));
}`,
    _gpu_ir_lin_srgb: `vec3 _gpu_ir_lin_srgb(vec3 l) {
  vec3 a = abs(l);
  return sign(l) * mix(1.055 * pow(a, vec3(1.0 / 2.4)) - 0.055, 12.92 * a, lessThanEqual(a, vec3(0.0031308)));
}`,
    // Extended sRGB to Display-P3 and back, both gamma-encoded (the
    // matrices `LINEAR_SRGB_TO_LINEAR_P3` and `LINEAR_P3_TO_LINEAR_SRGB`).
    _gpu_ir_p3: `vec3 _gpu_ir_p3(vec3 c) {
  return _gpu_ir_lin_srgb(mat3(0.8224619687, 0.03319419885, 0.01708263072, 0.1775380313, 0.9668058011, 0.07239744066, 0.0, 0.0, 0.9105199286) * _gpu_ir_srgb_lin(c));
}`,
    _gpu_ir_p3_srgb: `vec3 _gpu_ir_p3_srgb(vec3 c) {
  return _gpu_ir_lin_srgb(mat3(1.224940176, -0.04205695471, -0.01963755459, -0.2249401763, 1.042056955, -0.07863604555, 0.0, 0.0, 1.0982736) * _gpu_ir_srgb_lin(c));
}`,
    // The CSS Color 4 gamut mapping of `gamutMapOklch`: the gamma-encoded
    // coordinates, each in [0, 1], of the OKLCh colour `c` in sRGB, or in
    // Display-P3 with `p3`. The chroma is searched at constant lightness
    // and hue until the clip of the channels is within ΔE_OK 0.02.
    _gpu_ir_gamut_map: `vec3 _gpu_ir_gamut_map(vec3 c, bool p3) {
  if (any(isnan(c)) || any(isinf(c))) return vec3(${NAN});
  float L = c.x, C = c.y, H = c.z;
  if (L >= 1.0) return vec3(1.0);
  if (L <= 0.0) return vec3(0.0);
  if (C < 0.0) {
    C = -C;
    H += 180.0;
  }
  vec3 s = _gpu_ir_lab_srgb(_gpu_ir_lab(vec3(L, C, H)));
  vec3 g = p3 ? _gpu_ir_p3(s) : s;
  vec3 clipped = clamp(g, 0.0, 1.0);
  if (all(greaterThanEqual(g, vec3(-1e-6))) && all(lessThanEqual(g, vec3(1.000001)))) return clipped;
  if (distance(_gpu_ir_srgb_lab(p3 ? _gpu_ir_p3_srgb(clipped) : clipped), _gpu_ir_lab(vec3(L, C, H))) < 0.02) return clipped;
  float lo = 0.0, hi = C;
  bool inside = true;
  for (int i = 0; i < 64 && hi - lo > 0.0001; i++) {
    float m = (lo + hi) / 2.0;
    s = _gpu_ir_lab_srgb(_gpu_ir_lab(vec3(L, m, H)));
    g = p3 ? _gpu_ir_p3(s) : s;
    if (inside && all(greaterThanEqual(g, vec3(-1e-6))) && all(lessThanEqual(g, vec3(1.000001)))) {
      lo = m;
      continue;
    }
    clipped = clamp(g, 0.0, 1.0);
    float e = distance(_gpu_ir_srgb_lab(p3 ? _gpu_ir_p3_srgb(clipped) : clipped), _gpu_ir_lab(vec3(L, m, H)));
    if (e < 0.02) {
      if (0.02 - e < 0.0001) return clipped;
      inside = false;
      lo = m;
    } else hi = m;
  }
  return clipped;
}`,
    // HSV and HSL of a colour mapped into the sRGB gamut (`rgb255ToHsv`,
    // `rgb255ToHsl`): a colour whose channels differ by at most 1e-6 (the
    // single-float error of a grey through OKLCh) is achromatic, of hue 0.
    _gpu_ir_hsv_of: `vec3 _gpu_ir_hsv_of(vec3 c) {
  vec3 s = _gpu_ir_gamut_map(c, false);
  float mx = max(max(s.x, s.y), s.z), d = mx - min(min(s.x, s.y), s.z);
  if (!(d > 1e-6)) return vec3(0.0, 0.0, mx);
  float h = 60.0 * (mx == s.x ? mod((s.y - s.z) / d, 6.0) : mx == s.y ? (s.z - s.x) / d + 2.0 : (s.x - s.y) / d + 4.0);
  return vec3(h >= 360.0 ? 0.0 : h, mx == 0.0 ? 0.0 : d / mx, mx);
}`,
    _gpu_ir_hsl_of: `vec3 _gpu_ir_hsl_of(vec3 c) {
  vec3 s = _gpu_ir_gamut_map(c, false);
  float mx = max(max(s.x, s.y), s.z), mn = min(min(s.x, s.y), s.z), d = mx - mn, l = (mx + mn) / 2.0;
  if (!(d > 1e-6)) return vec3(0.0, 0.0, l);
  float h = 60.0 * (mx == s.x ? mod((s.y - s.z) / d, 6.0) : mx == s.y ? (s.z - s.x) / d + 2.0 : (s.x - s.y) / d + 4.0);
  return vec3(h >= 360.0 ? 0.0 : h, l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn), l);
}`,
    // `apca` of `@arnog/colors`: the luminance of a colour, of its
    // extended sRGB channels, with the soft clamp near black; the contrast
    // of a background and a foreground luminance.
    _gpu_ir_apca_y: `float _gpu_ir_apca_y(vec3 c) {
  vec3 s = _gpu_ir_lab_srgb(_gpu_ir_lab(c));
  float y = dot(sign(s) * pow(abs(s), vec3(2.4)), vec3(0.2126729, 0.7151522, 0.072175));
  return y >= 0.022 ? y : y + pow(0.022 - y, 1.414);
}`,
    _gpu_ir_apca: `float _gpu_ir_apca(float bg, float fg) {
  if (isnan(bg) || isnan(fg)) return ${NAN};
  float c = 0.0;
  if (!(abs(bg - fg) < 0.0005))
    c = bg > fg ? (pow(bg, 0.56) - pow(fg, 0.57)) * 1.14 : (pow(bg, 0.65) - pow(fg, 0.62)) * 1.14;
  if (abs(c) < 0.1) return 0.0;
  return c > 0.0 ? c - 0.027 : c + 0.027;
}`,
    // The colour conversions of the interpreter (`@arnog/colors`): OKLab to
    // OKLCh (hue in degrees, in [0, 360)) and back; extended sRGB (a
    // channel outside [0, 1] keeps the sign of the transfer) to OKLab and
    // back, with no clamp and no gamut mapping.
    _gpu_ir_lch: `vec3 _gpu_ir_lch(vec3 c) {
  float h = c.y == 0.0 && c.z == 0.0 ? 0.0 : degrees(atan(c.z, c.y));
  return vec3(c.x, length(c.yz), h < 0.0 ? h + 360.0 : h);
}`,
    _gpu_ir_lab: `vec3 _gpu_ir_lab(vec3 c) {
  float h = radians(c.z);
  return vec3(c.x, c.y * cos(h), c.y * sin(h));
}`,
    _gpu_ir_srgb_lab: `vec3 _gpu_ir_srgb_lab(vec3 c) {
  vec3 a = abs(c);
  vec3 l = sign(c) * mix(pow((a + 0.055) / 1.055, vec3(2.4)), a / 12.92, lessThanEqual(a, vec3(0.04045)));
  vec3 m = mat3(0.4122214708, 0.2119034982, 0.0883024619, 0.5363325363, 0.6806995451, 0.2817188376, 0.0514459929, 0.1073969566, 0.6299787005) * l;
  m = sign(m) * pow(abs(m), vec3(1.0 / 3.0));
  return mat3(0.2104542553, 1.9779984951, 0.0259040371, 0.793617785, -2.428592205, 0.7827717662, -0.0040720468, 0.4505937099, -0.808675766) * m;
}`,
    // HSV and HSL (hue in degrees, wrapped; saturation, value and lightness
    // clamped into [0, 1]) to sRGB, the piecewise-linear formulas of the
    // interpreter (`hsvToRgb`, `hslToRgb255`) in closed form.
    _gpu_ir_hsv: `vec3 _gpu_ir_hsv(vec3 c) {
  vec3 k = clamp(abs(mod(c.x / 60.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  return clamp(c.z, 0.0, 1.0) * mix(vec3(1.0), k, clamp(c.y, 0.0, 1.0));
}`,
    _gpu_ir_hsl: `vec3 _gpu_ir_hsl(vec3 c) {
  vec3 k = clamp(abs(mod(c.x / 60.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  float l = clamp(c.z, 0.0, 1.0);
  return l + clamp(c.y, 0.0, 1.0) * (k - 0.5) * (1.0 - abs(2.0 * l - 1.0));
}`,
    _gpu_ir_lab_srgb: `vec3 _gpu_ir_lab_srgb(vec3 c) {
  vec3 m = mat3(1.0, 1.0, 1.0, 0.3963377774, -0.1055613458, -0.0894841775, 0.2158037573, -0.0638541728, -1.291485548) * c;
  vec3 l = mat3(4.0767416621, -1.2684380046, -0.0041960863, -3.3077115913, 2.6097574011, -0.7034186147, 0.2309699292, -0.3413193965, 1.707614701) * (m * m * m);
  vec3 a = abs(l);
  return sign(l) * mix(1.055 * pow(a, vec3(1.0 / 2.4)) - 0.055, 12.92 * a, lessThanEqual(a, vec3(0.0031308)));
}`,
    // The smooth escape time of `z -> z^2 + c` from `z`, as `escapeTime()`
    // of `numerics/fractal-smooth.ts`: the escape test `|z|^2 > 4`, then at
    // most 16 more iterations for the smoothing, until `|z|^2 > 65536`. NaN
    // for a point that is not finite or a count that is not positive, where
    // the interpreter gives the call unevaluated; the count is rounded, as
    // the interpreter rounds it.
    _gpu_ir_fractal_smooth: `float _gpu_ir_fractal_smooth(vec2 z, vec2 c, int i, int n) {
  vec2 w = z;
  int k = i;
  for (int extra = 0; extra < 16 && dot(w, w) <= 65536.0; extra++) {
    w = vec2(w.x * w.x - w.y * w.y + c.x, 2.0 * w.x * w.y + c.y);
    k++;
  }
  if (!(dot(w, w) > 65536.0)) {
    w = z;
    k = i;
  }
  return clamp((float(k) - log2(log2(dot(w, w))) + 4.0) / float(n), 0.0, 1.0);
}`,
    _gpu_ir_julia: `float _gpu_ir_julia(vec2 z, vec2 c, float count) {
  if (any(isinf(vec4(z, c))) || any(isnan(vec4(z, c))) || !(count > 0.0) || isinf(count)) return ${NAN};
  int n = int(round(count));
  for (int i = 0; i < n; i++) {
    z = vec2(z.x * z.x - z.y * z.y + c.x, 2.0 * z.x * z.y + c.y);
    if (dot(z, z) > 4.0) return _gpu_ir_fractal_smooth(z, c, i, n);
  }
  return 1.0;
}`,
    // The argument of a complex, in (-π, π]: on an axis it is written,
    // since a renderer's `atan(y, x)` with a zero part computed as -0 is
    // wrong there (SwiftShader: `atan(-0, 3)` is π; a GPU: the sign of
    // `atan(2, -0)`). `Argument(0)` is 0, as in the interpreter.
    _gpu_ir_carg: `float _gpu_ir_carg(vec2 a) {
  if (a.y == 0.0) {
    if (a.x < 0.0) return 3.1415927;
    return 0.0;
  }
  if (a.x == 0.0) {
    if (a.y < 0.0) return -1.5707964;
    return 1.5707964;
  }
  return atan(a.y, a.x);
}`,
    ...Object.fromEntries(
      Object.entries(COMPLEX).map(([f, [b, ...body]]) => [
        `_gpu_ir_c${f}`,
        [
          `vec2 _gpu_ir_c${f}(vec2 a${b ? ', vec2 b' : ''}) {`,
          ...body.map((s) => `  ${s}`),
          '}',
        ].join('\n'),
      ])
    ),
    ...COMPLEX_HELPERS,
    // With no comment: the adapter refuses an input name that the code
    // calls, and a comment can read as a call (`x (x+1)`).
    ...Object.fromEntries(
      Object.entries({
        ...GLSL_ZETA_HELPERS,
        ...GLSL_COMPLEX_SPECIAL_HELPERS,
      }).map(([h, text]) => [h, text.replace(/\s*\/\/[^\n]*/g, '')])
    ),
    // The element `k` (from 0) of a list in a sampler (README, `storage`).
    _gpu_ir_texel: `float _gpu_ir_texel(sampler2D v, int k) {
  int w = textureSize(v, 0).x;
  return texelFetch(v, ivec2(k % w, k / w), 0).r;
}`,
    // The cell `k` (from 0) of an array (README, "Arrays"): `real` cells
    // (`R32F`), unsigned and signed integer cells (`R8UI` to `R32UI`, `R8I`
    // to `R32I`), bytes in a normalized texture (`R8`), and a tuple cell of
    // four bytes (`RGBA8UI`, or the normalized `RGBA8`). A normalized
    // channel is `byte / 255`, which `floor(255 * c + 0.5)` gives back.
    ...Object.fromEntries(
      (
        [
          ['_gpu_ir_cell_f', 'float', 'sampler2D', '$.r'],
          ['_gpu_ir_cell_u', 'float', 'usampler2D', 'float($.r)'],
          ['_gpu_ir_cell_i', 'float', 'isampler2D', 'float($.r)'],
          ['_gpu_ir_cell_n', 'float', 'sampler2D', 'floor(255.0 * $.r + 0.5)'],
          ['_gpu_ir_cell4_u', 'vec4', 'usampler2D', 'vec4($)'],
          ['_gpu_ir_cell4_n', 'vec4', 'sampler2D', 'floor(255.0 * $ + 0.5)'],
          ['_gpu_ir_cellc_u', 'vec4', 'usampler2D', 'vec4($) / 255.0'],
          ['_gpu_ir_cellc_n', 'vec4', 'sampler2D', '$'],
        ] as const
      ).map(([name, result, sampler, value]) => [
        name,
        `${result} ${name}(highp ${sampler} v, int k) {
  int w = textureSize(v, 0).x;
  return ${value.replace('$', 'texelFetch(v, ivec2(k % w, k / w), 0)')};
}`,
      ])
    ),
  },
  regions: {},
  // A complex constant is a `vec2` (re, im).
  constant: ({ value: x }) =>
    typeof x === 'number'
      ? float(x)
      : typeof x === 'object'
        ? `vec2(${float(x.re)}, ${float(x.im)})`
        : String(x),
  input: glslParameterName,
  positional: glslParameterName,
  length: () => {
    throw new Error('slice GLSL printer: a run-time length');
  },
  list: (elements, t) => `${typeName(t)}(${elements.join(', ')})`,
  declare: (t, name, value) =>
    `${declarator(t, name)}${value === undefined ? '' : ` = ${value}`};`,
  // An `int` counter: a `float` one stops advancing at 2^24. The bounds are
  // clamped to ±2^30 before the conversion; a literal bound is that `int`.
  loopOpen: (k, lo, hi, _passes, done) => [
    `int ${k}_hi = ${loopBound(hi)};`,
    `for (int ${k}_i = ${loopBound(lo)}; ${k}_i <= ${k}_hi${done === undefined ? '' : ` && !${done}`}; ${k}_i++) {`,
    `  float ${k} = float(${k}_i);`,
  ],
  // A helper is named `_gpu_ir_…` and a user function `_fn_ir_…`: a host
  // that joins two compilations in one shader renames by `_gpu_` and `_fn_`,
  // and the `ir_` keeps them apart from the names of other GLSL code.
  // An array argument is its sampler and its count.
  call: (fn, args, types) =>
    `_fn_ir_${fn}(${args
      .map((a, k) => (types?.[k]?.lane === 'array' ? `${a}, ${a}_count` : a))
      .join(', ')})`,
  fn: (name, params, result, body) =>
    [
      `${typeName(result)} _fn_ir_${name}(${params.map((p) => declarator(p.type, p.name)).join(', ')}) {`,
      ...body,
      '}',
    ].join('\n'),
});

export type GlslResult = {
  /** The helper functions, the other functions and the definition of the
   *  function `f`. */
  readonly code: string;
  /** The parameters, in order: the input, the GLSL name, the GLSL type;
   *  an array input is its sampler, then its count (`count`, an `int`). */
  readonly parameters: {
    input: string;
    name: string;
    type: string;
    count?: true;
  }[];
  readonly returnType: string;
  readonly printed: Printed;
};

export function printGlsl(
  p: Program,
  rows: readonly OperatorRow[],
  syntax: Syntax
): GlslResult {
  const printed = printProgram(p, syntax, rows);
  const entry = entryOf(p);
  // An array is two parameters, its sampler and its count (`declarator()`).
  const parameters: GlslResult['parameters'] = entry.body.params.flatMap(
    (v, k) => {
      const name = syntax.input(entry.paramNames[k], k);
      const input = entry.paramNames[k];
      const own = { input, name, type: typeName(p.types[v]) };
      return p.types[v].lane === 'array'
        ? [own, { input, name: `${name}_count`, type: 'int', count: true }]
        : [own];
    }
  );
  const returnType = typeName(entry.results[0]);
  const params = entry.body.params.map((v, k) =>
    declarator(p.types[v], syntax.input(entry.paramNames[k], k))
  );
  const code = [
    ...printed.helpers,
    ...printed.functions,
    `${returnType} f(${params.join(', ')}) {`,
    ...printed.body,
    '}',
  ].join('\n');
  return { code, parameters, returnType, printed };
}
