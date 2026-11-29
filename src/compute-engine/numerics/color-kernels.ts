/**
 * The conversions among sRGB, OKLab and OKLCh, on the scale of 0 to 1, each
 * written once over a small arithmetic (`Arithmetic`).
 *
 * The interpreter runs them with the arithmetic of doubles (`DOUBLES` and the
 * wrappers at the end of this file). The compiler's lowering runs the same
 * text with an arithmetic that emits operations of its IR, so the order of
 * operations, and so each double, is the same on both routes by
 * construction.
 *
 * What the kernels compute is what the interpreter computed with
 * `@arnog/colors`:
 * - the sRGB transfer function with its sign (`gammaCorrect` and
 *   `inverseGammaCorrect` of `@arnog/colors`), so a channel outside [0, 1]
 *   converts to OKLab and back;
 * - the matrices of `rgbToOklab` and `oklabToRgb` of `@arnog/colors`;
 * - a channel computed from OKLab within 1e-12 of 0 or 1 is read as exactly 0
 *   or 1 (`EDGE_TOLERANCE`);
 * - the OKLCh hue in degrees, plus 360 when it is negative (`oklabToOklch` of
 *   `@arnog/colors`), with the hue of `a = b = 0` and a `NaN` hue read as
 *   0;
 * - the mix of two OKLCh colors of `ColorMix`, and the distance ΔE_OK of
 *   `ColorDelta` (`oklabDeltaE` of `@arnog/colors`).
 *
 * A cube is written as two products, not as a power: a pass of the compiler
 * rewrites a power of a literal exponent as products, and both routes must
 * compute the same doubles. Every branch is a `select`. The instance of
 * doubles evaluates only the arm it takes; an instance that emits code may
 * compute both arms and select one value, so each arm must be safe to
 * compute, and that instance guards what its target leaves undefined (the
 * GLSL spelling of `atan2` does not call `atan(0, 0)`).
 */

/**
 * The operations that the kernels use. `T` is a real value and `C` the
 * result of a comparison. `select` gives the value of the arm that `c`
 * chooses; an instance may compute the other arm too.
 */
export interface Arithmetic<T, C> {
  constant(x: number): T;
  add(a: T, b: T): T;
  sub(a: T, b: T): T;
  mul(a: T, b: T): T;
  div(a: T, b: T): T;
  abs(a: T): T;
  sqrt(a: T): T;
  cbrt(a: T): T;
  pow(a: T, b: T): T;
  sin(a: T): T;
  cos(a: T): T;
  atan2(y: T, x: T): T;
  /** `a < b`; false when either is `NaN`. */
  less(a: T, b: T): C;
  /** `a <= b`; false when either is `NaN`. */
  lessEqual(a: T, b: T): C;
  select(c: C, then: () => T, otherwise: () => T): T;
}

/** The arithmetic of JavaScript doubles. */
export const DOUBLES: Arithmetic<number, boolean> = {
  constant: (x) => x,
  add: (a, b) => a + b,
  sub: (a, b) => a - b,
  mul: (a, b) => a * b,
  div: (a, b) => a / b,
  abs: Math.abs,
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  pow: Math.pow,
  sin: Math.sin,
  cos: Math.cos,
  atan2: Math.atan2,
  less: (a, b) => a < b,
  lessEqual: (a, b) => a <= b,
  select: (c, then, otherwise) => (c ? then() : otherwise()),
};

/**
 * The OKLCh chroma under which a color is a gray. A gray has no hue: the hue
 * that a conversion computes for it is rounding noise, so a mix takes the
 * hue of the other color and the field `h` of a color is 0.
 */
export const ACHROMATIC_CHROMA = 1e-6;

/**
 * The distance, on the 0-1 scale, within which a channel computed from OKLab
 * is read as exactly 0 or exactly 1.
 *
 * A pure red that goes through OKLab comes back as about
 * `(1, 4e-14, 7e-15)`. The channels at the edge of the gamut are the common
 * case (a saturated color has a channel at 0 and one at 1), so they are
 * returned exactly, and a hue read off them is not moved by that error. A
 * channel farther than this from 0 and from 1 is kept as it is, also when it
 * is outside `[0, 1]`.
 */
export const EDGE_TOLERANCE = 1e-12;

/** `-v` for a negative `c`, else `v`: the sign of the transfer function. */
function withSignOf<T, C>(m: Arithmetic<T, C>, c: T, v: T): T {
  return m.select(
    m.less(c, m.constant(0)),
    () => m.mul(m.constant(-1), v),
    () => v
  );
}

/** Gamma-encoded sRGB channel to linear (`inverseGammaCorrect`). */
function linearChannel<T, C>(m: Arithmetic<T, C>, c: T): T {
  const k = m.constant;
  const abs = m.abs(c);
  return m.select(
    m.lessEqual(abs, k(0.04045)),
    () => m.div(c, k(12.92)),
    () => withSignOf(m, c, m.pow(m.div(m.add(abs, k(0.055)), k(1.055)), k(2.4)))
  );
}

/** Linear sRGB channel to gamma-encoded (`gammaCorrect`). */
function encodedChannel<T, C>(m: Arithmetic<T, C>, c: T): T {
  const k = m.constant;
  const abs = m.abs(c);
  return m.select(
    m.lessEqual(abs, k(0.0031308)),
    () => m.mul(k(12.92), c),
    () =>
      withSignOf(m, c, m.sub(m.mul(k(1.055), m.pow(abs, k(1 / 2.4))), k(0.055)))
  );
}

/** `x` read as 0 or 1 within `EDGE_TOLERANCE`. */
function snapped<T, C>(m: Arithmetic<T, C>, x: T): T {
  const k = m.constant;
  return m.select(
    m.less(m.abs(x), k(EDGE_TOLERANCE)),
    () => k(0),
    () =>
      m.select(
        m.less(m.abs(m.sub(x, k(1))), k(EDGE_TOLERANCE)),
        () => k(1),
        () => x
      )
  );
}

/** `c0 * x + c1 * y + c2 * z`, added from the left. */
function dot<T, C>(
  m: Arithmetic<T, C>,
  c0: number,
  x: T,
  c1: number,
  y: T,
  c2: number,
  z: T
): T {
  const k = m.constant;
  return m.add(m.add(m.mul(k(c0), x), m.mul(k(c1), y)), m.mul(k(c2), z));
}

/** `x * x * x`. */
function cube<T, C>(m: Arithmetic<T, C>, x: T): T {
  return m.mul(m.mul(x, x), x);
}

/**
 * Gamma-encoded extended sRGB (0-1 scale) to OKLab `[L, a, b]`: the
 * computation of `rgbToOklab` of `@arnog/colors`, without its scale of
 * 0-255.
 */
export function srgbToOklab<T, C>(
  m: Arithmetic<T, C>,
  r: T,
  g: T,
  b: T
): [T, T, T] {
  const k = m.constant;
  const rLin = linearChannel(m, r);
  const gLin = linearChannel(m, g);
  const bLin = linearChannel(m, b);
  const l = m.cbrt(
    dot(m, 0.41222147079999993, rLin, 0.5363325363, gLin, 0.0514459929, bLin)
  );
  const mm = m.cbrt(
    dot(
      m,
      0.2119034981999999,
      rLin,
      0.6806995450999999,
      gLin,
      0.1073969566,
      bLin
    )
  );
  const s = m.cbrt(
    dot(
      m,
      0.08830246189999998,
      rLin,
      0.2817188376,
      gLin,
      0.6299787005000002,
      bLin
    )
  );
  return [
    m.sub(
      m.add(m.mul(k(0.2104542553), l), m.mul(k(0.793617785), mm)),
      m.mul(k(0.0040720468), s)
    ),
    m.add(
      m.sub(m.mul(k(1.9779984951), l), m.mul(k(2.428592205), mm)),
      m.mul(k(0.4505937099), s)
    ),
    m.sub(
      m.add(m.mul(k(0.0259040371), l), m.mul(k(0.7827717662), mm)),
      m.mul(k(0.808675766), s)
    ),
  ];
}

/**
 * OKLab to gamma-encoded extended sRGB (0-1 scale), with no gamut mapping: a
 * color outside the sRGB gamut has a channel under 0 or over 1. The
 * matrices of `oklabToRgb` of `@arnog/colors`; a channel within
 * `EDGE_TOLERANCE` of 0 or 1 is that bound.
 */
export function oklabToSrgb<T, C>(
  m: Arithmetic<T, C>,
  L: T,
  a: T,
  b: T
): [T, T, T] {
  const k = m.constant;
  const l = cube(
    m,
    dot(m, 0.9999999984505198, L, 0.39633779217376786, a, 0.2158037580607588, b)
  );
  const mm = cube(
    m,
    m.sub(
      m.sub(m.mul(k(1.00000000888176), L), m.mul(k(0.10556134232365635), a)),
      m.mul(k(0.0638541747717059), b)
    )
  );
  const s = cube(
    m,
    m.sub(
      m.sub(m.mul(L, k(1.000000054672411)), m.mul(k(0.0894841820949657), a)),
      m.mul(k(1.2914855378640917), b)
    )
  );
  const r = m.add(
    m.sub(m.mul(k(4.076741661347994), l), m.mul(k(3.307711590408193), mm)),
    m.mul(k(0.230969928729428), s)
  );
  const g = m.sub(
    m.add(m.mul(k(-1.2684380040921763), l), m.mul(k(2.6097574006633715), mm)),
    m.mul(k(0.3413193963102197), s)
  );
  const bl = m.add(
    m.sub(m.mul(k(-0.004196086541837188), l), m.mul(k(0.7034186144594493), mm)),
    m.mul(k(1.7076147009309444), s)
  );
  return [
    snapped(m, encodedChannel(m, r)),
    snapped(m, encodedChannel(m, g)),
    snapped(m, encodedChannel(m, bl)),
  ];
}

/**
 * OKLab to OKLCh `[L, C, H]`, the hue in degrees: the computation of
 * `oklabToOklch` of `@arnog/colors`. A negative angle gets 360 added. When
 * `b` is zero (of either sign) the hue is 0, or 180 for a negative `a`, the
 * values that `atan2` gives there, except that `atan2(0, 0)` and its signed
 * zeros are read as 0 (a GLSL `atan(0, 0)` is undefined), and a hue of
 * `-0` is 0. A `NaN` hue (`a` or `b` is `NaN`) is 0, as the `H || 0` of
 * `@arnog/colors` reads it; the lightness and the chroma stay `NaN`.
 */
export function oklabToOklch<T, C>(
  m: Arithmetic<T, C>,
  L: T,
  a: T,
  b: T
): [T, T, T] {
  const k = m.constant;
  const C = m.sqrt(m.add(m.mul(a, a), m.mul(b, b)));
  const H = m.select(
    m.lessEqual(m.abs(b), k(0)),
    () =>
      m.select(
        m.less(a, k(0)),
        () => k(180),
        () => k(0)
      ),
    () => {
      const h = m.div(m.mul(m.atan2(b, a), k(180)), k(Math.PI));
      return m.select(
        m.less(h, k(0)),
        () => m.add(h, k(360)),
        () =>
          m.select(
            m.lessEqual(k(0), h),
            () => h,
            () => k(0)
          )
      );
    }
  );
  return [L, C, H];
}

/** OKLCh, the hue in degrees, to OKLab `[L, a, b]`: the computation of
 * `oklchToOklab` of `@arnog/colors`. */
export function oklchToOklab<T, C>(
  m: Arithmetic<T, C>,
  L: T,
  C: T,
  H: T
): [T, T, T] {
  const k = m.constant;
  const h = m.div(m.mul(H, k(Math.PI)), k(180));
  return [L, m.mul(C, m.cos(h)), m.mul(C, m.sin(h))];
}

/**
 * The mix `[L, C, H, alpha]` of the OKLCh colors `a` and `b`, each
 * `[L, C, H, alpha]`, at the ratio `t` (0 is `a`, 1 is `b`).
 *
 * The lightness, the chroma and the alpha are interpolated linearly. The
 * hue takes the shorter way around the wheel and is kept in [0, 360). When
 * one color is a gray (a chroma under `ACHROMATIC_CHROMA`) its hue is
 * noise, so the hue of the other color is used throughout, as CSS Color 4
 * `color-mix` does; for two grays it is the hue of `a`.
 */
export function mixOklch<T, C>(
  m: Arithmetic<T, C>,
  a: readonly T[],
  b: readonly T[],
  t: T
): [T, T, T, T] {
  const k = m.constant;
  const lerp = (x: T, y: T): T => m.add(x, m.mul(m.sub(y, x), t));
  const [aL, aC, aH, aAlpha] = a;
  const [bL, bC, bH, bAlpha] = b;
  const L = lerp(aL, bL);
  const C = lerp(aC, bC);
  const aGray = m.less(aC, k(ACHROMATIC_CHROMA));
  const bGray = m.less(bC, k(ACHROMATIC_CHROMA));
  const hue = (): T => {
    const d0 = m.sub(bH, aH);
    const d1 = m.select(
      m.less(k(180), d0),
      () => m.sub(d0, k(360)),
      () => d0
    );
    const d2 = m.select(
      m.less(d1, k(-180)),
      () => m.add(d1, k(360)),
      () => d1
    );
    const h0 = m.add(aH, m.mul(d2, t));
    const h1 = m.select(
      m.less(h0, k(0)),
      () => m.add(h0, k(360)),
      () => h0
    );
    return m.select(
      m.lessEqual(k(360), h1),
      () => m.sub(h1, k(360)),
      () => h1
    );
  };
  const H = m.select(
    aGray,
    () =>
      m.select(
        bGray,
        () => aH,
        () => bH
      ),
    () => m.select(bGray, () => aH, hue)
  );
  return [L, C, H, lerp(aAlpha, bAlpha)];
}

/** ΔE_OK, the Euclidean distance between the OKLab colors `a` and `b`, each
 * `[L, a, b]`: the computation of `oklabDeltaE` of `@arnog/colors`. */
export function deltaOklab<T, C>(
  m: Arithmetic<T, C>,
  a: readonly T[],
  b: readonly T[]
): T {
  const dL = m.sub(a[0], b[0]);
  const da = m.sub(a[1], b[1]);
  const db = m.sub(a[2], b[2]);
  return m.sqrt(m.add(m.add(m.mul(dL, dL), m.mul(da, da)), m.mul(db, db)));
}

// ---------------------------------------------------------------------------
// The kernels on doubles, for the interpreter.
// ---------------------------------------------------------------------------

/** `srgbToOklab` on doubles. */
export function srgbToOklabDoubles(
  r: number,
  g: number,
  b: number
): [number, number, number] {
  return srgbToOklab(DOUBLES, r, g, b);
}

/** `oklabToSrgb` on doubles. */
export function oklabToSrgbDoubles(
  L: number,
  a: number,
  b: number
): [number, number, number] {
  return oklabToSrgb(DOUBLES, L, a, b);
}

/** `oklabToOklch` on doubles. */
export function oklabToOklchDoubles(
  L: number,
  a: number,
  b: number
): [number, number, number] {
  return oklabToOklch(DOUBLES, L, a, b);
}

/** `oklchToOklab` on doubles. */
export function oklchToOklabDoubles(
  L: number,
  C: number,
  H: number
): [number, number, number] {
  return oklchToOklab(DOUBLES, L, C, H);
}

/** `srgbToOklab`, then `oklabToOklch`, on doubles. */
export function srgbToOklchDoubles(
  r: number,
  g: number,
  b: number
): [number, number, number] {
  return oklabToOklch(DOUBLES, ...srgbToOklab(DOUBLES, r, g, b));
}

/** `oklchToOklab`, then `oklabToSrgb`, on doubles. */
export function oklchToSrgbDoubles(
  L: number,
  C: number,
  H: number
): [number, number, number] {
  return oklabToSrgb(DOUBLES, ...oklchToOklab(DOUBLES, L, C, H));
}

/** `mixOklch` on doubles. */
export function mixOklchDoubles(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
  t: number
): [number, number, number, number] {
  return mixOklch(DOUBLES, a, b, t);
}

/** `deltaOklab` on doubles. */
export function deltaOklabDoubles(
  a: readonly [number, number, number],
  b: readonly [number, number, number]
): number {
  return deltaOklab(DOUBLES, a, b);
}
