import { registerSymbolicServices } from './machine-alternatives.js';
import { factsOf } from '../../common/type/facts.js';
import { Complex } from 'complex.js';
import { BigDecimal } from '../../big-decimal/index.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import { parseType } from '../../common/type/parse.js';
import type { Type } from '../../common/type/types.js';
import {
  SIGNED_INFINITY_TYPE,
  EXTENDED_REAL_TYPE,
} from '../../common/type/primitive.js';
import type {
  OperandDescriptor,
  OperatorDefinition,
  SymbolDefinitions,
  Expression,
  IComputeEngine,
} from '../global-types.js';
import {
  applyN,
  isExactNumber,
  shouldNumericize,
} from '../boxed-expression/apply.js';
import {
  floatIfFloatOperand,
  hasFloatOperand,
} from '../boxed-expression/float-result.js';
import { asRational, asSmallInteger } from '../boxed-expression/numerics.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import { infinitePoint } from '../boxed-expression/infinite-point.js';
import { bignumPreferred } from '../boxed-expression/utils.js';
import {
  hurwitzOperand,
  boxBignumApprox,
  bigRealOperand,
  boxComplexResult,
  boxExpOfComplexLog,
  infiniteGammaFamilyValue,
  logGammaAtExactArgument,
} from './arithmetic.js';
// Every `type` handler in this file is on the `'types'` (operand-descriptor)
// shape, so the helpers all come from the descriptor-shape module. The
// `OnTypes` suffixes are kept while the expression-shape module still
// exports the same names, so that the two shapes read apart at a glance.
import {
  broadcastOperandType,
  numericTypeHandler as numericTypeHandlerOnTypes,
  boundedInverseTrigType as boundedInverseTrigTypeOnTypes,
  provablyLess,
  provablyLessEqual,
  COMPLEX_OR_INFINITY_TYPE,
  COMPLEX_OR_SIGNED_INFINITY_TYPE,
  operandLiteralValue,
  iv,
  type RealDomain,
} from './type-handlers.js';
import { bigClausen, clausen } from '../numerics/clausen.js';
import {
  bigEllipticF,
  bigEllipticEIncomplete,
  bigEllipticPiComplete,
  bigEllipticPiIncomplete,
} from '../numerics/elliptic-big.js';
import {
  bigExpIntegralEi,
  bigLogIntegral,
} from '../numerics/exponential-integral-big.js';
import { bigDedekindEta } from '../numerics/dedekind-eta-big.js';
import { bigJacobiTheta } from '../numerics/jacobi-theta-big.js';
import type { NumericValue } from '../numeric-value/types.js';
import { intervalOfType } from '../numerics/interval-arithmetic.js';
import { typeFact } from '../boxed-expression/operand-descriptor.js';
import { isSubtype } from '../../common/type/subtype.js';
import { signOfType } from '../../common/type/utils.js';
import { nonNegativeSign } from '../boxed-expression/sgn.js';
import {
  ellipticK,
  ellipticE,
  bigEllipticK,
  bigEllipticE,
  ellipticF,
  ellipticEIncomplete,
  ellipticPiComplete,
  ellipticPiIncomplete,
  hypergeometric2F1,
  hypergeometric1F1,
  bigIncompleteGammaUpper,
  bigIncompleteGammaUpperNegative,
  bigHypergeometric2F1,
  bigHypergeometricPFQ,
  bigHypergeometricPFQComplex,
  bigHypergeometric1F1,
  appellF1,
  agm,
  bigAgm,
  expIntegralEi,
  logIntegral,
  polylog,
  bigPolyLog,
  gammaln,
  bigGammaln,
  bigLogGammaNegative,
} from '../numerics/special-functions.js';
import { logGammaComplex } from '../numerics/log-gamma.js';
import {
  barnesGComplex,
  bigBarnesG,
  bigLogBarnesG,
  logBarnesGComplex,
  logBarnesGComplexImError,
  superfactorial,
} from '../numerics/barnes-g.js';
import {
  EULERIAN_MAX_ORDER,
  eulerianRow,
  polylogOrderReal,
  polylogOrderComplex,
} from '../numerics/polylog.js';
import {
  STIELTJES_MAX_ORDER,
  stieltjesGammaComplex,
  bigStieltjesGamma,
} from '../numerics/stieltjes.js';
import {
  ellipticKComplex,
  ellipticEComplex,
  ellipticFComplex,
  ellipticEIncompleteComplex,
  ellipticPiCompleteComplex,
  ellipticPiIncompleteComplex,
  hypergeometric2F1Complex,
  hypergeometric1F1Complex,
  appellF1Complex,
  jacobiTheta,
  dedekindEta,
  eisensteinE,
  agmComplex,
  polylogComplex,
  expIntegralEiComplex,
} from '../numerics/numeric-complex.js';
import { isShadowedSymbol, shadowsLibraryName } from '../library-shadowing.js';
import {
  exactOperandReader,
  guardDigitsN,
  guardDigitsPoleN,
} from './exact-operands-under-n.js';
import {
  MAX_EXACT_DEGREE,
  MAX_NUMERIC_DEGREE,
  MAX_SYMBOLIC_PARAMETER_DEGREE,
  bigOrthogonalPolynomial,
  generalizedLaguerreInAlpha,
  normalizedDegree,
  orthogonalPolynomial,
  orthogonalPolynomialCoefficients,
  orthogonalPolynomialComplex,
  type OrthogonalPolynomial,
} from '../numerics/orthogonal-polynomials.js';
import {
  SPHERICAL_HARMONIC_Y,
  associatedLegendreType,
  evaluateAssociatedLegendre,
} from './spherical-harmonics.js';

/**
 * Tier-2 numeric kernels for special functions (ROADMAP item 4).
 *
 * These heads appear throughout the Fungrim corpus (and the Rubi rule set)
 * as "shells": symbolic identities reference them, but until now they had
 * no numeric `evaluate`. Conventions match the Fungrim corpus
 * (`data/fungrim/declarations.json`):
 *
 * - `EllipticK(m)` / `EllipticE(m)` use the *parameter* m = k²
 *   (K(m) = ∫₀^{π/2} dθ/√(1 − m·sin²θ), Fungrim e8ae42/723fd0).
 * - `JacobiTheta(j, z, tau)` uses nome q = e^{iπτ} and period 1 in z
 *   (Fungrim f96eac). The optional 4ᵗʰ argument (derivative order r) is
 *   only evaluated for r = 0.
 * - `DedekindEta(tau)` = e^{iπτ/12}·∏(1 − e^{2πikτ}) (Fungrim 1dc520).
 */

/** Largest n for which `LogGamma(n)` is formed exactly as ln((n−1)!). */
const MAX_EXACT_LOG_ARGUMENT = 1000;

/** Largest n for which `BarnesG(n)` is formed exactly as a superfactorial (about 4·10⁴ digits). */
const MAX_EXACT_SUPERFACTORIAL = 200;

/**
 * The rational q, reduced into (−1, 1], when θ is the exact multiple qπ
 * (`Pi`, `Multiply(q, Pi)` with an exact rational q, or the `Negate` of
 * either: −π is canonically `Negate(Pi)`); otherwise `undefined`. The Clausen functions have period 2π, so q is only known
 * modulo 2.
 *
 * A symbol `Pi` that a user binding gives another value
 * (`ce.declare('Pi', { value: 3 })`) is not π (`isShadowedSymbol()`), so θ
 * is then not a multiple of π.
 */
function exactPiMultiple(theta: Expression): [bigint, bigint] | undefined {
  let q: [bigint, bigint] | undefined;
  if (isSymbol(theta) && theta.symbol === 'Pi' && !isShadowedSymbol(theta))
    q = [1n, 1n];
  else if (
    isFunction(theta) &&
    theta.operator === 'Multiply' &&
    theta.nops === 2 &&
    isSymbol(theta.op2) &&
    theta.op2.symbol === 'Pi' &&
    !isShadowedSymbol(theta.op2) &&
    isExactNumber(theta.op1)
  ) {
    const r = asRational(theta.op1);
    if (r !== undefined) q = [BigInt(r[0]), BigInt(r[1])];
  } else if (isFunction(theta) && theta.operator === 'Negate') {
    const r = exactPiMultiple(theta.op1);
    if (r !== undefined) q = [-r[0], r[1]];
  }
  if (q === undefined) return undefined;
  const [p, d] = q[1] < 0n ? [-q[0], -q[1]] : q;
  let m = ((p % (2n * d)) + 2n * d) % (2n * d); // in [0, 2d)
  if (m > d) m -= 2n * d; // in (−d, d]
  return [m, d];
}

/** `EllipticK`: real for m < 1, `+∞` pole at m = 1, finite complex for m > 1. */
const ELLIPTIC_K_DOMAIN: RealDomain = {
  real: [iv(-Infinity, false, 1, false)],
  complex: [iv(1, false, Infinity, false)],
  poles: [1],
  poleType: SIGNED_INFINITY_TYPE,
};

/** Complete `EllipticE`: real for m ≤ 1 (E(1) = 1), finite complex for m > 1. */
const ELLIPTIC_E_DOMAIN: RealDomain = {
  real: [iv(-Infinity, false, 1, true)],
  complex: [iv(1, false, Infinity, false)],
  poles: [],
  poleType: 'number',
};

const REAL_OR_INFINITY_TYPE = parseType('real | infinity');

/**
 * The type of `₂F₁(a, b; c; z)`. For real operands, the value is real for
 * z < 1 and complex on the cut z > 1. When `a` or `b` is an integer ≤ 0, the
 * series ends: it is a polynomial in z, real for every real z. At z = 1 the
 * value is finite when `c − a − b > 0`, and can be infinite otherwise
 * (`₂F₁(2, 1; 2; 1)` is `~oo`).
 */
function hypergeometric2F1Type(ops: ReadonlyArray<OperandDescriptor>): Type {
  const t = numericTypeHandlerOnTypes(ops);
  if (ops.length !== 4 || !isSubtype(t, 'real')) return t;
  const [a, b, c, z] = ops;
  if (
    [a, b].some((x) => isSubtype(x.type, 'integer') && provablyLessEqual(x, 0))
  )
    return 'real';
  if (provablyLess(z, 1)) return 'real';
  if (!provablyLessEqual(z, 1)) return COMPLEX_OR_INFINITY_TYPE;
  const [va, vb, vc] = [a, b, c].map(operandLiteralValue);
  if (va === undefined || vb === undefined || vc === undefined)
    return REAL_OR_INFINITY_TYPE;
  // The margin is above the rounding error of the doubles: `1 − 0.7 − 0.3` is
  // 5.6e-17, and the exact value is 0.
  const margin = 1e-14 * (Math.abs(va) + Math.abs(vb) + Math.abs(vc));
  return vc - va - vb > margin ? 'real' : REAL_OR_INFINITY_TYPE;
}

/**
 * `F(φ|0) = E(φ|0) = φ` (DLMF 19.6.1: the integrands are 1), for every φ
 * including the infinities and a symbol. A float `0.0` parameter answers only
 * an infinite amplitude, which the numeric kernels do not reach; a finite
 * float amplitude takes the kernels.
 */
function incompleteAtZeroParameter(
  phi: Expression,
  m: Expression,
  numericApproximation: boolean
): Expression | undefined {
  if (!isNumber(m) || m.isComplex || !m.isSame(0)) return undefined;
  if (!m.isExact && phi.isFinite !== false) return undefined;
  return numericApproximation ? phi.N() : phi;
}

/**
 * The value of `EllipticPi` at the characteristic `n = 0`: the integral of
 * the first kind, `Π(0; φ|m) = F(φ|m)` and `Π(0|m) = K(m)` (DLMF 19.6.1),
 * evaluated, so that its own special values apply (`F(φ|0) = φ`,
 * `K(0) = π/2`). Returns `undefined` when `n` is not 0. A float `0.0`
 * evaluates the integral numerically, as the float operand would have made
 * `EllipticPi` do.
 */
function atZeroCharacteristic(
  n: Expression,
  head: 'EllipticF' | 'EllipticK',
  ops: ReadonlyArray<Expression>,
  numericApproximation: boolean
): Expression | undefined {
  if (!isNumber(n) || n.isComplex || !n.isSame(0)) return undefined;
  return n.engine.function(head, [...ops]).evaluate({
    numericApproximation: numericApproximation || !n.isExact,
  });
}

/**
 * What a head whose limits at infinity depend on its other parameters does
 * when an operand is infinite (`Hypergeometric2F1`, `Hypergeometric1F1`,
 * `AppellF1`, `PolyLog`, the incomplete elliptic integrals and
 * `JacobiTheta`; ruling recorded in
 * `docs/plans/2026-08-30-error-model-implementation.md`, Phase F batch 8):
 * the operand is IN the carrier
 * (`complex | infinity`), but the value there goes through connection
 * formulas the engine does not implement — `₂F₁(1, 1; 2; z) → 0` as
 * `z → ∞` while `₂F₁(−1, 1; 2; z)` diverges — so the application stays
 * SYMBOLIC on both routes, the same class as `Zeta(3)` (a value with no
 * closed form here).
 *
 * Returns `null` when the application must stay symbolic, and `undefined`
 * when every operand is finite (or not a number literal) and the handler
 * may go on.
 */
function symbolicAtInfinity(ops: ReadonlyArray<Expression>): null | undefined {
  let infinite = false;
  for (const op of ops) if (infinitePoint(op) !== undefined) infinite = true;
  return infinite ? null : undefined;
}

/**
 * The value of `AGM(a, b)` when at least one operand is infinite, or
 * `undefined` when both are finite (ruling recorded in
 * `docs/plans/2026-08-30-error-model-implementation.md`, Phase F batch 8;
 * each limit verified numerically at 10², 10⁴, 10⁶):
 *
 * - `AGM(a, +∞) = +∞` for a finite positive real a (AGM(1, 10⁶) =
 *   1.03·10⁵, growing like `πb/(2 ln b)`).
 * - `AGM(a, ~∞) = ~∞` for any finite non-zero a: the modulus grows without
 *   bound in every direction (the modulus rule).
 * - `AGM(a, −∞)`, and `AGM(a, +∞)` for a non-real or negative a, tend to
 *   an infinite value in a non-real direction (AGM(1, −10⁶) = −9.9·10⁴ +
 *   2.0·10⁴i), which the engine spells `~∞` (`i·∞` boxes to `~∞`).
 * - `AGM(0, ∞) = 0`: zero is an annihilator of the AGM (`AGM(0, b) = 0`
 *   identically, since the geometric mean is 0 from the first step), so
 *   the value is 0 whatever the other operand does.
 * - Two infinite operands: `NaN`.
 *
 * A non-literal partner (a symbol) leaves the application symbolic.
 */
function agmValueAtInfinity(
  a: Expression,
  b: Expression,
  ce: IComputeEngine
): Expression | undefined {
  const pa = infinitePoint(a);
  const pb = infinitePoint(b);
  if (pa === undefined && pb === undefined) return undefined;
  if (pa !== undefined && pb !== undefined) return ce.NaN;
  const [point, partner] = pa !== undefined ? [pa, b] : [pb, a];
  if (!isNumber(partner)) return undefined;
  if (partner.isSame(0)) return ce.Zero;
  if (point === '~oo') return ce.ComplexInfinity;
  if (point === '+oo' && !partner.isComplex && partner.isPositive === true)
    return ce.PositiveInfinity;
  return ce.ComplexInfinity;
}

/**
 * The real and imaginary parts of a finite number literal as big decimals,
 * at the engine's precision plus the digits of the integer part of the
 * larger part: a kernel that reduces a phase modulo a period needs the
 * fraction, which an exact `10⁴⁰ + 1` rounded to 30 digits loses.
 */
function bigComplexAt(
  engine: IComputeEngine,
  nv: number | NumericValue
): { re: BigDecimal; im: BigDecimal } {
  const exact = typeof nv === 'number' ? engine._numericValue(nv) : nv;
  const size = Math.max(Math.abs(exact.re), Math.abs(exact.im));
  const prec =
    engine.precision + (size >= 1 ? Math.ceil(Math.log10(size)) + 1 : 0);
  const value = exact.N(prec);
  return {
    re: value.bignumReAt(prec) ?? engine.bignum(value.re),
    im: value.bignumImAt(prec) ?? engine.bignum(value.im),
  };
}

/** A literal integer ≤ 0, where a Pochhammer symbol or a hypergeometric parameter is degenerate. */
function isNonPositiveIntegerLiteral(x: Expression): boolean {
  return (
    isNumber(x) &&
    !x.isComplex &&
    x.isInteger === true &&
    x.isNonPositive === true
  );
}

/** An operand that is an infinity (a hypergeometric parameter has no value there). */
function isInfiniteOperand(x: Expression): boolean {
  return infinitePoint(x) !== undefined;
}

export const SPECIAL_FUNCTIONS_LIBRARY: SymbolDefinitions[] = [
  {
    LogGamma: {
      description:
        'The analytic continuation of ln Γ(z), with its branch cut on (−∞, 0]; ' +
        'not `GammaLn`, the principal logarithm of Γ(z), which jumps by 2πi ' +
        'across the zeros of Im Γ.',
      complexity: 8000,
      // Carrier, NaN policy and the values at the infinite points as for
      // `GammaLn`: `+∞` at the poles (the non-positive integers), `+∞` at
      // `+∞`, `NaN` at `−∞` and `~oo`. The value is complex on the
      // whole negative axis (Im = π⌊x⌋), so the claim is the top numeric type.
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        {
          description:
            'The argument; the value is `+oo` at the poles of Γ, the non-positive integers.',
          sample: '5',
        },
      ],
      examples: ['LogGamma(5)', 'N(LogGamma(-2.5 + 1.5i))'],
      nanBehavior: 'propagate',
      type: (_ops, context) =>
        BoxedType.forResult('number', context.engine._typeResolver),
      evaluate: guardDigitsPoleN((ops, options) => {
        const [z] = ops;
        const { numericApproximation, engine } = options;
        if (isNumber(z) && !z.isComplex && z.isInteger && z.isNonPositive)
          return engine.PositiveInfinity;
        const infinite = infiniteGammaFamilyValue(z, engine);
        if (infinite !== undefined) return infinite;
        const n = asSmallInteger(z);
        if (
          n !== null &&
          n >= 1 &&
          n <= MAX_EXACT_LOG_ARGUMENT &&
          isExactNumber(z)
        ) {
          // lnΓ(n) = ln((n−1)!)
          const exact = engine.expr(['Ln', ['Factorial', n - 1]]);
          return numericApproximation ? exact.N() : exact.evaluate();
        }
        // ln Γ(1/2 + n) at any other half-integer: Ln of the exact Γ, minus
        // iπm for a negative half-integer (the continuous branch).
        if (
          !numericApproximation &&
          n === null &&
          !(isNumber(z) && z.isSame(0.5))
        ) {
          const half = logGammaAtExactArgument(engine, z, 'continuous');
          if (half !== undefined) return half;
        }
        if (
          !numericApproximation &&
          isNumber(z) &&
          z.isSame(0.5) &&
          isExactNumber(z)
        ) {
          // lnΓ(1/2) = ln(√π) = ln(π)/2. The value is built with the library
          // constant `engine.Pi`: boxing the name `Pi` gives the value of a
          // user binding of `Pi` instead. When a user binding gives `Pi`
          // another value, the exact value would name `Pi` in its MathJSON
          // and have the user value when it is boxed again, so the call
          // stays symbolic.
          if (shadowsLibraryName(engine, 'Pi')) return undefined;
          return engine
            .function('Divide', [
              engine.function('Ln', [engine.Pi]),
              engine.number(2),
            ])
            .evaluate();
        }
        // A negative non-integer real has a complex value: at the engine's
        // precision it is computed in big decimals, and declines rather than
        // answer in doubles.
        if (
          shouldNumericize(numericApproximation, z) &&
          bignumPreferred(engine) &&
          isNumber(z) &&
          !z.isComplex &&
          Number.isFinite(z.re) &&
          z.re < 0
        ) {
          const v = bigLogGammaNegative(
            engine,
            z.bignumRe ?? engine.bignum(z.re),
            engine.precision,
            exactOperandReader(options, ops, 0)
          );
          return v === undefined
            ? undefined
            : engine.number(engine._inexactNumericValue(v));
        }
        return shouldNumericize(numericApproximation, z)
          ? applyN(
              [z],
              (x) => (x > 0 ? gammaln(x) : NaN),
              (x) =>
                x.isPositive()
                  ? bigGammaln(engine, x, engine.precision)
                  : BigDecimal.NAN,
              logGammaComplex
            )
          : undefined;
      }),
    },

    BarnesG: {
      description:
        'The Barnes G-function, the double gamma function G(z+1) = Γ(z)·G(z), G(1) = 1. ' +
        'G(n) is the superfactorial 1!·2!⋯(n−2)! at a positive integer n; G is entire, ' +
        'with zeros at the non-positive integers.',
      wikidata: 'Q808463',
      complexity: 8600,
      // Carrier and infinite points as for `LogGamma`; G grows without bound
      // at `+∞` and has no limit at the other infinities (zeros on the
      // negative axis). The value is real on the real axis, but its sign
      // alternates and a pole-free `real` claim is not made: top numeric type.
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        {
          description:
            'The argument; the value is 0 at the non-positive integers.',
          sample: '5',
        },
      ],
      examples: ['BarnesG(5)', 'N(BarnesG(1/2))'],
      nanBehavior: 'propagate',
      type: (_ops, context) =>
        BoxedType.forResult('number', context.engine._typeResolver),
      evaluate: guardDigitsN(([z], { numericApproximation, engine }) => {
        if (isNumber(z) && !z.isComplex && z.isInteger && z.isNonPositive)
          return floatIfFloatOperand([z], engine.Zero);
        const infinite = infiniteGammaFamilyValue(z, engine);
        if (infinite !== undefined) return infinite;
        const n = asSmallInteger(z);
        if (
          n !== null &&
          n >= 1 &&
          n <= MAX_EXACT_SUPERFACTORIAL &&
          isExactNumber(z)
        )
          return engine.number(superfactorial(n));
        if (!shouldNumericize(numericApproximation, z)) return undefined;
        // A real value carries `ce.precision` digits or the head stays unevaluated.
        if (isNumber(z) && !z.isComplex && bignumPreferred(engine)) {
          const big = bigBarnesG(
            engine,
            bigRealOperand(engine, z),
            engine.precision
          );
          return big === undefined ? undefined : boxBignumApprox(engine, big);
        }
        if (isNumber(z) && z.isComplex) {
          // A value outside the double range is formed from ln G.
          const big = boxExpOfComplexLog(
            engine,
            logBarnesGComplex(new Complex(z.re, z.im)),
            logBarnesGComplexImError(new Complex(z.re, z.im))
          );
          if (big === null) return undefined;
          if (big !== undefined) return big;
        }
        return applyN(
          [z],
          (x) => barnesGComplex(new Complex(x, 0)).re,
          undefined,
          barnesGComplex
        );
      }),
    },

    LogBarnesG: {
      description:
        'The logarithm of the Barnes G-function, continued analytically with ' +
        '`LogGamma`: its imaginary part is not principal on the negative axis. ' +
        '−∞ at the zeros of G, the non-positive integers.',
      complexity: 8600,
      // As `BarnesG`; `−∞` at the zeros, so the carrier of the answer is every number.
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        {
          description:
            'The argument; the value is `-oo` at the non-positive integers.',
          sample: '5',
        },
      ],
      examples: ['LogBarnesG(5)', 'N(LogBarnesG(-1/2))'],
      nanBehavior: 'propagate',
      type: (_ops, context) =>
        BoxedType.forResult('number', context.engine._typeResolver),
      evaluate: guardDigitsN(([z], { numericApproximation, engine }) => {
        if (isNumber(z) && !z.isComplex && z.isInteger && z.isNonPositive)
          return engine.NegativeInfinity;
        const infinite = infiniteGammaFamilyValue(z, engine);
        if (infinite !== undefined) return infinite;
        const n = asSmallInteger(z);
        if (
          n !== null &&
          n >= 1 &&
          n <= MAX_EXACT_SUPERFACTORIAL &&
          isExactNumber(z)
        ) {
          // ln G(n) = ln of the superfactorial
          const exact = engine.function('Ln', [
            engine.number(superfactorial(n)),
          ]);
          return numericApproximation ? exact.N() : exact.evaluate();
        }
        if (!shouldNumericize(numericApproximation, z)) return undefined;
        // x > 0 has a real logarithm, with `ce.precision` digits or
        // unevaluated; for x ≤ 0 the continuation is complex (machine).
        if (isNumber(z) && !z.isComplex && bignumPreferred(engine)) {
          const x = bigRealOperand(engine, z);
          if (x.isPositive()) {
            const big = bigLogBarnesG(engine, x, engine.precision);
            return big === undefined ? undefined : boxBignumApprox(engine, big);
          }
        }
        return applyN(
          [z],
          (x) => {
            const v = logBarnesGComplex(new Complex(x, 0));
            return v.im === 0 ? v.re : NaN;
          },
          undefined,
          logBarnesGComplex
        );
      }),
    },

    EllipticK: {
      description:
        'Complete elliptic integral of the first kind K(m), parameter convention m = k².',
      wikidata: 'Q109752514',
      complexity: 8600,
      // The carrier is every number except NaN: K has a value at every
      // finite complex point (the pole `+∞` at m = 1 — from the right the
      // real part diverges while the imaginary part stays at −π/2, the
      // `Ln(0) = −∞` convention), and at every infinity the value is 0:
      // `K(m) ≈ ln(4√−m)/√−m → 0` in every direction (K(10⁶) = 0.0016 −
      // 0.008i, K(−10⁶) = 0.008), so `±∞` and `~oo` all answer 0 (ruling
      // recorded in `docs/plans/2026-08-30-error-model-implementation.md`,
      // Phase F batch 8). `NaN` propagates (explicit: the carrier is not a
      // subtype of `complex`).
      // No `canonical` handler, so a proven off-carrier operand is
      // rejected at boxing.
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        {
          description:
            'The parameter m = k²; the value is real for m < 1, `+oo` at m = 1 and complex for m > 1.',
          sample: '1/2',
        },
      ],
      examples: ['EllipticK(0)', 'N(EllipticK(1/2))'],
      nanBehavior: 'propagate',
      // Real for m < 1, the +∞ pole at m = 1 (mirroring the `evaluate`
      // special case below), and a finite complex value for m > 1
      // (`K(2) = 1.311… − 1.311…i`).
      type: (ops, context) =>
        BoxedType.forResult(
          boundedInverseTrigTypeOnTypes(ops, ELLIPTIC_K_DOMAIN),
          context.engine._typeResolver
        ),
      evaluate: guardDigitsN(([m], { numericApproximation, engine }) => {
        // K(1) = +∞ exactly (Fungrim 45b157)
        if (isNumber(m) && !m.isComplex && m.isSame(1))
          return engine.PositiveInfinity;
        // K(0) = π/2 exactly (DLMF 19.6.1). A float `0.0` numericizes.
        // The exact value names `Pi` in its MathJSON. When a user binding
        // gives `Pi` another value, that value replaces π when the result is
        // boxed again, so the call stays symbolic. The numeric value uses
        // the library constant and is correct.
        if (isNumber(m) && m.isExact && m.isSame(0)) {
          if (numericApproximation) return engine.Pi.div(2).N();
          if (shadowsLibraryName(engine, 'Pi')) return undefined;
          return engine.Pi.div(2);
        }
        const point = infinitePoint(m);
        if (point !== undefined) return engine.Zero;
        return shouldNumericize(numericApproximation, m)
          ? applyN(
              [m],
              ellipticK,
              (m) => bigEllipticK(engine, m, engine.precision),
              ellipticKComplex
            )
          : undefined;
      }),
    },

    EllipticE: {
      description:
        'Elliptic integral of the second kind: complete E(m) with one ' +
        'argument, incomplete E(φ|m) with two (amplitude first, parameter ' +
        'convention m = k², as in Mathematica).',
      wikidata: 'Q109753012',
      complexity: 8600,
      // Both slots take the carrier `complex | infinity`; `NaN` propagates
      // (explicit: the carrier is not a subtype of `complex`); no
      // `canonical` handler, so a proven off-carrier operand is rejected
      // at boxing. The complete form has a value at every infinity (ruling
      // recorded in `docs/plans/2026-08-30-error-model-implementation.md`,
      // Phase F batch 8; verified numerically): `E(−∞) = +∞`
      // (E(−10⁶) = 1000.004, growing like √−m); `E(+∞)` tends to `i·∞`
      // (E(10⁶) = −0.02 + 1000.1i, the real part vanishing), an infinite
      // value in a non-real direction, which the engine spells `~oo`
      // (`i·∞` boxes to `~oo`);
      // `E(~oo) = ~oo` (the modulus grows without bound in every
      // direction). The incomplete form stays symbolic at an infinite operand (`symbolicAtInfinity`).
      signature:
        '(broadcastable<complex | infinity>, broadcastable<complex | infinity>?) -> number',
      parameters: [
        {
          description:
            'Alone, the parameter m = k² of the complete integral; with a second argument, the amplitude φ, in radians.',
          sample: '1/2',
        },
        {
          description: 'The parameter m = k² of the incomplete integral.',
          sample: '1/2',
        },
      ],
      examples: ['N(EllipticE(1/2))', 'N(EllipticE(Pi/4, 1/2))'],
      nanBehavior: 'propagate',
      // Complete E(m): real on m ≤ 1 (E(1) = 1), finite complex for m > 1.
      // Incomplete E(φ|m): the value is complex whenever m·sin²φ > 1, a
      // condition on both operands, so the claim is the top numeric type
      // `number`, which admits real and complex alike. It is constant: the
      // non-finite operand case reaches the same `number`, so testing for
      // one changes nothing.
      type: (ops, context) =>
        BoxedType.forResult(
          ops.length === 1
            ? boundedInverseTrigTypeOnTypes(ops, ELLIPTIC_E_DOMAIN)
            : 'number',
          context.engine._typeResolver
        ),
      evaluate: guardDigitsN((ops, { numericApproximation, engine }) => {
        if (ops.length === 2) {
          // Incomplete E(φ|m): E(0|m) = 0 exactly
          const [phi, m] = ops;
          if (isNumber(phi) && !phi.isComplex && phi.isSame(0))
            return engine.Zero;
          const atZero = incompleteAtZeroParameter(
            phi,
            m,
            !!numericApproximation
          );
          if (atZero !== undefined) return atZero;
          const held = symbolicAtInfinity(ops);
          if (held !== undefined) return held ?? undefined;
          return shouldNumericize(numericApproximation, phi, m)
            ? applyN(
                [phi, m],
                ellipticEIncomplete,
                (phi, m) =>
                  bigEllipticEIncomplete(engine, phi, m, engine.precision),
                ellipticEIncompleteComplex
              )
            : undefined;
        }
        const m = ops[0];
        // E(1) = 1 exactly
        if (isNumber(m) && !m.isComplex && m.isSame(1)) return engine.One;
        // E(0) = π/2 exactly (DLMF 19.6.1). A float `0.0` numericizes.
        // The exact value names `Pi` in its MathJSON. When a user binding
        // gives `Pi` another value, that value replaces π when the result is
        // boxed again, so the call stays symbolic. The numeric value uses
        // the library constant and is correct.
        if (isNumber(m) && m.isExact && m.isSame(0)) {
          if (numericApproximation) return engine.Pi.div(2).N();
          if (shadowsLibraryName(engine, 'Pi')) return undefined;
          return engine.Pi.div(2);
        }
        const point = infinitePoint(m);
        if (point === '-oo') return engine.PositiveInfinity;
        if (point !== undefined) return engine.ComplexInfinity;
        return shouldNumericize(numericApproximation, m)
          ? applyN(
              [m],
              ellipticE,
              (m) => bigEllipticE(engine, m, engine.precision),
              ellipticEComplex
            )
          : undefined;
      }),
    },

    EllipticF: {
      description:
        'Incomplete elliptic integral of the first kind F(φ|m) (amplitude ' +
        'first, parameter convention m = k², as in Mathematica). ' +
        'F(π/2|m) = K(m).',
      wikidata: 'Q109752309',
      complexity: 8600,
      // Both slots take the carrier `complex | infinity`; an infinite
      // operand stays symbolic (`symbolicAtInfinity`); `NaN` propagates
      // (explicit: the carrier is not a subtype of `complex`); no
      // `canonical` handler, so a proven off-carrier operand is rejected
      // at boxing.
      signature:
        '(phi: broadcastable<complex | infinity>, m: broadcastable<complex | infinity>) -> number',
      parameters: {
        phi: {
          description:
            'The amplitude φ, in radians; the value is 0 at φ = 0, and N gives K(m) at φ = π/2.',
          sample: 'pi / 4',
        },
        m: { description: 'The parameter m = k².', sample: '1/2' },
      },
      examples: ['N(EllipticF(Pi/4, 1/2))'],
      nanBehavior: 'propagate',
      // `number` is the honest top for every operand pair, so the claim is
      // constant. Two things defeat a narrower one. Incomplete F(φ|m) is
      // complex whenever m·sin²φ > 1 — a condition on both operands
      // (`F(1.5|2) = 1.311… − 1.240…i`) — so a real claim is unsound. And
      // F diverges at FINITE operands: the integrand of
      // `F(φ|m) = ∫₀^φ dθ/√(1 − m·sin²θ)` has a pole at m = 1, θ = π/2, so
      // `F(π/2|1)` is infinite. A finiteness claim is therefore unsound too,
      // even for operands that are themselves finite.
      type: (_ops, context) =>
        BoxedType.forResult('number', context.engine._typeResolver),
      evaluate: guardDigitsN(([phi, m], { numericApproximation, engine }) => {
        // F(0|m) = 0 exactly
        if (isNumber(phi) && !phi.isComplex && phi.isSame(0))
          return engine.Zero;
        const atZero = incompleteAtZeroParameter(
          phi,
          m,
          !!numericApproximation
        );
        if (atZero !== undefined) return atZero;
        const held = symbolicAtInfinity([phi, m]);
        if (held !== undefined) return held ?? undefined;
        return shouldNumericize(numericApproximation, phi, m)
          ? applyN(
              [phi, m],
              ellipticF,
              (phi, m) => bigEllipticF(engine, phi, m, engine.precision),
              ellipticFComplex
            )
          : undefined;
      }),
    },

    EllipticPi: {
      description:
        'Elliptic integral of the third kind: complete Π(n|m) with two ' +
        'arguments, incomplete Π(n; φ|m) with three (characteristic first, ' +
        'amplitude second, parameter convention m = k², as in Mathematica).',
      wikidata: 'Q109753363',
      complexity: 8600,
      // Every slot takes the carrier `complex | infinity`; an infinite
      // operand stays symbolic (`symbolicAtInfinity`); `NaN` propagates
      // (explicit: the carrier is not a subtype of `complex`); no
      // `canonical` handler, so a proven off-carrier operand is rejected
      // at boxing.
      signature:
        '(broadcastable<complex | infinity>, broadcastable<complex | infinity>, broadcastable<complex | infinity>?) -> number',
      parameters: [
        {
          description:
            'The characteristic n; N of the complete integral is `+oo` at n = 1.',
          sample: '1/2',
        },
        {
          description:
            'With two arguments, the parameter m = k² of the complete integral; with three, the amplitude φ, in radians.',
          sample: '1/2',
        },
        {
          description: 'The parameter m = k² of the incomplete integral.',
          sample: '1/2',
        },
      ],
      examples: ['N(EllipticPi(1/2, 1/2))', 'N(EllipticPi(1/2, Pi/4, 1/2))'],
      nanBehavior: 'propagate',
      // `number` is the honest top for every operand triple, so the claim is
      // constant. Π has a +∞ pole at the characteristic n = 1 (`Π(1|m)`), so
      // no finiteness claim is sound even for finite operands, and the
      // incomplete form is complex outside the real domain (a condition on
      // several operands), so no real claim is sound either.
      type: (_ops, context) =>
        BoxedType.forResult('number', context.engine._typeResolver),
      evaluate: guardDigitsN((ops, { numericApproximation, engine }) => {
        if (ops.length === 3) {
          const [n, phi, m] = ops;
          // Π(n; 0|m) = 0 exactly
          if (isNumber(phi) && !phi.isComplex && phi.isSame(0))
            return engine.Zero;
          // Π(0; φ|m) = F(φ|m) (DLMF 19.6.1)
          const atZero = atZeroCharacteristic(
            n,
            'EllipticF',
            [phi, m],
            !!numericApproximation
          );
          if (atZero !== undefined) return atZero;
          const held = symbolicAtInfinity(ops);
          if (held !== undefined) return held ?? undefined;
          return shouldNumericize(numericApproximation, n, phi, m)
            ? applyN(
                [n, phi, m],
                ellipticPiIncomplete,
                (n, phi, m) =>
                  bigEllipticPiIncomplete(engine, n, phi, m, engine.precision),
                ellipticPiIncompleteComplex
              )
            : undefined;
        }
        // Π(0|m) = K(m) (DLMF 19.6.1)
        const atZero = atZeroCharacteristic(
          ops[0],
          'EllipticK',
          [ops[1]],
          !!numericApproximation
        );
        if (atZero !== undefined) return atZero;
        const held = symbolicAtInfinity(ops);
        if (held !== undefined) return held ?? undefined;
        return shouldNumericize(numericApproximation, ...ops)
          ? applyN(
              ops,
              ellipticPiComplete,
              (n, m) => bigEllipticPiComplete(engine, n, m, engine.precision),
              ellipticPiCompleteComplex
            )
          : undefined;
      }),
    },

    AGM: {
      description:
        'Arithmetic-geometric mean. AGM(z) is shorthand for AGM(1, z) (Fungrim convention).',
      complexity: 8500,
      // Both slots take the carrier `complex | infinity`; the values at the
      // infinite points are `agmValueAtInfinity`'s, answered on both
      // routes; `NaN` propagates (explicit: the carrier is not a subtype
      // of `complex`); no `canonical` handler, so a proven off-carrier
      // operand is rejected at boxing.
      signature:
        '(broadcastable<complex | infinity>, broadcastable<complex | infinity>?) -> number',
      parameters: [
        {
          description:
            'The first number, or z in AGM(1, z) when it is the only argument; the value is 0 when either number is 0.',
          sample: '1',
        },
        {
          description:
            'The second number; a negative number gives the complex AGM.',
          sample: '2',
        },
      ],
      examples: ['N(AGM(1, 2))', 'AGM(3, 3)'],
      nanBehavior: 'propagate',
      // Real and finite for non-negative real operands; a negative operand
      // takes the complex AGM (`AGM(1, −2) = −0.4229… + 0.6612…i`).
      type: (ops, context) => {
        if (ops.some((x) => x.facts.finite === false))
          return BoxedType.forResult('number', context.engine._typeResolver);
        if (
          ops.every(
            (x) =>
              isSubtype(x.type, EXTENDED_REAL_TYPE) &&
              nonNegativeSign(x.facts.sgn) === true
          )
        )
          return BoxedType.forResult('real', context.engine._typeResolver);
        return BoxedType.forResult('number', context.engine._typeResolver);
      },
      evaluate: guardDigitsN((ops, { numericApproximation, engine }) => {
        const args = ops.length === 1 ? [engine.One, ops[0]] : [...ops];
        const infinite = agmValueAtInfinity(args[0], args[1], engine);
        if (infinite !== undefined) return infinite;
        // AGM(a, 0) = AGM(0, b) = 0 (the geometric mean is 0 from the first
        // step) and AGM(a, a) = a (both means stay a), for any finite a. The
        // kernels agree on the complex AGM: AGM(−1, −1.000001) = −1.0000005.
        // Two infinite operands were answered above (`NaN`); a symbol is
        // taken to be finite, as `x − x` is 0.
        if (args.some((x) => isNumber(x) && x.isSame(0)))
          return floatIfFloatOperand(args, engine.Zero);
        if (args[0].isSame(args[1])) return floatIfFloatOperand(args, args[0]);
        if (!shouldNumericize(numericApproximation, ...ops)) return undefined;
        return applyN(
          args,
          agm,
          (a, b) => bigAgm(a, b, engine.precision),
          agmComplex
        );
      }),
    },

    Hypergeometric2F1: {
      description: 'Gauss hypergeometric function ₂F₁(a, b; c; z).',
      wikidata: 'Q21028472',
      complexity: 8700,
      // Every slot takes the carrier `complex | infinity`; an infinite
      // operand stays symbolic (`symbolicAtInfinity`); `NaN` propagates
      // (explicit: the carrier is not a subtype of `complex`); no
      // `canonical` handler, so a proven off-carrier operand is rejected
      // at boxing.
      signature:
        '(a: broadcastable<complex | infinity>, b: broadcastable<complex | infinity>, c: broadcastable<complex | infinity>, z: broadcastable<complex | infinity>) -> number',
      parameters: {
        a: { description: 'The first numerator parameter.', sample: '1' },
        b: { description: 'The second numerator parameter.', sample: '1' },
        c: { description: 'The denominator parameter.', sample: '2' },
        z: {
          description:
            'The argument; the value is 1 at z = 0, and complex on the cut z > 1.',
          sample: '1/2',
        },
      },
      examples: [
        'N(Hypergeometric2F1(1, 1, 2, 1/2))',
        'Hypergeometric2F1(1, 2, 2, x)',
      ],
      nanBehavior: 'propagate',
      type: (ops, context) =>
        BoxedType.forResult(
          hypergeometric2F1Type(ops),
          context.engine._typeResolver
        ),
      evaluate: guardDigitsN((ops, { numericApproximation, engine }) => {
        // ₂F₁(a, b; c; 0) = 1 exactly
        const z = ops[3];
        if (isNumber(z) && !z.isComplex && z.isSame(0))
          return floatIfFloatOperand(ops, engine.One);
        const held = symbolicAtInfinity(ops);
        if (held !== undefined) return held ?? undefined;
        // ₂F₁(a, b; b; z) = (1 − z)⁻ᵃ and ₂F₁(a, b; a; z) = (1 − z)⁻ᵇ
        // (DLMF 15.4.6), for a repeated parameter that is not a non-positive
        // integer. A real z > 1 is on the cut of ₂F₁, whose side this
        // principal power does not name, so it is left to the numeric kernel.
        const cutZ = isNumber(z) && !z.isComplex && z.re > 1;
        for (const [kept, repeated] of [
          [0, 1],
          [1, 0],
        ] as const) {
          if (
            !cutZ &&
            ops[repeated].isSame(ops[2]) &&
            !isNonPositiveIntegerLiteral(ops[2]) &&
            !isInfiniteOperand(ops[2]) &&
            !isInfiniteOperand(ops[kept])
          )
            return floatIfFloatOperand(
              ops,
              engine
                .function('Power', [
                  engine.function('Subtract', [engine.One, z]),
                  engine.function('Negate', [ops[kept]]),
                ])
                .evaluate({ numericApproximation })
            );
        }
        return shouldNumericize(numericApproximation, ...ops)
          ? applyN(
              ops,
              hypergeometric2F1,
              (a, b, c, z) =>
                bigHypergeometric2F1(engine, a, b, c, z, engine.precision),
              (a, b, c, z) => hypergeometric2F1Complex(a, b, c, z)
            )
          : undefined;
      }),
    },

    HypergeometricPFQ: {
      description: [
        'Generalized hypergeometric function with two parameter lists.',
        'The series accepts a real or complex argument, real upper parameters',
        'and positive real lower parameters.',
        'With one more upper than lower parameter, a nonterminating series',
        'requires |z| < 1. Slower series can stay symbolic.',
      ],
      examples: ['N(HypergeometricPFQ([1, 1, 1], [2, 2], 1/2))'],
      signature:
        '(upper: list<complex>, lower: list<complex>, z: complex) -> number',
      parameters: {
        upper: { description: 'Numerator parameters.', sample: '[1, 1, 1]' },
        lower: { description: 'Denominator parameters.', sample: '[2, 2]' },
        z: { description: 'Series argument.', sample: '1/2' },
      },
      complexity: 8800,
      evaluate: guardDigitsN(([a, b, z], { engine, numericApproximation }) => {
        if (!isFunction(a, 'List') || !isFunction(b, 'List')) return undefined;
        if (!isNumber(z) || !z.isFinite) return undefined;
        const params = [...a.ops, ...b.ops];
        if (!params.every((x) => isNumber(x) && !x.isComplex && x.isFinite))
          return undefined;
        if (!b.ops.every((x) => x.isPositive)) return undefined;
        if (z.isSame(0)) return floatIfFloatOperand([...params, z], engine.One);
        if (
          !numericApproximation &&
          isExactNumber(z) &&
          params.every(isExactNumber)
        )
          return undefined;
        const real = (x: Expression) => bigRealOperand(engine, x);
        const upper = a.ops.map(real);
        const lower = b.ops.map(real);
        if (z.isComplex) {
          if (!Number.isFinite(z.re) || !Number.isFinite(z.im))
            return undefined;
          const value = bigHypergeometricPFQComplex(
            engine,
            upper,
            lower,
            bigComplexAt(engine, z.numericValue!),
            engine.precision
          );
          return value === undefined
            ? undefined
            : engine.number(engine._inexactNumericValue(value));
        }
        const value = bigHypergeometricPFQ(
          engine,
          upper,
          lower,
          real(z),
          engine.precision
        );
        return value === undefined ? undefined : boxBignumApprox(engine, value);
      }),
    },

    AppellF1: {
      description:
        'Appell hypergeometric function F₁(a; b₁, b₂; c; x, y), double series for |x|, |y| < 1.',
      wikidata: 'Q4780998',
      complexity: 8800,
      // Every slot takes the carrier `complex | infinity`; an infinite
      // operand stays symbolic (`symbolicAtInfinity`); `NaN` propagates
      // (explicit: the carrier is not a subtype of `complex`); no
      // `canonical` handler, so a proven off-carrier operand is rejected
      // at boxing.
      signature:
        '(a: broadcastable<complex | infinity>, b1: broadcastable<complex | infinity>, b2: broadcastable<complex | infinity>, c: broadcastable<complex | infinity>, x: broadcastable<complex | infinity>, y: broadcastable<complex | infinity>) -> number',
      parameters: {
        a: { description: 'The parameter a.', sample: '1' },
        b1: { description: 'The parameter b₁, paired with x.', sample: '1' },
        b2: { description: 'The parameter b₂, paired with y.', sample: '1' },
        c: { description: 'The denominator parameter c.', sample: '2' },
        x: {
          description:
            'The first argument, |x| < 1; outside the disk the call stays unevaluated.',
          sample: '1/2',
        },
        y: {
          description:
            'The second argument, |y| < 1; outside the disk the call stays unevaluated.',
          sample: '1/4',
        },
      },
      examples: ['N(AppellF1(1, 1, 1, 2, 1/2, 1/4))'],
      nanBehavior: 'propagate',
      type: (ops, context) =>
        BoxedType.forResult(
          numericTypeHandlerOnTypes(ops),
          context.engine._typeResolver
        ),
      evaluate: (ops, { numericApproximation, engine }) => {
        // F₁(a; b₁, b₂; c; 0, 0) = 1 exactly
        const [, , , , x, y] = ops;
        if (
          isNumber(x) &&
          !x.isComplex &&
          x.isSame(0) &&
          isNumber(y) &&
          !y.isComplex &&
          y.isSame(0)
        )
          return engine.One;
        const held = symbolicAtInfinity(ops);
        if (held !== undefined) return held ?? undefined;
        return shouldNumericize(numericApproximation, ...ops)
          ? applyN(ops, appellF1, undefined, appellF1Complex)
          : undefined;
      },
    },

    PolyLog: {
      description:
        'Polylogarithm Liₛ(z) = Σ_{k≥1} zᵏ/kˢ, at any real or complex order s.',
      wikidata: 'Q1238449',
      complexity: 8700,
      // Both slots take the carrier `complex | infinity`; an infinite
      // operand stays symbolic (`symbolicAtInfinity`, consulted BEFORE the
      // elementary reductions, which would otherwise turn `Li₀(+∞) =
      // ∞/(1 − ∞)` into `NaN`); `NaN` propagates (explicit: the carrier is
      // not a subtype of `complex`); no `canonical` handler, so a proven
      // off-carrier operand is rejected at boxing.
      signature:
        '(s: broadcastable<complex | infinity>, z: broadcastable<complex | infinity>) -> number',
      parameters: {
        s: { description: 'The order s.', sample: '2' },
        z: {
          description:
            'The argument; the value is 0 at z = 0, ζ(s) at z = 1 when s > 1, and complex on the cut z > 1.',
          sample: '1/2',
        },
      },
      examples: ['PolyLog(2, 1)', 'N(PolyLog(2, 1/2))'],
      nanBehavior: 'propagate',
      // Liₛ(1) = ζ(s) is finite for s > 1 but a pole (value `~oo`, only
      // representable by `number`) for s ≤ 1; likewise Li₀/Li₋₁ at z = 1.
      //
      // The pole arm asks about the ORDER's real value, so it is restricted
      // to an order written as a real number literal: the exact value of a
      // literal such as `1/3` is not a machine number, but its
      // handler-visible type still encloses it (`rational<0.33..0.34>`), and
      // an upper bound of that enclosure at or below 1 is the proof the arm
      // needs.
      type: ([s, z], context) => {
        if (
          s !== undefined &&
          z !== undefined &&
          operandLiteralValue(z) === 1 &&
          s.structureOf?.()?.kind === 'number' &&
          isSubtype(s.type, 'real') &&
          (intervalOfType(s.type)?.hi ?? Infinity) <= 1
        )
          return BoxedType.forResult('number', context.engine._typeResolver);
        // A real order and a real z still give a complex value on the cut
        // z > 1 (`PolyLog(1.5, 2)` is 1.549 − 2.951i), so the result is
        // `real` only when z is proven ≤ 1 (a literal, or a type whose
        // upper bound is at most 1), or when the order is a literal integer
        // ≤ 0 (then Liₛ(z) is a rational function of z, real on the whole
        // real axis).
        const t = numericTypeHandlerOnTypes([s, z]);
        if (s !== undefined && z !== undefined && isSubtype(t, 'real')) {
          const order = operandLiteralValue(s);
          const realValued =
            (intervalOfType(z.type)?.hi ?? Infinity) <= 1 ||
            (order !== undefined && Number.isInteger(order) && order <= 0);
          if (!realValued)
            return BoxedType.forResult('number', context.engine._typeResolver);
        }
        return BoxedType.forResult(t, context.engine._typeResolver);
      },
      evaluate: guardDigitsN((ops, { numericApproximation, engine }) => {
        const [s, z] = ops;
        // `Liₛ(0) = 0` for EVERY order, an infinite one included, so it is
        // decided before the infinity hold below.
        if (isNumber(z) && !z.isComplex && z.isSame(0))
          return floatIfFloatOperand(ops, engine.Zero);
        const held = symbolicAtInfinity(ops);
        if (held !== undefined) return held ?? undefined;
        // Exact reductions (see `polylogReduce`). Evaluate the reduced form so
        // an inexact argument still numericizes (exactness contract). Some
        // reductions do not read the order (`Li₀(z) = z/(1 − z)`), so a float
        // order such as `0.0` must still make the result a float.
        const reduced = polylogReduce(engine, s, z);
        if (reduced !== undefined)
          return floatIfFloatOperand(
            ops,
            reduced.evaluate({ numericApproximation })
          );

        // Real s, z inside the series' disk of convergence, above machine
        // precision: Liₛ(z) = z·Φ(z,s,1) on the arbitrary-precision Lerch
        // series (`bigPolyLog`/`bigLerchPhi`), ahead of both double kernels
        // below — the integer-order one included, which does not follow
        // `ce.precision` (cortex-js/compute-engine#374). Like those kernels,
        // it answers only for a numeric request (`.N()`, or an inexact
        // operand): `evaluate()` of exact operands stays symbolic.
        if (
          shouldNumericize(numericApproximation, s, z) &&
          isNumber(s) &&
          !s.isComplex &&
          isNumber(z) &&
          !z.isComplex &&
          Math.abs(z.re) < 1 &&
          bignumPreferred(engine)
        ) {
          const big = bigPolyLog(
            engine,
            hurwitzOperand(engine, s),
            hurwitzOperand(engine, z),
            engine.precision
          );
          // `null`: the series cannot reach the digits (z near the rim);
          // declining beats the double kernels' 15 digits boxed as more.
          if (big === null) return undefined;
          if (big !== undefined) return boxBignumApprox(engine, big);
        }

        // Integer order s ≥ 2 (dilog/trilog/Li₄ …): the dedicated kernel,
        // accurate over the whole plane (`polylog`/`polylogComplex`).
        const sInt = asSmallInteger(s);
        if (sInt !== null && sInt >= 2)
          return shouldNumericize(numericApproximation, s, z)
            ? applyN([s, z], polylog, undefined, polylogComplex)
            : undefined;

        // Non-integer or negative order (cortex-js/compute-engine#340):
        // Liₛ(z) = z·Φ(z,s,1), the Lerch transcendent at base point a = 1
        // (`polylogOrderReal`/`polylogOrderComplex`, `numerics/polylog.ts`).
        // NaN where the underlying continuation declines → stays symbolic.
        return shouldNumericize(numericApproximation, s, z)
          ? applyN([s, z], polylogOrderReal, undefined, polylogOrderComplex)
          : undefined;
      }),
    },

    StieltjesGamma: {
      description:
        "Generalized Stieltjes constants γₙ(a), the Laurent coefficients of ζ(s, a) at s = 1: ζ(s, a) = 1/(s−1) + Σₙ (−1)ⁿ γₙ(a)(s−1)ⁿ/n!. StieltjesGamma(n) is γₙ = γₙ(1), and γ₀ is Euler's constant.",
      examples: [
        'StieltjesGamma(0)',
        'N(StieltjesGamma(1))',
        'N(StieltjesGamma(2, 1/2))',
      ],
      complexity: 8700,
      signature:
        '(n: broadcastable<integer>, a: broadcastable<number>?) -> number',
      parameters: {
        n: {
          description:
            'The index n, at least 0; a negative index stays unevaluated.',
          sample: '1',
        },
        a: {
          description:
            'The shift a, 1 by default; the value is `~oo` at a non-positive integer.',
          sample: '1/2',
        },
      },
      nanBehavior: 'propagate',
      evaluate: (ops, { numericApproximation, engine }) => {
        const [n, a] = ops;
        const order = asSmallInteger(n);
        if (order === null || order < 0) return undefined;

        // γₙ(a) has a pole at every nonpositive integer a, as ζ(s, a) does.
        if (a !== undefined && isNumber(a) && !a.isComplex) {
          // An exact operand is tested exactly: its big-decimal projection is
          // rounded to the working precision, so (−10³⁰ + 1)/10³⁰ projects
          // to −1 at 21 digits although it is not an integer.
          const integer = a.isExact
            ? a.isInteger === true
            : (a.bignumRe?.isInteger() ?? Number.isInteger(a.re));
          if (integer && a.re <= 0) return engine.ComplexInfinity;
        }

        // γ₀(a) = −ψ(a), so γ₀(1) = Euler's constant.
        if (order === 0) {
          if (a === undefined || (isNumber(a) && a.isSame(1)))
            return shouldNumericize(numericApproximation, ...ops)
              ? engine.symbol('EulerGamma').N()
              : engine.symbol('EulerGamma');
          const reduced = engine
            .function('Negate', [
              engine.function('PolyGamma', [engine.Zero, a]),
            ])
            .evaluate({ numericApproximation });
          if (!numericApproximation || isNumber(reduced)) return reduced;
        }

        // γₙ(1) = γₙ: the two-operand form reduces to the one-operand one.
        if (a !== undefined && isNumber(a) && a.isExact && a.isSame(1))
          return engine
            .function('StieltjesGamma', [n])
            .evaluate({ numericApproximation });

        if (!shouldNumericize(numericApproximation, ...ops)) return undefined;
        if (order > STIELTJES_MAX_ORDER) return undefined;
        if (a !== undefined && !isNumber(a)) return undefined;
        const re = a === undefined ? 1 : a.re;
        const im = a === undefined ? 0 : a.im;
        if (!Number.isFinite(re) || !Number.isFinite(im)) return undefined;

        // Real a > 0: the arbitrary-precision kernel follows `ce.precision`,
        // its Euler–Maclaurin remainder bounded. At machine precision it is
        // also used, at 17 digits, and rounded to a double: the double kernel
        // loses digits to cancellation as the order grows (about 7 digits are
        // left at n = 30). Complex a, and a < 0 where the value is complex,
        // use the double kernel at every precision.
        if (im === 0 && re > 0) {
          const machine = !bignumPreferred(engine);
          const big = bigStieltjesGamma(
            order,
            a === undefined ? [1n, 1n] : hurwitzOperand(engine, a),
            machine ? 17 : engine.precision,
            engine._deadlineFrame
          );
          if (big !== undefined)
            return machine
              ? engine.number(big.toNumber())
              : boxBignumApprox(engine, big);
          if (!machine) return undefined;
        }
        const z = stieltjesGammaComplex(order, new Complex(re, im));
        if (z === undefined) return undefined;
        return boxComplexResult(engine, z, im === 0 && re > 0);
      },
    },

    ClausenCl: {
      description:
        'Clausen function Clₙ(θ) of integer order n ≥ 1 and real θ: Im Liₙ(e^{iθ}) = Σ sin(kθ)/kⁿ for even n, Re Liₙ(e^{iθ}) = Σ cos(kθ)/kⁿ for odd n. A real θ follows the engine precision.',
      complexity: 8700,
      // Cl₁(θ) = −ln|2 sin(θ/2)| is +∞ at θ ≡ 0, so the result is `real`
      // only for a literal order ≥ 2. A non-real θ stays symbolic.
      signature:
        '(n: broadcastable<integer>, theta: broadcastable<real>) -> number',
      parameters: {
        n: {
          description:
            'The order n, at least 1; a smaller order stays unevaluated.',
          sample: '2',
        },
        theta: {
          description: 'The angle θ, in radians; Cl₁ is `+oo` at θ = 0.',
          sample: 'pi / 2',
        },
      },
      examples: ['[ClausenCl(2, 1), ClausenCl(3, 0), N(ClausenCl(2, 1))]'],
      nanBehavior: 'propagate',
      type: ([n, theta], context) => {
        const order = n === undefined ? undefined : operandLiteralValue(n);
        const t = numericTypeHandlerOnTypes([n, theta]);
        const real =
          order !== undefined && Number.isInteger(order) && order >= 2;
        return BoxedType.forResult(
          real && isSubtype(t, 'real') ? 'real' : 'number',
          context.engine._typeResolver
        );
      },
      evaluate: guardDigitsN(
        (ops, { numericApproximation, engine, expression }) => {
          const [n, theta] = ops;
          if (!isNumber(n) || n.isComplex) return undefined;
          const order = asSmallInteger(n);
          if (order === null || order < 1) return undefined;
          const even = order % 2 === 0;
          // A float operand makes the special values below floats (Cl₃(0.0) is
          // the float ζ(3), not `Zeta(3)`).
          const numericPoint = numericApproximation || hasFloatOperand(ops);

          // θ ≡ qπ (mod 2π) for an exact rational q ∈ (−1, 1]. Even orders
          // are odd in θ and odd orders are even in θ, so a negative q is
          // folded onto −q with `sign`.
          // Under `.N()` the operands arrive evaluated, so an exact 2π is
          // already the float 6.28…; the operand before evaluation (as `Sin`
          // reads it) keeps the multiple of π, so `.N()` agrees with
          // `evaluate()` at these points.
          const q =
            exactPiMultiple(theta) ??
            (isFunction(expression) && expression.nops === 2
              ? exactPiMultiple(expression.op2)
              : undefined);
          const sign = q !== undefined && q[0] < 0n && even ? -1 : 1;
          const point =
            q === undefined
              ? undefined
              : q[0] === 0n
                ? 'zero'
                : q[0] === q[1]
                  ? 'pi'
                  : q[1] === 2n * (q[0] < 0n ? -q[0] : q[0])
                    ? 'half-pi'
                    : q[1] === 3n && (q[0] === 1n || q[0] === -1n)
                      ? 'third-pi'
                      : q[1] === 3n && (q[0] === 2n || q[0] === -2n)
                        ? 'two-thirds-pi'
                        : undefined;

          // θ ≡ 0: Cl₁ is +∞, even orders vanish, odd orders are ζ(n).
          if (
            point === 'zero' ||
            (isNumber(theta) && !theta.isComplex && theta.isSame(0))
          ) {
            if (order === 1) return engine.PositiveInfinity;
            const value = even ? engine.Zero : engine.function('Zeta', [n]);
            return floatIfFloatOperand(
              ops,
              value.evaluate({ numericApproximation: numericPoint })
            );
          }

          // Cl_n(π) = 0 (even) or −η(n) (odd); Cl_n(π/2) = −2⁻ⁿ·η(n) (odd) and
          // β(n) (even, since sin(kπ/2) = (−1)ʲ at k = 2j+1; β(2) = G);
          // η(n) = (1 − 2¹⁻ⁿ)ζ(n), with η(1) = ln 2.
          const eta = (): Expression =>
            order === 1
              ? engine.function('Ln', [engine.number(2)])
              : engine
                  .number(1)
                  .sub(engine.number(2).pow(engine.number(1 - order)))
                  .mul(engine.function('Zeta', [n]));
          if (point === 'pi') {
            const value = even ? engine.Zero : eta().neg();
            return floatIfFloatOperand(
              ops,
              value.evaluate({ numericApproximation: numericPoint })
            );
          }
          if (point === 'half-pi') {
            const value = even
              ? engine.function('DirichletBeta', [n]).mul(sign)
              : eta()
                  .mul(engine.number(2).pow(engine.number(-order)))
                  .neg();
            return floatIfFloatOperand(
              ops,
              value.evaluate({ numericApproximation: numericPoint })
            );
          }

          // Cl₁(±π/3) = −ln|2 sin(π/6)| = 0: the zeros of Cl₁, where the
          // numeric kernel cannot give `ce.precision` correct digits.
          if (point === 'third-pi' && order === 1)
            return floatIfFloatOperand(ops, engine.Zero);
          // Cl₁(±2π/3) = −ln|2 sin(π/3)| = −ln(√3) = −ln(3)/2.
          if (point === 'two-thirds-pi' && order === 1)
            return floatIfFloatOperand(
              ops,
              engine
                .function('Ln', [engine.number(3)])
                .div(2)
                .neg()
                .evaluate({ numericApproximation: numericPoint })
            );

          if (!shouldNumericize(numericApproximation, n, theta))
            return undefined;
          // A real value carries `ce.precision` digits or the head stays unevaluated.
          if (isNumber(theta) && !theta.isComplex && bignumPreferred(engine)) {
            const big = bigClausen(
              engine,
              order,
              bigRealOperand(engine, theta),
              engine.precision
            );
            return big === undefined ? undefined : boxBignumApprox(engine, big);
          }
          return applyN([n, theta], clausen);
        }
      ),
    },

    Hypergeometric1F1: {
      description:
        'Kummer confluent hypergeometric function ₁F₁(a; b; z) = M(a, b, z).',
      wikidata: 'Q783948',
      complexity: 8700,
      // Every slot takes the carrier `complex | infinity`; an infinite
      // operand stays symbolic (`symbolicAtInfinity`); `NaN` propagates
      // (explicit: the carrier is not a subtype of `complex`); no
      // `canonical` handler, so a proven off-carrier operand is rejected
      // at boxing.
      signature:
        '(a: broadcastable<complex | infinity>, b: broadcastable<complex | infinity>, z: broadcastable<complex | infinity>) -> number',
      parameters: {
        a: { description: 'The numerator parameter.', sample: '1' },
        b: { description: 'The denominator parameter.', sample: '2' },
        z: {
          description: 'The argument; the value is 1 at z = 0.',
          sample: '1',
        },
      },
      examples: ['N(Hypergeometric1F1(1, 2, 1))', 'Hypergeometric1F1(2, 2, x)'],
      nanBehavior: 'propagate',
      type: (ops, context) =>
        BoxedType.forResult(
          numericTypeHandlerOnTypes(ops),
          context.engine._typeResolver
        ),
      evaluate: guardDigitsN((ops, { numericApproximation, engine }) => {
        // ₁F₁(a; b; 0) = 1 exactly
        const z = ops[2];
        if (isNumber(z) && !z.isComplex && z.isSame(0))
          return floatIfFloatOperand(ops, engine.One);
        const held = symbolicAtInfinity(ops);
        if (held !== undefined) return held ?? undefined;
        // ₁F₁(a; a; z) = eᶻ (DLMF 13.6.1), for an a that is not a
        // non-positive integer (where the series has no value).
        if (
          ops[0].isSame(ops[1]) &&
          !isNonPositiveIntegerLiteral(ops[0]) &&
          !isInfiniteOperand(ops[0])
        )
          return floatIfFloatOperand(
            ops,
            engine.function('Exp', [z]).evaluate({ numericApproximation })
          );
        return shouldNumericize(numericApproximation, ...ops)
          ? applyN(
              ops,
              hypergeometric1F1,
              (a, b, z) =>
                bigHypergeometric1F1(engine, a, b, z, engine.precision),
              hypergeometric1F1Complex
            )
          : undefined;
      }),
    },

    JacobiTheta: {
      description:
        'Jacobi theta function θⱼ(z, τ), j ∈ {1,2,3,4}, nome q = e^{iπτ} (Fungrim convention).',
      wikidata: 'Q17098064',
      complexity: 8800,
      // `j` is validated in the evaluate handler ('number' rather than
      // 'integer' so that rule-pattern wildcards — typed 'complex' — box).
      // The `z` and `τ` slots take the carrier `complex | infinity`; an
      // infinite operand stays symbolic (`symbolicAtInfinity`); `NaN`
      // propagates (explicit: those carriers are not subtypes of
      // `complex`); no `canonical` handler, so a proven off-carrier
      // operand is rejected at boxing.
      signature:
        '(j: number, z: broadcastable<complex | infinity>, tau: broadcastable<complex | infinity>, r: number?) -> number',
      parameters: {
        j: {
          description:
            'The index j of the function, 1, 2, 3 or 4; another value stays unevaluated.',
          sample: '3',
        },
        z: {
          description: 'The argument z; θ₃ and θ₄ have period 1 in z.',
          sample: '0',
        },
        tau: {
          description:
            'The lattice parameter τ, with Im(τ) > 0; the nome is q = e^{iπτ}.',
          sample: 'i',
        },
        r: {
          description:
            'The order of the derivative in z; only 0 is implemented, another order stays unevaluated.',
          sample: '0',
        },
      },
      examples: ['N(JacobiTheta(3, 0, i))'],
      nanBehavior: 'propagate',
      // The handler itself stays: deleting it would activate the
      // no-handler fallback, which derives a NARROWER type than this
      // constant claim. Only its SHAPE moved to `'types'` — the claim reads
      // no operand, so the flip changes nothing it derives.
      type: (_ops, context) =>
        BoxedType.forResult('number', context.engine._typeResolver),
      evaluate: (ops, { numericApproximation, engine }) => {
        // The index and the derivative order are validated first: an
        // invalid index, or an unimplemented order r > 0, leaves the
        // application symbolic at every z and τ, infinite ones included.
        const j = asSmallInteger(ops[0]);
        if (j === null || j < 1 || j > 4) return undefined;
        if (ops[3] !== undefined && !ops[3].isSame(0)) return undefined;
        const held = symbolicAtInfinity([ops[1], ops[2]]);
        if (held !== undefined) return held ?? undefined;
        if (!shouldNumericize(numericApproximation, ops[1], ops[2]))
          return undefined;
        // Above machine precision a finite z and a τ in the upper half-plane
        // give both parts of θⱼ(z, τ) at the digits asked for, or the head
        // stays unevaluated (`bigJacobiTheta` declines where it cannot reach
        // them).
        const [z, tau] = [ops[1], ops[2]];
        if (
          bignumPreferred(engine) &&
          isNumber(z) &&
          isNumber(tau) &&
          tau.im > 0 &&
          Number.isFinite(z.re) &&
          Number.isFinite(z.im) &&
          Number.isFinite(tau.re) &&
          Number.isFinite(tau.im)
        ) {
          const zv = bigComplexAt(engine, z.numericValue!);
          const tv = bigComplexAt(engine, tau.numericValue!);
          const big = bigJacobiTheta(
            engine,
            j as 1 | 2 | 3 | 4,
            zv.re,
            zv.im,
            tv.re,
            tv.im,
            engine.precision
          );
          if (big === undefined) return undefined;
          return engine.number(engine._inexactNumericValue(big));
        }
        return applyN(
          [ops[1], ops[2]],
          (z, tau) =>
            jacobiTheta(
              j as 1 | 2 | 3 | 4,
              engine.complex(z, 0),
              engine.complex(tau, 0)
            ),
          undefined,
          (z, tau) => jacobiTheta(j as 1 | 2 | 3 | 4, z, tau)
        );
      },
    },

    DedekindEta: {
      description: 'Dedekind eta function η(τ), Im(τ) > 0.',
      wikidata: 'Q1182161',
      complexity: 8800,
      // The carrier is `complex | infinity`. η is defined on the upper
      // half-plane, whose only point at infinity is the cusp `i·∞`, which
      // the engine spells `~oo` (`i·∞` boxes to `~oo`): `η(~oo) = 0`, the
      // Fungrim identity 6b9935. A real infinity lies
      // outside the domain, like every real τ, and stays symbolic as they
      // do. `NaN` propagates (explicit: the carrier is not a subtype of `complex`); no `canonical`
      // handler, so a proven off-carrier operand is rejected at boxing.
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        {
          description:
            'The point τ of the upper half-plane; a τ with Im(τ) ≤ 0 stays unevaluated.',
          sample: 'i',
        },
      ],
      examples: ['N(DedekindEta(i))'],
      nanBehavior: 'propagate',
      // The handler itself stays: deleting it would activate the
      // no-handler fallback, which derives a NARROWER type than this
      // constant claim. Only its SHAPE moved to `'types'` — the claim reads
      // no operand, so the flip changes nothing it derives.
      type: (_ops, context) =>
        BoxedType.forResult('number', context.engine._typeResolver),
      evaluate: ([tau], { numericApproximation, engine }) => {
        const point = infinitePoint(tau);
        if (point === '~oo') return engine.Zero;
        if (point !== undefined) return undefined;
        if (!shouldNumericize(numericApproximation, tau)) return undefined;
        // Above machine precision a τ in the upper half-plane has both parts
        // of η(τ) at the digits asked for, or the head stays unevaluated
        // (`bigDedekindEta` declines where it cannot reach them).
        if (
          bignumPreferred(engine) &&
          isNumber(tau) &&
          tau.isComplex &&
          tau.im > 0 &&
          Number.isFinite(tau.re) &&
          Number.isFinite(tau.im)
        ) {
          const value = bigComplexAt(engine, tau.numericValue!);
          const big = bigDedekindEta(
            engine,
            value.re,
            value.im,
            engine.precision
          );
          if (big === undefined) return undefined;
          return engine.number(engine._inexactNumericValue(big));
        }
        return applyN(
          [tau],
          (t) => dedekindEta(engine.complex(t, 0)),
          undefined,
          dedekindEta
        );
      },
    },

    EisensteinE: {
      description:
        'Normalized Eisenstein series Eₛ(τ) of even weight s ≥ 2, Im(τ) > 0.',
      complexity: 8800,
      // `s` is validated in the evaluate handler ('number' rather than
      // 'integer' so that rule-pattern wildcards — typed 'complex' — box; see
      // JacobiTheta). The `τ` slot takes the carrier `complex | infinity`,
      // with the same reading as `DedekindEta`'s: the cusp `i·∞` is spelled
      // `~oo` and `E_s(~oo) = 1` for a valid weight (the Fungrim identity
      // ad9ba2; the kernel already answered 1 there, by computing with the
      // nome q = 0), and a real infinity stays symbolic like every real τ.
      // `NaN` propagates (explicit); no
      // `canonical` handler, so a proven off-carrier operand is rejected
      // at boxing.
      signature:
        '(s: broadcastable<number>, tau: broadcastable<complex | infinity>) -> number',
      parameters: {
        s: {
          description:
            'The weight s, an even integer at least 2; another value stays unevaluated.',
          sample: '4',
        },
        tau: {
          description:
            'The point τ of the upper half-plane; a τ with Im(τ) ≤ 0 stays unevaluated.',
          sample: 'i',
        },
      },
      examples: ['N(EisensteinE(4, i))'],
      nanBehavior: 'propagate',
      // The handler itself stays: deleting it would activate the
      // no-handler fallback, which derives a NARROWER type than this
      // constant claim. Only its SHAPE moved to `'types'` — the claim reads
      // no operand, so the flip changes nothing it derives.
      type: (_ops, context) =>
        BoxedType.forResult('number', context.engine._typeResolver),
      evaluate: (ops, { numericApproximation, engine }) => {
        // The weight is validated first: an invalid weight leaves the
        // application symbolic at every τ, an infinite τ included.
        const s = asSmallInteger(ops[0]);
        if (s === null || s < 2 || s % 2 !== 0) return undefined;
        const point = infinitePoint(ops[1]);
        if (point === '~oo') return engine.One;
        if (point !== undefined) return undefined;
        if (!shouldNumericize(numericApproximation, ops[1])) return undefined;
        return applyN(
          [ops[1]],
          (tau) => eisensteinE(s, engine.complex(tau, 0)),
          undefined,
          (tau) => eisensteinE(s, tau)
        );
      },
    },

    ExpIntegralE: {
      description: [
        'Generalized exponential integral Eₙ(z) = ∫₁^∞ exp(−zt) t^(−n) dt for positive real z.',
        'Numeric evaluation supports real orders at positive real arguments',
        'and integer orders on the upper edge of the negative real cut.',
      ],
      signature:
        '(n: broadcastable<complex | infinity>, z: broadcastable<complex | infinity>) -> number',
      parameters: {
        n: { description: 'The order.', sample: '2' },
        z: { description: 'The argument.', sample: '1' },
      },
      complexity: 8000,
      examples: ['ExpIntegralE(3, 0)', 'N(ExpIntegralE(2, 1))'],
      nanBehavior: 'propagate',
      type: ([n, z], context) => {
        // Zero can be a pole. Negative arguments can have a nonzero
        // imaginary part even for positive integer orders.
        const real =
          n &&
          z &&
          isSubtype(n.type, 'real') &&
          isSubtype(z.type, 'real') &&
          signOfType(z.type) === 'positive';
        return BoxedType.forResult(
          real ? 'real' : 'number',
          context.engine._typeResolver
        );
      },
      evaluate: guardDigitsN(([n, z], { engine, numericApproximation }) => {
        if (!isNumber(n) || !n.isFinite || n.isComplex || !isNumber(z))
          return undefined;
        if (infinitePoint(z) === '+oo') return engine.Zero;
        if (!z.isFinite || z.isComplex) return undefined;
        if (z.isSame(0)) {
          if (n.isSame(1)) return engine.PositiveInfinity;
          if (n.isGreater(1))
            return floatIfFloatOperand(
              [n, z],
              engine.One.div(n.sub(engine.One))
            );
          if (n.isInteger) return engine.ComplexInfinity;
          return undefined;
        }
        if (!shouldNumericize(numericApproximation, n, z)) return undefined;

        // Eₙ(z) = z^(n−1) Γ(1−n,z). Keep both factors at working
        // precision until after scaling. Bound the order as for Γ on the cut.
        const order = bigRealOperand(engine, n);
        if (order.abs().gt(10_000)) return undefined;
        const p = engine.precision + 12;
        const s = BigDecimal.ONE.sub(order, p);
        const x = bigRealOperand(engine, z);
        if (x.isNegative()) {
          if (!n.isInteger) return undefined;
          const g = bigIncompleteGammaUpperNegative(engine, s, x, p);
          if (!g) return undefined;
          const scale = x.pow(s.neg(), p);
          const re = g.re.mul(scale).toPrecision(engine.precision);
          const im = g.im.mul(scale).toPrecision(engine.precision);
          return engine.number(
            engine._inexactNumericValue(im.isZero() ? re : { re, im })
          );
        }
        const g = bigIncompleteGammaUpper(engine, s, x, p);
        if (!g.isFinite() || g.isZero()) return undefined;
        const value = g.mul(x.pow(s.neg(), p)).toPrecision(engine.precision);
        return boxBignumApprox(engine, value);
      }),
    },

    ExpIntegralEi: {
      description: 'Exponential integral Ei(x) = PV ∫_{−∞}^x eᵗ/t dt.',
      wikidata: 'Q1419948',
      complexity: 7500,
      // The carrier is every number except NaN: Ei has a value at every
      // finite complex point (`Ei(0) = −∞`: the real part diverges while
      // the imaginary part stays bounded, the `Ln(0)` convention) and at
      // the signed infinities (`Ei(+∞) = +∞`, `Ei(−∞) = 0`, both verified
      // numerically: Ei(100) = 2.7·10⁴¹, Ei(−100) = −3.7·10⁻⁴⁶). At `~oo`
      // there is no value — `Ei(z) ≈ e^z/z` grows to the right and decays
      // to the left — so the answer is `NaN`. `NaN` propagates (explicit: the carrier is not a subtype
      // of `complex`); no `canonical` handler, so a proven off-carrier
      // operand is rejected at boxing.
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        {
          description:
            'The argument; the value is `-oo` at 0, `+oo` at `+oo` and 0 at `-oo`.',
          sample: '1',
        },
      ],
      examples: ['N(ExpIntegralEi(1))', 'ExpIntegralEi(0)'],
      nanBehavior: 'propagate',
      // An argument on the EXTENDED real line maps to a value on the
      // extended real line: `Ei(0) = −∞` and `Ei(+∞) = +∞` are infinite, so
      // the claim has to spell the signed infinities out — the bare name
      // `real` denotes the finite reals and would exclude both. A finite
      // complex argument → finite complex value.
      //
      // An argument that can be real or complex (`ln(r)` of a real `r`) has
      // a value of either kind, and the complex kernel gives `~oo` when the
      // value is too large for a double. A type that admits NaN or `~oo`,
      // where the value is NaN, gives `number`.
      type: ([x], context) => {
        if (!x)
          return BoxedType.forResult('number', context.engine._typeResolver);
        const t = broadcastOperandType(x);
        const extendedReal = typeFact(t, EXTENDED_REAL_TYPE);
        if (extendedReal === false)
          return BoxedType.forResult(
            x.facts.finite === true ? 'complex' : 'number',
            context.engine._typeResolver
          );
        if (extendedReal === true)
          return BoxedType.forResult(
            EXTENDED_REAL_TYPE,
            context.engine._typeResolver
          );
        return BoxedType.forResult(
          isSubtype(t, COMPLEX_OR_SIGNED_INFINITY_TYPE)
            ? COMPLEX_OR_INFINITY_TYPE
            : 'number',
          context.engine._typeResolver
        );
      },
      evaluate: ([x], { numericApproximation, engine: ce }) => {
        if (!isNumber(x)) return undefined;
        // Exact special values, answered on both routes.
        const point = infinitePoint(x);
        if (point === '+oo') return ce.PositiveInfinity;
        if (point === '-oo') return ce.Zero;
        // No limit at `~oo`: the indeterminate form.
        if (point !== undefined) return ce.NaN;
        if (!x.isComplex && x.isSame(0)) return ce.NegativeInfinity;
        if (!shouldNumericize(numericApproximation, x)) return undefined;
        // Above machine precision a real argument has the digits asked for or
        // the head stays unevaluated; complex arguments use the E₁-based
        // double kernel.
        if (bignumPreferred(ce) && !x.isComplex && !Number.isNaN(x.re)) {
          const value = bigExpIntegralEi(
            ce,
            bigRealOperand(ce, x),
            ce.precision
          );
          return value === undefined ? undefined : boxBignumApprox(ce, value);
        }
        // Real args use the machine kernel; complex args the E₁-based kernel.
        return applyN([x], expIntegralEi, undefined, expIntegralEiComplex);
      },
    },

    LogIntegral: {
      description: 'Logarithmic integral li(x) = PV ∫₀ˣ dt/ln t = Ei(ln x).',
      wikidata: 'Q1350206',
      complexity: 7500,
      // The carrier is every number except NaN. On the non-negative real
      // axis li has the values below (`li(1) = −∞` is the pole, from both
      // sides; `li(+∞) = +∞`, li(10⁶) = 78628). `li(−∞)`: `li(x) =
      // Ei(ln x)` and `ln(−x) = ln x + iπ`, so both components of
      // `Ei(ln x + iπ) ≈ −e^(ln x)/ln x · (1 − iπ/ln x)` diverge
      // (li(−10⁴) = −1067 + 428i), an infinite value in a non-real
      // direction, which the engine spells `~oo`. At
      // `~oo` there is no value (`ln(~oo) = ~oo` and `Ei(~oo)` has none):
      // `NaN`. A negative or non-real FINITE
      // argument stays symbolic (no kernel on that side of the axis, a
      // capability gap). `NaN` propagates (explicit: the carrier is not a
      // subtype of `complex`); no `canonical` handler, so a proven
      // off-carrier operand is rejected at boxing.
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        {
          description:
            'The argument; the value is 0 at 0 and `-oo` at 1, and a negative or non-real number stays unevaluated.',
          sample: '10',
        },
      ],
      examples: ['N(LogIntegral(10))', 'LogIntegral(1)'],
      nanBehavior: 'propagate',
      // li is real-valued only on the NON-NEGATIVE real axis, and there it
      // can be infinite: li(0) = 0, li(1) = −∞ (the pole), li(+∞) = +∞. So
      // the EXTENDED real line is the narrowest claim available on that
      // half-line — the bare name `real` denotes the finite reals and would
      // exclude the pole — and `real` alone is not claimable at all without
      // also proving x ≠ 1. Everywhere else the old unconditional `real` result
      // was wrong: for a negative real x, li(x) = Ei(ln x) with ln x complex,
      // so the value is complex, and `LogIntegral(NaN)` numericizes to NaN,
      // which `real` does not admit either. The gate narrows only on a proven
      // non-negative real, so an operand whose type decides neither realness
      // nor sign keeps the wide `number` — the non-finite typing convention.
      //
      // The claim is per-element: `LogIntegral` is broadcastable. The sign
      // fact describes the OPERAND as a whole, so it answers for the result
      // only when the operand is itself the single value being mapped — a
      // scalar. Every other operand takes its per-element sign from the
      // unwrapped element type: a collection (`list<real<0..>>`), and also a
      // `broadcastable<T>` operand, whose `collection` fact is `undefined`
      // because whether it is a collection is exactly what is not known.
      // Reading the operand's own sign there answers `undefined` for the
      // whole collection and needlessly widens `broadcastable<real<0..>>` to
      // `broadcastable<number>`.
      type: ([x], context) => {
        if (x === undefined)
          return BoxedType.forResult('number', context.engine._typeResolver);
        const t = broadcastOperandType(x);
        // EXTENDED realness: `li(+∞) = +∞` is on the half-line the claim
        // covers, and a `+oo` argument does not match the bare (finite)
        // name `real`.
        if (!isSubtype(t, EXTENDED_REAL_TYPE))
          return BoxedType.forResult('number', context.engine._typeResolver);
        const scalar =
          x.facts.collection === false &&
          !factsOf(x.type).tupleShaped &&
          t === x.type;
        const sgn = scalar ? x.facts.sgn : signOfType(t);
        return BoxedType.forResult(
          nonNegativeSign(sgn) === true ? EXTENDED_REAL_TYPE : 'number',
          context.engine._typeResolver
        );
      },
      evaluate: ([x], { numericApproximation, engine: ce }) => {
        if (!isNumber(x)) return undefined;
        const point = infinitePoint(x);
        if (point === '+oo') return ce.PositiveInfinity;
        if (point === '-oo') return ce.ComplexInfinity;
        // No limit at `~oo`: the indeterminate form.
        if (point !== undefined) return ce.NaN;
        // li is real only for x ≥ 0; stay symbolic for complex/negative.
        if (x.isComplex || x.isNegative) return undefined;
        if (x.isSame(0)) return floatIfFloatOperand([x], ce.Zero);
        if (x.isSame(1)) return ce.NegativeInfinity;
        if (!shouldNumericize(numericApproximation, x)) return undefined;
        if (bignumPreferred(ce) && !Number.isNaN(x.re)) {
          const value = bigLogIntegral(ce, bigRealOperand(ce, x), ce.precision);
          return value === undefined ? undefined : boxBignumApprox(ce, value);
        }
        return applyN([x], logIntegral);
      },
    },
  },
  {
    ChebyshevT: orthogonalPolynomialDefinition(
      'ChebyshevT',
      'Chebyshev polynomial of the first kind Tₙ(x), with Tₙ(cos θ) = cos(nθ). ' +
        'T₋ₙ = Tₙ.',
      'Q620196',
      'The degree n; a negative degree gives T₋ₙ = Tₙ. A non-integer degree stays unevaluated.',
      ['ChebyshevT(3, x)', 'ChebyshevT(3, 1/2)']
    ),
    ChebyshevU: orthogonalPolynomialDefinition(
      'ChebyshevU',
      'Chebyshev polynomial of the second kind Uₙ(x), with Uₙ(cos θ) = sin((n+1)θ)/sin θ. ' +
        'U₋₁ = 0 and U₋ₙ = −Uₙ₋₂.',
      'Q620196',
      'The degree n; a negative degree gives U₋₁ = 0 and U₋ₙ = −Uₙ₋₂. A non-integer degree stays unevaluated.',
      ['ChebyshevU(2, x)']
    ),
    LegendreP: orthogonalPolynomialDefinition(
      'LegendreP',
      'Legendre polynomial Pₙ(x), with P₀ = 1, P₁ = x and (n+1)Pₙ₊₁ = (2n+1)x Pₙ − n Pₙ₋₁. ' +
        'P₋ₙ = Pₙ₋₁. With three arguments, the associated Legendre function ' +
        'Pₙᵐ(x) = (−1)ᵐ (1 − x²)^(m/2) dᵐPₙ(x)/dxᵐ of an integer order m, with the Condon–Shortley phase ' +
        "(Mathematica's LegendreP[n, m, x]): LegendreP(n, 0, x) = LegendreP(n, x), " +
        'Pₙ⁻ᵐ = (−1)ᵐ (n−m)!/(n+m)! Pₙᵐ, and Pₙᵐ = 0 for m > n.',
      'Q215405',
      'The degree n; a negative degree gives P₋ₙ = Pₙ₋₁. A non-integer degree stays unevaluated.',
      ['LegendreP(2, x)', 'LegendreP(2, 1, x)', 'LegendreP(2, 1, 0.5)']
    ),
    SphericalHarmonicY: SPHERICAL_HARMONIC_Y,
    HermiteH: orthogonalPolynomialDefinition(
      'HermiteH',
      "Hermite polynomial Hₙ(x) of the physicists' convention, with H₀ = 1, H₁ = 2x and Hₙ₊₁ = 2x Hₙ − 2n Hₙ₋₁. " +
        'A negative or non-integer degree stays unevaluated.',
      'Q1047256',
      'The degree n, at least 0; a negative or non-integer degree stays unevaluated.',
      ['HermiteH(2, x)']
    ),
    LaguerreL: orthogonalPolynomialDefinition(
      'LaguerreL',
      'Laguerre polynomial Lₙ(x) = Σₖ (−1)ᵏ C(n, k) xᵏ/k!; with three arguments, ' +
        'the generalized Laguerre polynomial Lₙ⁽ᵃ⁾(x) = Σₖ (−1)ᵏ C(n+a, n−k) xᵏ/k!, ' +
        'with LaguerreL(n, 0, x) = LaguerreL(n, x). ' +
        'A negative or non-integer degree stays unevaluated.',
      'Q1366960',
      'The degree n, at least 0; a negative or non-integer degree stays unevaluated.',
      ['LaguerreL(2, x)', 'LaguerreL(2, a, x)', 'LaguerreL(3, 1/2, 2)']
    ),
  },
];

/**
 * The definition of an orthogonal polynomial `kind(n, x)` of an integer
 * degree n (`numerics/orthogonal-polynomials.ts`); `LaguerreL(n, a, x)` is
 * the generalized Laguerre polynomial Lₙ⁽ᵃ⁾(x), and `LaguerreL(n, 0, x)` is
 * `LaguerreL(n, x)`.
 *
 * - A number x (and a number a) that is a float, or any number under `N()`,
 *   gives the value of the three-term recurrence.
 * - An exact rational x (and an exact rational a) gives the exact rational
 *   value.
 * - Any other x gives the expanded polynomial in x, up to the degree
 *   `MAX_EXACT_DEGREE`; under `N()` with numeric coefficients. A parameter a
 *   that is not an exact rational makes the coefficients polynomials in a,
 *   expanded up to the degree `MAX_SYMBOLIC_PARAMETER_DEGREE`.
 * - A degree that is not an integer (`HermiteH(5/2, x)`, which is not a
 *   polynomial), that is not a literal, or that has no value
 *   (`normalizedDegree()`), leaves the call unevaluated.
 */
function orthogonalPolynomialDefinition(
  kind: OrthogonalPolynomial,
  description: string,
  wikidata: string,
  degreeDescription: string,
  examples: string[]
): OperatorDefinition {
  const generalized = kind === 'LaguerreL' || kind === 'LegendreP';
  const xDescription =
    'The point; a number gives the value, a symbol or an expression the expanded polynomial in it.';
  return {
    description,
    wikidata,
    complexity: 8000,
    // The degree is a real so that a non-integer degree boxes and the call
    // stays unevaluated, rather than being a type error.
    signature: generalized
      ? '(degree: broadcastable<real>, broadcastable<complex>, broadcastable<complex>?) -> number'
      : '(degree: broadcastable<real>, x: broadcastable<complex>) -> number',
    parameters: generalized
      ? [
          { description: degreeDescription, sample: '3' },
          {
            description:
              kind === 'LegendreP'
                ? 'With two arguments, the point x; with three, the order m of the associated Legendre function Pₙᵐ, an integer.'
                : 'With two arguments, the point x; with three, the parameter a of the generalized polynomial Lₙ⁽ᵃ⁾.',
            sample: '1/2',
          },
          { description: xDescription, sample: '1/2' },
        ]
      : {
          degree: { description: degreeDescription, sample: '3' },
          x: { description: xDescription, sample: '1/2' },
        },
    examples,
    nanBehavior: generalized
      ? ['reject', 'propagate', 'propagate']
      : ['reject', 'propagate'],
    type: (ops, context) =>
      kind === 'LegendreP' && ops.length === 3
        ? associatedLegendreType(ops, context)
        : BoxedType.forResult(
            numericTypeHandlerOnTypes(ops),
            context.engine._typeResolver
          ),
    evaluate: guardDigitsN((ops, options) => {
      if (kind === 'LegendreP' && ops.length === 3)
        return evaluateAssociatedLegendre(ops, options);
      const { numericApproximation, engine: ce } = options;
      const n = ops[0];
      const x = ops[ops.length - 1];
      const a = ops.length === 3 ? ops[1] : undefined;
      // Lₙ⁽⁰⁾ = Lₙ, also for a degree that does not evaluate; an integer
      // literal degree takes the exact path below.
      const unevaluated = () =>
        a !== undefined && isNumber(a) && a.isExact && a.isSame(0)
          ? ce.function(kind, [n, x])
          : undefined;
      if (!isNumber(n)) return unevaluated();
      const degree = asSmallInteger(n);
      if (degree === null) return unevaluated();
      const normal = normalizedDegree(kind, degree);
      if (normal === undefined) return unevaluated();

      if (
        ops.every(isNumber) &&
        shouldNumericize(numericApproximation, ...ops)
      ) {
        if (normal.degree > MAX_NUMERIC_DEGREE) return undefined;
        if (a !== undefined)
          return applyN(
            [n, a, x],
            (n, a, x) => orthogonalPolynomial(kind, n, x, a),
            // `null`: a value that cannot be vouched for (the explicit sum of
            // a < −1 cancels past its guard digits) stays unevaluated.
            (n, a, x) => {
              const v = bigOrthogonalPolynomial(
                kind,
                n.toNumber(),
                x,
                ce.precision,
                a
              );
              return v.isNaN() ? null : v;
            },
            (n, a, z) => orthogonalPolynomialComplex(kind, n.re, z, a)
          );
        return applyN(
          [n, x],
          (n, x) => orthogonalPolynomial(kind, n, x),
          (n, x) =>
            bigOrthogonalPolynomial(kind, n.toNumber(), x, ce.precision),
          (n, z) => orthogonalPolynomialComplex(kind, n.re, z)
        );
      }

      const rationalA =
        a !== undefined && isNumber(a) && a.isExact ? asRational(a) : undefined;
      const symbolicA = a !== undefined && rationalA === undefined;
      if (symbolicA && normal.degree > MAX_SYMBOLIC_PARAMETER_DEGREE)
        return undefined;
      if (normal.degree > MAX_EXACT_DEGREE) return undefined;
      if (normal.sign === 0) return floatIfFloatOperand([n, x], ce.Zero);
      const sign = BigInt(normal.sign);
      const operands = a === undefined ? [n] : [n, a];

      if (symbolicA) {
        // Σₖ Σᵢ (aₖᵢ/n!) aⁱ xᵏ: the coefficients of xᵏ are polynomials in a.
        const { numerators, denominator } = generalizedLaguerreInAlpha(
          normal.degree
        );
        const terms: Expression[] = [];
        numerators.forEach((poly, k) =>
          poly.forEach((c, i) => {
            if (c === 0n) return;
            const factors: Expression[] = [
              floatIfFloatOperand(
                [...operands, x],
                ce.number([c, denominator])
              )!,
            ];
            if (i > 0)
              factors.push(
                i === 1 ? a! : ce.function('Power', [a!, ce.number(i)])
              );
            if (k > 0)
              factors.push(
                k === 1 ? x : ce.function('Power', [x, ce.number(k)])
              );
            terms.push(
              factors.length === 1
                ? factors[0]
                : ce.function('Multiply', factors)
            );
          })
        );
        const polynomial = ce.function('Add', terms);
        if (numericApproximation) return polynomial.N();
        return isNumber(x) || isNumber(a!) ? polynomial.evaluate() : polynomial;
      }

      const { numerators, denominator } = orthogonalPolynomialCoefficients(
        kind,
        normal.degree,
        rationalA === undefined
          ? undefined
          : [BigInt(rationalA[0]), BigInt(rationalA[1])]
      );

      // An exact rational x = p/q: Σₖ aₖ pᵏ qⁿ⁻ᵏ / (D qⁿ), by Horner's rule
      // in p.
      const q = isNumber(x) && x.isExact ? asRational(x) : undefined;
      if (q !== undefined) {
        const p = BigInt(q[0]);
        const d = BigInt(q[1]);
        let sum = 0n;
        let dPower = 1n;
        for (let k = numerators.length - 1; k >= 0; k--) {
          sum = sum * p + numerators[k] * dPower;
          dPower *= d;
        }
        // `dPower` is now d^(degree + 1)
        return ce.number([sign * sum * d, denominator * dPower]);
      }

      // Any other x: the polynomial Σₖ (aₖ/D) xᵏ.
      const terms: Expression[] = [];
      numerators.forEach((c, k) => {
        if (c === 0n) return;
        // A float degree makes the coefficients floats.
        const coefficient = floatIfFloatOperand(
          operands,
          ce.number([sign * c, denominator])
        )!;
        if (k === 0) terms.push(coefficient);
        else
          terms.push(
            ce.function('Multiply', [
              coefficient,
              k === 1 ? x : ce.function('Power', [x, ce.number(k)]),
            ])
          );
      });
      const polynomial = ce.function('Add', terms);
      // An exact number that is not rational (√2, 1 + i) folds.
      if (numericApproximation) return polynomial.N();
      return isNumber(x) ? polynomial.evaluate() : polynomial;
    }),
  };
}

/**
 * Exact closed-form reductions for `PolyLog(s, z)`, or `undefined` when none
 * applies (the numeric kernel then takes over). All identities are verified
 * against mpmath. The returned expression is *unevaluated* — the caller
 * evaluates it (so an inexact argument numericizes per the exactness
 * contract).
 *
 *   Liₛ(0) = 0                 (any s)
 *   Li₁(z)  = −ln(1 − z)
 *   Li₀(z)  = z/(1 − z)
 *   Li₋₁(z) = z/(1 − z)²
 *   Liₛ(1)  = ζ(s)             (Re s > 1; ~∞ for Re s < 1; unevaluated on
 *                                  Re s = 1, s ≠ 1, where it has no value)
 *   Liₛ(−1) = (2^{1−s} − 1) ζ(s)   (any s with |s − 1| ≥ 1e−6, the
 *                                  Dirichlet eta identity)
 *   Li₋ₙ(z) = z·Σₖ A(n,k) zᵏ / (1 − z)ⁿ⁺¹   (2 ≤ n ≤ 12, a number z ≠ 1;
 *                                  A(n,k) are the Eulerian numbers)
 *   Li₂(1/2), Li₃(1/2), Li₂(2)   (the closed forms below)
 */
function polylogReduce(
  engine: IComputeEngine,
  s: Expression,
  z: Expression
): Expression | undefined {
  // Liₛ(0) = 0 (for any order).
  if (isNumber(z) && !z.isComplex && z.isSame(0))
    return floatIfFloatOperand([s, z], engine.Zero);

  const sInt = asSmallInteger(s);

  // Order-specific elementary forms, valid for all z (symbolic or numeric).
  const oneMinusZ = (): Expression =>
    engine.function('Subtract', [engine.One, z]);
  if (sInt === 1) {
    // For an exact rational z with 0 < 1 − z < 1, −ln(1 − z) = ln(1/(1 − z)),
    // a logarithm with a positive value: `Li₁(1/2)` is ln 2, not −ln(1/2).
    if (isNumber(z) && z.isExact && asRational(z) !== undefined) {
      const w = engine.One.sub(z);
      if (w.re > 0 && w.re < 1) return engine.function('Ln', [w.inv()]);
    }
    return engine.function('Ln', [oneMinusZ()]).neg();
  }
  if (sInt === 0) return engine.function('Divide', [z, oneMinusZ()]);
  if (sInt === -1)
    return engine.function('Divide', [
      z,
      engine.function('Power', [oneMinusZ(), engine.number(2)]),
    ]);

  // z = 1: Liₛ(1) = ζ(s) for Re s > 1. Below it Liₛ(z) ~ Γ(1 − s)(−ln z)ˢ⁻¹
  // as z → 1 diverges for Re s < 1, so a number order with Re s < 1 is a
  // complex infinity, as the orders 1, 0 and −1 are above. On Re s = 1,
  // s ≠ 1, that term has the modulus |Γ(1 − s)| and no limit: the value is
  // bounded and does not exist, so the call stays unevaluated. So does an
  // order whose real part is not known to exceed 1.
  if (isNumber(z) && !z.isComplex && z.isSame(1)) {
    if (isNumber(s)) {
      // A real order is compared exactly: `s.re` is a double, which is 1 for
      // an exact order within one rounding step of 1.
      const [above, below] =
        s.im === 0
          ? [s.isGreater(1) === true, s.isLess(1) === true]
          : [s.re > 1, s.re < 1];
      if (above) return engine.function('Zeta', [s]);
      return below ? engine.ComplexInfinity : undefined;
    }
    return s.isGreater(1) === true ? engine.function('Zeta', [s]) : undefined;
  }

  // z = −1, any remaining order: the Dirichlet eta identity
  // Liₛ(−1) = (2^{1−s} − 1) ζ(s) = −η(s), valid for every s (not only an
  // integer one). Close to s = 1 the identity multiplies a factor near 0 by
  // ζ(s) near its pole, and evaluating it numerically loses about
  // −log₁₀|s − 1| digits of the working precision: `PolyLog(1.000000000001,
  // -1).N()` came out as −0.6931471810004 against −0.6931471805601. There
  // the numeric kernel, which has no such cancellation, answers instead.
  const nearOrderOne = isNumber(s) && Math.hypot(s.re - 1, s.im) < 1e-6;
  if (isNumber(z) && !z.isComplex && z.isSame(-1) && !nearOrderOne)
    return engine.function('Multiply', [
      engine.function('Subtract', [
        engine.function('Power', [
          engine.number(2),
          sInt !== null
            ? engine.number(1 - sInt)
            : engine.function('Subtract', [engine.One, s]),
        ]),
        engine.One,
      ]),
      engine.function('Zeta', [s]),
    ]);

  // The classical values at 1/2 and 2 (DLMF §25.12): Landen's
  // Li₂(1/2) = π²/12 − ln²2/2, Li₃(1/2) = 7ζ(3)/8 − π² ln 2/12 + ln³2/6,
  // and Li₂(2) = π²/4 − iπ ln 2 (the value on the cut z > 1 that the numeric
  // kernels give, Im < 0).
  if (
    (sInt === 2 || sInt === 3) &&
    asRational(z) !== undefined &&
    isNumber(z) &&
    z.isExact &&
    !shadowsLibraryName(engine, 'Pi')
  ) {
    const ln2 = engine.function('Ln', [engine.number(2)]);
    const pi2 = engine.Pi.pow(2);
    if (z.isSame(engine.number([1, 2]))) {
      return sInt === 2
        ? pi2.div(engine.number(12)).sub(ln2.pow(2).div(engine.number(2)))
        : engine
            .function('Zeta', [engine.number(3)])
            .mul(engine.number([7, 8]))
            .sub(pi2.mul(ln2).div(engine.number(12)))
            .add(ln2.pow(3).div(engine.number(6)));
    }
    if (sInt === 2 && z.isSame(2))
      return pi2.div(engine.number(4)).sub(engine.I.mul(engine.Pi).mul(ln2));
  }

  // A negative integer order −n, 2 ≤ n ≤ EULERIAN_MAX_ORDER, and a number
  // z (z = 1 took its own value above): the rational closed form
  //   Li₋ₙ(z) = z·Σₖ A(n,k) zᵏ / (1 − z)ⁿ⁺¹,
  // with the Eulerian numbers A(n,k) (`eulerianRow`). An exact z gives an
  // exact value (`PolyLog(-2, 1/2)` is 6). A symbolic z stays symbolic
  // rather than turn into a large rational function.
  if (
    sInt !== null &&
    sInt <= -2 &&
    sInt >= -EULERIAN_MAX_ORDER &&
    isNumber(z)
  ) {
    const a = eulerianRow(-sInt);
    return engine.function('Divide', [
      engine.function(
        'Add',
        a.map((ak, k) =>
          engine.function('Multiply', [
            engine.number(ak),
            engine.function('Power', [z, engine.number(k + 1)]),
          ])
        )
      ),
      engine.function('Power', [oneMinusZ(), engine.number(1 - sInt)]),
    ]);
  }
  return undefined;
}

const orthogonalService = {
  arity: 2,
  threadable: true,
  boundedOrder: true,
  result: 'scalar',
} as const;

registerSymbolicServices(SPECIAL_FUNCTIONS_LIBRARY, {
  ChebyshevT: orthogonalService,
  ChebyshevU: orthogonalService,
  LegendreP: orthogonalService,
  HermiteH: orthogonalService,
  LaguerreL: orthogonalService,
});
