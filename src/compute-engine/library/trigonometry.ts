import { factsOf } from '../../common/type/facts.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import { BigDecimal } from '../../big-decimal/index.js';

import {
  euclideanNormType,
  machineScaledNorm,
  pointLiteralComponents,
  pointNormBroadcasts,
  pointNormType,
} from './utils.js';
import {
  absentTransformerOperandError,
  bignumPreferred,
  boxBignumResult,
  reduceTransformerOperand,
} from '../boxed-expression/utils.js';
import {
  asFloat,
  floatIfFloatOperand,
  hasFloatOperand,
} from '../boxed-expression/float-result.js';
import { flatten } from '../boxed-expression/flatten.js';
import { exactOperandSource } from '../boxed-expression/exact-operand.js';
import { isTransitivelyPure } from '../boxed-expression/transitive-purity.js';
import {
  checkArity,
  nonNumericOperandError,
  validateArguments,
} from '../boxed-expression/validate.js';
import { isOperatorDef } from '../boxed-expression/definition-guards.js';
import {
  arctan2AtInfinity,
  compositionValue,
  constructibleValues,
  evalTrig,
  halfTurnAngle,
  hyperbolicExactValue,
  inverseTrigBigDecimalValue,
  processInverseFunction,
  radiansToAngle,
  trigSign,
} from '../boxed-expression/trigonometry.js';

import {
  apply,
  apply2,
  applyOnImaginaryAxis,
  shouldNumericize,
} from '../boxed-expression/apply.js';

import {
  reducedRational,
  reducedRationalFromDecimal,
} from '../numerics/rationals.js';
import type {
  OperatorDefinition,
  SymbolDefinitions,
  IComputeEngine,
} from '../global-types.js';
import type { Expression } from '../types-expression.js';
import type {
  OperandDescriptor,
  TypeHandlerContext,
} from '../types-definitions.js';
import type { Type } from '../../common/type/types.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import { infinitePoint } from '../boxed-expression/infinite-point.js';
import { typeFact } from '../boxed-expression/operand-descriptor.js';
import { isSubtype } from '../../common/type/subtype.js';
import { nonNegativeSign } from '../boxed-expression/sgn.js';
import { EXTENDED_REAL_TYPE } from '../../common/type/primitive.js';
import { parseType } from '../../common/type/parse.js';
import { isTuple, isTupleShapedType } from '../collection-utils.js';
import { libraryFunction, shadowsLibraryName } from '../library-shadowing.js';
// Every `type` handler in this file is on the `'types'` (operand-descriptor)
// shape, so the helpers all come from the descriptor-shape module. The
// `OnTypes` suffixes are kept while the expression-shape module still
// exports the same names, so that the two shapes read apart at a glance.
import {
  broadcastOperandType,
  numericTypeHandler as numericTypeHandlerOnTypes,
  elementaryFunctionType as elementaryFunctionTypeOnTypes,
  extendedElementaryFunctionType,
  boundedInverseTrigType as boundedInverseTrigTypeOnTypes,
  operandSgn as operandSgnOnTypes,
  hasErrorTypedOperand,
  iv,
  type RealDomain,
} from './type-handlers.js';
import { trigExpand, trigToExp, trigReduce } from '../symbolic/trig-rewrite.js';
import { angularChainFactor } from '../symbolic/angular-unit.js';
import {
  exactUnitConversion,
  getUnitScale,
  isAngularUnit,
} from './unit-data.js';
import { isExactConstantExpression } from '../boxed-expression/compare.js';
import {
  bigFresnelC,
  bigFresnelS,
  bigSinc,
  cosIntegral,
  coshIntegral,
  fresnelC,
  fresnelS,
  sinc,
  sinhIntegral,
  sinIntegral,
} from '../numerics/special-functions.js';
import {
  sinIntegralComplex,
  cosIntegralComplex,
  sinhIntegralComplex,
  coshIntegralComplex,
} from '../numerics/numeric-complex.js';
import {
  fresnelCComplex,
  fresnelSComplex,
  sincComplex,
  sincImaginaryAxis,
} from '../numerics/sinc-fresnel-complex.js';
import { guardDigitsN } from './exact-operands-under-n.js';
import { bigRealOperand, boxBignumApprox } from './arithmetic.js';
import {
  bigCoshIntegral,
  bigCosIntegral,
  bigSinhIntegral,
  bigSinIntegral,
} from '../numerics/trigonometric-integral-big.js';

/**
 * `kernel(|t|)` of a real `t` ≠ 0 above machine precision, as `Ci` and `Chi`
 * take it: the principal value `f(−x) = f(x) + iπ` for a negative `t`. The
 * call stays unevaluated (`undefined`) where the kernel declines.
 */
function bigPrincipalValue(
  ce: IComputeEngine,
  t: BigDecimal,
  kernel: (
    ce: IComputeEngine,
    x: BigDecimal,
    prec: number
  ) => BigDecimal | undefined
): Expression | undefined {
  const value = kernel(ce, t.abs(), ce.precision);
  if (value === undefined) return undefined;
  if (!t.isNegative()) return boxBignumApprox(ce, value);
  return ce.number(
    ce._inexactNumericValue({
      re: value,
      im: BigDecimal.pi(ce.precision).toPrecision(ce.precision),
    })
  );
}

/**
 * Whether a `Hypot` leg has an infinite magnitude, which makes the hypotenuse
 * `+∞` whatever the other leg is — a NaN leg included.
 *
 * A leg is infinite when it is a number literal at any infinite point — `±∞`
 * or the unsigned `~oo`, all of which have modulus `+∞` — or when it is a
 * fixed-arity point with such a component: a point enters the sum of squares
 * through its own norm, and an infinite component makes that norm `+∞`, so
 * `Hypot((∞, NaN), 2)` is `+∞`
 * exactly as `Norm((∞, NaN))` is. One rule holds for every Euclidean norm: an
 * infinite leg dominates a NaN leg. IEEE 754 agrees —
 * `Math.hypot(Infinity, NaN)` is `Infinity` — and the compiled code emits
 * `Math.hypot`, so any other answer here would make the interpreter and the
 * compiled code disagree.
 *
 * `infinitePoint` reads the numeric value, so it answers `undefined` for NaN
 * and for an operand that is not a number literal, where a bare `!isFinite`
 * would be true for both.
 */
function hypotLegIsInfinite(v: Expression | undefined): boolean {
  if (v === undefined) return false;
  if (infinitePoint(v) !== undefined) return true;
  if (!isTuple(v) || !isFunction(v)) return false;
  return v.ops.some((c) => infinitePoint(c) !== undefined);
}

/**
 * Whether a `Hypot` leg is NaN, which makes the hypotenuse NaN when no leg is
 * infinite.
 *
 * The shape of the test mirrors `hypotLegIsInfinite`: a leg is NaN when it is
 * the NaN literal, or when it is a fixed-arity point with a NaN component — a
 * point enters the sum of squares through its own norm, and `Norm((NaN, 3))`
 * is NaN. The component scan is what the point needs: `isNaN` is `false` for a
 * tuple, whatever it holds, so a sign handler reading `isNaN` alone would
 * claim `non-negative` for `Hypot((NaN, 3), 5)` while the evaluate handler
 * answers NaN. Both handlers call this function so that they cannot disagree.
 *
 * An operand whose value is not yet known reports `isNaN` as `undefined` and
 * is not NaN here, which leaves the ordinary computation to decide.
 */
function hypotLegIsNaN(v: Expression | undefined): boolean {
  if (v === undefined) return false;
  if (v.isNaN === true) return true;
  if (!isTuple(v) || !isFunction(v)) return false;
  return v.ops.some((c) => c.isNaN === true);
}

//
// Note: The name of trigonometric functions follow NIST DLMF
// - https://dlmf.nist.gov/4.14
// - https://dlmf.nist.gov/4.37
//
// The usage of the `ar-` prefix (instead of `arc-` is controversial:
// https://en.wikipedia.org/wiki/Talk:Inverse_hyperbolic_functions
// ISO 80000 and ANSI use `arsinh`, while NIST uses `arcsinh`.
// The most common usage is `arcsinh`, so we use that here.

// Also worth noting, In NIST (and ANSI) the inverse hyperbolic functions are
//  defined as:
// - arcsin z is the principal branch of the inverse sine function
// - Arcsin z = (-1)^k arcsin (z + k\pi) is the general multivalued inverse
//   sine function
// We only have definitions for the principal branches here.

/**
 * Result type of `Sinc`, `FresnelS` and `FresnelC` — a claim about ONE
 * element, since all three are broadcastable and the result-typing code
 * re-adds a collection operand's list shape around what this returns.
 *
 * All three are entire functions that are bounded on the whole real line and
 * have a finite limit at each end of it (`sinc(±∞) = 0`,
 * `S(±∞) = C(±∞) = ±1/2`), so on a proven real argument — finite or not —
 * the value is a finite real.
 *
 * A provably-NaN argument DECLINES so the framework's proven-NaN arm
 * answers the sharp `nan` (the `Sqrt`/`Erf` treatment — a handler answer
 * is never widened, so answering `number` here would suppress it).
 *
 * The wide fallback is what makes the remaining claims sound. A maybe-NaN
 * argument numericizes to `NaN`, a value only the top type `number`
 * admits, and off the real line all three are complex-valued: an unconditional
 * `real`, which these three definitions used to claim, was wrong in
 * both places. A proven FINITE argument claims the top numeric type
 * `number` too: an entire function does map a finite point to a finite
 * value, but the only remaining spelling for "finite, real or complex" is
 * `complex`, and claiming it would tell the compiler the value is NON-REAL
 * and switch the emitted lowering to complex arithmetic. Every gate narrows
 * on a proven fact, so an argument whose type decides neither realness nor
 * finiteness stays on the wide `number` as well.
 *
 * Every gate reads the ELEMENT type, because the claim is about one element.
 * The one value-channel read — `facts.finite` — describes the OPERAND, not
 * its elements (a finite collection of infinities is not what it is asking
 * about), so it is consulted only for a non-collection operand, where operand
 * and element are the same thing.
 *
 * The realness gate is the EXTENDED one. The bare name `real` denotes the
 * finite reals, so gating on it would drop the ends of the line — exactly
 * the arguments the finite-limit argument above is about — and send
 * `Sinc(∞)` (whose value is 0) to the top type.
 */
function boundedEntireRealType(
  x: OperandDescriptor | undefined
): Type | undefined {
  if (x === undefined) return 'number';
  const t = broadcastOperandType(x);
  if (isSubtype(t, 'nan')) return undefined;
  if (isSubtype(t, EXTENDED_REAL_TYPE)) return 'real';
  const scalar =
    x.facts.collection === true || factsOf(x.type).tupleShaped ? undefined : x;
  if (scalar?.facts.finite === true || isSubtype(t, 'complex')) return 'number';
  return 'number';
}

/**
 * The value that `apply()` gives with a complex kernel, or `undefined` when
 * that value is `NaN` or has a part that is not finite. The complex kernels
 * of `Sinc`, `FresnelS` and `FresnelC` give such a part only when the value
 * is past the range of doubles. That value is finite, and its direction is
 * one that no infinity of the engine holds, so the expression stays
 * unevaluated (the rule of `applyOnImaginaryAxis()`).
 */
function complexKernelValue(
  value: Expression | undefined
): Expression | undefined {
  if (value === undefined || value.isNaN === true || value.isFinite === false)
    return undefined;
  return value;
}

/** The carrier of `Arctan`, for the error its evaluate handler gives `~oo`. */
const ARCTAN_CARRIER = parseType('complex | signed_infinity');

/**
 * The result type of the rewrite verbs `TrigExpand`, `TrigToExp` and
 * `TrigReduce`, from the type of their one operand.
 *
 * Each verb rewrites the trigonometric and hyperbolic functions of its
 * operand into other numeric expressions, and keeps the operator of every
 * other node. So a numeric operand gives a numeric value, and a boolean
 * operand (an equation, an inequality, a logical connective) gives a
 * boolean value of the same operator.
 *
 * A numeric operand gives `number`, never the operand's own type:
 *
 * - `TrigToExp` introduces the imaginary unit, so the rewrite of a real
 *   operand is typed `complex` (`TrigToExp(Cos(e))` is
 *   `(e^(ie) + e^(-ie))/2`, typed `complex`).
 * - The rewrite of a ranged operand is not typed with that range
 *   (`Sin(2x)^2`, typed `real<0..1>` for a real `x`, expands to
 *   `4 sin(x)^2 cos(x)^2`, which no handler bounds above).
 *
 * `TrigReduce` gives `number` only: it reads its operand as a sum of
 * products through the arithmetic of `add()` and `mul()`, which is not
 * defined for a boolean operand (the boolean value it gives today comes
 * from the shortcut `0 + b = b`, not from the rewrite).
 *
 * An operand whose type is not below `value` (an absent value, a symbol
 * with no type) is given back unchanged, so it gives its own type. Any
 * other operand (a collection, a string) gives `undefined`: the declared
 * result, `value`, stands. A collection operand keeps its shape under all
 * three verbs, but no shape is claimed.
 *
 * The three verbs are `lazy`, so their operand is not evaluated first (the
 * evaluate handler only resolves the values of its symbols and inner
 * transformers, with `reduceTransformerOperand()`), but
 * their `canonical` handler binds it (`.canonical`, which evaluates
 * nothing), so the operand's type is known here, with the binding it is
 * evaluated with: a function parameter that has the name of a global is
 * that parameter. An operand that is not bound (a structural or raw form)
 * is typed `unknown` and gives `undefined`.
 */
function trigRewriteType(
  context: TypeHandlerContext,
  x: OperandDescriptor | undefined,
  booleans: boolean
): Type | undefined {
  if (x === undefined) return undefined;
  const t = x.type;
  // `never` is a subtype of every type, and proves nothing about the value.
  if (t === 'never') return undefined;
  if (isSubtype(t, 'number')) return 'number';
  if (booleans && isSubtype(t, 'boolean')) return 'boolean';
  // An absent operand is refused (`absentTransformerOperandError()`): the
  // result is an error, not the operand, and the declared result stands.
  if (t === 'missing') return undefined;
  // An operand that may not be a value (a symbol with no type, a `Nothing`)
  // is given back unchanged when the rewrite does not apply to it, so the
  // result has the type of the operand. The declared result `value` does
  // not contain `unknown`.
  if (!isSubtype(t, 'value')) return t;
  return undefined;
}

export const TRIGONOMETRY_LIBRARY: SymbolDefinitions[] = [
  {
    //
    // Constants
    //
    Pi: {
      examples: ['N(Pi)', 'Cos(Pi)'],
      description:
        "The constant π ≈ 3.14159, the ratio of a circle's circumference to its diameter.",
      // Bracketed like `ExponentialE` (lower bound = the machine double of
      // π): the type alone proves π > 0, so `π·i` keeps its `imaginary`
      // claim off the type channel.
      type: 'real<3.141592653589793..3.141592653589794>',
      isConstant: true,
      holdUntil: 'N',
      wikidata: 'Q167',
      value: (engine) =>
        boxBignumResult(
          engine,
          bignumPreferred(engine) ? BigDecimal.pi(engine.precision) : Math.PI
        ),
    },
  },
  {
    Degrees: {
      examples: ['Degrees(30)', 'Sin(Degrees(30))'],
      parameters: [
        {
          description: 'The angle in degrees; it is not reduced modulo 360.',
          sample: '30',
        },
      ],
      description: 'Convert an angle in degrees.',
      /* = Pi / 180 */
      signature: '(broadcastable<real>) -> real',
      // A non-finite argument flows through the linear conversion
      // (`Degrees(NaN)` is `NaN`), so the claim must follow the operand.
      type: (ops, context) =>
        BoxedType.forResult(
          numericTypeHandlerOnTypes(ops),
          context.engine._typeResolver
        ),
      canonical: (ops, { engine }) => {
        const ce = engine;
        // An angle is real: a finite complex operand (`Degrees(2 + 3i)`,
        // `Degrees(i)`) is an `incompatible-type` error, as the signature
        // says, and as for a complex measurement. The linear conversion
        // used to accept it (`Degrees(2 + 3i)` was `(1/90 + i/60)·π`),
        // which disagreed with the error of `Degrees((2 + 3i) ± 0.1)`.
        // (User decision 2026-10-27, ROADMAP CE-507.9.)
        if (ops.length === 1 && ops[0].isValid && isNonRealFinite(ops[0]))
          return ce._fn('Degrees', [ce.typeError('real', ops[0].type, ops[0])]);
        if (ce.angularUnit === 'deg') return ops[0];
        if (ops.length !== 1) return ce._fn('Degrees', ops);
        const arg = ops[0];
        if (!isNumber(arg) || !arg.isValid) return ce._fn('Degrees', ops);

        // The result is an angle in the engine's `angularUnit`, because the
        // trigonometric functions read their argument in that unit. The
        // radian-specific folds below apply only to 'rad'; for 'grad' and
        // 'turn' the conversion is the exact linear factor `halfTurn/180`
        // (`Degrees(30)` is `100/3` grads and `1/12` turn). Converting to
        // radians in every unit made `\sin(30^\circ)` read `π/6` as grads.
        if (ce.angularUnit !== 'rad')
          return arg.mul(halfTurnAngle(ce).div(180));

        // An exact angle in radians is a multiple of π. When a user binding
        // gives the name `Pi` another value, the call stays `Degrees(d)`
        // (`holdsShadowedPi()`). The user value is not used in place of π:
        // `30°` is the angle π/6 whatever the user calls `Pi`, and
        // `Degrees(90)` must stay a right angle. `.N()` of the call is the
        // angle in radians, from the library value of π. This is only for a
        // real argument: a finite complex argument is refused above.
        if (
          arg.isExact &&
          arg.im === 0 &&
          !arg.isSame(0) &&
          shadowsLibraryName(ce, 'Pi')
        )
          return ce._fn('Degrees', ops);

        const fArg = arg.re;

        if (Number.isNaN(fArg)) return arg.mul(ce.Pi).div(180);

        // A non-finite argument with an imaginary part (a finite complex one
        // is refused above) flows through the linear conversion intact: the
        // `.re`-based paths below would silently drop the imaginary part.
        if (arg.im) return arg.mul(ce.Pi).div(180);

        // `Degrees(d)` is the faithful linear conversion `d·π/180` — it does
        // NOT reduce `d` mod 360. (Reducing here made the canonical form
        // disagree with the `evaluate` handler — `Degrees(390)` canonicalized
        // to `π/6` but a symbolic arg resolving to 390 evaluated to `13π/6` —
        // and corrupted faithful values such as `Degrees(-45.5)`. Angle
        // normalization to a range is a *serialization* concern, controlled by
        // the `angleNormalization` option.)
        if (arg.isRational === true) {
          const degNumer = arg.numerator.re;
          const degDenom = arg.denominator.re;
          // `.re` truncates bignum operands beyond 2^53 (and degDenom·180 can
          // overflow the safe-integer range), which would produce a *wrong*
          // exact result: use exact boxed arithmetic instead.
          if (
            !Number.isSafeInteger(degNumer) ||
            !Number.isSafeInteger(degDenom * 180)
          )
            return arg.div(180).mul(ce.Pi);
          const fRadians = reducedRational([degNumer, degDenom * 180]);
          if (fRadians[0] === 0) return ce.Zero;
          if (fRadians[0] === 1 && fRadians[1] === 1) return ce.Pi;
          if (fRadians[0] === 1) return ce.Pi.div(fRadians[1]);
          return ce.number(fRadians).mul(ce.Pi);
        }
        // An exact non-rational literal (a radical such as `√2`) must keep its
        // exactness: `.re` is a machine float, so `ce.number(fArg)` would
        // numericize a perfectly representable exact value — `Degrees(√2)`
        // returned 0.0246826… instead of `√2·π/180`. Only `√2`-style literals
        // reach here; `Pi` and `Ln(2)` are not number literals, so they skip
        // this path and are already handled exactly by `evaluate`.
        if (arg.isExact) return arg.div(180).mul(ce.Pi);
        return ce.number(fArg).div(180).mul(ce.Pi);
      },
      evaluate: (ops, options) => {
        // The `canonical` handler above hands a non-number operand straight
        // back unvalidated, so without this check the conversion below runs
        // `"a".mul(π/180)` and answers a bare `NaN` — a silently absorbed
        // type mistake, not a reported one.
        const nonNumeric = nonNumericOperandError(options.engine, ops);
        if (nonNumeric !== undefined) return nonNumeric;
        // A symbol whose value is a finite complex number is refused as a
        // complex literal is in the canonical handler (CE-507.9).
        if (isNonRealFinite(ops[0]))
          return options.engine.typeError('real', ops[0].type, ops[0]);
        if (options.engine.angularUnit === 'deg') return ops[0];
        // Faithful linear conversion to the engine's `angularUnit` (`d·π/180`
        // in radians), matching the canonical handler (no mod-360 reduction —
        // see the note there).
        const result = ops[0]
          .mul(halfTurnAngle(options.engine).div(180))
          .evaluate(options);
        // An exact result holds π: with a user value of `Pi`, the call stays
        // symbolic (`holdsShadowedPi()`).
        if (holdsShadowedPi(options.engine, result)) return undefined;
        return result;
      },
    },

    // DMS(degrees, minutes?, seconds?) — programmatic angle construction
    DMS: {
      examples: ['DMS(30, 15)', 'N(DMS(30, 15))'],
      parameters: {
        degrees: {
          description:
            'The whole degrees of the angle; the minutes and seconds are added to it, also when it is negative.',
          sample: '30',
        },
        minutes: {
          description:
            'The minutes of arc, 1/60 of a degree each; 0 by default.',
          sample: '15',
        },
        seconds: {
          description:
            'The seconds of arc, 1/3600 of a degree each; 0 by default.',
          sample: '30',
        },
      },
      description: 'Construct an angle from degrees, minutes, and seconds.',
      // A complex component cannot be folded and leaves the call
      // unevaluated rather than truncated (see the evaluate handler), so the
      // declaration admits it; the type handler claims `real` when every
      // component is provably real and the wide `number` otherwise, which
      // is what the declared result says.
      signature:
        '(degrees: broadcastable<number>, minutes: broadcastable<number>?, seconds: broadcastable<number>?) -> number',
      type: (ops, context) =>
        BoxedType.forResult(
          numericTypeHandlerOnTypes(ops),
          context.engine._typeResolver
        ),
      canonical: (ops, { engine: ce }) => {
        const deg = ops[0]?.re ?? NaN;
        const min = ops[1]?.re ?? 0;
        const sec = ops[2]?.re ?? 0;

        // Every component is read with `.re`, which loses information for
        // two kinds of operand: it is NaN for anything that is not a number
        // LITERAL yet (an unevaluated call such as `At([30, 2], 1)` in the
        // minutes slot), and it silently drops the imaginary part of a
        // complex one. Folding either way is wrong — the NaN burns into
        // `Degrees(NaN)` and puts the right answer out of reach even though
        // the operand does resolve to 30, and the truncation makes
        // `DMS(1, i)` answer exactly what `DMS(1, 0)` does. Leave the whole
        // call unfolded whenever ANY component fails to read as a real
        // number; `evaluate` runs after the operands are evaluated and
        // retries there.
        if (!foldableDMSComponents(ops)) return ce._fn('DMS', ops);

        // A lone exact degrees argument needs no decimal recovery: hand it to
        // `Degrees` intact. The `.re` reads above are a decimal-notation
        // convenience and would otherwise float it (`DMS(√2)` → 0.0246826…).
        // The mixed case (`DMS(√2, 30)`) still goes through the decimal path —
        // combining an exact radical with minutes/seconds needs symbolic
        // arithmetic this constructor does not do.
        if (ops.length === 1 && isNumber(ops[0]) && ops[0].isExact)
          return ce.function('Degrees', [ops[0]]);

        // Decimal components make totalSec non-integer: recover an exact
        // scaled rational, or fall back to float degrees (a non-integer
        // rational pair would box to NaN).
        const totalSec = 3600 * deg + 60 * min + sec;
        const rational = reducedRationalFromDecimal(totalSec, 3600);
        return ce.function('Degrees', [
          rational !== null ? ce.number(rational) : ce.number(totalSec / 3600),
        ]);
      },
      evaluate: (ops, options) => {
        const ce = options.engine;
        // A non-number component reads `.re` as NaN below, which either
        // leaves the call inert (`DMS("a")`) or, for a minutes/seconds
        // component, propagates into the arithmetic and answers a bare
        // `NaN`. Report the operand instead — the `canonical` handler above
        // replaces the default signature check, so nothing else does.
        const nonNumeric = nonNumericOperandError(ce, ops);
        if (nonNumeric !== undefined) return nonNumeric;
        const deg = ops[0]?.re ?? NaN;
        const min = ops[1]?.re ?? 0;
        const sec = ops[2]?.re ?? 0;

        // Same check as the canonical handler: a component that is still
        // symbolic here (`DMS(x, 30)`) or is complex must leave the call
        // unevaluated rather than fold to `Degrees(NaN)` or drop its
        // imaginary part.
        if (!foldableDMSComponents(ops)) return ce._fn('DMS', ops);

        // Match the canonical handler's exact-degrees passthrough.
        if (ops.length === 1 && isNumber(ops[0]) && ops[0].isExact)
          return ce.function('Degrees', [ops[0]]).evaluate(options);

        // Match the canonical handler: keep exact arguments exact.
        const totalSec = 3600 * deg + 60 * min + sec;
        const rational = reducedRationalFromDecimal(totalSec, 3600);
        const degrees =
          rational !== null ? ce.number(rational) : ce.number(totalSec / 3600);
        if (ce.angularUnit === 'deg') return degrees;
        // Convert to the engine's `angularUnit`, as `Degrees` does. An exact
        // result holds π: with a user value of `Pi`, the angle stays
        // `Degrees(d)`, as the `Degrees` handlers do (`holdsShadowedPi()`).
        const angle = degrees.div(180).mul(halfTurnAngle(ce)).evaluate(options);
        if (holdsShadowedPi(ce, angle)) return ce._fn('Degrees', [degrees]);
        return angle;
      },
    },

    // Hypot: sqrt(x*x + y*y)
    Hypot: {
      examples: ['Hypot(3, 4)', 'Hypot(1, 1)'],
      parameters: [
        {
          description: 'One leg; an infinite leg makes the result +∞.',
          sample: '3',
        },
        { description: 'The other leg.', sample: '4' },
      ],
      description: 'Hypotenuse length: sqrt(x^2 + y^2).',
      // The carrier is the finite reals plus EVERY infinity, because
      // `√(x² + y²)` has a value at an infinite operand: an infinite leg
      // makes the hypotenuse infinite, whatever the other leg is
      // (`Math.hypot(∞, 2)` is `Infinity`, and `hypot(2, y)` for y = 10⁵,
      // 10¹⁰⁰, 10³⁰⁰ is y to within the rounding of the small leg).
      // Spelling the carrier `real` rejected `Hypot(2, +oo)` as
      // `incompatible-type` although its value is well defined. The
      // unsigned complex infinity `~oo` is admitted for the same reason,
      // and it is why the carrier is `infinity` rather than the signed
      // pair: `|~oo| = +∞` by definition of the point at infinity, so
      // `Hypot(~oo, 3)` is `+∞`, the answer every Euclidean norm gives an
      // infinite component. Finite complex operands stay OUT of the carrier.
      // Each parameter names `tuple`: a point is one leg, its norm
      // (`Hypot((3, 4), 12)` is 13), not a source of one result per
      // component (`parameterNamesTupleBesideNumbers`,
      // `broadcast-lift-type.ts`).
      //
      // The result is `real | +oo`: `+∞` is the ONLY infinite value a norm
      // can take — it is non-negative — and `-oo` is admitted as an
      // OPERAND only. The `nan` arm is the codomain vocabulary the
      // `handle` policy below needs: a `NaN` leg enters through the NaN
      // policy channel rather than through the carrier, and the handler
      // answers `NaN` for it. The sharp claim for an application still
      // comes from the type handler, which reports `real` for two finite
      // legs.
      signature:
        '(broadcastable<real | infinity | tuple>, broadcastable<real | infinity | tuple>) -> real | +oo | nan',
      // Explicit, because neither policy the framework can derive is right
      // here: the DERIVED Contract B default for this carrier is `reject`
      // (a carrier that admits the infinities is not a subtype of
      // `complex`, which is the mechanical propagate test —
      // `docs/ERROR-MODEL.md` §4), and `propagate` answers `NaN` from the
      // generic gate BEFORE the handler runs, which loses the infinity
      // precedence below (`Hypot(∞, NaN)` is `+∞`, not `NaN`). With
      // `handle` the gate stands down and the handler owns every
      // non-finite operand, on both routes.
      nanBehavior: 'handle',
      // A point argument with a broadcasting component zips into one result
      // per element (via its norm below) — report the honest list type, not
      // a decided-but-wrong scalar (the Tycho item-44 class).
      type: ([x, y], context) => {
        // A leg typed `error` evaluates to an error, and so does the
        // hypotenuse (`hasErrorTypedOperand`).
        if (hasErrorTypedOperand([x, y]))
          return BoxedType.forResult('error', context.engine._typeResolver);
        // A leg whose broadcasting component is a restricted list can be
        // absent, and the hypotenuse is then `NaN` (`pointNormType`).
        const broadcastLegs = [x, y].filter(
          (leg) =>
            leg &&
            isTupleShapedType(leg.type) &&
            pointNormBroadcasts(leg, context.engine)
        );
        if (broadcastLegs.length > 0)
          return BoxedType.forResult(
            broadcastLegs.some(
              (leg) => pointNormType(leg, context.engine) !== 'list<number>'
            )
              ? 'list<number> | nan'
              : 'list<number>',
            context.engine._typeResolver
          );
        // Both operands enter ONE sum of squares — a fixed-arity point
        // through its own norm — so the application is itself a Euclidean
        // norm over the flattened components, and `euclideanNormType`
        // is the claim for it. Flattening the point in is what keeps a tuple
        // from being silently dropped from the computation, which would
        // decide the type from the remaining scalar operands alone; a
        // tuple-TYPED operand that is not written out as a point has no
        // components to flatten and stands as itself, where the non-numeric
        // arm of `euclideanNormType` widens it to `number`. A point is a
        // `Tuple` literal or a call of the library `PointList`, read by
        // `pointLiteralComponents` as `Norm` and `Abs` read it.
        const components: OperandDescriptor[] = [];
        for (const o of [x, y]) {
          if (o === undefined) continue;
          components.push(
            ...(pointLiteralComponents(o, context.engine) ?? [o])
          );
        }
        return BoxedType.forResult(
          euclideanNormType(components),
          context.engine._typeResolver
        );
      },
      // A hypotenuse is `√(…)` of a sum of squares, so it is non-negative
      // — `+∞` included. The one exception is the NaN the handler answers
      // for a NaN leg with NO infinite sibling: NaN has no sign, so the
      // claim must stand down there, as it does in the `Abs` and `Add`
      // sign handlers. The infinite-leg test comes first for the same
      // reason it does in the handler below — an infinite leg dominates a
      // NaN leg, so `Hypot(+oo, NaN)` is the non-negative `+∞`. Both tests
      // read the same two helpers the evaluate handler reads, so the sign
      // cannot claim `non-negative` for an application that answers NaN;
      // a NaN inside a POINT leg is what makes that a real risk, since
      // `isNaN` is `false` for a tuple. An operand whose value is not yet
      // known is neither infinite nor NaN here and keeps the non-negative
      // claim.
      sgn: ([x, y]) => {
        if (hypotLegIsInfinite(x) || hypotLegIsInfinite(y))
          return 'non-negative';
        if (hypotLegIsNaN(x) || hypotLegIsNaN(y)) return 'unsigned';
        return 'non-negative';
      },
      // Evaluate the constructed √(x²+y²) so `.N()` returns a number, not an
      // unevaluated expression (the handler result is not re-driven otherwise).
      // Under `evaluate()` the exact folding still applies (`Hypot(1/2,1/3) →
      // √13/6`); under `.N()` it numericizes.
      // A fixed-arity point squares through its Euclidean norm (`Square` of a
      // bare `Tuple` is inert): Hypot((3,4), 1) = √(‖(3,4)‖² + 1²).
      evaluate: ([x, y], { engine, numericApproximation }) => {
        // A point leg enters through its norm. A point with an EMPTY
        // broadcasting component is zero points, and its norm is the empty
        // list; the hypotenuse of no points is the empty list too, whatever
        // the other leg holds — an infinite or NaN sibling dominates a
        // point, not the absence of one, so this test comes before the two
        // below (`‖([], +∞)‖` is `[]` for the same reason). Decided here
        // because the construction at the end cannot: `Square([])` stays
        // inert and the answer was the malformed `√(16 + []²)`.
        const legs = [x, y].map((v) =>
          isTuple(v) ? engine.expr(['Norm', v]).evaluate() : v
        );
        if (legs.some((l) => l.isFiniteCollection === true && l.count === 0))
          return engine.function('List', []);
        // An infinite leg makes the hypotenuse infinite whatever the other
        // leg is, NaN included — so this test comes before the NaN one
        // (`hypotLegIsInfinite` states the rule and its IEEE grounding).
        // `+oo` is the same value on both routes, so `numericApproximation`
        // changes nothing here.
        if (hypotLegIsInfinite(x) || hypotLegIsInfinite(y))
          return engine.PositiveInfinity;
        // With no infinite leg, a NaN leg makes the result NaN. The
        // operator declares `nanBehavior: 'handle'`, so this handler is
        // where that answer comes from on both routes. A NaN inside a
        // point leg counts, which is why the test is `hypotLegIsNaN` and
        // not `isNaN`: the construction below would answer NaN for it
        // anyway (through the point's own norm), and the sign handler
        // reads the same helper, so all three agree.
        if (hypotLegIsNaN(x) || hypotLegIsNaN(y)) return engine.NaN;
        // At machine precision, the square of a very small or very large
        // leg is below the normal doubles or overflows: `Hypot(3e-200,
        // 4e-200)` was 0. Such legs are scaled by a power of 2 first
        // (`machineScaledNorm`). Other legs keep the computation below.
        const scaled = machineScaledNorm(engine, legs, 2, numericApproximation);
        if (scaled !== undefined) return scaled;
        const sq = (v: Expression): Expression => engine.expr(['Square', v]);
        return engine
          .expr(['Sqrt', ['Add', sq(legs[0]), sq(legs[1])]])
          .evaluate({ numericApproximation });
      },
    },

    // The definition of other trig functions may rely on Sin, so it is defined
    // first in this preliminary section
    Sin: {
      examples: ['Sin(Pi / 6)', 'Sin(1)', 'N(Sin(1))'],
      parameters: [
        {
          description:
            'The angle, in radians (or in the angular unit of the engine).',
          sample: 'pi / 6',
        },
      ],
      ...trigFunction('Sin', 5000, 'Sine of an angle.', 'complex'),
      keywords: ['sine'],
      // The carrier is the FINITE complex numbers: sine is entire but has
      // no value and no limit at any infinity, so `Sin(±∞)` and
      // `Sin(~oo)` are incompatible-type errors (family-wide ruling,
      // 2026-08-31 — they answered symbolic-then-NaN before). A provable
      // violation errors at boxing through the validation seam that
      // checks a `canonical`-handler head against its declaration; the
      // factory's evaluate handler enforces the same carrier for a
      // non-finite value that only evaluation reveals. `NaN`
      // propagates (declared by `trigFunction()`). The RESULT stays the
      // wide `number` on purpose, and the per-call sharpness lives in the
      // type handler. The parameter
      // names `quantity`, as for every head of `trigFunction()`.
      signature: '(broadcastable<complex | quantity>) -> number',
    },
  },
  {
    //
    // Basic trigonometric function
    // (may be used in the definition of other functions below)
    //
    Arctan: {
      examples: ['Arctan(1)', 'N(Arctan(2))'],
      parameters: [
        {
          description:
            'The tangent of the angle; ±∞ gives ±π/2 (in radians; the result is in the angular unit of the engine).',
          sample: '1',
        },
      ],
      description: 'Inverse tangent.',
      keywords: ['atan'],
      wikidata: 'Q2257242',
      complexity: 5200,
      // The carrier is the finite complex numbers and the signed
      // infinities (`arctan(±∞) = ±π/2`). `~oo` is outside it: the two
      // real approaches disagree (`+π/2` against `−π/2`), so there is no
      // value at the single point at infinity — the same analysis as
      // `Arccot` (2026-09-01). Boxing validation enforces the carrier:
      // `Arctan(~oo)` is an invalid expression at creation. A `~oo` that only
      // evaluation reveals is rejected by the evaluate handler below, after
      // it has read the exact operand: `.N()` at machine precision makes the
      // finite `10^{400}·(1 + i)` the double `~oo`. The `canonical` handler
      // is there for that order: the generic runtime check of the operands
      // against the signature, which would reject the double first, does not
      // run for an operator with a `canonical` handler (as for the other
      // inverse functions, `trigFunction`). The logarithmic singularities
      // `arctan(±i)` are in-carrier finite points valued `~oo`. `NaN`
      // propagates (explicit: the carrier is not a subtype of `complex`).
      // The result stays the wide `number` (a complex argument gives a
      // complex value; the type handler carries the per-call sharpness).
      // The parameter names `quantity` too, as for the other trigonometric
      // functions (`trigFunction()`): `Arctan(2 deg)` is `Arctan(π/90)`.
      signature:
        '(broadcastable<complex | signed_infinity | quantity>) -> number',
      nanBehavior: 'propagate',
      canonical: (ops, { engine: ce }) => {
        if (ops.length === 1) {
          const radians = angularQuantityToRadians(ops[0]);
          if (radians) return ce._fn('Arctan', [radians]);
        }
        ops = ce.strict ? flatten(ops) : checkArity(ce, ops, 1);
        // The validation of a head with no `canonical` handler, which also
        // types a valueless symbol operand from the signature (`y` in
        // `Arctan(y)` is `complex | signed_infinity`), with the policies of
        // the definition. The validation seam of a canonical-handler head
        // runs after this one but types nothing.
        const def = ce.lookupDefinition('Arctan');
        if (ce.strict && isOperatorDef(def)) {
          const opDef = def.operator;
          const validated = validateArguments(
            ce,
            ops,
            opDef.signature.type,
            false,
            true,
            (i) => opDef.stripsMissingAt(i),
            {
              operatorName: 'Arctan',
              nanPolicyAt: (i) => opDef.resolvedNanBehaviorAt(i),
              checkNumericCollections: true,
            }
          );
          if (validated !== null) ops = validated;
        }
        return ce._fn('Arctan', ops);
      },
      type: (ops, context) =>
        BoxedType.forResult(
          extendedElementaryFunctionType('Arctan', true, ops) ??
            elementaryFunctionTypeOnTypes('Arctan', ops),
          context.engine._typeResolver
        ),
      // arctan is odd and strictly increasing with arctan(0) = 0, so it
      // preserves the sign of its (real) argument; a non-real argument gives
      // `x.sgn` = 'unsigned'/undefined, which is also correct. (The generic
      // `trigSign` is quadrant-based — meaningless for an inverse function —
      // and returned undefined for every input.)
      sgn: ([x]) => x.sgn,
      evaluate: guardDigitsN(
        ([x], { numericApproximation, engine, expression }) => {
          const nonNumeric = nonNumericOperandError(engine, [x]);
          if (nonNumeric !== undefined) return nonNumeric;
          // A quantity that only the evaluation reveals: see `trigFunction()`.
          if (isFunction(x, 'Quantity'))
            return quantityTrigValue('Arctan', x, numericApproximation);
          // `Arctan(Tan(y))` for an exact real `y`: see `trigFunction()`.
          const composed = compositionValue('Arctan', expression);
          if (composed !== undefined)
            return numericApproximation ? composed.N() : composed.evaluate();
          // An argument outside the range of a double, read from the operand
          // before its numeric evaluation (`.N()` at machine precision makes
          // `10^{400}·(1 + i)` the double `~oo`).
          if (numericApproximation || (isNumber(x) && x.isExact === false)) {
            const outside = inverseTrigBigDecimalValue(
              'Arctan',
              x,
              isFunction(expression) && expression.nops === 1
                ? expression.op1
                : undefined
            );
            if (outside === null) return undefined; // stays unevaluated
            if (outside !== undefined) return outside;
          }
          // `~oo` is outside the carrier: the incompatible-type error that
          // boxing validation gives a literal `~oo`.
          if (isNumber(x) && x.isInfinity && !x.isPositive && !x.isNegative)
            return engine.typeError(ARCTAN_CARRIER, x.type, x);
          // arctan(±i) = ~oo: the logarithmic singularities of
          // `(i/2)·ln((i+z)/(i−z))`, where the modulus grows without bound.
          // Exact on both routes (`.N()` already answered `~oo`; `evaluate()`
          // used to stay symbolic). `isSame` compares the exact value — an
          // exact literal a hair off `i`, such as `(1 − 2⁻⁵⁴)i`, projects to
          // the machine double `im === 1` but is a finite point.
          if (isNumber(x) && (x.isSame(engine.I) || x.isSame(engine.I.neg())))
            return engine.ComplexInfinity;
          // arctan(±∞) = ±π/2 (the horizontal asymptotes). Needed for improper
          // integrals: ∫₀^∞ 1/(1+x²) = arctan(∞) − arctan(0) = π/2. Built
          // from `halfTurnAngle` because the result is an angle in the
          // engine's current `angularUnit`, at an infinite argument exactly
          // as at a finite one (in degree mode `arctan(1)` answers 45, so
          // `arctan(∞)` answers 90, not π/2).
          if (x.isInfinity && (x.isPositive || x.isNegative)) {
            const half = halfTurnAngle(engine);
            const v = x.isPositive ? half.div(2) : half.div(-2);
            if (numericApproximation) return v.N();
            // With a user value of `Pi`, the call stays symbolic
            // (`holdsShadowedPi()`).
            return holdsShadowedPi(engine, v) ? undefined : v;
          }
          if (numericApproximation) return evalTrig('Arctan', x);
          const a = constructibleValues('Arctan', x);
          if (a) return a;
          // Keep arctan of an EXACT numeric argument symbolic (only .N()
          // numericizes); an inexact float falls through to evalTrig and
          // numericizes; evalTrig also handles symbolic arguments.
          if (isNumber(x) && x.isExact) return engine._fn('Arctan', [x]);
          return evalTrig('Arctan', x);
        }
      ),
    },

    Arctan2: {
      examples: ['Arctan2(1, -1)', 'Arctan2(-1, -1)'],
      parameters: {
        y: { description: 'The y coordinate of the point.', sample: '1' },
        x: {
          description:
            'The x coordinate of the point; the result is the angle from the positive x axis, in (−π, π] in radians (in the angular unit of the engine), and 0 at the origin.',
          sample: '-1',
        },
      },
      description: 'Two-argument arctangent giving the angle of a vector.',
      keywords: ['atan2'],
      wikidata: 'Q776598',
      complexity: 5200,
      // atan2 is a function of the real plane: each carrier is the reals
      // and the signed infinities (a point may be at infinity along an
      // axis or a diagonal). A complex operand has no quadrant and `~oo`
      // no direction, so both are outside the carrier; this operator has
      // no `canonical` handler, so boxing validation rejects them at
      // creation (they used to leave the application inert). `NaN`
      // propagates (explicit: the carriers are not subtypes of
      // `complex`). The values at infinity are IEEE `atan2`'s, which the
      // compiled lane (`Math.atan2`) already answers (ruled 2026-09-01).
      signature:
        '(y: broadcastable<real | signed_infinity>, x: broadcastable<real | signed_infinity>) -> real',
      nanBehavior: 'propagate',
      type: (ops, context) =>
        BoxedType.forResult(
          numericTypeHandlerOnTypes(ops),
          context.engine._typeResolver
        ),
      // The partial derivatives of atan2(y, x), in radians:
      //
      //     ∂/∂y atan2(y, x) =  x / (x² + y²)
      //     ∂/∂x atan2(y, x) = −y / (x² + y²)
      //
      // They are the same in all four quadrants: the quadrant correction of
      // `evaluate` adds a constant (0 or ±π) to `arctan(y/x)`, and the
      // derivative of `arctan(y/x)` simplifies to the forms above. They are
      // undefined at the origin. On the branch cut (the negative x-axis)
      // atan2 has a jump of 2π, so it has no derivative there; the forms
      // above give the derivative on each side of the cut, which is the same
      // on both sides.
      //
      // The result of atan2 is an angle in the engine's `angularUnit`, so in
      // a non-radian unit the partials are divided by the unit-to-radian
      // factor (`π/180` in degree mode). `Arctan` does the same in
      // `scaleForAngularUnit` (`symbolic/derivative.ts`).
      //
      // The `derivative` key serves `D` (with the chain rule for composite
      // arguments) and the multi-index form `Derivative(Arctan2, 1, 0)`.
      derivative: (ops, { engine: ce, argument }) => {
        if (ops.length !== 2) return undefined;
        const [y, x] = ops;
        // `libraryFunction()`: a call that the derivative builds is a call
        // of the library operator, also after a program defines its own
        // `Add` (CE-3599).
        const r2 = libraryFunction(ce, 'Add', [
          libraryFunction(ce, 'Power', [x, ce.number(2)]),
          libraryFunction(ce, 'Power', [y, ce.number(2)]),
        ]);
        const partial = libraryFunction(ce, 'Divide', [
          argument === 0 ? x : libraryFunction(ce, 'Negate', [y]),
          r2,
        ]);
        if (ce.angularUnit === 'rad') return partial;
        return libraryFunction(ce, 'Divide', [partial, angularChainFactor(ce)]);
      },
      evaluate: guardDigitsN(([y, x], { engine: ce, numericApproximation }) => {
        // NaN in → NaN out, in BOTH the evaluate and the N() paths. A NaN
        // operand is not finite, so without this early return it would slip
        // through the isFinite/isPositive guards below (isPositive is
        // undefined for NaN) and be assigned a spurious definite angle.
        // (The dispatch NaN gate answers this first for a literal NaN; the
        // guard stays for a held value the gate cannot see.)
        if (y.isNaN === true || x.isNaN === true) return ce.NaN;

        // A non-real operand is outside the carrier: boxing validation
        // rejects a literal, and the dispatch-time conformance re-test a
        // value that arrives later. This guard is the last line — a
        // complex value that reached the handler would stay symbolic in
        // BOTH paths rather than let evaluate() continue analytically via
        // Arctan (e.g. 0.549i) while .N()/apply2 silently reads the real
        // part (0).
        if ((isNumber(y) && y.isComplex) || (isNumber(x) && x.isComplex))
          return undefined;

        // Like the other inverse trig functions, the result is an angle in
        // the engine's current `angularUnit`: the numeric path converts via
        // `radiansToAngle`, the exact paths below build on `halfTurnAngle`
        // (π rad / 180 deg / 200 grad / 1/2 turn).
        const halfTurn = halfTurnAngle(ce);

        // The values at an infinite operand are exact and answer on BOTH
        // routes (the bignum `atan2` kernel answers NaN at the diagonal
        // corners): fold them first, numericized under `.N()`.
        if (y.isFinite === false || x.isFinite === false) {
          const v = arctan2AtInfinity(y, x, halfTurn, ce);
          if (v === undefined) return undefined;
          if (numericApproximation) return v.N();
          // With a user value of `Pi`, the call stays symbolic
          // (`holdsShadowedPi()`).
          return holdsShadowedPi(ce, v) ? undefined : v;
        }

        // A float operand makes the angle a float, as `Arctan(0.5)` is:
        // `Arctan2(0.0, 1)` is the float `0`, and `Arctan2(0.0, -1)` the
        // float `3.14…`, not the exact `π` of `exactArctan2()`.
        const floatAngle = (u = y, v = x) =>
          radiansToAngle(
            apply2(u, v, Math.atan2, (a, b, prec) =>
              BigDecimal.atan2(a, b, prec)
            )
          );
        // The other operand can be an exact constant that is not a number
        // literal (`cos(π/60)`): it is approximated, as `0.5 + cos(π/60)`
        // is. An operand with an unknown is not a number after `.N()`, and
        // the call stays symbolic.
        if (hasFloatOperand([y, x]))
          return isNumber(y) && isNumber(x)
            ? floatAngle()
            : floatAngle(isNumber(y) ? y : y.N(), isNumber(x) ? x : x.N());

        if (!numericApproximation) return exactArctan2(y, x, halfTurn, ce);
        // Under `.N()` in a unit other than radians, exact operands take the
        // exact angle in that unit before it is rounded: the float angle in
        // radians times the float `180/π` gives `Arctan2(1, 0)` in degrees as
        // `89.99…9`, not `90`. In radians the float angle needs no
        // conversion, so it answers first. The exact angle also answers for
        // a symbol with a known sign (`x > 0` gives `Arctan2(x, 0) = 90`),
        // which has no float angle. Without a numeric exact angle (a sign is
        // not known), the float angle answers.
        if (ce.angularUnit === 'rad') {
          const float = floatAngle();
          if (float !== undefined) return float;
        }
        const exact = exactArctan2(y, x, halfTurn, ce)?.N();
        if (exact !== undefined && isNumber(exact)) return exact;
        return floatAngle();
      }),
    },

    Cos: {
      examples: ['Cos(Pi / 3)', 'N(Cos(1))'],
      parameters: [
        {
          description:
            'The angle, in radians (or in the angular unit of the engine).',
          sample: 'pi / 3',
        },
      ],
      // Like `Sin`: no value at any infinity (oscillates toward the real
      // infinities, no limit at `~oo`).
      ...trigFunction('Cos', 5050, 'Cosine of an angle.', 'complex'),
      keywords: ['cosine'],
    },

    Tan: {
      examples: ['Tan(Pi / 3)', 'N(Tan(1))'],
      parameters: [
        {
          description:
            'The angle, in radians (or in the angular unit of the engine); an odd multiple of π/2 gives complex infinity.',
          sample: 'pi / 4',
        },
      ],
      // No value at any infinity. The POLES (odd multiples of π/2) are
      // in-carrier finite points whose VALUE is `~oo` — the carrier
      // restricts arguments, not results.
      ...trigFunction('Tan', 5100, 'Tangent of an angle.', 'complex'),
      keywords: ['tangent'],
    },

    /* converts (x, y) -> (radius, angle) */
    // ToPolarCoordinates: {
    //   domain: 'Functions',
    //   outputDomain: ['TupleOf', 'RealNumbers', 'RealNumbers'],
    // }
  },
  //
  // Functions defined using arithmetic functions or basic
  // trigonometric functions above
  //
  {
    // Note: we use the ISO 80000-2 standard names for inverse hyperbolic
    // functions: Arsinh, Arcosh, Artanh, etc. (not Arcsinh, Arccosh, Arctanh)
    // The "ar" prefix stands for "area", which is mathematically correct
    // since these functions relate to areas on a hyperbola, not arc lengths.
    // `Arcosh(+∞) = +∞`; `Arcosh(−∞) = +∞` as well, as `Ln(−∞)` (the
    // limit `∞ + iπ` has an infinite real part and a finite imaginary
    // part, and such a value is the real infinity `+∞`); no value at `~oo`
    // (the `Ln(~oo)` ruling — the modulus diverges in every direction but
    // the limit point does not exist).
    Arcosh: {
      ...trigFunction(
        'Arcosh',
        6200,
        'Inverse hyperbolic cosine (area hyperbolic cosine).',
        'complex | signed_infinity'
      ),
      examples: ['Arcosh(1)', 'N(Arcosh(2))'],
      parameters: [
        {
          description:
            'The hyperbolic cosine of the result; below 1 the result is complex.',
          sample: '2',
        },
      ],
    },

    Arcsin: {
      examples: ['Arcsin(1/2)', 'N(Arcsin(2))'],
      parameters: [
        {
          description:
            'The sine of the angle; outside [-1, 1] the result is complex.',
          sample: '1 / 2',
        },
      ],
      ...trigFunction(
        'Arcsin',
        5500,
        'Arcsine, the inverse sine function.',
        'complex'
      ),
      keywords: ['asin', 'inverse sine'],
      // Same carrier and rationale as `Sin` above: arcsine extends to the
      // whole finite complex plane (`Arcsin(2)` is complex) but has no
      // value at any infinity, so a non-finite argument is an
      // incompatible-type error — at boxing when provable (the validation
      // seam of a `canonical`-handler head), and in the factory's evaluate
      // handler for a value only evaluation reveals. The result stays the
      // wide `number` for the same compiled-lane reason as `Sin` above.
      // The parameter names `quantity`, as for `Sin`.
      signature: '(broadcastable<complex | quantity>) -> number',
    },

    // `Arsinh(±∞) = ±∞` (odd, increasing on the whole real line); the two
    // signs disagree, so no value at `~oo`.
    Arsinh: {
      ...trigFunction(
        'Arsinh',
        6100,
        'Inverse hyperbolic sine (area hyperbolic sine).',
        'complex | signed_infinity'
      ),
      examples: ['Arsinh(0)', 'N(Arsinh(1))'],
      parameters: [
        {
          description: 'The hyperbolic sine of the result; ±∞ gives ±∞.',
          sample: '1',
        },
      ],
    },

    // `Artanh(±∞) = ∓(π/2)i` — the imaginary asymptotes of the principal
    // branch (ruled 2026-09-01: a finite imaginary value at a real
    // infinity is encoded, not rejected). The two signs disagree, so no
    // value at `~oo`.
    Artanh: {
      ...trigFunction(
        'Artanh',
        6300,
        'Inverse hyperbolic tangent (area hyperbolic tangent).',
        'complex | signed_infinity'
      ),
      examples: ['Artanh(0)', 'N(Artanh(1/2))'],
      parameters: [
        {
          description:
            'The hyperbolic tangent of the result; ±1 gives ±∞, and outside [-1, 1] the result is complex.',
          sample: '1 / 2',
        },
      ],
    },

    Cosh: {
      examples: ['Cosh(0)', 'N(Cosh(1))'],
      parameters: [
        {
          description:
            'The number; a real number gives a result of at least 1, and ±∞ gives +∞.',
          sample: '1',
        },
      ],
      // `Cosh(±∞) = +∞`; no value at `~oo` (oscillates along the
      // imaginary directions).
      ...trigFunction(
        'Cosh',
        6050,
        'Hyperbolic cosine.',
        'complex | signed_infinity'
      ),
      keywords: ['hyperbolic cosine'],
    },

    // Cot/Csc/Sec: like the other circular functions, no value at any
    // infinity; their poles are in-carrier finite points valued `~oo`.
    Cot: {
      ...trigFunction(
        'Cot',
        5600,
        'Cotangent, the reciprocal of tangent.',
        'complex'
      ),
      examples: ['Cot(Pi / 6)', 'N(Cot(1))'],
      parameters: [
        {
          description:
            'The angle, in radians (or in the angular unit of the engine); a multiple of π gives complex infinity.',
          sample: 'pi / 6',
        },
      ],
    },

    Csc: {
      ...trigFunction(
        'Csc',
        5600,
        'Cosecant, the reciprocal of sine.',
        'complex'
      ),
      keywords: ['cosec', 'cosecant'],
      examples: ['Csc(Pi / 6)', 'N(Csc(1))'],
      parameters: [
        {
          description:
            'The angle, in radians (or in the angular unit of the engine); a multiple of π gives complex infinity.',
          sample: 'pi / 6',
        },
      ],
    },

    Sec: {
      ...trigFunction(
        'Sec',
        5600,
        'Secant, the reciprocal of cosine.',
        'complex'
      ),
      examples: ['Sec(Pi / 3)', 'N(Sec(1))'],
      parameters: [
        {
          description:
            'The angle, in radians (or in the angular unit of the engine); an odd multiple of π/2 gives complex infinity.',
          sample: 'pi / 3',
        },
      ],
    },

    Sinh: {
      examples: ['Sinh(0)', 'N(Sinh(1))'],
      parameters: [
        {
          description: 'The number; ±∞ gives ±∞.',
          sample: '1',
        },
      ],
      // `Sinh(±∞) = ±∞`; the two signs disagree, so no value at `~oo`.
      ...trigFunction(
        'Sinh',
        6000,
        'Hyperbolic sine.',
        'complex | signed_infinity'
      ),
      keywords: ['hyperbolic sine'],
    },

    /** = sin(z/2)^2 = (1 - cos z) / 2*/
    Haversine: {
      examples: ['Haversine(Pi / 3)', 'Haversine(x)'],
      parameters: [
        {
          description:
            'The angle, in radians (or in the angular unit of the engine); the result is (1 − cos(x))/2, in [0, 1].',
          sample: 'pi / 3',
        },
      ],
      description: 'Haversine function.',
      wikidata: 'Q2528380',
      // The parameter is the bare (finite) `real`, so an infinite argument
      // is rejected at the signature — `hav(±∞)` is NaN, outside this head's
      // domain (ruling L9(a) of the numeric-lattice ratification). Widening
      // it to the extended real line would also retype every undeclared
      // symbol used as an argument, which changes what the handler and the
      // compiler's real-versus-complex lowering see.
      signature: '(broadcastable<real>) -> number',
      // hav is entire (½(1−cos z)): finite real → [0,1] ⊂ finite real, but
      // `hav(±∞)` is NaN and a complex argument gives a complex value.
      type: (ops, context) =>
        BoxedType.forResult(
          numericTypeHandlerOnTypes(ops),
          context.engine._typeResolver
        ),
      // Evaluate the constructed ½(1−cos z) so `.N()` returns a number, not the
      // unevaluated expression; exact arguments still stay symbolic under
      // `evaluate()` (e.g. `Haversine(2) → ½(1−cos 2)`).
      evaluate: guardDigitsN(([z], { engine, numericApproximation }) =>
        engine
          .expr(['Divide', ['Subtract', 1, ['Cos', z]], 2])
          .evaluate({ numericApproximation })
      ),
    },

    /** = 2 * Arcsin(Sqrt(z)) */
    InverseHaversine: {
      examples: ['InverseHaversine(1/2)', 'N(InverseHaversine(1/4))'],
      parameters: [
        {
          description:
            'The haversine of the angle; inside [0, 1] the result is in [0, π] in radians (in the angular unit of the engine), and outside it the result is complex.',
          sample: '1 / 2',
        },
      ],
      description: 'Inverse haversine function.',
      //  Range ['Interval', [['Negate', 'Pi'], 'Pi'],
      signature: '(broadcastable<real>) -> number',
      // Real only on [0, 1] (`hav⁻¹(z) = 2·arcsin(√z)`): outside, the value
      // is finite complex (`hav⁻¹(−1) = 1.7627…i`); no real pole. Same
      // honest-join treatment as the Arcsin family (user ruling 2026-07-30):
      // a symbolic real of unknown magnitude claims `complex`, and
      // the compiled path emits complex code accordingly.
      type: (ops, context) =>
        BoxedType.forResult(
          boundedInverseTrigTypeOnTypes(ops, INVERSE_HAVERSINE_DOMAIN),
          context.engine._typeResolver
        ),
      // Evaluate the constructed 2·arcsin(√z): under `.N()` it numericizes,
      // and under `evaluate()` the exact fold applies (`InverseHaversine(1/2) →
      // 2·arcsin(√2/2) → 2·(π/4) → π/2`).
      evaluate: guardDigitsN(([x], { engine, numericApproximation }) =>
        engine
          .expr(['Multiply', 2, ['Arcsin', ['Sqrt', x]]])
          .evaluate({ numericApproximation })
      ),
    },
  },
  {
    // `Csch(±∞) = Sech(±∞) = 0`; no value at `~oo` (both oscillate along
    // the imaginary directions, where cosh/sinh have zeros).
    Csch: {
      ...trigFunction(
        'Csch',
        6200,
        'Hyperbolic cosecant, the reciprocal of hyperbolic sine.',
        'complex | signed_infinity'
      ),
      examples: ['N(Csch(1))'],
      parameters: [
        {
          description: 'The number; 0 gives complex infinity, and ±∞ gives 0.',
          sample: '1',
        },
      ],
    },

    Sech: {
      ...trigFunction(
        'Sech',
        6200,
        'Hyperbolic secant, the reciprocal of hyperbolic cosine.',
        'complex | signed_infinity'
      ),
      examples: ['Sech(0)', 'N(Sech(1))'],
      parameters: [
        {
          description:
            'The number; a real number gives a result in (0, 1], and ±∞ gives 0.',
          sample: '1',
        },
      ],
    },

    Tanh: {
      examples: ['Tanh(0)', 'N(Tanh(1))'],
      parameters: [
        {
          description:
            'The number; a real number gives a result in (-1, 1), and ±∞ gives ±1.',
          sample: '1',
        },
      ],
      // `Tanh(±∞) = ±1` (the horizontal asymptotes); the two signs
      // disagree, so no value at `~oo`.
      ...trigFunction(
        'Tanh',
        6200,
        'Hyperbolic tangent.',
        'complex | signed_infinity'
      ),
      keywords: ['hyperbolic tangent'],
    },
  },
  {
    Arccos: {
      examples: ['Arccos(1/2)', 'N(Arccos(1/3))'],
      parameters: [
        {
          description:
            'The cosine of the angle; outside [-1, 1] the result is complex.',
          sample: '1 / 2',
        },
      ],
      // Like `Arcsin`: extends to the whole finite complex plane but
      // diverges toward every infinity — no value at any of them.
      ...trigFunction(
        'Arccos',
        5550,
        'Arccosine, the inverse cosine function.',
        'complex'
      ),
      keywords: ['acos', 'inverse cosine'],
    },

    // `Arccot(+∞) = 0`, `Arccot(−∞) = π` (the ends of the engine's
    // (0, π) branch). The two disagree, so no value at `~oo` — this head
    // used to answer `Arccot(~oo) = 0`, which contradicted its own
    // `Arccot(−∞)`; the flip makes `~oo` an incompatible-type error.
    Arccot: {
      ...trigFunction(
        'Arccot',
        5650,
        'Arccotangent, the inverse cotangent function.',
        'complex | signed_infinity'
      ),
      examples: ['N(Arccot(1))', 'N(Arccot(-1))'],
      parameters: [
        {
          description:
            'The cotangent of the angle; the result is in (0, π) in radians (in the angular unit of the engine), with 0 at +∞ and π at −∞.',
          sample: '1',
        },
      ],
    },

    // Arcoth/Arcsch/Arcsec/Arccsc admit EVERY infinity (ruled
    // 2026-09-01): each is a composition through `1/x` whose inner head
    // (artanh, arsinh, arccos, arcsin) is continuous at 0, so all
    // directions of infinity — `+∞`, `−∞` and `~oo` alike — give the same
    // genuine value (0, 0, π/2, 0).
    Arcoth: {
      ...trigFunction(
        'Arcoth',
        6350,
        'Inverse hyperbolic cotangent (area hyperbolic cotangent).',
        'complex | infinity'
      ),
      examples: ['N(Arcoth(2))'],
      parameters: [
        {
          description:
            'The hyperbolic cotangent of the result; ±1 gives ±∞, and inside (-1, 1) the result is complex.',
          sample: '2',
        },
      ],
    },

    Arcsch: {
      ...trigFunction(
        'Arcsch',
        6250,
        'Inverse hyperbolic cosecant (area hyperbolic cosecant).',
        'complex | infinity'
      ),
      examples: ['N(Arcsch(1))'],
      parameters: [
        {
          description:
            'The hyperbolic cosecant of the result; 0 gives complex infinity.',
          sample: '1',
        },
      ],
    },

    Arcsec: {
      ...trigFunction(
        'Arcsec',
        5650,
        'Arcsecant, the inverse secant function.',
        'complex | infinity'
      ),
      examples: ['Arcsec(2)', 'N(Arcsec(3))'],
      parameters: [
        {
          description:
            'The secant of the angle; inside (-1, 1) the result is complex, and 0 has no value (an exact 0 stays unevaluated, a numeric 0 gives NaN).',
          sample: '2',
        },
      ],
    },

    // `Arsech(±∞) = (π/2)i` — both real approaches give `arcosh(0)`
    // (ruled 2026-09-01, the imaginary-value ruling) — but the complex
    // directions disagree (arcosh's branch cut passes through 0), so
    // unlike its four neighbors above `~oo` is off-carrier.
    Arsech: {
      ...trigFunction(
        'Arsech',
        6250,
        'Inverse hyperbolic secant (area hyperbolic secant).',
        'complex | signed_infinity'
      ),
      examples: ['Arsech(1)', 'N(Arsech(1/2))'],
      parameters: [
        {
          description:
            'The hyperbolic secant of the result; 0 gives +∞, and outside [0, 1] the result is complex.',
          sample: '1 / 2',
        },
      ],
    },

    Arccsc: {
      ...trigFunction(
        'Arccsc',
        5650,
        'Arccosecant, the inverse cosecant function.',
        'complex | infinity'
      ),
      examples: ['Arccsc(2)', 'N(Arccsc(3))'],
      parameters: [
        {
          description:
            'The cosecant of the angle; inside (-1, 1) the result is complex, and 0 has no value (an exact 0 stays unevaluated, a numeric 0 gives NaN).',
          sample: '2',
        },
      ],
    },

    // `Coth(±∞) = ±1`; the two signs disagree, so no value at `~oo`.
    Coth: {
      ...trigFunction(
        'Coth',
        6300,
        'Hyperbolic cotangent, the reciprocal of hyperbolic tangent.',
        'complex | signed_infinity'
      ),
      examples: ['N(Coth(1))'],
      parameters: [
        {
          description: 'The number; 0 gives complex infinity, and ±∞ gives ±1.',
          sample: '1',
        },
      ],
    },

    //
    // Sinc/FresnelS/FresnelC/SinIntegral/CosIntegral follow the same pattern
    // as Gamma/Zeta in `library/arithmetic.ts`: exact special values fold in
    // `evaluate()`; an inexact (float) argument numericizes even under plain
    // `evaluate()` (policy D2 — no exactness to preserve), and
    // `numericApproximation` (`.N()`) always numericizes.
    // `shouldNumericize()` dispatches to the machine kernel or, when the
    // engine precision exceeds machine precision, the bignum kernel. A
    // complex argument uses a complex kernel, which computes in doubles at
    // every precision; on the imaginary axis, an identity with a real kernel
    // gives the part that is a constant exactly. A complex value past the
    // range of doubles stays unevaluated (`complexKernelValue()`).
    //

    /** sinc(x) = sin(x)/x with sinc(0) = 1 (unnormalized cardinal sine) */
    Sinc: {
      examples: ['Sinc(0)', 'N(Sinc(1))'],
      parameters: [
        {
          description: 'The number; 0 gives 1, and ±∞ gives 0.',
          sample: 'pi / 2',
        },
      ],
      description: 'Unnormalized sinc function: sin(x)/x with sinc(0)=1.',
      complexity: 5100,
      // The carrier is every point where sinc has a value: the finite
      // complex numbers (entire, sinc(0) = 1) and the signed infinities
      // (`sinc(±∞) = 0`). Every value is finite, so the RESULT is plain
      // `complex`. `~oo` is off-carrier — sin(z)/z has no limit at
      // complex infinity (it diverges along the imaginary directions) —
      // and errors at BOXING (no `canonical` handler bypasses
      // validation here). `NaN` propagates (explicit: this carrier is
      // not a subtype of `complex`, so the derived default would be
      // `reject`).
      signature: '(broadcastable<complex | signed_infinity>) -> complex',
      nanBehavior: 'propagate',
      type: ([x], context) =>
        BoxedType.forResult(
          boundedEntireRealType(x),
          context.engine._typeResolver
        ),
      evaluate: guardDigitsN(
        ([x], { numericApproximation, engine: ce, expression }) => {
          // An exact constant argument (`Pi`, `Pi / 2`): sin(x)/x when sin(x)
          // has an exact value, so `sinc(π)` is exactly 0 and `sinc(π/2)` is
          // 2/π. Read on the operand BEFORE its numeric evaluation (under
          // `.N()` the handler receives the float `3.14…`, whose sinc is
          // `1.2e-25`), as the trigonometric factory reads its raw operand.
          // Only a pure operand: evaluating a call that is not pure again
          // (a host function that returns a new value at each call) would
          // call it a second time, and give the sinc of another value.
          const raw = exactOperandSource(expression, 1, 0) ?? x;
          // Not at 0 (the evaluated operand): `sinc(0) = 1` below, where
          // sin(x)/x would be 0/0 — as when a bound index `n` is 0 in a sum.
          // `Sinc` does not depend on the angular unit: its operand is always
          // in radians. But `Sin` reads its operand in `ce.angularUnit`, so
          // convert `raw` radians to that unit first (divide by the radians per
          // unit, `π/180` in degrees). Without this conversion, in degrees
          // `Sinc(10·Floor(π))` would use `Sin(30) = 1/2` and give 1/60 instead
          // of sin(30)/30 = −0.0329.
          if (
            !isNumber(raw) &&
            !(isNumber(x) && x.isSame(0)) &&
            raw.unknowns.length === 0 &&
            raw.type.matches('real')
          ) {
            const s = ce
              .function('Sin', [
                ce.function('Divide', [raw, angularChainFactor(ce)]),
              ])
              .evaluate();
            if (isNumber(s) && s.isExact) {
              const exact = ce.function('Divide', [s, raw]).evaluate();
              return numericApproximation ? exact.N() : exact;
            }
          }
          if (!isNumber(x)) return undefined;
          if (!x.isComplex) {
            // Exact special values, regardless of numericApproximation
            if (x.isSame(0)) return floatIfFloatOperand([x], ce.One);
            if (x.isInfinity) return ce.Zero;
          }
          if (!shouldNumericize(numericApproximation, x)) return undefined;
          // On the imaginary axis sinc(iy) = sinh(y)/y, a real value: the
          // imaginary part is exactly 0. The value is positive, so a value past
          // the range of doubles (`sinc(800i)`) is +∞.
          const onAxis = applyOnImaginaryAxis(
            x,
            (y) => [sincImaginaryAxis(y), 0],
            (y) => [y.sinh(ce.precision).div(y, ce.precision), 0]
          );
          if (onAxis === null) return ce.PositiveInfinity;
          if (onAxis !== undefined) return onAxis;
          return complexKernelValue(
            apply(
              x,
              (x) => sinc(x),
              (x) => bigSinc(x, ce.precision),
              sincComplex
            )
          );
        }
      ),
    },

    /** FresnelS(x) = ∫₀ˣ sin(πt²/2) dt — odd function, S(∞) = 1/2 */
    FresnelS: {
      examples: ['FresnelS(+oo)', 'N(FresnelS(1))'],
      parameters: [
        {
          description: 'The upper limit of the integral from 0; ±∞ gives ±1/2.',
          sample: '1',
        },
      ],
      description: 'Fresnel sine integral.',
      complexity: 5200,
      // Same carrier rationale as `Sinc` above: entire with genuine
      // finite values at the signed infinities (`S(±∞) = ±1/2`), no
      // limit at `~oo` (off-carrier, a boxing error), result `complex`
      // (every value finite), `NaN` propagates by explicit declaration.
      signature: '(broadcastable<complex | signed_infinity>) -> complex',
      nanBehavior: 'propagate',
      type: ([x], context) =>
        BoxedType.forResult(
          boundedEntireRealType(x),
          context.engine._typeResolver
        ),
      evaluate: guardDigitsN(([x], { numericApproximation, engine: ce }) => {
        if (!isNumber(x)) return undefined;
        if (!x.isComplex) {
          // Exact special values, regardless of numericApproximation
          if (x.isSame(0)) return floatIfFloatOperand([x], ce.Zero);
          if (x.isInfinity) return x.isPositive ? ce.Half : ce.Half.neg();
        }
        if (!shouldNumericize(numericApproximation, x)) return undefined;
        // On the imaginary axis S(iy) = −i·S(y): the real part is exactly 0,
        // and the real kernels compute the other part.
        const onAxis = applyOnImaginaryAxis(
          x,
          (y) => [0, -fresnelS(y)],
          (y) => [0, bigFresnelS(y, ce.precision).neg()]
        );
        if (onAxis !== undefined) return onAxis ?? undefined;
        return complexKernelValue(
          apply(
            x,
            (x) => fresnelS(x),
            (x) => bigFresnelS(x, ce.precision),
            fresnelSComplex
          )
        );
      }),
    },

    /** FresnelC(x) = ∫₀ˣ cos(πt²/2) dt — odd function, C(∞) = 1/2 */
    FresnelC: {
      examples: ['FresnelC(+oo)', 'N(FresnelC(1))'],
      parameters: [
        {
          description: 'The upper limit of the integral from 0; ±∞ gives ±1/2.',
          sample: '1',
        },
      ],
      description: 'Fresnel cosine integral.',
      complexity: 5200,
      // Same carrier rationale as `Sinc` above: entire with genuine
      // finite values at the signed infinities (`C(±∞) = ±1/2`), no
      // limit at `~oo` (off-carrier, a boxing error), result `complex`
      // (every value finite), `NaN` propagates by explicit declaration.
      signature: '(broadcastable<complex | signed_infinity>) -> complex',
      nanBehavior: 'propagate',
      type: ([x], context) =>
        BoxedType.forResult(
          boundedEntireRealType(x),
          context.engine._typeResolver
        ),
      evaluate: guardDigitsN(([x], { numericApproximation, engine: ce }) => {
        if (!isNumber(x)) return undefined;
        if (!x.isComplex) {
          // Exact special values, regardless of numericApproximation
          if (x.isSame(0)) return floatIfFloatOperand([x], ce.Zero);
          if (x.isInfinity) return x.isPositive ? ce.Half : ce.Half.neg();
        }
        if (!shouldNumericize(numericApproximation, x)) return undefined;
        // On the imaginary axis C(iy) = i·C(y): the real part is exactly 0,
        // and the real kernels compute the other part.
        const onAxis = applyOnImaginaryAxis(
          x,
          (y) => [0, fresnelC(y)],
          (y) => [0, bigFresnelC(y, ce.precision)]
        );
        if (onAxis !== undefined) return onAxis ?? undefined;
        return complexKernelValue(
          apply(
            x,
            (x) => fresnelC(x),
            (x) => bigFresnelC(x, ce.precision),
            fresnelCComplex
          )
        );
      }),
    },

    /**
     * SinIntegral(x) = ∫₀ˣ sin t / t dt — odd function, Si(±∞) = ±π/2.
     * A real argument above machine precision has the digits asked for or the
     * head stays unevaluated (`bigSinIntegral`); a complex argument is
     * machine-precision.
     */
    SinIntegral: {
      examples: ['SinIntegral(+oo)', 'N(SinIntegral(1))'],
      parameters: [
        {
          description: 'The upper limit of the integral from 0; ±∞ gives ±π/2.',
          sample: '1',
        },
      ],
      description: 'Sine integral: ∫₀ˣ sin(t)/t dt.',
      complexity: 5200,
      // The four trigonometric integrals share the carrier
      // `complex | infinity` (every finite complex point has a value — they
      // are entire, or have a pole at 0 — and the infinite points are
      // decided in each handler), explicit `nanBehavior: 'propagate'` (the
      // carrier is not a subtype of `complex`, so the derived policy would
      // be `reject`), the wide `number` result (the compiled lanes read
      // it), and boxing as the seam (no `canonical` handler). At `~oo` none
      // of the four has a value —
      // `Si(iy) = i·Shi(y)` diverges while `Si(±∞) = ±π/2` — so all four
      // answer `NaN` there (ruling recorded in
      // `docs/plans/2026-08-30-error-model-implementation.md`, Phase F
      // batch 8).
      signature: '(broadcastable<complex | infinity>) -> number',
      nanBehavior: 'propagate',
      // Si is entire and odd: a real argument → finite real (including ±∞:
      // Si(±∞) = ±π/2); a finite complex argument → finite complex value. An
      // operand of unproven realness (a `number`-typed symbol) must not claim
      // real — it keeps the generic finite-point hedge. A NaN operand is
      // refuted as an extended real, so it takes the finite test below and
      // reaches the same `number` an explicit NaN gate would give.
      type: ([x], context) => {
        if (!x)
          return BoxedType.forResult('number', context.engine._typeResolver);
        const extendedReal = typeFact(x.type, EXTENDED_REAL_TYPE);
        if (extendedReal === false)
          return BoxedType.forResult(
            x.facts.finite === true ? 'complex' : 'number',
            context.engine._typeResolver
          );
        if (extendedReal === true)
          return BoxedType.forResult('real', context.engine._typeResolver);
        return BoxedType.forResult('number', context.engine._typeResolver);
      },
      evaluate: guardDigitsN(([x], { numericApproximation, engine: ce }) => {
        if (!isNumber(x)) return undefined;
        // Exact special values, regardless of numericApproximation.
        const point = infinitePoint(x);
        if (point === '+oo' || point === '-oo') {
          const v = point === '+oo' ? ce.Pi.div(2) : ce.Pi.div(-2);
          if (numericApproximation) return v.N();
          // With a user value of `Pi`, the call stays symbolic
          // (`holdsShadowedPi()`).
          return holdsShadowedPi(ce, v) ? undefined : v;
        }
        // No limit at `~oo`: the indeterminate form.
        if (point !== undefined) return ce.NaN;
        if (!x.isComplex && x.isSame(0))
          return floatIfFloatOperand([x], ce.Zero);
        if (!shouldNumericize(numericApproximation, x)) return undefined;
        // On the imaginary axis Si(iy) = i·Shi(y): the real part is exactly
        // 0, and the real kernel of Shi computes the other part. A value
        // past the number range (`Si(1000i)`) stays unevaluated.
        const onAxis = applyOnImaginaryAxis(x, (y) => [0, sinhIntegral(y)]);
        if (onAxis !== undefined) return onAxis ?? undefined;
        // Above machine precision a real argument has the digits asked for
        // or the head stays unevaluated, never a double.
        if (bignumPreferred(ce) && !x.isComplex && !Number.isNaN(x.re)) {
          const value = bigSinIntegral(ce, bigRealOperand(ce, x), ce.precision);
          return value === undefined ? undefined : boxBignumApprox(ce, value);
        }
        // Real args use the machine kernel; complex args the E₁-based kernel.
        return apply(x, (x) => sinIntegral(x), undefined, sinIntegralComplex);
      }),
    },

    /**
     * CosIntegral(x) = γ + ln x + ∫₀ˣ (cos t − 1)/t dt — Ci(0⁺) = −∞,
     * Ci(∞) = 0. For x < 0 the value is the PRINCIPAL one, `Ci(−x) = Ci(x) +
     * iπ` (Mathematica's `CosIntegral[-1]` is `0.337 + 3.142i`; the engine's
     * own `Ln(−1) = iπ` is the same convention; ruling recorded in
     * `docs/plans/2026-08-30-error-model-implementation.md`, Phase F
     * batch 8). Above machine precision a real argument has the digits
     * asked for or the head stays unevaluated (`bigCosIntegral`).
     */
    CosIntegral: {
      examples: ['N(CosIntegral(1))'],
      parameters: [
        {
          description:
            'The number; 0 gives −∞, +∞ gives 0, and a negative real number gives a complex value.',
          sample: '1',
        },
      ],
      description: 'Cosine integral: γ + ln(x) + ∫₀ˣ (cos(t)−1)/t dt.',
      complexity: 5200,
      // Carrier, NaN policy, result and seam: see `SinIntegral` above.
      // The infinite points: `Ci(+∞) = 0` (Ci(10⁶) = −3.5·10⁻⁷) and
      // `Ci(−∞) = iπ` — the real part vanishes as it does at `+∞`, the
      // imaginary part is the constant π of the principal branch (the
      // same encoding as a finite imaginary value at a real infinity,
      // `Artanh(±∞) = ∓iπ/2`).
      signature: '(broadcastable<complex | infinity>) -> number',
      nanBehavior: 'propagate',
      // On the NON-NEGATIVE extended real line the value is on the extended
      // real line: `Ci(0) = −∞` is the one infinite value, so the claim has
      // to spell the signed infinities out — the bare name `real` denotes
      // the finite reals and would exclude the pole. Proving the argument
      // finite does not narrow the claim, because the pole is AT a finite
      // argument. A negative real argument gives a COMPLEX value (`Ci(x) +
      // iπ`), so realness alone proves nothing and the claim is `number`.
      // A finite complex argument → finite complex value. Unproven realness
      // → `number`. A NaN operand is refuted as an extended real, so it takes
      // the finite test and reaches `number` without a separate NaN gate.
      type: ([x], context) => {
        if (!x)
          return BoxedType.forResult('number', context.engine._typeResolver);
        const extendedReal = typeFact(x.type, EXTENDED_REAL_TYPE);
        if (extendedReal === false)
          return BoxedType.forResult(
            x.facts.finite === true ? 'complex' : 'number',
            context.engine._typeResolver
          );
        return BoxedType.forResult(
          extendedReal === true &&
            nonNegativeSign(operandSgnOnTypes(x)) === true
            ? EXTENDED_REAL_TYPE
            : 'number',
          context.engine._typeResolver
        );
      },
      evaluate: guardDigitsN(([x], { numericApproximation, engine: ce }) => {
        if (!isNumber(x)) return undefined;
        // Exact special values, regardless of numericApproximation.
        const point = infinitePoint(x);
        if (point === '+oo') return ce.Zero;
        if (point === '-oo') {
          const v = ce.I.mul(ce.Pi);
          if (numericApproximation) return v.N();
          // With a user value of `Pi`, the call stays symbolic
          // (`holdsShadowedPi()`).
          return holdsShadowedPi(ce, v) ? undefined : v;
        }
        // No limit at `~oo`: the indeterminate form.
        if (point !== undefined) return ce.NaN;
        if (!x.isComplex && x.isSame(0)) return ce.NegativeInfinity;
        if (!shouldNumericize(numericApproximation, x)) return undefined;
        // On the imaginary axis Ci(iy) = Chi(|y|) + sign(y)·iπ/2, from the
        // real kernel of Chi. A value past the number range (`Ci(1000i)`,
        // where Chi(1000) overflows) stays unevaluated.
        const onAxis = applyOnImaginaryAxis(x, (y) => [
          coshIntegral(y),
          Math.sign(y) * (Math.PI / 2),
        ]);
        if (onAxis !== undefined) return onAxis ?? undefined;
        // Above machine precision a real argument has the digits asked for
        // or the head stays unevaluated, never a double. A negative one is
        // the principal value `Ci(−x) = Ci(x) + iπ`.
        if (bignumPreferred(ce) && !x.isComplex && !Number.isNaN(x.re))
          return bigPrincipalValue(ce, bigRealOperand(ce, x), bigCosIntegral);
        // A non-negative real argument uses the machine kernel; a negative
        // real one is the principal value `Ci(−x) = Ci(x) + iπ`, built from
        // the real kernel (the complex kernel hands an exactly-real
        // argument back to the real kernel, which would drop the offset).
        return apply(
          x,
          (v) =>
            v < 0 ? ce.complex(cosIntegral(-v), Math.PI) : cosIntegral(v),
          undefined,
          cosIntegralComplex
        );
      }),
    },

    /**
     * SinhIntegral(x) = ∫₀ˣ sinh(t)/t dt — odd and entire, Shi(±∞) = ±∞.
     * Above machine precision a real argument has the digits asked for or the
     * head stays unevaluated (`bigSinhIntegral`).
     */
    SinhIntegral: {
      examples: ['SinhIntegral(0)', 'N(SinhIntegral(1))'],
      parameters: [
        {
          description: 'The upper limit of the integral from 0; ±∞ gives ±∞.',
          sample: '1',
        },
      ],
      description: 'Hyperbolic sine integral: ∫₀ˣ sinh(t)/t dt.',
      complexity: 5200,
      // Carrier, NaN policy, result and seam: see `SinIntegral` above.
      signature: '(broadcastable<complex | infinity>) -> number',
      nanBehavior: 'propagate',
      // Shi is entire and odd: a finite real → finite real, a finite complex
      // argument → finite complex value, Shi(±∞) = ±∞. An argument only known
      // to be on the EXTENDED real line therefore needs the extended real line
      // as its claim — the bare name `real` denotes the finite reals and would
      // exclude ±∞. Unproven realness → `number` (Shi is unbounded, so no
      // finite hedge is available). A NaN operand is refuted as an extended
      // real, so it takes the finite test and reaches `number` without a
      // separate NaN gate.
      type: ([x], context) => {
        if (!x)
          return BoxedType.forResult('number', context.engine._typeResolver);
        const extendedReal = typeFact(x.type, EXTENDED_REAL_TYPE);
        if (extendedReal === false)
          return BoxedType.forResult(
            x.facts.finite === true ? 'complex' : 'number',
            context.engine._typeResolver
          );
        if (extendedReal === true)
          return BoxedType.forResult(
            x.facts.finite === true ? 'real' : EXTENDED_REAL_TYPE,
            context.engine._typeResolver
          );
        return BoxedType.forResult('number', context.engine._typeResolver);
      },
      evaluate: guardDigitsN(([x], { numericApproximation, engine: ce }) => {
        if (!isNumber(x)) return undefined;
        // Exact special values, regardless of numericApproximation
        const point = infinitePoint(x);
        if (point === '+oo') return ce.PositiveInfinity;
        if (point === '-oo') return ce.NegativeInfinity;
        // No limit at `~oo`: the indeterminate form.
        if (point !== undefined) return ce.NaN;
        if (!x.isComplex && x.isSame(0))
          return floatIfFloatOperand([x], ce.Zero);
        if (!shouldNumericize(numericApproximation, x)) return undefined;
        // On the imaginary axis Shi(iy) = i·Si(y): the real part is exactly
        // 0, and the real kernel of Si computes the other part.
        const onAxis = applyOnImaginaryAxis(x, (y) => [0, sinIntegral(y)]);
        if (onAxis !== undefined) return onAxis ?? undefined;
        // Above machine precision a real argument has the digits asked for
        // or the head stays unevaluated, never a double.
        if (bignumPreferred(ce) && !x.isComplex && !Number.isNaN(x.re)) {
          const value = bigSinhIntegral(
            ce,
            bigRealOperand(ce, x),
            ce.precision
          );
          return value === undefined ? undefined : boxBignumApprox(ce, value);
        }
        // Real args use the machine kernel; complex args the Si-based kernel.
        return apply(x, (x) => sinhIntegral(x), undefined, sinhIntegralComplex);
      }),
    },

    /**
     * CoshIntegral(x) = γ + ln|x| + ∫₀ˣ (cosh t − 1)/t dt — Chi(0⁺) = −∞,
     * Chi(∞) = ∞. For x < 0 the value is the PRINCIPAL one, `Chi(−x) =
     * Chi(x) + iπ` (the `CosIntegral` convention above).
     * Above machine precision a real argument has the digits asked for or the
     * head stays unevaluated (`bigCoshIntegral`).
     */
    CoshIntegral: {
      examples: ['N(CoshIntegral(1))'],
      parameters: [
        {
          description:
            'The number; 0 gives −∞, ±∞ gives +∞, and a negative real number gives a complex value.',
          sample: '1',
        },
      ],
      description:
        'Hyperbolic cosine integral: γ + ln|x| + ∫₀ˣ (cosh(t)−1)/t dt.',
      complexity: 5200,
      // Carrier, NaN policy, result and seam: see `SinIntegral` above.
      // The infinite points: `Chi(+∞) = +∞` (Chi(100) = 1.4·10⁴¹) and
      // `Chi(−∞) = +∞`: the principal value tends to `∞ + iπ`, an infinite
      // real part with a finite imaginary offset, and such a value is the
      // real infinity `+∞` (as `Ln(−∞)`).
      signature: '(broadcastable<complex | infinity>) -> number',
      nanBehavior: 'propagate',
      // On the NON-NEGATIVE extended real line the value is on the extended
      // real line: `Chi(0) = −∞` and `Chi(+∞) = +∞` are both infinite, so
      // the claim has to spell the signed infinities out — the bare name
      // `real` denotes the finite reals and would exclude them. Proving the
      // argument finite does not narrow the claim, because the pole is AT a
      // finite argument. A negative real argument gives a COMPLEX value
      // (`Chi(x) + iπ`), so realness alone proves nothing and the claim is
      // `number`. A finite complex argument → finite complex value.
      // Unproven realness → `number`. A NaN operand is refuted as an extended
      // real, so it takes the finite test and reaches `number` without a
      // separate NaN gate.
      type: ([x], context) => {
        if (!x)
          return BoxedType.forResult('number', context.engine._typeResolver);
        const extendedReal = typeFact(x.type, EXTENDED_REAL_TYPE);
        if (extendedReal === false)
          return BoxedType.forResult(
            x.facts.finite === true ? 'complex' : 'number',
            context.engine._typeResolver
          );
        return BoxedType.forResult(
          extendedReal === true &&
            nonNegativeSign(operandSgnOnTypes(x)) === true
            ? EXTENDED_REAL_TYPE
            : 'number',
          context.engine._typeResolver
        );
      },
      evaluate: guardDigitsN(([x], { numericApproximation, engine: ce }) => {
        if (!isNumber(x)) return undefined;
        // Exact special values, regardless of numericApproximation.
        const point = infinitePoint(x);
        // `Chi(−∞)` tends to `∞ + iπ`, which is the real infinity `+∞`.
        if (point === '+oo' || point === '-oo') return ce.PositiveInfinity;
        // No limit at `~oo`: the indeterminate form.
        if (point !== undefined) return ce.NaN;
        if (!x.isComplex && x.isSame(0)) return ce.NegativeInfinity;
        if (!shouldNumericize(numericApproximation, x)) return undefined;
        // On the imaginary axis Chi(iy) = Ci(|y|) + sign(y)·iπ/2, from the
        // real kernel of Ci.
        const onAxis = applyOnImaginaryAxis(x, (y) => [
          cosIntegral(y),
          Math.sign(y) * (Math.PI / 2),
        ]);
        if (onAxis !== undefined) return onAxis ?? undefined;
        // Above machine precision a real argument has the digits asked for
        // or the head stays unevaluated, never a double. A negative one is
        // the principal value `Chi(−x) = Chi(x) + iπ`.
        if (bignumPreferred(ce) && !x.isComplex && !Number.isNaN(x.re))
          return bigPrincipalValue(ce, bigRealOperand(ce, x), bigCoshIntegral);
        // A non-negative real argument uses the machine kernel; a negative
        // real one is the principal value `Chi(−x) = Chi(x) + iπ`, built
        // from the real kernel (see `CosIntegral` above).
        return apply(
          x,
          (v) =>
            v < 0 ? ce.complex(coshIntegral(-v), Math.PI) : coshIntegral(v),
          undefined,
          coshIntegralComplex
        );
      }),
    },

    /* converts (radius, angle) -> (x, y) */
    // FromPolarCoordinates: {
    //   domain: 'Function',
    //   outputDomain: ['TupleOf', 'RealNumbers', 'RealNumbers'],
    // },
    InverseFunction: {
      examples: ['InverseFunction(Sin)', 'InverseFunction(Tan)(1)'],
      parameters: [
        {
          description:
            'The function to invert; a function with no known inverse leaves the call unevaluated.',
          sample: 'sin',
        },
      ],
      description: 'Inverse of a function.',
      lazy: true,
      signature: '(function) -> function',
      canonical: (ops, { engine }) => {
        // The canonical handler is responsible for validating the arguments
        ops = checkArity(engine, ops, 1);
        return (
          processInverseFunction(engine, ops) ??
          engine._fn('InverseFunction', ops)
        );
      },
      evaluate: (ops, { engine: ce }) => processInverseFunction(ce, ops),
    },
  },

  //
  // Trigonometric rewrite verbs (transformation functions like Expand/Factor).
  // These are `lazy` so the operand is transformed structurally rather than
  // evaluated first, then the result is canonicalized. As for `Expand`, the
  // operand is first reduced by `reduceTransformerOperand()`: a symbol that
  // holds a value is replaced by that value (`TrigExpand(y)` with
  // `y := Sin(2x)` expands `Sin(2x)`), and an inner transformer is evaluated
  // (`TrigReduce(TrigExpand(Cos(2x)))` reduces the expanded form).
  //
  {
    TrigExpand: {
      examples: [
        'TrigExpand(Sin(a + b))',
        'TrigExpand(Sin(2x))',
        'TrigExpand(Cos(2 * x))',
      ],
      parameters: [
        {
          description:
            'The expression whose trigonometric and hyperbolic functions are expanded.',
          sample: 'sin(2x)',
        },
      ],
      description:
        'Expand trigonometric and hyperbolic functions of sums and integer ' +
        'multiples of angles.',
      lazy: true,
      signature: '(value) -> value',
      type: ([x], context) => {
        const t = trigRewriteType(context, x, true);
        return t === undefined
          ? undefined
          : BoxedType.forResult(t, context.engine._typeResolver);
      },
      // The operand is bound here (`.canonical` evaluates nothing), so the
      // type handler reads its type with the binding it is evaluated with.
      canonical: (ops, { engine }) =>
        engine._fn(
          'TrigExpand',
          checkArity(
            engine,
            ops.map((x) => x.canonical),
            1
          )
        ),
      evaluate: ([x], { numericApproximation }) => {
        if (!x) return x;
        const target = reduceTransformerOperand(x.canonical);
        // An absent operand is refused, as `Expand` refuses it.
        const refused = absentTransformerOperandError('TrigExpand', 1, target);
        if (refused) return refused;
        const r = trigExpand(target);
        return numericApproximation ? r.N() : r;
      },
    },

    TrigToExp: {
      examples: ['TrigToExp(Sin(x))', 'TrigToExp(Cos(x))'],
      parameters: [
        {
          description: 'The expression to rewrite.',
          sample: 'cos(x)',
        },
      ],
      description:
        'Rewrite trigonometric and hyperbolic functions in terms of the ' +
        'complex exponential, exactly.',
      lazy: true,
      signature: '(value) -> value',
      type: ([x], context) => {
        const t = trigRewriteType(context, x, true);
        return t === undefined
          ? undefined
          : BoxedType.forResult(t, context.engine._typeResolver);
      },
      // The operand is bound here (`.canonical` evaluates nothing), so the
      // type handler reads its type with the binding it is evaluated with.
      canonical: (ops, { engine }) =>
        engine._fn(
          'TrigToExp',
          checkArity(
            engine,
            ops.map((x) => x.canonical),
            1
          )
        ),
      evaluate: ([x], { numericApproximation }) => {
        if (!x) return x;
        const target = reduceTransformerOperand(x.canonical);
        // An absent operand is refused, as `Expand` refuses it.
        const refused = absentTransformerOperandError('TrigToExp', 1, target);
        if (refused) return refused;
        const r = trigToExp(target);
        return numericApproximation ? r.N() : r;
      },
    },

    TrigReduce: {
      examples: ['TrigReduce(Sin(x)^2)', 'TrigReduce(Sin(x) * Cos(x))'],
      parameters: [
        {
          description: 'The expression whose products and powers are reduced.',
          sample: 'sin(x)^2',
        },
      ],
      description:
        'Rewrite products and integer powers of trigonometric and hyperbolic ' +
        'functions as a linear combination of functions of multiple angles ' +
        '(the inverse of TrigExpand).',
      lazy: true,
      signature: '(value) -> value',
      type: ([x], context) => {
        const t = trigRewriteType(context, x, false);
        return t === undefined
          ? undefined
          : BoxedType.forResult(t, context.engine._typeResolver);
      },
      // The operand is bound here (`.canonical` evaluates nothing), so the
      // type handler reads its type with the binding it is evaluated with.
      canonical: (ops, { engine }) =>
        engine._fn(
          'TrigReduce',
          checkArity(
            engine,
            ops.map((x) => x.canonical),
            1
          )
        ),
      evaluate: ([x], { numericApproximation }) => {
        if (!x) return x;
        const target = reduceTransformerOperand(x.canonical);
        // An absent operand is refused, as `Expand` refuses it.
        const refused = absentTransformerOperandError('TrigReduce', 1, target);
        if (refused) return refused;
        const r = trigReduce(target);
        return numericApproximation ? r.N() : r;
      },
    },
  },
];

/** `InverseHaversine`: real on `[0, 1]`, finite complex outside, no real pole. */
const INVERSE_HAVERSINE_DOMAIN: RealDomain = {
  real: [iv(0, true, 1, true)],
  complex: [iv(-Infinity, false, 0, false), iv(1, false, Infinity, false)],
  poles: [],
  poleType: 'number',
};

/**
 * If `expr` is a `Quantity` with an angular unit (deg, rad, grad, etc.),
 * return a plain numeric expression in radians.  Otherwise return `null`.
 *
 * An EXACT magnitude (an exact number literal, or an exact constant
 * expression such as `π/2`) is converted with the exact factor of the unit
 * (`exactUnitConversion()`, which gives the factor as a fraction and a power
 * of π): `30 deg` is `π/6`, so `sin(30 deg)` evaluates to `1/2`, as `sin(π/6)`
 * does. The machine factor gave the float `0.5235987755982988`, and
 * `evaluate()` then gave `0.4999999999999999`. A float magnitude is
 * converted with the machine factor.
 *
 * Only handles simple symbol units (not compound expressions).
 * The `Number.isFinite` check intentionally rejects both `undefined`
 * (from `.re` on non-numeric expressions) and `Infinity`.
 */
function angularQuantityToRadians(expr: Expression): Expression | null {
  if (!isFunction(expr, 'Quantity')) return null;

  const unitArg = expr.op2;
  if (!isSymbol(unitArg)) return null;
  const unitSymbol = unitArg.symbol;

  if (!isAngularUnit(unitSymbol)) return null;

  const m = expr.op1;
  // A magnitude that is a `Measurement` (`(30 ± 0.1) deg`) is scaled as a
  // measurement: the `multiply` hook of the measurement kind scales the
  // nominal value and the uncertainty, and the trigonometric function then
  // applies to the measurement through its `apply` hook, which propagates
  // the uncertainty. Reading `.re` would keep only the nominal value.
  if (isFunction(m, 'Measurement')) {
    const map = exactUnitConversion(unitSymbol, 'rad');
    if (map === null || map.offset[0] !== 0n) return null;
    const ce = expr.engine;
    const factor: Expression[] = [ce.number(map.factor)];
    if (map.piPower !== 0)
      factor.push(ce.function('Power', [ce.Pi, ce.number(map.piPower)]));
    return m.mul(ce.function('Multiply', factor));
  }
  if (
    (isNumber(m) && m.isExact && m.isFinite === true) ||
    (!isNumber(m) && isExactConstantExpression(m))
  ) {
    const map = exactUnitConversion(unitSymbol, 'rad');
    if (map !== null && map.offset[0] === 0n) {
      const ce = expr.engine;
      const factor: Expression[] = [ce.number(map.factor)];
      if (map.piPower !== 0)
        factor.push(ce.function('Power', [ce.Pi, ce.number(map.piPower)]));
      return ce.function('Multiply', [...factor, m]);
    }
  }

  const scale = getUnitScale(unitSymbol);
  if (scale === null) return null;

  const magnitude = expr.op1.re;
  if (!Number.isFinite(magnitude)) return null;

  return expr.engine.number(magnitude * scale);
}

/**
 * The value of the trigonometric function `operator` of the quantity `q`
 * when `q` is an operand that only the evaluation revealed (the value of a
 * symbol): the function of the angle in radians when `q` is an angle
 * (`angularQuantityToRadians()`), evaluated (or approximated under `.N()`);
 * `undefined` (the call stays unevaluated) for another quantity
 * (`Sin(2 m)`).
 */
function quantityTrigValue(
  operator: string,
  q: Expression,
  numericApproximation: boolean | undefined
): Expression | undefined {
  const radians = angularQuantityToRadians(q);
  if (radians === null) return undefined;
  return q.engine
    .function(operator, [radians])
    .evaluate({ numericApproximation: numericApproximation === true });
}

/**
 * Can `DMS`'s degrees/minutes/seconds operands be folded into a single
 * degree count by reading `.re`?
 *
 * Only when each present component is a REAL number: `.re` is NaN for an
 * operand that is not a number literal (a symbol, or a call such as
 * `At([30, 2], 1)` that has not been evaluated yet), and it drops the
 * imaginary part of a complex one. The declared signature is
 * `(real, real?, real?) -> real`, but `DMS` supplies its own `canonical`
 * handler, which replaces the default signature-based argument validation —
 * so nothing else enforces the `real` claim on the components.
 *
 * An absent optional component is foldable: the fold defaults it to 0.
 */
/**
 * True when `v` is a number literal with a nonzero imaginary part and finite
 * parts (`2 + 3i`). The test reads the VALUE, not the type: a symbol
 * declared `complex` can hold a real number, and `NaN` and the infinities
 * are not finite.
 */
function isNonRealFinite(v: Expression): boolean {
  return (
    isNumber(v) && v.im !== 0 && Number.isFinite(v.re) && Number.isFinite(v.im)
  );
}

function foldableDMSComponents(ops: ReadonlyArray<Expression>): boolean {
  return ops.every((op) => op === undefined || (isNumber(op) && !op.isComplex));
}

/**
 * True when the exact value `v` holds the symbol `Pi` and a user binding
 * gives the name `Pi` another value in the current scope
 * (`ce.declare('Pi', { value: 3 })`). Then `evaluate()` does not return `v`,
 * and the call stays symbolic. The reason: `v` is built with `ce.Pi`, which
 * is bound to the library constant π, so `v.N()` is correct. But the
 * MathJSON of `v` names `Pi`, and when it is boxed again, `Pi` is the user
 * value: the value of `v` changes on a round trip through MathJSON. `.N()`
 * of the call is not changed, because a float holds no `Pi`.
 */
function holdsShadowedPi(ce: IComputeEngine, v: Expression): boolean {
  return v.has('Pi') && shadowsLibraryName(ce, 'Pi');
}

/**
 * The exact value of `Arctan2(y, x)` for finite, exact, real operands, in the
 * current angular unit (`halfTurn` is the half turn in that unit), or
 * `undefined` when a sign that the value depends on is not known, or when
 * the value holds a shadowed `Pi` (`holdsShadowedPi()`).
 *
 * See https://en.wikipedia.org/wiki/Argument_(complex_analysis)#Realizations_of_the_function_in_computer_languages
 */
function exactArctan2(
  y: Expression,
  x: Expression,
  halfTurn: Expression,
  ce: IComputeEngine
): Expression | undefined {
  // Three-valued discipline throughout: only act on an === true / === false
  // sign, never on an undefined one (which stays symbolic).
  if (y.isSame(0) && x.isSame(0)) return ce.Zero;
  // Each exact value below holds `halfTurn`, except when `x > 0`: then the
  // value is `0` or `Arctan(y/x)`, and `Arctan` has its own rule for a user
  // value of `Pi`.
  if (x.isPositive !== true && holdsShadowedPi(ce, halfTurn)) return undefined;
  if (y.isSame(0)) {
    if (x.isPositive === true) return ce.Zero;
    if (x.isNegative === true) return halfTurn;
    return undefined;
  }
  // x = 0 (and y ≠ 0): the angle is ±π/2
  if (x.isSame(0)) {
    if (y.isPositive === true) return halfTurn.div(2);
    if (y.isNegative === true) return halfTurn.div(-2);
    return undefined;
  }

  // General case: apply the quadrant correction to the principal value
  // (the `Arctan` result is already in the current angular unit).
  //   atan2(y, x) = atan(y/x)        if x > 0
  //               = atan(y/x) + π    if x < 0 and y ≥ 0
  //               = atan(y/x) − π    if x < 0 and y < 0
  if (x.isPositive === true)
    return ce.function('Arctan', [y.div(x)]).evaluate();
  if (x.isNegative === true) {
    const principal = ce.function('Arctan', [y.div(x)]).evaluate();
    if (y.isNonNegative === true) return principal.add(halfTurn);
    if (y.isNegative === true) return principal.sub(halfTurn);
  }
  // Sign of x (or of y, when x < 0) is indeterminate: leave unevaluated.
  return undefined;
}

/**
 * The genuine value of a trig-factory head at an in-carrier infinity, or
 * `undefined` when the point has no closed form.
 * Consulted only from the factory's evaluate seam, AFTER the carrier
 * admission check — so a `~oo` operand (`isPositive`/`isNegative` both
 * undefined) reaches here only for the `complex | infinity` heads, whose
 * value is the same in every direction of infinity.
 *
 * Every value is the limit of the branch the engine already implements at
 * finite arguments, verified against those values (e.g. `Artanh(2)`
 * answers `0.549… − (π/2)i` today, and its real part tends to 0 — so
 * `Artanh(+∞) = −(π/2)i` is the continuation, not a convention picked
 * here). The values are exact, so the caller folds them on both routes.
 */
function nonFiniteTrigValue(
  operator: string,
  x: Expression,
  ce: IComputeEngine
): Expression | undefined {
  const pos = x.isPositive === true;
  switch (operator) {
    case 'Sinh':
    case 'Arsinh':
      return pos ? ce.PositiveInfinity : ce.NegativeInfinity;
    case 'Cosh':
      return ce.PositiveInfinity;
    case 'Tanh':
    case 'Coth':
      return pos ? ce.One : ce.NegativeOne;
    case 'Sech':
    case 'Csch':
      return ce.Zero;
    case 'Arcosh':
      // Arcosh(−∞): the principal branch (`Arcosh(−2)` is `1.317… + iπ`)
      // tends to `∞ + iπ`, an infinite real part with a finite imaginary
      // offset. Such a value is the real infinity `+∞` (as `Ln(−∞)`), on
      // both routes.
      return ce.PositiveInfinity;
    case 'Artanh':
      // The imaginary asymptotes of the principal branch: the real part
      // of `artanh(x)` tends to 0 as `x → ±∞` and the imaginary part is
      // the constant `∓π/2` beyond the cuts.
      return pos ? ce.I.mul(ce.Pi).div(-2) : ce.I.mul(ce.Pi).div(2);
    case 'Arsech':
      // Both real approaches give `arcosh(0) = iπ/2` (`arsech(x) =
      // arcosh(1/x)`); the complex directions disagree — arcosh's branch
      // cut passes through 0 — which is why the carrier admits only the
      // SIGNED infinities.
      return ce.I.mul(ce.Pi).div(2);
    // The two angle-valued cases below build on `halfTurnAngle` (π rad /
    // 180 deg / 200 grad / 1/2 turn) because inverse-circular results
    // are angles in the engine's current `angularUnit`, at an infinite
    // argument exactly as at a finite one (`arctan(1)` answers 45 in
    // degree mode). The inverse-HYPERBOLIC values above and below are
    // areas, not angles, so they take no unit conversion.
    case 'Arccot':
      // The engine's branch has range (0, π) — `Arccot(−1) = 3π/4` — so
      // the two ends of the real line map to the two ends of the range.
      // The disagreement (0 vs π) is also why `~oo` is off-carrier for
      // this head alone among the inverse reciprocals.
      return pos ? ce.Zero : halfTurnAngle(ce);
    case 'Arcsec':
      // arcsec(z) = arccos(1/z) and arccos is continuous at 0, so every
      // direction of infinity gives arccos(0) = π/2.
      return halfTurnAngle(ce).div(2);
    case 'Arccsc':
    case 'Arcoth':
    case 'Arcsch':
      // arcsin(1/z), artanh(1/z), arsinh(1/z): each inner head is
      // continuous at 0 with value 0, so every direction of infinity
      // gives 0.
      return ce.Zero;
    default:
      return undefined;
  }
}

/**
 * The shared definition of the 23 one-argument trigonometric, hyperbolic and
 * inverse heads. Everything but the `type` handler is identical across them,
 * and every head takes its type from the shared dispatcher
 * (`elementaryFunctionType` of `library/type-handlers.ts`).
 *
 * Two notes on what that dispatcher can prove, because they were the reason
 * the heads converted one family at a time:
 *
 * - `Cot`, `Csc`, `Coth` and `Csch` have a pole at 0, so the handler must
 *   disprove zero-ness through the operand's SIGN — for a compound operand
 *   (`2p` with `p` assumed positive, `p + 1`, `Sign(p)`, `π/2`) a proof only
 *   an operator `sgn` handler can give. The descriptor's sign fact carries
 *   it: `describe()` consults the (pure) operator `sgn` handlers for
 *   applications (open item O7 of
 *   `docs/plans/2026-08-22-type-handlers-on-types.md`).
 * - The nine heads routed to `boundedInverseTrigType` (`Arcsin`, `Arccos`,
 *   `Arcsec`, `Arccsc`, `Artanh`, `Arcoth`, `Arsech`, `Arcsch`, `Arcosh`)
 *   are the one family whose conversion CHANGED derived types, by ruling
 *   (2026-08-25). Their in-domain proof differs between the shapes: the
 *   expression shape asks the numeric predicates, which answer from the
 *   assumptions system, while the descriptor shape reads the operand's
 *   ranged TYPE — so a range that came from a DECLARATION
 *   (`ce.declare('BIG', 'real<2..>')`, which records no assumption) or from
 *   a ranged RESULT type (`Sign(r)`, `Exp(r)`) now proves containment the
 *   old shape could not, narrowing those claims (`Arcosh(BIG)` types
 *   `real`, not `number`), while an exact literal with no machine value
 *   (`1/3`, `√2`, a bigint) loses the old `.re` float-projection proof and
 *   widens (accepted rational-literal residue, ruling O4 of the plan doc).
 *   The adopted claims are pinned in
 *   `test/compute-engine/types/type-handler-parity.test.ts` ("bounded inverse
 *   trig heads read ranged types").
 */
function trigFunction(
  operator: string,
  complexity: number,
  description?: string,
  // Contract B carrier of the head, chosen from the head's mathematical
  // domain (rulings of 2026-08-31 and 2026-09-01, recorded in
  // `docs/plans/2026-08-30-error-model-implementation.md`):
  //
  // - `'complex'`: no value at ANY infinity (`Sin`, `Cos`, `Tan`, `Sec`,
  //   `Csc`, `Cot`, `Arcsin`, `Arccos` — the circular functions oscillate
  //   toward real infinity, and their inverses diverge there).
  // - `'complex | signed_infinity'`: a genuine value at `+∞` and `−∞` but
  //   none at `~oo` — the two real approaches disagree, or a branch cut
  //   makes the complex directions disagree (the hyperbolics, `Arsinh`,
  //   `Arcosh`, `Artanh`, `Arsech`, `Arccot`).
  // - `'complex | infinity'`: a genuine value at `~oo` as well — these are
  //   compositions through `1/x` whose inner inverse-trig head is
  //   continuous at 0, so every direction of infinity gives the same value
  //   (`Arcsec`, `Arccsc`, `Arcoth`, `Arcsch`).
  //
  // The `canonical` handler below checks arity and folds; the declared
  // carrier is enforced at boxing by the validation seam that checks a
  // `canonical`-handler head against its declaration (a provable
  // off-carrier operand becomes an incompatible-type error operand there),
  // and again at EVALUATION by the head itself for a non-finite value only
  // evaluation reveals, where an in-carrier infinity folds to the head's
  // value (`nonFiniteTrigValue`). `NaN` is NOT an error — it
  // propagates, declared explicitly for every carrier: the parameter also
  // names `quantity`, so it is not a subtype of `complex`, and the
  // mechanical default would be `reject`.
  //
  // Every call site passes the carrier explicitly; the parameter defaults
  // to the MOST RESTRICTIVE carrier (TypeScript disallows a required
  // parameter after the optional ones above) so an omitted argument fails
  // loudly at the first infinity instead of silently admitting one.
  carrier:
    'complex' | 'complex | signed_infinity' | 'complex | infinity' = 'complex'
): OperatorDefinition {
  // Parsed once per head at module load, for the incompatible-type error
  // value the evaluate seam produces.
  const carrierType = parseType(carrier);
  const common: OperatorDefinition = {
    complexity,
    description,
    // The parameter names `quantity` too: an angle (`Sin(30 deg)`) is
    // converted to radians at canonicalization, and another quantity
    // (`Sin(2 m)`) is admitted and stays unevaluated, typed `number`
    // (`QUANTITY_ARITHMETIC`, `quantity-kind.ts`).
    signature: `(broadcastable<${carrier} | quantity>) -> number`,
    // `NaN` propagates. It is declared: the parameter, with its `quantity`
    // arm, is not a subtype of `complex`, so the policy derived from the
    // signature would be `reject`.
    nanBehavior: 'propagate' as const,
    sgn: ([x]) => trigSign(operator, x),
    canonical: (ops, { engine: ce }) => {
      if (ops.length === 1) {
        const radians = angularQuantityToRadians(ops[0]);
        if (radians) return ce._fn(operator, [radians]);
      }
      // Bind/canonicalize and splice sequence operands, but leave arity and
      // type checking to the framework's signature-validation seam. The old
      // `checkArity()` call mixed those two jobs and made every ordinary trig
      // call pay a second validation pass.
      ops = ce.strict ? flatten(ops) : checkArity(ce, ops, 1);
      return ce._fn(operator, ops);
    },
    evaluate: guardDigitsN(
      ([x], { numericApproximation, engine, expression }) => {
        // The boxing seam reports a statically provable carrier violation.
        // This complements it for an operand whose static type is a UNION that
        // could still be numeric — the element type of a heterogeneous list,
        // `Sin(At(["a", 2], 1))` — which no boxing-time check can settle.
        const nonNumeric = nonNumericOperandError(engine, [x]);
        if (nonNumeric !== undefined) return nonNumeric;
        // A quantity that only the evaluation reveals (the value of a
        // symbol): an angle is converted to radians, as the canonical form
        // converts a quantity written as the operand; another quantity
        // leaves the call unevaluated.
        if (isFunction(x, 'Quantity'))
          return quantityTrigValue(operator, x, numericApproximation);
        // `Sin(Arcsin(z)) = z` and the other cancelling pairs, and the
        // principal value of `Arcsin(Sin(y))` for an exact real `y`: read
        // from the call before its operand is evaluated, as `.N()` turns the
        // operand `Arcsin(5)` into a complex number first.
        const composed = compositionValue(operator, expression);
        if (composed !== undefined)
          return numericApproximation ? composed.N() : composed.evaluate();
        // An inverse function at an argument outside the range of a double:
        // at machine precision `.N()` made `10^{400}` the double `+∞`, which
        // the branch below would read as an infinite argument. The operand
        // before its numeric evaluation keeps the exact value. A float operand
        // (`1.5·10^{400}` above machine precision) numericizes under
        // `evaluate()` too.
        if (numericApproximation || (isNumber(x) && x.isExact === false)) {
          const outside = inverseTrigBigDecimalValue(
            operator,
            x,
            isFunction(expression) && expression.nops === 1
              ? expression.op1
              : undefined
          );
          if (outside === null) return undefined; // stays unevaluated
          if (outside !== undefined) return outside;
        }
        // The carrier, enforced at the evaluate seam (see the factory
        // parameter's comment). A non-finite non-NaN number operand is
        // either off-carrier (an incompatible-type error, the value boxing
        // validation would have produced) or an in-carrier infinity, which
        // folds to the head's genuine value at that point on BOTH routes —
        // the values are exact, so folding them under `evaluate()` honors
        // the exactness contract (the `Erf(±∞) = ±1` precedent).
        if (isNumber(x) && x.isFinite === false && x.isNaN !== true) {
          const signed = x.isPositive === true || x.isNegative === true;
          const admitted =
            carrier === 'complex | infinity' ||
            (carrier === 'complex | signed_infinity' && signed);
          if (!admitted) return engine.typeError(carrierType, x.type, x);
          const v = nonFiniteTrigValue(operator, x, engine);
          if (v !== undefined && numericApproximation) return v.N();
          // With a user value of `Pi`, a value that holds π is not returned
          // (`holdsShadowedPi()`).
          if (v !== undefined && !holdsShadowedPi(engine, v)) return v;
          return engine._fn(operator, [x]);
        }
        // Exact hyperbolic values (`sinh(0) = 0`, `coth(0) = ~oo`,
        // `artanh(1) = +oo`, ...), ahead of the numeric branch so `.N()` agrees
        // with `evaluate()` (the float kernel gives `Arcsch(0)` a signed
        // infinity). The same helper serves the `constructible value` simplify
        // rule, so `simplify()` agrees too.
        // A float argument gives a float value (`sinh(0.0)` is the float `0`);
        // a non-finite value (`coth(0.0) = ~oo`) has no float form and stays.
        const exact = hyperbolicExactValue(operator, x);
        if (exact) {
          if (hasFloatOperand([x])) return asFloat(exact.N());
          return numericApproximation ? exact.N() : exact;
        }
        // The operand before its numeric evaluation lets the kernel read an
        // exact large angle without rounding it first (`12345678901234567890123`
        // or `10³⁰·π`). It is the operand of `x` only when the node has one
        // operand.
        if (numericApproximation)
          return evalTrig(
            operator,
            x,
            isFunction(expression) && expression.nops === 1
              ? expression.op1
              : undefined
          );
        // The evaluated operand of `0.25·π` is the float `0.785…`, which is
        // not a special angle. The operand before its evaluation keeps the
        // float coefficient of π, which `constructibleValues` reads as the
        // special angle `π/4` when it is within one unit in its last place of
        // `1/4` (user decision, 2026-09-27). That operand is evaluated again
        // (`constructibleValues` reads its numeric value), so it is read only
        // when it is pure: `Arcsin(1 + Random())` drew twice.
        const a =
          constructibleValues(operator, x) ??
          (isFunction(expression) &&
          expression.nops === 1 &&
          isTransitivelyPure(expression.op1)
            ? constructibleValues(operator, expression.op1)
            : undefined);
        if (a) return a;
        // No constructible value: numericize ONLY an inexact (float) numeric
        // argument — `sin(2.5) → 0.598…` — since a float has no exactness to
        // preserve. Everything else stays symbolic so `evaluate()` honors the
        // exactness contract and only `.N()` numericizes: an exact number
        // (`sin(2)`), an exact *constant expression* (`sin(π²)`, `sin(√2)` — these
        // have `isNumber` true but are not number literals), and a symbolic
        // argument (`sin(x)`) all return the unevaluated function.
        if (isNumber(x) && x.isExact === false) return evalTrig(operator, x);
        return engine._fn(operator, [x]);
      }
    ),
  };

  return {
    ...common,
    type: (ops, context) =>
      BoxedType.forResult(
        extendedElementaryFunctionType(operator, carrier !== 'complex', ops) ??
          elementaryFunctionTypeOnTypes(operator, ops),
        context.engine._typeResolver
      ),
  };
}
