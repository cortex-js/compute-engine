import {
  registerBinaryIR,
  registerNumericServices,
} from './machine-alternatives.js';
import { Complex } from 'complex.js';
import type { BigNum } from '../numerics/types.js';
import type { MathJsonExpression } from '../../math-json/types.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import { factsOf } from '../../common/type/facts.js';
import {
  closeImaginaryUnderArithmetic,
  reduceType,
  typesOverlap,
} from '../../common/type/reduce.js';
import {
  describeType,
  typeFact,
} from '../boxed-expression/operand-descriptor.js';
import { BigDecimal } from '../../big-decimal/index.js';

import {
  checkOperandType,
  checkTypes,
  checkNumericArgs,
  absentScalarMarker,
  checkArity,
  hasAbsentScalarOperand,
  isAbsentableCollectionOperand,
  isAbsentScalarSymbol,
  isBareTupleOperand,
  listCoordinateTupleOperandError,
  markAbsentPointCells,
  nonNumericOperandError,
  settledAbsentableValue,
} from '../boxed-expression/validate.js';
import {
  admissionOf,
  evidenceAdmissionOf,
  heldNonNumericScalar,
} from '../boxed-expression/value-membership.js';
import {
  appliesAsyncOnlyOperator,
  hasAsyncOnlyApplication,
} from '../boxed-expression/async-only-descendants.js';
import { withCallableBinding } from '../boxed-expression/binders.js';
import { holdsIndexReadTuple } from '../boxed-expression/index-read-tuple.js';
import { decidedFormula } from '../boxed-expression/prepare-quotation.js';
import {
  assignedVariableNames,
  awaitedOperandOptions,
  bignumPreferred,
  boxBignumResult,
  numericFromExactValue,
  numericFromExactValueAsync,
  roundedToWorkingPrecision,
  withValueShield,
} from '../boxed-expression/utils.js';
import {
  DEADLINE_STRIDE,
  holdsDoubles,
  machineListOf,
} from '../boxed-expression/machine-broadcast.js';
import { boxStoreElement } from '../boxed-expression/machine-number.js';
import { isViewOverHeldEagerSource } from '../boxed-expression/boxed-function.js';
import {
  isLiteralWithSequenceElement,
  listedBroadcastOperands,
} from '../boxed-expression/listed-element.js';
import { recordPendingValues } from '../boxed-expression/pending-values.js';
import {
  runWithEvaluationEffects,
  withEvaluationEffects,
} from '../effects-registry.js';
import { polynomialGCDMulti } from '../boxed-expression/polynomials.js';
import {
  asSmallInteger,
  asRational,
  asBigint,
  toBigint,
  toInteger,
  provablyNonFiniteNumber,
  nearJumpTolerance,
  isNearRoundingJumpValue,
} from '../boxed-expression/numerics.js';
import { addOrder } from '../boxed-expression/order.js';
import {
  recordRefusedOperand,
  surplusOperandError,
  errorValue,
} from '../boxed-expression/error-value.js';
import { reduceModulo } from '../boxed-expression/modular-arithmetic.js';
import {
  addModHook,
  multiplyModHook,
  negateModHook,
  powerModHook,
  subtractModHook,
} from '../boxed-expression/evaluate-mod.js';
import { logarithmAtExceptionalPoint } from '../boxed-expression/logarithm.js';

import {
  apply,
  apply2,
  applyN,
  applyOnImaginaryAxis,
  boxComplexKernelResult,
  shouldNumericize,
  isExactNumber,
} from '../boxed-expression/apply.js';
import {
  asFloat,
  floatIfFloatOperand,
  floatResultIfFloatOperand,
  hasFloatOperand,
} from '../boxed-expression/float-result.js';
import { flatten, flattenSequence } from '../boxed-expression/flatten.js';
import { withSourceOffsetsOf } from '../boxed-expression/negate.js';
import { numericCanonicalHandler } from '../boxed-expression/canonical-numeric.js';
import {
  recordNumericCanonicalDefinitions,
  registerSetRefusingEvaluate,
} from '../boxed-expression/numeric-canonical-registry.js';
import { rangeCount } from '../numerics/range-count.js';

import {
  gamma as gammaComplex,
  incompleteGammaUpperComplex,
  zetaComplex,
  hurwitzZetaComplexWithError,
  zetaGeneralizedComplexWithError,
  polygammaComplex,
  complexDivide,
} from '../numerics/numeric-complex.js';
import { lerchPhiComplex, DIRICHLET_NEAR_POLE } from '../numerics/lerch-phi.js';
import { bigBessel } from '../numerics/bessel-big.js';
import { bigAiry } from '../numerics/airy-big.js';
import {
  betaComplex,
  logGammaComplex,
  logGammaPrincipal,
  logGammaComplexImError,
} from '../numerics/log-gamma.js';
import { EULERIAN_MAX_ORDER } from '../numerics/polylog.js';
import {
  factorial2 as bigFactorial2,
  bigRoundToInteger,
} from '../numerics/numeric-bignum.js';
import {
  factorial as bigFactorial,
  gcd as bigintGcd,
  lcm as bigintLcm,
} from '../numerics/numeric-bigint.js';
import {
  zetaEvenCoefficient,
  eulerEvenNumber,
  zetaNegativeInteger,
  hurwitzZetaNegativeInteger,
  generalizedZetaNegativeInteger,
  bernoulliPolynomialCoefficients,
  hurwitzZetaNegativeIntegerGaussianParts,
  type GaussianRational,
} from '../numerics/bernoulli.js';
import {
  gamma,
  lnAbsGamma,
  estimatedFactorialDigits,
  incompleteGammaUpper,
  bigIncompleteGammaUpper,
  bigIncompleteGammaUpperNegative,
  bigGamma,
  bigGammaln,
  bigLnAbsGammaNegative,
  digamma,
  trigamma,
  polygamma,
  beta,
  zeta,
  lambertW,
  bigDigamma,
  bigTrigamma,
  bigPolygamma,
  bigBeta,
  bigZeta,
  bigDirichletEta,
  bigDirichletBeta,
  bigHurwitzZeta,
  bigDecimalQuotient,
  bigZetaGeneralized,
  bigHurwitzZetaComplex,
  hurwitzOperandIsInteger,
  hurwitzOperandIsNegative,
  bigLerchPhi,
  type HurwitzOperand,
  bigLambertW,
  besselJ,
  besselY,
  besselI,
  besselK,
  airyAi,
  airyBi,
  airyAiPrime,
  airyBiPrime,
} from '../numerics/special-functions.js';
import {
  bigNegativePolygamma,
  negativePolygamma,
} from '../numerics/negative-polygamma.js';
import {
  type ComplexPair,
  besselJComplex,
  besselYComplex,
  besselIComplex,
  besselKComplex,
  airyAiComplex,
  airyBiComplex,
  airyAiPrimeComplex,
  airyBiPrimeComplex,
} from '../numerics/bessel-complex.js';
import {
  factorial2,
  realGcd,
  realLcm,
  roundToInteger,
  tieRoundsAway,
  floorModDouble,
  isOutsideNormalDoubleRange,
  MACHINE_PRECISION,
} from '../numerics/numeric.js';
import {
  exactDecimalRational,
  rationalize,
  rationalizeWithin,
} from '../numerics/rationals.js';
import { lambertWComplex } from '../numerics/lambert-w-complex.js';
import type { NumberLiteralInterface } from '../types-expression.js';
import { isComposite, isPrime } from '../boxed-expression/predicates.js';

import {
  canonicalAdd,
  addArray,
  addNEvaluated,
  absorbScalarsIntoCells,
} from '../boxed-expression/arithmetic-add.js';
import {
  mulFactoredArray,
  mulNEvaluated,
  mulAroundNotationalProducts,
  isExactOutOfDoubleRange,
  isOutOfDoubleRangeLiteral,
  cellProductOperandIsValue,
  holdsExactNonInteger,
  nKeepingExactCells,
} from '../boxed-expression/arithmetic-mul-div.js';
import { exactNumericTuple } from '../boxed-expression/numeric-tuple-source.js';
import {
  INTEGER_CLAUSE_ROLE,
  RAW_ROLE,
  operandRolesFrom,
} from './operand-roles.js';
import {
  evaluateBigOpTerm,
  evaluateBigOpTermAsync,
  canonicalBigop,
  canonicalFlatIndexingSets,
  reduceBigOp,
  NON_ENUMERABLE_DOMAIN,
  NON_ENUMERABLE_BOUNDS,
  UnindexedBody,
  RefusedBody,
  bigOpBoundsError,
  classifyBigopDomain,
  hasOneSidedLimits,
  withDefaultBigOpBounds,
  nestDependentLimits,
  constantBigOpOverInfiniteDomain,
  DEGENERATE_CAPTURE_UNSAFE,
  degenerateBigOpTerm,
  symbolicSumClosedForm,
  symbolicProductClosedForm,
  finiteTelescopingProduct,
  bigOpClosedForm,
  infiniteSumClosedForm,
  divergentInfiniteSum,
  infiniteProductClosedForm,
  divergentInfiniteProduct,
  acceleratedInfiniteSum,
  acceleratedInfiniteProduct,
  euclideanNormType,
  isTupleTypedOperand,
  operandChildren,
  pointNormType,
} from './utils.js';
import { inferContinuationPattern } from '../symbolic/interpret.js';
import { emptyBigOpValue } from '../symbolic/big-op-identity.js';
import {
  pow,
  realPowerBranchTerms,
  realPowerReconstructionDigits,
  root,
} from '../boxed-expression/arithmetic-power.js';
import {
  broadcastCellType,
  broadcastElementType,
  broadcastResultType,
  collectionElementType,
  negateNumericType,
  nonNegativeRangeType,
  positiveRangeType,
  resolveTypeAlias,
  stripMissingFromType,
  stripNumericRanges,
  descendIntoConstructor,
  isBareCutOnDescent,
  topTypeBesideAbsence,
  openDepthScalarArms,
  localStructureMayHoldList,
  unfoldAliasOnDescent,
  widen,
  widenAll,
  widenElementTypes,
  hasKindArm,
  isKindArm,
  withoutKindArmsDeep,
  isUninhabitedWithoutKinds,
  kindArmNames,
  type KindTypeNames,
  type AliasDescent,
  signOfType,
} from '../../common/type/utils.js';
import {
  kindTypeHasHook,
  kindTypeInfo,
  kindTypeNames,
} from '../boxed-expression/value-kinds.js';
import { isKindValue, kindExtremum } from '../boxed-expression/kind-compare.js';
import {
  couldMatch,
  isEmptyType,
  isSubtype,
  cannotHoldAList,
} from '../../common/type/subtype.js';
import {
  negativeSign,
  nonNegativeSign,
  nonPositiveSign,
  positiveSign,
} from '../boxed-expression/sgn.js';
import {
  EXTENDED_REAL_TYPE,
  INDEXED_COLLECTION_SHAPE_TYPE,
  SIGNED_INFINITY_TYPE,
} from '../../common/type/primitive.js';
import type {
  ListType,
  NamedElement,
  TupleType,
  Type,
} from '../../common/type/types.js';
import {
  addIntervals,
  attachInterval,
  divIntervals,
  finalizeInterval,
  foldIntervalsOfTypes,
  intervalExcludesZero,
  intervalOfType,
  mulIntervals,
  powIntervalSigned,
} from '../numerics/interval-arithmetic.js';

/** The tier of a real quotient whose divisor may be zero: a finite real,
 * the projective `~oo` of `1/0`, or the `NaN` of `0/0` — never a non-real
 * finite complex, so this is strictly tighter than `number` (lattice
 * ruling L3: over-admit only within the `infinity` branch). */
// Built as a literal node, not `parseType(...)`: this runs at module
// initialization, and under jest's CommonJS module graph `parse.js` is not
// yet initialized when this file's top level executes (a temporal-dead-zone
// `ReferenceError`); `tsx` happened to order the modules differently.
// Frozen: returned BY REFERENCE from the Divide and Power handlers and
// stored as-is (the parse fast path and the widening walker both return a
// valid, unchanged node by identity), so an in-place mutation anywhere
// downstream would corrupt every later pole type in the process — the
// same rationale as `EXTENDED_REAL_TYPE` in `common/type/primitive.ts`.
const POSSIBLY_ZERO_QUOTIENT_TYPE: Type = Object.freeze({
  kind: 'union',
  types: Object.freeze(['real', 'infinity', 'nan']) as unknown as Type[],
}) as Type;
/** The type of `i / x` where `x` is a finite real that may be zero: `i/0` is
 * `~oo`, and the numerator is never zero, so the quotient is never `NaN`.
 * Built as a literal node because the type parser is not yet initialized when
 * this module loads under jest, and frozen because the handlers return it by
 * reference. */
const IMAGINARY_OVER_POSSIBLY_ZERO_TYPE: Type = Object.freeze({
  kind: 'union',
  types: Object.freeze(['imaginary', 'infinity']) as unknown as Type[],
}) as Type;
/** The value type `0`, built as a literal node and frozen for the same
 * reasons as the two union types above: the type parser is not yet
 * initialized when this module loads under jest, and the node is shared. */
const ZERO_VALUE_TYPE: Type = Object.freeze({
  kind: 'value',
  value: 0,
}) as Type;
// The shared type-handler helpers take one `OperandDescriptor` per operand
// instead of the operand expression. They are imported under an `OnTypes`
// suffix: this file also defines value-path predicates of the same names
// over expressions (`isPointListType`, the interval helpers), and the suffix
// keeps the two families readable side by side.
import {
  kindClosureType,
  numericTypeHandler as numericTypeHandlerOnTypes,
  elementaryFunctionType as elementaryFunctionTypeOnTypes,
  gammaPoleType as gammaPoleTypeOnTypes,
  realOrPole as realOrPoleOnTypes,
  REAL_OR_COMPLEX_INFINITY_TYPE,
  extremumType as extremumTypeOnTypes,
  elementExtremumType as elementExtremumTypeOnTypes,
  extremumRangeType as extremumRangeTypeOnTypes,
  roundingFunctionType as roundingFunctionTypeOnTypes,
  bigOpResultType as bigOpResultTypeOnTypes,
  operandLiteralValue as operandLiteralValueOnTypes,
  operandSgn as operandSgnOnTypes,
  provablyLess as provablyLessOnTypes,
  provablyGreater as provablyGreaterOnTypes,
  provablyGreaterEqual as provablyGreaterEqualOnTypes,
  operandNonFiniteNumber as operandNonFiniteNumberOnTypes,
  absFunctionType as absFunctionTypeOnTypes,
  broadcastOperandType,
  finiteExtendedPart,
} from './type-handlers.js';
import {
  infinitePoint,
  isRealLiteral,
} from '../boxed-expression/infinite-point.js';
import type {
  EvaluateHandlerOptions,
  OperandDescriptor,
  PureEngineView,
  TypeHandlerContext,
} from '../types-definitions.js';
import { isPrime as isPrimeNumber } from '../numerics/primes.js';
import { parseType } from '../../common/type/parse.js';

/** The carrier of the integer-membership predicates (`IsPrime`,
 * `IsComposite`, `IsOdd`, `IsEven`): all of `number` except the infinities.
 * See `infiniteOperandOfIntegerPredicate`, which enforces it. */
const INTEGER_PREDICATE_CARRIER_TYPE = parseType('complex | nan');

/** The carrier of `Power`'s EXPONENT slot: the finite complex numbers and
 * the signed infinities, excluding `~oo` (no base has a value there). The
 * `Power` evaluate handler enforces it — see the comment on the `Power`
 * signature. */
const POWER_EXPONENT_CARRIER_TYPE = parseType('complex | signed_infinity');

// The values of `n!` for an integer `n` of unknown sign: an integer for
// `n ≥ 0`, and a pole (`~oo`) for `n < 0`.
const INTEGER_OR_COMPLEX_INFINITY_TYPE = parseType('integer | ~oo');
// The values of `n!!` for an integer `n` that can be at most `-2`: an integer
// for `n ≥ -1`, a rational for an odd `n ≤ -3` (`(-5)!! = 1/3`), and a pole
// (`~oo`) for an even `n ≤ -2` (the evaluate handler of `Factorial2`).
const RATIONAL_OR_COMPLEX_INFINITY_TYPE = parseType('rational | ~oo');
// The values of `GammaLn(x)` for a real `x` that can be a pole of Γ: the
// value at a pole is `+oo`.
const REAL_OR_POSITIVE_INFINITY_TYPE = parseType('real | +oo');

// The result types of a product whose factors are all on the extended real
// line and one of which may be infinite: with NaN when another factor may be
// zero, without NaN otherwise.
const EXTENDED_REAL_PRODUCT_TYPE = parseType('real | +oo | -oo');
const EXTENDED_REAL_OR_NAN_PRODUCT_TYPE = parseType('real | +oo | -oo | nan');
// The bases whose odd root is real or the base itself: a real number, an
// infinity (`+oo`, `-oo` or `~oo`), or NaN. See the `Root` type handler.
const REAL_INFINITY_OR_NAN_TYPE = parseType('real | infinity | nan');

/**
 * Above this many decimal digits an exact factorial is impractical to
 * materialize: the bigint product grows with every step, so a STEP cap
 * cannot bound the work, and `Factorial(10^400)` — a result of about
 * 4·10^402 digits — never returned. The handlers stay symbolic above it on
 * the exact route and overflow to `+oo` under `numericApproximation`.
 * Mirrors `MAX_EXACT_COMBINATORICS_DIGITS` in `library/combinatorics.ts`
 * (same value, same convention: a dedicated per-file constant).
 */
const MAX_EXACT_FACTORIAL_DIGITS = 1_000_000;
import { isQuantity, readingInKelvin } from './quantity-arithmetic.js';
import {
  holdsKindValue,
  residueResultType,
  typeIsKindForCertain,
  isResidueClass,
  isKindOperand,
  typeWithoutShape,
} from '../boxed-expression/residue-class.js';
import {
  kindOperation,
  kindSumOrProduct,
} from '../boxed-expression/kind-dispatch.js';
import { isTransitivelyPure } from '../boxed-expression/transitive-purity.js';
import {
  exactOperandSource,
  exactRealOperand,
  readsSameAgain,
  readsSameAgainTest,
} from '../boxed-expression/exact-operand.js';
import {
  MEASUREMENT_ARITHMETIC,
  measurementEq,
} from './measurement-arithmetic.js';
import {
  range,
  rangeLast,
  hasSymbolicRangeBounds,
  enumerationDeclinedAfterWalk,
  compiledMapDoubles,
  compiledMapDoublesSteps,
  cellListType,
  isArithmeticOverFreeSymbolsD,
} from './collections.js';
import {
  orderIndependentSource,
  peekCountPreserving,
} from './order-wrappers.js';
import {
  rangeExtremumClosedForm,
  rangeSumClosedForm,
} from './range-closed-form.js';
import {
  run,
  runAsync,
  CancellationError,
  checkDeadline,
  chargeSteps,
  frameNow,
} from '../../common/interruptible.js';
import { bitLength } from '../../big-decimal/utils.js';
import {
  EventLoopPacer,
  runStepsAsync,
} from '../../common/cooperative-steps.js';
import type {
  Expression,
  IComputeEngine as ComputeEngine,
  SymbolDefinitions,
  Sign,
} from '../global-types.js';
import type { NumericValue } from '../numeric-value/types.js';
import {
  ExactNumericValue,
  doubleDigits,
  isHalfInteger,
} from '../numeric-value/exact-numeric-value.js';
import {
  isNumber,
  isFunction,
  isString,
  isCharacter,
  isSymbol,
  isContinuationOperand,
  containsContinuationOperand,
  isAbsentValue,
  isAbsentSymbol,
  isAbsentArithmeticOperand,
  kindValueIsNaN,
  isExpression,
} from '../boxed-expression/type-guards.js';
import { isSymbolicInteger } from '../boxed-expression/operand-facts.js';
import {
  isElementwiseWhich,
  isListCondition,
  isRestriction,
  restrictionParts,
} from '../boxed-expression/conditional-value.js';
import {
  cmp,
  exactConstantValue,
  exactFormOfConstant,
  exactOrder,
  isConstantExpression,
  isExactConstantExpression,
  refineExactConstants,
} from '../boxed-expression/compare.js';
import { isActivatedDefinition } from '../boxed-expression/ambient-chain.js';
import {
  isExactRealLiteral,
  exactRealValueOf,
  exactSourceOf,
} from '../boxed-expression/constraint-subject.js';
import {
  canonical,
  COMPLEX_COMPONENT_SIGNATURE,
  COMPLEX_COMPONENT_TYPE,
  foldComplexComponents,
} from '../boxed-expression/canonical-utils.js';
import { expand } from '../boxed-expression/expand.js';
import { keepsComplexFactor } from '../boxed-expression/branch-exponents.js';
import { staticallyTrue } from '../boxed-expression/static-fact.js';
import {
  isFiniteWhenCounted,
  typeCouldBeNumericTuple,
  typeCouldBeNumericTupleCollection,
  typeCouldBeNestedNumericTupleCollection,
  broadcastSiblingType,
  isTextAtom,
  isTuple,
  isCardinalityOperand,
  isShapedNumericType,
  resolveShapedTypeAlias,
  unionHasGenuineScalarBranch,
  isWalkableFiniteCollection,
  operandOfOneWalk,
  listedFlatMapView,
  listedFlatMapViewAsync,
  isInfiniteListing,
  shapedOrPlainListType,
  isScalarLiftHead,
  SCALAR_LIFT_DESCENT,
  isTupleOrTupleUnionShapedType,
  withExactElements,
} from '../collection-utils.js';
import { signFromAssumedPart } from './complex.js';
import { complexParts } from './complex-parts.js';
import {
  guardDigitsBetaN,
  guardDigitsGammaN,
  guardDigitsN,
  guardDigitsPoleN,
  exactOperandReader,
  guardDigitsSizeN,
  guardDigitsSizePoleN,
} from './exact-operands-under-n.js';
import {
  evaluateGammaBetween,
  evaluateIncompleteBeta,
} from './generalized-special-forms.js';
import {
  isLibraryConstant,
  isLibraryOperator,
  libraryFn,
  shadowsLibraryName,
} from '../library-shadowing.js';
import {
  MeasuredWalk,
  failedWalkErrorSince,
  incompleteWalkCount,
} from '../boxed-expression/incomplete-walks.js';
import { registerBigOpClosedForm } from '../symbolic/big-op-closed-form.js';

// The `Sum` and `Product` simplification rules give the closed forms that
// `evaluate()` gives. Those closed forms are in this library, which the rules
// of `symbolic/` cannot import, so they are registered here.
registerBigOpClosedForm(bigOpClosedForm);

// When processing an arithmetic expression, the following are the core
// canonical arithmetic operations to account for:
export type CanonicalArithmeticOperators =
  | 'Add'
  | 'Negate' // Distributed over mul/div/add
  | 'Multiply'
  | 'Divide'
  | 'Power'
  | 'Sqrt'
  | 'Root'
  | 'Ln';

// Non-canonical functions: the following functions get transformed during
// canonicalization, and can be ignored as they will not occur in a canonical
// expression (they are canonicalized to an equivalent canonical form):
//
// - Complex(re, im) -> Complex number (re + i im)
// - Rational(num, den) -> Rational number (num / den)
// - Exp(x) -> Power(E, x)
// - Square(x) -> Power(x, 2)
// - Subtract(a, b) -> Add(a, Negate(b))

/*

### THEORY OF OPERATIONS:  PRECEDENCE

PEMDAS is a lie. But the ambiguity is essentially around the ÷ (or solidus /)
sign and implicit multiplication.

Some calculators will interpret 6÷2(1+2) as 6÷(2(1+2)) others as (6÷2)(1+2)

References:
- Abstract Algebra- The Basic Graduate Year by Robert B. Ash https://faculty.math.illinois.edu/~r-ash/Algebra/SolutionsChap1-5.pdf p2
- The Feynman Lectures on Physics Vol. I Ch. 6: Probability https://www.feynmanlectures.caltech.edu/I_06.html
- Basics of Mechanical Engineering by Paul D. Ronney http://ronney.usc.edu/ame101/ame101-lecturenotes.pdfp7 (page 15 of the pdf)

- Oliver Knill - Ambiguous PEMDAS https://people.math.harvard.edu/~knill/pedagogy/ambiguity/index.html
- AMS Guide for Reviewers May 2000 https://web.archive.org/web/20000815202937/http://www.ams.org/authors/guide-reviewers.html
- APS Physical Review Style and Notation Guide https://cdn.journals.aps.org/files/styleguide-pr.pdf p21

- David Linkletter: https://plus.maths.org/content/pemdas-paradox
- Sass' article:
- First year algebra: https://archive.org/details/firstyearalgebra00well/page/18/mode/2up also p85
- First course in algebra:  https://archive.org/details/firstcourseinal01toutgoog/page/n23/mode/2up (p10) also p74 (page 90 of the pdf)
- Second course in algebra: https://archive.org/details/secondcourseinal00wellrich/page/4/mode/2up also  p64
- Lennes' article, 'Relating to the Order of Operations in Algebra': https://www.jstor.org/stable/2972726

- Sharp EL-512 manual:  https://www.manualslib.com/manual/1177727/Sharp-El-512.html?page=9#manual (p14)
- TI 81 manual: https://www.manualslib.com/manual/325929/Texas-Instruments-Ti-81.html?page=34#manual (p1-8)

- AMS Guide for Reviewers May 2000 https://web.archive.org/web/20000815202937/http://www.ams.org/authors/guide-reviewers.html
- APS Physical Review Style and Notation Guide  https://cdn.journals.aps.org/files/styleguide-pr.pdf p21
- AIP style guide:  http://web.mit.edu/me-ugoffice/communication/aip_style_4thed.pdf p23 (page 26 of the pdf)
*/

/**
 * The operands of a `Numerator`, `Denominator` or `NumeratorDenominator`
 * call as the handlers read them: a `Sequence` operand is spliced, as the
 * generic canonical form does for every operator.
 */
function accessorOperands(
  ops: ReadonlyArray<Expression>
): ReadonlyArray<Expression> {
  return flattenSequence(ops);
}

/** Computes the Sign of a number */
function numberSgn(x: number | undefined): Sign | undefined {
  if (x === undefined) return undefined;
  if (isNaN(x)) return 'unsigned';
  if (x > 0) return 'positive';
  if (x < 0) return 'negative';
  return 'zero';
}

/** Given the sgn of x, returns the sgn of -x */
function oppositeSgn(x: Sign | undefined): Sign | undefined {
  if (x === 'positive') return 'negative';
  if (x === 'non-negative') return 'non-positive';
  if (x === 'negative') return 'positive';
  if (x === 'non-positive') return 'non-negative';
  return x;
}

/** The rounding rule of `Floor`, `Ceil`, `Truncate` and `Round`. `round`
 * rounds a value halfway between two integers with the rule of the engine
 * setting `ce.roundingTies` (away from zero by default). */
type RoundingMode = 'floor' | 'ceil' | 'trunc' | 'round';

/** The integer square root of a non-negative `bigint`: the largest `s` with
 * `s² ≤ n`. Newton's iteration from an upper estimate. */
function bigintSqrtFloor(n: bigint): bigint {
  if (n < 2n) return n;
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}

/**
 * The rounded value of an EXACT real number literal, computed with `bigint`
 * arithmetic, or `undefined` when `x` is not an exact real literal.
 *
 * An exact real literal is `(p/q)·√r` (`ExactNumericValue`; `r` is 1 for a
 * rational). The big-decimal lane of `apply()` rounds `bignumRe`, which is
 * the quotient `p/q` rounded to the working precision (21 digits by
 * default), and the machine lane rounds a double. So a value with more
 * integer digits than that precision lost its low digits before the
 * rounding: `Floor((25! − 1)/24!)` was `25`, not `24`, and `Floor(25! − 1)`
 * was `25!`. A value closer to a half-integer or an integer than the
 * precision can see was rounded to the wrong side:
 * `Round(1/2 − 10⁻³⁰)` was `1`.
 *
 * Here `|x| = √N / q` with `N = p²·r`, and for an integer `q > 0`,
 * `⌊√N / q⌋ = ⌊⌊√N⌋ / q⌋`. So `m = ⌊|x|⌋` needs only the integer square
 * root of `N`. `|x|` is an integer exactly when `N` is a perfect square and
 * `q` divides its root. `|x| > m + ½` exactly when `4N > (2m + 1)²·q²`,
 * and `|x| = m + ½` (a tie) exactly when the two sides are equal. A tie is
 * rounded with the rule of `ce.roundingTies` (`tieRoundsAway()`).
 *
 * Reported in cortex-js/compute-engine#382.
 */
function roundExactReal(x: Expression, mode: RoundingMode): bigint | undefined {
  if (!isNumber(x) || !x.isExact || x.isComplex) return undefined;
  const nv = x.numericValue;
  if (typeof nv === 'number')
    return Number.isInteger(nv) ? BigInt(nv) : undefined;
  if (!(nv instanceof ExactNumericValue)) return undefined;
  let p = BigInt(nv.rational[0]);
  let q = BigInt(nv.rational[1]);
  const r = BigInt(nv.radical);
  if (q === 0n || r <= 0n) return undefined;
  if (q < 0n) {
    p = -p;
    q = -q;
  }
  const negative = p < 0n;
  const a = negative ? -p : p;
  // `|x| = √n / q`. For a rational (`r = 1`) this is `a / q`, and the tests
  // below use `a` directly, which avoids squaring a large numerator.
  const n = r === 1n ? 0n : a * a * r;
  const root = r === 1n ? a : bigintSqrtFloor(n);
  const m = root / q;
  const isInteger =
    r === 1n ? a % q === 0n : root * root === n && root % q === 0n;
  // `k` is the rounded value of `|x|` in the direction the mode needs.
  let k: bigint;
  if (mode === 'trunc') k = m;
  else if (mode === 'round') {
    // Compare `|x|` with `m + 1/2`. For a rational this compares
    // `2·(a mod q)` with `q`; otherwise it compares `4n` with
    // `(2m + 1)²·q²`, squared so that no square root is needed.
    let order: bigint;
    if (r === 1n) order = 2n * (a % q) - q;
    else {
      const twice = 2n * m + 1n;
      order = 4n * n - twice * twice * q * q;
    }
    const away =
      order > 0n ||
      (order === 0n &&
        tieRoundsAway(x.engine.roundingTies, negative, m % 2n === 0n));
    k = away ? m + 1n : m;
  } else {
    // `floor` of a negative value and `ceil` of a positive value move away
    // from zero unless the value is an integer.
    const awayFromZero = (mode === 'floor') === negative;
    k = awayFromZero && !isInteger ? m + 1n : m;
  }
  return negative ? -k : k;
}

/**
 * The rounded value of an EXACT constant expression that is not a number
 * literal (`π·10³⁰`, `e^10`, `√2 + √3`; see `isExactConstantExpression()`),
 * or `undefined` when it is not decided.
 *
 * The value is enclosed in an interval at a precision that is raised until
 * both ends of the interval round to the same integer
 * (`refineExactConstants()`). Each rounding mode is a non-decreasing
 * function, so the exact value, which is in the interval, rounds to that
 * integer too. A value that is exactly at a jump (`(√2 + √3)² − 2√6`, which
 * is `5`) is never decided: its interval always contains the jump.
 * Mathematica does the same (`Floor[Pi 10^30]` is
 * `3141592653589793238462643383279`, and `Floor[(Sqrt[2] + Sqrt[3])^2 -
 * 2 Sqrt[6]]` stays unevaluated).
 *
 * With `atJumpAtLimit` (under `.N()`), a value whose last enclosure still
 * contains a jump, and is narrower than `10^−(working + 50)` there (the
 * `narrowAtLimit` test of `refineExactConstants()`: the jumps are 1 apart),
 * is taken to be AT the jump nearest to the middle of the enclosure, and it
 * is rounded as that point: an integer for `floor`,
 * `ceil` and `trunc`, and a half-integer for `round`, which is rounded with
 * the rule of `ce.roundingTies`. Mathematica does the same under `N`
 * (`N[Floor[(Sqrt[2] + Sqrt[3])^2 - 2 Sqrt[6]]]` is `5`). A wider
 * enclosure (`sin(10⁶⁰⁰)`, whose error grows with its argument) is not
 * decided: the caller uses the float.
 *
 * `x` is evaluated exactly first (`exactFormOfConstant()`): an exact number
 * result is rounded exactly (`roundExactReal()`), and otherwise the
 * enclosures are computed for the evaluated form. A value that no
 * evaluation simplifies, and that is nearer to a jump than about
 * `10^−(working + 50)` times its largest term, is taken to be at the jump
 * under `.N()`.
 */
function roundExactConstant(
  x: Expression,
  mode: RoundingMode,
  atJumpAtLimit = false
): bigint | undefined {
  if (!isExactConstantExpression(x)) return undefined;
  const ties = x.engine.roundingTies;
  const round = (v: BigDecimal): BigDecimal =>
    mode === 'floor'
      ? v.floor()
      : mode === 'ceil'
        ? v.ceil()
        : mode === 'trunc'
          ? v.trunc()
          : bigRoundToInteger(v, ties, x.engine.precision);
  const exact = exactFormOfConstant(x);
  if (exact === undefined) return undefined;
  if (isExactRealLiteral(exact)) return roundExactReal(exact, mode);
  return refineExactConstants([exact], ([[lo, hi]], narrowAtLimit) => {
    const a = round(lo);
    if (a.eq(round(hi))) return a.toBigInt();
    if (!atJumpAtLimit || !narrowAtLimit(lo, hi)) return undefined;
    // `x.engine.precision` is the precision that the refinement raised
    // (`withTransientPrecision`), so the midpoint is computed at it.
    const prec = x.engine.precision;
    const middle = lo.add(hi, prec).div(2, prec);
    const jump =
      mode === 'round'
        ? middle.floor().add(BigDecimal.HALF, prec)
        : middle.round();
    return round(jump).toBigInt();
  });
}

/**
 * True when the float `x` is so near a point where the rounding `mode`
 * jumps (an integer for `floor`, `ceil` and `trunc`, a half-integer for
 * `round`) that its rounding error can put it on the wrong side of that
 * point. The distance is relative to `max(1, |x|)` (`nearJumpTolerance()`),
 * so a float with no fractional digits left (`1.55e25` at 21 digits) is
 * always near a jump.
 */
function isNearRoundingJump(x: Expression, mode: RoundingMode): boolean {
  if (!isNumber(x) || x.isExact || x.isComplex || x.isFinite !== true)
    return false;
  return isNearRoundingJumpValue(x.engine, x.re, mode === 'round');
}

/**
 * Under `.N()`, the exact value of the operand of a rounding function, or
 * `undefined` when the numeric operand `x` decides the result.
 *
 * `x` is the operand after its numeric approximation, and `original` is the
 * same operand before it. `.N()` promises a result correct to the working
 * precision, and a rounding function jumps at a point: the float of an exact
 * operand near that point can be on its other side. The float of
 * `(25! − 1)/24!` at 21 digits is `25`, but its floor is `24`. So an exact
 * operand is rounded exactly (`roundExactReal()`), as Mathematica does
 * (`N[Floor[(25! − 1)/24!]]` is `24.`).
 *
 * An exact literal operand is always used, because this costs nothing. An
 * expression is evaluated again, exactly, only when `x` is near a jump
 * (`isNearRoundingJump()`) and the expression is pure
 * (`exactRealValueOf()`): an exact evaluation can cost much more than the
 * numeric one (the exact sum of 1000 fractions), and far from a jump the
 * float decides the result.
 */
function exactRoundingOperand(
  x: Expression,
  mode: RoundingMode,
  original: Expression | undefined
): Expression | undefined {
  if (isExactRealLiteral(x)) return x;
  if (original === undefined) return undefined;
  if (isNumber(original) || isNearRoundingJump(x, mode))
    return exactRealValueOf(original);
  return undefined;
}

/**
 * Under `.N()`, the operand of a function that jumps at 0 (`Sign`,
 * `Heaviside`): the exact value of the operand when the float `x` does not
 * decide the result, and `x` otherwise.
 *
 * The float of an exact operand near 0 can have the wrong sign, because its
 * rounding error can be larger than its value. So when the float is near 0
 * (or the operand is an exact literal), the operand is evaluated again
 * exactly (`exactRealValueOf()`, pure operands only), and an exact real
 * value gives the exact sign.
 */
function exactZeroJumpOperand(
  x: Expression,
  numericApproximation: boolean | undefined,
  expression: Expression | undefined
): Expression {
  // An exact constant expression that is not a number
  // (`π − 314159265358979323846264338327950289/10³⁵`) gets its sign from
  // enclosures (`exactConstantSign()`). Under `.N()`, the original operand
  // is used at any distance from 0, because its float can have the wrong
  // sign when its terms cancel, and a value that is at 0 at the precision
  // limit is taken to be 0.
  if (!numericApproximation) return exactConstantSign(x) ?? x;
  if (isExactRealLiteral(x)) return x;
  const original = originalOperand(expression, 0);
  if (original !== undefined) {
    const sign = exactConstantSign(original, true);
    if (sign !== undefined) return sign;
  }
  if (
    original !== undefined &&
    (isNumber(original) ||
      (isNumber(x) &&
        !x.isComplex &&
        x.isFinite === true &&
        Math.abs(x.re) <= nearJumpTolerance(x.engine)))
  )
    return exactRealValueOf(original) ?? x;
  return x;
}

/**
 * The sign of the exact constant expression `x` (see
 * `isExactConstantExpression()`), as the number `1` or `-1`, from enclosures
 * of its value (`refineExactConstants()`). `undefined` when `x` is not such
 * an expression, or when its enclosures all contain 0 (a value that is
 * exactly 0 is never decided), except with `zeroAtLimit` (under `.N()`):
 * then a value whose last enclosure contains 0, and is narrower than
 * `10^−(working + 50)` (the `narrowAtLimit` test of
 * `refineExactConstants()`), is taken to be 0, as Mathematica does
 * (`N[Sign[Log[6] - Log[2] - Log[3]]]` is `0`). The caller
 * uses the number in place of `x` only for its sign.
 *
 * `x` is evaluated exactly first (`exactFormOfConstant()`): an exact number
 * result gives its exact sign, and otherwise the enclosures are computed
 * for the evaluated form. A value that no evaluation simplifies, and that
 * is smaller than about `10^−(working + 50)` times its largest term, is
 * taken to be 0 under `.N()`.
 */
function exactConstantSign(
  x: Expression,
  zeroAtLimit = false
): Expression | undefined {
  if (!isExactConstantExpression(x)) return undefined;
  const exact = exactFormOfConstant(x);
  if (exact === undefined) return undefined;
  if (isExactRealLiteral(exact))
    return x.engine.number(exact.isSame(0) ? 0 : exact.isPositive ? 1 : -1);
  const sign = refineExactConstants([exact], ([[lo, hi]], narrowAtLimit) =>
    lo.isPositive()
      ? 1
      : hi.isNegative()
        ? -1
        : zeroAtLimit && narrowAtLimit(lo, hi)
          ? 0
          : undefined
  );
  return sign === undefined ? undefined : x.engine.number(sign);
}

/**
 * Under `.N()`, the value of `Mod(a, m)` computed from the EXACT values of
 * its operands and then approximated, or `undefined` when the floats `a`
 * and `m` decide the result.
 *
 * `Mod(a, m) = a − m·⌊a/m⌋` jumps where `a/m` is an integer, and the float
 * of an exact operand near such a point can be on its other side: at 21
 * digits, the float of `(25! − 1)/24!` is `25`, so `Mod` of it by `1` was
 * `0`, but its exact value is `1 − 1/24!`. So the exact values of both
 * operands are used when both are known. An exact literal is always used,
 * because this costs nothing. An expression is evaluated again, exactly,
 * only when `a/m` is near an integer and the expression is pure
 * (`exactRealValueOf()`).
 *
 * The result is the exact remainder approximated. When `a` or `m` is a
 * float, an integer result is boxed as a float, as the numeric result is:
 * the form of the result must not depend on which of the two ways computed
 * it.
 */
function exactModUnderN(
  a: Expression,
  m: Expression,
  expression: Expression | undefined
): Expression | undefined {
  const ce = a.engine;
  // A big decimal beyond the range of a double (`999^999`) reads as
  // `Infinity` through `re`, and so does its quotient: such a float has no
  // fractional digit left, so it is near a jump, as a float with no
  // fractional digit inside the range is (`isNearRoundingJumpValue()`).
  // Without this, `Mod(n^n, 10^10).N()` with `n = 999` gave 0 where the
  // exact remainder is 499998999.
  const near =
    isNumber(a) &&
    isNumber(m) &&
    !a.isComplex &&
    !m.isComplex &&
    a.isFinite === true &&
    m.isFinite === true &&
    m.re !== 0 &&
    (!Number.isFinite(a.re / m.re) ||
      isNearRoundingJumpValue(ce, a.re / m.re, false));
  const exactOf = (x: Expression, index: number): Expression | undefined => {
    if (isExactRealLiteral(x)) return x;
    const original = originalOperand(expression, index);
    if (original === undefined) return undefined;
    if (isNumber(original)) return exactRealValueOf(original);
    return near ? exactRealOperand(operandsOf(expression), index) : undefined;
  };
  // An exact constant expression that is not a number (`π·10³⁰`) has no
  // exact number value: `Mod(a, m) = a − m·k` is built with `k` decided
  // from enclosures (`exactConstantModulo()`), and its value is computed at
  // a raised precision (`exactConstantValue()`), because at the working
  // precision `a` and `m·k` cancel. This is done at any distance from a
  // jump, since the floats of such operands can be wrong by more than that
  // distance. A value of `a/m` that is at an integer at the precision limit
  // (with a narrow enclosure) gives 0. When the value is not known, the
  // steps below and the float decide.
  const oa = originalOperand(expression, 0);
  const om = originalOperand(expression, 1);
  const modulo =
    oa === undefined || om === undefined
      ? undefined
      : exactConstantModulo(oa, om, true);
  if (modulo !== undefined) {
    if (isNumber(modulo)) return modulo.N();
    const value = exactConstantValue(modulo);
    if (value !== undefined) return ce.number(ce._numericValue(value));
  }
  const fromFloat = (isNumber(a) && !a.isExact) || (isNumber(m) && !m.isExact);
  // An integer dividend as written, by an exact integer modulus: reduce it
  // in ℤ/mℤ without forming its value (`reduceModulo()`), as the exact
  // `Mod` handler does. The exact value of `2^(3^20)` has billions of
  // digits: `exactRealValueOf()` tried to build it, and `Mod(2^(3^20),
  // 7).N()` failed after 45 s with an internal error. A float literal as
  // written is not taken, because its digits are rounded.
  if (
    oa !== undefined &&
    om !== undefined &&
    oa.isInteger === true &&
    !(isNumber(oa) && !oa.isExact) &&
    isNumber(om) &&
    om.isExact &&
    om.isInteger === true
  ) {
    const bm = toBigint(om);
    if (bm !== null && bm !== 0n) {
      const r = reduceModulo(oa, bm < 0n ? -bm : bm);
      if (r !== null) {
        // Floored convention: the sign of the result follows the divisor.
        const n = bm > 0n || r === 0n ? r : r + bm;
        if (fromFloat)
          return ce.number(ce._numericValue(new BigDecimal(n.toString())));
        return ce.number(n).N();
      }
    }
  }
  const ea = exactOf(a, 0);
  if (ea === undefined) return undefined;
  const em = exactOf(m, 1);
  if (em === undefined || em.isSame(0)) return undefined;
  const k = roundExactReal(ce.function('Divide', [ea, em]).evaluate(), 'floor');
  if (k === undefined) return undefined;
  const exact = ce
    .function('Add', [ea, ce.function('Multiply', [ce.number(-k), em])])
    .evaluate();
  // An exact literal with a radical (`√2·10³⁰`) less an integer is an exact
  // sum, not a literal: its value is computed at a raised precision, as for
  // a constant expression above, because at the working precision the two
  // terms cancel.
  if (!isExactRealLiteral(exact)) {
    if (!isExactConstantExpression(exact)) return undefined;
    const value = exactConstantValue(exact);
    return value === undefined ? undefined : ce.number(ce._numericValue(value));
  }
  const n = exact.isInteger ? roundExactReal(exact, 'floor') : undefined;
  if (fromFloat && n !== undefined)
    return ce.number(ce._numericValue(new BigDecimal(n.toString())));
  return exact.N();
}

/**
 * `Mod(a, m)` as the exact expression `a − m·k`, where `k = ⌊a/m⌋`, when
 * `a` and `m` are exact (an exact real number or an exact constant
 * expression, see `isExactConstantExpression()`) and at least one of them
 * is an exact constant expression that is not a number. `undefined` when
 * `k` is not decided (`a/m` is exactly an integer that the enclosures of
 * `roundExactConstant()` do not separate from its neighbours), or when the
 * operands are not of that kind.
 *
 * With `atJumpAtLimit` (under `.N()`), `k` is decided at the precision
 * limit too: see `roundExactConstant()`.
 *
 * The result is canonical, not evaluated: the caller evaluates it, or
 * computes its value.
 */
function exactConstantModulo(
  a: Expression,
  m: Expression,
  atJumpAtLimit = false
): Expression | undefined {
  const isExact = (x: Expression) =>
    isExactRealLiteral(x) || isExactConstantExpression(x);
  if (!isExact(a) || !isExact(m)) return undefined;
  if (isExactRealLiteral(a) && isExactRealLiteral(m)) return undefined;
  if (m.isSame(0)) return undefined;
  const ce = a.engine;
  const q = ce.function('Divide', [a, m]);
  const k = isExactRealLiteral(q)
    ? roundExactReal(q, 'floor')
    : roundExactConstant(q, 'floor', atJumpAtLimit);
  if (k === undefined) return undefined;
  return ce.function('Subtract', [
    a,
    ce.function('Multiply', [ce.number(k), m]),
  ]);
}

/**
 * `Remainder(a, m)` as the exact expression `a − m·k`, where `k` is `a/m`
 * rounded to the nearest integer with a tie rounded toward `+∞` (the rule of
 * `Math.round`, which the float lanes of `Remainder` use), when `a` and `m`
 * are exact: exact real literals, or exact constant expressions (see
 * `isExactConstantExpression()`). `undefined` when `k` is not decided, or
 * when the operands are not of that kind.
 *
 * `k = ⌊q + ½⌋ = ⌊2q⌋ − ⌊q⌋` for `q = a/m`, so `k` is decided with two
 * exact floors (`roundExactReal()`, or `roundExactConstant()` for a
 * constant expression). The float lanes round `a/m` to the working
 * precision first: `Remainder(1/2 − 10⁻³⁰, 1)` was `−0.5`, where the exact
 * value is `1/2 − 10⁻³⁰`.
 *
 * With `atJumpAtLimit` (under `.N()`), `k` is decided at the precision
 * limit too: see `roundExactConstant()`.
 *
 * The result is canonical, not evaluated: the caller evaluates it, or
 * computes its value.
 */
function exactRemainder(
  a: Expression,
  m: Expression,
  atJumpAtLimit = false
): Expression | undefined {
  const isExact = (x: Expression) =>
    isExactRealLiteral(x) || isExactConstantExpression(x);
  if (!isExact(a) || !isExact(m)) return undefined;
  if (m.isSame(0)) return undefined;
  const ce = a.engine;
  const floorOf = (x: Expression): bigint | undefined => {
    if (isExactRealLiteral(x)) return roundExactReal(x, 'floor');
    const value = x.evaluate();
    if (isExactRealLiteral(value)) return roundExactReal(value, 'floor');
    return roundExactConstant(x, 'floor', atJumpAtLimit);
  };
  const q = ce.function('Divide', [a, m]);
  const floorQ = floorOf(q);
  if (floorQ === undefined) return undefined;
  const floorTwiceQ = floorOf(ce.function('Multiply', [ce.number(2), q]));
  if (floorTwiceQ === undefined) return undefined;
  const k = floorTwiceQ - floorQ;
  return ce.function('Subtract', [
    a,
    ce.function('Multiply', [ce.number(k), m]),
  ]);
}

/**
 * The remainder `a − b·k` of two doubles, `k` the quotient `a/b` rounded to
 * the nearest integer with a tie toward `+∞`, computed exactly: `a % b` is
 * exact in IEEE arithmetic, and the step to the nearest quotient subtracts
 * `b` from a value of the same sign and at least `|b|/2` in magnitude, also
 * exact. `a − b·Math.round(a/b)` rounds the quotient and the product, and
 * `a` and `b·k` cancel: `Remainder(-825977087020874.5, 0.7)` was `0`. A
 * non-finite operand or a zero divisor keeps that formula (its `NaN`).
 */
function floatRemainder(a: number, b: number): number {
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0)
    return a - b * Math.round(a / b);
  let r = a % b;
  const h = 2 * Math.abs(r);
  const m = Math.abs(b);
  // A tie (`a/b` a half-integer) rounds the quotient toward `+∞`: the
  // remainder is then the one of the sign opposite to `b`.
  if (h > m || (h === m && r / b > 0)) r -= Math.sign(r) * m;
  return r;
}

/**
 * The remainder of two big decimals, as `floatRemainder()` but with
 * `bigint` arithmetic on the significands, rounded once to `prec` digits.
 * `a.div(b, prec)` rounded the quotient first, so a quotient with more
 * digits than the precision lost the low ones:
 * `Remainder(1000000000000000000000000000001.5, 0.7)` was `-999999998.5`.
 *
 * With `a = sa·10^ea`, `b = sb·10^eb` and `e = min(ea, eb)`, the remainder
 * in units of `10^e` is the residue of `sa·10^(ea − e)` modulo
 * `m = |sb|·10^(eb − e)`, moved to `(−m/2, m/2]` (a tie toward `+∞` takes
 * the residue of the sign opposite to `b`, as in `integerRemainder()`). No
 * power of ten with more digits than the operands is formed: a dividend
 * below a tenth of the divisor is its own remainder, and the power for a
 * dividend far above the divisor is taken modulo `m`
 * (`Remainder(1e1000000000, 0.7)`).
 */
function bigRemainder(a: BigDecimal, b: BigDecimal, prec: number): BigDecimal {
  if (!a.isFinite() || !b.isFinite() || b.isZero())
    return a.sub(b.mul(a.div(b, prec).add(0.5, prec).floor()), prec);
  if (a.isZero()) return a;
  const digits = (x: bigint) => (x < 0n ? -x : x).toString().length;
  const [sa, ea, sb, eb] = [
    a.significand,
    a.exponent,
    b.significand,
    b.exponent,
  ];
  // `|a| < 10^(digits(sa) + ea)` and `|b| ≥ 10^(digits(sb) − 1 + eb)`.
  if (digits(sa) + ea <= digits(sb) + eb - 2) return a.toPrecision(prec);
  const mod = (x: bigint, n: bigint) => ((x % n) + n) % n;
  const powMod = (base: bigint, exp: number, n: bigint): bigint => {
    let [result, x, k] = [1n % n, mod(base, n), exp];
    while (k > 0) {
      if (k % 2 === 1) result = (result * x) % n;
      x = (x * x) % n;
      k = Math.floor(k / 2);
    }
    return result;
  };
  let m: bigint;
  let t: bigint;
  if (ea >= eb) {
    m = sb < 0n ? -sb : sb;
    t = mod(mod(sa, m) * powMod(10n, ea - eb, m), m);
  } else {
    // Here `eb − ea < digits(sa) + 2`: the power is no longer than `sa`.
    m = (sb < 0n ? -sb : sb) * 10n ** BigInt(eb - ea);
    t = mod(sa, m);
  }
  const r = 2n * t > m || (2n * t === m && sb > 0n) ? t - m : t;
  return new BigDecimal(`${r}e${Math.min(ea, eb)}`).toPrecision(prec);
}

/**
 * `Remainder(a, m)` for an exact integer expression `a` and an exact integer
 * literal `m` that is not zero, reduced in ℤ/|m|ℤ without forming the value
 * of `a` (`reduceModulo()`), or `undefined`. The exact value of `2^(3^20)`
 * has about 10⁹ digits: the float lane failed with an internal error
 * (`Maximum BigInt size exceeded`).
 *
 * With `a = |m|·t + r`, `0 ≤ r < |m|`, the quotient `a/m` rounded with a tie
 * toward `+∞` gives `r − |m|` when `r > |m|/2`, or when `r = |m|/2` and
 * `m > 0`, and `r` otherwise.
 */
function integerRemainder(a: Expression, m: Expression): bigint | undefined {
  if (a.isInteger !== true || (isNumber(a) && !a.isExact)) return undefined;
  if (!isNumber(m) || !m.isExact || m.isInteger !== true) return undefined;
  const bm = toBigint(m);
  if (bm === null || bm === 0n) return undefined;
  const modulus = bm < 0n ? -bm : bm;
  const r = reduceModulo(a, modulus);
  if (r === null) return undefined;
  return 2n * r > modulus || (2n * r === modulus && bm > 0n) ? r - modulus : r;
}

/**
 * Under `.N()`, the value of `Remainder(a, m)` computed from the EXACT
 * values of its operands and then approximated, or `undefined` when the
 * floats `a` and `m` decide the result.
 *
 * `Remainder` jumps where `a/m` is a half-integer, and the float of an
 * exact operand near such a point can be on its other side, as for `Mod`
 * (`exactModUnderN()`): the float of `1/2 − 10⁻³⁰` is `0.5`. An exact
 * literal is always used. An expression is evaluated again, exactly, only
 * when `a/m` is near a half-integer and the expression is pure
 * (`exactRealValueOf()`). Operands that are exact constant expressions
 * (`π·10³⁰`) are used as written, and the result is computed at a raised
 * precision (`exactConstantValue()`), because at the working precision `a`
 * and `m·k` cancel. A float operand as written is never replaced: the
 * floats decide.
 */
function exactRemainderUnderN(
  a: Expression,
  m: Expression,
  expression: Expression | undefined
): Expression | undefined {
  const ce = a.engine;
  const valueOf = (r: Expression): Expression | undefined => {
    const exact = r.evaluate();
    if (isExactRealLiteral(exact)) return exact.N();
    if (!isExactConstantExpression(exact)) return undefined;
    const value = exactConstantValue(exact);
    return value === undefined ? undefined : ce.number(ce._numericValue(value));
  };
  const oa = originalOperand(expression, 0);
  const om = originalOperand(expression, 1);
  // An integer dividend as written, by an exact integer divisor: reduced
  // without forming its value (`integerRemainder()`), as `Mod` does.
  const reduced =
    oa !== undefined && om !== undefined ? integerRemainder(oa, om) : undefined;
  if (reduced !== undefined) return ce.number(reduced).N();
  if (
    oa !== undefined &&
    om !== undefined &&
    (isExactConstantExpression(oa) || isExactConstantExpression(om))
  ) {
    const r = exactRemainder(oa, om, true);
    if (r !== undefined) {
      const value = valueOf(r);
      if (value !== undefined) return value;
    }
  }
  const near =
    isNumber(a) &&
    isNumber(m) &&
    !a.isComplex &&
    !m.isComplex &&
    a.isFinite === true &&
    m.isFinite === true &&
    m.re !== 0 &&
    (!Number.isFinite(a.re / m.re) ||
      isNearRoundingJumpValue(ce, a.re / m.re, true));
  const exactOf = (x: Expression, index: number): Expression | undefined => {
    if (isExactRealLiteral(x)) return x;
    const original = originalOperand(expression, index);
    if (original === undefined) return undefined;
    if (isNumber(original)) return exactRealValueOf(original);
    return near ? exactRealOperand(operandsOf(expression), index) : undefined;
  };
  const ea = exactOf(a, 0);
  if (ea === undefined) return undefined;
  const em = exactOf(m, 1);
  if (em === undefined) return undefined;
  const r = exactRemainder(ea, em);
  return r === undefined ? undefined : valueOf(r);
}

/**
 * `Mod(a, m)` as an exact expression, when `a` and `m` are exact real
 * literals, `m` is not zero, and at least one of them has a radical
 * (`√2·10³⁰`, `√2`); `undefined` otherwise. The quotient of two such
 * literals is an exact literal (`√2/√3` folds to `√6/3`), so `k = ⌊a/m⌋`
 * is decided exactly (`roundExactReal()`), and the result is `a − m·k`
 * evaluated: a literal (`Mod(√8, √2)` is `0`) or an exact sum (`Mod(√2, 1)`
 * is `√2 − 1`). Two rational literals are not taken: the caller reduces
 * them with integer arithmetic.
 */
function exactRadicalLiteralModulo(
  a: Expression,
  m: Expression
): Expression | undefined {
  if (!isExactRealLiteral(a) || !isExactRealLiteral(m)) return undefined;
  if (a.isRational === true && m.isRational === true) return undefined;
  if (m.isSame(0)) return undefined;
  const ce = a.engine;
  const q = ce.function('Divide', [a, m]).evaluate();
  if (!isExactRealLiteral(q)) return undefined;
  const k = roundExactReal(q, 'floor');
  if (k === undefined) return undefined;
  const r = ce
    .function('Add', [a, ce.function('Multiply', [ce.number(-k), m])])
    .evaluate();
  if (isExactRealLiteral(r) || isExactConstantExpression(r)) return r;
  return undefined;
}

/**
 * Under `.N()`, the value of `Power(b, k)` for an exact base `b` (an exact
 * real number or an exact constant expression, see
 * `isExactConstantExpression()`) and an exact integer `k` with `|k| ≥ 10`,
 * or `undefined` for other operands.
 *
 * A relative error `ε` of the base becomes about `|k|·ε` in `b^k`, so the
 * base is approximated with `⌈log10 |k|⌉ + 2` more digits than the working
 * precision, the power is computed at that precision, and the result is
 * rounded to the working precision. Mathematica: `N[Pi^1000000, 25]` is
 * `7.459232324491447863494856…·10^497149`; with the base at 21 digits, the
 * digits after the 17th were wrong.
 *
 * `expression` is the `Power` expression before its operands were
 * approximated (the operands that the handler receives are floats).
 */
function exactBaseIntegerPower(
  expression: Expression | undefined
): Expression | undefined {
  if (expression === undefined || !isFunction(expression)) return undefined;
  const [b, k] = expression.ops;
  if (b === undefined || k === undefined) return undefined;
  if (!isNumber(k) || !k.isExact || k.isInteger !== true) return undefined;
  const n = Math.abs(k.re);
  if (!(n >= 10) || !Number.isFinite(n)) return undefined;
  // An integer base (`2^100`, `3^1000000`) is raised to the power exactly
  // by `pow()` before the result is approximated: it is not handled here.
  // A rational base is: its float has the error of the working precision
  // (`(1/3)^1000000` had only 15 correct digits).
  if (isNumber(b) && b.isInteger === true) return undefined;
  if (!isExactRealLiteral(b) && !isExactConstantExpression(b)) return undefined;
  const ce = expression.engine;
  const working = ce.precision;
  const digits = working + Math.ceil(Math.log10(n)) + 2;
  const value = ce._withTransientPrecision(digits, () => {
    // `pow()` directly, not a `Power` expression: its `.N()` would call
    // this function again for an exact integer base (`10^-30`).
    const r = pow(b.N(), k, { numericApproximation: true });
    if (!isNumber(r) || r.isComplex || r.isFinite !== true) return undefined;
    return r.bignumRe;
  });
  if (value === undefined) return undefined;
  // At machine precision, the value is converted to a double directly:
  // rounding it first to the 15 digits of `ce.precision` made the result
  // less accurate than the double of the base raised to the power.
  if (working <= MACHINE_PRECISION) return ce.number(value.toNumber());
  return ce.number(ce._numericValue(value.toPrecision(working)));
}

/**
 * The value `power` of a power of the function expression `base`, with its
 * factors multiplied.
 *
 * `pow()` writes the power of a product as the product of the powers, and
 * does not multiply them: `(2r)^{-3}` is `1/8·r^{-3}`. The value of that
 * product is `1/(8r^3)`, so without this step a second evaluation would give
 * another form. Under `.N()`, the number factors are multiplied in the same
 * way: `(⁴√π·⁴√(2x))^2` is `2.506…·√x`. The step is here and not in
 * `pow()`, because the multiplication calls `pow()` to write its result.
 */
function multipliedPowers(
  base: Expression,
  power: Expression,
  numericApproximation: boolean
): Expression {
  if (!isFunction(base) || !isFunction(power)) return power;
  // `(-r·s)^{-3}` is the negation of the product of the powers
  if (power.operator === 'Negate' && isLibraryOperator(power, 'Negate')) {
    const product = multipliedPowers(base, power.op1, numericApproximation);
    return product === power.op1 ? power : product.neg();
  }
  if (power.operator !== 'Multiply' || !isLibraryOperator(power, 'Multiply'))
    return power;
  // The factors are values. They are not evaluated again: with `x := 5`, the
  // value `2x` of `D(x^2, x)` would then read the 5.
  return numericApproximation
    ? mulNEvaluated(
        power.ops,
        power.ops.map((op) => !isNumber(op))
      )
    : mulFactoredArray(power.ops);
}

/**
 * The number of digits that a sum can lose by cancellation before
 * `cancelledSumAtRaisedPrecision()` computes it again. A loss of one or two
 * digits is within the caveat of the last digits of a numeric value.
 */
const CANCELLATION_DIGITS = 3;

/** The digits added to the precision that the cancellation needs. */
const CANCELLATION_GUARD_DIGITS = 10;

/**
 * The largest number of digits that `cancelledSumAtRaisedPrecision()` adds
 * to the working precision: it bounds the cost of a sum whose terms are
 * very large compared with their difference.
 */
const MAX_CANCELLATION_EXTRA_DIGITS = 200;

/**
 * Under `.N()`, the value of the sum of `ops` computed again at a raised
 * precision, when `sum`, its value at the working precision, lost digits by
 * cancellation. Otherwise `sum`.
 *
 * `ops` are the operands before their evaluation, `evaluated` their numeric
 * values. Each operand must be a finite real literal or have a value known
 * to any precision (`isKnownToAnyPrecision()`): a transitively pure
 * expression whose numbers are exact and whose symbols are constants or
 * hold an exact real number. If the sum contains inexact literals, only
 * cancellation among the other terms can trigger a retry. The inexact
 * literals are added to the corrected subtotal at working precision. With
 * `y := 10^30 + 1`, the float of `10^30` rounds the value of `y` to the
 * working precision when the two are added, so `y − 10^30` is `0` at the
 * working precision; computed again, it is `1` (or `2.5` with an addend of
 * `1.5`). A computed float is known only to its original precision. A
 * `Sum` or an `Integrate` is not known to any precision (its bound variable
 * holds no value), so it is not evaluated again.
 *
 * The digits lost are the difference of the decimal magnitudes of the
 * largest term and of the sum (all of them when the sum is 0). The sum is
 * computed at the working precision plus the digits lost plus guard digits
 * (twice the working precision plus guard digits when the sum is 0). When
 * that value keeps fewer digits than the working precision but at least
 * `CANCELLATION_DIGITS`, its loss is measured, and the sum is computed one
 * more time at a precision that covers it. Otherwise the precision is not
 * raised again. A sum that is exactly 0 at the raised precision (an identity
 * whose value is 0, `y − 10^30 − 1`) gives the float `0`, also when the
 * value at the working precision is the rounding noise of the terms (`-1`
 * at 21 digits, CE-2221). A sum that still cancels but is not 0 (one that
 * loses more than about twice the working precision) gives `sum`, the value
 * at the working precision, which then has no correct digit (CE-1313). The
 * precision is never
 * raised by more than `MAX_CANCELLATION_EXTRA_DIGITS`. The result is rounded
 * to the working precision.
 *
 * A function whose result jumps (`Floor`, `Sign`, `Mod`) decides its result
 * from its exact operand under `.N()` (`exactRoundingOperand()`,
 * `roundExactConstant()`), not from this value: the double of
 * `√(10⁶⁰ + 10⁴⁰) − 10³⁰` is `5·10⁹`, and its floor is `4999999999`.
 *
 * The exact remainder of `Mod(a, √2)` for `a = (2⁵³ − 1)²` is
 * `a − k·√2`, with two terms of about `8·10³¹` and a value of about `1.05`:
 * at 21 digits, its value was `9500000000` (CE-1249).
 */
function cancelledSumAtRaisedPrecision(
  ops: ReadonlyArray<Expression>,
  evaluated: ReadonlyArray<Expression>,
  sum: Expression | undefined,
  numericApproximation: boolean | undefined
): Expression | undefined {
  if (!numericApproximation || sum === undefined || ops.length < 2) return sum;
  if (!isNumber(sum) || sum.isComplex || sum.isFinite !== true) return sum;
  // A step of `N(x, (p, a))` (`evaluateToGoal()`, `library/core.ts`) is the
  // one evaluation whose requested digits equal the working precision
  // (`N(x, p)` adds guard digits). The goal run raises the precision
  // itself and compares the values, which finds a cancellation.
  const ce = sum.engine;
  if (ce._requestedPrecision === ce.precision) return sum;
  // The test of the cancellation comes first: it is cheap, and the test of
  // exactness walks each operand.
  const lost = cancelledDigits(evaluated, sum);
  if (lost === undefined || lost < CANCELLATION_DIGITS) return sum;
  // A sum of rational literals is computed exactly. A literal with a radical
  // (`k·√2`) is not.
  if (ops.every((x) => isNumber(x) && x.isRational === true)) return sum;
  // A sum whose operands all have exact rational values (a symbol that holds
  // an integer) was computed exactly: it lost no digit, and its exact value
  // must not become a float.
  if (evaluated.every((x) => isExactRealLiteral(x) && x.isRational === true))
    return sum;
  const isInexactLiteral = (x: Expression) =>
    isNumber(x) && !x.isExact && !x.isComplex && x.isFinite === true;
  if (ops.some(isInexactLiteral)) {
    const literals: Expression[] = [];
    const exactOps: Expression[] = [];
    const exactTerms: Expression[] = [];
    for (const [i, op] of ops.entries()) {
      if (isInexactLiteral(op)) literals.push(op);
      else {
        exactOps.push(op);
        exactTerms.push(evaluated[i]);
      }
    }
    if (exactOps.length < 2) return sum;
    const subtotal = addNEvaluated(
      exactTerms,
      exactTerms.map(() => true)
    );
    const refined = cancelledSumAtRaisedPrecision(
      exactOps,
      exactTerms,
      subtotal,
      numericApproximation
    );
    if (refined === undefined) return sum;
    if (refined === subtotal) {
      // Exact rational terms already have a corrected subtotal. Group
      // them only if their cancellation would justify a retry.
      if (
        !isExactRealLiteral(subtotal) ||
        !exactTerms.every(
          (x) => isExactRealLiteral(x) && x.isRational === true
        ) ||
        !exactOps.every(isKnownToAnyPrecision)
      )
        return sum;
      const exactLost = cancelledDigits(exactTerms, subtotal);
      if (exactLost === undefined || exactLost < CANCELLATION_DIGITS)
        return sum;
    }
    const terms = [...literals, refined];
    return addNEvaluated(
      terms,
      terms.map(() => true)
    );
  }
  if (!ops.every(isKnownToAnyPrecision)) return sum;
  const working = ce.precision;
  const limit = working + MAX_CANCELLATION_EXTRA_DIGITS;
  const sumAt = (digits: number) =>
    ce._withTransientPrecision(digits, () => {
      const terms = ops.map((x) => x.N());
      const s = addNEvaluated(
        terms,
        terms.map(() => true)
      );
      if (!isNumber(s) || s.isComplex || s.isFinite !== true) return undefined;
      return {
        value: s.bignumRe ?? new BigDecimal(s.re),
        lost: cancelledDigits(terms, s),
      };
    });
  // When the sum is 0, the loss is not known: start at twice the working
  // precision.
  let digits = Math.min(
    limit,
    working + Math.min(lost, working) + CANCELLATION_GUARD_DIGITS
  );
  let result = sumAt(digits);
  if (result === undefined || result.lost === undefined) return sum;
  // When the first raise kept some digits but not enough (a sum that was 0
  // at the working precision), its loss is now measured: one more raise
  // covers it. A sum that kept fewer than `CANCELLATION_DIGITS` digits is
  // taken to be 0 or noise (an identity), and it is not raised again.
  if (
    digits - result.lost < working &&
    digits - result.lost >= CANCELLATION_DIGITS &&
    digits < limit
  ) {
    digits = Math.min(limit, working + result.lost + CANCELLATION_GUARD_DIGITS);
    result = sumAt(digits);
    if (result === undefined || result.lost === undefined) return sum;
  }
  // A sum that is exactly 0 at the raised precision gives the float 0: its
  // error is below the magnitude of the terms times `10^-digits`, and the
  // value at the working precision is rounding noise of the terms (CE-2221).
  if (digits - result.lost < working && !result.value.isZero()) return sum;
  const value = result.value;
  // The value is a float, also when its double is an integer: a rounding
  // function (`Floor`) takes an exact operand as the exact value, and the
  // double of `4999999999.99999999998…` is `5·10⁹`.
  if (working <= MACHINE_PRECISION)
    return ce.number(ce._inexactNumericValue(value.toNumber()));
  return ce.number(ce._numericValue(value.toPrecision(working)));
}

/**
 * True when the value of `x`, an operand of a sum, is known to any
 * precision, so that `cancelledSumAtRaisedPrecision()` can compute the sum
 * again: an exact real number, or a pure expression with no unknowns in
 * which every number is exact and every symbol is a constant or holds an
 * exact real number (`y`, `2y` and `y^2` after `y := 10^30 + 1`). A
 * parameter of a user function that is bound to an exact argument is such a
 * symbol.
 *
 * The stored values must be pure too (`isTransitivelyPure()`): a constant
 * whose value is impure (`K := 10^6 + Random()`) would run its effect again.
 *
 * A symbol that holds a float is known only to the precision of that float.
 * A symbol that holds an expression (`v := Pi + 1`) is not read: the sum
 * keeps its value at the working precision.
 */
function isKnownToAnyPrecision(x: Expression): boolean {
  if (isNumber(x)) return isExactRealLiteral(x);
  if (!isFunction(x) && !isSymbol(x)) return false;
  if (x.isPure !== true || x.unknowns.length > 0) return false;
  return hasOnlyExactValues(x, new Set()) && isTransitivelyPure(x);
}

/**
 * True when every leaf of `x` is an exact number, a constant, or a symbol
 * that holds an exact real number. A node that the walk met before (`seen`)
 * is not walked again: an expression can use one node at many places.
 *
 * The variable of a `Sum` or of an `Integrate` holds no value outside the
 * evaluation of its body, so an operand with a bound variable is not known
 * to any precision, and it is not evaluated again.
 */
function hasOnlyExactValues(x: Expression, seen: Set<Expression>): boolean {
  if (isNumber(x)) return x.isExact;
  if (isSymbol(x)) {
    if (x.isConstant === true) return true;
    const value = x.value;
    return value !== undefined && isExactRealLiteral(value);
  }
  if (!isFunction(x)) return false;
  if (seen.has(x)) return true;
  seen.add(x);
  return x.ops.every((op) => hasOnlyExactValues(op, seen));
}

/**
 * The number of decimal digits that the sum `sum` of `terms` lost by
 * cancellation: the decimal magnitude of the largest term minus the one of
 * the sum, `Infinity` when the sum is 0 and a term is not, or `undefined`
 * when a term is not a finite real number.
 */
function cancelledDigits(
  terms: ReadonlyArray<Expression>,
  sum: Expression
): number | undefined {
  let largest = -Infinity;
  for (const t of terms) {
    if (!isNumber(t) || t.isComplex || t.isFinite !== true) return undefined;
    const m = decimalMagnitude(t);
    if (m !== undefined && m > largest) largest = m;
  }
  if (largest === -Infinity) return 0;
  const m = decimalMagnitude(sum as NumberLiteralInterface & Expression);
  if (m === undefined) return Infinity;
  return largest - m;
}

/** The decimal magnitude of a finite real number literal (`3` for `123.4`),
 * or `undefined` for `0`. */
function decimalMagnitude(
  x: NumberLiteralInterface & Expression
): number | undefined {
  const b = x.bignumRe ?? new BigDecimal(x.re);
  if (b.isZero()) return undefined;
  return b.exponent + b._digitCount();
}

/** The operand at `index` of the expression that an `evaluate` handler
 * receives in its options, before the operands were evaluated. */
function originalOperand(
  expression: Expression | undefined,
  index: number
): Expression | undefined {
  if (expression === undefined || !isFunction(expression)) return undefined;
  return expression.ops[index];
}

/** The operands of `expression` as written, before their evaluation. */
function operandsOf(
  expression: Expression | undefined
): ReadonlyArray<Expression> {
  return isFunction(expression) ? expression.ops : [];
}

/** True when `x` is a constant expression with a float in it (`2.5/π`): its
 * value is known only to the precision of the float. */
function isInexactConstantExpression(x: Expression): boolean {
  return isConstantExpression(x) && !isExactConstantExpression(x);
}

/**
 * The float value of an evaluated operand that is a constant expression with
 * a float in it (`1629.5/π`), or `x` itself for any other operand.
 *
 * Evaluation keeps such a quotient or power (`2.5/π`, `π^2.5`), although its
 * value is known only to the precision of the float. A function that rounds
 * its operand (`Floor`, `Mod`) needs the value: without it the result stays
 * unevaluated, because `roundExactConstant()` takes exact constants only. An
 * operand with an unknown (`2.5/x`), and one whose value is not a real number,
 * are returned as they are.
 */
function floatOfInexactConstant(x: Expression): Expression {
  return isInexactConstantExpression(x) ? realValueOfConstant(x) : x;
}

/** The numeric approximation of the constant expression `x` when it is a real
 * number, an infinity or `NaN`, and `x` otherwise. */
function realValueOfConstant(x: Expression): Expression {
  const value = x.N();
  if (!isNumber(value)) return x;
  if (value.isComplex && value.isInfinity !== true) return x;
  return value;
}

/**
 * The operands of `Mod` or `Remainder` for an evaluation without `.N()`.
 * When one of them is a float, or a constant with a float in it
 * (`floatOfInexactConstant()`), the result is a float, so each constant
 * expression is replaced by its float value: `Mod(7.5, π)` is computed as
 * `Mod(7.5, 3.14159…)`. Otherwise the operands are returned as they are.
 */
function floatOperandsOfModulo(
  a: Expression,
  b: Expression
): [Expression, Expression] {
  const [x, y] = [floatOfInexactConstant(a), floatOfInexactConstant(b)];
  if (!hasFloatOperand([x, y])) return [a, b];
  const valueOf = (v: Expression) =>
    !isNumber(v) && isConstantExpression(v) ? realValueOfConstant(v) : v;
  return [valueOf(x), valueOf(y)];
}

/**
 * Whether `x` is in the relation `rel` with `k`, for the `sgn` handlers of
 * the rounding functions: `true`, `false`, or `undefined` when it is not
 * known.
 *
 * For an operand with no unknowns the order is exact (`exactOrder()`). The
 * predicates `isLess()` and `isGreaterEqual()` compare two exact numbers
 * exactly, but a constant that is not an exact number (`π − 3`) within the
 * engine tolerance: with a tolerance, a value within `10⁻¹⁰` of `1/2` is
 * equal to `1/2`, and the sign of its `Round` can be wrong. For an operand
 * with unknowns (a symbol with assumed bounds), or when the exact order is
 * not known, the predicates are used.
 */
function isOrdered(
  x: Expression,
  rel: '<' | '<=' | '>' | '>=',
  k: Expression
): boolean | undefined {
  if (x.unknowns.length === 0) {
    const order = exactOrder(x, k);
    if (order !== undefined) {
      if (rel === '<') return order < 0;
      if (rel === '<=') return order <= 0;
      if (rel === '>') return order > 0;
      return order >= 0;
    }
  }
  if (rel === '<') return x.isLess(k);
  if (rel === '<=') return x.isLessEqual(k);
  if (rel === '>') return x.isGreater(k);
  return x.isGreaterEqual(k);
}

/**
 * Rounds a real number to an integer with `fn` (machine lane) or `bigFn`
 * (big-decimal lane), and boxes a finite result as an EXACT integer, also
 * when the argument is a float.
 *
 * The rounding family (`Round`, `Floor`, `Ceil`, `Truncate`) is an exception
 * to the rule that a float operand makes a numeric result a float: as in
 * Mathematica, `Floor(2.7)` is the integer `2`, not the float `2.0`. The
 * integer that a rounding function returns is exact even when its argument
 * is not, because there is no rounding error left to carry. The precision
 * forms build on this: they multiply the exact integer by the exact step,
 * so `Round(3.14159, 1/100)` is the exact rational `157/50`.
 *
 * `apply()` boxes the result of a float argument as a float; this function
 * re-boxes it. A machine integer beyond the safe-integer range is still an
 * integer (a double of that size has no fractional part), so it is boxed
 * from a `bigint` and keeps all its digits. The non-finite results (`±∞`,
 * `NaN`) are returned unchanged. Under a numeric approximation (`.N()`)
 * the result stays a float: `Round(3.14159, 1/100).N()` is the float `3.14`.
 *
 * An EXACT real argument (a rational, or a rational times a square root)
 * does not go through `apply()`: `roundExactReal()` rounds it with `bigint`
 * arithmetic, because `apply()` sees only a double or a big decimal rounded
 * to the working precision (cortex-js/compute-engine#382).
 *
 * Reported in cortex-js/compute-engine#351.
 */
function applyRounding(
  x: Expression,
  mode: RoundingMode,
  fn: (x: number) => number,
  bigFn: (x: BigDecimal) => BigDecimal,
  numericApproximation: boolean | undefined,
  original?: Expression
): Expression | undefined {
  // `Floor(1629.5/π)` rounds the float value of its operand.
  if (!numericApproximation) x = floatOfInexactConstant(x);
  // Under `.N()`, an operand whose exact value is known is rounded exactly
  // too (`exactRoundingOperand()`). The integer is then boxed as a float, as
  // the result of `.N()` is when the operand is approximated: the form of the
  // result must not depend on which of the two ways computed it.
  const exactOperand = numericApproximation
    ? exactRoundingOperand(x, mode, original)
    : x;
  if (exactOperand !== undefined) {
    const exact = roundExactReal(exactOperand, mode);
    if (exact !== undefined) {
      const ce = x.engine;
      if (!numericApproximation) return ce.number(exact);
      return ce.number(ce._numericValue(new BigDecimal(exact.toString())));
    }
  }
  // An exact constant expression that is not a number (`π·10³⁰`) is rounded
  // from enclosures of its value (`roundExactConstant()`). Without `.N()`,
  // `x` is that expression. Under `.N()`, `x` is its float, which can be
  // wrong by much more than the distance to a jump when its terms cancel
  // (`√(10⁶⁰ + 10⁴⁰) − 10³⁰` is `10¹⁰` at 21 digits, and its floor is
  // `4999999999`), so the original operand is always used. The first
  // enclosure decides a value that is not near a jump. When the result is
  // not decided at the precision limit, it stays unevaluated without
  // `.N()`, and under `.N()` the value is taken to be at the jump.
  const constant = numericApproximation ? original : x;
  if (constant !== undefined) {
    const exact = roundExactConstant(constant, mode, numericApproximation);
    if (exact !== undefined) {
      const ce = x.engine;
      if (!numericApproximation) return ce.number(exact);
      return ce.number(ce._numericValue(new BigDecimal(exact.toString())));
    }
  }
  // `~oo` (a pole, `5/0`) rounds to itself, as `±∞` does. This test comes
  // after the two exact tries above: under `.N()`, the float of an operand
  // whose exact value is finite can be `~oo` when its terms cancel
  // (`1/(√(10⁴⁰ + 1) − 10²⁰)`), and the exact value decides then.
  if (infinitePoint(x) === '~oo') return x.engine.ComplexInfinity;
  const result = apply(x, fn, bigFn);
  if (numericApproximation) return result;
  if (result === undefined || !isNumber(result) || result.isExact)
    return result;
  if (result.isFinite !== true || result.isComplex) return result;
  const ce = x.engine;
  const big = result.bignumRe;
  if (big !== undefined) {
    if (!big.isInteger()) return result;
    // An exponent too large to write out as digits keeps the float, as
    // `ce.number()` does for a big decimal: the integer of `1e600000000`
    // has 600 million digits, more than a bigint can hold.
    if (big.exponent > 1_000_000) return result;
    return ce.number(big.toBigInt());
  }
  const re = result.re;
  if (!Number.isInteger(re)) return result;
  // `Math.ceil(-0.3)` is `-0`; the exact integer zero has no sign.
  if (Number.isSafeInteger(re)) return ce.number(re === 0 ? 0 : re);
  return ce.number(BigInt(re));
}

/**
 * The signature of `Floor`, `Ceil`, `Truncate` and `Round`: the
 * integer-valued form `f(x)`, and the step form `f(x, step)`, which rounds
 * `x` to a multiple of `step` (`Floor(226, 10)` is `220`, as
 * `Floor[226, 10]` in Mathematica).
 *
 * The carrier of `x` is the extended real line (`Floor(±∞) = ±∞`) and the
 * unsigned infinity `~oo`. A pole is reported as `~oo` (`5/0`, `Tan(π/2)`),
 * and the rounding of a value that grows without bound also grows without
 * bound, so `Floor(~oo)` is `~oo`, as `Floor(+∞)` is `+∞`. The step
 * is a finite real; a zero step has no multiple to round to, and it is the
 * domain condition of the step form (`roundingStepDefined()`). The declared
 * result is `real`, because the step form is not integer-valued; the `type`
 * handler (`roundingType()`) claims `integer` for the one-argument form.
 *
 * The two forms are not declared as an overload set
 * (`(x) -> integer & (x, step) -> real`): a `NaN` operand of an overload set
 * is a boxing error, not a `NaN` result, because the `nanBehavior` gate does
 * not apply to its arms.
 */
const ROUNDING_STEP_SIGNATURE =
  '(x: broadcastable<real | signed_infinity | ~oo>, step: real?) -> real | signed_infinity | ~oo';

const INTEGER_NAN_OR_SIGNED_INFINITY = parseType(
  'integer | nan | signed_infinity'
);

const INTEGER_NAN_OR_INFINITY = parseType(
  'integer | nan | signed_infinity | ~oo'
);

const COMPLEX_INFINITY_TYPE = parseType('~oo');

/**
 * The type of `Floor`, `Ceil`, `Truncate` or `Round`, with or without a step.
 *
 * The one-argument form is integer-valued (`roundingFunctionTypeOnTypes()`).
 * When that handler declines (an operand that may be `NaN`, or that is not
 * proven extended-real), the answer is `integer | nan | signed_infinity`
 * (`nan` for a `NaN` operand): the claim that the framework derived from the
 * former declared result `integer | signed_infinity` before the step form
 * made the declared result `real`.
 *
 * The step form is a multiple `k·|step|` of the step, with `k` an integer:
 * an integer for an integer step and a rational for a rational step. An
 * infinite `x` gives `±∞`. A step that may be zero, an operand that may be
 * `NaN` and a step that is not proven real add the `nan` arm. A collection
 * step always adds it: its elements are not proven non-zero from its type
 * (`Floor(5, [1/3, 2])` is typed `list<nan | rational>`), which is sound
 * but not sharp.
 *
 * An `x` that may be `~oo` (a symbol typed `number`) adds the `~oo` arm,
 * because the rounding of `~oo` is `~oo`; an `x` that is `~oo` gives `~oo`.
 * The handler gives the whole claim, because the framework does not widen
 * the answer of a handler.
 */
function roundingType(
  x: OperandDescriptor | undefined,
  step: OperandDescriptor | undefined,
  context: TypeHandlerContext
): BoxedType | undefined {
  if (x === undefined) return undefined;
  const resolver = context.engine._typeResolver;
  const xType = broadcastCellType(x.type);
  // A step that is `NaN` or zero gives `NaN` for every `x`.
  if (
    step !== undefined &&
    (isSubtype(broadcastCellType(step.type), 'nan') ||
      nonZeroLiteral(step) === false)
  )
    return BoxedType.forResult('nan', resolver);
  let t = roundingFunctionTypeOnTypes(x);
  const kindOf = (): Type => {
    if (step === undefined) return 'integer';
    const f = factsOf(broadcastCellType(step.type));
    return f.integer ? 'integer' : f.rational ? 'rational' : 'real';
  };
  const mayBeComplexInfinity = couldMatch(xType, COMPLEX_INFINITY_TYPE);
  // An `x` that may be `~oo` (`real | signed_infinity | ~oo`, the type a
  // symbol is inferred to have from its use in `Floor`) is typed from its
  // other values here, and the `~oo` arm is added below.
  if (t === undefined && mayBeComplexInfinity) {
    const rest = withoutComplexInfinity(xType);
    const f = factsOf(rest);
    if (f.real) t = 'integer';
    else if (isSubtype(rest, SIGNED_INFINITY_TYPE)) t = SIGNED_INFINITY_TYPE;
    else if (f.extendedReal)
      t = { kind: 'union', types: ['integer', SIGNED_INFINITY_TYPE] };
  }
  let mayBeNaN = false;
  let result: Type;
  if (t === 'integer') result = kindOf();
  else if (t !== undefined && isSubtype(t, SIGNED_INFINITY_TYPE)) result = t;
  else if (t !== undefined)
    result = { kind: 'union', types: [kindOf(), SIGNED_INFINITY_TYPE] };
  else if (isSubtype(xType, 'nan')) return BoxedType.forResult('nan', resolver);
  else if (isSubtype(xType, COMPLEX_INFINITY_TYPE))
    result = COMPLEX_INFINITY_TYPE;
  else {
    if (step === undefined)
      return BoxedType.forResult(
        mayBeComplexInfinity
          ? INTEGER_NAN_OR_INFINITY
          : INTEGER_NAN_OR_SIGNED_INFINITY,
        resolver
      );
    result = { kind: 'union', types: [kindOf(), SIGNED_INFINITY_TYPE] };
    mayBeNaN = true;
  }
  if (mayBeComplexInfinity && result !== COMPLEX_INFINITY_TYPE)
    result = { kind: 'union', types: [result, COMPLEX_INFINITY_TYPE] };
  if (step !== undefined) {
    const stepSgn = operandSgnOnTypes(step);
    const nonZero =
      nonZeroLiteral(step) ??
      (positiveSign(stepSgn) === true ||
        negativeSign(stepSgn) === true ||
        stepSgn === 'not-zero');
    if (!nonZero || !factsOf(broadcastCellType(step.type)).real)
      mayBeNaN = true;
  }
  if (mayBeNaN) result = { kind: 'union', types: [result, 'nan'] };
  return BoxedType.forResult(reduceType(result), resolver);
}

/**
 * The domain condition of the step form of `Floor`, `Ceil`, `Truncate` and
 * `Round` (`definedWhen`): the step is not zero. `Floor(x, 0)` is `NaN`, as `Mod(x, 0)` is. The one-argument form is
 * defined at every point of its carrier. As for `Mod`, the step is read from
 * its static type (its element type under a broadcast), and a step that is
 * not proven real is not decided here: the carrier refuses it.
 */
function roundingStepDefined(
  ops: ReadonlyArray<Expression>
): boolean | undefined {
  const step = ops[1];
  if (step === undefined) return true;
  if (!factsOf(broadcastCellType(step.type.type)).real) return undefined;
  if (isNumber(step)) return !step.isSame(0);
  const s = step.sgn;
  if (positiveSign(s) === true || negativeSign(s) === true) return true;
  return s === 'not-zero' ? true : undefined;
}

/**
 * For the `sgn` handlers of `Floor`, `Ceil`, `Truncate` and `Round`: the
 * distance between two consecutive results, `1` for the one-argument form and `|step|`
 * for the step form, or `undefined` when the step is not a non-zero real
 * number literal (the sign is then not decided). The handlers compare `x`
 * with this unit: `Floor(x, step)` is positive exactly when `x ≥ |step|`.
 */
function roundingStepUnit(
  x: Expression,
  step: Expression | undefined
): Expression | undefined {
  if (step === undefined) return x.engine.One;
  if (!isNumber(step) || step.isComplex || step.isFinite !== true)
    return undefined;
  if (step.isSame(0)) return undefined;
  return step.isNegative ? step.neg() : step;
}

/**
 * Rounds `x` to a multiple of `step` with the rounding `mode`: the multiple
 * is `k·|step|`, where `k` is the rounded value of `x/|step|` (`round`
 * computes it, as for the one-argument form). So `Floor(x, step)` is the
 * greatest multiple of the step that is at most `x`, whatever the sign of
 * the step (`Floor(7, -2)` is `6`).
 *
 * Returns `undefined` when the step is not a finite real number literal or
 * an exact constant (`Floor(x, a)` stays unevaluated), and the indeterminate
 * form for a zero step.
 *
 * The result is exact when `k` and the step are exact (`applyRounding()`
 * boxes `k` as an exact integer, also for a float `x`): `Floor(2.7, 1/2)` is
 * `5/2`, and `Floor(2.7, 0.5)` is the float `2.5`. An exact constant step (`π`) is rounded from enclosures of
 * the quotient (`roundExactConstant()`): `Floor(10, π)` is `3π`.
 *
 * Under `.N()`, an operand whose exact value is known is rounded exactly
 * when the step is exact (`exactRoundingOperand()` says when), as for the
 * one-argument form, and the result is approximated. `.N()` approximates the
 * step before the handler runs, so its exact value is read from
 * `originalStep`, the step before the approximation (a literal, an exact
 * constant, or a pure expression with an exact value, such as a symbol that
 * holds `2/3`): the float of `1/3` gives `Floor(1, 1/3)` as `0.999…`, not
 * `1`.
 */
function roundToStep(
  x: Expression,
  step: Expression,
  mode: RoundingMode,
  round: (v: Expression, original?: Expression) => Expression | undefined,
  numericApproximation: boolean | undefined,
  originalX: Expression | undefined,
  originalStep: Expression | undefined
): Expression | undefined {
  const ce = x.engine;
  if (numericApproximation && originalStep !== undefined) {
    if (
      isExactRealLiteral(originalStep) ||
      isExactConstantExpression(originalStep)
    )
      step = originalStep;
    else step = exactRealValueOf(originalStep) ?? step;
  }
  if (!numericApproximation) {
    x = floatOfInexactConstant(x);
    step = floatOfInexactConstant(step);
  }
  if (!isNumber(step)) {
    if (!isExactConstantExpression(step)) return undefined;
    // An exact constant step: its sign is decided from enclosures.
    const sign = step.sgn;
    const negative = negativeSign(sign) === true;
    if (!negative && positiveSign(sign) !== true) return undefined;
    const k = negative ? step.neg() : step;
    // The quotient can fold to an exact number (`π/π` is `1`), which is
    // rounded exactly (`roundExactReal()`).
    const quotient = ce.function('Divide', [
      numericApproximation ? (originalX ?? x) : x,
      k,
    ]);
    const n = isExactRealLiteral(quotient)
      ? roundExactReal(quotient, mode)
      : roundExactConstant(quotient, mode, numericApproximation);
    if (n !== undefined)
      return numericApproximation
        ? ce.number(n).mul(k).N()
        : ce.number(n).mul(k);
    // A float operand is divided by the float of the step. Without `.N()`,
    // the rounded quotient is an exact integer (`applyRounding()`), and the
    // result is that multiple of the exact step: `Floor(7.5, π)` is `2π`.
    const inexact = isNumber(x) && !x.isExact;
    if (!numericApproximation && !inexact) return undefined;
    const r = round(x.div(k.N()));
    if (r === undefined) return undefined;
    return numericApproximation ? r.mul(k.N()) : r.mul(k);
  }
  if (step.isComplex || step.isFinite !== true) return undefined;
  if (step.isSame(0)) return ce.NaN;
  const k = step.isNegative ? step.neg() : step;
  if (numericApproximation && isExactRealLiteral(k)) {
    const quotient = x.div(k);
    const exactX = isExactRealLiteral(x)
      ? x
      : originalX !== undefined &&
          (isNumber(originalX) || isNearRoundingJump(quotient, mode)) &&
          (originalStep === undefined ||
            readsSameAgain([originalX, originalStep], 0))
        ? exactRealValueOf(originalX)
        : undefined;
    let n =
      exactX === undefined ? undefined : roundExactReal(exactX.div(k), mode);
    // An exact constant expression that is not a number (`π`) is rounded
    // from enclosures of its quotient (`roundExactConstant()`).
    if (n === undefined && exactX === undefined && originalX !== undefined)
      n = roundExactConstant(ce.function('Divide', [originalX, k]), mode, true);
    if (n !== undefined) return ce.number(n).mul(k).N();
    const r = round(quotient);
    return r === undefined ? undefined : r.mul(k);
  }
  const r = round(x.div(k));
  return r === undefined ? undefined : r.mul(k);
}

/**
 * Determines sgn of ln(x).
 *
 * `x` is compared with 1 and 0 with no tolerance (see `exactOrder`): with
 * the engine tolerance, `1 − 10⁻³⁰` was equal to 1, so `ln(1 − 10⁻³⁰)` was
 * non-negative and `|ln(1 − 10⁻³⁰)|` evaluated to the negative
 * `ln(1 − 10⁻³⁰)`. A weak relation (`x ≥ 1`, from an assumption) gives a
 * weak sign.
 */
function lnSign(x: Expression): Sign | undefined {
  const ce = x.engine;
  // The relation of `x` to `y`, from both operand orders: some branches of
  // `cmp` decide only one of them.
  const relation = (y: Expression) => {
    const r = cmp(x, y, 0);
    if (r !== undefined) return r;
    const s = cmp(y, x, 0);
    if (s === '<') return '>';
    if (s === '>') return '<';
    if (s === '<=') return '>=';
    if (s === '>=') return '<=';
    return s;
  };
  const one = relation(ce.One);
  if (one === '>') return 'positive';
  if (one === '=') return 'zero';
  if (one === '>=') return 'non-negative';
  if (one === '<' || one === '<=') {
    const zero = relation(ce.Zero);
    if (one === '<' && zero === '>') return 'negative';
    if (zero === '>' || zero === '>=' || zero === '=') return 'non-positive';
  }
  if (x.isNegative || x.isExtendedReal === false) return 'unsigned';
  return undefined;
}

/**
 * Whether the operand is a FLOAT number literal whose type claims the
 * `rational` tier, or a direct application of `N` whose type claims it
 * (`1/3 - N(5)` applies `Negate` first and is not seen): an integer-valued
 * float such as `2.0` or `-1.0`. Such a
 * literal is typed by its value (`2`), which is an `integer`, so the type
 * alone cannot tell it from the exact `2`. The structural view can: it holds
 * exact reduced terms only for an exact literal.
 *
 * A float result is typed `integer` when its value is an integer and `real`
 * otherwise (`machineNumberTierType`, `boxed-expression/literal-tier.ts`), so
 * a float `0.25` is not in the `rational` tier. A handler that claims
 * `rational` for a quotient of rational operands must claim `real` instead
 * when one of them is such a float: `2^(−2.0)` evaluates to the float `0.25`.
 */
function isInexactRationalLiteral(d: OperandDescriptor): boolean {
  const structure = d.structureOf?.();
  // A numeric evaluation gives a float too: `N(5)` is typed `integer`, and
  // `N(5) / 3` evaluates to the float `1.666…`.
  if (
    structure?.kind === 'application' &&
    (structure.head === 'N' || structure.head === 'NumericApproximation')
  )
    return factsOf(d.type).rational;
  return (
    structure?.kind === 'number' &&
    structure.rational === undefined &&
    factsOf(d.type).rational
  );
}

/**
 * The tier of a result that is a rational number when its operands are
 * exact: `rational`, or `real` when one of the operands is a float literal
 * with an integer value (see `isInexactRationalLiteral()`). A float operand
 * makes a float result, and a float that is not an integer is typed `real`:
 * `6/4.0`, `(1/3)·4.0` and `Mod(5.0, 3/2)` evaluate to the floats `1.5`,
 * `1.333…` and `0.5`.
 */
function rationalTierOf(
  ops: ReadonlyArray<OperandDescriptor>
): 'real' | 'rational' {
  return ops.some(isInexactRationalLiteral) ? 'real' : 'rational';
}

/**
 * The type of a product of two or more factors that are all scalars, or
 * `undefined` when a factor can be something else. The caller has already
 * handled a factor that is a value of a kind (a residue class).
 *
 * The `Multiply` type handler tests each factor for points, lists, tensors,
 * broadcastable types, `any` and `value` types and NaN arms before it reaches
 * its scalar tiers. Each of these tests reads every factor, so a product of
 * plain numbers paid for all of them. This function gives the type that the
 * full handler gives in the two common cases:
 *
 * - One factor is typed `number` (an undeclared symbol `x`), and every
 *   factor is a number: the product is `number`. `number` is the widest
 *   scalar type and includes the infinities and NaN, so no tier of the full
 *   handler is narrower.
 * - Every factor is a finite real number, and none holds a value that is
 *   not finite: the product takes the tier of the full handler, `integer`,
 *   `rational` (or `real` for a float factor, `rationalTierOf()`) or `real`,
 *   with the interval product of the factors' ranges (`√6·x` with
 *   `x: real<1..2>` types `real<2.4..5>`).
 *
 * In every other case (a complex, imaginary or possibly infinite factor, a
 * factor with a NaN arm, a collection, a factor of the empty type `never`)
 * the full handler decides.
 *
 * Both cases give the type of the full handler because a factor of these
 * types fails each test before the scalar tiers of the handler. Such a
 * factor is not typed `any` or `value`, and it is not a point, a list, a
 * tensor or a `broadcastable` value. A type below `real` has no `nan` arm,
 * and `provablyNaNOperand()` and the possibly-infinite test are false for a
 * type below `complex`. The test of `facts.finite` excludes a factor whose
 * held value is not finite. With a factor typed `number`, each branch that
 * the full handler can take gives `number`. The empty type `never` is below
 * every type, so its facts claim every tier, but `provablyNaNOperand()` is
 * true for it and the full handler gives `number`: it is excluded here. A
 * change to the tests of the full handler before its scalar tiers must
 * also change this function.
 */
function scalarProductType(
  ops: ReadonlyArray<OperandDescriptor>
): Type | undefined {
  if (ops.length < 2) return undefined;
  if (ops.some((x) => isEmptyType(x.type))) return undefined;
  if (
    ops.some((x) => x.type === 'number') &&
    ops.every((x) => factsOf(x.type).belowNumber)
  )
    return 'number';
  if (!ops.every((x) => factsOf(x.type).real && x.facts.finite !== false))
    return undefined;
  const tier = ops.every((x) => factsOf(x.type).integer)
    ? 'integer'
    : ops.every((x) => factsOf(x.type).rational)
      ? rationalTierOf(ops)
      : 'real';
  return attachInterval(
    tier,
    foldIntervalsOfTypes(
      ops.map((x) => x.type),
      mulIntervals
    )
  );
}

/**
 * The numeric type of one cell of a collection or tuple type: the element
 * type with every collection rank unwrapped, and the join of the components
 * for a tuple. A scalar type is its own cell.
 */
function numericCellTypeOf(t: Type, seen?: AliasDescent): Type {
  // The alias unfolds under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias reached again through a tuple component (`type
  // alias tc = tuple<tc, number> | integer`) stops there and gives
  // `unknown`, which admits every cell, so no tier is claimed for it.
  // Without the guard the walk overflows the stack.
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return 'unknown';
  const cell = resolveTypeAlias(broadcastCellType(unfolded.type));
  if (typeof cell === 'object' && cell.kind === 'tuple')
    return widenAll(
      cell.elements.map((e) =>
        numericCellTypeOf(e.type, descendIntoConstructor(unfolded.seen))
      )
    );
  return cell;
}

/**
 * Whether a cell of the element-wise sum or product of `ops` is a float
 * whose type claims the `rational` tier, so that the cell must be typed
 * `real` instead (the downgrade `rationalTierOf()` applies to a scalar).
 *
 * A float with an integer value inside a list or tuple LITERAL (`1.0` in
 * `[1.0, 2]`) is typed `integer` in the type of the literal
 * (`numberLiteralTierType`, `boxed-expression/literal-tier.ts`), so the type
 * of the result cells cannot see it: `[1.0, 2] / 3` was typed
 * `vector<rational^2>` and evaluates to `[0.333…, 2/3]`. The structural view
 * of the literal can see it, and each element is read with its own
 * descriptor.
 *
 * Each cell of a shaped operand (each element of a literal, at any depth, or
 * the cell type of an operand that is not a literal) is checked together
 * with the scalar operands and with the cell type of each other shaped
 * operand. The cell is a float in the `rational` tier when the operands of
 * the cell are all rational, not all integers, and one is a float literal.
 * A float cell beside integers only is an integer-valued float, which the
 * `integer` tier admits (`[1.0, 2] · 3` is `[3.0, 6]`).
 */
function hasFloatRationalCell(ops: ReadonlyArray<OperandDescriptor>): boolean {
  const scalars = ops.filter((x) => isSubtype(x.type, 'number'));
  const shaped = ops.filter((x) => !isSubtype(x.type, 'number'));
  const cellIsFloatRational = (
    cell: OperandDescriptor,
    partners: ReadonlyArray<OperandDescriptor>
  ): boolean => {
    const structure = cell.structureOf?.();
    if (structure?.kind === 'list-literal' || structure?.kind === 'tuple')
      return structure.elements.some((e) => cellIsFloatRational(e, partners));
    const operands = [
      isSubtype(cell.type, 'number')
        ? cell
        : describeType(numericCellTypeOf(cell.type)),
      ...partners,
    ];
    if (operands.every((x) => factsOf(x.type).integer)) return false;
    return (
      operands.every((x) => factsOf(x.type).rational) &&
      rationalTierOf(operands) === 'real'
    );
  };
  return shaped.some((x) =>
    cellIsFloatRational(x, [
      ...scalars,
      ...shaped
        .filter((y) => y !== x)
        .map((y) => describeType(numericCellTypeOf(y.type))),
    ])
  );
}

/**
 * The type `t` of an element-wise sum or product of `ops`, with each cell in
 * the `rational` tier typed `real` when a cell of the result is a float (see
 * `hasFloatRationalCell()`). The cells that are not floats are typed `real`
 * too: the type of a list has one element type for all its elements.
 */
function withFloatRationalCellsAsReal(
  ops: ReadonlyArray<OperandDescriptor>,
  t: Type
): Type {
  // The cells are mapped first, and the operands are read only when a cell
  // is in the `rational` tier: reading them walks each element of a literal.
  let changed = false;
  const mapped = mapProductCells(t, (cell) => {
    if (!isSubtype(cell, 'rational') || isSubtype(cell, 'integer')) return cell;
    changed = true;
    return 'real';
  });
  if (mapped === undefined || !changed || !hasFloatRationalCell(ops)) return t;
  return mapped;
}

/**
 * The parity of the numerator of a LITERAL rational exponent `p/q` in
 * lowest terms with an odd denominator `q > 1`, as `{ numeratorEven }`;
 * `undefined` for an integer, a float, a symbol or a compound exponent, and
 * for an even denominator. Such an exponent takes the real root for a real
 * base of either sign (see `negativeBaseIsComplexBranch()`).
 */
function oddDenominatorExponent(
  exp: OperandDescriptor
): { numeratorEven: boolean } | undefined {
  const structure = exp.structureOf?.();
  const exact = structure?.kind === 'number' ? structure.rational : undefined;
  if (exact === undefined) return undefined;
  const [p, q] = exact;
  if (q === 1n || q % 2n === 0n) return undefined;
  return { numeratorEven: p % 2n === 0n };
}

/**
 * Whether `(negative base)^exp` provably takes the principal *complex* branch
 * rather than a real root.
 *
 * Mirrors the branch convention implemented in
 * `boxed-expression/arithmetic-power.ts`: for a negative real base an exponent
 * that is a rational `p/q` in lowest terms with an **odd** denominator takes
 * the real root — `(−8)^(2/3) = 4`, matching `Root(−8, 3) = −2` — while an
 * **even** denominator takes the principal complex value
 * (`(−2)^0.3 = 0.7236… + 0.9960…i`).
 *
 * Returns `true` only when the complex branch is PROVABLE. An exponent whose
 * value cannot be pinned down at all (a symbol, or anything without a finite
 * real value) returns `false`, so the caller keeps its honest `number`
 * hedge rather than over-claiming complex.
 */
function negativeBaseIsComplexBranch(
  exp: OperandDescriptor,
  precision: number
): boolean {
  // Membership must be PROVEN either way: an operand whose type decides
  // neither real-ness nor integrality is no proof of the branch.
  if (!isExtendedRealOperand(exp)) return false;

  // The exponent's exact reduced terms, when it is a number literal holding
  // a rational: the structural view carries them because a literal's
  // handler-visible type does not (`66052794534767279/18014398509481986`
  // types `rational<3.6..3.7>`, whose denominator parity is unrecoverable).
  const structure = exp.structureOf?.();
  const literal = structure?.kind === 'number' ? structure : undefined;
  const exact = literal?.rational;
  // A LITERAL's integrality is settled by those terms: the descriptor fills
  // them for an exact rational only (a float literal has no exact terms, so
  // `2.0` is read here as not an integer, and `realPowerBranchTerms` below
  // rebuilds its terms from the machine value). Everything else (a symbol,
  // a compound) is decided by the type, where an undecided answer hedges.
  const notInteger =
    literal !== undefined
      ? exact === undefined || exact[1] !== 1n
      : typeFact(exp.type, 'integer') === false;
  if (!notInteger) return false;

  // The exponent's exact (reduced) denominator when it has one, otherwise the
  // float reconstruction — `realPowerBranchTerms` is the single source of the
  // branch decision, shared with the numeric path and the compiled constant
  // fold so type, `.N()` and compiled code cannot tell different stories.
  // A literal exponent's value also travels in its handler-visible type
  // (`operandLiteralValue`), which is the channel that carries a float.
  const re = operandLiteralValueOnTypes(exp);
  const terms = realPowerBranchTerms(
    exact === undefined ? undefined : [exact[0], exact[1]],
    re ?? NaN,
    realPowerReconstructionDigits(precision)
  );
  // No trustworthy rational is a PROOF of the complex branch, not an absence of
  // information — but only once the exponent has a definite value. A known
  // real non-integer with a finite value that is not an odd-denominator
  // rational takes the principal complex value, which is exactly what `.N()`
  // returns; reading `undefined` as "unknown" here made the type disagree with
  // the value (`(−2)^0.3333333333` typed `number`, and the compiler
  // lowered it to a real `Math.pow` that yields NaN). An exponent with no
  // finite value — `Ln(2)`, a free symbol — still hedges.
  //
  // A finite real number LITERAL that carries neither exact terms nor a
  // machine value is an irrational algebraic number — a radical such as
  // `√2`, whose type is a rounded range. It is not an odd-denominator
  // rational, so it takes the principal complex value too.
  if (terms === undefined) {
    if (re !== undefined) return Number.isFinite(re);
    return literal !== undefined && exp.facts.finite === true;
  }
  return terms[1] % 2 === 0;
}

/**
 * The component tier of a shaped quotient: the type of `el / den`, where `el`
 * is one component TYPE of a tuple- or collection-shaped `Divide` numerator
 * and `den` is the denominator expression.
 *
 * Mirrors the real-quotient branches of the `Divide` type handler, so a
 * component of a shaped numerator and a standalone scalar of the same tier
 * type their quotients identically. In particular, a real component over a
 * divisor that is not proven non-zero (by its range or by its sign) is
 * `real | infinity | nan`: `(1, 2) / x` with `x = 0` is `(~oo, ~oo)`, and
 * `(0, 1) / x` has a `NaN` coordinate. A real component that is not proven
 * finite gets the same type, because `∞ / 2` is `∞`, except over a finite
 * real divisor proven non-zero, where it is `real | +oo | -oo` (`∞ / 2` is
 * `+∞`, never `~oo` or `NaN`). A `nan` arm of the component is kept in the
 * quotient. A divisor proven non-zero keeps the finite tier of a finite
 * component. The component type is not echoed:
 * `tuple<integer, integer> / 4` has rational components, because
 * `[6, 2] / 4` is `[3/2, 1/2]`. The user decided this rule for scalar
 * quotients on 2026-08-29 (`docs/plans/2026-08-29-interval-division.md`),
 * and on 2026-10-20 for the components of tuples and collections.
 *
 * `floatNumerator` is true when the numerator holds a float literal with an
 * integer value as a component (`hasInexactRationalComponent()`): such a
 * component is typed `integer`, but its quotient is a float, typed `real`
 * (`(2.0, 4.0) / 3` evaluates to `(0.666…, 1.333…)`).
 *
 * `zeroTypedByCaller` is true when `den` describes the cells of a collection
 * divisor and the caller adds the type of the quotient by a zero cell itself
 * (`divisorCellZero()`, `pointByZeroCellType()`): the cells are then read as
 * non-zero here.
 */
function quotientComponentType(
  el: Type,
  den: OperandDescriptor,
  floatNumerator: boolean,
  zeroTypedByCaller = false
): Type {
  // The handler checks the NaN and zero guards before its shape branches only
  // for the NUMERATOR side; re-check the denominator here so the
  // helper's per-component parity with the scalar path does not depend on
  // call order.
  if (provablyNaNOperand(den) || operandLiteralValueOnTypes(den) === 0)
    return 'number';
  // A component that is NaN or a number (`nan | real`): the quotient is NaN
  // when the component is, and otherwise the quotient of the number. So it
  // is typed without its `nan` arm, and the arm is added back, as the
  // `Multiply` handler does for a factor of that type.
  const present = withoutNanArm(el);
  if (present !== undefined) {
    const q = quotientComponentType(
      present,
      den,
      floatNumerator,
      zeroTypedByCaller
    );
    return q === 'number'
      ? q
      : reduceType({ kind: 'union', types: [q, 'nan'] });
  }
  if (operandNonFiniteNumberOnTypes(den)) {
    // The scalar path's symmetric claim: a provably finite real component
    // over a provably non-finite REAL denominator is exactly 0.
    if (factsOf(el).real && isExtendedRealOperand(den)) return 'integer';
    return 'number';
  }
  const integerQuotient = factsOf(den.type).integer && factsOf(el).integer;
  if (
    integerQuotient ||
    (isExtendedRealOperand(den) && factsOf(el).extendedReal)
  ) {
    // A divisor that may be zero gives `~oo` (`1/0`) or `NaN` (`0/0`), and a
    // component that may be infinite gives `±∞` or `NaN`. Over a finite
    // real divisor that is not zero, a component that may be infinite gives
    // a finite real or `±∞` (`∞ / 2` is `+∞`), never `~oo` or `NaN`: the
    // type of `(1/2)·y`, the canonical form of a scalar `y / 2`.
    if (
      factsOf(el).finite !== true &&
      den.facts.finite === true &&
      isExtendedRealOperand(den) &&
      (zeroTypedByCaller || divisorProvablyNonZero(den))
    )
      return EXTENDED_REAL_PRODUCT_TYPE;
    if (
      factsOf(el).finite !== true ||
      (!zeroTypedByCaller && !divisorProvablyNonZero(den))
    )
      return POSSIBLY_ZERO_QUOTIENT_TYPE;
    // A float literal denominator makes each component a float (`p / 4.0`),
    // typed `real` rather than `rational`.
    if (integerQuotient) return floatNumerator ? 'real' : rationalTierOf([den]);
    return 'real';
  }
  // A complex quotient over a divisor that may be zero can be `~oo` or `NaN`.
  if (
    factsOf(den.type).complex &&
    factsOf(el).complex &&
    (zeroTypedByCaller || divisorProvablyNonZero(den))
  )
    return 'complex';
  return 'number';
}

/**
 * Map a shaped `Divide`-numerator TYPE — a tuple, a (possibly dimensioned)
 * list/collection, or a union of shapes — to the quotient's type: the same
 * structure with every numeric component widened through
 * `quotientComponentType`. A scalar (a non-shape union arm such as the
 * `number` in `tuple | number`) widens as a single component; a bare kind
 * string (`'tuple'`, `'list'`) carries no component types to widen and passes
 * through unchanged.
 *
 * A TRANSPARENT alias reference is unfolded first: it IS its definition, so a
 * numerator declared with an alias of a tuple must widen component-wise like
 * the tuple it names instead of falling through to the scalar widening. The
 * alias NAME is not preserved in the result because the components change
 * (`tuple<integer, integer> / 4` is a tuple of rationals, which the alias no
 * longer describes). A NOMINAL reference never reaches here: it is refused by
 * the operand gate upstream.
 *
 * `floatNumerator` and `zeroTypedByCaller` are passed to
 * `quotientComponentType` for each component.
 */
function quotientShapeType(
  t: Type,
  den: OperandDescriptor,
  floatNumerator: boolean,
  zeroTypedByCaller = false,
  seen?: AliasDescent
): Type {
  // The alias unfolds under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias stops when it reaches itself again. Without the
  // guard the walk overflows the stack. What the occurrence gives depends on
  // how it was reached:
  // - as a bare arm of its own union, with no constructor entered since the
  //   alias was last unfolded (`type alias cyc = cyc | tuple<number,
  //   number>`), it adds no value of its own: it is returned unchanged, and
  //   the other arms, which are rewritten, hold every quotient;
  // - through a constructor (the inner `pts` of `type alias pts =
  //   tuple<integer, integer> | list<pts>`), it stands for deeper values,
  //   whose quotients this walk has not computed. Unchanged, it would claim
  //   their old leaves (integers, where `[[(1, 1)]] / 2` has rational
  //   coordinates), so it gives `unknown`, which admits every quotient.
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined)
    return isBareCutOnDescent(t, seen) ? t : 'unknown';
  t = unfolded.type;
  seen = unfolded.seen;
  if (typeof t === 'string') {
    if (
      t === 'tuple' ||
      t === 'list' ||
      t === 'collection' ||
      t === 'indexed_collection'
    )
      return t;
    return quotientComponentType(t, den, floatNumerator, zeroTypedByCaller);
  }
  if (t.kind === 'union') {
    const types = t.types.map((a) =>
      quotientShapeType(a, den, floatNumerator, zeroTypedByCaller, seen)
    );
    // The number arms are reduced: different arms can have the same quotient
    // type (each arm of `nan | real | signed_infinity` over a divisor that may
    // be infinite gives `number`), and a union that repeats it is not read as
    // a scalar cell. The arms that are shapes are kept as declared.
    const isNumber = (a: Type) => a !== 'unknown' && isSubtype(a, 'number');
    const numbers = types.filter(isNumber);
    if (numbers.length < 2) return { kind: 'union', types };
    const reduced = reduceType({ kind: 'union', types: numbers });
    if (numbers.length === types.length) return reduced;
    return {
      kind: 'union',
      types: [...types.filter((a) => !isNumber(a)), reduced],
    };
  }
  if (t.kind === 'tuple')
    return {
      kind: 'tuple',
      elements: t.elements.map((e) => ({
        ...e,
        type: quotientComponentType(
          e.type,
          den,
          floatNumerator,
          zeroTypedByCaller
        ),
      })),
    };
  if (
    t.kind === 'list' ||
    t.kind === 'collection' ||
    t.kind === 'indexed_collection'
  )
    // Recurse (not `quotientComponentType`): a matrix is a list of lists, and
    // its inner rows must widen structurally too. Dimensions are preserved by
    // the spread.
    return {
      ...t,
      elements: quotientShapeType(
        t.elements,
        den,
        floatNumerator,
        zeroTypedByCaller,
        descendIntoConstructor(seen)
      ),
    };
  return quotientComponentType(t, den, floatNumerator, zeroTypedByCaller);
}

/**
 * Whether `d` is a float literal with an integer value (`2.0`, see
 * `isInexactRationalLiteral()`), or a tuple or list literal that holds such
 * a float as a component, at any depth. The type of such a numerator
 * (`tuple<integer, integer>` for `(2.0, 4.0)`) cannot tell it from an exact
 * one; its structural view can.
 *
 * A numerator that is not a literal (a symbol, a compound) is read by its
 * type only, as a scalar numerator is by `rationalTierOf()`: `p / 3` claims
 * `rational` components for `p: tuple<integer, integer>`.
 */
function hasInexactRationalComponent(d: OperandDescriptor): boolean {
  if (isInexactRationalLiteral(d)) return true;
  const structure = d.structureOf?.();
  if (structure?.kind === 'tuple' || structure?.kind === 'list-literal')
    return structure.elements.some(hasInexactRationalComponent);
  return false;
}

/**
 * The ELEMENT type of a list/indexed-collection/collection-kind type, or
 * `undefined` when the type carries none — a bare kind name (`'list'`), a
 * tuple, a set, or a scalar. Used by the `Multiply` type handler to tell a
 * collection of scalars (which scales a paired point list element-wise) from
 * one whose elements are themselves shaped. An index span (`range`) is a list
 * of integers.
 */
function collectionElementTypeOf(t: Type): Type | undefined {
  if (t === 'range') return 'integer';
  if (typeof t === 'string') return undefined;
  // A list is read by `collectionElementType`: the elements of a plain
  // `list<E>` are `E`, the elements of a matrix are its rows, and the
  // elements of a tensor of unknown rank (`tensor<U>`) are a cell or a
  // tensor, `U | tensor<U>`. Reading the cells `U` of such a tensor as its
  // elements would claim scalars for an operand that may be a matrix.
  if (t.kind === 'list') return collectionElementType(t);
  if (t.kind === 'indexed_collection' || t.kind === 'collection')
    return t.elements;
  return undefined;
}

/**
 * True when `den` can stand as the divisor of a SHAPE-PRESERVING quotient —
 * one whose numerator's tuple structure survives because every division it
 * performs is `tuple / scalar`.
 *
 * Rejected, in each case because the divisor can present a TUPLE where a
 * scalar is required and a point has no reciprocal (`canonicalDivide` answers
 * `no-division-by-point`):
 * - a tuple itself;
 * - a `broadcastable<tuple<…>>`, whose runtime value MAY be that tuple;
 * - a collection of tuples, which pairs elementwise into `tuple / tuple`
 *   (`[(3,4),(6,8)] / [(1,2),(2,2)]` evaluates to a list of
 *   `no-division-by-point` errors).
 *
 * A MATRIX divisor is rejected unless `admitMatrix` is true. A matrix
 * divides a point cell by cell, so the quotient is a matrix of points, not a
 * point: only `pointOverCollectionQuotientType` gives that type, and the
 * caller admits a matrix only for a numerator that it can type. A list of
 * points divided by a matrix pairs each point with a row of the matrix and
 * gives a matrix of points too, which the shape-preserving claim (a list of
 * points) does not describe.
 *
 * Admitted: a scalar, and a collection of scalars — dimensionless
 * (`list<number>`) or `vector<n>`, which a literal list such as `[5, 10]`
 * types as — since each divides one point by one scalar.
 */
function divisorKeepsNumeratorShape(
  den: OperandDescriptor,
  admitMatrix = false
): boolean {
  const dt = den.type;
  if (typeCouldBeNumericTuple(dt)) return false;
  if (typeCouldBeNumericTupleCollection(dt)) return false;
  if (
    typeof dt !== 'string' &&
    dt.kind === 'broadcastable' &&
    typeCouldBeNumericTuple(dt.elements)
  )
    return false;
  return admitMatrix || !factsOf(dt).matrix;
}

/**
 * The type of a POINT divided by a divisor that is, or may be, a collection
 * of numbers: `(1, 2) / [1, 2]` is the list of points `[(1, 2), (1/2, 1)]`,
 * one point divided by each element, as the product `(1, 2) · [1, 1/2]` is.
 * A divisor that may be a number or a list (`u: number | list<number>`) is
 * typed arm by arm, and the result is the union of the arm results: a point
 * for the number arm, a list of points for the list arm.
 *
 * `num` must be a tuple type, of a known or an unknown arity (the bare
 * `tuple`). A point-or-point-list numerator is
 * left to the broadcast lift, which types the arms of such a union itself
 * (see the `Multiply` type handler for the same rule). A matrix arm with
 * known dimensions gives a matrix of points of these dimensions:
 * `(1, 2) / [[1, 2], [3, 4]]` is
 * `[[(1, 2), (1/2, 1)], [(1/3, 2/3), (1/4, 1/2)]]`, one point divided by
 * each cell, as the product `(1, 2) · [[1, 2], [3, 4]]` is the matrix of the
 * scaled points. A matrix arm with no known dimensions, and a divisor with no
 * collection arm, have no such type: the function returns `undefined` for
 * them.
 */
function pointOverCollectionQuotientType(
  num: OperandDescriptor,
  den: OperandDescriptor
): Type | undefined {
  const point = resolveTypeAlias(num.type);
  if (
    point !== 'tuple' &&
    (typeof point !== 'object' || point.kind !== 'tuple')
  )
    return undefined;
  const d = resolveTypeAlias(den.type);
  const arms = typeof d === 'object' && d.kind === 'union' ? d.types : [d];
  const inUnion = arms.length > 1;
  const floatNumerator = hasInexactRationalComponent(num);
  let sawCollection = false;
  const results: Type[] = [];
  for (const arm of arms) {
    // A matrix arm is read only through its dimensions: the element type of
    // a matrix with no dimensions is a row, not a number.
    const isMatrix = factsOf(arm).matrix;
    const elt = isMatrix
      ? numericTensorElementType(arm)
      : (dimensionlessIndexedElementType(arm, undefined, inUnion) ??
        numericTensorElementType(arm));
    if (isMatrix && elt === undefined) return undefined;
    if (elt === undefined) {
      // A scalar arm divides the point component-wise. The arm keeps the
      // structural view of the divisor, as the arms of a `Multiply` factor
      // do.
      results.push(
        quotientShapeType(
          point,
          {
            ...describeType(arm, den.facts.closed),
            structureOf: den.structureOf,
          },
          floatNumerator
        )
      );
      continue;
    }
    sawCollection = true;
    // An element type that is not known to be a number (a bare `list`)
    // still divides by SOME number, so it is read as `number`.
    let cell = quotientShapeType(
      point,
      describeType(factsOf(elt).belowNumber ? elt : 'number'),
      floatNumerator,
      true
    );
    // A cell of the divisor that can be zero gives the quotient of the point
    // by zero, as the scalar rule does (`pointByZeroCellType`).
    const zero = divisorCellZero(den, elt, inUnion);
    if (zero !== 'none')
      cell = reduceType({
        kind: 'union',
        types: [cell, pointByZeroCellType(num, point, zero)],
      });
    const r = resolveTypeAlias(arm);
    let dims =
      typeof r === 'object' && r.kind === 'list' ? r.dimensions : undefined;
    // A list of rank 1 of points of two tuple types (`(1, 2)` and `(~oo,
    // ~oo)`) is typed without dimensions, as the literal of its value is
    // (`shapedListTypeD`, `library/collections.ts`). A divisor with a cell
    // that may be zero can give such a list even when the cell types reduce
    // to one tuple type: `(1, 2) / v` with `v = [0, 1]` is
    // `[(NaN, ~oo), (0, 1)]`, typed with no length.
    if (
      dims?.length === 1 &&
      ((typeof cell === 'object' && cell.kind === 'union') || zero !== 'none')
    )
      dims = undefined;
    // A list of points carries the divisor's dimensions only when a point
    // cell may carry one (`shapedOrPlainListType`); otherwise it is spelled
    // as nested plain lists of points, one level per dimension.
    results.push(
      dims !== undefined
        ? shapedOrPlainListType(cell, dims)
        : broadcastResultType(cell)
    );
  }
  if (!sawCollection) return undefined;
  return reduceType({ kind: 'union', types: results });
}

/**
 * Whether a cell of the collection divisor `den` can be zero. `elt` is the
 * element type of the collection arm that is divided by, and `inUnion` tells
 * that this arm is one arm of a union.
 *
 * - `'none'`: every cell is provably not zero (`[1, 2]`, `Range(1, 3)`,
 *   `list<integer<1..>>`).
 * - `'literal'`: a cell of a literal divisor is the number `0`, and every
 *   other cell is provably not zero (`[1, 0]`).
 * - `'maybe'`: a cell may be zero (a cell typed `integer`, a divisor typed
 *   `list<integer>`).
 */
function divisorCellZero(
  den: OperandDescriptor,
  elt: Type,
  inUnion: boolean
): 'none' | 'literal' | 'maybe' {
  let structure = inUnion ? undefined : den.structureOf?.();
  // A `Matrix` wrapper (the parse of `\begin{pmatrix}…\end{pmatrix}`) holds
  // the literal as its first operand.
  if (structure?.kind === 'application' && structure.head === 'Matrix')
    structure = structure.children[0]?.structureOf?.();
  if (structure?.kind === 'list-literal') {
    let result: 'none' | 'literal' = 'none';
    const walk = (cells: ReadonlyArray<OperandDescriptor>): boolean => {
      for (const c of cells) {
        const sub = c.structureOf?.();
        if (sub?.kind === 'list-literal') {
          if (walk(sub.elements)) return true;
        } else if (operandLiteralValueOnTypes(c) === 0) result = 'literal';
        else if (!provablyNonZeroSign(c)) return true;
      }
      return false;
    };
    return walk(structure.elements) ? 'maybe' : result;
  }
  // The elements of `Range(a, b, step)` are between `a` and `b`, so none is
  // zero when the two bounds have the same sign: `Range(1, 3)` is
  // `[1, 2, 3]`. `Range(n)` is `[1, …, n]`, whose elements are positive.
  if (structure?.kind === 'application' && structure.head === 'Range') {
    const bounds = structure.children.slice(0, 2);
    if (bounds.length === 1) return 'none';
    const signs = bounds.map((b) => operandSgnOnTypes(b));
    if (
      signs.every((x) => x === 'positive') ||
      signs.every((x) => x === 'negative')
    )
      return 'none';
    return 'maybe';
  }
  const iv = intervalOfType(elt);
  return iv !== undefined && intervalExcludesZero(iv) ? 'none' : 'maybe';
}

/**
 * The type of the point `num` (of type `point`) divided by a cell that is
 * zero (`zero` is `'literal'`) or may be zero (`'maybe'`), by the rule of a
 * scalar quotient. A component divided by zero is `~oo` (type `infinity`),
 * and `0/0` is `NaN` (type `nan`): `(1, 2) / 0` is
 * `(~oo, ~oo)`, and `(0, 1) / 0` is `(NaN, ~oo)`. A component
 * divided by a cell that may be zero is a real, `~oo` or `NaN`, as `1 / n`
 * for `n: integer` is.
 */
function pointByZeroCellType(
  num: OperandDescriptor,
  point: Type,
  zero: 'literal' | 'maybe'
): Type {
  if (typeof point !== 'object' || point.kind !== 'tuple') return point;
  const structure = num.structureOf?.();
  const components =
    structure?.kind === 'tuple' && structure.arity === point.elements.length
      ? structure.elements
      : undefined;
  return {
    kind: 'tuple',
    elements: point.elements.map((e, i) => {
      if (zero === 'maybe')
        return {
          ...e,
          type: factsOf(e.type).real ? POSSIBLY_ZERO_QUOTIENT_TYPE : 'number',
        };
      const c = components?.[i];
      const nonZero =
        c !== undefined
          ? provablyNonZeroSign(c)
          : (() => {
              const iv = intervalOfType(e.type);
              return iv !== undefined && intervalExcludesZero(iv);
            })();
      const isZero = c !== undefined && operandLiteralValueOnTypes(c) === 0;
      return {
        ...e,
        type: nonZero
          ? 'infinity'
          : isZero
            ? 'nan'
            : reduceType({ kind: 'union', types: ['infinity', 'nan'] }),
      };
    }),
  };
}

/**
 * The type of a LIST OF POINTS divided by a matrix of numbers with known
 * dimensions. The broadcast pairs the i-th point with the i-th row of the
 * matrix and divides the point by each cell of the row, so the quotient is a
 * matrix of points with the dimensions of the matrix:
 * `[(1, 2), (3, 4)] / [[1, 2], [3, 4]]` is
 * `[[(1, 2), (1/2, 1)], [(1, 4/3), (3/4, 1)]]`. The product
 * `[(1, 2), (3, 4)] · [[1, 2], [3, 4]]` pairs them the same way.
 *
 * `undefined` for every other pair of operand types, including a numerator
 * that may be a list of points or something else (a union).
 */
function pointListOverMatrixQuotientType(
  num: OperandDescriptor,
  den: OperandDescriptor
): Type | undefined {
  const list = resolveTypeAlias(num.type);
  if (typeof list !== 'object' || list.kind !== 'list') return undefined;
  const point = resolveTypeAlias(list.elements);
  if (
    point !== 'tuple' &&
    (typeof point !== 'object' || point.kind !== 'tuple')
  )
    return undefined;
  const matrix = resolveTypeAlias(den.type);
  // A tensor of unknown rank (`dimensions` is `null`) is not known to be a
  // matrix, and is not read here.
  if (
    typeof matrix !== 'object' ||
    matrix.kind !== 'list' ||
    !matrix.dimensions ||
    !factsOf(matrix).matrix
  )
    return undefined;
  const cell = numericTensorElementType(matrix);
  if (cell === undefined) return undefined;
  let quotient = quotientShapeType(
    point,
    describeType(cell),
    hasInexactRationalComponent(num),
    true
  );
  // A cell of the matrix that can be zero gives the quotient of a point by
  // zero (`pointByZeroCellType`).
  const zero = divisorCellZero(den, cell, false);
  if (zero !== 'none')
    quotient = reduceType({
      kind: 'union',
      types: [quotient, pointByZeroCellType(num, point, zero)],
    });
  // The matrix of points carries the matrix's dimensions only when a point
  // cell may carry one; otherwise it is a list of lists of points
  // (`shapedOrPlainListType`).
  return shapedOrPlainListType(quotient, matrix.dimensions);
}

/**
 * True when an evaluated `Add`/`Multiply` operand is a collection that is NOT
 * a tuple: a list, a set, a range, or a symbol declared with such a type and
 * not yet valued. Such an operand makes the application a broadcast over its
 * cells, which the collection kernels (`addTensors`, `mulTensors`, the
 * packing demotion) own; the whole-point absence arm in the `Add` and
 * `Multiply` handlers stands aside for it. A tuple is atomic under both
 * operators, and it is not a collection. Read as the type, not only as the
 * `isCollection` capability, for the reason `hasAbsentScalarOperand` gives.
 */
function isCollectionOperand(x: Expression): boolean {
  return x.isCollection || x.type.matches('collection<any>');
}

/**
 * The arms of the union `t`, read flat: an arm that is a union, or a
 * transparent alias of one, contributes its own arms, recursively; any other
 * arm, an alias of a non-union type included, is kept as it is written. An
 * arm met twice (the same object) is kept once.
 *
 * The aliases unfold under the descent guard (`unfoldAliasOnDescent`). The
 * walk crosses only union arms and alias references, never a constructor, so
 * an alias it cuts reaches itself as a bare arm of its own union (`type
 * alias nn = list<integer> | (nn | integer)`): it adds no value of its own,
 * and it is left out.
 */
function flatUnionArms(t: Type, seen?: AliasDescent, out: Type[] = []): Type[] {
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return out;
  const r = unfolded.type;
  if (typeof r === 'object' && r.kind === 'union') {
    for (const arm of r.types) flatUnionArms(arm, unfolded.seen, out);
    return out;
  }
  if (!out.includes(t)) out.push(t);
  return out;
}

/**
 * The tuple shape a point operand contributes to one CELL of a broadcast:
 * the type itself for a tuple, and for a union the join of every tuple it
 * may hold — its tuple arms, and the tuple shape inside each dimensionless
 * collection arm (`tuple<integer, integer> | list<tuple<real, real>>` gives
 * `tuple<real, real>`; the mixed arm `indexed_collection<number | tuple<…>>`
 * contributes its element's tuple). A collection arm's own list rank is
 * left out on purpose: the broadcast re-adds it. The caller has established
 * `typeCouldBeNumericTuple`, so at least one tuple arm exists.
 */
function numericTupleArms(t0: Type, seen?: AliasDescent): Type {
  // The alias unfolds under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias (`type alias cyc = cyc | tuple<number, number>`)
  // stops when it reaches itself again. That occurrence gives `never`, the
  // neutral member of the join below: its tuples are those of the other
  // arms. Without the guard the walk overflows the stack.
  const unfolded = unfoldAliasOnDescent(t0, seen);
  if (unfolded === undefined) return 'never';
  const t = unfolded.type;
  if (typeof t === 'string' || t.kind !== 'union') return t as Type;
  const arms: Type[] = [];
  for (const arm of t.types) {
    if (typeCouldBeNumericTuple(arm, unfolded.seen)) {
      arms.push(numericTupleArms(arm, unfolded.seen));
      continue;
    }
    const element = dimensionlessIndexedElementType(arm);
    if (
      element !== undefined &&
      typeCouldBeNumericTuple(element, unfolded.seen)
    )
      arms.push(numericTupleArms(element, unfolded.seen));
  }
  return widen(...arms);
}

/**
 * The type of a numeric tuple scaled by scalar factors: each NUMERIC component
 * widened by the factors' types (`tuple<integer, integer>`
 * times a `number` is `tuple<number, number>`), arity preserved. A component
 * that is not provably numeric — an `unknown` component such as
 * `(S(x,y,0), S(x,y,1))` with `S: (…) -> unknown` — is left as written: the
 * tuple must stay a tuple (its scalar product is still a point, Tycho item
 * 30), and widening `unknown` would only dissolve it into `any`.
 */
function scaleTupleComponents(
  t: Readonly<Type>,
  scalarTypes: ReadonlyArray<Type>,
  seen?: AliasDescent
): Type {
  // A transparent alias of a tuple is scaled like the tuple it names, and
  // the result is that tuple, not the alias name: `0.5 · p` for `p: ipt` (an
  // alias of `tuple<integer, integer>`) has real components, which `ipt` no
  // longer describes (the alias policy of the broadcast lift).
  // The alias unfolds under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias stops when it reaches itself again. Without the
  // guard the walk overflows the stack. What the occurrence gives depends on
  // how it was reached:
  // - as a bare arm of its own union, with no constructor entered since the
  //   alias was last unfolded (`type alias cyc = cyc | tuple<number,
  //   number>`), it adds no value of its own: it is returned unchanged, and
  //   the other arms, which are scaled, hold every scaled value;
  // - through a constructor (the inner `pts` of `type alias pts =
  //   tuple<integer, integer> | list<pts>`), it stands for deeper values,
  //   which this walk has not scaled. Unchanged, it would claim their old
  //   components, so it gives `unknown`, which admits every scaled value.
  // With no factor, nothing is scaled, and the occurrence is unchanged in
  // both cases.
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined)
    return scalarTypes.length === 0 || isBareCutOnDescent(t, seen)
      ? (t as Type)
      : 'unknown';
  t = unfolded.type;
  seen = unfolded.seen;
  if (scalarTypes.length === 0) return t as Type;
  // A plain numeric arm inside a scaled union (a symbol declared
  // `number | tuple<…>`, or the `number` element of the mixed
  // `indexed_collection<number | tuple<…>>` arm) is a number the factors
  // multiply, so it widens like a tuple component does; anything else that
  // is not a tuple, a union or a collection (`unknown`, a string, the bare
  // `tuple`) is left as written. A product is not closed over `imaginary`
  // (`i · i = -1`), so each imaginary member of a join is `complex`.
  if (typeof t === 'string')
    return factsOf(t).belowNumber
      ? closeImaginaryUnderArithmetic(
          widen(t, ...scalarTypes.map((x) => stripNumericRanges(x))) as Type
        )
      : (t as Type);
  // A point-or-point-list union (`tuple<…> | list<tuple<…>>`) scales arm by
  // arm: the tuple arm as a tuple, a list or indexed-collection arm of
  // tuples as that collection of the scaled tuple. Any other arm — a plain
  // number, a collection of numbers — is left as written.
  if (t.kind === 'union')
    return {
      kind: 'union',
      types: t.types.map((arm) => scaleTupleComponents(arm, scalarTypes, seen)),
    };
  // A collection arm scales its element, whatever shape it has: a tuple
  // element as a tuple, a union element (the mixed
  // `indexed_collection<number | tuple<…>>` arm) arm by arm.
  if (t.kind === 'list' || t.kind === 'indexed_collection')
    return {
      ...t,
      elements: scaleTupleComponents(
        t.elements,
        scalarTypes,
        descendIntoConstructor(seen)
      ),
    };
  // A numeric arm that is not a primitive name (a ranged number) widens
  // like a component, and a product is not closed over `imaginary`.
  if (t.kind !== 'tuple')
    return factsOf(t).belowNumber
      ? closeImaginaryUnderArithmetic(
          widen(
            stripNumericRanges(t),
            ...scalarTypes.map((x) => stripNumericRanges(x))
          ) as Type
        )
      : (t as Type);
  // Range decorations are stripped on BOTH sides of the join: a scaled
  // component does not lie in the union of the component's and the
  // factors' ranges (see `stripNumericRanges`). A product is not closed over
  // `imaginary` (`i · i = -1`), so each imaginary member of the join of a
  // component is `complex`.
  const factors = scalarTypes.map((x) => stripNumericRanges(x));
  return {
    kind: 'tuple',
    elements: t.elements.map((e) =>
      factsOf(e.type).belowNumber
        ? {
            ...e,
            type: closeImaginaryUnderArithmetic(
              widen(stripNumericRanges(e.type), ...factors) as Type
            ),
          }
        : e
    ),
  };
}

/**
 * The type `t` without its `nan` arm, when `t` is a union of `nan` with
 * numeric types (`nan | real`); `undefined` for any other type.
 */
function withoutNanArm(t0: Type): Type | undefined {
  const t = resolveTypeAlias(t0);
  if (typeof t !== 'object' || t.kind !== 'union' || !t.types.includes('nan'))
    return undefined;
  const rest = t.types.filter((x) => x !== 'nan');
  if (rest.length === 0 || !rest.every((x) => isSubtype(x, 'number')))
    return undefined;
  return rest.length === 1 ? rest[0] : { kind: 'union', types: rest };
}

/**
 * Is this operand PROVABLY the NaN marker? The descriptor twin of
 * `Expression.isNaN === true`.
 *
 * A function APPLICATION answers `false` unconditionally, which is what
 * `isNaN` answers for one: a compound's NaN-ness is settled by evaluating
 * it, and its result type is deliberately optimistic — a head that is
 * finite at a generic point claims a finite result even where some operand
 * makes it NaN. Reading a `nan` RESULT type as a proof here would make a
 * quotient or a power decline where the expression shape claimed a type,
 * which is a behavior change and not this conversion's to make.
 *
 * For a literal, a symbol and a type-only descriptor, the type decides it
 * outright when it is the `nan` singleton and refutes it when it is below
 * `infinity` (the infinite-magnitude values, `~oo` included) — those two
 * types are disjoint. What is left is an operand whose non-finiteness comes
 * from a held VALUE behind a wider declaration (`w: number := NaN`): the
 * descriptor records that as `finite === false` with an `unsigned` sign,
 * which is also what a held `~oo` records, so the two are indistinguishable
 * here and a held `~oo` is read as possibly-NaN. Every caller uses this to
 * widen or to decline, so the conflation costs precision, never soundness.
 */
function provablyNaNOperand(d: OperandDescriptor): boolean {
  // Fast path: an operand whose type is below `complex` is a finite number,
  // so it is not NaN — and this answers for nearly every operand of an
  // arithmetic derivation with one subtype test, before the structure view
  // below is built. The empty type is excluded: it is below every type, and
  // the general path answers `true` for it.
  const t = d.type;
  const f = factsOf(t);
  if (!isEmptyType(t) && f.complex) return false;
  const kind = d.structureOf?.()?.kind;
  if (
    kind === 'application' ||
    kind === 'tuple' ||
    kind === 'list-literal' ||
    kind === 'function-literal'
  )
    return false;
  if (f.nan) return true;
  if (f.infinity) return false;
  return d.facts.finite === false && d.facts.sgn === 'unsigned';
}

/**
 * Is this operand on the EXTENDED real line — the finite reals together
 * with `+∞` and `−∞`? The descriptor twin of
 * `Expression.isExtendedReal === true`.
 */
function isExtendedRealOperand(d: OperandDescriptor): boolean {
  // `real` first: it is a primitive, so the test is a lattice lookup, and
  // it answers for nearly every operand; the union `real | +oo | -oo` is
  // consulted only for a type that is not below `real`.
  return factsOf(d.type).extendedReal;
}

/**
 * Replace each numeric cell of a product type by `cellOf(cell)`: the
 * elements of a `list` or `indexed_collection` (recursively, for a nested
 * list), the components of a `tuple`, and each member of a union of such
 * types. `undefined` when a cell is not numeric or `cellOf` declines.
 */
function mapProductCells(
  t0: Type,
  cellOf: (cell: Type) => Type | undefined,
  seen?: AliasDescent
): Type | undefined {
  // The alias unfolds under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias (`type alias cyc = cyc | tuple<number, number>`)
  // stops when it reaches itself again, and that occurrence gives
  // `undefined`, the answer for a cell that is not known to be numeric, so
  // the caller declines. Without the guard the walk overflows the stack.
  const unfolded = unfoldAliasOnDescent(t0, seen);
  if (unfolded === undefined) return undefined;
  const t = unfolded.type;
  seen = unfolded.seen;
  if (isSubtype(t, 'number')) return cellOf(t);
  if (typeof t !== 'object') return undefined;
  if (t.kind === 'list' || t.kind === 'indexed_collection') {
    const elements = mapProductCells(t.elements, cellOf, seen);
    return elements === undefined ? undefined : { ...t, elements };
  }
  if (t.kind === 'tuple') {
    const elements = t.elements.map((e) => {
      const type = mapProductCells(e.type, cellOf, seen);
      return type === undefined ? undefined : { ...e, type };
    });
    return elements.some((e) => e === undefined)
      ? undefined
      : { ...t, elements: elements as typeof t.elements };
  }
  if (t.kind === 'union') {
    const types = t.types.map((x) => mapProductCells(x, cellOf, seen));
    return types.some((x) => x === undefined)
      ? undefined
      : reduceType({ kind: 'union', types: types as Type[] });
  }
  return undefined;
}

/**
 * Can `base^exp` be the pole `0^−k = ~oo`? True when the base may be 0 (its
 * sign does not prove it non-zero and its interval, when known, contains 0)
 * and the exponent may be negative.
 */
function powerMayBePole(
  base: OperandDescriptor,
  expSgn: ReturnType<typeof operandSgnOnTypes>
): boolean {
  if (nonNegativeSign(expSgn) === true) return false;
  if (provablyNonZeroSign(base)) return false;
  const range = intervalOfType(base.type);
  return range === undefined || (range.lo <= 0 && range.hi >= 0);
}

/**
 * The type of `base^exp` when both are on the extended real line and at
 * least one of them is not provably finite (`y: real | signed_infinity`,
 * `Ln(0)`). A power of extended reals whose base is non-negative, or whose
 * exponent is an integer, is an extended real, zero, or NaN, never a complex
 * value, so it is typed without `number` (user decision 2026-09-25: a host
 * reads `number` as possibly complex). The finite part of the type is the
 * type of the same power with each operand restricted to its finite values,
 * typed by this handler. Then:
 * - `+oo` is added (`∞²`, `2^∞`);
 * - `-oo` is added unless the base is non-negative or the exponent is even
 *   (`(−∞)³ = −∞`);
 * - `0` is added when the exponent may be infinite (`2^−∞ = 0`), or when the
 *   base may be infinite and the exponent may be negative (`∞^−1 = 0`);
 * - `infinity` is added when the base may be 0 and the exponent may be
 *   negative: `0^−1` and `0^−∞` are the complex infinity `~oo`;
 * - `nan` is added when the exponent may be infinite and the base may be 1
 *   (`1^∞`), or when the base may be infinite and the exponent may be zero
 *   (`∞^0`).
 * `undefined` (the caller's own claim applies) when an operand is not an
 * extended real, when both are finite, or when the power may be complex: a
 * possibly negative base with an exponent that may be infinite, or with a
 * non-integer exponent when the base may be infinite (`(−∞)^½ = ~oo`).
 */
function extendedPowerType(
  base: OperandDescriptor,
  exp: OperandDescriptor,
  baseSgn: ReturnType<typeof operandSgnOnTypes>,
  expSgn: ReturnType<typeof operandSgnOnTypes>,
  context: { derive: (h: string, a: OperandDescriptor[]) => Type | undefined }
): Type | undefined {
  // An operand with a `nan` arm (`real | signed_infinity | nan`): the power
  // is NaN when that operand is NaN, and otherwise the power of the present
  // values, so it is typed without the arm, which is added back.
  const baseNaN = withoutNanArm(base.type);
  const expNaN = withoutNanArm(exp.type);
  if (baseNaN !== undefined || expNaN !== undefined) {
    const b = baseNaN === undefined ? base : describeType(baseNaN);
    const e = expNaN === undefined ? exp : describeType(expNaN);
    if (!isExtendedRealOperand(b) || !isExtendedRealOperand(e))
      return undefined;
    const t = extendedPowerType(
      b,
      e,
      operandSgnOnTypes(b),
      operandSgnOnTypes(e),
      context
    );
    // Both present operands finite (`n²` with `n: nan | real`): the power of
    // the present values, as the rest of this handler types it.
    const present = t ?? context.derive('Power', [b, e]);
    return present === undefined ||
      present === 'number' ||
      !isSubtype(present, 'number')
      ? undefined
      : reduceType({ kind: 'union', types: [present, 'nan'] });
  }
  if (!isExtendedRealOperand(base) || !isExtendedRealOperand(exp))
    return undefined;
  const baseInf = !isSubtype(base.type, 'real');
  const expInf = !isSubtype(exp.type, 'real');
  if (!baseInf && !expInf) return undefined;
  const nonNegativeBase = nonNegativeSign(baseSgn) === true;
  const finiteBase = finiteExtendedPart(base.type);
  const finiteExp = finiteExtendedPart(exp.type);
  const integerExp = finiteExp !== undefined && factsOf(finiteExp).integer;
  if (expInf && !nonNegativeBase) return undefined;
  if (baseInf && !integerExp && !nonNegativeBase) return undefined;
  const types: Type[] = [{ kind: 'value', value: Infinity }];
  let finite: Type | undefined;
  if (finiteBase !== undefined && finiteExp !== undefined) {
    finite = context.derive('Power', [
      baseInf ? describeType(finiteBase) : base,
      expInf ? describeType(finiteExp) : exp,
    ]);
    if (finite === undefined || !isSubtype(finite, 'number')) return undefined;
  }
  if (!nonNegativeBase && operandParityIsEven(exp) !== true)
    types.push({ kind: 'value', value: -Infinity });
  // The zero arm. A value type `0` would be widened to `integer` by the
  // result boxing, which drops the sign of a non-negative finite part, so
  // `e^y` would lose `real<0..>`: a non-negative finite part is widened to
  // `real<0..>` instead.
  const zero: Type = { kind: 'value', value: 0 };
  if (
    (expInf || (baseInf && positiveSign(expSgn) !== true)) &&
    (finite === undefined || !isSubtype(zero, finite))
  ) {
    if (finite !== undefined && isSubtype(finite, nonNegativeRangeType('real')))
      finite = nonNegativeRangeType('real');
    else types.push(zero);
  }
  if (finite !== undefined) types.push(finite);
  // `0^−1` and `0^−∞` are the complex infinity `~oo`, which only `infinity`
  // admits: a base that may be 0 with an exponent that may be negative.
  if (powerMayBePole(base, expSgn)) types.push('infinity');
  // `1^∞` is NaN: the base may be 1 unless its interval excludes 1.
  const bIv = baseInf ? undefined : intervalOfType(base.type);
  const baseMayBeOne = bIv === undefined || (bIv.lo <= 1 && bIv.hi >= 1);
  if ((expInf && baseMayBeOne) || (baseInf && !provablyNonZeroSign(exp)))
    types.push('nan');
  return reduceType({ kind: 'union', types });
}

/** Is this operand's sign a proof that it is not zero? */
function provablyNonZeroSign(d: OperandDescriptor): boolean {
  const s = operandSgnOnTypes(d);
  return s === 'positive' || s === 'negative' || s === 'not-zero';
}

/**
 * Is this divisor proven not to be zero? It is when its type cannot hold `0`
 * (`imaginary`, `complex & !0` from an assumption `c ≠ 0`, `integer<1..>`),
 * when it is a complex number literal other than `0`, when its range excludes
 * `0`, or when its sign proves it.
 */
function divisorProvablyNonZero(d: OperandDescriptor): boolean {
  if (!couldMatch(d.type, ZERO_VALUE_TYPE)) return true;
  // The type of a complex literal is `complex` or `imaginary`, with no value,
  // and its sign is `unsigned`: read the literal itself.
  const s = d.structureOf?.();
  if (s?.kind === 'number' && s.literal !== 0 && !factsOf(s.tier).real)
    return factsOf(s.tier).complex;
  const iv = intervalOfType(d.type);
  return (
    (iv !== undefined && intervalExcludesZero(iv)) || provablyNonZeroSign(d)
  );
}

/**
 * The machine value the operand's handler-visible TYPE carries: a value
 * type's value, or a singleton numeric range's bound. Unlike
 * `operandLiteralValue`, this does NOT require the operand to be a number
 * literal — a SYMBOL declared with a value (`ce.declare('j', { value: 0 })`)
 * has the value type `0`, and that type is the only channel through which
 * its held value reaches a handler.
 *
 * Use it only where the expression shape read a VALUE-derived fact
 * (`isEven`, `isOdd`), never where it read `isSame(k)`: `isSame` is
 * strictly syntactic and answers `false` for a symbol whatever it holds, so
 * a type-value read there would claim more than the shape it replaces.
 */
function operandTypeValue(d: OperandDescriptor): number | undefined {
  const t = d.type;
  if (typeof t === 'string') return undefined;
  if (t.kind === 'value' && typeof t.value === 'number') return t.value;
  if (
    t.kind === 'numeric' &&
    typeof t.lower === 'number' &&
    t.lower === t.upper
  )
    return t.lower;
  return undefined;
}

/**
 * Is this operand's value a provably even (resp. odd) integer? The
 * descriptor twin of `operandIsEven` / `operandIsOdd`
 * (`library/type-handlers.ts`), which consult the operand's `isEven` — a
 * VALUE-channel read — before falling back on a literal's value.
 *
 * The value channel reaches a descriptor through the operand's type, so the
 * parity is read from there (`operandTypeValue`) rather than from the
 * literal gate: a symbol declared with a held value carries that value in
 * its type and nowhere else, and reading only literals made `2^j` for
 * `j := 0` lose the non-negative range an even exponent proves.
 */
function operandParityIsEven(d: OperandDescriptor): boolean | undefined {
  const v = operandTypeValue(d);
  if (v !== undefined && Number.isInteger(v)) return v % 2 === 0;
  // A zero SIGN is a parity proof of its own — zero is even — and it is the
  // one part of the value channel that survives an assignment the type does
  // not record: `ce.assign('n', 0)` leaves the symbol typed `integer` while
  // the sign fact still reads `zero`.
  if (d.facts.sgn === 'zero') return true;
  return undefined;
}

function operandParityIsOdd(d: OperandDescriptor): boolean | undefined {
  const even = operandParityIsEven(d);
  return even === undefined ? undefined : !even;
}

/**
 * Is this operand a number LITERAL that is provably not zero? `undefined`
 * for everything that is not a literal, so a caller can fall back on the
 * sign channel for symbols and compounds.
 *
 * A literal whose exact value no machine number represents (`1/3`, `√2`, a
 * bigint beyond ±2⁵³) answers `true`: `operandLiteralValue` declines to give
 * a value for those, and none of them is zero — zero is representable.
 */
function nonZeroLiteral(d: OperandDescriptor): boolean | undefined {
  if (d.structureOf?.()?.kind !== 'number') return undefined;
  const v = operandLiteralValueOnTypes(d);
  return v === undefined ? true : v !== 0;
}

/* ------------------------------------------------------------------------ *
 * The `'types'`-shape twins of the operand predicates the `Add` and
 * `Multiply` type handlers share with the value paths
 * (`collection-utils.ts`, `boxed-expression/arithmetic-add.ts`). Those
 * predicates read an operand EXPRESSION; the ones below read the operand's
 * TYPE, and — where the question is genuinely structural — its descriptor's
 * structural view. They live here rather than in the shared modules because
 * those modules also serve the value paths, which keep the expression shape.
 * Each twin names the predicate it mirrors; the reasoning for every branch
 * is at that predicate and is not repeated.
 * ------------------------------------------------------------------------ */

/** Twin of `isLinearAlgebraCollection`: is this the kind of collection —
 * a list, a generic collection, an indexed collection or an index span —
 * that participates in linear-algebra arithmetic? Numeric tuples are
 * deliberately excluded; they are scaled component-wise instead. */
function isLinearAlgebraCollectionType(t0: Type): boolean {
  const t = resolveTypeAlias(t0);
  if (
    t === 'list' ||
    t === 'collection' ||
    t === 'indexed_collection' ||
    t === 'range'
  )
    return true;
  return (
    typeof t !== 'string' &&
    (t.kind === 'list' ||
      t.kind === 'collection' ||
      t.kind === 'indexed_collection')
  );
}

/** Twin of `isFixedShapeCollection`: a dimensioned list — a `vector<n>`, a
 * `matrix`, a higher-rank tensor. A tensor of unknown rank (`dimensions` is
 * `null`) has no fixed shape: it broadcasts like an abstract collection
 * (`dimensionlessIndexedElementType`). */
function isFixedShapeCollectionType(t0: Type): boolean {
  const t = resolveTypeAlias(t0);
  return typeof t !== 'string' && t.kind === 'list' && !!t.dimensions;
}

/**
 * Twin of the private `dimensionlessIndexedElement` of
 * `collection-utils.ts`: the element type of an unbounded 1-D list or
 * indexed collection, or `undefined` when the type is not one. A union
 * answers with its first collection branch's element.
 *
 * `seen` stops a self-referential transparent alias
 * (`type alias cyc = cyc | 0`) from spinning: an alias node already on the
 * path contributes nothing.
 */
function dimensionlessIndexedElementType(
  t0: Type,
  seen?: Set<object>,
  /** A call on one branch of a union that has a genuine scalar branch: a
   * dimensioned list branch counts, as in the `collection-utils.ts` original
   * (no tensor handler sees a union). */
  inUnion = false
): Type | undefined {
  if (typeof t0 === 'object' && t0.kind === 'reference') {
    if (seen?.has(t0) === true) return undefined;
    seen = new Set(seen).add(t0);
  }
  const t = resolveTypeAlias(t0);
  if (t === 'list' || t === 'indexed_collection') return 'any';
  // An index span is dimensionless and its elements are finite positive
  // integers — a known element type, unlike the bare types above.
  if (t === 'range') return 'integer';
  if (typeof t === 'string') return undefined;
  if (t.kind === 'indexed_collection') return t.elements;
  // A `list` broadcasts only when it is unbounded/dimensionless. A fixed
  // shape carries `dimensions` and is left to tensor typing — except as a
  // branch of a union. A tensor of unknown rank (`dimensions` is `null`)
  // has no fixed shape to read, so it broadcasts here too, over its cells.
  if (t.kind === 'list')
    return !t.dimensions || inUnion ? t.elements : undefined;
  if (t.kind === 'union') {
    const scalarSibling = unionHasGenuineScalarBranch(t);
    for (const b of t.types) {
      const e = dimensionlessIndexedElementType(b, seen, scalarSibling);
      if (e !== undefined) return e;
    }
  }
  return undefined;
}

/** A union whose arms are all tensor types of numbers with known rank
 * (`matrix<2x3> | matrix<3x4>`). */
function isUnionOfTensorTypes(t0: Type): boolean {
  const t = resolveTypeAlias(t0);
  return (
    typeof t !== 'string' &&
    t.kind === 'union' &&
    t.types.every((arm) => numericTensorElementType(arm) !== undefined)
  );
}

/** Twin of `isBroadcastCollectionType`. */
function isBroadcastCollectionTypeOf(t: Type): boolean {
  return dimensionlessIndexedElementType(t) !== undefined;
}

/** The element type of a dimensioned list type whose elements are provably
 * numbers (`vector<integer^2>`, `matrix<real^(2x3)>`), or `undefined` for any
 * other type — a list of points, a list of strings, a dimensionless list. */
function numericTensorElementType(t0: Type): Type | undefined {
  const t = resolveTypeAlias(t0);
  if (typeof t === 'string' || t.kind !== 'list') return undefined;
  // A plain list and a tensor of unknown rank (`dimensions` is `null`)
  // carry no dimension list, and are not read here.
  if (!t.dimensions) return undefined;
  return factsOf(t.elements).belowNumber ? t.elements : undefined;
}

/**
 * The type of the product of the collection factors `types`, in their
 * order, when each is a tensor of numbers with known rank (a list type with
 * dimensions) and one has two axes or more; `'mismatch'` when two known
 * dimensions do not agree, which makes the value the
 * `incompatible-dimensions` error; `undefined` otherwise.
 *
 * The value of such a product is computed by `mulTensors()`
 * (`arithmetic-mul-div.ts`):
 *
 * - Vectors and matrices are multiplied left to right: a step with a matrix
 *   is the matrix product (`m×n · n×p` is `m×p`, `m×n · n` is `m`, `n · n×p`
 *   is `p`), and a step between two vectors is the product of each entry.
 * - Tensors that all have rank 3 or more and the same length are paired
 *   element by element, down to the product of two matrices: `2×2×3 ·
 *   2×3×4` is `2×2×4`.
 * - A tensor of rank 3 or more beside a vector or a matrix has no product
 *   (the value stays unevaluated): `undefined`.
 *
 * A dimension `-1` (not known) is kept as `-1`. A cell of the product is a
 * sum of products of cells: its type is the join of the cell types, which
 * the caller widens (`absorbScalarsIntoCells()` with `combinesCells`).
 */
function matrixProductType(
  types: ReadonlyArray<Type>
): ListType | 'mismatch' | undefined {
  const cells: Type[] = [];
  const shapes: number[][] = [];
  for (const t0 of types) {
    const cell = numericTensorElementType(t0);
    if (cell === undefined) return undefined;
    const d = (resolveTypeAlias(t0) as ListType).dimensions;
    if (!d || d.length === 0) return undefined;
    cells.push(stripNumericRanges(cell));
    shapes.push([...d]);
  }
  const dims = matrixProductDimensions(shapes);
  if (dims === undefined || dims === 'mismatch') return dims;
  return { kind: 'list', elements: widen(...cells), dimensions: dims };
}

/**
 * `matrixProductType()` for factors whose types may be unions (`matrix<2x3> |
 * matrix<3x4>`): the product of every combination of the arms. The product
 * types of the combinations whose dimensions agree are `products`, and
 * `mismatch` says that some combination does not agree (its value is the
 * `incompatible-dimensions` error). `undefined` when a combination has no
 * product type, or there are more than 16 combinations.
 */
function matrixProductTypes(
  types: ReadonlyArray<Type>
): { products: ListType[]; mismatch: boolean } | undefined {
  const arms = types.map((t) => {
    const r = resolveTypeAlias(t);
    return typeof r !== 'string' && r.kind === 'union' ? [...r.types] : [t];
  });
  let combinations = 1;
  for (const a of arms) combinations *= a.length;
  if (combinations > 16) return undefined;
  const products: ListType[] = [];
  let mismatch = false;
  let combo: Type[][] = [[]];
  for (const a of arms) combo = combo.flatMap((c) => a.map((t) => [...c, t]));
  for (const c of combo) {
    const product = matrixProductType(c);
    if (product === undefined) return undefined;
    if (product === 'mismatch') mismatch = true;
    else products.push(product);
  }
  return { products, mismatch };
}

/** The dimensions of the product of tensors of the dimensions `shapes`
 * (see `matrixProductType()`). */
function matrixProductDimensions(
  shapes: ReadonlyArray<ReadonlyArray<number>>
): number[] | 'mismatch' | undefined {
  const agree = (a: number, b: number) => a < 0 || b < 0 || a === b;
  if (!shapes.some((d) => d.length >= 2)) return undefined;
  if (shapes.some((d) => d.length >= 3)) {
    if (!shapes.every((d) => d.length >= 3)) return undefined;
    const n = shapes.find((d) => d[0] >= 0)?.[0] ?? -1;
    if (!shapes.every((d) => agree(d[0], n))) return 'mismatch';
    const inner = matrixProductDimensions(shapes.map((d) => d.slice(1)));
    if (inner === undefined || inner === 'mismatch') return inner;
    return [n, ...inner];
  }
  let dims = [...shapes[0]];
  for (const d of shapes.slice(1)) {
    if (dims.length === 1 && d.length === 1) {
      if (!agree(dims[0], d[0])) return 'mismatch';
      dims = [dims[0] >= 0 ? dims[0] : d[0]];
    } else if (dims.length === 2 && d.length === 2) {
      if (!agree(dims[1], d[0])) return 'mismatch';
      dims = [dims[0], d[1]];
    } else if (dims.length === 2) {
      if (!agree(dims[1], d[0])) return 'mismatch';
      dims = [dims[0]];
    } else {
      if (!agree(dims[0], d[0])) return 'mismatch';
      dims = [d[1]];
    }
  }
  return dims;
}

/** The largest rank that `numberListAxes()` reads. The bound stops the walk of
 * a self-referential alias. */
const MAX_NUMBER_LIST_RANK = 8;

/** The axes of a list of numbers, and the type of its cells. */
type NumberListAxes = { axes: (number | undefined)[]; cell: Type };

/**
 * The axes of the list type `t0` down to its cells, which must be numbers:
 * `matrix<integer^(2x3)>` has the axes `[2, 3]`, and `list<vector<real^3>>`
 * the axes `[undefined, 3]`. An axis of a plain list is `undefined`: the type
 * does not state its length, and the rows below it can have different lengths.
 * `-1` is an axis of a tensor whose length is not stated (`matrix`). An axis of
 * a `list<vector<number>>` is `undefined` too: its rows are separate tensors.
 * `undefined` for any other type, and for a tensor of unknown rank.
 */
function numberListAxes(t0: Type): NumberListAxes | undefined {
  const axes: (number | undefined)[] = [];
  let t = resolveTypeAlias(t0);
  while (axes.length <= MAX_NUMBER_LIST_RANK) {
    if (t === 'range') {
      axes.push(undefined);
      t = 'integer';
    } else if (
      typeof t === 'object' &&
      (t.kind === 'list' || t.kind === 'indexed_collection')
    ) {
      const dims = t.kind === 'list' ? t.dimensions : undefined;
      if (dims === null) return undefined;
      // The rows of a `list<vector<number>>` can have different lengths: an
      // open length of a tensor is one length only within that tensor.
      const nested = axes.length > 0;
      axes.push(
        ...(dims?.map((n) => (nested && n < 0 ? undefined : n)) ?? [undefined])
      );
      t = resolveTypeAlias(t.elements);
    } else
      return axes.length > 0 && factsOf(t).belowNumber
        ? { axes, cell: stripNumericRanges(t) }
        : undefined;
  }
  return undefined;
}

/** The list type with the given `axes` (`numberListAxes()`) and cells. The
 * innermost axes that are not those of a plain list are the dimensions of a
 * tensor, and every axis outside them is a plain list. */
function listTypeOfAxes(
  axes: ReadonlyArray<number | undefined>,
  cell: Type
): Type {
  const first = axes.lastIndexOf(undefined) + 1;
  const dimensions = axes.slice(first) as number[];
  let t: Type =
    dimensions.length > 0 ? { kind: 'list', elements: cell, dimensions } : cell;
  for (let i = 0; i < first; i++) t = { kind: 'list', elements: t };
  return t;
}

/** The axes of each of the operand types `types` when they are all lists of
 * numbers (`numberListAxes()`); `undefined` otherwise. */
function numberListsAxes(
  types: ReadonlyArray<Type>
): NumberListAxes[] | undefined {
  const lists: NumberListAxes[] = [];
  for (const t of types) {
    const list = numberListAxes(t);
    if (list === undefined) return undefined;
    lists.push(list);
  }
  return lists;
}

/** The axes of each of the operand types `types` when they are lists of
 * numbers of different ranks and one of them has the axis of a plain list
 * (`list<number>`, `list<list<number>>`); `undefined` otherwise. Operands that
 * are all tensors are typed by `nestedTensorSumType()` and
 * `matrixProductTypes()`. */
function mixedRankAxes(
  types: ReadonlyArray<Type>
): NumberListAxes[] | undefined {
  const lists = numberListsAxes(types);
  if (lists === undefined) return undefined;
  if (lists.every((x) => x.axes.length === lists[0].axes.length))
    return undefined;
  return lists.some((x) => x.axes.includes(undefined)) ? lists : undefined;
}

/**
 * The type of lists of numbers of different ranks combined element by element,
 * when one is a plain list (`mixedRankAxes()`). The elements are paired along
 * the first axis, and a number is combined with every cell of the row it is
 * paired with, so the result has the rank of the deepest operand:
 * `list<list<number>>` and `vector<integer^2>` give `list<list<number>>`.
 * Their join, `list<integer | list<number>>`, says that an element can be a
 * number, which no result has.
 */
function pairedListsType(types: ReadonlyArray<Type>): Type | undefined {
  const lists = mixedRankAxes(types);
  return lists === undefined ? undefined : combinedListType(lists);
}

/** The axes of each of the operand types `types` when they are all lists of
 * numbers of one rank; `undefined` otherwise. */
function sameRankAxes(
  types: ReadonlyArray<Type>
): NumberListAxes[] | undefined {
  const lists = numberListsAxes(types);
  return lists?.every((x) => x.axes.length === lists[0].axes.length)
    ? lists
    : undefined;
}

/**
 * The type of lists of numbers of one rank added element by element, when
 * their join is a union of list types; `undefined` otherwise. Such a join, of
 * `list<real>` and `list<infinity | integer | nan>`, says that all the elements
 * of the sum have the element type of one operand. The sum of `[0.5, 0.5]` and
 * `[1, ∞]` is `[1.5, ∞]`, which is in neither list type: the elements of the
 * sum have the join of the element types.
 *
 * `scalarArms[i]` says that operand `i` has a scalar arm
 * (`combinedListType()`).
 */
function sameRankListsType(
  types: ReadonlyArray<Type>,
  joined: Type,
  scalarArms: ReadonlyArray<boolean>
): Type | undefined {
  if (typeof joined !== 'object' || joined.kind !== 'union') return undefined;
  const lists = sameRankAxes(types);
  return lists === undefined ? undefined : combinedListType(lists, scalarArms);
}

/**
 * The type of lists of numbers with the axes `lists` (`numberListAxes()`)
 * combined element by element. The result has the rank of the deepest list,
 * and the length of an axis that one list states. `undefined` when two stated
 * lengths of an axis do not agree: the value is an error.
 *
 * `scalarArms[i]` says that operand `i` has a scalar arm
 * (`integer | vector<real^2>`). Such an operand can be a number, which takes
 * the shape of the others, so its axes do not decide the shape: with
 * `W: vector<integer>`, the sum of `2` and `W` has the length of `W`. The
 * answer is `undefined` when every operand has a scalar arm: the value can be
 * a number.
 */
function combinedListType(
  lists: ReadonlyArray<NumberListAxes>,
  scalarArms?: ReadonlyArray<boolean>
): Type | undefined {
  const shaping = lists.filter((_, i) => !scalarArms?.[i]);
  if (shaping.length === 0) return undefined;
  const rank = Math.max(...shaping.map((x) => x.axes.length));
  const deepest = shaping.filter((x) => x.axes.length === rank);
  const axes: (number | undefined)[] = [];
  for (let j = 0; j < rank; j++) {
    const lengths = new Set(
      shaping.map((x) => x.axes[j]).filter((n) => n !== undefined && n >= 0)
    );
    // Two stated lengths that do not agree: the value is an error.
    if (lengths.size > 1) return undefined;
    // An open length is that of a tensor only when a deepest operand is that
    // tensor: a `list<vector<2>>` beside a `vector` can be empty.
    const open = deepest.some((x) => x.axes[j] === -1) ? -1 : undefined;
    axes.push(lengths.size === 1 ? [...lengths][0] : open);
  }
  return listTypeOfAxes(axes, widenAll(lists.map((x) => x.cell)) as Type);
}

/**
 * The possible types of the product of the collection factors `types`, in
 * their order, when they are lists of numbers of different ranks and one is a
 * plain list (`mixedRankAxes()`); `undefined` otherwise.
 *
 * `scalarArms[i]` says that factor `i` has a scalar arm (`number |
 * list<number>`). Such a factor can scale the others, so the products without
 * it are possible too.
 */
function mixedRankProductTypes(
  types: ReadonlyArray<Type>,
  scalarArms: ReadonlyArray<boolean>
): Type[] | undefined {
  const lists = mixedRankAxes(types);
  return lists === undefined
    ? undefined
    : productTypesOfAxes(lists, scalarArms);
}

/**
 * The possible types of the product of the lists of numbers with the axes
 * `lists`, in their order (`listProductTypes()`); `undefined` when there are
 * too many. `scalarArms` is read as by `mixedRankProductTypes()`.
 */
function productTypesOfAxes(
  lists: ReadonlyArray<NumberListAxes>,
  scalarArms: ReadonlyArray<boolean>
): Type[] | undefined {
  const cell = widenAll(lists.map((x) => x.cell)) as Type;
  let products: NumberListAxes['axes'][][] = [[]];
  for (const [i, list] of lists.entries()) {
    const withList = products.map((p) => [...p, list.axes]);
    products = scalarArms[i] ? [...products, ...withList] : withList;
    if (products.length > 16) return undefined;
  }
  const results = products.flatMap((p) => listProductTypes(p, cell));
  return results.length > 0 ? results : undefined;
}

/**
 * The type of an element of a list whose elements have the types `types`. The
 * elements can be lists of different ranks (`[[[1, 2], [6]], [12]]`). A list
 * literal of such rows is typed with one row type, whose elements are those of
 * all the rows, so the list types are joined in their elements.
 */
function joinedRowType(types: ReadonlyArray<Type>): Type {
  const arms = types.flatMap((t) => flatUnionArms(t));
  const elements: Type[] = [];
  const others: Type[] = [];
  for (const arm of arms) {
    const r = resolveTypeAlias(arm);
    const element =
      typeof r === 'object' && r.kind === 'list'
        ? collectionElementTypeOf(r)
        : undefined;
    if (element === undefined) others.push(arm);
    else elements.push(element);
  }
  if (elements.length < 2) return reduceType({ kind: 'union', types: arms });
  const row: Type = {
    kind: 'list',
    elements: reduceType({ kind: 'union', types: elements }),
  };
  return reduceType({ kind: 'union', types: [row, ...others] });
}

/**
 * The possible types of the product of lists of numbers with the axes
 * `factors` (`numberListAxes()`), in their order. The cells of the product have
 * the type `cell`. The answer is empty when the stated lengths do not agree.
 *
 * A value of type `list<list<number>>` is a matrix when its rows have one
 * length, and its product with a vector is the matrix product, a vector. When
 * the rows have different lengths, the factors are paired along the first
 * axis, and the product is the list of the products of the pairs. The type
 * does not tell the two apart, so both are possible: `list<list<number>> ·
 * vector<integer^2>` is a `list<number>` or a `list<list<number>>`. Only the
 * first is possible when the length of the rows is stated
 * (`list<vector<integer^2>>`).
 */
function listProductTypes(
  factors: ReadonlyArray<NumberListAxes['axes']>,
  cell: Type
): Type[] {
  if (factors.length === 1) return [listTypeOfAxes(factors[0], cell)];
  if (factors.every((axes) => axes.length === 1))
    return [{ kind: 'list', elements: cell }];
  const results: Type[] = [];
  const dims = matrixProductDimensions(
    factors.map((axes) => axes.map((n) => n ?? -1))
  );
  // A tensor of rank 3 or more beside a vector or a matrix has no product: it
  // stays unevaluated, and its type is the union of the types of the factors.
  if (dims === undefined)
    results.push(...factors.map((axes) => listTypeOfAxes(axes, cell)));
  else if (dims !== 'mismatch') {
    // The product can be empty when the number of rows of a factor is not
    // stated: `vector · list<vector<2>>` is `[]` for two empty lists.
    const stated = factors.every(
      (axes) => axes.length === 1 || !axes.includes(undefined)
    );
    results.push(
      listTypeOfAxes(
        dims.map((n) => (stated && n >= 0 ? n : undefined)),
        cell
      )
    );
  }
  // The rows of a plain list can have different lengths, and the interpreter
  // then pairs them with the elements of the other factors. The rows of a
  // tensor whose length is not stated (`-1`, `matrix`) have one length, also
  // when it is 0: `[[], []]` is a matrix with no column, and its product with
  // a vector is the matrix product (`emptyColumnsProduct()`).
  if (factors.some((axes) => axes.slice(1).some((n) => n === undefined))) {
    // A number paired with a row scales it, and does not change its shape.
    const rows = factors
      .map((axes) => axes.slice(1))
      .filter((axes) => axes.length > 0);
    const types = listProductTypes(rows, cell);
    if (types.length > 0)
      results.push({ kind: 'list', elements: joinedRowType(types) });
  }
  return results;
}

/** Twin of `isTensorValue`: a literal `List` whose type carries dimensions.
 * Both halves are needed — the dimensions alone are a type claim, and the
 * literal `List` node is what the tensor value paths act on. */
function isTensorOperand(d: OperandDescriptor): boolean {
  // The type test comes first: it is a property read, while the structure
  // view allocates, and most operands of an arithmetic derivation are
  // scalars that fail it.
  const t = d.type;
  if (typeof t === 'string' || t.kind !== 'list' || !t.dimensions) return false;
  return d.structureOf?.()?.kind === 'list-literal';
}

/** Twin of `isNumericTuple`: every component provably a number. */
function isNumericTupleType(t0: Type): boolean {
  const t = resolveTypeAlias(t0);
  if (typeof t === 'string' || t.kind !== 'tuple') return false;
  return t.elements.every((el) => factsOf(el.type).belowNumber);
}

/** Twin of `isNumericTupleCarrier` (`collection-utils.ts`) on a type: every
 * value of the type that is not absent is a numeric tuple. A tuple whose
 * components are numbers, or a union of such tuples (two point arities,
 * `tuple<number, number> | tuple<number, number, number>`), with or without
 * an absence arm. */
function isNumericTupleCarrierType(t0: Type): boolean {
  const t = resolveTypeAlias(stripMissingFromType(resolveTypeAlias(t0)));
  if (isNumericTupleType(t)) return true;
  if (typeof t === 'string' || t.kind !== 'union') return false;
  return t.types.every((arm) => isNumericTupleType(arm));
}

/** Twin of `isNumericTupleCarrier` on an operand descriptor: the type is a
 * numeric tuple carrier, and it is not one that index reads only made
 * (`descriptorHoldsIndexReadTuple`), whose argument can be a list. */
function isPointCarrierOperand(d: OperandDescriptor): boolean {
  return isNumericTupleCarrierType(d.type) && !descriptorHoldsIndexReadTuple(d);
}

/** Twin of `operandHoldsIndexReadTuple` (`collection-utils.ts`) on an
 * operand descriptor: its type holds a tuple that index reads only made, or
 * it is an arithmetic application over such an operand (`-L`, `2L`), to
 * `depth` levels. */
function descriptorHoldsIndexReadTuple(
  d: OperandDescriptor,
  depth = SCALAR_LIFT_DESCENT
): boolean {
  if (holdsIndexReadTuple(d.type)) return true;
  if (depth <= 0) return false;
  const s = d.structureOf?.();
  return (
    s?.kind === 'application' &&
    isScalarLiftHead(s.head) &&
    s.children.some((c) => descriptorHoldsIndexReadTuple(c, depth - 1))
  );
}

/** Whether every value of the type `t0` that is not absent is a point or a
 * list of points. A point is a tuple of any components or the bare `tuple`
 * (a point of no stated arity). A list of points is a `list` whose every
 * element that is not absent is a point. The type can be one of these or a
 * union of them, with or without a `missing` arm.
 *
 * Arithmetic with a list of points applies to each point, so for both
 * kinds of operand the product of two of them and a quotient by one of
 * them have no value. At boxing, `canonicalMultiply` answers the
 * `no-product-between-points` error and `canonicalDivide` the
 * `no-division-by-point` error (they test `isTupleCarrier` and
 * `isPointListCarrier`, `collection-utils.ts`, which read the same type
 * shapes). */
function isPointCarrierType(t0: Type): boolean {
  const isPoint = (x: Type): boolean => {
    const r = resolveTypeAlias(x);
    return r === 'tuple' || (typeof r !== 'string' && r.kind === 'tuple');
  };
  // A type whose every arm that is not `missing` passes `test`. A type that
  // is `missing` alone has no such arm and does not pass.
  const everyPresentArm = (x: Type, test: (arm: Type) => boolean): boolean => {
    const r = resolveTypeAlias(stripMissingFromType(resolveTypeAlias(x)));
    if (r === 'never') return false;
    if (typeof r !== 'string' && r.kind === 'union')
      return r.types.length > 0 && r.types.every(test);
    return test(r);
  };
  const isPointList = (x: Type): boolean => {
    const r = resolveTypeAlias(x);
    return (
      typeof r !== 'string' &&
      r.kind === 'list' &&
      everyPresentArm(r.elements, isPoint)
    );
  };
  return everyPresentArm(t0, (arm) => isPoint(arm) || isPointList(arm));
}

/** Twin of `isProvablyScalarNumber` (`collection-utils.ts`) on a
 * descriptor: a scalar number the user stated
 * (`isDeclaredScalarNumberOperand`), and when it is an application of a
 * broadcasting operator, one whose every operand is such a number too. A
 * broadcasting head declares a number result but maps over a tuple
 * component-wise, so `-q` and `2q` over an operand of unproven shape may
 * still hold a tuple (Tycho item 241). An application whose structure
 * names no operands is not proven. */
function isProvenScalarNumberOperand(
  d: OperandDescriptor,
  engine: PureEngineView
): boolean {
  if (!isDeclaredScalarNumberOperand(d, engine)) return false;
  const s = d.structureOf?.();
  if (s === undefined || s.kind !== 'application') return true;
  if (engine.lookupDefinition(s.head)?.operator?._mapsEveryOperand !== true)
    return true;
  return (
    s.children !== undefined &&
    s.children.every((c) => isProvenScalarNumberOperand(c, engine))
  );
}

/** Twin of `isProvablyNumberList` (`collection-utils.ts`) on a descriptor:
 * a `list` whose every element is a scalar number, stated by the user (a
 * declared symbol, a list literal, a declared result), not inferred. An
 * inferred list type is retractable evidence, as for
 * `isDeclaredScalarNumberOperand`. */
function isDeclaredNumberListOperand(d: OperandDescriptor): boolean {
  const t = resolveTypeAlias(d.type);
  if (typeof t === 'string' || t.kind !== 'list') return false;
  const el = stripNumericRanges(resolveTypeAlias(t.elements));
  if (el === 'never' || !factsOf(el).belowNumber) return false;
  if (d.structureOf === undefined) return true;
  const s = d.structureOf();
  if (s === undefined) return false;
  return s.kind === 'symbol' ? s.inferred !== true : true;
}

/**
 * An operand whose every value is a number or a tensor of numbers, as the
 * user stated it: a symbol declared `broadcastable<number>` or
 * `number | broadcastable<real>` (the `'tensor'` shape of
 * `pointPartnerShape`), or an application of a broadcasting head whose every
 * operand is such an operand or a proven scalar number
 * (`isProvenScalarNumberOperand`), such as `-b` or `2b`. A point has no sum
 * with such a value (`(x, y) + b` is an `incompatible-type` error for a
 * number `b`, a tensor of such errors for a tensor `b`, and the empty list
 * for `b = []`), so the sum is typed `broadcastable<error>`. A symbol whose type was only inferred is
 * not read, and neither is an application over one: a broadcasting head over
 * such an operand may still hold a point (Tycho item 241).
 */
function isDeclaredNumberTensorOperand(
  d: OperandDescriptor,
  engine: PureEngineView
): boolean {
  if (pointPartnerShape(d)?.shape !== 'tensor') return false;
  const s = d.structureOf?.();
  if (s?.kind === 'symbol') return s.inferred !== true;
  if (s?.kind !== 'application' || s.children === undefined) return false;
  if (engine.lookupDefinition(s.head)?.operator?._mapsEveryOperand !== true)
    return false;
  return s.children.every(
    (c) =>
      isProvenScalarNumberOperand(c, engine) ||
      isDeclaredNumberTensorOperand(c, engine)
  );
}

/**
 * How an operand beside a point gives the shape of a component-wise result
 * (a product, a quotient or a sum with the point), when the type of the
 * operand is not a scalar type and not a collection of numbers with a
 * known shape. `cell` is the number type that one scalar of the operand
 * contributes to the components of the point.
 *
 * - `'any-depth'`: the value may be a scalar or a list of any depth, and the
 *   list may be ragged. This is an application typed `unknown` (an element
 *   read `L[1]` of a `list<unknown>`, a call of an undeclared function), the
 *   open form `R | tuple | list<R | tuple | list<any>>`
 *   (`openDepthScalarArms`), and a `broadcastable<unknown>`.
 * - `'list-any-depth'`: the value is a list, and each element may be a
 *   scalar or a list of any depth: `list<unknown>`, `list<any>`, the bare
 *   `list`, `list<integer | list<integer>>`.
 * - `'tensor'`: the value is a scalar or a rectangular tensor of numbers: a
 *   `broadcastable<E>` with number cells `E`, or a union of such types and
 *   number types (`number | broadcastable<number>`).
 * - `'nested'`: the value is a list of lists of numbers, `list<list<E>>`
 *   (the inner lists can have different lengths). The result has the shape
 *   of `type`, with each number cell replaced by a point.
 *
 * `undefined` for every other operand. An auto-declared symbol typed
 * `unknown` is read as a scalar, as `isPossiblyCollectionTypedOperand`
 * reads it.
 */
type PointPartner = {
  shape: 'any-depth' | 'list-any-depth' | 'tensor' | 'nested';
  cell: Type;
  type: Type;
};

function pointPartnerShape(d: OperandDescriptor): PointPartner | undefined {
  const resolved = resolveTypeAlias(d.type);
  const isApplication = operandChildren(d) !== undefined;
  const t =
    (isApplication ? topTypeBesideAbsence(resolved) : undefined) ?? resolved;
  const partner = (
    shape: PointPartner['shape'],
    cell: Type = 'number'
  ): PointPartner => ({ shape, cell, type: t });
  if (t === 'unknown') return isApplication ? partner('any-depth') : undefined;
  if (t === 'list') return partner('list-any-depth');
  if (typeof t === 'string') return undefined;
  const open = openDepthScalarArms(t);
  if (open !== undefined)
    return partner(
      'any-depth',
      open !== 'never' && factsOf(open).belowNumber ? open : 'number'
    );
  // The types that `pointShapedResultType` gives, `Q | list<Q | list<any>>`
  // and `list<Q | list<any>>` for a point type `Q`: a list whose elements
  // are `list<any>` or types that cannot hold a list, alone or beside types
  // that cannot hold a list. The open form above needs a scalar arm, and
  // these types have none.
  const isAnyDepthList = (x: Type): boolean => {
    const a = resolveTypeAlias(x);
    if (
      typeof a === 'string' ||
      a.kind !== 'list' ||
      a.dimensions !== undefined
    )
      return false;
    const e = resolveTypeAlias(a.elements);
    if (typeof e === 'string' || e.kind !== 'union') return false;
    const isListOfAny = (m: Type): boolean => {
      const r = resolveTypeAlias(m);
      return (
        typeof r !== 'string' &&
        r.kind === 'list' &&
        r.dimensions === undefined &&
        r.elements === 'any'
      );
    };
    return (
      e.types.some(isListOfAny) &&
      e.types.every((m) => isListOfAny(m) || cannotHoldAList(m))
    );
  };
  if (isAnyDepthList(t)) return partner('list-any-depth');
  if (
    t.kind === 'union' &&
    t.types.some(isAnyDepthList) &&
    t.types.every((m) => isAnyDepthList(m) || cannotHoldAList(m))
  )
    return partner('any-depth');
  // A union of lists of numbers (`vector<integer^1> | vector<integer^2>`,
  // the element type of `[[1], [2, 3]]`): the result has the shape of each
  // arm, as for a list of lists below.
  if (
    t.kind === 'union' &&
    t.types.every((arm) => {
      const a = resolveTypeAlias(arm);
      return (
        typeof a !== 'string' &&
        a.kind === 'list' &&
        a.dimensions !== null &&
        mapProductCells(a, (c) => c) !== undefined
      );
    })
  )
    return partner('nested');
  // The cells of a `broadcastable<E>`: `'any-depth'` when `E` can hold a
  // list, the number type `E`, or `undefined` for cells that are not
  // numbers.
  const broadcastCells = (b: Type): 'any-depth' | Type | undefined => {
    const e = resolveTypeAlias(b);
    if (!cannotHoldAList(e)) return 'any-depth';
    return factsOf(e).belowNumber ? e : undefined;
  };
  if (t.kind === 'broadcastable') {
    const cells = broadcastCells(t.elements);
    if (cells === undefined) return undefined;
    return cells === 'any-depth'
      ? partner('any-depth')
      : partner('tensor', cells);
  }
  if (t.kind === 'union') {
    const arms = flatUnionArms(t);
    if (
      !arms.some((arm) => {
        const a = resolveTypeAlias(arm);
        return typeof a !== 'string' && a.kind === 'broadcastable';
      })
    )
      return undefined;
    const cells: Type[] = [];
    for (const arm of arms) {
      const a = resolveTypeAlias(arm);
      if (typeof a !== 'string' && a.kind === 'broadcastable') {
        const c = broadcastCells(a.elements);
        if (c === undefined) return undefined;
        if (c === 'any-depth') return partner('any-depth');
        cells.push(c);
      } else if (a !== 'never' && factsOf(a).belowNumber) cells.push(a);
      else return undefined;
    }
    return partner('tensor', widenAll(cells) as Type);
  }
  if (t.kind === 'list' && t.dimensions === undefined) {
    const e = resolveTypeAlias(t.elements);
    if (e === 'unknown' || e === 'any') return partner('list-any-depth');
    const isList = (x: Type): boolean => {
      const r = resolveTypeAlias(x);
      return typeof r !== 'string' && r.kind === 'list';
    };
    if (
      isList(e) ||
      (typeof e !== 'string' && e.kind === 'union' && e.types.every(isList))
    )
      return partner('nested');
    // An element that may be a number or a list (`list<integer |
    // list<integer>>`, the type of `[[1], 2]`): an element of the result is
    // a point or a list of points, `[[(1, 2)], (2, 4)]` for `(1, 2)·[[1], 2]`.
    if (!cannotHoldAList(e)) return partner('list-any-depth');
  }
  return undefined;
}

/**
 * The type of a component-wise result whose cell is the point type `point`,
 * over operands whose shapes are `shapes` (`pointPartnerShape`, every shape
 * but `'nested'`). An operand of any depth makes the result a point or a
 * list of points of any depth, `point | list<point | list<any>>`: with
 * `L: list<unknown>`, `(x, y)·L[1]` is a point when `L[1]` is a number, the
 * list `[(x, y), (2x, 2y)]` when it is `[1, 2]`, and a ragged list of points
 * when it is `[[1], [2, 3]]`. A list operand whose elements may be lists
 * makes it `list<point | list<any>>`. A `broadcastable<E>` operand with
 * number cells makes it `broadcastable<point>`: a point, or a rectangular
 * tensor of points.
 */
function pointShapedResultType(
  point: Type,
  shapes: ReadonlyArray<PointPartner['shape']>
): Type {
  const anyDepthElement = widen(point, { kind: 'list', elements: 'any' });
  if (shapes.includes('any-depth'))
    return widen(point, { kind: 'list', elements: anyDepthElement });
  if (shapes.includes('list-any-depth'))
    return { kind: 'list', elements: anyDepthElement };
  return { kind: 'broadcastable', elements: point };
}

/**
 * The type of a product or a quotient of the point type `point` with the
 * operands `others`, when one or more of them is a partner of a point
 * (`pointPartnerShape`) and every other one is a scalar number
 * (`scalarFactorCellType`). `combine(point, cells)` gives the point that
 * the cell types `cells` (one for each operand of `others`, in order) make
 * from `point`. `undefined` when an operand is neither, and when a
 * `'nested'` operand is beside another partner.
 */
function pointBesidePartnersType(
  point: Type,
  others: ReadonlyArray<OperandDescriptor>,
  engine: PureEngineView,
  combine: (point: Type, cells: Type[]) => Type
): Type | undefined {
  const partners = others.map(pointPartnerShape);
  const found = partners.filter((p) => p !== undefined);
  if (found.length === 0) return undefined;
  const scalars = others.map((x, i) =>
    partners[i] === undefined ? scalarFactorCellType(x, engine) : undefined
  );
  if (others.some((_, i) => partners[i] === undefined && !scalars[i]))
    return undefined;
  const nested = partners.findIndex((p) => p?.shape === 'nested');
  if (nested >= 0) {
    if (found.length > 1) return undefined;
    // Each number cell of the nested list makes one point, and the result
    // keeps the shape of the list: `(1, 2)·L` for `L := [[1], [2, 3]]` is
    // `[[(1, 2)], [(2, 4), (3, 6)]]`.
    return mapProductCells(partners[nested]!.type, (c) =>
      combine(
        point,
        others.map((_, i) => (i === nested ? c : scalars[i]!))
      )
    );
  }
  return pointShapedResultType(
    combine(
      point,
      others.map((_, i) => partners[i]?.cell ?? scalars[i]!)
    ),
    found.map((p) => p.shape)
  );
}

/**
 * Twin of `isPossiblyCollectionTyped`: an operand whose collection-ness is
 * not statically visible, so an element-wise result must stay lifted.
 *
 * The expression predicate admits a top-typed operand when it is a function
 * APPLICATION, or a symbol the user DECLARED `any` or `value`; an
 * auto-declared symbol (typed `unknown`, refined to a scalar by the
 * surrounding arithmetic's own inference) is read as a scalar, as treating it
 * as possibly-a-collection would be order-dependent. The descriptor's
 * structural view answers the same question: an operand with children is a
 * function expression, and a symbol node carries the inferred flag.
 */
function isPossiblyCollectionTypedOperand(d: OperandDescriptor): boolean {
  // Every test below needs a top type (`unknown`, `any`, `value`), a union
  // or a `broadcastable<T>`. Any other type (`integer`, `real<0..>`, a
  // literal type) answers `false` from the type alone, before the operand's
  // structure is built.
  const resolved = resolveTypeAlias(d.type);
  if (
    resolved !== 'unknown' &&
    resolved !== 'any' &&
    resolved !== 'value' &&
    (typeof resolved === 'string' ||
      (resolved.kind !== 'union' && resolved.kind !== 'broadcastable'))
  )
    return false;
  // A `Block` local typed by a top type, and a parameter that the body of
  // its literal assigns, may hold a list, as the expression predicate reads
  // them (`isTopTypedBlockLocal`, `collection-utils.ts`).
  if (localStructureMayHoldList(d.structureOf?.(), d.type)) return true;
  // An application typed by a top type beside absence markers only
  // (`missing | unknown`, an index into a `list<unknown>`) is read as that
  // top type (`topTypeBesideAbsence`), as the expression predicate reads it.
  const t =
    (operandChildren(d) !== undefined
      ? topTypeBesideAbsence(resolved)
      : undefined) ?? resolved;
  if (unrefinedTopTypeOfOperand(d) !== undefined) return true;
  if (t === 'unknown' || t === 'any' || t === 'value')
    return operandChildren(d) !== undefined;
  if (typeof t === 'string') return false;
  if (t.kind === 'broadcastable') return true;
  // The open form `R | tuple | list<R | tuple | list<any>>`
  // (`openDepthScalarArms`), the type of an element-wise application over
  // an operand of type `unknown`, may be a collection, as a
  // `broadcastable<R>` may (`isPossiblyCollectionTyped`,
  // `collection-utils.ts`).
  if (openDepthScalarArms(t) !== undefined) return true;
  if (t.kind !== 'union') return false;
  return t.types.some((branch) => {
    const b = resolveTypeAlias(branch);
    return typeof b !== 'string' && b.kind === 'broadcastable';
  });
}

/**
 * The top type (`any` or `value`) of an operand that the surrounding
 * arithmetic never refines, or `undefined` for every other operand. Two
 * operand shapes qualify: a SYMBOL the user declared with that type
 * (`a: any`), and an APPLICATION typed with it (a call of a function
 * declared `-> any`, the power `a^2` of such a symbol).
 *
 * The value of such an operand may be a number, a tuple, a list or a matrix,
 * and a product, a quotient or a power over it is then a number, a tuple
 * (`2·(1, 2, 3)` evaluates to `(2, 4, 6)`, `(1, 2)^2` to `(1, 4)`), a list or
 * a matrix. `broadcastable<number>` does not admit a tuple or a matrix, so no
 * type narrower than the operand's own covers the result, and the handlers
 * of `Multiply`, `Divide` and `Power` answer the operand's type when it
 * stands beside scalars, as `Add` and `Negate` already did for the same
 * operand (`a + 1` and `−a` are `any`). The broadcast lift admits such an
 * operand too (`isPossiblyCollectionTyped`, `collection-utils.ts`) and
 * answers the bare top type for the whole application (`broadcastableOf`,
 * `broadcast-lift-type.ts`), so `\sin a` and `2g(x)` with `g: -> any` are
 * `any` as well (user decision 2026-10-17). Before, the product was typed
 * `number`: a declared-`any` factor contradicted its value, and a function
 * whose body multiplies such a symbol was given a `number` result although
 * its value was a point (Tycho ledger row 379).
 *
 * An auto-declared symbol does not qualify: it is typed `unknown`, not
 * `any`, and the arithmetic's own inference refines it to a scalar. A call
 * of an undeclared function is typed `unknown` too. The broadcast lift
 * types an application over it `number | tuple | list<number | tuple | list<any>>`
 * (`openTriggerBroadcastType`, `broadcast-lift-type.ts`): its value can be
 * a ragged list or a point. The cell of an abstract collection
 * (`P: collection<any>`) keeps the structural view of the symbol `P` with
 * the cell type `any` (`describeOperand(x, cell)` in `boxed-function.ts`,
 * and the `structureOf` carried over in `derive-application-type.ts`), so
 * it qualifies, and `2P` is `any` as `P + 1` is. Beside a point or a list
 * the answer is the top type as well (`a·(1, 2)` may be a list of points,
 * `a·L` a list of points or an element-wise list), so the check runs before
 * the tuple and collection branches of the three handlers.
 */
function unrefinedTopTypeOfOperand(
  d: OperandDescriptor
): 'any' | 'value' | undefined {
  const t = resolveTypeAlias(d.type);
  if (t !== 'any' && t !== 'value') return undefined;
  const s = d.structureOf?.();
  if (s === undefined) return undefined;
  if (s.kind === 'application') return t;
  return s.kind === 'symbol' && s.inferred !== true ? t : undefined;
}

/**
 * The widest top type among the operands that `unrefinedTopTypeOfOperand`
 * admits, or `undefined` when there is none: `any` when one operand is
 * `any`, else `value`.
 */
function unrefinedTopTypeOfOperands(
  ops: ReadonlyArray<OperandDescriptor>
): 'any' | 'value' | undefined {
  let result: 'any' | 'value' | undefined = undefined;
  for (const op of ops) {
    const t = unrefinedTopTypeOfOperand(op);
    if (t === 'any') return 'any';
    if (t === 'value') result = 'value';
  }
  return result;
}

/**
 * Whether an operand is a `broadcastable` whose cells are of unknown type.
 * Its shape is not known (a scalar, a vector or a matrix) and neither is the
 * tier of its cells, so a sum or a product with it is typed by
 * `broadcastableResultTypeOfOperands`, which widens the tier of the other
 * operands to `number`. The branches for collections of a fixed shape read
 * its cells as `unknown`, and the join ignores them: `[1, 2] · u` with
 * `u: broadcastable<unknown>` was typed `vector<integer^2>`, while the value
 * is a matrix when `u` holds one, and its cells may be any number.
 */
function hasUnknownBroadcastCells(d: OperandDescriptor): boolean {
  const t = d.type;
  return (
    typeof t !== 'string' &&
    t.kind === 'broadcastable' &&
    t.elements === 'unknown'
  );
}

/** Whether the type of an operand is `broadcastable<E>`, or a union with
 * such an arm: the operand may be a scalar or a tensor. */
function hasBroadcastableArm(d: OperandDescriptor): boolean {
  const t = resolveTypeAlias(d.type);
  if (typeof t === 'string') return false;
  if (t.kind === 'broadcastable') return true;
  // The open form `R | tuple | list<R | tuple | list<any>>`
  // (`openDepthScalarArms`), the type of an element-wise application over
  // an operand of type `unknown`, may be a collection, as a
  // `broadcastable<R>` may (`isPossiblyCollectionTyped`,
  // `collection-utils.ts`).
  if (openDepthScalarArms(t) !== undefined) return true;
  if (t.kind !== 'union') return false;
  return t.types.some((branch) => {
    const b = resolveTypeAlias(branch);
    return typeof b !== 'string' && b.kind === 'broadcastable';
  });
}

/** The `broadcastable<T>` result of an element-wise operator over operand
 * descriptors of which one may be a collection
 * (`isPossiblyCollectionTypedOperand`); a top-typed operand makes it the bare
 * top type. */
function broadcastableResultTypeOfOperands(
  ops: ReadonlyArray<OperandDescriptor>
): Type {
  // An operand whose cells are of unknown type, a scalar typed `unknown` (a
  // call of an undeclared function) or a `broadcastable<unknown>`, may hold
  // any number. It widens the numeric tier of every other contribution to
  // `number`, cell by cell, and keeps its shape: a number combined with a
  // vector cell gives a vector cell. The join alone is neutral in `unknown`,
  // so without this `2 · u` with `u: broadcastable<unknown>` took the tier of
  // the `2` and was typed `broadcastable<integer>`. An operand typed `any` or
  // `value` may be a point or a matrix, and contributes its own type
  // (`unrefinedTopTypeOfOperand`).
  let unknownCells = false;
  const known: Type[] = [];
  for (const op of ops) {
    const t = op.type;
    const cell =
      typeof t !== 'string' && t.kind === 'broadcastable' ? t.elements : t;
    if (cell === 'unknown') unknownCells = true;
    else if (cell !== t) known.push(cell);
    else if (t === 'any' || t === 'value') known.push(t);
    else known.push(broadcastElementType(t));
  }
  const contributions: Type[] = !unknownCells
    ? known
    : known.length === 0
      ? ['number']
      : known.map(
          (c) =>
            mapProductCells(stripNumericRanges(c), (x) => widen(x, 'number')) ??
            c
        );
  // Neither a sum nor a product is closed over `imaginary` (`i · i = −1`):
  // each imaginary member of the join is `complex`.
  const element = closeImaginaryUnderArithmetic(
    widenAll(contributions.map((t) => stripNumericRanges(t))) as Type
  );
  // `broadcastable<any>` is `any` (see `broadcastableOf`).
  if (element === 'any' || element === 'value') return element;
  return { kind: 'broadcastable', elements: element };
}

/**
 * Twin of `isDeclaredScalarNumber`: a scalar number the USER stated, so its
 * numeric tier may be folded into a tuple's components or a collection's
 * cells. A merely INFERRED tier is retractable evidence and does not count.
 *
 * The symbol arm reads the inferred-type flag off the structural view. The
 * application arm looks the head's definition up in the engine, where the
 * expression predicate reads the definition the call was BOUND to: the two
 * differ only for a call bound through a scope the current one no longer
 * sees.
 *
 * A descriptor with no structural view at all (`describeType`) counts. It is
 * an operand that the derivation of an application from argument types
 * (`deriveApplicationType`) holds only as a type: a parameter typed by the
 * argument of a call, or the result type of a sub-application such as
 * `Norm(P)`. That type was computed, not guessed, so there is no inference
 * to retract. Without this, `P·Norm(P)` with `P: tuple<integer, integer>`
 * was typed `tuple<integer, integer>` from argument types, while the same
 * product of declared symbols was typed `tuple<real, real>`, and the value
 * `(√2, √2)` of `f((1, 1))` for `f := P ↦ P·Norm(P)` contradicted the
 * first type.
 */
function isDeclaredScalarNumberOperand(
  d: OperandDescriptor,
  engine: PureEngineView
): boolean {
  if (isNumericTupleType(d.type)) return false;
  if (!factsOf(d.type).belowNumber) return false;
  if (d.structureOf === undefined) return true;
  const s = d.structureOf();
  if (s === undefined) return false;
  if (s.kind === 'number') return true;
  if (s.kind === 'symbol') return s.inferred !== true;
  if (s.kind === 'application') {
    const def = engine.lookupDefinition(s.head);
    if (def?.operator !== undefined) return !def.operator.inferredSignature;
    const valueDef = def?.value;
    return valueDef !== undefined && !valueDef.inferredType;
  }
  return false;
}

/**
 * The type that a scalar factor of a product contributes to the cells of a
 * collection (or to the components of a point) that the product scales, or
 * `undefined` when the factor is not read as a scalar number.
 *
 * A factor whose number type the user stated contributes that type
 * (`isDeclaredScalarNumberOperand`). A factor whose number type was only
 * inferred, or whose type is `unknown`, can hold any number at run time, so
 * it contributes `number`: with `L: list<integer>` and `u` inferred
 * `number`, `L·u` is `[0.5, 1]` when `L` is `[1, 2]` and `u` is `0.5`, and
 * its type must have `number` cells. When such a factor was left out, the
 * product kept the cell type of the collection (`list<integer>`), which does
 * not hold that value (ROADMAP CE-481).
 */
function scalarFactorCellType(
  d: OperandDescriptor,
  engine: PureEngineView
): Type | undefined {
  if (isDeclaredScalarNumberOperand(d, engine)) return d.type;
  if (resolveTypeAlias(d.type) === 'unknown' || factsOf(d.type).belowNumber)
    return 'number';
  return undefined;
}

/** `scalarFactorCellType` of each factor, or `undefined` when one of the
 * factors is not read as a scalar number. */
function scalarFactorCellTypes(
  ds: ReadonlyArray<OperandDescriptor>,
  engine: PureEngineView
): Type[] | undefined {
  const result: Type[] = [];
  for (const d of ds) {
    const t = scalarFactorCellType(d, engine);
    if (t === undefined) return undefined;
    result.push(t);
  }
  return result;
}

/**
 * Whether an operand of arithmetic is a symbol of type `unknown`, one that
 * no inference reached: `ce.symbol('x').add(1)`, a `subs()` result, or a
 * Document row `b = a`, whose type is fixed. Such a symbol can hold any
 * number, and arithmetic reads it as `number`: a join of types drops
 * `unknown`, which typed `x + 1` as an `integer` and the cells of
 * `b·[1, 2, 3]` as `integer`. Any other operand of type `unknown` keeps it:
 * an element of a `list<unknown>` on the derivation route may be a list
 * (with `d(a) := a[1] + a[2]`, `d([[1, 2], [3, 4]])` is `[4, 6]`), and a
 * recursive call whose result type is still being derived
 * (`P(n - 1) + [1, 2]`) must not widen the fixed point.
 */
function isUnknownSymbolOperand(d: OperandDescriptor): boolean {
  return (
    resolveTypeAlias(d.type) === 'unknown' &&
    d.structureOf?.()?.kind === 'symbol'
  );
}

/**
 * The type that a scalar operand of a sum or a product gives to the cells of
 * the collection beside it (`absorbScalarsIntoCells`): `number` for a symbol
 * of type `unknown` (`isUnknownSymbolOperand`), and its own type otherwise.
 */
function scalarOperandCellType(d: OperandDescriptor): Type {
  return isUnknownSymbolOperand(d) ? 'number' : d.type;
}

/**
 * A type that is statically a list of points of any rank: a list of points
 * (`list<tuple<…>>`), a matrix of points (`matrix<tuple<…>^(2x2)>`), or a list
 * of such lists (`list<list<tuple<…>>>`). A cell can also be a union of
 * tuple types (points whose components have different types).
 *
 * `cell` is the point type, `rank` the number of list levels, and
 * `withCell` gives the same shape with another point type.
 */
type PointNest = {
  cell: Type;
  rank: number;
  withCell: (cell: Type) => Type;
};

function pointNestOf(t0: Type, seen?: AliasDescent): PointNest | undefined {
  // The alias unfolds under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias (`type alias nest = list<nest> | integer`)
  // stops when it reaches itself again, and the walk then answers
  // `undefined` (not a nest of points), so the caller declines. Without the
  // guard the walk overflows the stack.
  const unfolded = unfoldAliasOnDescent(t0, seen);
  if (unfolded === undefined) return undefined;
  const t = unfolded.type;
  if (typeof t === 'string') return undefined;
  if (t.kind !== 'list' && t.kind !== 'indexed_collection') return undefined;
  const element = unfoldAliasOnDescent(t.elements, unfolded.seen);
  if (element === undefined) return undefined;
  const elt = element.type;
  const isPoint = (x: Type): boolean =>
    typeof x !== 'string' &&
    (x.kind === 'tuple' ||
      (x.kind === 'union' &&
        x.types.every((arm) => {
          const r = resolveTypeAlias(arm);
          return typeof r !== 'string' && r.kind === 'tuple';
        })));
  // A tensor of unknown rank (`tensor<U>`, whose `dimensions` is `null`)
  // has no rank to count, so it is not a nest of points.
  if (t.kind === 'list' && t.dimensions === null) return undefined;
  const dims = t.kind === 'list' ? (t.dimensions?.length ?? 1) : 1;
  // Another point type takes the same shape: the dimensions of a
  // dimensioned list when a point cell may carry them, nested plain lists
  // of the same rank otherwise (`shapedOrPlainListType`).
  const withCell = (c: Type): Type =>
    t.kind === 'list' && t.dimensions
      ? shapedOrPlainListType(c, t.dimensions)
      : { ...t, elements: c };
  if (isPoint(elt)) return { cell: elt, rank: dims, withCell };
  if (dims > 1) return undefined;
  const inner = pointNestOf(elt, element.seen);
  if (inner === undefined) return undefined;
  return {
    cell: inner.cell,
    rank: inner.rank + 1,
    withCell: (c) => ({ ...t, elements: inner.withCell(c) }),
  };
}

/** The type of a sum of lists of points of different ranks: the shape of the
 * deepest list, as for lists of numbers (`pairedListsType()`), with the join of
 * the point types as its cell. `undefined` when an operand is not a list of
 * points, or when the ranks are equal. */
function pairedPointListsType(types: ReadonlyArray<Type>): Type | undefined {
  const nests: PointNest[] = [];
  for (const t of types) {
    const nest = pointNestOf(t);
    if (nest === undefined) return undefined;
    nests.push(nest);
  }
  const deepest = nests.reduce((a, b) => (b.rank > a.rank ? b : a));
  if (nests.every((x) => x.rank === deepest.rank)) return undefined;
  return deepest.withCell(widenAll(nests.map((x) => x.cell)) as Type);
}

/**
 * The arms of a type that is a union of points and lists of points
 * (`list<tuple<E, E>> | tuple<E, E>`, the type a host gives a value that is a
 * point or a list of points), or `undefined` for any other type. Every arm
 * must be a tuple or a nest of points (`pointNestOf`).
 */
function pointOrPointListArms(t0: Type): Type[] | undefined {
  const t = resolveTypeAlias(t0);
  if (typeof t === 'string' || t.kind !== 'union') return undefined;
  const arms = t.types.map((arm) => resolveTypeAlias(arm));
  const ok = arms.every(
    (arm) =>
      (typeof arm === 'object' && arm.kind === 'tuple') ||
      pointNestOf(arm) !== undefined
  );
  return ok ? arms : undefined;
}

/** The largest number of arm combinations that
 * `armwisePointUnionType` types one by one. */
const MAX_POINT_UNION_COMBINATIONS = 16;

/**
 * The type of a sum or a product with an operand that is a union of points
 * and lists of points (`pointOrPointListArms`), typed arm by arm: `typeOf`
 * is called for each combination of the arms of such operands, with every
 * other operand as it is, and the answers are joined as a union.
 *
 * The rules for one point and for one list of points keep the components of
 * the operands when they are on the extended real line
 * (`real | signed_infinity | nan`). The join of the whole union widens such
 * a component to `infinity | nan | real`, and `infinity` admits the complex
 * infinity, which no sum or product of such components has: with
 * `P: list<tuple<E, E>> | tuple<E, E>` for that `E`, the arm-by-arm typing
 * makes `2P`, `P + P` and `(6, 0) + P` of the type of `P`, as `-P` and `P/2`
 * are.
 *
 * `undefined` when no operand is such a union, when there are more than
 * `MAX_POINT_UNION_COMBINATIONS` combinations, or when `typeOf` gives no
 * type, `error` or `never` for a combination: the caller then types the
 * operation as before, with the join of the whole union. That type is wider
 * but still holds every value: with a union of two arms, a sum of five
 * such terms (32 combinations) has `infinity | nan | real` components.
 */
function armwisePointUnionType(
  ops: ReadonlyArray<OperandDescriptor>,
  typeOf: (ops: ReadonlyArray<OperandDescriptor>) => Type | undefined
): Type | undefined {
  const armsPerOperand = ops.map((x) => pointOrPointListArms(x.type));
  if (armsPerOperand.every((arms) => arms === undefined)) return undefined;
  let combinations = 1;
  for (const arms of armsPerOperand) combinations *= arms?.length ?? 1;
  if (combinations > MAX_POINT_UNION_COMBINATIONS) return undefined;
  const results: Type[] = [];
  const chosen: OperandDescriptor[] = [...ops];
  const visit = (i: number): boolean => {
    if (i === ops.length) {
      const r = typeOf(chosen);
      if (r === undefined || r === 'error' || r === 'never') return false;
      results.push(r);
      return true;
    }
    const arms = armsPerOperand[i];
    if (arms === undefined) return visit(i + 1);
    for (const arm of arms) {
      chosen[i] = describeType(arm, ops[i].facts.closed);
      if (!visit(i + 1)) return false;
    }
    chosen[i] = ops[i];
    return true;
  };
  if (!visit(0)) return undefined;
  return reduceType({ kind: 'union', types: results });
}

/**
 * True when each type of `points` is one tuple type, and two of them have
 * different arities. Such points have no sum: `(1, 2) + (1, 2, 3)` evaluates
 * to an `incompatible-type` error. A union of tuple types (a point whose
 * arity is not known) gives `false`.
 */
function pointAritiesDiffer(points: ReadonlyArray<Type>): boolean {
  const arities = new Set<number>();
  for (const p of points) {
    const t = resolveTypeAlias(p);
    if (typeof t === 'string' || t.kind !== 'tuple') return false;
    arities.add(t.elements.length);
  }
  return arities.size > 1;
}

/**
 * The component-wise sum type of operands that are ALL tuples of one arity,
 * or `undefined` when the operands are not that shape (a non-tuple operand,
 * or tuples of different arities).
 *
 * At each position the component types combine the way `addTypeOnTypes`
 * combines whole operands: a list-shaped component absorbs the scalar
 * components at that position into its cells (`number + list<number>` is
 * `list<number>`), and scalar-only positions widen. The result keeps the
 * tuple kind, with the component names dropped: a sum has no field names to
 * preserve.
 *
 * All-scalar tuples take this path too. Widening the whole tuple types
 * instead answers a UNION when neither operand's type contains the other's:
 * `(a, b, 2) + (0, 0, 0.8)` with `a`, `b` real widened
 * `tuple<real, real, integer>` against `tuple<integer, integer, real>` to
 * the union of the two, a type no evaluated value has (the value is
 * `(a, b, 2.8)`, a `tuple<real, real, real>`), and a consumer that sizes a
 * value by its type — the shader targets' component count — read no point
 * there. The per-position widen is the exact type.
 */
function tupleComponentwiseAddType(
  args: ReadonlyArray<OperandDescriptor>
): Type | undefined {
  const tuples: TupleType[] = [];
  for (const x of args) {
    const t = resolveTypeAlias(x.type);
    if (typeof t === 'string' || t.kind !== 'tuple') return undefined;
    tuples.push(t);
  }
  const arity = tuples[0].elements.length;
  if (tuples.some((t) => t.elements.length !== arity)) return undefined;
  const isListShaped = (t: Type): boolean => {
    const r = resolveTypeAlias(t);
    return (
      r === 'list' ||
      (typeof r !== 'string' &&
        (r.kind === 'list' || r.kind === 'indexed_collection'))
    );
  };
  const elements: NamedElement[] = [];
  for (let i = 0; i < arity; i++) {
    const components = tuples.map((t) =>
      stripNumericRanges(t.elements[i].type)
    );
    const lists = components.filter(isListShaped);
    if (lists.length === 0) {
      // An `unknown` component stays `unknown`: the join drops `unknown` in
      // favour of the other type, but a component nothing is known about
      // (a helper declared `-> unknown`) may hold a list at run time, and
      // reporting the other operand's `number` for the position would let a
      // scalar-only lowering read it. (The `Add` and `Multiply` type handlers
      // have already typed a free symbol that a point literal writes out as
      // a `number`: `withFreeComponentsAsNumbers`.)
      if (components.some((c) => c === 'unknown')) {
        elements.push({ type: 'unknown' });
        continue;
      }
      // A sum is not closed over `imaginary` (`i + (−i) = 0` is real, and
      // `1 + i` is neither real nor imaginary): each imaginary member of the
      // join is `complex` — the same repair the scalar tail of
      // `addTypeOnTypes` applies, and `absorbScalarsIntoCells` applies to a
      // cell. Components on the extended real line that may be infinite are
      // then typed as a scalar sum of them is (`signedInfinitySum`): the
      // join (and `stripNumericRanges` before it) widens `+oo | -oo` to
      // `infinity`, which admits the complex infinity, so a sum of two
      // `tuple<real | signed_infinity | nan, …>` points was not a
      // `tuple<real | signed_infinity | nan, …>`. The rule reads the
      // component types as declared, before the strip.
      elements.push({
        type: signedInfinitySum(
          tuples.map((t) => describeType(t.elements[i].type)),
          closeImaginaryUnderArithmetic(widen(...components) as Type)
        ),
      });
      continue;
    }
    const scalars = components.filter((c) => !isListShaped(c));
    // Two or more list components at this position are added cell by cell,
    // and that combination of cells is not closed over `imaginary` either.
    elements.push({
      type: absorbScalarsIntoCells(widen(...lists), scalars, {
        combinesCells: lists.length > 1,
      }),
    });
  }
  return { kind: 'tuple', elements };
}

/**
 * The operand descriptor with any FUNCTION, STRING or CHARACTER arm dropped
 * from a union type.
 *
 * An arithmetic parameter is `number`, and the boxing seam admits an operand
 * typed `function | number` provisionally (its number arm overlaps the
 * parameter; a function value would be refused at evaluation). The result
 * type of the arithmetic must then come from the number arm alone: with the
 * union passed through, `Add(f(u), 1)` for `f: (T) -> T where T: number |
 * function` typed `function | number`, a type no sum can have. A string arm
 * is dropped for the same reason: a string operand is refused at evaluation
 * (`Add("a", 1)` is an `incompatible-type` error), yet with the union passed
 * through, an operand typed `number | string` made the sum `number | string`,
 * and one typed `list<unknown> | string` (a string-preserving operator such
 * as `RotateLeft` applied to a bare `indexed_collection`) made it
 * `list<string> | string`. A character arm is dropped for the same reason:
 * the type `character` is not a subtype of `string`, so the string test does
 * not remove it, but a character operand is refused at evaluation exactly as
 * a string operand is. Character arms are common: a symbol used at a string
 * parameter is inferred `character | string`, and the index of `At` is typed
 * `boolean | character | indexed_collection | number | string`, so without
 * this an operand typed `number | character` made the sum
 * `number | character`. A union with no other arm is left as it is — the
 * seam's own rejection covers it.
 */
function withoutNonArithmeticArms(x: OperandDescriptor): OperandDescriptor {
  const t = x.type;
  if (typeof t === 'string' || t.kind !== 'union') return x;
  // An application typed by a top type beside collections
  // (`topTypeBesideAbsence`: `g(x)[1]` is `list<unknown> | unknown` for
  // `g: (unknown) -> list<unknown>`) is read as its top type: its value can
  // be any number, a list or a point. Read by its `list<unknown>` arm, the
  // sum `g(x)[1] + 1` was typed as a list of integers, which the value `1.5`
  // at `x = 0.5` is not.
  const top =
    operandChildren(x) !== undefined && topTypeBesideAbsence(t) !== undefined;
  const kept = t.types.filter(
    (arm) =>
      !isSubtype(arm, 'function') &&
      !isSubtype(arm, 'string') &&
      !isSubtype(arm, 'character') &&
      !(top && isSubtype(arm, 'collection'))
  );
  if (kept.length === 0 || kept.length === t.types.length) return x;
  const type: Type =
    kept.length === 1 ? kept[0] : { kind: 'union', types: kept };
  // A synthetic descriptor for the narrowed type (a spread of the source
  // would copy no facts: they are getters on a class instance), keeping the
  // source's structural view.
  return { ...describeType(type, x.facts.closed), structureOf: x.structureOf };
}

/**
 * The scalar a term contributes to each cell of a sum: the term's type for a
 * scalar, the element type of a `list` or `indexed_collection` term,
 * `undefined` for any other shape.
 */
function sumCellType(t0: Type): Type | undefined {
  const t = resolveTypeAlias(t0);
  if (
    typeof t === 'object' &&
    (t.kind === 'list' || t.kind === 'indexed_collection')
  )
    return t.elements;
  return isSubtype(t, 'number') ? t : undefined;
}

/**
 * The type of a sum whose terms (whose cells, for a list term) are all on the
 * extended real line, with or without a `nan` arm, when at least one of them
 * may be infinite. Such a sum is an extended real or NaN, never a complex
 * value, so it is typed `real | +oo | -oo` (user decision 2026-09-25: a host
 * reads `number` and `infinity` as possibly complex). The join that types a
 * sum widens the signed infinities to `infinity`, and two infinite terms to
 * `number`, because it does not look at the other terms. The rules:
 * - no finite arm when a term is provably `±∞` (`∞ + y` is never finite);
 * - a `nan` arm when a term has one, or when two terms may be infinite
 *   (`+∞ + −∞` is NaN; `∞ + y` is NaN at `y = −∞`).
 * The shape of `result` (a list, an indexed collection, or a union of those
 * for a sum of two collections) is kept, and its cell type is replaced.
 * `result` is returned unchanged when a term is not an extended real, or when
 * no term may be infinite.
 */
function signedInfinitySum(
  ops: ReadonlyArray<OperandDescriptor>,
  result: Type
): Type {
  const cells = ops.map((x) => sumCellType(x.type));
  const infinities: Type[] = [
    { kind: 'value', value: Infinity },
    { kind: 'value', value: -Infinity },
  ];
  const extended: Type = {
    kind: 'union',
    types: ['real', 'nan', ...infinities],
  };
  if (cells.some((c) => c === undefined || !isSubtype(c, extended)))
    return result;
  const finite: Type = { kind: 'union', types: ['real', 'nan'] };
  const infinite = cells.filter((c) => !isSubtype(c!, finite)).length;
  if (infinite === 0) return result;
  const provablyInfinite = cells.some((c) =>
    isSubtype(c!, { kind: 'union', types: ['nan', ...infinities] })
  );
  const hasNaN =
    infinite >= 2 ||
    cells.some(
      (c) => !isSubtype(c!, { kind: 'union', types: ['real', ...infinities] })
    );
  const cell = reduceType({
    kind: 'union',
    types: [
      ...(provablyInfinite ? [] : ['real' as Type]),
      ...infinities,
      ...(hasNaN ? ['nan' as Type] : []),
    ],
  });
  const reshape = (t: Type): Type => {
    if (typeof t === 'object') {
      if (t.kind === 'list' || t.kind === 'indexed_collection')
        return { ...t, elements: cell };
      // A sum of two collections can be typed as the union of their
      // collection types (`indexed_collection<…> | list<…>`).
      if (
        t.kind === 'union' &&
        t.types.every(
          (x) =>
            typeof x === 'object' &&
            (x.kind === 'list' || x.kind === 'indexed_collection')
        )
      )
        return reduceType({ kind: 'union', types: t.types.map(reshape) });
    }
    return cell;
  };
  return reshape(resolveTypeAlias(result));
}

/**
 * The type of a sum of tensors of different ranks whose shapes nest, or
 * `undefined` when the types are not all tensors with a dimension list, have
 * one rank, or have shapes that do not nest.
 *
 * Such a sum adds element by element along the first axes (element `i` of a
 * vector to row `i` of a matrix: `[1, 2] + [[1, 2, 3], [4, 5, 6]]` is
 * `[[2, 3, 4], [6, 7, 8]]`), so the value has the shape of the deepest
 * tensor, and its cells join the cells of every tensor. An open length
 * (`-1`) takes the length that another tensor states on the same axis,
 * since a value with another length is an `incompatible-dimensions` error.
 * The join of the types (`vector<integer^2> | matrix<integer^(2x3)>`)
 * holds the value but says less.
 */
function nestedTensorSumType(types: ReadonlyArray<Type>): Type | undefined {
  const tensors: ListType[] = [];
  for (const t of types) {
    const r = resolveTypeAlias(t);
    if (typeof r !== 'object' || r.kind !== 'list' || !r.dimensions)
      return undefined;
    tensors.push(r);
  }
  const rank = Math.max(...tensors.map((t) => t.dimensions!.length));
  if (tensors.every((t) => t.dimensions!.length === rank)) return undefined;
  const dims: number[] = [];
  for (let j = 0; j < rank; j++) {
    let n = -1;
    for (const t of tensors) {
      const d = t.dimensions![j];
      if (d === undefined || d < 0) continue;
      if (n >= 0 && n !== d) return undefined;
      n = d;
    }
    dims.push(n);
  }
  return {
    kind: 'list',
    elements: widenAll(tensors.map((t) => t.elements)) as Type,
    dimensions: dims,
  };
}

/**
 * The result type of `Add` for operands described by their types and facts.
 * This is the only implementation of the `Add` result type: the type handler
 * `addTypeHandler` calls it, and so do the handlers of the operators that
 * build a sum.
 */
function addTypeOnTypes(
  args: ReadonlyArray<OperandDescriptor>,
  engine: PureEngineView
): Type {
  if (args.length === 0) return 'integer'; // = 0
  if (args.length === 1) return args[0].type;
  // A point beside a term whose value may be a list of any depth
  // (`pointPartnerShape`): an element read `L[1]` of a `list<unknown>`, or
  // the open form of an element-wise application over one. The term may
  // be a point, which gives a point, or a list of points of any depth,
  // which gives a list of points of the same shape: with
  // `L := [[(1, 2), (3, 4)]]`, `(x, y) + L[1]` is
  // `[(x + 1, y + 2), (x + 3, y + 4)]`. The components of such a term can
  // be any number, so the components of the sum are `number`. The join
  // below is neutral in `unknown`, and typed the sum as one point. (A
  // number beside a point has no sum, and evaluates to an error.) A term
  // typed `broadcastable<Q>` for a point type `Q` (the product of a point
  // and a `broadcastable<number>`) is a point or a tensor of points, and the
  // sum is a `broadcastable` of the sum of the points: the join below typed
  // it as the union of the two types, `broadcastable<Q> | tuple<…>`, which
  // claims a point where the value is a list of points. Before the branch
  // for cells of unknown type, which types the sum with a
  // `broadcastable<unknown>` (`-L[1]`) as a `broadcastable<number>`.
  {
    const isPoint = (x: Type): boolean => {
      const r = resolveTypeAlias(x);
      return r === 'tuple' || (typeof r === 'object' && r.kind === 'tuple');
    };
    const pointsOfTensor = (x: OperandDescriptor): Type | undefined => {
      const r = resolveTypeAlias(x.type);
      return typeof r === 'object' &&
        r.kind === 'broadcastable' &&
        isPoint(r.elements)
        ? resolveTypeAlias(r.elements)
        : undefined;
    };
    const points: Type[] = [];
    const shapes: PointPartner['shape'][] = [];
    let hasPoint = false;
    let open = false;
    for (const x of args) {
      if (isPoint(x.type)) {
        hasPoint = true;
        points.push(resolveTypeAlias(x.type));
        continue;
      }
      const cells = pointsOfTensor(x);
      if (cells !== undefined) {
        points.push(cells);
        shapes.push('tensor');
        continue;
      }
      const p = pointPartnerShape(x);
      if (p?.shape !== 'any-depth' && p?.shape !== 'list-any-depth') {
        shapes.length = 0;
        break;
      }
      open = true;
      shapes.push(p.shape);
    }
    if (hasPoint && shapes.length > 0) {
      const sum =
        points.length === 1
          ? points[0]
          : tupleComponentwiseAddType(points.map((t) => describeType(t)));
      if (sum !== undefined) {
        const widened = open
          ? (mapProductCells(stripNumericRanges(sum), (c) =>
              widen(c, 'number')
            ) ?? sum)
          : sum;
        return withFloatRationalCellsAsReal(
          args,
          pointShapedResultType(closeImaginaryPointComponents(widened), shapes)
        );
      }
    }
  }
  // A term with cells of unknown type and an unknown shape (see
  // `hasUnknownBroadcastCells`): before the tuple, tensor and collection
  // branches, which would fold it into the cells of a list as a scalar.
  if (args.some(hasUnknownBroadcastCells))
    return broadcastableResultTypeOfOperands(args);
  // Numeric tuples (points/vectors) add component-wise, preserving the tuple
  // type. Handled before the NaN/finiteness early-returns: a tuple is not a
  // finite number, which would otherwise collapse the result to `number`.
  if (args.some((x) => typeCouldBeNumericTuple(x.type))) {
    // A numeric tuple beside a scalar number, or beside a list of numbers,
    // has no sum: `canonicalAdd` (`arithmetic-add.ts`) rejects `(1, 2) + 3`
    // and `(0, 1) + [10, 20]` at boxing with `incompatible-type`. A route
    // that asks this handler about the pair without boxing it (a declared
    // signature typed from argument types; a scalar-or-collection union
    // typed arm by arm, `armwiseUnionBroadcastResultType`) gets the same
    // answer. Before this the pair widened to `number | tuple<…>`, and the
    // tuple arm of `V + 1` for `V: tuple<number, number> | list<number>`
    // claimed an `integer` value no sum has. As at boxing, the scalar or the
    // list must be one the user STATED (a literal, a declared symbol, a
    // declared result): a number type that was only inferred from a use
    // (`q` in `q ↦ q + (1, 2)`), or computed by a broadcasting operator over
    // such an operand (`-q`, `2q`), may still hold a tuple and is not
    // rejected (Tycho item 241).
    if (
      args.some((x) => isPointCarrierOperand(x)) &&
      args.some(
        (x) =>
          isProvenScalarNumberOperand(x, engine) ||
          isDeclaredNumberListOperand(x)
      )
    )
      return 'error';
    // A point beside an operand whose every value is a number or a tensor of
    // numbers (`isDeclaredNumberTensorOperand`) is not rejected at boxing,
    // and the evaluation maps over a tensor: `(x, y) + b` is one error for a
    // number `b`, a tensor of errors for a tensor `b`, and `[]` for `b = []`.
    // `broadcastable<error>` holds each of these values.
    if (
      args.some((x) => isPointCarrierOperand(x)) &&
      args.some((x) => isDeclaredNumberTensorOperand(x, engine))
    )
      return { kind: 'broadcastable', elements: 'error' };
    // An operand that is a point or a list of points
    // (`list<tuple<…>> | tuple<…>`): the sum is typed for each arm, by the
    // branches below (`armwisePointUnionType`).
    const armwise = armwisePointUnionType(args, (o) =>
      addTypeOnTypes(o, engine)
    );
    if (armwise !== undefined) return armwise;
    // A point BROADCAST over a list of points: the sum is a list of points,
    // not the union `list<tuple<…>> | tuple<…>` the widen below reports. A
    // matrix of points (a list of points of rank 2 or more) gives a matrix
    // of points of the same shape: `[[(1, 2), (3, 4)], [(5, 6), (7, 8)]] +
    // (1, 1)` is a 2×2 matrix of points.
    const pointLists = args.filter(
      (x) =>
        !typeCouldBeNumericTuple(x.type) && pointNestOf(x.type) !== undefined
    );
    if (
      pointLists.length > 0 &&
      args.every(
        (x) =>
          typeCouldBeNumericTuple(x.type) || pointNestOf(x.type) !== undefined
      )
    ) {
      // The points are added component by component, which is not closed
      // over `imaginary` (`(i, i) + (-i, -i)` is `(0, 0)`), so each component
      // of the joined point type is closed (`closeImaginaryPointComponents`).
      const points = args.map((x) =>
        typeCouldBeNumericTuple(x.type)
          ? numericTupleArms(x.type)
          : pointNestOf(x.type)!.cell
      );
      // When each operand gives one tuple type, the cell is the sum of the
      // point types component by component, as for a sum of two points
      // (`tupleComponentwiseAddType`). The join of the point types widens a
      // component `real | signed_infinity | nan` to `infinity | nan | real`,
      // and `infinity` admits the complex infinity, which no sum of such
      // components has: with `L: list<tuple<E, E>>` for that `E`, `L + (1, 1)`
      // was not a `list<tuple<E, E>>`. A point type that is a union of tuples
      // is left to the join.
      //
      // Points of different arities have no sum (`pointAritiesDiffer`), so
      // each cell is an error, and the sum is typed `error` as the broadcast
      // lift types a list whose every cell is rejected
      // (`broadcast-lift-type.ts`): the empty list, whose sum is `[]`, is
      // left out, as it is there.
      if (pointAritiesDiffer(points)) return 'error';
      const cell =
        tupleComponentwiseAddType(points.map((t) => describeType(t))) ??
        closeImaginaryPointComponents(
          widenAll(points.map((t) => stripNumericRanges(t))) as Type
        );
      // The operand of highest rank gives the shape.
      const deepest = pointLists
        .map((x) => pointNestOf(x.type)!)
        .reduce((a, b) => (b.rank > a.rank ? b : a));
      if (deepest.rank > 1)
        return withFloatRationalCellsAsReal(args, deepest.withCell(cell));
      // Only the TUPLE arms of a point operand reach the cell: a
      // point-or-point-list operand (`tuple<…> | list<tuple<…>>`) beside a
      // list of points sums to a list of points whichever arm it holds, and
      // widening its whole union into the cell nested the list arm
      // (`list<list<tuple<…>> | tuple<…>>`). A mixed collection arm
      // (`indexed_collection<number | tuple<…>>`) lands in the sibling's
      // cells like every other arm — the reading a scalar-or-list union
      // beside a definite collection already has — so only its tuple shape
      // reaches the cell; a number it may hold sums with a point to an
      // error the value path reports per cell, which no static type spells.
      return withFloatRationalCellsAsReal(args, broadcastResultType(cell));
    }
    // Tuples of the same arity add COMPONENT-WISE, and a component that is a
    // list broadcasts against the other operands' components at that
    // position: `(g_x, g_y) + (L, L₂)` evaluates to the tuple
    // `(g_x + L, g_y + L₂)` — a tuple of two lists. `widen` does not see
    // positions, so it reported the union
    // `tuple<list<number>, list<number>> | tuple<number, number>`, a type no
    // evaluated value ever has; a consumer that routes on the type (a layout
    // classifier over the JavaScript compile target's output) cannot admit a
    // union of two layouts (Tycho item 246). The same union came out of two
    // all-scalar tuples whose component types cross (`tuple<real, real,
    // integer>` plus `tuple<integer, integer, real>`), so every same-arity
    // tuple sum takes this branch; `tupleComponentwiseAddType` says why.
    const componentwise = tupleComponentwiseAddType(args);
    if (componentwise !== undefined)
      return withFloatRationalCellsAsReal(args, componentwise);
    // Points of different arities have no sum (`pointAritiesDiffer`): the
    // join typed `(1, 2) - (1, 2, 3)` as the union of the two tuple types.
    if (pointAritiesDiffer(args.map((x) => x.type))) return 'error';
    // An operand that is not a point and whose number type the user did not
    // state (`unknown`, or a number type inferred from a use) can hold a
    // point at run time, and its components can be any number: with
    // `q: unknown`, `(1, 2) + q` is `(1.5, 2.5)` when `q` is `(0.5, 0.5)`.
    // The join is neutral in `unknown`, and it kept the integer components
    // of the point. So the numeric components of each point are widened to
    // `number`, as the scalar and the list routes widen their cells.
    //
    // Such an operand adds no arm of its own to the sum: a number beside a
    // point has no sum (the evaluation is an `incompatible-type` error), so
    // the value is a point when the operand holds one. With `y: unknown`,
    // `(1, 2) + y` is typed `tuple<number, number>`, as `(1, 2)·y` is. The
    // join kept the operand's `number`, and typed the sum
    // `number | tuple<number, number>` (CE-1319).
    const isOpaque = (x: OperandDescriptor): boolean =>
      !typeCouldBeNumericTuple(x.type) &&
      (x.type === 'unknown' ||
        (factsOf(x.type).belowNumber &&
          !isProvenScalarNumberOperand(x, engine)));
    const opaque = args.some(isOpaque);
    return widenAll(
      args
        .filter((x) => !isOpaque(x))
        .map((x) => {
          const t = stripNumericRanges(x.type);
          if (!opaque || !typeCouldBeNumericTuple(t)) return t;
          return mapProductCells(t, (c) => widen(c, 'number')) ?? t;
        })
    );
  }
  // Element-wise sum of a single tensor (vector/matrix) with scalars keeps
  // the tensor's shape/type.
  const tensors = args.filter((x) => isTensorOperand(x));
  if (tensors.length === 1) {
    const others = args.filter((x) => !isTensorOperand(x));
    // Only SCALAR co-operands fold into the cells: a collection-TYPED
    // co-operand is a sibling collection, not a cell contributor.
    if (
      others.every(
        (x) =>
          !isLinearAlgebraCollectionType(x.type) &&
          !isBroadcastCollectionTypeOf(x.type)
      )
    )
      return withFloatRationalCellsAsReal(
        args,
        absorbScalarsIntoCells(
          tensors[0].type,
          others.map(scalarOperandCellType)
        )
      );
  }
  // Collection-typed operands widen to the collection type. Handled before
  // the NaN/finiteness early-returns for the same reason as the tuple branch.
  if (args.some((x) => isLinearAlgebraCollectionType(x.type))) {
    const isBroadcastShaped = (x: OperandDescriptor) =>
      isFixedShapeCollectionType(x.type) || isBroadcastCollectionTypeOf(x.type);
    const shaped = args.filter(isBroadcastShaped);
    // A symbol of type `unknown` is a scalar term too
    // (`isUnknownSymbolOperand`): `b - [1, 2, 3]` is `b + (-[1, 2, 3])`.
    if (
      shaped.length > 0 &&
      args.every(
        (x) =>
          isBroadcastShaped(x) ||
          factsOf(x.type).belowNumber ||
          isUnknownSymbolOperand(x)
      )
    ) {
      const siblings = shaped.map((x) =>
        stripNumericRanges(broadcastSiblingType(x.type))
      );
      const join = widenAll(siblings) as Type;
      let collected =
        nestedTensorSumType(siblings) ??
        pairedListsType(siblings) ??
        pairedPointListsType(siblings) ??
        sameRankListsType(
          siblings,
          join,
          shaped.map((x) => unionHasGenuineScalarBranch(x.type))
        ) ??
        join;
      // Lists of points are added point by point, and two points
      // are added component by component (`tupleComponentwiseAddType`). The
      // join of the lists joins their point types, and when neither point
      // type holds the other the cell is their union, which no sum has: with
      // `A: list<tuple<integer, integer, real>>` and
      // `C: list<tuple<real, real, integer>^2>`, `A + C` was typed
      // `list<tuple<integer, integer, real> | tuple<real, real, integer>>`,
      // and its value is a list of `tuple<real, real, real>`. The cell is the
      // component-wise sum of the point types instead. A point type that is
      // a union of tuples is left to the join. The point types are read as
      // declared, before `stripNumericRanges`: the strip widens a component
      // `real | signed_infinity | nan` to `infinity | nan | real`, and
      // `infinity` admits the complex infinity, which no sum of such
      // components has. `tupleComponentwiseAddType` strips the ranges
      // itself after it has read the signed infinities.
      const nests = shaped.map((x) =>
        pointNestOf(broadcastSiblingType(x.type))
      );
      // Lists of points whose points have different arities: each cell is an
      // error (`pointAritiesDiffer`), and the sum is `error`, as for a point
      // beside a list of points above. The join typed `[(1, 2)] + [(3, 4, 5)]`
      // as the union of the two list types.
      if (
        shaped.length > 1 &&
        nests.every((p) => p !== undefined) &&
        pointAritiesDiffer(nests.map((p) => p!.cell))
      )
        return 'error';
      const joined = pointNestOf(collected);
      if (
        shaped.length > 1 &&
        joined !== undefined &&
        nests.every((p) => p !== undefined && p.rank <= joined.rank)
      ) {
        const cell = tupleComponentwiseAddType(
          nests.map((p) => describeType(p!.cell))
        );
        // With no scalar term and a point whose components are all scalar
        // numbers, the component-wise sum is the cell: it already closes
        // each imaginary component, and `absorbScalarsIntoCells` would strip
        // the components again, which widens the signed infinities to
        // `infinity`. A component that is itself a point or a collection is
        // left to `absorbScalarsIntoCells`, which closes the imaginary
        // components at every depth (`tupleComponentwiseAddType` closes only
        // the components of the outer point).
        if (
          cell !== undefined &&
          typeof cell === 'object' &&
          cell.kind === 'tuple' &&
          cell.elements.every((e) => isSubtype(e.type, 'number')) &&
          args.every((x) => isBroadcastShaped(x))
        )
          return withFloatRationalCellsAsReal(args, joined.withCell(cell));
        if (cell !== undefined) collected = joined.withCell(cell);
      }
      const scalars = args.filter((x) => !isBroadcastShaped(x));
      // Two or more collections are added cell by cell (`[i] + [-i]` is
      // `[0]`), so their joined cells are closed like a cell and a scalar.
      return withFloatRationalCellsAsReal(
        args,
        absorbScalarsIntoCells(collected, scalars.map(scalarOperandCellType), {
          combinesCells: shaped.length > 1,
        })
      );
    }
    return widenAll(args.map((x) => stripNumericRanges(x.type)));
  }
  // An operand whose collection-ness is not statically visible makes the sum
  // `broadcastable<T>`. Handled before the NaN/finiteness early-returns for
  // the same reason as the collection branch.
  if (args.some((x) => isPossiblyCollectionTypedOperand(x)))
    return broadcastableResultTypeOfOperands(args);
  // An operand none of whose values is a number has no sum, as the boxing of
  // the same sum says (`incompatible-type`, `canonicalAdd`). A node boxed
  // before its operand got such a type (`c + 1`, then `c` declared
  // `boolean`) is typed as that boxing types it. An operand with a number
  // arm (`boolean | integer`) is not refused, nor is a collection (a
  // `set<number>` keeps the union below).
  if (
    args.some(
      (x) =>
        x.type !== 'unknown' &&
        !typesOverlap(x.type, 'number') &&
        !typesOverlap(x.type, 'collection')
    )
  )
    return 'error';
  if (args.some((x) => provablyNaNOperand(x))) return 'number';
  // (+∞) + (−∞) = NaN: two or more non-finite operands can cancel to NaN.
  const nonFinite = args.filter((x) => operandNonFiniteNumberOnTypes(x));
  if (nonFinite.length >= 2) return 'number';
  if (nonFinite.length === 1) {
    const nf = nonFinite[0];
    if (
      isExtendedRealOperand(nf) &&
      args.every((x) => x === nf || isExtendedRealOperand(x))
    )
      return SIGNED_INFINITY_TYPE;
    return 'number';
  }
  // Ranges and sign exclusions are stripped from the join inputs: a sum does
  // not lie in the union of its terms' ranges. The SOUND bound is recomputed
  // below by interval arithmetic over the operands.
  //
  // A term whose type admits NaN beside other values (`nan | real<0..>`, the
  // type of the square of an element read) is summed WITHOUT its `nan`
  // member, and the member is added back to the result: the sum is NaN when
  // that term is, and otherwise lies in the sum of the ranges. Read with the
  // member in place, the term has no interval at all, so the whole range was
  // dropped: `p² + q²` for `p, q: nan | real` typed `nan | real`, its square
  // root then typed `complex | nan`, and the compiled program carried the
  // distance `√(p² + q²)` as a complex object (Tycho item 332). `Multiply`,
  // `Power` and `Divide` already keep the range of such operands.
  //
  // A symbol typed `unknown` is read as `number`, and any other operand
  // typed `unknown` keeps it (`isUnknownSymbolOperand`). The join is neutral
  // in `unknown`, so such an operand leaves the whole sum `unknown`: with
  // `d(a) := a[1] + 1`, `d([x, x])` is not an `integer` (`d([0.5, 0.5])` is
  // 1.5).
  const unknownSymbol = isUnknownSymbolOperand;
  if (
    args.some(
      (x) =>
        !unknownSymbol(x) &&
        (resolveTypeAlias(x.type) === 'unknown' ||
          topTypeBesideAbsence(x.type) === 'unknown')
    )
  )
    return 'unknown';
  const present = args.map((x) =>
    unknownSymbol(x) ? 'number' : withoutNaN(x.type)
  );
  const hasNaN = present.some(
    (p, i) => !unknownSymbol(args[i]) && p !== args[i].type
  );
  // A sum of rationals is a float when one term is a float literal, and a
  // float that is not an integer is `real` (`−4.0 + 1/3`).
  const widened = widenAll(present.map((p) => stripNumericRanges(p)));
  const t = widened === 'rational' ? rationalTierOf(args) : widened;
  // `imaginary + imaginary` is not closed under addition: the imaginary
  // parts can cancel to 0, which is real, and `1 + i` (an `imaginary |
  // integer` term plus an imaginary one) is neither real nor imaginary. Each
  // imaginary member of the join is `complex`, which covers every sum.
  const closed = closeImaginaryUnderArithmetic(t as Type);
  if (closed !== t)
    return hasNaN
      ? reduceType({ kind: 'union', types: [closed, 'nan'] })
      : closed;
  const ranged = attachInterval(t, foldIntervalsOfTypes(present, addIntervals));
  return hasNaN
    ? reduceType({ kind: 'union', types: [ranged, 'nan'] })
    : ranged;
}

/**
 * The point type `t` (a `tuple`, or a union of tuples) with each imaginary
 * member of each component type replaced by `complex`
 * (`closeImaginaryUnderArithmetic`): the type of a component-wise sum of
 * points, which is not closed over `imaginary`. A union of points is closed
 * arm by arm. Any other type is returned unchanged, and so is a point whose
 * components have no imaginary member (the same object).
 */
function closeImaginaryPointComponents(t: Type): Type {
  if (typeof t === 'string') return t;
  if (t.kind === 'union') {
    const arms = t.types.map((a) => closeImaginaryPointComponents(a));
    return arms.every((a, i) => a === t.types[i])
      ? t
      : reduceType({ kind: 'union', types: arms });
  }
  if (t.kind !== 'tuple') return t;
  const elements = t.elements.map((e) => {
    const type = closeImaginaryUnderArithmetic(e.type);
    return type === e.type ? e : { ...e, type };
  });
  return elements.every((e, i) => e === t.elements[i]) ? t : { ...t, elements };
}

/**
 * The result type of an arithmetic operator whose operand holds a residue
 * class, with the shape of a collection operand: `residue` for `c + d`,
 * `list<residue^2>` for `c · [1, 2]`, `tuple<residue, residue>` for
 * `c + (1, 2)`, `nan | residue` cells when an operand is provably `NaN`
 * (`residueResultType`). The arithmetic handlers compute the shape of a
 * collection result themselves (they are exempt from the generic broadcast
 * lift, `broadcastExemptions: ['collection-result']`), so the shape is read
 * from the operator's own derivation (`numericType`: the type handler of the
 * operator, or `context.derive`) over the operands with each class read as
 * an integer cell: a class scales a list or a point cell by cell, as a
 * number does.
 *
 * The cell type is read from the `resultType` hook of each kind type among
 * the operands (`residueResultType()`, `docs/plans/2026-10-26-value-kinds.md`,
 * section 4.5). `operator` is the operator the hooks are asked for: `'Add'`
 * for `Subtract`, `'Power'` for `Sqrt` and `Root`, which give the type of
 * their implied exponent in `operandTypes`.
 */
function residueShapedResultType(
  ops: ReadonlyArray<OperandDescriptor>,
  engine: PureEngineView,
  numericType: (ops: ReadonlyArray<OperandDescriptor>) => Type | undefined,
  operator: string,
  operandTypes?: ReadonlyArray<Type>
): Type {
  const cell = residueResultType(ops, engine, operator, operandTypes);
  const kinds = kindTypeNames(engine);
  // The shape comes from the operator's own derivation over the operands
  // with each class read as an integer cell: `c · (1, 2)` is a tuple of
  // classes because `Multiply` scales a point, where `Add` of a scalar and
  // a point is an error.
  //
  // An operand typed as a number is read from its type alone, without its
  // structural view. The generic broadcast lift (`Divide` and `Power` are
  // not exempt from it) calls this handler again for one element, with the
  // list operand typed as its cell (`integer`) but with the structural view
  // of the whole list literal. The derivation would then read that view and
  // lift a second time, and the result had one list level too many:
  // `ResidueClass(3, 5) / [1, 2]` was typed `list<list<residue>>`, not
  // `list<residue^2>`. A number operand has no shape, so the shape is the
  // same without the view.
  const placeholders = ops.map((x) =>
    isKindOperand(x, engine)
      ? describeType(
          hasKindArm(x.type, kinds) ? kindAsInteger(x.type, kinds) : 'integer'
        )
      : x.type !== 'never' && isSubtype(x.type, 'number')
        ? describeType(x.type, x.facts.closed)
        : x
  );
  const shaped = withResidueCells(numericType(placeholders) ?? cell, cell);
  // An operand that IS a class (typed `residue`, or holding a `ResidueClass`
  // call in its structure) makes the result a class. An operand that MAY be
  // one (`number | residue`: a parameter typed from a signature that admits
  // a class beside its numbers) may be a number too, and so may the result:
  // the operator's numeric answer over the operands without their `residue`
  // arm is joined in (`u / 2` with `u: integer | residue` is
  // `rational | residue`, not `integer | residue`).
  if (ops.some((x) => isCertainlyResidueClass(x, engine))) return shaped;
  // A number operand is read from its type alone here too, for the reason
  // given for `placeholders` above.
  const numeric = ops.map((x) =>
    hasKindArm(x.type, kinds)
      ? describeType(withoutKindArmsDeep(x.type, kinds))
      : x.type !== 'never' && isSubtype(x.type, 'number')
        ? describeType(x.type, x.facts.closed)
        : x
  );
  const alternative = numericType(numeric);
  return alternative === undefined ? shaped : widen(shaped, alternative);
}

/**
 * Whether the operand is a kind value (a residue class) for certain: its
 * type is a kind type (an absent or `NaN` arm beside it aside), or its
 * structure holds a call of a kind head or a symbol whose value holds one
 * (`isKindOperand` with a type that does not name a kind type).
 */
function isCertainlyResidueClass(
  d: OperandDescriptor,
  engine: PureEngineView
): boolean {
  const kinds = kindTypeNames(engine);
  if (!hasKindArm(d.type, kinds)) return isKindOperand(d, engine);
  // `residue`, `nan | residue`, `list<residue^2>`: nothing but kind values.
  return isUninhabitedWithoutKinds(stripMissingFromType(d.type), kinds);
}

/** `t` with each kind type of `kinds` read as `integer` at every level
 * (`list<residue^2>` is `list<integer^2>`, `integer | residue` is
 * `integer`): the operand of the operator's own derivation, which gives the
 * shape of the result. */
function kindAsInteger(t: Type, kinds: KindTypeNames): Type {
  if (isKindArm(t, kinds)) return 'integer';
  if (typeof t === 'string') return t;
  const asInteger = (x: Type) => kindAsInteger(x, kinds);
  switch (t.kind) {
    case 'union':
      return reduceType({ ...t, types: t.types.map(asInteger) });
    case 'list':
    case 'set':
    case 'collection':
    case 'indexed_collection':
    case 'broadcastable':
      return { ...t, elements: asInteger(t.elements) };
    case 'tuple':
      return {
        ...t,
        elements: t.elements.map((e) => ({
          ...e,
          type: asInteger(e.type),
        })),
      };
    default:
      return t;
  }
}

/** `shape` with every cell replaced by `cell`: a list, a tuple or a union
 * of them keeps its structure, anything else is the cell itself. */
function withResidueCells(shape: Type, cell: Type): Type {
  if (typeof shape === 'string') return cell;
  switch (shape.kind) {
    case 'list':
      return { ...shape, elements: withResidueCells(shape.elements, cell) };
    case 'tuple':
      return {
        ...shape,
        elements: shape.elements.map((e) => ({
          ...e,
          type: withResidueCells(e.type, cell),
        })),
      };
    case 'union':
      return reduceType({
        kind: 'union',
        types: shape.types.map((t) => withResidueCells(t, cell)),
      });
    default:
      return cell;
  }
}

/**
 * The type of the reduction `Sum(L)` (`operator` is `Add`) or `Product(L)`
 * (`Multiply`) of a collection whose elements can be kind values (a list of
 * residue classes): the type of `operator` applied to two elements, by the
 * rules of the kinds (`residueShapedResultType()`,
 * `docs/plans/2026-10-26-value-kinds.md`, section 4.5): `Sum([c1, c2])` is
 * `residue`. A collection that is not provably non-empty can give the
 * neutral element (`0`, `1`), so `integer` is joined in. `undefined` for any
 * other operand: the big-operator rules apply.
 */
function kindReductionType(
  ops: ReadonlyArray<OperandDescriptor>,
  context: TypeHandlerContext,
  operator: 'Add' | 'Multiply'
): Type | undefined {
  if (ops.length !== 1) return undefined;
  const element = collectionElementType(ops[0].type);
  if (
    element === undefined ||
    !hasKindArm(element, kindTypeNames(context.engine))
  )
    return undefined;
  const t = context.derive(operator, [
    describeType(element),
    describeType(element),
  ]);
  if (t === undefined) return undefined;
  const n = ops[0].facts.shape?.[0];
  return n !== undefined && n > 0
    ? t
    : reduceType({ kind: 'union', types: [t, 'integer'] });
}

/**
 * The type of `Product(L)` when the big-operator rules (`bigOpResultType`)
 * answer `t`. When `t` is `number` but an element of the collection can be
 * a list, `unknown` is answered. Examples: a ragged list of matrices and
 * rows, a tensor of rank 4, or a matrix of strings. `number` claimed a
 * number for a product whose value is a list. `Reduce(L, Multiply, 1)` is
 * the canonical form of this product for a constant, or for a variable
 * declared with a collection type. It also answers `unknown` for such
 * elements (`foldResultTypeD()`, `library/collections.ts`).
 *
 * `t` is kept for an operand that is not a collection, and for elements
 * that are not lists (numbers, points). It is also kept when every element
 * is a matrix of one shape that is not square, in a collection known to
 * have two or more elements: the product of two such matrices is an
 * `incompatible-dimensions` error, which a type does not describe. In every
 * other case where an element can be a list, `unknown` is answered:
 * - `Product` multiplies the elements starting from `1`, so a collection of
 *   exactly one such matrix (or of no known length) multiplies to that
 *   matrix;
 * - an element type with several arms can mix shapes that do multiply (a
 *   2x3 and a 3x2 matrix give a 2x2 matrix) or a number and a matrix (`2M`
 *   is a matrix).
 */
function productOfCollectionType(
  ops: ReadonlyArray<OperandDescriptor>,
  t: Type
): Type {
  if (t !== 'number' || ops.length !== 1) return t;
  const element = collectionElementType(ops[0].type);
  if (element === undefined) return t;
  const e = resolveTypeAlias(stripMissingFromType(element));
  const arms = typeof e === 'object' && e.kind === 'union' ? e.types : [e];
  const outer = resolveTypeAlias(ops[0].type);
  // The length from the type's first dimension, or else from the shape of
  // the operand (a literal list has one). An open first axis (a negative
  // dimension) of a typed operand gives no length, so `unknown` is answered.
  const fromType =
    typeof outer === 'object' &&
    outer.kind === 'list' &&
    Array.isArray(outer.dimensions)
      ? outer.dimensions[0]
      : undefined;
  const length =
    fromType !== undefined && fromType >= 0
      ? fromType
      : ops[0].facts.shape?.[0];
  const listArms = arms.filter((arm) => {
    const a = resolveTypeAlias(arm);
    return typeof a === 'object' && a.kind === 'list';
  });
  if (listArms.length === 0) return t;
  // An absent element (a `missing` arm) is not a matrix: `[M, Missing]`
  // multiplies one matrix by an absent cell, which gives a matrix, not an
  // `incompatible-dimensions` error. So `t` is kept only for an element type
  // with no `missing` arm.
  const rawElement = resolveTypeAlias(element);
  const hasMissing =
    rawElement === 'missing' ||
    (typeof rawElement === 'object' &&
      rawElement.kind === 'union' &&
      rawElement.types.some((arm) => resolveTypeAlias(arm) === 'missing'));
  if (!hasMissing && arms.length === 1 && length !== undefined && length >= 2) {
    const a = resolveTypeAlias(listArms[0]);
    const dims =
      typeof a === 'object' && a.kind === 'list' ? a.dimensions : null;
    if (dims?.length === 2 && dims[0] > 0 && dims[1] > 0 && dims[0] !== dims[1])
      return t;
  }
  return 'unknown';
}

/**
 * The operand descriptor `x` of a point arithmetic, with each component of
 * type `unknown` that a `Tuple` literal of the library writes out typed
 * `number` when it is a free symbol or arithmetic over free symbols
 * (`isArithmeticOverFreeSymbolsD`). Any other operand is returned as it is.
 *
 * The arithmetic reads such a component as a number, as the type of a
 * `List` literal reads it, and as the canonical form of `u + 1` infers `u`:
 * `(u, v) + (1, 2)` is `(u + 1, v + 2)` and `2·(u, v)` is `(2u, 2v)`, points
 * of numbers. Without this, the point arithmetic kept the `unknown`
 * components of `(u, v)`. Another component of type `unknown` stays
 * `unknown`, because it may hold a list: a component of a point declared
 * `tuple<unknown, unknown>`, a call `h(x)` for `h: (real) -> unknown`, or a
 * call of a user operator that shadows an arithmetic name (`Sqrt(u)` for a
 * user `Sqrt`). A coordinate of a `PointList` stays `unknown` too: when it
 * holds a list, the `PointList` is a list of points, not one point.
 *
 * A point of such components beside a number has no sum: `(u, v) + 1` is
 * typed `error`, and `2·(u, v) + 1` is an `incompatible-type` error at
 * boxing, as at 0.215.0.
 */
function withFreeComponentsAsNumbers(
  x: OperandDescriptor,
  engine: PureEngineView
): OperandDescriptor {
  const t = resolveTypeAlias(x.type);
  if (
    typeof t === 'string' ||
    t.kind !== 'tuple' ||
    !t.elements.some((e) => e.type === 'unknown')
  )
    return x;
  // Only a `Tuple` literal of the library: a call of a user operator named
  // `Tuple` is described as a tuple literal, but its arguments need not be
  // the components of its value. A `PointList` is not read either: a
  // coordinate that holds a list makes it a list of points.
  const literal = x.structureOf?.();
  if (literal?.kind !== 'tuple' || literal.library !== true) return x;
  const written = literal.elements;
  if (written.length !== t.elements.length) return x;
  let changed = false;
  const elements = t.elements.map((e, i) => {
    if (e.type !== 'unknown') return e;
    const s = written[i].structureOf?.();
    if (
      !(s?.kind === 'symbol' && s.free === true) &&
      !isArithmeticOverFreeSymbolsD(written[i], engine)
    )
      return e;
    changed = true;
    return { ...e, type: 'number' as Type };
  });
  if (!changed) return x;
  return {
    ...describeType({ kind: 'tuple', elements }, x.facts.closed),
    structureOf: x.structureOf,
  };
}

/** The type handler of `Add`, also used by `Subtract`
 * (`subtractTypeHandler`). */
function addTypeHandler(
  ops: ReadonlyArray<OperandDescriptor>,
  context: TypeHandlerContext
): BoxedType | undefined {
  // A free symbol that a point literal writes out is a number component, as
  // in the `Multiply` handler: `(u, v) + (1, 2)` is a point of numbers.
  const asNumbers = (o: ReadonlyArray<OperandDescriptor>) =>
    o.map((x) => withFreeComponentsAsNumbers(x, context.engine));
  return BoxedType.forResult(
    ops.some((x) => isKindOperand(x, context.engine))
      ? residueShapedResultType(
          ops,
          context.engine,
          (o) => addTypeOnTypes(asNumbers(o), context.engine),
          'Add'
        )
      : signedInfinitySum(
          ops,
          addTypeOnTypes(
            asNumbers(ops.map(withoutNonArithmeticArms)),
            context.engine
          )
        ),
    context.engine._typeResolver
  );
}

/**
 * The type handler of `Subtract`: `a - b - c` is typed as the sum
 * `a + (-b) + (-c)`, which is what canonicalization makes of it
 * (`canonicalAdd`). Each subtrahend is typed as its negation (`Negate`
 * flips a range and keeps the shape of a point or a list), and the `Add`
 * handler types the sum, so a point minus a point is a point and a list of
 * points minus a list of points is a list of points. Without a handler the
 * declared result `number` was claimed for those, on every route that types
 * a `Subtract` that is not canonicalized: the derivation from argument types
 * (`deriveApplicationType`) and a structural `Subtract`.
 *
 * A single operand (`Subtract(x)` is `x`) and a subtrahend whose negation
 * cannot be derived decline, so the declared signature decides.
 */
function subtractTypeHandler(
  ops: ReadonlyArray<OperandDescriptor>,
  context: TypeHandlerContext
): BoxedType | undefined {
  if (ops.length < 2) return undefined;
  if (ops.some((x) => isKindOperand(x, context.engine)))
    return BoxedType.forResult(
      residueShapedResultType(
        ops,
        context.engine,
        (o) => context.derive('Subtract', o),
        'Add'
      ),
      context.engine._typeResolver
    );
  const terms: OperandDescriptor[] = [ops[0]];
  for (const x of ops.slice(1)) {
    const t = context.derive('Negate', [x]);
    if (t === undefined) return undefined;
    const negated = describeType(t, x.facts.closed);
    // The negation of a float literal with an integer value (`2.0`) is a
    // float too, but its derived type (`-2`) cannot tell it from the exact
    // `-2`, and a descriptor built from a type has no structural view. The
    // `Add` handler finds such a float only through that view
    // (`rationalTierOf()`), so the view of a number with no exact terms is
    // kept: `1/3 - 2.0` is the float `-1.666…`, typed `real`, not `rational`.
    const structure = x.structureOf?.();
    terms.push(
      structure?.kind === 'number' && isInexactRationalLiteral(x)
        ? {
            ...negated,
            structureOf: () => ({ kind: 'number', tier: structure.tier }),
          }
        : negated
    );
  }
  return addTypeHandler(terms, context);
}

/**
 * The type of an element of `PlusMinus(...ops)`, from the derived type `t`
 * of its difference or sum. When every operand is a number literal, the
 * element evaluates to a number literal, so its type is the tier of `t`, as
 * the type of an element of a `List` literal is (`storedComponentTypeD`):
 * a sum of literals derives a value or a narrow range (`4`,
 * `real<1.099..1.1>` for `1 + 0.1`) that is not a stored type.
 */
function plusMinusElementType(
  ops: ReadonlyArray<OperandDescriptor>,
  t: Type
): Type {
  return ops.every((x) => x.structureOf?.()?.kind === 'number')
    ? stripNumericRanges(t)
    : t;
}

/** A literal-only boolean claim for a number-theory predicate: when the
 * operand is a number LITERAL, the verdict is a type fact (boolean value
 * types, `docs/plans/2026-08-29-boolean-value-types.md` §3.1). Anything
 * else — a symbol, a compound — keeps `boolean`. Reads the literal's value
 * through `operandLiteralValue`. */
function literalPredicateType(
  ops: ReadonlyArray<OperandDescriptor>,
  decide: (n: number) => boolean
): Type {
  const v = ops.length === 1 ? operandLiteralValueOnTypes(ops[0]) : undefined;
  if (v === undefined || !Number.isFinite(v)) return 'boolean';
  return { kind: 'value', value: decide(v) };
}

/**
 * The value of a Γ-family head (`Gamma`, `GammaLn`, `Factorial`,
 * `Factorial2`) at an infinite argument, or `undefined` when the argument
 * is not infinite.
 *
 * - At `+∞` all four diverge to `+∞`. Verified numerically: Γ(x) grows
 *   past the double range between x = 171 and x = 1000, Γ(x+1) does the
 *   same one step later, and ln Γ(10⁶) ≈ 1.28·10⁷ while
 *   ln Γ(10¹²) ≈ 2.66·10¹³.
 * - At `−∞` there is NO limit, so the value is `NaN`. Γ has a pole at
 *   every non-positive integer, so the function is undefined at infinitely
 *   many points of any neighbourhood of `−∞`, and between consecutive
 *   poles its sign alternates (Γ(−5.5) ≈ +1.09·10⁻², Γ(−10.5) ≈
 *   −2.64·10⁻⁷). `ln Γ` inherits both, and it is not even real-valued on
 *   the negative axis in this implementation.
 * - At the unsigned `~∞` there is no limit either — an argument approaching
 *   the single point at infinity from no fixed direction has none — so the
 *   value is `NaN` as well. This arm makes the family uniform: `Gamma`,
 *   `GammaLn` and `Factorial` already reached `NaN` at `~∞` through their
 *   own numeric routes, while `Factorial2` stopped at its integrality test
 *   and stayed inert, which `docs/ERROR-MODEL.md` §1 forbids as the
 *   terminal answer to a decided question.
 *
 * The four heads declare the carrier `complex | infinity`, so every one of
 * these points is IN the carrier and the answer is a value, never a
 * boxing error (the Γ-family convention: the direction with a limit gets
 * it, the direction without one gets `NaN`; ruling recorded in
 * `docs/plans/2026-08-30-error-model-implementation.md`, Phase F batch 8).
 */
export function infiniteGammaFamilyValue(
  x: Expression,
  ce: ComputeEngine
): Expression | undefined {
  const point = infinitePoint(x);
  if (point === undefined) return undefined;
  if (point === '+oo') return ce.PositiveInfinity;
  return ce.NaN;
}

/**
 * The value of a polygamma head `ψ⁽ⁿ⁾` (`Digamma` is n = 0, `Trigamma` is
 * n = 1, `PolyGamma(n, x)` in general) at an exceptional point of `x`, or
 * `undefined` at an ordinary point. Every answer is exact, so it is given
 * on `evaluate()` and `.N()` alike (ruling recorded in
 * `docs/plans/2026-08-30-error-model-implementation.md`, Phase F batch 8;
 * each limit verified numerically at 10², 10⁴ and 10⁶):
 *
 * - `+∞`: `ψ(x) → +∞` (ψ(10⁶) = 13.8, growing like ln x) and every
 *   derivative `ψ⁽ⁿ⁾(x) → 0` for n ≥ 1 (ψ₁(10⁶) = 10⁻⁶, ψ₂ = −10⁻¹²,
 *   ψ₃ = 2·10⁻¹⁸). The Fungrim identity 1cbe83 states the same.
 * - `−∞` and `~∞`: no limit — the poles at the non-positive integers
 *   accumulate there, and between consecutive poles ψ₁ returns to ≈ π²
 *   (ψ₁(−10⁶ − ½) = 9.87) — so the value is `NaN`.
 * - A pole (a non-positive integer): `~∞` for every order. Near `−k`,
 *   `ψ⁽ⁿ⁾(x) ≈ (−1)ⁿ⁺¹ n!/(x + k)ⁿ⁺¹`; the engine spells such a pole
 *   `~∞` whatever the parity of n + 1, exactly as it folds `1/0²` to
 *   `~∞` (a complex pole has no direction), and as `Gamma(0)` answers.
 *   Mathematica agrees (`PolyGamma[1, 0]` is `ComplexInfinity`).
 *
 * The order must be a KNOWN non-negative integer for every arm: the value
 * at `+∞` depends on it, and the pole arm holds for the derivative orders
 * only — the derivative kernels reject a negative order, and the generalized
 * negative-order polygammas do not all keep these poles. A symbolic or
 * negative order leaves the application symbolic at a pole.
 */
function polygammaValueAtExceptionalPoint(
  order: number | null,
  x: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (!isNumber(x)) return undefined;
  const point = infinitePoint(x);
  if (point !== undefined && point !== '+oo') return ce.NaN;
  if (order === null || order < 0) return undefined;
  if (point === '+oo') return order === 0 ? ce.PositiveInfinity : ce.Zero;
  if (!x.isComplex && x.isInteger === true && x.isNonPositive === true)
    return ce.ComplexInfinity;
  return undefined;
}

/**
 * The value of a Bessel head at an exceptional point of its ARGUMENT `x`
 * (the order `n` is a known integer), or `undefined` at an ordinary point.
 * Exact, so given on `evaluate()` and `.N()` alike (ruling recorded in
 * `docs/plans/2026-08-30-error-model-implementation.md`, Phase F batch 8;
 * each limit verified numerically at 10², 10⁴, 10⁶):
 *
 * - `J_n(±∞) = 0` and `Y_n(+∞) = 0`: the amplitude decays like `x^(−1/2)`
 *   (J₀(10⁶) = 3·10⁻⁴). `Y_n(−∞) = 0` as well: on the negative axis
 *   `Y_n(−x) = (−1)ⁿ(Y_n(x) + 2i·J_n(x))`, and both terms decay.
 * - `I_n(+∞) = +∞` (I₀(100) = 10⁴²). `I_n(−x) = (−1)ⁿ I_n(x)`, so
 *   `I_n(−∞)` is `+∞` for an even order and `−∞` for an odd one
 *   (I₁(−100) = −1.07·10⁴²).
 * - `K_n(+∞) = 0` (K₀(100) = 5·10⁻⁴⁵). `K_n(−x) = (−1)ⁿK_n(x) − iπ·I_n(x)`,
 *   whose modulus grows without bound in the imaginary direction: an
 *   infinite value in a non-real direction, which the engine spells `~∞`
 *   (`i·∞` itself boxes to `~∞`).
 * - `~∞`: `NaN`. Every Bessel function grows
 *   exponentially in some direction of the complex plane and decays in
 *   another (`J_n(iy) = iⁿ I_n(y)`), so there is no value at the
 *   direction-less point.
 * - The origin: `J_n(0)` and `I_n(0)` are 1 for n = 0 and 0 for every
 *   other integer n (a float when the argument is a float, as the kernels
 *   give under `.N()`). `Y_n` and `K_n` have a pole there:
 *   `Y₀(x) ≈ (2/π) ln x → −∞` and `K₀(x) ≈ −ln x → +∞` (the imaginary
 *   part of the complex continuation stays bounded, the `Ln(0) = −∞`
 *   convention), while for n ≠ 0 the leading term is `1/xⁿ`, a complex
 *   pole, spelled `~∞`.
 */
function besselValueAtExceptionalPoint(
  kind: 'J' | 'Y' | 'I' | 'K',
  n: number,
  x: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (!isNumber(x)) return undefined;
  const point = infinitePoint(x);
  if (point === '~oo') return ce.NaN;
  if (point === '+oo') return kind === 'I' ? ce.PositiveInfinity : ce.Zero;
  if (point === '-oo') {
    if (kind === 'J' || kind === 'Y') return ce.Zero;
    if (kind === 'K') return ce.ComplexInfinity;
    return n % 2 === 0 ? ce.PositiveInfinity : ce.NegativeInfinity;
  }
  if (!x.isComplex && x.isSame(0)) {
    if (kind === 'J' || kind === 'I') return n === 0 ? ce.One : ce.Zero;
    if (n !== 0) return ce.ComplexInfinity;
    return kind === 'Y' ? ce.NegativeInfinity : ce.PositiveInfinity;
  }
  return undefined;
}

/**
 * Box the value `[re, im]` of a complex Bessel or Airy kernel. A part that
 * is not finite means that the value is past the range of a double: a
 * complex value that is too large has a direction that no infinity of the
 * engine holds (the rule of `Gamma`, see `applyOnImaginaryAxis()`), so the
 * expression stays unevaluated (`undefined`).
 */
function boxBesselAiryComplexValue(
  ce: ComputeEngine,
  value: ComplexPair,
  args: ReadonlyArray<Expression>
): Expression | undefined {
  if (!Number.isFinite(value[0]) || !Number.isFinite(value[1]))
    return undefined;
  return boxComplexKernelResult(ce, { re: value[0], im: value[1] }, args);
}

/**
 * The shared evaluate handler of the four Bessel heads. The order must be
 * a known integer for the kernels to run (a non-integer order stays
 * symbolic); the exceptional points of the argument are answered first, on
 * both routes (`besselValueAtExceptionalPoint`).
 *
 * A real argument uses the real kernels, except a negative one for `Y`/`K`,
 * where the value is complex. That argument and a non-real argument use the
 * complex kernels of `bessel-complex.ts`, which compute in doubles at every
 * engine precision. On the negative real axis (the branch cut of `Y` and
 * `K`) the value is the limit from above, as for `Ln`:
 * `Y₀(−2) = Y₀(2) + 2i·J₀(2)`. On the imaginary axis, `J_n(iy) = iⁿ·I_n(y)`
 * and `I_n(iy) = iⁿ·J_n(y)` (verified with mpmath for negative `y` and `n`
 * too), so the real kernels give one part and the other part is exactly 0.
 */
function evaluateBessel(
  kind: 'J' | 'Y' | 'I' | 'K',
  n: Expression,
  x: Expression,
  ce: ComputeEngine,
  numericApproximation: boolean | undefined
): Expression | undefined {
  if (!isNumber(n) || !isNumber(x)) return undefined;
  const order = asSmallInteger(n);
  if (order === null)
    return evaluateBesselRealOrder(kind, n, x, ce, numericApproximation);
  const special = besselValueAtExceptionalPoint(kind, order, x, ce);
  // A float order or argument makes the value of `J` or `I` at the origin a
  // float.
  if (special !== undefined)
    return (kind === 'J' || kind === 'I') && x.isSame(0)
      ? floatIfFloatOperand([n, x], special)
      : special;
  if (!shouldNumericize(numericApproximation, n, x)) return undefined;
  // Above machine precision a real argument has the digits asked for or the
  // head stays unevaluated (`bigBessel` declines where it cannot reach them);
  // the argument 0 and the complex values of `Y` and `K` on the negative axis
  // keep the double kernels.
  if (
    bignumPreferred(ce) &&
    isRealLiteral(x) &&
    !Number.isNaN(x.re) &&
    !x.isSame(0) &&
    !((kind === 'Y' || kind === 'K') && x.isNegative === true)
  )
    return bigBesselValue(kind, n, x, ce);
  if (
    isRealLiteral(x) &&
    !((kind === 'Y' || kind === 'K') && x.isNegative === true)
  ) {
    const kernel =
      kind === 'J'
        ? besselJ
        : kind === 'Y'
          ? besselY
          : kind === 'I'
            ? besselI
            : besselK;
    return apply2(n, x, kernel);
  }
  if (kind === 'J' || kind === 'I') {
    const onAxis = applyOnImaginaryAxis(x, (y) => {
      const v = kind === 'J' ? besselI(order, y) : besselJ(order, y);
      // iⁿ·v
      switch (((order % 4) + 4) % 4) {
        case 0:
          return [v, 0];
        case 1:
          return [0, v];
        case 2:
          return [-v, 0];
        default:
          return [0, -v];
      }
    });
    if (onAxis !== undefined) {
      if (onAxis !== null) return onAxis;
      // Past the double range. For an even order, J_n(iy) = iⁿ·I_n(y) is
      // real, and I_n(y) > 0 for an even n: a real overflow is a signed
      // infinity, as for `BesselI(n, y)` (`BesselJ(0, 1000i)` is +∞). For an
      // odd order the value is imaginary: no infinity of the engine holds
      // it, so the expression stays unevaluated.
      if (kind === 'J' && order % 2 === 0)
        return ((order % 4) + 4) % 4 === 0
          ? ce.PositiveInfinity
          : ce.NegativeInfinity;
      return undefined;
    }
  }
  const kernel =
    kind === 'J'
      ? besselJComplex
      : kind === 'Y'
        ? besselYComplex
        : kind === 'I'
          ? besselIComplex
          : besselKComplex;
  return boxBesselAiryComplexValue(ce, kernel(order, [x.re, x.im]), [n, x]);
}

/** Digits the kernel computes at when the engine works at machine precision. */
const BESSEL_MACHINE_WORKING_DIGITS = 30;

/**
 * A Bessel function of a real order and a finite real argument from
 * `bigBessel`, at `ce.precision` digits, or at machine precision rounded from
 * `BESSEL_MACHINE_WORKING_DIGITS`. `undefined` where the kernel declines.
 */
function bigBesselValue(
  kind: 'J' | 'Y' | 'I' | 'K',
  n: Expression,
  x: Expression,
  ce: ComputeEngine
): Expression | undefined {
  const machine = !bignumPreferred(ce);
  const value = bigBessel(
    ce,
    kind,
    hurwitzOperand(ce, n),
    hurwitzOperand(ce, x),
    machine ? BESSEL_MACHINE_WORKING_DIGITS : ce.precision
  );
  if (value === undefined) return undefined;
  if (machine)
    return boxComplexKernelResult(ce, { re: value.toNumber(), im: 0 }, [n, x]);
  return boxBignumApprox(ce, value);
}

/**
 * A Bessel function of a real order that is not a small integer, at a
 * positive real argument: the value is real, and the kernels of
 * `evaluateBessel` (integer orders) do not apply. A negative argument (a
 * complex value) and a complex order or argument stay symbolic.
 *
 * At the argument 0, `J_ν(z)` and `I_ν(z)` are `(z/2)^ν/Γ(ν + 1)` times a
 * series that is 1 at 0 (DLMF 10.2.2, 10.25.2): 0 for every order ν > 0,
 * and a pole, spelled `~∞`, for a negative order that is not an integer (an
 * integer order, large ones included, is 0 there: `J₋ₙ = (−1)ⁿJₙ`). `Y` and
 * `K` stay symbolic at 0.
 */
function evaluateBesselRealOrder(
  kind: 'J' | 'Y' | 'I' | 'K',
  n: Expression,
  x: Expression,
  ce: ComputeEngine,
  numericApproximation: boolean | undefined
): Expression | undefined {
  if (!isRealLiteral(n) || !isRealLiteral(x)) return undefined;
  if ((kind === 'J' || kind === 'I') && x.isSame(0)) {
    if (n.isPositive === true || n.isInteger === true)
      return floatIfFloatOperand([n, x], ce.Zero);
    if (n.isNegative === true) return ce.ComplexInfinity;
    return undefined;
  }
  if (!Number.isFinite(n.re) || !Number.isFinite(x.re) || !(x.re > 0))
    return undefined;
  if (!shouldNumericize(numericApproximation, n, x)) return undefined;
  return bigBesselValue(kind, n, x, ce);
}

/**
 * The value of an Airy head at an infinite argument, or `undefined` at a
 * finite one. Exact, so given on `evaluate()` and `.N()` alike (ruling
 * recorded in `docs/plans/2026-08-30-error-model-implementation.md`,
 * Phase F batch 8; each limit verified numerically at 10², 10⁴, 10⁶):
 *
 * - `+∞`: `Ai` and `Ai′` decay to 0 (Ai(100) = 3·10⁻²⁹¹); `Bi` and `Bi′`
 *   grow to `+∞`.
 * - `−∞`: `Ai` and `Bi` oscillate with an amplitude that decays like
 *   `|x|^(−1/4)`, so both tend to 0 (Ai(−10⁶) = −0.002). `Ai′` and `Bi′`
 *   oscillate with an amplitude that GROWS like `|x|^(1/4)` (Ai′(−10⁶) =
 *   17.7), so they have no limit: `NaN`.
 * - `~∞`: `NaN` — the Airy functions grow
 *   exponentially in some sectors of the complex plane and decay in others.
 */
function airyValueAtInfinity(
  kind: 'Ai' | 'Bi' | 'AiPrime' | 'BiPrime',
  x: Expression,
  ce: ComputeEngine
): Expression | undefined {
  const point = infinitePoint(x);
  if (point === undefined) return undefined;
  if (point === '+oo')
    return kind === 'Ai' || kind === 'AiPrime' ? ce.Zero : ce.PositiveInfinity;
  if (point === '-oo') return kind === 'Ai' || kind === 'Bi' ? ce.Zero : ce.NaN;
  return ce.NaN;
}

/**
 * The largest order n for which Γ(n, z) is returned as the finite sum
 * (n − 1)! e⁻ᶻ Σ_{k<n} zᵏ/k!; past it the call stays unevaluated.
 */
const GAMMA_UPPER_FINITE_SUM_LIMIT = 32;

/**
 * Γ(n, z) = (n − 1)! e⁻ᶻ Σ_{k<n} zᵏ/k! for a positive integer n (DLMF §8.4),
 * and Γ(1/2, z) = √π erfc(√z), for any z, a symbolic one included.
 */
function incompleteGammaClosedForm(
  engine: ComputeEngine,
  s: Expression,
  z: Expression
): Expression | undefined {
  if (!isNumber(s) || !s.isExact || s.isComplex) return undefined;
  if (s.isSame(engine.number([1, 2]))) {
    if (['Pi', 'Sqrt', 'Erfc'].some((name) => shadowsLibraryName(engine, name)))
      return undefined;
    return engine
      .function('Multiply', [
        engine.function('Sqrt', [engine.Pi]),
        engine.function('Erfc', [engine.function('Sqrt', [z])]),
      ])
      .evaluate();
  }
  const n = asSmallInteger(s);
  if (n === null || n < 1 || n > GAMMA_UPPER_FINITE_SUM_LIMIT) return undefined;
  // (n − 1)!/k! is an integer, so the sum has integer coefficients
  const terms: Expression[] = [];
  let coefficient = 1n;
  for (let k = n - 1; k >= 0; k--) {
    const power =
      k === 0
        ? undefined
        : k === 1
          ? z
          : engine.function('Power', [z, engine.number(k)]);
    terms.push(
      power === undefined
        ? engine.number(coefficient)
        : engine.function('Multiply', [engine.number(coefficient), power])
    );
    coefficient *= BigInt(Math.max(k, 1));
  }
  return engine
    .function('Multiply', [
      engine.function('Exp', [engine.function('Negate', [z])]),
      engine.function('Add', terms),
    ])
    .evaluate();
}

/**
 * The shared evaluate handler of the four Airy heads: the values at the
 * infinite points first (`airyValueAtInfinity`), then the real kernels for
 * a real argument and the complex kernels of `bessel-complex.ts` for a
 * non-real one (doubles at every engine precision).
 */
function evaluateAiry(
  kind: 'Ai' | 'Bi' | 'AiPrime' | 'BiPrime',
  x: Expression,
  ce: ComputeEngine,
  numericApproximation: boolean | undefined
): Expression | undefined {
  const special = airyValueAtInfinity(kind, x, ce);
  if (special !== undefined) return special;
  // At an exact 0 (DLMF 9.2.3-4): Ai(0) = 3^(−2/3)/Γ(2/3),
  // Ai′(0) = −3^(−1/3)/Γ(1/3), Bi(0) = 3^(−1/6)/Γ(2/3), Bi′(0) = 3^(1/6)/Γ(1/3).
  if (!numericApproximation && isNumber(x) && x.isExact && x.isSame(0)) {
    const [exponent, gammaArgument] = {
      Ai: [
        [-2, 3],
        [2, 3],
      ],
      AiPrime: [
        [-1, 3],
        [1, 3],
      ],
      Bi: [
        [-1, 6],
        [2, 3],
      ],
      BiPrime: [
        [1, 6],
        [1, 3],
      ],
    }[kind] as [[number, number], [number, number]];
    const value = ce
      .number(3)
      .pow(ce.number(exponent))
      .div(ce.function('Gamma', [ce.number(gammaArgument)]));
    return kind === 'AiPrime' ? value.neg() : value;
  }
  if (!shouldNumericize(numericApproximation, x)) return undefined;
  // Above machine precision a real argument has the digits asked for or the
  // head stays unevaluated (`bigAiry` declines where it cannot reach them).
  // A complex argument keeps the double kernels.
  if (bignumPreferred(ce) && isRealLiteral(x) && !Number.isNaN(x.re)) {
    const value = bigAiry(ce, kind, bigRealOperand(ce, x), ce.precision);
    return value === undefined ? undefined : boxBignumApprox(ce, value);
  }
  if (isNumber(x) && x.isComplex) {
    const kernel =
      kind === 'Ai'
        ? airyAiComplex
        : kind === 'Bi'
          ? airyBiComplex
          : kind === 'AiPrime'
            ? airyAiPrimeComplex
            : airyBiPrimeComplex;
    return boxBesselAiryComplexValue(ce, kernel([x.re, x.im]), [x]);
  }
  const kernel =
    kind === 'Ai'
      ? airyAi
      : kind === 'Bi'
        ? airyBi
        : kind === 'AiPrime'
          ? airyAiPrime
          : airyBiPrime;
  return apply(x, kernel);
}

/**
 * The value of `Beta(a, b)` when at least one operand is infinite, or
 * `undefined` when both are finite (ruling recorded in
 * `docs/plans/2026-08-30-error-model-implementation.md`, Phase F batch 8;
 * each limit verified numerically at 10², 10⁴, 10⁶):
 *
 * - When the other operand is a positive integer m, the exact rational
 *   form `B(a, m) = (m−1)!/(a(a+1)⋯(a+m−1))` holds at every point, and its
 *   denominator is infinite at `±∞` and at `~∞` alike: the value is 0.
 * - `B(+∞, b) → 0` whenever the real part of a finite b is positive
 *   (B(10⁶, ½) = 0.0018, decaying like `a^(−b)`). For a non-positive real
 *   part, `B(a, b) ~ Γ(b)·a^(−b)` as `a → +∞`, so:
 *   - for a real b that is not an integer, the value is `±∞` with the sign
 *     of `Γ(b)`, which is `(−1)^(k+1)` with `k = ⌊−b⌋`. Measured with
 *     mpmath: B(10³, −½) = −112, B(10⁶, −½) = −3545 (Γ(−½) = −2√π);
 *     B(10³, −3/2) = +7.5·10⁴, B(10⁶, −3/2) = +2.4·10⁹; B(10³, −5/2) =
 *     −3.0·10⁷, B(10⁶, −5/2) = −9.5·10¹⁴; B(10⁶, −¼) = −155.
 *   - for a real b that is an integer (0, −1, −2, …), `Γ(b)` has a pole
 *     and `B(a, b)` is infinite at every a: `NaN`.
 *   - for a non-real b with a negative real part, the modulus grows like
 *     `a^(−Re b)` and the phase of `a^(−i·Im b)` turns without end
 *     (B(10³, −½ + i) = −13.1 + 6.7i, B(10⁶, −½ + i) = −212 + 414i): the
 *     complex infinity `~oo`.
 *   - for a non-real b with a zero real part, the value stays bounded and
 *     turns without a limit (B(10³, i) = −0.42 − 0.31i, B(10⁶, i) =
 *     −0.52 − 0.01i): `NaN`.
 * - `−∞` and `~∞` otherwise: `NaN`. The Γ-poles of the first
 *   operand accumulate at `−∞`, so there is no limit.
 * - Two infinite operands: `B(+∞, +∞) = 0` (`B(a, b) ≤ 1/a` for `b ≥ 1`;
 *   `B(10⁶, 10⁶) = 3.6·10⁻⁶⁰²⁰⁶³`, `B(10³, 10⁹) = 4.0·10⁻⁶⁴³⁶`); every
 *   other pair (`B(+∞, −∞)`, `B(+∞, ~∞)`, `B(−∞, +∞)`) has no limit
 *   (`B(10⁶, −10⁶ + ½) = 1.8·10⁻³` against `B(10⁶, −10⁶ − ¼) = 2.9·10⁻⁸`,
 *   with a pole at every integer in between): `NaN`.
 */
function betaValueAtInfinity(
  a: Expression,
  b: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (!isNumber(a) || !isNumber(b)) return undefined;
  const pa = infinitePoint(a);
  const pb = infinitePoint(b);
  if (pa === undefined && pb === undefined) return undefined;
  const positiveInteger = (x: Expression): boolean =>
    isNumber(x) &&
    infinitePoint(x) === undefined &&
    !x.isComplex &&
    x.isInteger === true &&
    x.isPositive === true;
  if (
    (pa !== undefined && positiveInteger(b)) ||
    (pb !== undefined && positiveInteger(a))
  )
    return ce.Zero;
  const positiveRealPart = (x: Expression): boolean =>
    isNumber(x) && infinitePoint(x) === undefined && x.re > 0;
  if (
    (pa === '+oo' && positiveRealPart(b)) ||
    (pb === '+oo' && positiveRealPart(a))
  )
    return ce.Zero;
  // Two infinite operands: `B(+∞, +∞) = 0` (`B(a, b) ≤ 1/a` for `b ≥ 1`;
  // `B(10⁶, 10⁶) = 3.6·10⁻⁶⁰²⁰⁶³`), every other pair has no limit.
  if (pa !== undefined && pb !== undefined)
    return pa === '+oo' && pb === '+oo' ? ce.Zero : ce.NaN;
  // One infinite operand. `B(+∞, b)` for a finite `b` with a non-positive
  // real part: see above. At `−∞` and `~oo` there is no limit: the
  // indeterminate form.
  if (pa === '+oo' || pb === '+oo')
    return betaAtPositiveInfinity(pa === '+oo' ? b : a, ce);
  return ce.NaN;
}

/**
 * The limit of `B(a, b)` as `a → +∞`, for a finite number literal `b` with a
 * non-positive real part (see `betaValueAtInfinity`). `B(a, b) ~ Γ(b)·a^(−b)`
 * there.
 */
function betaAtPositiveInfinity(b: Expression, ce: ComputeEngine): Expression {
  if (!isNumber(b) || b.isNaN === true) return ce.NaN;
  if (b.isComplex) return b.re < 0 ? ce.ComplexInfinity : ce.NaN;
  // A real `b ≤ 0`. At an integer, `Γ(b)` has a pole. Otherwise the sign of
  // `Γ(b)` is `(−1)^(k+1)` with `k = ⌊−b⌋`: negative on (−1, 0), positive
  // on (−2, −1), and so on.
  if (b.isInteger !== false) return ce.NaN;
  const k = Math.floor(-b.re);
  if (!Number.isSafeInteger(k)) return ce.NaN;
  return k % 2 === 0 ? ce.NegativeInfinity : ce.PositiveInfinity;
}

/**
 * The value of the upper incomplete gamma `Gamma(s, z)` when at least one
 * operand is infinite, or `undefined` when both are finite (ruling
 * recorded in `docs/plans/2026-08-30-error-model-implementation.md`,
 * Phase F batch 8; each limit verified numerically):
 *
 * - `Γ(s, +∞) = 0` for every finite s, a symbolic parameter included (a
 *   parameter is implicitly finite unless its type says otherwise): the
 *   `e^(−t)` tail vanishes.
 * - `Γ(+∞, z) = +∞` for a finite positive real z (Γ(300, 5) overflows
 *   the double range). `Γ(−∞, z)` depends on where z sits against 1:
 *   the integrand `t^(s−1)` on `[z, ∞)` is dominated by `z^s`, which
 *   vanishes for z > 1 and explodes for z < 1 — `Γ(−∞, z) = 0` for z ≥ 1
 *   (Γ(−10⁴, 1.1) = 0; Γ(−10⁴, 1) = 3.7·10⁻⁵ and decreasing) and `+∞` for
 *   0 < z < 1 (Γ(−10⁴, 0.9) overflows the double range; the integrand is
 *   positive, so the sign is fixed). For any other finite z nothing is
 *   verified, so the application stays symbolic there.
 * - `Γ(s, −∞)` for a positive integer s = n: `(−1)^(n−1)·∞`. The closed
 *   form `Γ(n, z) = (n−1)!·e^(−z)·Σ_{k<n} z^k/k!` has the leading term
 *   `(n−1)!·e^(−z)·z^(n−1)/(n−1)!`, whose sign is `(−1)^(n−1)` for a
 *   negative z. Measured with mpmath: Γ(1, −100) = +2.7·10⁴³,
 *   Γ(2, −100) = −2.7·10⁴⁵, Γ(3, −100) = +2.6·10⁴⁷, Γ(4, −100) =
 *   −2.6·10⁴⁹, and the same signs at z = −1000.
 * - `Γ(s, −∞)` for a number s that is not an integer (real or complex):
 *   the value is complex and its modulus grows without bound, so the limit
 *   is the complex infinity `~oo`. Measured with mpmath: Γ(½, −100) =
 *   −2.7·10⁴²·i, Γ(−½, −100) = −3.5 + 2.7·10⁴⁰·i, Γ(5/2, −1000) =
 *   −6.2·10⁴³⁸·i, Γ(i, −100) = 1.4·10³⁹ + 1.2·10⁴⁰·i.
 * - `Γ(s, −∞)` for an integer s ≤ 0: `~oo` too. The real part grows
 *   without bound and the imaginary part stays finite, so the modulus is
 *   unbounded. Measured with mpmath: Γ(0, −100) = −2.7·10⁴¹ − πi,
 *   Γ(0, −1000) = −2.0·10⁴³¹ − πi, Γ(−1, −100) = 2.7·10³⁹ + πi,
 *   Γ(−3, −1000) = 2.0·10⁴²² + 0.52i.
 * - `~∞` or two infinite operands: `NaN` (`Γ(∞, ∞)` is an
 *   indeterminate form).
 */
function incompleteGammaValueAtInfinity(
  s: Expression,
  z: Expression,
  ce: ComputeEngine
): Expression | undefined {
  const ps = infinitePoint(s);
  const pz = infinitePoint(z);
  if (ps === undefined && pz === undefined) return undefined;
  if (ps !== undefined && pz !== undefined) return ce.NaN;
  if (pz === '+oo') return s.isFinite === false ? ce.NaN : ce.Zero;
  // `Γ(s, −∞)`: see above. `Γ(s, ~oo)` has no limit: the indeterminate
  // form.
  if (pz === '-oo') {
    if (!isNumber(s)) return undefined;
    if (s.isNaN === true) return ce.NaN;
    if (isRealLiteral(s) && s.isInteger === true && s.isPositive === true)
      return s.isOdd === true ? ce.PositiveInfinity : ce.NegativeInfinity;
    // A number that is not a positive integer: an integer s ≤ 0, or a real
    // or complex s that is not an integer.
    if (s.isInteger !== undefined) return ce.ComplexInfinity;
    return ce.NaN;
  }
  if (pz !== undefined) return isNumber(s) ? ce.NaN : undefined;
  // s is the infinite operand and z is finite.
  if (ps === '~oo') return ce.NaN;
  if (!isNumber(z) || z.isComplex || z.isPositive !== true) return undefined;
  if (ps === '+oo') return ce.PositiveInfinity;
  if (z.isGreaterEqual(1) === true) return ce.Zero;
  if (z.isLess(1) === true) return ce.PositiveInfinity;
  return undefined;
}

/**
 * The shared `'types'` handler of the special-function heads whose result
 * is otherwise the generic numeric claim. A provably-NaN operand DECLINES,
 * as `Sqrt` and `Erf` do: a handler answer is never widened, so a `number`
 * answer would suppress any sharper claim the framework could derive.
 * MEASURED consequence for these heads: the framework derives `number`,
 * not the sharp `nan` — the result-adjustment seam adds a `nan` arm only
 * to a NaN-FREE declared result (`typeHasNanFreeNumericCell`,
 * boxed-function.ts), and every head here keeps the wide `number` result
 * for the compiled lanes (`resultIsComplexValued`), exactly as `Sin(NaN)`
 * types `number`. The decline keeps the family uniform and lets a future
 * narrowing of the declared result pick up the sharp arm without a
 * handler change. Every other operand takes the generic claim (`real` for
 * proven-real finite operands, else `number`).
 */
function specialFunctionType(
  ops: ReadonlyArray<OperandDescriptor | undefined>
): Type | undefined {
  if (ops.some((d) => d !== undefined && factsOf(d.type).nan)) return undefined;
  return numericTypeHandlerOnTypes(
    ops.filter((d): d is OperandDescriptor => d !== undefined)
  );
}

/**
 * The result type of a Bessel head (`kind` is `J`, `Y`, `I` or `K`).
 * `specialFunctionType` claims `real` when both operands are real, which
 * holds only where the value is real:
 *
 * - `Y_n(x)` and `K_n(x)` are complex for `x < 0` (the branch cut:
 *   `Y₀(−2) = 0.51 + 0.45i`) and have a pole at `x = 0`, so the claim needs
 *   a positive argument.
 * - `J_ν(x)` and `I_ν(x)` of a non-integer order are complex for `x < 0`
 *   too (`J_{1/2}(−1)` is imaginary) and have a pole at 0 for a negative
 *   order, so the claim needs an integer order or a positive argument.
 *
 * Otherwise the claim widens to `number`.
 */
function besselResultType(
  kind: 'J' | 'Y' | 'I' | 'K',
  ops: ReadonlyArray<OperandDescriptor | undefined>
): Type | undefined {
  const t = specialFunctionType(ops);
  if (t !== 'real') return t;
  const [n, x] = ops;
  if (x !== undefined && positiveSign(x.facts.sgn) === true) return t;
  if (
    (kind === 'J' || kind === 'I') &&
    n !== undefined &&
    factsOf(n.type).integer
  )
    return t;
  return 'number';
}

/**
 * One element of an operand of a broadcastable head: the element type of a
 * collection operand, without its sign, which describes the collection and
 * not its elements.
 */
function elementDescriptor(d: OperandDescriptor): OperandDescriptor {
  return d.facts.collection === true || factsOf(d.type).tupleShaped
    ? { type: broadcastOperandType(d), facts: { ...d.facts, sgn: undefined } }
    : d;
}

/**
 * The result type of the incomplete gamma function, `Gamma(s, z)` or
 * `Gamma(s, z0, z1)` (`Γ(s, z0) − Γ(s, z1)`). `specialFunctionType` claims
 * `real` when every operand is real, which holds only where the value is
 * real:
 *
 * - For a negative `z`, `Γ(s, z)` is complex unless `s` is a positive
 *   integer (`Γ(1/2, −1) = √π·erfc(i) ≈ 1.77 − 2.93i`); `Γ(n, z)` of a
 *   positive integer `n` is `(n − 1)!·e⁻ᶻ` times a polynomial in `z`, real
 *   for every real `z`.
 * - At `z = 0`, `Γ(s, 0) = Γ(s)`, which has a pole (`~oo`) at each
 *   non-positive integer `s`. With two operands the claim widens to
 *   `real | ~oo` there, as for `Γ(s)`; with three, to `number`, since the
 *   difference of two poles is `NaN`.
 *
 * Otherwise the claim widens to `number`.
 */
function incompleteGammaType(
  ops: ReadonlyArray<OperandDescriptor | undefined>
): Type | undefined {
  const t = specialFunctionType(ops);
  if (t !== 'real') return t;
  const [s, ...zs] = ops;
  if (s === undefined) return 'number';
  const order = elementDescriptor(s);
  if (factsOf(order.type).integer && provablyGreaterOnTypes(order, 0)) return t;
  const points = zs.map((z) =>
    z === undefined ? undefined : elementDescriptor(z)
  );
  if (points.some((z) => z === undefined || !provablyGreaterEqualOnTypes(z, 0)))
    return 'number';
  if (points.every((z) => z !== undefined && provablyGreaterOnTypes(z, 0)))
    return t;
  return realOrPoleOnTypes(
    t,
    order,
    0,
    ops.length === 2 ? REAL_OR_COMPLEX_INFINITY_TYPE : 'number'
  );
}

/**
 * Result type of `LambertW`. W_k(x) is real only on the real branches, for
 * an argument in their real domain: W₀ on [−1/e, ∞] and W₋₁ on [−1/e, 0).
 * Everywhere else on the real line the value is complex (`W₀(−1)`,
 * `W₋₁(0.5)`, `W₁(x)` for every real x). So a real claim of
 * `specialFunctionType` stands only when the branch and the argument range
 * prove it; otherwise an argument that is real gives `number`.
 *
 * The argument is read as ONE element, as the result-typing code re-adds
 * the shape of a collection operand: its type is the element type, and the
 * sign of the operand is not used for a collection.
 */
function lambertWType(
  ops: ReadonlyArray<OperandDescriptor | undefined>
): Type | undefined {
  const t = specialFunctionType(ops);
  const [x, k] = ops;
  if (t === undefined || x === undefined) return t;
  const element = elementDescriptor(x);
  if (!isSubtype(element.type, EXTENDED_REAL_TYPE)) return t;
  const branch = k === undefined ? 0 : operandTypeValue(k);
  const isReal =
    (branch === 0 || branch === -1) &&
    provablyGreaterEqualOnTypes(element, -1 / Math.E) &&
    (branch === 0 || provablyLessOnTypes(element, 0));
  return isReal ? t : 'number';
}

/** `Sign`'s result on the extended real line: exactly {−1, 0, 1}. Off that
 * line the result is the complex sign `z/|z|`. The `| nan` forms are the
 * same claims for an operand that may be NaN. */
const SIGN_RANGE_TYPE = parseType('integer<-1..1>');
const SIGN_RANGE_NAN_TYPE = parseType('integer<-1..1> | nan');
const COMPLEX_NAN_TYPE = parseType('complex | nan');

/**
 * `t` without its `~oo` values. The members of a union that are `~oo` are
 * removed, and the type `infinity` (`signed_infinity | ~oo`), alone or as a
 * member of a union, is replaced with `signed_infinity`. The members of
 * another type are not separated. The callers test separately whether `t`
 * can be `~oo` (`couldMatch(t, COMPLEX_INFINITY_TYPE)`).
 */
function withoutComplexInfinity(t: Type): Type {
  if (t === 'infinity') return SIGNED_INFINITY_TYPE;
  if (typeof t === 'string' || t.kind !== 'union') return t;
  const rest: Type[] = [];
  let changed = false;
  for (const m of t.types) {
    if (m === 'infinity') {
      // The members of `SIGNED_INFINITY_TYPE` (`+∞` and `-∞`), so that the
      // union stays flat.
      rest.push(...(SIGNED_INFINITY_TYPE as { types: Type[] }).types);
      changed = true;
    } else if (isSubtype(m, COMPLEX_INFINITY_TYPE)) changed = true;
    else rest.push(m);
  }
  if (!changed) return t;
  if (rest.length === 1) return rest[0];
  return { kind: 'union', types: rest };
}

/** `t` without its `nan` member: the type of the values an operand has when
 * it is not NaN, so a claim about them can be tested on a union such as
 * `real | nan`. A type that is not a union is returned unchanged. */
function withoutNaN(t: Type): Type {
  if (typeof t === 'string' || t.kind !== 'union') return t;
  const rest = t.types.filter((m) => !factsOf(m).nan);
  if (rest.length === t.types.length) return t;
  if (rest.length === 1) return rest[0];
  return { kind: 'union', types: rest };
}

/**
 * Thread the operands of a lazy `Add` or `Multiply` that BECAME a
 * restriction when they were evaluated (`2·[1,2]{c}` is `[2,4]{c}`, `2·x{c}`
 * is `2x{c}`): the operation is computed on the present values and
 * re-wrapped, so `2·[1,2]{c} + 3·[1,2]{c}` is `[5,10]{c}`.
 *
 * The threading step of the evaluation driver (step 4c, `boxed-function.ts`)
 * runs BEFORE the operator's handler, on the RAW operands, which is where a
 * lazy operator's operands still are: a raw restriction operand is threaded
 * there, one hidden inside a product was not, and the sum stayed symbolic,
 * `[2,4]{c} + [3,6]{c}` (and `2{c} + 3{c}` for scalars). So the evaluated
 * operands are handed back to the driver as raw operands. The re-entered
 * call sees the restrictions raw and does not come back here for them (its own
 * operands are already restrictions), so the re-entry happens at most once.
 * Answers `undefined` when no operand became a restriction.
 */
function threadOperandsThatBecameConditional(
  engine: ComputeEngine,
  op: 'Add' | 'Multiply',
  ops: ReadonlyArray<Expression>,
  evaluated: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined
): Expression | undefined {
  if (
    !evaluated.some(
      (x, i) =>
        (isRestriction(x) || isFunction(x, 'Which')) &&
        !isRestriction(ops[i]) &&
        !isFunction(ops[i], 'Which')
    )
  )
    return undefined;
  return engine._fn(op, [...evaluated]).evaluate({ numericApproximation });
}

/**
 * Precision of the Gamma-family and L-function heads (LogGamma, BarnesG,
 * DirichletEta/Beta/L, StieltjesGamma, ClausenCl): a real result carries
 * `ce.precision` digits or the head stays unevaluated, never a double
 * printed at a higher precision; a complex result is a machine number, as
 * for the native complex special functions, boxed here.
 *
 * Box a machine complex result, dropping a near-zero imaginary part to real.
 * With `real` set, the caller has proven the value is real (real operands
 * on a real branch), so the imaginary part is rounding residue of any size
 * and is dropped: the reflection formula takes `ln sin(πs/2)` of a negative
 * number, and far left of 0 that leaves an imaginary part of relative size
 * about 5e-14, above the relative-noise threshold below.
 */
export function boxComplexResult(
  engine: ComputeEngine,
  z: { re: number; im: number },
  real = false
): Expression {
  // The value comes from a machine kernel, so it is a float even when it is
  // an integer: `engine.number(52)` would box an exact 52.
  if (real) return engine.number(engine._inexactNumericValue(z.re));
  // Drop a part only when it is rounding noise next to the other: an
  // absolute chop would zero a genuinely tiny result, e.g. ζ(18, 5) ≈ 2e-13.
  const noise = 1e-14 * Math.hypot(z.re, z.im);
  const re = Math.abs(z.re) <= noise ? 0 : z.re;
  const im = Math.abs(z.im) <= noise ? 0 : z.im;
  return engine.number(engine._inexactNumericValue(im === 0 ? re : { re, im }));
}

/** ln of the largest double and of the smallest normal double (2⁻¹⁰²²). */
const LN_MAX_DOUBLE = Math.log(Number.MAX_VALUE);
const LN_MIN_NORMAL_DOUBLE = -1022 * Math.LN2;

/**
 * The value exp(w) of a function whose logarithm w was computed in doubles
 * (ln Γ, ln G), when exp(w) is not a normal double: in doubles it would
 * underflow to an exact-looking `0` (G(0.5 + 30i) ≈ 1.5·10⁻³⁶² + 2.5·10⁻³⁶²i)
 * or overflow to a value that reads as a pole (Γ(200.5 + 0.5i) ≈ 5.6·10³⁷³).
 * It is boxed as exp(Re w)·(cos Im w + i sin Im w), with the modulus a big
 * decimal. Undefined when exp(w) is in the double range (the caller boxes the
 * double), when w is not finite, and at machine precision, where the engine
 * has no number that holds the value. `null` when exp(Re w) is past the
 * exponent range of a big decimal too (a decimal exponent beyond about
 * ±9·10¹⁵, where its `exp` saturates to infinity or 0): the caller leaves
 * the expression unevaluated. An underflow cannot be `0` (it would read as
 * an exact zero), and an overflow cannot be `+oo`, since a complex value
 * that is too large has a direction that no infinity of the engine holds.
 *
 * The digits kept are the ones the double w gives: an absolute error in w is
 * a relative error in exp(w), and that error grows with the size of the
 * terms that sum to w, so about ε·(1 + |w|) (measured against mpmath for
 * ln G: 1·10⁻¹³ at 0.5 + 30i, 5·10⁻¹² at 150 + i). That many digits, at
 * most 15, are correct relative to the MODULUS, so each part is rounded at
 * the same decimal position: a part 10⁻ᵏ times the modulus keeps k fewer
 * significant digits, and a part below 10^−digits of the modulus is
 * rounding noise and is dropped.
 *
 * `imError` is a smaller bound of the absolute error of Im w, when the
 * kernel has one (`logGammaComplexImError()`). Near the real axis, Im w is
 * small and computed to about its own precision, so the imaginary part
 * sin(Im w)·exp(Re w) has a relative error of about ε·(1 + |w|) +
 * |cot(Im w)|·`imError`, and it is not noise: Γ(200 + 10⁻²⁰i) is about
 * 3.94·10³⁷² + 2.09·10³⁵³i, and its imaginary part was dropped.
 */
export function boxExpOfComplexLog(
  engine: ComputeEngine,
  w: Complex,
  imError?: number
): Expression | null | undefined {
  if (!bignumPreferred(engine)) return undefined;
  const { re: a, im: b } = w;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return undefined;
  if (a > LN_MIN_NORMAL_DOUBLE && a < LN_MAX_DOUBLE) return undefined;
  const error = Number.EPSILON * (1 + Math.hypot(a, b));
  const digits = Math.max(1, Math.min(15, Math.floor(-Math.log10(error))));
  const modulus = new BigDecimal(a).exp(engine.precision);
  if (modulus.isZero() || !modulus.isFinite()) return null;
  // The error is relative to the modulus, so each part is rounded at the
  // decimal position of the last correct digit of the modulus: a part
  // 10⁻⁵ times the modulus keeps `digits` − 5 significant digits, and a
  // part with none (below 10^−digits of the modulus) is noise.
  const leadingExponent = (d: BigDecimal) =>
    d.exponent +
    (d.significand < 0n ? -d.significand : d.significand).toString().length -
    1;
  const modulusExponent = leadingExponent(modulus);
  const part = (x: number) => {
    if (x === 0) return 0;
    const value = modulus.mul(new BigDecimal(x));
    const partDigits = digits + leadingExponent(value) - modulusExponent;
    return partDigits < 1 ? 0 : value.toPrecision(partDigits);
  };
  // The imaginary part with the bound `imError` of the error of `b`: its
  // error relative to the modulus is |sin b|·`error` (from the modulus) plus
  // |cos b|·`imError` (from `b`), and it keeps the digits above that error.
  const imPart = (): BigDecimal | number => {
    const sin = Math.sin(b);
    if (imError === undefined || sin === 0) return part(sin);
    const relative =
      Math.abs(sin) * error + Math.abs(Math.cos(b)) * Math.min(error, imError);
    const partDigits = Math.min(
      15,
      Math.floor(Math.log10(Math.abs(sin) / relative))
    );
    return partDigits < 1
      ? 0
      : modulus.mul(new BigDecimal(sin)).toPrecision(partDigits);
  };
  return engine.number(
    engine._inexactNumericValue({
      re: part(Math.cos(b)),
      im: imPart(),
    })
  );
}

/**
 * Γ(x + 1) for a real number literal x, the float value of `x!` (a
 * non-integer, or an integer past the exact digit cap): with `bigGamma` to
 * `ce.precision` digits when the engine works above machine precision, as
 * `Gamma` does (so `200.5!` ≈ 1.1174·10³⁷⁶ is not a double overflow to
 * `+oo`, and `(-200.5)!` ≈ 5.64·10⁻³⁷⁴ is not a double underflow to `0`),
 * and in doubles otherwise.
 */
function gammaOfRealShifted(x: Expression): Expression | undefined {
  const ce = x.engine;
  return gammaInRange(
    ce,
    apply(
      x,
      (v) => gamma(1 + v),
      (v) => bigGamma(ce, v.add(1, ce.precision), ce.precision)
    ) ??
      // The double kernel gives a float, even when its value is an integer
      ce.number(ce._inexactNumericValue(gamma(1 + x.re)))
  );
}

/**
 * A value of Γ computed above machine precision, or undefined when it is 0
 * or NaN. Γ has no zeros, so a 0 (or the NaN that `bigGamma` gives for an
 * underflow) means the value underflowed past the exponent
 * range of a big decimal (a decimal exponent below about −9·10¹⁵, where its
 * `exp` saturates to 0): `Γ(-10^15 - 0.5)` would print as an exact-looking
 * `0`, so the expression stays unevaluated. An overflow past that range
 * (`Γ(8·10^14)` is already past it) is NaN from `bigGamma` too, and
 * stays unevaluated: the value is finite, so neither `+oo` nor `NaN` is
 * true. At machine precision the double's `0` and `+oo` are kept, as for
 * every machine number.
 */
function gammaInRange(
  ce: ComputeEngine,
  value: Expression | undefined
): Expression | undefined {
  if (
    value !== undefined &&
    bignumPreferred(ce) &&
    isNumber(value) &&
    (value.isSame(0) || value.isNaN)
  )
    return undefined;
  return value;
}

/**
 * n!! for an integer n ≥ 0 from Γ, to the working precision
 * (`ce.precision`): n!! = 2^(n/2)·Γ(n/2 + 1) for an even n, and
 * 2^((n+1)/2)·Γ(n/2 + 1)/√π for an odd n (both give 1!! = 1, 3!! = 3,
 * 4!! = 8). For an n too large for the exact product. Ten guard digits
 * cover the rounding of the power of 2 and of the products.
 */
function bigFactorial2FromGamma(ce: ComputeEngine, n: number): BigDecimal {
  const digits = ce.precision;
  const prec = digits + 10;
  const g = bigGamma(ce, new BigDecimal(n).div(2, prec).add(1, prec), prec);
  const value =
    n % 2 === 0
      ? g.mul(BigDecimal.TWO.pow(n / 2, prec))
      : g
          .mul(BigDecimal.TWO.pow((n + 1) / 2, prec))
          .div(BigDecimal.pi(prec).sqrt(prec), prec);
  return value.toPrecision(digits);
}

/**
 * n!! for a negative integer n, the value of the recurrence
 * `n!! = n·(n-2)!!` run backwards from `1!! = 1`.
 *
 * - An even n is a pole: the unsigned `~oo`, for an exact and a float
 *   argument alike (as `Factorial` answers at its poles).
 * - An odd n is the rational `(-1)^((m-1)/2) / (m-2)!!` with `m = |n|`
 *   (`(-1)!! = 1`, `(-3)!! = -1`, `(-5)!! = 1/3`, `(-7)!! = -1/15`).
 *   The denominator `(m-2)!!` is an exact big-integer product. Above the
 *   exact digit cap of `Factorial2` the value stays symbolic on the exact
 *   route; under `numericApproximation` or for a float argument it is the
 *   float reciprocal of the Γ-based denominator (`bigFactorial2FromGamma`)
 *   above machine precision, and a signed float zero at machine precision,
 *   where the denominator overflows a double.
 *
 * A float argument (`(-3.0)!!`) and `numericApproximation` give a float.
 */
function negativeFactorial2(
  x: Expression,
  n: number,
  numericApproximation: boolean | undefined
): Expression | undefined {
  const ce = x.engine;
  if (n % 2 === 0) return ce.ComplexInfinity;
  const m = -n;
  const sign = ((m - 1) / 2) % 2 === 0 ? 1 : -1;
  const numeric = numericApproximation === true || hasFloatOperand([x]);
  if (m === 1) return numeric ? asFloat(ce.One) : ce.One;
  if (estimatedFactorialDigits(m - 2) / 2 > MAX_EXACT_FACTORIAL_DIGITS) {
    if (!numeric) return undefined;
    if (!bignumPreferred(ce))
      return asFloat(ce.number(sign / factorial2(m - 2)));
    const d = bigFactorial2FromGamma(ce, m - 2);
    return ce.number(
      ce._numericValue(BigDecimal.ONE.div(sign < 0 ? d.neg() : d, ce.precision))
    );
  }
  const d = run(
    bigFactorial2(ce.bignum(m - 2), ce.precision),
    ce._timeRemaining,
    ce._deadlineFrame
  ).toBigInt();
  const result = ce.number([BigInt(sign), d]);
  return numeric ? asFloat(result) : result;
}

/**
 * Γ(z) for a complex z: the double from `gammaComplex`, or, where that
 * double underflows or overflows, exp(ln Γ(z)) with a big-decimal modulus
 * (`boxExpOfComplexLog`).
 */
function gammaOfComplex(
  engine: ComputeEngine,
  z: Complex
): Expression | undefined {
  const big = boxExpOfComplexLog(
    engine,
    logGammaComplex(z),
    logGammaComplexImError(z)
  );
  if (big === null) return undefined;
  if (big !== undefined) return big;
  // The double from `gammaComplex` is a float, even when both its parts are
  // integers
  const g = gammaComplex(z);
  return engine.number(engine._inexactNumericValue({ re: g.re, im: g.im }));
}

/**
 * Box a bignum result from `bigLerchPhi`/`bigPolyLog`. Both reach this only
 * once `.N()` or an inexact operand already means the answer is a numeric
 * approximation (`evaluateLerchPhi`'s `numeric`), so unlike `boxBignumResult`
 * this never exactifies a small integer: `LerchPhi(1/2,-3,2).N()` lands on
 * exactly 102, and `.N()`'s contract is an approximation regardless of
 * magnitude — the same reason `boxComplexResult` above never exactifies the
 * double kernels' integer-valued results.
 */
export function boxBignumApprox(
  engine: ComputeEngine,
  value: BigNum
): Expression {
  return engine.number(engine._numericValue(value));
}

/** Both components of a number literal are finite machine numbers. */
function isFiniteNumberLiteral(
  x: Expression
): x is Expression & NumberLiteralInterface {
  return isNumber(x) && Number.isFinite(x.re) && Number.isFinite(x.im);
}

/**
 * The value of `Zeta(s, a)` / `HurwitzZeta(s, a)` when an operand is an
 * infinite point. Answers `undefined` when neither operand is infinite (the
 * caller continues), `null` when an operand is infinite but no value is
 * decided here (the caller stays symbolic), and otherwise the value:
 *
 * - ζ(+∞, a) for a real a > 0: every term (k + a)^(−s) with k + a > 1 goes
 *   to 0, the term a^(−s) goes to 0, 1 or +∞ as a > 1, a = 1 or a < 1.
 * - ζ(s, +∞) = 0 for Re(s) > 1: the series tail vanishes.
 * - ζ(−∞, a) and ζ(~oo, a) have no limit, the same
 *   decision as the one-operand `Zeta` (the values at the negative integers
 *   are Bernoulli polynomials, which oscillate and grow without bound).
 */
function zetaAtInfiniteOperand(
  engine: ComputeEngine,
  s: Expression,
  a: Expression
): Expression | null | undefined {
  const sPoint = infinitePoint(s);
  const aPoint = infinitePoint(a);
  if (sPoint === undefined && aPoint === undefined) return undefined;
  if (sPoint !== undefined && aPoint !== undefined) return null;
  if (sPoint !== undefined) {
    if (!isFiniteNumberLiteral(a)) return null;
    if (sPoint !== '+oo') return engine.NaN;
    if (a.isComplex || !(a.re > 0)) return null;
    if (a.re > 1) return engine.Zero;
    if (a.re === 1) return engine.One;
    return engine.PositiveInfinity;
  }
  if (aPoint === '+oo' && isFiniteNumberLiteral(s) && s.re > 1)
    return engine.Zero;
  return null;
}

/** The largest positive integer base point `a` for which the exact route
 * rewrites ζ(s, a) as ζ(s) − Σ_{k=1}^{a−1} k^(−s). Past it the rewrite is a
 * long symbolic sum, so the expression stays symbolic instead. */
const HURWITZ_PEEL_LIMIT = 20;

/**
 * The most decimal digits that ζ(s, a) − Σ_{j<m} (a + j)^−s may cancel for
 * ζ(s, a + m) to be returned in that form: for s > 1, `.N()` of the
 * difference loses about s·log10((a + m)/a) digits, so ζ(21, 15) would be 0
 * and ψ⁽⁴⁰⁾(3) 9% off at the default precision.
 */
const ZETA_PEEL_CANCELLED_DIGITS_LIMIT = 6;

/** Whether peeling ζ(s, a + m) down to ζ(s, a) cancels too many digits,
 * `ratio` being (a + m)/a. */
function zetaPeelCancels(s: number, ratio: number): boolean {
  return s * Math.log10(ratio) > ZETA_PEEL_CANCELLED_DIGITS_LIMIT;
}

/**
 * The largest order n for which ζ(−n, a) is rewritten as the Bernoulli
 * polynomial −Bₙ₊₁(a)/(n+1) (DLMF 25.11.14), in `evaluateHurwitzZeta` and
 * `evaluateGeneralizedZeta`. Bₙ₊₁'s bigint numerator and denominator grow
 * with n (denominator via von Staudt–Clausen, numerator faster than n!), so
 * past this order the closed form is expensive to build for little benefit;
 * the general kernel below stays available for a numeric `a` past the cap.
 */
const HURWITZ_NEGATIVE_ORDER_LIMIT = 100;

/**
 * The most terms `Zeta(s, −k)` adds to ζ(s) in exact form: the sum is k
 * rational terms, so past this k the expression stays unevaluated.
 */
const ZETA_NEGATIVE_INTEGER_BASE_LIMIT = 1000;

/**
 * The largest order n for which ζ(−n, a) with a SYMBOLIC `a` (a free
 * variable, or an irrational constant such as `Pi`) is rewritten as the
 * Bernoulli polynomial in `a`. The polynomial has n + 2 terms whose
 * coefficients grow faster than n!: at n = 100 it is about 4700 characters
 * long, and for a compound `a` such as `x + y` the expansion takes more
 * than a second at n = 30. Past this order the expression stays symbolic.
 * The limit is the one `PolyLog` uses for its symbolic closed form
 * (`EULERIAN_MAX_ORDER` in `numerics/polylog.ts`, 12).
 */
const HURWITZ_SYMBOLIC_ORDER_LIMIT = 12;

/**
 * The largest size, in decimal digits, of the exact computation of ζ(−n, a)
 * as a Bernoulli polynomial at a numeric `a`. The size
 * (`gaussianRationalWorkDigits`) is (n + 1) times the total digit count of
 * the numerators and denominators of the real and imaginary parts of `a`,
 * which is about the digit count of the integers in that computation.
 *
 * For a float or complex literal `a` the result is rounded to the working
 * precision, with one division: at `HURWITZ_FLOAT_DIGIT_LIMIT` that takes
 * about 10 ms. A larger `a` (many digits, as at a high `ce.precision`, or a
 * large exponent, as in `1e-5000`) uses the numeric kernel instead.
 *
 * For an exact rational `a` the result is an exact rational, which must be
 * reduced: the gcd costs more, and at `HURWITZ_EXACT_DIGIT_LIMIT` building
 * and boxing the result takes about 15 ms. Past it the expression stays
 * symbolic under `evaluate()`.
 */
const HURWITZ_FLOAT_DIGIT_LIMIT = 120_000;
const HURWITZ_EXACT_DIGIT_LIMIT = 4_000;

/**
 * ζ(−n, a) = −Bₙ₊₁(a)/(n+1) (DLMF 25.11.14), as a compute-engine expression
 * in `a`, built by Horner's method from `bernoulliPolynomialCoefficients`
 * using CE's own (exact, symbolic) arithmetic.
 *
 * Used only for a symbolic `a` (a free variable somewhere in it, or an
 * irrational value with no exact rational form, such as `Sqrt(2)`): there is
 * no numeric value to extract a rational from, so this is the only route to
 * a closed form. A numeric `a` uses `hurwitzZetaNegativeInteger` (rational)
 * or `hurwitzZetaNegativeIntegerGaussian` (float or complex) instead — exact
 * bigint arithmetic throughout, never this expression's own `.mul`/`.add`,
 * which under `.N()` would repeat the cancellation documented on
 * `hurwitzZetaNegativeIntegerGaussian`.
 */
function hurwitzZetaNegativeIntegerExpression(
  engine: ComputeEngine,
  n: number,
  a: Expression
): Expression {
  const coefficients = bernoulliPolynomialCoefficients(n + 1);
  let polynomial: Expression = engine.number(coefficients[0]);
  for (let i = 1; i < coefficients.length; i++) {
    polynomial = polynomial.mul(a);
    const c = coefficients[i];
    if (c[0] !== 0n) polynomial = polynomial.add(engine.number(c));
  }
  return polynomial.mul(engine.number([-1n, BigInt(n + 1)]));
}

/**
 * The exact bigint rational for a finite `BigDecimal`'s decimal digits
 * (`value = significand · 10^exponent`). A literal such as `2.7` is stored
 * with `significand = 27n, exponent = -1` — its exact decimal value, not a
 * binary (double) rounding of it — so this is exact for any number literal
 * written in decimal, and for a computed value it is exact to the working
 * precision that value was rounded to.
 */
function rationalFromBigDecimal(
  bd: BigDecimal | undefined
): [bigint, bigint] | undefined {
  if (bd === undefined || !bd.isFinite()) return undefined;
  const { significand, exponent } = bd;
  return exponent >= 0
    ? [significand * 10n ** BigInt(exponent), 1n]
    : [significand, 10n ** BigInt(-exponent)];
}

/**
 * The exact Gaussian rational for a finite numeric literal `a` (float or
 * complex, real and imaginary parts each read from their `BigDecimal` via
 * `rationalFromBigDecimal`), or `undefined` when `a` carries no such exact
 * decimal value (a `NaN`/infinite component, or an exact irrational such as
 * a radical, which has no `bignumRe` decimal expansion to read as exact).
 * At machine precision a float has no `bignumRe`/`bignumIm`: its double
 * parts are read as the shortest decimal that rounds to them (`2.7` for the
 * double nearest 2.7), as a literal at a higher precision is.
 */
function gaussianRationalFromNumber(
  a: Expression & NumberLiteralInterface
): GaussianRational | undefined {
  const re = rationalFromBigDecimal(a.bignumRe ?? new BigDecimal(a.re));
  if (re === undefined) return undefined;
  if (!a.isComplex) return { re, im: [0n, 1n] };
  const im = rationalFromBigDecimal(a.bignumIm ?? new BigDecimal(a.im));
  if (im === undefined) return undefined;
  return { re, im };
}

/** The approximate number of decimal digits of the integers in the exact
 * computation of ζ(−n, a) at the Gaussian rational `a` (see
 * `HURWITZ_FLOAT_DIGIT_LIMIT`). */
function gaussianRationalWorkDigits(n: number, a: GaussianRational): number {
  const bits = (x: bigint) => (x < 0n ? -x : x).toString(2).length;
  const total = bits(a.re[0]) + bits(a.re[1]) + bits(a.im[0]) + bits(a.im[1]);
  return Math.ceil((n + 1) * total * Math.log10(2));
}

/** `gaussianRationalWorkDigits` for a real rational `a`. */
function rationalWorkDigits(
  n: number,
  a: [number | bigint, number | bigint]
): number {
  return gaussianRationalWorkDigits(n, {
    re: [BigInt(a[0]), BigInt(a[1])],
    im: [0n, 1n],
  });
}

/**
 * num/den, with den > 0, as a big decimal rounded to the precision of
 * `engine` (17 digits at machine precision, enough to round to the nearest
 * double), with `bigDecimalQuotient` (`numerics/special-functions.ts`),
 * which forms the quotient with one bigint division. It reads the engine's
 * precision.
 */
function engineQuotient(
  engine: ComputeEngine,
  num: bigint,
  den: bigint
): BigDecimal {
  const digits = bignumPreferred(engine) ? engine.precision : 17;
  return bigDecimalQuotient(num, den, digits);
}

/**
 * Evaluate HurwitzZeta(s,a) = Σ (k+a)^-s, a pole at every non-positive
 * integer a when Re(s) > 0 (ported from enumeratio's `evaluateHurwitz`).
 * Shared by `HurwitzZeta` and by `Zeta`'s two-argument form for Re(a) > 0
 * or symbolic a (see `evaluateGeneralizedZeta`).
 */
function evaluateHurwitzZeta(
  engine: ComputeEngine,
  s: Expression,
  a: Expression,
  numericApproximation: boolean | undefined,
  symbolicPolynomial = true
): Expression | undefined {
  const atInfinity = zetaAtInfiniteOperand(engine, s, a);
  if (atInfinity !== undefined) return atInfinity ?? undefined;

  // ζ(-n,a) = -B_{n+1}(a)/(n+1), n ≥ 0 (DLMF 25.11.14). Checked before any
  // numeric path so N() reaches it too. Three routes, all exact bigint
  // arithmetic except the last:
  const sInt = asSmallInteger(s);
  if (sInt !== null && sInt <= 0 && -sInt <= HURWITZ_NEGATIVE_ORDER_LIMIT) {
    // 1. `a` is already tagged an exact rational or integer, with at most
    // `HURWITZ_EXACT_DIGIT_LIMIT` digits of work.
    const ra = asRational(a);
    if (
      ra !== undefined &&
      rationalWorkDigits(-sInt, ra) <= HURWITZ_EXACT_DIGIT_LIMIT
    ) {
      const exact = engine.number(
        hurwitzZetaNegativeInteger(-sInt, [BigInt(ra[0]), BigInt(ra[1])])
      );
      return numericApproximation ? exact.N() : exact;
    }

    // 2. `a` is a finite float or complex literal: its real/imaginary parts
    // are exact decimals (`rationalFromBigDecimal`), so the polynomial is
    // computed as an exact Gaussian rational and only rounded once, at the
    // end, converting to a float — never inside Horner's method, where
    // `.mul`/`.add` at the engine's working precision would lose digits to
    // the same cancellation `hurwitzZetaNegativeIntegerGaussian` avoids.
    // Float contagion: `a` is inexact, so the result is a float even under
    // plain `evaluate()`. The integers in that computation have about
    // `gaussianRationalWorkDigits` digits: past `HURWITZ_FLOAT_DIGIT_LIMIT`
    // the numeric kernel below answers instead.
    if (isNumber(a) && !a.isExact) {
      const gaussian = gaussianRationalFromNumber(a);
      if (
        gaussian !== undefined &&
        gaussianRationalWorkDigits(-sInt, gaussian) <= HURWITZ_FLOAT_DIGIT_LIMIT
      ) {
        const { re, im, den } = hurwitzZetaNegativeIntegerGaussianParts(
          -sInt,
          gaussian
        );
        // `boxBignumApprox`, not `boxBignumResult`: an integer value such as
        // `HurwitzZeta(0, 1.5) = -1` must stay a float, since `a` is a float.
        if (im === 0n)
          return boxBignumApprox(engine, engineQuotient(engine, re, den));
        return engine.number(
          engine._numericValue({
            re: engineQuotient(engine, re, den),
            im: engineQuotient(engine, im, den),
          })
        );
      }
    }

    // 3. `a` is symbolic — a free variable, or an irrational constant or
    // expression such as `Pi` (an exact radical literal such as `Sqrt(2)`
    // is a number literal, so it does not reach this route and stays
    // symbolic under `evaluate()`): build the polynomial as an expression
    // in `a`. `evaluate()` (and `.N()` with
    // `a` still a free variable, so nothing to cancel) return it directly.
    // `.N()` on a concrete irrational `a` has no exact route above to fall
    // back on and would repeat the cancellation route 2 exists to avoid, so
    // it declines here instead of guessing a guard-digit count; the general
    // kernel below is the fallback, at whatever accuracy it measures for a
    // numeric literal.
    // `symbolicPolynomial` is false when the caller's convention differs
    // from the Hurwitz one for some values of `a` (see
    // `evaluateGeneralizedZeta`). Past `HURWITZ_SYMBOLIC_ORDER_LIMIT` the
    // polynomial is too long to be useful, and the expression stays symbolic.
    if (
      !isNumber(a) &&
      symbolicPolynomial &&
      -sInt <= HURWITZ_SYMBOLIC_ORDER_LIMIT
    ) {
      const polynomial = hurwitzZetaNegativeIntegerExpression(engine, -sInt, a);
      if (!shouldNumericize(numericApproximation, a))
        return polynomial.evaluate();
      if (a.symbols.length > 0) return polynomial.N();
    }
  }

  if (sInt === 1) return engine.ComplexInfinity; // pole, every a

  const finite = isFiniteNumberLiteral;
  // The integer test reads the big decimal when there is one: the double
  // `a.re` of 1e−2000 is 0, which would make it a pole. An exact operand is
  // tested exactly: its big-decimal projection is rounded to the working
  // precision, so (−10³⁰ + 1)/10³⁰ projects to −1 at 21 digits.
  const aInteger =
    isNumber(a) &&
    !a.isComplex &&
    (a.isExact
      ? a.isInteger === true
      : (a.bignumRe?.isInteger() ?? Number.isInteger(a.re)));
  const aNonposInt = aInteger && a.re <= 0;

  // a a non-positive integer: the (k+a) = 0 term diverges when Re(s) > 0,
  // and is indeterminate on Re(s) = 0 for a non-real s.
  if (aNonposInt && finite(s) && s.re > 0) return engine.ComplexInfinity;
  if (
    numericApproximation &&
    aNonposInt &&
    finite(s) &&
    s.re === 0 &&
    s.isComplex
  )
    return engine.NaN;

  const exactRoute = !shouldNumericize(numericApproximation, s, a);

  // ζ(s, 1/2) = (2^s − 1)·ζ(s) (DLMF §25.11): at an integer s ≥ 2 ζ(s) has
  // the closed forms of the one-operand `Zeta` (ζ(2, 1/2) = π²/2), and at any
  // other exact s, a symbolic one included, `Zeta(s)` is left as it is.
  // ζ(2, 1/4) = π² + 8G and ζ(2, 3/4) = π² − 8G follow from
  // ζ(s, 1/4) ± ζ(s, 3/4) and the Dirichlet β function (G is Catalan's
  // constant).
  const ra = exactRoute ? asRational(a) : undefined;
  if (ra !== undefined && isNumber(a) && a.isExact) {
    const [an, ad] = [BigInt(ra[0]), BigInt(ra[1])];
    const sExact = !(isNumber(s) && !s.isExact);
    if (
      an === 1n &&
      ad === 2n &&
      sExact &&
      (sInt === null || (sInt >= 2 && sInt <= 100))
    )
      return engine
        .function('Multiply', [
          sInt !== null
            ? engine.number(2n ** BigInt(sInt) - 1n)
            : engine.function('Subtract', [
                engine.function('Power', [engine.number(2), s]),
                engine.One,
              ]),
          engine.function('Zeta', [s]),
        ])
        .evaluate();
    if (
      sInt === 2 &&
      ad === 4n &&
      (an === 1n || an === 3n) &&
      !shadowsLibraryName(engine, 'Pi') &&
      !shadowsLibraryName(engine, 'CatalanConstant')
    ) {
      const catalan = engine.symbol('CatalanConstant').mul(engine.number(8));
      return an === 1n
        ? engine.Pi.pow(2).add(catalan)
        : engine.Pi.pow(2).sub(catalan);
    }
  }

  // ζ(s,m), positive integer m: ζ(s) − Σ_{k=1}^{m-1} k^{-s}. Skipped for a
  // concretely complex s, which falls through to the kernel below instead.
  // The difference cancels catastrophically in machine arithmetic when
  // ζ(s, m) is small next to ζ(s) (HurwitzZeta(100, 5) ≈ 5^(−100), but both
  // ζ(100) and the sum round to 1), so only the exact route rewrites, and
  // only for m ≤ HURWITZ_PEEL_LIMIT; a numeric request uses the kernel.
  const complexS = finite(s) && s.isComplex;
  if (!complexS && aInteger && a.re >= 1) {
    const m = a.re;
    if (m === 1)
      return engine.function('Zeta', [s]).evaluate({ numericApproximation });
    if (exactRoute) {
      if (m > HURWITZ_PEEL_LIMIT) return undefined; // stay symbolic
      if (isNumber(s) && s.re > 1 && zetaPeelCancels(s.re, m)) return undefined;
      let tail = engine.number(1).pow(engine.function('Negate', [s]));
      for (let k = 2; k < m; k++)
        tail = tail.add(engine.number(k).pow(engine.function('Negate', [s])));
      return engine
        .function('Subtract', [engine.function('Zeta', [s]), tail])
        .evaluate({ numericApproximation });
    }
  }

  if (exactRoute || !finite(s) || !finite(a)) return undefined; // stay symbolic

  // Real s and real a: a term (k + a)^(−s) with k + a < 0 is complex for a
  // non-integer s, so the value is real when a ≥ 0 or s is an integer.
  const real =
    !s.isComplex && !a.isComplex && (a.re >= 0 || Number.isInteger(s.re));

  // At the engine's precision, real s and a: the bignum kernel follows
  // `ce.precision` the way `bigZeta` does for the one-operand form. A
  // complex operand stays on the double kernel below — the complex
  // special-function kernels run at machine precision at every engine
  // precision.
  // Real s and a, a < 0, non-integer s: the value is complex. The bignum
  // kernel answers or the expression stays symbolic (the doubles would give
  // 15 digits at any precision).
  if (!s.isComplex && !a.isComplex && !real && bignumPreferred(engine)) {
    const sOperand = hurwitzOperand(engine, s);
    const aOperand = hurwitzOperand(engine, a);
    if (
      hurwitzOperandIsNegative(aOperand) &&
      !hurwitzOperandIsInteger(sOperand)
    ) {
      const v = bigHurwitzZetaComplex(
        engine,
        sOperand,
        aOperand,
        engine.precision
      );
      return v === undefined
        ? undefined
        : engine.number(engine._inexactNumericValue(v));
    }
  }

  if (real && bignumPreferred(engine)) {
    const big = bigHurwitzZeta(
      engine,
      hurwitzOperand(engine, s),
      hurwitzOperand(engine, a),
      engine.precision
    );
    if (big !== undefined) return boxBignumResult(engine, big);
    // The bignum kernel declined. The double kernel's answer is used only
    // when it is finite: past the double range it overflows to ∞ or NaN
    // for a value that is finite, so the expression stays symbolic instead.
    const z = hurwitzZetaComplexWithError(
      new Complex(s.re, 0),
      new Complex(a.re, 0)
    )?.value;
    if (z === undefined || !Number.isFinite(z.re)) return undefined;
    return boxComplexResult(engine, z, real);
  }

  // The kernel reads the doubles `re`/`im`: the complex.js kernels are
  // doubles by nature (docs/plans/2026-09-27-big-decimal-imaginary-part.md §5).
  // When the kernel declines (it cannot reach 1e−12 relative, or it would
  // take too long), the expression stays symbolic rather than showing a
  // value with wrong digits.
  const z = hurwitzZetaComplexWithError(
    new Complex(s.re, s.im),
    new Complex(a.re, a.im)
  );
  if (z === undefined) return undefined;
  return boxComplexResult(engine, z.value, real);
}

/**
 * A real operand for the bignum Hurwitz kernels. An exact rational stays a
 * `[numerator, denominator]` pair so the kernel converts it at its raised
 * working precision: `a.bignumRe` of 1/3 is already rounded to
 * `ce.precision` digits, and that rounding reaches the last digit of the
 * result.
 */
export function hurwitzOperand(
  engine: ComputeEngine,
  x: Expression
): HurwitzOperand {
  const r = asRational(x);
  if (r !== undefined) return [BigInt(r[0]), BigInt(r[1])];
  return x.bignumRe ?? engine.bignum(x.re);
}

/**
 * Above this much estimated work — terms times digits of the common
 * denominator — an exact harmonic number stays symbolic (under `N()` it
 * continues through `Digamma`/`HurwitzZeta`). Each term is one big-integer
 * operation on a value of up to that many digits, so the product is the
 * running time; 10⁹ digit-steps is under a second (the budget of
 * `MAX_EXACT_RECURRENCE_WORK` in `number-theory.ts`).
 */
const MAX_EXACT_HARMONIC_WORK = 1e9;

function bigGcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a < 0n ? -a : a;
}

/**
 * The exact `H_n^(r) = Σ_{k=1}^n k^(−r)` for integers n ≥ 1 and r, as a
 * reduced `[numerator, denominator]`, or `undefined` past the work cap. The
 * terms share the denominator `lcm(1..n)^r` (`lcm(1..n) ≈ eⁿ`, 0.43·n
 * digits): the lcm takes n steps on up to 0.43·n digits, and each of the n
 * terms is an r-th power of `r·log10(lcm)` digits, whose cost grows about as
 * r times its digits (measured: 0.9 to 1.4 ns per unit of this work for
 * H(30000), H(20000, 2), H(5000, 10) and H(1000, 50)). n = 1 is 1, r = 0 is
 * n, and a negative r is a plain integer sum.
 */
function harmonicNumberExact(
  ce: ComputeEngine,
  n: number,
  r: number
): [bigint, bigint] | undefined {
  if (n === 1) return [1n, 1n];
  if (r === 0) return [BigInt(n), 1n];
  const work =
    r > 0 ? n * n * Math.LOG10E : n * (-r * Math.log10(n) + Math.log10(n) + 1);
  if (!Number.isFinite(work) || work > MAX_EXACT_HARMONIC_WORK)
    return undefined;
  let steps = 0;
  const tick = () => {
    if ((++steps & 0x3ff) === 0) checkDeadline(ce._deadlineFrame);
  };
  const bn = BigInt(n);
  if (r < 0) {
    let sum = 0n;
    for (let k = 1n; k <= bn; k++) {
      tick();
      sum += k ** BigInt(-r);
    }
    return [sum, 1n];
  }
  let lcm = 1n;
  for (let k = 2n; k <= bn; k++) {
    tick();
    lcm = (lcm / bigGcd(lcm, k)) * k;
  }
  // The work of the sum, from log10 of the lcm: of its leading 53 bits, and
  // the bits past them.
  const shift = Math.max(0, lcm.toString(2).length - 53);
  const lcmDigits =
    Math.log10(Number(lcm >> BigInt(shift))) + shift * Math.log10(2);
  if (n * ((r + 1) * lcmDigits + 1) * r > MAX_EXACT_HARMONIC_WORK)
    return undefined;
  let sum = 0n;
  const br = BigInt(r);
  for (let k = 1n; k <= bn; k++) {
    tick();
    sum += (lcm / k) ** br;
  }
  const den = lcm ** br;
  const g = bigGcd(sum, den);
  return [sum / g, den / g];
}

/**
 * The most terms of the series of `harmonicNumberNearZero()`. Each term is a
 * `bigZeta` at the working precision, so a series of a number of terms of
 * the order of the precision (|n| near 0.1) is slower than the analytic
 * continuation at a raised precision (`harmonicNumberRaised()`).
 */
const MAX_HARMONIC_SERIES_TERMS = 24;

/** The digits added to the working precision near n = 0. */
const HARMONIC_GUARD_DIGITS = 10;

/** The decimal magnitude of a nonzero finite big decimal (`3` for `123.4`). */
function bigMagnitude(x: BigNum): number {
  return x.exponent + x._digitCount();
}

/**
 * The generalized harmonic number `H_n^(r)` of a real r and a real or
 * complex `n = a + bi`, `0 < |n| < 0.1`, where `ψ(1 + n) + γ` and
 * `ζ(r) − ζ(r, 1 + n)` cancel: the binomial series of `(k + n)^(−r)`,
 * `Σ_{j ≥ 1} −(−n)^j (r)_j / j! ζ(r + j)` (`r = 1`: `n·Σ ζ(j + 2)(−n)^j`),
 * at the working precision `prec`, as `[re, im]`. It is the series of
 * `harmonicNearZero()` in the JavaScript runtime, in big decimals. At an
 * integer `r = −m ≤ 0` the term of `ζ(1)` (j = m + 1) is its limit, `nʲ/j`,
 * and the later terms are 0. Near that pole (`r` close to −m) the factor
 * `r + m` of the coefficient cancels the pole of `ζ(1 + (r + m))`, which is
 * computed with the digits that its argument loses. Each part has its own
 * relative precision: the series ends when the rest is below each part that
 * has a nonzero term. The rest of the real part is bounded by the last term,
 * and the rest of the imaginary part also by `|c|·j·|n|^(j−1)·|b|`
 * (`|sin jθ| ≤ j·|sin θ|`), so a tiny `b` ends as early as a real n. The
 * terms of a part must not cancel by more than
 * the guard digits (a large `r`, or a complex n whose real part is much
 * smaller than its terms). A complex n whose part cancels is summed again
 * once, with `extra` digits for the loss. `undefined` when a part still
 * cancels, when the series needs more than `maxTerms` terms, or when a term
 * is not finite.
 */
function harmonicNumberNearZero(
  ce: ComputeEngine,
  a: BigNum,
  b: BigNum,
  r: BigNum,
  prec: number,
  maxTerms = MAX_HARMONIC_SERIES_TERMS,
  extra = 0
): [BigNum, BigNum] | undefined {
  const guard = HARMONIC_GUARD_DIGITS;
  const p = prec + guard + extra;
  const absN = Math.hypot(a.toNumber(), b.toNumber());
  const rNum = r.toNumber();
  const rInteger = r.isInteger();
  // The terms fall by a factor of about |n| once r + j > 2: an estimate of
  // their number, and the terms of an integer r ≤ 0, which end at j = 1 − r.
  const terms =
    rInteger && rNum <= 0
      ? 1 - rNum
      : Math.max(0, Math.ceil(2 - rNum)) + Math.ceil(p / -Math.log10(absN));
  if (!(terms <= maxTerms)) return undefined;
  const tolerance = new BigDecimal(`1e-${p}`);
  // The larger part of a complex number, within √2 of its modulus.
  const norm = ([x, y]: [BigNum, BigNum]) =>
    x.abs().gt(y.abs()) ? x.abs() : y.abs();
  // The largest term of each part: a part whose terms are all 0 is exact.
  const peak: [BigNum, BigNum] = [BigDecimal.ZERO, BigDecimal.ZERO];
  // An upper bound of |n|, and its power j − 1.
  const nBound = norm([a, b]).mul(new BigDecimal('1.4143'));
  let nPower: BigNum = BigDecimal.ONE;
  let sum: [BigNum, BigNum] = [BigDecimal.ZERO, BigDecimal.ZERO];
  let c: BigNum = BigDecimal.ONE;
  let power: [BigNum, BigNum] = [BigDecimal.ONE, BigDecimal.ZERO];
  for (let j = 1; j <= 2 * maxTerms; j++) {
    checkDeadline(ce._deadlineFrame);
    // power·(−n) = (−x·a + y·b) − (x·b + y·a)i
    const [x, y] = power;
    power = [
      y.mul(b).sub(x.mul(a)).toPrecision(p),
      x.mul(b).add(y.mul(a)).neg().toPrecision(p),
    ];
    if (rInteger && rNum + j === 1) {
      const k = j % 2 === 0 ? j : -j;
      return [
        sum[0].add(power[0].div(k, p), p).toPrecision(prec),
        sum[1].add(power[1].div(k, p), p).toPrecision(prec),
      ];
    }
    // `r + j − 1` and `r + j` are exact sums.
    const d = r.add(j - 1);
    c = c.mul(d).div(j, p).toPrecision(p);
    const cp: [BigNum, BigNum] = [
      c.mul(power[0]).toPrecision(p),
      c.mul(power[1]).toPrecision(p),
    ];
    // ζ(1 + d) is about 1/d: its argument loses −log10|d| digits.
    const lost = d.isZero() ? 0 : Math.max(0, -bigMagnitude(d) + 1);
    if (lost > 4 * p) return undefined;
    const zeta = bigZeta(ce, r.add(j), p + lost);
    const t: [BigNum, BigNum] = [
      cp[0].mul(zeta).toPrecision(p),
      cp[1].mul(zeta).toPrecision(p),
    ];
    if (!t[0].isFinite() || !t[1].isFinite()) return undefined;
    for (const i of [0, 1]) if (t[i].abs().gt(peak[i])) peak[i] = t[i].abs();
    sum = [sum[0].sub(t[0], p), sum[1].sub(t[1], p)];
    if (!sum[0].isFinite() || !sum[1].isFinite()) return undefined;
    const parts = [0, 1].filter((i) => !peak[i].isZero());
    // Past `r + j = 2`, `ζ(r + j) < 2`; where the ratio of two terms,
    // `|n|·(r + j)/(j + 1)`, is below 1/2 and falls, the rest is below the
    // last term. The ratio of two bounds of the imaginary part is
    // `|n|·(r + j)/j`.
    const imBound = c.abs().mul(j).mul(nPower).mul(b.abs());
    nPower = nPower.mul(nBound).toPrecision(p);
    const bound = [
      norm(cp),
      (absN * (rNum + j)) / j < 0.5 && imBound.lt(norm(cp))
        ? imBound
        : norm(cp),
    ];
    if (
      rNum + j > 2 &&
      (absN * (rNum + j)) / (j + 1) < 0.5 &&
      parts.every((i) => bound[i].lte(sum[i].abs().mul(tolerance)))
    ) {
      // Terms much larger than a part cancel: their rounding is in it.
      const lost = Math.max(
        0,
        ...parts.map((i) =>
          sum[i].isZero()
            ? Infinity
            : bigMagnitude(peak[i]) - bigMagnitude(sum[i])
        )
      );
      if (lost > guard - 3 + extra) {
        if (extra > 0 || b.isZero() || !Number.isFinite(lost)) return undefined;
        return harmonicNumberNearZero(ce, a, b, r, prec, maxTerms, lost);
      }
      return [sum[0].toPrecision(prec), sum[1].toPrecision(prec)];
    }
  }
  return undefined;
}

/** The most terms of the series of `harmonicNumberNearZeroComplexOrder()`. */
const MAX_COMPLEX_ORDER_HARMONIC_TERMS = 64;

/**
 * The largest relative error of each part that
 * `harmonicNumberNearZeroComplexOrder()` answers, from the error estimates
 * of the kernels and the rounding of the products: 10 of the 16 digits.
 */
const COMPLEX_ORDER_HARMONIC_TOLERANCE = 1e-10;

/**
 * The generalized harmonic number `H_n^(r)` of a complex order r and a real
 * or complex `0 < |n| < 0.1`, in machine complex arithmetic (the precision of
 * `hurwitzZetaComplex`), where the continuation `ζ(r) − ζ(r, 1 + n)` can
 * cancel (to 0 at `n = 1e-30`). First the series
 * `Σ_{j ≥ 1} −(−n)^j (r)_j / j! ζ(r + j)` of `harmonicNumberNearZero()`.
 * The argument of `ζ(r + j)` is passed with `r + j − 1`, known exactly where
 * it is small, which `1 + (r + j − 1)` would round next to the pole. Past
 * `Re(r + j) = 2`, `|ζ(r + j)| ≤ ζ(2) < 1.65`, and where
 * `ρ = |n|·max(1, (|r| + j)/(j + 1)) < 1/2` the rest of the series is below
 * `1.65·|(r)_j/j!|·|n|^j·ρ/(1 − ρ)`; the series ends when that bound is below
 * 2⁻⁵³ of each part. When the series needs more than
 * `MAX_COMPLEX_ORDER_HARMONIC_TERMS` terms (a large |r|·|n|), a kernel
 * declines, or the error bound fails, the continuation. Either value is the
 * answer only when its error bound, the error estimates of the kernels plus
 * one rounding of each of the about `2j + 4` products of a term (of each of
 * the two values of the continuation), is below
 * `COMPLEX_ORDER_HARMONIC_TOLERANCE` of each part: a part that is much
 * smaller than the terms (an order next to a real number) or a continuation
 * that cancels gives `undefined`. The error estimate of a kernel is one
 * bound for both parts, so an order within about 1e-4 of the real axis
 * declines also where the continuation is accurate (`n = 0.099`,
 * `r = 2 − 10⁻⁶i`).
 */
function harmonicNumberNearZeroComplexOrder(
  n: Complex,
  r: Complex
): Complex | undefined {
  const one = new Complex(1, 0);
  const accept = (value: Complex, error: number) =>
    Number.isFinite(value.re) &&
    Number.isFinite(value.im) &&
    error <=
      COMPLEX_ORDER_HARMONIC_TOLERANCE *
        Math.min(Math.abs(value.re), Math.abs(value.im));

  const series = (): { value: Complex; error: number } | undefined => {
    const absN = n.abs();
    const absR = r.abs();
    const minusN = n.neg();
    let c = one;
    let power = one;
    let sum = new Complex(0, 0);
    let error = 0;
    for (let j = 1; j <= MAX_COMPLEX_ORDER_HARMONIC_TERMS; j++) {
      // `d = r + j − 1` is exact where it is small (Sterbenz).
      const d = new Complex(r.re + (j - 1), r.im);
      c = c.mul(d).div(j);
      power = power.mul(minusN);
      const cp = c.mul(power);
      const zeta = hurwitzZetaComplexWithError(
        new Complex(r.re + j, r.im),
        one,
        d
      );
      if (zeta === undefined) return undefined;
      const t = cp.mul(zeta.value);
      if (!Number.isFinite(t.re) || !Number.isFinite(t.im)) return undefined;
      sum = sum.sub(t);
      error += cp.abs() * zeta.error + (2 * j + 4) * 2 ** -53 * t.abs();
      const rho = absN * Math.max(1, (absR + j) / (j + 1));
      if (r.re + j <= 2 || rho >= 0.5) continue;
      const rest = (1.65 * cp.abs() * rho) / (1 - rho);
      if (rest <= Math.min(Math.abs(sum.re), Math.abs(sum.im)) * 2 ** -53)
        return { value: sum, error: error + rest };
    }
    return undefined;
  };
  const fromSeries = series();
  if (fromSeries !== undefined && accept(fromSeries.value, fromSeries.error))
    return fromSeries.value;

  const z1 = hurwitzZetaComplexWithError(r, one);
  const z2 = hurwitzZetaComplexWithError(r, n.add(1));
  if (z1 === undefined || z2 === undefined) return undefined;
  const value = z1.value.sub(z2.value);
  const error =
    z1.error + z2.error + 2 ** -52 * (z1.value.abs() + z2.value.abs());
  return accept(value, error) ? value : undefined;
}

/**
 * The generalized harmonic number `H_n^(r)` of a real `0 < |n| < 0.1` by the
 * analytic continuation `ψ(1 + n) + γ` (no `r`) or `ζ(r) − ζ(r, 1 + n)`, at a
 * precision raised by the digits that the difference loses: first
 * `−log10|n|`, then the loss it measures (a value whose leading term is
 * 0, as `H(n, −5) ≈ −n²/12`). `undefined` when the value still has fewer
 * than the working digits `prec`, or a kernel declines.
 */
function harmonicNumberRaised(
  ce: ComputeEngine,
  n: BigNum,
  r: BigNum | undefined,
  prec: number
): BigNum | undefined {
  const at = (digits: number) => {
    const shifted = n.add(1);
    const [a, b] =
      r === undefined
        ? [bigDigamma(ce, shifted, digits), BigDecimal.eulerGamma(digits)]
        : [
            bigZeta(ce, r, digits),
            bigHurwitzZeta(ce, r, shifted, digits)?.neg(),
          ];
    if (a === undefined || b === undefined) return undefined;
    if (!a.isFinite() || !b.isFinite()) return undefined;
    const value = a.add(b, digits).toPrecision(digits);
    const largest = Math.max(
      a.isZero() ? -Infinity : bigMagnitude(a),
      b.isZero() ? -Infinity : bigMagnitude(b)
    );
    const lost = value.isZero() ? Infinity : largest - bigMagnitude(value);
    return { value, kept: digits - Math.max(0, lost) };
  };
  const limit = prec + MAX_CANCELLATION_EXTRA_DIGITS;
  let digits = Math.min(
    limit,
    prec +
      Math.ceil(-Math.log10(Math.abs(n.toNumber()))) +
      HARMONIC_GUARD_DIGITS
  );
  let result = at(digits);
  if (result === undefined) return undefined;
  if (result.kept < prec + CANCELLATION_DIGITS && digits < limit) {
    // The loss is now measured (the full precision when the value was 0).
    const lost = Number.isFinite(result.kept) ? digits - result.kept : digits;
    digits = Math.min(limit, prec + lost + HARMONIC_GUARD_DIGITS);
    result = at(digits);
    if (result === undefined) return undefined;
  }
  if (result.kept < prec + CANCELLATION_DIGITS) return undefined;
  return result.value.toPrecision(prec);
}

/**
 * `H_n^(−m) = ζ(−m, 1) − ζ(−m, 1 + n)` for an integer `m ≥ 0` and a complex
 * float `n`: the difference of the Bernoulli polynomials of
 * `hurwitzZetaNegativeIntegerGaussianParts`, as an exact Gaussian rational,
 * rounded once to the working precision. Each part keeps its digits, where
 * the difference of the two rounded values cancels (`H(n, 0) = n`, and the
 * real part `−10⁻⁹⁰` of `H(10⁻³⁰(1+i), −3)`). `undefined` past the limits of
 * the exact route of `evaluateHurwitzZeta`.
 */
function harmonicNumberNonpositiveOrder(
  engine: ComputeEngine,
  n: Expression & NumberLiteralInterface,
  m: number
): Expression | undefined {
  if (m > HURWITZ_NEGATIVE_ORDER_LIMIT) return undefined;
  const gaussian = gaussianRationalFromNumber(n);
  if (gaussian === undefined) return undefined;
  const [num, den] = gaussian.re;
  const a = { re: [num + den, den] as [bigint, bigint], im: gaussian.im };
  if (gaussianRationalWorkDigits(m, a) > HURWITZ_FLOAT_DIGIT_LIMIT)
    return undefined;
  const at1 = hurwitzZetaNegativeIntegerGaussianParts(m, {
    re: [1n, 1n],
    im: [0n, 1n],
  });
  const atA = hurwitzZetaNegativeIntegerGaussianParts(m, a);
  return engine.number(
    engine._numericValue({
      re: engineQuotient(
        engine,
        at1.re * atA.den - atA.re * at1.den,
        at1.den * atA.den
      ),
      im: engineQuotient(engine, -atA.im, atA.den),
    })
  );
}

/**
 * Evaluate HarmonicNumber(n) = Σ_{k=1}^n 1/k and HarmonicNumber(n, r) =
 * Σ_{k=1}^n 1/k^r.
 *
 * - A non-negative integer n with an integer (or no) r is the exact sum,
 *   declined past `MAX_EXACT_HARMONIC_WORK`; n = 0 is the empty sum, 0.
 * - A negative integer n is a pole (`~∞`, as Wolfram) in the one-argument
 *   form and for Re(r) > 0; for another r the value is left symbolic.
 * - A rational `n` (and `r` absent or 1) whose `ψ(n + 1)` has an exact value
 *   (`digammaAtExactRational`) is that value plus γ: `H(1/2)` is
 *   `2 − 2 ln 2`. Another rational stays symbolic.
 * - Elsewhere, under `N()` or with an inexact operand, the analytic
 *   continuation: H_z = ψ(z+1) + γ (DLMF 5.15.2) and, for r ≠ 1,
 *   H_z^(r) = ζ(r) − ζ(r, z+1) (DLMF 25.11.1), through `Digamma` and
 *   `HurwitzZeta` so every route and precision is theirs. A non-finite
 *   answer declines. With a complex n or r, whose kernels are machine
 *   kernels, the continuation is at machine precision. For a real
 *   `|n| < 0.1` and a real r, where that difference cancels, the series of
 *   `harmonicNumberNearZero()` when it is short, else the continuation at a
 *   raised precision (`harmonicNumberRaised()`), which declines when it
 *   still cancels. A complex n with an integer r ≤ 0 is the exact difference of
 *   `harmonicNumberNonpositiveOrder()`; with another real r or none, a
 *   complex `|n| < 0.1` takes the same series when it is short. A complex
 *   order with a real or complex `0 < |n| < 0.1` takes the series or the
 *   continuation of `harmonicNumberNearZeroComplexOrder()` at machine
 *   precision, and stays unevaluated when neither has a bounded error.
 */
function evaluateHarmonicNumber(
  engine: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined
): Expression | undefined {
  const [n, r] = ops;
  if (n === undefined || ops.length > 2) return undefined;
  const numeric = (expr: Expression) =>
    numericApproximation ? expr.N() : expr.evaluate();

  if (isNumber(n)) {
    const point = infinitePoint(n);
    if (point === '+oo') {
      if (r === undefined) return engine.PositiveInfinity;
      // H_∞^(r) = ζ(r) for Re(r) > 1, and diverges for r = 1.
      if (isNumber(r) && !r.isComplex && !r.isNaN && r.re > 1)
        return numeric(engine.function('Zeta', [r]));
      return undefined;
    }
    if (point !== undefined) return engine.NaN;
  }

  const nInt = isNumber(n) && !n.isComplex ? asSmallInteger(n) : null;
  const rInt = r === undefined ? 1 : asSmallInteger(r);

  if (nInt !== null && nInt < 0) {
    const pole = r === undefined || (isNumber(r) && !r.isNaN && r.re > 0);
    return pole ? engine.ComplexInfinity : undefined;
  }
  if (nInt === 0) return engine.Zero;
  if (nInt !== null && rInt !== null) {
    const exact = harmonicNumberExact(engine, nInt, rInt);
    if (exact !== undefined) return numeric(engine.number(exact));
  }

  const one = r === undefined || (isNumber(r) && !r.isComplex && r.re === 1);
  const shifted = engine.function('Add', [n, engine.One]);
  const numericize = shouldNumericize(numericApproximation, n, r);
  if (!numericize && (r === undefined || r.isSame(1)) && isNumber(n)) {
    const psi = digammaAtExactRational(engine, shifted.evaluate());
    if (psi !== undefined)
      return engine
        .function('Add', [psi, engine.symbol('EulerGamma')])
        .evaluate();
  }

  if (!numericize) return undefined;
  if (!isNumber(n) || (r !== undefined && !isNumber(r))) return undefined;
  // Near n = 0 the analytic continuation below cancels (to 0 at
  // `n = 1e-30`): a real n and r take the series when it is short, else the
  // continuation at a raised precision. A complex n with an integer order
  // r = −m ≤ 0 is the exact difference ζ(−m, 1) − ζ(−m, 1 + n) of the
  // Bernoulli polynomials, rounded once. With another real order or none, a
  // complex n with |n| < 0.1 takes the series, with up to twice the terms of
  // a real n: at the working precision when it is short, else at machine
  // precision (about 17 digits, the precision of the complex kernels of the
  // continuation), where it covers |n| < 0.1 for r > −5. (At a high
  // precision a |n| near 0.1 needs too many terms, and the value has the 17
  // digits of the machine series.) When the series fails at machine
  // precision too, the value stays unevaluated: the machine continuation
  // would cancel in the same part, or read a part too small for a double
  // as 0.
  const realR = r === undefined || (!r.isComplex && Number.isFinite(r.re));
  // A complex order takes the series of complex coefficients at machine
  // precision, the precision of the continuation.
  if (
    r !== undefined &&
    isNumber(r) &&
    r.isComplex &&
    Number.isFinite(r.re) &&
    Number.isFinite(r.im) &&
    Number.isFinite(n.re) &&
    Number.isFinite(n.im)
  ) {
    const absN = Math.hypot(n.re, n.im);
    if (absN > 0 && absN < 0.1) {
      const value = harmonicNumberNearZeroComplexOrder(
        engine.complex(n.re, n.im),
        engine.complex(r.re, r.im)
      );
      return value === undefined ? undefined : engine.number(value);
    }
  }
  if (n.isComplex && rInt !== null && rInt <= 0 && r !== undefined) {
    const value = harmonicNumberNonpositiveOrder(engine, n, -rInt);
    if (value !== undefined) return value;
  }
  if (
    n.isComplex &&
    realR &&
    Math.hypot(n.re, n.im) < 0.1 &&
    Number.isFinite(n.re) &&
    Number.isFinite(n.im)
  ) {
    const series = (working: number) => {
      const br = engine._withTransientPrecision(
        working + HARMONIC_GUARD_DIGITS,
        () => {
          const v = (r ?? engine.One).N();
          return isNumber(v) ? (v.bignumRe ?? engine.bignum(v.re)) : undefined;
        }
      );
      if (br === undefined) return undefined;
      return harmonicNumberNearZero(
        engine,
        n.bignumRe ?? engine.bignum(n.re),
        n.bignumIm ?? engine.bignum(n.im),
        br,
        working,
        2 * MAX_HARMONIC_SERIES_TERMS
      );
    };
    const big = bignumPreferred(engine);
    const value =
      (big
        ? series(Math.max(engine.precision, MACHINE_PRECISION))
        : undefined) ?? series(MACHINE_PRECISION + 2);
    if (value === undefined) return undefined;
    // Above machine precision the parts stay big decimals: a part such as
    // `1.5e-400` is 0 as a double.
    return engine.number(
      big
        ? engine._numericValue({ re: value[0], im: value[1] })
        : engine.complex(value[0].toNumber(), value[1].toNumber())
    );
  }
  if (!n.isComplex && Math.abs(n.re) < 0.1 && realR) {
    const working = Math.max(engine.precision, MACHINE_PRECISION);
    const [bn, br] = engine._withTransientPrecision(
      working + HARMONIC_GUARD_DIGITS,
      () =>
        [n, r ?? engine.One].map((x) => {
          const v = x.N();
          return isNumber(v) ? (v.bignumRe ?? engine.bignum(v.re)) : undefined;
        })
    );
    if (bn !== undefined && br !== undefined && bn.isFinite() && !bn.isZero()) {
      const value =
        harmonicNumberNearZero(engine, bn, BigDecimal.ZERO, br, working)?.[0] ??
        harmonicNumberRaised(engine, bn, one ? undefined : br, working);
      if (value === undefined) return undefined;
      return bignumPreferred(engine)
        ? boxBignumResult(engine, value)
        : engine.number(value.toNumber());
    }
  }
  const value = one
    ? engine.function('Add', [
        engine.function('Digamma', [shifted]),
        engine.symbol('EulerGamma'),
      ])
    : engine.function('Subtract', [
        engine.function('Zeta', [r!]),
        engine.function('HurwitzZeta', [r!, shifted]),
      ]);
  // The kernels of a complex `n` or `r` (`Digamma`, `Zeta`, `HurwitzZeta`)
  // are machine kernels: above machine precision, a sum with `γ` or `ζ(r)`
  // at the working precision would show digits that are those of the
  // constant, not of the kernel. The continuation is then at machine
  // precision.
  const machineKernels =
    bignumPreferred(engine) &&
    (n.isComplex || (r !== undefined && r.isComplex));
  const result = machineKernels
    ? engine._withTransientPrecision(MACHINE_PRECISION, () => value.N())
    : value.N();
  // A pole or an unevaluated kernel is not an answer.
  if (!isNumber(result) || result.isNaN) return undefined;
  return result;
}

/**
 * Evaluate Zeta(s,a), Wolfram's generalized zeta: identical to HurwitzZeta
 * for Re(a) > 0 or symbolic a; at a = 0, -1, -2, … it uses a different,
 * always-finite convention instead (`zetaGeneralizedComplex`), so
 * `Zeta(s, 0) = ζ(s)` where `HurwitzZeta(s, 0)` is a pole.
 */
function evaluateGeneralizedZeta(
  engine: ComputeEngine,
  s: Expression,
  a: Expression,
  numericApproximation: boolean | undefined
): Expression | undefined {
  // s = 1 is a pole at every base point a, in this convention too: the
  // finitely many terms off the positive axis are finite, and the rest is
  // a Hurwitz ζ(1, ·).
  const sInt = asSmallInteger(s);
  if (sInt === 1) return engine.ComplexInfinity;

  // At s = 0 every term is 1 and the omitted one counts: 1/2 − a for every
  // base point, as `HurwitzZeta(0, a)`. No correction for the omission, which
  // would make `Zeta(0, 0)` −1/2 and `Zeta(0, −1)` 1/2.
  if (
    sInt === 0 &&
    !(isNumber(s) && s.isComplex) &&
    isNumber(a) &&
    isFiniteNumberLiteral(a)
  ) {
    const value = engine.number([1, 2]).sub(a);
    return numericApproximation ? value.N() : value;
  }

  // A symbolic `a` gets the Bernoulli polynomial of `evaluateHurwitzZeta`
  // only when `a` is known to be positive, or at s = 0, where both
  // conventions give 1/2 − a (above): for a negative `a` the terms with
  // k + a < 0 are |k + a|^(−s) here, so at a = −5/2 Zeta(−1, a) is 109/24,
  // while the polynomial −a²/2 + a/2 − 1/12 (the Hurwitz value) is −107/24.
  if (!isNumber(a) || a.re > 0)
    return evaluateHurwitzZeta(
      engine,
      s,
      a,
      numericApproximation,
      isNumber(a) || a.isPositive === true || sInt === 0
    );

  if (!a.isComplex && a.re === 0)
    return engine.function('Zeta', [s]).evaluate({ numericApproximation });

  // Exact integer s > 1 and a = −k: the terms n < k are j^(−s) for j = k − n
  // from 1 to k, the term n = k is omitted and n > k sums to ζ(s), so
  // Zeta(2, −1) is 1 + ζ(2).
  const aInt = asSmallInteger(a);
  if (
    !numericApproximation &&
    sInt !== null &&
    sInt > 1 &&
    aInt !== null &&
    aInt < 0 &&
    -aInt <= ZETA_NEGATIVE_INTEGER_BASE_LIMIT &&
    isNumber(s) &&
    s.isExact &&
    isNumber(a) &&
    a.isExact
  ) {
    // Σ_{j=1..k} j^(−s) as a reduced fraction
    let num = 0n;
    let den = 1n;
    for (let j = 1n; j <= BigInt(-aInt); j++) {
      const d = j ** BigInt(sInt);
      num = num * d + den;
      den *= d;
      const g = bigintGcd(num, den);
      num /= g;
      den /= g;
    }
    const head = engine.function('Zeta', [s]).evaluate();
    return head.add(engine.number([num, den]));
  }

  const atInfinity = zetaAtInfiniteOperand(engine, s, a);
  if (atInfinity !== undefined) return atInfinity ?? undefined;

  // Integer s = −n ≤ 0 and rational a < 0: every term |k + a|^n is rational
  // and the rest is the Bernoulli closed form of `evaluateHurwitzZeta`.
  if (sInt !== null && sInt <= 0 && -sInt <= HURWITZ_NEGATIVE_ORDER_LIMIT) {
    const ra = asRational(a);
    if (
      ra !== undefined &&
      rationalWorkDigits(-sInt, ra) <= HURWITZ_EXACT_DIGIT_LIMIT
    ) {
      const value = generalizedZetaNegativeInteger(-sInt, [
        BigInt(ra[0]),
        BigInt(ra[1]),
      ]);
      if (value !== undefined) {
        const exact = engine.number(value);
        return numericApproximation ? exact.N() : exact;
      }
    }
  }

  if (
    !shouldNumericize(numericApproximation, s, a) ||
    !isFiniteNumberLiteral(s) ||
    !isFiniteNumberLiteral(a)
  )
    return undefined; // stay symbolic

  // Real s and real a: the terms off the positive axis are |k + a|^(−s)
  // and the rest is a Hurwitz ζ at a positive base point, all real.
  const real = !s.isComplex && !a.isComplex;

  if (real && bignumPreferred(engine)) {
    const big = bigZetaGeneralized(
      engine,
      hurwitzOperand(engine, s),
      hurwitzOperand(engine, a),
      engine.precision
    );
    if (big !== undefined) return boxBignumResult(engine, big);
    // As in `evaluateHurwitzZeta`: a non-finite double answer for a finite
    // value stays symbolic.
    const z = zetaGeneralizedComplexWithError(
      new Complex(s.re, 0),
      new Complex(a.re, 0)
    )?.value;
    if (z === undefined || !Number.isFinite(z.re)) return undefined;
    return boxComplexResult(engine, z, real);
  }

  // The kernel reads the doubles `re`/`im`: the complex.js kernels are
  // doubles by nature (docs/plans/2026-09-27-big-decimal-imaginary-part.md §5).
  // A kernel decline leaves the expression symbolic, as in
  // `evaluateHurwitzZeta`.
  const z = zetaGeneralizedComplexWithError(
    new Complex(s.re, s.im),
    new Complex(a.re, a.im)
  );
  if (z === undefined) return undefined;
  return boxComplexResult(engine, z.value, real);
}

/**
 * Evaluate LerchPhi(z,s,a) = Σ_{k≥0} zᵏ(k+a)^(−s), the Lerch transcendent
 * (ported from enumeratio's `lerch-phi.ts`; the machine kernel is
 * `numerics/lerch-phi.ts`'s `lerchPhiComplex`). Generalizes `HurwitzZeta`
 * (z = 1), delegated below so it inherits the same exact closed forms.
 */
function evaluateLerchPhi(
  engine: ComputeEngine,
  z: Expression,
  s: Expression,
  a: Expression,
  numericApproximation: boolean | undefined,
  expression?: Expression
): Expression | undefined {
  const finite = isFiniteNumberLiteral;
  // A float operand makes every result a float, the shortcuts below
  // included: LerchPhi(1.0, 2, 1) is the float 1.6449…, not the exact π²/6.
  const numeric =
    numericApproximation || [z, s, a].some((x) => isNumber(x) && !x.isExact);
  const zIsZero = isNumber(z) && z.re === 0 && !z.isComplex;
  // The pole and the indeterminate case below need z ≠ 0: at z = 0 only the
  // k = 0 term remains. A symbolic z of unknown sign is not proven nonzero.
  const zNonZero =
    (isNumber(z) && !zIsZero) || z.isPositive === true || z.isNegative === true;

  // Φ(1,s,a) = ζ(s,a): the same exact closed forms and EM kernel as
  // `HurwitzZeta`.
  if (isNumber(z) && !z.isComplex && z.re === 1)
    return engine
      .function('HurwitzZeta', [s, a])
      .evaluate({ numericApproximation: numeric });

  // Φ(0,s,a) = a^(−s): only the k = 0 term survives (0⁰ = 1).
  if (zIsZero) {
    const viaPower = engine
      .function('Power', [a, engine.function('Negate', [s])])
      .evaluate({ numericApproximation: numeric });
    // The term is the principal power (DLMF 25.14.1), as in the series the
    // kernel sums: e^(−s·Ln a). `Power` takes the REAL root of a negative
    // base for a rational exponent with an odd denominator, and reads a
    // float exponent as the nearest p/q: a < 0 with s = 2.976 gave the real
    // 0.0542 where Φ(0, 2.976, −2.664) is −0.0540 − 0.0041i, and the exact
    // Φ(0, 1/3, −8) gave −1/2 where it is (1/2)·e^(−iπ/3). When `Power`
    // answers a real number for a negative base and a non-integer order,
    // it took that root, and the exponential form is the value instead:
    // the exact `e^(−s·ln a)` under `evaluate()`, whose `.N()` is the
    // principal value. The real answer is read off its TYPE, not its form:
    // `Power` folds `(−8)^(−1/3)` to the literal `−1/2` but leaves
    // `(−3)^(−1/3)` as the symbolic `−1/root(3)(3)`, typed `real`, and both
    // are the real root. A `Power` that answers a complex value (an even
    // denominator, `(−4)^(−1/2) = −i/2`) is already the principal value and
    // is kept. The base may be an exact negative number that is not a
    // literal (`−√2`), so its sign is read with `isNegative`. (Mathematica's
    // `LerchPhi` sums `|k + a|^(−s)` instead, as its generalized `Zeta[s, a]`
    // does, and answers the real `1/2` for Φ(0, 1/3, −8); the engine follows
    // the series it sums for every other `z`, which is DLMF's and mpmath's.)
    if (
      a.isNegative === true &&
      a.type.matches('real') &&
      isNumber(s) &&
      !s.isComplex &&
      Number.isFinite(s.re) &&
      !Number.isInteger(s.re) &&
      viaPower.type.matches('real')
    )
      return engine
        .function('Exp', [
          engine.function('Multiply', [
            engine.function('Negate', [s]),
            engine.function('Ln', [a]),
          ]),
        ])
        .evaluate({ numericApproximation: numeric });
    return viaPower;
  }

  // Φ(z,0,a) = 1/(1 − z), independent of a — the geometric series and its
  // continuation.
  const sInt = asSmallInteger(s);
  if (sInt === 0)
    return engine
      .function('Divide', [
        engine.number(1),
        engine.function('Subtract', [engine.number(1), z]),
      ])
      .evaluate({ numericApproximation: numeric });

  // A negative integer order s = −n (n ≤ EULERIAN_MAX_ORDER), and an exact
  // rational z (z ≠ 1, taken above) and a: expand (k + a)ⁿ by the binomial
  // theorem,
  //   Φ(z, −n, a) = Σₖ (k + a)ⁿ zᵏ = aⁿ/(1 − z) + Σⱼ₌₁ⁿ C(n, j)·aⁿ⁻ʲ·Li₋ⱼ(z).
  // The j = 0 sum is the geometric series (its k = 0 term included); for
  // j ≥ 1 the k = 0 term is 0, and the sum is the polylogarithm Li₋ⱼ(z), a
  // rational function of z (`polylogReduce`). The value is exact, also at a
  // zero, where the numeric kernel declines because a zero has no relative
  // error it can vouch for: Φ(−1, −1, 1/2) = 0, as in Wolfram. The j = n
  // term has no power of a, so a = 0 does not make 0⁰.
  //
  // Under `.N()` the operands arrive approximated (1/2 as 0.5). An operand
  // that was an exact rational literal is read again from the expression
  // before evaluation, which costs nothing, as the rounding functions do
  // (`originalOperand()`). An exact radical (`√2`) is not used: the closed
  // form would be a large expression with radicals in its denominators.
  const isExactRational = (x: Expression | undefined): x is Expression =>
    x !== undefined &&
    isNumber(x) &&
    x.isExact &&
    !x.isComplex &&
    asRational(x) !== undefined;
  const exactOperand = (
    x: Expression,
    index: number
  ): Expression | undefined => {
    if (isExactRational(x)) return x;
    if (!numericApproximation) return undefined;
    const original = originalOperand(expression, index);
    return isExactRational(original) ? original : undefined;
  };
  const exactZ = exactOperand(z, 0);
  const exactA = exactOperand(a, 2);
  if (
    sInt !== null &&
    sInt < 0 &&
    -sInt <= EULERIAN_MAX_ORDER &&
    exactZ !== undefined &&
    !exactZ.isSame(1) &&
    exactA !== undefined
  ) {
    z = exactZ;
    a = exactA;
    const n = -sInt;
    const terms: Expression[] = [
      engine.function('Divide', [
        engine.function('Power', [a, engine.number(n)]),
        engine.function('Subtract', [engine.One, z]),
      ]),
    ];
    let binomial = 1;
    for (let j = 1; j <= n; j++) {
      binomial = (binomial * (n - j + 1)) / j;
      const polylog = engine.function('PolyLog', [engine.number(-j), z]);
      terms.push(
        engine.function(
          'Multiply',
          j === n
            ? [engine.number(binomial), polylog]
            : [
                engine.number(binomial),
                engine.function('Power', [a, engine.number(n - j)]),
                polylog,
              ]
        )
      );
    }
    const exact = engine.function('Add', terms).evaluate();
    // A float order (`s = -3.0`) makes the result a float, as any float
    // operand does.
    if (!numeric) return exact;
    // `.N()` of an exact integer is the exact integer: box it as a float,
    // since `.N()` promises a numeric approximation (Φ(1/2, −3, 1) is 52.0).
    const approx = exact.N();
    if (!isNumber(approx) || !approx.isExact) return approx;
    return engine.number(
      engine._inexactNumericValue(
        approx.isComplex
          ? { re: approx.re, im: approx.im }
          : (approx.bignumRe ?? approx.re)
      )
    );
  }

  // Φ(z, s, 1) = Li_s(z)/z for z ≠ 0 (DLMF §25.14, §25.12), where `PolyLog`
  // has a closed form: Φ(1/2, 1, 1) = 2 ln 2.
  if (!numeric && zNonZero && isNumber(a) && a.isSame(1)) {
    const li = engine.function('PolyLog', [s, z]).evaluate();
    if (li.operator !== 'PolyLog') return li.div(z).evaluate();
  }
  // Φ(−1, s, 1/2) = 2ˢ β(s) (DLMF §25.14), β the Dirichlet beta function.
  if (
    !numeric &&
    isNumber(z) &&
    z.isSame(-1) &&
    isNumber(s) &&
    s.isExact &&
    isNumber(a) &&
    a.isSame(engine.number([1, 2]))
  ) {
    const beta = engine.function('DirichletBeta', [s]).evaluate();
    if (beta.operator !== 'DirichletBeta')
      return engine.number(2).pow(s).mul(beta).evaluate();
  }

  // a a non-positive integer, Re(s) > 0, z ≠ 0: the (k+a) = 0 term
  // diverges — the same pole `evaluateHurwitzZeta` gives `HurwitzZeta` at a
  // non-positive integer base point, since a nonzero zᵏ never cancels it.
  // The integer test reads the big decimal when there is one: the double
  // `a.re` of 1e−2000 is 0, which would make it a pole. An exact operand is
  // tested exactly: its big-decimal projection is rounded to the working
  // precision, so (−10³⁰ + 1)/10³⁰ projects to −1 at 21 digits.
  const aNonposInt =
    isNumber(a) &&
    !a.isComplex &&
    (a.isExact
      ? a.isInteger === true
      : (a.bignumRe?.isInteger() ?? Number.isInteger(a.re))) &&
    a.re <= 0;
  if (aNonposInt && finite(s) && s.re > 0 && zNonZero)
    return engine.ComplexInfinity;
  // Re(s) = 0, s ≠ 0, same base point, z ≠ 0: 0^(−s) = 0^(−i·Im(s)) doesn't
  // converge to any value (it winds the unit circle) — the same
  // indeterminate case `evaluateHurwitzZeta` answers `NaN` for under `N()`.
  if (
    numeric &&
    aNonposInt &&
    finite(s) &&
    s.re === 0 &&
    s.isComplex &&
    zNonZero
  )
    return engine.NaN;

  if (
    !shouldNumericize(numericApproximation, z, s, a) ||
    !finite(z) ||
    !finite(s) ||
    !finite(a)
  )
    return undefined; // stay symbolic

  // Real z, s, a inside the series' disk of convergence, above machine
  // precision: the arbitrary-precision series (`bigLerchPhi`) answers the
  // requested digits directly, the way `bigHurwitzZeta` does for
  // `HurwitzZeta` (cortex-js/compute-engine#374). Outside |z| < 1, or for
  // a complex operand, the double continuation below is unchanged.
  if (
    !z.isComplex &&
    !s.isComplex &&
    !a.isComplex &&
    Math.abs(z.re) < 1 &&
    bignumPreferred(engine)
  ) {
    const big = bigLerchPhi(
      engine,
      hurwitzOperand(engine, z),
      hurwitzOperand(engine, s),
      hurwitzOperand(engine, a),
      engine.precision
    );
    // `null`: the series cannot reach the digits (z near the rim); decline
    // rather than box the double kernel's 15 digits as more.
    if (big === null) return undefined;
    if (big !== undefined) return boxBignumApprox(engine, big);
  }

  const result = lerchPhiComplex(
    new Complex(z.re, z.im),
    new Complex(s.re, s.im),
    new Complex(a.re, a.im)
  );
  if (result === undefined) return undefined; // continuation declined; stay symbolic

  // Real when every operand is real, z is off the [1, ∞) branch cut, and
  // a ≥ 0 or s is an integer keeps every term real — the same predicate
  // `evaluateHurwitzZeta` uses, restricted to the cut-free side of z.
  const real =
    !z.isComplex &&
    !s.isComplex &&
    !a.isComplex &&
    z.re < 1 &&
    (a.re >= 0 || Number.isInteger(s.re));
  return boxComplexResult(engine, result, real);
}

/**
 * Largest |n| for which `DirichletEta(n)` and `DirichletBeta(n)` build their
 * exact closed form (a rational times a power of π, a Bernoulli or Euler
 * number): the numbers grow like n!, and past the limit the exact answer is
 * unreadable. Beyond it `.N()` still evaluates; the exact form stays symbolic.
 */
const DIRICHLET_EXACT_ORDER_LIMIT = 100;

/** The integer value of a real number literal, or `null`. */
function dirichletInteger(s: Expression): number | null {
  // `asSmallInteger` reads the exact value: 1 + 10^−30 projects to the double 1.
  const n = asSmallInteger(s);
  return n !== null && Math.abs(n) <= DIRICHLET_EXACT_ORDER_LIMIT ? n : null;
}

/**
 * The real operand as a big decimal, at `ce.precision` digits. An exact
 * rational is divided exactly: its double projection is wrong for
 * 1 + 10^−30, and `bignumRe` is absent for a rational.
 */
export function bigRealOperand(engine: ComputeEngine, s: Expression): BigNum {
  const operand = hurwitzOperand(engine, s);
  return operand instanceof BigDecimal
    ? operand
    : new BigDecimal(operand[0]).div(
        new BigDecimal(operand[1]),
        engine.precision
      );
}

/** A double-kernel value as a machine number, as `boxComplexResult` boxes it. */
function machineNumberOrUndefined(expr: Expression): Expression | undefined {
  if (!isFiniteNumberLiteral(expr)) return undefined;
  return boxComplexResult(
    expr.engine,
    { re: expr.re, im: expr.im },
    !expr.isComplex
  );
}

/**
 * Evaluate DirichletEta(s) = Σ_{n≥1} (−1)^{n−1} n^{−s} = (1 − 2^{1−s}) ζ(s),
 * an entire function: η(1) = ln 2 (the pole of ζ cancels), η(0) = 1/2, and
 * at the even integers a rational multiple of a power of π.
 *
 * Real s runs on the arbitrary-precision kernel `bigDirichletEta`, which
 * adds the digits that the cancellation near s = 1 costs. A complex s, or a
 * precision at most the machine's, uses the double kernels; within
 * `DIRICHLET_NEAR_POLE` of s = 1 there the alternating series is summed as
 * Φ(−1, s, 1), which has no pole to cancel.
 */
function evaluateDirichletEta(
  engine: ComputeEngine,
  s: Expression,
  numericApproximation: boolean | undefined
): Expression | undefined {
  const point = isNumber(s) ? infinitePoint(s) : undefined;
  if (point === '+oo') return engine.One;
  // No limit at −∞ or ~oo, as for ζ: the indeterminate form.
  if (point !== undefined) return engine.NaN;
  if (!isFiniteNumberLiteral(s)) return undefined;
  const numeric = shouldNumericize(numericApproximation, s);
  const finish = (e: Expression) => (numeric ? e.N() : e.evaluate());

  const n = dirichletInteger(s);
  if (n === 1) return finish(engine.function('Ln', [engine.number(2)]));
  // (1 − 2^{1−n}) ζ(n): ζ's closed forms at the even and nonpositive integers,
  // and the odd ones stay (1 − 2^{1−n}) ζ(n) with ζ(n) symbolic.
  if (n !== null) {
    // Under `.N()` the kernel carries its own guard digits: `.N()` of the
    // product below rounds ζ(n) and then the product, two roundings.
    if (numeric && n > 1 && bignumPreferred(engine)) {
      const big = bigDirichletEta(engine, new BigDecimal(n), engine.precision);
      if (big !== undefined)
        return floatIfFloatOperand([s], boxBignumApprox(engine, big));
    }
    const value = engine
      .function('Multiply', [
        engine.function('Subtract', [
          engine.One,
          engine.function('Power', [engine.number(2), engine.number(1 - n)]),
        ]),
        engine.function('Zeta', [engine.number(n)]),
      ])
      .evaluate();
    // A float operand gives a float, also where the value is an integer
    // (η(−2.0) is the float 0).
    return floatIfFloatOperand([s], numeric ? value.N() : value);
  }
  if (!numeric) return undefined;

  // A real result carries `ce.precision` digits or the head stays unevaluated.
  if (!s.isComplex && bignumPreferred(engine)) {
    const big = bigDirichletEta(
      engine,
      bigRealOperand(engine, s),
      engine.precision
    );
    return big === undefined ? undefined : boxBignumApprox(engine, big);
  }

  if (Math.hypot(s.re - 1, s.im) < DIRICHLET_NEAR_POLE)
    return machineNumberOrUndefined(
      engine
        .function('LerchPhi', [engine.number(-1), s, engine.One])
        .evaluate({ numericApproximation: true })
    );
  return machineNumberOrUndefined(
    engine
      .function('Multiply', [
        engine.function('Subtract', [
          engine.One,
          engine.function('Power', [
            engine.number(2),
            engine.function('Subtract', [engine.One, s]),
          ]),
        ]),
        engine.function('Zeta', [s]),
      ])
      .evaluate({ numericApproximation: true })
  );
}

/**
 * The exact β(n) at an integer n (Euler numbers E₂ₖ):
 *   β(1) = π/4, β(2) = G (Catalan), β(0) = 1/2,
 *   β(2k+1) = (−1)ᵏ E₂ₖ π^{2k+1} / (4^{k+1} (2k)!),
 *   β(−2k) = E₂ₖ / 2, β(−(2k+1)) = 0.
 * β at the even integers above 2 has no closed form. `undefined` there.
 */
function dirichletBetaInteger(
  engine: ComputeEngine,
  n: number
): Expression | undefined {
  if (n === 1) return engine.Pi.div(engine.number(4));
  if (n === 2) return engine.symbol('CatalanConstant');
  if (n > 2 && n % 2 === 1) {
    const k = (n - 1) / 2;
    let factorial = 1n;
    for (let i = 2n; i <= BigInt(2 * k); i++) factorial *= i;
    const euler = eulerEvenNumber(k) * (k % 2 === 0 ? 1n : -1n);
    return engine
      .number([euler, 4n ** BigInt(k + 1) * factorial])
      .mul(engine.Pi.pow(n));
  }
  if (n <= 0 && n % 2 === 0)
    return engine.number([eulerEvenNumber(-n / 2), 2n]);
  if (n < 0) return engine.Zero;
  return undefined;
}

/**
 * Evaluate DirichletBeta(s) = Σ_{n≥0} (−1)ⁿ (2n+1)^{−s}
 * = 4^{−s} (ζ(s, ¼) − ζ(s, ¾)), an entire function (the Dirichlet L-function
 * of the odd character mod 4). Computed as `evaluateDirichletEta` is: real s
 * on the arbitrary-precision Hurwitz kernel, complex s on the double one,
 * and within `DIRICHLET_NEAR_POLE` of s = 1 the double route sums
 * β(s) = 2^{−s} Φ(−1, s, ½).
 */
function evaluateDirichletBeta(
  engine: ComputeEngine,
  s: Expression,
  numericApproximation: boolean | undefined
): Expression | undefined {
  const point = isNumber(s) ? infinitePoint(s) : undefined;
  if (point === '+oo') return engine.One;
  // No limit at −∞ or ~oo, as for ζ: the indeterminate form.
  if (point !== undefined) return engine.NaN;
  if (!isFiniteNumberLiteral(s)) return undefined;
  const numeric = shouldNumericize(numericApproximation, s);

  const n = dirichletInteger(s);
  if (n !== null) {
    // The odd n > 2 closed form is a rational times π^n: `.N()` of it rounds
    // π^n and then the product, so the kernel (with guard digits) answers.
    if (numeric && n > 2 && bignumPreferred(engine)) {
      const big = bigDirichletBeta(engine, new BigDecimal(n), engine.precision);
      if (big !== undefined)
        return floatIfFloatOperand([s], boxBignumApprox(engine, big));
    }
    const exact = dirichletBetaInteger(engine, n);
    if (exact !== undefined)
      return floatIfFloatOperand([s], numeric ? exact.N() : exact);
  }
  if (!numeric) return undefined;

  // A real result carries `ce.precision` digits or the head stays unevaluated.
  if (!s.isComplex && bignumPreferred(engine)) {
    const big = bigDirichletBeta(
      engine,
      bigRealOperand(engine, s),
      engine.precision
    );
    return big === undefined ? undefined : boxBignumApprox(engine, big);
  }

  const two = engine.number(2);
  if (Math.hypot(s.re - 1, s.im) < DIRICHLET_NEAR_POLE)
    return machineNumberOrUndefined(
      engine
        .function('Multiply', [
          engine.function('Power', [two, engine.function('Negate', [s])]),
          engine.function('LerchPhi', [
            engine.number(-1),
            s,
            engine.number([1, 2]),
          ]),
        ])
        .evaluate({ numericApproximation: true })
    );
  return machineNumberOrUndefined(
    engine
      .function('Multiply', [
        engine.function('Power', [
          engine.number(4),
          engine.function('Negate', [s]),
        ]),
        engine.function('Subtract', [
          engine.function('HurwitzZeta', [s, engine.number([1, 4])]),
          engine.function('HurwitzZeta', [s, engine.number([3, 4])]),
        ]),
      ])
      .evaluate({ numericApproximation: true })
  );
}

/**
 * The operands of a one-operand `Sum`/`Product` (`Sum(xs)`, no indexing set)
 * with an operand that can be ABSENT AS A WHOLE replaced by its value; the
 * operands unchanged when the rule does not apply; and `undefined` when the
 * operand is absent, in which case the caller answers `NaN`.
 *
 * The operand is typed `missing | list<…>`: a row read `At(x, i)` of a list
 * of lists, a lazy view over one (`Map(f, At(x, i))`), or a restricted list
 * `xs{c}`. `Sum` and `Product` hold their operands, so the absence test of
 * the evaluation (`hasAbsentScalarOperand`) does not see an absence that the
 * operand computes, and a lazy view over such an operand is not finite
 * before its source is evaluated, so the fold stayed unevaluated:
 * `Sum(Map(f, At(x, 7)))` for a list `x` with no seventh row, and
 * `Product(xs{c})` with `c` false.
 */
function withAbsentableOperandResolved(
  ops: ReadonlyArray<Expression>
): ReadonlyArray<Expression> | undefined {
  if (ops.length !== 1 || ops[0] === undefined) return ops;
  if (!isAbsentableCollectionOperand(ops[0])) return ops;
  return absentableOperandReplaced(ops, ops[0].evaluate());
}

/**
 * The result of `withAbsentableOperandResolved` for `x`, the evaluated
 * operand. An operand whose value is a restriction with a condition that is
 * not decided, `If(c, xs)`, is replaced by that value: `Sum` then reads the
 * condition (`Sum(If(c, [1, 2]) + 1)` is `If(c, 5, Missing)`), and an
 * asynchronous handler in `xs` does not run a second time.
 */
function absentableOperandReplaced(
  ops: ReadonlyArray<Expression>,
  x: Expression
): ReadonlyArray<Expression> | undefined {
  if (isAbsentScalarSymbol(x)) return undefined;
  return isRestriction(x) || settledAbsentableValue(x) !== undefined
    ? [x]
    : ops;
}

/**
 * `withAbsentableOperandResolved` for the asynchronous handlers of `Sum` and
 * `Product`: the operand is evaluated with `evaluate`, which awaits it. An
 * operand that has only an asynchronous handler (a source declared
 * `() -> list<integer> | missing` with `evaluateAsync`) does not evaluate
 * on the synchronous route, so the reduction stayed unevaluated.
 *
 * The result is `undefined` when the rule does not apply (the operands stay
 * as they are), and otherwise a promise of the result of
 * `withAbsentableOperandResolved`. The caller awaits only that promise. The
 * rest of a handler reads the evaluation context of the engine before its
 * first `await`, and an `await` returns after that context has changed: the
 * bounds of `Sum(1/k^2, Limits(k, 1, n))` in the body of a function read
 * the parameter `n` of the call frame, and after an `await` they read a
 * symbol with no value, so the sum stayed unevaluated.
 */
function withAbsentableOperandResolvedAsync(
  ops: ReadonlyArray<Expression>,
  evaluate: (x: Expression) => Promise<Expression>
): Promise<ReadonlyArray<Expression> | undefined> | undefined {
  if (ops.length !== 1 || ops[0] === undefined) return undefined;
  if (!isAbsentableCollectionOperand(ops[0])) return undefined;
  // The value of an operand that applies an operator with only an
  // `evaluateAsync` handler is always kept (an error, for example), so that
  // the handler does not run again.
  const awaited = hasAsyncOnlyApplication(ops[0]);
  return evaluate(ops[0]).then((x) => {
    const resolved = absentableOperandReplaced(ops, x);
    return awaited && resolved === ops ? [x] : resolved;
  });
}

/**
 * The value of `Sum(xs)` or `Product(xs)` (no indexing set) over a restricted
 * collection `If(c, xs)` whose condition is not decided: the reduction of
 * `xs` under the condition, with `Missing` as the value where the condition
 * fails. `Sum(If(c, [1, 2]))` is `If(c, 3, Missing)`. The reduction of the
 * restricted cells, `If(c, 3)`, would be `NaN` there (a restricted number is
 * `NaN`), where the sum of an absent collection is `Missing`. A list of
 * conditions restricts each cell, not the collection, so it is not lifted.
 *
 * The result is `undefined` when `operand` is not a restriction, and otherwise
 * the value of the reduction (`value`), or the operand to continue with
 * (`operand`) when its condition is decided.
 *
 * The reduction of `xs` is made in its canonical form: a product of an
 * infinite collection is then a `Reduce`, which stays unevaluated, where the
 * handler of `Product` would fold its elements without end.
 */
function restrictedReduction(
  operator: 'Sum' | 'Product',
  operand: Expression,
  numericApproximation: boolean | undefined
): RestrictedReduction | undefined {
  if (!isRestriction(operand)) return undefined;
  const value = operand.evaluate();
  const held = wholeRestriction(value);
  if (held === undefined) return decidedRestriction(operator, operand, value);
  const ce = operand.engine;
  return {
    value: ce
      ._fn('If', [
        held.condition,
        ce.function(operator, [held.value]).evaluate({ numericApproximation }),
        ce.Missing,
      ])
      .evaluate(),
  };
}

type RestrictedReduction = { value: Expression } | { operand: Expression };

/**
 * The answer of `restrictedReduction` for a restriction `operand` whose
 * condition is decided, with the value `value`. The value is kept when a
 * second evaluation of the operand would repeat an effect: the operand is not
 * pure, or it applies an operator with only an `evaluateAsync` handler.
 */
function decidedRestriction(
  operator: 'Sum' | 'Product',
  operand: Expression,
  value: Expression
): RestrictedReduction {
  if (operand.isPure && !hasAsyncOnlyApplication(operand)) return { operand };
  if (isAbsentScalarSymbol(value)) return { value: operand.engine.Missing };
  const refusal = errorValue(value, { operator, index: 1 });
  return refusal !== undefined ? { value: refusal } : { operand: value };
}

/** The parts of `x` when it is a collection restricted as a whole. */
function wholeRestriction(
  x: Expression
): { value: Expression; condition: Expression } | undefined {
  const parts = restrictionParts(x);
  return parts?.value.isCollection && !isListCondition(parts.condition)
    ? parts
    : undefined;
}

/**
 * `restrictedReduction` for the asynchronous handlers of `Sum` and
 * `Product`. As for `withAbsentableOperandResolvedAsync`, the caller awaits
 * only the promise.
 */
function restrictedReductionAsync(
  operator: 'Sum' | 'Product',
  operand: Expression,
  options: EvaluateHandlerOptions
): Promise<RestrictedReduction> | undefined {
  if (!isRestriction(operand)) return undefined;
  const ce = operand.engine;
  const exact = awaitedOperandOptions(options, { numericApproximation: false });
  return (async () => {
    const value = await operand.evaluateAsync(exact);
    const held = wholeRestriction(value);
    // Each step after an `await` runs in the context of this evaluation.
    if (held !== undefined) {
      const reduced = await ce.withEvaluationContext(exact, () =>
        ce
          .function(operator, [held.value])
          .evaluateAsync(awaitedOperandOptions(options))
      );
      return {
        value: await ce.withEvaluationContext(exact, () =>
          ce
            ._fn('If', [held.condition, reduced, ce.Missing])
            .evaluateAsync(exact)
        ),
      };
    }
    return ce.withEvaluationContext(exact, () =>
      decidedRestriction(operator, operand, value)
    );
  })();
}

/**
 * Whether `Gamma(x)` on the exact route is Γ(n) = (n − 1)! for an exact
 * positive integer n: the value is an integer, so `evaluate()` answers it
 * (`Gamma(4)` is `6`, as `Factorial(3)` is). Only an EXACT integer takes this
 * branch; a float with an integer value (`Gamma(4.0)`) is a float answer of
 * the numeric route, as for `Factorial`. Under `numericApproximation` the
 * numeric route answers as well, as before: `Gamma(5).N()` is the float `24`,
 * and a large argument is a big decimal of `ce.precision` digits, not a
 * million-digit integer. An infinity is not an integer, so no finiteness test
 * is needed.
 */
function isExactIntegerGammaArgument(
  x: Expression,
  numericApproximation: boolean | undefined
): x is Expression & NumberLiteralInterface {
  return (
    !numericApproximation &&
    isNumber(x) &&
    x.isExact &&
    !x.isComplex &&
    x.isInteger === true &&
    x.isPositive === true
  );
}

/**
 * The largest |n| for which Γ(n + 1/2) is returned as an exact rational
 * multiple of √π. The rational has a double factorial for its numerator or
 * denominator, so about 2n·log10(n) digits; past this n the call stays
 * unevaluated.
 */
const GAMMA_HALF_INTEGER_LIMIT = 200;

/**
 * The largest integer shift k for which ψ(f + k) is returned as the base value
 * ψ(f) plus a rational: the rational is a sum of k reciprocals, so past this
 * k the call stays unevaluated.
 */
const DIGAMMA_SHIFT_LIMIT = 1000;

/**
 * The largest order n, and the largest shift m, for which ψ⁽ⁿ⁾(a + m) is
 * returned exactly through ζ(n + 1, a) minus m reciprocal powers: the powers
 * are rationals with denominators up to (2m)ⁿ⁺¹.
 */
const POLYGAMMA_EXACT_ORDER_LIMIT = 40;
const POLYGAMMA_EXACT_SHIFT_LIMIT = 64;

type BigRational = [bigint, bigint];

/**
 * Whether a program binding replaces a library constant that a closed form
 * names. The result would name the constant in its MathJSON and take the
 * program's value when boxed again, so the call stays symbolic.
 */
function constantsShadowed(engine: ComputeEngine): boolean {
  return ['Pi', 'EulerGamma', 'CatalanConstant'].some((name) =>
    shadowsLibraryName(engine, name)
  );
}

/** a/b + c/d, reduced, with a positive denominator. */
function addBigRational(x: BigRational, y: BigRational): BigRational {
  const num = x[0] * y[1] + y[0] * x[1];
  const den = x[1] * y[1];
  const g = bigintGcd(num < 0n ? -num : num, den);
  return g === 0n ? [0n, 1n] : [num / g, den / g];
}

/**
 * Γ(1/2 + n)/√π for an integer n, as a reduced fraction: for n ≥ 0 it is
 * (2n − 1)!!/2ⁿ (DLMF §5.4(ii)) and for n < 0, with m = −n, (−2)ᵐ/(2m − 1)!!
 * (DLMF §5.4(ii)).
 */
function gammaHalfIntegerOverSqrtPi(n: number): BigRational {
  const m = BigInt(Math.abs(n));
  let oddProduct = 1n;
  for (let k = 1n; k <= m; k++) oddProduct *= 2n * k - 1n;
  if (n >= 0) return [oddProduct, 2n ** m];
  return [(m % 2n === 0n ? 1n : -1n) * 2n ** m, oddProduct];
}

/**
 * The exact value of Γ(x) for a positive integer or a half-integer x (and a
 * negative half-integer for `negative`), as a rational and whether it carries
 * a factor √π; `undefined` past `GAMMA_HALF_INTEGER_LIMIT`.
 */
function exactGammaParts(
  x: Expression,
  negative = false
): { rational: BigRational; sqrtPi: boolean } | undefined {
  const r = asRational(x);
  if (r === undefined || !isNumber(x) || !x.isExact) return undefined;
  const num = BigInt(r[0]);
  const den = BigInt(r[1]);
  if (den === 1n) {
    if (num < 1n || num > BigInt(GAMMA_HALF_INTEGER_LIMIT)) return undefined;
    let f = 1n;
    for (let k = 2n; k < num; k++) f *= k;
    return { rational: [f, 1n], sqrtPi: false };
  }
  if (den !== 2n) return undefined;
  // x = 1/2 + n
  const n = Number((num - 1n) / 2n);
  if (Math.abs(n) > GAMMA_HALF_INTEGER_LIMIT || (n < 0 && !negative))
    return undefined;
  return { rational: gammaHalfIntegerOverSqrtPi(n), sqrtPi: true };
}

/** The expression `rational` times √π when `sqrtPi`, else `rational`. */
function boxRationalSqrtPi(
  engine: ComputeEngine,
  rational: BigRational,
  sqrtPi: boolean
): Expression {
  const q = engine.number([rational[0], rational[1]]);
  return sqrtPi ? q.mul(engine.function('Sqrt', [engine.Pi])) : q;
}

/**
 * The exact value of Γ(x) at a half-integer x (Γ(1/2) = √π, DLMF §5.4(ii)),
 * or `undefined`.
 */
function gammaAtHalfInteger(
  engine: ComputeEngine,
  x: Expression
): Expression | undefined {
  if (constantsShadowed(engine)) return undefined;
  const parts = exactGammaParts(x, true);
  if (parts === undefined || !parts.sqrtPi) return undefined;
  return boxRationalSqrtPi(engine, parts.rational, true);
}

/**
 * ln Γ at an exact positive integer or a half-integer: Ln of the exact |Γ(x)|.
 * `GammaLn` of a negative real is ln|Γ(x)| (its `.N()` and compiled lanes),
 * and `LogGamma`, the continuous branch, subtracts iπm at x = 1/2 − m, the
 * m sign changes of Γ between x and 0.
 */
export function logGammaAtExactArgument(
  engine: ComputeEngine,
  x: Expression,
  branch: 'principal' | 'continuous'
): Expression | undefined {
  const parts = exactGammaParts(x, true);
  if (parts === undefined) return undefined;
  if (parts.sqrtPi && constantsShadowed(engine)) return undefined;
  const [num, den] = parts.rational;
  const magnitude = boxRationalSqrtPi(
    engine,
    num < 0n ? [-num, den] : [num, den],
    parts.sqrtPi
  );
  const real = engine.function('Ln', [magnitude]).evaluate();
  if (branch === 'principal' || !parts.sqrtPi || asRational(x)![0] > 0n)
    return real;
  const m = Number((1n - BigInt(asRational(x)![0])) / 2n);
  return m > 0 ? real.sub(engine.I.mul(engine.Pi).mul(engine.number(m))) : real;
}

/**
 * ψ(x) at a rational x with denominator 1, 2, 3 or 4, as the base value at
 * f = x − ⌊x⌋ (Gauss's digamma theorem, DLMF §5.4(iv): ψ(1) = −γ,
 * ψ(1/2) = −γ − 2 ln 2, ψ(1/3), ψ(2/3) = −γ ∓ π/(2√3) − (3/2) ln 3,
 * ψ(1/4), ψ(3/4) = −γ ∓ π/2 − 3 ln 2) plus a rational from the recurrence
 * ψ(z + 1) = ψ(z) + 1/z (DLMF 5.5.2); `undefined` past `DIGAMMA_SHIFT_LIMIT`.
 * The poles at the non-positive integers are the caller's.
 */
function digammaAtExactRational(
  engine: ComputeEngine,
  x: Expression
): Expression | undefined {
  if (constantsShadowed(engine)) return undefined;
  const r = asRational(x);
  if (r === undefined || !isNumber(x) || !x.isExact) return undefined;
  const num = BigInt(r[0]);
  const den = BigInt(r[1]);
  if (den < 1n || den > 4n) return undefined;
  // floor(num/den) with a positive denominator
  const k = num >= 0n ? num / den : -((-num + den - 1n) / den);
  const fnum = num - k * den;
  if (fnum === 0n && num <= 0n) return undefined; // a pole
  const shift = fnum === 0n ? k - 1n : k;
  if (
    shift > BigInt(DIGAMMA_SHIFT_LIMIT) ||
    shift < -BigInt(DIGAMMA_SHIFT_LIMIT)
  )
    return undefined;
  // The base fraction f = fnum/den (f = 1 for an integer x)
  const f: BigRational = fnum === 0n ? [1n, 1n] : [fnum, den];
  const gamma = engine.symbol('EulerGamma');
  const ln2 = engine.function('Ln', [engine.number(2)]);
  const ln3 = engine.function('Ln', [engine.number(3)]);
  const sqrt3 = engine.function('Sqrt', [engine.number(3)]);
  const piOverSqrt3 = engine.Pi.div(sqrt3.mul(engine.number(2)));
  let base: Expression;
  const key = `${f[0]}/${f[1]}`;
  switch (key) {
    case '1/1':
      base = gamma.neg();
      break;
    case '1/2':
      base = gamma.neg().sub(ln2.mul(engine.number(2)));
      break;
    case '1/3':
      base = gamma
        .neg()
        .sub(piOverSqrt3)
        .sub(ln3.mul(engine.number([3, 2])));
      break;
    case '2/3':
      base = gamma
        .neg()
        .add(piOverSqrt3)
        .sub(ln3.mul(engine.number([3, 2])));
      break;
    case '1/4':
      base = gamma
        .neg()
        .sub(engine.Pi.div(engine.number(2)))
        .sub(ln2.mul(engine.number(3)));
      break;
    case '3/4':
      base = gamma
        .neg()
        .add(engine.Pi.div(engine.number(2)))
        .sub(ln2.mul(engine.number(3)));
      break;
    default:
      return undefined;
  }
  // ψ(f + shift) − ψ(f) as a sum of reciprocals
  let sum: BigRational = [0n, 1n];
  if (shift > 0n)
    for (let j = 0n; j < shift; j++)
      sum = addBigRational(sum, [f[1], f[0] + j * f[1]]);
  else
    for (let j = shift; j < 0n; j++)
      sum = addBigRational(sum, [-f[1], f[0] + j * f[1]]);
  return sum[0] === 0n ? base : base.add(engine.number([sum[0], sum[1]]));
}

/**
 * ψ⁽ⁿ⁾(a + m) = (−1)ⁿ⁺¹ n! (ζ(n + 1, a) − Σ_{j<m} (a + j)^−(n+1))
 * (DLMF 5.15.2, 25.11.3) for an order n ≥ 1, a positive x = a + m with
 * a = 1, 1/2 or (for n = 1) 1/4, 3/4: ζ(n + 1, 1) = ζ(n + 1),
 * ζ(s, 1/2) = (2ˢ − 1) ζ(s) (DLMF §25.11), and
 * ζ(2, 1/4) = π² + 8G, ζ(2, 3/4) = π² − 8G (G the Catalan constant).
 * `undefined` outside `POLYGAMMA_EXACT_ORDER_LIMIT`/`..._SHIFT_LIMIT`.
 */
function polygammaAtExactArgument(
  engine: ComputeEngine,
  n: number,
  x: Expression
): Expression | undefined {
  if (constantsShadowed(engine)) return undefined;
  if (n < 1 || n > POLYGAMMA_EXACT_ORDER_LIMIT) return undefined;
  const r = asRational(x);
  if (r === undefined || !isNumber(x) || !x.isExact) return undefined;
  const num = BigInt(r[0]);
  const den = BigInt(r[1]);
  if (num < 1n || den < 1n || den > 4n) return undefined;
  const m = num / den;
  const fnum = num - m * den;
  // a = fnum/den, or 1 for an integer x (peeling m − 1 terms from a = 1)
  const peel = fnum === 0n ? m - 1n : m;
  if (peel > BigInt(POLYGAMMA_EXACT_SHIFT_LIMIT)) return undefined;
  const s = n + 1;
  const base = fnum === 0n ? 1 : Number(fnum) / Number(den);
  if (zetaPeelCancels(s, Number(num) / Number(den) / base)) return undefined;
  const zeta = engine.function('Zeta', [engine.number(s)]).evaluate();
  const catalan = engine.symbol('CatalanConstant').mul(engine.number(8));
  const key = fnum === 0n ? '1/1' : `${fnum}/${den}`;
  let head: Expression;
  if (key === '1/1') head = zeta;
  else if (key === '1/2') head = zeta.mul(engine.number(2n ** BigInt(s) - 1n));
  else if (s === 2 && key === '1/4') head = engine.Pi.pow(2).add(catalan);
  else if (s === 2 && key === '3/4') head = engine.Pi.pow(2).sub(catalan);
  else return undefined;
  const a: BigRational = fnum === 0n ? [1n, 1n] : [fnum, den];
  const power = BigInt(s);
  let sum: BigRational = [0n, 1n];
  for (let j = 0n; j < peel; j++)
    sum = addBigRational(sum, [a[1] ** power, (a[0] + j * a[1]) ** power]);
  const value =
    sum[0] === 0n ? head : head.sub(engine.number([sum[0], sum[1]]));
  // (−1)ⁿ⁺¹ n!
  let factorial = 1n;
  for (let k = 2n; k <= BigInt(n); k++) factorial *= k;
  const sign = n % 2 === 0 ? -1n : 1n;
  return value.mul(engine.number(sign * factorial));
}

/**
 * B(a, b) = Γ(a)Γ(b)/Γ(a + b) (DLMF 5.12.1) for two positive half-integers: a
 * rational multiple of π, since Γ(a + b) has no √π; `undefined` otherwise (an
 * integer operand is `betaPositiveIntegerArg`'s).
 */
function betaAtHalfIntegers(
  engine: ComputeEngine,
  a: Expression,
  b: Expression
): Expression | undefined {
  if (constantsShadowed(engine)) return undefined;
  const ga = exactGammaParts(a);
  const gb = exactGammaParts(b);
  if (ga === undefined || gb === undefined || !ga.sqrtPi || !gb.sqrtPi)
    return undefined;
  // a = p/2 and b = q/2 with odd p and q, so a + b = (p + q)/2 is an integer
  const [pa, pb] = [BigInt(asRational(a)![0]), BigInt(asRational(b)![0])];
  const total = exactGammaParts(engine.number((pa + pb) / 2n));
  if (total === undefined) return undefined;
  const [na, da] = ga.rational;
  const [nb, db] = gb.rational;
  const [nt, dt] = total.rational;
  return engine.number([na * nb * dt, da * db * nt]).mul(engine.Pi);
}

/**
 * The synchronous `evaluate` handler of `Gamma`, shared with its
 * `evaluateAsync` handler (which awaits the exact positive-integer branch
 * through `Factorial.evaluateAsync` and hands every other argument here).
 */
function evaluateGamma(
  ops: ReadonlyArray<Expression>,
  options: EvaluateHandlerOptions
): Expression | undefined {
  const { numericApproximation, engine } = options;
  // Γ(a, z0, z1) = Γ(a, z0) − Γ(a, z1).
  if (ops.length === 3) return evaluateGammaBetween(options, ops, false);
  if (ops.length === 2) {
    const [s, z] = ops;
    // The infinite points (`Γ(s, +∞) = 0`, `Γ(±∞, z)`, `NaN` for the
    // rest) are exact, so they are answered regardless of
    // numericApproximation.
    const infinite = incompleteGammaValueAtInfinity(s, z, engine);
    if (infinite !== undefined) return infinite;
    // Γ(s, 0) = Γ(s): reduce so the 1-arg exact paths (incl. poles)
    // apply.
    if (isNumber(z) && z.isSame(0))
      return engine.function('Gamma', [s]).evaluate({
        numericApproximation,
      });
    if (!shouldNumericize(numericApproximation, s, z)) {
      const closed = incompleteGammaClosedForm(engine, s, z);
      if (closed !== undefined) return closed;
    }
    // z < 0: the value is complex, and the bignum kernel answers or the call
    // stays unevaluated (doubles would give 15 digits at any precision).
    if (
      shouldNumericize(numericApproximation, s, z) &&
      bignumPreferred(engine) &&
      isNumber(s) &&
      isNumber(z) &&
      !s.isComplex &&
      !z.isComplex &&
      z.re < 0 &&
      Number.isFinite(s.re) &&
      Number.isFinite(z.re)
    ) {
      const v = bigIncompleteGammaUpperNegative(
        engine,
        s.bignumRe ?? engine.bignum(s.re),
        z.bignumRe ?? engine.bignum(z.re),
        engine.precision
      );
      if (v === undefined) return undefined;
      return engine.number(
        engine._inexactNumericValue(v.im.isZero() ? v.re : v)
      );
    }
    return shouldNumericize(numericApproximation, s, z)
      ? applyN(
          [s, z],
          (s, z) => incompleteGammaUpper(s, z),
          // A z < 0 that the block above does not answer (a non-finite
          // operand) declines (`null`) instead of answering in doubles.
          (s, z) =>
            z.isNegative()
              ? null
              : bigIncompleteGammaUpper(engine, s, z, engine.precision),
          (s, z) => incompleteGammaUpperComplex(s, z)
        )
      : undefined;
  }

  const x = ops[0];
  // Gamma has poles at the non-positive integers (0, -1, -2, ...).
  // This is exact, so return it regardless of numericApproximation.
  if (isNumber(x) && !x.isComplex && x.isInteger && x.isNonPositive)
    return engine.ComplexInfinity;
  // Γ(n) = (n − 1)! at an exact positive integer n — see
  // `isExactIntegerGammaArgument`. The `Factorial` handler owns the
  // exact-digit cap and the big-integer product, so the shifted
  // argument is handed to it. Past the cap `Factorial` stays symbolic,
  // and `Gamma` then keeps its own head rather than rewriting itself
  // as a factorial. (GitHub issue #429: `Gamma(4)` evaluated to
  // itself.)
  if (isExactIntegerGammaArgument(x, numericApproximation)) {
    const shifted = engine
      .function('Factorial', [x.sub(engine.One)])
      .evaluate();
    return isNumber(shifted) ? shifted : undefined;
  }
  // Γ(1/2 + n) is a rational multiple of √π (DLMF §5.4(ii)), as `Gamma(1/2)`.
  if (!numericApproximation) {
    const half = gammaAtHalfInteger(engine, x);
    if (half !== undefined) return half;
  }
  // Γ at an infinite argument. Also exact, so it does not wait for
  // `numericApproximation` either.
  const infinite = infiniteGammaFamilyValue(x, engine);
  if (infinite !== undefined) return infinite;
  // A complex value outside the double range is formed from ln Γ.
  if (isNumber(x) && x.isComplex && shouldNumericize(numericApproximation, x)) {
    const z = engine.complex(x.re, x.im);
    const big = boxExpOfComplexLog(
      engine,
      logGammaComplex(z),
      logGammaComplexImError(z)
    );
    if (big === null) return undefined;
    if (big !== undefined) return big;
  }
  return shouldNumericize(numericApproximation, x)
    ? gammaInRange(
        engine,
        apply(
          x,
          (x) => gamma(x),
          (x) => bigGamma(engine, x, engine.precision),
          // A real Γ has no complex value: a NaN from the bignum kernel (a
          // value past the exponent range) must not cascade to the double
          // kernel, which would answer `~oo` or 0.
          (isNumber(x) && x.isComplex) || !bignumPreferred(engine)
            ? (x) => gammaComplex(x)
            : undefined
        )
      )
    : undefined;
}

/**
 * The refusal of the one-operand form of `Sum` or `Product` over a bare
 * tuple: a tuple is a value, not a collection, and the reductions refuse it
 * with `incompatible-type`, as they refuse a number. `ListFrom` is the
 * explicit conversion (`docs/plans/2026-11-29-tuple-as-value.md`, item 7 and
 * decision D2). The operand is a `Tuple` literal or an expression whose
 * declared type is a tuple (`w` declared `tuple<number, number>`).
 * `undefined` when the call has bounds, or its operand is neither: a type
 * inferred from a value (`p := (1, 2)`) can change with the next assignment,
 * so an operand whose type depends on an inferred type is refused when the
 * call is evaluated (`heldTupleReduction`, and `RefusedBody` in
 * `reduceBigOp`).
 */
function bareTupleReduction(
  operator: 'Sum' | 'Product',
  body: Expression,
  bounds: ReadonlyArray<Expression>
): Expression | undefined {
  if (bounds.length !== 0) return undefined;
  const canon = body.canonical;
  if (!isBareTupleOperand(canon)) return undefined;
  const ce = canon.engine;
  return ce._fn(operator, [ce.typeError('collection', canon.type, canon)]);
}

/** The type that `Min`, `Max`, `GCD` and `LCM` expect of an operand when
 * they refuse a tuple. */
const NUMBER_OR_COLLECTION: Type = {
  kind: 'union',
  types: ['number', 'collection'],
};

/**
 * The canonical form of a call of `Min`, `Max`, `GCD` or `LCM`: a tuple is a
 * value, not a collection, and these operators refuse a bare tuple operand
 * with `incompatible-type` (item 7 and decision D2 of
 * `docs/plans/2026-11-29-tuple-as-value.md`; `Max(ListFrom((1, 2)))` is `2`).
 * The refusal is made here, at boxing, for an operand that
 * `isBareTupleOperand()` accepts; an operand whose tuple type was inferred is
 * refused when the call is evaluated (`tupleOperandRefusal()`). Other calls
 * keep their operands, with the sequences spliced, as the canonical form of
 * an operator without a `canonical` handler does.
 */
function canonicalRefusingTuples(
  ce: ComputeEngine,
  operator: 'Min' | 'Max' | 'GCD' | 'LCM',
  ops: ReadonlyArray<Expression>
): Expression {
  const xs = flatten(ops);
  if (!xs.some(isBareTupleOperand)) return ce._fn(operator, xs);
  // One refusal per distinct operand: a shared operand (`Max(t, t)`) stays
  // one node.
  const refusals = new Map<Expression, Expression>();
  return ce._fn(
    operator,
    xs.map((x) => {
      if (!isBareTupleOperand(x)) return x;
      let refusal = refusals.get(x);
      if (refusal === undefined) {
        refusal = ce.typeError(NUMBER_OR_COLLECTION, x.type, x);
        refusals.set(x, refusal);
      }
      return refusal;
    })
  );
}

/** The type of a call of `Min`, `Max`, `GCD` or `LCM` with an operand whose
 * type is a tuple (`isTupleOrTupleUnionShapedType()`): `error`, since the
 * call evaluates to the refusal of that operand. Read by the call of a
 * function literal whose body is such a call (`S := (a, b) ↦ Max(a, b)`,
 * `S(1, z)` with `z: tuple<string, number>`), and by a call whose operand
 * has an inferred tuple type, which the canonical form does not refuse.
 * `undefined` for other operands. */
function tupleOperandType(
  ops: ReadonlyArray<OperandDescriptor>
): Type | undefined {
  return ops.some((d) => isTupleOrTupleUnionShapedType(d.type))
    ? 'error'
    : undefined;
}

/** The refusal of a `Tuple` operand of `Min`, `Max`, `GCD` or `LCM` when the
 * call is evaluated (see `canonicalRefusingTuples()`), or `undefined` when no
 * operand is a `Tuple`. */
function tupleOperandRefusal(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  const tuple = ops.find((x) => isLibraryOperator(x, 'Tuple'));
  if (tuple === undefined) return undefined;
  return ce.typeError(NUMBER_OR_COLLECTION, tuple.type, tuple);
}

/**
 * The refusal of the one-operand form of `Sum` or `Product` over a symbol
 * whose value is a tuple (`u` declared `number | tuple<number, number>` and
 * assigned `(1, 2)`), which the canonical form cannot see: see
 * `bareTupleReduction`. `undefined` for any other operand.
 */
function heldTupleReduction(
  op: Expression | undefined
): Expression | undefined {
  if (op === undefined || !isSymbol(op)) return undefined;
  const v = op.value;
  if (!isFunction(v, 'Tuple')) return undefined;
  return op.engine.typeError('collection', v.type, v);
}

export const ARITHMETIC_LIBRARY: SymbolDefinitions[] = [
  {
    //
    // Functions
    //
    Abs: {
      description: 'Absolute value (magnitude) of a number.',
      keywords: ['magnitude', 'modulus'],
      wikidata: 'Q3317982', // magnitude 'Q120812 (for reals)
      idempotent: true,
      complexity: 1200,
      // The parameter carrier is every number except NaN: the modulus has
      // a value at every finite complex number and at every infinity
      // (`|±∞| = |~oo| = +∞`), so nothing is off-carrier; `NaN`
      // propagates (explicit: the carrier is not a subtype of `complex`,
      // so the policy derived from the signature would be `reject`). The
      // DECLARED result must admit every answer the type handler can
      // give, and `absFunctionType` legitimately claims `+oo | -oo`
      // for `±∞`/`~oo` and the top `number` where finiteness is not proven
      // (a NaN operand, in particular). Neither is below `real`, so the
      // declaration is the top numeric type and the handler tightens it
      // per call. The parameter names `tuple`: a point is one operand, and
      // `Abs` computes its norm (`Abs((3, 4))` is 5) rather than mapping
      // over its components (`parameterNamesTupleBesideNumbers`,
      // `broadcast-lift-type.ts`); the readers that ask whether the
      // parameter is numeric skip that arm (`numericPartOfParameter`), so
      // `|x|` gives a free `x` the type `complex | infinity`. The parameter
      // names `quantity` too: the absolute value of a quantity is a quantity
      // (`Abs(-2 m)` is `2 m`, typed `quantity` by the `resultType` hook of
      // `QUANTITY_ARITHMETIC`, `quantity-kind.ts`).
      signature:
        '(broadcastable<complex | infinity | quantity | tuple>) -> number',
      parameters: [
        {
          description: 'The number; a complex number gives its modulus.',
          sample: '-3',
        },
      ],
      examples: ['[Abs(-3), Abs(3 - 4i)]'],
      nanBehavior: 'propagate',
      // A TYPE test, not an `operator === 'Tuple'` check: a tuple-TYPED
      // symbol or lambda parameter is a point too, even without a literal
      // `Tuple` node.
      type: ([x], context) =>
        BoxedType.forResult(
          x && isTupleTypedOperand(x)
            ? pointNormType(x, context.engine)
            : absFunctionTypeOnTypes(x),
          context.engine._typeResolver
        ),
      sgn: ([x], { engine: ce }) => {
        if (x.isNaN) return 'unsigned'; // |NaN| = NaN
        if (x.isSame(0)) return 'zero';
        if (isNumber(x)) return 'positive';
        // Symbol with no value: assumed bounds on `abs:x` may sharpen the
        // sign, e.g. `assume(|x| > 2)` entails 'positive'
        // (docs/fungrim/FUNGRIM-PLAN-3-ASSUMPTIONS.md §5.1b)
        const assumed = signFromAssumedPart(ce, x, 'abs');
        if (assumed !== undefined) return assumed;
        return 'non-negative'; //|x^2+1| fails
      },
      evaluate: ([x], { numericApproximation }) =>
        evaluateAbs(x, numericApproximation),
    },

    Add: {
      evaluateMod: addModHook,
      description: 'Sum of two or more values.',
      wikidata: 'Q32043',
      associative: true,
      commutative: true,
      commutativeOrder: addOrder,
      // The Add handlers own these shapes: tensors and matrices (the matrix
      // sum, `addTensors`), numeric tuples (component-wise), collection-shaped
      // result types (`matrix + scalar` types `matrix`, computed by
      // `addTypeOnTypes`), and operands that only become collections at
      // evaluation. The generic broadcast machinery must not re-map any of
      // them.
      broadcastExemptions: [
        'tensors',
        'tuples',
        'collection-result',
        'evaluated-operands',
      ],
      idempotent: true,
      complexity: 1300,

      lazy: true,
      // The canonical form is the one `makeNumericFunction` (`box.ts`) also
      // computes by name. See `numericCanonicalHandler`.
      canonical: numericCanonicalHandler('Add'),

      // Accept numbers, vectors, and matrices for element-wise addition
      signature: '(broadcastable<value>+) -> value',
      examples: ['1 + x + 2 + x'],
      // The `value`-typed signature would default to `pass-through`; declare
      // `propagate` so an absent operand yields `NaN` (every cell `Add`
      // computes on is numeric — §3.A/§5 of the missing-value typing design).
      missingBehavior: 'propagate',
      type: addTypeHandler,

      sgn: (ops) => {
        if (ops.some((x) => x.isNaN)) return 'unsigned';
        if (ops.every((x) => x.isSame(0))) return 'zero';
        if (ops.every((x) => x.isNonNegative))
          return ops.some((x) => x.isPositive) ? 'positive' : 'non-negative';
        if (ops.every((x) => x.isNonPositive))
          return ops.some((x) => x.isNegative) ? 'negative' : 'non-positive';
        return undefined;
      },

      // @fastpath: canonicalization is done in the function
      // makeNumericFunction().
      evaluate: (ops, { numericApproximation, engine, expression }) => {
        // Ellipsis fold barrier: an `Add` with a direct `ContinuationPlaceholder`
        // operand is a notational object; leave it unchanged rather than summing
        // across the elided terms.
        if (ops.some((x) => isContinuationOperand(x))) return undefined;
        // `Add` is `lazy`, so the driver did NOT evaluate the operands —
        // this loop is the (single) operand evaluation, not a re-evaluation.
        // Under a numeric approximation the operands are evaluated
        // numerically too: the numeric branch below gives `addNEvaluated`
        // this numeric value (or the raw operand, for a number literal or a
        // symbol), never the exact value, and an exact evaluation can cost
        // much more than a numeric one (the exact value of a `Sum` of 1000
        // symbolic terms, where `.N()` adds 1000 floats). Without a numeric
        // approximation the call has no options: `evaluate()` with no
        // options is the form that the memo of a symbol's stored value
        // accepts. When an operand can have a side effect, the form of each
        // operand that may be read again is recorded at its turn
        // (`ReadAgainForms`, CE-2068).
        const again = readOnceForms(ops, numericApproximation);
        const notNumber = again !== undefined && hasOperandNotTypedNumber(ops);
        // A loop, not `ops.map()`: the frame of the callback and the frame of
        // `map()` would be on the JavaScript stack at each level of a
        // recursion (`f(n) := 1 + f(n-1)`).
        const evaluated: Expression[] = [];
        const endRecord = recordPendingValues(engine, evaluated);
        try {
          for (let i = 0; i < ops.length; i++) {
            const x = ops[i];
            if (!numericApproximation) {
              evaluated.push(x.evaluate());
              continue;
            }
            // The cells of a selection (`Filter`) are computed from its exact
            // elements, so that each one is rounded once.
            const value = withExactElements(
              x.evaluate({ numericApproximation: true })
            );
            if (recordReadOnceForm(again, ops, i, value, notNumber))
              again![i] = x.evaluate();
            evaluated.push(value);
          }
        } finally {
          endRecord?.();
        }
        // A type error that names the value of an operand records that
        // operand, for the frame of the error (`recordRefusedOperand()`).
        return recordRefusedOperand(
          cancelledSumAtRaisedPrecision(
            ops,
            evaluated,
            addEvaluatedOperands(ops, evaluated, {
              numericApproximation,
              engine,
              expression,
              again,
            }),
            numericApproximation
          ),
          ops,
          evaluated
        );
      },
      // The asynchronous twin of `evaluate`: each held operand is evaluated
      // with `evaluateAsync`, in order, so that a long operand (a `Sum` over
      // many terms) yields to the event loop and honours the abort signal; the
      // synchronous handler ran it to the end (GitHub issue #392). The fold
      // of the values is the same (`addEvaluatedOperands()`).
      evaluateAsync: async (
        ops,
        {
          numericApproximation,
          engine,
          expression,
          signal,
          effects,
          _contextStack,
          _precisionWindow,
        }
      ) => {
        if (ops.some((x) => isContinuationOperand(x))) return undefined;
        const evaluated = await evaluateOperandsAsync(ops, {
          numericApproximation,
          engine,
          signal,
          effects,
          _contextStack,
          _precisionWindow,
        });
        // The fold runs after the `await`s: it evaluates again (a conditional
        // operand, the exact operands), and a synchronous evaluation after an
        // `await` must run with this evaluation's registry and context stack
        // (`docs/EFFECTS-MODEL.md`, rule 3 for an asynchronous handler).
        return runWithEvaluationEffects(
          engine,
          effects,
          () =>
            recordRefusedOperand(
              cancelledSumAtRaisedPrecision(
                ops,
                evaluated.values,
                addEvaluatedOperands(ops, evaluated.values, {
                  numericApproximation,
                  engine,
                  expression,
                  again: evaluated.again,
                }),
                numericApproximation
              ),
              ops,
              evaluated.values
            ),
          _contextStack,
          _precisionWindow
        );
      },
    },

    Ceil: {
      description:
        'Rounds a number up to the next largest integer, or with a step to the least multiple of the step that is at least the number.',
      keywords: ['round up', 'ceiling'],
      complexity: 1250,
      // The carrier is the extended real line and `~oo`: rounding depends
      // on the order of the real line, which the complex numbers lack, and
      // `Ceil(±∞) = ±∞` puts the signed infinities on both sides. A pole is
      // reported as `~oo` (`5/0`), and `Ceil(~oo)` is `~oo`. A proven
      // off-carrier operand — a complex value — is a boxing
      // error; there is no component-wise ceiling of a complex number
      // (the compiled lanes agree — they are real-only for this
      // operator). The `type` handler (`roundingType()`) gives the whole
      // claim: a proven finite real gives `integer` (a multiple of the step
      // in the step form), a proven ±∞ the signed pair, and an operand that
      // may be `NaN` adds the `nan` arm. Nothing falls back to the declared
      // result, which is `real` only because of the step form.
      // (Domain-signature doctrine: `docs/ERROR-MODEL.md` §4 "Choosing
      // carriers".)
      // The optional second argument is a step: `Ceil(x, step)` is the
      // least multiple of the step that is at least `x` (see
      // `ROUNDING_STEP_SIGNATURE` and `roundToStep()`).
      signature: ROUNDING_STEP_SIGNATURE,
      parameters: {
        x: { description: 'The number to round up.', sample: '2.3' },
        step: {
          description:
            'The step whose multiple is the result, 1 by default; a negative step acts as its magnitude, and 0 gives NaN.',
          sample: '10',
        },
      },
      examples: ['[Ceil(2.3), Ceil(-2.7), Ceil(226, 10)]'],
      // Explicit: the DERIVED default answers `reject` for an
      // extended-real carrier, and `Ceil(NaN)` must be `NaN`.
      nanBehavior: 'propagate',
      // The one-argument form is defined at every point of the carrier, and
      // the numeric route cannot fail (an exact real always has a ceiling).
      // The step form is defined for a non-zero step.
      definedWhen: roundingStepDefined,
      type: ([x, step], context) => roundingType(x, step, context),
      sgn: ([x, step]) => {
        const unit = roundingStepUnit(x, step);
        if (unit === undefined) return undefined;
        const minusUnit = unit.neg();
        if (isOrdered(x, '<=', minusUnit)) return 'negative';
        if (x.isPositive) return 'positive';
        if (x.isNonNegative) return 'non-negative';
        if (x.isNonPositive && isOrdered(x, '>', minusUnit)) return 'zero';
        if (x.isNonPositive) return 'non-positive';
        return undefined;
      },
      evaluate: ([x, step], { numericApproximation, expression }) => {
        // The operand as written, for the exact recovery near a rounding
        // jump.
        const original = originalOperand(expression, 0);
        const round = (v: Expression, original?: Expression) =>
          applyRounding(
            v,
            'ceil',
            Math.ceil,
            (v) => v.ceil(),
            numericApproximation,
            original
          );
        if (step === undefined)
          return isSymbolicInteger(x) ? x : round(x, original);
        return roundToStep(
          x,
          step,
          'ceil',
          round,
          numericApproximation,
          original,
          originalOperand(expression, 1)
        );
      },
    },

    Chop: {
      description: 'Replace tiny numeric values with zero.',
      idempotent: true,
      complexity: 1200,

      // The optional second operand is the tolerance (Wolfram's `Chop[x, tol]`):
      // a part whose magnitude is at most `tol` becomes 0. Without it the
      // engine's `ce.tolerance` applies.
      signature:
        '(x: broadcastable<T>, tolerance: real<0..>?) -> T where T: number',
      parameters: {
        x: {
          description:
            'The number, or a collection of numbers, whose tiny parts are set to zero; the real and imaginary parts of a complex number are chopped separately.',
          sample: '3 + 1e-15i',
        },
        tolerance: {
          description:
            'One nonnegative real threshold for all elements. By default, the tolerance of the engine is used (1e-10).',
          sample: '0.01',
        },
      },
      examples: [
        'Chop([1e-20, 0.5, 3 + 1e-15i])',
        'Chop([0.004, 0.5, 3 + 0.002i], 0.01)',
      ],
      evaluate: (ops, { numericApproximation }) => {
        // A constant with a float in it (`2.5/π`) is chopped as its float
        // value. The value can be complex.
        const op =
          !numericApproximation && isInexactConstantExpression(ops[0])
            ? ops[0].N()
            : ops[0];
        const ce = op.engine;
        let tol: number | undefined = undefined;
        if (ops.length > 1) {
          const t = ops[1].N();
          // A symbolic tolerance has no value yet.
          if (!isNumber(t) || t.isComplex || !Number.isFinite(t.re))
            return undefined;
          tol = t.re;
        }
        const chopNumber = (x: number): number =>
          tol === undefined ? ce.chop(x) : Math.abs(x) <= tol ? 0 : x;
        const chopBig = (x: BigDecimal): BigDecimal | number =>
          tol === undefined ? ce.chop(x) : x.abs().lte(ce.bignum(tol)) ? 0 : x;
        // Exactness contract: an exact operand keeps its exact form under
        // `evaluate` unless something actually chops. A mixed exact complex
        // (one tiny component, one not — `1/3 + 10⁻²⁰i`) has no exact way to
        // drop a single component, so it falls through to the numeric chop,
        // matching the float path's component-wise behavior.
        if (!numericApproximation && isNumber(op) && op.isExact) {
          const reChops = chopNumber(op.re) === 0;
          const imChops = chopNumber(op.im ?? 0) === 0;
          if (reChops && imChops) return ce.Zero;
          const tinyRe = op.re !== 0 && reChops;
          const tinyIm = (op.im ?? 0) !== 0 && imChops;
          if (!tinyRe && !tinyIm) return op;
        }
        return apply(op, chopNumber, chopBig, (x) =>
          ce.complex(chopNumber(x.re), chopNumber(x.im))
        );
      },
    },

    Complex: {
      description:
        'Construct a complex number from real-valued components. The positional shorthand Complex(y) uses 0 for the real part of a scalar and multiplies a collection by i.',
      wikidata: 'Q11567',
      complexity: 500,
      signature: `(real: ${COMPLEX_COMPONENT_SIGNATURE}, imaginary: ${COMPLEX_COMPONENT_SIGNATURE}) -> number`,
      parameters: {
        real: { description: 'The real part.', sample: '3' },
        imaginary: { description: 'The imaginary part.', sample: '4' },
      },
      examples: ['[Complex(3, 4), Complex(1, -2)]'],
      evaluate: ([real, imaginary], { engine: ce, expression }) => {
        if (real === undefined || imaginary === undefined) return undefined;
        for (const component of [real, imaginary]) {
          if (
            evidenceAdmissionOf(component, COMPLEX_COMPONENT_TYPE) === 'refute'
          )
            return ce.typeError(
              COMPLEX_COMPONENT_TYPE,
              component.type,
              component
            );
        }
        if (!isNumber(real) || !isNumber(imaginary))
          return isFunction(expression) &&
            expression.op1 === real &&
            expression.op2 === imaginary
            ? expression
            : ce._fn('Complex', [real, imaginary]);
        return (
          foldComplexComponents(ce, real, imaginary) ??
          ce.function('Add', [real, ce.function('Multiply', [imaginary, ce.I])])
        );
      },
    },

    Divide: {
      description: 'Quotient of a numerator and one or more denominators.',
      wikidata: 'Q1226939',
      complexity: 2500,
      // Numeric tuples divide component-wise in `canonicalDivide`, never
      // fanned into a List by the generic broadcast machinery.
      broadcastExemptions: ['tuples'],

      // The carrier is the whole extended complex plane, in every slot: a
      // quotient has a value at every pair of admitted operands, or the
      // pair is an indeterminate FORM whose value is `NaN` (`0/0`, `∞/∞`,
      // `~oo/~oo`, `~oo/∞`, `∞/~oo`) — the same arrangement `Power` makes
      // for `∞^0`. There is therefore NO off-carrier point and no error
      // this declaration adds. `NaN` propagates, declared explicitly
      // because the extended carrier is not a subtype of `complex`, so the
      // policy derived from the signature would be `reject` (see
      // `docs/ERROR-MODEL.md` §4). The RESULT stays the wide `number`, and the per-call
      // sharpness lives in the type handler below.
      //
      // The hot box route and `.div()` call `canonicalDivide` through the
      // numeric fast path, whose single `checkNumericArgs` pass enforces the
      // operand kinds. The definition handler below is only the generic
      // fallback; on that route its numeric check protects the rewrite, and
      // a surviving same-head result is checked against this signature by
      // the canonical-handler seam. Since the carrier has no error point, no
      // evaluate-handler refusal is needed to replace them.
      //
      // - if numer product of numbers, or denom product of numbers,
      // i.e. √2x/2 -> 0.707x, 2/√2x -> 1.4142x
      signature:
        '(broadcastable<complex | infinity>, broadcastable<complex | infinity>+) -> number',
      examples: ['[6 / 4, x / 2]'],
      nanBehavior: 'propagate',
      type: (ops, context) => {
        // A structural `Divide(a, b, c)` (never canonical) is `(a / b) / c`.
        // The rules below read one divisor only, so type it one divisor at
        // a time: otherwise `Divide(1, 2, x)` was typed `rational` although
        // `x = 0` gives `~oo`.
        if (ops.length > 2) {
          let t = context.derive('Divide', [ops[0], ops[1]]);
          for (const d of ops.slice(2)) {
            if (t === undefined) return undefined;
            t = context.derive('Divide', [describeType(t), d]);
          }
          return t === undefined
            ? undefined
            : BoxedType.forResult(t, context.engine._typeResolver);
        }
        const [num, den] = ops;
        // A quotient that holds a residue class is not a number: it is a
        // class, or it stays unevaluated (see the `evaluate` handler).
        if (ops.some((x) => isKindOperand(x, context.engine)))
          return BoxedType.forResult(
            residueShapedResultType(
              ops,
              context.engine,
              (o) => context.derive('Divide', o),
              'Divide'
            ),
            context.engine._typeResolver
          );
        if (operandLiteralValueOnTypes(den) === 1)
          return BoxedType.forResult(num.type, context.engine._typeResolver);
        // A numerator or a denominator typed `any` or `value` (a declared
        // symbol, a call typed so): it may be a number, a tuple or a list,
        // and so may the quotient, which takes that type (see
        // `unrefinedTopTypeOfOperand`). Before the tuple branch: a point over
        // such a denominator may be a list of points.
        const topOperand = unrefinedTopTypeOfOperands(ops);
        if (topOperand !== undefined)
          return BoxedType.forResult(topOperand, context.engine._typeResolver);
        // A divisor that is a point or a list of points at every value it
        // can take has no quotient: `canonicalDivide` rejects it at boxing
        // with the `no-division-by-point` error. A route that asks this
        // handler without boxing the operands gets the same answer: a union
        // typed arm by arm (`armwiseUnionBroadcastResultType`) asks for the
        // tuple arm of `U / U`, with `U` declared
        // `list<tuple<number, number>> | tuple<number, number>`, and the
        // answer `number` typed the quotient `list<number> | number` where
        // every value of `U` makes it an error.
        if (ops.slice(1).some((x) => isPointCarrierType(x.type)))
          return BoxedType.forResult('error', context.engine._typeResolver);
        // A point divided by a divisor whose type does not give the shape of
        // its value (`pointPartnerShape`): an element read `L[1]` of a
        // `list<unknown>`, a `broadcastable<number>`. The value of the
        // divisor may be a scalar or a list (of any depth, and ragged for
        // the first one), and the point is divided by each scalar of it. So
        // the quotient is a point or a list of points of that shape
        // (`pointBesidePartnersType`), as the product with the same factor is.
        // The branch below read such a divisor as a scalar, or as a list of
        // depth one, and typed the quotient `tuple<…>` or
        // `list<tuple<…>> | tuple<…>`.
        {
          const point = resolveTypeAlias(num.type);
          const floatNumerator = hasInexactRationalComponent(num);
          const t =
            point === 'tuple' ||
            (typeof point === 'object' && point.kind === 'tuple')
              ? pointBesidePartnersType(
                  point,
                  [den],
                  context.engine,
                  (p, [cell]) =>
                    quotientShapeType(p, describeType(cell), floatNumerator)
                )
              : undefined;
          if (t !== undefined)
            return BoxedType.forResult(t, context.engine._typeResolver);
        }
        // A numeric tuple (point/vector) divided by a scalar keeps the tuple
        // type, mirroring the `Multiply` handler. `canonicalDivide` scales
        // component-wise only when the numerator's components are ACCESSIBLE
        // (a `Tuple`/`Pair`/`Triple`/`Single` head); every other tuple-typed
        // numerator — notably the `PointList` head importers emit — stays an
        // inert `Divide`, and without this branch that inert form collapsed to
        // `number`. That collapse propagated: a list of such quotients typed
        // `vector<n>` instead of `list<tuple<…>>`, so `PointX`/`PointY` over it
        // took the element-INDEX reading rather than the elementwise one, and a
        // mixed `p + p/n` failed outright with `incompatible-type` (Tycho item
        // 165). Hoisted above the NaN/finiteness early-returns for the same
        // reason `Multiply` hoists its tuple branch: a tuple is not a finite
        // number, which would otherwise collapse it to `number`.
        // COULD-semantics on the numerator, while the denominator must be one
        // a shape-preserving quotient can divide by at all — see
        // `divisorKeepsNumeratorShape`, which rules out every divisor that can
        // present a TUPLE (`tuple / tuple` has no defined quotient and
        // `canonicalDivide` rejects it). A matrix divisor divides the point
        // cell by cell and gives a matrix of points, which only
        // `pointOverCollectionQuotientType` types: the shape-preserving claim
        // (a point) is not made for it. The tuple-ness of the numerator is
        // read from its TYPE alone here (`typeCouldBeNumericTuple`), so a
        // tuple that a scalar declaration hides behind a symbol's held value
        // is read as a scalar. The STRUCTURE is preserved but
        // the components are NOT echoed: each is widened through
        // `quotientComponentType`, which applies the same tier rules as the
        // scalar branches below — echoing claimed integer components for
        // `tuple<integer, …> / integer` where the quotient is
        // rational (`[6,2]/4 = [3/2,1/2]`).
        if (
          typeCouldBeNumericTuple(num.type) &&
          divisorKeepsNumeratorShape(den, true)
        ) {
          // A point divided by a collection of numbers is a list of points,
          // one for each element (`pointOverCollectionQuotientType`).
          const overCollection = pointOverCollectionQuotientType(num, den);
          if (overCollection !== undefined || !factsOf(den.type).matrix)
            return BoxedType.forResult(
              overCollection ??
                quotientShapeType(
                  num.type,
                  den,
                  hasInexactRationalComponent(num)
                ),
              context.engine._typeResolver
            );
        }
        // The ELEMENTWISE counterpart of the branch above (Tycho item 209): a
        // COLLECTION whose elements are numeric tuples — a point LIST, e.g.
        // the `N = P / l(P)` a Desmos document writes to normalize a set of
        // points — divides component-wise INSIDE each element, so the
        // quotient's elements stay tuples. Without this branch the scalar
        // widening below claimed `number`, and the broadcast wrapper in
        // `boxed-function.ts` lifted that scalar per-element result, typing
        // the quotient `list<number>`: `PointX`/`PointY` over it then took the
        // element-INDEX reading and folded to `NaN` at bind time, even though
        // the VALUE was a correct list of points. `Multiply` keeps the element
        // tuple through its own collection branch, so this also restores the
        // parity between `p / q` and the algebraically identical `p · (1/q)`.
        // The denominator carries the same obligation as the tuple branch —
        // `tuple / tuple` has no defined quotient — while a COLLECTION of
        // scalars is admitted: it divides the point list elementwise, one
        // scalar per point.
        //
        // A matrix divisor is not such a collection of scalars: the broadcast
        // pairs each point of the list with a row of the matrix, and divides
        // it by each cell of that row, so the quotient is a matrix of points
        // (`pointListOverMatrixQuotientType`).
        {
          const overMatrix = pointListOverMatrixQuotientType(num, den);
          if (overMatrix !== undefined)
            return BoxedType.forResult(
              overMatrix,
              context.engine._typeResolver
            );
        }
        // A list of rows of points (`list<list<tuple<…>>>`) divides each
        // point the same way.
        if (
          typeCouldBeNestedNumericTupleCollection(num.type) &&
          divisorKeepsNumeratorShape(den)
        )
          return BoxedType.forResult(
            quotientShapeType(num.type, den, hasInexactRationalComponent(num)),
            context.engine._typeResolver
          );
        // The broadcast-lifted counterpart, one wrapper out (Tycho item 188):
        // a numerator typed `broadcastable<vector<n>>` — a vector-valued call
        // whose arguments' collection-ness is not statically knowable, e.g. a
        // document row above its callees' definitions — is not a finite
        // number, like the tuple above, so without this branch it
        // fell into the non-finite widening and the quotient dropped its shape
        // (`broadcastable<number>`) while `Add`/`Multiply`/`Subtract`/`Negate`
        // on the same operand keep it. Preserve the base's structure with the
        // same component widening as the tuple branch. The denominator may be
        // a scalar or a broadcast-lifted scalar (`broadcastable<number>` — a
        // scalar, or a list of scalars that divides
        // elementwise; the numerator's shape survives either way), but a
        // shaped or possibly-shaped denominator disqualifies the claim and
        // falls through to the scalar widening below.
        {
          const nt = num.type;
          if (
            typeof nt !== 'string' &&
            nt.kind === 'broadcastable' &&
            isShapedNumericType(nt.elements) &&
            !isShapedNumericType(den.type)
          )
            return BoxedType.forResult(
              {
                kind: 'broadcastable',
                elements: quotientShapeType(
                  nt.elements,
                  den,
                  hasInexactRationalComponent(num)
                ),
              },
              context.engine._typeResolver
            );
        }
        // A list with dimensions whose cells are numbers (`vector<integer^2>`,
        // a matrix), divided by a scalar number: each cell is divided by the
        // scalar, so the quotient keeps the shape and each cell is typed as a
        // scalar quotient (`quotientComponentType`), as for the tuple branch
        // above. Without this branch the scalar widening below answered
        // `number`, and `v / g(1)` with `g: (integer) -> integer<1..5>` was a
        // `vector<2>`, while `p / g(1)` for a point `p` had rational
        // coordinates.
        {
          const nt = resolveTypeAlias(num.type);
          if (
            typeof nt !== 'string' &&
            nt.kind === 'list' &&
            Array.isArray(nt.dimensions) &&
            nt.elements !== 'never' &&
            isSubtype(nt.elements, 'number') &&
            den.type !== 'never' &&
            isSubtype(den.type, 'number')
          )
            return BoxedType.forResult(
              quotientShapeType(nt, den, hasInexactRationalComponent(num)),
              context.engine._typeResolver
            );
        }
        // A proven-NaN operand: DECLINE, so the claim comes from the
        // declaration and the Contract B derivation rather than from this
        // handler. A handler answer is never widened NOR sharpened by the
        // framework, so answering `number` here would hide whatever the
        // derivation makes of the propagated `NaN` (the `Power`/`Sqrt`
        // precedent). With the declared result already the top numeric
        // type the two answers coincide today; declining is what keeps
        // them from diverging if that result ever narrows.
        if (provablyNaNOperand(den) || provablyNaNOperand(num))
          return undefined;
        // Division by zero: k/0 = ~oo, 0/0 = NaN — indeterminate.
        if (operandLiteralValueOnTypes(den) === 0)
          return BoxedType.forResult('number', context.engine._typeResolver);
        // A numerator that is NaN or a number (`nan | real`): the quotient is
        // NaN when the numerator is, and otherwise the quotient of the
        // number. So it is typed without its `nan` arm, and the arm is added
        // back, as the `Multiply` handler does for a factor of that type and
        // `quotientComponentType` does for a component of a point.
        if (ops.length === 2) {
          const present = withoutNanArm(num.type);
          if (present !== undefined) {
            const q = context.derive('Divide', [
              {
                ...describeType(present, num.facts.closed),
                structureOf: num.structureOf,
              },
              den,
            ]);
            if (q !== undefined && q !== 'number' && isSubtype(q, 'number'))
              return BoxedType.forResult(
                reduceType({ kind: 'union', types: [q, 'nan'] }),
                context.engine._typeResolver
              );
          }
        }
        // A non-finite operand: `x/±∞ = 0`, `±∞/finite = ±∞`, but `∞/∞`,
        // `∞/i`, `i/∞` give NaN/~oo. Operands like `Ln(0)`, or a symbol
        // declared `+oo | -oo`, have no value to probe: the descriptor's
        // finiteness fact reads the static type on that path, so it decides
        // them too.
        const nonFinite = operandNonFiniteNumberOnTypes;
        if (nonFinite(den) || nonFinite(num)) {
          // Ruling 2026-08-03 (mirrors the Multiply handler): a provably
          // non-finite REAL numerator over a provably finite, real, provably
          // non-zero denominator is `real ±∞ / finite non-zero real = ±∞`. The
          // non-finite numerator needs no proven sign of its own (`±∞ ≠ 0` is
          // a theorem); the denominator keeps the full obligation.
          // Extended real-ness is required on both — `∞/i = ~oo` is not
          // `+oo | -oo`. The
          // denominator must be PROVABLY finite, not
          // merely "not provably infinite": unknown finiteness admits `∞/∞`,
          // which is NaN.
          if (
            nonFinite(num) &&
            isExtendedRealOperand(num) &&
            den.facts.finite === true &&
            isExtendedRealOperand(den) &&
            provablyNonZeroSign(den)
          )
            return BoxedType.forResult(
              '+oo | -oo',
              context.engine._typeResolver
            );
          // The symmetric claim: a provably finite, real numerator over a
          // provably non-finite REAL denominator is exactly `0`. Both
          // extended-real obligations are load-bearing: `i/∞` and `x/~oo`
          // are not `0`, and
          // an unknown-finiteness numerator admits `∞/∞` = NaN.
          if (
            num.facts.finite === true &&
            isExtendedRealOperand(num) &&
            nonFinite(den) &&
            isExtendedRealOperand(den)
          )
            return BoxedType.forResult('integer', context.engine._typeResolver);
          // Every other non-finite configuration (`∞/∞`, `∞/i`, `i/∞`, an
          // unknown-finiteness numerator or denominator) widens to the top
          // type.
          return BoxedType.forResult('number', context.engine._typeResolver);
        }
        // The two real-quotient rungs (interval-division plan,
        // `docs/plans/2026-08-29-interval-division.md` §3.4–§3.5).
        //
        // A divisor whose range ADMITS zero — and whose sign does not prove
        // it non-zero — makes the quotient a finite real, the projective
        // `~oo` of `1/0` (type `~oo <: infinity`), or the `NaN` of `0/0`:
        // the sound tier is `real | infinity | nan` (user-ruled 2026-08-29;
        // spelled with its branches per lattice ruling L3 rather than the
        // over-admitting `number`, which would also admit a non-real
        // finite complex that a real quotient can never be). Claiming
        // `real` here was a pre-existing unsoundness.
        //
        // A divisor that EXCLUDES zero keeps its tier and gains the
        // quotient interval. The handler reads two operands; a STRUCTURAL
        // n-ary `Divide(a, b, c)` (never canonical) must not get bounds
        // computed from `a / b` alone.
        const bothInteger =
          factsOf(den.type).integer && factsOf(num.type).integer;
        if (
          bothInteger ||
          (isExtendedRealOperand(den) && isExtendedRealOperand(num))
        ) {
          // A float literal operand makes a float quotient (`6/4.0` is
          // `1.5`), typed `real` rather than `rational`.
          const tier: Type = bothInteger ? rationalTierOf([num, den]) : 'real';
          const dIv = intervalOfType(den.type);
          const provablyNonZero = provablyNonZeroSign(den);
          // A numerator whose finiteness is NOT proven (`x: real |
          // +oo | -oo`) may be `±∞`, and `∞ / finite` is `±∞`,
          // `∞ / ∞` NaN — neither in the finite tier. A PROVABLY infinite
          // numerator was answered by the non-finite arm above; this is
          // the unknown-finiteness residue (pre-existing: this rung
          // claimed `real` for it before the interval round too). Over a
          // finite real divisor that is not zero, such a numerator gives a
          // finite real or `±∞`, never `~oo` or `NaN`, as the product
          // `(1/2)·y` (the canonical form of `y / 2`) is typed; the
          // components of a point quotient follow the same rule
          // (`quotientComponentType`).
          if (
            num.facts.finite !== true &&
            den.facts.finite === true &&
            divisorProvablyNonZero(den)
          )
            return BoxedType.forResult(
              EXTENDED_REAL_PRODUCT_TYPE,
              context.engine._typeResolver
            );
          if (num.facts.finite !== true)
            return BoxedType.forResult(
              POSSIBLY_ZERO_QUOTIENT_TYPE,
              context.engine._typeResolver
            );
          if (dIv === undefined || !intervalExcludesZero(dIv)) {
            if (!provablyNonZero)
              return BoxedType.forResult(
                POSSIBLY_ZERO_QUOTIENT_TYPE,
                context.engine._typeResolver
              );
            return BoxedType.forResult(tier, context.engine._typeResolver);
          }
          if (ops.length !== 2)
            return BoxedType.forResult(tier, context.engine._typeResolver);
          const nIv = intervalOfType(num.type);
          if (nIv === undefined)
            return BoxedType.forResult(tier, context.engine._typeResolver);
          const q = divIntervals(nIv, dIv);
          return BoxedType.forResult(
            q === undefined ? tier : attachInterval(tier, finalizeInterval(q)),
            context.engine._typeResolver
          );
        }
        // Real/pure-imaginary quotients (mirrors the Multiply type handler;
        // `imaginary`-typed operands are non-zero and non-real by type —
        // `imaginary ∩ real = nothing` in the lattice, and 0 is real):
        // - i/i → real; i/r → pure imaginary; r/i → pure imaginary iff
        //   r ≠ 0 (0/i = 0, which is real, NOT `imaginary`).
        // A real or complex divisor that is not proven non-zero follows the
        // rule of the real rung above: `i/0` is `~oo`, so `i/x` is
        // `imaginary | infinity`, and a complex quotient over such a divisor
        // is `number`, because `0/0` is `NaN` (user decision 2026-08-29,
        // `docs/plans/2026-08-29-interval-division.md`).
        {
          const isImag = (x: OperandDescriptor) => factsOf(x.type).imaginary;
          if (isImag(num) && isImag(den))
            return BoxedType.forResult('real', context.engine._typeResolver);
          if (isImag(num) && isExtendedRealOperand(den)) {
            // `i/∞` is `0`, which is not `imaginary`.
            if (den.facts.finite !== true)
              return BoxedType.forResult(
                'number',
                context.engine._typeResolver
              );
            return BoxedType.forResult(
              divisorProvablyNonZero(den)
                ? 'imaginary'
                : IMAGINARY_OVER_POSSIBLY_ZERO_TYPE,
              context.engine._typeResolver
            );
          }
          if (isExtendedRealOperand(num) && isImag(den)) {
            // `+∞ / i` is `~oo`, which is not a finite complex number.
            if (num.facts.finite !== true)
              return BoxedType.forResult(
                'number',
                context.engine._typeResolver
              );
            return BoxedType.forResult(
              provablyNonZeroSign(num) ? 'imaginary' : 'complex',
              context.engine._typeResolver
            );
          }
          // A quotient of finite complex operands is a finite complex number
          // when the divisor is not zero.
          if (
            factsOf(num.type).complex &&
            factsOf(den.type).complex &&
            divisorProvablyNonZero(den)
          )
            return BoxedType.forResult('complex', context.engine._typeResolver);
        }
        return BoxedType.forResult('number', context.engine._typeResolver);
      },

      sgn: (ops) => {
        const [n, d] = [ops[0], ops[1]];
        if (d.isSame(0)) return 'unsigned';
        if (d.isPositive) return n.sgn;
        if (d.isNegative) return oppositeSgn(n.sgn);
        const s = d.sgn;
        if ((n.isSame(0) && s === 'not-zero') || (n.isFinite && d.isInfinity))
          return 'zero';
        if (n.sgn === 'not-zero' && s === 'not-zero') return 'not-zero';
        return undefined;
      },

      // The canonical form is the one `makeNumericFunction` (`box.ts`) also
      // computes by name. See `numericCanonicalHandler`.
      canonical: numericCanonicalHandler('Divide'),
      evaluate: (ops, { numericApproximation, engine, expression }) => {
        // Non-lazy operator: operands arrive already evaluated by the
        // driver (`_computeValue` step 4) — do not re-evaluate them.
        const [num, den] = listedBroadcastOperands(ops);
        const nonNumeric = nonNumericOperandError(
          engine!,
          [num, den],
          'Divide'
        );
        if (nonNumeric !== undefined) return nonNumeric;
        // A tuple with a list coordinate is data, not a point: arithmetic
        // over it is an error (see `listCoordinateTupleOperandError`).
        const listTuple = listCoordinateTupleOperandError(engine!, [num, den]);
        if (listTuple !== undefined) return listTuple;
        const evalNum = num;
        const evalDen = den;
        // A quotient with a kind value (a residue class) is the answer of
        // the `divide` hook of the first kind among the operands that
        // answers, or it stays unevaluated: the generic division below reads
        // `c/c` as 1 even when the class `c` has no inverse. Under `.N()` a
        // hook reads the exact value of an operand through `exact()`.
        if (holdsKindValue(evalNum) || holdsKindValue(evalDen))
          return kindOperation(
            engine!,
            'divide',
            [evalNum, evalDen],
            writtenOperands(expression, 2),
            numericApproximation === true
          );
        // An operand whose float is 0 or ±∞ can have a value that is not:
        // `10^{400} + 1` is an integer above the largest double, and so is
        // the value of `180!·π`. The quotient is then computed from the exact
        // or the big-decimal values, and it can be in the double range:
        // `10^{300} / (10^{400} + 1)` is about `1e-100`, not
        // `1e300 / ∞ = 0`. Only a pure operand is evaluated again.
        const originals =
          numericApproximation && expression && isFunction(expression)
            ? expression.ops
            : undefined;
        if (
          numericApproximation &&
          (isOutsideDoubleRange(num) || isOutsideDoubleRange(den))
        ) {
          const q = divideOutsideDoubleRange(engine!, originals, [num, den]);
          if (q !== undefined) return q;
        }
        // The numeric value of `180!·x` is `∞·x`: the division reads the
        // exact coefficient, and `(180!·x) / 10^{100}` is `2.0…e229·x`.
        const exact = numericApproximation
          ? operandsWithExactCoefficient(engine!, originals, [num, den])
          : undefined;
        // Exact evaluation can leave a call such as tan(1) symbolic.
        // A finite result type for a library call on literal numbers
        // settles the quotient. A user declaration cannot prove this.
        if (
          den.isInfinity &&
          isFunction(num) &&
          isLibraryOperator(num) &&
          num.isPure &&
          num.ops.every((x) => isNumber(x)) &&
          num.type.matches('complex')
        )
          return engine!.Zero;
        const res = exact ? exact[0].div(exact[1]) : num.div(den);
        if (numericApproximation && res.operator !== 'Divide') return res.N();
        // A quotient that stays a `Divide` can hold an exact factor that
        // the division made: `1/∛(2x + 2)` is `1/(∛2·∛(x + 1))`. Under `N()`
        // its operands are approximated, so `∛2` is a float.
        if (numericApproximation && isFunction(res, 'Divide'))
          return engine!.function('Divide', [res.op1.N(), res.op2.N()]);
        return res;
      },
    },

    Exp: {
      description:
        'Natural exponential function: e^x. Applied to a matrix (or any ' +
        'collection), it broadcasts ELEMENTWISE — it is NOT the matrix ' +
        'exponential e^M, which is `MatrixExp`.',
      wikidata: 'Q168698',
      complexity: 3500,

      // Deliberately NOT given a precise domain signature of its own:
      // `Exp(x)` canonicalizes to `Power(e, x)` below, so no `Exp`
      // application survives to be validated or evaluated — its behavior
      // at every exceptional point is `Power`'s, and a precise carrier
      // declared here would be a claim nothing enforces. `Power`'s own
      // flip landed 2026-09-01, and governs: `Exp(~oo)` is an
      // incompatible-type error (the exponent slot excludes `~oo`),
      // `Exp(NaN)` propagates, `Exp(±∞)` keeps its values (+∞ and 0).
      signature: '(broadcastable<number>) -> number',
      parameters: [
        {
          description:
            'The exponent; a collection is mapped element by element.',
          sample: '1',
        },
      ],
      examples: ['[Exp(1), Exp(Ln(x)), N(Exp(2))]'],
      // Because it gets canonicalized to Power, the sgn handler is not called
      // sgn: ([x]) => {
      //   if (
      //     (x.isNumberLiteral && x.re === -Infinity) ||
      //     (x.isNegative && x.isInfinity)
      //   )
      //     return 'zero';
      //   if (x.isExtendedReal == false && x.isNumberLiteral) {
      //     let n = chop(1 - x.im! / Math.PI) + 1;
      //     return n % 1 !== 0
      //       ? 'unsigned'
      //       : n % 2 === 0
      //         ? 'positive'
      //         : 'negative';
      //   }
      //   if (x.isExtendedReal || (x.isInfinity && x.isPositive))
      //     return 'positive';
      //   return undefined;
      // },
      // Exp(x) -> e^x. The canonical form is the one `makeNumericFunction`
      // (`box.ts`) also computes by name. See `numericCanonicalHandler`.
      canonical: numericCanonicalHandler('Exp'),
    },

    Exp2: {
      description: 'Base-2 exponential: 2^x',
      complexity: 3500,
      signature: '(broadcastable<number>) -> number',
      parameters: [{ description: 'The exponent.', sample: '10' }],
      examples: ['[Exp2(10), Exp2(1/2)]'],
      canonical: (args, { engine }) => {
        // A value of a kind admitted as a number whose kind has a `power`
        // hook (a measurement) is an operand, as at `Exp`: `Exp2(x)` is
        // `Power(2, x)`.
        args = checkNumericArgs(engine, 'Exp2', args);
        // See the `Exp` guard above: `['Exp2', 11, 12]` used to canonicalize
        // to `Power(2, 11, Error(…))`.
        if (args.length !== 1 || !args.every((x) => x.isValid))
          return engine._fn('Exp2', args);
        return engine.function('Power', [engine.number(2), ...args]);
      },
    },

    Factorial: {
      description:
        'Factorial function: the product of all positive integers less than or equal to n',
      wikidata: 'Q120976',
      complexity: 9000,

      // `n!` extends to `Γ(n+1)` for real/complex arguments (as the `evaluate`
      // handler computes), so the signature is the same as `Gamma`'s rather
      // than `(integer) -> integer`. This keeps ill-typed calls (`Factorial("x")`)
      // invalid while honestly typing `Factorial(1/2)` (= Γ(3/2), a real) and
      // `Factorial(i)` (complex) instead of the unsound `integer`.
      //
      // The carrier is every number except NaN: every finite complex point
      // has a value (a pole, `~oo`, at the negative integers), and every
      // infinity is in the carrier with the Γ-family values (`+∞` at `+∞`,
      // `NaN` where there is no limit — `infiniteGammaFamilyValue`). `NaN`
      // propagates (explicit: the carrier is not a subtype of `complex`, so
      // the policy derived from the signature would be `reject`). The
      // result stays the wide `number`: the compiled lanes' kind-preservation
      // discipline reads it (`resultIsComplexValued`), and the type handler
      // carries the per-call sharpness. Its same-head canonical result is
      // checked against this signature by the boxing seam; with every
      // numeric point in the carrier, the evaluate handler then has nothing
      // to enforce but the NaN arm.
      signature: '(broadcastable<complex | infinity>) -> number',
      examples: ['[5!, 20!]'],
      nanBehavior: 'propagate',
      // The negative-integer branch widens the claim to `number` on the
      // Γ(x+1) pole. On a compound operand (`Negate(Floor(Abs(r)))`) that
      // negative sign is an operator `sgn` handler's to prove, and the
      // descriptor's sign fact carries it (open item O7 of
      // `docs/plans/2026-08-22-type-handlers-on-types.md`). A provably-NaN
      // operand declines (`specialFunctionType` records what that buys:
      // the derived claim stays `number` for a `number`-result head).
      type: ([x], context) => {
        if (x !== undefined && factsOf(x.type).nan) return undefined;
        const s = x ? operandSgnOnTypes(x) : undefined;
        // A non-negative integer factorial is a (finite) positive integer.
        if (
          x !== undefined &&
          factsOf(x.type).integer &&
          nonNegativeSign(s) === true
        )
          return BoxedType.forResult('integer', context.engine._typeResolver);
        // A *negative* integer is a pole of Γ(x+1): the value is `~oo`,
        // which no finite type admits and which `+oo | -oo` — the
        // SIGNED pair — excludes, so the claim is the top type `number`
        // (non-finite typing convention).
        if (
          x !== undefined &&
          factsOf(x.type).integer &&
          negativeSign(s) === true
        )
          return BoxedType.forResult('number', context.engine._typeResolver);
        // Otherwise it is Γ(x+1); type it like `Gamma`. An argument that can
        // be a negative integer can land on a pole, so a real claim gains
        // the `~oo` arm: `integer | ~oo` for an integer of unknown sign,
        // `real | ~oo` for a real.
        const t = numericTypeHandlerOnTypes([x]);
        if (x === undefined)
          return BoxedType.forResult(t, context.engine._typeResolver);
        return BoxedType.forResult(
          realOrPoleOnTypes(
            t,
            x,
            -1,
            factsOf(x.type).integer
              ? INTEGER_OR_COMPLEX_INFINITY_TYPE
              : REAL_OR_COMPLEX_INFINITY_TYPE
          ),
          context.engine._typeResolver
        );
      },

      // x! = Γ(x+1): positive for x ≥ 0; a pole (~oo) at negative integers.
      // For a negative NON-integer the value is real with alternating sign
      // between consecutive poles (Γ(1/2) = √π > 0, Γ(-1/2) < 0), so no
      // uniform claim is possible.
      sgn: ([x]) =>
        x.isNonNegative
          ? 'positive'
          : (x.isNegative && x.isInteger) || x.isExtendedReal === false
            ? 'unsigned'
            : undefined,
      canonical: (args, { engine }) =>
        engine._fn('Factorial', [...checkArity(engine, args, 1)]),
      evaluate: guardDigitsGammaN(([x], { numericApproximation }) => {
        const ce = x.engine;

        // If argument is symbolic (not a number literal), keep unevaluated
        if (!isNumber(x)) return undefined;

        // A `NaN` argument propagates. This handler computes Γ(x+1) itself
        // rather than through the kernel dispatchers, so it does not inherit
        // their NaN-propagation guard (`apply2`, `boxed-expression/apply.ts`),
        // and the non-finiteness test below would otherwise leave `NaN!`
        // inert — inertness as the terminal answer to a decided question,
        // which `docs/ERROR-MODEL.md` §1 forbids.
        if (x.isNaN === true) return ce.NaN;

        // An infinite argument is a decided question as well: `+∞` at `+∞`,
        // NaN at `−∞` and at the unsigned `~∞` (no limit in either). This
        // runs BEFORE the complex arm below, which would otherwise hand
        // `~∞` to the complex kernel.
        const infinite = infiniteGammaFamilyValue(x, ce);
        if (infinite !== undefined) return infinite;

        // Is the argument a complex number? `isComplex` decides, but the
        // kernel reads the double `im`: the complex.js kernels are doubles by
        // nature (docs/plans/2026-09-27-big-decimal-imaginary-part.md §5).
        // An exact complex argument stays symbolic under `evaluate()`, as
        // for `Gamma`: the value is a float.
        if (x.isComplex && x.im !== undefined)
          return shouldNumericize(numericApproximation, x)
            ? gammaOfComplex(ce, ce.complex(x.re, x.im).add(1))
            : undefined;

        // The argument is real...
        if (!x.isFinite) return undefined;

        // x! = Γ(x+1), a rational multiple of √π at a half-integer x
        // (`(1/2)! = √π/2`, `(-1/2)! = √π`), as `Gamma` folds it. Under
        // `.N()` the numeric path below answers.
        if (!numericApproximation && x.isExact && !x.isInteger) {
          const half = gammaAtHalfInteger(ce, x.add(ce.One));
          if (half !== undefined) return half;
        }

        // n! = Γ(n+1). Γ has poles at the non-positive integers, so the
        // factorial of a negative integer is the (unsigned) complex infinity.
        if (x.isNegative) {
          if (x.isInteger) return ce.ComplexInfinity;
          return shouldNumericize(numericApproximation, x)
            ? gammaOfRealShifted(x)
            : undefined;
        }
        // A positive *non-integer* real is `Γ(x+1)`, not the rounded-integer
        // factorial — `Factorial(2.5)` is Γ(3.5) ≈ 3.323, not `2`. An EXACT
        // non-half-integer (`√2`, `1/3`) stays symbolic under `evaluate()`,
        // as `Gamma` does; the float is the answer of `.N()` or of a float
        // operand only.
        if (!x.isInteger)
          return shouldNumericize(numericApproximation, x)
            ? gammaOfRealShifted(x)
            : undefined;
        // An integer whose factorial has more digits than the exact cap
        // stays symbolic on the exact route (the value is a perfectly good
        // integer the machine cannot hold). Under `numericApproximation` it
        // is the float Γ(x+1): a big decimal to `ce.precision` digits above
        // machine precision (`Factorial(10^6).N()` ≈ 8.2639·10⁵⁵⁶⁵⁷⁰⁸), and
        // `+oo` at machine precision, where a double cannot hold it.
        // A float argument with an integer value gives a float: `2.0!` is
        // the float `2`, and above the exact cap the float reading of Γ(x+1).
        const float = !x.isExact;
        if (estimatedFactorialDigits(x.re) > MAX_EXACT_FACTORIAL_DIGITS)
          return numericApproximation || float
            ? gammaOfRealShifted(x)
            : undefined;
        try {
          const result = ce.number(
            run(
              bigFactorial(BigInt((x.bignumRe ?? x.re).toFixed())),
              ce._timeRemaining,
              ce._deadlineFrame
            )
          );
          return float ? asFloat(result) : result;
        } catch (e) {
          if (e instanceof CancellationError) throw e;
          // We can get here if the factorial is too large
          return undefined;
        }
      }),
      evaluateAsync: async ([x], options) => {
        const { signal, numericApproximation } = options;
        const ce = x.engine;

        // If argument is symbolic (not a number literal), keep unevaluated
        if (!isNumber(x)) return undefined;

        // A `NaN` argument propagates — see the synchronous handler above.
        if (x.isNaN === true) return ce.NaN;

        // `(±∞)!` and `(~∞)!` — see the synchronous handler
        // above (this arm runs before the complex one for the same reason).
        const infinite = infiniteGammaFamilyValue(x, ce);
        if (infinite !== undefined) return infinite;

        // Is the argument a complex number? `isComplex` decides, but the
        // kernel reads the double `im`: the complex.js kernels are doubles by
        // nature (docs/plans/2026-09-27-big-decimal-imaginary-part.md §5).
        // An exact complex argument stays symbolic under `evaluate()`, as
        // for `Gamma`: the value is a float.
        if (x.isComplex && x.im !== undefined)
          return shouldNumericize(numericApproximation, x)
            ? gammaOfComplex(ce, ce.complex(x.re, x.im).add(1))
            : undefined;

        // The argument is real...
        if (!x.isFinite) return undefined;

        // n! = Γ(n+1). Γ has poles at the non-positive integers, so the
        // factorial of a negative integer is the (unsigned) complex infinity.
        if (x.isNegative) {
          if (x.isInteger) return ce.ComplexInfinity;
          return shouldNumericize(numericApproximation, x)
            ? gammaOfRealShifted(x)
            : undefined;
        }
        // A positive non-integer real is `Γ(x+1)`, not the rounded factorial;
        // an exact one stays symbolic under `evaluate()` (see above).
        if (!x.isInteger)
          return shouldNumericize(numericApproximation, x)
            ? gammaOfRealShifted(x)
            : undefined;
        // Above the exact digit cap, and a float argument — see the
        // synchronous handler above.
        const float = !x.isExact;
        if (estimatedFactorialDigits(x.re) > MAX_EXACT_FACTORIAL_DIGITS)
          return numericApproximation || float
            ? gammaOfRealShifted(x)
            : undefined;

        try {
          const factorial = await runAsync(
            bigFactorial(BigInt((x.bignumRe ?? x.re).toFixed())),
            (ce._deadline ?? Infinity) - Date.now(),
            signal,
            ce._deadlineFrame
          );
          return runWithEvaluationEffects(
            ce,
            options.effects,
            () => {
              const result = ce.number(factorial);
              return float ? asFloat(result) : result;
            },
            options._contextStack,
            options._precisionWindow
          );
        } catch (e) {
          if (e instanceof CancellationError) throw e;
          // We can get here if the factorial is too large
          return undefined;
        }
      },
    },

    Factorial2: {
      description: 'Double Factorial Function',
      complexity: 9000,

      // `n!!` is only computed for integer n (see `evaluate` below), but a
      // symbolic or real-typed argument must still be accepted and stay
      // symbolic rather than erroring — mirror `Factorial`'s signature
      // pattern rather than `(integer) -> integer`. The carrier, the NaN
      // policy and the wide result are `Factorial`'s (see there); the
      // infinite points take the Γ-family values. A non-integer finite
      // argument stays symbolic (no closed form here), which is a
      // capability gap, not an off-carrier point. No `canonical` handler,
      // so a proven off-carrier operand (a string) is rejected at boxing.
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        {
          description:
            'The number n; a negative odd integer has a finite value, and a negative even integer is a pole.',
          sample: '7',
        },
      ],
      examples: ['[Factorial2(7), Factorial2(8)]'],
      nanBehavior: 'propagate',
      // Same shape as `Factorial` above: the negative-integer branch claims
      // `rational | ~oo`, and on a compound operand that negative sign
      // is an operator `sgn` handler's to prove — carried by the
      // descriptor's sign fact (open item O7 of
      // `docs/plans/2026-08-22-type-handlers-on-types.md`). A provably-NaN
      // operand declines (`specialFunctionType` records what that buys:
      // the derived claim stays `number` for a `number`-result head).
      type: ([x], context) => {
        if (x !== undefined && factsOf(x.type).nan) return undefined;
        const s = x ? operandSgnOnTypes(x) : undefined;
        if (
          x !== undefined &&
          factsOf(x.type).integer &&
          nonNegativeSign(s) === true
        )
          return BoxedType.forResult('integer', context.engine._typeResolver);
        // A negative integer `n` has the value of the backward recurrence
        // (see `evaluate`): a rational for an odd `n`, a pole (`~oo`) for an
        // even `n`.
        if (
          x !== undefined &&
          factsOf(x.type).integer &&
          negativeSign(s) === true
        )
          return BoxedType.forResult(
            RATIONAL_OR_COMPLEX_INFINITY_TYPE,
            context.engine._typeResolver
          );
        // The poles are the even integers `n ≤ -2`, so a real claim for an
        // argument that can be one of them gains the `~oo` arm:
        // `rational | ~oo` for an integer, `real | ~oo` for a real. An
        // integer that cannot be at most `-2` is at least `-1`, and
        // `(-1)!! = 0!! = 1!! = 1`, so its value is an integer.
        const t = numericTypeHandlerOnTypes([x]);
        if (x === undefined)
          return BoxedType.forResult(t, context.engine._typeResolver);
        if (factsOf(x.type).integer && t === 'real')
          return BoxedType.forResult(
            realOrPoleOnTypes(t, x, -2, RATIONAL_OR_COMPLEX_INFINITY_TYPE) === t
              ? 'integer'
              : RATIONAL_OR_COMPLEX_INFINITY_TYPE,
            context.engine._typeResolver
          );
        return BoxedType.forResult(
          realOrPoleOnTypes(t, x, -2, REAL_OR_COMPLEX_INFINITY_TYPE),
          context.engine._typeResolver
        );
      },
      // Positive for x ≥ 0. At a negative even integer the value is a pole
      // (`~oo`, unsigned). At a negative odd integer `n` the sign is
      // `(-1)^((|n|-1)/2)`, so it alternates (`(-1)!! = 1`, `(-3)!! = -1`)
      // and no claim is made without the value. A negative non-integer
      // stays symbolic (its continuation value can be a positive real, e.g.
      // (-1/2)!!), so make no claim.
      sgn: ([x]) =>
        x.isNonNegative
          ? 'positive'
          : (x.isNegative && x.isInteger && x.isEven === true) ||
              x.isExtendedReal === false
            ? 'unsigned'
            : undefined,
      evaluate: (ops, { numericApproximation }) => {
        // 2^{\frac{n}{2}+\frac{1}{4}(1-\cos(\pi n))}\pi^{\frac{1}{4}(\cos(\pi n)-1)}\Gamma\left(\frac{n}{2}+1\right)

        const x = ops[0];
        // A `NaN` argument propagates, as in `Factorial` above: this handler
        // computes without the kernel dispatchers, so it does not inherit
        // their NaN guard, and the integrality test below would leave `NaN!!`
        // inert — inertness as the terminal answer to a decided question,
        // which `docs/ERROR-MODEL.md` §1 forbids.
        if (x.isNaN === true) return x.engine.NaN;
        // `n!!` at an infinite argument has the same limits as `n!`: the
        // double factorial only thins the product, so it still diverges to
        // `+∞` at `+∞`, and it inherits the poles of Γ going the other way.
        // This arm is also what stops `(~∞)!!` from staying inert on the
        // integrality test below, where the rest of the family answers NaN.
        const infinite = infiniteGammaFamilyValue(x, x.engine);
        if (infinite !== undefined) return infinite;
        // The double factorial of a non-integer is an exact constant with no
        // simple closed form here, so stay symbolic rather than rounding the
        // argument to an integer (which non-strict mode would otherwise allow).
        if (x.isInteger !== true) return undefined;
        const n = toInteger(x);
        if (n === null) return undefined;
        // A negative integer takes the value of the recurrence
        // `n!! = n·(n-2)!!` run backwards from `1!! = 1`, that is
        // `(n-2)!! = n!!/n`: `(-1)!! = 1`, `(-3)!! = -1`, `(-5)!! = 1/3`,
        // `(-7)!! = -1/15`. In closed form, for an odd `n < 0`,
        // `n!! = (-1)^((|n|-1)/2) / (|n|-2)!!`. Going from `0!! = 1` to
        // `(-2)!!` divides by 0, so every even `n < 0` is a pole, the
        // unsigned `~oo` (as `Gamma` and `Factorial` answer at their
        // poles). These values agree with the analytic continuation
        // `2^(x/2)·(2/π)^((1-cos(πx))/4)·Γ(x/2+1)`, whose poles are the
        // poles of `Γ(x/2+1)`.
        if (n < 0) return negativeFactorial2(x, n, numericApproximation);
        const ce = x.engine;
        // `n!!` has about half the digits of `n!`. Above the exact digit
        // cap the bignum loop below (one step per two integers up to `n`,
        // the operand growing at every step) is impractical, so the value
        // stays symbolic on the exact route. Under `numericApproximation`
        // it is a float, as for `Factorial`: from Γ to `ce.precision`
        // digits above machine precision (`bigFactorial2FromGamma`), and
        // `+oo` at machine precision, where a double cannot hold it.
        if (estimatedFactorialDigits(n) / 2 > MAX_EXACT_FACTORIAL_DIGITS) {
          if (!numericApproximation && !hasFloatOperand([x])) return undefined;
          if (!bignumPreferred(ce)) return ce.number(factorial2(n));
          return ce.number(ce._numericValue(bigFactorial2FromGamma(ce, n)));
        }
        // The big-decimal product of integers is exact, so the result is an
        // exact integer at any magnitude (`ce.number()` of an integer-valued
        // big decimal), not a numeric result. A float argument with an
        // integer value gives a float: `3.0!!` is the float `3`.
        if (bignumPreferred(ce))
          return floatIfFloatOperand(
            [x],
            ce.number(
              run(
                bigFactorial2(ce.bignum(n), ce.precision),
                ce._timeRemaining,
                ce._deadlineFrame
              )
            )
          );

        return floatIfFloatOperand([x], ce.number(factorial2(n)));
      },
    },

    Floor: {
      description:
        'Rounds a number down to the nearest integer, or with a step to the greatest multiple of the step that is at most the number.',
      keywords: ['round down', 'integer part'],
      wikidata: 'Q56860783',
      complexity: 1250,

      // Same domain-signature shape and rationale as `Ceil` above: the
      // extended-real carrier (`Floor(±∞) = ±∞`), `NaN` propagated by the
      // generic gate, a proven off-carrier operand a boxing error, and
      // the `type` handler (`roundingType()`) giving the whole claim.
      // The optional second argument is a step: `Floor(x, step)` is the
      // greatest multiple of the step that is at most `x`.
      signature: ROUNDING_STEP_SIGNATURE,
      parameters: {
        x: { description: 'The number to round down.', sample: '2.7' },
        step: {
          description:
            'The step whose multiple is the result, 1 by default; a negative step acts as its magnitude, and 0 gives NaN.',
          sample: '10',
        },
      },
      examples: ['[Floor(2.7), Floor(-2.3), Floor(226, 10)]'],
      nanBehavior: 'propagate',
      definedWhen: roundingStepDefined,
      type: ([x, step], context) => roundingType(x, step, context),
      sgn: ([x, step]) => {
        const unit = roundingStepUnit(x, step);
        if (unit === undefined) return undefined;
        if (x.isNegative) return 'negative';
        if (isOrdered(x, '>=', unit)) return 'positive';
        if (x.isNonNegative && isOrdered(x, '<', unit)) return 'zero';
        if (x.isNonNegative) return 'non-negative';
        return undefined;
      },
      evaluate: ([x, step], { numericApproximation, expression }) => {
        // A `Measurement` operand does not reach this handler: the `apply`
        // hook of the measurement kind answers for it (the step rule of
        // `stepApply()`, `measurement-arithmetic.ts`; the same for `Ceil`,
        // `Round`, `Truncate`, `Fract` and `Mod`).
        // The operand as written, for the exact recovery near a rounding
        // jump.
        const original = originalOperand(expression, 0);
        const round = (v: Expression, original?: Expression) =>
          applyRounding(
            v,
            'floor',
            Math.floor,
            (v) => v.floor(),
            numericApproximation,
            original
          );
        if (step === undefined)
          return isSymbolicInteger(x) ? x : round(x, original);
        return roundToStep(
          x,
          step,
          'floor',
          round,
          numericApproximation,
          original,
          originalOperand(expression, 1)
        );
      },
    },

    Fract: {
      description: 'Fractional part of a number: x - floor(x)',
      complexity: 1250,
      // The same carrier as `Floor`: `x − floor(x)` needs the order of the
      // real line, so a non-real operand is off-carrier (a boxing error —
      // this head has no `canonical` handler and no fast path, so the
      // boxing seam decides; `Fract(2 + 3i)` used to answer `0`). The
      // signed infinities are IN the carrier but have no fractional part:
      // `∞ − floor(∞)` is `∞ − ∞`, and `x − floor(x)` has no limit at
      // either end (it sweeps `[0, 1)` forever), so `definedWhen` names the
      // finiteness condition and the gate answers the codomain marker,
      // `NaN` (the form `∞ − ∞`, as `x − Floor(x)` composes).
      // `~oo` is in the carrier too, as for `Floor`, and it has no
      // fractional part either: the handler answers `NaN` for it.
      // `NaN` propagates. The
      // successes lie in `[0, 1)`; `real<0..1>` is the closest declared
      // spelling, and it is sharp enough that no type handler is needed —
      // the framework adds `| nan` while the operand is not proven finite.
      // Ruling recorded in `docs/plans/2026-08-30-error-model-implementation.md`,
      // Phase F batch 10.
      signature: '(broadcastable<real | signed_infinity | ~oo>) -> real<0..1>',
      parameters: [
        {
          description:
            'The number; the result is in [0, 1), also for a negative number.',
          sample: '3.75',
        },
      ],
      examples: ['[Fract(3.75), Fract(-3.25)]'],
      nanBehavior: 'propagate',
      definedWhen: ([x]) => {
        if (x === undefined) return undefined;
        // The STATIC type decides for a symbol or a compound (`Fract(r + 1)`
        // for `r: real`): bare `real` names the finite reals. The value
        // predicates are type-blind on compounds, so they are asked of a
        // literal only.
        if (x.type.matches('real')) return true;
        if (!isNumber(x)) return undefined;
        // Only the two SIGNED infinities are decided here. `~oo` is not
        // decided here because under `.N()` it can be the
        // float of an operand whose exact value is finite
        // (`1/(√(10⁴⁰ + 1) − 10²⁰)`): the handler reads the exact operand
        // first.
        const point = infinitePoint(x);
        if (point === '+oo' || point === '-oo') return false;
        if (point !== undefined) return undefined;
        if (x.isFinite === true) return true;
        return undefined;
      },
      // The fractional part of EVERY finite real is in `[0, 1)` (the floored
      // convention: `Fract(−7/2) = 1/2`), so the claim does not depend on the
      // operand's sign. A NaN or an infinite operand has the NaN value.
      sgn: ([x]) => {
        if (x.isNaN === true || (isNumber(x) && x.isInfinity === true))
          return 'unsigned';
        if (x.isFinite === true && x.isExtendedReal === true)
          return 'non-negative';
        return undefined;
      },
      evaluate: ([x], { numericApproximation, engine: ce, expression }) => {
        if (isSymbolicInteger(x)) return ce.Zero;
        if (!numericApproximation) x = floatOfInexactConstant(x);
        // Exact fractional part for an exact real argument: x - floor(x),
        // computed exactly (rational arithmetic) so `Fract(1/2) → 1/2`, not
        // `0.5`. Only an inexact (float) argument numericizes.
        if (!numericApproximation && isNumber(x) && x.isExact && !x.isComplex) {
          const fl = ce.function('Floor', [x]).evaluate();
          if (isNumber(fl) && fl.isExact)
            return ce.function('Subtract', [x, fl]).evaluate();
        }
        // An exact constant expression that is not a number: `x − k`, where
        // `k` is the floor of `x` decided from enclosures
        // (`roundExactConstant()`). `Fract(π)` is `π − 3`, as Mathematica's
        // `FractionalPart[Pi]`. Under `.N()`, the original operand is used,
        // as in `applyRounding()`, and the value of `x − k` is computed at a
        // raised precision (`exactConstantValue()`): at the working
        // precision, the float of `π·10³⁰` has no fractional digits. A value
        // that is at an integer at the precision limit (with a narrow
        // enclosure) has the fractional part 0 under `.N()`. When the value
        // is not known, the float decides (below).
        const constant = numericApproximation
          ? originalOperand(expression, 0)
          : x;
        if (constant !== undefined) {
          const k = roundExactConstant(constant, 'floor', numericApproximation);
          if (k !== undefined) {
            const fract = ce.function('Subtract', [constant, ce.number(k)]);
            if (!numericApproximation) return fract.evaluate();
            const value = exactConstantValue(fract);
            if (value !== undefined) return ce.number(ce._numericValue(value));
          }
        }
        // Under `.N()`, an operand whose exact value is known
        // (`exactRoundingOperand()`) has its fractional part computed
        // exactly, and the result is approximated. The float of
        // `(25! − 1)/3` at 21 digits has no fractional digits left, so
        // `x − floor(x)` of the float is `0`, not `0.666…`.
        if (numericApproximation) {
          const original = originalOperand(expression, 0);
          const exact = exactRoundingOperand(x, 'floor', original);
          const k =
            exact === undefined ? undefined : roundExactReal(exact, 'floor');
          if (exact !== undefined && k !== undefined)
            return ce
              .function('Subtract', [exact, ce.number(k)])
              .evaluate()
              .N();
        }
        // `~oo` has no fractional part: `~oo − Floor(~oo)` is `~oo − ~oo`.
        if (infinitePoint(x) === '~oo') return ce.NaN;
        return apply(
          x,
          (x) => x - Math.floor(x),
          (x) => x.sub(x.floor(), ce.precision),
          (z) => z.sub(z.floor(0))
        );
      },
    },

    Gamma: {
      description:
        'Gamma function Γ(z); with two arguments, the upper incomplete gamma Γ(s, z) = ∫_z^∞ tˢ⁻¹ e⁻ᵗ dt; with three, Γ(s, z0) − Γ(s, z1).',
      wikidata: 'Q190573',
      complexity: 8000,
      // The carrier is every number except NaN, on both slots: every finite
      // complex point has a value (a pole, `~oo`, at the non-positive
      // integers), and every infinity is in the carrier with the Γ-family
      // values — `Γ(+∞) = +∞`, `NaN` at `−∞` and `~oo`
      // (`infiniteGammaFamilyValue`); the incomplete form's
      // infinite points are `incompleteGammaValueAtInfinity`'s. `NaN`
      // propagates (explicit: the carrier is not a subtype of `complex`, so
      // the policy derived from the signature would be `reject`). The
      // result stays the wide `number` (the compiled lanes read it —
      // `resultIsComplexValued` — and the type handler carries the per-call
      // sharpness). No `canonical` handler and no fast path, so a proven
      // off-carrier operand is rejected at BOXING; with every numeric
      // point in the carrier, that seam only ever sees a non-number.
      signature:
        '(broadcastable<complex | infinity>, broadcastable<complex | infinity>?, broadcastable<complex | infinity>?) -> number',
      parameters: [
        {
          description:
            'The point z; with two or three arguments, the parameter s of the incomplete gamma function.',
          sample: '5',
        },
        {
          description:
            'The lower limit z of the upper incomplete gamma function Γ(s, z); with three arguments, the lower limit z0.',
          sample: '1',
        },
        {
          description:
            'The upper limit z1: the result is Γ(s, z0) − Γ(s, z1), the integral from z0 to z1.',
          sample: '3',
        },
      ],
      examples: [
        '[Gamma(1/2), N(Gamma(1/2)), N(Gamma(5))]',
        'N(Gamma(2, 1))',
        'N(Gamma(2, 1, 3))',
      ],
      nanBehavior: 'propagate',
      // Γ(z) has poles (value `~oo`) at the non-positive integers; the
      // incomplete Γ(s, z) is complex for a negative z
      // (`incompleteGammaType`). A provably-NaN operand declines
      // (`specialFunctionType` records what that buys: the derived claim
      // stays `number` for a `number`-result head).
      type: (ops, context) =>
        BoxedType.forResult(
          ops.length === 1
            ? gammaPoleTypeOnTypes(ops[0])
            : incompleteGammaType(ops),
          context.engine._typeResolver
        ),

      // Γ is positive on the positive reals; 0 and the negative integers are
      // poles (value ~oo, hence 'unsigned' — NOT 'zero': Γ never vanishes).
      // On a negative non-integer the sign alternates between consecutive
      // poles, so make no claim.
      sgn: (ops) =>
        ops.length === 1
          ? ops[0].isPositive
            ? 'positive'
            : ops[0].isSame(0) ||
                (ops[0].isNegative && ops[0].isInteger) ||
                ops[0].isExtendedReal === false
              ? 'unsigned'
              : undefined
          : undefined,
      evaluate: guardDigitsGammaN(evaluateGamma),
      // The exact positive-integer branch of `evaluateGamma` runs the
      // big-integer product of `Factorial`, which can take seconds below the
      // exact-digit cap (`Gamma(100001)`). The synchronous product reads the
      // deadline only; on the asynchronous route it must also yield to the
      // abort signal, which `Factorial.evaluateAsync` does by running the
      // product in interruptible slices. So that branch is awaited through
      // `Factorial`, and every other argument is `evaluateGamma`'s, which
      // does no long work for it. Without this handler `evaluateAsync()`
      // fell back to the synchronous one and could not be cancelled.
      evaluateAsync: async (ops, options) => {
        const { engine, numericApproximation } = options;
        const x = ops[0];
        if (
          ops.length === 1 &&
          isExactIntegerGammaArgument(x, numericApproximation)
        ) {
          const { signal, _effects, _contextStack, _precisionWindow } = options;
          const shifted = await engine
            .function('Factorial', [x.sub(engine.One)])
            .evaluateAsync({
              numericApproximation,
              signal,
              _effects,
              _contextStack,
              _precisionWindow,
            });
          // Past the exact-digit cap `Factorial` stays symbolic, and `Gamma`
          // keeps its own head — as the synchronous handler answers.
          return isNumber(shifted) ? shifted : undefined;
        }
        return guardDigitsGammaN(evaluateGamma)(ops, options);
      },
    },

    GammaLn: {
      description: 'Natural logarithm of the gamma function.',
      complexity: 8000,
      // Carrier, NaN policy, result and seam as for `Gamma` (see there):
      // `ln Γ` has a value at every finite complex point (`+∞` at the
      // poles) and takes the Γ-family values at the infinite points.
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        {
          description:
            'The point; at a pole of Γ, 0 or a negative integer, the result is +∞.',
          sample: '10',
        },
      ],
      examples: ['N(GammaLn(100))'],
      nanBehavior: 'propagate',
      // The value at a pole of Γ is `+oo`.
      type: (ops, context) =>
        BoxedType.forResult(
          gammaPoleTypeOnTypes(ops[0], REAL_OR_POSITIVE_INFINITY_TYPE),
          context.engine._typeResolver
        ),

      evaluate: guardDigitsPoleN((ops, options) => {
        const { numericApproximation, engine } = options;
        const x = ops[0];
        // At the poles of Γ (the non-positive integers) |Γ| → ∞, so
        // ln Γ → +∞ (as in Mathematica's LogGamma and SymPy's loggamma).
        // This is exact, so return it regardless of numericApproximation.
        if (isNumber(x) && !x.isComplex && x.isInteger && x.isNonPositive)
          return engine.PositiveInfinity;
        // ln Γ(x) → +∞ as x → +∞ (ln Γ(10¹²) ≈ 2.66·10¹³), and it has no
        // limit as x → −∞, nor at the unsigned `~∞` — same reasons as Γ
        // itself.
        const infinite = infiniteGammaFamilyValue(x, engine);
        if (infinite !== undefined) return infinite;
        // ln Γ(n) = ln (n − 1)! and ln Γ(1/2 + n) at an exact argument.
        if (!numericApproximation) {
          const exact = logGammaAtExactArgument(engine, x, 'principal');
          if (exact !== undefined) return exact;
        }
        // At a real x < 0, ln|Γ| cancels near its zeros (x ≈ −2.457): the
        // kernel reads x again at the precision of its retry, and the call
        // stays unevaluated when the digits are not reached. This is before
        // `apply`, which would answer a declined real value with the complex
        // kernel.
        if (
          shouldNumericize(numericApproximation, x) &&
          bignumPreferred(engine) &&
          isNumber(x) &&
          !x.isComplex &&
          Number.isFinite(x.re) &&
          x.re < 0
        ) {
          const b = x.bignumRe ?? engine.bignum(x.re);
          if (!b.isInteger()) {
            const v = bigLnAbsGammaNegative(
              engine,
              b,
              engine.precision,
              exactOperandReader(options, ops, 0)
            );
            return v === undefined
              ? undefined
              : engine.number(engine._numericValue(v));
          }
        }
        return shouldNumericize(numericApproximation, x)
          ? apply(
              x,
              (x) => lnAbsGamma(x),
              (x) => bigGammaln(engine, x, engine.precision),
              (x) => logGammaPrincipal(x)
            )
          : undefined;
      }),
    },

    // Digamma function ψ(x) = d/dx ln(Γ(x)) = Γ'(x)/Γ(x)
    // Also known as the psi function
    Digamma: {
      description:
        'Digamma function, the logarithmic derivative of the gamma function',
      wikidata: 'Q905326',
      complexity: 8200,
      // Carrier, NaN policy, result and seam as for `Gamma` (see there).
      // The values at the exceptional points — `ψ(+∞) = +∞`, `NaN` at `−∞`
      // and `~oo`, `~oo` at the poles — are
      // `polygammaValueAtExceptionalPoint`'s, answered on both routes. A
      // non-real finite argument uses the complex kernel of `PolyGamma`
      // (`polygammaComplex` of order 0).
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        {
          description: 'The point; 0 and the negative integers are poles.',
          sample: '1',
        },
      ],
      examples: ['[Digamma(1), N(Digamma(1))]'],
      nanBehavior: 'propagate',
      type: (ops, context) =>
        BoxedType.forResult(
          gammaPoleTypeOnTypes(ops[0]),
          context.engine._typeResolver
        ),
      evaluate: guardDigitsPoleN((ops, options) => {
        const [x] = ops;
        const { numericApproximation, engine } = options;
        const special = polygammaValueAtExceptionalPoint(0, x, engine);
        if (special !== undefined) return special;
        if (!numericApproximation) {
          const exact = digammaAtExactRational(engine, x);
          if (exact !== undefined) return exact;
        }
        if (!shouldNumericize(numericApproximation, x)) return undefined;
        const bigReal = bignumPreferred(engine) && isNumber(x) && !x.isComplex;
        const result = apply(
          x,
          digamma,
          (x) =>
            bigDigamma(
              engine,
              x,
              engine.precision,
              exactOperandReader(options, ops, 0)
            ),
          bigReal ? undefined : (x) => polygammaComplex(0, x)
        );
        // An unresolved cancellation stays symbolic, as does a decline
        // from the complex kernel.
        if (
          result?.isNaN === true &&
          isNumber(x) &&
          (bigReal || x.isComplex) &&
          !x.isNaN
        )
          return undefined;
        return result;
      }),
    },

    // Trigamma function ψ₁(x) = d/dx ψ(x) = d²/dx² ln(Γ(x))
    // The derivative of the digamma function
    Trigamma: {
      description: 'Trigamma function, the derivative of the digamma function',
      wikidata: 'Q1244426',
      complexity: 8400,
      // As `Digamma` above: the exceptional points are
      // `polygammaValueAtExceptionalPoint`'s (`ψ₁(+∞) = 0`).
      signature: '(broadcastable<complex | infinity>) -> number',
      examples: ['N(Trigamma(1))'],
      parameters: [
        {
          description:
            'The argument; the function has poles at 0 and at the negative integers.',
          sample: '1',
        },
      ],
      nanBehavior: 'propagate',
      type: (ops, context) =>
        BoxedType.forResult(
          gammaPoleTypeOnTypes(ops[0]),
          context.engine._typeResolver
        ),
      evaluate: guardDigitsPoleN(([x], { numericApproximation, engine }) => {
        const special = polygammaValueAtExceptionalPoint(1, x, engine);
        if (special !== undefined) return special;
        if (!numericApproximation) {
          const exact = polygammaAtExactArgument(engine, 1, x);
          if (exact !== undefined) return exact;
        }
        if (!shouldNumericize(numericApproximation, x)) return undefined;
        const result = apply(
          x,
          trigamma,
          (x) => bigTrigamma(engine, x, engine.precision),
          (x) => polygammaComplex(1, x)
        );
        // As for `PolyGamma` below: a NaN from the complex kernel is a
        // decline, and the application stays symbolic.
        if (result?.isNaN === true && isNumber(x) && x.isComplex && !x.isNaN)
          return undefined;
        return result;
      }),
    },

    // PolyGamma function ψₙ(x) = dⁿ/dxⁿ ψ(x)
    // The n-th derivative of the digamma function
    // PolyGamma(0, x) = Digamma(x), PolyGamma(1, x) = Trigamma(x)
    PolyGamma: {
      description:
        'The n-th derivative of the digamma function for n ≥ 0. ' +
        'Order −1 gives LogGamma. Orders −2 through −5 integrate LogGamma ' +
        'repeatedly from zero on the positive real axis.',
      wikidata: 'Q857956',
      complexity: 8500,
      // The order stays `integer` (the kernels are defined for integer
      // orders only); the argument slot is the Γ-family carrier, as for
      // `Digamma` above. The exceptional points of the argument are
      // `polygammaValueAtExceptionalPoint`'s and need a KNOWN non-negative
      // order (`+∞` for order 0 at `+∞`, else 0; `~oo` at the poles); a
      // symbolic or negative order leaves them symbolic. A non-real finite
      // argument uses `polygammaComplex` (cortex-js/compute-engine#340),
      // shared with `Digamma` and `Trigamma`: ψ⁽ᵐ⁾(z) = (−1)^(m+1)·m!·ζ(m+1, z)
      // for m >= 1 (DLMF 5.15.2), an asymptotic series for m = 0, and the
      // reflection formula left of the imaginary axis.
      signature:
        '(order: broadcastable<integer>, broadcastable<complex | infinity>) -> number',
      // The one-operand form is the digamma, `PolyGamma(0, z)`. Any other call
      // is boxed as written, and the boxing seam checks it against the
      // signature. The operands are counted after a `Sequence` is spliced:
      // `PolyGamma(Sequence(1, x))` is `PolyGamma(1, x)`.
      canonical: (ops, { engine }) => {
        const args = flatten(ops);
        return engine._fn(
          'PolyGamma',
          args.length === 1 ? [engine.Zero, args[0]] : args
        );
      },
      examples: ['N(PolyGamma(2, 1))', 'N(PolyGamma(1))'],
      parameters: [
        {
          description:
            'The order m of the derivative, 0 for the digamma function; a call with one argument is the digamma of that argument.',
          sample: '1',
        },
        {
          description:
            'The argument; the function has poles at 0 and at the negative integers.',
          sample: '2',
        },
      ],
      nanBehavior: 'propagate',
      // ψⁿ(x) has poles (value `~oo`) at the non-positive integers. A
      // provably-NaN operand declines (`specialFunctionType` records what
      // that buys: the derived claim stays `number` for a `number`-result
      // head).
      type: ([n, x], context) => {
        if (
          (n !== undefined && factsOf(n.type).nan) ||
          (x !== undefined && factsOf(x.type).nan)
        )
          return undefined;
        if (
          x !== undefined &&
          factsOf(x.type).integer &&
          nonPositiveSign(operandSgnOnTypes(x)) === true
        )
          return BoxedType.forResult('number', context.engine._typeResolver);
        const t = numericTypeHandlerOnTypes([n, x]);
        if (x === undefined)
          return BoxedType.forResult(t, context.engine._typeResolver);
        // The order -1 is `LogGamma` (see `evaluate`), which is complex at
        // a negative argument (`PolyGamma(-1, -1/2)` has the imaginary part
        // `-π`): an order that can be negative with an argument that is not
        // provably positive claims `number`.
        if (
          t === 'real' &&
          (n === undefined || nonNegativeSign(operandSgnOnTypes(n)) !== true) &&
          positiveSign(operandSgnOnTypes(x)) !== true
        )
          return BoxedType.forResult('number', context.engine._typeResolver);
        // Otherwise a real argument that can land on a pole adds the `~oo`
        // arm (`realOrPole`).
        return BoxedType.forResult(
          realOrPoleOnTypes(t, x, 0, REAL_OR_COMPLEX_INFINITY_TYPE),
          context.engine._typeResolver
        );
      },
      evaluate: guardDigitsPoleN((ops, options) => {
        const [n, x] = ops;
        const { numericApproximation, engine } = options;
        const order = asSmallInteger(n);
        const special = polygammaValueAtExceptionalPoint(order, x, engine);
        if (special !== undefined) return special;
        // ψ⁽⁻¹⁾(z) = ln Γ(z), Wolfram's and mpmath's convention for the
        // antiderivative of the digamma: the continuation `LogGamma`
        // computes, not the principal `GammaLn`.
        if (order === -1) {
          const logGamma = engine.function('LogGamma', [x]);
          return numericApproximation ? logGamma.N() : logGamma.evaluate();
        }
        // The repeated primitives of LogGamma start at zero. Keep exact
        // calls symbolic and decline arguments outside the real kernel.
        if (order !== null && order < 0) {
          if (
            order < -5 ||
            !shouldNumericize(numericApproximation, n, x) ||
            !isNumber(x) ||
            x.im !== 0
          )
            return undefined;
          const value = apply2(
            n,
            x,
            negativePolygamma,
            // A large exact integer can have decimal storage even at
            // machine precision. Use quadrature beyond the shift limit.
            (_, t, prec) =>
              !bignumPreferred(engine) && t.gt(1024)
                ? negativePolygamma(order, t.toNumber())
                : bigNegativePolygamma(engine, order, t, prec)
          );
          return value?.isFinite === true ? value : undefined;
        }
        if (!numericApproximation && order !== null) {
          const exact =
            order === 0
              ? digammaAtExactRational(engine, x)
              : polygammaAtExactArgument(engine, order, x);
          if (exact !== undefined) return exact;
        }
        if (!shouldNumericize(numericApproximation, n, x)) return undefined;
        const result = apply2(
          n,
          x,
          (n, x) => polygamma(n, x),
          (n, x, prec) =>
            n.isZero()
              ? bigDigamma(engine, x, prec, exactOperandReader(options, ops, 1))
              : bigPolygamma(engine, n, x, prec),
          (n, x) => polygammaComplex(n.re, x)
        );
        // The kernels answer NaN where they cannot give an accurate value:
        // the order is above `POLYGAMMA_MAX_ORDER` (all three kernels), the
        // value overflows or underflows a double (the machine and complex
        // kernels), or cancellation leaves no accurate digits (the complex
        // kernel). The argument is then a finite ordinary point (the
        // exceptional points and a negative order returned above), so stay
        // symbolic rather than report `NaN`. A NaN operand has no small
        // integer order or is itself NaN, and still propagates.
        if (result?.isNaN === true && order !== null && isNumber(x) && !x.isNaN)
          return undefined;
        return result;
      }),
    },

    // Riemann zeta function ζ(s) = Σ_{n=1}^∞ 1/n^s, and its two-argument
    // form, Wolfram's generalized `Zeta[s,a]`: for a real a, Σ_{n=0}^∞
    // |n+a|^{-s} (the term with n+a = 0 omitted), which equals `HurwitzZeta`
    // for a > 0 while for a ≤ 0 the terms are real and `HurwitzZeta` sums
    // the complex (n+a)^{-s}; for a complex a, the Hurwitz sum itself.
    // Converges for Re(s) > 1, analytically continued elsewhere
    Zeta: {
      description:
        "Riemann zeta function; with two arguments, Wolfram's generalized zeta: for a real a, ζ(s,a) = Σ_{n=0}^∞ |n+a|^{-s} (a term with n+a = 0 omitted, except at s = 0, where ζ(0,a) = 1/2 - a), which is HurwitzZeta(s,a) for a > 0; for a complex a, the Hurwitz sum.",
      wikidata: 'Q187235',
      complexity: 8500,
      // The carrier is every number except NaN: ζ has a value at every
      // finite complex point (the pole `~oo` at 1 — `ζ(1 ± 10⁻⁹) = ±10⁹`,
      // so the pole has no sign), and the infinite points are in the
      // carrier: `ζ(+∞) = 1` (ζ(100) = 1 to 30 digits), and
      // `NaN` at `−∞` (the trivial zeros at the even negative
      // integers alternate with values like ζ(−10⁶ − ½) = −10^4767531: no
      // limit) and at `~oo`. `NaN` propagates (explicit: the carrier is
      // not a subtype of `complex`). No `canonical` handler, so a proven
      // off-carrier operand is rejected at boxing. The two-argument form
      // keeps the generic `specialFunctionType` claim below rather than the
      // single-argument pole refinement.
      signature:
        '(s: broadcastable<complex | infinity>, a: broadcastable<complex | infinity>?) -> number',
      examples: ['[Zeta(2), Zeta(-1), N(Zeta(3))]'],
      parameters: {
        s: {
          description: 'The argument; the function has a pole at 1.',
          sample: '2',
        },
        a: {
          description:
            'The shift of the generalized zeta; by default 1, the Riemann zeta.',
          sample: '2',
        },
      },
      nanBehavior: 'propagate',
      // ζ(1) is the pole; its value `~oo` is neither finite nor a member of
      // the signed pair `+oo | -oo`, so only `number` admits it. The
      // pole test is the literal-value channel: `isSame` is strictly
      // syntactic, so only a literal 1 ever answered `true` here, and
      // `operandLiteralValue` selects exactly that population. A
      // provably-NaN operand declines (`specialFunctionType` records what
      // that buys: the derived claim stays `number` for a `number`-result
      // head).
      type: (ops, context) => {
        // Two operands: real at real operands in Wolfram's convention (the
        // terms off the positive axis are |k + a|^(−s)), except at the pole
        // s = 1, detected on the same literal-value channel as below.
        if (ops.length === 2) {
          const t = specialFunctionType(ops);
          const pole =
            ops[0] !== undefined && operandLiteralValueOnTypes(ops[0]) === 1;
          return BoxedType.forResult(
            pole && t !== undefined ? 'number' : t,
            context.engine._typeResolver
          );
        }
        const x = ops[0];
        if (x !== undefined && factsOf(x.type).nan) return undefined;
        return BoxedType.forResult(
          x !== undefined && operandLiteralValueOnTypes(x) === 1
            ? 'number'
            : numericTypeHandlerOnTypes([x]),
          context.engine._typeResolver
        );
      },
      evaluate: guardDigitsSizeN((ops, { numericApproximation, engine }) => {
        // Hurwitz zeta ζ(s,a) — Wolfram's `Zeta[s,a]`, the same function
        // `HurwitzZeta` below declares under its own name.
        if (ops.length === 2)
          return evaluateGeneralizedZeta(
            engine,
            ops[0],
            ops[1],
            numericApproximation
          );

        const x = ops[0];
        // The pole and the infinite points are exact, so they are answered
        // on both routes, before the kernel is consulted.
        if (isNumber(x)) {
          const point = infinitePoint(x);
          if (point === '+oo') return engine.One;
          // No limit at `−∞` or `~oo`: the indeterminate form.
          if (point !== undefined) return engine.NaN;
          if (!x.isComplex && x.isSame(1)) return engine.ComplexInfinity;
        }
        if (shouldNumericize(numericApproximation, x)) {
          // A complex s takes the Hurwitz kernel at a = 1, which estimates
          // its own rounding error, runs in double-double when that error
          // is large and declines when it still is (ζ(1/2 + 10⁶i) is 1.6e-9
          // off from the Euler-Maclaurin sum alone, which `zetaComplex` is).
          if (isFiniteNumberLiteral(x) && x.isComplex) {
            const z = hurwitzZetaComplexWithError(
              new Complex(x.re, x.im),
              new Complex(1, 0)
            );
            return z === undefined || z.value.isNaN()
              ? undefined
              : boxComplexResult(engine, z.value, false);
          }
          const complexArg = isNumber(x) && x.isComplex;
          const value = apply(
            x,
            zeta,
            (x) => bigZeta(engine, x, engine.precision),
            // No cascade from a NaN real value (past the exponent range) to
            // the double kernel, which would answer `~oo`.
            complexArg || !bignumPreferred(engine) ? zetaComplex : undefined
          );
          // A finite s with no value at the working precision: ζ(s) is past
          // the exponent range of a big decimal, so stay unevaluated.
          return bignumPreferred(engine) &&
            !complexArg &&
            value !== undefined &&
            isNumber(value) &&
            value.isNaN
            ? undefined
            : value;
        }

        // Exact values at integer literals (via exact Bernoulli rationals):
        // - ζ(2k) = (−1)^{k+1}·B₂ₖ·(2π)^{2k}/(2·(2k)!) → rational · π^{2k}
        //   (ζ(2) = π²/6, ζ(4) = π⁴/90, ζ(6) = π⁶/945, …)
        // - ζ(0) = −1/2; ζ(1) is a pole → ComplexInfinity
        // - ζ(−n) = −Bₙ₊₁/(n+1): ζ(−1) = −1/12, ζ(−3) = 1/120, and
        //   ζ(−2k) = 0 (the trivial zeros)
        // - ζ(3), ζ(5), … have no known closed form: stay symbolic
        // Capped at |s| ≤ 100 to avoid huge factorials; beyond, stay
        // symbolic (the numeric path is unaffected).
        const n = asSmallInteger(x);
        if (n === null || !Number.isInteger(n) || Math.abs(n) > 100)
          return undefined;
        if (n === 1) return engine.ComplexInfinity;
        if (n === 0) return engine.number([-1, 2]);
        if (n < 0) {
          if (n % 2 === 0) return engine.Zero;
          return engine.number(zetaNegativeInteger(-n));
        }
        if (n % 2 === 0)
          return engine
            .number(zetaEvenCoefficient(n / 2))
            .mul(engine.Pi.pow(n));
        return undefined;
      }),
    },

    // Hurwitz zeta function ζ(s,a) = Σ_{n=0}^∞ (n+a)^{-s}, under Wolfram's
    // own name for it. An alias for the two-argument form of `Zeta` above —
    // both declarations share the same evaluation and closed forms; keeping
    // them as separate library entries (rather than a `Zeta` alias) matches
    // how the fungrim simplification rules already reference `HurwitzZeta`
    // as its own head.
    HurwitzZeta: {
      description: 'Hurwitz zeta function ζ(s,a) = Σ_{n=0}^∞ (n+a)^{-s}',
      wikidata: 'Q1638777',
      complexity: 8500,
      // The optional third operand is an nth-derivative order (fungrim's
      // `HurwitzZeta(s, a, n)`, the ∂ⁿ/∂aⁿ ζ(s,a) identity rules) — no
      // evaluate handler here implements it, so a 3-operand call stays
      // symbolic, but the signature still admits it: those rules box
      // against this same head and must not fail to box.
      signature:
        '(broadcastable<complex | infinity>, broadcastable<complex | infinity>, integer?) -> number',
      parameters: [
        { description: 'The exponent s; s = 1 is a pole.', sample: '2' },
        {
          description:
            'The shift a; 0 or a negative integer is a pole when the real part of s is positive.',
          sample: '2',
        },
        {
          description:
            'The order n of the derivative with respect to a; a call with it stays unevaluated.',
          sample: '1',
        },
      ],
      examples: ['HurwitzZeta(2, 2)'],
      nanBehavior: 'propagate',
      // Real operands give a real value only on the real branch: a proven
      // positive a (no (k + a) ≤ 0 term) and s not the pole 1 (the
      // literal-value channel, as for `Zeta`). Elsewhere the value can be
      // complex (HurwitzZeta(0.5, −0.5) = −0.605 − 1.414i) or the pole `~oo`
      // (a non-positive integer a with Re(s) > 0), so the claim is `number`.
      type: (ops, context) => {
        const t = specialFunctionType(ops);
        const [s, a] = ops;
        const realBranch =
          a !== undefined &&
          operandSgnOnTypes(a) === 'positive' &&
          !(s !== undefined && operandLiteralValueOnTypes(s) === 1);
        return BoxedType.forResult(
          t !== undefined && !realBranch ? 'number' : t,
          context.engine._typeResolver
        );
      },
      // A float operand gives a float result, also for the exact special
      // values (`HurwitzZeta(0.0, 2)` is the float `-1.5`, not `-3/2`).
      evaluate: floatResultIfFloatOperand(
        guardDigitsSizePoleN((ops, { numericApproximation, engine }) => {
          if (ops.length !== 2) return undefined;
          return evaluateHurwitzZeta(
            engine,
            ops[0],
            ops[1],
            numericApproximation
          );
        })
      ),
    },

    // Harmonic number H_n = Σ_{k=1}^n 1/k and H_n^(r) = Σ_{k=1}^n 1/k^r,
    // Wolfram's `HarmonicNumber`; see `evaluateHarmonicNumber`.
    HarmonicNumber: {
      description:
        'Harmonic number H_n = Σ_{k=1}^n 1/k, exact at a non-negative integer and continued by ψ(n+1) + γ; with a second argument r, the generalized H_n^(r) = Σ_{k=1}^n 1/k^r = ζ(r) − ζ(r, n+1).',
      complexity: 8500,
      // The carrier of `Digamma` and `HurwitzZeta`; the poles at the negative
      // integers are `~oo`, so the result claims `number`.
      signature:
        '(broadcastable<complex | infinity>, broadcastable<complex | infinity>?) -> number',
      parameters: [
        {
          description: 'The index n; a negative integer is a pole.',
          sample: '10',
        },
        {
          description:
            'The order r of the generalized harmonic number, 1 by default.',
          sample: '2',
        },
      ],
      examples: [
        '[HarmonicNumber(10), HarmonicNumber(10, 2), N(HarmonicNumber(1/2))]',
      ],
      nanBehavior: 'propagate',
      // A float operand gives a float result, also for the exact sum
      // (`HarmonicNumber(3.0)` is the float `1.8333…`, not `11/6`).
      evaluate: floatResultIfFloatOperand(
        guardDigitsN((ops, { numericApproximation, engine }) =>
          evaluateHarmonicNumber(engine, ops, numericApproximation)
        )
      ),
    },

    // Dirichlet eta η(s) = Σ_{n≥1} (−1)^(n−1) n^(−s), entire. Wolfram's
    // `DirichletEta`.
    DirichletEta: {
      description:
        'Dirichlet eta function η(s) = Σ_{n≥1} (−1)^(n−1)/n^s = (1 − 2^(1−s)) ζ(s), entire; η(1) = ln 2, η(+∞) = 1.',
      complexity: 8500,
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        { description: 'The point s; the function is entire.', sample: '2' },
      ],
      examples: ['[DirichletEta(2), DirichletEta(1), N(DirichletEta(1/2))]'],
      nanBehavior: 'propagate',
      evaluate: guardDigitsSizeN((ops, { numericApproximation, engine }) =>
        ops.length === 1
          ? evaluateDirichletEta(engine, ops[0], numericApproximation)
          : undefined
      ),
    },

    // Dirichlet beta β(s) = Σ_{n≥0} (−1)^n (2n+1)^(−s), entire. Wolfram's
    // `DirichletBeta` (mpmath `dirichlet(s, [0, 1, 0, -1])`).
    DirichletBeta: {
      description:
        'Dirichlet beta function β(s) = Σ_{n≥0} (−1)^n/(2n+1)^s = 4^(−s) (ζ(s, 1/4) − ζ(s, 3/4)), entire; β(1) = π/4, β(2) = G, β(+∞) = 1.',
      complexity: 8500,
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        { description: 'The point s; the function is entire.', sample: '2' },
      ],
      examples: ['[DirichletBeta(1), DirichletBeta(3), N(DirichletBeta(1/2))]'],
      nanBehavior: 'propagate',
      evaluate: guardDigitsN((ops, { numericApproximation, engine }) =>
        ops.length === 1
          ? evaluateDirichletBeta(engine, ops[0], numericApproximation)
          : undefined
      ),
    },

    // Lerch transcendent Φ(z,s,a) = Σ_{k=0}^∞ zᵏ(k+a)^{-s} (Wolfram's
    // `LerchPhi[z,s,a]`), generalizing the Hurwitz zeta above (z = 1,
    // folded into `HurwitzZeta`) and the polylogarithm (a = 1, not wired
    // up here — a separate widening of `PolyLog`).
    LerchPhi: {
      description: 'Lerch transcendent Φ(z,s,a) = Σ_{k=0}^∞ zᵏ(k+a)^{-s}',
      complexity: 8600,
      // Every operand is a finite complex number: no infinite-point limit
      // is implemented here (unlike `Zeta`/`HurwitzZeta` above), so the
      // signature does not admit an infinite operand, and
      // `LerchPhi(0.5, +oo, 2)` is an `incompatible-type` error.
      signature:
        '(z: broadcastable<complex>, s: broadcastable<complex>, a: broadcastable<complex>) -> number',
      examples: ['LerchPhi(1, 2, 1)', 'N(LerchPhi(1/2, 1, 1))'],
      parameters: {
        z: {
          description: 'The base of the powers zᵏ in the numerators.',
          sample: '1/2',
        },
        s: {
          description: 'The exponent of the denominators (k + a)^s.',
          sample: '2',
        },
        a: {
          description: 'The shift of the denominators (k + a)^s.',
          sample: '1',
        },
      },
      nanBehavior: 'propagate',
      // Real only on the branch-cut-free, real-operand side: a > 0 keeps
      // every term's base (k+a) positive, so its (−s) power is real for a
      // real s, and a real z < 1 keeps z off the [1, ∞) branch cut, where
      // the value is complex (LerchPhi(3, 2, 1) ≈ 0.773 − 1.150i) or the
      // pole at z = 1 (LerchPhi(1, 1, 1)). z must be proven below 1: a
      // literal, or a type bounded below 1. Elsewhere (a ≤ 0, z not proven
      // below 1, or any non-real operand) the value can be complex, or the
      // pole `~oo` (a non-positive integer a with Re(s) > 0), so the claim
      // stays `number` there — matching `evaluateLerchPhi`'s `real`
      // predicate, less precisely since the s-integer case isn't visible
      // to the type layer.
      type: (ops, context) => {
        const t = specialFunctionType(ops);
        const [z, , a] = ops;
        const realBranch =
          z !== undefined &&
          provablyLessOnTypes(z, 1) &&
          a !== undefined &&
          operandSgnOnTypes(a) === 'positive';
        return BoxedType.forResult(
          t !== undefined && !realBranch ? 'number' : t,
          context.engine._typeResolver
        );
      },
      // A float operand gives a float result, also for the exact special
      // values (`LerchPhi(0.0, 1, 1)` is the float `1`).
      evaluate: floatResultIfFloatOperand(
        guardDigitsN((ops, { numericApproximation, engine, expression }) => {
          if (ops.length !== 3) return undefined;
          return evaluateLerchPhi(
            engine,
            ops[0],
            ops[1],
            ops[2],
            numericApproximation,
            expression
          );
        })
      ),
    },

    // Beta function B(a,b) = Γ(a)Γ(b)/Γ(a+b) = ∫₀¹ t^(a-1)(1-t)^(b-1) dt
    Beta: {
      description: 'Euler beta function',
      wikidata: 'Q468881',
      complexity: 8200,
      // Both slots take the Γ-family carrier (`Gamma` says why): every
      // finite complex point has a value (a Γ-pole, `~oo`, where an operand
      // is a non-positive integer and nothing cancels it), and the infinite
      // points are `betaValueAtInfinity`'s. `NaN` propagates (explicit: the
      // carrier is not a subtype of `complex`). No `canonical` handler, so
      // a proven off-carrier operand is rejected at boxing. A non-real
      // finite operand stays symbolic under `evaluate()` and has the value
      // Γ(a)Γ(b)/Γ(a + b) under `.N()` (`betaComplex`).
      // The three- and four-operand forms are the incomplete beta function
      // `B_z(a, b)` and the generalized one `B_z1(a, b) − B_z0(a, b)`
      // (`evaluateIncompleteBeta`).
      signature:
        '(broadcastable<complex | infinity>, broadcastable<complex | infinity>, broadcastable<complex | infinity>?, broadcastable<complex | infinity>?) -> number',
      parameters: [
        {
          description:
            'With two arguments, the parameter a; with three, the upper limit z of the incomplete beta function B_z(a, b); with four, the lower limit z0.',
          sample: '2',
        },
        {
          description:
            'With two arguments, the parameter b; with three, the parameter a; with four, the upper limit z1 of B_z1(a, b) − B_z0(a, b).',
          sample: '3',
        },
        {
          description:
            'With three arguments, the parameter b; with four, the parameter a.',
          sample: '2',
        },
        { description: 'With four arguments, the parameter b.', sample: '3' },
      ],
      examples: [
        '[Beta(2, 3), N(Beta(1/2, 1/2))]',
        'Beta(1/2, 2, 3)',
        'Beta(1/4, 1/2, 2, 3)',
      ],
      nanBehavior: 'propagate',
      // B(a, b) has Γ-poles (value `~oo`) where a or b is a non-positive
      // integer (unless cancelled). Such an argument may be a pole → claim the
      // top type `number` per the non-finite typing convention, rather than
      // `real`. (`B(−2, 2) = 1/2` is finite but `number` still admits it.)
      type: (ops, context) => {
        if (ops.length > 2)
          return BoxedType.forResult(
            specialFunctionType(ops),
            context.engine._typeResolver
          );
        const nonposInt = (x: OperandDescriptor | undefined) =>
          x !== undefined &&
          factsOf(x.type).integer &&
          nonPositiveSign(operandSgnOnTypes(x)) === true;
        if (nonposInt(ops[0]) || nonposInt(ops[1]))
          return BoxedType.forResult('number', context.engine._typeResolver);
        return BoxedType.forResult(
          numericTypeHandlerOnTypes(ops),
          context.engine._typeResolver
        );
      },
      evaluate: guardDigitsBetaN((ops, options) => {
        if (ops.length > 2) return evaluateIncompleteBeta(options, ops);
        const [a, b] = ops;
        const { numericApproximation, engine } = options;
        // The infinite points are exact, so they are answered on both
        // routes (the exact rational form below already answered 0 for a
        // SIGNED infinity against a positive-integer partner; `~oo` and the
        // other combinations fell through to the kernel).
        const infinite = betaValueAtInfinity(a, b, engine);
        if (infinite !== undefined) return infinite;
        // Exact reductions and Γ-pole handling for real (im === 0) arguments.
        // The naive B(a,b) = Γ(a)Γ(b)/Γ(a+b) formula turns the Γ-pole at a
        // non-positive integer into silent overflow garbage (e.g. B(−1, 2)
        // → −2.97e49); the exact rational form below is correct on both the
        // finite (`B(−2, 2) = 1/2`) and the pole (`B(−1, 2) = ~oo`) branches.
        if (isNumber(a) && isNumber(b) && !a.isComplex && !b.isComplex) {
          const ai = a.isInteger ? asSmallInteger(a) : null;
          const bi = b.isInteger ? asSmallInteger(b) : null;
          // B(a, m) = (m−1)! / (a(a+1)…(a+m−1)) — an exact rational function of
          // a valid at every a (with a pole where the denominator vanishes).
          let reduced: Expression | undefined;
          if (bi !== null && bi > 0)
            reduced = betaPositiveIntegerArg(engine, a, bi);
          else if (ai !== null && ai > 0)
            reduced = betaPositiveIntegerArg(engine, b, ai);
          // A float argument gives a float: `B(1.0, 1)` is the float `1`.
          if (reduced !== undefined)
            return floatIfFloatOperand(
              [a, b],
              numericApproximation ? reduced.N() : reduced
            );
          // Two rationals that are not integers with a sum that is a
          // non-positive integer: Γ(a + b) is a pole and Γ(a), Γ(b) are
          // finite, so B(a, b) = 0, as B(−1/2, −1/2). Under `.N()` the
          // operands are already rounded and their sum is not an integer
          // (B(1/3, −4/3)), so the test reads the operands as written. A
          // name that holds a rational is not read: `.N()` of B(1/3, x)
          // with x = −4/3 is the kernel's value at the rounded operands.
          const [xa, xb] =
            numericApproximation &&
            options.expression !== undefined &&
            isFunction(options.expression) &&
            options.expression.nops === 2
              ? options.expression.ops
              : [a, b];
          if (xa.isInteger === false && xb.isInteger === false) {
            const ra = asRational(xa);
            const rb = asRational(xb);
            if (ra !== undefined && rb !== undefined) {
              const num =
                BigInt(ra[0]) * BigInt(rb[1]) + BigInt(rb[0]) * BigInt(ra[1]);
              const den = BigInt(ra[1]) * BigInt(rb[1]);
              if (num <= 0n && num % den === 0n)
                return numericApproximation ? engine.Zero.N() : engine.Zero;
            }
          }
          // Two positive half-integers: B(a, b) = Γ(a)Γ(b)/Γ(a + b) is a
          // rational multiple of π, as B(1/2, 1/2) = π (DLMF 5.12.1).
          if (!numericApproximation) {
            const half = betaAtHalfIntegers(engine, a, b);
            if (half !== undefined) return half;
          }
          // Remaining pole cases: a or b a non-positive integer with no
          // positive-integer partner to cancel it → Γ-pole (B is infinite).
          if ((ai !== null && ai <= 0) || (bi !== null && bi <= 0))
            return engine.ComplexInfinity;
        }
        // A non-positive integer a (or b) against a complex partner: Γ(a) is
        // a pole and Γ(a + b) is finite, so B(a, b) is the pole `~oo`.
        if (
          isNumber(a) &&
          isNumber(b) &&
          (a.isComplex || b.isComplex) &&
          [a, b].some((x) => !x.isComplex && x.isInteger === true && x.re <= 0)
        )
          return engine.ComplexInfinity;
        if (!shouldNumericize(numericApproximation, a, b)) return undefined;
        const value = apply2(
          a,
          b,
          beta,
          (a, b, prec) => bigBeta(engine, a, b, prec),
          (a, b) =>
            betaComplex(a, typeof b === 'number' ? engine.complex(b, 0) : b)
        );
        // Finite real operands with no value at the working precision: B is
        // past the exponent range of a big decimal, so stay unevaluated.
        return bignumPreferred(engine) &&
          isNumber(a) &&
          isNumber(b) &&
          !a.isComplex &&
          !b.isComplex &&
          value !== undefined &&
          isNumber(value) &&
          value.isNaN
          ? undefined
          : value;
      }),
    },

    // Lambert W function: W(x)·e^(W(x)) = x
    // Also known as the product logarithm or omega function
    LambertW: {
      description: 'Lambert W function (product logarithm)',
      keywords: ['product log', 'omega function'],
      wikidata: 'Q429331',
      complexity: 8300,
      // Optional second argument: the integer branch index k, default 0.
      // The branch comes AFTER the argument, as in mpmath, SciPy, SymPy,
      // Julia and Fungrim. Mathematica (`ProductLog[k, z]`; `LambertW[k, z]`
      // in Wolfram|Alpha), Maple, Sage and MATLAB put the branch FIRST, so
      // input copied from those systems has the two swapped. The `integer`
      // type of the branch slot finds a swap whose new branch is not an
      // integer: `LambertW(-1, -0.1)` is a boxing error
      // (`incompatible-type`), not an inert expression. A swap
      // of two integers cannot be found: `LambertW(1, 2)` is W₂(1), a valid
      // value. The parameters have names, so a call can name the branch to
      // make the order clear: `lambertW(-0.1, branch: -1)` in Epsil, or
      // `["LambertW", -0.1, ["NamedArgument", "'branch'", -1]]` in MathJSON.
      //
      // The argument slot is the carrier `complex | infinity`: W has a
      // value at every finite complex point, and the infinite points are
      // decided here (ruling recorded in
      // `docs/plans/2026-08-30-error-model-implementation.md`, Phase F
      // batch 8; each limit verified numerically):
      // `W₀(+∞) = +∞` (W₀(10⁶) = 11.4, growing like ln x); `W₀(−∞) = +∞`,
      // as `Ln(−∞)` — `W₀(−x) ≈ ln x + iπ` (W₀(−10¹²) = 24.4 + 3.02i, the
      // imaginary part tending to π), an infinite real part with a finite
      // imaginary offset, and such a value is the real infinity `+∞`;
      // `W(~oo) = ~oo` by the modulus rule
      // (|W(z)| grows without bound in every direction). The `~oo` answer
      // holds for every branch (`W_k(z) ≈ ln z + 2πik` has an infinite modulus
      // in every direction on every branch). On a branch k ≠ 0 the real
      // infinities follow the `W₀(−∞)` treatment: `W_k(x) ≈ ln x + 2πik`
      // for x → +∞ and `W_k(−x) ≈ ln x + (2k + 1)πi` for x → +∞
      // (W₁(10³⁰⁰) = 684.3 + 6.27i, W₋₁(−10¹²⁶) = 285.0 − 3.13i): the
      // imaginary part stays finite, so the value is `+∞` too. `NaN`
      // propagates (explicit: the carrier is not a subtype of `complex`).
      //
      // A finite argument outside a branch's real domain (`W₀(−1)`,
      // `W₋₁(0.5)`, every real argument on a branch k ∉ {0, −1}) and a
      // complex argument use the complex kernel `lambertWComplex`, which
      // computes in doubles at every precision. Its branch cuts and its
      // values on a cut (the limit from above, as for `Ln`) are those of
      // mpmath's `lambertw(z, k)`. `W_k(0) = −∞` for k ≠ 0, as `Ln(0)`
      // (and mpmath). An argument where the iteration of the kernel does not
      // converge stays symbolic: `NaN` there would misreport a capability
      // gap as an indeterminate value.
      // No `canonical` handler, so a proven off-carrier operand is rejected
      // at boxing.
      signature:
        '(z: broadcastable<complex | infinity>, branch: integer?) -> number',
      examples: [
        '[LambertW(1), N(LambertW(1))]',
        'N(LambertW(-0.1, branch: -1))',
      ],
      parameters: {
        z: {
          description:
            'The argument; on the principal branch the value is real for z ≥ -1/e.',
          sample: '1',
        },
        branch: {
          description:
            'The branch: 0, the default, is the principal branch, and -1 the other real branch, for -1/e ≤ z < 0.',
          sample: '-1',
        },
      },
      nanBehavior: 'propagate',
      type: (ops, context) =>
        BoxedType.forResult(lambertWType(ops), context.engine._typeResolver),
      evaluate: guardDigitsN(
        (ops, { numericApproximation, engine, expression }) => {
          const x = ops[0];
          // Branch index: default 0 (principal W₀). A symbolic branch, or an
          // integer branch too large for a machine integer, keeps the
          // expression inert. The signature rejects a non-integer branch
          // literal at boxing, so it does not get here.
          let branch = 0;
          if (ops[1] !== undefined) {
            const k = asSmallInteger(ops[1]);
            if (k === null) return undefined;
            branch = k;
          }
          const point = infinitePoint(x);
          if (point !== undefined) {
            if (point === '~oo') return engine.ComplexInfinity;
            // `+∞` and `−∞` on every branch: the real part of `W_k(±x)` grows
            // like `ln x` and the imaginary part tends to a finite multiple of
            // π, and such a value is the real infinity `+∞`.
            return engine.PositiveInfinity;
          }
          // W₀(0) = 0, and W_k(0) = −∞ on a branch k ≠ 0, as `Ln(0)`.
          if (isNumber(x) && x.isSame(0))
            return branch === 0
              ? floatIfFloatOperand(ops, engine.Zero)
              : engine.NegativeInfinity;
          // The branch point: W₀(−1/e) = W₋₁(−1/e) = −1, exactly. It is read
          // on the operand BEFORE its numeric evaluation (under `.N()` the
          // handler receives a float): −1/e rounded to a double is just below
          // −1/e, outside the real domain, and the kernels would give
          // −1 ± 8.2·10⁻⁹i for it. The test is on x·e, which canonicalizes to
          // −1 for each spelling of −1/e (`-e^(-1)`, `-1/e`, `-exp(-1)`).
          const raw =
            isFunction(expression) && expression.nops >= 1 ? expression.op1 : x;
          if (
            (branch === 0 || branch === -1) &&
            !isNumber(raw) &&
            raw.mul(engine.E).isSame(-1)
          )
            return engine.NegativeOne;
          // W₀(e) = 1, since 1·e¹ = e; read on the operand before its numeric
          // evaluation too, as above, and on the evaluated operand for a
          // symbol whose value is e.
          if (branch === 0 && (raw.isSame(engine.E) || x.isSame(engine.E)))
            return engine.One;
          if (!shouldNumericize(numericApproximation, x)) return undefined;
          // The real kernels give `NaN` outside the real domain of the branch,
          // and `apply()` then uses the complex kernel.
          const result = apply(
            x,
            (v) => lambertW(v, branch),
            (v) => bigLambertW(engine, v, branch, engine.precision),
            (z) => lambertWComplex(z, branch)
          );
          // A `NaN` from the complex kernel means that its iteration did not
          // converge (the argument itself is never NaN here: the dispatch
          // gate propagated it before the handler ran) — stay symbolic rather
          // than report `NaN`.
          if (result !== undefined && result.isNaN === true) return undefined;
          return result;
        }
      ),
    },

    // Bessel function of the first kind J_n(x)
    // Solution to Bessel's differential equation that is finite at the origin
    //
    // The four Bessel heads share one signature shape. The ORDER slot is
    // finite-only (`complex`): an infinite order is a boxing error —
    // nobody means an infinite order, and the limits there depend on the
    // order in which the two slots go to infinity (ruling recorded in
    // `docs/plans/2026-08-30-error-model-implementation.md`, Phase F
    // batch 8). The ARGUMENT slot is the carrier `complex | infinity`,
    // with the values at its exceptional points in
    // `besselValueAtExceptionalPoint`, answered on both routes. The
    // kernels are integer-order kernels, real and complex (`evaluateBessel`):
    // a non-integer order stays SYMBOLIC — a capability gap, not an
    // off-carrier point. `NaN` propagates (explicit: the argument
    // carrier is not a subtype of `complex`). No
    // `canonical` handler, so the order slot is enforced at BOXING.
    BesselJ: {
      description: 'Bessel function of the first kind',
      wikidata: 'Q219637',
      complexity: 8500,
      signature:
        '(order: broadcastable<complex>, z: broadcastable<complex | infinity>) -> number',
      parameters: {
        order: { description: 'The order ν of the function.', sample: '0' },
        z: {
          description: 'The point at which the function is evaluated.',
          sample: '1',
        },
      },
      examples: ['N(BesselJ(0, 1))'],
      nanBehavior: 'propagate',
      type: (ops, context) =>
        BoxedType.forResult(
          besselResultType('J', ops),
          context.engine._typeResolver
        ),
      evaluate: ([n, x], { numericApproximation, engine }) =>
        evaluateBessel('J', n, x, engine, numericApproximation),
    },

    // Bessel function of the second kind Y_n(x)
    // Also known as Neumann function or Weber function
    BesselY: {
      description: 'Bessel function of the second kind (Neumann function)',
      wikidata: 'Q109545924',
      complexity: 8500,
      // Signature shape and seams: see `BesselJ` above.
      signature:
        '(order: broadcastable<complex>, z: broadcastable<complex | infinity>) -> number',
      parameters: {
        order: { description: 'The order ν of the function.', sample: '0' },
        z: {
          description:
            'The point at which the function is evaluated; at 0 the function is infinite, or stays unevaluated for some orders.',
          sample: '1',
        },
      },
      examples: ['N(BesselY(0, 1))'],
      nanBehavior: 'propagate',
      type: (ops, context) =>
        BoxedType.forResult(
          besselResultType('Y', ops),
          context.engine._typeResolver
        ),
      evaluate: ([n, x], { numericApproximation, engine }) =>
        evaluateBessel('Y', n, x, engine, numericApproximation),
    },

    // Modified Bessel function of the first kind I_n(x)
    BesselI: {
      description: 'Modified Bessel function of the first kind',
      wikidata: 'Q2607225',
      complexity: 8500,
      // Signature shape and seams: see `BesselJ` above.
      signature:
        '(order: broadcastable<complex>, z: broadcastable<complex | infinity>) -> number',
      parameters: {
        order: { description: 'The order ν of the function.', sample: '0' },
        z: {
          description: 'The point at which the function is evaluated.',
          sample: '1',
        },
      },
      examples: ['N(BesselI(0, 1))'],
      nanBehavior: 'propagate',
      type: (ops, context) =>
        BoxedType.forResult(
          besselResultType('I', ops),
          context.engine._typeResolver
        ),
      evaluate: ([n, x], { numericApproximation, engine }) =>
        evaluateBessel('I', n, x, engine, numericApproximation),
    },

    // Modified Bessel function of the second kind K_n(x)
    // Also known as Macdonald function
    BesselK: {
      description:
        'Modified Bessel function of the second kind (Macdonald function)',
      wikidata: 'Q109559130',
      complexity: 8500,
      // Signature shape and seams: see `BesselJ` above.
      signature:
        '(order: broadcastable<complex>, z: broadcastable<complex | infinity>) -> number',
      parameters: {
        order: { description: 'The order ν of the function.', sample: '0' },
        z: {
          description:
            'The point at which the function is evaluated; at 0 the function is infinite, or stays unevaluated for some orders.',
          sample: '1',
        },
      },
      examples: ['N(BesselK(0, 1))'],
      nanBehavior: 'propagate',
      type: (ops, context) =>
        BoxedType.forResult(
          besselResultType('K', ops),
          context.engine._typeResolver
        ),
      evaluate: ([n, x], { numericApproximation, engine }) =>
        evaluateBessel('K', n, x, engine, numericApproximation),
    },

    // Airy function of the first kind Ai(x)
    // Solution to Airy differential equation y'' - xy = 0
    AiryAi: {
      description: 'Airy function of the first kind',
      wikidata: 'Q109729241',
      complexity: 8400,
      // The four Airy heads share one signature: the carrier
      // `complex | infinity` (an entire function has a value at every
      // finite complex point, and the infinite points are decided in
      // `airyValueAtInfinity`, answered on both routes). A non-real finite
      // argument uses the complex kernels (`evaluateAiry`).
      // `NaN` propagates (explicit: the carrier is not a subtype of
      // `complex`). No `canonical` handler, so a proven off-carrier
      // operand is rejected at boxing.
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        {
          description: 'The point at which the function is evaluated.',
          sample: '1',
        },
      ],
      examples: ['N(AiryAi(1))'],
      nanBehavior: 'propagate',
      type: (ops, context) =>
        BoxedType.forResult(
          specialFunctionType(ops),
          context.engine._typeResolver
        ),
      evaluate: ([x], { numericApproximation, engine }) =>
        evaluateAiry('Ai', x, engine, numericApproximation),
    },

    // Airy function of the second kind Bi(x)
    AiryBi: {
      description: 'Airy function of the second kind',
      wikidata: 'Q109729257',
      complexity: 8400,
      // Signature and seams: see `AiryAi` above.
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        {
          description: 'The point at which the function is evaluated.',
          sample: '1',
        },
      ],
      examples: ['N(AiryBi(0))'],
      nanBehavior: 'propagate',
      type: (ops, context) =>
        BoxedType.forResult(
          specialFunctionType(ops),
          context.engine._typeResolver
        ),
      evaluate: ([x], { numericApproximation, engine }) =>
        evaluateAiry('Bi', x, engine, numericApproximation),
    },

    // Derivative of the Airy function of the first kind Ai'(x)
    AiryAiPrime: {
      description: 'Derivative of the Airy function of the first kind',
      wikidata: 'Q409415',
      complexity: 8400,
      // Signature and seams: see `AiryAi` above.
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        {
          description: 'The point at which the function is evaluated.',
          sample: '1',
        },
      ],
      examples: ['N(AiryAiPrime(0))'],
      nanBehavior: 'propagate',
      type: (ops, context) =>
        BoxedType.forResult(
          specialFunctionType(ops),
          context.engine._typeResolver
        ),
      evaluate: guardDigitsN(([x], { numericApproximation, engine }) =>
        evaluateAiry('AiPrime', x, engine, numericApproximation)
      ),
    },

    // Derivative of the Airy function of the second kind Bi'(x)
    AiryBiPrime: {
      description: 'Derivative of the Airy function of the second kind',
      wikidata: 'Q409415',
      complexity: 8400,
      // Signature and seams: see `AiryAi` above.
      signature: '(broadcastable<complex | infinity>) -> number',
      parameters: [
        {
          description: 'The point at which the function is evaluated.',
          sample: '1',
        },
      ],
      examples: ['N(AiryBiPrime(0))'],
      nanBehavior: 'propagate',
      type: (ops, context) =>
        BoxedType.forResult(
          specialFunctionType(ops),
          context.engine._typeResolver
        ),
      evaluate: guardDigitsN(([x], { numericApproximation, engine }) =>
        evaluateAiry('BiPrime', x, engine, numericApproximation)
      ),
    },

    Ln: {
      description: 'Natural Logarithm',
      examples: ['[Ln(1), Ln(2), N(Ln(2))]', 'Ln(8, 2)'],
      parameters: [
        {
          description:
            'The number whose logarithm is taken; the logarithm of 0 is -oo.',
          sample: '2',
        },
        {
          description: 'The base of the logarithm; by default e.',
          sample: '2',
        },
      ],
      wikidata: 'Q204037',
      complexity: 4000,
      // The canonical form is the one `makeNumericFunction` (`box.ts`) also
      // computes by name. See `numericCanonicalHandler`.
      canonical: numericCanonicalHandler('Ln'),

      // The carrier is every point where the logarithm has a value — all
      // of `number` except NaN: the finite complex numbers (`Ln(0) = −∞`
      // is an in-carrier pole VALUE; `Ln(−1) = iπ` is the complex
      // extension), the signed infinities (`Ln(+∞) = +∞`;
      // `Ln(−∞) = ∞ + iπ`, which is why the result carries the wide
      // `infinity` arm), and `~oo`: `Ln(~oo) = ~oo`, because the real
      // part grows without bound in every direction of approach while the
      // imaginary part stays bounded, so the modulus is infinite — the
      // point at infinity (ruled 2026-09-01, reversing the 2026-08-31
      // choice that made `~oo` an error here for uniformity with `Sin`;
      // the same modulus rule gives `Power(~oo, 1/2) = ~oo`). The values
      // at these points are the quotient rule of
      // `logarithmAtExceptionalPoint` (boxed-expression/logarithm.ts),
      // which the `Log` handler shares. `NaN` propagates (explicit: this
      // carrier is not a subtype of `complex`, so the policy derived from
      // the signature would be `reject`). The optional base slot is a
      // pass-through: `Ln(a, b)` canonicalizes to `Log(a, b)`, whose base
      // carrier applies.
      signature:
        '(broadcastable<complex | infinity>, base: broadcastable<complex | infinity>?) -> complex | infinity',
      nanBehavior: 'propagate',
      type: (ops, context) =>
        BoxedType.forResult(
          elementaryFunctionTypeOnTypes('Ln', ops),
          context.engine._typeResolver
        ),
      sgn: ([x]) => lnSign(x),
      evaluate: guardDigitsN(
        ([z], { numericApproximation, engine, expression }) => {
          // Ln(a, b) = Log(a, b), so no need to check second argument
          // Non-lazy: `z` is already evaluated by the driver.
          const nonNumeric = nonNumericOperandError(engine, [z]);
          if (nonNumeric !== undefined) return nonNumeric;
          if (!numericApproximation) return z.ln();

          // An exact argument outside the double range (`10^{400}`) has a
          // logarithm in the double range.
          {
            const big = bigRealOf(
              exactValueOutOfDoubleRange(engine, operandOf(expression, 0), z),
              engine.precision
            );
            if (big !== undefined) {
              const ln = boxBignumResult(
                engine,
                big.abs().ln(doubleDigits(engine.precision))
              );
              if (!big.isNegative()) return ln;
              return engine.number(engine.complex(ln.re, Math.PI));
            }
          }

          // The exceptional points answer the same exact values on the
          // numeric route (`Ln(+∞) = +∞`, `Ln(−∞) = +∞`, `Ln(~oo) = ~oo`).
          const special = logarithmAtExceptionalPoint(engine, z, undefined);
          if (special !== undefined) return special;

          // A negative real above machine precision: `ln(−x) = ln(x) + iπ`
          // with both parts at the working precision. The machine route below
          // (`engine.complex(x).log()`) gives a 16-digit imaginary part, and a
          // big-decimal kernel downstream then reads its rounding error as a
          // value (`Exp(Ln(−2)).N()` gave `−1.99…98 + 4.8e-16i`).
          if (
            isNumber(z) &&
            !z.isComplex &&
            z.isNegative === true &&
            bignumPreferred(engine)
          ) {
            const bigRe = z.bignumRe ?? engine.bignum(z.re);
            if (bigRe.isFinite())
              return engine.number(
                engine._numericValue(bigRe).ln(undefined, engine.precision)
              );
          }

          return apply(
            z,
            (x) =>
              x === 0
                ? -Infinity
                : x >= 0
                  ? Math.log(x)
                  : engine.complex(x).log(),
            (x) =>
              x.isZero()
                ? -Infinity
                : !x.isNegative()
                  ? x.ln(engine.precision)
                  : engine.complex(x.toNumber()).log(),
            (z) => (z.isZero() ? NaN : z.log()),
            (z) => z.ln(undefined, engine.precision)
          );
        }
      ),
    },

    Log: {
      description: 'Log(z, b = 10) = Logarithm of base b',
      wikidata: 'Q11197',
      complexity: 4100,
      // The canonical form is the one `makeNumericFunction` (`box.ts`) also
      // computes by name. See `numericCanonicalHandler`.
      canonical: numericCanonicalHandler('Log'),

      // `Log(x, b)` is DEFINED as `Ln(x) / Ln(b)` at every point (ruled
      // 2026-09-01), so both carriers are `Ln`'s — all of `number` except
      // NaN — and the values at the exceptional points are the quotient
      // rule of `logarithmAtExceptionalPoint` (boxed-expression/
      // logarithm.ts): `Log(8, 1) = ln 8 / 0 = ~oo`, `Log(8, 0) =
      // ln 8 / (−∞) = 0`, `Log(0, 1/2) = +∞`, `Log(8, ~oo) = 0`,
      // `Log(+∞, +∞) = NaN`, `Log(1, 1) = NaN`, and a negative base is a
      // finite complex quotient (`Log(8, −2) = ln 8 / (ln 2 + iπ)`). Every
      // route answers the same value; before the ruling `evaluate()`,
      // `.N()` and `simplify()` disagreed at most of these points. `NaN`
      // propagates (explicit, the carriers not being subtypes of
      // `complex`). The result stays the wide `number`: it ranges over the
      // finite complex numbers, every infinity, and NaN, and the per-call
      // sharpness lives in the type handler.
      signature:
        '(broadcastable<complex | infinity>, base: broadcastable<complex | infinity>?) -> number',
      examples: ['[Log(1000), Log(8, 2)]'],
      parameters: [
        {
          description:
            'The number whose logarithm is taken; the logarithm of 0 is -oo.',
          sample: '1000',
        },
        {
          description: 'The base of the logarithm; by default 10.',
          sample: '2',
        },
      ],
      nanBehavior: 'propagate',
      type: (ops, context) =>
        BoxedType.forResult(
          elementaryFunctionTypeOnTypes('Log', ops),
          context.engine._typeResolver
        ),

      sgn: ([x, base]) => {
        if (!base) return lnSign(x);
        if (base.isSame(1) || base.isExtendedReal == false) return 'unsigned';
        if (base.isGreater(1)) return lnSign(x);
        // The sign only flips for a base in (0, 1) — a NEGATIVE base makes
        // ln(base) complex, so the quotient is not real.
        if (base.isPositive && base.isLess(1)) return oppositeSgn(lnSign(x));
        if (base.isNegative) return 'unsigned';
        return undefined;
      },
      // @fastpath: this doesn't get called. See makeNumericFunction()
      // canonical: (ce, [x, base]) => {
      //   if (!x) return ce._fn('Log', [ce.error('missing'), base]);
      //   return x.ln(base ?? 10);
      // },
      evaluate: guardDigitsN(
        (ops, { numericApproximation, engine, expression }) => {
          // Non-lazy: operands are already evaluated by the driver.
          // Covers the whole log family: Lb/Lg/Log2/Log10 canonicalize to Log.
          const nonNumeric = nonNumericOperandError(engine, ops);
          if (nonNumeric !== undefined) return nonNumeric;
          if (!numericApproximation)
            return ops[0]?.ln(ops[1] ?? 10) ?? undefined;
          const ce = engine;
          // An exact argument or base outside the double range (`10^{400}`)
          // has a logarithm in the double range. The quotient of the two
          // natural logarithms is computed with big decimals.
          {
            const zBig = bigRealOf(
              exactValueOutOfDoubleRange(ce, operandOf(expression, 0), ops[0]),
              ce.precision
            );
            const bBig =
              ops[1] === undefined
                ? undefined
                : bigRealOf(
                    exactValueOutOfDoubleRange(
                      ce,
                      operandOf(expression, 1),
                      ops[1]
                    ),
                    ce.precision
                  );
            if (zBig !== undefined || bBig !== undefined) {
              const z = zBig ?? bigRealOf(ops[0], ce.precision);
              const b =
                bBig ??
                (ops[1] === undefined
                  ? new BigDecimal(10)
                  : bigRealOf(ops[1], ce.precision));
              if (
                z !== undefined &&
                b !== undefined &&
                z.isPositive() &&
                b.isPositive() &&
                !b.eq(1)
              ) {
                const p = doubleDigits(ce.precision);
                return boxBignumResult(ce, z.ln(p).div(b.ln(p), p));
              }
            }
          }
          // The exceptional points answer their exact quotient values on the
          // numeric route too (the machine kernels below would give the
          // wrong sign at `Log(0, 1/2)` and NaN at `Log(8, −∞)`).
          {
            const special = logarithmAtExceptionalPoint(
              ce,
              ops[0],
              ops[1] ?? ce.number(10)
            );
            if (special !== undefined) return special;
          }
          if (ops[1] === undefined)
            return apply(
              ops[0],
              (x) =>
                x === 0
                  ? -Infinity
                  : x >= 0
                    ? Math.log10(x)
                    : ce.complex(x).log().div(Math.LN10),
              (x) =>
                x.isZero()
                  ? -Infinity
                  : !x.isNegative()
                    ? BigDecimal.log10(x, ce.precision)
                    : ce.complex(x.toNumber()).log().div(Math.LN10),
              (z) => (z.isZero() ? NaN : z.log().div(Math.LN10))
            );
          // A negative real argument OR base has a complex logarithm
          // (`ln(−2) = ln 2 + iπ`); every lane routes it through the complex
          // logarithm, so `Log(−2, 10).N()` and `Log(8, −2).N()` are the
          // finite complex quotients and not NaN (a machine `Math.log` of a
          // negative number is NaN). The bignum lane falls back to machine
          // precision for a negative base: the quotient is then complex, and
          // the complex lane is machine-only.
          const lnOf = (v: number) =>
            v < 0 ? ce.complex(v).log() : Math.log(v);
          return apply2(
            ops[0],
            ops[1],
            (z, b) => {
              // One kernel per base, shared with the compile targets
              // (`fixedLogBase`): a base of 10 or 2 with a
              // non-negative argument goes through `Math.log10` / `Math.log2`,
              // so a folded `Log(x, 2)` and a compiled runtime one agree to the
              // last bit. `ln(x) / ln(b)` differs from those kernels on about
              // one argument in ten, and is one ulp off at the powers of the
              // base (Tycho item 240). A zero argument answers `-oo` on both
              // spellings.
              if (z >= 0 && b === 10) return Math.log10(z);
              if (z >= 0 && b === 2) return Math.log2(z);
              const lz = lnOf(z);
              const lb = lnOf(b);
              if (typeof lz === 'number' && typeof lb === 'number')
                return lz / lb;
              return ce.complex(lz).div(lb);
            },
            (z, b, prec) =>
              z.isNegative() || b.isNegative()
                ? ce.complex(lnOf(z.toNumber())).div(lnOf(b.toNumber()))
                : z.log(b, prec),
            (z, b) => z.log().div(typeof b === 'number' ? lnOf(b) : b.log())
          );
        }
      ),
    },

    Lb: {
      description: 'Base-2 Logarithm',
      wikidata: 'Q581168',
      complexity: 4100,

      signature: '(broadcastable<number>) -> number',
      examples: ['[Lb(8), N(Lb(3))]'],
      parameters: [
        {
          description: 'The number whose base-2 logarithm is taken.',
          sample: '8',
        },
      ],
      sgn: ([x]) => lnSign(x),
      canonical: (ops, { engine }) => {
        // The operand is checked as the canonical form of `Log` checks it
        // (`NUMERIC_OPERATORS`): the `Log` call below is not canonicalized
        // again, so with only an arity check a string, a residue class or
        // a quantity was admitted, where `Log` refuses it.
        const [x, ...rest] = checkNumericArgs(engine, 'Lb', ops);
        return engine._fn('Log', [x, engine.number(2), ...rest]);
      },
    },

    Lg: {
      description: 'Base-10 Logarithm',
      wikidata: 'Q966582',
      complexity: 4100,
      signature: '(broadcastable<number>) -> number',
      examples: ['[Lg(100), N(Lg(2))]'],
      parameters: [
        {
          description: 'The number whose base-10 logarithm is taken.',
          sample: '100',
        },
      ],
      sgn: ([x]) => lnSign(x),
      canonical: (ops, { engine }) => {
        // An extra operand stays after the base 10, so that it is not read
        // as the base.
        // The operand is checked as the canonical form of `Log` checks it
        // (`NUMERIC_OPERATORS`): the `Log` call below is not canonicalized
        // again, so with only an arity check a string, a residue class or
        // a quantity was admitted, where `Log` refuses it.
        const [x, ...rest] = checkNumericArgs(engine, 'Lg', ops);
        return engine._fn(
          'Log',
          rest.length === 0 ? [x] : [x, engine.number(10), ...rest]
        );
      },
    },

    Log10: {
      description: 'Base-10 Logarithm',
      complexity: 4100,
      signature: '(broadcastable<number>) -> number',
      examples: ['[Log10(1000), N(Log10(2))]'],
      parameters: [
        {
          description: 'The number whose base-10 logarithm is taken.',
          sample: '1000',
        },
      ],
      sgn: ([x]) => lnSign(x),
      canonical: (ops, { engine }) => {
        // An extra operand stays after the base 10, so that it is not read
        // as the base.
        // The operand is checked as the canonical form of `Log` checks it
        // (`NUMERIC_OPERATORS`): the `Log` call below is not canonicalized
        // again, so with only an arity check a string, a residue class or
        // a quantity was admitted, where `Log` refuses it.
        const [x, ...rest] = checkNumericArgs(engine, 'Log10', ops);
        return engine._fn(
          'Log',
          rest.length === 0 ? [x] : [x, engine.number(10), ...rest]
        );
      },
    },

    Log2: {
      description: 'Base-2 Logarithm',
      complexity: 4100,
      signature: '(broadcastable<number>) -> number',
      examples: ['[Log2(32), N(Log2(3))]'],
      parameters: [
        {
          description: 'The number whose base-2 logarithm is taken.',
          sample: '32',
        },
      ],
      sgn: ([x]) => lnSign(x),
      canonical: (ops, { engine }) => {
        // The operand is checked as the canonical form of `Log` checks it
        // (`NUMERIC_OPERATORS`): the `Log` call below is not canonicalized
        // again, so with only an arity check a string, a residue class or
        // a quantity was admitted, where `Log` refuses it.
        const [x, ...rest] = checkNumericArgs(engine, 'Log2', ops);
        return engine._fn('Log', [x, engine.number(2), ...rest]);
      },
    },

    Mod: {
      description:
        'Modulo: the remainder of the floored division of x by y. The sign of the result follows the sign of the divisor y (floored-division convention, matching most CAS). For a truncated/round-to-nearest remainder, see `Remainder`.',
      keywords: ['remainder', 'modulo', 'modulus'],
      wikidata: 'Q1799665',
      complexity: 2500,

      // The declaration `docs/ERROR-MODEL.md` §4 gives as its worked
      // example: both operands are FINITE reals (a floored remainder needs
      // the order of the real line, and `Mod(±∞, m)` has no limit — it
      // sweeps `[0, m)` forever), so an infinite or non-real operand is
      // off-carrier — an `incompatible-type` error at boxing (no `canonical`
      // handler, no fast path), where it used to answer `NaN`. `NaN`
      // propagates. The one failure INSIDE the carrier is the zero modulus,
      // named by `definedWhen` below, which the gate routes to the codomain
      // marker (`Mod(1, 0)` → `NaN`),
      // never to `Error`.
      // `Mod(m, n, d)` is the representative of `m` modulo `n` in `[d, d + n)`,
      // `d + Mod(m − d, n)` (Mathematica's `Mod[m, n, d]`): `Mod(m, 3, 1)`
      // ranges over `1..3`.
      signature: '(broadcastable<real>, broadcastable<real>, real?) -> real',
      examples: ['[7 % 3, -7 % 3]', 'Mod(9, 3, 1)'],
      nanBehavior: 'propagate',
      // The named domain condition (Contract B, `docs/ERROR-MODEL.md` §4):
      // inside the carrier, a floored remainder exists exactly for a
      // non-zero modulus. `false` routes to the codomain marker
      // (`Mod(1, 0)` → `NaN`), never to `Error`; an undecidable modulus (a
      // symbol of unknown sign, a collection) answers `undefined`. The
      // operands are read from their STATIC types — the value predicates
      // are type-blind on compounds — and under a broadcast lift from the
      // ELEMENT type (`Mod([0, 1, 2], 2)` is decided per cell). An operand
      // OUTSIDE the carrier (infinite, non-real) is not this predicate's to
      // decide: the carrier refuses it — at boxing for a literal, by the
      // dispatch conformance re-test for a value a symbol holds — and a
      // `false` here would put the marker where the carrier error belongs,
      // because the partiality gate runs before that re-test.
      definedWhen: ([dividend, divisor]) => {
        if (dividend === undefined || divisor === undefined) return undefined;
        if (!factsOf(broadcastCellType(divisor.type.type)).real)
          return undefined;
        // A modulus proven non-zero answers `true` whatever the dividend:
        // the carrier still refuses an off-carrier dividend, and only the
        // zero modulus makes the marker (CE-2412).
        const s = isNumber(divisor) ? undefined : divisor.sgn;
        if (
          (isNumber(divisor) && !divisor.isSame(0)) ||
          positiveSign(s) === true ||
          negativeSign(s) === true ||
          s === 'not-zero'
        )
          return true;
        // A `false` needs the dividend proven real too: `Mod(m, 0)` for an
        // `m` that is not proven real is not decided here, or a symbol
        // holding `+∞` would take the marker instead of the carrier error.
        if (!factsOf(broadcastCellType(dividend.type.type)).real)
          return undefined;
        return isNumber(divisor) ? false : undefined;
      },
      type: ([a, b, d], context) => {
        if (!a || !b) return undefined;
        // The offset `d` shifts the result, so it takes part in the kind: an
        // integer `Mod(m, n, 1/2)` is not an integer. Declining leaves the
        // declared `real`.
        if (d !== undefined && !factsOf(broadcastCellType(d.type)).real)
          return undefined;
        // A floored remainder is defined only for a finite real dividend and a
        // finite, non-zero real modulus, and it stays in the operands' common
        // numeric kind (`Mod(k, 900)` is an integer for an integer `k`). The
        // handler claims that kind when it is proven, and DECLINES otherwise:
        // a declined claim falls through to the declared `real` result and
        // the Contract B derivation, which answers exactly `nan` for a
        // provably NaN operand or a provably zero modulus and `real | nan`
        // while the `definedWhen` condition is undischarged (a modulus that
        // MAY be zero). A handler answer is never widened by the framework,
        // so claiming a kind here for a possibly-zero modulus would hide the
        // marker (`Mod(k, m)` claimed `integer` while `m = 0` yields NaN).
        // The 0-pole needs sgn-nonzero (the `poleReciprocalType` idiom).
        // Operand tests read the STATIC type — the value predicates
        // (`isFinite`, `isInteger`) are type-blind on compound operands like
        // `Mod(k + 29, 900)` — and under a broadcast lift the ELEMENT type,
        // so `Mod([0, 1, 2], 2)` claims `integer` per cell.
        //
        // A NaN operand needs no test of its own: NaN's type is `nan`, which
        // is not a subtype of any real tier, so the tier ladder below already
        // declines for it — as it does for an operand a wider declaration
        // hides a NaN behind, whose type is the top `number`.
        const bSgn = operandSgnOnTypes(b);
        const bNonZero =
          nonZeroLiteral(b) ??
          (positiveSign(bSgn) === true ||
            negativeSign(bSgn) === true ||
            bSgn === 'not-zero');
        if (!bNonZero) return undefined;
        const ta = broadcastCellType(a.type);
        const tb = broadcastCellType(b.type);
        if (d !== undefined) {
          const td = broadcastCellType(d.type);
          if (factsOf(ta).integer && factsOf(tb).integer && factsOf(td).integer)
            return BoxedType.forResult('integer', context.engine._typeResolver);
          if (
            factsOf(ta).rational &&
            factsOf(tb).rational &&
            factsOf(td).rational
          )
            return BoxedType.forResult(
              rationalTierOf([a, b, d]),
              context.engine._typeResolver
            );
          if (factsOf(ta).real && factsOf(tb).real)
            return BoxedType.forResult('real', context.engine._typeResolver);
          return undefined;
        }
        if (factsOf(ta).integer && factsOf(tb).integer)
          return BoxedType.forResult('integer', context.engine._typeResolver);
        // A float literal operand makes a float result (`Mod(5.0, 3/2)` is
        // `0.5`), typed `real` rather than `rational`.
        if (factsOf(ta).rational && factsOf(tb).rational)
          return BoxedType.forResult(
            rationalTierOf([a, b]),
            context.engine._typeResolver
          );
        if (factsOf(ta).real && factsOf(tb).real)
          return BoxedType.forResult('real', context.engine._typeResolver);
        return undefined;
      },
      sgn: (ops) => {
        // The sign of `d + Mod(m − d, n)` is not that of the remainder.
        if (ops.length > 2) return undefined;
        const n = ops[1]; //base of Mod
        if (n === undefined || n.isExtendedReal == false) return undefined;
        if (n.isSame(0)) return 'unsigned';
        if (isNumber(ops[0]) && isNumber(n)) {
          const v = apply2(
            ops[0],
            n,
            // In JavaScript, the % is remainder, not modulo
            // so adapt it to return a modulo (floored: sign follows the
            // divisor). Both lanes must agree with the `evaluate` handler
            // below, or `.sgn` and `.evaluate()` disagree on the same
            // expression (P0-7).
            floorModDouble,
            (a, b, prec) => a.mod(b).add(b, prec).mod(b)
          );
          return v?.sgn ?? undefined;
        }
        return undefined;
      },
      evaluate: (
        [a, b, d],
        { engine: ce, numericApproximation, expression }
      ) => {
        // `Mod(m, n, d)` is `d + Mod(m − d, n)`, in `[d, d + n)`. A residue
        // the two-operand form cannot decide (a symbol) leaves it unevaluated.
        // Under `.N()` the operands arrive as floats; when the three
        // original operands have exact values, the result is computed from
        // them and then approximated, so that adding `d` back cancels
        // exactly: `Mod(10, 1/3, -1/6)` is `0`, not the rounding error of
        // `1/6 - 1/6` in floats.
        if (d !== undefined) {
          // Under `.N()`, an operand is read in its exact form as the
          // two-operand `Mod` does (`exactModUnderN()`): an exact literal
          // always, and a pure expression (`exactRealValueOf()`, which does
          // not evaluate an impure operand again) when `(m − d)/n` is near
          // an integer, where the floats can fall on the other side of a
          // jump. When the three are exact, the result is computed exactly
          // and then approximated, so that `d` cancels exactly. The steps
          // are built with `ce.function()`, since `.sub()` and `.add()` give
          // a float for two exact literals with different radicals
          // (`√2 − 1`).
          let [m, n, offset] = [a, b, d];
          if (numericApproximation) {
            const q =
              isNumber(a) && isNumber(b) && isNumber(d) && b.re !== 0
                ? (a.re - d.re) / b.re
                : NaN;
            const near =
              Number.isFinite(q) && isNearRoundingJumpValue(ce, q, false);
            [m, n, offset] = [a, b, d].map((x, i) => {
              const original = originalOperand(expression, i);
              if (original === undefined) return x;
              // A float with no fractional digit left (`2^(3^20)`) is
              // handed to the two-operand `Mod` in its pure original form,
              // which it reduces exactly (`reduceModulo()`)
              if (!Number.isFinite(q))
                return exactOperandSource(expression, 3, i) ?? x;
              if (!isNumber(original) && !near) return x;
              return exactRealOperand(operandsOf(expression), i) ?? x;
            });
          }
          if (
            numericApproximation &&
            isExactRealLiteral(m) &&
            isExactRealLiteral(n) &&
            isExactRealLiteral(offset)
          ) {
            const r = ce.function('Mod', [m, n, offset]).evaluate();
            if (r.operator !== 'Mod') return r.N();
          }
          const inner = ce.function('Mod', [
            ce.function('Subtract', [m, offset]),
            n,
          ]);
          const r = numericApproximation ? inner.N() : inner.evaluate();
          if (r.operator === 'Mod') return undefined;
          const sum = ce.function('Add', [r, offset]);
          return numericApproximation ? sum.N() : sum.evaluate();
        }
        if (!numericApproximation) [a, b] = floatOperandsOfModulo(a, b);
        // Under `.N()`, `Mod` jumps where `a/b` is an integer: the exact
        // values of exact operands are used near such a point
        // (`exactModUnderN()`), and the result is a float.
        if (numericApproximation) {
          const exact = exactModUnderN(a, b, expression);
          if (exact !== undefined) return exact;
        }
        // A float operand makes the result a float, even when its value is
        // an integer (`Mod(7.0, 3)` is the float `1`): the exact paths below
        // are for exact operands only, and a float operand takes the float
        // lanes of `apply2()`.
        if (hasFloatOperand([a, b])) return floorModFloat(a, b);

        // Exact-integer fast path for a non-negative dividend and a positive
        // modulus (where modulo and remainder coincide, so both `apply2` lanes
        // agree). This avoids the bignum float lane, which extracts operands
        // via `bignumRe` and rounds integers longer than `ce.precision` digits
        // (e.g. Mod(10^21+3, 10) → 0 instead of 3).
        if (a.isInteger && b.isInteger && a.isNonNegative && b.isPositive) {
          const ba = asBigint(a);
          const bb = asBigint(b);
          if (ba !== null && bb !== null && bb !== BigInt(0))
            return ce.number(ba % bb);
        }

        // Exact-rational fast path (any sign, integer or rational): compute
        // the floored modulo exactly with bigint arithmetic. This subsumes
        // the integer fast path above for negative operands (still exact,
        // unlike the bignum float lane below, which rounds `a`/`b` through
        // `bignumRe` at `ce.precision` digits) and also handles true
        // rationals exactly (e.g. `Mod(1/2, 1/3) = 1/6`, P0-16d), which the
        // float lanes below would otherwise numericize.
        if (a.isRational && b.isRational) {
          const ra = asRational(a);
          const rb = asRational(b);
          if (ra && rb) {
            const an = BigInt(ra[0]);
            const ad = BigInt(ra[1]); // > 0 by rational convention
            const bn = BigInt(rb[0]);
            const bd = BigInt(rb[1]); // > 0 by rational convention
            if (bn !== BigInt(0)) {
              // p = an/ad, q = bn/bd. floor(p/q) = floor((an·bd) / (ad·bn)).
              const num = an * bd;
              const den = ad * bn;
              let k = num / den; // bigint division truncates toward zero
              const r = num % den;
              if (r !== BigInt(0) && r < BigInt(0) !== den < BigInt(0))
                k -= BigInt(1); // truncated → floored correction
              // Mod(p, q) = p - k·q = (an·bd − k·bn·ad) / (ad·bd)
              return ce.number([an * bd - k * bn * ad, ad * bd]);
            }
          }
        }

        // Modular reduction of an integer dividend whose value would be
        // impractical (or impossible) to materialize — e.g.
        // `Mod(2^(3^20), 100)`. Reduce in ℤ/mℤ by walking the (canonical)
        // dividend tree (modular exponentiation, factorial reduction, …)
        // without ever forming the huge integer. Only concrete integer
        // moduli qualify; `a.isInteger` gates the dividend and `b.isInteger`
        // the modulus (`toBigint` ROUNDS a non-integer: without the gate
        // `Mod(5, 2.5)` reduced mod 3). On decline (the walker returns
        // null), fall through to the float lanes below.
        if (a.isInteger === true && b.isInteger === true) {
          const bm = toBigint(b);
          if (bm !== null && bm !== 0n) {
            const mAbs = bm < 0n ? -bm : bm;
            const r = reduceModulo(a, mAbs);
            if (r !== null) {
              // Floored convention: the result's sign follows the divisor.
              if (bm > 0n) return ce.number(r);
              return ce.number(r === 0n ? 0n : r + bm);
            }
          }
        }

        // Two exact real literals of which at least one has a radical
        // (`√2·10³⁰`, which the evaluation of the operand folds into one
        // literal before this handler sees it, or `Mod(√2, 1)`): the rational
        // fast path above does not take them, and the float lane below
        // rounds `a` to the working precision before it reduces, so
        // `Mod(√2·10³⁰, 7)` gave the exact integer `5` where the true value
        // is 0.698…. The quotient of two such literals is an exact literal
        // (`√2/√3` folds to `√6/3`), so `k = ⌊a/m⌋` is decided exactly
        // (`roundExactReal()`), and the result is the exact `a − m·k`, a
        // literal (`Mod(√8, √2)` is `0`) or an exact sum (`Mod(√2, 1)` is
        // `√2 − 1`, as in Mathematica).
        const exactRadical = exactRadicalLiteralModulo(a, b);
        if (exactRadical !== undefined) return exactRadical;

        // An exact constant expression that is not a number (`π·10³⁰`):
        // `a − m·k`, where `k` is the floor of `a/m` decided from enclosures
        // (`exactConstantModulo()`). `Mod(π·10³⁰, 1)` is
        // `π·10³⁰ − 3141592653589793238462643383279`, as in Mathematica.
        const constantModulo = exactConstantModulo(a, b);
        if (constantModulo !== undefined) return constantModulo.evaluate();

        return floorModFloat(a, b);
      },
    },

    Multiply: {
      evaluateMod: multiplyModHook,
      description: 'Product of two or more values.',
      wikidata: 'Q40276',
      associative: true,
      commutative: true,
      idempotent: true,
      complexity: 2100,
      // The Multiply handlers own these shapes: tensors and matrices (the
      // matrix PRODUCT, `mulTensors` — element-wise broadcasting would
      // Hadamard instead), numeric tuples (component-wise), collection-shaped
      // result types, and operands that only become collections at
      // evaluation. The generic broadcast machinery must not re-map any of
      // them.
      broadcastExemptions: [
        'tensors',
        'tuples',
        'collection-result',
        'evaluated-operands',
      ],

      lazy: true,
      // The canonical form is the one `makeNumericFunction` (`box.ts`) also
      // computes by name. See `numericCanonicalHandler`.
      canonical: numericCanonicalHandler('Multiply'),
      signature: '(broadcastable<number>*) -> number',
      examples: ['2 * x * 3 * x'],
      type: (operands, { engine, derive }) => {
        // A free symbol that a point literal writes out is a number
        // component: `2·(u, v)` is a point of numbers.
        const ops = operands.map((x) => withFreeComponentsAsNumbers(x, engine));
        if (ops.length === 0)
          return BoxedType.forResult('integer', engine._typeResolver); // = 1
        if (ops.some((x) => isKindOperand(x, engine)))
          return BoxedType.forResult(
            residueShapedResultType(
              ops,
              engine,
              (o) => derive('Multiply', o),
              'Multiply'
            ),
            engine._typeResolver
          );
        if (ops.length === 1)
          return BoxedType.forResult(ops[0].type, engine._typeResolver);
        // Most products have scalar factors only. Their type is known
        // without the branches below for points, collections, tensors and
        // NaN arms (see `scalarProductType()`).
        const scalar = scalarProductType(ops);
        if (scalar !== undefined)
          return BoxedType.forResult(scalar, engine._typeResolver);
        // A factor typed `any` or `value` (a declared symbol, a call typed
        // so): it may be a number, a tuple, a list or a matrix, and so may
        // the product, which takes that type (see
        // `unrefinedTopTypeOfOperand`). Before the tuple and collection
        // branches: beside a point such a factor may be a list, which gives
        // a list of points, and beside a list a point, which gives the same.
        const topFactor = unrefinedTopTypeOfOperands(ops);
        if (topFactor !== undefined)
          return BoxedType.forResult(topFactor, engine._typeResolver);
        // A factor that is a point or a list of points
        // (`list<tuple<…>> | tuple<…>`): the product is typed for each arm
        // (`armwisePointUnionType`).
        {
          const armwise = armwisePointUnionType(ops, (o) =>
            derive('Multiply', o)
          );
          if (armwise !== undefined)
            return BoxedType.forResult(armwise, engine._typeResolver);
        }
        // A point beside a factor whose type does not give the shape of its
        // value (`pointPartnerShape`): an element read `L[1]` of a
        // `list<unknown>`, a `broadcastable<number>`, a `list<unknown>`, a
        // `list<list<integer>>`. The value of the factor may be a scalar or
        // a list (of any depth, and ragged for some of them), and the product
        // scales the point at each scalar of it. So the product is a point or
        // a list of points of that shape (`pointBesidePartnersType`). The
        // branches below read such a factor as a scalar or as a list of
        // depth one, and typed the product as one point or as a list of
        // points: with `L := [[1, 2]]`, `(x, y)·(2·L[1])` is
        // `[(2x, 2y), (4x, 4y)]`. Every other factor must be a scalar
        // number. Before the branch for cells of unknown type, which types
        // the product with a `broadcastable<unknown>` as a
        // `broadcastable<number>`.
        {
          const points = ops.filter((x) => {
            const r = resolveTypeAlias(x.type);
            return (
              r === 'tuple' || (typeof r === 'object' && r.kind === 'tuple')
            );
          });
          if (points.length === 1) {
            const t = pointBesidePartnersType(
              points[0].type,
              ops.filter((x) => x !== points[0]),
              engine,
              (point, cells) => scaleTupleComponents(point, cells)
            );
            if (t !== undefined)
              return BoxedType.forResult(
                withFloatRationalCellsAsReal(ops, t),
                engine._typeResolver
              );
          }
        }
        // A factor with cells of unknown type and an unknown shape (see
        // `hasUnknownBroadcastCells`): before the tensor and collection
        // branches, which would fold it into the cells of a list as a scalar.
        if (ops.some(hasUnknownBroadcastCells))
          return BoxedType.forResult(
            broadcastableResultTypeOfOperands(ops),
            engine._typeResolver
          );
        // A factor that is NaN or a number (`nan | real`, the type of an
        // element read `l[i]` whose index may fall outside the list): the
        // product is NaN when that factor is NaN, and otherwise the product
        // of the numbers. So it is typed from the factors without their
        // `nan` arm, and the `nan` arm is added back, as `Add` keeps it
        // (`addTypeOnTypes` joins `nan | real` terms to `nan | real`).
        // Without this, every tier test below failed on the `nan` arm and
        // `(1/4)·l[i]` over a `list<real>` typed `number`, which admits a
        // complex value.
        const present = ops.map((x) => withoutNanArm(x.type));
        if (present.some((t) => t !== undefined)) {
          // The narrowed descriptor keeps the structural view of the factor.
          // Without it, a declared `nan | real` factor read as an undeclared
          // scalar, which the single-collection branch leaves out of the
          // cell type: `a·L`, `a: real | nan`, `L: list<integer>`, was typed
          // `list<integer | nan>`, and `a = 0.5` gives a cell that is not an
          // integer.
          const t = derive(
            'Multiply',
            ops.map((x, i) =>
              present[i] === undefined
                ? x
                : {
                    ...describeType(present[i]!, x.facts.closed),
                    structureOf: x.structureOf,
                  }
            )
          );
          // Built as a union, not through `widen`, which joins `real` and
          // `nan` to their common supertype `number`.
          if (t !== undefined && isSubtype(t, 'number'))
            return BoxedType.forResult(
              reduceType({ kind: 'union', types: [t, 'nan'] }),
              engine._typeResolver
            );
          // A product with a list factor is a list: when the NaN factor is
          // NaN, every cell is NaN, so the `nan` arm is added to the cell
          // type. Without this, the product of a `nan | real` factor and a
          // `list<real>` typed `list<real>` when the factor was a function
          // parameter (whose descriptor carries a type and no declaration),
          // while the same product of a declared symbol typed
          // `list<nan | real>`. A factor that may also be infinite
          // (`real | signed_infinity | nan`) is typed by the single-collection
          // branch below, which types each cell as a scalar product, so its
          // `±∞` arm is already in the cell type.
          const list = t === undefined ? undefined : resolveTypeAlias(t);
          if (
            typeof list === 'object' &&
            list.kind === 'list' &&
            isSubtype(list.elements, 'number')
          )
            return BoxedType.forResult(
              {
                ...list,
                elements: reduceType({
                  kind: 'union',
                  types: [list.elements, 'nan'],
                }),
              },
              engine._typeResolver
            );
        }
        // A scalar factor on the extended real line that may be infinite
        // (`real | signed_infinity`, or a provably infinite `Ln(0)`) beside
        // collection factors: the shape of the product is the shape of the
        // same product with that factor finite, and each cell is the scalar
        // product of such a cell and the infinite factors, typed by this
        // handler. So a cell is `±∞`, or NaN (`∞ · 0`), as a scalar product
        // is (user decision 2026-09-25). The collection branches below join
        // the scalar into the cells, which widened `signed_infinity` to
        // `infinity` (a host reads it as possibly complex) with no `nan` arm,
        // or dropped the scalar when there are two collections.
        const infiniteScalars = ops.filter(
          (x) =>
            isSubtype(x.type, 'number') &&
            isExtendedRealOperand(x) &&
            !isSubtype(x.type, 'real')
        );
        if (
          infiniteScalars.length > 0 &&
          ops.some((x) => !isSubtype(x.type, 'number'))
        ) {
          const shape = derive(
            'Multiply',
            ops.map((x) =>
              infiniteScalars.includes(x) ? describeType('real') : x
            )
          );
          const cellOf = (c: Type): Type | undefined =>
            derive('Multiply', [describeType(c), ...infiniteScalars]);
          const product =
            shape === undefined ? undefined : mapProductCells(shape, cellOf);
          if (product !== undefined)
            return BoxedType.forResult(product, engine._typeResolver);
        }
        // Two factors that are each a point or a list of points at every
        // value they can take have no product: `canonicalMultiply` rejects
        // them at boxing with the `no-product-between-points` error. A route
        // that asks this handler without boxing the operands gets the same
        // answer: a union typed arm by arm
        // (`armwiseUnionBroadcastResultType`) asks for the tuple-by-tuple
        // arm of `U · U`, with `U` declared
        // `list<tuple<number, number>> | tuple<number, number>`, and the
        // answer `number` typed the product `list<number> | number` where
        // every value of `U` makes it an error.
        if (ops.filter((x) => isPointCarrierType(x.type)).length > 1)
          return BoxedType.forResult('error', engine._typeResolver);
        // A factor that may be a point or something else (a union with a
        // tuple arm and other arms) beside another factor that may be a
        // point: the product is typed for each arm of that factor, and the
        // result is the union of the arm results. The coordinate read
        // `PointX(V)` of a parameter typed `tuple<…> | list<tuple<…>>` is
        // `list<number> | missing | number | tuple<number, number>`, and
        // `(cos a, sin a)·PointX(V)` is a point when the coordinate is a
        // number, a list of points when it is a list, and `Missing` when it
        // is absent. The branches below read such a factor as a second
        // point, and the product was typed `number`. A tuple arm beside a
        // factor that is a tuple has no value (the product of two points is
        // an error), and is left out.
        //
        // A factor that may be a scalar or a collection (`u: number |
        // list<number>`) beside a factor that may be a point is typed arm by
        // arm too. `(cos a, sin a)·u` is a point when `u` is a number and a
        // list of points when `u` is a list. The collection branch below
        // reads only the list arm of such a factor, and the product was
        // typed `list<tuple<…>>` for a value that may be a single point.
        // This applies only beside a factor that is definitely a tuple: the
        // broadcast lift stands aside for such a product (the `tuples`
        // exemption), so this handler is the only place that sees both arms.
        // Beside a point-or-point-list union (`P·u`), the lift is not
        // skipped and already types each arm of `u` (a lone scalar-or-list
        // union), and the union answered here would be wrapped once more.
        {
          const mayBePoint = ops.filter((x) => typeCouldBeNumericTuple(x.type));
          const isTupleType = (t: Type): boolean => {
            const r = resolveTypeAlias(t);
            return (
              r === 'tuple' || (typeof r === 'object' && r.kind === 'tuple')
            );
          };
          const i = ops.findIndex((x) => {
            const t = resolveTypeAlias(x.type);
            if (typeof t !== 'object' || t.kind !== 'union') return false;
            if (mayBePoint.includes(x))
              return (
                mayBePoint.length > 1 &&
                t.types.some((arm) => !typeCouldBeNumericTuple(arm))
              );
            return (
              mayBePoint.some((p) => isTupleType(p.type)) &&
              isBroadcastCollectionTypeOf(t) &&
              unionHasGenuineScalarBranch(t)
            );
          });
          if (i >= 0) {
            // The arms are read flat (`flatUnionArms`): an arm that is a
            // union, or an alias of one, gives its own arms, and the
            // product is never derived again for a union. A self-referential
            // alias that names itself in the union (`type alias nn = nn |
            // list<integer>`, or `list<integer> | (nn | integer)`) would
            // otherwise split the same union again, without end.
            const arms = flatUnionArms(ops[i].type);
            const results: Type[] = [];
            for (const arm of arms) {
              if (
                isTupleType(arm) &&
                mayBePoint.some((x) => x !== ops[i] && isTupleType(x.type))
              )
                continue;
              // The arm keeps the structural view of the factor, so that a
              // declared factor still counts as declared for each of its
              // arms (`isDeclaredScalarNumberOperand`).
              const t = derive(
                'Multiply',
                ops.map((x, j) =>
                  j === i
                    ? {
                        ...describeType(arm, x.facts.closed),
                        structureOf: x.structureOf,
                      }
                    : x
                )
              );
              if (t === undefined) {
                results.length = 0;
                break;
              }
              if (t !== 'error' && t !== 'never') results.push(t);
            }
            if (results.length > 0)
              return BoxedType.forResult(
                reduceType({ kind: 'union', types: results }),
                engine._typeResolver
              );
          }
        }
        // A dimensionless list/indexed-collection factor together with a
        // numeric-tuple (point) factor broadcasts the collection while scaling
        // the point component-wise: the value path (`mul()`) checks the
        // collection BEFORE the tuple branch, yielding a `List` of `Tuple`s
        // (e.g. `Range(-2,2)·(2,3)`). The honest-typing wrapper is skip-listed
        // for `Multiply`-with-a-numeric-tuple, so the list type must come from
        // here. (The tuple-free broadcast — `2R`, `R·x` — is handled by the
        // wrapper.) Tensors keep their matrix-product typing below.
        const couldBeTuple = (x: OperandDescriptor) =>
          typeCouldBeNumericTuple(x.type);
        // A literal list is a TENSOR (`[1, 2]` types `vector<2>`,
        // `[[1, 2], [3, 4]]` a 2×2 matrix), and `mulTensors` scales the point
        // at every cell of it exactly as the dimensionless-list path does
        // (`[1, 2] · (3, 4)` is `[(3, 4), (6, 8)]`; the matrix gives a 2×2
        // nest of points) — a point is a scalar factor to the tensor kernel,
        // never a matrix-product operand. So a numeric tensor of any rank
        // takes this arm, and the result keeps the tensor's shape with the
        // scaled point as its cell type. Without this the arm was skipped
        // for every literal list and the single-tuple branch claimed
        // `tuple<integer, integer>` for a value that is a list of points.
        // Only a tensor of NUMBERS qualifies: a list of points is a point
        // list, whose product with a point is the `no-product-between-points`
        // error the value path answers. A factor that is not a literal but
        // is typed as a tensor of numbers (a symbol declared `vector<2>` or
        // `matrix<2x2>`, a quotient `1 / M`) takes this arm too: its value
        // is such a literal, which scales the point at every cell, so
        // `(1, 2) · n` with `n := [[1, 2], [3, 4]]` is a 2×2 nest of points.
        // The single-tuple branch below claimed a point for it.
        const isNumericTensorOperand = (x: OperandDescriptor) =>
          numericTensorElementType(x.type) !== undefined;
        // A list of points times a matrix of numbers with known dimensions:
        // the broadcast pairs the i-th point with the i-th row of the matrix
        // and scales the point by each cell of the row, so the product is a
        // matrix of points with the dimensions of the matrix:
        // `[(1, 2), (3, 4)] · [[1, 2], [3, 4]]` is
        // `[[(1, 2), (2, 4)], [(9, 12), (12, 16)]]`. The tensor branches
        // below read the list of points as a vector and claimed a vector or
        // a matrix of numbers.
        // Scalar factors scale the cells: `2 · [(1, 2), (3, 4)] · M` is the
        // same matrix of points, scaled. They are merged into the cell type
        // as in the point branch below: a scalar whose number type is not
        // declared contributes `number` (`scalarFactorCellType`).
        const scalarFactors = ops.filter((x) => isSubtype(x.type, 'number'));
        const shapedFactors = ops.filter((x) => !isSubtype(x.type, 'number'));
        if (shapedFactors.length === 2) {
          const [a, b] = shapedFactors;
          const [points, matrix] = factsOf(a.type).matrix ? [b, a] : [a, b];
          const list = resolveTypeAlias(points.type);
          const point =
            typeof list === 'object' && list.kind === 'list'
              ? resolveTypeAlias(list.elements)
              : undefined;
          const m = resolveTypeAlias(matrix.type);
          const cell = numericTensorElementType(m);
          if (
            point !== undefined &&
            (point === 'tuple' ||
              (typeof point === 'object' && point.kind === 'tuple')) &&
            typeof m === 'object' &&
            m.kind === 'list' &&
            !!m.dimensions &&
            factsOf(m).matrix &&
            cell !== undefined
          )
            // The matrix of points takes the matrix's dimensions when a
            // point cell may carry them, and is a list of lists of points
            // otherwise (`shapedOrPlainListType`).
            return BoxedType.forResult(
              withFloatRationalCellsAsReal(
                ops,
                shapedOrPlainListType(
                  scaleTupleComponents(point, [
                    cell,
                    ...(scalarFactorCellTypes(scalarFactors, engine) ?? []),
                  ]),
                  m.dimensions
                )
              ),
              engine._typeResolver
            );
        }
        const scalesPoint = (x: OperandDescriptor) =>
          isBroadcastCollectionTypeOf(x.type) || isNumericTensorOperand(x);
        // The collection factor and the point factor must be DIFFERENT
        // operands: a point-or-point-list operand (`tuple<…> | list<tuple<…>>`)
        // answers both predicates by itself, and taking this arm for it
        // claimed a definite `list<…>` of the whole union for a value that
        // may be a single point. Such an operand scaled by scalars is typed
        // by the single-tuple branch below, arm by arm.
        if (
          !ops.some((x) => isTensorOperand(x) && !isNumericTensorOperand(x)) &&
          ops.some((x) => scalesPoint(x) && !couldBeTuple(x)) &&
          ops.some(couldBeTuple)
        ) {
          // Two or more shaped factors beside the point: the value path
          // multiplies them as if the point were a scalar (the matrix
          // product of `mulTensors`, or the broadcast that keeps the point
          // whole), and then scales the point by each cell of that product.
          // So the product is typed as the product of the other factors
          // times the point. `L · v · (1, 2)` with `L: list<list<number>>`
          // and `v: list<number>` is `(L · v) · (1, 2)`, a list of points
          // with `number` coordinates; the code below read the cells of `L`
          // as rows, not as numbers, and kept the integer coordinates of the
          // point.
          const pointFactors = ops.filter(couldBeTuple);
          const otherFactors = ops.filter((x) => !couldBeTuple(x));
          if (
            otherFactors.filter((x) => !isSubtype(x.type, 'number')).length > 1
          ) {
            const others = derive('Multiply', otherFactors);
            const product =
              others === undefined
                ? undefined
                : derive('Multiply', [describeType(others), ...pointFactors]);
            // `describeType` keeps no literal, so a float literal with an
            // integer value (`1.0`) is widened here, on the operands as
            // written.
            if (product !== undefined)
              return BoxedType.forResult(
                withFloatRationalCellsAsReal(ops, product),
                engine._typeResolver
              );
          }
          // Only the TUPLE arms of a point operand reach the cell: a
          // point-or-point-list operand (`tuple<…> | list<tuple<…>>`) beside
          // a list factor gives a list of scaled points whichever arm it
          // holds, and the broadcast wrapper re-adds the operand's own list
          // branch. Widening the whole union into the cell nested it
          // (`list<list<tuple<…>> | tuple<…>>`).
          const tupleType = widen(
            ...ops.filter(couldBeTuple).map((x) => numericTupleArms(x.type))
          );
          // Each element of the collection scales the point's COMPONENTS, so
          // the collection's element type widens them exactly as a declared
          // scalar factor does: `(Range(0,n)/n)·(1, 0)` is a list of points
          // with `number` components, not the literal's integer ones (the
          // static half of the component-type lie under Tycho item 212 — the
          // evaluated view is typed by the single-tuple branch below). A
          // collection whose element type is indeterminate (a bare
          // `indexed_collection`) still contributes SOME numeric factor per
          // element, so its contribution is `number` — echoing the literal's
          // integer tiers would claim coordinates the elements need not have.
          // A scalar factor whose number type is not declared contributes
          // `number`, as in the single-tuple branch below
          // (`scalarFactorCellType`).
          const factorTypes = ops
            .filter((x) => !couldBeTuple(x))
            .map((x) => {
              if (scalesPoint(x)) {
                const elt =
                  dimensionlessIndexedElementType(x.type) ??
                  numericTensorElementType(x.type);
                return elt === undefined || elt === 'any' || elt === 'unknown'
                  ? 'number'
                  : elt;
              }
              return scalarFactorCellType(x, engine);
            });
          const scaled = factorTypes.every(
            (t) => t !== undefined && factsOf(t).belowNumber
          )
            ? scaleTupleComponents(tupleType, factorTypes as Type[])
            : tupleType;
          // A tensor factor gives the result its own shape (a 2×2 matrix of
          // scalars times a point is a 2×2 nest of points); a dimensionless
          // list gives a dimensionless list of points.
          const tensor = ops.find(isNumericTensorOperand);
          const dims =
            tensor === undefined
              ? undefined
              : (resolveTypeAlias(tensor.type) as ListType).dimensions;
          // The dimensions of the tensor factor are kept when a point cell
          // may carry them, and the list of points is nested plain lists
          // otherwise (`shapedOrPlainListType`). A tensor of unknown rank
          // (`dims` is `null`) is not a tensor operand (`isNumericTensorOperand`
          // reads a literal), so `dims` is a dimension list here.
          if (dims)
            return BoxedType.forResult(
              withFloatRationalCellsAsReal(
                ops,
                shapedOrPlainListType(scaled, dims)
              ),
              engine._typeResolver
            );
          return BoxedType.forResult(
            withFloatRationalCellsAsReal(ops, broadcastResultType(scaled)),
            engine._typeResolver
          );
        }
        // A numeric tuple (point/vector) scaled by scalars keeps the tuple
        // type. Hoisted above the NaN/finiteness early-returns (a tuple is
        // not a finite number, which would otherwise collapse to `number`).
        // COULD-semantics (`couldBeNumericTuple`): a tuple with
        // `unknown`-component elements (e.g. `(S(x,y,0), S(x,y,1))` with
        // `S: (…) -> unknown`) is still statically a tuple — claiming `number`
        // for its scalar product would let the enclosing `Add`'s
        // scalar-plus-tuple guard bake `incompatible-type` (Tycho item 30).
        const tupleOps = ops.filter(couldBeTuple);
        if (tupleOps.length === 1) {
          // The scalar factors scale every COMPONENT, so they widen the
          // component types: `x · (1, 0)` with `x: number` has `number`
          // components. Echoing the tuple's own type claimed
          // `tuple<integer, integer>` for `(k/n) · (1, 0)`,
          // whose value is the rational point `(1/3, 0)` — the component-type
          // lie under the zip `Subtract` of Tycho item 212. Same rule as the
          // tensor branch below: only a factor whose number type is DECLARED
          // carries a tier to combine. An inferred or `unknown` factor can
          // hold any number at run time (`(1, 2) · q` is `(0.5, 1)` when
          // `q` is `0.5`), so it scales the numeric components as a factor
          // typed `number` does.
          const others = ops.filter((x) => x !== tupleOps[0]);
          // A point whose components and declared factors are all on the
          // extended real line, with or without NaN, and one of which may be
          // infinite: each component is typed as the scalar product of that
          // component and the factors, by this handler. The join in
          // `scaleTupleComponents` widens `+oo | -oo` to `infinity`, which
          // admits the complex infinity, so `2P` for
          // `P: tuple<real | signed_infinity | nan, …>` was not a
          // `tuple<real | signed_infinity | nan, …>`, while `2a` for a scalar
          // `a` of that type keeps the type. As in the branch below, a float
          // literal that holds an integer makes a rational component `real`.
          {
            const point = resolveTypeAlias(tupleOps[0].type);
            const extended = (t: Type) =>
              isSubtype(t, EXTENDED_REAL_OR_NAN_PRODUCT_TYPE);
            const types =
              typeof point === 'object' && point.kind === 'tuple'
                ? [
                    ...point.elements.map((e) => e.type),
                    ...others.map((x) => x.type),
                  ]
                : [];
            if (
              typeof point === 'object' &&
              point.kind === 'tuple' &&
              others.every((x) => isDeclaredScalarNumberOperand(x, engine)) &&
              types.every(extended) &&
              types.some(
                (t) => !isSubtype(t, { kind: 'union', types: ['real', 'nan'] })
              )
            ) {
              const elements = point.elements.map((e) => ({
                ...e,
                type: derive('Multiply', [describeType(e.type), ...others]),
              }));
              if (elements.every((e) => e.type !== undefined))
                return BoxedType.forResult(
                  withFloatRationalCellsAsReal(ops, {
                    kind: 'tuple',
                    elements: elements as NamedElement[],
                  }),
                  engine._typeResolver
                );
            }
          }
          if (
            others.every(
              (x) =>
                isDeclaredScalarNumberOperand(x, engine) ||
                x.type === 'unknown' ||
                factsOf(x.type).belowNumber
            )
          )
            return BoxedType.forResult(
              withFloatRationalCellsAsReal(
                ops,
                scaleTupleComponents(
                  tupleOps[0].type,
                  others.map((x) =>
                    isDeclaredScalarNumberOperand(x, engine) ? x.type : 'number'
                  )
                )
              ),
              engine._typeResolver
            );
          // The echo unfolds a transparent alias: the product is typed by the
          // tuple it names (the alias policy of the broadcast lift).
          return BoxedType.forResult(
            resolveTypeAlias(tupleOps[0].type),
            engine._typeResolver
          );
        }
        // A factor typed `broadcastable<E>` beside a collection: the factor
        // may be a scalar or a tensor of any rank, so the product is not
        // known to have the shape of the collection, and its cells take the
        // tier of `E`. With `U: vector<real^3>` and `B: broadcastable<number>`
        // holding `i`, `U·B` is `[i, 2i, 3i]`. The branches below read such a
        // factor as a scalar and echoed the type of `U`, whose cells are
        // `real`. This also applies to a matrix beside the factor: `M·B` is
        // a matrix when `B` is a number, but a matrix product of another
        // shape when `B` holds a matrix or a vector, so its type is not the
        // type of `M` either. As in the tensor branch below, a float literal
        // that holds an integer makes a rational cell `real`. Each other
        // factor contributes its cells (`broadcastCellType`), not its
        // elements: the elements of `L: list<list<integer>>` are lists, and
        // `M·L·B` is a tensor of numbers (or an error when `L` is ragged,
        // since the matrix product needs rectangular operands), not a
        // `broadcastable<real | list<integer>>`.
        if (
          ops.some(hasBroadcastableArm) &&
          ops.some(
            (x) =>
              isTensorOperand(x) ||
              isLinearAlgebraCollectionType(x.type) ||
              isBroadcastCollectionTypeOf(x.type)
          )
        ) {
          const lifted = broadcastableResultTypeOfOperands(
            ops.map((x) => {
              if (hasBroadcastableArm(x)) return x;
              const cell = broadcastCellType(x.type);
              return cell === x.type ? x : { ...x, type: cell };
            })
          );
          return BoxedType.forResult(
            typeof lifted === 'object' && lifted.kind === 'broadcastable'
              ? {
                  kind: 'broadcastable',
                  elements: withFloatRationalCellsAsReal(ops, lifted.elements),
                }
              : lifted,
            engine._typeResolver
          );
        }
        // Element-wise product of a single tensor (vector/matrix) with scalars
        // keeps the tensor's shape/type. The list-broadcast wrapper is
        // skip-listed for tensor Multiply (mulTensors handles the value), so
        // the honest list type must come from here.
        const tensorOps = ops.filter((x) => isTensorOperand(x));
        if (tensorOps.length === 1) {
          const others = ops.filter((x) => !isTensorOperand(x));
          // Only SCALAR factors fold into the cells (see `addTypeOnTypes`): a
          // collection-TYPED co-operand is a sibling collection (matrix
          // product / elementwise pair) — fall through to the collection
          // branch below for those. `isBroadcastCollectionType` is asked as
          // well because it is the only one of the two that descends a UNION:
          // a factor typed `number | list<number>` is a sibling collection
          // too, and folding its raw union into the cells claimed
          // `list<number | list<number>>` for a product whose every branch has
          // plain `number` cells.
          if (
            others.every(
              (x) =>
                !isLinearAlgebraCollectionType(x.type) &&
                !isBroadcastCollectionTypeOf(x.type)
            )
          ) {
            // Scalar factors fold INTO the cells elementwise: widen the
            // tensor's honest cell type with the scalar types so the
            // declared type stays a sound upper bound (`x·[0,0,1,1]` has
            // `number` cells, not `integer`).
            return BoxedType.forResult(
              withFloatRationalCellsAsReal(
                ops,
                absorbScalarsIntoCells(
                  tensorOps[0].type,
                  others.map(scalarOperandCellType)
                )
              ),
              engine._typeResolver
            );
          }
        }
        // Collection-typed operands (declared matrix/vector/list symbols, or
        // any operand whose type is a collection) make the product a
        // collection: `2Y`, `XY`, `X·Y` on declared-matrix symbols are
        // `matrix`, `2v` is `vector`. Scalar factors scale/combine
        // element-wise or via the matrix product, but the result carries the
        // collection type either way (shape-aware refinement is out of scope).
        // Mirrors the widening of `addTypeOnTypes`. Numeric tuples are handled
        // above, and scalars/unknown-typed symbols are not collection types, so the
        // all-scalar numeric paths below are untouched.
        // A factor typed `scalar | list<E>` is a sibling collection ONLY when
        // another factor is definitely a collection: on its own it may still
        // be a scalar at runtime (`2u` with `u: number | list<number>` is a
        // number when `u` is), so its honest union has to survive. Paired with
        // a collection the product is a collection whichever branch holds, and
        // `broadcastSiblingType` (used in the widen below) collapses the union
        // to the one collection type they share.
        // A union of tensor types (`matrix<2x3> | matrix<3x4>`) is a
        // collection whichever arm holds, but only beside a factor that is
        // a collection too (or another such union): alone, it is typed as
        // before, arm by arm.
        const unionTensors = ops.filter((x) => isUnionOfTensorTypes(x.type));
        const definiteCollections = ops.filter((x) =>
          isLinearAlgebraCollectionType(x.type)
        );
        const collectionOps =
          definiteCollections.length > 0 || unionTensors.length >= 2
            ? ops.filter(
                (x) =>
                  isLinearAlgebraCollectionType(x.type) ||
                  unionTensors.includes(x) ||
                  isBroadcastCollectionTypeOf(x.type)
              )
            : definiteCollections;
        if (collectionOps.length === 1) {
          // Scalar FACTORS fold into the cells elementwise — `(1..4)/2` (which
          // `canonicalDivide` rewrites to `Multiply(1/2, …)`), `0.5·L` — so
          // they must widen the ELEMENT type, exactly as in `addTypeOnTypes`.
          // Echoing the collection operand's type verbatim claimed `integer`
          // cells for a product whose values are rationals.
          // A DECLARED scalar number (a literal, or a symbol or call whose
          // numeric type the user stated) contributes its own type. A factor
          // whose numeric type was only inferred, or whose type is
          // `unknown`, can hold any number at run time, so it contributes
          // `number` (`scalarFactorCellType`): with `a := [1, 2, 3]`, the
          // product `a·x` is `[0.5, 1, 1.5]` when `x` is `0.5`.
          const others = ops.filter(
            (x) => !isLinearAlgebraCollectionType(x.type)
          );
          const scalarTypes = scalarFactorCellTypes(others, engine);
          if (scalarTypes !== undefined)
            return BoxedType.forResult(
              withFloatRationalCellsAsReal(
                ops,
                absorbScalarsIntoCells(collectionOps[0].type, scalarTypes)
              ),
              engine._typeResolver
            );
          // The echo unfolds a transparent alias: the product is typed by the
          // collection it names (the alias policy of the broadcast lift).
          return BoxedType.forResult(
            resolveTypeAlias(collectionOps[0].type),
            engine._typeResolver
          );
        }
        if (collectionOps.length > 1) {
          // A point LIST paired with a sibling collection of SCALARS scales
          // each point by the scalar it is paired with, and the value path
          // returns a list of points (`[(3,4),(6,8)]·[5,10] = [(15,20),
          // (60,80)]`), so the element tuple-ness survives. The widen below
          // unions the two element types instead (`list<number | tuple<…>>`),
          // and `PointX`/`PointY` over that union take the element-INDEX
          // reading rather than the elementwise one, folding a normalized
          // point list to `NaN` (Tycho item 209, secondary defect; the
          // `Divide` twin is the point-list branch in its own type handler).
          // Narrow on purpose: exactly ONE operand is a point list and every
          // other collection operand must be a RANK-1 collection of SCALARS,
          // so a pairing of two point lists (which has no defined
          // component-wise reading) still widens, and so does a matrix
          // product. Excluding a matrix takes an explicit `matches('matrix')`
          // rather than a "carries dimensions" test: on a `list` kind a shape
          // lives in `dimensions` while `elements` stays the scalar base, so a
          // `matrix<2x2>` reports scalar elements exactly as a `vector<n>`
          // does — and a vector MUST stay admitted, since that is the type a
          // literal list of numbers (`[5, 10]`) carries.
          //
          // The scalars fold into the point's COMPONENTS rather than being
          // dropped: `list<tuple<integer, integer>>` times a list of reals has
          // real components (`[(3,4)]·[0.5] = [(1.5, 2)]`), so echoing the
          // point list's type verbatim would claim integer components the
          // value contradicts. `absorbScalarsIntoCells` performs the widening
          // — the same helper, and the same reason, as the single-collection
          // branch above.
          //
          // A list of rows of points (`list<list<tuple<…>>>`) beside a list
          // of numbers is typed the same way: the broadcast pairs each row of
          // points with one number, which scales every point of the row, so
          // the cells of the product are points
          // (`[[(1, 2), (3, 4)], [(5, 6)]]·[2, 3]` is
          // `[[(2, 4), (6, 8)], [(15, 18)]]`). A matrix of numbers, or a
          // plain nested list of numbers (`[[1, 2], [3]]`), is admitted beside
          // such rows when it has no more levels than the point collection
          // has above its points: each point is then paired with one number.
          // Without this, the widen below joined the rows of points and the
          // numbers into one element type (`list<integer | list<tuple<…>>>`),
          // and the broadcast lift wrapped that type in one more list, a type
          // that does not hold the value.
          const tupleCollections = collectionOps.filter((x) =>
            typeCouldBeNestedNumericTupleCollection(x.type)
          );
          // The number of list levels above the points of the point
          // collection, or `undefined` when it cannot be read (a union, or a
          // tensor of unknown rank).
          const pointRank = (t: Type): number | undefined => {
            let x = resolveTypeAlias(t);
            let rank = 0;
            for (let depth = 0; depth < 8; depth++) {
              if (
                typeof x !== 'object' ||
                (x.kind !== 'list' && x.kind !== 'indexed_collection') ||
                (x.kind === 'list' && x.dimensions === null)
              )
                return undefined;
              rank +=
                x.kind === 'list' && x.dimensions ? x.dimensions.length : 1;
              const element = resolveTypeAlias(x.elements);
              if (typeof element === 'object' && element.kind === 'tuple')
                return rank;
              x = element;
            }
            return undefined;
          };
          const pointsRank =
            tupleCollections.length === 1
              ? (pointRank(tupleCollections[0].type) ?? 1)
              : 1;
          const scalarSiblings: Type[] = [];
          // A sibling of numbers with more levels than the point collection
          // has above its points (`A: list<matrix<number>>` beside
          // `Q: list<list<tuple<…>>>`): see the `deeperSibling` branch below.
          let deeperSibling = false;
          const siblingsAreRank1Scalars =
            tupleCollections.length === 1 &&
            collectionOps.every((x) => {
              if (x === tupleCollections[0]) return true;
              // Walk down the levels of the sibling to its leaves. The
              // number that scales a point is a leaf of the sibling: a
              // number of a vector, a cell of a matrix, or a number of a
              // plain nested list that is not a matrix
              // (`list<list<integer>>`, such as `[[1, 2], [3]]`). The
              // sibling is admitted only when its leaves are numbers and
              // it has no more levels than the point collection has above
              // its points. A tensor of unknown rank has the element type
              // `U | tensor<U>`, which has no element type of its own, so
              // the walk stops on it and its leaves are not numbers.
              let el: Type = x.type;
              let depth = 0;
              for (;;) {
                const next = collectionElementTypeOf(resolveTypeAlias(el));
                if (next === undefined) break;
                depth += 1;
                // A list type that names itself through an alias has no
                // leaves.
                if (depth > 8) return false;
                el = next;
              }
              if (depth === 0 || !factsOf(el).belowNumber) return false;
              if (depth > pointsRank) {
                deeperSibling = true;
                return false;
              }
              scalarSiblings.push(el);
              return true;
            });
          // The SCALAR factors beside the collections scale every cell too:
          // `[1, 2]·[3, 4]·(1/3)` is `[1, 8/3]`, so they widen the cell type
          // as in the single-collection branch above. Without them the
          // product was typed `vector<integer^2>`. A factor whose number
          // type is not declared contributes `number`, as in that branch.
          const scalarFactors = ops.filter((x) => !collectionOps.includes(x));
          const scalarTypes =
            scalarFactorCellTypes(scalarFactors, engine) ?? [];
          if (siblingsAreRank1Scalars)
            return BoxedType.forResult(
              withFloatRationalCellsAsReal(
                ops,
                absorbScalarsIntoCells(tupleCollections[0].type, [
                  ...scalarSiblings,
                  ...scalarTypes,
                ])
              ),
              engine._typeResolver
            );
          // A sibling of numbers with more levels than the point collection
          // has above its points: the broadcast pairs the elements of the
          // collections, so each element of the product is the product of
          // the paired elements, typed by this handler. `A · Q` with
          // `A: list<matrix<number>>` and `Q: list<list<tuple<…>>>` pairs a
          // matrix with a row of points, a matrix of points, so the product
          // is a list of matrices of points. The elements of a list with
          // dimensions are its rows; a tensor of unknown rank has no element
          // type of its own, so it is not read here.
          //
          // This is read only for ONE collection of numbers beside the
          // points. With two or more, the value path multiplies them first
          // (a matrix product when their shapes say so), so their elements
          // are not paired (`P · B · w` is `(B · w) · P`): such a product
          // keeps the join below (CE-3613).
          //
          // `describeType` keeps no literal, so a float literal with an
          // integer value (`1.0`) is widened on the operands as written.
          if (deeperSibling && collectionOps.length === 2) {
            const elements = collectionOps.map((x) => {
              const t = resolveTypeAlias(x.type);
              return typeof t === 'object' &&
                t.kind === 'list' &&
                t.dimensions !== null
                ? collectionElementTypeOf(t)
                : undefined;
            });
            if (elements.every((t) => t !== undefined)) {
              const element = derive(
                'Multiply',
                ops.map((x) => {
                  const i = collectionOps.indexOf(x);
                  return i < 0 ? x : describeType(elements[i]!);
                })
              );
              if (element !== undefined)
                return BoxedType.forResult(
                  withFloatRationalCellsAsReal(ops, {
                    kind: 'list',
                    elements: element,
                  }),
                  engine._typeResolver
                );
            }
          }
          // A product of vectors and matrices with a matrix factor is the
          // matrix product, and its dimensions are those of the matrix
          // product (`matrixProductType()`): `matrix<2x3> · matrix<3x2>` is
          // `matrix<2x2>`, not the join `matrix<2x3> | matrix<3x2>`.
          const collectionTypes = collectionOps.map((x) => x.type);
          const matrixProduct = matrixProductTypes(collectionTypes);
          // Two known dimensions that do not agree: the value is the
          // `incompatible-dimensions` error of the matrix product.
          if (matrixProduct !== undefined)
            return BoxedType.forResult(
              widen(
                ...matrixProduct.products.map((product) =>
                  withFloatRationalCellsAsReal(
                    ops,
                    absorbScalarsIntoCells(product, scalarTypes, {
                      combinesCells: true,
                    })
                  )
                ),
                ...(matrixProduct.mismatch ? (['error'] as Type[]) : [])
              ),
              engine._typeResolver
            );
          // Lists of numbers of different ranks, one of them a plain list: the
          // matrix product, the element-wise product, or both
          // (`mixedRankProductTypes()`). The union is built with
          // `reduceType`, because `widen` joins two lists of different ranks
          // into one list of `number | list<number>`.
          const mixedRank = mixedRankProductTypes(
            collectionTypes.map((t) => broadcastSiblingType(t)),
            collectionTypes.map((t) => unionHasGenuineScalarBranch(t))
          );
          if (mixedRank !== undefined)
            return BoxedType.forResult(
              reduceType({
                kind: 'union',
                types: mixedRank.map((product) =>
                  withFloatRationalCellsAsReal(
                    ops,
                    absorbScalarsIntoCells(product, scalarTypes, {
                      combinesCells: true,
                    })
                  )
                ),
              }),
              engine._typeResolver
            );
          // Strip range decorations before the join: a product of two
          // `list<real<-1..>>` operands does not stay above −1
          // (see `stripNumericRanges`). The collections are multiplied cell
          // by cell, which is not closed over `imaginary` (`[i] · [i]` is
          // `[-1]`), so the joined cells are walked even with no scalar
          // factor.
          let joined: Type = widen(
            ...collectionOps.map((x) =>
              stripNumericRanges(broadcastSiblingType(x.type))
            )
          );
          // Lists of numbers of one rank whose join is a union of list types
          // (`list<real>` and `list<infinity | integer | nan>`): the join says
          // that all the elements of the product have the element type of one
          // factor, and `[0.5, 0.5] · [1, ∞]` is `[0.5, ∞]`, in neither. Lists
          // of rank 1 are multiplied element by element, and two lengths
          // that do not agree make the product an error; lists of a higher
          // rank are typed as `listProductTypes()` says. A factor with a
          // scalar arm (`integer | vector<real^2>`) can scale the others.
          const sameRank =
            typeof joined === 'object' &&
            joined.kind === 'union' &&
            tupleCollections.length === 0
              ? sameRankAxes(
                  collectionTypes.map((t) => broadcastSiblingType(t))
                )
              : undefined;
          if (sameRank !== undefined) {
            const scalarArms = collectionTypes.map((t) =>
              unionHasGenuineScalarBranch(t)
            );
            let products: Type[] = [];
            if (sameRank[0].axes.length === 1) {
              const product = combinedListType(sameRank, scalarArms);
              if (product !== undefined) products = [product];
              else if (!scalarArms.every((x) => x))
                return BoxedType.forResult('error', engine._typeResolver);
            } else products = productTypesOfAxes(sameRank, scalarArms) ?? [];
            if (products.length > 0)
              return BoxedType.forResult(
                reduceType({
                  kind: 'union',
                  types: products.map((product) =>
                    withFloatRationalCellsAsReal(
                      ops,
                      absorbScalarsIntoCells(product, scalarTypes, {
                        combinesCells: true,
                      })
                    )
                  ),
                }),
                engine._typeResolver
              );
          }
          // A join that is a union of lists says that every element of the
          // product has the type of the elements of one factor. When a factor
          // has elements of different ranks (`[1, [2, 3]]`), each element of
          // the product is a product of its own, so the arms are joined in
          // the elements: that factor times a list of two matrices is a list
          // of a matrix and a vector. A product of tensors only is not read
          // this way: it stays unevaluated when the ranks do not fit, and the
          // union of the types of the factors is its type. A product with a
          // list of points keeps the join: the admission of a value at a
          // list of points refuses a join of points and numbers in the
          // elements of a row (`list<list<number | tuple<…>> | number>`).
          if (
            typeof joined === 'object' &&
            joined.kind === 'union' &&
            tupleCollections.length === 0 &&
            collectionTypes.some(
              (t) => numberListAxes(broadcastSiblingType(t)) === undefined
            )
          ) {
            const elements = joined.types.map((arm) => {
              const r = resolveTypeAlias(arm);
              return typeof r === 'object' && r.kind === 'list'
                ? collectionElementTypeOf(r)
                : undefined;
            });
            if (elements.every((t) => t !== undefined))
              joined = { kind: 'list', elements: joinedRowType(elements) };
          }
          return BoxedType.forResult(
            withFloatRationalCellsAsReal(
              ops,
              absorbScalarsIntoCells(joined, scalarTypes, {
                combinesCells: true,
              })
            ),
            engine._typeResolver
          );
        }
        // An operand whose collection-ness is not statically visible (a top
        // `unknown` leaf such as an undeclared `h(x)`, or an
        // already-`broadcastable<…>` inner node; an `any`/`value` operand is
        // answered above) makes the product
        // `broadcastable<T>`. Hoisted above the NaN/finiteness early-returns
        // for the same reason as the branch of `addTypeOnTypes`: a
        // broadcastable inner node has no meaningful finiteness, and an `unknown`-typed leaf decides
        // neither NaN-ness nor finiteness. The `imaginary` → `complex`
        // closure (i·i = −1 is real) is applied inside the helper.
        if (ops.some((x) => isPossiblyCollectionTypedOperand(x)))
          return BoxedType.forResult(
            broadcastableResultTypeOfOperands(ops),
            engine._typeResolver
          );
        if (ops.some((x) => provablyNaNOperand(x)))
          return BoxedType.forResult('number', engine._typeResolver);
        // A provably non-finite factor may be visible only in its static
        // TYPE: `Ln(0)` types `+oo | -oo`, as does a symbol declared
        // `+oo | -oo`, and neither has a value to probe.
        // The descriptor's finiteness fact catches them; without
        // it `2·Ln(0)` fell through to the "every operand is finite" tail and
        // claimed `integer` (unsound; the value is −∞).
        if (ops.some((x) => operandNonFiniteNumberOnTypes(x))) {
          // 0 · ±∞ = NaN (indeterminate). With every factor real, NaN is the
          // only value (user decision 2026-09-25: not `number`, which a host
          // reads as possibly complex).
          if (ops.some((x) => operandLiteralValueOnTypes(x) === 0))
            return BoxedType.forResult(
              ops.every((x) => isExtendedRealOperand(x)) ? 'nan' : 'number',
              engine._typeResolver
            );
          // real · ±∞ = ±∞ (a non-finite real); a non-real factor (i, complex)
          // with ∞ gives ~oo or NaN, and a *possibly-zero* finite factor gives
          // NaN (0 · ∞). So every factor must be provably REAL, and every
          // FINITE factor must additionally have a proven non-zero sign.
          //
          // Ruling 2026-08-03: a provably non-finite real factor is implicitly
          // non-zero — `±∞ ≠ 0` is a theorem, so requiring a proven sign of it
          // is redundant (`Ln(0)` has sgn `non-positive`, yet `2·Ln(0) = −∞`).
          // Proven signs are required only of the finite factors. The
          // extended-real requirement stays for EVERY factor,
          // including the non-finite one: proven non-finiteness does
          // not imply real
          // (`~oo` is not finite and is not on the extended real line),
          // and `∞·i = ~oo` must not be claimed `+oo | -oo`.
          if (
            ops.every((x) => {
              if (!isExtendedRealOperand(x)) return false;
              if (operandNonFiniteNumberOnTypes(x)) return true;
              // Value/assumption channel first, then the TYPE channel (a
              // literal's value type, an `assume` range, `Abs`'s `<0..>`).
              return provablyNonZeroSign(x);
            })
          )
            return BoxedType.forResult('+oo | -oo', engine._typeResolver);
          // Extended-real factors with a factor that may be zero: the
          // product is ±∞, or NaN when that factor is zero (0 · ∞). No
          // complex value is possible, so the type is not `number`
          // (user decision 2026-09-25: a host reads `number` as possibly
          // complex).
          if (ops.every((x) => isExtendedRealOperand(x)))
            return BoxedType.forResult('+oo | -oo | nan', engine._typeResolver);
          return BoxedType.forResult('number', engine._typeResolver);
        }
        // A factor that MAY be infinite (`real | signed_infinity`, typed
        // neither finite nor provably infinite) makes the product possibly
        // infinite, and NaN when another factor may be zero (0 · ∞). The
        // finite tiers below must not claim it. With every factor on the
        // extended real line, the product is too, since no complex value can
        // arise (user decision 2026-09-25); otherwise it is `number`. The
        // `nan` arm is added when one factor may be infinite and a DIFFERENT
        // factor may be zero: `2y` and `y·p` with `p > 0` are never NaN.
        const mayBeInfinite = (x: OperandDescriptor) =>
          isSubtype(x.type, 'number') && !isSubtype(x.type, 'complex');
        if (ops.some(mayBeInfinite)) {
          if (!ops.every((x) => isExtendedRealOperand(x)))
            return BoxedType.forResult('number', engine._typeResolver);
          const mayBeNaN = ops.some(
            (x, i) =>
              mayBeInfinite(x) &&
              ops.some((y, j) => j !== i && !provablyNonZeroSign(y))
          );
          return BoxedType.forResult(
            mayBeNaN
              ? EXTENDED_REAL_OR_NAN_PRODUCT_TYPE
              : EXTENDED_REAL_PRODUCT_TYPE,
            engine._typeResolver
          );
        }
        // From here every operand is finite (no `isFinite === false`).
        // The all-real tiers get an interval refinement (interval
        // MULTIPLICATION over the operands' ranged types — the
        // interval-arithmetic half of ROADMAP "Ranged types…", plan doc
        // `docs/plans/2026-08-27-interval-arithmetic-result-types.md`):
        // `x · y` under `assume(x > 2); assume(y > 3)` types
        // `real<6..>`. The claim aborts if any operand carries no
        // interval, and attaches only to the NaN-free tier chosen here.
        const refineMul = (tier: Type): Type =>
          attachInterval(
            tier,
            foldIntervalsOfTypes(
              ops.map((x) => x.type),
              mulIntervals
            )
          );
        if (ops.every((x) => factsOf(x.type).integer))
          return BoxedType.forResult(
            refineMul('integer'),
            engine._typeResolver
          );
        // The `rational` test must come before the `real` one: every rational
        // operand is also real, so in the other order a product of rationals
        // was typed `real`, and a broadcast element typed by this handler
        // (the lazy `Map` of `2k` over a list of rationals) disagreed with
        // the `rational` cells of the eager list.
        // A float literal factor makes a float product (`(1/3)·4.0`),
        // typed `real` rather than `rational`.
        if (ops.every((x) => factsOf(x.type).rational))
          return BoxedType.forResult(
            refineMul(rationalTierOf(ops)),
            engine._typeResolver
          );
        if (ops.every((x) => isExtendedRealOperand(x)))
          return BoxedType.forResult(refineMul('real'), engine._typeResolver);

        // Real × pure-imaginary products: at least one factor is typed
        // `imaginary` and every other factor is provably real. Since
        // i² = −1, the imaginary factors pair up:
        // - even count → the product is real;
        // - odd count → the product is pure imaginary *iff it is non-zero*.
        //   In the lattice `imaginary` is a *pure* imaginary number,
        //   disjoint from the real chain (`imaginary ∩ real = nothing`,
        //   see `subtype.ts` / type-lattice tests), so 0 — which is real —
        //   is NOT an `imaginary` value. We may only claim `imaginary`
        //   when every real factor is provably non-zero (`imaginary`-typed
        //   factors are non-zero by type); otherwise the sound answer is
        //   `complex` (e.g. `x·i` with real x ∋ 0 may be 0, which
        //   is not `imaginary`).
        const isImaginary = (x: OperandDescriptor) => factsOf(x.type).imaginary;
        const imaginaryCount = ops.filter(isImaginary).length;
        if (
          imaginaryCount > 0 &&
          ops.every((x) => isImaginary(x) || isExtendedRealOperand(x))
        ) {
          if (imaginaryCount % 2 === 0)
            return BoxedType.forResult('real', engine._typeResolver);
          if (ops.every((x) => isImaginary(x) || provablyNonZeroSign(x)))
            return BoxedType.forResult('imaginary', engine._typeResolver);
          return BoxedType.forResult('complex', engine._typeResolver);
        }

        // A product of finite complex factors is itself a finite complex
        // number (e.g. `√2·(1+i)`): claim `complex` rather than the
        // complex-unaware top type `number`.
        if (ops.every((x) => factsOf(x.type).complex))
          return BoxedType.forResult('complex', engine._typeResolver);

        return BoxedType.forResult('number', engine._typeResolver);
      },
      // @fastpath: canonicalization is done in the function
      // makeNumericFunction().
      //
      sgn: (ops) => {
        if (ops.some((x) => x.sgn === undefined || x.isExtendedReal === false))
          return undefined;
        if (ops.some((x) => x.isSame(0)))
          return ops.every((x) => x.isFinite)
            ? 'zero'
            : ops.some((x) => provablyNonFiniteNumber(x))
              ? 'unsigned'
              : undefined;
        if (
          ops.some(
            (x) => x.isFinite === undefined || provablyNonFiniteNumber(x)
          ) &&
          ops.some((x) => {
            const s = x.sgn;
            return s !== 'positive' && s !== 'negative' && s !== 'not-zero';
          })
        )
          return undefined;
        if (ops.every((x) => x.isPositive || x.isNegative)) {
          let sumNeg = 0;
          ops.forEach((x) => {
            if (x.isNegative) sumNeg++;
          });
          return sumNeg % 2 === 0 ? 'positive' : 'negative';
        }
        if (ops.every((x) => x.isNonPositive || x.isNonNegative)) {
          // An even number of non-positive factors gives a non-NEGATIVE
          // product (all factors non-negative → product ≥ 0).
          let sumNeg = 0;
          ops.forEach((x) => {
            if (x.isNonPositive) sumNeg++;
          });
          return sumNeg % 2 === 0 ? 'non-negative' : 'non-positive';
        }
        if (
          ops.every(
            (x) =>
              x.sgn === 'not-zero' ||
              x.sgn === 'positive' ||
              x.sgn === 'negative'
          )
        )
          return 'not-zero';
        return undefined;
      },
      evaluate: (ops, { numericApproximation, engine, expression }) => {
        // Ellipsis fold barrier: a `Multiply` with a direct
        // `ContinuationPlaceholder` operand is a notational object; leave it
        // unchanged rather than multiplying across the elided terms.
        if (ops.some((x) => isContinuationOperand(x))) return undefined;
        // `Multiply` is `lazy`, so the driver did NOT evaluate the operands —
        // this loop is the (single) operand evaluation, not a re-evaluation.
        // Under a numeric approximation the operands are evaluated
        // numerically, for the reasons given in `Add`. A factor of a cell
        // product of a tensor that is already a value (a cell of the
        // evaluated tensor) is not evaluated again
        // (`cellProductOperandIsValue()`). When an operand can have a side
        // effect, the form of each operand that may be read again is
        // recorded at its turn (`ReadAgainForms`, CE-2068).
        const again = readOnceForms(ops, numericApproximation);
        const notNumber = again !== undefined && hasOperandNotTypedNumber(ops);
        // A loop, not `ops.map()`, for the reason given in `Add`.
        const evaluated: Expression[] = [];
        const endRecord = recordPendingValues(engine, evaluated);
        try {
          for (let i = 0; i < ops.length; i++) {
            const x = ops[i];
            if (!numericApproximation) {
              evaluated.push(
                cellProductOperandIsValue(expression, x) ? x : x.evaluate()
              );
              continue;
            }
            // The cells of a selection (`Filter`) are computed from its exact
            // elements, so that each one is rounded once.
            const value = withExactElements(
              x.evaluate({ numericApproximation: true })
            );
            if (recordReadOnceForm(again, ops, i, value, notNumber))
              again![i] = x.evaluate();
            evaluated.push(value);
          }
        } finally {
          endRecord?.();
        }
        if (evaluated.some((x) => containsContinuationOperand(x)))
          return mulAroundFoldBarriers(ops, evaluated, {
            numericApproximation,
            engine,
            expression,
            again,
          });
        // A type error that names the value of an operand records that
        // operand, for the frame of the error (`recordRefusedOperand()`).
        return recordRefusedOperand(
          mulEvaluatedOperands(ops, evaluated, {
            numericApproximation,
            engine,
            expression,
            again,
          }),
          ops,
          evaluated
        );
      },
      // The asynchronous twin of `evaluate`: each held operand is evaluated
      // with `evaluateAsync`, in order, so that a long operand (a `Sum` over
      // many terms) yields to the event loop and honours the abort signal; the
      // synchronous handler ran it to the end (GitHub issue #392). The fold
      // of the values is the same (`mulEvaluatedOperands()`).
      evaluateAsync: async (
        ops,
        {
          numericApproximation,
          engine,
          expression,
          signal,
          effects,
          _contextStack,
          _precisionWindow,
        }
      ) => {
        if (ops.some((x) => isContinuationOperand(x))) return undefined;
        const { values: evaluated, again } = await evaluateOperandsAsync(ops, {
          numericApproximation,
          engine,
          signal,
          effects,
          _contextStack,
          _precisionWindow,
        });
        // The fold runs after the `await`s: it evaluates again (a conditional
        // operand, the exact operands), and a synchronous evaluation after an
        // `await` must run with this evaluation's registry and context stack
        // (`docs/EFFECTS-MODEL.md`, rule 3 for an asynchronous handler).
        return runWithEvaluationEffects(
          engine,
          effects,
          () =>
            evaluated.some((x) => containsContinuationOperand(x))
              ? mulAroundFoldBarriers(ops, evaluated, {
                  numericApproximation,
                  engine,
                  expression,
                  again,
                })
              : recordRefusedOperand(
                  mulEvaluatedOperands(ops, evaluated, {
                    numericApproximation,
                    engine,
                    expression,
                    again,
                  }),
                  ops,
                  evaluated
                ),
          _contextStack,
          _precisionWindow
        );
      },
    },

    Negate: {
      evaluateMod: negateModHook,
      description: 'Additive Inverse',
      wikidata: 'Q715358',
      complexity: 2000,
      // Numeric tuples negate component-wise (`negate`), and the type handler
      // passes a collection operand's own type through — the generic
      // broadcast machinery must not fan the tuple out or re-wrap the type.
      broadcastExemptions: ['tuples', 'collection-result'],
      // Negation is TOTAL on the extended complex plane: every finite
      // complex number has an additive inverse, `−(±∞) = ∓∞`, and
      // `−~oo = ~oo` (an unsigned infinity is its own negation). So there
      // is no off-carrier point, no domain condition, and no error this
      // declaration adds — `partiality: 'total'`. `NaN` propagates,
      // declared explicitly because the extended carrier is not a subtype
      // of `complex`, so the policy derived from the signature would be
      // `reject` (see `docs/ERROR-MODEL.md` §4). With every parameter
      // numeric, the missing-value behavior now DERIVES to `propagate`
      // (`resolvedMissingBehavior`, boxed-operator-definition.ts), so the
      // former explicit `missingBehavior: 'propagate'` declaration — which
      // the old `(value) -> value` signature needed, since a `value`
      // carrier derives `pass-through` — is no longer written here;
      // `Negate(Missing)` still yields `NaN`.
      //
      // The hot box route runs `checkNumericArgs` once in
      // `makeNumericFunction()` and bypasses the definition handler and its
      // post-handler signature seam. That fast path is also what admits a
      // value of a kind (a quantity, a measurement), by the rule of the
      // arithmetic operators (`checkNumericArgs` with the `negate` hook): its
      // type is disjoint from this carrier. The handler below remains the
      // guarded generic fallback for routes that do reach the definition.
      //
      // That handler folds a literal `NaN` operand to `NaN` at
      // canonicalization (through `.neg()`), rather than letting the node
      // survive to the propagation gate as `Power`/`Multiply`/`Add` do.
      // The fold is kept for the reason `canonicalDivide` keeps its own
      // (see the note there): the carrier has no off-carrier point, so no
      // enforcement seam is being bypassed, the folded literal types more
      // sharply than the unfolded node, and the folded value is exactly
      // what the gate would answer.
      signature: '(broadcastable<complex | infinity>) -> number',
      examples: ['-(x - 1)'],
      nanBehavior: 'propagate',
      partiality: 'total',
      // The echo must REFLECT any range the operand type carries: `−|x|`
      // echoing `real<0..>` verbatim claimed a sign the value contradicts.
      // Ranges reflect about zero, tiers are their own negation
      // (`negateNumericType`).
      // A transparent alias of a SHAPE is unfolded before the echo, so `-L`
      // for `L: nums` (an alias of `list<number>`) is `list<number>` — the
      // alias policy of the broadcast lift — while a scalar alias keeps its
      // name when its negation is its definition (`-m` for `m: meters` is
      // `meters`, like `m + 1`) and is reflected otherwise (`-b` for
      // `b: Byte`, an alias of `integer<0..255>`, is `integer<-255..0>`). A
      // function or string arm of a union operand is dropped first, as for `Add`
      // (`withoutNonArithmeticArms`): a negation never yields one.
      type: ([x], context) =>
        BoxedType.forResult(
          // The negation of a kind value: the cell type from the
          // `resultType` hook of its kind type (`residueShapedResultType()`).
          isKindOperand(x, context.engine)
            ? residueShapedResultType(
                [x],
                context.engine,
                ([y]) =>
                  negateNumericType(
                    resolveShapedTypeAlias(withoutNonArithmeticArms(y).type)
                  ),
                'Negate'
              )
            : negateNumericType(
                resolveShapedTypeAlias(withoutNonArithmeticArms(x).type)
              ),
          context.engine._typeResolver
        ),
      sgn: ([x]) => oppositeSgn(x.sgn),
      // The canonical form is the one `makeNumericFunction` (`box.ts`) also
      // computes by name. See `numericCanonicalHandler`.
      canonical: numericCanonicalHandler('Negate'),
      evaluate: ([x], { numericApproximation, engine, expression }) => {
        // Non-lazy: `x` is already evaluated by the driver.
        const nonNumeric = nonNumericOperandError(engine!, [x], 'Negate');
        if (nonNumeric !== undefined) return nonNumeric;
        // A tuple with a list coordinate is data, not a point: arithmetic
        // over it is an error (see `listCoordinateTupleOperandError`).
        const listTuple = listCoordinateTupleOperandError(engine!, [x]);
        if (listTuple !== undefined) return listTuple;
        const evalX = x;
        // The negation of a kind value (a residue class) is the answer of
        // the `negate` hook of its kind, or it stays unevaluated.
        if (holdsKindValue(evalX)) {
          const negated = kindOperation(
            engine,
            'negate',
            [evalX],
            writtenOperands(expression, 1),
            numericApproximation === true
          );
          if (negated !== undefined) return negated;
          // The negation of a sum or product that holds a kind value is
          // distributed by `neg()`, then evaluated, so that each negated
          // kind value goes to the `negate` hook of its kind and the terms
          // go to the `add` hooks: `-(x + c)` is `-x + (-c)`, with `-c` the
          // class `-c`.
          const r = evalX.neg();
          if (isFunction(r, 'Add') || isFunction(r, 'Multiply'))
            return numericApproximation ? r.N() : r.evaluate();
          return isFunction(r, 'Negate') && r.op1 === evalX ? undefined : r;
        }
        const neg = evalX.neg();
        // If the operand only became a collection (vector/matrix) *after*
        // evaluation — e.g. `Negate(Multiply(A, B))` — the broadcast path was
        // skipped (the raw operand wasn't yet a collection), leaving an
        // undistributed `Negate(matrix)`. A later matrix `Add`/`Subtract` would
        // then misclassify it as a scalar and broadcast it over the other
        // matrix, producing a bogus higher-rank result. Evaluating the negation
        // distributes it element-wise. (Guarded so symbolic scalars like
        // `Negate(a)` don't recurse — and, via the `Negate`-operator check, so
        // a symbolic collection the negation could NOT distribute over doesn't
        // either: for e.g. a `Range` with symbolic bounds, `neg()` returns
        // `Negate(Range(…))` unchanged, and re-evaluating it would re-enter
        // this handler with the same operand, recursing without progress.)
        // A tuple is not a collection, and `neg()` negates it component by
        // component too (`(1, Missing)` gives `(-1, -Missing)`).
        return (evalX.isIndexedCollection || isFunction(evalX, 'Tuple')) &&
          !isFunction(neg, 'Negate')
          ? neg.evaluate()
          : neg;
      },
    },

    Measurement: {
      description: 'A nominal value carrying a 1σ absolute uncertainty.',
      complexity: 1200,
      lazy: true,
      // A measurement is a value of the VALUE KIND `measurement`
      // (`MEASUREMENT_ARITHMETIC`, `measurement-arithmetic.ts`): an opaque
      // type, admitted where a number is admitted, with its own arithmetic
      // and order. `docs/plans/2026-10-26-value-kinds.md`, section 4.7.
      signature: '(value: value, uncertainty: value) -> measurement',
      arithmetic: MEASUREMENT_ARITHMETIC,
      // Two measurements, or a measurement and a value, are equal when their
      // nominals are (`measurementEq()`); `Equal` asks it when the order
      // (`compare`) has no answer, as for a complex nominal.
      eq: (a, b) => measurementEq(a, b),
      examples: [
        'Measurement(9.81, 0.02)',
        'N(Measurement(5, 0.2) * Measurement(3, 0.4))',
      ],
      parameters: {
        value: {
          description: 'The nominal value.',
          sample: '9.81',
        },
        uncertainty: {
          description:
            'The 1σ absolute uncertainty; its sign is dropped, and 0 gives the nominal value alone.',
          sample: '0.02',
        },
      },
      canonical: (args, { engine: ce }) => {
        if (args.length !== 2) return ce.error('incompatible-type');
        const value = args[0].canonical;
        const error = args[1].canonical;
        // An enclosure is neither a nominal value nor an uncertainty: it is
        // refused (`refusedEnclosureOperands()`).
        const refused = refusedEnclosureOperands(ce, 'Measurement', [
          value,
          error,
        ]);
        if (refused !== undefined) return refused;
        // A zero (or absent) error collapses to the exact value (decided
        // 2026-07-07: zero error is an exact value).
        if (error.isSame(0)) return value;
        // Dimensional-consistency repair. `5.1 \pm 0.2\,\mathrm{cm}` parses
        // with the unit attached to the error term only: unit juxtaposition
        // binds during primary parsing, tighter than any infix, so no `\pm`
        // precedence can prevent it. A dimensionless value with a dimensioned
        // error (or vice versa) is not a meaningful measurement — the unit
        // scopes over the whole measurement:
        //   Measurement(v, Quantity(e, u)) → Quantity(Measurement(v, e), u)
        //   Measurement(Quantity(v, u), e) → Quantity(Measurement(v, e), u)
        // (Both operands Quantity — an error in a different unit than the
        // value — is left as written; propagation handles conversion.)
        if (
          isQuantity(error) &&
          !isQuantity(value) &&
          value.type.matches('number') &&
          error.op1.type.matches('number')
        ) {
          return ce._fn('Quantity', [
            ce._fn('Measurement', [value, error.op1.abs()]),
            error.op2,
          ]);
        }
        if (
          isQuantity(value) &&
          error.type.matches('number') &&
          value.op1.type.matches('number')
        ) {
          return ce._fn('Quantity', [
            ce._fn('Measurement', [value.op1, error.abs()]),
            value.op2,
          ]);
        }
        // The error is a 1σ absolute magnitude: canonicalize to |error|.
        return ce._fn('Measurement', [value, error.abs()]);
      },
      // Both operands are evaluated, and nothing else is read of them.
      evaluatesOperands: true,
      evaluate: (ops, { numericApproximation, engine: ce }) => {
        const value = numericApproximation ? ops[0].N() : ops[0].evaluate();
        const error = numericApproximation ? ops[1].N() : ops[1].evaluate();
        // An operand whose value is an enclosure (a symbol `v: value`
        // assigned one after the measurement was boxed) is refused, as at
        // boxing.
        const refused = refusedEnclosureOperands(ce, 'Measurement', [
          value,
          error,
        ]);
        if (refused !== undefined) return refused;
        if (error.isSame(0)) return value;
        return ce._fn('Measurement', [value, error.abs()]);
      },
    },

    PlusMinus: {
      description: 'Plus or Minus',
      wikidata: 'Q260387',
      complexity: 1200,
      // The value is the list `[p - q, p + q]`, so each element has the
      // type of that difference or sum, not the type of an operand:
      // `PlusMinus(3, 0.5)` is `[2.5, 3.5]`, of type `vector<real^2>`, the
      // type of that list literal. A list, not a tuple: every element-wise
      // operation maps over the two branches (`2^{\pm 1}`), and a sum with a
      // number adds it to each (`(a \pm b) + c`). The handler derives the
      // type; the declared result is the bound that applies when it
      // declines. An operand may be a collection, which the two arithmetic
      // operators broadcast over.
      signature: '(value, value) -> list',
      type: (ops, context) => {
        const lower = context.derive('Subtract', ops);
        const upper = context.derive('Add', ops);
        if (lower === undefined || upper === undefined) return undefined;
        // An operand that the arithmetic refuses (a tuple) makes the value
        // an error, not a list of errors.
        if (lower === 'error' || upper === 'error')
          return context.engine.type('error');
        // Branches that are lists make a list of two lists
        // (`list<vector<integer^2>>` for `PlusMinus([1, 2], 1)`), with no
        // claim of a matrix shape: the lengths of two list branches are not
        // compared here.
        return BoxedType.forResult(
          cellListType(
            widenElementTypes([
              plusMinusElementType(ops, lower),
              plusMinusElementType(ops, upper),
            ]),
            [2],
            kindTypeNames(context.engine)
          ),
          context.engine._typeResolver
        );
      },
      examples: ['PlusMinus(1, 0.1)'],
      canonical: (args, { engine: ce }) => {
        args = checkNumericArgs(ce, 'PlusMinus', args);
        if (args.length === 0) return ce.error('missing');
        // `q` stays as written: `PlusMinus(p, q)` is the list
        // `[p - q, p + q]` for every `q`, so two signs in one formula pair
        // their branches in order even when a symbolic `q` is negative.
        return ce._fn('PlusMinus', [args[0], args[1]]);
      },
      // Complete precondition: the evaluate handler has no decline path — a
      // valid `PlusMinus` always builds the `[x - y, x + y]` list, symbolic
      // operands included. (An arity/type error makes the instance invalid,
      // which `isEnumerableCollection` rejects before consulting this.)
      canEnumerate: () => true,
      // The branches are built by `Subtract` and `Add`, not by `x.add()`:
      // the operators keep an exact value (`-1 \pm \sqrt{5}` is
      // `[-1 - √5, -1 + √5]`) and map over a list operand.
      evaluate: ([x, y], { engine, numericApproximation }) =>
        engine.function('List', [
          engine
            .function('Subtract', [x, y])
            .evaluate({ numericApproximation }),
          engine.function('Add', [x, y]).evaluate({ numericApproximation }),
        ]),
    },

    Power: {
      evaluateMod: powerModHook,
      description: [
        'Exponentiation: raise a base to a power.',
        'A finite base to the power 0 is 1, the base 0 included: 0^0 is 1, as',
        'in a power series or a polynomial written from the term of degree 0.',
        'An infinite base to the power 0, 1 to an infinite power and 0 to a',
        'negative power are not numbers: NaN, NaN and ComplexInfinity.',
      ],
      keywords: ['exponent', 'exponentiation'],
      wikidata: 'Q33456',
      complexity: 3500,
      // The signature declares, PER SLOT, exactly the points where the
      // power has a value (ruled 2026-09-01):
      // - The BASE admits the finite complex numbers, the signed
      //   infinities (`(+∞)^2 = +∞`), and `~oo` — a positive power of
      //   `~oo` is `~oo` and a negative power is 0 in every direction of
      //   approach, so those values are genuine (`(~oo)^-1 = 0`, agreeing
      //   with the `Divide` route's `1/~oo`).
      // - The EXPONENT excludes `~oo`: `b^z` has no value at `z = ~oo`
      //   for ANY base — the result depends on the direction of approach
      //   in every case — so `2^~oo`, `0^~oo`, `(~oo)^~oo`, and
      //   `Exp(~oo)`/`Exp2(~oo)` (which canonicalize to `Power`) are
      //   incompatible-type errors. Indeterminate FORMS between admitted
      //   operands keep their NaN value (`1^∞`, `(±∞)^0`); `0^0` is `1`.
      // A PROVABLE violation errors at boxing, through the validation
      // seam that checks a `canonical`-handler head against its
      // declaration; a violation only a VALUE reveals surfaces at
      // evaluation, inside the `evaluate` handler below, which is the
      // enforcement seam for it — the same arrangement as the
      // trigonometric heads' factory (`trigFunction`, trigonometry.ts).
      // `canonicalPower` deliberately leaves the off-carrier points
      // unfolded so the node survives to that seam. `NaN` in either slot
      // propagates (declared explicitly: these extended carriers are not
      // subtypes of `complex`, so the policy derived from the signature
      // would be `reject` — see `docs/ERROR-MODEL.md` §4). The RESULT
      // stays the wide `number`, and the per-call sharpness lives in the
      // type handler below.
      signature:
        '(broadcastable<complex | infinity>, broadcastable<complex | signed_infinity>) -> number',
      examples: ['[2^10, 2^(1/2), x^2 * x^3]'],
      nanBehavior: 'propagate',
      type: (ops, context) =>
        ((): BoxedType | undefined => {
          const [base, exp] = ops;
          // A power that holds a residue class, in its base or in its
          // exponent, is not a number.
          if (ops.some((x) => isKindOperand(x, context.engine)))
            return BoxedType.forResult(
              residueShapedResultType(
                ops,
                context.engine,
                (o) => context.derive('Power', o),
                'Power'
              ),
              context.engine._typeResolver
            );
          // A proven-NaN operand: decline, so the framework's proven-NaN arm
          // answers the sharp `nan` from the propagate policy (the
          // `Sqrt`/`Erf` precedent).
          if (provablyNaNOperand(base) || provablyNaNOperand(exp))
            return undefined;
          // A base or an exponent typed `any` or `value` (a declared
          // symbol, a call typed so) may be a tuple or a list, and so may
          // the power (`(1, 2)^2` is `(1, 4)`, `2^{(1, 2)}` is `(2, 4)`):
          // it takes that type (see `unrefinedTopTypeOfOperand`).
          const topOperand = unrefinedTopTypeOfOperands(ops);
          if (topOperand !== undefined)
            return BoxedType.forResult(
              topOperand,
              context.engine._typeResolver
            );
          // A non-finite base or exponent can produce ±∞ *or* NaN — `0^∞`,
          // `∞^0`, `1^∞`, `i^∞`, `∞^i` are all indeterminate. Only a
          // *non-negative real* base raised to a *positive finite real* exponent
          // is guaranteed non-finite (`(+∞)^2 = +∞`); everything else widens to
          // the top type (the old `+oo | -oo` ignored the NaN forms).
          // `=== true` (not truthiness): an operand whose finiteness the
          // descriptor cannot decide must not be treated as non-finite.
          // Sign reads combine the value channel with the TYPE channel
          // (`operandSgn`): a literal's sign travels in its handler-visible
          // type, and `assume(x > 0)` travels in the symbol's refined type.
          const baseSgn = operandSgnOnTypes(base);
          const expSgn = operandSgnOnTypes(exp);
          const extended = extendedPowerType(
            base,
            exp,
            baseSgn,
            expSgn,
            context
          );
          if (extended !== undefined)
            return BoxedType.forResult(extended, context.engine._typeResolver);
          if (
            operandNonFiniteNumberOnTypes(base) ||
            operandNonFiniteNumberOnTypes(exp)
          ) {
            if (
              nonNegativeSign(baseSgn) === true &&
              exp.facts.finite === true &&
              positiveSign(expSgn) === true &&
              operandNonFiniteNumberOnTypes(base)
            )
              return BoxedType.forResult(
                '+oo | -oo',
                context.engine._typeResolver
              );
            return BoxedType.forResult('number', context.engine._typeResolver);
          }
          // `0` raised to a power that is not positive is `1` (`0^0`) or a
          // pole (`0^-k = ±∞`, P0-11: `0^(−0.5) = +∞`).
          if (
            operandLiteralValueOnTypes(base) === 0 &&
            positiveSign(expSgn) !== true
          )
            return BoxedType.forResult('number', context.engine._typeResolver);
          // Interval refinement for a LITERAL positive integer exponent (the
          // ruled first-round scope of the interval-arithmetic plan,
          // `docs/plans/2026-08-27-interval-arithmetic-result-types.md`;
          // exponent ≤ 0 is deferred with `Divide` — the pole story): the
          // base's interval raised per the `powInterval` case table. `even`
          // clamps the lower bound at 0 — sound independently of the
          // interval (an even power is never negative), so a dropped lower
          // bound cannot lose the sign fact the arms below claim.
          const powN = (() => {
            const nv = operandLiteralValueOnTypes(exp);
            // SAFE integers only: every double at or beyond 2⁵³ is even, so
            // the parity-based sign logic in `powInterval` would lie about
            // an exact odd exponent that large. (The literal channel never
            // carries such values today — the exactness gate in
            // `boxed-number.ts` refuses the whole span — but the guard
            // keeps the invariant local.)
            // Any NONZERO safe integer: a negative exponent is the reciprocal
            // of the positive power (`powIntervalSigned`); `n = 0` stays out
            // — the base `0` is the pole guard's business above.
            return nv !== undefined && Number.isSafeInteger(nv) && nv !== 0
              ? nv
              : undefined;
          })();
          // A NEGATIVE literal exponent over a base that may be ZERO is a
          // pole: `0^-2 = ~oo` (the projective infinity, type `infinity`), so
          // the finite `rational`/`real` fallbacks the arms below reach for
          // are unsound there — the same obligation the `Divide` handler
          // meets with `POSSIBLY_ZERO_QUOTIENT_TYPE` (dual-review catch). The
          // base admits zero when its interval does not exclude it AND its
          // sign does not prove it non-zero.
          const negativePoleTier = (): Type | undefined => {
            if (powN === undefined || powN > 0) return undefined;
            const bIv = intervalOfType(base.type);
            if (bIv !== undefined && intervalExcludesZero(bIv))
              return undefined;
            if (provablyNonZeroSign(base)) return undefined;
            return POSSIBLY_ZERO_QUOTIENT_TYPE;
          };
          const refinePow = (
            tier: Type,
            opts?: { clampNonNegative?: boolean; requirePositive?: boolean }
          ): Type | undefined => {
            if (powN === undefined) return undefined;
            const bIv = intervalOfType(base.type);
            if (bIv === undefined) return undefined;
            const p = powIntervalSigned(bIv, powN);
            if (p === undefined) return undefined;
            const iv = finalizeInterval(p);
            if (opts?.clampNonNegative) iv.lo = Math.max(iv.lo, 0);
            if (opts?.requirePositive && !(iv.lo > 0)) return undefined;
            const r = attachInterval(tier, iv);
            return typeof r === 'string' ? undefined : r;
          };
          // `integer ^ (non-negative integer)` stays an integer; a possibly
          // *negative* integer exponent yields a (non-integer) rational
          // (P0-11: `2^-2 = 1/4`). An EVEN exponent adds the sign: x² ≥ 0
          // (and x⁻² ≥ 0) for any real x (ROADMAP "Ranged types should carry
          // sign…", work item 4 — the even-power head).
          // A base that may be 0 with an exponent that may be negative: `0^−k`
          // is the complex infinity `~oo` (`0^−1`, `k^j` at `k = 0, j = −1`),
          // so the finite tiers below are unsound there. The claim is the one
          // `Divide` makes for a divisor that may be zero. A literal exponent
          // is read by `negativePoleTier` in the same way. Only a power that
          // is real otherwise (a non-negative base, or an integer exponent):
          // `x^r` with a possibly negative base may be complex, and the
          // branches below keep the wider claim for it.
          if (
            isExtendedRealOperand(base) &&
            isExtendedRealOperand(exp) &&
            (nonNegativeSign(baseSgn) === true || factsOf(exp.type).integer) &&
            powerMayBePole(base, expSgn)
          )
            return BoxedType.forResult(
              negativePoleTier() ?? POSSIBLY_ZERO_QUOTIENT_TYPE,
              context.engine._typeResolver
            );
          const baseIsInteger = factsOf(base.type).integer;
          const expIsInteger = factsOf(exp.type).integer;
          // The tier of a power that may not be an integer. A float operand
          // makes a float result, and a float that is not an integer is
          // `real`, not `rational`: `2^(−2.0)` and `(1/2)^(3.0)` evaluate
          // to the floats `0.25` and `0.125`. A float result that is an
          // integer (`2^(3.0)` is `8.0`) is an `integer`, as the literal
          // `8.0` is, so the `integer` claims below need no change.
          const quotientTier = (): 'real' | 'rational' =>
            rationalTierOf([base, exp]);
          if (baseIsInteger && expIsInteger) {
            if (nonNegativeSign(expSgn) === true) {
              const even = operandParityIsEven(exp) === true;
              return BoxedType.forResult(
                refinePow('integer', { clampNonNegative: even }) ??
                  (even ? nonNegativeRangeType('integer') : 'integer'),
                context.engine._typeResolver
              );
            }
            {
              // A possibly-negative integer exponent: the quotient tier is
              // `rational`, refined by the reciprocal interval when the
              // literal exponent is known (`x: integer<2<..<3>`, `x^-2`) —
              // unless the base may be zero, a pole.
              const even = operandParityIsEven(exp) === true;
              const tier = quotientTier();
              return BoxedType.forResult(
                negativePoleTier() ??
                  refinePow(tier, { clampNonNegative: even }) ??
                  (even ? nonNegativeRangeType(tier) : tier),
                context.engine._typeResolver
              );
            }
          }
          if (factsOf(base.type).rational && expIsInteger) {
            const even = operandParityIsEven(exp) === true;
            const tier = quotientTier();
            return BoxedType.forResult(
              negativePoleTier() ??
                refinePow(tier, { clampNonNegative: even }) ??
                (even ? nonNegativeRangeType(tier) : tier),
              context.engine._typeResolver
            );
          }
          // A real result needs a non-negative base or an integer exponent;
          // otherwise the result may be complex (e.g. (−2)^0.5).
          if (isExtendedRealOperand(base) && isExtendedRealOperand(exp)) {
            // A provably positive base keeps a positive result — `b^x =
            // e^(x·ln b) > 0` for a real exponent (`Exp` canonicalizes to
            // `Power(e, x)`, so this arm is item 4's `Exp` head); a
            // non-negative base or an even exponent keeps a non-negative one.
            // Same generic-point convention as the plain `real` claims
            // these refine: an operand of unknown finiteness is treated as a
            // finite point.
            if (positiveSign(baseSgn) === true)
              // The refinement must keep the positivity this arm proves, so
              // it only replaces the `& !0` claim when its own lower bound
              // is strictly positive.
              return BoxedType.forResult(
                refinePow('real', { requirePositive: true }) ??
                  positiveRangeType('real'),
                context.engine._typeResolver
              );
            if (nonNegativeSign(baseSgn) === true)
              return BoxedType.forResult(
                negativePoleTier() ??
                  refinePow('real', { clampNonNegative: true }) ??
                  nonNegativeRangeType('real'),
                context.engine._typeResolver
              );
            if (operandParityIsEven(exp) === true)
              return BoxedType.forResult(
                negativePoleTier() ??
                  refinePow('real', { clampNonNegative: true }) ??
                  nonNegativeRangeType('real'),
                context.engine._typeResolver
              );
            if (expIsInteger)
              return BoxedType.forResult(
                negativePoleTier() ?? refinePow('real') ?? 'real',
                context.engine._typeResolver
              );
            // A literal rational exponent `p/q` with an odd denominator
            // takes the real root for a base of either sign (the branch
            // convention of `arithmetic-power.ts`: `(−8)^(2/3) = 4`,
            // `(−32)^(3/5) = −8`), so the value is real; with an even
            // numerator it is the square of a real, thus non-negative. A
            // negative exponent over a base that can be 0 is the pole
            // `0^(−2/3) = ~oo`: the type then admits the infinity
            // (`POSSIBLY_ZERO_QUOTIENT_TYPE`, as for a negative integer
            // exponent; `negativePoleTier()` reads integer exponents only,
            // so the pole is read from the sign of the exponent here).
            const oddDenominator = oddDenominatorExponent(exp);
            if (oddDenominator !== undefined)
              return BoxedType.forResult(
                powerMayBePole(base, expSgn)
                  ? POSSIBLY_ZERO_QUOTIENT_TYPE
                  : oddDenominator.numeratorEven
                    ? nonNegativeRangeType('real')
                    : 'real',
                context.engine._typeResolver
              );
            // A *provably negative* base with an exponent that provably lands on
            // the complex branch (`(−2)^0.3`) is a finite complex value — the
            // `number` default below is true but too coarse for the
            // compiler, which then guesses real and emits NaN. `=== true`, and
            // an exponent whose branch cannot be proven keeps the wider default.
            // (Nested under the `isExtendedReal` guard so a complex-typed base
            // never pays for the extra sign query.)
            if (
              negativeSign(baseSgn) === true &&
              negativeBaseIsComplexBranch(exp, context.engine.precision)
            )
              return BoxedType.forResult(
                'complex',
                context.engine._typeResolver
              );
          }
          // A pure-imaginary base (non-zero by type: `imaginary ∩ real =
          // nothing` in the lattice, and 0 is real) raised to an integer power:
          // (bi)^n = bⁿ·iⁿ, so an even n is real, an odd n is pure imaginary
          // (non-zero since b ≠ 0), and an unknown-parity integer is one of the
          // two — both ⊂ `complex`.
          if (factsOf(base.type).imaginary && expIsInteger) {
            if (operandParityIsEven(exp) === true)
              return BoxedType.forResult('real', context.engine._typeResolver);
            if (operandParityIsOdd(exp) === true)
              return BoxedType.forResult(
                'imaginary',
                context.engine._typeResolver
              );
            return BoxedType.forResult('complex', context.engine._typeResolver);
          }
          // A positive real base raised to a finite complex power is
          // e^(exp·ln base): finite and non-zero, hence a finite complex
          // number (e.g. `e^i`, on the unit circle).
          if (
            isExtendedRealOperand(base) &&
            positiveSign(baseSgn) === true &&
            factsOf(exp.type).complex
          )
            return BoxedType.forResult('complex', context.engine._typeResolver);
          return BoxedType.forResult('number', context.engine._typeResolver);
        })(),
      // The canonical form is the one `makeNumericFunction` (`box.ts`) also
      // computes by name. See `numericCanonicalHandler`.
      canonical: numericCanonicalHandler('Power'),
      sgn: ([a, b]) => {
        //Missing some cases like (-1)^{1/3}
        // A finite, provably non-real base is necessarily nonzero (0 is
        // real), so its finite integer powers are nonzero. A *pure-imaginary*
        // base cycles with period 4: (βi)^p is real with sign (-1)^(p/2) for
        // even integer p, and pure imaginary — hence unsigned — for odd p.
        // The proof is `isExtendedReal === false` (three-valued: a claimed
        // `imaginary` refutes real-ness, a bare `complex` claim is a hedge —
        // `Sqrt(x)` for an `x` of unknown sign, which IS 0 at `x = 0` — and
        // decides nothing). (The two `isFinite` reads are implied by the
        // tier tests beside them — every bare numeric name denotes a finite
        // value — and are kept as an explicit statement of what the rule
        // needs: `β^∞` is 0 for |β| < 1, so neither operand may be
        // infinite.)
        if (
          a.isExtendedReal === false &&
          a.isFinite === true &&
          b.isInteger === true &&
          b.isFinite === true
        ) {
          if (a.type.matches('imaginary')) {
            if (b.isEven === true) {
              const p = b.re;
              if (Number.isSafeInteger(p))
                return (p / 2) % 2 === 0 ? 'positive' : 'negative';
              return 'not-zero';
            }
            if (b.isOdd === true) return 'unsigned';
          }
          return 'not-zero';
        }
        const aSgn = a.sgn;
        const bSgn = b.sgn;
        if (
          a.isExtendedReal === false ||
          b.isExtendedReal === false ||
          a.isNaN ||
          b.isNaN ||
          aSgn === undefined ||
          bSgn === undefined
        )
          return undefined;

        if (a.isSame(0))
          return b.isNonPositive
            ? 'unsigned'
            : b.isPositive
              ? 'zero'
              : undefined;

        if (a.isSame(0) && b.isSame(0)) return 'unsigned';

        // Each rule below reads the sign from a real exponent. An exponent
        // that is not provably real (`isExtendedReal` is `undefined` for an
        // exponent of type `complex`, such as `ln(-3)`, which has a sign
        // `unsigned` and so passes the test above) can rotate a positive
        // base off the real axis, or onto the negative axis:
        // `2^(ln(-3))` is about `-1.22 + 1.76i`, and `2^(ln(-1)/ln 2)` is
        // `-1`. So no sign follows for such an exponent.
        // (Witnesses: `test/compute-engine/evaluation/power-sgn-complex-exponent.test.ts`.)
        if (b.isExtendedReal !== true) return undefined;

        if (a.isNonNegative || (b.numerator.isOdd && b.denominator.isOdd))
          return a.sgn;

        if (b.numerator.isEven && b.denominator.isOdd) {
          if (a.isExtendedReal) {
            const s = a.sgn;
            return s === 'positive' || s === 'not-zero' || s === 'negative'
              ? 'positive'
              : 'non-negative';
          }
          // Non-real bases were handled before the `isExtendedReal === false`
          // bail above; here `a.isExtendedReal` is undefined.
          return !a.isSame(0) ? 'not-zero' : undefined; //already accounted for a.is(0)
        }

        if (
          b.isRational === false ||
          (b.numerator.isOdd && b.denominator.isEven && a.isNonPositive)
        )
          return 'unsigned'; //already account for a>=0

        return undefined;
      },
      // x^n
      // evaluate: (ops) => ops[0].pow(ops[1]),
      evaluate: guardDigitsN(
        ([x, n], { numericApproximation, engine, expression }) => {
          // Non-lazy operator: operands arrive already evaluated by the driver
          // (`_computeValue` step 4/`holdMap`) — do not re-evaluate them.
          // Handler-side re-evaluation re-descends the whole (unmemoized)
          // operand subtree; under nesting that compounded to 2^depth (the
          // 2026-07-19 symbolic-recursion re-walk). Only LAZY operators
          // (`Add`, `Multiply`, `Sum`, …) receive raw operands and own their
          // evaluation.
          const nonNumeric = nonNumericOperandError(engine!, [x, n], 'Power');
          if (nonNumeric !== undefined) return nonNumeric;
          // A tuple with a list coordinate is data, not a point: arithmetic
          // over it is an error (see `listCoordinateTupleOperandError`).
          const listTuple = listCoordinateTupleOperandError(engine!, [x, n]);
          if (listTuple !== undefined) return listTuple;
          // The exponent carrier, enforced at the evaluate seam (see the
          // comment on the signature above): a `~oo` exponent — infinite
          // with no signed direction — is off-carrier, and gets the same
          // incompatible-type error value that boxing validation would have
          // produced. `NaN` is not an error (it propagates), and the signed
          // infinities are admitted values. The BASE slot needs no twin
          // check: its carrier admits every non-finite number. When BOTH
          // conditions hold — `Power(NaN, ~oo)` — the NaN wins: the
          // dispatch-time NaN-propagation gate runs before this handler, so
          // a NaN operand short-circuits the whole application (matching
          // IEEE `pow(NaN, x) = NaN`); this check only ever sees NaN-free
          // operands.
          if (
            isNumber(n) &&
            n.isFinite === false &&
            n.isNaN !== true &&
            n.isPositive !== true &&
            n.isNegative !== true
          )
            return engine!.typeError(POWER_EXPONENT_CARRIER_TYPE, n.type, n);
          const evalBase = x;
          // A power with a kind value (a residue class), in its base or in
          // its exponent, is the answer of the `power` hook of the first kind
          // among the operands that answers, or it stays unevaluated (a
          // negative power of a class with no inverse, a call that is not a
          // class yet, a base with a class inside it): the generic power
          // reads `c^0` as 1 and `(1/c)^{-1}` as `c`. Under `.N()` a hook
          // reads the exact value of an operand through `exact()` (`10^{20}`
          // is not an exact integer as a float).
          if (holdsKindValue(evalBase) || holdsKindValue(n))
            return kindOperation(
              engine!,
              'power',
              [evalBase, n],
              writtenOperands(expression, 2),
              numericApproximation === true
            );
          // Under `.N()`, an exact base raised to a large exact integer `k`: the
          // relative error of the base is multiplied by `|k|`, so the float of
          // `π` at 21 digits gives only 17 correct digits of `π^1000000`. The
          // base is approximated again with `log10(|k|) + 2` more digits
          // (`exactBaseIntegerPower()`).
          if (numericApproximation) {
            const r = exactBaseIntegerPower(expression);
            if (r !== undefined) return r;
          }
          // D2: an inexact (float) base or exponent numericizes even under
          // plain evaluate() — `Power(2, 5.1)` → 34.29…, matching `Cos(5.1)`.
          // `isExactNumber` (not plain `isExact`) additionally protects the
          // exact power path for a Gaussian-integer base still carried by the
          // inexact lane (e.g. built from the machine `i` constant), so
          // `(1+i)^2 = 2i` — WP-2.16. Exact complex literals (since D12-A)
          // are already covered by `isExact`.
          //
          // Under `.N()`, `e^y` for a finite real `y` is `exp(y)`, as in
          // `pow()`. Here the base is recognized from the operand as written
          // (`ExponentialE`): `pow()` recognizes the float of `e` by its
          // identity with `ce.E.N()`, and that float is another object while
          // the handler runs with guard digits, at a raised precision. A user
          // declaration of the name `ExponentialE` with another value is not
          // `e` (`isLibraryConstant()`), so its power is computed by `pow()`.
          if (
            numericApproximation &&
            isFunction(expression) &&
            isLibraryConstant(expression.op1, 'ExponentialE') &&
            isNumber(x) &&
            x.re > 2.718 &&
            x.re < 2.719 &&
            isNumber(n) &&
            !n.isComplex &&
            n.isFinite === true
          )
            return engine.number(
              engine._numericValue(n.numericValue).exp(engine.precision)
            );
          const power = pow(x, n, {
            numericApproximation: shouldNumericize(numericApproximation, x, n),
            // The node's own exponent, BEFORE numericization: `n` above may be a
            // double by now, which loses the exact rational terms that decide the
            // branch of a negative base. `expression.ops` are the raw operands
            // this call's `[x, n]` were evaluated from, so `op2` is `n`'s
            // provenance. (Absent when the handler is invoked outside the
            // evaluation driver — `pow` then falls back to reconstruction.)
            rawExponent:
              expression !== undefined && isFunction(expression)
                ? expression.op2
                : undefined,
          });
          return multipliedPowers(x, power, numericApproximation === true);
        },
        // The base `e` is not approximated again: `exp()` of the exponent
        // does not read it, and `pow()` reads the exact multiples of π in an
        // imaginary exponent (`e^{i·10^{20}·π}`) only when the base is the
        // float of `e` at the working precision.
        (original, index) =>
          !(index === 0 && isLibraryConstant(original, 'ExponentialE')),
        // `b^x` is ill conditioned at a large exponent: the error of `x`
        // reaches the result multiplied by `|x·ln b|`, and that of `b` by
        // `|x|` (`2^(3000000000000001/3)` lost 5 digits at 30). So the size
        // of the exponent sets the guard digits; the size of the base does
        // not (`Sqrt(10^600 + 1/3)`). An exact integer exponent adds none:
        // it has no rounding error, `exactBaseIntegerPower()` reads the base
        // with the digits that the size of an integer literal needs, and an
        // integer past the cap (`(1/3)^(10^600)`) gives 0 or `+oo` instead
        // of a decline. A non-integer exponent past the cap declines
        // (`2^(10^600 + 1/3)`).
        {
          size: (expression, index) =>
            index === 1 &&
            isFunction(expression) &&
            !(
              expression.op2.isInteger === true &&
              (!isNumber(expression.op2) || expression.op2.isExact)
            ),
          root: ([, n]) =>
            isNumber(n) &&
            !n.isComplex &&
            isHalfInteger(n.bignumRe ?? new BigDecimal(n.re)),
        }
      ),
      // Defined as RealNumbers for all power in RealNumbers when base > 0;
      // when x < 0, only defined if n is an integer
      // if x is a non-zero complex, defined as ComplexNumbers
      // Square root of a prime is irrational (AlgebraicNumbers)
      // https://proofwiki.org/wiki/Square_Root_of_Prime_is_Irrational
    },

    Rational: {
      description:
        'Construct a rational number from a numerator and denominator.',
      complexity: 2400,

      // Two distinct forms (ruled 2026-08-24): `Rational(x)` approximates a
      // real by a rational; `Rational(n, d)` CONSTRUCTS the rational `n/d`
      // from two integers. There is no `(number, number)` form — the
      // two-argument constructor rewrites to `Divide`, so a non-integer
      // argument would silently become plain division (`Rational(3, 2.5)`
      // evaluated to `1.2`), which almost always indicates a caller error.
      signature: '((real) -> rational) | ((integer, integer) -> rational)',
      examples: ['[Rational(3, 6), Rational(1.25)]'],
      parameters: [
        {
          description:
            'The numerator, or with one argument the real number to convert.',
          sample: '3',
        },
        {
          description: 'The denominator.',
          sample: '6',
        },
      ],
      sgn: ([n]) => n.sgn,
      canonical: (args, { engine }) => {
        const ce = engine;
        args = flatten(args);

        if (args.length === 0) return ce._fn('Rational', [ce.error('missing')]);

        if (args.length === 1)
          return ce._fn('Rational', [checkOperandType(ce, args[0], 'real')]);

        // `checkType` admits a merely-OVERLAPPING operand (deferred
        // validation: a `number`-typed symbol may turn out integral), so a
        // concrete non-integer — a literal or a symbol holding one — slipped
        // through to the `Divide` rewrite. Decide exactly on the evidence:
        // proven non-integers are rejected here, while a valueless symbol
        // stays admitted and rewrites to `Divide` as before. (The box-time
        // numeric constructor in `box.ts` makes the same check; this branch
        // covers the structural/partial-canonicalization routes that reach
        // the handler instead.)
        args = checkTypes(ce, args, ['integer', 'integer']).map((arg) =>
          arg.isValid && evidenceAdmissionOf(arg, 'integer') === 'refute'
            ? ce.typeError('integer', arg.type, arg)
            : arg
        );

        if (args.length !== 2 || !args[0].isValid || !args[1].isValid)
          return ce._fn('Rational', args);

        return args[0].div(args[1]);
      },
      evaluate: (ops, { numericApproximation, engine }) => {
        const ce = engine;
        //
        // If there is a single argument, i.e. `['Rational', 'Pi']`
        // the function evaluates to a rational expression of the argument
        //
        if (ops.length === 1) {
          // A symbolic argument cannot numericize; skip the (potentially
          // exponential) `.N()` walk the `isNumber` test would then reject.
          if (ops[0].unknowns.length > 0) return undefined;
          const f = ops[0].N();
          if (!isNumber(f) || f.isComplex) return undefined;
          return ce.number(rationalize(f.re));
        }

        if (numericApproximation) {
          return apply2(
            ops[0],
            ops[1],
            (a, b) => a / b,
            (a, b, prec) => a.div(b, prec),
            (a, b) => complexDivide(a, b)
          );
        }
        const [n, d] = [asSmallInteger(ops[0]), asSmallInteger(ops[1])];
        if (n !== null && d !== null) return ce.number([n, d]);
        return undefined;
      },
    },

    Rationalize: {
      description:
        'Approximate a real number by a rational. With a second argument `tolerance`, return the rational with the smallest denominator that approximates the number to within `tolerance` (a continued-fraction convergent); with no tolerance, rationalize the machine float of the number (about 15 digits), as single-argument `Rational`.',
      complexity: 2400,
      // The value is a FINITE real: no rational lies within any tolerance of
      // an infinity, and the continued-fraction expansion needs the order of
      // the real line, so every infinity and every non-real number is
      // off-carrier — an `incompatible-type` error at boxing (no `canonical`
      // handler, no fast path). `Rationalize(+∞)` used to answer `+∞` under
      // a `rational` claim. A NaN value propagates. The tolerance is a
      // NON-NEGATIVE finite real, spelled as the range type: a negative
      // literal is refused at boxing (it used to be read as its absolute
      // value), and a NaN tolerance is a contract violation (`reject`), not
      // a value to propagate — the derived policy for a `real` slot would
      // be `propagate`, hence the explicit pair. Ruling recorded in
      // `docs/plans/2026-08-30-error-model-implementation.md`, Phase F
      // batch 10.
      signature: '(x: broadcastable<real>, tolerance: real<0..>?) -> rational',
      nanBehavior: ['propagate', 'reject'],
      examples: [
        'Rationalize(1.75)  // 7/4',
        'Rationalize(Sqrt(3), 1/500)  // 26/15',
      ],
      parameters: {
        x: {
          description: 'The real number to approximate.',
          sample: 'sqrt(3)',
        },
        tolerance: {
          description:
            'The largest error allowed; by default about 1e-15, the precision of a machine float.',
          sample: '0.01',
        },
      },
      evaluate: (ops, { engine }) => {
        const ce = engine;
        // See `Rational`: a symbolic argument cannot numericize.
        if (ops[0].unknowns.length > 0) return undefined;
        const f = ops[0].N();
        if (!isNumber(f) || f.isComplex) return undefined;
        if (ops.length >= 2) {
          const tol = ops[1].N();
          if (!isNumber(tol) || tol.isComplex) return undefined;
          // A positive tolerance is applied exactly, so a tolerance below
          // double precision (`10^-25`) is kept. An exact rational operand
          // or tolerance is read as its numerator and denominator; any other
          // from its value at working precision, so the tolerance holds for
          // that value: `Rationalize(Sqrt(2), 10^-25)` at 21 digits is
          // within `10^-25` of the 21-digit decimal, not of `√2`. A zero
          // tolerance is the exact value of that decimal (`Rationalize(0.1,
          // 0)` is `1/10`), so the result does not jump at 0.
          if (tol.re > 0 || tol.bignumRe?.isPositive()) {
            const x = asRational(ops[0]) ?? f.bignumRe ?? new BigDecimal(f.re);
            const t =
              asRational(ops[1]) ?? tol.bignumRe ?? new BigDecimal(tol.re);
            if (
              (Array.isArray(x) || x.isFinite()) &&
              (Array.isArray(t) || t.isFinite())
            ) {
              const r = rationalizeWithin(x, t);
              return r === undefined ? undefined : ce.number(r);
            }
          }
          const x =
            asRational(ops[0]) ?? f.bignumRe ?? new BigDecimal(String(f.re));
          if (Array.isArray(x)) return ce.number(x);
          if (!x.isFinite()) return undefined;
          const r = exactDecimalRational(x);
          return r === undefined ? undefined : ce.number(r);
        }
        return ce.number(rationalize(f.re));
      },
    },

    Root: {
      description: 'n-th root of a value.',
      keywords: ['nth root', 'cube root'],
      complexity: 3200,

      // `Root(x, n)` IS `Power(x, 1/n)`, at every point (ruled 2026-09-01),
      // and both carriers follow from that: the radicand takes `Power`'s
      // base carrier — every number except NaN, `~oo` included
      // (`Root(~oo, 3) = ~oo` by the modulus rule, `Root(~oo, −2) = 0`) —
      // and the index admits every number except NaN too, because `1/n`
      // is then a signed infinity (`n = 0`), 0 (`n = ±∞` or `~oo`), or a
      // finite number, and `Power` decides from there: `Root(x, ±∞) =
      // x^0 = 1` for a finite non-zero `x` and NaN for `Root(±∞, ±∞)` (the
      // `∞^0` form). The one exception is `Root(0, ±∞)`, which is NaN and
      // not `0^0 = 1`: the exponent `1/n` is the limit of `0^{1/n} = 0`
      // there. `Root(2, 1/2) = 2^2 = 4`.
      // The one index with NO value is 0: `1/0 = ~oo`, and a `~oo`
      // exponent is outside `Power`'s domain, so `Root(x, 0)` is an
      // Error — declared as the `requires` precondition, which the
      // dispatch gate answers before the handler runs. `NaN` in either
      // slot propagates (explicit: these carriers are not subtypes of
      // `complex`, so the policy derived from the signature would be
      // `reject`). The values are folded by `root()` (arithmetic-power.ts),
      // which delegates the non-finite cases to `pow`.
      signature:
        '(broadcastable<complex | infinity>, broadcastable<complex | infinity>) -> number',
      examples: ['[Root(8, 3), N(Root(2, 3))]'],
      parameters: [
        {
          description:
            'The number whose root is taken; a negative number has a real root of an odd degree.',
          sample: '8',
        },
        {
          description: 'The degree n of the root, not 0.',
          sample: '3',
        },
      ],
      nanBehavior: 'propagate',
      requires: ([, n]) => {
        if (n === undefined || !isNumber(n)) return undefined;
        return n.isSame(0) ? false : undefined;
      },
      type: ([base, exp], context) => {
        // A root that holds a residue class, in its radicand or in its
        // index, is not a number (it stays unevaluated).
        if (
          isKindOperand(base, context.engine) ||
          isKindOperand(exp, context.engine)
        )
          return BoxedType.forResult(
            residueShapedResultType(
              [base, exp],
              context.engine,
              (o) => context.derive('Root', o),
              'Power',
              // The exponent of the `power` hook is `1/n`.
              [
                typeWithoutShape(base.type),
                isSubtype(exp.type, 'integer') ? 'rational' : 'number',
              ]
            ),
            context.engine._typeResolver
          );
        // A proven-NaN operand: decline, so the framework's proven-NaN arm
        // answers the sharp `nan` (the `Sqrt` precedent).
        if (provablyNaNOperand(base) || provablyNaNOperand(exp))
          return undefined;
        // An odd positive integer index over a base that can be infinite or
        // NaN, but is otherwise real: the root of a finite real base is
        // real (the real-root convention, `Root(−8, 3) = −2`), and each
        // non-finite base gives itself (`Root(+∞, 3) = +∞`,
        // `Root(−∞, 3) = −∞`, `Root(~oo, 3) = ~oo`, `Root(NaN, 3) = NaN`).
        // So the result is `real` with each non-finite value that the base
        // admits. With `x: real`, `Root(1/x, 3)` is then
        // `infinity | nan | real`, not `number`, and `Solve(t^3·x = 1, t)`
        // with `t: real` keeps this root, which a real unknown would
        // otherwise reject. The union is built arm by arm, not with
        // `widen()`: `widen()` joins a finite type and an infinity to
        // `number`, so `Root(a, 3)` with `a: rational | infinity | nan`
        // would lose the refinement. The parsed union can be a little
        // wider than the base: `real | +oo` reads as
        // `real | signed_infinity`, which is still sound. A base that is
        // always finite takes the sharper cases below.
        if (
          !isSubtype(base.type, 'real') &&
          isSubtype(base.type, REAL_INFINITY_OR_NAN_TYPE) &&
          operandParityIsOdd(exp) === true &&
          positiveSign(operandSgnOnTypes(exp)) === true
        ) {
          const arms = ['real'];
          for (const v of ['+oo', '-oo', '~oo', 'nan'])
            if (isSubtype(v, base.type)) arms.push(v);
          return BoxedType.forResult(
            parseType(arms.join(' | ')),
            context.engine._typeResolver
          );
        }
        // Root(x, n) = x^(1/n). A non-finite base or index makes the result
        // indeterminate: Root(±∞, n) ∈ {0, ±∞, complex}, Root(x, ±∞) = x^0
        // (1 for a finite non-zero `x`, NaN for `Root(0, ±∞)` and for an
        // infinite `x`). Widen to the top type.
        if (
          operandNonFiniteNumberOnTypes(base) ||
          operandNonFiniteNumberOnTypes(exp)
        )
          return BoxedType.forResult('number', context.engine._typeResolver);
        // Root(x, 0) = x^(1/0) = x^~oo: an Error at evaluation (the
        // `requires` precondition above); the type stays the wide hedge.
        if (operandLiteralValueOnTypes(exp) === 0)
          return BoxedType.forResult('number', context.engine._typeResolver);
        if (operandLiteralValueOnTypes(exp) === 1)
          return BoxedType.forResult(base.type, context.engine._typeResolver);
        // Root(0, n): 0 for n>0, a pole (±∞) for n≤0, NaN for a complex index.
        const rootExpSgn = operandSgnOnTypes(exp);
        if (operandLiteralValueOnTypes(base) === 0)
          return BoxedType.forResult(
            positiveSign(rootExpSgn) === true ? 'integer' : 'number',
            context.engine._typeResolver
          );
        if (isExtendedRealOperand(base) && isExtendedRealOperand(exp)) {
          const rootBaseSgn = operandSgnOnTypes(base);
          // A positive base always gives a positive real root.
          if (positiveSign(rootBaseSgn) === true)
            return BoxedType.forResult('real', context.engine._typeResolver);
          // A negative real base with a provably *even* degree has no real
          // value: Root(−8, 4) = 1.1892… + 1.1892…i. (An *odd* degree keeps
          // CE's real-root convention — Root(−8, 3) = −2 — and a degree of
          // unknown parity keeps the `number` hedge below.) `=== true`
          // throughout: a symbolic degree has no provable parity.
          if (
            negativeSign(rootBaseSgn) === true &&
            operandParityIsEven(exp) === true &&
            positiveSign(rootExpSgn) === true
          )
            return BoxedType.forResult('complex', context.engine._typeResolver);
          // A real base of either sign with a provably *odd* positive degree
          // has a real value: the engine's real-root convention gives the
          // real root (`Root(−8, 3) = −2`), so `Root(a, 3)` with `a: real` is
          // real, whichever the sign of `a`. (`=== true`: a symbolic degree
          // has no provable parity and keeps the `number` hedge below.)
          if (
            operandParityIsOdd(exp) === true &&
            positiveSign(rootExpSgn) === true
          )
            return BoxedType.forResult('real', context.engine._typeResolver);
          // A negative real base: a positive index yields a finite (real or
          // complex) value; a non-positive index can numericize to NaN in the
          // current evaluate path (e.g. Root(−2,−2)), so widen to `number`.
          if (positiveSign(rootExpSgn) === true)
            return BoxedType.forResult('number', context.engine._typeResolver);
          return BoxedType.forResult('number', context.engine._typeResolver);
        }
        return BoxedType.forResult('number', context.engine._typeResolver);
      },
      sgn: ([x, n]) => {
        // Note: we can't simplify this to a power, then get the sgn of that because this may cause an infinite loop
        if (x.isExtendedReal === false || n.isExtendedReal === false)
          return 'unsigned';
        if (x.isSame(0)) {
          if (n.isNonPositive) {
            return 'unsigned';
          }
          if (n.isPositive) return 'zero';
        }
        if (x.isPositive === true) return 'positive';
        if (x.isNonNegative === true) return 'non-negative';
        if (n.isOdd === true || (n.numerator.isOdd && n.denominator.isOdd)) {
          return x.sgn;
        }
        if (x.isNegative && n.isOdd === false) return 'unsigned';
        return undefined;
      },
      // The canonical form is the one `makeNumericFunction` (`box.ts`) also
      // computes by name. See `numericCanonicalHandler`.
      canonical: numericCanonicalHandler('Root'),
      evaluate: guardDigitsN(
        ([x, n], { numericApproximation, engine, expression }) => {
          // Non-lazy: operands are already evaluated by the driver.
          const nonNumeric = nonNumericOperandError(engine, [x, n], 'Root');
          if (nonNumeric !== undefined) return nonNumeric;
          const evalX = x;
          // A root with a kind value (a residue class) is the answer of the
          // `power` hook of its kind with the exponent `1/n`, or it stays
          // unevaluated.
          if (holdsKindValue(evalX) || holdsKindValue(n)) {
            const writtenIndex = operandOf(expression, 1);
            const exponent = engine.function('Divide', [engine.One, n]);
            return kindOperation(
              engine,
              'power',
              [
                evalX,
                numericApproximation ? exponent.N() : exponent.evaluate(),
              ],
              [
                operandOf(expression, 0),
                writtenIndex === undefined
                  ? undefined
                  : engine.function('Divide', [engine.One, writtenIndex]),
              ],
              numericApproximation === true
            );
          }
          // An exact radicand outside the double range (`10^{-900}`) can have
          // a root in the double range (`Root(10^{-900}, 3)` is `1e-300`). The
          // root is computed with big decimals, as `exp(ln(x) / n)`. A negative
          // radicand has a real root only for an odd integer index.
          if (numericApproximation && isNumber(n) && !n.isComplex) {
            const big = bigRealOf(
              exactValueOutOfDoubleRange(engine, operandOf(expression, 0), x),
              engine.precision
            );
            const k = n.re;
            if (
              big !== undefined &&
              Number.isFinite(k) &&
              k !== 0 &&
              (!big.isNegative() || (Number.isInteger(k) && k % 2 !== 0))
            ) {
              const digits = doubleDigits(engine.precision);
              const r = big.abs().ln(digits).div(k, digits).exp(digits);
              return boxBignumResult(engine, big.isNegative() ? r.neg() : r);
            }
          }
          // D2: an inexact (float) radicand or index numericizes even under
          // plain evaluate() — `Root(5.1, 3)` → 1.721…; `isExactNumber`
          // protects an exact Gaussian-integer radicand (see `Power`).
          return root(x, n, {
            numericApproximation: shouldNumericize(numericApproximation, x, n),
          });
        },
        undefined,
        { root: ([, n]) => isNumber(n) && !n.isComplex && Math.abs(n.re) === 2 }
      ),
    },

    Remainder: {
      description:
        'IEEE remainder: the signed remainder after dividing x by y, with the quotient rounded to the nearest integer (ties round toward +Infinity, matching JavaScript `Math.round`)',
      complexity: 2500,
      signature: '(broadcastable<T>, broadcastable<T>) -> T where T: number',
      examples: ['[Remainder(7, 3), Remainder(-7, 3)]'],
      parameters: [
        {
          description: 'The dividend.',
          sample: '7',
        },
        {
          description: 'The divisor; a divisor of 0 gives NaN.',
          sample: '3',
        },
      ],
      // A zero divisor has no remainder, as for `Mod(5, 0)`: the
      // indeterminate form `NaN`. This is decided here, not with a
      // `definedWhen` predicate as for `Mod`: the codomain marker of that
      // predicate is read from the declared result, and the polytype `T`
      // of this signature is not provably a number, so it would answer
      // `Missing`.
      //
      // For the same reason, the result type is given by this handler, not
      // by `definedWhen`: a divisor that is provably zero gives `nan`, a
      // divisor that may be zero gives the operands' numeric kind joined
      // with `nan`, and a divisor that is provably not zero declines, so
      // that the polytype result `T` applies. The kind is read from the
      // static types of the operands (their element types under a
      // broadcast), as in the type handler of `Mod`.
      type: ([a, b], context) => {
        if (!a || !b) return undefined;
        const literalNonZero = nonZeroLiteral(b);
        if (literalNonZero === false)
          return BoxedType.forResult('nan', context.engine._typeResolver);
        const bSgn = operandSgnOnTypes(b);
        const ta = broadcastCellType(a.type);
        const tb = broadcastCellType(b.type);
        if (
          literalNonZero === true ||
          positiveSign(bSgn) === true ||
          negativeSign(bSgn) === true ||
          bSgn === 'not-zero'
        ) {
          // The polytype `T` joins the operand types, which gives `rational`
          // for `Remainder(5.0, 3/2)`. A float literal operand makes a float
          // result (`0.5`), and a float that is not an integer is `real`.
          if (
            !(factsOf(ta).integer && factsOf(tb).integer) &&
            factsOf(ta).rational &&
            factsOf(tb).rational &&
            rationalTierOf([a, b]) === 'real'
          )
            return BoxedType.forResult('real', context.engine._typeResolver);
          return undefined;
        }
        // An operand that is not provably a number (`unknown`) makes the
        // polytype result `unknown`, which already admits `nan`.
        if (!isSubtype(ta, 'number') || !isSubtype(tb, 'number'))
          return undefined;
        const kind: Type =
          factsOf(ta).integer && factsOf(tb).integer
            ? 'integer'
            : factsOf(ta).rational && factsOf(tb).rational
              ? rationalTierOf([a, b])
              : factsOf(ta).real && factsOf(tb).real
                ? 'real'
                : 'number';
        return BoxedType.forResult(
          reduceType({ kind: 'union', types: [kind, 'nan'] }),
          context.engine._typeResolver
        );
      },
      evaluate: ([a, b], { engine, numericApproximation, expression }) => {
        if (isNumber(b) && b.isSame(0)) return engine.NaN;
        if (!numericApproximation) [a, b] = floatOperandsOfModulo(a, b);
        // `Remainder` jumps where `a/b` is a half-integer, so exact operands
        // are read exactly, as for `Mod`: `exactRemainderUnderN()` under
        // `.N()`, and the exact remainder otherwise. A float operand takes the
        // float lanes of `apply2()` below.
        if (numericApproximation) {
          const exact = exactRemainderUnderN(a, b, expression);
          if (exact !== undefined) return exact;
        } else if (!hasFloatOperand([a, b])) {
          const reduced = integerRemainder(a, b);
          if (reduced !== undefined) return engine.number(reduced);
          const exact = exactRemainder(a, b);
          if (exact !== undefined) return exact.evaluate();
        }
        // Both lanes compute the remainder of their operands exactly, with
        // a tie of the quotient toward `+∞` (`floatRemainder()`,
        // `bigRemainder()`). An exact operand beside a float one is its value
        // at the working precision, as in every float lane.
        return apply2(a, b, floatRemainder, (a, b, prec) =>
          bigRemainder(a, b, prec)
        );
      },
    },

    Round: {
      description:
        'Rounds a number to the nearest integer, or with a step to the nearest multiple of the step.',
      complexity: 1250,
      // The optional second argument is a step: `Round(x, step)` is the
      // multiple of the step nearest to `x` (`Round(226, 10)` is `230`, as
      // `Round[226, 10]` in Mathematica), and a tie is rounded with the rule
      // of `ce.roundingTies`. To round to `n` decimal places, the step is
      // `10^-n`: `Round(3.14159, 1/100)` is the exact rational `157/50`.
      //
      // The carrier is the extended real line and `~oo` — rounding depends
      // on the order of the real line, `Round(±∞) = ±∞` and
      // `Round(~oo) = ~oo` — so a proven off-carrier operand (a complex
      // value) is a boxing error, and
      // a `NaN` argument propagates through the generic gate (an
      // extended-real carrier derives `reject`, hence the explicit
      // declaration). The signature, the domain condition (a zero step is
      // `NaN`) and the `type` handler are those of `Floor`, `Ceil`
      // and `Truncate` (`ROUNDING_STEP_SIGNATURE`, `roundingStepDefined()`,
      // `roundingType()`). (`docs/ERROR-MODEL.md` §4.)
      signature: ROUNDING_STEP_SIGNATURE,
      examples: [
        '[Round(2.5), Round(-2.5), Round(226, 10), Round(3.14159, 1/100)]',
      ],
      parameters: {
        x: {
          description: 'The number to round; a tie rounds away from zero.',
          sample: '3.14159',
        },
        step: {
          description:
            'The step whose nearest multiple is returned; by default 1. Its sign is ignored, and a step of 0 gives NaN.',
          sample: '1/100',
        },
      },
      nanBehavior: 'propagate',
      definedWhen: roundingStepDefined,
      type: ([x, step], context) => roundingType(x, step, context),
      sgn: ([x, step]) => {
        // `Round(~oo)` is `~oo`, which has no sign: the real part of `~oo`
        // read below would give `positive`.
        if (x.isNaN || infinitePoint(x) === '~oo') return 'unsigned';
        // The evaluate handler rounds a value halfway between two multiples
        // with the rule of `ce.roundingTies` at every precision, so this sign
        // uses the same rule.
        const ties = x.engine.roundingTies;
        if (step === undefined && isNumber(x)) {
          // An exact literal is rounded exactly: the double `x.re` of
          // `1/2 − 10⁻³⁰` is `0.5`, which can round to `1`, not `0`.
          const exact = roundExactReal(x, 'round');
          if (exact !== undefined)
            return exact > 0n ? 'positive' : exact < 0n ? 'negative' : 'zero';
          // A big-decimal literal is rounded with all its digits, as the
          // evaluation does: its double can be a tie when it is not one
          // (`0.50000000000000000001` at 50 digits).
          const big = x.bignumRe;
          if (big !== undefined) {
            const r = bigRoundToInteger(big, ties, x.engine.precision);
            if (r.isNaN()) return 'unsigned';
            return r.isZero()
              ? 'zero'
              : r.isNegative()
                ? 'negative'
                : 'positive';
          }
          return numberSgn(roundToInteger(x.re, ties));
        }
        // The result is `0` for `|x|` below half the step (half of `1`
        // without a step), and at half the step it depends on the tie rule:
        // `Round(1/2)` is `1` when a positive tie goes away from zero, and
        // `0` otherwise; the same for `Round(-1/2)` and `-1`. The truncated
        // value of `±1/2` is `0`, which is even.
        const unit = roundingStepUnit(x, step);
        if (unit === undefined) return undefined;
        const halfUp = tieRoundsAway(ties, false, true);
        const halfDown = tieRoundsAway(ties, true, true);
        const half = unit.div(2);
        const minusHalf = half.neg();
        if (isOrdered(x, halfUp ? '>=' : '>', half)) return 'positive';
        if (isOrdered(x, halfDown ? '<=' : '<', minusHalf)) return 'negative';
        if (
          isOrdered(x, halfUp ? '<' : '<=', half) &&
          isOrdered(x, halfDown ? '>' : '>=', minusHalf)
        )
          return 'zero';
        if (x.isNonNegative) return 'non-negative';
        if (x.isNonPositive) return 'non-positive';
        return undefined;
      },
      evaluate: (
        [x, step],
        { engine: ce, numericApproximation, expression }
      ) => {
        // A value halfway between two integers is rounded with the rule of
        // `ce.roundingTies` at every precision (by default away from zero:
        // `Round(-0.5)` is `-1`, `Round(2.5)` is `3`). The machine lane
        // (`roundToInteger()`), the big-number lane (`bigRoundToInteger()`)
        // and the exact lane (`roundExactReal()`) all use that rule. The step
        // form (`roundToStep()`) rounds the quotient `x/|step|` with the same
        // helpers. `applyRounding()` boxes the rounded quotient as an exact
        // integer also for a float `x`, so the multiple of an exact step is
        // exact (`Round(3.14159, 1/100)` is `157/50`, as in Mathematica).
        // The operand as written, for the exact recovery near a rounding
        // jump.
        const original = originalOperand(expression, 0);
        const ties = ce.roundingTies;
        const roundValue = (v: Expression, original?: Expression) =>
          applyRounding(
            v,
            'round',
            (v) => roundToInteger(v, ties),
            (v) => bigRoundToInteger(v, ties, ce.precision),
            numericApproximation,
            original
          );
        if (step === undefined)
          return isSymbolicInteger(x) ? x : roundValue(x, original);
        return roundToStep(
          x,
          step,
          'round',
          roundValue,
          numericApproximation,
          original,
          originalOperand(expression, 1)
        );
      },
    },

    /** Heaviside step function: H(x) = 0 for x < 0, 1/2 for x = 0, 1 for x > 0 */
    Heaviside: {
      description: 'Heaviside step function.',
      complexity: 1200,
      // The FIRST Contract B domain signature (`docs/ERROR-MODEL.md` §4's
      // worked example; the Phase F pilot of
      // `docs/plans/2026-08-30-error-model-implementation.md`, carrier
      // ruled 2026-08-31): the carrier is exactly where H has a value —
      // the extended real line, `H(±∞)` = 1/0 included — and the success
      // type is exactly its values {0, ½, 1}. The consequences, each
      // ruled: `Heaviside(i)` and `Heaviside(~oo)` are boxing errors
      // (they were inert forever); the application TYPE is the derived
      // `rational<0..1>` for a proven extended-real argument and
      // `rational<0..1> | nan` for a maybe-NaN one — no hand-written type
      // handler (the claim the retired real-only step-function handler
      // used to compute is now read off this declaration by the generic
      // derivation).
      signature: '(broadcastable<real | signed_infinity>) -> rational<0..1>',
      parameters: [
        {
          description: 'The real number; the result is 1/2 at 0.',
          sample: '3',
        },
      ],
      examples: ['[Heaviside(-2), Heaviside(0), Heaviside(3)]'],
      // Explicit: the DERIVED default answers `reject` for this carrier
      // (an extended-real carrier is not a subtype of `complex`, which is
      // the mechanical propagate test), and `H(NaN)` must be `NaN` — the
      // conformed §4 behavior.
      nanBehavior: 'propagate',
      // H has a value at EVERY point of its carrier, and its three values
      // are exactly machine-representable, so the numeric route cannot
      // fail either: the strong claim is true, and it is what discharges
      // the marker arm so the derived type is exactly `rational<0..1>`
      // for an in-carrier argument.
      partiality: 'total',
      // H(x) ∈ {0, 1/2, 1} — non-negative wherever H has a value. Every
      // VALID operand is in the extended-real carrier now, but the sign
      // channel can be probed before validation settles, so the guard
      // stays: extended realness, matching the carrier.
      sgn: ([x]) => (x.type.facts.extendedReal ? 'non-negative' : undefined),
      evaluate: ([x], { engine, numericApproximation, expression }) => {
        // Only mathematics: the NaN arm this handler used to carry is the
        // generic policy gate's job now (`nanBehavior: 'propagate'`
        // above), and an off-carrier operand never reaches this handler.
        //
        // Under `.N()`, H jumps at 0, as `Sign` does: the exact value of an
        // exact operand near 0 is used (`exactZeroJumpOperand()`).
        x = exactZeroJumpOperand(x, numericApproximation, expression);
        if (x.isSame(0)) return engine.Half;
        if (x.isPositive) return engine.One;
        if (x.isNegative) return engine.Zero;
        return undefined;
      },
    },

    Sign: {
      description:
        'Sign of a number: -1, 0, or 1 for a real; `z/|z|`, the point of the unit circle in its direction, for a complex `z`.',
      complexity: 1200,
      // The carrier is every point where the sign is defined: the finite
      // complex plane, and the signed infinities (`Sign(±∞)` = ±1). On the
      // extended real line the result is exactly {−1, 0, 1}, the
      // finitely-valued tier WITH its range so type-channel consumers read
      // the bounds without consulting the sgn handler; off the real line
      // it is the usual convention `z/|z|` — `Sign(i)` is `i`,
      // `Sign(3 + 4i)` is `3/5 + 4i/5` — the reading Fungrim (entry
      // 09c107), SymPy and Mathematica share. `~oo` (a pole, `5/0`) is in
      // the carrier, as it is for `Floor`, but it has no direction, so
      // `Sign(~oo)` is `NaN`. The type
      // handler keeps the sharp ranged tier for a proven extended-real
      // argument and answers `complex` otherwise, with a `nan` arm where
      // the argument can be `NaN` or `~oo`.
      // (Domain-signature doctrine: `docs/ERROR-MODEL.md` §4.)
      signature: '(broadcastable<complex | signed_infinity | ~oo>) -> complex',
      examples: ['[Sign(-3), Sign(0), Sign(3 + 4i)]'],
      parameters: [
        {
          description: 'The number whose sign is taken.',
          sample: '-3',
        },
      ],
      type: ([x], context) => {
        if (x === undefined)
          return BoxedType.forResult('complex', context.engine._typeResolver);
        // Under a broadcast the handler describes ONE element and the call
        // site re-wraps the operand's shape (`broadcastOperandType`).
        const t = broadcastOperandType(x);
        // A NaN operand is the policy gate's answer (`nanBehavior:
        // 'propagate'` below makes it `nan`); `never` is a subtype of
        // everything and means "no value", not a proven NaN. A MAYBE-NaN
        // operand — a symbol typed `number`, a `real | nan` result — carries
        // the `nan` arm beside the sign's own type, which is read off the
        // NaN-free part: the NaN member alone must not turn a real operand
        // into a complex one.
        if (t !== 'never' && factsOf(t).nan) return undefined;
        // `Sign(~oo)` is `NaN`, typed `nan`.
        if (t !== 'never' && isSubtype(t, COMPLEX_INFINITY_TYPE))
          return BoxedType.forResult('nan', context.engine._typeResolver);
        const maybeComplexInfinity = couldMatch(t, COMPLEX_INFINITY_TYPE);
        const maybeNaN = couldMatch(t, 'nan') || maybeComplexInfinity;
        const real = factsOf(
          withoutComplexInfinity(couldMatch(t, 'nan') ? withoutNaN(t) : t)
        ).extendedReal;
        if (!maybeNaN)
          return BoxedType.forResult(
            real ? SIGN_RANGE_TYPE : 'complex',
            context.engine._typeResolver
          );
        return BoxedType.forResult(
          real ? SIGN_RANGE_NAN_TYPE : COMPLEX_NAN_TYPE,
          context.engine._typeResolver
        );
      },
      // Explicit: the DERIVED default for this carrier would propagate
      // already (a finite complex carrier is the mechanical propagate test),
      // and `Sign(NaN)` must be `NaN` — the conformed §4 behavior. Stated
      // so the declaration reads without deriving it.
      nanBehavior: 'propagate',
      // The sign is defined at every point of the carrier except `~oo`, and
      // its three real values are exactly machine-representable. An operand
      // that cannot be `~oo` is decided here; `~oo` is not, because under
      // `.N()` it can be the float of an operand whose exact value is finite
      // (`1/(√(10⁴⁰ + 1) − 10²⁰)`): the handler reads the exact operand
      // first and answers `NaN` for a true `~oo`.
      definedWhen: ([x]) =>
        x === undefined || couldMatch(x.type.type, COMPLEX_INFINITY_TYPE)
          ? undefined
          : true,
      // Forwarding the operand's own sign is sound on the carrier and for
      // a propagated NaN alike: `Sign(x)` and `x` have the same sign
      // wherever `Sign` has a value, and `Sign(NaN)` is `NaN`, whose sign
      // IS the operand's (`unsigned`). Unlike `Heaviside` above, no
      // carrier guard is needed: `Heaviside`'s handler asserts a CONSTANT
      // claim (`non-negative`) that is wrong off the carrier, while a
      // DIRECTIONAL answer from the operand's own sign channel
      // (`positive`/`negative`/`zero`…) already proves the operand is an
      // extended real — the sign channel answers `unsigned`/`undefined`,
      // never a direction, for an operand not proven on the real line.
      sgn: ([x]) => x.sgn,
      evaluate: ([x], { engine, numericApproximation, expression }) => {
        // Only mathematics: the NaN arm this handler used to carry is the
        // generic policy gate's job now (`nanBehavior: 'propagate'`
        // above), and an off-carrier operand never reaches this handler.
        //
        // Under `.N()`, the sign jumps at 0, and the float of an exact
        // operand near 0 can have the wrong sign: the exact value of the
        // operand is used then (`exactZeroJumpOperand()`).
        x = exactZeroJumpOperand(x, numericApproximation, expression);
        if (x.isSame(0)) return engine.Zero;
        if (x.isPositive) return engine.One;
        if (x.isNegative) return engine.NegativeOne;
        // `~oo` has no direction.
        if (infinitePoint(x) === '~oo') return engine.NaN;
        // A complex number literal off the real line: `z/|z|`, exact when
        // the modulus is (`Sign(3 + 4i)` is `3/5 + 4i/5`). A symbolic
        // operand stays symbolic.
        if (isNumber(x) && x.isComplex) {
          const unit = engine.function('Divide', [
            x,
            engine.function('Abs', [x]),
          ]);
          return numericApproximation ? unit.N() : unit.evaluate();
        }
        return undefined;
      },
    },

    // {% def "GammaSgn" %}

    // [&quot;**GammaSgn**&quot;, _z_]{.signature}

    // {% latex "\\operatorname{sgn}(\\gamma(z))" %}

    // The gamma function can be computed as \\( \operatorname{sgn}\Gamma(x) \cdot
    // \expoentialE^{\operatorname{LogGamma}(x)} \\)
    // `["Multiply", ["GammaSgn", "x"], ["Exp", ["LogGamma", "x"]]]`.

    Sqrt: {
      description: 'Square Root',
      keywords: ['square root', 'squareroot', 'radical'],
      wikidata: 'Q134237',
      complexity: 3000,
      // The canonical form is the one `makeNumericFunction` (`box.ts`) also
      // computes by name. See `numericCanonicalHandler`.
      canonical: numericCanonicalHandler('Sqrt'),

      // The carrier is every point where the square root has a value —
      // all of `number` except NaN: the finite complex numbers, the
      // signed infinities (`√(+∞) = +∞`, `√(−∞) = i·∞ = ~oo`), and
      // `~oo`: `√(~oo) = ~oo`, because the modulus grows without bound in
      // every direction of approach, so the value is the point at
      // infinity (ruled 2026-09-01 — the same modulus rule that gives
      // `Power(~oo, 1/2) = ~oo`; it reverses the 2026-08-31 choice that
      // made `~oo` an error here for uniformity with `Sin`). The values
      // live in `BoxedNumber.sqrt()`, which both routes call. The result
      // needs the `infinity` arm because `√(−∞)` and `√(~oo)` are `~oo`,
      // which the signed pair excludes.
      signature: '(broadcastable<complex | infinity>) -> complex | infinity',
      examples: ['[Sqrt(8), Sqrt(-4), N(Sqrt(2))]'],
      parameters: [
        {
          description:
            'The number whose square root is taken; a negative number gives an imaginary root.',
          sample: '2',
        },
      ],
      // Explicit: the DERIVED default answers `reject` for a carrier that
      // is not a subtype of `complex`, and `Sqrt(NaN)` must be `NaN`.
      nanBehavior: 'propagate',
      type: ([x], context) => {
        // A root of a residue class is not a number (it stays unevaluated).
        if (isKindOperand(x, context.engine))
          return BoxedType.forResult(
            residueShapedResultType(
              [x],
              context.engine,
              (o) => context.derive('Sqrt', o),
              'Power',
              // The exponent of the `power` hook is `1/2`.
              [typeWithoutShape(x.type), 'rational']
            ),
            context.engine._typeResolver
          );
        // A proven-NaN operand: decline, so the framework's proven-NaN arm
        // answers the sharp `nan` (the propagated value's own type).
        if (provablyNaNOperand(x)) return undefined;
        // An operand whose TYPE admits NaN beside other values (`nan | real`,
        // the type of an element read whose index may be out of range) has
        // √NaN = NaN, so the claim keeps a `nan` member, and the other values
        // are typed from the operand WITHOUT that member: √q for
        // `q: nan | real<0..>` is `nan | real`, not the top `number` the
        // non-finite arm below answered for it. That top type sent
        // `2√max(0, k)` — `k` an element read — through the complex square
        // root in the compiled program, and every later coordinate became a
        // complex object where the interpreter kept a real (Tycho item 332).
        // (`Abs` treats a NaN-admitting operand the same way, user decision
        // 2026-09-26.) A bare `number` also admits NaN, but has no member to
        // strip and keeps its own arm below.
        let nanArm = false;
        if (x.type !== 'nan' && isSubtype('nan', x.type)) {
          const present = withoutNaN(x.type);
          if (present !== x.type) {
            nanArm = true;
            x = { type: present, facts: x.facts, structureOf: x.structureOf };
          }
        }
        const result = (t: string) =>
          BoxedType.forResult(
            nanArm ? `${t} | nan` : t,
            context.engine._typeResolver
          );
        if (operandNonFiniteNumberOnTypes(x)) {
          // √(−∞) = i·∞ = ~oo (complex infinity), not a real ±∞ — and the
          // signed pair `+oo | -oo` excludes `~oo`, so only the top
          // type admits it (non-finite typing convention).
          const s = operandSgnOnTypes(x);
          if (negativeSign(s) === true) return result('number');
          if (nonNegativeSign(s) === true) return result('+oo | -oo');
          return result('number');
        }
        // Whether the operand's TYPE proves it finite.
        // A subtype test against `complex` is the engine's canonical
        // finiteness test:
        // every bare name under `number` denotes finite values alone, and
        // `complex` is the widest of them. It separates an operand whose type NAMES a non-finite
        // disjunct — the `real<0..> | +oo | -oo` that `Abs` claims
        // for a `number` operand — from one that is finite outright, and the
        // extended-real arm below needs that distinction: `√(+∞) = +∞`, so a
        // `finite_*` claim over a type that spells out `+oo | -oo`
        // would be a lie.
        const finiteOperand = factsOf(x.type).complex;
        if (isExtendedRealOperand(x)) {
          // √x of a provably non-negative real is real; otherwise the value
          // may be a finite pure-imaginary (`√−2 = 1.414…i`), so an
          // unknown-sign real must not claim `real` (same ruling as
          // the bounded inverse-trig heads, 2026-07-30). A finite operand
          // gives a finite result: `complex`, not `complex`. Where
          // finiteness is not proven the non-negative arm adds the signed
          // pair (`√(+∞) = +∞`) and the unknown-sign arm reaches the top
          // numeric type, because `√(−∞) = ~oo`, which only `number` admits.
          // The sign combines the value channel with the TYPE channel, so
          // a ranged operand type — `assume(a > 0)`, a literal's value
          // type, `x²`'s non-negative range — answers here too.
          //
          // An unknown sign INCLUDES a closed float radicand (`1 − 0.2²`):
          // machine floats are not folded at canonicalization, so its `sgn`
          // is undecided even though its value is knowable. This handler
          // deliberately does NOT numericize to find out — a type derivation
          // must not evaluate (the retired `closedRealSign` fold did, for
          // the sole benefit of the compile targets). The consumer that
          // needs the value's shape is the compiler, and it folds constants
          // itself before deciding lowerings, so such a radicand now types
          // the `complex` hedge while its compiled bytes are
          // unchanged. See the §5.4 `Sqrt` row of
          // `docs/plans/2026-08-22-type-handlers-on-types.md`.
          // The sign is read from the value channel (`sgn`) AND from the
          // type's lower bound: the descriptor built above for a NaN-admitting
          // operand carries the original facts, whose sign is undecided
          // because NaN is unsigned, while its type (`real<0..>`) states the
          // bound outright.
          // A strictly positive finite radicand has a strictly positive
          // root. Preserve that bound for enclosing handlers with poles.
          if (finiteOperand && signOfType(x.type) === 'positive')
            return result('real<0<..>');
          if (
            nonNegativeSign(operandSgnOnTypes(x)) === true ||
            provablyGreaterEqualOnTypes(x, 0)
          )
            return result(finiteOperand ? 'real' : 'real | +oo | -oo');
          return result(finiteOperand ? 'complex' : 'number');
        }
        // An operand that is not on the extended real line keeps the generic-
        // point convention the other numeric handlers use (`numericTypeHandler`,
        // `library/type-handlers.ts`): merely-possible non-finiteness does not
        // demote the claim, only a PROVABLE one does, and that was answered
        // above.
        return result('number');
      },
      // @fastpath: canonicalization is done in the function
      // makeNumericFunction().
      // canonical: (ops, { engine: ce }) => {
      //   ops = flatten(ops);
      //   if (ops.length !== 1) return ce._fn('Sqrt', ops);
      //   return ops[0].sqrt();
      // },
      sgn: ([x]) => {
        if (x.isPositive) return 'positive';
        if (x.isNegative) return 'unsigned';
        if (x.isNonNegative) return 'non-negative';
        if (x.sgn === 'not-zero') return 'not-zero';
        return undefined;
      },
      evaluate: guardDigitsN(
        ([x], { numericApproximation, engine, expression }) => {
          // Non-lazy: `x` is already evaluated by the driver.
          const nonNumeric = nonNumericOperandError(engine, [x], 'Sqrt');
          if (nonNumeric !== undefined) return nonNumeric;
          const evalX = x;
          // A square root of a kind value (a residue class) is the answer of
          // the `power` hook of its kind with the exponent `1/2`, or it stays
          // unevaluated.
          if (holdsKindValue(evalX))
            return kindOperation(
              engine,
              'power',
              [evalX, engine.Half],
              [operandOf(expression, 0), engine.Half],
              numericApproximation === true
            );

          if (!numericApproximation) return sqrtOfSquareFactors(x) ?? x.sqrt();

          // An exact radicand outside the double range (`10^{-401}`) can have
          // a square root in the double range (`3.16e-201`).
          {
            const big = bigRealOf(
              exactValueOutOfDoubleRange(engine, operandOf(expression, 0), x),
              engine.precision
            );
            if (big !== undefined) {
              const r = big.abs().sqrt(doubleDigits(engine.precision));
              if (!big.isNegative()) return boxBignumResult(engine, r);
              // The root is a float, even when it is an integer
              return engine.number(
                engine._inexactNumericValue({ re: 0, im: r.toNumber() })
              );
            }
          }

          // An infinite radicand has an exact value on the numeric route too
          // (`BoxedNumber.sqrt()`); the numeric-value kernel below answers
          // NaN for `~oo`.
          if (isNumber(x) && x.isInfinity === true) return x.sqrt();

          let [c, rest] = x.toNumericValue();
          // A factor that is not a positive number is taken out of the root
          // only when the rest is not negative. The sign of a negative
          // factor stays with the rest: √(−2y) is √2·√(−y), not √2·i·√y.
          if (keepsComplexFactor(c, rest)) return x.sqrt();
          if (c.sgn() === -1 && !staticallyTrue(rest, (y) => y.isNonNegative)) {
            c = c.neg();
            rest = rest.neg();
          }
          const cSqrt = engine.number(
            c.sqrt(engine.precision).N(engine.precision)
          );
          if (rest.isSame(1)) return cSqrt;
          // √(c·rest) = √c · √rest. The square root must be applied to the
          // symbolic part too — returning `rest` un-rooted dropped the radical
          // (e.g. √(4y) → 2y instead of 2√y, and Sqrt(y).N() → y instead of √y).
          return cSqrt.mul(rest.sqrt());
        },
        undefined,
        { root: () => true }
      ),
      // evalDomain: Square root of a prime is irrational
      // https://proofwiki.org/wiki/Square_Root_of_Prime_is_Irrational
    },

    Square: {
      description: 'Square of a number: x^2.',
      wikidata: 'Q3075175',
      complexity: 3100,
      // Deliberately NOT given a precise domain signature of its own, for
      // the same reason as `Exp` above: the `canonical` handler below
      // rewrites `Square(x)` to `Power(x, 2)`, so no well-formed unary
      // `Square` application survives to be validated or evaluated (only
      // an arity error keeps the head, which is why the `sgn` handler
      // below is effectively unreachable). `Power`'s BASE slot carrier —
      // `complex | infinity` with `nanBehavior: 'propagate'` — governs
      // every exceptional point: `Square(NaN)` propagates to `NaN`,
      // `Square(±∞) = +∞`, and `Square(~oo) = ~oo` (a positive power of
      // `~oo` is `~oo` in every direction of approach). A precise carrier
      // declared here would be a claim nothing consults.
      signature: '(broadcastable<number>) -> number',
      examples: ['[Square(3), Square(x + 1)]'],
      sgn: ([x]) => {
        if (x.isSame(0)) return 'zero';
        if (x.isExtendedReal) {
          const s = x.sgn;
          return s === 'not-zero' || s === 'positive' || s === 'negative'
            ? 'positive'
            : 'non-negative';
        }
        // x² of a pure-imaginary x is real and negative: (βi)² = -β², with
        // β ≠ 0 since `imaginary` excludes 0. For any other finite,
        // PROVABLY non-real x (`isExtendedReal === false`; a bare `complex`
        // claim is a hedge that may hold 0 and decides nothing), x² is
        // nonzero but may be negative-real (x pure imaginary at runtime) or
        // non-real, so only `not-zero` is sound — `unsigned` would claim a
        // definite imaginary part.
        if (x.type.matches('imaginary')) return 'negative';
        if (x.isExtendedReal === false && x.isFinite === true)
          return 'not-zero';
        if (x.isNaN) return 'unsigned';
        return undefined;
      },
      // The canonical form is the one `makeNumericFunction` (`box.ts`) also
      // computes by name. See `numericCanonicalHandler`.
      canonical: numericCanonicalHandler('Square'),
    },

    Subtract: {
      evaluateMod: subtractModHook,
      description: 'Difference between two or more values.',
      wikidata: 'Q40754',
      complexity: 1350,
      // Numeric tuples subtract component-wise, never fanned into a List by
      // the generic broadcast machinery. The type handler is the `Add`
      // handler over the negated terms, which computes the collection type
      // of the result itself (`list<list<integer>> - 1` is
      // `list<list<integer>>`), so the generic result-type lift must not wrap
      // that answer in one more list, as for `Add`.
      broadcastExemptions: ['tuples', 'collection-result'],
      // We accept from 1 to n arguments (see https://github.com/cortex-js/compute-engine/issues/171)
      // left-associative: a - b - c -> (a - b) - c
      signature: '(broadcastable<number>+) -> number',
      examples: ['5 - 3 - x'],
      type: subtractTypeHandler,
      canonical: (args, { engine }) => {
        args = checkNumericArgs(engine, 'Subtract', args);
        if (args.length === 0) return engine.error('missing');
        // Unary `Subtract(x)` folds to `x` through `canonicalAdd`, erasing
        // the operator before the arithmetic evaluate guard can examine the
        // operand — `checkNumericArgs` flags concrete literals but passes
        // symbols, so a symbol holding a string flowed through as-is. Reject
        // concrete non-numeric scalar evidence; a lone collection operand
        // still folds (broadcast identity), and a valueless symbol stays
        // admitted.
        if (args.length === 1 && heldNonNumericScalar(args[0]))
          return engine.typeError('number', args[0].type, args[0]);
        const first = args[0];
        const rest = args.slice(1);
        return canonicalAdd(engine, [
          first,
          ...rest.map((x) => withSourceOffsetsOf(x.neg(), x)),
        ]);
      },
    },

    Truncate: {
      description:
        'Rounds a number towards zero (removes the fractional part), or with a step to the multiple of the step nearest to the number in the direction of zero.',
      complexity: 1250,
      // Same domain-signature shape and rationale as `Ceil`/`Floor`
      // above.
      // The optional second argument is a step: `Truncate(x, step)` is the
      // multiple of the step nearest to `x` in the direction of zero.
      signature: ROUNDING_STEP_SIGNATURE,
      examples: ['[Truncate(2.7), Truncate(-2.7), Truncate(-226, 10)]'],
      parameters: {
        x: {
          description: 'The number to truncate.',
          sample: '2.7',
        },
        step: {
          description:
            'The step whose multiple is returned; by default 1. Its sign is ignored, and a step of 0 gives NaN.',
          sample: '10',
        },
      },
      nanBehavior: 'propagate',
      definedWhen: roundingStepDefined,
      type: ([x, step], context) => roundingType(x, step, context),
      // trunc(x) = 0 for |x| < 1 (for |x| < |step| in the step form), so the
      // sign of x alone is not enough (trunc(1/2) = 0, not positive). Mirror
      // the Floor/Ceil interval logic.
      sgn: ([x, step]) => {
        const unit = roundingStepUnit(x, step);
        if (unit === undefined) return undefined;
        const minusUnit = unit.neg();
        if (isOrdered(x, '>=', unit)) return 'positive';
        if (isOrdered(x, '<=', minusUnit)) return 'negative';
        if (isOrdered(x, '>', minusUnit) && isOrdered(x, '<', unit))
          return 'zero';
        if (x.isNonNegative) return 'non-negative';
        if (x.isNonPositive) return 'non-positive';
        return undefined;
      },
      evaluate: ([x, step], { numericApproximation, expression }) => {
        // The operand as written, for the exact recovery near a rounding
        // jump.
        const original = originalOperand(expression, 0);
        const round = (v: Expression, original?: Expression) =>
          applyRounding(
            v,
            'trunc',
            Math.trunc,
            (v) => v.trunc(),
            numericApproximation,
            original
          );
        if (step === undefined)
          return isSymbolicInteger(x) ? x : round(x, original);
        return roundToStep(
          x,
          step,
          'trunc',
          round,
          numericApproximation,
          original,
          originalOperand(expression, 1)
        );
      },
    },
  },
  {
    //
    // Constants
    // Note: constants are put in a separate section because
    // some of the values (CatalanConstant) reference some function names
    // (Add...) that are defined above. This avoid circular references.
    //
    ImaginaryUnit: {
      description: 'The imaginary unit, whose square is −1.',
      examples: ['[ImaginaryUnit^2, Sqrt(-9)]'],
      type: 'imaginary',
      isConstant: true,
      holdUntil: 'never',
      wikidata: 'Q193796',
      value: (engine) => engine.I,
    },

    // Alias of 'ImaginaryUnit'
    i: {
      description: 'The imaginary unit, whose square is −1.',
      examples: ['[i^2, (1 + i)^2]'],
      type: 'imaginary',
      isConstant: true,
      holdUntil: 'never',
      value: (engine) => engine.I,
    },

    ExponentialE: {
      description:
        "Euler's number e ≈ 2.71828, the base of the natural logarithm.",
      examples: ['[Ln(ExponentialE^2), N(ExponentialE)]'],
      keywords: ['euler number'],
      // The declared type brackets the value (the lower bound is the
      // machine double of e), so the TYPE channel alone proves e > 0 —
      // `e^x` claims its positive range and `e^i` stays admissible at a
      // `(complex)` parameter even where the value channel is not
      // consulted (ROADMAP "Ranged types should carry sign…").
      type: 'real<2.718281828459045..2.718281828459046>',
      wikidata: 'Q82435',
      isConstant: true,
      holdUntil: 'N',

      value: (engine) =>
        boxBignumResult(
          engine,
          bignumPreferred(engine)
            ? BigDecimal.ONE.exp(engine.precision)
            : Math.exp(1)
        ),
    },

    e: {
      description:
        "Euler's number e ≈ 2.71828, the base of the natural logarithm.",
      examples: ['[Ln(e^3), N(e)]'],
      // Same value bracket as `ExponentialE`: the alias's value is that
      // SYMBOL, whose static type carries the bracket, so the declaration
      // check accepts it — unlike `GoldenRatio`, whose value is an
      // unevaluated arithmetic expression with a bare static type.
      type: 'real<2.718281828459045..2.718281828459046>',
      isConstant: true,
      holdUntil: 'never',
      value: 'ExponentialE',
    },

    ComplexInfinity: {
      description:
        'Complex infinity, a single unsigned infinity in the complex plane.',
      examples: ['[1/0, ComplexInfinity + 1]'],
      // `number`, not `complex`: the non-finite typing convention
      // (ARCHITECTURE.md, "Non-finite typing convention for type handlers")
      // admits `~oo` and NaN at the top type only, which is how every derived
      // pole already types (`Gamma(-2)`, `Zeta(1)`, `(-1)!`, `sqrt(-oo)`).
      type: 'number',
      isConstant: true,
      holdUntil: 'never',
      value: (engine) => engine.ComplexInfinity,
    },

    PositiveInfinity: {
      description: 'Positive infinity (+∞).',
      examples: ['[PositiveInfinity + 1, PositiveInfinity > 10^100]'],
      // The exact singleton, not the signed pair `+oo | -oo`: this
      // constant has one value, and its value's own type is that singleton,
      // so declaring the pair would make the declaration weaker than the
      // thing it declares.
      type: '+oo',
      isConstant: true,
      holdUntil: 'never',
      value: +Infinity,
    },

    NegativeInfinity: {
      description: 'Negative infinity (−∞).',
      examples: ['[NegativeInfinity - 1, NegativeInfinity < -10^100]'],
      // The exact singleton, for the same reason as `PositiveInfinity`.
      type: '-oo',
      isConstant: true,
      holdUntil: 'never',
      value: -Infinity,
    },

    NaN: {
      description:
        'Not a Number, the result of a floating-point operation that is undefined or unrepresentable, such as 0.0/0.0, or of an exact form with no value, such as 0/0.',
      examples: ['[NaN + 1, 0.0/0.0, 0/0]'],
      type: 'number',
      isConstant: true,
      holdUntil: 'never',
      value: (engine) => engine.NaN,
    },

    // `Indeterminate` is an input spelling of `NaN`: the symbol boxes to the
    // `NaN` literal, as the symbol `NaN` does.
    Indeterminate: {
      description: 'An input spelling of NaN.',
      examples: ['[Indeterminate, Indeterminate + 1]'],
      type: 'number',
      isConstant: true,
      holdUntil: 'never',
      value: (engine) => engine.NaN,
    },

    ContinuationPlaceholder: {
      description:
        'This symbol indicates that some elements in a collection have been omitted, for example in a long list of numbers, or in an infinite set',
      examples: ['[1, 2, ContinuationPlaceholder, 10]'],
      type: 'unknown',
      isConstant: true,
    },

    MachineEpsilon: {
      /**
       * The difference between 1 and the next larger floating point number
       *
       *    2^{−52}
       *
       * See https://en.wikipedia.org/wiki/Machine_epsilon
       */
      description:
        'The difference between 1 and the next larger floating point number (machine epsilon).',
      examples: ['N(MachineEpsilon)'],
      type: 'real',
      holdUntil: 'N',
      isConstant: true,
      value: { num: Number.EPSILON.toString() },
    },
    Half: {
      description: 'The rational number one half (1/2).',
      examples: ['[Half, Half + 1]'],
      // NOT value-bracketed like `EulerGamma`: `holdUntil: 'never'` means
      // every use substitutes the literal `1/2` at canonicalization, whose
      // own handler-visible type already carries the exact value — a
      // ranged declaration here would never be read.
      type: 'rational',
      isConstant: true,
      holdUntil: 'never',
      value: ['Rational', 1, 2],
    },
    GoldenRatio: {
      description: 'The golden ratio φ = (1+√5)/2 ≈ 1.618.',
      examples: ['N(GoldenRatio)'],
      // Value-bracket ranged type. The value is the EXPRESSION `(1+√5)/2`,
      // whose static type cannot witness the bracket — the declaration is
      // accepted because standard-library definitions are TRUSTED
      // (user-ruled 2026-08-23) and validated empirically under
      // `console.assert` instead (`trustedValueInhabitsDeclaredType`).
      // The decimal bounds strictly bracket φ = 1.61803398874989484….
      type: 'real<1.618033988749894..1.618033988749895>',
      wikidata: 'Q41690',
      isConstant: true,
      holdUntil: 'N',
      value: ['Divide', ['Add', 1, ['Sqrt', 5]], 2],
    },
    CatalanConstant: {
      description: "Catalan's constant G ≈ 0.9160.",
      examples: ['N(CatalanConstant)'],
      // Value-bracket ranged type (G = 0.91596559417721901…); see
      // `GoldenRatio`.
      type: 'real<0.915965594177219..0.9159655941772191>',
      wikidata: 'Q855282',
      isConstant: true,
      holdUntil: 'N',
      value: {
        // From http://www.fullbooks.com/Miscellaneous-Mathematical-Constants1.html
        num: `0.91596559417721901505460351493238411077414937428167
                  21342664981196217630197762547694793565129261151062
                  48574422619196199579035898803325859059431594737481
                  15840699533202877331946051903872747816408786590902
                  47064841521630002287276409423882599577415088163974
                  70252482011560707644883807873370489900864775113225
                  99713434074854075532307685653357680958352602193823
                  23950800720680355761048235733942319149829836189977
                  06903640418086217941101917532743149978233976105512
                  24779530324875371878665828082360570225594194818097
                  53509711315712615804242723636439850017382875977976
                  53068370092980873887495610893659771940968726844441
                  66804621624339864838916280448281506273022742073884
                  31172218272190472255870531908685735423498539498309
                  91911596738846450861515249962423704374517773723517
                  75440708538464401321748392999947572446199754961975
                  87064007474870701490937678873045869979860644874974
                  64387206238513712392736304998503539223928787979063
                  36440323547845358519277777872709060830319943013323
                  16712476158709792455479119092126201854803963934243
                  `,
      },
    },
    EulerGamma: {
      description: 'The Euler–Mascheroni constant γ ≈ 0.5772.',
      examples: ['N(EulerGamma)'],
      keywords: ['euler-mascheroni', 'euler gamma'],
      // Value-bracket ranged type (γ = 0.57721566490153286…); see
      // `GoldenRatio`.
      type: 'real<0.5772156649015328..0.5772156649015329>',
      wikidata: 'Q273023',
      holdUntil: 'N',
      isConstant: true,
      // γ is computed on demand to the engine's working precision via the
      // Brent–McMillan algorithm (`BigDecimal.EULER_GAMMA`). The prior
      // hardcoded ~858-digit literal capped γ-dependent results at higher
      // precision (ROADMAP B12). Machine mode uses the double value.
      value: (engine) =>
        boxBignumResult(
          engine,
          bignumPreferred(engine)
            ? BigDecimal.eulerGamma(engine.precision)
            : 0.5772156649015328606
        ),
    },
  },

  {
    PreIncrement: {
      examples: ['PreIncrement(5)'],
      description: 'Increment a number by one.',
      signature: '(broadcastable<number>) -> number',
      // The value `x + 1`, built with `ce.function` (the `.add()` method folds
      // exact literals to a float). It had no evaluate handler, so
      // `PreIncrement(5)` stayed unevaluated.
      evaluate: ([x], { engine: ce }) =>
        ce.function('Add', [x, ce.One]).evaluate(),
      // n + 1 stays in the operand's numeric kind (except `imaginary`, which
      // the handler widens to complex), so the result claims that kind.
      type: (ops, context) =>
        BoxedType.forResult(kindClosureType(ops), context.engine._typeResolver),
    },
    PreDecrement: {
      examples: ['PreDecrement(5)'],
      description: 'Decrement a number by one.',
      signature: '(broadcastable<number>) -> number',
      // The value `x − 1`, built with `ce.function` (the `.add()` method folds
      // exact literals to a float). It had no evaluate handler, so
      // `PreDecrement(5)` stayed unevaluated.
      evaluate: ([x], { engine: ce }) =>
        ce.function('Subtract', [x, ce.One]).evaluate(),
      // n - 1 stays in the operand's numeric kind (except `imaginary`, which
      // the handler widens to complex), so the result claims that kind.
      type: (ops, context) =>
        BoxedType.forResult(kindClosureType(ops), context.engine._typeResolver),
    },
  },

  //
  // Property predicates
  //

  {
    IsPrime: {
      type: (ops, context) =>
        BoxedType.forResult(
          literalPredicateType(
            ops,
            (n) => Number.isInteger(n) && isPrimeNumber(n)
          ),
          context.engine._typeResolver
        ),
      description: '`IsPrime(n)` returns `True` if `n` is a prime number',
      wikidata: 'Q49008',
      complexity: 1200,
      // A membership predicate takes the WIDE numeric carrier and answers
      // `False` for a non-member: "is 3.5 prime?" is a well-formed question
      // whose answer is no, and a narrow `(integer)` carrier would turn that
      // answer into a type error (`docs/SIGNATURE-GUIDELINES.md` §3.3). `NaN`
      // rides in on that same carrier and is answered `False` by the handler
      // rather than propagated — what Contract B will express as
      // `nanBehavior: 'handle'` (`docs/ERROR-MODEL.md` §4).
      //
      // The infinities are the one part of `number` primality does not accept,
      // and the DECLARATION deliberately does not say so. A narrower spelling
      // (`complex | nan`) is a working carrier, but a declared parameter type
      // is also what an undeclared argument symbol is inferred FROM, so it
      // stamps the exclusion on the user's own symbol: `IsPrime(n)` declared
      // `n: complex | nan` — an implementation detail of this predicate
      // appearing in a name the program will use elsewhere. The carrier is
      // enforced in the handler instead, where it answers the same
      // `incompatible-type` error without touching inference.
      signature: '(broadcastable<number>) -> boolean',
      examples: ['[IsPrime(17), IsPrime(21)]'],
      parameters: [
        {
          description:
            'The number to test; a non-integer or an integer below 2 is not prime.',
          sample: '17',
        },
      ],
      nanBehavior: 'handle',
      // Under `.N()`, the operand is read as written when its float stands
      // for an exact integer (`exactIntegerOriginals()`): the float of
      // `2^89 − 1` is rounded to the working precision, and the handler
      // answered `False` for that Mersenne prime.
      evaluate: ([n], { engine, numericApproximation, expression }) => {
        [n] = exactIntegerOriginals([n], expression, numericApproximation);
        const outOfDomain = infiniteOperandOfIntegerPredicate(engine, n);
        if (outOfDomain !== undefined) return outOfDomain;
        const result = isPrime(n);
        if (result === undefined) return undefined;
        return engine.symbol(result ? 'True' : 'False');
      },
    },
    IsComposite: {
      type: (ops, context) =>
        BoxedType.forResult(
          literalPredicateType(
            ops,
            (n) => Number.isInteger(n) && n > 3 && !isPrimeNumber(n)
          ),
          context.engine._typeResolver
        ),
      description:
        '`IsComposite(n)` returns `True` if `n` is a composite number',
      complexity: 1200,
      // The same carrier as `IsPrime`, for the same reasons — see there.
      signature: '(broadcastable<number>) -> boolean',
      examples: ['[IsComposite(21), IsComposite(7)]'],
      parameters: [
        {
          description:
            'The number to test; a non-integer or an integer below 4 is not composite.',
          sample: '21',
        },
      ],
      nanBehavior: 'handle',
      // A composite number is a positive integer greater than 1 that is not
      // prime, so `0`, `1`, the negative integers and every non-integer are
      // neither prime nor composite. Compositeness is therefore not the
      // negation of primality, and `Not(IsPrime(n))` is the wrong definition
      // for it. `isComposite` is the shared one, used by the `:composite`
      // pattern guard in `rules.ts` as well.
      evaluate: ([n], { engine, numericApproximation, expression }) => {
        // The written operand is read under `.N()`, as for `IsPrime`.
        [n] = exactIntegerOriginals([n], expression, numericApproximation);
        const outOfDomain = infiniteOperandOfIntegerPredicate(engine, n);
        if (outOfDomain !== undefined) return outOfDomain;
        const result = isComposite(n);
        if (result === undefined) return undefined;
        return engine.symbol(result ? 'True' : 'False');
      },
    },

    IsOdd: {
      type: (ops, context) =>
        BoxedType.forResult(
          literalPredicateType(
            ops,
            (n) => Number.isInteger(n) && Math.abs(n % 2) === 1
          ),
          context.engine._typeResolver
        ),
      description: '`IsOdd(n)` returns `True` if `n` is an odd number',
      complexity: 1200,
      // The same arrangement as `IsPrime`: the wide carrier with the
      // infinities enforced by the handler, `NaN` handled (answered `False`,
      // as every non-integer is — "is 2.5 odd?" is a well-formed question
      // whose answer is no). See the `IsPrime` comment for why the exclusion
      // of the infinities is not written into the declaration.
      signature: '(broadcastable<number>) -> boolean',
      examples: ['[IsOdd(7), IsOdd(8)]'],
      parameters: [
        {
          description: 'The number to test; a non-integer is not odd.',
          sample: '7',
        },
      ],
      nanBehavior: 'handle',
      // The written operand is read under `.N()`, as for `IsPrime`.
      evaluate: ([n], { engine, numericApproximation, expression }) =>
        parityPredicate(
          engine,
          exactIntegerOriginals([n], expression, numericApproximation)[0],
          'odd'
        ),
    },
    IsEven: {
      type: (ops, context) =>
        BoxedType.forResult(
          literalPredicateType(ops, (n) => Number.isInteger(n) && n % 2 === 0),
          context.engine._typeResolver
        ),
      description: '`IsEven(n)` returns `True` if `n` is an even number',
      complexity: 1200,
      // Its own head, NOT `Not(IsOdd(n))`: a non-integer is neither odd nor
      // even, so the negation answered `True` for `2.5`, `NaN` and `2 + 3i`
      // (and `IsEven(x)` printed as `¬IsOdd(x)`). Same carrier and NaN
      // policy as `IsOdd`.
      signature: '(broadcastable<number>) -> boolean',
      examples: ['[IsEven(7), IsEven(8)]'],
      parameters: [
        {
          description: 'The number to test; a non-integer is not even.',
          sample: '8',
        },
      ],
      nanBehavior: 'handle',
      // The written operand is read under `.N()`, as for `IsPrime`.
      evaluate: ([n], { engine, numericApproximation, expression }) =>
        parityPredicate(
          engine,
          exactIntegerOriginals([n], expression, numericApproximation)[0],
          'even'
        ),
    },
    // @todo: Divisor:
  },
  {
    GCD: {
      description: 'Greatest Common Divisor',
      complexity: 1200,
      // including collections
      signature: '(any*) -> number',
      parameters: [
        {
          description:
            'An integer, a polynomial or a list of integers; with no argument the result is 0.',
          sample: '12',
        },
      ],
      examples: ['[GCD(12, 18), GCD(12, 18, 27)]'],
      // Integer operands → a positive integer; polynomial operands → a
      // (monic) polynomial whose type and sign aren't known statically.
      type: (ops, context) =>
        BoxedType.forResult(
          tupleOperandType(ops) ??
            (ops.every((x) => factsOf(x.type).integer) ? 'integer' : 'number'),
          context.engine._typeResolver
        ),
      // gcd ≥ 0, and positive iff some argument is nonzero (gcd(0,…,0) = 0).
      sgn: (ops) => {
        if (!ops.every((x) => x.isInteger)) return undefined;
        if (
          ops.some((x) => {
            const s = x.sgn;
            return s === 'positive' || s === 'negative' || s === 'not-zero';
          })
        )
          return 'positive';
        return 'non-negative';
      },
      // A bare tuple operand is refused at boxing (`canonicalRefusingTuples`),
      // an operand whose tuple type was inferred when the call is evaluated.
      canonical: (ops, { engine }) =>
        canonicalRefusingTuples(engine, 'GCD', ops),
      evaluate: (xs, { engine, numericApproximation, expression }) => {
        const tupleRefusal = tupleOperandRefusal(engine, xs);
        if (tupleRefusal !== undefined) return tupleRefusal;
        // Under `.N()`, an exact integer operand is read exactly
        // (`exactIntegerOriginals()`): the float of `2^100` has no unit digit.
        // A `Sort` that could not order its elements is read as its source
        // (`gcdLcmOperands()`).
        xs = gcdLcmOperands(xs, expression, numericApproximation);
        // Integer operands take the fast numeric path. Otherwise, attempt a
        // univariate polynomial GCD (e.g. GCD(x²+3x+2, x²+4x+3) → x+1),
        // falling back to the numeric path — which folds any integer operands
        // and leaves the rest as an unevaluated GCD.
        if (!xs.every((x) => x.isInteger)) {
          const poly = polynomialGCDMulti(xs);
          if (poly !== undefined) return poly;
        }
        return evaluateGcdLcm(engine, xs, 'GCD');
      },
    },
    LCM: {
      description: 'Least Common Multiple',
      complexity: 1200,
      // including collections
      // Integer operands → a positive integer; non-integer real operands →
      // a (non-negative) real via the tolerant float LCM.
      signature: '(any*) -> number',
      examples: ['[LCM(4, 6), LCM(4, 6, 10)]'],
      parameters: [
        {
          description:
            'An integer, or a collection of integers; with no argument the result is 1.',
          sample: '6',
        },
      ],
      type: (ops, context) =>
        BoxedType.forResult(
          tupleOperandType(ops) ??
            (ops.every((x) => factsOf(x.type).integer) ? 'integer' : 'number'),
          context.engine._typeResolver
        ),
      // lcm ≥ 0; zero as soon as ANY argument is zero (lcm(0, n) = 0), and
      // positive only when every argument is provably nonzero.
      sgn: (ops) => {
        if (!ops.every((x) => x.isInteger)) return undefined;
        if (
          ops.every((x) => {
            const s = x.sgn;
            return s === 'positive' || s === 'negative' || s === 'not-zero';
          })
        )
          return 'positive';
        if (ops.some((x) => x.isSame(0))) return 'zero';
        return 'non-negative';
      },
      // A bare tuple operand is refused as for `GCD`.
      canonical: (ops, { engine }) =>
        canonicalRefusingTuples(engine, 'LCM', ops),
      evaluate: (xs, { engine, numericApproximation, expression }) =>
        tupleOperandRefusal(engine, xs) ??
        evaluateGcdLcm(
          engine,
          gcdLcmOperands(xs, expression, numericApproximation),
          'LCM'
        ),
    },

    Numerator: {
      description: 'Numerator of an expression',
      complexity: 1200,
      // A call with a surplus operand is refused whole by `evaluate`
      // (`surplusOperandError`), never fanned over a surplus list.
      broadcastExemptions: ['surplus-operands'],

      lazy: true,
      // A STRUCTURAL accessor, not a numeric function: it reads the
      // numerator of whatever it is given, a symbol included, and the
      // invariant `Numerator(v) / Denominator(v) = v` holds at every point
      // of `number`. A number that is not a quotient is its own numerator
      // over the denominator `1` — `NaN` and the infinities included
      // (`NumeratorDenominator(NaN)` is `(NaN, 1)`), which is why the
      // carrier stays the whole of `number` and `NaN` is HANDLED rather
      // than propagated (`Denominator(NaN)` is `1`, not `NaN`). Ruling
      // recorded in `docs/plans/2026-08-30-error-model-implementation.md`,
      // Phase F batch 10. The same holds for `Denominator` and
      // `NumeratorDenominator` below.
      signature: '(broadcastable<number>) -> number | nothing',
      examples: ['[Numerator(3/4), Numerator(x / y)]'],
      parameters: [
        {
          description:
            'The fraction or the expression whose numerator is taken; an integer is its own numerator.',
          sample: '3/4',
        },
      ],
      nanBehavior: 'handle',
      canonical: (ops, { engine }) => {
        // **IMPORTANT**: We want Numerator to work on non-canonical
        // expressions, so that you can determine if a user input is
        // reducible, for example.
        // Every shortcut below applies to a ONE-operand call only. A call with
        // more operands keeps them all: a user extension of this operator can
        // read them as options, and the shortcut must not drop them (issue
        // #442). The built-in `evaluate` handler reads the first operand
        // only and refuses a call with more (`surplusOperandError`). The
        // same rule holds for `Denominator` and `NumeratorDenominator`
        // below.
        ops = accessorOperands(ops);
        if (ops.length === 0) return engine.Nothing;
        const op = ops[0];
        if (
          ops.length === 1 &&
          (op.operator === 'Rational' || op.operator === 'Divide') &&
          isFunction(op)
        )
          return op.op1;
        return engine._fn('Numerator', canonical(engine, ops));
      },
      sgn: ([x]) => x.sgn,
      evaluate: (ops, { engine, numericApproximation, expression }) => {
        const ce = engine;
        if (ops.length === 0) return ce.Nothing;
        const surplus = surplusOperandError(ce, 'Numerator', ops, expression);
        if (surplus !== undefined) return surplus;
        const op = ops[0];
        if (
          (op.operator === 'Rational' || op.operator === 'Divide') &&
          isFunction(op)
        )
          return op.op1.evaluate({ numericApproximation });
        // The operand is HELD (`lazy`), so it must be evaluated here before
        // its numerator is read: a symbol holding `1/2` has the numerator
        // `1`, not itself. Exactly, then numericized: the numerator of
        // `1/2` is `1` on both routes, while `0.5` has no numerator but
        // itself.
        const v = accessorOperand(ce, op);
        if (!v.isValid) return v;
        const result = v.numerator;
        return numericApproximation ? result.N() : result;
      },
    },

    Denominator: {
      description: 'Denominator of an expression',
      complexity: 1200,
      // A call with a surplus operand is refused whole by `evaluate`
      // (`surplusOperandError`), never fanned over a surplus list.
      broadcastExemptions: ['surplus-operands'],

      lazy: true,
      // A structural accessor over the whole of `number`, `NaN` handled —
      // see `Numerator`.
      signature: '(broadcastable<number>) -> number | nothing',
      parameters: [
        {
          description:
            'The fraction or expression, read as written: `Denominator(6/8)` is 8.',
          sample: '3/4',
        },
      ],
      examples: ['[Denominator(3/4), Denominator(x / y)]'],
      nanBehavior: 'handle',
      canonical: (ops, { engine }) => {
        // **IMPORTANT**: We want Denominator to work on non-canonical
        // expressions, so that you can determine if a user input is
        // reductible, for example.
        ops = accessorOperands(ops);
        if (ops.length === 0) return engine.Nothing;
        const op = ops[0];
        if (
          ops.length === 1 &&
          (op.operator === 'Rational' || op.operator === 'Divide') &&
          isFunction(op)
        )
          return op.op2;
        const num = ops.length === 1 ? asRational(op) : undefined;
        if (num !== undefined) return engine.number(num[1]);
        return engine._fn('Denominator', canonical(engine, ops));
      },
      sgn: () => 'positive',
      evaluate: (ops, { engine, numericApproximation, expression }) => {
        const ce = engine;
        if (ops.length === 0) return ce.Nothing;
        const surplus = surplusOperandError(ce, 'Denominator', ops, expression);
        if (surplus !== undefined) return surplus;
        const op = ops[0];
        if (
          (op.operator === 'Rational' || op.operator === 'Divide') &&
          isFunction(op)
        )
          return op.op2.evaluate({ numericApproximation });
        // The held operand is evaluated first — see `Numerator`.
        const v = accessorOperand(ce, op);
        if (!v.isValid) return v;
        const result = v.denominator;
        return numericApproximation ? result.N() : result;
      },
    },

    NumeratorDenominator: {
      description: 'Sequence of Numerator and Denominator of an expression',
      complexity: 1200,
      // A call with a surplus operand is refused whole by `evaluate`
      // (`surplusOperandError`), never fanned over a surplus list.
      broadcastExemptions: ['surplus-operands'],

      lazy: true,
      // A structural accessor over the whole of `number`, `NaN` handled —
      // see `Numerator`.
      signature: '(broadcastable<number>) -> tuple<number, number> | nothing',
      examples: ['NumeratorDenominator(3/4)'],
      parameters: [
        {
          description:
            'The fraction or the expression whose numerator and denominator are taken; an integer n gives (n, 1).',
          sample: '3/4',
        },
      ],
      nanBehavior: 'handle',
      canonical: (ops, { engine }) => {
        // **IMPORTANT**: We want NumeratorDenominator to work on non-canonical
        // expressions, so that you can determine if a user input is
        // reductible, for example.
        ops = accessorOperands(ops);
        if (ops.length === 0) return engine.Nothing;
        const op = ops[0];
        if (
          ops.length === 1 &&
          (op.operator === 'Rational' || op.operator === 'Divide') &&
          isFunction(op)
        )
          return engine.tuple(...op.ops);
        // Canonicalization is value-blind (the same rule as `Denominator`
        // above): a rational LITERAL folds here, a symbol holding one does
        // not — its pair is read by `evaluate`, so the canonical form does
        // not depend on the symbol's current assignment.
        const num = ops.length === 1 ? asRational(op) : undefined;
        if (num !== undefined)
          return engine.tuple(engine.number(num[0]), engine.number(num[1]));
        return engine._fn('NumeratorDenominator', canonical(engine, ops));
      },

      evaluate: (ops, { engine, numericApproximation, expression }) => {
        const ce = engine;
        if (ops.length === 0) return ce.Nothing;
        const surplus = surplusOperandError(
          ce,
          'NumeratorDenominator',
          ops,
          expression
        );
        if (surplus !== undefined) return surplus;
        const op = ops[0];
        if (
          (op.operator === 'Rational' || op.operator === 'Divide') &&
          isFunction(op)
        )
          return ce.tuple(
            op.op1.evaluate({ numericApproximation }),
            op.op2.evaluate({ numericApproximation })
          );

        // The held operand is evaluated first — see `Numerator`.
        const v = accessorOperand(ce, op);
        if (!v.isValid) return v;
        const [num, den] = v.numeratorDenominator;
        return numericApproximation
          ? ce.tuple(num.N(), den.N())
          : ce.tuple(num, den);
      },
    },
  },

  //
  // Arithmetic on collections: Min, Max, Sum, Product
  //
  {
    Max: {
      description:
        'Maximum of the supplied values, or NaN when there are none.',
      complexity: 1200,
      // including collections
      signature: '(value*) -> number',
      examples: ['[Max(3, 7, 2), Max([3, 7, 2])]'],
      parameters: [
        {
          description:
            'A number, or a collection or an interval whose elements are compared; with no argument the result is NaN.',
          sample: '3',
        },
      ],
      // A data-consuming aggregate: it OWNS its `Missing` runtime (§3.C). An
      // absent datum (a `Missing` operand or element, or a `NaN`) or empty
      // input evaluates to `NaN` (I6 absorption). `missingStrip: 'all'` (the
      // default) lets a `Missing` operand validate against `(value*)`.
      missingBehavior: 'handle',
      type: (ops, context) =>
        BoxedType.forResult(
          // A residue class has no order: the call is an error
          // (`residueExtremumError`).
          tupleOperandType(ops) ??
            residueExtremumError(ops, context.engine) ??
            kindExtremumType(
              ops,
              context.engine,
              (o) => extremumTypeOnTypes(o, 'max'),
              'Max'
            ) ??
            extremumTypeOnTypes(ops, 'max'),
          context.engine._typeResolver
        ),
      sgn: (ops) => {
        if (ops.length === 0) return 'unsigned';
        if (ops.some((x) => x.isExtendedReal == false || x.isNaN))
          return 'unsigned';
        if (ops.some((x) => x.isExtendedReal == false || x.isNaN !== false))
          return undefined;
        if (ops.some((x) => x.isPositive)) return 'positive';
        if (ops.every((x) => x.isNonPositive))
          return ops.some((x) => x.isSame(0)) ? 'zero' : 'non-positive';
        if (ops.some((x) => x.isNonNegative)) return 'non-negative';
        if (ops.every((x) => x.isNegative)) return 'negative';
        // The max of operands that are EACH provably nonzero is one of them,
        // hence nonzero. (Some-quantified this would be wrong: one nonzero
        // negative operand does not prevent the max from being 0.)
        if (
          ops.every((x) => {
            const s = x.sgn;
            return s === 'positive' || s === 'negative' || s === 'not-zero';
          })
        )
          return 'not-zero';
        return undefined;
      },
      // A bare tuple operand is refused at boxing (`canonicalRefusingTuples`).
      canonical: (ops, { engine }) =>
        canonicalRefusingTuples(engine, 'Max', ops),
      evaluate: (xs, { engine }) => evaluateMinMax(engine, xs, 'Max'),
      evaluateAsync: (xs, options) => evaluateMinMaxAsync(xs, options, 'Max'),
    },

    Min: {
      description:
        'Minimum of the supplied values, or NaN when there are none.',
      complexity: 1200,
      // including collections
      signature: '(value*) -> number',
      examples: ['[Min(3, 7, 2), Min([3, 7, 2])]'],
      parameters: [
        {
          description:
            'A number, or a collection or an interval whose elements are compared; with no argument the result is NaN.',
          sample: '3',
        },
      ],
      missingBehavior: 'handle',
      type: (ops, context) =>
        BoxedType.forResult(
          tupleOperandType(ops) ??
            residueExtremumError(ops, context.engine) ??
            kindExtremumType(
              ops,
              context.engine,
              (o) => extremumTypeOnTypes(o, 'min'),
              'Min'
            ) ??
            extremumTypeOnTypes(ops, 'min'),
          context.engine._typeResolver
        ),
      sgn: (ops) => {
        if (ops.length === 0) return 'unsigned';
        if (ops.some((x) => x.isExtendedReal == false || x.isNaN))
          return 'unsigned';
        if (ops.some((x) => x.isExtendedReal == false || x.isNaN !== false))
          return undefined;
        if (ops.some((x) => x.isNegative)) return 'negative';
        if (ops.every((x) => x.isNonNegative))
          return ops.some((x) => x.isSame(0)) ? 'zero' : 'non-negative';
        if (ops.some((x) => x.isNonPositive)) return 'non-positive';
        if (ops.every((x) => x.isPositive)) return 'positive';
        return undefined;
      },
      // A bare tuple operand is refused at boxing (`canonicalRefusingTuples`).
      canonical: (ops, { engine }) =>
        canonicalRefusingTuples(engine, 'Min', ops),
      evaluate: (xs, { engine }) => evaluateMinMax(engine, xs, 'Min'),
      evaluateAsync: (xs, options) => evaluateMinMaxAsync(xs, options, 'Min'),
    },

    // Element-wise binary max/min (the NumPy `maximum`/`minimum` primitive).
    // Unlike `Max`/`Min` — which *reduce* all operands (including a
    // collection's elements) to a single scalar — these broadcast: a scalar and
    // a collection give a collection of the per-element extremum, two
    // collections zip, two scalars give a scalar.
    //
    // `ElementMax`, `ElementMin` and `Clamp` share one Contract B
    // declaration, because they are one piece of mathematics: an extremum
    // (and the `min(max(x, lo), hi)` clamp built from two of them) is
    // defined by the ORDER of the real line, which the complex numbers
    // lack — the criterion `docs/ERROR-MODEL.md` §4 gives for the
    // real-vs-complex choice. So the carrier is the EXTENDED real line in
    // every slot: `±∞` are ordinary values here (`max(+∞, 1) = +∞`,
    // `clamp(−∞, 0, 1) = 0`), while a non-real operand and `~oo` are
    // off-carrier — an `incompatible-type` error at BOXING, where they
    // used to leave the application inert forever. These heads have no
    // `canonical` handler and no fast path, so the boxing-time signature
    // validation is the seam, and the dispatch-time conformance re-test
    // refutes an off-carrier value that only arrives later (a symbol
    // assigned `i` after boxing). The order is total on the whole carrier,
    // `lo > hi` included (`Clamp(5, 1, 0) = 0`), so there is no domain
    // condition: `partiality: 'total'`. `NaN` propagates — declared
    // explicitly, since the extended carrier is not a subtype of `complex`
    // and the derived policy would be `reject` — and the framework's gate,
    // not `scalarExtremum`'s own NaN test, is what answers it now.
    ElementMax: {
      description:
        'Element-wise maximum: broadcasts scalars over collections (and zips collections), returning a collection; all-scalar arguments give a scalar. Variadic.',
      examples: ['ElementMax([1, 5, 3], [4, 2, 6])'],
      complexity: 1200,
      // See the shared note above the `ElementMax` entry for the carrier.
      signature:
        '(broadcastable<real | signed_infinity>, broadcastable<real | signed_infinity>+) -> real | signed_infinity',
      parameters: [
        {
          description: 'A number, or a collection of numbers.',
          sample: '3',
        },
        {
          description:
            'More numbers or collections; two collections are compared element by element and must have the same length.',
          sample: '5',
        },
      ],
      nanBehavior: 'propagate',
      partiality: 'total',
      type: (ops, context) =>
        BoxedType.forResult(
          // A value of a kind with `compare` (a measurement) is ordered by
          // its hook, and the result is one of the operands as written
          // (`kindExtremumType()`), as for `Clamp`.
          kindExtremumType(
            ops,
            context.engine,
            (o) => elementExtremumTypeOnTypes(o) ?? 'number',
            'ElementMax'
          ) ??
            extremumRangeTypeOnTypes('max', ops) ??
            elementExtremumTypeOnTypes(ops),
          context.engine._typeResolver
        ),
      evaluate: (ops, { numericApproximation }) =>
        foldExtremum(ops, true, numericApproximation === true),
    },

    ElementMin: {
      description:
        'Element-wise minimum: broadcasts scalars over collections (and zips collections), returning a collection; all-scalar arguments give a scalar. Variadic.',
      examples: ['ElementMin([1, 5, 3], [4, 2, 6])'],
      complexity: 1200,
      // See the shared note above the `ElementMax` entry for the carrier.
      signature:
        '(broadcastable<real | signed_infinity>, broadcastable<real | signed_infinity>+) -> real | signed_infinity',
      parameters: [
        {
          description: 'A number, or a collection of numbers.',
          sample: '3',
        },
        {
          description:
            'More numbers or collections; two collections are compared element by element and must have the same length.',
          sample: '5',
        },
      ],
      nanBehavior: 'propagate',
      partiality: 'total',
      type: (ops, context) =>
        BoxedType.forResult(
          // A value of a kind with `compare` (a measurement) is ordered by
          // its hook, and the result is one of the operands as written
          // (`kindExtremumType()`), as for `Clamp`.
          kindExtremumType(
            ops,
            context.engine,
            (o) => elementExtremumTypeOnTypes(o) ?? 'number',
            'ElementMin'
          ) ??
            extremumRangeTypeOnTypes('min', ops) ??
            elementExtremumTypeOnTypes(ops),
          context.engine._typeResolver
        ),
      evaluate: (ops, { numericApproximation }) =>
        foldExtremum(ops, false, numericApproximation === true),
    },

    Clamp: {
      description:
        'Clamp a value to the range [lo, hi] = min(max(x, lo), hi). Broadcasts over collection arguments.',
      examples: ['[Clamp(12, 0, 10), Clamp(-3, 0, 10), Clamp(5, 0, 10)]'],
      complexity: 1200,
      // See the shared note above the `ElementMax` entry for the carrier.
      signature:
        '(x: broadcastable<real | signed_infinity>, lower: broadcastable<real | signed_infinity>, upper: broadcastable<real | signed_infinity>) -> real | signed_infinity',
      parameters: {
        x: { description: 'The value to clamp.', sample: '12' },
        lower: { description: 'The lower bound.', sample: '0' },
        upper: {
          description:
            'The upper bound; when it is below `lower`, the result is `upper`.',
          sample: '10',
        },
      },
      nanBehavior: 'propagate',
      partiality: 'total',
      type: (ops, context) =>
        BoxedType.forResult(
          // A value of a kind with `compare` is ordered by its hook, and the
          // result is the operand or a bound as written
          // (`kindExtremumType()`).
          kindExtremumType(
            ops,
            context.engine,
            (o) => elementExtremumTypeOnTypes(o) ?? 'number',
            'Clamp'
          ) ??
            extremumRangeTypeOnTypes('clamp', ops) ??
            elementExtremumTypeOnTypes(ops),
          context.engine._typeResolver
        ),
      evaluate: ([x, lo, hi], { numericApproximation }) => {
        // max(x, lo) then min(·, hi). Keep the intermediate exact; numericize
        // only the final result. Stays symbolic if any comparison is undecided.
        const lower = scalarExtremum(x, lo, true, false);
        if (lower === undefined) return undefined;
        return scalarExtremum(lower, hi, false, numericApproximation === true);
      },
    },

    Smoothstep: {
      description:
        'Smooth Hermite interpolation between 0 and 1 as x goes from edge0 to edge1: t²(3 − 2t) with t = Clamp((x − edge0)/(edge1 − edge0), 0, 1). Broadcasts over collection arguments.',
      examples: [
        '[Smoothstep(0, 1, -1), Smoothstep(0, 1, 1/2), Smoothstep(0, 1, 2)]',
      ],
      complexity: 1200,
      signature:
        '(edge0: broadcastable<real | signed_infinity>, edge1: broadcastable<real | signed_infinity>, x: broadcastable<real | signed_infinity>) -> real | nan',
      parameters: {
        edge0: {
          description:
            'The value of x at which the result starts to rise from 0.',
          sample: '0',
        },
        edge1: {
          description:
            'The value of x at which the result reaches 1; an edge1 below edge0 makes the curve fall from 1 to 0.',
          sample: '1',
        },
        x: {
          description: 'The point at which the curve is evaluated.',
          sample: '0.25',
        },
      },
      nanBehavior: 'propagate',
      // A finite real when both edges are finite. An infinite edge can give
      // a quotient with no value (`∞/∞` for `Smoothstep(−∞, ∞, 0)`).
      type: ([e0, e1], context) =>
        BoxedType.forResult(
          e0 !== undefined &&
            e1 !== undefined &&
            isSubtype(e0.type, 'finite_real') &&
            isSubtype(e1.type, 'finite_real')
            ? 'real'
            : 'real | nan',
          context.engine._typeResolver
        ),
      // The operands are `e0`, `e1`, `x`, in the order of the GLSL
      // built-in `smoothstep(e0, e1, x)`. With `e0 = e1` the result is the
      // step function (0 when `x < e0`, else 1), the limit of the formula.
      // With `e0 > e1` the formula is used as written: the result falls from
      // 1 to 0 as `x` goes from `e1` to `e0`. The built-in has no defined
      // result when `e0 >= e1`, so the shader targets write the formula out
      // (`_gpu_smoothstep`), and every target
      // gives these values.
      evaluate: ([e0, e1, x], { engine: ce, numericApproximation }) => {
        const n = numericApproximation === true;
        // The edges are compared by their exact order, with no tolerance, as
        // the compiled targets compare them: `Smoothstep(0, 1e-12, 5e-13)` is
        // `1/2`, not the step of equal edges.
        const edges = exactOrder(e0, e1);
        if (edges === undefined) return undefined;
        if (edges === 0) {
          const below = exactOrder(x, e0);
          if (below === undefined) return undefined;
          return below < 0 ? ce.Zero : ce.One;
        }
        // t = Clamp((x − e0) / (e1 − e0), 0, 1), exact when the operands are.
        // The differences are evaluated first, so that an infinite edge
        // gives `∞/∞` and its `NaN`.
        const ratio = ce
          .function('Divide', [
            ce.function('Subtract', [x, e0]).evaluate(),
            ce.function('Subtract', [e1, e0]).evaluate(),
          ])
          .evaluate();
        const lower = scalarExtremum(ratio, ce.Zero, true, false);
        if (lower === undefined) return undefined;
        const t = scalarExtremum(lower, ce.One, false, false);
        if (t === undefined) return undefined;
        const value = ce
          .function('Multiply', [
            ce.function('Square', [t]),
            ce.function('Subtract', [
              ce.number(3),
              ce.function('Multiply', [ce.number(2), t]),
            ]),
          ])
          .evaluate();
        return n ? value.N() : value;
      },
    },

    Supremum: {
      description:
        'The least upper bound of numbers, collections and intervals: like `Max`, but the open end of an interval is a bound too.',
      complexity: 1200,
      // including collections

      signature: '(value*) -> number',
      examples: ['[Supremum(1, 3, 2), Supremum(Interval(0, 1))]'],
      parameters: [
        {
          description:
            'A number, or a collection or an interval whose elements are bounded.',
          sample: 'interval(0, open(1))',
        },
      ],
      missingBehavior: 'handle',
      type: (ops, context) =>
        BoxedType.forResult(
          extremumTypeOnTypes(ops),
          context.engine._typeResolver
        ),
      evaluate: (xs, { engine }) => evaluateMinMax(engine, xs, 'Supremum'),
      evaluateAsync: (xs, options) =>
        evaluateMinMaxAsync(xs, options, 'Supremum'),
    },

    Infimum: {
      description:
        'The greatest lower bound of numbers, collections and intervals: like `Min`, but the open end of an interval is a bound too.',
      complexity: 1200,
      // including collections

      signature: '(value*) -> number',
      examples: ['[Infimum(1, 3, 2), Infimum(Interval(0, 1))]'],
      parameters: [
        {
          description:
            'A number, or a collection or an interval whose elements are bounded.',
          sample: 'interval(open(0), 1)',
        },
      ],
      missingBehavior: 'handle',
      type: (ops, context) =>
        BoxedType.forResult(
          extremumTypeOnTypes(ops),
          context.engine._typeResolver
        ),
      evaluate: (xs, { engine }) => evaluateMinMax(engine, xs, 'Infimum'),
      evaluateAsync: (xs, options) =>
        evaluateMinMaxAsync(xs, options, 'Infimum'),
    },

    Distance: {
      description:
        'Euclidean distance between two points, broadcasting over a list of points.',
      examples: ['[Distance((0, 0), (3, 4)), Distance([1, 2, 3], [4, 6, 3])]'],
      complexity: 6000,
      // The parameter admits a POINT (a `tuple`, or the flat `list<number>`
      // spelling a data import produces) and a LIST of points (`list<tuple>`,
      // or the `list<list<number>>` spelling; a matrix is a list of its
      // rows, so it is a `list<list<number>>` too). Deliberately NOT
      // `value`/`any`: a scalar or a string must still be rejected at the call
      // boundary (Tycho items 130/138).
      signature:
        '(tuple | list<tuple> | list<number> | list<list<number>>, tuple | list<tuple> | list<number> | list<list<number>>) -> number',
      parameters: [
        {
          description:
            'A point, or a list of points that gives one distance per point.',
          sample: '(0, 0)',
        },
        {
          description:
            'The other point, or a list of points paired with the first list in order.',
          sample: '(3, 4)',
        },
      ],
      // An `At` access types `missing | tuple<…>` (the out-of-range arm);
      // strip-before-validate (§3.B) admits it, or `Distance(S[n], p)` errors
      // at canonicalization (Tycho item 164's sibling). The runtime marker is
      // answered by the §3.E gate of the evaluation driver for a bare absent
      // operand (since 2026-09-25 the gate stands aside beside a collection
      // operand for a broadcastable operator only, and `Distance` is not
      // one), and by `evaluate` below for the routes that reach it directly.
      missingBehavior: 'propagate',
      // A restricted point `P {c}`, or a restricted list of points, whose
      // condition is not decided moves out of the application:
      // `Distance((3, 4) {0 < t}, (0, 0))` is `5 {0 < t}`
      // (`threadsConditionals`, see `types-definitions.ts`).
      threadsConditionals: true,
      // A point-list operand broadcasts: one distance per point.
      type: ([a, b], context) => {
        const pa = a ? isPointListType(a.type) : false;
        const pb = b ? isPointListType(b.type) : false;
        if (pa === true || pb === true)
          return BoxedType.forResult(
            { kind: 'list', elements: 'number' },
            context.engine._typeResolver
          );
        // An operand that COULD be a list of points — an indexed collection
        // whose ELEMENT type is unknown, e.g. a base declared with the bare
        // `indexed_collection` type — must not be reported as the scalar: a
        // compile target that trusts a bare `number` here lowers
        // `Min(Distance(S, p))` to `Math.min(<array>)`, a silent `NaN` behind
        // `success: true` (Tycho item 143). Report the union instead, so the
        // consumer (and the lowering) sees that both shapes are possible.
        if (pa === undefined || pb === undefined)
          return BoxedType.forResult(
            'number | list<number>',
            context.engine._typeResolver
          );
        // Point-to-point: a distance is the norm of the difference, so it is
        // real whatever the coordinates are — and `number` (which admits
        // complex) is refused by every `real`-declared slot. Read off the
        // coordinates both literal points expose; a point-TYPED symbol has
        // none, and keeps the wide `number`.
        //
        // Every coordinate must be PROVEN finite for the norm claim to carry
        // over to a distance. `euclideanNormType` says `real | +oo` for
        // components on the extended real line, on the grounds that a norm
        // takes the modulus of each component and so can never be NaN. A
        // distance norms the DIFFERENCES instead, and `∞ − ∞` is NaN — which
        // `real | +oo` excludes — so an unproven coordinate demotes to the top
        // numeric type here where a plain `Norm` may still be sharp.
        const ca = a ? operandChildren(a) : undefined;
        const cb = b ? operandChildren(b) : undefined;
        if (ca !== undefined && cb !== undefined) {
          const coords = [...ca, ...cb];
          if (
            !coords.every(
              (c) => c.facts.finite === true || factsOf(c.type).complex
            )
          )
            return BoxedType.forResult('number', context.engine._typeResolver);
          return BoxedType.forResult(
            euclideanNormType(coords),
            context.engine._typeResolver
          );
        }
        return BoxedType.forResult('number', context.engine._typeResolver);
      },
      evaluate: ([a, b], { engine: ce, numericApproximation, expression }) => {
        // An absent point absorbs — substituted here because the §3.E gate
        // defers to the collection operand (see `missingBehavior` above).
        // The marker is the one of the codomain, read off the type of the
        // application (`absentScalarMarker`): `NaN` for the distance between
        // two points, a number (§3.C), and `Missing` for the distances of a
        // list of points, a list — the value of a restricted list of points
        // whose condition is false, as for `Dot` and `Norm`. Both symbols
        // that name an absent datum are read here (user ruling of
        // 2026-09-22); the same two names are tested by
        // `isAbsentScalarSymbol` (`boxed-expression/validate.ts`).
        if (isAbsentSymbol(a) || isAbsentSymbol(b))
          return absentScalarMarker(ce, expression);
        // A selection at each position whose elements cannot be read yet has
        // no value to reject: the application stays held.
        if (isElementwiseWhich(a) || isElementwiseWhich(b)) return undefined;
        // An operand is read as a point, and then as a list of points.
        const aSource = operandOfOneWalk(a);
        const bSource = operandOfOneWalk(b);
        if (!aSource || !bSource) return undefined;
        a = aSource;
        b = bSource;
        const pa = pointOperand(a);
        const pb = pointOperand(b);
        // Point-to-point: the scalar distance.
        if (pa && pb) return pointDistance(pa, pb, ce, numericApproximation);

        const la = pa ? undefined : pointListOperand(a);
        const lb = pb ? undefined : pointListOperand(b);
        // Neither a point nor a list of points (a list of scalars, a symbolic
        // operand, an oversized collection): reject as before.
        if (!(pa || la) || !(pb || lb)) return ce.error('incompatible-type');

        // Broadcast: a point against a list of points, or two lists of points
        // pairwise. Two lists must have the SAME length — the lifted-operator
        // convention (docs/BROADCAST-MODEL.md), no truncation to the shortest.
        if (la && lb && la.length !== lb.length)
          return ce.error('incompatible-dimensions');
        const n = (la ?? lb!).length;
        const results: Expression[] = [];
        for (let i = 0; i < n; i++) {
          const ca = la ? la[i] : pa!;
          const cb = lb ? lb[i] : pb!;
          // A cell that is not a point (`pointListOperand`): an absent point
          // has no distance, and its cell is `Missing`, as an operator over
          // `Missing` gives `Missing`; a restricted point is applied `Distance` again, and the
          // conditional-value lift moves its condition to its distance.
          if (!Array.isArray(ca) || !Array.isArray(cb)) {
            // The other side of the pair is the point at position `i`: the
            // point operand itself, or the cell `i` of a list of points, not
            // the whole list (which would broadcast a second time and put a
            // list in cell `i`).
            const xa = Array.isArray(ca)
              ? la
                ? ce.function('Tuple', ca)
                : a
              : (ca as Expression);
            const xb = Array.isArray(cb)
              ? lb
                ? ce.function('Tuple', cb)
                : b
              : (cb as Expression);
            if (isAbsentSymbol(xa) || isAbsentSymbol(xb)) {
              results.push(ce.Missing);
              continue;
            }
            const d = ce
              .function('Distance', [xa, xb])
              .evaluate({ numericApproximation });
            if (isFunction(d, 'Error')) return d;
            results.push(d);
            continue;
          }
          const d = pointDistance(ca, cb, ce, numericApproximation);
          // A malformed point (a dimension mismatch, a non-numeric coordinate)
          // is the whole call's error, not one element of the result list. A
          // non-finite coordinate is not malformed and has an in-band value,
          // so it produces an ordinary element (`+oo` or NaN).
          if (isFunction(d, 'Error')) return d;
          results.push(d);
        }
        return ce.function('List', results);
      },
    },

    Product: {
      description:
        '`Product(f, (k, a, b))` computes the product of `f` for `k` from `a` to `b`; `Product(L)` multiplies the elements of a collection `L`.',
      wikidata: 'Q901718',
      complexity: 1000,

      // The body is kept as written for the `canonical` handler. The index
      // of each indexing-set operand (from operand 1) is this operator's
      // BOUND variable, declared in its own scope: `integer` for a
      // range-shaped clause (`Limits`, a bounds tuple, a bare symbol), and
      // the collection's element type for an `Element` clause
      // (`canonicalIndexingSet`, `library/utils.ts`).
      operands: operandRolesFrom([RAW_ROLE], INTEGER_CLAUSE_ROLE),
      lazy: true,
      signature: '(any, tuple*) -> number',
      examples: ['Product(k, (k, 1, 5))', 'Product(1 - 1/k^2, (k, 2, 10))'],
      parameters: [
        {
          description:
            'The factor, written with the index variables; with no range, a collection whose elements are multiplied.',
          sample: '1 - 1/k^2',
        },
        {
          description:
            'A range of an index variable: (k, a, b) from a to b, (k, a, b, step) with a step, (k, n) from 1 to n; an empty range gives 1, and several ranges nest.',
          sample: '(k, 2, 10)',
        },
      ],
      type: (ops, context) =>
        BoxedType.forResult(
          kindReductionType(ops, context, 'Multiply') ??
            productOfCollectionType(
              ops,
              bigOpResultTypeOnTypes(ops, 'Product')
            ),
          context.engine._typeResolver
        ),

      canonical: ([body, ...bounds], { scope, engine: ce }) =>
        // With no operand, `canonicalBigop` read the engine of an undefined
        // body and threw; the operand is reported missing, as for `Mean()`.
        body === undefined
          ? ce._fn('Product', [ce.error('missing')])
          : (bareTupleReduction('Product', body, bounds) ??
            canonicalBigop(
              'Product',
              body,
              canonicalFlatIndexingSets(ce, bounds),
              scope
            )),

      evaluate: (ops, options) => {
        const ce = options.engine;
        const decided = decidedFormula(ops, options.expression);
        if (decided !== undefined) return decided.evaluate(options);
        // One-operand form over an operand that can be absent as a whole
        // (`missing | list<…>`, a restricted list or a row read): as in
        // `Sum.evaluate`. The product of an absent collection is `Missing`,
        // as an operator over `Missing` is (`docs/ERROR-MODEL.md`, "`Missing`
        // is a result only", rule 3); a present collection is folded below.
        const resolved = withAbsentableOperandResolved(ops);
        if (resolved === undefined) return ce.Missing;
        ops = resolved;
        if (ops.length === 1) {
          const refusal = heldTupleReduction(ops[0]);
          if (refusal !== undefined) return refusal;
          const restricted = restrictedReduction(
            'Product',
            ops[0],
            options.numericApproximation
          );
          if (restricted !== undefined) {
            if ('value' in restricted) return restricted.value;
            ops = [restricted.operand];
          }
          // The fold below would walk an infinite collection without end.
          if (ops[0].isCollection && ops[0].isFiniteCollection === false)
            return undefined;
        }
        // EL-4 (revised): see the matching comment in `Sum.evaluate` — an
        // infinite domain stays symbolic under exact evaluate (`.N()` owns
        // the truncated numeric path); free bounds/body are never enumerable.
        const numeric = options.numericApproximation;
        // A clause with no bounds runs over 1..+∞: see
        // `withDefaultBigOpBounds`.
        const bounds = withDefaultBigOpBounds(ce, ops.slice(1));
        // A bound that names another index of the operator is evaluated as
        // nested operators (CE-115).
        const nested = nestDependentLimits('Product', ops[0], bounds, ce);
        if (nested !== undefined)
          return nested.evaluate({
            numericApproximation: numeric,
            signal: options.signal,
            _effects: options.effects,
            _contextStack: options._contextStack,
            _precisionWindow: options._precisionWindow,
          });
        // A limit with only one bound has no value: see `hasOneSidedLimits`.
        if (hasOneSidedLimits(bounds)) return undefined;
        const mode = classifyBigopDomain(ops[0], bounds, ce);
        if (mode === 'absent') return ce.NaN;
        if (mode === 'numeric') {
          // A body that does not depend on the index: the limit of cⁿ.
          const c = constantBigOpOverInfiniteDomain('Product', ops[0], bounds);
          if (c !== undefined) return numeric ? c.N() : c;
        }
        if (mode === 'symbolic') {
          if (bounds.length === 1) {
            // Degenerate bounds (`Π_{i=x}^{x}`): one term, no enumeration.
            const term = degenerateBigOpTerm(ops[0], bounds[0], numeric);
            // A capture-unsafe decline must NOT fall through: the closed forms
            // substitute the same way, without a capture guard.
            if (term === DEGENERATE_CAPTURE_UNSAFE) return undefined;
            if (term !== undefined) return term;
            return symbolicProductClosedForm(ops[0], bounds[0], ce);
          }
          return undefined;
        }
        if (mode === 'finite' && bounds.length === 1) {
          // A finite product of rational functions of a free variable that
          // telescopes: the closed form instead of a fold of all its terms,
          // whose quotient is not reduced (`finiteTelescopingProduct`).
          const closed = finiteTelescopingProduct(ops[0], bounds[0], ce);
          if (closed !== undefined) return numeric ? closed.N() : closed;
        }
        if (mode === 'numeric' && !numeric) {
          // A product whose partial products tend to 0 or to an infinity
          // has that limit as its value (`divergentInfiniteProduct`).
          if (bounds.length === 1)
            return (
              infiniteProductClosedForm(ops[0], bounds[0], ce) ??
              divergentInfiniteProduct(ops[0], bounds[0], ce)
            );
          return undefined;
        }
        if (mode === 'numeric' && numeric) {
          if (bounds.length === 1) {
            const limit = divergentInfiniteProduct(ops[0], bounds[0], ce);
            if (limit !== undefined) return limit.N();
            const accel = acceleratedInfiniteProduct(ops[0], bounds[0], ce);
            if (accel !== undefined) return accel;
          }
          // Acceleration could not establish convergence (divergent,
          // oscillating, sign-changing, or non-smoothly decaying factors) —
          // or the infinite domain is multi-index. The historical fallback
          // truncated at the iteration limit and returned the PARTIAL
          // product as if it were the value (`Π n, n=1..∞` answered a huge
          // finite integer). A truncation whose convergence is unestablished
          // is a silently wrong number, so stay unevaluated instead
          // (user-ruled 2026-08-14; the compile-time constant folder guards
          // against the same hazard).
          return undefined;
        }
        // A capture-unsafe term (`evaluateBigOpTerm` declined) must keep the
        // WHOLE operator symbolic: `fn` returning null stops the fold, but
        // the fold's `undefined` result would fall through to the `?? NaN`
        // below and report a wrong value, so the decline is carried out of
        // the closure by this flag instead.
        let captureUnsafe = false;
        // The number of terms folded, or 1 for a list folded as a whole. A
        // range with no term has the value of `emptyBigOpValue()`.
        let terms = 0;
        const nonFinite = new NonFiniteTerm();
        // No fold of a whole list exists for a product, so the options that
        // `Sum` passes (the fold, and with it the numeric-route evaluation of
        // a body with no indexing set) are not passed here: the body is
        // evaluated exactly and the factors are numericized one by one.
        // The product of the terms folded so far. The evaluation of a term, or
        // the walk to the next one, can assign a variable that it names.
        const held: Expression[] = [ce.One];
        let last: Expression = held[0];
        const endRecord = recordPendingValues(ce, held);
        const folded = (() => {
          try {
            return run(
              reduceBigOp(
                ops[0],
                bounds,
                (_acc: Expression, x, bindings) => {
                  const xe = evaluateBigOpTerm(x, bindings, numeric);
                  if (xe === undefined) {
                    captureUnsafe = true;
                    return null;
                  }
                  if (numeric)
                    noteNonFiniteTerm(nonFinite, options.expression, xe, () =>
                      evaluateBigOpTerm(x, bindings, false)
                    );
                  terms += 1;
                  return (last = held[0] =
                    productAccumulate(held[0], xe, numeric));
                },
                ce.One
              ),
              ce._timeRemaining,
              ce._deadlineFrame
            );
          } finally {
            endRecord?.();
          }
        })();
        const result = folded === last ? held[0] : folded;
        if (captureUnsafe) return undefined;
        // If domain is non-enumerable, keep expression unevaluated (symbolic)
        if (result === NON_ENUMERABLE_DOMAIN) {
          return undefined; // Return undefined to keep expression symbolic
        }
        // No index and a free variable: the product over the evaluated body.
        if (result instanceof UnindexedBody)
          return ce._fn('Product', [result.value]);
        // A body whose value is a tuple: see `RefusedBody`.
        if (result instanceof RefusedBody) return result.error;
        // Bounds we cannot walk: surface an error rather than truncate.
        if (result === NON_ENUMERABLE_BOUNDS)
          return bigOpBoundsError(ce, bounds);
        // An indexing set that is not valid gives no result, and `NaN`. It folds
        // no term too, so this test comes before the empty-range value.
        if (result === undefined || result === null) return ce.NaN;
        if (terms === 0 && options.expression !== undefined)
          return emptyBigOpValue(options.expression, 'Product');
        // Evaluate the accumulated result to combine numeric factors
        // After the `await`: the evaluation of the product runs inside the
        // window, at the working precision.
        const product = runWithEvaluationEffects(
          ce,
          options.effects,
          () => evaluateFoldOfValues(result, numeric),
          options._contextStack,
          options._precisionWindow
        );
        if (product === undefined) return ce.NaN;
        // A factor above the largest double is ±∞ at machine precision, and
        // `∞ · 0` is NaN. The float of the exact product is used then.
        if (!numeric) return product;
        return numericOfFold(ce, options.expression, product, nonFinite);
      },

      evaluateAsync: async (ops, options) => {
        const ce = options.engine;
        const decided = decidedFormula(ops, options.expression);
        if (decided !== undefined)
          return decided.evaluateAsync(awaitedOperandOptions(options));
        // As in the synchronous handler: a one-operand form over an operand
        // that can be absent as a whole. The operand is awaited, and it is
        // evaluated exactly, as in the synchronous handler.
        const pending = withAbsentableOperandResolvedAsync(ops, (x) =>
          x.evaluateAsync({
            signal: options.signal,
            _effects: options.effects,
            _contextStack: options._contextStack,
            _precisionWindow: options._precisionWindow,
          })
        );
        if (pending !== undefined) {
          const resolved = await pending;
          if (resolved === undefined) return ce.Missing;
          ops = resolved;
          const refusal = errorValue(ops[0], { operator: 'Product', index: 1 });
          if (refusal !== undefined) return refusal;
        }
        if (ops.length === 1) {
          const refusal = heldTupleReduction(ops[0]);
          if (refusal !== undefined) return refusal;
          const pendingReduction = restrictedReductionAsync(
            'Product',
            ops[0],
            options
          );
          if (pendingReduction !== undefined) {
            const reduced = await pendingReduction;
            if ('value' in reduced) return reduced.value;
            ops = [reduced.operand];
          }
          // As in the synchronous handler.
          if (ops[0].isCollection && ops[0].isFiniteCollection === false)
            return undefined;
        }
        const numeric = options.numericApproximation;
        // A clause with no bounds runs over 1..+∞, as in the synchronous
        // handler.
        const bounds = withDefaultBigOpBounds(ce, ops.slice(1));
        // A bound that names another index of the operator is evaluated as
        // nested operators (CE-115).
        const nested = nestDependentLimits('Product', ops[0], bounds, ce);
        if (nested !== undefined)
          return nested.evaluateAsync({
            numericApproximation: numeric,
            signal: options.signal,
            _effects: options.effects,
            _contextStack: options._contextStack,
            _precisionWindow: options._precisionWindow,
          });
        // A body holding an asynchronous-only application is evaluated per
        // term with `evaluateBigOpTermAsync`, whose promise the fold yields
        // to `runAsync`; the synchronous term evaluation cannot run such a
        // handler and would keep the application unevaluated in every term.
        // The degenerate one-term case awaits its term the same way; the
        // closed forms and the accelerated infinite product evaluate terms
        // synchronously, so for such a body they are declined.
        const asyncTerms = hasAsyncOnlyApplication(ops[0]);
        // A limit with only one bound has no value: see `hasOneSidedLimits`.
        if (hasOneSidedLimits(bounds)) return undefined;
        {
          const mode = classifyBigopDomain(ops[0], bounds, ce);
          if (mode === 'absent') return ce.NaN;
          if (mode === 'numeric') {
            // As in the synchronous handler.
            const c = constantBigOpOverInfiniteDomain(
              'Product',
              ops[0],
              bounds
            );
            if (c !== undefined) return numeric ? c.N() : c;
          }
          if (mode === 'symbolic') {
            if (bounds.length === 1) {
              // Degenerate bounds (`Π_{i=x}^{x}`): one term, no enumeration.
              const term = degenerateBigOpTerm(ops[0], bounds[0], numeric);
              // A capture-unsafe decline must NOT fall through: the closed
              // forms substitute the same way, without a capture guard.
              if (term === DEGENERATE_CAPTURE_UNSAFE) return undefined;
              if (term !== undefined)
                return asyncTerms
                  ? term.evaluateAsync({
                      numericApproximation: numeric,
                      signal: options.signal,
                      _effects: options.effects,
                      _contextStack: options._contextStack,
                      _precisionWindow: options._precisionWindow,
                    })
                  : term;
              if (asyncTerms) return undefined;
              return symbolicProductClosedForm(ops[0], bounds[0], ce);
            }
            return undefined;
          }
          // As in the synchronous handler. The closed form reads the body
          // synchronously, so a body that holds an asynchronous-only
          // application is left to the fold, which awaits each term.
          if (mode === 'finite' && bounds.length === 1 && !asyncTerms) {
            const closed = finiteTelescopingProduct(ops[0], bounds[0], ce);
            if (closed !== undefined) return numeric ? closed.N() : closed;
          }
          if (mode === 'numeric' && asyncTerms) return undefined;
          if (mode === 'numeric' && !numeric) {
            // As in the synchronous handler.
            if (bounds.length === 1)
              return (
                infiniteProductClosedForm(ops[0], bounds[0], ce) ??
                divergentInfiniteProduct(ops[0], bounds[0], ce)
              );
            return undefined;
          }
          if (mode === 'numeric' && numeric) {
            if (bounds.length === 1) {
              const limit = divergentInfiniteProduct(ops[0], bounds[0], ce);
              if (limit !== undefined) return limit.N();
              const accel = acceleratedInfiniteProduct(ops[0], bounds[0], ce);
              if (accel !== undefined) return accel;
            }
            // Unestablished convergence stays unevaluated — see the matching
            // comment in the sync `evaluate` handler above.
            return undefined;
          }
        }
        // Capture-unsafe decline flag — see the Product sync handler.
        let captureUnsafe = false;
        // The number of terms folded, or 1 for a list folded as a whole. A
        // range with no term has the value of `emptyBigOpValue()`.
        let terms = 0;
        // The first factor that is not finite: see the sync handler. The
        // factors of an asynchronous-only application are not recorded. A
        // recorded factor whose exact value is infinite decides the result
        // whatever the other factors are, so the exact evaluation is skipped
        // only when such a factor exists and the result is not NaN.
        const nonFinite = new NonFiniteTerm();
        // The product of the terms folded so far, as in the synchronous handler.
        const held: Expression[] = [ce.One];
        let last: Expression = held[0];
        const accumulate = (xe: Expression | undefined): Expression | null => {
          if (xe === undefined) {
            captureUnsafe = true;
            return null;
          }
          terms += 1;
          return (last = held[0] = productAccumulate(held[0], xe, numeric));
        };
        const numericTerm = (
          x: Expression,
          bindings: Parameters<typeof evaluateBigOpTerm>[1]
        ): Expression | undefined => {
          const xe = evaluateBigOpTerm(x, bindings, numeric);
          if (numeric)
            noteNonFiniteTerm(nonFinite, options.expression, xe, () =>
              evaluateBigOpTerm(x, bindings, false)
            );
          return xe;
        };
        const endRecord = recordPendingValues(ce, held, {
          stack: options._contextStack,
        });
        const folded = await runAsync(
          // The terms are evaluated synchronously, and `runAsync`
          // suspends this handler between time slices: every step must run
          // with the host capability registry and the context stack (the
          // scope of the index) this evaluation captured.
          withEvaluationEffects(
            ce,
            options.effects,
            reduceBigOp(
              ops[0],
              bounds,
              (_acc: Expression, x, bindings) =>
                asyncTerms
                  ? evaluateBigOpTermAsync(
                      x,
                      bindings,
                      numeric,
                      options.signal,
                      options.effects,
                      options._contextStack,
                      options._precisionWindow
                    ).then((xe) =>
                      // After the `await`: the accumulation rounds at the
                      // working precision, so it runs inside the window.
                      runWithEvaluationEffects(
                        ce,
                        options.effects,
                        () => accumulate(xe),
                        options._contextStack,
                        options._precisionWindow
                      )
                    )
                  : accumulate(numericTerm(x, bindings)),
              ce.One
            ),
            options._contextStack,
            options._precisionWindow
          ),
          ce._timeRemaining,
          options.signal,
          ce._deadlineFrame
        ).finally(() => endRecord?.());
        const result = folded === last ? held[0] : folded;
        if (captureUnsafe) return undefined;
        // If domain is non-enumerable, keep expression unevaluated (symbolic)
        if (result === NON_ENUMERABLE_DOMAIN) {
          return undefined; // Return undefined to keep expression symbolic
        }
        // No index and a free variable: the product over the evaluated body.
        if (result instanceof UnindexedBody)
          return ce._fn('Product', [result.value]);
        // A body whose value is a tuple: see `RefusedBody`.
        if (result instanceof RefusedBody) return result.error;
        if (result === NON_ENUMERABLE_BOUNDS)
          return bigOpBoundsError(ce, bounds);
        // An indexing set that is not valid gives no result, and `NaN`. It folds
        // no term too, so this test comes before the empty-range value.
        if (result === undefined || result === null) return ce.NaN;
        if (terms === 0 && options.expression !== undefined)
          return emptyBigOpValue(options.expression, 'Product');
        // After the `await`: the evaluation of the product runs inside the
        // window, at the working precision.
        const product = runWithEvaluationEffects(
          ce,
          options.effects,
          () => evaluateFoldOfValues(result, numeric),
          options._contextStack,
          options._precisionWindow
        );
        if (product === undefined) return ce.NaN;
        // The same recovery as the sync handler, with an asynchronous exact
        // evaluation.
        if (!numeric) return product;
        return numericOfFoldAsync(ce, options.expression, product, nonFinite, {
          signal: options.signal,
          _effects: options.effects,
          _contextStack: options._contextStack,
          _precisionWindow: options._precisionWindow,
        });
      },
    },

    Sum: {
      description:
        '`Sum(f, (k, a, b))` computes the sum of `f` for `k` from `a` to `b`; `Sum(L)` sums the elements of a collection `L`.',
      keywords: ['summation', 'sigma'],
      wikidata: 'Q218005',
      complexity: 1000,

      // The body is kept as written for the `canonical` handler. The index
      // of each indexing-set operand (from operand 1) is this operator's
      // BOUND variable, declared in its own scope: `integer` for a
      // range-shaped clause (`Limits`, a bounds tuple, a bare symbol), and
      // the collection's element type for an `Element` clause
      // (`canonicalIndexingSet`, `library/utils.ts`).
      operands: operandRolesFrom([RAW_ROLE], INTEGER_CLAUSE_ROLE),
      lazy: true,
      signature: '(any, tuple*) -> number',
      examples: ['Sum(k^2, (k, 1, 10))', 'Sum(1/k^2, (k, 1, oo))'],
      parameters: [
        {
          description:
            'The term, written with the index variables; with no range, a collection whose elements are summed.',
          sample: 'k^2',
        },
        {
          description:
            'A range of an index variable: (k, a, b) from a to b, (k, a, b, step) with a step, (k, n) from 1 to n; an empty range gives 0, and several ranges nest.',
          sample: '(k, 1, 10)',
        },
      ],
      type: (ops, context) =>
        BoxedType.forResult(
          kindReductionType(ops, context, 'Add') ??
            bigOpResultTypeOnTypes(ops, 'Sum'),
          context.engine._typeResolver
        ),

      canonical: ([body, ...bounds], { scope, engine: ce }) => {
        // Arity-1 collection-reducer form: bypass canonicalBigop, which would
        // rewrite Sum(L) as Reduce(L, 'Add', 0). Keeping the `Sum` head lets
        // dot-notation serialization (`L.total`) round-trip.
        // With no operand, `canonicalBigop` read the engine of an undefined
        // body and threw; the operand is reported missing, as for `Mean()`.
        if (body === undefined) return ce._fn('Sum', [ce.error('missing')]);
        const tupleRefusal = bareTupleReduction('Sum', body, bounds);
        if (tupleRefusal !== undefined) return tupleRefusal;
        if (bounds.length === 0) {
          const canon = body.canonical;
          if (canon.isCollection) return ce._fn('Sum', [canon]);
          // An array is not a collection (decision U4 of
          // `docs/plans/2026-11-25-mutable-arrays-spec.md`): its sum is
          // the sum of `ListFrom(a)`.
          if (canon.isValid && canon.type.matches('array'))
            return ce._fn('Sum', [
              ce.typeError('collection', canon.type, canon),
            ]);
        }
        return canonicalBigop(
          'Sum',
          body,
          canonicalFlatIndexingSets(ce, bounds),
          scope
        );
      },

      evaluate: (ops, options) => {
        let [first, ...rest] = ops;
        const {
          engine,
          numericApproximation,
          expression,
          signal,
          effects,
          _contextStack,
          _precisionWindow,
        } = options;
        const decided = decidedFormula(ops, expression);
        if (decided !== undefined) return decided.evaluate(options);
        // Arity-1 form over an operand that can be absent as a whole (typed
        // `missing | list<…>`: a lazy view over a row read of a list of
        // lists, `Sum(Map(f, At(x, 1)))`, or over a restricted list). `Sum`
        // holds its operand, and such a view is not finite before its source
        // is evaluated, so the sum stayed unevaluated. The operand is
        // evaluated here (`withAbsentableOperandResolved`): the sum of an
        // absent collection is `Missing`, as `Sum(Missing)` is (an operator
        // over `Missing`, `docs/ERROR-MODEL.md`, "`Missing` is a result
        // only", rule 3), and a present collection is summed below.
        const resolved = withAbsentableOperandResolved([first, ...rest]);
        if (resolved === undefined) return engine.Missing;
        first = resolved[0];
        if (rest.length === 0) {
          const refusal = heldTupleReduction(first);
          if (refusal !== undefined) return refusal;
        }
        if (rest.length === 0 && first !== undefined) {
          const restricted = restrictedReduction(
            'Sum',
            first,
            numericApproximation
          );
          if (restricted !== undefined) {
            if ('value' in restricted) return restricted.value;
            first = restricted.operand;
          }
        }
        // A view over a source that is not a collection value yet
        // (`Rest(g(3))`) is not known to be finite before it is evaluated:
        // read its value (`readsSumOperandValue()`). (CE-97.1) A view over a
        // `Sort` that could not order its elements is read as the source of
        // the `Sort` (`orderIndependentSource()`).
        if (
          rest.length === 0 &&
          first !== undefined &&
          readsSumOperandValue(first)
        ) {
          first = orderIndependentSource(first.evaluate());
          // The error of a view that refuses its source is the value of the
          // sum, as it is the value of `Max` or `Reduce` over the view.
          const refusal = errorValue(first, { operator: 'Sum', index: 1 });
          if (refusal !== undefined) return refusal;
        }
        // Arity-1 collection-reducer form: Sum(L).
        if (rest.length === 0 && first?.isCollection) {
          // Non-finite collections stay symbolic — infinite iteration would
          // hang the thread and bypass `engine._timeRemaining`. A finite
          // collection whose iterator declines (symbolic elements) would
          // silently fold to 0 — stay symbolic too.
          // A `FlatMap` with no known finiteness over a finite source is
          // listed first (`listedFlatMapView`): `Sum(FlatMap([1, 2], x ↦
          // Range(1, x)))` is `4`. A view that the walk finds infinite stays
          // unevaluated, as any infinite collection does, and another error
          // of the evaluation of the view is the answer.
          const listed = listedFlatMapView(first, {
            operator: 'Sum',
            index: 1,
          });
          if (isFunction(listed, 'List')) first = listed;
          else if (listed !== undefined && !isInfiniteListing(listed))
            return listed;
          if (!isFiniteWhenCounted(first)) return undefined;
          // A `Range` with exact rational bounds and step is summed with the
          // closed form of an arithmetic sequence, not walked: see
          // `rangeSumClosedForm`.
          const closedForm = rangeSumClosedForm(
            engine,
            first,
            numericApproximation
          );
          if (closedForm !== undefined) return closedForm;
          // A `List` of machine numbers is summed on its doubles: see
          // `machineSum`.
          const summed = machineSum(first);
          if (typeof summed === 'number' || Array.isArray(summed))
            return boxMachineTotal(engine, summed);
          // A `Map` whose element function compiles is summed on the
          // doubles of its elements: see `compiledMapTotal`.
          const mapTotal =
            summed === undefined ? compiledMapTotal(first) : undefined;
          if (mapTotal !== undefined) return boxMachineTotal(engine, mapTotal);
          // The operand `machineSum` evaluated is walked below in place of
          // `first`, so that it is not evaluated a second time.
          const source = summed ?? first;
          // The decline is read off the fold's OWN walk (below) rather than
          // probed first: probing starts a second enumeration, which re-runs
          // the element callback of a lazy `Map`/`Filter` once more than there
          // are elements.
          let walked = 0;
          const nonFinite = new NonFiniteTerm();
          // A walk that meets an inner collection that it cannot walk ends
          // early and misses elements (see `MeasuredWalk`), so its sum is not
          // the sum: `Sum(Take(FlatMap([1, 2], x ↦ Join([x], v)), 3))` was `0`
          // for a valueless `v`. The sum then stays unevaluated.
          const walk = new MeasuredWalk(() => source.each());
          const total = new SumTerms();
          const endRecord = recordPendingValues(engine, total.terms);
          let result: SumTerms | undefined;
          try {
            result = run(
              reduceCollection(walk, total, (acc, x) => {
                walked += 1;
                const term = x.evaluate({ numericApproximation });
                if (numericApproximation)
                  noteNonFiniteTerm(nonFinite, expression, term, () =>
                    x.evaluate()
                  );
                return addSumTerm(acc, term, numericApproximation);
              }),
              engine._timeRemaining,
              engine._deadlineFrame
            );
          } finally {
            endRecord?.();
          }
          if (walk.missedElements) return undefined;
          if (enumerationDeclinedAfterWalk(first, walked)) return undefined;
          if (result === undefined) return engine.NaN;
          const sum = finishSum(engine, result, numericApproximation);
          if (!numericApproximation) return sum;
          return numericOfFold(engine, expression, sum, nonFinite);
        }

        // Big-op form: Sum(body, [i, a, b], …).
        // EL-4 (revised): an infinite (capped) domain is only a truncated
        // approximation — it has no exact value, so exact `evaluate()` stays
        // symbolic and `.N()` owns the numeric path. Free (symbolic) bounds
        // or a body with free variables beyond the index are never
        // enumerable, under either mode.
        const numeric = numericApproximation;
        // A clause with no bounds runs over 1..+∞: see
        // `withDefaultBigOpBounds`.
        rest = withDefaultBigOpBounds(engine, rest);
        // A bound that names another index of the operator is evaluated as
        // nested operators (CE-115).
        const nested = nestDependentLimits('Sum', first, rest, engine);
        if (nested !== undefined)
          return nested.evaluate({
            numericApproximation: numeric,
            signal,
            _effects: effects,
            _contextStack,
            _precisionWindow,
          });
        // A limit with only one bound has no value: see `hasOneSidedLimits`.
        if (hasOneSidedLimits(rest)) return undefined;
        const mode = classifyBigopDomain(first, rest, engine);
        if (mode === 'absent') return engine.NaN;
        if (mode === 'numeric') {
          // A sum of 0 over an infinite domain is 0.
          const c = constantBigOpOverInfiniteDomain('Sum', first, rest);
          if (c !== undefined) return numeric ? c.N() : c;
        }
        if (mode === 'symbolic') {
          if (rest.length === 1) {
            // Degenerate bounds (`Σ_{i=x}^{x}`): one term, no enumeration.
            const term = degenerateBigOpTerm(first, rest[0], numeric);
            // A capture-unsafe decline must NOT fall through: the closed forms
            // substitute the same way, without a capture guard.
            if (term === DEGENERATE_CAPTURE_UNSAFE) return undefined;
            if (term !== undefined) return term;
            return symbolicSumClosedForm(first, rest[0], engine);
          }
          return undefined;
        }
        if (mode === 'numeric' && !numeric) {
          if (rest.length === 1)
            return (
              infiniteSumClosedForm(first, rest[0], engine) ??
              divergentInfiniteSumN(first, rest[0], engine)
            );
          return undefined;
        }
        // Infinite domain under `.N()`: accelerate with Richardson
        // extrapolation, which also serves as the convergence check.
        if (mode === 'numeric' && numeric) {
          if (rest.length === 1) {
            const accel =
              closedFormInfiniteSumN(first, rest[0], engine) ??
              divergentInfiniteSumN(first, rest[0], engine) ??
              acceleratedInfiniteSum(first, rest[0], engine);
            if (accel !== undefined) return accel;
          }
          // Acceleration could not establish convergence (divergent,
          // oscillating, or non-smoothly decaying series) — or the infinite
          // domain is multi-index. The historical fallback truncated at the
          // iteration limit and returned the PARTIAL sum as if it were the
          // value (`Σ i, i=1..∞` answered 50015001, the 10001-term prefix).
          // A truncation whose convergence is unestablished is a silently
          // wrong number, so stay unevaluated instead (user-ruled
          // 2026-08-14; the compile-time constant folder guards against the
          // same hazard).
          return undefined;
        }
        // Capture-unsafe decline flag — see the Product sync handler.
        let captureUnsafe = false;
        // The number of terms folded, or 1 for a list folded as a whole. A
        // range with no term has the value of `emptyBigOpValue()`.
        let terms = 0;
        const nonFinite = new NonFiniteTerm();
        const total = new SumTerms();
        const endRecord = recordPendingValues(engine, total.terms);
        const sumTerms = () =>
          run(
            reduceBigOp(
              first,
              rest,
              (acc: SumTerms, x, bindings) => {
                const term = evaluateBigOpTerm(x, bindings, numeric);
                if (term === undefined) {
                  captureUnsafe = true;
                  return null;
                }
                if (numeric)
                  noteNonFiniteTerm(nonFinite, expression, term, () =>
                    evaluateBigOpTerm(x, bindings, false)
                  );
                terms += 1;
                return addSumTerm(acc, term, numeric);
              },
              total,
              {
                // A body that evaluates to a list of machine numbers
                // (`Sum(PointX(C))`) is summed on its doubles: `machineSum`.
                foldValue: (collection) => {
                  const listTotal = machineListTotal(collection);
                  if (listTotal === undefined) return undefined;
                  // The whole list is folded at once, and its elements are terms.
                  terms += 1;
                  return sumOf(boxMachineTotal(engine, listTotal));
                },
                numericApproximation: numeric,
              }
            ),
            engine._timeRemaining,
            engine._deadlineFrame
          );
        let result: ReturnType<typeof sumTerms>;
        try {
          result = sumTerms();
        } finally {
          endRecord?.();
        }
        if (captureUnsafe) return undefined;
        // Non-enumerable domain: keep the expression symbolic.
        if (result === NON_ENUMERABLE_DOMAIN) return undefined;
        // No index and a free variable: the sum over the evaluated body.
        if (result instanceof UnindexedBody)
          return engine._fn('Sum', [result.value]);
        // A body whose value is a tuple: see `RefusedBody`.
        if (result instanceof RefusedBody) return result.error;
        // Bounds we cannot walk: surface an error rather than truncate.
        if (result === NON_ENUMERABLE_BOUNDS)
          return bigOpBoundsError(engine, rest);
        // An indexing set that is not valid gives no result, and `NaN`. It folds
        // no term too, so this test comes before the empty-range value.
        if (result === undefined || result === null) return engine.NaN;
        if (terms === 0 && expression !== undefined)
          return emptyBigOpValue(expression, 'Sum');
        // Evaluate to combine numeric terms (e.g., 3x + 1 + 2 + 3 → 3x + 6).
        const sum = finishSum(engine, result, numeric);
        if (!numeric) return sum;
        return numericOfFold(engine, expression, sum, nonFinite);
      },

      evaluateAsync: async (ops, options) => {
        let [first, ...rest] = ops;
        const {
          engine,
          signal,
          numericApproximation,
          effects,
          expression,
          _contextStack,
          _precisionWindow,
        } = options;
        const decided = decidedFormula(ops, expression);
        if (decided !== undefined)
          return decided.evaluateAsync(awaitedOperandOptions(options));
        // Arity-1 form over an operand that can be absent as a whole: as in
        // the synchronous handler. The operand is awaited, and it is
        // evaluated exactly, as in the synchronous handler.
        const pending = withAbsentableOperandResolvedAsync(
          [first, ...rest],
          (x) =>
            x.evaluateAsync({
              signal,
              _effects: effects,
              _contextStack,
              _precisionWindow,
            })
        );
        if (pending !== undefined) {
          const resolved = await pending;
          if (resolved === undefined) return engine.Missing;
          first = resolved[0];
          const refusal = errorValue(first, { operator: 'Sum', index: 1 });
          if (refusal !== undefined) return refusal;
        }
        if (rest.length === 0) {
          const refusal = heldTupleReduction(first);
          if (refusal !== undefined) return refusal;
        }
        const pendingReduction =
          rest.length === 0 && first !== undefined
            ? restrictedReductionAsync('Sum', first, options)
            : undefined;
        if (pendingReduction !== undefined) {
          const reduced = await pendingReduction;
          if ('value' in reduced) return reduced.value;
          first = reduced.operand;
        }
        // A view over a source that is not a collection value yet: as in the
        // synchronous handler. (CE-97.1)
        if (
          rest.length === 0 &&
          first !== undefined &&
          readsSumOperandValue(first)
        ) {
          first = orderIndependentSource(
            await first.evaluateAsync({
              signal,
              _effects: effects,
              _contextStack,
              _precisionWindow,
            })
          );
          const refusal = errorValue(first, { operator: 'Sum', index: 1 });
          if (refusal !== undefined) return refusal;
        }
        // Arity-1 collection-reducer form: Sum(L). A literal collection
        // whose elements hold an asynchronous-only application is evaluated
        // first, which awaits them (`List` evaluates its elements); the
        // synchronous per-element evaluation below cannot.
        if (rest.length === 0 && first?.isCollection) {
          const asyncOnly = hasAsyncOnlyApplication(first);
          if (asyncOnly)
            first = await first.evaluateAsync({
              numericApproximation,
              signal,
              _effects: effects,
              _contextStack,
              _precisionWindow,
            });
          // A `FlatMap` with no known finiteness is listed as in the sync
          // handler, with `evaluateAsync()` and the options of this
          // evaluation, so that its callback runs in the context of the
          // evaluation.
          const pendingList = listedFlatMapViewAsync(
            first,
            { signal, _effects: effects, _contextStack, _precisionWindow },
            { operator: 'Sum', index: 1 }
          );
          if (pendingList !== undefined) {
            const listed = await pendingList;
            if (isFunction(listed, 'List')) first = listed;
            else if (listed !== undefined && !isInfiniteListing(listed))
              return listed;
          }
          if (!isFiniteWhenCounted(first)) return undefined;
          // An exact `Range` has a closed form — see the sync handler.
          const closedForm = rangeSumClosedForm(
            engine,
            first,
            numericApproximation
          );
          if (closedForm !== undefined) return closedForm;
          // A `List` of machine numbers, and a `Map` whose element function
          // compiles, are summed on their doubles, as in the sync handler.
          const summed = runWithEvaluationEffects(
            engine,
            effects,
            () => machineSum(first),
            _contextStack,
            _precisionWindow
          );
          if (typeof summed === 'number' || Array.isArray(summed))
            return boxMachineTotal(engine, summed);
          // The elements of a compiled `Map` are read in steps that give the
          // event loop a turn and check the signal, as the walk below does.
          if (summed === undefined) {
            const doubles = await runStepsAsync(
              compiledMapDoublesSteps(first),
              new EventLoopPacer(),
              (f) => {
                if (signal?.aborted)
                  throw new CancellationError({ cause: signal.reason });
                return runWithEvaluationEffects(
                  engine,
                  effects,
                  f,
                  _contextStack,
                  _precisionWindow
                );
              }
            );
            const mapTotal =
              doubles === undefined
                ? undefined
                : compiledMapDoublesTotal(doubles);
            if (mapTotal !== undefined)
              return boxMachineTotal(engine, mapTotal);
          }
          const source = summed ?? first;
          // Decline read off the fold's own walk — see the sync handler. A
          // walk that missed elements is measured as in the sync handler.
          let walked = 0;
          const nonFinite = new NonFiniteTerm();
          const walk = new MeasuredWalk(() => source.each());
          const total = new SumTerms();
          const endRecord = recordPendingValues(engine, total.terms, {
            stack: _contextStack,
          });
          let result: SumTerms | undefined;
          try {
            result = await runAsync(
              // The elements are evaluated synchronously, and `runAsync`
              // suspends this handler between time slices: every step must run
              // with the host capability registry and the context stack this
              // evaluation captured.
              withEvaluationEffects(
                engine,
                effects,
                reduceCollection(walk, total, (acc, x) => {
                  walked += 1;
                  const term = x.evaluate({ numericApproximation });
                  if (numericApproximation)
                    noteNonFiniteTerm(nonFinite, expression, term, () =>
                      x.evaluate()
                    );
                  return addSumTerm(acc, term, numericApproximation);
                }),
                _contextStack,
                _precisionWindow
              ),
              engine._timeRemaining,
              signal,
              engine._deadlineFrame
            );
          } finally {
            endRecord?.();
          }
          if (walk.missedElements) return undefined;
          if (enumerationDeclinedAfterWalk(first, walked)) return undefined;
          if (result === undefined) return engine.NaN;
          // After the `await`: the correction of the accumulator rounds at
          // the working precision, so it runs inside the window.
          const sum = runWithEvaluationEffects(
            engine,
            effects,
            () => finishSum(engine, result, numericApproximation),
            _contextStack,
            _precisionWindow
          );
          // The same recovery as the synchronous handler, with an
          // asynchronous exact evaluation.
          if (!numericApproximation) return sum;
          return numericOfFoldAsync(engine, expression, sum, nonFinite, {
            signal,
            _effects: effects,
            _contextStack,
            _precisionWindow,
          });
        }

        const numeric = numericApproximation;
        // Per-term asynchronous evaluation for a body holding an
        // asynchronous-only application — see the `Product` handler.
        const asyncTerms = hasAsyncOnlyApplication(first);
        // A clause with no bounds runs over 1..+∞, as in the synchronous
        // handler.
        rest = withDefaultBigOpBounds(engine, rest);
        // A bound that names another index of the operator is evaluated as
        // nested operators (CE-115).
        const nested = nestDependentLimits('Sum', first, rest, engine);
        if (nested !== undefined)
          return nested.evaluateAsync({
            numericApproximation: numeric,
            signal,
            _effects: effects,
            _contextStack,
            _precisionWindow,
          });
        // A limit with only one bound has no value: see `hasOneSidedLimits`.
        if (hasOneSidedLimits(rest)) return undefined;
        {
          const mode = classifyBigopDomain(first, rest, engine);
          if (mode === 'absent') return engine.NaN;
          if (mode === 'numeric') {
            // As in the synchronous handler.
            const c = constantBigOpOverInfiniteDomain('Sum', first, rest);
            if (c !== undefined) return numeric ? c.N() : c;
          }
          if (mode === 'symbolic') {
            if (rest.length === 1) {
              // Degenerate bounds (`Σ_{i=x}^{x}`): one term, no enumeration.
              const term = degenerateBigOpTerm(first, rest[0], numeric);
              // A capture-unsafe decline must NOT fall through: the closed
              // forms substitute the same way, without a capture guard.
              if (term === DEGENERATE_CAPTURE_UNSAFE) return undefined;
              if (term !== undefined)
                return asyncTerms
                  ? term.evaluateAsync({
                      numericApproximation: numeric,
                      signal,
                      _effects: effects,
                      _contextStack,
                      _precisionWindow,
                    })
                  : term;
              if (asyncTerms) return undefined;
              return symbolicSumClosedForm(first, rest[0], engine);
            }
            return undefined;
          }
          if (mode === 'numeric' && asyncTerms) return undefined;
          if (mode === 'numeric' && !numeric) {
            if (rest.length === 1)
              return (
                infiniteSumClosedForm(first, rest[0], engine) ??
                divergentInfiniteSumN(first, rest[0], engine)
              );
            return undefined;
          }
          if (mode === 'numeric' && numeric) {
            if (rest.length === 1) {
              const accel =
                closedFormInfiniteSumN(first, rest[0], engine) ??
                divergentInfiniteSumN(first, rest[0], engine) ??
                acceleratedInfiniteSum(first, rest[0], engine);
              if (accel !== undefined) return accel;
            }
            // Unestablished convergence stays unevaluated — see the matching
            // comment in the sync `evaluate` handler above.
            return undefined;
          }
        }
        // Capture-unsafe decline flag — see the Product sync handler.
        let captureUnsafe = false;
        // The number of terms folded, or 1 for a list folded as a whole. A
        // range with no term has the value of `emptyBigOpValue()`.
        let terms = 0;
        // The first term that is not finite: see the `Product` handler.
        const nonFinite = new NonFiniteTerm();
        const accumulate = (
          acc: SumTerms,
          term: Expression | undefined
        ): SumTerms | null => {
          if (term === undefined) {
            captureUnsafe = true;
            return null;
          }
          terms += 1;
          return addSumTerm(acc, term, numeric);
        };
        const numericTerm = (
          x: Expression,
          bindings: Parameters<typeof evaluateBigOpTerm>[1]
        ): Expression | undefined => {
          const term = evaluateBigOpTerm(x, bindings, numeric);
          if (numeric)
            noteNonFiniteTerm(nonFinite, expression, term, () =>
              evaluateBigOpTerm(x, bindings, false)
            );
          return term;
        };
        const total = new SumTerms();
        const endRecord = recordPendingValues(engine, total.terms, {
          stack: _contextStack,
        });
        const sumTerms = () =>
          runAsync(
            // The terms are evaluated synchronously, and `runAsync`
            // suspends this handler between time slices: every step must run
            // with the host capability registry and the context stack (the
            // scope of the index) this evaluation captured.
            withEvaluationEffects(
              engine,
              effects,
              reduceBigOp(
                first,
                rest,
                (acc: SumTerms, x, bindings) =>
                  asyncTerms
                    ? evaluateBigOpTermAsync(
                        x,
                        bindings,
                        numeric,
                        signal,
                        effects,
                        _contextStack,
                        _precisionWindow
                      ).then((term) =>
                        // After the `await`: the accumulation rounds at the
                        // working precision, so it runs inside the window.
                        runWithEvaluationEffects(
                          engine,
                          effects,
                          () => accumulate(acc, term),
                          _contextStack,
                          _precisionWindow
                        )
                      )
                    : accumulate(acc, numericTerm(x, bindings)),
                total,
                {
                  // The same fold as the synchronous handler, so that both
                  // answer the same value for a body that is a list of machine
                  // numbers.
                  foldValue: (collection) => {
                    const listTotal = machineListTotal(collection);
                    if (listTotal === undefined) return undefined;
                    // The whole list is folded at once, and its elements are terms.
                    terms += 1;
                    return sumOf(boxMachineTotal(engine, listTotal));
                  },
                  numericApproximation: numeric,
                }
              ),
              _contextStack,
              _precisionWindow
            ),
            engine._timeRemaining,
            signal,
            engine._deadlineFrame
          );
        let result: Awaited<ReturnType<typeof sumTerms>>;
        try {
          result = await sumTerms();
        } finally {
          endRecord?.();
        }
        if (captureUnsafe) return undefined;
        if (result === NON_ENUMERABLE_DOMAIN) return undefined;
        // No index and a free variable: the sum over the evaluated body.
        if (result instanceof UnindexedBody)
          return engine._fn('Sum', [result.value]);
        // A body whose value is a tuple: see `RefusedBody`.
        if (result instanceof RefusedBody) return result.error;
        if (result === NON_ENUMERABLE_BOUNDS)
          return bigOpBoundsError(engine, rest);
        // An indexing set that is not valid gives no result, and `NaN`. It folds
        // no term too, so this test comes before the empty-range value.
        if (result === undefined || result === null) return engine.NaN;
        if (terms === 0 && expression !== undefined)
          return emptyBigOpValue(expression, 'Sum');
        // After the `await`: the correction of the accumulator rounds at the
        // working precision, so it runs inside the window.
        const sum = runWithEvaluationEffects(
          engine,
          effects,
          () => finishSum(engine, result, numeric),
          _contextStack,
          _precisionWindow
        );
        // The same recovery as the synchronous handler, with an asynchronous
        // exact evaluation.
        if (!numeric) return sum;
        return numericOfFoldAsync(engine, expression, sum, nonFinite, {
          signal,
          _effects: effects,
          _contextStack,
          _precisionWindow,
        });
      },
    },

    Interpret: {
      examples: ['Interpret(1 + 2 + ContinuationPlaceholder + n)'],
      parameters: [
        {
          description:
            'The expression to interpret, such as a sum or a product written with a continuation.',
          sample: '1 + 2 + ContinuationPlaceholder + n',
        },
      ],
      description:
        'Interpret a notational expression as its mathematical meaning. In v1: a continuation-bearing `Add`/`Multiply` (e.g. `1 + 2 + \\dots + n`) becomes a `Sum`/`Product`. Returns the argument unchanged when the (strict) inference gate does not pass',
      complexity: 9000,

      // The argument is an inert notational object; keep it unevaluated so the
      // recognizer sees the original operand order and structure.
      lazy: true,
      signature: '(any) -> any',

      evaluate: ([arg], { engine: ce }) => {
        if (!arg) return undefined;
        // Epsil (and any left-associative parse) builds `1 + 2 + … + n` as a
        // nested `Add(Add(Add(1, 2), …), n)`; the recognizer reads one flat
        // `Add` in written order. Flatten same-head chains without folding or
        // reordering (a full canonicalization would fold `1 + 2` to `3`).
        const flat = flattenSameHeadChain(arg.json);
        const operand = flat === arg.json ? arg : ce.box(flat, { form: 'raw' });
        return inferContinuationPattern(operand) ?? arg;
      },
    },
  },
];

for (const name of ['ElementMax', 'ElementMin'])
  registerBinaryIR(
    ARITHMETIC_LIBRARY.find((t) => Object.hasOwn(t, name))!,
    name
  );

// Record, for each arithmetic operator with a `numericCanonicalHandler`, the
// fields of its library definition that its canonical form depends on
// (signature, `lazy` and the `associative`/`commutative`/`idempotent`/
// `involution` flags). A redeclaration keeps the handler only when it has the
// same name and the same values for these fields
// (`numeric-canonical-registry.ts`).
for (const table of ARITHMETIC_LIBRARY)
  recordNumericCanonicalDefinitions(table);

// The `evaluate` handlers of `Add` and `Multiply` give the
// `incompatible-type` error for an operand that is a set, so a call that
// keeps one of them is typed `error` for such an operand (`setOperandRefused`
// in `validate.ts`).
for (const table of ARITHMETIC_LIBRARY) {
  for (const name of ['Add', 'Multiply']) {
    const def = (table as Record<string, { evaluate?: unknown }>)[name];
    if (typeof def?.evaluate === 'function')
      registerSetRefusingEvaluate(def.evaluate);
  }
}

/**
 * The numeric value of the infinite sum `Σ body` over `limits` from its
 * closed form (`infiniteSumClosedForm()`), when the precision of the engine
 * is above machine precision. Else, or when there is no closed form, or when
 * the value of the closed form is not a finite number, `undefined`.
 *
 * The extrapolation of `acceleratedInfiniteSum()` computes with machine
 * floats: its value has at most about 15 correct digits, whatever the
 * precision. A closed form (`ζ(2) = π²/6` for `Σ 1/k²`) gives a value with
 * all the digits of the precision.
 */
function closedFormInfiniteSumN(
  body: Expression,
  limits: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (ce.precision <= MACHINE_PRECISION) return undefined;
  const closed = infiniteSumClosedForm(body, limits, ce);
  if (closed === undefined) return undefined;
  const value = closed.N();
  return isNumber(value) && value.isFinite === true ? value : undefined;
}

/**
 * `±∞` for the infinite sum `Σ body` over `limits` whose divergence to that
 * infinity is certified (`divergentInfiniteSum()`), else `undefined`. Runs
 * after the closed forms under `evaluate()`, and before the extrapolation of
 * `acceleratedInfiniteSum()` under `.N()`, which spends its whole budget
 * (about a second) on a divergent series before it declines.
 */
function divergentInfiniteSumN(
  body: Expression,
  limits: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (!isFunction(limits, 'Limits')) return undefined;
  const [index, lower, upper] = limits.ops;
  if (!index || !lower || !upper) return undefined;
  if (!(upper.isInfinity === true && upper.isPositive === true))
    return undefined;
  return divergentInfiniteSum(body, index, lower, ce);
}

/**
 * `json` with its LEFT-nested chain of the same `Add` or `Multiply` head
 * spliced into one node, in written order: `Add(Add(Add(1, 2), c), n)` is
 * `Add(1, 2, c, n)`. A left-associative parse nests only through the first
 * operand, so only that operand is followed: a same-head operand elsewhere
 * is a term the author wrote (the `2n` anchor of `2 · 4 · … · 2n` is the
 * operand `Multiply(2, n)`) and is kept whole. Returns `json` itself when
 * nothing was spliced.
 */
function flattenSameHeadChain(json: MathJsonExpression): MathJsonExpression {
  if (!Array.isArray(json)) return json;
  const [head, first, ...rest] = json as [
    string,
    MathJsonExpression,
    ...MathJsonExpression[],
  ];
  if (head !== 'Add' && head !== 'Multiply') return json;
  if (!Array.isArray(first) || first[0] !== head) return json;
  const inner = flattenSameHeadChain(first) as unknown as MathJsonExpression[];
  return [head, ...inner.slice(1), ...rest] as MathJsonExpression;
}

/**
 * Exact Beta reduction when one argument is a positive integer `m`:
 *   B(a, m) = (m−1)! / (a (a+1) … (a+m−1))
 * This is an exact rational function of `a`, valid at every `a`. It returns
 * `ComplexInfinity` at a Γ-pole (a factor of the denominator is exactly 0,
 * i.e. `a ∈ {0, −1, …, −(m−1)}`), the exact rational otherwise, or `undefined`
 * when `m` is too large to expand exactly (the numeric kernel handles those).
 */
function betaPositiveIntegerArg(
  ce: ComputeEngine,
  a: Expression,
  m: number
): Expression | undefined {
  if (m > 100) return undefined;

  // Build the product with `ce.function(...)`, NOT the `.add()`/`.mul()`
  // methods: those fold two exact literals to a machine float, so an exact
  // irrational argument lost its exactness on the very first factor
  // (`B(√2, 2)`: `√2 + 1` → 2.41421356…) and the whole result numericized, in
  // violation of the evaluate/N contract. Integer and rational arguments were
  // unaffected — they fold exactly — which is why only the irrational case
  // showed it. See ARCHITECTURE.md, "`.add()`/`.mul()` methods fold exact literals
  // to floats".
  const factors: Expression[] = [];
  for (let k = 0; k < m; k++) {
    const factor = k === 0 ? a : ce.function('Add', [a, ce.number(k)]);
    // A vanishing factor is a Γ-pole (`B(−1, 2)`). Integer arithmetic still
    // folds exactly through `ce.function`, so this stays detectable.
    if (factor.isSame(0)) return ce.ComplexInfinity;
    factors.push(factor);
  }
  const denom =
    factors.length === 1 ? factors[0] : ce.function('Multiply', factors);

  let numer = 1n;
  for (let k = 2; k < m; k++) numer *= BigInt(k);
  const result = ce.function('Divide', [ce.number(numer), denom]);

  // The other half of the evaluate/N contract: an INEXACT argument must still
  // numericize. That used to come free from `.mul()` folding the floats; with
  // the structural construction above, `B(2.5, 2)` would otherwise return the
  // unevaluated `1 / (2.5 * (1 + 2.5))`.
  if (isNumber(a) && a.isExact === false) return result.N();
  return result;
}

/**
 * Guard for `Sum`/`Product` accumulation over a collection: an already-failed
 * accumulator propagates, and a string element or `Nothing` is rejected with
 * an `incompatible-type` error rather than silently poisoning the result
 * (`Sum([a, b])` used to fold to `NaN`). Returns the error to short-circuit
 * with, or `undefined` to accumulate normally. Keeps `Sum` and `Product`
 * consistent (both surface the same typed error on a string element).
 */
function reducerElementError(
  acc: Expression,
  term: Expression
): Expression | undefined {
  if (acc.operator === 'Error') return acc;
  // Text elements — a string, or a CHARACTER (which is what walking a string
  // source now yields) — get a typed error rather than silently folding to
  // `NaN`. Both kinds are covered so `Sum`/`Product` surface the same
  // diagnostic whichever text shape reaches the fold.
  if (isString(term) || isCharacter(term))
    return acc.engine.typeError('number', term.type);
  // `Nothing` is not skipped: the error is the one that `Multiply` and the
  // `Sum` fold give for it (`docs/ERROR-MODEL.md`, "`Nothing` is the value of
  // an empty block", item 3). `ce.One.mul(ce.Nothing)` is `Nothing`.
  if (isSymbol(term, 'Nothing'))
    return acc.engine.typeError('number', term.type, term);
  return undefined;
}

/**
 * Accumulate one factor of a `Product` without EXPANDING it.
 *
 * The `.mul()` **method** distributes over sums: `k·(a+b)` becomes `ka+kb`.
 * Folding a product of sums with it therefore multiplies the term count at
 * every step, so `∏_{k=1..8}(kn-1)` came back as a nine-term polynomial
 * (`40320n^8 - 109584n^7 + …`) rather than as the eight compact factors, and a
 * product of such products grows superlinearly in the number of factors.
 *
 * Expansion is not what `evaluate()` promises. Its contract is the most EXACT
 * form, and an unexpanded product of linear factors is exactly as exact as the
 * polynomial while being dramatically smaller; opening it is `expand()`'s job,
 * and `Expand` still recovers the polynomial verbatim. So when either side is a
 * sum, the factors are joined with a canonical `Multiply` — which does not
 * distribute — instead of with `.mul()`.
 *
 * This guard is still needed even though `Multiply`'s evaluate handler no
 * longer expands (it uses `mulFactored`): the `.mul()` METHOD is a different
 * path and still distributes, so an unguarded accumulator would expand the
 * product before the handler ever sees it.
 *
 * Everything else keeps `.mul()`, which is what folds the numeric cases to a
 * single literal (`∏_{k=1..4} k` = 24) and what `.N()` needs: under
 * `numericApproximation` every factor is a float, distribution cannot arise,
 * and folding is the desired behavior.
 */
function productAccumulate(
  acc: Expression,
  term: Expression,
  numericApproximation: boolean | undefined
): Expression {
  const err = reducerElementError(acc, term);
  if (err) {
    // The fold goes on with the error: the term still counts its one step.
    countFoldTerm(acc.engine, undefined);
    return err;
  }
  let product: Expression;
  if (numericApproximation) product = roundedToWorkingPrecision(acc.mul(term));
  else if (isFunction(acc, 'Add') || isFunction(term, 'Add'))
    product = acc.engine.function('Multiply', [acc, term]);
  else product = roundedToWorkingPrecision(acc.mul(term));
  countFoldTerm(acc.engine, product);
  return product;
}

/**
 * Count the steps of one term of a `Sum` or `Product` fold against the step
 * budgets of the engine (`ce.withStepBudget`), and check its time limit.
 * `running` is the running value after the term: the product, or the number
 * that a sum keeps (`SumTerms.literal`), or `undefined` when the term did not
 * change that number.
 *
 * A term is one step, so a budget bounds the number of terms, and with it the
 * memory of an exact sum whose terms do not combine (`Sum(sin(k))` keeps one
 * operand per term). The cost of a term can also grow with the running
 * value, and that cost is counted too (`foldValueSteps`): without it, a
 * product of 10,000 terms counts 10,000 steps however long it takes.
 */
function countFoldTerm(ce: ComputeEngine, running: Expression | undefined) {
  const frame = ce._deadlineFrame;
  if (frame === undefined) return;
  checkDeadline(frame);
  if (running !== undefined) chargeSteps(frame, foldValueSteps(running));
}

/**
 * The steps, beyond the one step of the term, that the next term of a fold
 * costs because of the size of the running value `value`. A step is about the
 * cost of one term of a sum of small terms.
 *
 * - An exact rational whose numerator or denominator has `w` 64-bit words:
 *   the product or the sum with the next term reduces the fraction with a
 *   greatest common divisor, which costs about `w²` word operations, so it
 *   counts `w² / 128` steps. An exact integer needs no reduction: an addition
 *   or a product with a small integer costs about `w` word operations, so it
 *   counts `w / 64` steps.
 * - A `Multiply` of `n` factors: the product with the next term builds and
 *   sorts a new `Multiply` of `n + 1` factors, so it counts `n / 8` steps.
 *   Its numeric factor counts as above.
 *
 * Any other value counts 0.
 */
function foldValueSteps(value: Expression): number {
  if (!isFunction(value, 'Multiply')) return exactNumberSteps(value);
  return Math.floor(value.nops / 8) + exactNumberSteps(value.ops[0]);
}

/** The part of `foldValueSteps()` for a number literal: 0 for any other
 * expression. */
function exactNumberSteps(value: Expression): number {
  if (!isNumber(value)) return 0;
  const nv = value.numericValue;
  if (!(nv instanceof ExactNumericValue)) return 0;
  const words = Math.max(
    rationalWords(nv.rational[0], nv.rational[1]),
    rationalWords(nv.imRational[0], nv.imRational[1])
  );
  if (words === 0) return 0;
  // A denominator is a `number` or a `bigint`: `1n` is an integer too.
  const fraction =
    Number(nv.rational[1]) !== 1 || Number(nv.imRational[1]) !== 1;
  return Math.floor(fraction ? (words * words) / 128 : words / 64);
}

/** The 64-bit words of the larger of `num` and `den`, or 0 when both are
 * machine integers. */
function rationalWords(num: number | bigint, den: number | bigint): number {
  if (typeof num !== 'bigint' && typeof den !== 'bigint') return 0;
  return Math.ceil(
    Math.max(bitLength(BigInt(num)), bitLength(BigInt(den))) / 64
  );
}

/**
 * The `incompatible-type` error for an operand of `IsPrime`/`IsComposite`
 * that is outside their carrier, or `undefined` when the operand is inside
 * it.
 *
 * Primality is a question about finite integers, so an infinite argument is
 * out of domain — a contract violation, not a `False` answer. The rest of
 * `number` is in: a non-integer, a complex value and `NaN` are all decidable
 * non-members and get `False`.
 *
 * This lives in the handler rather than in the declared signature because a
 * declared parameter type is what an undeclared argument symbol is inferred
 * FROM: writing the exclusion into the signature declared the caller's own
 * `n` as `complex | nan`. The error is minted with the carrier the signature
 * would have spelled, so the diagnostic a caller reads is the same either
 * way.
 */
/**
 * The held operand of a structural accessor (`Numerator`, `Denominator`,
 * `NumeratorDenominator`), evaluated. These heads are `lazy`, so the
 * generic runtime conformance re-test never sees the value the operand
 * resolves to; a value that refutes the `number` carrier (a string, a
 * boolean) is refused here instead, as the same `incompatible-type` error.
 * An error value is returned as is; a still-symbolic value passes through
 * and is its own numerator over `1`.
 */
function accessorOperand(ce: ComputeEngine, op: Expression): Expression {
  const v = op.evaluate();
  if (!v.isValid) return v;
  if (admissionOf(v, 'number') === 'refute')
    return ce.typeError('number', v.type, v);
  return v;
}

/**
 * The `incompatible-type` error an integer-membership predicate (`IsPrime`,
 * `IsComposite`, `IsOdd`, `IsEven`) answers for an infinite operand, or
 * `undefined` when the operand is not provably infinite. The predicates
 * declare the wide `number` carrier so that a caller's own symbol is not
 * inferred narrower than `number` (see the `IsPrime` comment), and enforce
 * the exclusion of the infinities here instead.
 */
function infiniteOperandOfIntegerPredicate(
  ce: ComputeEngine,
  n: Expression | undefined
): Expression | undefined {
  if (n === undefined || !n.type.matches('infinity')) return undefined;
  return ce.typeError(INTEGER_PREDICATE_CARRIER_TYPE, n.type, n);
}

/**
 * The verdict of `IsOdd` / `IsEven` for one operand: a membership predicate
 * over the integers, so every provable non-integer — `NaN`, a non-integer
 * real, a non-real number — is a `False`, and an infinite operand is the
 * carrier error above. A symbol answers through the parity channel
 * (`isOdd` / `isEven` read an assigned value or an assumption); an operand
 * whose parity is not decided stays inert. The parity of an integer literal
 * comes from the exact channel (`BoxedNumber.isOdd`), never from the
 * machine projection `.re`, which rounds past 2^53.
 *
 * The non-integer test is asked of a literal or a symbol only. A compound
 * answers `isInteger` from its claimed type, three-valued (`k / 2` for an
 * integer `k` claims `real` and answers `undefined`), so it could be asked
 * too; but a compound reaches this handler only when it stayed symbolic
 * under evaluation, and its parity channel is the honest answer for it —
 * inert until the value is known.
 */
function parityPredicate(
  ce: ComputeEngine,
  n: Expression | undefined,
  parity: 'odd' | 'even'
): Expression | undefined {
  if (n === undefined) return undefined;
  const outOfDomain = infiniteOperandOfIntegerPredicate(ce, n);
  if (outOfDomain !== undefined) return outOfDomain;
  if (n.isNaN === true) return ce.False;
  if ((isNumber(n) || isSymbol(n)) && n.isInteger === false) return ce.False;
  const verdict = parity === 'odd' ? n.isOdd : n.isEven;
  if (verdict === undefined) return undefined;
  return verdict ? ce.True : ce.False;
}

/**
 * The terms of a `Sum` fold, combined once at the end (`finishSum`).
 *
 * Adding each term to the sum of the terms before it builds a new `Add` of
 * all the terms at every step, which is then canonicalized again (its like
 * terms collected and its operands sorted), so a sum of `n` symbolic terms
 * cost `O(n²)`: `Sum(sin i, i, 1, 1000).evaluate()` took about 0.7 s. The
 * fold keeps the symbolic terms and builds one canonical `Add` of them.
 *
 * A number literal is added at once to `literal`, in the order of the walk,
 * so a numeric sum keeps one number, as before, and under `N()` the floats
 * are added in the same order as before (a canonical `Add` sorts its
 * operands, which changes the rounding). On the exact route two literals are
 * combined only when their sum stays exact: the `.add()` method makes a float
 * of `1 + √2`, so such a term goes to `terms`, where the canonical `Add`
 * keeps it exact (`Sum(√k, 1..5)` is `3 + √2 + √3 + √5`).
 *
 * The first term that `Add` refuses (a string or a character, a boolean, a
 * dictionary, or a tuple or list that holds one of these: see
 * `isRefusedSumTerm`) is kept as the type error the sum answers.
 */
/**
 * Whether `term` is a value that `Add` refuses as an operand: a dictionary, a
 * boolean, a string or character inside a tuple or a list, or a tuple or
 * list literal that holds one of these at any depth. A tuple or list of
 * numbers is a term (`Sum([(1, 2)])` is `(1, 2)`: points add coordinate by
 * coordinate). Only literal `Tuple` and `List` operands are read, so a lazy
 * collection is not walked here. `never` is a subtype of every type, so a
 * term typed `never` is not taken for a boolean.
 */
function isRefusedSumTerm(term: Expression): boolean {
  if (term.operator === 'Dictionary') return true;
  if (term.type.matches('boolean') && !term.type.matches('never')) return true;
  if (isFunction(term, 'Tuple') || isFunction(term, 'List'))
    return term.ops.some(
      (x) => isString(x) || isCharacter(x) || isRefusedSumTerm(x)
    );
  return false;
}

class SumTerms {
  readonly terms: Expression[] = [];
  literal: Expression | undefined = undefined;
  error: Expression | undefined = undefined;
  /**
   * The part of the big-float accumulator that its last rounding lost,
   * with the sign of Kahan's compensated summation: the true partial sum is
   * `literal − compensation`. The next term is added as
   * `term − compensation`, so a rounding error is recovered one step later
   * instead of adding up over the fold, and a term that a later term
   * cancels (`10^30 + 1 − 10^30`) is not lost. `undefined` while no rounding
   * has lost anything (an exact or a machine-float accumulator never does).
   * The compensation is itself rounded to the guarded precision
   * (`roundedToWorkingPrecision`), so its width stays a constant too.
   */
  compensation: Expression | undefined = undefined;
}

/** Add `term` to the running sum `acc` (`addTermToSum`), and count the term
 * against the step budgets of the engine (`countFoldTerm`). */
function addSumTerm(
  acc: SumTerms,
  term: Expression,
  numericApproximation: boolean | undefined
): SumTerms {
  const before = acc.literal;
  const sum = addTermToSum(acc, term, numericApproximation);
  // A term that leaves the running number alone (a symbolic term, an
  // error) does no arithmetic on it, and counts its one step only.
  countFoldTerm(term.engine, sum.literal !== before ? sum.literal : undefined);
  return sum;
}

function addTermToSum(
  acc: SumTerms,
  term: Expression,
  numericApproximation: boolean | undefined
): SumTerms {
  if (acc.error !== undefined) return acc;
  if (isString(term) || isCharacter(term)) {
    acc.error = term.engine.typeError('number', term.type);
    return acc;
  }
  // A term that `Add` refuses: a dictionary, a boolean, or a tuple or list
  // literal that holds a text, boolean or dictionary value at any depth (a
  // dictionary entry such as `("a", 3)`). With two or more terms the `Add`
  // built by `finishSum` refuses such a term, but a sum of one term is that
  // term: `Sum([{"a" -> 3}])` was `{"a" -> 3}`, `Sum([True])` was `True`, and
  // `Sum({"a" -> 3})` was `("a", 3)`. The error has the code, the type and the
  // operand of the error `Add` gives for two terms (`Sum([True, 1])`), without
  // the trace frame of the internal `Add`.
  if (isRefusedSumTerm(term)) {
    acc.error = term.engine.typeError('number', term.type, term);
    return acc;
  }
  // Any other term that is not a number: the non-number check of `Add` is
  // applied to each term, so a sum of one term gives the error that a sum of
  // two terms gives (`Sum([Nothing])` and `Sum([1, Nothing])`).
  const nonNumeric = nonNumericOperandError(term.engine, [term], 'Add');
  if (nonNumeric !== undefined) {
    acc.error = nonNumeric;
    return acc;
  }
  // An absent term (`Missing`) is not a number literal, so it is kept as a
  // term, and the `Add` that `finishSum` builds answers `Missing`:
  // `Missing` is a result only, and an operator over it gives `Missing`, so
  // `Sum([Missing])` and `Sum([0, Missing])` are both `Missing`.
  if (isNumber(term)) {
    const literal = acc.literal;
    if (literal === undefined) {
      acc.literal = term;
      return acc;
    }
    // Compensation applies only to finite arithmetic. Subtracting an
    // infinity from itself while measuring rounding loss would make a
    // finite partial sum followed by infinity become NaN.
    if (literal.isFinite !== true || term.isFinite !== true) {
      acc.literal = literal.add(term);
      acc.compensation = undefined;
      return acc;
    }
    // Compensated summation (see `SumTerms.compensation`): the term is
    // added together with what the last rounding lost.
    const addend =
      acc.compensation === undefined ? term : term.sub(acc.compensation);
    const sum = literal.add(addend);
    if (addend.isFinite !== true || sum.isFinite !== true) {
      acc.literal = sum;
      acc.compensation = undefined;
      return acc;
    }
    if (
      !numericApproximation &&
      isNumber(literal) &&
      literal.isExact &&
      term.isExact &&
      !(isNumber(sum) && sum.isExact)
    ) {
      acc.terms.push(term);
      return acc;
    }
    // A running sum of big floats is rounded at each step, or its digit
    // count grows with the exponent span of the terms: see
    // `roundedToWorkingPrecision`. What the rounding lost is kept for the
    // next step.
    const rounded = roundedToWorkingPrecision(sum);
    if (rounded !== sum || acc.compensation !== undefined) {
      const lost = roundedToWorkingPrecision(rounded.sub(literal).sub(addend));
      acc.compensation = lost.isSame(0) ? undefined : lost;
    }
    acc.literal = rounded;
    return acc;
  }
  acc.terms.push(term);
  return acc;
}

/**
 * The value of `fold`, the sum or the product of the evaluated terms of a
 * `Sum` or a `Product`. It is evaluated to combine the terms
 * (`3x + 1 + 2 + 3` is `3x + 6`), and the values of the symbols in it are
 * hidden for this evaluation (`withValueShield()`): each term is a value
 * already, and a symbol that is still in a term is not to be read. The value
 * of `D(x^2, x)` is `2x` also when `x` has a value, because `D` hides the
 * value of its variable; a second read of `x` here made
 * `Sum(D(x^2, x), (i, 1, 2))` with `x = 5` the number `20`, not `4x`.
 */
function evaluateFoldOfValues(
  fold: Expression,
  numericApproximation: boolean | undefined
): Expression {
  return withValueShield(fold.engine, assignedVariableNames(fold), () =>
    fold.evaluate({ numericApproximation })
  );
}

/** The sum a `Sum` fold answers, evaluated on the route of the fold: see
 * `SumTerms`. */
function finishSum(
  ce: ComputeEngine,
  acc: SumTerms,
  numericApproximation: boolean | undefined
): Expression {
  if (acc.error !== undefined) return acc.error;
  // The true partial sum is `literal − compensation` (`SumTerms`).
  const literal =
    acc.literal !== undefined && acc.compensation !== undefined
      ? roundedToWorkingPrecision(acc.literal.sub(acc.compensation))
      : acc.literal;
  const terms = literal === undefined ? acc.terms : [literal, ...acc.terms];
  const sum =
    terms.length === 0
      ? ce.Zero
      : terms.length === 1
        ? terms[0]
        : ce.function('Add', terms);
  const value = evaluateFoldOfValues(sum, numericApproximation);
  // The pole `~oo` is the symbol `ComplexInfinity`, as the running sum
  // answered before. At machine precision `N()` of an `Add` that holds it
  // answers the number `Complex(+oo, +oo)` instead, where `evaluate()`
  // answers the symbol (an open entry of ROADMAP.md).
  if (isNumber(value) && value.re === Infinity && value.im === Infinity)
    return ce.ComplexInfinity;
  return value;
}

/** A `SumTerms` that holds the one number `term`. */
function sumOf(term: Expression): SumTerms {
  const acc = new SumTerms();
  acc.literal = term;
  return acc;
}

/**
 * The first term of a numeric `Sum` or `Product` fold whose numeric value
 * is not finite, and the reason for it.
 *
 * When the numeric value of a fold is NaN or infinite, the fold is
 * evaluated again exactly (`numericFromExactValue`), because at machine
 * precision the double of a finite exact term can be ±∞ (`10^{400}`). That
 * second evaluation is not necessary when a term has an exact value that is
 * not finite (`ln 0` is exactly -∞): then a numeric value of ±∞ is also the
 * float of the exact value. Each term has the same sign in the two
 * evaluations, and with a term that is exactly infinite, a finite sum or
 * product of the other terms cannot change the result. The terms of opposite
 * infinities, and the product of an infinity and a zero (also a zero from a
 * double that is too small), give NaN, and the exact evaluation is done
 * then. Without this record, `Σ_{k=0}^{20000} ln k` evaluated the 20001
 * logarithms again exactly, for the same -∞.
 *
 * - `'exact'`: the exact value of the first such term is not finite.
 * - `'overflow'`: the exact value of that term is finite (or is not known),
 *   and the exact evaluation of the fold is necessary.
 *
 * Only the first term that is not finite is evaluated exactly, so a fold
 * pays one test on each term, and at most one exact term evaluation.
 */
class NonFiniteTerm {
  kind: 'exact' | 'overflow' | undefined = undefined;
}

/**
 * Records in `seen` the first term of a numeric fold that is not finite.
 * `exact` gives the exact value of that term. It is called only when
 * `expression` (the whole fold) is pure, and the stored values of its symbols
 * are pure too (`isTransitivelyPure()`): the exact value of an impure term
 * (a random number, or a symbol that holds one) is a new value, and the
 * exact evaluation of an impure fold is not done.
 */
function noteNonFiniteTerm(
  seen: NonFiniteTerm,
  expression: Expression | undefined,
  term: Expression | null | undefined,
  exact: () => Expression | undefined
): void {
  if (seen.kind !== undefined || !term || !isNumber(term)) return;
  if (term.isFinite !== false) return;
  if (expression === undefined || !isTransitivelyPure(expression)) {
    seen.kind = 'overflow';
    return;
  }
  const v = exact();
  seen.kind =
    v !== undefined && isNumber(v) && v.isFinite === false
      ? 'exact'
      : 'overflow';
}

/**
 * The numeric value of a `Sum` or `Product` fold: `value`, or the float of
 * the exact value of `expression` when `value` is NaN or infinite and a term
 * can have overflowed (see `NonFiniteTerm`). A finite `value` costs one test.
 */
function numericOfFold(
  ce: ComputeEngine,
  expression: Expression | undefined,
  value: Expression,
  seen: NonFiniteTerm
): Expression {
  if (seen.kind === 'exact' && value.isNaN !== true) return value;
  // A value of a kind is the value of the fold as it is: a measurement keeps
  // its uncertainty (`Product([Measurement(0.7468, 0.001), 0.5, 0.9])`), and
  // the float of the exact value would drop it.
  if (isKindValue(value)) return value;
  return numericFromExactValue(ce, expression, value) ?? value;
}

/** The asynchronous form of `numericOfFold()`: see
 * `numericFromExactValueAsync()`. */
async function numericOfFoldAsync(
  ce: ComputeEngine,
  expression: Expression | undefined,
  value: Expression,
  seen: NonFiniteTerm,
  options: Parameters<Expression['evaluateAsync']>[0]
): Promise<Expression> {
  if (seen.kind === 'exact' && value.isNaN !== true) return value;
  return (
    (await numericFromExactValueAsync(ce, expression, value, options)) ?? value
  );
}

/** Generator-based reducer over the elements of a finite collection. Yields
 * between iterations so callers can wrap it with `run`/`runAsync` for
 * timeout and cancellation. Caller is responsible for finiteness checks.
 * The elements are an iterable, so that the caller can pass a
 * `MeasuredWalk` and read after the fold whether the walk missed elements.
 */
function* reduceCollection<T>(
  elements: Iterable<Expression>,
  init: T,
  combine: (acc: T, x: Expression) => T
): Generator<T, T> {
  let acc = init;
  for (const x of elements) {
    acc = combine(acc, x);
    yield acc;
  }
  return acc;
}

/** The most points `Distance` broadcasts over. Beyond it the operator stays
 *  symbolic rather than materialize an unbounded list of radicals. */
const MAX_DISTANCE_BROADCAST = 10000;

/**
 * The coordinates of `x` read as a single POINT, or `undefined` when `x` is
 * not one. Both spellings are points: a `Tuple` — `(3, 4)` — and the flat
 * numeric `List` a data import produces — `[3, 4]`. A list whose elements are
 * themselves lists is a list of points, not a point: see `pointListOperand`.
 */
function pointOperand(x: Expression): readonly Expression[] | undefined {
  if (isFunction(x, 'Tuple')) return x.ops!.length > 0 ? x.ops! : undefined;
  // Any finite indexed collection of numbers — a `List` literal, a `Range`,
  // a lazy `Map` — is the flat spelling. The count bound keeps a large domain
  // from materializing here (an oversized operand stays symbolic).
  if (!isWalkableFiniteCollection(x) || x.isIndexedCollection !== true)
    return undefined;
  const count = x.count;
  if (count === undefined || count === 0 || count > MAX_DISTANCE_BROADCAST)
    return undefined;
  // An absent element (`Missing`) is an absent coordinate, as
  // it is in a `Tuple`: `[1, Missing]` is a point whose distance to any other
  // point is `NaN`, and so is `[Missing, Missing]` (a list of absent POINTS
  // holds tuples, not bare symbols, so it cannot be mistaken for this).
  const coords: Expression[] = [];
  for (const el of x.each()) {
    if (!isAbsentSymbol(el) && !isCoordinate(el)) return undefined;
    coords.push(el);
  }
  return coords;
}

/**
 * True when `x` can be a coordinate of a point for `Distance`: a number
 * literal, or a constant expression with a numeric value (`π`, `1 − π`,
 * `1 + √2·i`). A symbol with no value is not a coordinate.
 */
function isCoordinate(x: Expression): boolean {
  return isNumber(x) || (x.isConstant && x.type.matches('number'));
}

/**
 * The points of `xs` read as a LIST of points, or `undefined` when `xs` is not
 * one. Both spellings broadcast: a list of tuples `[(0,0),(3,4)]` and the list
 * of lists `[[0,0],[3,4]]` a data import produces (Tycho item 138).
 *
 * A cell of a written-out `List` may also be an absent point (`Missing`,
 * such as the point of an element-wise restriction whose
 * condition is false) or a restricted point whose condition is not decided
 * (a restriction, `Which`). Such a cell is returned as the expression itself, not
 * as coordinates, and the caller answers for it. At least one cell must be
 * a point or a restricted point, so a list of absent values is not read as a
 * list of points.
 */
function pointListOperand(
  xs: Expression
): readonly (readonly Expression[] | Expression)[] | undefined {
  if (!isWalkableFiniteCollection(xs) || xs.isIndexedCollection !== true)
    return undefined;
  const count = xs.count;
  if (count === undefined || count > MAX_DISTANCE_BROADCAST) return undefined;
  const cells = isFunction(xs, 'List');
  const points: (readonly Expression[] | Expression)[] = [];
  let sawPoint = false;
  for (const el of xs.each()) {
    const p = pointOperand(el);
    if (p !== undefined) {
      sawPoint = true;
      points.push(p);
    } else if (cells && (isRestriction(el) || isFunction(el, 'Which'))) {
      sawPoint = true;
      points.push(el);
    } else if (cells && isAbsentSymbol(el)) points.push(el);
    else return undefined;
  }
  if (!sawPoint && points.length > 0) return undefined;
  return points;
}

/** Whether the STATIC type of `x` says it holds a list of points — used by
 *  the `Distance` type handler to report the broadcast result type.
 *  Three-valued: `true` when proven, `false` when ruled out, and `undefined`
 *  when it CANNOT be decided statically (Tycho item 143). */
function isPointListType(t: Type): boolean | undefined {
  // A rank ≥ 2 numeric tensor (`matrix<number^(3x2)>`) is a list of rows: its
  // `elements` is the SCALAR type, so the dimensions carry the shape.
  if (
    typeof t !== 'string' &&
    t.kind === 'list' &&
    (t.dimensions?.length ?? 0) >= 2
  )
    return true;
  const elt = collectionElementType(t);
  if (elt === undefined) return false;
  if (elt === 'unknown' || elt === 'any') {
    // The element type is unknown, so a list of points is not ruled out. Only
    // a type that COULD be an indexed collection can be one: a bare `tuple` is
    // always read as a single point (`pointOperand` takes the `Tuple` branch
    // first), and a non-indexed collection (set/dictionary/record) never
    // broadcasts. A base declared with the bare `collection` type — the
    // SUPERTYPE of `indexed_collection` — is undecidable too, not a scalar.
    const kind = typeof t === 'string' ? t : t.kind;
    return kind === 'list' ||
      kind === 'indexed_collection' ||
      kind === 'collection'
      ? undefined
      : false;
  }
  // A list of absent values only (`[Missing, Missing]`, typed `list<missing>`)
  // is read by `pointOperand` as ONE point with absent coordinates (its
  // distance is `NaN`), but it could as well be a list of absent points, so
  // the static answer is undecided, as for an unknown element type.
  // The handler receives the operand type with `missing` stripped, so that
  // list reaches here as `list<never>`; `never` is a subtype of every type
  // and would count as a point.
  const e = resolveTypeAlias(elt);
  if (e === 'missing' || e === 'never') return undefined;
  // A tuple, a nested list, or a union of those: an element that is itself an
  // indexed collection or a tuple is a point. A tuple is not a collection
  // (`docs/plans/2026-11-29-tuple-as-value.md`), so it is named.
  return isSubtype(elt, {
    kind: 'union',
    types: [INDEXED_COLLECTION_SHAPE_TYPE, 'tuple'],
  });
}

/** The Euclidean distance between two points, as an EXPRESSION: the
 *  2-norm of the coordinate differences, `Norm(p − q)`, evaluated once, so
 *  the exact path is honored (`Distance((0,0),(1,1)) → √2`, not the machine
 *  float) — mirroring `Hypot`. `.N()` still numericizes. */
function pointDistance(
  a: readonly Expression[],
  b: readonly Expression[],
  ce: ComputeEngine,
  numericApproximation?: boolean
): Expression {
  if (a.length !== b.length || a.length === 0)
    return ce.error('incompatible-dimensions');
  // The coordinate differences — `Distance(p, q)` is `Norm(p − q)`, so these
  // are the legs the norm is taken of. They are evaluated here for two
  // reasons: the infinite-leg test below reads a number literal, and `∞ − ∞`
  // is NaN, a cancellation only the difference shows and never the two
  // coordinates on their own.
  // An ABSENT coordinate (`Missing`) makes the distance `Missing`, even
  // beside an infinite leg: `Missing` is a result only, and an operator over
  // it gives `Missing` (`docs/ERROR-MODEL.md`). Without this test it
  // reached the coordinate test below and answered an `expected-value` error.
  // A malformed coordinate beside it still gives that error: an error
  // outranks an absent value.
  if (a.some((c) => isAbsentSymbol(c)) || b.some((c) => isAbsentSymbol(c))) {
    if ([...a, ...b].some((c) => !isAbsentSymbol(c) && !isCoordinate(c)))
      return ce.error('expected-value');
    return ce.Missing;
  }
  const legs: Expression[] = [];
  for (let i = 0; i < a.length; i++) {
    const ai = a[i];
    const bi = b[i];
    // A coordinate that is not a number at all is a malformed point — a
    // violated contract rather than a value — so it is an error. A constant
    // with a numeric value (`π`, `1 − π`) is a coordinate. A non-finite
    // coordinate is not malformed and is not an error: it has an in-band
    // answer, given by the norm.
    if (!isCoordinate(ai) || !isCoordinate(bi))
      return ce.error('expected-value');
    legs.push(ce.function('Subtract', [ai, bi]).evaluate());
  }
  // A distance is the norm of the difference, so the vector 2-norm computes
  // it, with the rules of the norm: each term is the squared modulus of a
  // leg, so the distance between complex points is real
  // (`Distance((2, i), (1, 1))` is `√3`); an infinite leg — signed, `~oo`,
  // or a directed infinity such as `∞ + i` — makes the distance `+oo`
  // whatever the other legs are, a NaN leg included
  // (`hasInfiniteMagnitudeComponent`, tested by the norm before the sum of
  // squares); with no infinite leg, a NaN leg makes it NaN. The compiled
  // code answers the same way: it emits `Math.hypot`, and
  // `Math.hypot(Infinity, NaN)` is `Infinity`.
  return ce
    .function('Norm', [ce.function('Tuple', legs)])
    .evaluate({ numericApproximation });
}

/**
 * The square root of a constant radicand that has the square of a real
 * constant as a factor, with that factor taken out: `√(π²)` is `π`,
 * `√((1 − π)²)` is `π − 1`, `√(2π²)` is `√2·π` and `√(e²π²)` is `e·π`. A
 * factor `c^(2k)`, with `c` a real constant and `k` a positive integer, gives
 * `|c|^k`, because `√(c²) = |c|` for every real `c`. The other factors stay
 * under the root (`√(8π²)` is `π·√8`, which is `2√2·π`).
 *
 * Returns `undefined` when the radicand has no such factor, or is not
 * constant: `√(x²)` stays `√(x²)` under `evaluate()`, since `x` may be
 * complex, and `|x|` is the answer of `simplify()` only when `x` is known
 * to be real.
 *
 * The value `|c|` is found by `Abs` (`evaluateAbs`), from the sign of `c`.
 * When that sign is not known, `Abs(c)` stays unevaluated, and the factor
 * stays under the root. The canonical form does not take the square out
 * (`\sqrt{\pi^2}` parses to `Sqrt(Power(Pi, 2))`), and the evaluation of
 * `Sqrt` does not either, so without this `evaluate()` left `√(π²)` as it
 * is, and the modulus `|π·i| = √(π²)` was not reduced.
 */
function sqrtOfSquareFactors(x: Expression): Expression | undefined {
  if (!isFunction(x) || !x.isConstant) return undefined;
  const ce = x.engine;
  const factors = isFunction(x, 'Multiply') ? x.ops : [x];
  const outside: Expression[] = [];
  const inside: Expression[] = [];
  for (const factor of factors) {
    const base = isFunction(factor, 'Power') ? factor.op1 : undefined;
    const abs =
      base !== undefined && base.type.matches('real')
        ? ce.function('Abs', [base]).evaluate()
        : undefined;
    const n = isFunction(factor, 'Power') ? factor.op2 : undefined;
    // An unevaluated `Abs(base)` means the sign of `base` is not known,
    // unless `base` is itself an `Abs`, which is non-negative:
    // `√(|w|²) = |w|`.
    if (
      abs === undefined ||
      (isFunction(abs, 'Abs') && !isFunction(base, 'Abs')) ||
      n === undefined ||
      !isNumber(n) ||
      n.isComplex ||
      !Number.isInteger(n.re) ||
      n.re <= 0 ||
      n.re % 2 !== 0
    ) {
      inside.push(factor);
      continue;
    }
    const k = n.re / 2;
    outside.push(k === 1 ? abs : ce.function('Power', [abs, ce.number(k)]));
  }
  if (outside.length === 0) return undefined;
  if (inside.length > 0)
    outside.push(
      ce.function('Sqrt', [
        inside.length === 1 ? inside[0] : ce.function('Multiply', inside),
      ])
    );
  return ce.function('Multiply', outside).evaluate();
}

function evaluateAbs(
  arg: Expression,
  numericApproximation?: boolean
): Expression | undefined {
  const ce = arg.engine;
  // `|S|` of a set or a string is the number of its elements. Boxing already
  // writes `Abs` of such an operand as `Count` (`isCardinalityOperand`). This
  // arm is for an operand that becomes a set only when it is evaluated: the
  // parameter `s` of `s ↦ |s|` applied to a set, or a symbol of type `any`
  // that holds a set.
  if (isCardinalityOperand(arg))
    return ce.function('Count', [arg]).evaluate({ numericApproximation });
  // A fixed-arity point: |(x,y)| is the Euclidean norm — the single-bar
  // spelling of the vector magnitude (Desmos convention; matches the
  // `\lVert…\rVert` parse). `isTuple` is type-based, so a tuple-typed
  // symbol routes too (staying an inert `Norm` until it has a value). Only
  // tuples route: `Abs` over a `List` keeps broadcasting elementwise
  // (`Abs([3,-4]) → [3,4]`).
  if (isTuple(arg))
    return ce.function('Norm', [arg]).evaluate({ numericApproximation });
  // A quantity: the absolute value of its magnitude, with its unit
  // (`Abs(-2 m)` is `2 m`). A magnitude whose absolute value is not known
  // (a symbol) leaves the call unevaluated. A temperature in `degC` or `degF`
  // is not negative on the scale that starts at absolute zero: `Abs(t)` and
  // `Abs(-t)` are the same temperature for `t` below 0 °C.
  if (isQuantity(arg)) {
    const q = readingInKelvin(ce, arg);
    if (q === undefined) return undefined;
    const magnitude = ce
      .function('Abs', [q.op1])
      .evaluate({ numericApproximation });
    if (isFunction(magnitude, 'Abs')) return undefined;
    return ce._fn('Quantity', [magnitude, q.op2]);
  }
  if (isNumber(arg)) {
    const num = arg.numericValue;
    if (typeof num === 'number') return ce.number(Math.abs(num));
    // Exact modulus of a Gaussian (integer) complex number:
    // |a+bi| = √(a²+b²), built exactly (`|1+i| → √2`) instead of the machine
    // hypot float. `Abs(3+4i)` already gave 5 because 25 is a perfect square;
    // this extends the exact path to every integer a, b. `.N()` numericizes.
    if (num.isComplex) {
      // An exact complex value `√r·(a+bi)`: its modulus `√(r·(a²+b²))` is
      // exact when the root has an exact form (`|√2·(1000+1000i)|` is 2000,
      // `|√3·(1+2i)|` is `√15`).
      if (num.isExact) {
        const modulus = num.abs(ce.precision);
        if (modulus.isExact)
          return numericApproximation
            ? ce.number(modulus).N()
            : ce.number(modulus);
      }
      const re = num.re;
      const im = num.im;
      const s = re * re + im * im;
      // A float complex number (`-2.0+2.0i`, the value of `N(-2+2i)`) whose
      // parts happen to be integers is inexact: its modulus is a float.
      if (
        num.isExact &&
        Number.isInteger(re) &&
        Number.isInteger(im) &&
        Number.isSafeInteger(s)
      )
        return ce
          .function('Sqrt', [ce.number(s)])
          .evaluate({ numericApproximation });
      // The exactness contract: `evaluate()` of an exact argument never
      // gives a float. The modulus has no exact form here (the root of a
      // large non-square), so `Abs` stays unevaluated; `.N()` gives the
      // float.
      if (num.isExact && !numericApproximation) return undefined;
    }
    return ce.number(num.abs(ce.precision));
  }
  if (arg.isNonNegative) return arg;
  if (arg.isNegative) return arg.neg();
  // A real constant whose sign `isNonNegative` does not know, such as the
  // sum `1 − π`: the sign comes from the exact comparison with zero
  // (`exactOrder`), which is `undefined` when the value is too near zero to
  // be decided at the working precision. Then `Abs` stays unevaluated.
  if (arg.isConstant && arg.type.matches('real')) {
    const sign = exactOrder(arg, ce.Zero);
    if (sign === undefined) return undefined;
    const result = sign < 0 ? arg.neg() : arg;
    return numericApproximation ? result.N() : result;
  }

  // Exact modulus of a complex expression with radical/rational real and
  // imaginary parts, e.g. |3 − √7 + i√(6√7 − 15)| → 1 (W. Kahan). Split
  // z = a + b·i, then |z| = √(a² + b²) with the square expanded so exact
  // arithmetic folds the radicals. Fire only when the squared modulus folds
  // to a concrete non-negative real number AND the exact result matches |z|
  // numerically — this rejects an incorrect real/imaginary split (the split
  // reads the realness of a leaf from its type, and a declared type can be
  // wrong: see `complexParts`) and keeps every non-reducing complex `Abs`
  // symbolic. The square root of
  // the squared modulus takes the square factors out (`sqrtOfSquareFactors`),
  // so `|π·i| = √(π²)` is `π` and `|π·(1 + i)| = √(2π²)` is `√2·π`.
  //
  // Gate on a closed-constant operand first: a symbolic `Abs(f(x))` can never
  // fold to a numeric modulus, and this cheap check avoids the `arg.N()`
  // numeric probe below on every symbolic Abs in a hot simplify loop.
  // (`isConstant`, not the dynamic-scope `unknowns` — a bound parameter
  // inside a function application is not a foldable constant; see the D2
  // comment on `Add`.)
  if (arg.isConstant) {
    const zn = arg.N();
    const zre = zn.re;
    const zim = zn.im;
    if (Number.isFinite(zre) && Number.isFinite(zim) && zim !== 0) {
      const parts = complexParts(arg);
      if (parts) {
        const [a, b] = parts.map((part) => part.evaluate());
        // A value on an axis: `|a + 0·i|` is `|a|`, and `|0 + b·i|` is `|b|`.
        // The squared modulus below would be `b²` expanded (for `i(1 − π)`,
        // `1 − 2π + π²`), whose sign `isNonNegative` does not know.
        if (a.isSame(0))
          return ce.function('Abs', [b]).evaluate({ numericApproximation });
        if (b.isSame(0))
          return ce.function('Abs', [a]).evaluate({ numericApproximation });
        const m = ce.function('Add', [
          ce.function('Multiply', [a, a]),
          ce.function('Multiply', [b, b]),
        ]);
        const mVal = expand(m).evaluate();
        // The squared modulus is a number literal (`|1 + √2·i|²` is 3) or a
        // real constant expression (`|e + π·i|²` is `e² + π²`, and the
        // result is `√(e² + π²)`).
        const isRealConstant = isNumber(mVal)
          ? !mVal.isComplex
          : mVal.isConstant && mVal.type.matches('real');
        if (isRealConstant && mVal.isNonNegative === true) {
          const modSq = zre * zre + zim * zim;
          const mn = isNumber(mVal) ? mVal.re : mVal.N().re;
          if (
            Number.isFinite(mn) &&
            Math.abs(mn - modSq) <= 1e-10 * (1 + Math.abs(modSq))
          )
            return ce
              .function('Sqrt', [mVal])
              .evaluate({ numericApproximation });
        }
      }
    }
  }

  return undefined;
}

/**
 * The call `operator(...ops)` with each operand that is an enclosure
 * (`Enclosure(lo, hi)`, a value of the kind `enclosure`) replaced by an
 * `incompatible-type` error, or `undefined` when no operand is one. The
 * heads `Measurement` and `Quantity` are declared over `value`, so their
 * signatures admit an enclosure; their canonical and evaluate handlers
 * refuse it here: an enclosure is not the nominal value of a measurement,
 * nor the magnitude of a quantity (`docs/plans/2026-10-26-value-kinds.md`,
 * section 4.9.2, "Collections").
 */
export function refusedEnclosureOperands(
  ce: ComputeEngine,
  operator: string,
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  if (!ops.some((x) => isFunction(x, 'Enclosure'))) return undefined;
  return ce._fn(
    operator,
    ops.map((x) =>
      isFunction(x, 'Enclosure') ? ce.typeError('number', x.type, x) : x
    )
  );
}

function processMinMaxItem(
  item: Expression,
  mode: 'Min' | 'Max' | 'Supremum' | 'Infimum'
): [Expression | undefined, ReadonlyArray<Expression>] {
  const ce = item.engine;
  const upper = mode === 'Max' || mode === 'Supremum';

  // An ABSENT datum makes the whole extremum absent: a `Missing` datum makes
  // it `Missing` (`Missing` is a result only, and an operator over it gives
  // `Missing`), and a `NaN` datum makes it `NaN`. It is reported as this
  // item's value, and the caller's absence check absorbs it. The test is
  // made here, on the walk that folds the elements, and not by a separate walk
  // before the fold: a lazy collection computes its elements again on every
  // walk, so a second walk doubles the work (and doubles the runs of a
  // callback that has a side effect). Because this function recurses into
  // nested collections, an absent datum at any depth is found.
  if (isAbsentSymbol(item)) return [ce.Missing, []];
  if (isAbsentValue(item)) return [ce.NaN, []];

  // A tuple is a value, not a collection: an extremum refuses it at any
  // depth (`Max([(1, 2)])`), with the error that `evaluateMinMax` gives for a
  // tuple operand.
  if (isFunction(item, 'Tuple'))
    return [
      ce.typeError(
        { kind: 'union', types: ['number', 'collection'] },
        item.type,
        item
      ),
      [],
    ];

  // A residue class has no order, so it is not a datum of an extremum: an
  // operand, an element of ℤ/nℤ, in a list or a lazy source, or a value a
  // `value`-typed operand turned out to hold, is an `incompatible-type`
  // error, as a dictionary is. (A call with an operand typed `residue` is
  // typed `error` when it is boxed, `residueExtremumError`.)
  //
  // A value of a kind whose kind type declares `compare` (a measurement
  // declared by a user) is a datum, ordered by the hook (`exactOrder()`,
  // `kindCompare()`), and the chosen operand is returned as it is. An operand
  // typed with such a kind that is not a value (a symbol with no value)
  // stays in the unevaluated result.
  if (isResidueClass(item) || typeIsKindForCertain(item.type.type, ce)) {
    if (!kindTypesHaveCompare(ce, item.type.type))
      return [ce.typeError('number', item.type, item), []];
    // A kind value that stands for no value (`Measurement(NaN, 0.1)`,
    // `Quantity(NaN, m)`: `ArithmeticDefinition.isNaN`) is absent, as the
    // number `NaN` is: the extremum is `NaN`.
    if (kindValueIsNaN(item)) return [ce.NaN, []];
    if (isKindValue(item)) return [item, []];
    // A collection of such values is walked below, element by element.
    if (item.isCollection !== true) return [undefined, [item]];
  }

  // An interval is continuous
  if (isFunction(item, 'Interval')) {
    let b = upper ? item.op2 : item.op1;
    // An endpoint marked `Closed(a)` is attained, so it is the maximum or
    // minimum. One marked `Open(a)` is still the supremum or infimum — the
    // least upper bound need not belong to the set — but the interval has no
    // maximum or minimum there, so `Max`/`Min` stay symbolic.
    if (isFunction(b, 'Closed')) b = b.op1;
    else if (
      isFunction(b, 'Open') &&
      (mode === 'Supremum' || mode === 'Infimum')
    )
      b = b.op1;

    if (!b.isNumber || !isNumber(b)) return [undefined, [item]];
    return [b, []];
  }

  // A range is discrete, the last element may not be included
  if (item.operator === 'Range') {
    // Symbolic bounds (e.g. Range(1, n)): the extremum is indeterminate
    if (hasSymbolicRangeBounds(item)) return [undefined, [item]];
    // Exact rational bounds and step give the exact first or last element.
    // The machine reading below rounds a bound larger than 2^53, and a
    // rational element (`1/3`) becomes a float.
    const exact = rangeExtremumClosedForm(ce, item, upper);
    if (exact !== undefined) return [exact, []];
    // The run may descend (`Range(1, -oo)` is 1, 0, -1, …), so the
    // extremum is the larger or smaller of the first and last elements, as
    // for `Max`. Reading the first element for `Min` answered 1 for that
    // range, whose minimum is -oo.
    const r = range(item);
    // An empty range (`Range(1, 5, -1)`) contributes no value, as an empty
    // list does: `Min(1, Range(1, 5, -1))` is 1, and a call whose every
    // operand is empty is NaN (`evaluateMinMax`). `rangeLast` would answer
    // `lower - step` for it, a value that is not an element.
    if (rangeCount(r[0], r[1], r[2]) === 0) return [undefined, []];
    const last = rangeLast(r);
    return [ce.number(upper ? Math.max(r[0], last) : Math.min(r[0], last)), []];
  }

  if (isFunction(item, 'Linspace')) {
    // `Linspace(start, end, count)` spreads its elements from one endpoint to
    // the other inclusive, and the run may DESCEND: `Linspace(5, 1, 3)` is
    // [5, 3, 1]. So the extremum is the larger/smaller OF THE TWO ENDPOINTS,
    // not a fixed one of them — taking `end` for the maximum answered 1 for
    // that collection, whose largest element is 5 (and `start` for the
    // minimum answered 5, its smallest being 1). The one-operand form
    // `Linspace(n)` runs from 1 to `n`.
    // A count that is not statically known (`Linspace(1, 5, m)`) leaves the
    // sample set unknown, and with it the extremum.
    if (item.isFiniteCollection !== true) return [undefined, [item]];
    const start = item.nops === 1 ? ce.One : item.op1;
    const end = item.nops === 1 ? item.op1 : item.op2;
    const count = item.count;
    // The COUNT decides which endpoints are actually sampled. A single-sample
    // `Linspace` sits at `start` and never reaches `end` (`Linspace(1, 5, 1)`
    // is [1], the NumPy convention the `at`/`iterator` handlers implement), so
    // reading the extremum off both endpoints would answer 5 for a collection
    // whose only element is 1. A zero-sample `Linspace` is an empty
    // collection: it contributes no value and nothing symbolic, so that
    // `evaluateMinMax` answers `NaN` when no other operand supplies data.
    if (count === 0) return [undefined, []];
    // The value returned is the sample that iterating the collection yields
    // at that endpoint (`at`), not the endpoint operand: the samples are
    // computed from the doubles of the endpoints, so `Min(Linspace(1/3, 1,
    // 3))` is the float `0.333…`, the first element, not the exact `1/3`.
    if (count === 1) return [item.at(1) ?? start, []];
    // Two or more samples span both endpoints inclusive, so the extremum is
    // the larger/smaller OF THE TWO — endpoints that cannot be ordered (a
    // symbolic one, as in `Linspace(a, 1, 3)`) leave it unknown, and the
    // operand stays symbolic rather than guess an endpoint.
    const endpoint = scalarExtremum(start, end, upper, false);
    if (endpoint === undefined) return [undefined, [item]];
    const sample =
      endpoint === start
        ? item.at(1)
        : endpoint === end && typeof count === 'number'
          ? item.at(count)
          : undefined;
    return [sample ?? endpoint, []];
  }

  // TEXT is ATOMIC in an extremum. A string is an indexed collection of its
  // grapheme clusters, so without this guard `Max("abc")` would fold the
  // collection branch below and answer `max("a", "b", "c")` — the extremum of
  // the CHARACTERS, which is not what any reader of `Max("abc")` asks for.
  // Falling through to the non-number arm at the end leaves the string operand
  // symbolic, which is exactly what it produced before strings became
  // collections (`docs/STRING_ROADMAP.md`, design constraint 5).
  if (isTextAtom(item)) return [undefined, [item]];

  // A `List` of machine numbers is folded on its doubles: see
  // `machineExtremum`.
  if (isMachineDoubleList(item)) {
    const extremum = machineExtremum(item.array, upper, ce);
    // The extremum is one of the elements, boxed as the list boxes it: an
    // integer value is a float in a list of floats (`_machineFloats`).
    if (extremum !== undefined)
      return [
        boxStoreElement(
          ce,
          extremum,
          isFunction(item) && item._machineFloats === true
        ),
        [],
      ];
  }

  // A DICTIONARY is a collection of key-value entries, and an entry is not a
  // number. Walking it as a collection compared its keys with its values:
  // `Max({"a" -> 3, "b" -> 5})` was `max(5, "a", "b")`. The answer is the
  // `incompatible-type` error that `Sum` and `Mean` give for the same
  // operand, which names the first entry. An empty dictionary has no entry
  // and contributes no value, as an empty list does.
  if (item.operator === 'Dictionary') {
    for (const entry of item.each())
      return [ce.typeError('number', entry.type, entry), []];
    return [undefined, []];
  }

  if (item.isCollection) {
    // Only a finite, enumerable collection can be folded for an extremum.
    // An infinite one (an Interval's dyadic sampler, a Map over it) would
    // grind until the evaluation deadline; one that reports elements but
    // declines enumeration (e.g. Map over a Linspace with a symbolic
    // endpoint) would silently VANISH from the result — Min(Map(...), 5)
    // returned 5. Keep the operand symbolic instead. (A genuinely empty
    // lazy collection — Filter over a finite source with no matches — has
    // isEmptyCollection === true, is not "declined", and still folds away.)
    // The decline is read off the fold's OWN walk (below) rather than probed
    // first: probing starts a second enumeration, which re-runs the element
    // callback of a lazy `Map`/`Filter`.
    if (!isFiniteWhenCounted(item)) return [undefined, [item]];
    let result: Expression | undefined = undefined;
    const rest: Expression[] = [];
    let walked = 0;
    let sawNaN = false;
    let sawMissing = false;
    for (const op of item.each()) {
      walked += 1;
      // A dictionary ELEMENT is not a number. The error names the whole
      // dictionary, as the error of `Sum([1, {"a" -> 3}])` does.
      if (op.operator === 'Dictionary')
        return [ce.typeError('number', op.type, op), []];
      const [val, others] = processMinMaxItem(op, mode);
      // An error is the answer of the whole extremum.
      if (isFunction(val, 'Error')) return [val, []];
      if (val) {
        // NaN absorbs, mirroring the top-level convention: an indeterminate
        // element makes the whole extremum indeterminate (Max([1, NaN, 3]) →
        // NaN, matching Max(1, NaN, 3)). Returning NaN as this item's value
        // lets the caller's top-level NaN check absorb it.
        // The walk continues after a `NaN` too, so that an error found
        // later (a dictionary element) is the answer whatever the order of
        // the elements: `Max([NaN, d])` and `Max([d, NaN])` are both the
        // error, as for `Sum`. A `Missing` element outranks a `NaN` one.
        if (isAbsentSymbol(val)) {
          sawMissing = true;
          continue;
        }
        if (val.isNaN) {
          sawNaN = true;
          continue;
        }
        result = foldExtremumValue(val, result, rest, upper);
      }
      rest.push(...others);
    }
    if (sawMissing) return [ce.Missing, []];
    if (sawNaN) return [ce.NaN, []];
    if (enumerationDeclinedAfterWalk(item, walked)) return [undefined, [item]];
    return [result, rest];
  }

  if (isNumber(item)) return [item, []];
  // A real constant that is not a number literal (`π`, `√10`, `e²`) has a
  // value, and `exactOrder` orders it against the other values:
  // `Max(π, 3)` is `π`. Any other operand (a symbol with no value, a complex
  // constant such as `π + i`) stays in the unevaluated result.
  if (item.isConstant && item.type.matches('real')) return [item, []];
  // A constant of type `number` can be real (`tan(π/2 − 1/10)`: the type of
  // `Tan` does not exclude the complex numbers). Its value decides, as it
  // does for `Sort` and `Clamp`, which order any operands with `exactOrder`:
  // a value that is not real stays in the unevaluated result.
  if (item.isConstant && item.type.matches('number')) {
    const value = item.N();
    if (isNumber(value) && !value.isComplex && !value.isNaN) return [item, []];
  }
  // A `Nothing` datum (the value of an empty block) is not a number: it is
  // the ordinary `incompatible-type` error of a non-number operand. An error
  // outranks `NaN`, so `Max([NaN, Nothing])` is that error, not `NaN`. Any
  // other operand (a symbol with no value, even one typed as a dictionary)
  // stays in the unevaluated result.
  if (isSymbol(item, 'Nothing')) {
    const nonNumeric = nonNumericOperandError(ce, [item], mode);
    if (nonNumeric !== undefined) return [nonNumeric, []];
  }
  return [undefined, [item]];
}

/**
 * Whether the one-operand form `Sum(first)` reads the value of `first`
 * before it sums it.
 *
 * - A view over a source that is not a collection value yet (`Rest(g(3))`)
 *   is not known to be finite before it is evaluated
 *   (`isViewOverHeldEagerSource`).
 * - A literal with an element that can evaluate to a `Sequence`
 *   (`[Tail(u)]`) has the elements of the sequence only in its value.
 * - A broadcast over a prefix whose end only a walk finds
 *   (`TakeWhile(Range(1, ∞), p) + 1`): its value is a view, which has a count
 *   (`countWithPrefixWalk()`).
 * - A view with a wrapper that `orderIndependentSource` can remove,
 *   `Reverse(Sort([3, x, 1]))`, is read as its value, and the caller removes
 *   the wrappers of that value. They are removed only when the `Sort` could
 *   not order its elements: the value of `Reverse(Sort([3, 2, 1]))` is
 *   `Reverse([1, 2, 3])`, which is summed in its own order.
 */
function readsSumOperandValue(first: Expression): boolean {
  return (
    isLiteralWithSequenceElement(first) ||
    isViewOverHeldEagerSource(first) ||
    isViewOverUntypedSource(first) ||
    (isFunction(first) &&
      !first.isCollection &&
      first.isFiniteCollection === undefined &&
      first.isPure &&
      first.type.matches('indexed_collection<any>')) ||
    (first.isCollection && orderIndependentSource(first) !== first)
  );
}

/** Whether `first` is a lazy view whose finiteness is not known, over a
 * source typed `any` or `unknown`: a call whose parameter binds a list
 * whole, `Rest(g(x))` with `g := t ↦ [t, 2t]` and `x: any`, is typed `any`,
 * and the view is read once its source has a value. */
function isViewOverUntypedSource(first: Expression): boolean {
  return (
    isFunction(first) &&
    first.isLazyCollection === true &&
    first.isFiniteCollection === undefined &&
    first.ops.some((op) => op.type.type === 'any' || op.type.isUnknown)
  );
}

/**
 * Is `x` a `List` of machine numbers that the interpreter computes with as
 * doubles: the engine is at machine precision, and every element is stored
 * as a double or is exact (`holdsDoubles`)? At a higher precision a float is
 * a big-number value, whose arithmetic and comparisons are decimal.
 */
function isMachineDoubleList(
  x: Expression
): x is Expression & { array: readonly number[] } {
  return (
    isFunction(x, 'List') &&
    x._machineFloats !== undefined &&
    !bignumPreferred(x.engine) &&
    holdsDoubles(x)
  );
}

/**
 * The sum of the operand of `Sum(L)` computed on doubles, when the operand
 * is, or holds, or evaluates to, a `List` of machine numbers at machine
 * precision (`isMachineDoubleList`). Answers the sum, or the collection the
 * caller must fold in place of the operand, or `undefined` when the caller
 * folds the operand itself.
 *
 * The fold adds the elements in order with `add()`, starting from `0`. Each
 * `add()` of a float is the addition of two doubles, in the same order as
 * here. A partial sum of exact integers is an EXACT integer in the fold,
 * which adds integers exactly, past the safe range too; once a float term
 * is added the partial sum is a float, even when its value is an integer
 * (`0.5 + 0.5` is the float `1`). This function declines as soon as a
 * partial sum is an integer past the safe range, where a double may no
 * longer hold what the fold holds. A non-finite element declines: the
 * fold decides `∞ − ∞` and `NaN`.
 *
 * The value of a symbol is read, never evaluated (`machineListOf`). An
 * operand that is a function with no iterator of its own is evaluated here:
 * walking such an operand evaluates it in the same way
 * (`BoxedFunction.each()`). When this function evaluated the operand and
 * then declines, it answers the evaluated collection, and the caller walks
 * that one, so the operand is evaluated once. A lazy collection with its own
 * iterator (`Map`, `Range`) is left to the fold.
 */
function machineSum(
  operand: Expression
): number | [number] | Expression | undefined {
  const evaluatedByWalk =
    isFunction(operand) &&
    operand.operator !== 'List' &&
    operand.operatorDefinition?.collection?.iterator === undefined &&
    operand.isPure;
  const evaluated = evaluatedByWalk ? operand.evaluate() : undefined;
  const declined =
    evaluated?.isFiniteCollection === true ? evaluated : undefined;
  const list = machineListOf(evaluated ?? operand);
  if (list === undefined) return declined;
  return machineListTotal(list) ?? declined;
}

/**
 * The sum of the doubles of `list`, when `list` is a `List` of machine
 * numbers at machine precision (`isMachineDoubleList`) and the doubles give
 * the value the element-by-element fold gives: see `machineSum` for the
 * rules. `undefined` otherwise. The sum is a number when every element is
 * an exact integer, and a one-element array when some element is a float:
 * the sum is then a float, even when its value is an integer (`0.5 + 0.5`
 * is the float `1`).
 */
function machineListTotal(list: Expression): number | [number] | undefined {
  if (!isMachineDoubleList(list)) return undefined;
  const values = list.array;
  const frame = list.engine._deadlineFrame;
  let float = isFunction(list) && list._machineFloats === true;
  let total = 0;
  for (let i = 0; i < values.length; i++) {
    if ((i & DEADLINE_STRIDE) === DEADLINE_STRIDE) checkDeadline(frame);
    const v = values[i];
    if (!Number.isFinite(v)) return undefined;
    if (!Number.isInteger(v)) float = true;
    total += v;
    if (Number.isInteger(total) && !Number.isSafeInteger(total))
      return undefined;
  }
  if (total === 0) total = 0;
  return float ? [total] : total;
}

/**
 * The sum of `Sum(collection)` when `collection` is a `Map` whose element
 * function the auto-compilation compiles (`compiledMapDoubles()`), computed
 * on the doubles of the elements with the rules of the element-by-element
 * fold (`addSumTerm`), or `undefined` when the fold must answer
 * (`compiledMapDoublesTotal()`). The answer has the form of
 * `machineListTotal()`: a number for an exact integer sum, a one-element
 * array for a float sum (ROADMAP CE-432). At about 2 µs per element, the
 * fold's checking, boxing and adding cost more than the compiled element
 * function itself.
 */
function compiledMapTotal(
  collection: Expression
): number | [number] | undefined {
  const doubles = compiledMapDoubles(collection);
  return doubles === undefined ? undefined : compiledMapDoublesTotal(doubles);
}

/**
 * The sum of the doubles of the elements of a compiled `Map`, with the rules
 * of the fold, or `undefined` when the fold must answer.
 *
 * The fold boxes each element, takes the first one as its running sum, and
 * adds each later one with `add()`: two exact integers add exactly, and a
 * float on either side makes the addition of two doubles. Here the first
 * double is the running sum and each later one is added with `+`, in the
 * same order, so a float sum is the same double, `-0` included. Under a
 * numeric approximation the fold evaluates each element numerically, which
 * leaves an exact integer exact, so the rules do not change. The fold adds
 * integers exactly past the safe range too, where a double may no longer
 * hold what the fold holds: the sum declines as soon as a partial sum is an
 * integer past the safe range, as `machineListTotal()` does. The elements
 * are finite: the runner gives a non-finite value to the interpreter, and
 * `compiledMapDoubles()` then declines.
 */
function compiledMapDoublesTotal({
  values,
  exact,
}: {
  values: Float64Array;
  exact: Uint8Array;
}): number | [number] | undefined {
  let total = values[0];
  let float = exact[0] === 0;
  for (let i = 1; i < values.length; i++) {
    total += values[i];
    if (exact[i] === 0) float = true;
    if (Number.isInteger(total) && !Number.isSafeInteger(total))
      return undefined;
  }
  if (Number.isInteger(total) && !Number.isSafeInteger(total)) return undefined;
  return float ? [total] : total;
}

/** The boxed sum that `machineListTotal()` answers: an exact integer or a
 * float for a number, a float for a one-element array. */
function boxMachineTotal(
  ce: ComputeEngine,
  total: number | [number]
): Expression {
  if (typeof total === 'number') return ce.number(total);
  return ce.number(ce._inexactNumericValue(total[0]));
}

/**
 * The maximum (`upper`) or the minimum of a non-empty array of doubles, as the
 * element-by-element fold of `processMinMaxItem` answers it, or `undefined`
 * when the fold must answer (an empty array, an integer past the safe range).
 *
 * The fold orders two values exactly, with no tolerance (`exactOrder`), and
 * so does this scan: the result is the value `Math.max`/`Math.min` give,
 * which is what the compiled JavaScript calls. This includes signed zero:
 * of `0` and `-0`, the maximum is `0` and the minimum is `-0`. (A machine
 * list stores `+0` for `-0`, as `ce.number(-0)` boxes to `+0`, so the scan
 * does not see `-0` today.) `NaN` absorbs, as in the fold. Boxing each of
 * ten thousand doubles to compare it cost about 10 ms; the scan costs
 * microseconds.
 */
function machineExtremum(
  values: readonly number[],
  upper: boolean,
  ce: ComputeEngine
): number | undefined {
  if (values.length === 0) return undefined;
  let result = values[0];
  if (Number.isNaN(result)) return NaN;
  if (Number.isInteger(result) && !Number.isSafeInteger(result))
    return undefined;
  for (let i = 1; i < values.length; i++) {
    if ((i & DEADLINE_STRIDE) === DEADLINE_STRIDE)
      checkDeadline(ce._deadlineFrame);
    const v = values[i];
    if (Number.isNaN(v)) return NaN;
    // An integer past the safe range may be an exact big integer in the
    // list, which the double would box again as a float (only a safe-integer
    // double is boxed as an exact integer): the fold answers.
    if (Number.isInteger(v) && !Number.isSafeInteger(v)) return undefined;
    if (upper ? v > result : v < result) result = v;
    // `0 === -0`, so the comparison above does not choose between them.
    else if (v === 0 && result === 0 && Object.is(upper ? result : v, -0))
      result = v;
  }
  return result;
}

/**
 * The scalar maximum (`upper`) or minimum of two operands, preserving
 * exactness: returns the winning operand itself (so `max(√2, 1)` stays `√2`),
 * or its numeric approximation under `numericApproximation`. Used by the
 * broadcastable `ElementMax`/`ElementMin`/`Clamp` operators — the broadcasting
 * machinery reduces a collection argument to per-element scalar calls, so this
 * only ever sees scalars. Returns `undefined` (stay symbolic) when the ordering
 * is undecidable, mirroring `evaluateMinMax`'s three-valued discipline:
 * - a `NaN` operand absorbs to `NaN`;
 * - a non-real (complex) operand is unordered → symbolic (both operand orders
 *   then agree);
 * - a free/undecidable comparison → symbolic.
 */
function scalarExtremum(
  a: Expression,
  b: Expression,
  upper: boolean,
  numericApproximation: boolean
): Expression | undefined {
  const ce = a.engine;
  // A `NaN` operand gives `NaN`. A value of a kind (a measurement) is
  // ordered by the `compare`
  // hook of its kind (`extremumOrder()`, `exactOrder()`), and the winner is
  // the operand itself, uncertainty included. The `isNaN` test also covers
  // a kind value whose `isNaN` hook says it stands for no value
  // (`ArithmeticDefinition.isNaN`: `Measurement(NaN, 0.1)`,
  // `Quantity(NaN, m)`), because `BoxedFunction.isNaN` reads that hook.
  if (a.isNaN === true || b.isNaN === true) return ce.NaN;
  if ((isNumber(a) && a.isComplex) || (isNumber(b) && b.isComplex))
    return undefined;
  // A kind that declares an `extremum` hook gives the extremum of the pair
  // itself, before any order is read: the maximum of two enclosures that
  // overlap is the enclosure of their larger ends, which is neither operand
  // (`kindExtremum()`, `kind-compare.ts`).
  const extremum = kindExtremum(upper ? 'max' : 'min', a, b);
  if (extremum !== undefined)
    return numericApproximation ? extremum.N() : extremum;
  // `undefined` when the comparison is not decidable (a free symbol); ties
  // keep `a`, unless `b` is a number literal and `a` is not (see
  // `extremumOrder`).
  const bWins = extremumOrder(b, a, upper, true);
  if (bWins === undefined) return undefined;
  const winner = bWins ? b : a;
  return numericApproximation ? winner.N() : winner;
}

/**
 * Whether `candidate` is strictly greater (`upper`) or strictly less than
 * `current`: `undefined` when the order is not decidable. Two different
 * numbers are ordered exactly (`exactOrder`), however close they are:
 * `isGreater`/`isLess` apply the engine tolerance, and with them
 * `Max(1e-12, 2e-12)` answered `1e-12`. Two equal values are a tie, and the
 * caller keeps `current`. Two constants whose order is not decided at a
 * higher precision either are a tie when they agree within the engine
 * tolerance (`tieWithinTolerance`, the last step of `exactOrder`).
 *
 * With `preferLiteralOnTie`, a tie replaces `current` when `candidate` is a
 * number literal and `current` is not: of two equal values, the result is
 * the literal (`Max(sin²1 + cos²1, 1)` is `1`, `Max(ln 2 + ln 3 − ln 6, 0)`
 * is `0`), whatever the order of the operands. A tie within the tolerance
 * is most often a constant that is nearly equal to a literal
 * (`cos(10⁻³⁰) − 1` and `0`), and the literal is then the better answer.
 */
function extremumOrder(
  candidate: Expression,
  current: Expression,
  upper: boolean,
  preferLiteralOnTie = false
): boolean | undefined {
  const order = exactOrder(candidate, current, { tieWithinTolerance: true });
  if (order === undefined) return undefined;
  // A tie with a kind value keeps the first operand: the kind value is not
  // replaced by a number literal of the same order (`Max(U, 2)` for a
  // measurement `U` with the nominal 2 is `U`).
  if (order === 0)
    return (
      preferLiteralOnTie &&
      isNumber(candidate) &&
      !isNumber(current) &&
      !isKindValue(current)
    );
  return upper ? order > 0 : order < 0;
}

/**
 * Fold the value `val` into the extremum `current` of `Max`/`Min`: return
 * the new extremum. A value that cannot be ordered against `current` is
 * pushed to `rest`, which stays in the unevaluated result, and `current` is
 * kept. This is the case for a complex number literal (complex numbers have
 * no order: `Max(i, 2)` and `Max(2, i)` both stay unevaluated) and for a
 * value whose order `exactOrder` does not decide. Discarding such a value
 * instead would make the result wrong.
 */
function foldExtremumValue(
  val: Expression,
  current: Expression | undefined,
  rest: Expression[],
  upper: boolean
): Expression | undefined {
  if (isNumber(val) && val.isComplex) {
    rest.push(val);
    return current;
  }
  if (current === undefined) return val;
  // A kind that declares an `extremum` hook gives the extremum of the pair
  // itself, before any order is read (`kindExtremum()`, `kind-compare.ts`):
  // `Max(Enclosure(0, 2), Enclosure(1, 3))` is `Enclosure(1, 3)`.
  const extremum = kindExtremum(upper ? 'max' : 'min', current, val);
  if (extremum !== undefined) return extremum;
  const replaces = extremumOrder(val, current, upper, true);
  if (replaces === undefined) rest.push(val);
  if (replaces !== true) return current;
  // A value that was not ordered against the previous extremum can be
  // ordered against the new one: in `Max(L, 0, 1)` with `L` near 0, `L`
  // cannot be ordered against 0, but it is less than 1. A value that the
  // new extremum is not less than is removed (`extremumOrder` is `false`).
  // A symbolic operand or a complex number is never ordered, and stays. A
  // collection that could not be folded stays too, and is not compared: the
  // comparison would subtract the value from each of its elements.
  for (let i = rest.length - 1; i >= 0; i--)
    if (
      rest[i].isCollection !== true &&
      extremumOrder(rest[i], val, upper) === false
    )
      rest.splice(i, 1);
  return val;
}

/**
 * Variadic element-wise extremum: left-fold {@link scalarExtremum} over the
 * operands (which the broadcasting machinery has already reduced to per-element
 * scalars). Intermediates stay exact; only the final result is numericized
 * under `numericApproximation`. Returns `undefined` (stay symbolic) if any
 * pairwise comparison is undecidable. Backs `ElementMax`/`ElementMin`.
 */
function foldExtremum(
  ops: ReadonlyArray<Expression>,
  upper: boolean,
  numericApproximation: boolean
): Expression | undefined {
  if (ops.length === 0) return undefined;
  let acc: Expression = ops[0];
  for (let i = 1; i < ops.length; i++) {
    const next = scalarExtremum(acc, ops[i], upper, false);
    if (next === undefined) return undefined;
    acc = next;
  }
  return numericApproximation ? acc.N() : acc;
}

/**
 * The type of `Max(…)` or `Min(…)` when an operand is typed as a residue
 * class for certain (`residue`, `set<residue>`): `error`. A residue class has no order, so it is not an
 * operand of an extremum (user decision 2026-10-23,
 * `docs/plans/2026-10-23-residue-class-type.md`, section 4.7); the call
 * evaluates to an `incompatible-type` error (`processMinMaxItem`), and an
 * expression typed `error` is one that evaluates to an error of its own. The
 * parameters stay declared `value`, so that a collection (`Max([3, 7, 2])`)
 * is accepted and a free symbol is inferred from it as before; no parameter type can spell "a value that is not a class",
 * and a `canonical` handler that refused the class skipped that inference.
 * A class that an operand holds without saying so in its type (a
 * `value`-typed symbol) is refused when the call is evaluated only.
 */
function residueExtremumError(
  ops: ReadonlyArray<OperandDescriptor>,
  engine: PureEngineView
): Type | undefined {
  // The strict reading: an operand typed `integer | residue` may be a
  // number, and the call is typed as if it were one; a class among its
  // values is refused when the call is evaluated (`processMinMaxItem`).
  // A kind type that declares `compare` (any registered head of the type)
  // has an order: its values are data of the extremum
  // (`kindExtremumType()`).
  return ops.some(
    (x) =>
      typeIsKindForCertain(x.type, engine) &&
      !kindTypesHaveCompare(engine, x.type)
  )
    ? 'error'
    : undefined;
}

/**
 * True when every kind type that `t` has as an arm, at any level, declares
 * `compare` (a registered head of the type declares it, the reading per
 * type of `docs/plans/2026-10-26-value-kinds.md`, section 4.5), and `t` has
 * at least one kind arm.
 */
function kindTypesHaveCompare(engine: PureEngineView, t: Type): boolean {
  const names = kindArmNames(t, kindTypeNames(engine));
  return (
    names.length > 0 &&
    names.every((n) => kindTypeHasHook(engine as ComputeEngine, n, 'compare'))
  );
}

/**
 * The type of `Max`, `Min` or `Clamp` when an operand has an arm of a kind
 * type that declares `compare` (`docs/plans/2026-10-26-value-kinds.md`,
 * section 4.5): the result is one of the operands as it is, so its type is
 * the union of the kind arms of the operands (of their elements, for a
 * collection operand) and of `ordinary`, the type of the operator over the
 * operands without their kind arms. `Max(U, 3)` for a measurement `U` is
 * `integer | umeasurement`; `Max(U1, U2)` is `umeasurement`. An operand
 * that holds kind values only (`umeasurement`, `list<umeasurement>`) takes
 * no part in `ordinary`. `undefined` when no operand has such a kind arm:
 * the ordinary rules apply.
 *
 * A kind type that declares an `extremum` hook gives a value that is not
 * one of the operands (the maximum of two enclosures that overlap is the
 * enclosure of their larger ends, and a number beside an enclosure is a
 * point of the result), so when every kind arm declares the hook and its
 * `resultType` answers for `operator`, the type is the union of those
 * answers: `Max(x, 3)` with `x: enclosure` is `enclosure`.
 */
function kindExtremumType(
  ops: ReadonlyArray<OperandDescriptor>,
  engine: PureEngineView,
  ordinary: (ops: ReadonlyArray<OperandDescriptor>) => Type,
  operator?: string
): Type | undefined {
  const kinds = kindTypeNames(engine);
  const arms: string[] = [];
  for (const d of ops)
    for (const name of kindArmNames(d.type, kinds))
      if (
        !arms.includes(name) &&
        kindTypeHasHook(engine as ComputeEngine, name, 'compare')
      )
        arms.push(name);
  if (arms.length === 0) return undefined;
  if (operator !== undefined) {
    const operandTypes = ops.map((d) => typeWithoutShape(d.type));
    const answers: Type[] = [];
    for (const name of arms) {
      if (!kindTypeHasHook(engine as ComputeEngine, name, 'extremum')) break;
      const answer = kindTypeInfo(engine as ComputeEngine, name)?.resultType?.(
        operator,
        operandTypes
      );
      if (answer === undefined) break;
      answers.push(
        typeof answer === 'string' ? engine.type(answer).type : answer
      );
    }
    if (answers.length === arms.length)
      return answers.length === 1
        ? answers[0]
        : reduceType({ kind: 'union', types: answers });
  }
  const free = ops
    .filter(
      (d) => !isUninhabitedWithoutKinds(stripMissingFromType(d.type), kinds)
    )
    .map((d) =>
      hasKindArm(d.type, kinds)
        ? describeType(withoutKindArmsDeep(d.type, kinds))
        : d
    );
  const types: Type[] = arms.map((name) => engine.type(name).type);
  if (free.length > 0) types.unshift(ordinary(free));
  return types.length === 1 ? types[0] : reduceType({ kind: 'union', types });
}

/** The value of `Min`, `Max`, `Supremum` or `Infimum` (`mode`) of the
 * operands `ops`, on the synchronous route ({@link minMaxSteps}). */
function evaluateMinMax(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  mode: 'Min' | 'Max' | 'Supremum' | 'Infimum'
): Expression {
  // Without `listAsync`, the walk yields nothing, and its first step is its
  // end.
  const step = minMaxSteps(ce, ops, mode, undefined).next();
  if (!step.done)
    throw new Error('The synchronous walk of an extremum yielded');
  return step.value ?? ce._fn(mode, flatten(ops));
}

/**
 * The listing of a `FlatMap` operand of an extremum on the asynchronous
 * route: the promise of `listedFlatMapViewAsync()`, or `undefined` when that
 * function does not list the operand.
 */
type ExtremumListing = (
  operand: Expression
) => Promise<Expression | undefined> | undefined;

/**
 * The walk of `Min`, `Max`, `Supremum` or `Infimum` (`mode`) over the
 * operands `ops`. It ends with the value, or with `undefined` when the
 * operator stays unevaluated.
 *
 * On the synchronous route (`listAsync` is `undefined`), the walk yields
 * nothing and never ends with `undefined`. On the asynchronous route,
 * `listAsync` lists a `FlatMap` operand with its callback awaited, and the
 * walk yields the promise of that listing at the position of the operand, so
 * that the callbacks of the operands run in the order of the operands, as on
 * the synchronous route. The driver (`evaluateMinMaxAsync()`) gives back the
 * settled listing. An operand that `listAsync` walked is not listed again
 * by `listedFlatMapView()`, so that its callback is not applied a second
 * time.
 *
 * On the asynchronous route, a `FlatMap` operand whose walk applies an
 * operator with only an `evaluateAsync` handler (`appliesAsyncOnlyOperator()`)
 * and that is not listed (its source applies such an operator, the list has
 * more than `maxCollectionSize` elements, or an awaited inner result still
 * applies one) makes the walk end with `undefined`: the synchronous read of
 * its elements would give the unevaluated calls, and a wrong value when the
 * callback reads them (`x ↦ [Length(String(slowF(x)))]` is the length of the
 * string "slowF(1)").
 */
function* minMaxSteps(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  mode: 'Min' | 'Max' | 'Supremum' | 'Infimum',
  listAsync: ExtremumListing | undefined
): Generator<
  Promise<Expression | undefined>,
  Expression | undefined,
  Expression | undefined
> {
  const upper = mode === 'Max' || mode === 'Supremum';

  // The rule for an aggregate that consumes data: a `Missing` datum (as an
  // operand or as an element at any depth) gives `Missing`, and a `NaN`
  // datum or an empty input gives `NaN`. Both halves are decided by the ONE
  // walk below: `processMinMaxItem` reports an absent datum as its marker,
  // and an input that supplied no value and nothing symbolic is empty.
  ops = flatten(ops);

  // A tuple is a value, not a collection: an extremum refuses it with
  // `incompatible-type` (`Max((1, 2))`; `Max(ListFrom((1, 2)))` is `2`,
  // decision D2 of `docs/plans/2026-11-29-tuple-as-value.md`).
  const tupleRefusal = tupleOperandRefusal(ce, ops);
  if (tupleRefusal !== undefined) return tupleRefusal;

  let result: Expression | undefined = undefined;
  const rest: Expression[] = [];
  let sawNaN = false;
  let sawMissing = false;

  for (const operand of ops) {
    // A `FlatMap` with no known finiteness over a finite source is listed
    // first (`listedFlatMapView`): `Max(FlatMap([1, 2], x ↦ Range(1, x)))`
    // is `2`. A view that the walk finds infinite is kept, and stays
    // symbolic as any infinite collection does. Another error of the
    // evaluation of the view is the answer. The operands were flattened, so
    // the position of `operand` in the call as written is not known, and no
    // frame is added.
    let listed: Expression | undefined;
    if (listAsync === undefined) listed = listedFlatMapView(operand);
    else {
      const pending = listAsync(operand);
      if (pending !== undefined) listed = yield pending;
      if (
        listed === undefined &&
        isFunction(operand, 'FlatMap') &&
        appliesAsyncOnlyOperator(operand)
      )
        return undefined;
      if (pending === undefined) listed = listedFlatMapView(operand);
    }
    if (listed !== undefined && !isFunction(listed, 'List')) {
      if (!isInfiniteListing(listed)) return listed;
    }
    // An extremum does not depend on the order of the elements, so a `Sort`
    // that could not order them (`Sort([3, x, 1])`) is read as its source.
    const op = isFunction(listed, 'List')
      ? listed
      : orderIndependentSource(operand);
    const [val, others] = processMinMaxItem(op, mode);
    // An error (a dictionary operand or element) is the answer of the whole
    // extremum, as it is for `Sum`.
    if (isFunction(val, 'Error')) return val;
    if (val) {
      // NaN absorbs: Min/Max of an indeterminate value is indeterminate.
      // (Comparisons with NaN are themselves indeterminate, so without this
      // guard a NaN operand would be silently dropped.)
      // The walk continues after a `NaN`, so that an error found in a later
      // operand (a dictionary) is the answer whatever the order of the
      // operands: `Max(NaN, d)` and `Max(d, NaN)` are both the error, as for
      // `Sum`. A `Missing` operand outranks a `NaN` one.
      if (isAbsentSymbol(val)) {
        sawMissing = true;
        continue;
      }
      if (val.isNaN) {
        sawNaN = true;
        continue;
      }
      result = foldExtremumValue(val, result, rest, upper);
    }
    rest.push(...others);
  }
  if (sawMissing) return ce.Missing;
  if (sawNaN) return ce.NaN;

  if (rest.length > 0)
    return ce.expr(result ? [mode, result, ...rest] : [mode, ...rest]);
  // No orderable value and nothing left symbolic: every operand contributed no
  // data at all, i.e. the input was EMPTY. That is an absent result (`NaN`)
  // under the rule above, not an identity element — `Max([])` is not
  // `-Infinity`. The emptiness of a lazy collection (a `Filter` with no match)
  // is known only after a walk, so the verdict is read off the walk this
  // function just performed.
  if (result === undefined) return ce.NaN;
  return result;
}

/**
 * The asynchronous form of {@link evaluateMinMax}: the walk of
 * {@link minMaxSteps}, where each `FlatMap` operand that
 * `listedFlatMapViewAsync()` lists is walked with its callback awaited, at
 * its position among the operands, so that an operator in the callback that
 * has only an `evaluateAsync` handler is evaluated:
 * `Max(FlatMap([1, 2], x ↦ [x, slowF(x)]))` is `20` when `slowF(x)` is
 * `10x`. The synchronous walk read the elements with `each()`, which does
 * not await the callback, and the answer was `max(2, slowF(1), slowF(2))`.
 * Each synchronous step of the walk runs in the registry, the context stack
 * and the precision window of this evaluation.
 *
 * The asynchronous route does not measure the walks of an `evaluateAsync`
 * handler, as it does for a synchronous handler (`walksMeasuredBy()`,
 * `boxed-function.ts`). So this handler measures each synchronous step of
 * the walk, where no other evaluation can run, never across an `await`
 * (`incomplete-walks.ts`). When a walk in a step missed elements, the answer
 * is the error of a walk that failed (`failedWalkErrorSince()`), or else the
 * operator stays unevaluated: `Max(Take(FlatMap([1, 2], x ↦ Join([x], v)),
 * 3))` with a valueless `v` is not `2`.
 *
 * The operator stays unevaluated with the answer `Max(…)` over the
 * operands, not with `undefined`: the route calls a handler that answers
 * `undefined` a second time over its listed views
 * (`evaluateAsyncOverListedFlatMaps()`, `boxed-function.ts`), and that call
 * would walk the views that were not listed again and apply their callbacks
 * a second time. The synchronous route does not call the handler again after
 * a walk that missed elements either. The answer is built as the route
 * builds it for a handler that answers `undefined`: in the context of this
 * evaluation, and bound to the definition that the call is bound to
 * (`withCallableBinding()`), not to a definition of the same name declared
 * in a scope that is current when the walk ends.
 *
 * This handler is never called a second time, so its listings are not kept
 * for a second call (`ListingMemo`, `collection-utils.ts`).
 */
async function evaluateMinMaxAsync(
  ops: ReadonlyArray<Expression>,
  options: EvaluateHandlerOptions,
  mode: 'Min' | 'Max' | 'Supremum' | 'Infimum'
): Promise<Expression> {
  const { engine, signal, effects, _contextStack, _precisionWindow } = options;
  const flat = flatten(ops);
  const steps = minMaxSteps(engine, flat, mode, (operand) =>
    listedFlatMapViewAsync(operand, {
      signal,
      _effects: effects,
      _contextStack,
      _precisionWindow,
    })
  );
  let missedElements = false;
  let failure: Expression | undefined;
  let received: Expression | undefined;
  for (;;) {
    const step = runWithEvaluationEffects(
      engine,
      effects,
      () => {
        const walksBefore = incompleteWalkCount();
        const result = steps.next(received);
        if (incompleteWalkCount() !== walksBefore) {
          missedElements = true;
          const error = failedWalkErrorSince(walksBefore);
          if (failure === undefined && isExpression(error)) failure = error;
        }
        return result;
      },
      _contextStack,
      _precisionWindow
    );
    if (step.done) {
      if (!missedElements && step.value !== undefined) return step.value;
      if (failure !== undefined) return failure;
      const call = options.expression;
      return runWithEvaluationEffects(
        engine,
        effects,
        () =>
          call === undefined
            ? engine.function(mode, ops)
            : withCallableBinding(call, () =>
                engine.function(call.operator, ops)
              ),
        _contextStack,
        _precisionWindow
      );
    }
    received = await step.value;
  }
}

/**
 * Under `.N()`, the operands `xs` of an integer operation (`GCD`, `LCM`)
 * with each float that stands for an EXACT integer replaced by that integer:
 * the operand as written (`expression`, before the numeric evaluation) is
 * evaluated exactly when it is pure (`exactRealValueOf()`), and the value
 * is kept when it is an integer. The float of `2^100` is rounded to the
 * working precision and has no unit digit, so `GCD(2^100, 6^50).N()` gave
 * `3.02·10²³` where the answer is `2^50`. A float literal as written
 * (`GCD(4.0, 6)`) is not exact and is kept, so the float lane still answers
 * the float `2`. A `List` operand as written (`GCD([2^100, 6^50])`, whose
 * elements `evaluateGcdLcm()` takes as operands) has its elements replaced
 * in the same way, one level deep. A written operand that is not a literal
 * `List` but whose float is a finite indexed collection (a symbol `L` that
 * holds `[2^100, 6^50]`, `Reverse(L)`, a list parameter of a user
 * function) is evaluated exactly, as `exactRealValueOf()` does for one
 * number, and the elements of its value are read in its place. Outside
 * `.N()`, or without the written operands, `xs` is returned as it is.
 */
function exactIntegerOriginals(
  xs: ReadonlyArray<Expression>,
  expression: Expression | undefined,
  numericApproximation: boolean | undefined
): ReadonlyArray<Expression> {
  if (!numericApproximation || expression === undefined) return xs;
  if (!isFunction(expression) || expression.nops !== xs.length) return xs;
  // The exact integer that the float `x` stands for, from the operand as
  // written, or `undefined` when `x` is kept.
  const exactInteger = (
    x: Expression,
    written: Expression
  ): Expression | undefined => {
    if (!isNumber(x) || x.isExact) return undefined;
    const exact = exactRealValueOf(written);
    return exact !== undefined && exact.isInteger === true ? exact : undefined;
  };
  const isFloat = (el: Expression) => isNumber(el) && !el.isExact;
  // The elements of `x` when it is a finite indexed collection: the
  // operands of a `List`, else the elements in order of a lazy collection
  // (`Reverse(L)`, whose numeric value keeps its head).
  const elementsOf = (x: Expression): ReadonlyArray<Expression> | undefined => {
    if (isFunction(x, 'List')) return x.ops;
    if (!isFunction(x) || x.isFiniteCollection !== true) return undefined;
    if (x.isIndexedCollection !== true) return undefined;
    return [...x.each()];
  };
  let replaced: Expression[] | undefined;
  const readsSame = readsSameAgainTest(expression.ops);
  xs.forEach((x, i) => {
    const written = expression.ops[i];
    let els: ReadonlyArray<Expression> | undefined;
    let writtenEls: ReadonlyArray<Expression> | undefined;
    if (isFunction(x, 'List') && isFunction(written, 'List')) {
      // The operands of a literal `List` are in the order of `x`.
      if (!x.ops.some(isFloat) || !readsSame(i)) return;
      els = x.ops;
      writtenEls = written.ops;
    } else if (
      isFunction(x) &&
      x.isFiniteCollection === true &&
      x.isIndexedCollection === true
    ) {
      // A list held by a symbol, or a lazy collection: the elements of the
      // exact value of the written operand. The checks that cost no walk
      // and no evaluation come first.
      const source = readsSame(i) ? exactSourceOf(written) : undefined;
      if (source === undefined) return;
      els = elementsOf(x);
      if (els === undefined || !els.some(isFloat)) return;
      writtenEls = elementsOf(source.evaluate());
      if (writtenEls === undefined || writtenEls.length !== els.length) return;
      // A walk that the collection declined gives no element, so it has
      // no float and is not replaced.
      // The elements correspond by position only when each element that is
      // not a float is the same in both: a `Sort` can order the floats
      // differently.
      const w = writtenEls;
      if (els.some((el, j) => !isFloat(el) && !el.isSame(w[j]))) return;
    }
    if (els !== undefined && writtenEls !== undefined) {
      if (els.length !== writtenEls.length) return;
      const xEls = els;
      const wEls = writtenEls;
      let elements: Expression[] | undefined;
      const elementReadsSame = readsSameAgainTest(wEls);
      xEls.forEach((el, j) => {
        if (!isFloat(el) || !elementReadsSame(j)) return;
        const exact = exactInteger(el, wEls[j]);
        if (exact === undefined) return;
        elements ??= [...xEls];
        elements[j] = exact;
      });
      if (elements === undefined) return;
      replaced ??= [...xs];
      replaced[i] = x.engine._fn('List', elements);
      return;
    }
    if (!isFloat(x) || !readsSame(i)) return;
    const exact = exactInteger(x, written);
    if (exact === undefined) return;
    replaced ??= [...xs];
    replaced[i] = exact;
  });
  return replaced ?? xs;
}

/**
 * The operands that `GCD` and `LCM` fold. The result does not depend on the
 * order of the elements, so a `Sort` that could not order its elements
 * (`Sort([6, n, 4])` for a variable `n`) is read as its source
 * (`orderIndependentSource()`). Under `.N()`, the exact integers are read
 * from the operands as written (`exactIntegerOriginals()`): the written
 * operand of such a `Sort` is read through the same wrappers, so that its
 * elements are in the order of the source. Under `.N()`, a `Sort` whose
 * written source is not a literal list (`GCD(d).N()` with `d` assigned
 * such a `Sort`) is kept: its elements are rounded, and the float of
 * `2^100` has no unit digit.
 */
function gcdLcmOperands(
  xs: ReadonlyArray<Expression>,
  expression: Expression | undefined,
  numericApproximation: boolean | undefined
): ReadonlyArray<Expression> {
  const sources = xs.map((x) => orderIndependentSource(x));
  if (!numericApproximation) return sources;
  if (!isFunction(expression) || expression.nops !== xs.length) return xs;
  const writtenOps = expression.ops.map((w, i) =>
    sources[i] === xs[i] ? w : peekCountPreserving(w)
  );
  const operands = sources.map((source, i) =>
    source === xs[i] || isFunction(writtenOps[i], 'List') ? source : xs[i]
  );
  const written = expression.engine._fn(
    expression.operator,
    writtenOps.map((w, i) =>
      operands[i] === sources[i] && w !== undefined ? w : expression.ops[i]
    )
  );
  return exactIntegerOriginals(operands, written, numericApproximation);
}

function evaluateGcdLcm(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  mode: 'LCM' | 'GCD'
): Expression {
  const bigintFn = mode === 'LCM' ? bigintLcm : bigintGcd;

  // Zero-argument identities, consistent with the empty-collection case below:
  // `GCD() → 0`, `LCM() → 1`.
  if (ops.length === 0) return mode === 'LCM' ? ce.One : ce.Zero;

  // A finite collection operand contributes its elements: `gcd([12, 18]) → 6`,
  // `lcm([4, 6]) → 12` (a list argument is reduced, matching Desmos). Nested
  // collections are flattened by repeating the pass until no collection operand
  // remains (`gcd([[12, 18], 24]) → 6` in one evaluation). An infinite or
  // enumeration-declined collection would grind to the deadline or silently
  // vanish, so it stays symbolic instead (mirrors the Min/Max fold).
  //
  // TEXT is ATOMIC here and contributes ITSELF. A string is an indexed
  // collection of its grapheme clusters, so without this exclusion
  // `GCD("abc", 4)` would expand to `gcd(4, "a", "b", "c")`; the string falls
  // through to the non-integer arm below and leaves the call symbolic, which
  // is what it produced before strings became collections
  // (`docs/STRING_ROADMAP.md`, design constraint 5).
  const expandable = (x: Expression): boolean =>
    x.isCollection === true && !isTextAtom(x);
  if (ops.some(expandable)) {
    let ok = true;
    let current: Expression[] = [...ops];
    while (ok && current.some(expandable)) {
      const expanded: Expression[] = [];
      for (const op of current) {
        if (expandable(op)) {
          if (!isFiniteWhenCounted(op)) {
            ok = false;
            break;
          }
          // Decline read off this walk, not probed before it: a probe starts a
          // second enumeration and re-runs a lazy element callback.
          let walked = 0;
          for (const el of op.each()) {
            walked += 1;
            expanded.push(el);
          }
          if (enumerationDeclinedAfterWalk(op, walked)) {
            ok = false;
            break;
          }
        } else expanded.push(op);
      }
      if (ok) current = expanded;
    }
    if (ok) {
      if (current.length === 0) return mode === 'LCM' ? ce.One : ce.Zero;
      ops = current;
    }
  }

  // A `NaN` operand propagates. Both branches below defer a non-integer,
  // non-finite operand to the symbolic tail, so without this arm `gcd(NaN, 2)`
  // came back as itself — inertness as the terminal answer to a decided
  // question, which `docs/ERROR-MODEL.md` §1 forbids. GCD/LCM take a numeric
  // carrier and answer a number, which is the condition for the derived
  // `propagate` NaN policy of §4.
  if (ops.some((x) => x.isNaN === true)) return ce.NaN;

  // Exactness contract: an inexact (float) argument numericizes, like
  // `cos(5.1) → 0.377`. GCD/LCM of non-integer reals fold via the tolerant
  // floating Euclidean algorithm (`realGcd`/`realLcm`, ε = REAL_GCD_TOLERANCE).
  // Applies only when every operand is a finite real number and at least one is
  // inexact; exact integers/rationals and symbolic operands keep their
  // exact/symbolic paths.
  if (
    ops.length > 0 &&
    ops.some((x) => isNumber(x) && !x.isExact) &&
    ops.every((x) => isNumber(x) && Number.isFinite(x.re) && !x.isComplex)
  ) {
    const rfn = mode === 'LCM' ? realLcm : realGcd;
    let acc = Math.abs(ops[0].re);
    for (let i = 1; i < ops.length; i++) acc = rfn(acc, ops[i].re);
    // The result is a float, even when its value is an integer:
    // `GCD(4.0, 6)` is the float `2`. (Mathematica refuses the GCD of a
    // real number; the float reading keeps the result a number.)
    return ce.number(ce._inexactNumericValue(acc));
  }

  // The GCD or LCM of exact integer operands is computed with bigint
  // arithmetic, exactly at any magnitude (`asBigint()` reads an exact
  // integer literal without a precision-limited round trip). A float
  // operand does not take part. Float operands in the range of a double
  // took the `realGcd`/`realLcm` branch above, but a float beyond that
  // range (`N(10^400)`), or a float together with an exact operand beyond
  // that range, gets here: its digits are rounded, so an exact result
  // computed from it would be wrong, and it goes to the symbolic tail. The
  // accumulator was a machine number, or a big decimal at the working
  // precision, and both rounded an operand above their precision:
  // `GCD(2^100, 2^50)` gave 2048 where the answer is `2^50`, and
  // `LCM(2^60, 3^40)` a rounded value. An operand that is not an integer
  // literal (a symbol, a rational) is deferred to the symbolic tail.
  const rest: Expression[] = [];
  let result: bigint | null = null;
  for (const op of ops) {
    const k =
      op.isInteger === true && !(isNumber(op) && !op.isExact)
        ? asBigint(op)
        : null;
    if (k === null) {
      rest.push(op);
      continue;
    }
    // GCD/LCM are non-negative, so the magnitude is accumulated.
    const m = k < 0n ? -k : k;
    result = result === null ? m : bigintFn(result, m);
  }
  if (rest.length === 0) return result === null ? ce.One : ce.number(result);
  if (result === null) return ce._fn(mode, rest);
  return ce._fn(mode, [ce.number(result), ...rest]);
}

/** The digits of the big-decimal values that `divideOutsideDoubleRange()`
 * divides: twice the digits of a double, so that the only rounding that
 * matters is the conversion of the quotient to a double. */
const OUTSIDE_DOUBLE_RANGE_DIGITS = 2 * MACHINE_PRECISION;

/**
 * Whether the number literal `x` is outside the normal double range. For a
 * real number, this is `isOutOfDoubleRangeLiteral()`. For a complex number,
 * its larger part is 0, subnormal or not finite: the numeric value of
 * `180!·π·i` is `~oo` at machine precision.
 */
function isOutsideDoubleRange(x: Expression): boolean {
  if (!isNumber(x)) return false;
  if (!x.isComplex) return isOutOfDoubleRangeLiteral(x);
  return isOutsideNormalDoubleRange(Math.max(Math.abs(x.re), Math.abs(x.im)));
}

/**
 * The numeric value of `num / den`, where `num` and `den` are the operands
 * after a numeric evaluation, and one of them is a literal outside the double
 * range (`isOutsideDoubleRange()`). `originals` are the operands before the
 * evaluation.
 *
 * Each such operand is replaced by its value from
 * `valueOutsideDoubleRange()`, when it has one. The quotient is then computed
 * with big decimals and converted to a double.
 *
 * Returns `undefined` when no operand has such a value, when an operand is
 * not a number literal, or when the 0 or the ±∞ of an operand is not known to
 * be its true value (`isTrueZeroOrInfinity()`): the float of `10^{399.5}`
 * overflows, and `10^{400} / 10^{399.5}` is not `10^{400} / ∞ = 0`. The caller
 * then divides as usual.
 */
function divideOutsideDoubleRange(
  ce: ComputeEngine,
  written: ReadonlyArray<Expression> | undefined,
  operands: [Expression, Expression]
): Expression | undefined {
  if (written?.length !== 2 || bignumPreferred(ce)) return undefined;
  if (!isNumber(operands[0]) || !isNumber(operands[1])) return undefined;
  // A parameter or a local can hold a float that underflowed or overflowed: in
  // `(u ↦ u / e^{-790})(v)`, `u` can hold 0 for `e^{-800}`. The value of the
  // operand is then not known. An operand in the double range has its value
  // already.
  if (
    written.some(
      (x, i) =>
        isOutsideDoubleRange(operands[i]) &&
        isTransitivelyPure(x) &&
        readsLocalOutsideDoubleRange(x)
    )
  )
    return undefined;
  const values = operands.map((x, i) =>
    canReadAgain(written, i)
      ? valueOutsideDoubleRange(ce, written[i], x)
      : undefined
  );
  if (values.every((x) => x === undefined)) return undefined;
  for (let i = 0; i < 2; i++) {
    const x = operands[i];
    if (values[i] !== undefined || !(x.isSame(0) || x.isFinite !== true))
      continue;
    // A division by 0 is the usual one, which gives `~oo`.
    if ((i === 1 && x.isSame(0)) || !isTrueZeroOrInfinity(written, i))
      return undefined;
  }
  const q = ce._withTransientPrecision(OUTSIDE_DOUBLE_RANGE_DIGITS, () => {
    const [n, d] = operands.map((x, i) => values[i] ?? bigValue(x)!);
    return n.div(d, ce.precision);
  });
  // An engine can have fewer digits than a double.
  const part = (x: BigDecimal | undefined, float: number) =>
    ce.precision < MACHINE_PRECISION && x?.isFinite()
      ? x.toPrecision(ce.precision).toNumber()
      : float;
  const re = part(q.bignumRe, q.re);
  return ce.number(q.isComplex ? ce.complex(re, part(q.bignumIm, q.im)) : re);
}

/** Whether `expr` reads a parameter or a local that holds 0, an infinity or a
 * subnormal number: it can be the float of a value outside the double range. */
function readsLocalOutsideDoubleRange(expr: Expression): boolean {
  const ce = expr.engine;
  return expr.symbols.some((name) => {
    const def = ce.lookupDefinition(name);
    if (def === undefined || !('value' in def)) return false;
    if (!isActivatedDefinition(def.value)) return false;
    const value = def.value.value;
    return value !== undefined && isOutsideDoubleRange(value);
  });
}

/** Whether the operand `i` of a quotient, whose numeric value is 0 or not
 * finite, is known to have that value: it is not a float that underflowed or
 * overflowed in a computation. A symbol that holds a number is known: the caller
 * excludes a parameter and a local (`readsLocalOutsideDoubleRange()`). A number
 * literal is known only for a numerator above a pure divisor that is not a literal: with an
 * operand that has a side effect, the expression given to a handler holds
 * computed values, such as the `+oo` of `tick()·e^{790}`. */
function isTrueZeroOrInfinity(
  originals: ReadonlyArray<Expression>,
  i: number
): boolean {
  const x = originals[i];
  if (isSymbol(x)) return x.value !== undefined && isNumber(x.value);
  return (
    i === 0 &&
    isNumber(x) &&
    !isNumber(originals[1]) &&
    isTransitivelyPure(originals[1])
  );
}

/** Whether the operand `i` of a quotient can be evaluated again: it is pure,
 * and no operand evaluated after it can change a variable that it reads (see
 * `ReadAgainForms`). */
function canReadAgain(
  originals: ReadonlyArray<Expression>,
  i: number
): boolean {
  const x = originals[i];
  return (
    isTransitivelyPure(x) &&
    (x.isConstant || !hasEffectOperand(originals.slice(i + 1)))
  );
}

/** The value of the number literal `x` as big decimals, at the current
 * precision, or `undefined` when `x` is not a number literal. */
function bigValue(x: Expression): NumericValue | undefined {
  if (!isNumber(x)) return undefined;
  const ce = x.engine;
  const nv = x.numericValue;
  if (typeof nv === 'number') return ce._numericValue(ce.bignum(nv));
  const re = nv.bignumReAt(ce.precision) ?? ce.bignum(nv.re);
  if (!nv.isComplex) return ce._numericValue(re);
  const im = nv.bignumImAt(ce.precision) ?? ce.bignum(nv.im);
  return ce._numericValue({ re, im });
}

/**
 * The value of `original`, when `value` (its numeric value at machine
 * precision) is outside the double range, while the true value is a finite
 * number that is not zero. Otherwise, `undefined`.
 *
 * When `original` evaluates to an exact number, that number is the value.
 * When it evaluates to an expression (`180!·π`, `e^{800}`), the value of that
 * expression is computed with big decimals. This value can be a rounding error
 * where the true value is 0: the big-decimal value of
 * `(1 + √2)^2 - 3 - 2√2` can be `1e-30`. So it is used only when it is outside
 * the double range too, and when a computation with more digits gives the same
 * value: a rounding error times `e^{800}` is also outside the range. A number
 * that is not exact is not computed again: its float is its value.
 *
 * The caller checks that `original` can be evaluated again
 * (`canReadAgain()`).
 */
function valueOutsideDoubleRange(
  ce: ComputeEngine,
  original: Expression,
  value: Expression
): NumericValue | undefined {
  if (!isOutsideDoubleRange(value)) return undefined;
  const exact = isNumber(original) ? original : original.evaluate();
  if (
    isNumber(exact) &&
    (!exact.isExact || exact.isFinite !== true || exact.isSame(0))
  )
    return undefined;
  const valueAt = (digits: number) =>
    ce._withTransientPrecision(digits, () => {
      const big = isNumber(exact) ? exact : exact.N();
      return big.isFinite === true && !big.isSame(0)
        ? bigValue(big)
        : undefined;
    });
  const v = valueAt(OUTSIDE_DOUBLE_RANGE_DIGITS);
  if (v === undefined || isNumber(exact)) return v;
  const size = Math.max(Math.abs(v.re), Math.abs(v.im));
  if (!isOutsideNormalDoubleRange(size)) return undefined;
  const check = valueAt(OUTSIDE_DOUBLE_RANGE_DIGITS + MACHINE_PRECISION);
  if (check === undefined) return undefined;
  const ratio = v.div(check, OUTSIDE_DOUBLE_RANGE_DIGITS);
  return Math.hypot(ratio.re - 1, ratio.im) < 1e-12 ? v : undefined;
}

/**
 * The operands of a quotient where each operand whose numeric value is outside
 * the double range, or has a coefficient outside it, is replaced by its exact
 * value: `∞·x` by `180!·x`. `operands` are the operands after a numeric
 * evaluation, `originals` the operands before it.
 *
 * Returns `undefined` when there is no such operand, when both operands are
 * number literals (`divideOutsideDoubleRange()` divides them), or when the
 * exact value of one of them is not a finite exact number that a double cannot
 * hold, alone or as a coefficient: `180!·x` divided by the `∞` of a divisor
 * such as `e^{800}` would give 0. An operand is evaluated again only when
 * `canReadAgain()` allows it.
 */
function operandsWithExactCoefficient(
  ce: ComputeEngine,
  originals: ReadonlyArray<Expression> | undefined,
  operands: [Expression, Expression]
): [Expression, Expression] | undefined {
  const coefficientOf = (x: Expression) =>
    isFunction(x, 'Multiply') || isFunction(x, 'Divide') ? x.ops[0] : x;
  const outside = operands.map((x) => isOutsideDoubleRange(coefficientOf(x)));
  if (!outside[0] && !outside[1]) return undefined;
  if (operands.every((x) => isNumber(x))) return undefined;
  if (originals?.length !== 2 || bignumPreferred(ce)) return undefined;
  const result: [Expression, Expression] = [...operands];
  for (let i = 0; i < 2; i++) {
    if (!outside[i]) continue;
    if (!canReadAgain(originals, i)) return undefined;
    const exact = originals[i].evaluate();
    const coefficient = coefficientOf(exact);
    // ±∞ is not such a value: it can be the overflow of a float.
    if (coefficient.isFinite !== true || !isExactOutOfDoubleRange(coefficient))
      return undefined;
    result[i] = exact;
  }
  return result;
}

/**
 * The exact values of the operands `ops` of a sum or a product with a kind
 * value and a collection operand, when `evaluated` holds their values under
 * `.N()`. A kind whose values are exact (a residue class) reads the exact
 * value of an operand (`1/3`, not `0.333…`). An operand is evaluated again
 * only when that cannot run a side effect twice (`isTransitivelyPure()`: a
 * symbol whose value is an impure call is not evaluated again); otherwise
 * its value from `evaluated` is kept, and a float does not read as a class.
 * Without a numeric approximation, `evaluated` already holds the exact
 * values. The hooks of the kinds read the same rule through `exact(i)`
 * (`kind-dispatch.ts`).
 */
function exactOperands(
  ops: ReadonlyArray<Expression>,
  evaluated: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined,
  again: ReadAgainForms
): ReadonlyArray<Expression> {
  if (!numericApproximation) return evaluated;
  return ops.map((_, i) => {
    const form = readAgainForm(again, ops, i);
    return form !== undefined && isTransitivelyPure(form)
      ? form.evaluate()
      : evaluated[i];
  });
}

/**
 * True when an evaluation of an operand of `ops` can run a side effect, such
 * as a call of a function that assigns a variable. A symbol is tested with
 * its stored value (`isTransitivelyPure()`); another operand with `isPure`,
 * which does not walk the operand again.
 */
function hasEffectOperand(ops: ReadonlyArray<Expression>): boolean {
  return ops.some((op) =>
    isSymbol(op) ? !isTransitivelyPure(op) : op.isPure !== true
  );
}

/**
 * Under `.N()`, the handlers of a sum and of a product read some operands
 * again after they evaluated every operand: raw, to be numericized by
 * `addNEvaluated()` or `mulNEvaluated()`, or evaluated again for an exact
 * value (`exactValueOutOfDoubleRange()`, `rescueExactCoefficients()`,
 * `exactOperands()`, the `exact()` of a kind hook). When an operand can have
 * a side effect, such a read gives the value that the side effect left, not
 * the value that `evaluate()` reads. With `total = 0` and `bump(t)` that adds
 * `t` to `total` and returns it, `bump(3) + total` is `3` by both routes;
 * when `.N()` read the raw `total` after the call, it was `6` (CE-2068).
 *
 * So, for each operand `ops[i]`, `again[i]` is the form that may be read
 * again: the operand itself when it is constant, or a value read at the
 * turn of the operand (`recordReadOnceForm()`), or `undefined` when nothing
 * may be read again and the numeric value of the operand is used. When
 * `again` itself is `undefined`, the usual case (no operand can have a side
 * effect, or no `.N()`), each operand may be read again as written.
 */
type ReadAgainForms = ReadonlyArray<Expression | undefined> | undefined;

/** The form of the operand `ops[i]` that may be read again, if any (see
 * `ReadAgainForms`). */
function readAgainForm(
  again: ReadAgainForms,
  ops: ReadonlyArray<Expression>,
  i: number
): Expression | undefined {
  return again === undefined ? ops[i] : again[i];
}

/**
 * The forms of the operands `ops` that may be read again (`ReadAgainForms`):
 * `undefined` when no operand can have a side effect, otherwise an array that
 * the handler fills, at the turn of each operand, with
 * `recordReadOnceForm()`.
 */
function readOnceForms(
  ops: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined
): (Expression | undefined)[] | undefined {
  if (!numericApproximation || !hasEffectOperand(ops)) return undefined;
  return ops.map(() => undefined);
}

/**
 * Put in `again[i]` the form of the operand `ops[i]` that may be read
 * again, read right after its numeric value `value`: the operands that come
 * after it cannot change this form. Return `true` when the form is the
 * exact value of the operand: the caller evaluates it and puts it in
 * `again[i]`, synchronously or asynchronously as the operands are.
 *
 * - A constant operand is the form.
 * - A symbol whose value is a number: that number. Reading it costs no
 *   evaluation, and an exact number keeps its exactness in the sum or the
 *   product (`x + 2/3` with `x = 1/3` is `1`).
 * - Another pure operand, when an operand of `ops` is not typed as a number
 *   (`notNumber`, from `hasOperandNotTypedNumber()`: an operand may be a
 *   kind value or a collection): its exact value, for
 *   `exactOperands()` and the `exact()` of a kind hook. Whether they run is
 *   known only when every operand has its value, after the side effect, so
 *   the exact value is read at the turn of the operand: with `x = 1`,
 *   `ResidueClass(1, 7) + x/3 + bump(3)` is then `ResidueClass(2, 7)`, as
 *   under `evaluate()`, not `0.333… + ResidueClass(4, 7)`.
 * - Another pure operand whose numeric value `value` is out of the double
 *   range (0, ±∞, NaN or subnormal, or a product with such a coefficient):
 *   its exact value, for `exactValueOutOfDoubleRange()` and
 *   `rescueExactCoefficients()`.
 * - Otherwise nothing: the numeric value is used, and no exact evaluation
 *   runs for an operand whose value is costly to compute exactly
 *   (`Sum(1/k^2, k, 1, n) + tick()`).
 */
function recordReadOnceForm(
  again: (Expression | undefined)[] | undefined,
  ops: ReadonlyArray<Expression>,
  i: number,
  value: Expression,
  notNumber: boolean
): boolean {
  if (again === undefined) return false;
  const op = ops[i];
  if (op.isConstant) {
    again[i] = op;
    return false;
  }
  if (!isTransitivelyPure(op)) return false;
  if (isSymbol(op)) {
    const stored = op.value;
    if (stored !== undefined && isNumber(stored)) {
      again[i] = stored;
      return false;
    }
  }
  return (
    notNumber ||
    isOutOfDoubleRangeLiteral(value) ||
    hasOutOfRangeCoefficient(value)
  );
}

/** True when an operand of `ops` is not typed as a number: it may be a kind
 * value or a collection (`recordReadOnceForm()`). */
function hasOperandNotTypedNumber(ops: ReadonlyArray<Expression>): boolean {
  return ops.some((x) => !x.type.matches('number'));
}

/** True when `x` is a product or a quotient whose first operand (the
 * coefficient) is out of the double range (`isOutOfDoubleRangeLiteral()`). */
function hasOutOfRangeCoefficient(x: Expression): boolean {
  return (
    isFunction(x) &&
    (x.operator === 'Multiply' || x.operator === 'Divide') &&
    isOutOfDoubleRangeLiteral(x.ops[0])
  );
}

/**
 * The asynchronous evaluation of the operands `ops` of a sum or a product,
 * in order: their `values`, and the forms that may be read again
 * (`ReadAgainForms`). The form of an operand is recorded right after its
 * numeric value, with the registry and the context stack of this
 * evaluation, as a synchronous evaluation after an `await` must
 * (`docs/EFFECTS-MODEL.md`, rule 3 for an asynchronous handler).
 */
async function evaluateOperandsAsync(
  ops: ReadonlyArray<Expression>,
  options: Pick<
    EvaluateHandlerOptions,
    | 'numericApproximation'
    | 'engine'
    | 'signal'
    | 'effects'
    | '_contextStack'
    | '_precisionWindow'
  >
): Promise<{
  values: Expression[];
  again: ReadAgainForms;
}> {
  const {
    numericApproximation,
    engine,
    signal,
    effects,
    _contextStack,
    _precisionWindow,
  } = options;
  const again = readOnceForms(ops, numericApproximation);
  const notNumber = again !== undefined && hasOperandNotTypedNumber(ops);
  const values: Expression[] = [];
  const endRecord = recordPendingValues(engine, values, {
    stack: _contextStack,
  });
  try {
    for (const [i, x] of ops.entries()) {
      const evaluated = await x.evaluateAsync(
        numericApproximation
          ? {
              numericApproximation: true,
              signal,
              _effects: effects,
              _contextStack,
              _precisionWindow,
            }
          : {
              signal,
              _effects: effects,
              _contextStack,
              _precisionWindow,
            }
      );
      const value = numericApproximation
        ? withExactElements(evaluated)
        : evaluated;
      values.push(value);
      if (
        again !== undefined &&
        runWithEvaluationEffects(
          engine,
          effects,
          () => recordReadOnceForm(again, ops, i, value, notNumber),
          _contextStack,
          _precisionWindow
        )
      )
        again[i] = await x.evaluateAsync({
          signal,
          _effects: effects,
          _contextStack,
          _precisionWindow,
        });
    }
  } finally {
    endRecord?.();
  }
  return { values, again };
}

/**
 * The exact value of `original`, when `value` (the numeric value of
 * `original`) is a real literal outside the normal double range (0, ±∞, NaN
 * or subnormal, see `isOutOfDoubleRangeLiteral()`), while the exact value is
 * a finite number that is not zero. Otherwise, `undefined`.
 *
 * At machine precision, a numeric evaluation gives a double, and the double
 * of `10^{-401}` is 0 and the double of `10^{401}` is +∞. An operation with
 * this operand must then use its exact value: `\sqrt{10^{-401}}` is about
 * `3.16e-201`, not 0. Only a pure `original` is evaluated again, and the
 * stored values of its symbols must be pure too (`isTransitivelyPure()`):
 * `r` that holds `Random()` and draws 0 must not draw again. An engine
 * whose numeric values are big decimals does not have this limit.
 *
 * The usual operand costs one comparison.
 */
function exactValueOutOfDoubleRange(
  ce: ComputeEngine,
  original: Expression | undefined,
  value: Expression
): Expression | undefined {
  if (!isOutOfDoubleRangeLiteral(value)) return undefined;
  if (original === undefined || !isTransitivelyPure(original)) return undefined;
  if (bignumPreferred(ce)) return undefined;
  const exact = isNumber(original) ? original : original.evaluate();
  if (
    !isNumber(exact) ||
    !exact.isExact ||
    exact.isFinite !== true ||
    exact.isSame(0)
  )
    return undefined;
  return exact;
}

/**
 * Replace a factor of a numeric product by its exact value when the
 * coefficient of its numeric value is 0, ±∞ or subnormal. `ops` are the
 * factors before the evaluation, `factors` the factors that go to
 * `mulNEvaluated()`, and `raw[i]` is true when `factors[i]` is not evaluated
 * yet.
 *
 * At machine precision, the numeric value of `10^{400}/y` is `∞ · (1/y)`,
 * because the float of its exact coefficient `10^{400}` is ∞. In the product
 * `(10^{400}/y) · 10^{-399}`, the exact coefficient must be folded with the
 * other number factors before it becomes a float: the result is then `10/y`,
 * not `∞ · 0 · (1/y) = NaN`. The replaced factor stays marked as evaluated,
 * so it goes to `mulNEvaluated()` with its exact coefficient, and
 * `mulNEvaluated()` folds this coefficient with the number factors and
 * floats the product: `(10^{400}/y) · 2` is `∞ · (1/y)`. Only a pure factor
 * is evaluated again, and the stored values of its symbols must be pure too
 * (`isTransitivelyPure()`). An engine whose numeric values are big decimals
 * does not have this limit.
 *
 * The usual product costs one scan of the factors.
 */
function rescueExactCoefficients(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  factors: Expression[],
  raw: ReadonlyArray<boolean>,
  again: ReadAgainForms
): void {
  if (!factors.some((x, i) => !raw[i] && hasOutOfRangeCoefficient(x))) return;
  if (bignumPreferred(ce)) return;
  for (let i = 0; i < factors.length; i++) {
    if (raw[i] || !hasOutOfRangeCoefficient(factors[i])) continue;
    const form = readAgainForm(again, ops, i);
    if (form === undefined || !isTransitivelyPure(form)) continue;
    const exact = form.evaluate();
    if (
      isFunction(exact) &&
      (exact.operator === 'Multiply' || exact.operator === 'Divide') &&
      isNumber(exact.ops[0]) &&
      exact.ops[0].isExact
    )
      factors[i] = exact;
  }
}

/** The operands of `expression` before their evaluation, when it is a
 * function expression with `count` operands: the written forms that the hooks
 * of the value kinds read (`kindOperation()`). */
function writtenOperands(
  expression: Expression | undefined,
  count: number
): ReadonlyArray<Expression> | undefined {
  return expression !== undefined &&
    isFunction(expression) &&
    expression.nops === count
    ? expression.ops
    : undefined;
}

/** The operand `i` of `expression` before its evaluation, if any. */
function operandOf(
  expression: Expression | undefined,
  i: number
): Expression | undefined {
  return expression !== undefined && isFunction(expression)
    ? expression.ops[i]
    : undefined;
}

/**
 * The big-decimal value of `x`, when `x` is a real finite number literal.
 * The big-decimal value of an exact value keeps a magnitude that its double
 * cannot hold (`10^{400}`). Otherwise, `undefined`.
 */
function bigRealOf(
  x: Expression | undefined,
  prec: number
): BigDecimal | undefined {
  if (x === undefined || !isNumber(x)) return undefined;
  const nv = x.numericValue;
  if (typeof nv === 'number')
    return Number.isFinite(nv) ? new BigDecimal(nv) : undefined;
  if (nv.isComplex) return undefined;
  const big = nv.bignumReAt(prec) ?? new BigDecimal(nv.re);
  return big.isFinite() ? big : undefined;
}

/**
 * The floored remainder of `a` by `b` computed with the float lanes of
 * `apply2()` (machine or big decimal). In JavaScript, `%` is the truncated
 * remainder, so it is adapted to a floored modulo: the sign of the result
 * follows the divisor, as in the exact paths of the `Mod` handler. The
 * double lane adds the divisor only when it is needed (`floorModDouble`);
 * the big-decimal lane always adds it, which is safe because
 * `BigDecimal.add()` is exact.
 */
function floorModFloat(a: Expression, b: Expression): Expression | undefined {
  return apply2(a, b, floorModDouble, (a, b, prec) =>
    a.mod(b).add(b, prec).mod(b)
  );
}

/**
 * The value of a sum (`operator` is `Add`) or a product (`Multiply`) when
 * one of its evaluated operands `evaluated` holds a kind value (a residue
 * class, a value of a kind that a library user declared). `ops` are the
 * operands before the evaluation.
 *
 * The hooks of the kinds fold (`kindSumOrProduct()`, `kind-dispatch.ts`),
 * and the operands that hold no kind value are summed (multiplied) by the
 * ordinary fold of this handler, as one sub-sum: `x + x + ResidueClass(1,
 * 5)` is `2x + ResidueClass(1, 5)`, and `(√2 + π + ResidueClass(1, 5)).N()`
 * adds the two floats. The operands that hold a kind value are placed
 * beside the sub-sum with no other fold: no like terms are combined with
 * them, no reciprocal cancels against them, and a zero, a float or an
 * infinity does not absorb them.
 *
 * - `ResidueClass(5, 7) + 3` is `ResidueClass(1, 7)`.
 * - `ResidueClass(2, 5) + ∞` and `ResidueClass(2, 4) + ResidueClass(1, 6)`
 *   stay sums.
 * - An operand that is `NaN` decides the result: `NaN + c` is `NaN`.
 *
 * Under `.N()` a hook reads the exact value of an operand through
 * `exact(i)` and returns its own numeric form: the result of a hook is not
 * numericized again here.
 */
function kindEvaluatedOperands(
  operator: 'Add' | 'Multiply',
  ops: ReadonlyArray<Expression | undefined>,
  evaluated: ReadonlyArray<Expression>,
  options: Pick<EvaluateHandlerOptions, 'numericApproximation' | 'engine'>
): Expression {
  const ce = options.engine!;
  const numericApproximation = options.numericApproximation === true;
  if (evaluated.some((x) => isNumber(x) && x.isNaN)) return ce.NaN;
  return kindSumOrProduct(
    ce,
    operator,
    evaluated,
    ops,
    numericApproximation,
    (written, values) =>
      (operator === 'Add'
        ? addEvaluatedOperands(written, values, {
            numericApproximation,
            engine: ce,
          })
        : mulEvaluatedOperands(written, values, {
            numericApproximation,
            engine: ce,
          })) ?? ce.function(operator, values)
  );
}

/**
 * Throw the cancellation of an enclosing `withTimeLimit` span when its time
 * has passed. The evaluation checks the deadline once every 1,024 node
 * evaluations (`_computeValueUnabsorbed()`), but one fold of `Add` or
 * `Multiply` can cost more than that many node evaluations: the canonical
 * form of a sum of large exact terms walks the terms (CE-2134). So each fold
 * reads the clock too. It reads only the time: `checkDeadline()` is called
 * only when the time has passed, and then throws before it counts a step,
 * so the steps of a step budget do not change.
 */
function checkFoldDeadline(ce: ComputeEngine): void {
  const frame = ce._deadlineFrame;
  if (frame !== undefined && frameNow(frame) >= frame.at) checkDeadline(frame);
}

/**
 * The value of `Add(...ops)` from the values `evaluated` of its operands (one
 * value per operand, in order). `Add` is lazy: the handler evaluates the
 * operands itself, synchronously in `evaluate` and with `evaluateAsync` in
 * `evaluateAsync`, and both hand the values to this fold. The operands `ops`
 * as written are read for the absence marks and the exact operands.
 */
function addEvaluatedOperands(
  ops: ReadonlyArray<Expression>,
  evaluated: ReadonlyArray<Expression>,
  {
    numericApproximation,
    engine,
    expression,
    again,
  }: Pick<
    EvaluateHandlerOptions,
    'numericApproximation' | 'engine' | 'expression'
  > & { again?: ReadAgainForms }
): Expression | undefined {
  checkFoldDeadline(engine!);
  evaluated = listedBroadcastOperands(evaluated);
  const rethreaded = threadOperandsThatBecameConditional(
    engine!,
    'Add',
    ops,
    evaluated,
    numericApproximation
  );
  if (rethreaded !== undefined) return rethreaded;
  const nonNumeric = nonNumericOperandError(engine!, evaluated, 'Add');
  if (nonNumeric !== undefined) return nonNumeric;
  // A tuple with a list coordinate is data, not a point: arithmetic
  // over it is an error (see `listCoordinateTupleOperandError`).
  const listTuple = listCoordinateTupleOperandError(engine!, evaluated);
  if (listTuple !== undefined) return listTuple;
  // The driver's missing-value gate saw the operands UNEVALUATED
  // (`Add` is lazy), so an absence produced by the evaluation above —
  // a piecewise with no default arm, `g(3)` — has not been absorbed
  // yet. Apply the same normalization here: the absence becomes the
  // quiet marker of the codomain (`docs/ERROR-MODEL.md` §3), which is
  // `NaN` in a numeric slot and `Missing` in any other. It runs
  // AFTER the non-numeric check, and only when every evaluated operand
  // is valid, because an error or a non-numeric operand outranks an
  // absence: `Error` is the absorbing element of evaluation, and a
  // type error names the offending operand where `NaN` would hide it.
  if (evaluated.every((x) => x.isValid)) {
    // An absent addend beside a POINT makes the point absent: the tuple
    // is atomic, so there is no cell for the absence to land in, and a
    // tuple of absent components is not a value any consumer reads.
    // This arm has to run before `addTuples` below, which would
    // otherwise leave the sum as symbolic residue. It stands aside when
    // a LIST (any non-tuple collection) is also an operand: that sum is
    // a broadcast over the list, and the absent point lands in each
    // cell through the collection kernel instead.
    //
    // A negated or scaled absence is an absent addend too:
    // `(1, 2) - Missing` is canonically `Add(Negate(Missing), (1, 2))`,
    // and the evaluation above made `-Missing` the number `NaN`
    // (a numeric codomain). The operand as it was written still says
    // that the term is absent (`isAbsentArithmeticOperand`), so the
    // difference is `Missing`, as the sum `(1, 2) + Missing` is.
    // Before, the `NaN` term met the point and the difference was
    // an `incompatible-type` error.
    if (
      evaluated.some(
        (x, i) =>
          isAbsentScalarSymbol(x) ||
          (x.isNaN === true && isAbsentArithmeticOperand(ops[i]))
      ) &&
      evaluated.some((x) => isTuple(x)) &&
      !evaluated.some((x) => isCollectionOperand(x))
    )
      return engine!.Missing;
    if (hasAbsentScalarOperand(evaluated))
      return absentScalarMarker(engine!, expression);
  }
  // A sum with a kind value (a residue class) is folded by the hooks of
  // the kinds (`kindSumOrProduct()`): the generic sum below does not know
  // their arithmetic. The operands that hold no kind value are summed by
  // this function, as one sub-sum. A collection operand is first broadcast
  // by the generic sum, and each element sum then comes back here:
  // `ResidueClass(1, 5) + [1, 2]` is `[ResidueClass(2, 5), ResidueClass(3,
  // 5)]`.
  if (evaluated.some(holdsKindValue)) {
    // The broadcast is the exact `add()`, also under `.N()`: the
    // numeric route does not evaluate the elements it builds.
    if (evaluated.some((x) => x.isCollection)) {
      const r = addArray(
        exactOperands(ops, evaluated, numericApproximation, again)
      );
      return numericApproximation ? r.N() : r;
    }
    return kindEvaluatedOperands('Add', again ?? ops, evaluated, {
      numericApproximation,
      engine,
    });
  }
  // Only a pure number literal or a pure symbol goes to
  // `addNEvaluated` raw, to be numericized there. Every other operand
  // goes as its numeric value from the map above, marked as already
  // numeric, so it is not numericized again.
  // - A function operand is evaluated once. When `addN` numericized
  //   the raw operand again, each nested `Add` or `Multiply` evaluated its
  //   operands two or three times, and the cost grew by that factor at
  //   each level (a polynomial in Horner form of degree 12 made about
  //   17 million evaluations).
  // - An IMPURE operand passes its evaluated form, so its side effects
  //   run once: a framed `Random()` consumed two draw indices under
  //   `N()` and one under `evaluate()`, which broke the rule that each
  //   evaluation consumes one draw.
  // - A number literal passes raw: `addNEvaluated` keeps a fraction
  //   exact until the final fold (late rounding, e.g.
  //   `\\frac{2}{3}+\\frac{12345678912345678}{987654321987654321}+\\frac{987654321987654321}{12345678912345678}`).
  // - A symbol passes raw: a SELF-REFERENTIAL frame binding
  //   (`t → t + 1`, Tycho item 46) makes the evaluated form of the
  //   symbol loop, through the re-entry of this handler and through the
  //   type-level `isFinite` → value → `type` cycle. The guard that
  //   substitutes the value only once is on the `.N()` of the raw
  //   symbol.
  // - A symbol whose stored value is impure (`r` holds `Random()`)
  //   passes its evaluated form, as an impure operand does. `isPure`
  //   of a symbol is always true, but the `.N()` of the raw symbol
  //   reads the stored value again, and an impure value is not
  //   remembered between reads, so `r + π` drew two numbers.
  // - When an operand can have a side effect, an operand is read again
  //   only in the form that `again` gives (`ReadAgainForms`).
  if (numericApproximation) {
    const forms = ops.map((_, i) => readAgainForm(again, ops, i));
    const raw = forms.map(
      (op, i) =>
        op !== undefined &&
        op.isPure === true &&
        (isNumber(op) || (isSymbol(op) && isTransitivelyPure(op))) &&
        (isNumber(ops[i]) || isSymbol(ops[i]))
    );
    const terms = forms.map((op, i) => (raw[i] ? op! : evaluated[i]));
    // A pure operand whose float is 0, ±∞ or NaN can have an exact
    // value that is not (`10^{400}` is an integer above the largest
    // double). It is passed as its exact value, so that the exact terms
    // are added before the sum becomes a float: `10^{400} - 10^{400} +
    // 1` is then 1, not `∞ - ∞ + 1 = NaN`.
    for (let i = 0; i < ops.length; i++) {
      if (raw[i]) continue;
      const exact = exactValueOutOfDoubleRange(engine!, forms[i], terms[i]);
      if (exact !== undefined) {
        terms[i] = exact;
        raw[i] = true;
      }
    }
    const r = addNEvaluated(
      terms,
      raw.map((x) => !x)
    );
    // A quantity or a measurement is a value of a kind: the evaluated
    // operands are numeric already, so an operand that became one under
    // `.N()` (Tycho item 101) went to the kind dispatch above.
    return markAbsentPointCells(engine!, expression, r, evaluated);
  }
  const result = addArray(evaluated);
  // D2: an inexact (float) operand has no exactness to preserve, so it
  // numericizes the whole sum even when mixed with an exact symbolic
  // constant that the numeric-literal fold above can't reach (`Pi`,
  // `ExponentialE`, …) — `Add(0.5, Pi)` → 3.64…, matching
  // `Add(0.5, Sqrt(2))` (which already folds via the numeric-literal
  // path since `Sqrt(2)` is itself a number literal). Only when the
  // sum is a closed constant: `0.5 + x` must stay symbolic. The gate
  // is `isConstant` (lexical: every symbol is a constant binding), NOT
  // `unknowns.length === 0`: `unknowns` resolves through the *dynamic*
  // scope chain, so inside a function application a bound parameter
  // counts as known and a symbolic `0.3 + z²` body would fire a
  // full-subtree `N()` walk that cannot make progress — and since
  // nested `Add`/`Power` evaluates re-fire it at every level, the
  // cost compounds exponentially with nesting depth (the 2026-07-19
  // recursive-unwind blowup). `evaluate()` has already substituted
  // every valued symbol, so constants are exactly the symbols `N()`
  // can still numericize.
  // `isExactNumber` (not plain `isExact`) additionally protects a
  // Gaussian-integer term still carried by the inexact lane (e.g. the
  // machine `i` constant); exact complex literals (`1/2 + i`, since
  // D12-A an ExactNumericValue) are already covered by `isExact`.
  if (
    result.operator === 'Add' &&
    result.isConstant &&
    evaluated.some((x) => !isExactNumber(x))
  )
    return result.N();
  return markAbsentPointCells(engine!, expression, result, evaluated);
}

/**
 * The value of a product where one or more evaluated operands are a
 * product with a direct `ContinuationPlaceholder` operand, such as the
 * `2 · 4 · … · 2n` of `3(2 · 4 · … · 2n)`. Such a product is a notation, not
 * an arithmetic value, and it is kept whole: the other operands are
 * multiplied together, and the result is that product times each notational
 * product (`mulAroundNotationalProducts()`). (ROADMAP CE-462.)
 */
function mulAroundFoldBarriers(
  ops: ReadonlyArray<Expression>,
  evaluated: ReadonlyArray<Expression>,
  options: Pick<
    EvaluateHandlerOptions,
    'numericApproximation' | 'engine' | 'expression'
  > & {
    again?: ReadAgainForms;
  }
): Expression {
  const ce = options.engine!;
  const kept = evaluated.map((x) => containsContinuationOperand(x));
  const restOps = ops.filter((_, i) => !kept[i]);
  const restValues = evaluated.filter((_, i) => !kept[i]);
  const restAgain = options.again?.filter((_, i) => !kept[i]);
  return mulAroundNotationalProducts(evaluated, (rest) => {
    if (rest.length === 1) return rest[0];
    // The usual case: the other factors are the evaluated operands that are
    // not notational, and the fold of the handler applies to them.
    if (
      rest.length === restValues.length &&
      rest.every((x, i) => x === restValues[i])
    )
      return (
        mulEvaluatedOperands(restOps, restValues, {
          ...options,
          again: restAgain,
        }) ?? ce._fn('Multiply', rest)
      );
    // An evaluated operand held a notational product in a nested product:
    // the other factors are not all operands of this product.
    return options.numericApproximation
      ? mulNEvaluated(rest)
      : mulFactoredArray(rest);
  });
}

/**
 * The value of `Multiply(...ops)` from the values `evaluated` of its operands (one
 * value per operand, in order). `Multiply` is lazy: the handler evaluates the
 * operands itself, synchronously in `evaluate` and with `evaluateAsync` in
 * `evaluateAsync`, and both hand the values to this fold. The operands `ops`
 * as written are read for the absence marks and the exact operands.
 */
function mulEvaluatedOperands(
  ops: ReadonlyArray<Expression>,
  evaluated: ReadonlyArray<Expression>,
  {
    numericApproximation,
    engine,
    expression,
    again,
  }: Pick<
    EvaluateHandlerOptions,
    'numericApproximation' | 'engine' | 'expression'
  > & {
    again?: ReadAgainForms;
  }
): Expression | undefined {
  checkFoldDeadline(engine!);
  evaluated = listedBroadcastOperands(evaluated);
  const rethreaded = threadOperandsThatBecameConditional(
    engine!,
    'Multiply',
    ops,
    evaluated,
    numericApproximation
  );
  if (rethreaded !== undefined) return rethreaded;
  const nonNumeric = nonNumericOperandError(engine!, evaluated, 'Multiply');
  if (nonNumeric !== undefined) return nonNumeric;
  // A tuple with a list coordinate is data, not a point: arithmetic
  // over it is an error (see `listCoordinateTupleOperandError`).
  const listTuple = listCoordinateTupleOperandError(engine!, evaluated);
  if (listTuple !== undefined) return listTuple;
  // See the matching note in `Add`: `Multiply` is lazy, so the driver's
  // missing-value gate never saw the EVALUATED operands, and the
  // absence normalization to the codomain's quiet marker — `NaN` in a
  // numeric slot, `Missing` in any other — has to run here, after the
  // non-numeric check and only over valid operands.
  if (evaluated.every((x) => x.isValid)) {
    // An absent factor beside a POINT makes the point absent: the tuple
    // is atomic, so there is no cell for the absence to land in, and a
    // tuple of absent components is not a value any consumer reads.
    // This arm has to run before `mulTuples` below, which would
    // otherwise scale each coordinate into its own `Missing`. It
    // stands aside in two cases. When a LIST (any non-tuple collection)
    // is also a factor, the product is a broadcast over the list and
    // the absent point lands in each cell through the collection
    // kernel. When TWO points are factors, there is no product between
    // points, and that error outranks the absence: `mulTuples` reports
    // it, as it did before this arm existed.
    if (
      evaluated.some(isAbsentScalarSymbol) &&
      evaluated.filter((x) => isTuple(x)).length === 1 &&
      !evaluated.some((x) => isCollectionOperand(x))
    )
      return engine!.Missing;
    if (hasAbsentScalarOperand(evaluated))
      return absentScalarMarker(engine!, expression);
  }
  // A product with a kind value: see the matching comment in `Add`. A
  // tuple is not a collection, but a scalar times a tuple scales each
  // component (`ResidueClass(2, 4) · (1, 2)` is `(ResidueClass(2, 4),
  // ResidueClass(0, 4))`), so it takes the same route.
  if (evaluated.some(holdsKindValue)) {
    if (evaluated.some((x) => x.isCollection || isTuple(x))) {
      const r = mulFactoredArray(
        exactOperands(ops, evaluated, numericApproximation, again)
      );
      if (!numericApproximation) return r;
      // A product that waits for the value of a factor (`a * [m, 1]` with
      // `a: any` and `m` a residue class) is still a product. Its numeric
      // evaluation is this one, so only its factors are evaluated.
      return isFunction(r, 'Multiply')
        ? libraryFn(
            engine!,
            'Multiply',
            r.ops.map((x) => x.N())
          )
        : r.N();
    }
    return kindEvaluatedOperands('Multiply', again ?? ops, evaluated, {
      numericApproximation,
      engine,
    });
  }
  // Only a pure number literal or a pure symbol passes raw; every other
  // operand passes its numeric value, so it is evaluated once and its
  // side effects run once — see the matching comment in `Add`. A
  // symbol whose stored value is impure is not a pure symbol here
  // (`isTransitivelyPure()`): its raw `.N()` would read that value a
  // second time, and `2r` would draw two numbers for one `r`. When an
  // operand can have a side effect, an operand is read again only in the
  // form that `again` gives (`ReadAgainForms`).
  // `mulNEvaluated` keeps a product of sums FACTORED exactly as
  // `mulFactored` does below — the two routes must agree on shape,
  // differing only in floats.
  if (numericApproximation) {
    const forms = ops.map((_, i) => readAgainForm(again, ops, i));
    const raw = forms.map(
      (op, i) =>
        op !== undefined &&
        op.isPure === true &&
        exactNumericTuple(evaluated[i]) === undefined &&
        (isNumber(op) || (isSymbol(op) && isTransitivelyPure(op))) &&
        (isNumber(ops[i]) || isSymbol(ops[i]))
    );
    // A list or tuple literal, including a tuple held by a symbol, keeps its
    // exact cells and rounds the others:
    // the tensor kernel folds each exact cell with the scalar factors before
    // it rounds, as the scalar product does, so `3·[1/3, 2/3]` is `[1, 2]`
    // (CE-1653) and `3·[1/3, 0.5]` is `[1, 1.5]` (CE-1711), where rounding
    // each fraction first gave `0.999…9` (`nKeepingExactCells()`).
    // The cells that are not exact are those of `evaluated[i]`: the operand
    // is not evaluated again.
    let keptExactCells = false;
    // A symbol that holds an exact number passes the number, so that it is
    // folded as an exact literal is. `evaluate()` folds the exact value, so
    // both evaluations give the same float: with `t := 1/3`, the machine value
    // of `6.3·t` is `2.1`, and the product with the rounded `t` is
    // `2.0999999999999996`.
    const factors = ops.map((op, i) => {
      if (raw[i]) {
        const form = forms[i]!;
        const held = isSymbol(form) ? form.value : undefined;
        return held !== undefined &&
          isNumber(held) &&
          held.isExact &&
          !isExactOutOfDoubleRange(held)
          ? held
          : form;
      }
      const kept =
        exactNumericTuple(evaluated[i]) ??
        (isFunction(op, 'List')
          ? nKeepingExactCells(op, evaluated[i])
          : undefined);
      if (kept === undefined) return evaluated[i];
      keptExactCells = true;
      return kept;
    });
    // A pure operand whose float is 0 or ±∞ can have an exact value
    // that is not (`10^{-400}` is `1/10^400`, `1 + 10^{400}` is an
    // integer). It is passed as its exact value, so that `mulNEvaluated`
    // can fold it with the other factors before it becomes a float:
    // `10^{-400}·10^{300}` is then `1e-100`, not `0·1e300`.
    for (let i = 0; i < ops.length; i++) {
      if (raw[i]) continue;
      const exact = exactValueOutOfDoubleRange(engine!, forms[i], factors[i]);
      if (exact !== undefined) {
        factors[i] = exact;
        raw[i] = true;
      }
    }
    rescueExactCoefficients(engine!, ops, factors, raw, again);
    let r = mulNEvaluated(
      factors,
      raw.map((x) => !x)
    );
    // A product that no cell product reached (a factor that is a collection
    // with no value) keeps the list whole: its exact cells are then rounded,
    // with the product of the rounded operands.
    if (keptExactCells && holdsExactNonInteger(r))
      r = mulNEvaluated(
        factors.map((f, i) => (raw[i] ? f : evaluated[i])),
        raw.map((x) => !x)
      );
    // See the matching comment in `Add` (Tycho item 101).
    return markAbsentPointCells(engine!, expression, r, evaluated);
  }
  // `mulFactored`, not `mul`: `evaluate()` promises the most EXACT form,
  // and a product of sums is exactly as exact factored as expanded while
  // being smaller — expanding multiplies the term count at every factor,
  // which is what made a `Product` of linear factors superlinear. So
  // `(a + b)(c + d)` reaches the user as written; `Expand` opens it and
  // reproduces the expanded form verbatim (user ruling, 2026-08-20).
  // Internal callers keep `mul()`, whose distribution several
  // normalization paths need to reach a fixpoint — see `mulFactored`.
  // The operands are values: a vector or matrix factor is not evaluated again.
  const result = mulFactoredArray(evaluated, true);
  // D2: see the matching comment in `Add` — an inexact (float) operand
  // numericizes the whole product even when mixed with an exact
  // symbolic constant (`Multiply(0.5, Pi)` → 1.57…). Only when the
  // product is a closed constant (`isConstant`, lexical — NOT the
  // dynamic-scope `unknowns`; see `Add`): `0.5 * x` must stay
  // symbolic, including a bound parameter `x` inside an application.
  if (
    result.operator === 'Multiply' &&
    result.isConstant &&
    evaluated.some((x) => !isExactNumber(x))
  ) {
    if (bignumPreferred(engine!)) return result.N();
    // At machine precision, the factors are multiplied in the order of
    // `.N()`, so that both evaluations give the same float: `result` holds
    // the float coefficient `0.1·√2` of `0.1·√2·π`, and `.N()` multiplies
    // `0.1` by `√2`, then by `π`. When the float of a factor or of the product
    // is out of the range of a double, `result` is used: it can hold a simpler
    // form (`e^{1000}·e^{-1000}`) or a coefficient that is in the range.
    const isNumeric = evaluated.map((x) => !isNumber(x));
    const factors = evaluated.map((x, i) => (isNumeric[i] ? x.N() : x));
    if (
      !factors.some((x, i) =>
        isNumeric[i] ? isOutOfDoubleRangeLiteral(x) : isExactOutOfDoubleRange(x)
      )
    ) {
      const product = mulNEvaluated(factors, isNumeric);
      if (product.isFinite === true && !isOutOfDoubleRangeLiteral(product))
        return product;
    }
    return result.N();
  }
  return markAbsentPointCells(engine!, expression, result, evaluated);
}

registerNumericServices(ARITHMETIC_LIBRARY, {
  Rationalize: [1, 2],
  GCD: [0, Infinity],
  LCM: [0, Infinity],
  Denominator: [1, 1, 'basis'],
  IsPrime: [1, 1],
});
