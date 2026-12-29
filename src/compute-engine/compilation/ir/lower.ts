/**
 * The lowering of the slice compiler: one walk from a canonical expression
 * to the IR, which types each value as it makes it. It is the only place
 * that declines for a reason of scope. Collections are in
 * `lower-lists.ts`, user functions in `lower-functions.ts`.
 *
 * - The head of a call is resolved by its binding first: a user function
 *   (by its definition, `lower-functions.ts`), or the library operator of
 *   its name; any other head declines. Only then is it a construct of the
 *   walk (`If`, `Which`, `Block` with `Declare` and `Assign`, `List`, `At`,
 *   `Length`, `Range`, `Map`, `Filter`, `Reduce`, `Tuple`, `PointList`,
 *   `Comprehension`, `WithRandomSeed`, `Apply` of a function literal, `And`,
 *   `Or`), a reduction (`REDUCTIONS`) or a row of `operators.ts`. A name
 *   bound in the walk's frames is that value, also when it is the name of
 *   a library constant.
 * - A sub-expression whose heads are all rows that are not effectful
 *   (`Mod` may fail, the interpreter does not), constructs
 *   and constants of the slice, with no free name, no name bound in the
 *   frames and no loop is evaluated once by the interpreter, and its value
 *   is a literal (exact rationals and exact constants are exact until then).
 * - A local is renamed at each write (SSA): the walk keeps the value of
 *   each name in a frame, an `Assign` replaces it, and a conditional gives
 *   one result for each name that an arm writes.
 * - A node object that occurs again is the value of its first lowering
 *   when that lowering emitted no effectful instruction, wrote no name
 *   declared outside it, and the names it reads have the same values; so a
 *   tower of shared nodes is linear.
 * - The operands of `And` and `Or` after the first, and the pairs of a
 *   chain after the first, are lowered in an arm: evaluated only when the
 *   values before them do not decide. The `hoist` pass moves a pure one
 *   out of its arm.
 * - A free name with a value in the engine is that value, a literal of the
 *   program (`Program.captures`), when it is a number, or a list or a
 *   tuple of numbers, also in a function body whose occurrence reads the
 *   same binding; any other value is its expression (`expression()`).
 * - A real read where a complex is read is converted there (`widen()`).
 *
 * Nothing persists between two calls of `lower()`: every cache is made per
 * call.
 */

import {
  isFunctionForm,
  parameterNames,
} from '../../boxed-expression/function-form.js';
import {
  constructVariant,
  equalsEmptyVariant,
  variantType,
} from './lower-variants.js';
import { keyName } from '../../scoped-registry.js';
import { isMathematicalLetter } from '../../mathematical-scope.js';
import { typeToString as engineTypeToString } from '../../../common/type/serialize.js';
import { localProof, loweredTypeOf } from './declared-type.js';
import type { Type } from '../../../common/type/types.js';
import { cannotHoldAList, isSubtype } from '../../../common/type/subtype.js';
import { resolveTypeAlias } from '../../../common/type/utils.js';
import { typesOverlap } from '../../../common/type/reduce.js';
import type {
  BoxedValueDefinition,
  Expression,
  Scope,
} from '../../global-types.js';
import type { NumberLiteralInterface } from '../../types-expression.js';
import type { NumericValue } from '../../numeric-value/types.js';
import { BigNumericValue } from '../../numeric-value/big-numeric-value.js';
import { ExactNumericValue } from '../../numeric-value/exact-numeric-value.js';
import { MachineNumericValue } from '../../numeric-value/machine-numeric-value.js';
import {
  exactDoubleValue,
  exactValueDoubleRoundings,
} from '../../numeric-value/exact-integer-value.js';
import {
  realPowerBranchTerms,
  realPowerReconstructionDigits,
} from '../../numerics/real-power.js';
import {
  freeBinding,
  isDictionary,
  isFunction,
  isMutableArray,
  isObject,
  isNumber,
  isCharacter,
  isString,
  isSymbol,
  resolvedValueDefinition,
} from '../../boxed-expression/type-guards.js';
import {
  activationValuesOf,
  callFrameBodyOf,
  chainContains,
  functionValueTemplateOf,
  isActivatedDefinition,
  scopeActivationTemplate,
} from '../../boxed-expression/ambient-chain.js';
import {
  blockLocalWrittenOnce,
  writtenOnce,
} from '../../boxed-expression/effects-inference.js';
import { hasDefinedEffect } from '../../boxed-expression/effects-of.js';
import {
  hasFormulaRequests,
  isFormulaHead,
  pendingFormula,
} from '../../boxed-expression/quotation.js';
import { referenceTypeOf, referencesInForce } from '../references.js';
import { readsActivationHalf } from '../../boxed-expression/binders.js';
import { provisionalLiteral } from '../../boxed-expression/provisional-application.js';
import {
  decidedJuxtaposition,
  isUndecidedJuxtaposition,
} from '../../boxed-expression/undecided-juxtaposition.js';
import { typeTextBindingsKey } from '../../boxed-expression/type-value-bindings.js';
import {
  isLibraryConstant,
  isLibraryLowering,
  isQualifiedName,
  isShadowedSymbol,
  shadowsLibraryName,
} from '../../library-shadowing.js';
import { pipeFunctionCall, pipeStageAsCall } from '../../library/core.js';
import type { TrigPlan } from '../../numerics/oscillatory-quadrature.js';
import { COLOR_MEMBERS } from '../../library/colors.js';
import {
  functionLiteralReturnMarker,
  literalMappedParameters,
} from '../../boxed-expression/function-literal.js';
import {
  Builder,
  elementIndex,
  entryOf,
  sameArrayCells,
  sameFields,
  SEVERAL_SPACES,
  elementType,
  dictionaryLane,
  numericTable,
  isRecord,
  withShape,
  fitsHeldCell,
  isSubLane,
  isSubType,
  looseRecord,
  joinType,
  widensTo,
  lengthValues,
  mapLengths,
  recursiveFunctions,
  regionsOf,
  sameShape,
  scalarType,
  sumArm,
  sumOf,
  indexedSum,
  commonSumField,
  type SumKind,
  typeToString,
  type Assigned,
  type HostCall,
  type Constant,
  type FieldType,
  fieldValueType,
  type IRType,
  type Instr,
  type Lane,
  type Length,
  type Program,
  type RecordSlot,
  type Region,
  type V,
} from './ir.js';
import {
  checkDividends,
  isBoundedType,
  isIntegerType,
  type RealLaneFacts,
} from './dividends.js';
import { ownEffect } from './effects.js';
import { CompiledRecord } from './compiled-record.js';
import { callerScopeOf } from '../interpreter-fallback.js';
import {
  ANGLE_FACTORS,
  CONSTANTS,
  REDUCTIONS,
  regionRow,
  resultType,
  rowOfHead,
  rowOfOp,
  SETTINGS,
  signatureOf,
  type OperatorRow,
} from './operators.js';
import {
  Decline,
  LowerAgain,
  NeedsHostFunctions,
  SettleLength,
  WidenList,
  BIGINT_LANE,
  declaredSum,
  tupleArmTest,
  decline,
  fullyListed,
  handlerAnswer,
  hasOwnLowering,
  hasUnsettledShape,
  settlesNoShape,
  isDeclaredRecordType,
  isDictionaryType,
  isUntyped,
  OUTSIDE_PROFILE,
  typeMismatch,
  listedOf,
  POSSIBLE_NOTHING,
  type Expected,
  type DeclineReason,
  declaredRecord,
  STATIC_TYPE_ERROR,
  text,
  tupleBody,
  TUPLE_RULES,
  UNSETTLED_SHAPE,
  UntypedInputs,
  readsOnlyAllowedNames,
  userBinding,
  variantString,
  type Binding,
  type Capture,
  type Fn,
  type Frame,
  type Lowering,
  type LowerOptions,
  type ResultLengths,
  type Source,
} from './lower-context.js';
import { toBigint } from '../../boxed-expression/numerics.js';
import { gcd as bigGcd } from '../../numerics/numeric-bigint.js';
import { widenLocalType } from '../../boxed-expression/boxed-value-definition.js';
import {
  isHostFunctionDefinition,
  isValueDef,
} from '../../boxed-expression/definition-guards.js';
import { isTransitivelyPure } from '../../boxed-expression/transitive-purity.js';
import { tuplePatternCellRoots } from '../../boxed-expression/tuple-pattern.js';
import {
  listLowering,
  namedUser,
  literalList,
  checkIntegerDomains,
  fromDigits,
  integerList,
  operatorLiteral,
  parameterName,
  type Rows,
} from './lower-lists.js';
import { SCALARIZE_LIMIT } from './passes.js';
import {
  characters,
  checkTextDomains,
  colorToString,
  isTextRow,
  patternReplace,
  stringOf,
  textList,
  textOrder,
  TEXT_LIST_MAKERS,
} from './lower-strings.js';
import {
  COLOR_CONSTRUCTORS,
  COLOR_HEADS,
  colorLowering,
} from './lower-colors.js';
import {
  CONTROL_FLOW_HEADS,
  MAX_FOLD_EXPANDED_NODES,
  OVERRIDABLE_CONTROL_FLOW_HEADS,
} from '../compiler-tables.js';
import { derivativeClosedForm } from '../derivative-closed-form.js';
import { staleImplicitOperand } from '../../boxed-expression/implicit-variable-rule.js';
import {
  distributionFormInDoubles,
  distributionKernel,
  heldDistributionKernel,
} from '../../library/distributions.js';
import {
  hasTypedCompileInput,
  compileInputType,
  isProgramBlock,
  isSymbolicCompileInput,
  withVarsValuesHidden,
} from '../vars-inputs.js';
import { prefersJetDerivative } from '../jet-derivative.js';
import {
  COLOR_INPUT,
  functionLowering,
  listMapsAt,
  parameterType,
  inputType,
  type EffectAssumption,
  isFreeMatrix,
  checkUnionArgument,
  isUnionParam,
  rowsElementLane,
  rowsParameter,
  tupleAxis,
  tupleListLayout,
  tupleOrInputType,
  tupleParts,
  pointsOf,
} from './lower-functions.js';
import {
  COLLECTION,
  enclosureInput,
  enclosureLowering,
  enclosureRefusal,
  isEnclosureCollection,
  isEnclosureNode,
} from './lower-enclosure.js';
import {
  namedTupleLayout,
  objectLowering,
  optionalRecord,
} from './lower-objects.js';
import { assignmentLowering } from './lower-assignments.js';
import { calculusLowering } from './lower-calculus.js';
import {
  CONSTANT_MATRIX_HEADS,
  DECOMPOSITION_HEADS,
  MATRIX_HEADS,
  matrixLowering,
} from './lower-matrices.js';
import { DATA_HEADS, dataLowering } from './lower-data.js';
import { matchLowering } from './lower-match.js';
import { protocolLowering } from './lower-protocols.js';
import {
  fieldRecordInput,
  numericRecordInput,
  recordConstructor,
  recordLowering,
} from './lower-records.js';
import {
  arrayCells,
  arrayIRType,
  arrayLowering,
  arrayType,
  callbackScan,
  holdsArray,
} from './lower-arrays.js';
import { UNTYPED_INPUT_CODE } from '../diagnostics.js';

export { Decline } from './lower-context.js';

/** A positional parameter of a root function literal of no declared type
 *  whose uses give it a type that admits a list: refused as an input of no
 *  type is (`untyped-input`), with its name in `unsupported`. */
const UNTYPED_PARAMETER: DeclineReason = {
  code: UNTYPED_INPUT_CODE,
  kind: 'correctness',
};

/** The heads of the walk's constructs, and those that are loops. */
const CONSTRUCTS = new Set([
  'If',
  'Which',
  // The other connectives, made of `And`, `Or` and `Not` (`connective()`).
  'Xor',
  'Equivalent',
  'Nand',
  'Nor',
  'Implies',
  'Block',
  'Declare',
  'Assign',
  'List',
  'At',
  'Length',
  'Range',
  'Map',
  'Filter',
  'Reduce',
  'Typed',
  'Limits',
  'Loop',
  'Tuple',
  'PointList',
  'Comprehension',
  'ParallelComprehension',
  'Repeat',
  'Iterate',
  // The list operators (`lists.collection()`, and `At` of `First`, ...).
  'First',
  'Second',
  'Third',
  'Last',
  'Count',
  'IsEmpty',
  'Rest',
  'Most',
  'Reverse',
  'Take',
  'Drop',
  'RotateLeft',
  'RotateRight',
  'Mean',
  'Variance',
  'PopulationVariance',
  'StandardDeviation',
  'PopulationStandardDeviation',
  'Median',
  'Mode',
  'Quartiles',
  'InterquartileRange',
  'Skewness',
  'Kurtosis',
  'Covariance',
  'PopulationCovariance',
  'Correlation',
  'Sort',
  'Ordering',
  'Unique',
  'Any',
  'All',
  'Contains',
  'IndexOf',
  'Dot',
  'Norm',
  // The list operators of CE-1531 (`lists.collection()`); not
  // `Element`, a clause of a `Comprehension` too, nor `RandomSample`, a
  // draw: a node that holds one is not closed, and is not evaluated at
  // compile time.
  'Append',
  'DeleteAt',
  'Insert',
  'Slice',
  'Linspace',
  'Chunk',
  'Partition',
  'TakeWhile',
  'DropWhile',
  'FlatMap',
  'Scan',
  'Tabulate',
  'Identity',
  'CountIf',
  'Find',
  'IndexWhere',
  'Position',
  'ArgMax',
  'ArgMin',
  'MaxBy',
  'MinBy',
  'ApplyWhole',
  'StartsWith',
  'EndsWith',
  'ContainsSequence',
  // The matrix operators (`matrices.matrix()`, `decomposition()`).
  ...MATRIX_HEADS,
  ...DATA_HEADS,
  ...DECOMPOSITION_HEADS,
]);
/** The heads of a body of draws over literals that a held value folds
 *  under a number as the seed (`seededConstant()`; CE-1524, option (a)). */
const SEEDED_CONSTANT_HEADS = new Set([
  'Random',
  'RandomChoice',
  'RandomSample',
  'List',
  'Range',
  'Interval',
  'Open',
  'Tuple',
]);
/** The arithmetic of a held value of seeded draws that is folded with them
 *  (`seededDraws()` in `lower()`). */
const SEEDED_ARITHMETIC = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'Divide',
]);
/** `x` is a list, at any depth, of finite real numbers. */
const finiteReals = (x: Expression): boolean =>
  isFunction(x, 'List') &&
  x.ops.every(
    (op) =>
      finiteReals(op) || (isNumber(op) && op.im === 0 && Number.isFinite(op.re))
  );
const LOOPS = new Set([
  'Map',
  'Filter',
  'Reduce',
  'Range',
  'Loop',
  'ParallelLoop',
  'Comprehension',
  'ParallelComprehension',
  'Repeat',
  'Iterate',
  'Scan',
  'Tabulate',
  'FlatMap',
  // A closed one is not evaluated, which would make its elements.
  ...CONSTANT_MATRIX_HEADS,
]);

/** What the memo and `closedValue()` read of a node: the names it reads
 *  and writes (outside it), whether it has a loop, whether every head
 *  is a row that is not effectful, a construct or a constant of the slice, and the number of
 *  its nodes counted on every path (at most `CLOSED_SIZE`, plus one). */
type Facts = {
  names: Set<string>;
  writes: Set<string>;
  indexedWrites?: Set<string>;
  loop: boolean;
  slice: boolean;
  size: number;
  /** A call can read a local absent from the text of the call. */
  localCall?: boolean;
  /** A host's `compile` handler answers for a node of it (`handled()`). */
  answered: boolean;
};

/** The facts of a number literal; no code changes them. */
const NUMBER_FACTS: Facts = Object.freeze({
  names: new Set<string>(),
  writes: new Set<string>(),
  loop: false,
  slice: true,
  size: 1,
  answered: false,
});

/** The largest closed node, counted on every path, that the walk evaluates
 *  with `N()`: the interpreter walks every path of a shared node, so a
 *  closed tower of shared nodes would take a time exponential in its
 *  depth. A larger node is lowered, and its parts are folded. It is also
 *  the largest closed form of a derivative, of a `PDF` or of a `CDF`, and
 *  the largest closed limit (`closedForm()`). The derivative of a curve
 *  made of 29 Bézier pieces has a closed form of about 22,600 nodes, which
 *  compiles in about one second. */
const CLOSED_SIZE = 100_000;

/** The frame names of the flags of a `Loop` (`loop()`): no symbol has a
 *  name that starts with a space. */
const SKIP = ' skip';
const DONE = ' done';

/** The function of the runtime that computes a `PDF` or a `CDF` with a
 *  kernel (`distributionKernel()`), by the head of the distribution: of the
 *  point, then the parameters of the constructor. A `PDF` whose closed form
 *  leaves the doubles where the value does not, and a `CDF` whose closed
 *  form cancels in the lower tail. Not in the `bigint` mode; a `CDF`, on
 *  JavaScript only. */
const DISTRIBUTION_KERNELS: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  PDF: {
    PoissonDistribution: 'poissonmass',
    BinomialDistribution: 'binomialmass',
    NegativeBinomialDistribution: 'nbinomialmass',
    ChiSquareDistribution: 'chisquaredensity',
    GammaDistribution: 'gammadensity',
    BetaDistribution: 'betadensity',
    FRatioDistribution: 'fratiodensity',
  },
  CDF: {
    ChiSquareDistribution: 'chisquarecdf',
    GammaDistribution: 'gammacdf',
  },
};

/** The reason of the decline of a numerical operator whose variable the
 * evaluation chooses again (`staleImplicitOperand()`). */
const STALE_VARIABLE =
  'a numerical operator whose variable depends on a formula assigned after it was boxed';

const NO_CLOSED_FORM = `a derivative with no closed form of at most ${CLOSED_SIZE} nodes in radians at compile time`;

/** The most nodes that one compilation lowers. A shared node, and the nodes
 *  equal to it, are lowered once per region (the memo of `value()`), so
 *  the two arms of an `If` that both read a shared graph lower it once
 *  each, and a chain of such `If`s takes a time and gives a text
 *  exponential in its depth. Over the limit the program declines. */
const NODE_LIMIT = 50_000;

export type { LowerOptions } from './lower-context.js';

/** The IR operation of the read of the `vars` name of index `k` on the
 *  lane `lane`: an effectful operation, spelled as the host's text. */
export const hostVarOp = (k: number, lane: Lane) => `host${k}.${lane}`;

/** `op` is the read of a `vars` name (`hostVarOp()`). */
export const isHostVarOp = (op: string) => /^host\d+\./.test(op);

/** The IR operation of a call of the function of the host of index `k`
 *  (`Program.hosts`): an effectful operation, spelled as a call of
 *  `_SYS.hosts[k]`. */
export const hostCallOp = (k: number) => `call.host${k}`;

/** The comparisons that a length stated by an IR type can decide
 *  (`operation()` of `lowering()`), and their verdicts. */
const ORDER_VERDICT: Record<string, (x: number, y: number) => boolean> = {
  Less: (x, y) => x < y,
  LessEqual: (x, y) => x <= y,
  Greater: (x, y) => x > y,
  GreaterEqual: (x, y) => x >= y,
  Equal: (x, y) => x === y,
  NotEqual: (x, y) => x !== y,
};
const ORDER_TESTS = Object.keys(ORDER_VERDICT);

/** Whether the IR operation `op` is a `hostCallOp()`. */
export const isHostCallOp = (op: string): boolean => /^call\.host\d+$/.test(op);

/** At most this many arguments in a call of a function of the host: the
 *  largest arity of an IR operation. */
const MAX_HOST_ARGUMENTS = 4;

/** A `List` of at least this many real number literals is one `numbers`
 *  instruction, not one constant per element (`numbersLiteral()`;
 *  CE-1946). It is above the lists that the passes write out element by
 *  element (`SCALARIZE_LIMIT`, a sum of up to 100 terms), which read the
 *  elements of a `list`. */
const PACKED_LIST = 128;

/** `e` is a `List` of at least `PACKED_LIST` real number literals. */
const isNumbersList = (e: Expression): boolean =>
  isFunction(e, 'List') &&
  e.nops >= PACKED_LIST &&
  e.ops.every((x) => isNumber(x) && x.im === 0);

/** A definition that the host gave with `ce.declare()` and an `evaluate`
 *  function: not of the library, not a function literal (`userBinding()`),
 *  not a definition with clauses, not the dispatcher of a protocol method,
 *  and not lazy. The interpreter uses the same predicate to list the
 *  arguments of the call (`isHostFunctionDefinition()`). */
function isHostDefinition(e: Fn): boolean {
  return isHostFunctionDefinition(e.operatorDefinition);
}

/** The decline of a call of a function of the host with a list, a tuple
 *  or a record as an argument in a lowering that does not track the
 *  `Listed` of its values (`Lowering.trackListed`): `lowerWide()` lowers
 *  the program again with it on (CE-1652, step 5). No program that
 *  compiled before such arguments were admitted lowers twice. A selection
 *  write also uses this retry to prove materialization of its target. */
class NeedsListed extends Decline {}

/** The string constants of a lowering (`Lowering.known()`): `keep`, the
 *  lowering keeps them, at every place (a parameter, a record field) or at
 *  the places of `only`; `seen`, the constants could decide a test: an
 *  `Equal` or a `NotEqual` of two values that each are a string constant or
 *  could hold one (`Lowering.mayHoldKnown()`), or a `Match` on such a value
 *  that is not a constant. `read`: the places whose constant a decision read
 *  (`Lowering.readKnown()`); `feeds`: the places whose constant came
 *  through each place (the parameter of `figureOf` into the field `kind`). */
type StringConstants = {
  readonly keep: boolean;
  seen: boolean;
  readonly only?: ReadonlySet<string>;
  readonly read: Set<string>;
  readonly feeds: Map<string, Set<string>>;
};

const stringConstants = (
  keep: boolean,
  only?: ReadonlySet<string>
): StringConstants => ({
  keep,
  seen: false,
  ...(only === undefined ? {} : { only }),
  read: new Set(),
  feeds: new Map(),
});

/** The program of `root`. On JavaScript (not the `bigint` mode), a program
 *  that declines where a kept string constant could decide a test (`seen`)
 *  is lowered again with the string constants kept (CE-1652, step 4c;
 *  README, "Records"), and the decline of that lowering is the program's.
 *  Then a third lowering keeps a constant only at the places whose
 *  constant a decision read, so that a function is not lowered once per
 *  value of a string that no test reads; it takes the same decisions, and
 *  when it fails all the same, the second lowering is the program. A
 *  program that compiles without the constants keeps its code. */
export function lower(
  root: Expression,
  rows: readonly OperatorRow[],
  options: LowerOptions
): Program {
  const strings = stringConstants(false);
  try {
    return lowerWide(root, rows, options, strings);
  } catch (error) {
    if (
      !(error instanceof Decline) ||
      !strings.seen ||
      !options.can.fullRuntime
    )
      throw error;
  }
  const all = stringConstants(true);
  const p = lowerWide(root, rows, options, all);
  // The places read, and those whose constant came through them.
  const kept = new Set<string>();
  const visit = (place: string) => {
    if (kept.has(place)) return;
    kept.add(place);
    all.feeds.get(place)?.forEach(visit);
  };
  all.read.forEach(visit);
  // The third lowering only narrows `p`, a valid program.
  try {
    return lowerWide(root, rows, options, stringConstants(true, kept));
  } catch {
    return p;
  }
}

class UnprovedWidth extends Error {}

/** `lowerOnce()`, again with one more local on the real lane at each
 *  `WidenList`, with the `Listed` of the values tracked after a
 *  `NeedsListed`, with the literals given to user functions also given to
 *  the engine after a `NeedsHostFunctions`, and with a call of a function
 *  being lowered taken as `effectful` after another decline of a lowering that took such a call
 *  as `may-fail` (`EffectAssumption`, CE-2255): the first assumption lets a
 *  recursive call be an element of a list (`Comprehension`), and the
 *  second is that of a function whose final effect is `effectful`. Also
 *  again with the length of the list result of one more recursive function
 *  at each `SettleLength` (CE-3054). */
function lowerWide(
  root: Expression,
  rows: readonly OperatorRow[],
  options: LowerOptions,
  strings: StringConstants,
  tryIntegers = options.can.hostProgram
): Program {
  // Each retry widens one more declaration; past `MAX_WIDENED` (a bound on
  // the retries, each a whole lowering) the program declines.
  const MAX_WIDENED = 16;
  const wide = new Set<Expression>();
  // The colour locals held in their space, marked `mixed` (CE-2292); a
  // declaration in `wide` too is held in OKLCh.
  const marked = new Set<Expression>();
  // The lengths found by `SettleLength`. `define()` checks each one again
  // against the body, so a length is never wrong: it can only decline.
  const MAX_SETTLED = 16;
  const lengths = new Map<object, Map<string, number>>();
  let settled = 0;
  let track = false;
  let hostFunctions = false;
  let trialWidths = true;
  const ownership = { enabled: true, used: false };
  const assumption: EffectAssumption = {
    optimistic: true,
    assumed: false,
    refuted: false,
  };
  // The decline of the first assumption, unless the final effect refuted
  // it: the cause that the program reports when the second declines too.
  let first: Decline | undefined;
  for (;;) {
    try {
      assumption.assumed = false;
      return lowerOnce(
        root,
        rows,
        options,
        wide,
        marked,
        strings,
        tryIntegers,
        track,
        assumption,
        lengths,
        hostFunctions,
        trialWidths,
        ownership
      );
    } catch (error) {
      if (error instanceof UnprovedWidth && trialWidths) {
        trialWidths = false;
        continue;
      }
      if (error instanceof NeedsListed && !track) {
        track = true;
        continue;
      }
      if (error instanceof NeedsHostFunctions && !hostFunctions) {
        hostFunctions = true;
        continue;
      }
      if (error instanceof SettleLength && settled < MAX_SETTLED) {
        settled += 1;
        const lanes = lengths.get(error.key) ?? new Map<string, number>();
        lengths.set(error.key, lanes.set(error.lane, error.length));
        continue;
      }
      if (
        error instanceof Decline &&
        !(error instanceof WidenList) &&
        assumption.assumed
      ) {
        if (!assumption.refuted) first = error;
        assumption.optimistic = false;
        // The second lowering widens only the declarations that it needs.
        wide.clear();
        marked.clear();
        continue;
      }
      // A private store orders the call that contains it. A lazy reader
      // can require the original, purely functional update instead.
      if (
        ownership.enabled &&
        ownership.used &&
        error instanceof Decline &&
        !(error instanceof WidenList)
      ) {
        ownership.enabled = false;
        first = undefined;
        continue;
      }
      if (error instanceof Decline && !(error instanceof WidenList) && first)
        throw first;
      if (!(error instanceof WidenList)) throw error;
      if (
        wide.has(error.declaration) ||
        (error.marked && marked.has(error.declaration)) ||
        wide.size + marked.size >= MAX_WIDENED
      ) {
        // Scalar trials share the retry budget with lists and records.
        // A program with many real accumulators could already compile
        // before those trials. Give it the original budget without them.
        if (tryIntegers) return lowerWide(root, rows, options, strings, false);
        throw (
          first ??
          new Decline(
            error.node,
            error.cause,
            error.head,
            error.reason,
            error.expr
          )
        );
      }
      (error.marked ? marked : wide).add(error.declaration);
    }
  }
}

/**
 * `[p, q]` when `e` is a call of the library's `Rational` of two exact integer
 * literals, `q` not 0, in an expression boxed without the canonical form
 * (`form: 'structural'`), else `undefined` (CE-1499). The canonical form makes
 * such a call the exact number `p/q`, and the lowering reads it as that number
 * (`literalNumber()`). A call of a user's `Rational`, of one with a host
 * `compile` handler, or of an operand that is not exact (`1.0`, which the
 * canonical form divides as a float) is not one. No node is rebuilt: a
 * rebuilt ancestor would be bound again in the current scope.
 */
function exactRational(e: Expression): [bigint, bigint] | undefined {
  if (
    e.isCanonical ||
    !isFunction(e, 'Rational') ||
    e.nops !== 2 ||
    !isLibraryLowering(e as never, 'Rational') ||
    hasOwnLowering(e.operator, e.operatorDefinition)
  )
    return undefined;
  const [p, q] = e.ops.map((op) =>
    isNumber(op) && op.isExact && op.isInteger === true ? toBigint(op) : null
  );
  return p !== null && q !== null && q !== 0n ? [p, q] : undefined;
}

/** `x` when it is a number literal; the exact number `p/q` when it is a
 *  structural `Rational(p, q)` (`exactRational()`); else `undefined`. */
function literalNumber(
  x: Expression
): (Expression & NumberLiteralInterface) | undefined {
  if (isNumber(x)) return x;
  const pq = exactRational(x);
  if (pq === undefined) return undefined;
  const n = x.engine.number(pq);
  return isNumber(n) ? n : undefined;
}

/** Whether the `DefineFunction` `s` has no attribute that changes a call of
 *  its function (`hold`, `bind`, `commutative`, …): it has no attributes, or
 *  only the description that a documentation comment gives. */
function isPlainDefinition(s: Expression): boolean {
  if (!isFunction(s, 'DefineFunction')) return false;
  if (s.nops === 2) return true;
  const attributes = s.ops[2];
  return (
    s.nops === 3 &&
    isDictionary(attributes) &&
    attributes.keys.every((key) => key === 'description')
  );
}

/** `lower()` with the list locals of the declarations `wide` on the real
 *  lane, the colour locals of `marked` marked `mixed` in their space, the
 *  string constants of `strings`, and the lengths `lengths` of the results
 *  of recursive functions. */
function lowerOnce(
  root: Expression,
  rows: readonly OperatorRow[],
  options: LowerOptions,
  wide: ReadonlySet<Expression>,
  marked: ReadonlySet<Expression>,
  strings: StringConstants,
  tryIntegers: boolean,
  trackListed = false,
  assumption?: EffectAssumption,
  lengths?: ResultLengths,
  hostFunctions = false,
  trialWidths = true,
  ownership = { enabled: true, used: false }
): Program {
  const ce = root.engine;
  const { can } = options;
  const callee = (name: string) => fns.effect(name);
  const effect = (i: Instr) => ownEffect(rows, i, callee);
  const inputBounds = new Map<V, readonly [number, number]>();
  const b = new Builder(
    (op) => rowOfOp(rows, op)?.row.effect === 'pure',
    effect,
    // A checked private read must stay ordered with stores. Like a host
    // variable read it changes no state in a lazy list element.
    (i) => i.k === 'op' && (isHostVarOp(i.op) || i.op.startsWith('getat.cell'))
  );
  const frames: Frame[] = [{ names: new Map(), loop: false }];
  // The local scopes of the engine around the node being lowered
  // (`Lowering.scopes`).
  const scopes: Scope[] = [];
  type SavedValue = {
    v: V;
    region: Region;
    reads: [string, V | undefined][];
  };
  // The memo of `value()`, keyed by the structural id of a node (`idOf()`),
  // so that equal sub-expressions that the source writes as separate nodes
  // are lowered once.
  // An entry keeps the decisions of `typeTests` of its node and of the
  // operands of its `And`, `Or` and `Not` (`testNodes()`): a structurally
  // equal test lowered from the memo is decided as the first one was.
  const memo = new Map<
    number,
    SavedValue & {
      expected?: Expected;
      tests?: (boolean | undefined)[];
      sums?: (ReturnType<Lowering['sumTests']['get']> | undefined)[];
    }
  >();
  // The id of a node, and of a definition: equal ids for two nodes of the
  // same operator, definition and operands, of the same kind and value of a
  // number, of the same string, of the same name and definition (and type,
  // for a name with no definition); a new id for every other node.
  const ids = new WeakMap<object, number>();
  const interned = new Map<string, number>();
  let lastId = 0;
  const objectId = (x: object): number => {
    let k = ids.get(x);
    if (k === undefined) ids.set(x, (k = ++lastId));
    return k;
  };
  const definitionKey = (e: Expression): string => {
    const free = freeBinding(e) as { value?: object; operator?: object };
    const d =
      e.valueDefinition ??
      e.operatorDefinition ??
      free?.value ??
      free?.operator;
    return d === undefined ? `t${e.type.toString()}` : `d${objectId(d)}`;
  };
  // The numbers of each list of number literals held whole, one array for
  // each content: two lists of the same numbers (by `Object.is`) share it,
  // and `cse` makes them one value, as it does two lists of the same
  // constants. An array is found by a hash of the bits of its numbers.
  const numberArrays = new Map<number, (readonly number[])[]>();
  const nodeNumbers = new WeakMap<Expression, readonly number[]>();
  const numbersOf = (e: Fn): readonly number[] => {
    const known = nodeNumbers.get(e);
    if (known !== undefined) return known;
    const values = e.ops.map((x) => x.re);
    const bits = new Uint32Array(new Float64Array(values).buffer);
    let h = values.length;
    for (let i = 0; i < bits.length; i++)
      h = Math.imul(h ^ bits[i], 0x01000193);
    let bucket = numberArrays.get(h);
    if (bucket === undefined) numberArrays.set(h, (bucket = []));
    let shared = bucket.find(
      (xs) =>
        xs.length === values.length &&
        xs.every((x, i) => Object.is(x, values[i]))
    );
    if (shared === undefined) {
      shared = values;
      bucket.push(shared);
    }
    nodeNumbers.set(e, shared);
    return shared;
  };
  const idOf = (e: Expression): number => {
    let k = ids.get(e);
    if (k !== undefined) return k;
    // A list of number literals held whole (`numbersLiteral()`) is keyed
    // by its node, not by the key of each number, which would cost as much
    // as the list of constants that it replaces (CE-1946). Not by its
    // doubles either: a closed node above it is evaluated from its exact
    // numbers, and two numbers of one double differ there. Two lists of
    // the same doubles are one value after `cse` (`numbersOf()`).
    const key = isFunction(e)
      ? can.numbers === 'double' && isNumbersList(e)
        ? undefined
        : `${created.has(e) ? 'c' : 'f'}${e.operator}\u001f${definitionKey(e)}\u001f${e.ops.map(idOf).join()}`
      : isSymbol(e)
        ? `s${e.symbol}\u001f${definitionKey(e)}`
        : isNumber(e)
          ? numberKey(e.numericValue)
          : isString(e)
            ? // The text of a type value with the records of its names.
              `${typeTextBindingsKey(e)}"${e.string}`
            : undefined;
    k = key === undefined ? ++lastId : interned.get(key);
    if (k === undefined) interned.set(key!, (k = ++lastId));
    ids.set(e, k);
    return k;
  };
  // Emptied once the variables of the engine that the root function
  // literal assigns are known (`assignedNames()`): the facts of a call of a
  // user function count those that it reads and writes (CE-1776).
  let known = new WeakMap<Expression, Facts>();
  // For each user function that the root function literal calls, the
  // variables of the engine of `assigns` that it reads or writes, itself or
  // through its calls (`Lowering.stateOf()`; set by `assignedNames()`).
  // `host`: a function of the host that it calls, itself or through its
  // calls, which reads and writes each variable (`hostCall()`).
  const stateUses = new Map<
    object,
    { uses: readonly Assigned[]; writes: readonly string[]; host?: string }
  >();
  const noState: { uses: []; writes: []; host?: string } = {
    uses: [],
    writes: [],
  };
  // The user functions whose bodies `assignedNames()` scanned, called or
  // named (`Map(f, L)`, whose call `f(_p1)` the lowering makes): a
  // variable of `assigns` that another function reads declines
  // (`free()`): the facts of the node that holds the call do not count
  // the read.
  const scanned = new WeakSet<object>();
  const stateOf = (key: object) => stateUses.get(key) ?? noState;
  // The call of the implementation that a call of a protocol method
  // selects (`protocols.dispatch()`), and the key of that implementation:
  // the user function that the call lowers (`calleeKey()`, CE-1917).
  const dispatchedKeys = new WeakMap<Expression, object>();
  /** The key of the user function that the call `e` lowers: its binding
   *  (`userBinding()`), or the implementation of a protocol method that
   *  it calls. */
  const calleeKey = (e: Fn): object | undefined =>
    userBinding(e)?.key ?? dispatchedKeys.get(e);
  // The bindings that each `Loop` around the node being lowered carries,
  // and the user function whose body has the loop (`loop()`): a write of
  // a variable of the engine by a call in the loop rebinds a carried
  // binding, or declines (`stateWrite()`, CE-1776).
  const loopCarries: { fn: string | undefined; bindings: Binding[] }[] = [];
  // The answers of the host's `compile` handlers, per node of this lowering
  // (`handlerAnswer()`; not of a control-flow head other than `Which`, whose
  // handler is ignored), and the nodes that an answer created (not a
  // node under the operands of a node that a handler was asked about): the
  // library lowers those, with no handler, and the memo of `value()` keys
  // them apart (`idOf()`).
  const answers = new WeakMap<Expression, Expression | string | undefined>();
  const created = new WeakSet<Expression>();
  const authored = new WeakSet<Expression>();
  const author = (x: Expression) => {
    if (!isFunction(x) || authored.has(x)) return;
    authored.add(x);
    x.ops.forEach(author);
  };
  // The size of a node as a tree, up to `MAX_FOLD_EXPANDED_NODES` plus one.
  // A handler can serialize its operands, and a value that shares its nodes
  // has a text of exponential length: no handler is asked about a node
  // above the limit or about a node under one (`unasked`), a value too
  // large to write out.
  const sizes = new WeakMap<Expression, number>();
  const size = (x: Expression): number => {
    if (!isFunction(x)) return 1;
    let n = sizes.get(x);
    if (n !== undefined) return n;
    n = 1;
    for (const op of x.ops)
      n = Math.min(n + size(op), MAX_FOLD_EXPANDED_NODES + 1);
    sizes.set(x, n);
    return n;
  };
  const unasked = new WeakSet<Expression>();
  const refuse = (x: Expression) => {
    if (!isFunction(x) || unasked.has(x)) return;
    unasked.add(x);
    x.ops.forEach(refuse);
  };
  const oversized = (e: Fn): boolean => {
    if (!unasked.has(e) && size(e) > MAX_FOLD_EXPANDED_NODES) refuse(e);
    return unasked.has(e);
  };
  const handled = (e: Fn): Expression | string | undefined => {
    if (
      created.has(e) ||
      (CONTROL_FLOW_HEADS.has(e.operator) &&
        !OVERRIDABLE_CONTROL_FLOW_HEADS.has(e.operator)) ||
      !hasOwnLowering(e.operator, e.operatorDefinition)
    )
      return undefined;
    if (answers.has(e)) return answers.get(e);
    e.ops.forEach(author);
    let r = oversized(e)
      ? `the compile handler of \`${e.operator}\` is not asked about a node of a value of more than ${MAX_FOLD_EXPANDED_NODES} nodes as a tree`
      : handlerAnswer(e, cx.handlerTypes, can.handlerTarget, (x) =>
          fns.answeredCallType(x)
        );
    const mark = (x: Expression) => {
      if (x === e)
        r = `the compile handler of \`${e.operator}\` returns an expression that holds its own node`;
      if (!isFunction(x) || x === e || authored.has(x) || created.has(x))
        return;
      created.add(x);
      x.ops.forEach(mark);
    };
    if (typeof r === 'object') mark(r);
    answers.set(e, r);
    return r;
  };
  const inputLengths = new Set<V>();
  /** The number of rows of each input of the entry of a matrix type
   *  (`input()`): at least 1, as the type states (the engine refuses a
   *  list of no row as the value of such a variable). */
  const matrixCounts = new Set<V>();
  /** The values of the lane `rows` that are of a matrix type, which have a
   *  row too: a parameter of a user function, an input that a user function
   *  reads, a variable of the engine that a root literal assigns
   *  (`Lowering.matrixValues`). */
  const matrixValues = new Set<V>();
  // The calls of the program that have each call, each symbol or each
  // dictionary as an operand, with the position of the operand, and the
  // dictionaries that have it as a value, with the position of the value
  // (`{p -> (t, 1)}`: the `Tuple` is a node of the program). One boxed
  // expression in two places (`If(IsMissing(r), K, r)`) has one entry for
  // each place. Each node is visited once.
  const readers = new Map<Expression, [reader: Expression, position: number][]>(
    [[root, []]]
  );
  const reach = (e: Expression): void => {
    // Closed forms are computed during lowering. Preparing a formula there
    // would run escapes at compile time, possibly in a different scope.
    // Check nested formulas before an enclosing closed form can evaluate one.
    if (
      isFormulaHead(e.operator) &&
      isFunction(e) &&
      e.nops > 0 &&
      isLibraryLowering(e as never, e.operator)
    ) {
      if (
        pendingFormula(e) ||
        (!e.isCanonical && hasFormulaRequests(e.operator, e.ops))
      )
        decline(e, 'a symbolic formula with a construction request');
      // The symbolic operator itself can be pure while its quoted body
      // contains a draw. A numeric kernel would execute the quoted call.
      const body = isFunction(e.op1, 'Function') ? e.op1.op1 : e.op1;
      if (body && hasDefinedEffect(body)) {
        if (e.operator === 'D') decline(e, NO_CLOSED_FORM);
        if (e.operator === 'Integrate')
          decline(e, 'an integrand with an effect');
        decline(e, 'a symbolic formula with an effect');
      }
    }
    const parts = isFunction(e) ? e.ops : isDictionary(e) ? e.values : [];
    parts.forEach((op, i) => {
      if (!isFunction(op) && !isSymbol(op) && !isDictionary(op)) return;
      const known = readers.get(op);
      if (known !== undefined) return void known.push([e, i]);
      readers.set(op, [[e, i]]);
      reach(op);
    });
  };
  reach(root);
  // Whether a list of NaN can stand for the absent list that is the value
  // of the node `e` of the program (`conditional()`): no discharge,
  // `Length` or `Rest` reads that value, which they must see as absent.
  // This holds when each place of `e` in the program is one of these:
  // - the result of the program: the root (the body of a function
  //   literal), an arm of such an `If` or `Which`, the last expression of
  //   such a `Block`;
  // - the list that a `First`, a `Last`, or an `At` whose indexes are
  //   numbers, of the library reads: an element of the list of NaN is NaN
  //   (a point of NaN), the absent value of an element of an absent list;
  // - the list that an `At` with another index (a list, a `Range`) reads,
  //   when the value of that `At`, a list of NaN, is itself in such a
  //   place;
  // - an operand of `Max`, of `Min`, or of a `Sum` or a `Product` with no
  //   index, of the library: the value is one number, NaN where the
  //   interpreter gives `Missing`;
  // - an operand of an operator row of the library (arithmetic, a function
  //   of numbers, a comparison) or the body of a `Sum` or a `Product` with
  //   an index, when the value of that call is itself in such a place: the
  //   call of a list of NaN gives a list too, which the interpreter gives
  //   as `Missing`;
  // - an arm of an `If` or a `Which`, the last expression of a `Block`, or
  //   the value of a `Typed` (a body of a declared result), whose own value
  //   is in such a place;
  // - the body of a user function being lowered, when each call that its IR
  //   function serves is itself in such a place (`bodies`, `call()` of
  //   `lower-functions.ts`); the places in the body are known once a call
  //   of the function is lowered (`reachBody()`);
  // - the value of a name that the program reads (`expression()`), when
  //   each occurrence of that name in the program is itself in such a
  //   place, and no value of another name and no body of a user function
  //   that the program reaches has the name (`heldAsAbsent()`); the places
  //   in the value are known once the value is lowered;
  // - a closed form that is lowered in place of a node (`closedForm()`),
  //   when that node is itself in such a place (`replaced`);
  // - the body of a function literal (written, or the closed form of a
  //   `Derivative`), when each place of the literal is the function of an
  //   `Apply` that is lowered as its body and never mapped over a list
  //   argument (`applies`), and whose own value is in such a place
  //   (`appliedWhole()`).
  // Any other place (a binding, an argument of a function, an element of a
  // list or of a tuple, a value of a dictionary, another list operator) can
  // give the value to a reader that tells an absent list from a list of
  // NaN. Another node that is not in the program (an expression of a
  // compile handler) has no known reader.
  const bodies = new Map<Expression, { nan: () => boolean; read: boolean }>();
  // For each closed form, the nodes in whose place it is lowered.
  const replaced = new Map<Expression, Expression[]>();
  // For each lowered `Apply` node of a function literal, whether its value
  // is the body of the literal: `false` once a lowering maps it over a list
  // argument (one node of a user function body is lowered once for each
  // lane of its parameters).
  const applies = new Map<Expression, boolean>();
  // Unlike the per-expression mark, this proof holds for one lowering.
  const mappedLists = new Set<V>();
  const appliedWhole = (f: Expression): boolean => {
    const at = readers.get(f) ?? [];
    const stand = replaced.get(f) ?? [];
    return (
      at.length + stand.length > 0 &&
      at.every(
        ([r, i]) => i === 0 && applies.get(r) === true && nanForAbsent(r)
      ) &&
      stand.every(appliedWhole)
    );
  };
  const markApply = (e: Expression, whole: boolean) => {
    const known = applies.get(e);
    if (known === false || known === whole) return;
    applies.set(e, whole);
    unreadAsAbsent.clear();
    if (!whole)
      for (const x of nanAccepted) if (!nanForAbsent(x)) declineNanList(x);
  };
  // For each held value that `expression()` lowers, the names that hold it,
  // and whether one of them is read other than by a node of the program
  // (in the value of another name, in an expression of a compile handler).
  const holders = new Map<Expression, { names: Set<string>; other: boolean }>();
  // The names that a value or a body that the program reaches has
  // (`calledNames()`), found once.
  let namesReached: Set<string> | undefined;
  const heldAsAbsent = (h: { names: Set<string>; other: boolean }) => {
    if (h.other) return false;
    namesReached ??= calledNames(root);
    const elsewhere = namesReached;
    return [...h.names].every(
      (n) =>
        !elsewhere.has(n) &&
        [...readers.keys()].every((x) => !isSymbol(x, n) || nanForAbsent(x))
    );
  };
  // The nodes whose value is a list (or, for a `Which`, a tuple) of NaN for
  // an absent value (`conditional()`), checked again when a held value adds
  // places (`expression()`).
  const nanAccepted = new Set<Expression>();
  const declineNanList = (node: Expression): never => {
    const what =
      node.operator === 'Which'
        ? 'a `Which` of one clause and no `True` clause, of a list or tuple arm,'
        : 'an `If` with no else of a list arm';
    return decline(
      node,
      `${what} whose value is read by other than \`At\`, \`First\`, \`Last\`, a point coordinate, an arithmetic operator or a reduction`
    );
  };
  const reached = new Set<Expression>();
  // A body adds places to the nodes that it shares with the program.
  const reachBody = (body: Expression) => {
    if (reached.has(body)) return;
    reached.add(body);
    reach(body);
    unreadAsAbsent.clear();
  };
  // A value found while a body is lowered can depend on `bodies`, and is
  // not kept; one found with no body lowered is the same or `false` there.
  const unreadAsAbsent = new Map<Expression, boolean>();
  const nanForAbsent = (e: Expression): boolean => {
    const body = bodies.get(e);
    if (body !== undefined) {
      body.read = true;
      if (!body.nan()) return false;
    }
    let known = body === undefined ? unreadAsAbsent.get(e) : undefined;
    if (known !== undefined) return known;
    const h = holders.get(e);
    const stand = replaced.get(e);
    const places = readers.get(e) ?? (body || h || stand ? [] : undefined);
    known =
      places?.every(([reader, i]) => {
        if (!isFunction(reader)) return false;
        if (reader === root && reader.operator === 'Function') return i === 0;
        if (!isLibrary(reader)) return false;
        switch (reader.operator) {
          case 'If':
            return i > 0 && nanForAbsent(reader);
          case 'Which':
            return i % 2 === 1 && nanForAbsent(reader);
          case 'Block':
            return i === reader.nops - 1 && nanForAbsent(reader);
          // A coordinate of a list of points is itself a list. Check
          // its readers too, so Length cannot observe the absent list.
          case 'PointX':
          case 'PointY':
          case 'PointZ':
          case 'Typed':
            return i === 0 && nanForAbsent(reader);
          case 'Function':
            return i === 0 && appliedWhole(reader);
          case 'At':
            // An index that is not proved a number can be a list or a
            // `Range`: the `At` then gives a list of NaN.
            return (
              i === 0 &&
              (reader.ops
                .slice(1)
                .every((k) => isSubtype(k.type.type, 'number')) ||
                nanForAbsent(reader))
            );
          case 'First':
          case 'Last':
            return i === 0;
        }
        const reduction = REDUCTIONS.get(reader.operator);
        if (reduction !== undefined && !(reduction.indexed && reader.nops > 1))
          return true;
        return (
          (reduction !== undefined ? i === 0 : rowNode(reader) !== undefined) &&
          nanForAbsent(reader)
        );
      }) ?? false;
    if (h !== undefined && !heldAsAbsent(h)) known = false;
    if (known && stand !== undefined && !stand.every(nanForAbsent))
      known = false;
    if (bodies.size === 0) unreadAsAbsent.set(e, known);
    return known;
  };
  // The names read as inputs of the compilation (of the entry, lifted into
  // a body, `vars`), in the order the lowering reads them, and those that an
  // occurrence or a declaration types (`program()`).
  const seen = new Set<string>();
  const typed = new Set<string>();
  // The type of each of these names for the report (`Program.inputs`), in
  // the order the entry first reads them (a name read in a function body at
  // the call, `free()`): the type of the first binding `def` read at the
  // entry that declares it (a body reads its own binding, which the entry
  // does not give), else the type that the lowering gives the input
  // (`given()`).
  const inputs = new Map<string, { type: Type; declared: boolean }>();
  const note = (name: string, t: Type, def?: BoxedValueDefinition) => {
    seen.add(name);
    // A name that `inputs` gives the type `unknown` or `any`: its
    // occurrence has the type its uses require, which is not the host's.
    const given = compileInputType(name);
    if (!isUntyped(t) && (given === undefined || !isUntyped(given)))
      typed.add(name);
    if (inputs.get(name)?.declared === true || cx.inFunction !== undefined)
      return;
    if (def !== undefined && !def.inferredType)
      inputs.set(name, { type: def.type.type, declared: true });
  };
  const given = (name: string, t: Type) => {
    if (inputs.get(name)?.declared !== true && cx.inFunction === undefined)
      inputs.set(name, { type: t, declared: false });
  };
  // The final expression of the program, possibly inside a block.
  let rootResult: Expression | undefined = root;
  while (isFunction(rootResult, 'Block')) rootResult = rootResult.ops.at(-1);
  let rootTuple = rootResult;
  if (
    !isFunction(rootTuple) ||
    !['Tuple', ...DECOMPOSITION_HEADS].includes(rootTuple.operator)
  )
    rootTuple = undefined;
  let rootParts: V[] | undefined;
  const tuples = new Map<V, number>();
  /** The elements of each list or tuple whose elements are known when the
   *  code is emitted (CE-1925): a `List` or a `Tuple` literal, a
   *  `ListJoin` of such lists (`knownJoin()`), and the value of a local
   *  that holds such a list (`Binding.known`). `DictionaryFrom` reads a
   *  list of pairs from it (`dictionaryFrom()`). */
  const knownLists = new Map<V, readonly V[]>();
  /** The numbers of each list of number literals held whole
   *  (`numbersLiteral()`). */
  const packedLists = new Map<V, readonly number[]>();
  // A conditional can feed a later list test only if both branches
  // produce plain arrays. Numeric shape alone cannot exclude host values.
  const plainChoices = new Set<V>();
  const tupleLiterals = new Set<V>();
  const plainList = (v: V): boolean => {
    if (tuples.has(v)) return false;
    if (plainChoices.has(v)) return true;
    const p = b.producers.get(v);
    return p?.k === 'region'
      ? p.op === 'build' ||
          p.op === 'filter' ||
          p.op === 'filter.prefix' ||
          (type(v).lane === 'string' && TEXT_LIST_MAKERS.includes(p.op))
      : p?.k === 'list' && knownElements.has(v);
  };
  const knownElements = {
    has: (v: V): boolean => knownLists.has(v) || packedLists.has(v),
    /** The elements of a list of number literals held whole are its
     *  constants, made where they are read: no element value outlives the
     *  region of the read. */
    get: (v: V): readonly V[] | undefined =>
      knownLists.get(v) ??
      packedLists
        .get(v)
        ?.map((x) =>
          b.constant(x, Number.isSafeInteger(x) ? 'integer' : 'real')
        ),
    set: (v: V, elements: readonly V[]): void =>
      void knownLists.set(v, elements),
  };
  /** The values of the lane `rows` (a list of lists of two lengths not
   *  stated, `rowsElementLane()`): the inputs, the parameters and the
   *  values that the program makes (CE-1736). `rowsRead` is the occurrence
   *  that `wholeRows()` lowers, the only one that may read one whole;
   *  another read is a read of a matrix (`asMatrix()`) or declines. */
  const rowsParams = new Set<V>();
  /** The tests decided by the IR types of their operands
   *  (`Lowering.typeTests`). */
  const typeTests = new Map<Expression, boolean>();
  /** `Lowering.sumTests`. */
  const sumTests: Lowering['sumTests'] = new Map();
  /** The values that are a known string other than a constant (a
   *  parameter, the read of a field), and the place of each
   *  (`Lowering.holdKnown()`). */
  const knownStrings = new Map<V, { value: string; place: string }>();
  /** `Lowering.mayHoldKnown()`. */
  const knowable = new Set<V>();
  /** The value of the known string `v` where the lowering keeps the
   *  constants, otherwise `undefined`. */
  const knownString = (v: V): string | undefined => {
    if (!strings.keep) return undefined;
    const c = b.constants.get(v);
    return typeof c === 'string' ? c : knownStrings.get(v)?.value;
  };
  /** `v` can be a known string where the lowering keeps the constants: a
   *  string constant, or a value of `knowable`. */
  const mayBeKnown = (v: V): boolean =>
    typeof b.constants.get(v) === 'string' || knowable.has(v);
  /** `Lowering.keepKnown()`. */
  const keepKnown = (v: V, place: string): string | undefined => {
    const s = knownString(v);
    if (s === undefined) return undefined;
    const from = knownStrings.get(v)?.place;
    if (from !== undefined) {
      let feeds = strings.feeds.get(place);
      if (feeds === undefined) strings.feeds.set(place, (feeds = new Set()));
      feeds.add(from);
    }
    return strings.only === undefined || strings.only.has(place)
      ? s
      : undefined;
  };
  /** `Lowering.readKnown()`. */
  const readKnown = (v: V): void => {
    const place = knownStrings.get(v)?.place;
    if (place !== undefined) strings.read.add(place);
  };
  const rowsElements = new Map<V, 'integer' | 'real'>();
  const rowWidths = new Map<V, V>();
  const rowOrigins = new Map<V, V>();
  const preserveRows = (from: V, to: V) => {
    rowOrigins.set(to, rowOrigins.get(from) ?? from);
    if (matrixValues.has(from)) matrixValues.add(to);
    const width = rowWidths.get(from);
    if (width !== undefined) rowWidths.set(to, width);
  };
  const rowCounts = new Map<V, V>();
  /** The list of rank 2 that a value of the lane `rows` reads (`rows.of`):
   *  an input of the entry of a matrix type (`input()`). */
  const matrixOf = new Map<V, V>();
  /** The value of the lane `rows` that a list of rank 2 was read from
   *  (`asMatrix()`), which is visible wherever that list is: an input of
   *  the entry, the operand of a region `rows.matrix`. */
  const rowsFrom = new Map<V, V>();
  let rowsRead: Expression | undefined;
  /** The count of the elements of a row `At(g, i)` of such a name at an
   *  index known at run time (0 where `i` is out of range), and the value
   *  of `Length` of the row (NaN there, the interpreter's `Missing`). */
  const rowLengths = new Map<V, V>();
  /** The value of `Length` of a row in `rowLengths`, NaN where it is
   *  absent, or `undefined` for another value. */
  const rowLength = (v: V): V | undefined => {
    const n = type(v).shape[0];
    return n === undefined || typeof n === 'number'
      ? undefined
      : rowLengths.get(n.v);
  };
  /** The value that stands for a tuple input read part by part
   *  (`tupleParts()`, `input()`), which has no value of its own, and the
   *  occurrence of its name that a part read (`At`) lowers, the only one
   *  that may read it. */
  const partsInputs = new Set<V>();
  let partsRead: Expression | undefined;
  const partsDecline = (e: Expression, name: string): never =>
    decline(
      e,
      `\`${name}\`, a tuple whose parts have different lanes, other than in a read of a part at a constant index`
    );
  /** `to`, marked a tuple where `from` is one, with the axis `from` has
   *  plus `shift`. */
  const keep = (from: V, to: V, shift = 0): V => {
    const a = tuples.get(from);
    if (a !== undefined && a + shift >= 0) tuples.set(to, a + shift);
    return to;
  };
  const type = (v: V) => b.typeOf(v);
  // The elements of the `Range` nodes lowered as literal lists.
  let rangeElements = 0;
  const constant = (v: V) => {
    const c = b.constants.get(v);
    return typeof c === 'number' ? c : undefined;
  };
  // The library constants and the closed values marked `inexact` (the
  // interval mode).
  const inexacts = new Set<V>();
  const inexactReal = (x: number, inexact: number): V => {
    const v = b.constant(x, 'real', inexact);
    inexacts.add(v);
    return v;
  };
  const same = (x: readonly Length[], y: readonly Length[]) =>
    sameShape(x, y, constant);
  const row = (head: string) => rowOfHead(rows, head)!;
  /** The row of the IR operation `name` (not a head: an extension row can
   *  have any head). */
  const ofOp = (name: string) => rowOfOp(rows, name)!.row;

  /** `v` where a value of `lane` is read: converted to the complex lane
   *  when it is real, as it is otherwise. */
  const widen = (v: V, lane: Lane): V =>
    lane === 'complex' && type(v).lane !== 'complex'
      ? b.op('cplx', [v], { lane, shape: type(v).shape })
      : v;

  /** `cplx` of `v` appended to the closed region `r` (an arm). */
  const widenIn = (r: Region, v: V, t: IRType): V => {
    if (type(v).lane === t.lane || t.lane !== 'complex') return v;
    const out = b.newValue(t);
    r.body.push({ k: 'op', out, op: 'cplx', args: [v] });
    return out;
  };

  /** `v` is proved `>= 0` by what cannot change after the compilation: a
   *  constant, an input whose declared type is ranged at or above 0
   *  (`b.signs`; an assumption does not change a type), the run-time
   *  length of an input list (`inputLengths`), an operation whose
   *  value is nonnegative (`abs`, `exp`, an even power), a sum or a product
   *  of such values.
   *
   *  `enclosed` (the interval mode): the printed enclosure of `v` has a
   *  lower end `>= 0`, not only its value. An integer constant `>= 0`, a
   *  real one of at least 2^-1022 (a real literal can be printed a few ulps
   *  wide, and 0 or a denormal then reaches below 0), `abs`, `exp`,
   *  `square`, `sqrt`, an even power, a sum of such values, and a `max` of
   *  one; not a product or `hypot`, whose outward step moves a lower end 0
   *  to `-5e-324`, nor `mul(a, a)`, whose enclosure over a base that
   *  straddles 0 has a negative part. */
  const nonnegative = (v: V, depth = 0, enclosed = false): boolean => {
    const c = constant(v);
    if (c !== undefined)
      return enclosed && type(v).lane !== 'integer' ? c >= 2 ** -1022 : c >= 0;
    if (!enclosed && (b.signs.has(v) || inputLengths.has(v))) return true;
    const i = b.defs.get(v);
    if (i === undefined || depth > 16) return false;
    const op = i.op.split('.')[0];
    const k = constant(i.args[1]);
    const next = (a: V) => nonnegative(a, depth + 1, enclosed);
    const always = enclosed ? ['square', 'sqrt'] : ['cabs', 'hypot'];
    if (['abs', 'exp', ...always].includes(op)) return true;
    if (op === 'pow' && k !== undefined && Number.isInteger(k) && k % 2 === 0)
      return true;
    if (enclosed)
      return op === 'max'
        ? i.args.some(next)
        : op === 'add' && i.args.every(next);
    if (op === 'mul' && i.args[0] === i.args[1]) return true;
    return (
      ['add', 'mul', 'max', 'pow', 'sqrt'].includes(op) &&
      (op === 'pow' ? [i.args[0]] : i.args).every(next)
    );
  };

  /** The integer `v` is proved `>= 1`: such a constant, the number of rows
   *  of a value of a matrix type (`matrixCounts`, `matrixValues`), the
   *  order of a square matrix of such a number of rows, and such a value
   *  plus values that are 0 (a constant, a check of two lengths: the
   *  length that `agreedLength()` of `lower-lists.ts` gives). */
  const positive = (v: V, depth = 0): boolean => {
    const c = constant(v);
    if (c !== undefined) return c >= 1;
    if (matrixCounts.has(v)) return true;
    const i = b.defs.get(v);
    if (i === undefined || depth > 8) return false;
    // The number of rows of a value of a matrix type, and the order of a
    // square matrix that has a row (`Inverse`, `MatrixPower`).
    if (i.op === 'rows.count') return matrixValues.has(i.args[0]);
    if (i.op === 'rows.order') return positive(i.args[0], depth + 1);
    if (i.op === 'rows.extent') return true;
    if (i.op.split('.')[0] !== 'add') return false;
    const zero = (a: V): boolean => {
      const d = b.defs.get(a);
      return (
        constant(a) === 0 ||
        d?.op === 'rows.agree' ||
        d?.op === 'rows.square' ||
        (d?.op.split('.')[0] === 'add' && d.args.every(zero))
      );
    };
    const held = i.args.filter((a) => positive(a, depth + 1));
    return held.length > 0 && i.args.every((a) => held.includes(a) || zero(a));
  };

  /** Whether `r` takes its complex signature on `args`: in every mode when
   *  the operands are finite constants on which the row's real function is
   *  NaN (`Ln(-2)`, a complex-shaped value of the `strict` mode); in
   *  `mode: 'strict'` when the node's operand `nonnegative` is proved
   *  negative (`isNegative`), the others are constants and the real
   *  function is NaN at -1 there; in `mode: 'complex'` when its row can
   *  leave the reals and no operand proves a real value (an operand
   *  `nonnegative()`, an integer exponent where the row says so). */
  const leaves = (r: OperatorRow, args: V[], node: Expression): boolean => {
    if (r.leaves === undefined) return false;
    const c = args.map(constant);
    if (
      r.fold !== undefined &&
      c.every((x) => x !== undefined && Number.isFinite(x)) &&
      Number.isNaN(r.fold(...c))
    )
      return true;
    const { nonnegative: k, integer: j } = r.leaves;
    // Strict: the operand `k` of the node is proved negative, and the real
    // function is NaN at -1 there with the other operands constant (not
    // the real root `Root(-8, 3)`).
    if (!can.complex)
      return (
        can.numbers !== 'bigint' &&
        k !== undefined &&
        r.fold !== undefined &&
        isFunction(node, r.head) &&
        node.nops === args.length &&
        node.ops[k].isNegative === true &&
        c.every((x, i) => i === k || x !== undefined) &&
        Number.isNaN(r.fold(...c.map((x, i) => (i === k ? -1 : x!))))
      );
    if (j !== undefined && type(args[j]).lane === 'integer') return false;
    return k === undefined || !nonnegative(args[k]);
  };

  /** The parameters of the entry that hold the double of a value of the
   *  engine, which can be exact (`1/3`): a variable that the body assigns
   *  (`readAssigned()`), and a reference (CE-1988). `String` writes the
   *  text of another parameter of the entry only (CE-2080). */
  const exactSources = new Set<V>();

  const lookup = (name: string) => {
    let outer = false;
    for (let i = frames.length - 1; i >= 0; i--) {
      const binding = frames[i].names.get(name);
      if (binding) return { binding, outer };
      if (frames[i].isolated) break;
      if (frames[i].loop) outer = true;
    }
    return undefined;
  };
  const bound = (name: string) => lookup(name)?.binding.v;

  // A callback parameter can retain its provisional type even in the
  // branch where a type test has selected its string arm.
  const stringOperand = (x: Expression): boolean => {
    // A tuple loop binding can have type never. It proves no string lane.
    if (x.type.type !== 'never' && isSubtype(x.type.type, 'string'))
      return true;
    if (!isSymbol(x)) return false;
    const v = bound(x.symbol);
    return (
      v !== undefined &&
      (b.defs.get(v)?.op === 'sum.take.string' || variantString(cx, v))
    );
  };

  const savedReads = (e: Expression): SavedValue['reads'] =>
    [...facts(e).names].map((n) => [n, bound(n)]);

  // A mixed opaque field is admitted only at a copy into a constructor.
  // Check it at each read, even when the bindings have not changed.
  const reusable = (m: SavedValue) =>
    type(m.v).opaque !== 'mixed' && m.reads.every(([n, v]) => bound(n) === v);

  /** `Lowering.realParams`. */
  const realParams = new Set<V>();
  /** The values of `realParams` that a static type of `staticType()` has
   *  relied on (`Lowering.revokeReal()`). */
  const reliedReal = new Set<V>();
  /** For a value of `realParams`, the values of `realParams` whose proof
   *  `staticType(e, via)` took from it: a revoke of the value revokes them
   *  (`Lowering.revokeReal()`). */
  const derivedReal = new Map<V, Set<V>>();
  /** `Lowering.staticType()`: `e` boxed again in a scope that declares
   *  each such name `real`, inside the innermost scope of the walk, as the
   *  host would box the program with `t: real`. Only where the static type
   *  of `e` does not prove `real`, so a program that compiles today boxes
   *  nothing again. */
  const staticType = (e: Expression, via?: V): Type => {
    const t = e.type.type;
    if (realParams.size === 0 || isSubtype(t, 'real')) return t;
    // A node that shares its operands has a text of exponential length
    // (`size()`): its static type stays.
    if (size(e) > MAX_FOLD_EXPANDED_NODES) return t;
    const names = e.symbols.filter((n) => {
      const v = bound(n);
      return v !== undefined && realParams.has(v);
    });
    if (names.length === 0) return t;
    if (via === undefined) for (const n of names) reliedReal.add(bound(n)!);
    let result = t;
    try {
      const scope = ce.createScope(
        Object.fromEntries(names.map((n) => [n, 'real'])),
        scopes.at(-1) ?? ce.context?.lexicalScope
      );
      result = ce.expr(e.json, { scope }).type.type;
    } catch {
      return t;
    }
    if (via !== undefined && isSubtype(result, 'real'))
      for (const n of names) {
        const v = bound(n)!;
        if (!derivedReal.has(v)) derivedReal.set(v, new Set());
        derivedReal.get(v)!.add(via);
      }
    return result;
  };
  /** `Lowering.revokeReal()`: `v` and the values whose proof it gave
   *  (`derivedReal`), when no static type has relied on any of them. */
  const revokeReal = (v: V): boolean => {
    const seen = new Set<V>();
    const revocable = (u: V): boolean => {
      if (seen.has(u)) return true;
      seen.add(u);
      if (reliedReal.has(u)) return false;
      for (const d of derivedReal.get(u) ?? [])
        if (realParams.has(d) && !revocable(d)) return false;
      return true;
    };
    if (!revocable(v)) return false;
    for (const u of seen) realParams.delete(u);
    return true;
  };

  /** `Lowering.rowsLaneOf()`. */
  const rowsLaneOf = (e: Expression): 'integer' | 'real' | undefined => {
    const v = isSymbol(e) ? bound(e.symbol) : undefined;
    return (
      (v === undefined ? undefined : rowsElements.get(v)) ??
      rowsElementLane(e.type.type, can.complex ? 'complex' : 'real')
    );
  };

  const withFrame = <T>(
    loop: boolean,
    f: (frame: Frame) => T,
    isolated = false
  ): T => {
    // Keep frames[0] for checks that distinguish inputs from parameters.
    const frame: Frame = { names: new Map(), loop, isolated };
    frames.push(frame);
    try {
      return f(frame);
    } finally {
      frames.pop();
    }
  };

  /** A call of a built-in function member of a colour (`matches`,
   *  `update`) on a name with no static type, `c => c.matches(d, 0.1)`:
   *  `Apply(Field(c, "matches"), d, 0.1)`, or `MemberCall(c, "update", …)`
   *  when a protocol has a function member of that name (CE-1956). In a
   *  function lowered for a colour argument (`held()` of
   *  `lower-functions.ts`) the name holds a colour, and the call is the
   *  library operator of the member with the receiver first, which is the
   *  interpreter's call for a colour (`colorFunctionMemberValue()` of
   *  `library/colors.ts`, `memberCallOfValue()` of
   *  `library/collections.ts`; CE-2000). `undefined` for another receiver
   *  or member. */
  const colorMemberCall = (
    receiver: Expression,
    member: Expression | undefined,
    args: readonly Expression[]
  ): V | undefined => {
    if (!isSymbol(receiver) || member === undefined || !isString(member))
      return undefined;
    const built = COLOR_MEMBERS.get(member.string);
    if (built?.kind !== 'function') return undefined;
    const v = value(receiver)!;
    if (type(v).lane !== 'color' || type(v).shape.length > 0 || tuples.has(v))
      return undefined;
    return colors.operator(ce._fn(built.operator, [receiver, ...args]) as Fn);
  };

  const isLibrary = (e: Fn) =>
    userBinding(e) === undefined &&
    isLibraryLowering(e as never, e.operator) &&
    handled(e) === undefined;

  const isHostBoundary = (e: Fn): boolean =>
    isHostDefinition(e) || (e.operator === 'ArrayFrom' && isLibrary(e));

  /** The names that the pattern `p` of a `Declare` or of a `Loop` index
   *  binds: `p` itself, or the names in a `Tuple` of patterns; `_` binds
   *  nothing. */
  const patternNames = (p: Expression): string[] =>
    isSymbol(p)
      ? p.symbol === '_'
        ? []
        : [p.symbol]
      : isFunction(p, 'Tuple')
        ? p.ops.flatMap(patternNames)
        : [];

  // The literals of the local functions of the blocks (`let f = x => …`,
  // `function f(x) { … }`), by the definition of the local.
  const helperLiterals = new Map<object, Fn>();
  const visitedHelpers = new Set<Fn>();
  const noteHelpers = (block: Fn): void => {
    if (!can.fullRuntime) return;
    for (const s of block.ops) {
      const f = localFunction(block, s);
      if (f !== undefined) helperLiterals.set(f.definition, f.literal);
    }
  };
  /** The facts of the literal of the local function that the symbol or the
   *  head of `e` names. */
  const helperFacts = (e: Expression): Facts | undefined => {
    const d = helperLiterals.size > 0 ? e.valueDefinition : undefined;
    const literal = d && helperLiterals.get(d);
    if (literal === undefined || visitedHelpers.has(literal)) return undefined;
    visitedHelpers.add(literal);
    try {
      return facts(literal);
    } finally {
      visitedHelpers.delete(literal);
    }
  };

  const facts = (e: Expression): Facts => {
    // One object for every number: the facts of a node are not changed
    // (CE-1946: the cost of a long list of numbers).
    if (isNumber(e)) return NUMBER_FACTS;
    const none = new Set<string>();
    const leaf = (names: Set<string>, slice: boolean): Facts => ({
      names,
      writes: none,
      loop: false,
      slice,
      size: 1,
      answered: false,
    });
    if (isSymbol(e)) {
      // A local function named as an operand reads what its literal does.
      const local = helperFacts(e);
      if (local !== undefined)
        return {
          ...leaf(new Set([e.symbol, ...local.names]), false),
          writes: local.writes,
          indexedWrites: local.indexedWrites,
          localCall: true,
        };
      // A user function named as an operand (`Map(f, L)`) reads and
      // writes the variables of the engine that its body does (CE-1776).
      const s = stateUses.size > 0 ? namedUser(e) : undefined;
      const state = s === undefined ? noState : stateOf(s.key);
      if (state.uses.length === 0) return leaf(new Set([e.symbol]), true);
      return {
        ...leaf(new Set([e.symbol, ...state.uses.map((x) => x.name)]), true),
        writes: new Set(state.writes),
      };
    }
    // The attributes of a `Declare` read the names of their values: in a sum
    // written out, `Declare(t, {value: k})` is lowered at each term.
    if (isDictionary(e)) {
      const parts = e.values.map(facts);
      return {
        ...leaf(new Set(parts.flatMap((t) => [...t.names])), false),
        writes: new Set(parts.flatMap((t) => [...t.writes])),
        indexedWrites: new Set(
          parts.flatMap((t) => [...(t.indexedWrites ?? [])])
        ),
        loop: parts.some((t) => t.loop),
        localCall: parts.some((t) => t.localCall),
      };
    }
    if (!isFunction(e)) return leaf(none, isNumber(e));
    const f = known.get(e);
    if (f !== undefined) return f;
    oversized(e);
    const h = e.operator;
    const user = userBinding(e) !== undefined;
    const library = !user && isLibraryLowering(e as never, h);
    const answer = user ? undefined : handled(e);
    const info: Facts = {
      names: new Set(),
      writes: new Set(),
      loop:
        user ||
        LOOPS.has(h) ||
        (REDUCTIONS.get(h)?.indexed === true && isFunction(e.ops[1], 'Limits')),
      slice:
        library &&
        answer === undefined &&
        !isTextRow(rowOfHead(rows, h), e) &&
        (CONSTRUCTS.has(h) ||
          REDUCTIONS.has(h) ||
          (rowOfHead(rows, h)?.effect ?? 'effectful') !== 'effectful'),
      size: 1,
      answered: answer !== undefined,
      localCall: can.fullRuntime && e.valueDefinition?._blockLocal === true,
    };
    // A destructuring assignment writes each name of its pattern, and the
    // list or array of each of its cells (CE-3602).
    if (h === 'Assign' && isFunction(e.ops[0], 'Tuple')) {
      for (const n of patternNames(e.ops[0])) info.writes.add(n);
      const roots = tuplePatternCellRoots(e.ops[0]);
      if (roots.length > 0) info.indexedWrites = new Set(roots);
    }
    const lhs = h === 'AddTo' || h === 'Assign' ? e.ops[0] : undefined;
    const target = isFunction(lhs, 'At') ? lhs.ops[0] : lhs;
    // An indexed assignment can update a list local or store into an
    // array. A store does not rebind the array across loop iterations.
    if (isSymbol(target)) {
      if (h === 'Assign' && isFunction(lhs, 'At'))
        info.indexedWrites = new Set([target.symbol]);
      else info.writes.add(target.symbol);
    }
    // A call of a user function reads and writes the variables of the
    // engine that its body does (`stateOf()`, CE-1776); a call of a
    // protocol method, those of each implementation that it can select
    // (CE-1917).
    const callees = user
      ? [userBinding(e)!]
      : stateUses.size > 0
        ? (protocols.implementations(e) ?? [])
        : [];
    for (const { key } of callees) {
      const s = stateOf(key);
      for (const x of s.uses) info.names.add(x.name);
      for (const n of s.writes) info.writes.add(n);
    }
    if (h === 'Block') noteHelpers(e);
    // A call of a local function reads and writes what its literal does.
    const local = helperFacts(e);
    if (local !== undefined) {
      info.loop = true;
      local.names.forEach((n) => info.names.add(n));
      local.writes.forEach((n) => info.writes.add(n));
      local.indexedWrites?.forEach((n) =>
        (info.indexedWrites ??= new Set()).add(n)
      );
    }
    // A call of a function of the host reads and writes each variable of
    // `assigns` (`hostCall()`).
    if (!user && assigns.length > 0 && isHostBoundary(e))
      for (const x of assigns) {
        info.names.add(x.name);
        info.writes.add(x.name);
      }
    // A handler's answer is read in place of the node (its names, its loops).
    for (const op of typeof answer === 'object' ? [...e.ops, answer] : e.ops) {
      const t = facts(op);
      info.loop ||= t.loop;
      info.localCall ||= t.localCall;
      info.slice &&= t.slice;
      info.answered ||= t.answered;
      info.size = Math.min(CLOSED_SIZE + 1, info.size + t.size);
      t.names.forEach((n) => info.names.add(n));
      t.writes.forEach((n) => info.writes.add(n));
      t.indexedWrites?.forEach((n) =>
        (info.indexedWrites ??= new Set()).add(n)
      );
    }
    if (h === 'Block')
      for (const op of e.ops)
        if (isFunction(op, 'Declare'))
          for (const n of patternNames(op.ops[0])) {
            info.writes.delete(n);
            info.indexedWrites?.delete(n);
          }
    known.set(e, info);
    return info;
  };

  const writesList = (x: Expression, name: string): boolean => {
    const f = facts(x);
    return f.writes.has(name) || f.indexedWrites?.has(name) === true;
  };

  /** Apply the row `head`, or the row of the library head of that name, to
   *  the values `args`. */
  const apply = (
    node: Expression,
    head: OperatorRow | string,
    args: V[]
  ): V => {
    const r = typeof head === 'string' ? row(head) : head;
    // An angle in another unit than radians: the operands of a direct
    // function are converted to radians, the result of an inverse one from
    // radians, with the factors of the unit at the time of the compilation.
    const factors = r.angle && ANGLE_FACTORS[ce.angularUnit];
    if (factors) {
      const plain = { ...r, angle: undefined };
      const scale = (v: V, k: number) =>
        apply(node, 'Multiply', [
          v,
          // Two roundings (`Math.PI / 180`).
          b.constant(k, 'real', can.numbers === 'interval' ? 2 : undefined),
        ]);
      return r.angle === 'operands'
        ? apply(
            node,
            plain,
            args.map((v) => scale(v, factors[0]))
          )
        : scale(apply(node, plain, args), factors[1]);
    }
    for (const s of r.settings ?? [])
      if (!SETTINGS[s](ce))
        decline(node, `\`${r.head}\` with a ${s} other than the default`);
    const n = args.length;
    if (typeof r.arity === 'number' ? n !== r.arity : n < 2)
      decline(node, `\`${r.head}\` with ${n} operands`);
    // `Abs` of a real proved `>= 0` (`nonnegative()`, also by the declared
    // range of an input) is its operand. Not in the interval mode, where a
    // value `>= 0` can have an enclosure that reaches below 0.
    if (
      r.head === 'Abs' &&
      can.numbers !== 'interval' &&
      n === 1 &&
      type(args[0]).shape.length === 0 &&
      (type(args[0]).lane === 'real' || type(args[0]).lane === 'integer') &&
      nonnegative(args[0])
    )
      return args[0];
    // A product of a list of rank 2 or more with another list, and a power
    // of such a list, are the matrix product and power of the interpreter
    // (`M·N`, `M·L`, `M^s` at an integer `s`), not element by element.
    // A list of points is not a matrix: its product and its power are
    // point by point.
    const rank = (v: V) => type(v).shape.length;
    if (
      (r.head === 'Multiply' &&
        args.some((v) => rank(v) > 1 && tuples.get(v) !== 1) &&
        args.filter((v) => rank(v) > 0).length > 1) ||
      (r.head === 'Power' && rank(args[0]) > 1 && tuples.get(args[0]) !== 1)
    )
      decline(
        node,
        `\`${r.head}\` of a matrix (a list of rank 2 or more) with a list or as a base: the interpreter's value is the matrix product or power, or element by element for some operands`
      );
    // The interval mode: only for the library constant of the value
    // (`ExponentialE`), not for a literal whose double is the value
    // (`Power(2.718281828459045, x)` is not `Exp(x)`).
    const c = r.constantOperand;
    const operand = isFunction(node) ? node.ops[c?.index ?? 0] : undefined;
    if (
      c !== undefined &&
      b.constants.get(args[c.index]) === c.value &&
      (can.numbers !== 'interval' ||
        (isSymbol(operand) && CONSTANTS.get(operand.symbol) === c.value))
    )
      return apply(
        node,
        c.head,
        args.filter((_, i) => i !== c.index)
      );
    const complex = leaves(r, args, node);
    const operation = (given: V[]): V => {
      // A comparison of the length of a list that its IR type states and a
      // number (`Length(g) < 2` of `g` of 6 elements, in a function lowered
      // for its argument types): decided as a test of a type is
      // (`typeDecided()`), so the arm not taken is not lowered. The node is
      // lowered again in each function lowered for other types: its entry
      // is that lowering's.
      const order = r.head;
      if (
        order !== undefined &&
        ORDER_TESTS.includes(order) &&
        isFunction(node, order)
      ) {
        typeTests.delete(node);
        const [x, y] = given.map((v) => b.constants.get(v));
        if (
          node.nops === 2 &&
          given.length === 2 &&
          typeof x === 'number' &&
          typeof y === 'number' &&
          node.ops.some((o) => isFunction(o, 'Length') && isLibrary(o)) &&
          node.ops.every(
            (o) => isNumber(o) || (isFunction(o, 'Length') && isLibrary(o))
          )
        ) {
          const verdict = ORDER_VERDICT[order](x, y);
          typeTests.set(node, verdict);
          return b.constant(verdict, 'boolean');
        }
      }
      // A decimal key can supply an integer in the inverse dictionary.
      // NumberFrom also accepts fractions, so require an exact numeral.
      if (can.fullRuntime && r.head === 'NumberFrom' && given.length === 1) {
        const s = b.constants.get(given[0]);
        if (
          typeof s === 'string' &&
          /^[0-9]+$/.test(s) &&
          Number.isSafeInteger(Number(s))
        )
          return b.constant(Number(s), 'integer');
      }
      // Two booleans, two lists or two tuples of real numbers, and two
      // colours, have one equality (`equality()`); `NotEqual` is its
      // negation.
      if ((r.head === 'Equal' || r.head === 'NotEqual') && given.length === 2) {
        // A string and a value that is never a string: the interpreter's
        // constant (CE-1652, step 4b). The node is lowered again in each
        // function lowered for other types: its entry is that lowering's.
        typeTests.delete(node);
        if (apart(given[0], given[1]) || apart(given[1], given[0])) {
          if (isFunction(node, r.head) && node.nops === 2)
            typeTests.set(node, r.head === 'NotEqual');
          return b.constant(r.head === 'NotEqual', 'boolean');
        }
        // Two strings of known values (`known()`; CE-1652, step 4c). In
        // the first lowering, a test that the constants would decide
        // (`seen`).
        if (!strings.keep && given.every(mayBeKnown)) strings.seen = true;
        const [x, y] = given.map((v) => knownString(v));
        if (x !== undefined && y !== undefined) {
          given.forEach(readKnown);
          const verdict = (x === y) === (r.head === 'Equal');
          if (isFunction(node, r.head) && node.nops === 2)
            typeTests.set(node, verdict);
          return b.constant(verdict, 'boolean');
        }
        const equal = equality(node, given[0], given[1]);
        if (equal !== undefined)
          return r.head === 'Equal' ? equal : apply(node, 'Not', [equal]);
      }
      // A tuple operand: only a row whose value on a tuple is its value on
      // the list of the same elements (`TUPLE_RULES`).
      const tuple = given.find((v) => tuples.has(v));
      if (tuple !== undefined) {
        // `div.q`, the division by the denominator of a rational factor,
        // reads a tuple dividend as `Divide` does. A colour conversion of a
        // tuple of three numbers was read as a colour above; any other tuple
        // declines.
        const rule =
          TUPLE_RULES[
            r.signatures[0][2] === 'div.q' ? 'Divide' : (r.head ?? '')
          ];
        // A list of points with a point (`all`), scaled by a list of
        // numbers (`scale`), or under `norm`: point by point. A point scaled
        // by a list of numbers (divided by one, as the dividend) is the list
        // of the points that each element scales, as the interpreter gives
        // it.
        if (
          (given.some((v) => tuples.get(v) === 1) &&
            (rule === 'norm' ||
              (rule === 'all' && given.some((v) => tuples.get(v) === 0)) ||
              (rule === 'scale' && given.some((v) => numbers(v))))) ||
          (rule === 'scale' &&
            given.some((v) => numbers(v)) &&
            ((r.head !== 'Divide' && r.signatures[0][2] !== 'div.q') ||
              tuples.get(given[0]) === 0))
        )
          return eachPoint(node, r.head!, given, operation);
        if (rule === 'norm') return norm(node, tuple);
        const lists = given.filter((v) => type(v).shape.length > 0);
        if (
          r.head !== 'At' &&
          (rule === undefined ||
            lists.some((v) => tuples.get(v) !== tuples.get(tuple)) ||
            (rule === 'all' && lists.length < given.length) ||
            (rule === 'scale' &&
              (lists.length > 1 ||
                (r.head === 'Divide' && lists[0] !== given[0]))))
        )
          decline(
            node,
            `\`${r.head ?? node.operator}\` of a tuple: its value on a tuple is not its value on a list`
          );
      }
      const types = given.map(type);
      // `Equal` and `NotEqual` of two lists compare the lists in the
      // interpreter (one boolean); of a list and a scalar they thread. The
      // two lists that `equality()` does not compare decline.
      if (
        (r.head === 'Equal' || r.head === 'NotEqual') &&
        types.filter((t) => t.shape.length > 0).length > 1
      )
        decline(node, `\`${r.head}\` of a list`);
      const signature = signatureOf(
        r,
        types,
        complex,
        can.numbers === 'bigint'
      );
      if (signature === undefined)
        decline(
          node,
          !r.threads && types.some((t) => t.shape.length > 0)
            ? `\`${r.head}\` of a list`
            : `\`${r.head}\` of ${types.map((t) => `\`${typeToString(t, -1)}\``).join(', ')}${can.numbers === 'bigint' ? ', whose value is not an integer (the bigint mode)' : ''}`,
          // A row off the integer lane: the bigint mode refuses it.
          can.numbers === 'bigint' &&
            signatureOf(r, types, complex, false) !== undefined
            ? BIGINT_LANE
            : undefined
        );
      const [lanes] = signature;
      const operands = given.map((v, i) => {
        const a = lanes.length === 1 ? lanes[0] : lanes[i];
        return a === 'list' ? v : widen(v, a);
      });
      const t = resultType(signature, operands.map(type), same);
      if (t === undefined) {
        // Matrices whose lengths are not proved equal: element by element,
        // after the check of their lengths.
        const out =
          tuple === undefined && r.threads && !lanes.includes('list')
            ? matrices.elementwise(node, operands, operation, elementAt)
            : undefined;
        if (out !== undefined) {
          elementsOf.set(out.value, out.at);
          return out.value;
        }
        decline(node, 'lists of different lengths or ranks');
      }
      // Flat lists whose lengths are not one value or equal constants: on
      // JavaScript, a build of the operation at each index, whose length
      // reads the check of their lengths (`agree()` of `lower-lists.ts`);
      // the interpreter's value of two lengths is `incompatible-dimensions`.
      // Elsewhere, and of lists of points, the result has the shape of the
      // first list (`resultType()`).
      const flat = given.filter((v) => type(v).shape.length > 0);
      if (
        can.dynamicLists &&
        r.threads &&
        !lanes.includes('list') &&
        tuple === undefined &&
        flat.length > 1 &&
        flat.every((v) => type(v).shape.length === 1) &&
        flat.some((v) => !same(type(v).shape, type(flat[0]).shape))
      ) {
        const sources = flat.map((v) => lists.listSource(v));
        // Two constants that a check proved the lengths equal to.
        if (lists.conflictingLengths(sources.map((s) => s.length)))
          decline(node, 'lists of different lengths or ranks');
        let length = sources[0].length;
        for (const s of sources.slice(1))
          length = lists.agreedLength(node, length, s.length)!;
        const at = (k: V) =>
          operation(
            given.map((v) => (type(v).shape.length > 0 ? elementAt(v, k) : v))
          );
        const out = lists.built(node, length, at);
        elementsOf.set(out, at);
        return out;
      }
      // A possibly absent read can make comparison or joining throw.
      // Only the guarded rows admit these reads after the passes.
      let op = signature[2];
      if (
        can.fullRuntime &&
        (op === 'text.upper' || op === 'text.lower') &&
        b.defs.get(operands[0])?.op === 'text.at'
      )
        op += '.read';
      else if (op === 'text.compare') {
        if (operands.some((v) => b.defs.get(v)?.op === 'text.at'))
          op = 'text.compare.read';
      } else if (op === 'text.joinl' || op === 'text.joinl.sep') {
        const source = b.producers.get(operands[0]);
        if (source?.k === 'region' && source.op === 'build') {
          const element = source.regions[0].yields[0];
          if (
            b.defs.get(element)?.op === 'text.at' ||
            b.producers.get(element)?.k === 'if'
          )
            op += '.read';
        }
      }
      const out = b.op(op, operands, t);
      if (
        can.fullRuntime &&
        (r.head === 'Mod' || r.head === 'Remainder') &&
        isFunction(node, r.head) &&
        constant(operands[1]) !== 1 &&
        !isBoundedType(node.ops[0].type.type)
      )
        remainders.set(
          out,
          remainders.get(out) === true || isIntegerType(node.ops[0].type.type)
        );
      // An even integer divided by two is still an integer. Floor is
      // the identity here and gives the result its integer IR type.
      if (even !== undefined && isHalving(node, signature[2], operands, even))
        return b.op('floor', [out], scalarType('integer'));
      return tuple === undefined
        ? out
        : keep(tuple, out, t.shape.length - type(tuple).shape.length);
    };
    if (typeof r.arity === 'number' || r.arity === 'chain')
      return operation(args);
    return args.slice(1).reduce((x, y) => operation([x, y]), args[0]);
  };

  /** The values of `Mod` and `Remainder` whose dividend can be beyond the
   *  safe integers, and whether its static type is an integer. `program()`
   *  gives those of an integer dividend the operation with the check
   *  (`checkDividends()` of `dividends.ts`); until then, the lowering
   *  recognizes a remainder by its operation (`provenInteger()`). */
  const remainders = new Map<V, boolean>();
  const realLane: RealLaneFacts = {
    exactIntegers: new Set(),
    untypedParams: new Set(),
  };

  /** The element at each index of a build of `apply()` of lists whose
   *  lengths are compared at run time (`agree()` of `lower-lists.ts`), and
   *  at each row and column of a build of `elementwise()` of
   *  `lower-matrices.ts`: one index for each axis of the build. */
  const elementsOf = new Map<V, (...ks: V[]) => V>();

  // The consumer needs these values whole. Lower its later operands in
  // order so a fused build can read the same matrix instead of recomputing it.
  let materializedMatrices = new Set<V>();
  const withMaterializedMatrices: Lowering['withMaterializedMatrices'] = (
    f
  ) => {
    const previous = materializedMatrices;
    materializedMatrices = new Set(previous);
    try {
      return f((v) => {
        const shape = type(v).shape;
        if (shape.length === 2 && shape.some((n) => typeof n !== 'number'))
          materializedMatrices.add(v);
      });
    } finally {
      materializedMatrices = previous;
    }
  };

  /** The element at the indices `ks` of the list `v` (one for each of its
   *  first axes), an operand of such a build: of an element-wise operation
   *  of lists of its shape (a row that threads, with no effect), or of such
   *  a build, the operation on the elements at `ks`, so that the build
   *  computes each element once, as one element-wise operation does with
   *  the operations of its shape that it reads (`fuses()` of `print.ts`);
   *  of another list, its element. */
  const elementAt = (v: V, ...ks: V[]): V => {
    const reuse = ks.length === 2 && materializedMatrices.has(v);
    const made = reuse ? undefined : elementsOf.get(v);
    if (made !== undefined && made.length === ks.length) return made(...ks);
    const d = b.defs.get(v);
    const row = d === undefined ? undefined : rowOfOp(rows, d.op)?.row;
    if (
      reuse ||
      d === undefined ||
      row?.threads !== true ||
      row.effect !== 'pure' ||
      tuples.has(v) ||
      !d.args.every(
        (a) =>
          type(a).shape.length === 0 ||
          (!tuples.has(a) && same(type(a).shape, type(v).shape))
      )
    )
      return ks.reduce((x, k) => lists.listSource(x).at(k), v);
    const t = type(v);
    return b.op(
      d.op,
      d.args.map((a) => (type(a).shape.length > 0 ? elementAt(a, ...ks) : a)),
      { lane: t.lane, shape: t.shape.slice(ks.length) }
    );
  };

  /** `x` is a string and `y` a value that the interpreter never finds
   *  equal to a string, whatever their values: a real or an integer
   *  number (`NaN` too), a boolean, `Nothing`, a colour (CE-2084), or a
   *  tuple of real numbers (`"a" == 2`, `(0, 0) == "default"`,
   *  `Rgb(1, 0, 0) == "red"` are `False`). Not a list, which `Equal`
   *  threads over, nor a record, whose `Equal` with a string the
   *  interpreter leaves unevaluated. */
  const apart = (x: V, y: V): boolean => {
    const [s, t] = [type(x), type(y)];
    if (s.lane !== 'string' || s.shape.length > 0 || tuples.has(x))
      return false;
    if (t.shape.length === 0)
      return (
        !tuples.has(y) &&
        ['real', 'integer', 'boolean', 'nothing', 'color'].includes(t.lane)
      );
    return (
      tuples.get(y) === 0 &&
      t.shape.length === 1 &&
      (t.lane === 'real' || t.lane === 'integer')
    );
  };

  /** The booleans `x` and `y` both hold, or neither does. It threads over
   *  a list of booleans, as `And`, `Or` and `Not` do. */
  const sameTruth = (node: Expression, x: V, y: V): V => {
    const not = (v: V) => apply(node, 'Not', [v]);
    return apply(node, 'Or', [
      apply(node, 'And', [x, y]),
      apply(node, 'And', [not(x), not(y)]),
    ]);
  };

  /** `Equal(x, y)` of a variant against an empty constructor, of two
   *  booleans, and of two lists or two tuples of real
   *  numbers, which the row of `Equal` does not compare; `undefined` for
   *  any other pair, which `apply()` gives to the row or declines.
   *
   *  Two booleans are equal when both hold or neither does; a list of
   *  booleans and a boolean thread, as `And`, `Or` and `Not` do.
   *
   *  Two lists, or two tuples, of real numbers are compared as the
   *  interpreter compares them: one boolean, true when they have the same
   *  length and each element equals the element at its index, with the
   *  equality of two numbers (no tolerance, and NaN equals nothing). Not
   *  compared here: a tuple and a list (the interpreter gives `False`,
   *  whatever the elements), lists of lists or of tuples, and elements
   *  that are booleans, complex numbers, strings or colours.
   *
   *  Two colours are compared as the interpreter's `eq` of the colour
   *  heads compares them (`colors.equal()`). */
  const equality = (node: Expression, x: V, y: V): V | undefined => {
    const [s, t] = [type(x), type(y)];
    if (s.variant && t.variant)
      return (
        equalsEmptyVariant(cx, node, x, y) ?? equalsEmptyVariant(cx, node, y, x)
      );
    // Two colours: the same colour within 1e-6 (`colors.equal()`).
    if (
      s.lane === 'color' &&
      t.lane === 'color' &&
      s.shape.length === 0 &&
      t.shape.length === 0
    )
      return colors.equal(node, x, y);
    // Two values of one named tuple type whose fields are numbers (a pixel,
    // the read of a tuple cell of an array): the equality of each field.
    if (
      isRecord(s) &&
      isRecord(t) &&
      s.nominal !== undefined &&
      s.nominal === t.nominal &&
      s.fields?.length === t.fields?.length &&
      [...s.fields!, ...t.fields!].every(
        (f) => f.shape.length === 0 && isSubLane(f.lane, 'real')
      ) &&
      [...(s.marks ?? []), ...(t.marks ?? [])].every((m) => m === undefined)
    )
      return s
        .fields!.map((_, k) =>
          apply(node, 'Equal', [
            records.field(node, x, k),
            records.field(node, y, k),
          ])
        )
        .reduce((a, b) => apply(node, 'And', [a, b]));
    if (s.shape.length === 0 || t.shape.length === 0) {
      if (
        s.lane !== 'boolean' ||
        t.lane !== 'boolean' ||
        tuples.has(x) ||
        tuples.has(y)
      )
        return undefined;
      return sameTruth(node, x, y);
    }
    if (
      !isFunction(node) ||
      tuples.get(x) !== tuples.get(y) ||
      s.shape.length !== 1 ||
      t.shape.length !== 1 ||
      !isSubLane(s.lane, 'real') ||
      !isSubLane(t.lane, 'real')
    )
      return undefined;
    return everyElement(node, x, y, (p, q) => apply(node, 'Equal', [p, q]));
  };

  /** Whether the lists or tuples `x` and `y` have the same length and `test`
   *  holds for the elements at each index. */
  const everyElement = (node: Fn, x: V, y: V, test: (p: V, q: V) => V): V => {
    const [p, q] = [lists.listSource(x), lists.listSource(y)];
    const [n, m] = [constant(p.length), constant(q.length)];
    const stated = n !== undefined && m !== undefined;
    if (stated && n !== m) return b.constant(false, 'boolean');
    // Lists of run-time lengths: the elements up to the shorter one, and
    // the test of the lengths.
    const length = stated ? p.length : apply(node, 'Min', [p.length, q.length]);
    const all = lists.reduce(
      node,
      rowOfHead(rows, 'And')!,
      [{ length, at: (k) => test(p.at(k), q.at(k)) }],
      b.constant(true, 'boolean'),
      undefined,
      true
    );
    return stated
      ? all
      : apply(node, 'And', [apply(node, 'Equal', [p.length, q.length]), all]);
  };

  /** `ApproxEqual` and `NotApproxEqual`: the pairs of the chain, each the
   *  test that `Chop(x - y)` is 0 at the engine's tolerance at the
   *  compilation. The parts of a complex difference are tested separately.
   *  Two lists or two tuples give one boolean, and a list and a scalar
   *  thread, as in the interpreter. */
  const approxEqual = (e: Fn): V => {
    if (e.nops < 2) decline(e, `\`${e.operator}\` with ${e.nops} operands`);
    const within = (x: V) =>
      apply(e, 'LessEqual', [
        apply(e, 'Abs', [x]),
        b.constant(ce.tolerance, 'real'),
      ]);
    const close = (x: V, y: V): V => {
      const types = [type(x), type(y)];
      if (types.some((t) => !widensTo(t.lane, 'complex')))
        decline(e, `\`${e.operator}\` of other than numbers`);
      if (tuples.get(x) !== tuples.get(y))
        decline(e, `\`${e.operator}\` of a tuple and another value`);
      if (types.every((t) => t.shape.length > 0)) {
        // Below the top level, a list is not compared with a number.
        if (types[0].shape.length !== types[1].shape.length)
          decline(e, `\`${e.operator}\` of lists of different depths`);
        return everyElement(e, x, y, close);
      }
      // The difference of two integers is an integer.
      if (types.every((t) => t.lane === 'integer') && ce.tolerance < 1)
        return apply(e, 'Equal', [x, y]);
      const d = apply(e, 'Subtract', [x, y]);
      if (type(d).lane !== 'complex') return within(d);
      return apply(
        e,
        'And',
        ['Real', 'Imaginary'].map((part) => within(apply(e, part, [d])))
      );
    };
    let prev = value(e.ops[0])!;
    const pair = (i: number) => {
      const v = value(e.ops[i + 1])!;
      const lists = [prev, v].map((x) => type(x).shape.length > 0);
      // Of a list and a scalar in a longer chain, the value is not the
      // conjunction of the pairs.
      if (e.nops > 2 && lists[0] !== lists[1])
        decline(e, 'a chain of three or more operands with a list');
      const p = close(prev, v);
      prev = v;
      return e.operator === 'NotApproxEqual' ? apply(e, 'Not', [p]) : p;
    };
    return lazily(e, false, pair(0), e.nops - 1, pair);
  };

  /** The Euclidean norm of the point `p` (a tuple of real or integer
   *  numbers): the square root of the sum of the squares of its elements. */
  const norm = (node: Expression, p: V): V => {
    const t = type(p);
    const n = t.shape[0];
    if (
      tuples.get(p) !== 0 ||
      t.shape.length !== 1 ||
      typeof n !== 'number' ||
      (t.lane !== 'real' && t.lane !== 'integer')
    )
      decline(node, 'the norm of a value that is not a point of numbers');
    const squares = Array.from({ length: n }, (_, k) => {
      const x = b.op('elem', [p, b.constant(k, 'integer')], scalarType(t.lane));
      return apply(node, 'Multiply', [x, x]);
    });
    const sum = squares.reduce((s, x) => apply(node, 'Add', [s, x]));
    return apply(node, 'Sqrt', [sum]);
  };

  /** `v` is a list of numbers (not a tuple). */
  const numbers = (v: V) => !tuples.has(v) && type(v).shape.length === 1;

  /** `f` of `given` point by point: a build over the lists of points among
   *  them (of one shape; on a target without run-time lengths, GLSL, the
   *  list written out through `lists.over()`, a `Map`), which reads their
   *  element at each index, and so
   *  under `Multiply` and `Divide` the element of a list of numbers of their
   *  length; a point and a scalar are read as they are. As in
   *  `resultType()`, a run-time length of the outer axis fits any length:
   *  two different lengths are an error of the interpreter that the static
   *  type does not show, and the build has the length of the first list of
   *  points. With no list of points (a point scaled by a list of numbers),
   *  the build is over the first list of numbers. */
  const eachPoint = (
    node: Expression,
    head: string,
    given: V[],
    f: (xs: V[]) => V
  ): V => {
    const first =
      given.find((v) => tuples.get(v) === 1) ?? given.find((v) => numbers(v))!;
    const shape = type(first).shape;
    const known = (x: Length) => (typeof x === 'number' ? x : constant(x.v));
    const fits = (
      [n, ...rest]: readonly Length[],
      [m, ...inner]: readonly Length[]
    ) =>
      same(rest, inner) &&
      (known(n) === undefined ||
        known(m) === undefined ||
        known(n) === known(m));
    for (const v of given) {
      const t = type(v);
      if (
        t.shape.length > 0 &&
        !(tuples.get(v) === 0 && t.shape.length === 1) &&
        !(tuples.get(v) === 1 && fits(t.shape, shape)) &&
        !(
          TUPLE_RULES[head] === 'scale' &&
          numbers(v) &&
          fits(t.shape, shape.slice(0, 1))
        )
      )
        decline(
          node,
          `\`${head}\` of a list of points and a value of another shape`
        );
    }
    const point = (k: V) =>
      f(
        given.map((v) =>
          tuples.get(v) === 1 || numbers(v) ? lists.listSource(v).at(k) : v
        )
      );
    const length = lists.listSource(first).length;
    // A target with no run-time length (GLSL) writes out a list of points
    // of a constant length, as a `Map` over it: the result is the list of
    // the values at each point, and the list of points is left to `dce`.
    if (!can.runtimeLengths && isFunction(node))
      return lists.over(
        node,
        { length, at: (k) => k },
        '',
        (_x, k) => point(k),
        false,
        node
      );
    const k = b.newValue(scalarType('integer'));
    return region('build', [length], [k], () => [point(k)], node)[0];
  };

  /** Whether `e` is the whole program: the root, or the body of a root
   *  function literal, inside a `Block` of one expression or not. */
  const wholeProgram = (e: Expression): boolean => {
    let r =
      isFunction(root, 'Function') && isLibrary(root) ? root.ops[0] : root;
    while (isFunction(r, 'Block') && r.nops === 1) r = r.ops[0];
    return r === e;
  };

  /** The value of `x` when it is an array (`lower-arrays.ts`), lowered
   *  only where its lowering has no effect that a second lowering would
   *  repeat: `x` of an array type, a name that holds an array or binds
   *  one, or a field of a record that holds an array. `undefined` for
   *  another `x`, which the caller lowers as before. */
  const arrayBase = (x: Expression, component = false): V | undefined => {
    const cells = arrayCells(x.type.type);
    // A second index after a gather of numbers reads the gathered list.
    // Leave the array to that lowering: constructing it here as well would
    // repeat its allocation and any effects in its source.
    // Expression cells have no tuple or color component either. Their
    // construction can still compile for a local integer array.
    if (
      component &&
      cells !== undefined &&
      (typeof cells === 'string' || (!cells.tuple && !cells.color))
    )
      return undefined;
    let array = cells !== undefined;
    if (!array && isSymbol(x)) {
      const k = lookup(x.symbol);
      array =
        k !== undefined
          ? type(k.binding.v).lane === 'array'
          : isMutableArray(own(x));
    }
    if (
      !array &&
      isFunction(x, 'Field') &&
      isSymbol(x.ops[0]) &&
      isString(x.ops[1])
    ) {
      const k = lookup(x.ops[0].symbol);
      const t = k === undefined ? undefined : type(k.binding.v);
      const j = t?.names?.indexOf(x.ops[1].string) ?? -1;
      array = j >= 0 && t!.fields![j].lane === 'array';
    }
    if (!array) return undefined;
    const v = value(x)!;
    return type(v).lane === 'array' ? v : undefined;
  };

  /** `Field(At(x, i), name)` (`k` a string) or `At(At(x, i), k)` of an array
   *  `x` of tuple cells: the one byte read (`lower-arrays.ts`); `undefined`
   *  for another node. */
  const tupleElement = (
    e: Fn,
    cell: Expression,
    k: number | string | undefined
  ): V | undefined => {
    if (!isFunction(cell, 'At') || cell.nops !== 2) return undefined;
    const a = arrayBase(cell.ops[0], true);
    // A field of a `color` cell that reads one byte; another field reads
    // the colour of the cell (`lower-colors.ts`), from the array lowered
    // here: a second lowering would repeat a construction
    // (`ArrayFrom(src, "color")[i].l`).
    if (a !== undefined && arrays.colorCells(a)) {
      if (typeof k !== 'string') return undefined;
      return (
        arrays.colorField(e, a, cell.ops[1], k) ??
        colors.field(e, arrays.at(cell, a), k)
      );
    }
    if (a === undefined || !arrays.tupleCells(a)) return undefined;
    if (k === undefined)
      decline(
        e,
        'an element of a tuple cell of an array at an index that is not a constant'
      );
    return arrays.element(e, a, cell.ops[1], k);
  };

  // A possibly out-of-range record read cannot supply a discharge.
  // Keep the first witness per scoped type, in either lowering order.
  // Without a nominal key, retain the conservative program-wide check.
  const recordReads = new Map<string | undefined, Expression>();
  const recordTests = new Map<string | undefined, Expression>();
  const checkRecord = (
    e: Expression,
    key: string | undefined,
    read: boolean
  ) => {
    const own = read ? recordReads : recordTests;
    if (own.has(key)) return;
    own.set(key, e);
    const other = read ? recordTests : recordReads;
    const conflict =
      key === undefined
        ? other.values().next().value
        : (other.get(key) ?? other.get(undefined));
    if (!conflict) return;
    const at = read ? e : conflict;
    const test = read ? conflict : e;
    decline(
      test,
      `\`${test.operator}\` of a record, in a program with ${at.toString()}, an element of a list of records at an index that can be out of range (compiled code does not read the absent record)`
    );
  };

  /** A numeric cell of a list of rows. The read checks both indices,
   *  including a missing row, before returning a number or NaN. */
  const cellAt = (g: V, lane: 'integer' | 'real', i: V, j: V): V =>
    b.op(
      lane === 'integer' ? 'rows.at.int' : 'rows.at',
      [g, i, j],
      scalarType(lane)
    );

  /** The result of a forward scan starting at 1, or its successor.
   *  The carried value either stays put or increases by one under a
   *  strict upper bound. Check the back edge, including the break flag,
   *  rather than assuming the source of a while loop has that form. */
  const scanInRange = (i: V, rows: number): boolean => {
    const incremented = (v: V) => {
      const d = b.defs.get(v);
      if (d?.op !== 'add.int') return;
      const [x, y] = d.args;
      return constant(y) === 1 ? x : constant(x) === 1 ? y : undefined;
    };
    const counter = incremented(i) ?? i;
    const loop = b.producers.get(counter);
    if (loop?.k !== 'loop' || !loop.passes) return false;
    const slot = loop.outs.indexOf(counter);
    if (constant(loop.init[slot]) !== 1) return false;
    const x = loop.body.params[slot + 1];
    const next = loop.body.yields[slot];
    const update = b.producers.get(next);
    if (update?.k !== 'if') return false;
    const k = update.outs.indexOf(next);
    if (update.then.yields[k] !== x || incremented(update.else.yields[k]) !== x)
      return false;
    const test = testOnPass(update.cond);
    if (test === undefined) return false;
    // Short-circuit And: a true result requires the first test.
    const guard = b.producers.get(test);
    const lt = b.defs.get(
      guard?.k === 'if' &&
        b.constants.get(guard.else.yields[guard.outs.indexOf(test)]) === false
        ? guard.cond
        : test
    );
    if (lt?.op !== 'lt' || lt.args[0] !== x) return false;
    const bound = lt.args[1];
    const d = b.defs.get(bound);
    const limit =
      d?.op === 'add.int'
        ? (constant(d.args[0]) ?? NaN) + (constant(d.args[1]) ?? NaN)
        : constant(bound);
    return (
      limit !== undefined &&
      Number.isSafeInteger(limit) &&
      limit >= 1 &&
      limit <= rows - (counter === i ? 0 : 1)
    );
  };

  /** `At(l, i)` of a list or a tuple `l` and a scalar index `i`. */
  const at = (e: Expression, l: V, i: V): V => {
    const t = type(l);
    if (isRecord(t)) return records.at(e, l, i);
    if (indexedSum(t)) {
      const position = constant(i);
      if (
        position === undefined ||
        !Number.isInteger(position) ||
        position === 0
      )
        decline(
          e,
          'a choice of tuples or lists requires a constant nonzero integer index'
        );
      const index = position > 0 ? position - 1 : position;
      const field = commonSumField(t, index);
      if (!field)
        decline(e, 'no common field at this position in every alternative');
      return b.op('sum.field', [l, b.constant(index, 'integer')], field);
    }
    if (t.variant || t.lane === 'sum' || t.lane === 'held') {
      if (t.shape.length !== 1 || !isSubLane(type(i).lane, 'real'))
        decline(e, 'a list of alternatives needs a single numeric index');
      const n = t.shape[0];
      const length = typeof n === 'number' ? n : constant(n.v);
      const element = elementType(t);
      const known = elementIndex(length, constant(i)) !== undefined;
      return b.op(
        'atu',
        [l, i],
        known ? element : { ...element, mayMiss: true }
      );
    }
    if (t.lane === 'record') {
      const n = t.shape[0];
      const length = typeof n === 'number' ? n : constant(n.v);
      if (elementIndex(length, constant(i)) === undefined) {
        checkRecord(e, t.nominal, true);
      }
    }
    const [n, k] = [t.shape[0], constant(i)];
    const flat = t.shape.length === 1 && !tuples.has(l);
    const points = tuples.get(l) === 1 && t.shape.length === 2;
    // Out of range, the interpreter gives NaN for a number or a complex
    // value, a point of NaN for a point and `Missing` for a boolean or a
    // list. On JavaScript, of booleans `atu` gives `undefined` and of real
    // points `atp` a point of NaN, the absent values of
    // `docs/COMPILATION-MODEL.md`; the other kinds decline (a read of an
    // absent row must not fail), as do GLSL, the interval mode and the
    // bigint mode. A proven row index reads the element directly. The one
    // exception for an unproved index is a row of numbers of stated lengths
    // where the `At` is the whole program (CE-1540): `atrow` gives
    // `undefined` there, and no operation reads it, so that none can fold
    // it away (`Length` of the row is a constant, a discharge reads a list
    // as present). The `fold` pass makes a constant index in range an
    // element (of colours, `admits()` declines the rest).
    if (
      (t.lane === 'boolean' || t.lane === 'complex' || t.shape.length > 1) &&
      !(
        typeof n === 'number' &&
        k !== undefined &&
        Number.isInteger(k) &&
        k !== 0 &&
        Math.abs(k) <= n
      )
    ) {
      if (
        can.fullRuntime &&
        !tuples.has(l) &&
        t.shape.length === 2 &&
        isSubLane(t.lane, 'real') &&
        typeof n === 'number'
      ) {
        for (const frame of frames) {
          const r = frame.range;
          if (r?.index === i && r.last <= n)
            return lists.listSource(l).at(r.offset);
        }
        if (scanInRange(i, n)) {
          const offset = apply(e, 'Subtract', [i, b.constant(1, 'integer')]);
          return lists.listSource(l).at(offset);
        }
      }
      // The bigint mode: a row of a list of lists of integers is `at`,
      // whose index out of range is the pole `NaN` (README, "The `bigint`
      // mode"), where the read is sure to run: the row is the whole
      // program, so the result reads it, or `atCall()` lowers the read of
      // one element of it (`elementRows`). Elsewhere a reader of the row
      // that reads no element of it (`Length`, `IsMissing`) would let `dce`
      // remove the read, and give the value of a present row: the row
      // declines, as above.
      if (
        can.numbers === 'bigint' &&
        t.lane === 'integer' &&
        !tuples.has(l) &&
        (wholeProgram(e) || elementRows.has(e))
      ) {
        unprovedRows.add(e);
        return apply(e, 'At', [l, i]);
      }
      const reals = points && isSubLane(t.lane, 'real');
      const booleans = flat && t.lane === 'boolean';
      if (
        can.fullRuntime &&
        !tuples.has(l) &&
        isSubLane(t.lane, 'real') &&
        t.shape.length > 1 &&
        t.shape.slice(1).every((m) => typeof m === 'number') &&
        wholeProgram(e)
      )
        return apply(e, ofOp('atrow'), [l, i]);
      if (!can.fullRuntime || !(reals || booleans))
        decline(
          e,
          'an index that can be out of range, of a list of booleans, of complex numbers or of lists'
        );
      if (reals)
        return apply(e, ofOp('atp'), [
          l,
          i,
          b.constant(t.shape[1] as number, 'integer'),
        ]);
      return apply(e, ofOp('atu'), [l, i]);
    }
    // Of strings on JavaScript (CE-1556): at a constant index in range of
    // a constant length the element (`text.elem`), else `text.at`, whose
    // `undefined` out of range only a discharge or the result reads
    // (`stringListRefusal()` of `index.ts`).
    if (flat && t.lane === 'string' && can.records) {
      const j = elementIndex(n, k);
      return j === undefined
        ? apply(e, ofOp('text.at'), [l, i])
        : apply(e, ofOp('text.elem'), [l, b.constant(j, 'integer')]);
    }
    return apply(e, 'At', [l, i]);
  };

  /** The bigint mode: the rows `At(m, i)` whose element `atCall()` is
   *  lowering (`At(At(m, i), j)`), and the rows that `at()` read at an
   *  index not proved in range, which `value()` does not keep for an equal
   *  node. */
  const elementRows = new Set<Expression>();
  const unprovedRows = new Set<Expression>();

  /** The bigint mode: the element `At(m, i, j)` at the row `ix` and the
   *  column `jx` of the matrix of integers `mx`, as `At(At(m, i), j)` at
   *  any two integer indices, of the interpreter's value, also where `i`
   *  is not proved in range: the row read is `at` (`_SYS.bat`), whose
   *  index out of range is the pole `NaN`, and the element read reads the
   *  row, so `dce` keeps the row read (README, "Matrices"). Of a list of
   *  rows of integers (the lane `rows`, a matrix of a run-time size
   *  included), the element read of the lane (`rows.at.int`), of the same
   *  value. `undefined` for other operands, which the caller declines. */
  const matrixElement = (
    e: Fn,
    mx: Expression,
    ix: Expression,
    jx: Expression
  ): V | undefined => {
    if ([ix, jx].some((x) => isFunction(x, '_IndexSpan'))) return undefined;
    const m = wholeRows(mx);
    const { shape, lane } = type(m);
    const rows = lane === 'rows' && rowsElements.get(m) === 'integer';
    if (!rows && (shape.length !== 2 || lane !== 'integer' || tuples.has(m)))
      return undefined;
    const [i, j] = [value(ix)!, value(jx)!];
    const index = (v: V) =>
      type(v).shape.length === 0 && type(v).lane === 'integer';
    if (!index(i) || !index(j)) return undefined;
    if (rows) return cellAt(m, 'integer', i, j);
    return at(e, apply(e, 'At', [m, i]), j);
  };

  /** The `List` and `Tuple` nodes of the value of a free name that the
   *  engine holds as those literals (`captured()`; CE-1906): the
   *  interpreter reads that literal where the program reads the name, so
   *  they are listed as the literals of the program are. */
  const capturedLiterals = new Set<Expression>();
  /** Whether `e` is a literal that the interpreter holds as written: a node
   *  of the program, or of the literal value of a free name. */
  const heldLiteral = (e: Expression): boolean =>
    readers.has(e) || capturedLiterals.has(e);

  /** `v`, the value of `e`. A `List` or a `Tuple` that is not a node of
   *  the program (the elements of a `Range` of constants, as a literal) can
   *  share its value with a literal of the program of the same structure
   *  (the memo): the value is not listed then (`Listed`; CE-1652, step 5). */
  const unlisted = (e: Expression, v: V | undefined): V | undefined => {
    if (
      v !== undefined &&
      isFunction(e) &&
      (e.operator === 'List' || e.operator === 'Tuple') &&
      !heldLiteral(e)
    )
      cx.listed.set(v, false);
    return v;
  };

  // Sum values (`IRType.arms`; CE-2563; README, "Sum values"). A value
  // whose type is known only when the code runs is read only where the
  // program moves it (an arm, the value of a block, a local, an argument,
  // the value of a function), returns it or tests its type. Two checks
  // refuse every other read:
  // - `value()` declines a node whose value is a sum, unless the reader
  //   admitted that node just before (`moved()`, `passed()`);
  // - `sumGuard()` declines an instruction that reads a sum, other than a
  //   move and the operations `sum.*`.
  // `sumRead`: the node admitted for the next `value()`. `sumAdmitted`:
  // whether each node being lowered was admitted, innermost last.
  let sumRead: Expression | undefined;
  // Only the initializer itself can bind a folded value.
  let treeInitializer: Expression | undefined;
  // List operators admit a list of sums. Length and indexing can also
  // read a choice of present positional tuples and lists.
  let sumListRead: Expression | undefined;
  const listOperand = (x: Expression): Expression => {
    sumListRead = x;
    return x;
  };
  const sumAdmitted: boolean[] = [];
  const sumNodes: Expression[] = [];
  /** `x`, whose value the caller reads even when it is a sum. */
  const moved = (x: Expression): Expression => {
    sumRead = x;
    return x;
  };
  const initializer = (x: Expression): Expression => {
    treeInitializer = x;
    return moved(x);
  };
  /** `x`, whose value is the value of the node being lowered: admitted
   *  when that node is. */
  const passed = (x: Expression): Expression => {
    if (sumAdmitted[sumAdmitted.length - 1] === true) sumRead = x;
    return x;
  };
  const sumDecline = (e: Expression, t: IRType, how: string): never =>
    decline(
      e,
      t.shape.length > 0
        ? `a list of type \`${typeToString(t, -1)}\` ${how}: ` +
            'select an element and test its type first'
        : `a value of type \`${typeToString(t, -1)}\`, known only when the ` +
            `code runs, ${how}: test its type first ` +
            `(\`if v is ${typeToString(t.arms!.at(-1)!, -1)} { … }\`)`
    );
  b.check = (i: Instr): void => {
    const sum = (v: V) => type(v).lane === 'sum';
    const at = sumNodes[sumNodes.length - 1] ?? root;
    const refuse = (v: V | undefined, how: string) => {
      if (v !== undefined) sumDecline(at, type(v), how);
    };
    if (i.k === 'op') {
      if ((i.op === 'atu' || i.op === 'elem') && sum(i.args[0])) {
        refuse(i.args.slice(1).find(sum), 'used as an index');
        return;
      }
      if (!i.op.startsWith('sum.'))
        refuse(i.args.find(sum), `read by the operation \`${i.op}\``);
    } else if (i.k === 'list') {
      // A positional tuple or dictionary can store a present sum in a
      // field of its own. A list of sums has a separate element layout.
      const out = type(i.out);
      if (isRecord(out) && out.nominal === undefined) {
        refuse(
          i.args.find(
            (v, k) =>
              sum(v) &&
              (out.fields?.[k]?.lane !== 'sum' ||
                type(v).shape.length !== 0 ||
                type(v).mayMiss)
          ),
          'in a record field'
        );
      } else if (!sum(i.out) || out.shape.length !== 1)
        refuse(i.args.find(sum), 'in a list or a tuple');
    } else if (i.k === 'loop') {
      // A seeded fold can move one present sum through the loop. The
      // parameter and result share the checked layout of reduceValue().
      if (i.outs.length === 1 && sum(i.outs[0])) {
        const t = type(i.outs[0]);
        if (
          can.sumValues &&
          isFunction(at, 'Reduce') &&
          at.nops === 3 &&
          t.shape.length === 0 &&
          !t.mayMiss &&
          type(i.body.params[1]) === t &&
          [i.init[0], i.body.yields[0]].every(
            (v) =>
              !type(v).mayMiss &&
              !tuples.has(v) &&
              (type(v).shape.length === 0 || plainList(v)) &&
              isSubType(type(v), t, constant)
          )
        )
          return;
        sumDecline(at, t, 'carried by a loop');
      }
      refuse([...i.init, ...i.body.yields].find(sum), 'carried by a loop');
    } else if (i.k === 'region') {
      // A filter yields a boolean predicate and the original element.
      // Only the element may be a sum, just as in a build.
      const ys = i.regions[0].yields;
      if (
        ((i.op === 'build' && ys.length === 1) ||
          ((i.op === 'filter' || i.op === 'filter.prefix') &&
            ys.length === 2 &&
            type(ys[0]).lane === 'boolean')) &&
        type(ys.at(-1)!).shape.length === 0
      ) {
        refuse(i.args.find(sum), 'used as a length');
        return;
      }
      refuse(
        [...i.args, ...i.regions.flatMap((r) => r.yields)].find(sum),
        'made at each element of a list'
      );
    }
  };

  /** Lower `e`. With `want` false its value is not used (a statement).
   *  `entryResult` admits tagged dictionaries at the return site, and a
   *  sum. */
  const value = (
    e: Expression,
    want = true,
    expected?: Expected,
    entryResult = false
  ): V | undefined => {
    // Only constructors and operators that pass their result through
    // depend on an expected type. Keep sharing all other expressions.
    if (!can.dynamicLists) expected = undefined;
    const recursive =
      typeof expected === 'object' && expected.kind === 'held-list'
        ? expected
        : undefined;
    const tree = recursive?.single ? recursive.elements : undefined;
    if (expected !== undefined) {
      switch (e.operator) {
        case 'List':
          break;
        case 'Tuple':
          if (recursive) expected = undefined;
          break;
        case 'Join':
        case 'ListJoin':
          // Join concatenates stacks before folding the result as one child.
          if (tree) {
            expected = { kind: 'held-list', elements: tree };
            break;
          }
        // fall through
        case 'Block':
        case 'Typed':
        case 'If':
        case 'Which':
          // A type with no flat lane must leave the existing inference
          // for rows and mixed shapes alone.
          if (!recursive && contextualLane(expected) === undefined)
            expected = undefined;
          break;
        default:
          expected = undefined;
      }
    }
    const bindingTree = treeInitializer === e;
    treeInitializer = undefined;
    const listRead = sumListRead === e;
    sumListRead = undefined;
    const admitted = entryResult || sumRead === e;
    sumRead = undefined;
    sumAdmitted.push(admitted || listRead);
    sumNodes.push(e);
    const first = b.types.length;
    let v: V | undefined;
    try {
      v = valueOfNode(e, want, entryResult, expected);
    } finally {
      sumAdmitted.pop();
      sumNodes.pop();
    }
    // The two sides of a conditional must already have the folded
    // type when they join. An existing scalar keeps its presence flag.
    if (
      tree &&
      v !== undefined &&
      (type(v).lane !== 'held' || type(v).shape.length !== 0)
    ) {
      if (!fitsHeldCell(tree, type(v), constant(v)))
        decline(e, 'a value outside the declared recursive type');
      return b.op('tree.fold', [v], { lane: 'held', shape: [], proven: tree });
    }
    if (
      v !== undefined &&
      type(v).lane === 'held' &&
      !entryResult &&
      !(bindingTree && type(v).shape.length === 0 && !type(v).mayMiss) &&
      !recursive
    ) {
      // Outside an initializer, return or checked constructor, only an
      // accessor of the known outer shape can read a folded value.
      const parent = sumNodes.at(-1);
      const reads = type(v).shape.length
        ? [
            'At',
            'First',
            'Second',
            'Third',
            'Last',
            'Rest',
            'Take',
            'Drop',
            'Length',
          ]
        : ['AssertPresent', 'IsMissing'];
      if (
        !parent ||
        !isFunction(parent) ||
        parent.ops[0] !== e ||
        !reads.includes(parent.operator) ||
        !isLibrary(parent)
      )
        decline(e, 'an unsupported read of an immutable recursive value');
    }
    if (v !== undefined && type(v).lane === 'sum') {
      if (!admitted && !(listRead && type(v).shape.length === 1)) {
        const parent = sumNodes.at(-1);
        if (
          !listRead ||
          !indexedSum(type(v)) ||
          !parent ||
          !['Length', 'At', 'First', 'Second', 'Third', 'Last'].includes(
            parent.operator
          )
        )
          sumDecline(e, type(v), 'read by an operator');
      }
      // Only the producer can supply evidence valid on every path. A
      // reference to an earlier value may be narrower on this path alone.
      if (v >= first) {
        const t = e.type.type;
        const known = type(v).proven;
        if (
          !isUntyped(t) &&
          (known === undefined || (t !== known && isSubtype(t, known)))
        )
          b.types[v] = { ...type(v), proven: t };
      }
    }
    return v;
  };
  const valueOfNode = (
    e: Expression,
    want: boolean,
    entryResult: boolean,
    expected?: Expected
  ): V | undefined => {
    // A list operand of an integrand integrated element by element: its
    // element at the index of the loop (`elementIntegral()`).
    const element = elementLeaves.get(e);
    if (element !== undefined) return element;
    // A name is admitted by `symbol()`; another node here, and the node
    // that passes its value on (`rowsNode`) by its handler.
    const admitted = !isSymbol(e) && rowsRead === e;
    if (!isSymbol(e)) rowsRead = undefined;
    rowsNode = admitted ? e : undefined;
    // A shared literal can occur at two different expected types. Reuse
    // requires the very same type, including any bound alias references.
    // The root `Tuple` is lowered where it is (`rootParts`), and a literal
    // at a parameter of the lane `rows` (`rowsArgument()`) is of that lane
    // there only: its value is not shared with an equal node elsewhere.
    const shared =
      want &&
      !entryResult &&
      isFunction(e) &&
      e !== rootTuple &&
      facts(e).writes.size === 0 &&
      // The lexical captures of a helper can change on each pass of an
      // unrolled loop. savedReads only sees the arguments at a call site.
      !facts(e).localCall &&
      !lists.isRowsArgument(e);
    const id = shared ? idOf(e) : 0;
    if (shared) {
      const m = memo.get(id);
      if (
        m !== undefined &&
        m.expected === expected &&
        b.isOpen(m.region) &&
        reusable(m)
      ) {
        const tests = m.tests;
        if (tests !== undefined)
          testNodes(e).forEach((x, i) =>
            tests[i] === undefined
              ? typeTests.delete(x)
              : typeTests.set(x, tests[i])
          );
        // The tests of a sum too (`sumTests`): the names are bound to the
        // same values (`m.reads`).
        const sumsOf = m.sums;
        if (sumsOf !== undefined)
          testNodes(e).forEach((x, i) =>
            sumsOf[i] === undefined
              ? sumTests.delete(x)
              : sumTests.set(x, sumsOf[i])
          );
        rowsNode = undefined;
        return unlisted(e, wholeOnly(e, m.v, admitted));
      }
    }
    const region = b.current();
    const effects = b.effects;
    const scope = isFunction(e) ? e.localScope : undefined;
    if (scope !== undefined) scopes.push(scope);
    let v: V | undefined;
    try {
      v = wholeOnly(e, node(e, want, entryResult, expected), admitted);
    } finally {
      if (scope !== undefined) scopes.pop();
      rowsNode = undefined;
    }
    const lane = v === undefined ? undefined : type(v).lane;
    if (
      can.numbers === 'bigint' &&
      (lane === 'real' || lane === 'complex' || lane === 'color')
    )
      decline(
        e,
        `a ${lane} value: the bigint mode computes integers and booleans only`,
        BIGINT_LANE
      );
    if (lane === 'string' && !can.records)
      decline(e, 'a string: text compiles on javascript only');
    // A row read at an index not proved in range (`unprovedRows`) is
    // admitted for the reader that `at()` saw, and is not the value of an
    // equal node under another reader.
    if (
      shared &&
      v !== undefined &&
      b.effects === effects &&
      !unprovedRows.has(e)
    ) {
      const nodes = testNodes(e);
      const tests = nodes.map((x) => typeTests.get(x));
      const sumsOf = nodes.map((x) => sumTests.get(x));
      memo.set(id, {
        expected,
        v,
        region,
        reads: savedReads(e),
        tests: tests.some((x) => x !== undefined) ? tests : undefined,
        sums: sumsOf.some((x) => x !== undefined) ? sumsOf : undefined,
      });
    }
    return unlisted(e, v);
  };

  /** `e` and the operands of its `And`, `Or` and `Not`, in preorder: the
   *  nodes that `typeDecided()` reads. */
  const testNodes = (e: Expression, out: Expression[] = []): Expression[] => {
    out.push(e);
    if (isFunction(e) && ['And', 'Or', 'Not'].includes(e.operator))
      for (const x of e.ops) testNodes(x, out);
    return out;
  };

  /** The binding of the name `c`. The first read of a tuple input read
   *  part by part (`tupleParts()`) makes its binding (`input()`). */
  const partsOwner = (c: Expression & { symbol: string }) => {
    if (
      lookup(c.symbol) === undefined &&
      tupleParts(c.type.type, cx.wide) !== undefined
    ) {
      partsRead = c;
      symbol(c, true);
    }
    return lookup(c.symbol);
  };

  /** The factors of `x` where it is a decomposition of a matrix
   *  (`DECOMPOSITION_HEADS`), each a matrix; `undefined`, with `x` not
   *  lowered, for another `x`. */
  const factorsOf = (x: Expression): V[] | undefined =>
    isFunction(x) &&
    DECOMPOSITION_HEADS.includes(x.operator) &&
    isLibrary(x) &&
    handled(x) === undefined
      ? matrices.decomposition(x)
      : undefined;

  /** `At(c, k)` (`e`) where `c` is read part by part, `k` the index from 1
   *  (from the end when negative), `undefined` when it is not a constant
   *  integer. A tuple input whose parts have different lanes
   *  (`tupleParts()`) or a tuple of tuples (`loop()`) is read at a constant
   *  index in range only. Of a `Tuple` literal at such an index, each part
   *  is lowered in order, as the interpreter evaluates them, and the value
   *  is the part `k`: its shape is settled whatever the shapes of the other
   *  parts. `undefined` for another `c` or another index of a literal. */
  const part = (
    e: Expression,
    c: Expression,
    k: number | undefined
  ): V | undefined => {
    if (isFunction(c, 'Tuple')) {
      const j = elementIndex(c.nops, k);
      if (j === undefined) return undefined;
      return c.ops.map((op) => value(op)!)[j];
    }
    const factors = factorsOf(c);
    if (factors !== undefined) {
      const j = elementIndex(factors.length, k);
      if (j === undefined)
        decline(
          e,
          '`At` of a decomposition at an index that is not a constant in range'
        );
      return factors[j];
    }
    if (!isSymbol(c)) return undefined;
    const owned = partsOwner(c);
    const parts = owned?.binding.parts;
    if (parts === undefined) return undefined;
    const what =
      owned!.binding.role === 'input'
        ? 'a tuple whose parts have different lanes'
        : 'a tuple of tuples';
    if (k === undefined && owned!.binding.role === 'input') {
      const v = listPartAt(e, parts);
      if (v !== undefined) return v;
    }
    if (k === undefined || !Number.isInteger(k))
      decline(e, `\`At\` of ${what} at an index that is not a constant`);
    const j = elementIndex(parts.length, k);
    if (j === undefined)
      decline(e, `\`At\` of ${what} at an index out of range`);
    return parts[j];
  };

  /** `x` is a `List` of the arguments of a rest parameter (a record of the
   *  head `List`, `IRType.head`): `ListFrom` of the arguments, a name bound
   *  to such a `List`, or `DeleteAt`, `Rest` or `Most` of one (CE-2082).
   *  Decided without lowering `x`, so that `argumentList()` lowers it
   *  once. */
  const isArgumentList = (x: Expression): boolean => {
    if (isSymbol(x)) {
      const v = lookup(x.symbol)?.binding.v;
      return v !== undefined && isRecord(type(v)) && type(v).head === 'List';
    }
    if (
      isFunction(x, 'ListFrom') &&
      x.nops === 1 &&
      isSymbol(x.ops[0]) &&
      isLibrary(x)
    ) {
      const v = lookup(x.ops[0].symbol)?.binding.v;
      return (
        v !== undefined &&
        isRecord(type(v)) &&
        (type(v).head === 'Tuple' || type(v).head === 'List')
      );
    }
    return (
      ((isFunction(x, 'DeleteAt') && x.nops === 2) ||
        ((isFunction(x, 'Rest') || isFunction(x, 'Most')) && x.nops === 1)) &&
      isLibrary(x) &&
      isArgumentList(x.ops[0])
    );
  };

  /** The value of `x` when it is a `List` of the arguments of a rest
   *  parameter (`isArgumentList()`); `undefined`, with `x` not lowered,
   *  for another `x`. */
  const argumentList = (x: Expression): V | undefined =>
    isArgumentList(x) ? value(x) : undefined;

  /** `DeleteAt(l, i)`, `Rest(l)` or `Most(l)` (`e`) of the `List` `l` of
   *  the arguments of a rest parameter (`argumentList()`): the `List` of
   *  its fields other than the field `j` (from 0), or of all its fields
   *  when `j` is `null` (`Rest` and `Most` of an empty list). The fields
   *  can be of several types, so `DeleteAt` is at a constant integer index
   *  in range (from 1, or from the end when negative): `j` is `undefined`
   *  for another index, which declines (the interpreter leaves `DeleteAt`
   *  unevaluated out of range). */
  const deleteArgument = (
    e: Expression,
    l: V,
    j: number | null | undefined
  ): V => {
    const t = type(l);
    if (j === undefined)
      decline(
        e,
        '`DeleteAt` of the arguments of a rest parameter at an index that is not a constant in range'
      );
    const kept = t.fields!.map((_, k) => k).filter((k) => k !== j);
    const fields = kept.map((k) => t.fields![k]);
    const marks =
      t.marks === undefined ? undefined : kept.map((k) => t.marks![k]);
    // Read the fields through the same path as At. It recovers carried
    // lengths and represents a zero-length field by an empty build.
    const r = b.list(
      kept.map((k) => records.field(e, l, k)),
      { ...t, fields, marks }
    );
    const listed = listedOf(cx, l);
    cx.listed.set(
      r,
      Array.isArray(listed) ? kept.map((k) => listed[k] ?? false) : listed
    );
    return r;
  };

  /** `At(T, i)` (`e`) of a tuple input `T` read part by part whose parts
   *  `parts` are all flat lists of reals or integers
   *  (`tuple<list<integer>, list<integer>>`), at an index `i` known at run
   *  time, from 1 or from the end when negative: a conditional over the
   *  parts, whose arms are lists of two lengths (`branch()`). Out of range
   *  the row is absent, as the interpreter's `Missing`: a list of no
   *  element whose `Length` is NaN (`rowLengths`), as `At(g, i)` of a
   *  `list<list<integer>>` input. `undefined` for other parts. */
  const listPartAt = (e: Expression, parts: readonly V[]): V | undefined => {
    if (
      !isFunction(e, 'At') ||
      e.nops !== 2 ||
      !can.dynamicLists ||
      !parts.every((p) => {
        const t = type(p);
        return (
          t.shape.length === 1 &&
          !tuples.has(p) &&
          (t.lane === 'integer' || t.lane === 'real')
        );
      })
    )
      return undefined;
    const i = scalar(e.ops[1]);
    if (!isSubLane(type(i).lane, 'real'))
      decline(e.ops[1], 'an index that is not a number');
    const n = parts.length;
    const lane = parts.some((p) => type(p).lane === 'real')
      ? 'real'
      : 'integer';
    const index = (j: number) => b.constant(j, 'integer');
    // The absent row: a build of no element, whose count is a value of its
    // own, so that `rowLengths` names this row only.
    const absent = (): V => {
      const count = b.newValue(scalarType('integer'));
      b.emit({ k: 'const', out: count, value: { lane: 'integer', value: 0 } });
      const k = b.newValue(scalarType('integer'));
      const row = region(
        'build',
        [count],
        [k],
        () => [b.constant(0, lane)],
        e
      )[0];
      rowLengths.set(count, b.constant(NaN, 'integer'));
      return row;
    };
    const pick = (j: number): V =>
      j === n
        ? absent()
        : branch(
            e,
            apply(e, 'Or', [
              apply(e, 'Equal', [i, index(j + 1)]),
              apply(e, 'Equal', [i, index(j - n)]),
            ]),
            () => parts[j],
            () => pick(j + 1),
            true
          )!;
    return pick(0);
  };

  const scalar = (e: Expression): V => {
    const v = value(e)!;
    if (type(v).shape.length > 0)
      decline(e, 'a list where a scalar is required');
    if (type(v).lane === 'record')
      decline(e, 'a record where a scalar is required');
    return v;
  };

  /** The value of `e`, where a name of the lane `rows` may be read whole
   *  (`symbol()`). */
  const wholeRows = (
    e: Expression,
    expected?: Expected,
    entryResult = false
  ): V => {
    rowsRead = e;
    try {
      // A matrix of run-time size is read as its rows where a value of the
      // lane `rows` is read whole (a reader of the rows, a local, an arm,
      // the result).
      const v = value(e, true, expected, entryResult)!;
      if (
        can.fullRuntime &&
        isFunction(e, 'Field') &&
        rowsLaneOf(e) !== undefined &&
        !isFreeMatrix(e.type.type)
      ) {
        const lane = records.tableLane(type(v));
        if (lane !== undefined) {
          const rows = b.op('rows.record', [v], scalarType('rows'));
          rowsParams.add(rows);
          rowsElements.set(rows, lane);
          return rows;
        }
      }
      return freeMatrix(v) ? rowsOfMatrix(v) : v;
    } finally {
      rowsRead = undefined;
    }
  };

  /** `v` is a matrix whose rows have a run-time length: a list of rank 2 of
   *  reals or integers, no list of points, whose second length is a
   *  value. */
  const freeMatrix = (v: V): boolean => {
    const t = type(v);
    return (
      t.shape.length === 2 &&
      typeof t.shape[1] === 'object' &&
      (t.lane === 'real' || t.lane === 'integer') &&
      !tuples.has(v)
    );
  };

  /** The list of rank 2 `v` of reals or integers as a value of the lane
   *  `rows` (`rows.of`): the same array of arrays, whose count and whose
   *  row length are its two lengths, and which `asMatrix()` reads as `v`
   *  again (`matrixOf`). */
  const rowsOfMatrix = (v: V): V => {
    const made = rowsFrom.get(v);
    if (made !== undefined) return made;
    const t = type(v);
    const [n, w] = t.shape.map((x) =>
      typeof x === 'number' ? b.constant(x, 'integer') : x.v
    );
    const out = b.op('rows.of', [v], scalarType('rows'));
    rowsParams.add(out);
    rowsElements.set(out, t.lane as 'integer' | 'real');
    matrixOf.set(out, v);
    rowCounts.set(out, n);
    rowWidths.set(out, w);
    return out;
  };

  /** The node whose value `value()` admits whole (`wholeRows()`) while it
   *  is lowered: a `Block`, an `If`, a `Which`, a `Coalesce` or a `Typed`
   *  passes the admission on to the operand that gives its value
   *  (`passesWhole()`). */
  let rowsNode: Expression | undefined;

  /** Whether the handler of `e` lowers the operand that gives its value
   *  with `wholeRows()`: `e` is admitted whole, read before the handler
   *  lowers any operand. */
  const passesWhole = (e: Expression): boolean => {
    const whole = rowsNode === e;
    rowsNode = undefined;
    return whole;
  };

  /** `v`, the value of the node `e` other than a name (`symbol()` checks a
   *  name): a value of the lane `rows` that the program made (`rowsParams`)
   *  is read whole only where `wholeRows()` admits it (`admitted`).
   *  Elsewhere it is read as a matrix where its rows have one length
   *  (`asMatrix()`), and declines otherwise. */
  const wholeOnly = (
    e: Expression,
    v: V | undefined,
    admitted: boolean
  ): V | undefined => {
    if (v !== undefined && !admitted && !isSymbol(e) && rowsParams.has(v))
      return (
        asMatrix(e, v) ??
        decline(
          e,
          'a list of lists of run-time length read whole other than by a reader of its rows (`Map`, `Filter`, `Length`, `Count`, `At`, `Flatten`, `FlatMap`, `Reduce`, `Fold`), as the result, as the value of a local, or as an argument of a parameter of that type'
        )
      );
    return v;
  };

  /** The value `v` of the lane `rows` as a list of rank 2, where its rows
   *  have one length (`rowWidths`) and its elements are reals or integers:
   *  the matrix that it reads (`matrixOf`), or the same array of arrays
   *  with its number of rows and the length of its rows as its two lengths
   *  (`rows.matrix`). `undefined` for another value, whose rows can have
   *  different lengths. */
  const asMatrix = (site: Expression, v: V): V | undefined => {
    const [w, lane] = [rowWidths.get(v), rowsElements.get(v)];
    if (w === undefined || lane === undefined) return undefined;
    const matrix = matrixOf.get(v);
    if (matrix !== undefined) return matrix;
    const n =
      rowCounts.get(v) ?? b.op('rows.count', [v], scalarType('integer'));
    const [out] = region(
      lane === 'integer' ? 'rows.matrix.int' : 'rows.matrix',
      [v, n, w],
      [],
      () => [],
      site
    );
    // `v` is visible wherever `out` is: its rows are `v` (`rowsOfMatrix()`).
    rowsFrom.set(out, v);
    return out;
  };

  /** A row selected by At or a fixed-position accessor. Preserve the
   *  distinction between an absent row and a present empty row. */
  const readRow = (e: Fn, rows: Rows, index?: V): V => {
    const s = rows.source();
    const i = index ?? scalar(e.ops[1]);
    const k = elementIndex(constant(s.length), constant(i));
    if (k !== undefined)
      return rows.groups?.[k] ?? s.at(b.constant(k, 'integer'));
    if (rows.row === undefined)
      decline(
        e,
        `\`${e.operator}\` of a \`Chunk\` or a \`Partition\` whose rows can have different lengths, at an index other than a constant in range of a constant count`
      );
    if (!isSubLane(type(i).lane, 'real'))
      decline(e.ops[1], 'an index that is not a number');
    const r = rows.row(i);
    const n = type(r.row).shape[0];
    if (typeof n !== 'number') rowLengths.set(n.v, r.length);
    return r.row;
  };

  let lowered = 0;
  // Only a direct Map has one reader. A local can share its list.
  const readMap = (e: Fn, index: number): V | undefined => {
    const map = e.ops[0];
    if (
      !can.fullRuntime ||
      !isFunction(map, 'Map') ||
      map.nops !== 2 ||
      !isLibrary(map) ||
      map.localScope ||
      options.vars?.includes('Map') ||
      !map.type.matches('list<number | boolean>')
    )
      return undefined;
    return lists.build(map, map.ops[1], map.ops[0], false, {
      index,
      at: (list) => at(e, list, b.constant(index, 'integer')),
    });
  };

  // Only the final literal of a factory called directly at the entry
  // can leave the program as a JavaScript function.
  let returnedVector: Fn | undefined;
  // The call of a local function that `loopTest()` runs in place, as the test
  // of its loop.
  const localCalls = new WeakMap<
    Fn,
    { owner: Frame; literal: Fn; captures: Map<string, Binding> }
  >();
  const node = (
    e: Expression,
    want: boolean,
    entryResult: boolean,
    expected?: Expected,
    captures?: Map<string, Binding>
  ): V | undefined => {
    if (++lowered > NODE_LIMIT)
      decline(root, `more than ${NODE_LIMIT} nodes to lower`);
    // A number literal, or a structural `Rational(p, q)` of the library: the
    // number `p/q` (`exactRational()`, CE-1499).
    const n = literalNumber(e);
    if (n !== undefined)
      return (
        number(
          n,
          can.numbers === 'interval' ? literalUlps(n.numericValue) : undefined
        ) ?? decline(e, 'a complex number with an infinite part')
      );
    if (isSymbol(e)) return symbol(e, want);
    if (isString(e)) return b.constant(e.string, 'string');
    if (isFunction(e)) lists.readsWhole(e);
    if (isDictionary(e)) return records.dictionary(e);
    // An array that a value of a name holds: a reference of the program.
    if (isMutableArray(e)) return arrays.ref(e);
    if (isObject(e)) return objects.ref(e);
    if (!isFunction(e))
      decline(
        e,
        'not a number, a symbol, a string, a dictionary or a function'
      );
    // An invalid sub-expression (`Sin(Tuple(w))` of a vector `w`): the
    // interpreter has no value for it.
    if (e.operator !== 'Error' && e.type.type === 'error')
      decline(
        e,
        'a sub-expression of the static type error (an error of the canonical form)',
        STATIC_TYPE_ERROR
      );
    if (options.vars?.includes(e.operator) === true)
      decline(e, `a call of the vars name \`${e.operator}\``);
    // The interval mode: a pure node whose type is the value `true` or
    // `false` (`Equal(x, x)`, `(x + 1)^2 < 0` of a real `x`) is that
    // verdict, the rule of the earlier interval target.
    const claim = e.type.type;
    if (
      can.numbers === 'interval' &&
      typeof claim === 'object' &&
      claim.kind === 'value'
    )
      if (typeof claim.value === 'boolean' && e.isPure === true)
        return b.constant(claim.value, 'boolean');
    const helper = localCalls.get(e);
    if (helper && frames.includes(helper.owner)) {
      const call = ce.function('Apply', [helper.literal, ...e.ops]);
      if (
        !isFunction(call, 'Apply') ||
        call.op1 !== helper.literal ||
        call.nops !== e.nops + 1 ||
        e.ops.some((x, i) => x !== call.ops[i + 1])
      )
        decline(e, 'a local call that changes when boxed as Apply');
      return node(call, want, entryResult, expected, helper.captures);
    }
    // `f(x)` whose head is a name of type `any`: the product when the
    // argument of the parameter `f` is a number, and the call or the product
    // that the value of the variable `f` makes now.
    if (isUndecidedJuxtaposition(e) && isSymbol(e.op1)) {
      const head = bound(e.op1.symbol);
      if (
        head !== undefined
          ? widensTo(type(head).lane, 'complex')
          : e.op1.value !== undefined
      )
        return node(
          head === undefined
            ? decidedJuxtaposition(ce, e.ops)
            : decidedJuxtaposition(ce, e.ops, false),
          want,
          entryResult,
          expected,
          captures
        );
    }
    const direct = namedCall(e);
    if (direct !== undefined) return node(direct, want, entryResult, expected);
    const user = callbackBinding(e) ?? userBinding(e);
    // The value kind `enclosure`: a call that the kind cannot lower
    // declines (`enclosureRefusal()`).
    if (can.numbers === 'interval') {
      const refused = enclosureRefusal(
        e,
        user !== undefined ||
          fns.recursive(e) ||
          (!created.has(e) && hasOwnLowering(e.operator, e.operatorDefinition))
      );
      if (refused !== undefined) decline(e, refused);
    }
    // A protocol method: the implementation that the
    // interpreter selects for every value of its type (`lower-protocols.ts`).
    const dispatched = user === undefined ? protocols.dispatch(e) : undefined;
    if (dispatched !== undefined) {
      dispatchedKeys.set(dispatched.call, dispatched.binding.key);
      reachBody(dispatched.binding.literal.ops[0]);
      // A method whose declared result is `nothing`: as a user function
      // of that result, below.
      const nothing = fns.declaresNothing(dispatched.call, dispatched.binding);
      if (nothing && want && !nothingPlace(e))
        decline(
          e,
          `a call of \`${e.operator}\`, whose value Nothing is read`,
          POSSIBLE_NOTHING
        );
      const v = fns.call(
        dispatched.call,
        dispatched.binding,
        dispatched.values,
        () => nanForAbsent(e)
      );
      return nothing && !want ? undefined : v;
    }
    if (user !== undefined || fns.recursive(e)) {
      if (user !== undefined) reachBody(user.literal.ops[0]);
      if (user && can.fullRuntime && !can.complex && wholeProgram(e)) {
        const body = user.literal.ops[0];
        if (
          isFunction(body, 'Block') &&
          body.ops.slice(0, -1).every((s) => isFunction(s, 'Declare'))
        ) {
          const last = body.ops.at(-1);
          if (isFunction(last, 'Function')) returnedVector = last;
        }
      }
      // A direct JavaScript call on a live object can run for its
      // effects. As for a root function literal, define() checks the
      // procedure body and returns NaN for Nothing. No enclosing
      // expression can consume that sentinel.
      const nothing =
        user !== undefined
          ? fns.declaresNothing(e, user)
          : fns.recursiveNothing(e);
      if (
        nothing &&
        want &&
        !nothingPlace(e) &&
        !(can.fullRuntime && e === root && e.ops.some(isObject))
      )
        decline(
          e,
          `a call of \`${e.operator}\`, whose value Nothing is read`,
          POSSIBLE_NOTHING
        );
      const v = fns.call(
        e,
        user,
        undefined,
        () => nanForAbsent(e),
        !want,
        entryResult
      );
      if (type(v).lane === 'callable' && !wholeProgram(e))
        decline(e, 'a returned function used inside the program');
      return nothing && !want ? undefined : v;
    }
    // A host's handler (of a library head, or of a host operator): its
    // expression is lowered in place of `e`.
    const answer = handled(e);
    if (typeof answer === 'string') decline(e, answer);
    if (answer !== undefined)
      return entryResult
        ? wholeRows(answer, undefined, true)
        : value(answer, want);
    // A closed form is computed with the library's operators.
    if (isFormulaHead(e.operator) && facts(e).answered)
      decline(
        e,
        `\`${e.operator}\` of an operator that a compile handler lowers`
      );
    if (!isLibraryLowering(e as never, e.operator)) {
      // The raw arm of the constructor of a declared record type
      // (`Fig({…})`): the payload, of that type. Its other calls are calls
      // of a user function (`userBinding()`).
      // The raw arm of a nominal tuple type with its own constructor
      // function (`V2(x, y)`) is its constructor, below.
      const d = declaredRecord(e);
      if (d !== undefined && d.def.kind === 'record') {
        if (!can.fullRuntime)
          decline(
            e,
            `a value of the type \`${keyName(d.nominal)}\`, a record: records compile on javascript only`
          );
        return records.payload(e, d, (literal) =>
          closedLiteral(literal)
            ? b.op('nothing', [], {
                lane: 'nothing',
                shape: [],
                engine: indexOfValue(literal),
              })
            : undefined
        );
      }
      if (can.fullRuntime) {
        const variant = constructVariant(cx, e);
        if (variant !== undefined) {
          matches.noteConstructor(e);
          return variant;
        }
      }
      // A named tuple constructor supplies each field's expected type.
      if (d !== undefined && recordConstructor(e) !== undefined)
        return records.construct(e);
      const object = objects.construct(e);
      if (object !== undefined) return object;
      if (isHostDefinition(e)) return hostCall(e, want);
      if (recordConstructor(e) !== undefined) return records.construct(e);
      decline(
        e,
        e.operatorDefinition === undefined && e.valueDefinition === undefined
          ? `\`${e.operator}\` is an unknown operator (no definition)`
          : `\`${e.operator}\` is not the library operator here (a user definition)`
      );
    }
    // The value kind `enclosure` (`lower-enclosure.ts`): a collection of
    // enclosures declines; a node that may read or make one is lowered by
    // the kind, before a closed node is evaluated.
    if (can.numbers === 'interval' && isEnclosureCollection(e.type.type))
      decline(e, COLLECTION);
    if (can.numbers === 'interval' && isEnclosureNode(e)) return enclosures(e);
    // A recursive Map or a local built by prepending characters can
    // have an unknown element type. Require a flat list of text then.
    if (
      can.fullRuntime &&
      e.operator === 'StringJoin' &&
      (e.nops === 1 || e.nops === 2) &&
      ((isFunction(e.op1, 'Map') &&
        isLibrary(e.op1) &&
        !isSubtype(e.op1.type.type, 'list<string | character>')) ||
        (e.nops === 1 &&
          isSymbol(e.op1) &&
          lookup(e.op1.symbol)?.binding.fragments))
    ) {
      const args = e.ops.map((x) => value(x)!);
      const list = type(args[0]);
      if (
        list.lane !== 'string' ||
        list.shape.length !== 1 ||
        tuples.has(args[0])
      )
        decline(e, '`StringJoin` of an operand that is not a list of strings');
      // The loop may have carried an absent character. A guarded
      // join must stay inside its branch even after optimization.
      if (isSymbol(e.op1))
        return b.op('text.joinl.read', args, scalarType('string'));
      return apply(e, rowOfHead(rows, 'StringJoin', e.nops)!, args);
    }
    checkTextDomains(e);
    checkIntegerDomains(e);
    const closed = closedValue(e);
    if (closed !== undefined) return closed;
    if (e.operator === 'StringJoin') {
      const joined = objects.join(e);
      if (joined !== undefined) return joined;
    }
    if (COLOR_HEADS.has(e.operator)) return colors.operator(e);
    switch (e.operator) {
      case 'If': {
        const whole = passesWhole(e);
        // `If(c, a, b)` of a list condition is `Which(c, a, True, b)`, as
        // in the interpreter: a selection at each position.
        // With no `else`, the interpreter restricts a list arm to the mask
        // (`evaluateRestriction()`: the shorter of the two lengths), and
        // selects a scalar or a point arm at each position; NaN, or a point
        // of NaN, where the condition does not hold.
        if (mask(e.ops[0])) return select(e, [[e.ops[0], e.ops[1]]], e.ops[2]);
        // The missing arm of a boolean is `False`, as in the interpreter
        // (`maskedValue()`); of a number NaN (`conditional()`).
        return conditional(
          e,
          [[e.ops[0], e.ops[1]]],
          e.ops[2] ?? (e.ops[1].type.type === 'boolean' ? ce.False : undefined),
          want,
          undefined,
          undefined,
          whole,
          expected
        );
      }
      case 'Which': {
        const whole = passesWhole(e);
        if (e.nops % 2 !== 0) decline(e, 'an odd number of operands');
        const clauses: [Expression, Expression][] = [];
        for (let i = 0; i < e.nops; i += 2)
          clauses.push([e.ops[i], e.ops[i + 1]]);
        // A last clause `True` is the arm taken when no other is.
        const last = clauses[clauses.length - 1];
        // A list condition before a clause `True`: a selection at each
        // position (`select()`); the clauses after `True` are not read.
        const dflt = clauses.findIndex(([c]) => isSymbol(c, 'True'));
        const reached = dflt < 0 ? clauses : clauses.slice(0, dflt);
        if (reached.some(([c]) => mask(c)))
          return select(e, reached, dflt < 0 ? undefined : clauses[dflt][1]);
        if (last !== undefined && isSymbol(last[0], 'True'))
          return conditional(
            e,
            clauses.slice(0, -1),
            last[1],
            want,
            undefined,
            undefined,
            whole,
            expected
          );
        return conditional(
          e,
          clauses,
          undefined,
          want,
          undefined,
          undefined,
          whole,
          expected
        );
      }
      case 'Block':
        return block(e, want, entryResult, expected);
      case 'List': {
        // A list, or a record of elements of several lanes; a list of
        // lists of run-time length is of the lane `rows` (CE-1736).
        // The interpreter holds it as `List()`, so it is listed when the
        // literal is held as written (`literalListed()`; CE-1906).
        if (typeof expected === 'object' && expected.kind === 'held-list') {
          const cell = expected.elements;
          const elements = e.ops.map((x) => {
            const v = value(x, true, expected)!;
            if (!fitsHeldCell(cell, type(v), constant(v)))
              decline(x, 'an element outside the declared recursive type');
            return v;
          });
          const n = elements.length || { v: b.constant(0, 'integer') };
          return b.list(elements, {
            lane: 'held',
            shape: [n],
            proven: { kind: 'list', elements: cell },
          });
        }
        const empty = isEmptyList(e) ? contextualLane(expected) : undefined;
        if (empty != null) return literalListed(e, [], emptyList(e, empty));
        // A long list of numbers: each element is listed.
        const packed = numbersLiteral(e);
        if (packed !== undefined) return literalListed(e, [], packed);
        const itemType =
          typeof expected === 'object' && expected.kind === 'list'
            ? expected.elements
            : expected === undefined
              ? undefined
              : 'unknown';
        const elements = records.withFunctions(
          e,
          oneSpace(
            e,
            e.ops.map((op) => value(moved(op), true, itemType)!)
          )
        );
        if (elements.some((v) => type(v).variant || type(v).lane === 'sum'))
          return literalListed(e, elements, list(e, elements));
        // (JavaScript only, outside the interval and the bigint modes:
        // `rowLane()` declines elsewhere).
        const rowsValue = lists.rowsLiteral(e, elements);
        if (rowsValue !== undefined) return rowsValue;
        const v =
          records.literal(e, elements, false, readers.has(e)) ??
          literalListed(e, elements, list(e, elements));
        knownElements.set(v, elements);
        return v;
      }
      case 'Tuple': {
        // A point of NaN coordinates is the absent point: the written
        // `Missing` as a coordinate is not (`IsMissing(Tuple(Missing,
        // Missing))` is False).
        if (e.ops.some((op) => isSymbol(op, 'Missing')))
          decline(e, 'Missing as a coordinate of a tuple');
        const fields =
          expected === undefined ||
          (typeof expected === 'object' && expected.kind === 'held-list')
            ? undefined
            : typeof expected === 'object' && expected.kind === 'tuple'
              ? expected.elements
              : tupleBody(expected);
        const part = (op: Expression, i: number) =>
          value(
            initializer(op),
            true,
            fields?.length === e.nops ? fields[i].type : undefined
          )!;
        const parts =
          e === rootTuple
            ? withMaterializedMatrices((keep) =>
                e.ops.map((op, i) => {
                  const v = part(op, i);
                  keep(v);
                  return v;
                })
              )
            : e.ops.map(part);
        const t = parts.map(type);
        // A root `Tuple` (or the last operand of a root `Block`) of tuples
        // or of elements not of one shape (`Tuple(H)` of a list of run-time
        // length) is no value of the program: the entry returns the array
        // of its elements. So is one of scalars of two lanes in the bigint
        // mode (`(a, a^2 == 9)`), the array that its record would be.
        if (
          e !== rootTuple ||
          (!parts.some((v) => tuples.has(v)) &&
            t.every(
              (x) => same(x.shape, t[0].shape) && !lengthValues(x).length
            ) &&
            !(can.numbers === 'bigint' && t.some((x) => x.lane !== t[0].lane)))
        ) {
          const v =
            records.literal(e, parts, true, readers.has(e)) ??
            literalListed(e, parts, tuple(e, parts));
          knownElements.set(v, parts);
          if (can.fullRuntime && isRecord(type(v)))
            cx.tupleProofs.set(v, 'record');
          if (can.sumValues) tupleLiterals.add(v);
          return v;
        }
        // A record among the elements: the root is a record too.
        if (t.some((x) => x.lane === 'record' || x.lane === 'nothing'))
          return records.literal(e, parts, true)!;
        rootParts = parts;
        return parts[0];
      }
      case 'PointList':
        return pointList(e);
      case 'Comprehension':
        return lists.comprehension(e, arrays.buildingRows(e));
      case 'ParallelComprehension':
        if (!can.hostProgram)
          decline(e, 'a parallel comprehension (JavaScript only)');
        parallel ??= e;
        return lists.parallelComprehension(e);
      case 'Zip':
        return readToShortest(e, () => pointList(e));
      case 'ListJoin':
        return knownJoin(e) ?? lists.join(e, expected);
      case 'DictionaryFrom':
        return dictionaryFrom(e);
      case 'Keys': {
        if (!can.records || e.nops !== 1) decline(e, 'unsupported `Keys`');
        const t = type(value(e.ops[0])!);
        if (!isRecord(t) || t.head !== 'Dictionary')
          decline(e, '`Keys` of a value other than a dictionary');
        const keys = t.names ?? [];
        return keys.length === 0
          ? emptyList(e, 'string')
          : list(
              e,
              keys.map((k) => b.constant(k, 'string'))
            );
      }
      case 'Join':
        return lists.joinLists(e, expected);
      case 'RandomChoice':
        return randomChoiceCall(e);
      case 'RandomShuffle': {
        const l = value(e.ops[0])!;
        const t = type(l);
        if (
          e.nops !== 1 ||
          tuples.has(l) ||
          t.shape.length !== 1 ||
          !isSubLane(t.lane, 'real')
        )
          decline(
            e,
            '`RandomShuffle` of a value that is not a list of numbers'
          );
        return apply(e, 'RandomShuffle', [l]);
      }
      case 'ReplaceAt':
        return replaceAt(e);
      case 'At':
        return atCall(e);
      // `First(L)` is `At(L, 1)`, `Second` and `Third` the indices 2 and 3,
      // `Last` the index -1: the interpreter's value of those reads, also
      // of a tuple, and the absent value of `At` out of range (`Missing` of
      // an empty list, NaN for a number on JavaScript).
      case 'First':
      case 'Second':
      case 'Third':
      case 'Last': {
        if (e.nops !== 1) break;
        const k = { First: 1, Second: 2, Third: 3, Last: -1 }[e.operator]!;
        const read = lists.endlessRead(e);
        if (read !== undefined) return read;
        const p = part(e, e.ops[0], k);
        if (p !== undefined) return p;
        if (k === 1 && isFunction(e.op1, 'Sort') && isLibrary(e.op1)) {
          const first = lists.firstBy(e.op1, readRow);
          if (first !== undefined) return first;
        }
        const selected = readMap(e, k);
        if (selected !== undefined) return selected;
        const i = b.constant(k, 'integer');
        if (lists.isIterate(e.ops[0]) && k > 0)
          return at(e, lists.iterateTo(e, e.ops[0], i), i);
        const rows =
          rowsLaneOf(e.ops[0]) === undefined
            ? undefined
            : lists.chunks(e.ops[0]);
        if (rows !== undefined && typeof rows !== 'number')
          return readRow(e, rows, i);
        return at(e, rows ?? value(listOperand(e.ops[0]))!, i);
      }
      case 'PointX':
      case 'PointY':
      case 'PointZ': {
        // The coordinate of a point, an `At` of a tuple of scalars (a
        // coordinate past the last one is an `incompatible-dimensions`
        // error of the canonical form, which declines first).
        // Of a list of points, the list of the coordinates; of the library's
        // literal `List` of points, with no list of points (GLSL has none).
        const [l] = e.ops;
        const k = ['PointX', 'PointY', 'PointZ'].indexOf(e.operator) + 1;
        const coordinate = ([q]: V[]) =>
          apply(e, 'At', [q, b.constant(k, 'integer')]);
        const ps =
          e.nops === 1 && literalList(cx, l) && l.type.type !== 'error'
            ? l.ops.map((x) => value(x)!)
            : undefined;
        if (
          ps?.length &&
          ps.every((q) => tuples.get(q) === 0 && type(q).shape.length === 1)
        )
          return list(
            e,
            ps.map((q) => coordinate([q]))
          );
        const p = ps ? list(l as Fn, ps) : value(l)!;
        if (e.nops === 1 && tuples.get(p) === 1 && type(p).shape.length === 2)
          return eachPoint(e, e.operator, [p], coordinate);
        if (e.nops !== 1 || tuples.get(p) !== 0 || type(p).shape.length !== 1)
          decline(e, `\`${e.operator}\` of a value that is not a point`);
        return coordinate([p]);
      }
      case 'Distance': {
        // The norm of the difference of two points, or point by point with
        // a list of points; a list of numbers declines.
        if (e.nops !== 2) break;
        const [p, q] = e.ops.map((op) => value(op)!);
        if (!tuples.has(p) || !tuples.has(q))
          decline(e, '`Distance` of a value that is not a point');
        const d = apply(e, 'Add', [p, apply(e, 'Negate', [q])]);
        return apply(e, 'Abs', [d]);
      }
      case 'Floor':
      case 'Ceil':
      case 'Round':
      case 'Truncate': {
        const v = can.numbers === 'bigint' ? roundedQuotient(e) : undefined;
        if (v !== undefined) return v;
        break;
      }
      // The bigint mode: an arithmetic node that holds a quotient is one
      // exact division (`quotient()`).
      case 'Divide':
      case 'Add':
      case 'Subtract':
      case 'Negate': {
        const v = can.numbers === 'bigint' ? quotient(e) : undefined;
        if (v !== undefined) return v;
        break;
      }
      case 'Multiply':
        return (
          (can.numbers === 'bigint' ? quotient(e) : undefined) ?? product(e)
        );
      case 'Power': {
        // `Power(...xs)` has one operand, the spread, which is declined.
        if (e.nops === 1) return apply(e, 'Power', [value(e.ops[0])!]);
        // The interval mode (`README.md`, "The interval mode"): `x^(p/q)` of
        // a literal rational is `Root(x, q)^p`, or `pow.principal` of the
        // double `p/q` when `q` is a power of 2; a float literal that is not
        // an integer is read as the interpreter reads it
        // (`realPowerBranchTerms()`), `pow.branch` over a base that can be
        // negative when its `q` is odd, `pow.principal` otherwise; a power
        // by the unmarked constant 2 is `square`.
        //
        // Elsewhere, a scalar base on the integer lane to a literal exponent
        // `>= 1` is the product by squaring on the integer lane, as
        // `Multiply` (exact below 2^53, 2^24 on GLSL): an integer to such a
        // power is an integer, whatever the engine's type of the base (a
        // local `c` of `let c = n^2` is `number` there). In the bigint mode
        // only an exponent from 2 to 8: a larger one, or one known at run
        // time, is `pow.int`, whose helper estimates the size of the result
        // and reads a negative exponent (`_SYS.bpow`).
        // The bigint mode: a power of a quotient, `(n/2)^2`, is the
        // quotient of the powers (`quotient()`).
        if (can.numbers === 'bigint' && hasQuotient(e))
          return quotient(e as Fn)!;
        const m =
          can.numbers === 'interval'
            ? undefined
            : can.numbers === 'bigint'
              ? smallExponent(e)
              : literalExponent(e);
        const sign = can.numbers === 'bigint' ? signPower(e) : undefined;
        if (sign !== undefined) return sign;
        if (m !== undefined) {
          const x = value(e.ops[0])!;
          if (type(x).lane !== 'integer' || type(x).shape.length > 0)
            return apply(e, 'Power', [x, value(e.ops[1])!]);
          const power = (k: number): V => {
            if (k === 1) return x;
            if (k % 2 === 1) return apply(e, 'Multiply', [power(k - 1), x]);
            const y = power(k / 2);
            return apply(e, 'Multiply', [y, y]);
          };
          return power(m);
        }
        // A matrix base (rank 2 or more, not a list of points) takes no
        // shortcut of the interval mode: the row declines it (the
        // interpreter's value is the matrix power).
        if (can.numbers === 'interval' && e.nops === 2) {
          const x = value(e.ops[0])!;
          if (type(x).shape.length > 1 && tuples.get(x) !== 1)
            return apply(e, 'Power', [x, value(e.ops[1])!]);
        }
        const exponent = literalNumber(e.ops[1]);
        const nv = exponent?.numericValue;
        const float =
          can.numbers !== 'interval' || nv === undefined
            ? undefined
            : typeof nv === 'number'
              ? nv
              : !nv.isExact && nv.im === 0
                ? nv.re
                : undefined;
        const terms =
          float !== undefined &&
          Number.isFinite(float) &&
          !Number.isInteger(float)
            ? (realPowerBranchTerms(
                undefined,
                float,
                realPowerReconstructionDigits(e.engine.precision)
              ) ?? null)
            : undefined;
        const odd = terms != null && terms[1] % 2 !== 0;
        const pq =
          can.numbers === 'interval' && typeof nv === 'object' && nv.isExact
            ? exponent!.toRational()
            : null;
        if (pq === null || !pq.every(Number.isSafeInteger) || pq[1] < 2) {
          if (can.numbers !== 'interval' || e.nops !== 2) break;
          const [x, k] = e.ops.map((op) => value(op)!);
          if (terms !== undefined) {
            // A base proved non-negative by the lowering (`nonnegative()`,
            // not the type or the value of an input).
            const op =
              !odd || nonnegative(x)
                ? 'pow.principal'
                : terms[0] % 2 !== 0
                  ? 'pow.branch'
                  : 'pow.branch.even';
            return apply(e, ofOp(op), [x, k]);
          }
          if (constant(k) === 2 && type(k).lane === 'integer')
            return apply(e, ofOp('square'), [x]);
          // A scalar real exponent known at run time over a scalar base whose
          // enclosure is `>= 0`: the reading of `_IA.powReal` gives the
          // principal power there, `pow.interval`. The base `e` stays
          // `Power` (its row makes it `Exp`).
          return constant(k) === undefined &&
            type(k).lane === 'real' &&
            type(x).lane !== 'complex' &&
            type(x).shape.length === 0 &&
            type(k).shape.length === 0 &&
            constant(x) !== Math.E &&
            nonnegative(x, 0, true)
            ? apply(e, ofOp('pow.interval'), [x, k])
            : apply(e, 'Power', [x, k]);
        }
        if (2 ** Math.round(Math.log2(pq[1])) === pq[1])
          return apply(e, ofOp('pow.principal'), [
            value(e.ops[0])!,
            b.constant(pq[0] / pq[1], 'real'),
          ]);
        const root = apply(e, 'Root', [
          value(e.ops[0])!,
          b.constant(pq[1], 'integer'),
        ]);
        return pq[0] === 1
          ? root
          : apply(e, 'Power', [root, b.constant(pq[0], 'integer')]);
      }
      case 'ColorToString':
        // The interpreter formats the channels of the colour in its space,
        // which the compiled colour holds (`colors.formatted()`).
        return colorToString(e, {
          channels: (x) => colors.formatted(x),
          apply: (op, args) => apply(e, ofOp(op), args),
        });
      case 'Characters':
      case 'GraphemeClusters':
        return characters(e, cx);
      case 'UnicodeScalars':
      case 'StringSplit':
        return textList(e, cx);
      case 'IntegerDigits':
      case 'Divisors':
      case 'PrimeFactors':
      case 'FactorInteger':
        return integerList(e, cx);
      case 'FromDigits':
        return fromDigits(e, cx);
      case 'String': {
        // The text of each operand (`lower-strings.ts`), joined by the
        // rows of `String`.
        const texts = stringOf(e, {
          frames,
          b,
          numbers: can.records,
          exact: can.numbers === 'bigint',
          integerField: (v) => matches.integerField(v, e),
          value: (x) => value(x)!,
          lane: (v) => (type(v).shape.length === 0 ? type(v).lane : undefined),
          // A parameter of the entry that the host gives (a declared input,
          // a parameter of the root function literal), read directly or
          // through a binding of it; not one of `exactSources`.
          isInput: (v) =>
            cx.inFunction === undefined &&
            b.isEntryParam(v) &&
            !exactSources.has(v),
          text: (s) => b.constant(s, 'string'),
          apply: (op, args) => apply(e, ofOp(op), args),
        });
        return apply(e, rowOfHead(rows, 'String', e.nops)!, texts);
      }
      case 'ColorToColorspace':
        // The tuple of the three channels of the colour in the space named
        // by a string literal, as the interpreter.
        return tuple(e, colors.channelsIn(e));
      case 'Log': {
        // `Log(x, 10)` is `log10`, a real `Log(x, 2)` is `log2` (exact at a
        // power of the base, as the interpreter: `Floor(Log(1000, 10))` is
        // 3); another base is `Ln(x) / Ln(b)`.
        if (e.nops !== 2) break;
        const [x, base] = e.ops.map((op) => value(op)!);
        // In the interval mode the base is 10 or 2 only on the integer
        // lane: a real constant whose double is 10 is a folded closed node
        // with an enclosure, and takes `Ln(x) / Ln(b)`. A decimal is its
        // double: `10.0000000000000001` is the integer 10.
        const is = (n: number) =>
          constant(base) === n &&
          (can.numbers !== 'interval' || type(base).lane === 'integer');
        if (is(10)) return apply(e, 'Log', [x]);
        if (is(2) && type(x).lane !== 'complex' && !can.complex)
          return apply(e, ofOp('log2'), [x]);
        return apply(
          e,
          'Divide',
          [x, base].map((v) => apply(e, 'Ln', [v]))
        );
      }
      case 'StringReplace': {
        // Of a literal pattern (`lower-strings.ts`).
        const v = patternReplace(e, {
          text: (s) => b.constant(s, 'string'),
          scalar,
          apply: (op, args) => apply(e, ofOp(op), args),
        });
        if (v !== undefined) return v;
        break;
      }
      case 'Chop': {
        // `Chop(x)` is `Chop(x, tol)` at the engine's tolerance at the
        // compilation, which the interpreter's `ce.chop()` reads. A constant
        // tolerance is the double that the interpreter compares with, a
        // point in the interval mode, whose kernel reads it as a number
        // (`_IA.chop(x, tol)`): another tolerance declines there.
        if (e.nops > 2) break;
        const x = value(e.ops[0])!;
        const stated = e.nops === 2 ? value(e.ops[1])! : undefined;
        const tol = stated === undefined ? ce.tolerance : constant(stated);
        if (tol === undefined && can.numbers === 'interval')
          decline(e, '`Chop` with a tolerance that is not a constant');
        return apply(e, 'Chop', [
          x,
          tol === undefined ? stated! : b.constant(tol, 'real'),
        ]);
      }
      case 'ApproxEqual':
      case 'NotApproxEqual':
        return approxEqual(e);
      case 'Length':
        return lengthCall(e);
      case 'DeleteAt': {
        // Of the `List` of the arguments of a rest parameter (CE-2082);
        // otherwise of a list.
        const l = e.nops === 2 ? argumentList(e.ops[0]) : undefined;
        if (l !== undefined)
          return deleteArgument(
            e,
            l,
            elementIndex(type(l).fields!.length, constant(scalar(e.ops[1])))
          );
        return lists.collection(e);
      }
      case 'Rest':
      case 'Most': {
        // Of the `List` of the arguments of a rest parameter: without its
        // first or its last field; of no field, the empty `List` (CE-2082).
        const l = e.nops === 1 ? argumentList(e.ops[0]) : undefined;
        if (l !== undefined) {
          const n = type(l).fields!.length;
          const r = deleteArgument(
            e,
            l,
            n === 0 ? null : e.operator === 'Rest' ? 0 : n - 1
          );
          // The interpreter keeps `Rest` and `Most` as lazy views, which a
          // function of the host receives unlisted.
          cx.listed.set(r, false);
          return r;
        }
        return lists.collection(e);
      }
      case 'Count':
      case 'IsEmpty':
      case 'Reverse':
      case 'Take':
      case 'Drop':
      case 'RotateLeft':
      case 'RotateRight':
      case 'Mean':
      case 'Variance':
      case 'PopulationVariance':
      case 'StandardDeviation':
      case 'PopulationStandardDeviation':
      case 'Median':
      case 'Mode':
      case 'Quartiles':
      case 'InterquartileRange':
      case 'Skewness':
      case 'Kurtosis':
      case 'Covariance':
      case 'PopulationCovariance':
      case 'Correlation':
      case 'Ordering':
      case 'Unique':
      case 'Any':
      case 'All':
      case 'Contains':
      case 'IndexOf':
      case 'Dot':
      case 'Norm':
      case 'Append':
      case 'Insert':
      case 'Slice':
      case 'Linspace':
      case 'Chunk':
      case 'Partition':
      case 'TakeWhile':
      case 'DropWhile':
      case 'FlatMap':
      case 'Scan':
      case 'Tabulate':
      case 'Element':
        // Of a number set, decided from the static type of the value
        // (`lower-match.ts`); otherwise a search of a list.
        if (e.operator === 'Element') {
          const member = integerElement(e);
          if (member !== undefined) return member;
          const decided = matches.element(e);
          if (decided !== undefined) return decided;
        }
      // falls through
      case 'Identity':
      case 'CountIf':
      case 'Find':
      case 'IndexWhere':
      case 'Position':
      case 'ArgMax':
      case 'ArgMin':
      case 'MaxBy':
      case 'MinBy':
      case 'RandomSample':
      case 'ApplyWhole':
      case 'ContainsSequence':
        return lists.collection(e);
      case 'NotElement': {
        // Of a number set, decided from the static type of the value
        // (`lower-match.ts`); of a set of integers, a search; otherwise not
        // compiled.
        const member = integerElement(e);
        if (member !== undefined) return member;
        const decided = matches.element(e);
        if (decided !== undefined) return decided;
        break;
      }
      case 'StartsWith':
      case 'EndsWith':
        // Of strings: the rows of the string lane (CE-1530); of lists, the
        // list operators (CE-1531).
        if (stringOperand(e.ops[0])) break;
        return lists.collection(e);
      case 'Matrix':
      case 'Transpose':
      case 'ConjugateTranspose':
      case 'Trace':
      case 'Diagonal':
      case 'Determinant':
      case 'Inverse':
      case 'MatrixExp':
      case 'Fourier':
      case 'InverseFourier':
      case 'MatrixPower':
      case 'LinearSolve':
      case 'MatrixMultiply':
      case 'RowReduce':
      case 'Rank':
      case 'Shape':
      case 'Flatten':
      case 'Reshape':
      case 'Cross':
      case 'HadamardProduct':
      case 'AdjugateMatrix':
      case 'CholeskyDecomposition':
      case 'SingularValues':
      case 'MatrixRank':
      case 'IsSquareMatrix':
      case 'IsSymmetric':
      case 'IsDiagonal':
      case 'Zeros':
      case 'Ones':
      case 'Fill':
      case 'IdentityMatrix':
      case 'ZeroMatrix':
      case 'OnesMatrix':
        return matrices.matrix(e);
      case 'Differences':
      case 'Quantile':
      case 'LinearRegression':
      case 'PolynomialFit':
      case 'BinCounts':
      case 'Histogram':
        return data(e);
      // A tuple of matrices. A pattern (`destructure()`) and a read at a
      // constant index (`part()`) take the factors without the tuple.
      case 'LUDecomposition':
      case 'QRDecomposition':
      case 'SVD': {
        const factors = matrices.decomposition(e);
        if (e === rootTuple) {
          rootParts = factors;
          return factors[0];
        }
        return records.literal(e, factors, true) ?? tuple(e, factors);
      }
      case 'Range':
        return rangeCall(e);
      // `Repeat(v, n)`: a build of `n` copies of `v`. A pure `v` is lowered
      // once; the interpreter evaluates a `v` that is not pure once per
      // element, in order (none for a count of 0), so such a `v` is the body
      // of the build, as the body of a `Map`. The count is that of
      // `Range(1, n)`: 0 for `n < 1`.
      case 'Repeat':
        return repeatCall(e);
      case 'Map':
        return mapCall(e);
      case 'Sort': {
        // Only numeric Sort can discard the canonical order of a real set.
        // Resolve a pipeline with the usual scope and stage rules.
        if (can.fullRuntime && e.nops === 1) {
          const x = e.op1;
          const l =
            isFunction(x, 'Pipe') &&
            isLibrary(x) &&
            x.isValid &&
            x.type.type !== 'error' &&
            isSymbol(x.op2, 'ListFrom')
              ? pipeCall(x)
              : x;
          if (
            l &&
            isFunction(l, 'ListFrom') &&
            l.nops === 1 &&
            isLibrary(l) &&
            l.isValid &&
            l.type.type !== 'error' &&
            isFunction(l.op1, 'SetFrom') &&
            isLibrary(l.op1)
          )
            return lists.setFrom(l.op1, true);
        }
        return lists.collection(e);
      }
      case 'SetFrom':
        // Only the host and ListFrom may see a set represented as a list.
        if (!can.fullRuntime || !wholeProgram(e))
          decline(e, 'a set outside a JavaScript result or ListFrom');
        return lists.setFrom(e);
      // `ListFrom(L)` has the elements of `L`; for a function of the host
      // it is a `List` where `L` can be a lazy collection
      // (`listFromListed()`).
      case 'ListFrom':
        return listFromCall(e);
      // `min(max(x, lo), hi)`, the interpreter's: `hi` when `lo > hi`.
      case 'Clamp': {
        if (e.nops !== 3) decline(e, '`Clamp` with other than three operands');
        const [x, lo, hi] = e.ops.map((o) => value(o)!);
        return apply(e, 'ElementMin', [apply(e, 'ElementMax', [x, lo]), hi]);
      }
      case 'Filter':
        if (e.nops !== 2)
          decline(e, '`Filter` with more than a list and a predicate');
        return lists.build(e, e.ops[0], e.ops[1], true);
      case 'Reduce': {
        const [l, head, init] = e.ops;
        const r =
          isSymbol(head) && !shadowsLibraryName(ce as never, head.symbol)
            ? rowOfHead(rows, head.symbol)
            : undefined;
        // A function literal or a user function of two parameters: the
        // left fold by it (`lists.reduceBy()`), from `init` or, with none,
        // from the first element.
        if ((e.nops === 3 || e.nops === 2) && r === undefined)
          return lists.reduceBy(e);
        // A left fold, as the interpreter's: `Subtract` and `Divide` too.
        if (e.nops !== 3 || (r?.arity !== 'variadic' && r?.arity !== 2))
          decline(
            e,
            'a `Reduce` with no initial value, or not by a variadic or binary library operator that the compiler supports'
          );
        return lists.reduce(e, r, [lists.source(l)], scalar(init));
      }
      case 'Typed':
        // The value of the operand: a sum where the node is admitted.
        return passesWhole(e) && want
          ? wholeRows(passed(e.ops[0]), expected)
          : value(passed(e.ops[0]), want, expected);
      case 'WithRandomSeed': {
        // The value of the frame, admitted whole where the frame is.
        const whole = passesWhole(e);
        // `WithRandomSeed(537911, Random())`, the random constant of a host:
        // a number as the seed and one draw give one value at every call,
        // the interpreter's, as a literal.
        if (
          want &&
          options.fold !== false &&
          can.numbers === 'double' &&
          e.nops === 2 &&
          isNumber(e.ops[0]) &&
          isFunction(e.ops[1], 'Random') &&
          e.ops[1].nops === 0 &&
          handled(e) === undefined &&
          handled(e.ops[1]) === undefined
        ) {
          // An evaluation that throws (not a cancellation) keeps the frame.
          let n: Expression | undefined;
          try {
            n = e.N();
          } catch (error) {
            if (error instanceof Error && error.name === 'CancellationError')
              throw error;
          }
          if (n && isNumber(n) && n.im === 0 && Number.isFinite(n.re))
            return number(n);
        }
        // Draws over literals under a number as the seed, written in place
        // (`WithRandomSeed(628117, RandomChoice([0, 1), 6561))`): the
        // interpreter's value, a literal, as for a held value (CE-1943); the
        // frame would draw its elements again at each call. Not on GLSL,
        // where the literal is written in the shader and a frame declines.
        if (want && !can.shader && handled(e) === undefined) {
          const c = seededValue(e);
          if (c !== undefined) return value(c, want);
        }
        const seed = scalar(e.ops[0]);
        if (e.nops !== 2 || !isSubLane(type(seed).lane, 'real'))
          decline(e, 'a seed that is not a number');
        return seededFrame(
          e,
          seed,
          () => (whole && want ? wholeRows(e.ops[1]) : value(e.ops[1], want)),
          want
        );
      }
      case 'Assign':
        if (isFunction(e.ops[0], 'Field')) return objects.store(e, want);
        return assign(e, want);
      case 'AddTo':
        return addTo(e, want);
      case 'Loop':
        // The last statement of an arm whose `Nothing` the code does not
        // read (`nothingPlace()`): the statement, and NaN for its value.
        if (want && nothingPlace(e)) {
          loop(e, false);
          return b.constant(NaN, 'real');
        }
        return loop(e, want);
      case 'ParallelLoop':
        return parallelLoop(e, want);
      case 'Break':
      case 'Continue': {
        const skip = lookup(SKIP);
        const done = e.operator === 'Break' ? lookup(DONE) : skip;
        if (want || e.nops > 0 || !skip || skip.outer || !done)
          decline(
            e,
            `a \`${e.operator}\` that is not a statement of a \`Loop\` body`
          );
        skip.binding.v = done.binding.v = b.constant(true, 'boolean');
        return undefined;
      }
      case 'Integrate':
      case 'NIntegrate':
        if (staleImplicitOperand(e.op1)) decline(e, STALE_VARIABLE);
        return integral(e);
      case 'D': {
        // A variable that holds a value (not a `vars` name) is read with it
        // by the engine. With no closed form, JavaScript takes the stencil of
        // the runtime (`_SYS.nd`), of `D(f, x)` of a pure real body
        // at the value of the name outside (`D` binds `x`).
        const [body, x] = e.ops;
        const valued = (v: Expression) =>
          isSymbol(v) &&
          !lookup(v.symbol) &&
          !options.vars?.includes(v.symbol) &&
          held(v.symbol)?.value !== undefined;
        if (e.ops.slice(1).some(valued))
          decline(e, 'a variable of a derivative that holds a value');
        const c = closedForm(e, () => derivativeClosedForm('D', e.ops), true);
        if (c !== undefined) return value(c, want);
        const name = e.nops === 2 && isSymbol(x) ? x.symbol : '';
        if (!can.hostProgram || !name || body.isPure !== true)
          decline(e, NO_CLOSED_FORM);
        if (!lookup(name) && !ce.lookupDefinition(name))
          decline(
            x,
            `the variable \`${name}\` of a derivative is not declared`
          );
        const point = scalar(lookup(name) ? x : ce.box({ sym: name }));
        if (!isSubLane(type(point).lane, 'real'))
          decline(e, 'the point of a derivative is not real');
        return numericDerivative(e, point, name, body);
      }
      case 'PDF':
      case 'CDF':
        return distributionApplication(e, want);
      case 'ND':
        if (staleImplicitOperand(e.op1)) decline(e, STALE_VARIABLE);
        return numericDerivativeCall(e);
      case 'Limit': {
        // A closed limit only: its value at compile time, the interpreter's
        // (`N()`). Another limit declines: the interpreter computes a
        // symbolic limit at each point first, which no kernel of the
        // runtime reproduces (the numeric limit is NaN at a jump near the
        // point, CE-1232). The interval mode declines: the double of `N()`
        // need not enclose the limit.
        if (can.numbers === 'interval')
          decline(e, 'a limit in the interval mode');
        const params = isFunction(e.ops[0], 'Function')
          ? e.ops[0].ops.slice(1).map((p) => parameterName(p))
          : [];
        const free = [...facts(e).names].filter((n) => !params.includes(n));
        if (
          e.unknowns.length > 0 ||
          e.isPure !== true ||
          free.some((n) => lookup(n) !== undefined || options.vars?.includes(n))
        )
          decline(
            e,
            'a limit that is not closed (only the value of a closed limit is compiled)'
          );
        if (ce.angularUnit !== 'rad' || facts(e).size > CLOSED_SIZE)
          decline(e, `a limit in radians of at most ${CLOSED_SIZE} nodes`);
        const c = closedForm(e, () => {
          const v = e.N();
          return isNumber(v) && v.im === 0 && !v.isNaN ? v : undefined;
        });
        if (c === undefined)
          decline(e, 'a limit with no real value at compile time');
        return value(c, want);
      }
      case 'EvaluateAt': {
        // `EvaluateAt(f, a)` is `Apply(f, a)` and `EvaluateAt(f, a, b)` is
        // `Apply(f, b) - Apply(f, a)`, of a function literal of one
        // parameter, as the interpreter applies it. With an effect, the
        // interpreter applies `f` at `a` first, which the compiled
        // difference does not promise: it declines.
        const [f, ...points] = e.ops;
        if (
          !isFunction(f, 'Function') ||
          f.nops !== 2 ||
          points.length < 1 ||
          points.length > 2 ||
          (points.length === 2 && e.isPure !== true)
        )
          decline(
            e,
            '`EvaluateAt` of a value that is not a function literal of one parameter, of no point or more than two, or of an effect at two bounds'
          );
        const at = (p: Expression) => ce._fn('Apply', [f, p]);
        return value(
          points.length === 1
            ? at(points[0])
            : ce._fn('Subtract', [at(points[1]), at(points[0])]),
          want
        );
      }
      // The interval mode has no complex lane: `Argument` of a real is
      // `Arctan2(0, x)`, 0 for `x >= 0` and π for `x < 0`, as the
      // interpreter's.
      case 'Argument':
        if (can.numbers !== 'interval' || e.nops !== 1) break;
        return apply(e, 'Arctan2', [
          b.constant(0, 'integer'),
          value(e.ops[0])!,
        ]);
      case 'Apply':
        return applyCall(e, want, captures);
      // An order of two strings or two characters (CE-1574): the order of
      // `textOrder()` compared with 0. A character against a string and a
      // chain of three or more decline; an operand that is not text takes
      // the rows, which have no signature of text.
      case 'Less':
      case 'LessEqual':
      case 'Greater':
      case 'GreaterEqual': {
        const types = e.ops.map((o) => o.type.type);
        if (!types.every((t) => textOrder([t]) !== undefined)) break;
        const order = textOrder(types);
        if (order === undefined || e.nops !== 2)
          decline(
            e,
            `\`${e.operator}\` of other than two strings or two characters`
          );
        const [x, y] = [scalar(e.ops[0]), scalar(e.ops[1])];
        if (type(x).lane !== 'string' || type(y).lane !== 'string')
          decline(e, `\`${e.operator}\` of text that is not a string value`);
        const c = apply(
          e,
          ofOp(order === 'points' ? 'text.compare' : 'text.cmpu'),
          [x, y]
        );
        return apply(e, e.operator, [c, b.constant(0, 'integer')]);
      }
      case 'Xor':
      case 'Equivalent':
      case 'Nand':
      case 'Nor':
      case 'Implies':
        return connective(e);
      // `KroneckerDelta(a, b)` of two numbers or two strings is
      // `Boole(a = b)`, and
      // `KroneckerDelta(n)` is `Boole(n = 0)`: the interpreter's 1 when the
      // values are the same, 0 when their difference is a nonzero constant.
      // A list declines (the interpreter does not thread it), and so do
      // three operands or more.
      case 'KroneckerDelta': {
        if (e.nops > 2) break;
        const [x, y] = [
          scalar(e.ops[0]),
          e.nops === 2 ? scalar(e.ops[1]) : b.constant(0, 'integer'),
        ];
        // Two NaN operands are the same, as `isSame()` reads them; an
        // integer is never NaN.
        const equal = apply(e, 'Equal', [x, y]);
        if (
          [x, y].some((v) => isSubLane(type(v).lane, 'integer')) ||
          [x, y].every((v) => type(v).lane === 'string')
        )
          return apply(e, 'Boole', [equal]);
        const nan = (v: V) => apply(e, ofOp('isnan'), [v]);
        const same = apply(e, 'Or', [equal, apply(e, 'And', [nan(x), nan(y)])]);
        return apply(e, 'Boole', [same]);
      }
      case 'Pipe': {
        // A membership stage and a dictionary stage: JavaScript, the
        // `bigint` mode included.
        if (can.records && e.nops === 2) {
          const stage = e.op2;
          if (membershipStage(stage))
            return lists.membership(e, pipeOperand(e.op1), stage);
          // A data dictionary maps whole string keys. Leave a dictionary
          // of functions to the branches below.
          const bound = isSymbol(stage)
            ? lookup(stage.symbol)?.binding.v
            : undefined;
          if (
            (isDictionary(stage) &&
              stage.values.some(
                (x) => x.type.matches('number') || x.type.matches('string')
              )) ||
            (bound !== undefined && dictionaryLane(type(bound)))
          ) {
            const keys = value(pipeOperand(e.op1))!;
            const dict = value(pipeOperand(stage))!;
            const t = type(keys);
            if (
              !dictionaryLane(type(dict)) ||
              t.lane !== 'string' ||
              t.shape.length > 1 ||
              tuples.has(keys)
            )
              decline(
                e,
                'dictionary lookup requires string keys and uniform data'
              );
            const read = (key: V) => records.at(e, dict, key);
            return t.shape.length
              ? lists.over(e, lists.listSource(keys), '', read, false, e)
              : read(keys);
          }
        }
        if (e.nops === 2 && (isFunction(e.op2, 'Tuple') || isDictionary(e.op2)))
          return pipeBranches(e);
        // `Pipe(x, f)` is the call that the interpreter evaluates
        // (`pipeStep()` of `library/core.ts`): a stage that takes the topic
        // as an implicit argument (`Take(10)`) is that completed call; a
        // unary function literal or a name is `Filter(x, f)`, `Map(f, x)`
        // or the call `f(x)`, as the static types decide
        // (`pipeFunctionCall()`), and declines when they do not.
        const call = pipeCall(e);
        if (call === undefined)
          decline(
            e,
            '`Pipe` of a stage that is not a function literal, a name or a call missing one argument'
          );
        return value(call, want);
      }
      // The discharges (`absent()`).
      case 'IsMissing':
        if (e.nops !== 1) break;
        return absent(e, e.ops[0], value(moved(e.ops[0]))!);
      case 'Coalesce':
        return coalesce(e, 0, passesWhole(e));
      case 'AssertPresent':
        if (e.nops !== 1) break;
        return present(e, value(moved(e.ops[0]))!);
      // `lower-match.ts`.
      case 'N':
        return matches.numeric(e, want);
      // The marker of a stored `Filter(xs, p).N()`: its operand is the element.
      // A double, or its interval, stands for the approximation of an element.
      case 'NumericApproximation':
        if (e.nops !== 1 || !isSymbol(e.op1)) break;
        return value(e.op1, want);
      case 'MatchesType':
        return matches.matchesType(e);
      // `lower-records.ts`.
      case 'Field': {
        if (e.nops !== 2) break;
        const element = tupleElement(
          e,
          e.ops[0],
          isString(e.ops[1]) ? e.ops[1].string : undefined
        );
        if (element !== undefined) return element;
        const v = value(moved(e.ops[0]))!;
        const name = isString(e.ops[1]) ? e.ops[1].string : undefined;
        if (type(v).lane === 'sum') {
          if (name === undefined)
            decline(e, 'a field name that is not constant');
          const field = commonSumField(type(v), name);
          if (!field)
            decline(e, `no common field \`${name}\` in every alternative`);
          return b.op('sum.named', [v, b.constant(name, 'string')], field);
        }
        // A field of a colour (`lower-colors.ts`).
        if (
          type(v).lane === 'color' &&
          type(v).shape.length === 0 &&
          !tuples.has(v)
        )
          return colors.field(e, v, name);
        if (type(v).object) return objects.read(e, v, name);
        return records.named(e, v, name);
      }
      // The mutable arrays (`lower-arrays.ts`): the exchange of the cells of
      // two arrays, whose value `Nothing` the code does not read, and a
      // construction of the engine.
      // `c.update(…)` of a name with no static type, where a protocol has
      // a member `update` (CE-1956): on a colour, the member of the colour
      // (CE-2000).
      case 'MemberCall': {
        // The operator holds its operands as written: their canonical
        // forms in the innermost local scope of the walk.
        const scope = scopes.at(-1);
        const [receiver, member, ...args] = e.ops.map((x) =>
          scope === undefined
            ? x.canonical
            : ce._inScope(scope, () => x.canonical)
        );
        const call =
          receiver === undefined
            ? undefined
            : colorMemberCall(receiver, member, args);
        if (call !== undefined) return call;
        decline(
          e,
          'a member call of a receiver with no static type that is not a colour'
        );
      }
      case 'Swap': {
        if (want && !swapPlace(e))
          decline(e, 'the value of `Swap` (Nothing) read', POSSIBLE_NOTHING);
        const v = arrays.swap(e);
        return want ? v : undefined;
      }
      case 'ArrayFrom':
        return arrays.from(e, refreshState(e, 'an allocation of `ArrayFrom`'));
      case 'Match':
        return matches.match(e, want);
      case 'Declare':
        decline(e, '`Declare` outside a block');
      case 'Function':
        if (e === returnedVector) return vectorFunction(e);
        decline(
          e,
          'a function value that is not the program or the literal of a `Map`, a `Filter` or an `Apply`'
        );
      case 'Error':
        decline(e, 'an error of the canonical form');
    }
    const reduction = REDUCTIONS.get(e.operator);
    const r = rowOfHead(rows, reduction?.row ?? e.operator, e.nops);
    if (r === undefined)
      decline(
        e,
        `the operator \`${e.operator}\` is not supported by the compiler`
      );
    // The interpreter does not evaluate a `Sum` or a `Product` over a bound
    // with an effect, and does not change `p` for `Limits(i, 1, (p := 4;
    // 2))` (rule R3 of docs/COMPILATION-MODEL.md).
    if (
      reduction?.indexed === true &&
      e.ops
        .slice(1)
        .some((l) => isFunction(l, 'Limits') && facts(l).writes.size > 0)
    )
      decline(e, `a bound of \`${e.operator}\` that assigns a name outside it`);
    if (
      e.operator === 'Sum' &&
      e.nops === 1 &&
      isFunction(e.op1, 'At') &&
      e.op1.nops === 2 &&
      isLibrary(e.op1) &&
      isFunction(e.op1.op2, '_IndexSpan') &&
      e.op1.op2.nops === 3 &&
      isLibrary(e.op1.op2)
    ) {
      const source = integerSpan(e.op1, e.op1.op2);
      if (source) return lists.reduceItems(e, r, [source]);
    }
    if (reduction !== undefined) return lists.reduction(e, r);
    // Of a list of booleans, every operand is lowered and the operation
    // threads (`apply()`), as the interpreter's; an effect declines.
    if (
      (e.operator === 'And' || e.operator === 'Or') &&
      e.ops.some((o) => o.type.matches('list<boolean>'))
    ) {
      const before = b.effects;
      const vs = e.ops.map((o) => value(o)!);
      if (b.effects > before)
        decline(e, `\`${e.operator}\` of a list with an effect`);
      return apply(e, r, vs);
    }
    if (e.operator === 'And' || e.operator === 'Or') {
      const boolean = (i: number) => {
        const v = scalar(e.ops[i]);
        if (type(v).lane !== 'boolean') decline(e.ops[i], 'not a boolean');
        return v;
      };
      return lazily(e, e.operator === 'Or', boolean(0), e.nops, boolean);
    }
    if (
      can.numbers === 'bigint' &&
      COMPARISON_HEADS.has(e.operator) &&
      e.nops >= 2 &&
      e.ops.some(hasQuotient)
    )
      return comparedRatios(e, r);
    // The pairs of a chain, joined by `And`.
    if (r.arity === 'chain') {
      if (e.nops < 2) decline(e, `\`${e.operator}\` with ${e.nops} operands`);
      // A list makes an ordering chain an element-wise mask. Lower each
      // operand once, including a shared middle operand. Scalar chains
      // short-circuit, and equality of lists compares whole values.
      if (
        can.fullRuntime &&
        e.nops > 2 &&
        ['Less', 'LessEqual', 'Greater', 'GreaterEqual'].includes(e.operator) &&
        e.ops.some((o) => o.type.matches('list'))
      ) {
        const before = b.effects;
        const args = e.ops.map((o) => value(o)!);
        if (
          b.effects > before ||
          facts(e).writes.size > 0 ||
          !args.some((v) => type(v).shape.length === 1) ||
          args.some((v) => tuples.has(v) || type(v).shape.length > 1)
        )
          decline(e, 'an ordering chain requires pure scalars and flat lists');
        const pairs = args.slice(1).map((v, i) => apply(e, r, [args[i], v]));
        return apply(e, 'And', pairs);
      }
      let prev = value(e.ops[0])!;
      const pair = (i: number) => {
        const v = value(e.ops[i + 1])!;
        // A conditional on a list (`L < 0 < 1`), and an `Equal` of three
        // operands with a list or a tuple, whose value in the interpreter
        // is not the conjunction of its pairs (`Equal(L, L, 3)` is `False`).
        if (e.nops > 2 && [prev, v].some((x) => type(x).shape.length > 0))
          decline(e, 'a chain of three or more operands with a list');
        const p = apply(e, r, [prev, v]);
        prev = v;
        return p;
      };
      return lazily(e, false, pair(0), e.nops - 1, pair);
    }
    return apply(
      e,
      r,
      e.ops.map((op) => value(op)!)
    );
  };

  /** The number of `x`: a literal (`literalNumber()`), or the value a free
   *  name holds. */
  const numberOf = (x: Expression): Expression | undefined => {
    const n = literalNumber(x);
    if (n !== undefined) return n;
    if (!isSymbol(x) || lookup(x.symbol) !== undefined) return undefined;
    if (options.vars?.includes(x.symbol) || CONSTANTS.has(x.symbol)) return;
    const v = own(x);
    return v !== undefined && isNumber(v) ? v : undefined;
  };

  // The functions from here to `mapCall()` are the cases of `node()` with the
  // most locals. V8 gives each local of a function a slot in its frame, also
  // a local of a `case` that does not run, and `node()` has a frame for each
  // level of a nested expression. So a case with many locals is a function of
  // its own (`compile-deep-nesting.test.ts`).
  const lengthCall = (e: Fn): V => {
    // Of a set of integers: the number of its distinct elements.
    if (e.nops === 1 && isIntegerSet(e.op1))
      return lists.listSource(integerSet(e.op1)).length;
    const list = e.nops === 1 ? objects.boxedList(e.op1) : undefined;
    if (list !== undefined)
      return b.op('obj.length', [list], scalarType('integer'));
    const xs = e.nops === 1 ? objects.characters(e.op1) : undefined;
    if (xs !== undefined)
      return b.op('chars.length', [xs], scalarType('integer'));
    const strings = e.nops === 1 ? objects.stringList(e.op1) : undefined;
    if (strings !== undefined)
      return b.op('strings.length', [strings], scalarType('integer'));
    // The count of the cells of an array.
    const array = e.nops === 1 ? arrayBase(e.ops[0]) : undefined;
    if (array !== undefined) return arrays.length(e, array);
    // Of a tuple input read part by part (`tupleParts()`): the number
    // of its parts, which its type states (CE-2573).
    const whole = e.nops === 1 ? e.ops[0] : undefined;
    const tuple = isSymbol(whole) ? partsOwner(whole) : undefined;
    if (tuple?.binding.role === 'input' && tuple.binding.parts !== undefined)
      return b.constant(tuple.binding.parts.length, 'integer');
    // The length of a list local written in place: no write changes it.
    const owned = isSymbol(e.ops[0]) ? lookup(e.ops[0].symbol) : undefined;
    if (e.nops === 1 && owned?.binding.rows?.owned) {
      const v = owned.binding.v;
      return rowCounts.get(v) ?? b.op('rows.count', [v], scalarType('integer'));
    }
    if (e.nops === 1 && owned?.binding.role === 'list') {
      const n = type(owned.binding.v).shape[0];
      return typeof n === 'number' ? b.constant(n, 'integer') : n.v;
    }
    // Of the arguments of a rest parameter, or of `ListFrom` of them
    // (CE-1971): their number (CE-1652, step 5).
    const rest =
      e.nops === 1 &&
      isFunction(e.ops[0], 'ListFrom') &&
      e.ops[0].nops === 1 &&
      isSymbol(e.ops[0].ops[0]) &&
      isLibrary(e.ops[0])
        ? lookup(e.ops[0].ops[0].symbol)
        : owned;
    if (e.nops === 1 && rest !== undefined) {
      const t = type(rest.binding.v);
      if (isRecord(t) && (t.head === 'Tuple' || t.head === 'List'))
        return b.constant(t.fields!.length, 'integer');
    }
    // Of `DeleteAt`, `Rest` or `Most` of them (CE-2082).
    const kept =
      e.nops === 1 &&
      (isFunction(e.ops[0], 'DeleteAt') ||
        isFunction(e.ops[0], 'Rest') ||
        isFunction(e.ops[0], 'Most'))
        ? argumentList(e.ops[0])
        : undefined;
    if (kept !== undefined)
      return b.constant(type(kept).fields!.length, 'integer');
    // Of a string: the number of its characters.
    if (e.nops === 1 && stringOperand(e.ops[0])) {
      const s = scalar(e.ops[0]);
      if (type(s).lane !== 'string') decline(e, '`Length` of a non-string');
      return apply(e, ofOp('text.length'), [s]);
    }
    // Of a row at an index known at run time: NaN where it is absent.
    const s = lists.source(listOperand(e.ops[0]), true, true);
    if (typeof s !== 'number') return rowLengths.get(s.length) ?? s.length;
    // Read the dictionary once, including effects in its fields.
    const t = type(s);
    if (indexedSum(t)) return b.op('sum.length', [s], scalarType('integer'));
    if (isRecord(t) && t.head === 'Dictionary')
      return b.constant(t.fields!.length, 'integer');
    decline(e.ops[0], 'a scalar where a list is required');
  };

  /** `x` is a set that `integerSet()` lowers: a `Set` or a `Union` of the
   *  library, or a local that holds a set of integers. */
  const isIntegerSet = (x: Expression): boolean =>
    can.hostProgram &&
    ((isFunction(x) &&
      (x.operator === 'Set' || x.operator === 'Union') &&
      isLibrary(x)) ||
      (isSymbol(x) && lookup(x.symbol)?.binding.integerSet === true));

  /** A set of integers on JavaScript, the `bigint` mode included: the
   *  ascending list of its distinct elements (`lists.integerSet()`).
   *  `Set(a, b, …)` of integers, `Union` of such sets, and a local that
   *  holds one. Only `Union`, `Element`, `NotElement`, `Length`, `ListFrom`
   *  and a write of a local (`integerSetUses()`) read it: an operator that
   *  reads a list would read a set as one. Only `ListFrom` reads the order:
   *  the interpreter evaluates each of these sets to a `Set`, which lists
   *  its elements in ascending order. Another set declines. */
  const integerSet = (x: Expression): V => {
    if (isSymbol(x)) {
      const k = lookup(x.symbol);
      if (k?.binding.integerSet === true) return k.binding.v;
    } else if (isFunction(x, 'Set') && isLibrary(x)) {
      if (x.nops === 0) return emptyList(x, 'integer');
      return lists.integerSet(x, list(x, x.ops.map(scalar)));
    } else if (isFunction(x, 'Union') && isLibrary(x) && x.nops > 0)
      return lists.integerUnion(x, x.ops.map(integerSet));
    return decline(
      x,
      'a set other than a `Set` of integers, a `Union` of such sets or a local that holds one'
    );
  };

  /** `Element(x, S)` and `NotElement(x, S)` of a set of integers `S`
   *  (`integerSet()`); `undefined` for another `S`. `x` is evaluated
   *  first, and is an integer: the interpreter's set holds `2` and `2.0`
   *  as one value, but a real `x` declines. */
  const integerElement = (e: Fn): V | undefined => {
    if (e.nops !== 2 || !isIntegerSet(e.op2)) return undefined;
    const x = scalar(e.op1);
    const s = integerSet(e.op2);
    if (type(x).lane !== 'integer' || tuples.has(x))
      decline(
        e,
        `\`${e.operator}\` of other than an integer in a set of integers`
      );
    const v = lists.integerElement(e, s, x);
    return e.operator === 'NotElement' ? apply(e, 'Not', [v]) : v;
  };

  /** Whether `x`, a later statement of the block that declares the local
   *  `name` that holds a set of integers, reads `name` only where
   *  `integerSet()` lowers it, and writes it only with such a set. */
  const integerSetUses = (x: Expression, name: string): boolean => {
    // A set that `integerSet()` lowers: the local, a `Set`, or a `Union`
    // of such sets.
    const set = (y: Expression): boolean =>
      isSymbol(y, name) ||
      (isFunction(y) &&
        isLibrary(y) &&
        ((y.operator === 'Set' &&
          y.ops.every((v) => integerSetUses(v, name))) ||
          (y.operator === 'Union' && y.ops.every(set))));
    // The operand of a read: such a set, or a value that does not read
    // the local.
    const read = (y: Expression): boolean => set(y) || integerSetUses(y, name);
    if (isSymbol(x)) return x.symbol !== name;
    if (isDictionary(x)) return x.values.every((v) => integerSetUses(v, name));
    if (!isFunction(x)) return true;
    if (isLibrary(x)) {
      if (x.operator === 'Assign' && x.nops === 2 && isSymbol(x.op1, name))
        return set(x.op2);
      if (
        (x.operator === 'Element' || x.operator === 'NotElement') &&
        x.nops === 2
      )
        return integerSetUses(x.op1, name) && read(x.op2);
      if (
        (x.operator === 'Length' || x.operator === 'ListFrom') &&
        x.nops === 1
      )
        return read(x.op1);
    }
    return x.operator !== name && x.ops.every((v) => integerSetUses(v, name));
  };

  const listFromCall = (e: Fn): V | undefined => {
    const xs = e.ops[0];
    if (e.nops === 1 && isIntegerSet(xs)) return integerSet(xs);
    if (
      can.fullRuntime &&
      e.nops === 1 &&
      isFunction(xs, 'SetFrom') &&
      isLibrary(xs)
    )
      return lists.setFrom(xs);
    const array = e.nops === 1 ? arrayBase(e.ops[0]) : undefined;
    if (array !== undefined) return arrays.listFrom(e, array);
    const v = e.nops === 1 ? value(e.ops[0])! : undefined;
    // The arguments of a rest parameter (a record, `IRType.head`), a
    // `List` (decision D7 of `docs/plans/2026-11-29-tuple-as-value.md`):
    // the record itself, which only a function of the host and `At`
    // read (CE-1652, step 5); of a record of the head `Tuple`, the
    // `List` of its fields.
    const t = v === undefined ? undefined : type(v);
    if (t?.head === 'List' || t?.head === 'Tuple') {
      // No value has a stated length of 0 (`field()` of
      // `lower-records.ts`).
      if (t.fields!.some((f) => f.shape.includes(0)))
        decline(e, '`ListFrom` of arguments with an empty list');
      // A field of a carried length (`FieldLength`): no rest record
      // holds one (`restRecord()` declines a run-time length).
      if (t.fields!.some((f) => f.shape[0] === 'carried'))
        decline(e, '`ListFrom` of arguments with a list of a carried length');
      if (t.head === 'List') return v;
      const l = b.list(
        t.fields!.map((f, k) =>
          b.op('field', [v!, b.constant(k, 'integer')], {
            ...fieldValueType(f),
            constant: undefined,
          })
        ),
        { ...t, head: 'List' }
      );
      cx.listed.set(l, listedOf(cx, v!));
      return l;
    }
    if (v === undefined || tuples.get(v) === 0 || type(v).shape.length === 0)
      decline(e, '`ListFrom` of other than one list');
    return listFromListed(e, v);
  };

  const rangeCall = (e: Fn): V => {
    const effects = b.effects;
    const s = lists.source(e);
    // A list value of constant operands: the engine's elements, as a
    // literal list (README, "closedValue()"); a consumer that iterates
    // a `Range` reads it by `lists.source()` and never comes here. An
    // operand with no effect and no write is lowered again from the memo
    // or as a pure copy; at most 4,096 elements in all.
    const closed =
      options.fold !== false &&
      b.effects === effects &&
      facts(e).writes.size === 0 &&
      !facts(e).answered &&
      e.ops.every((x) => constant(value(x)!) !== undefined);
    const r = closed ? e.evaluate() : undefined;
    if (
      r?.isFiniteCollection &&
      rangeElements + Number(r.count) <= SCALARIZE_LIMIT ** 2
    ) {
      rangeElements += Number(r.count);
      const l = ce.function('ListFrom', [r]).N();
      if (
        isFunction(l, 'List') &&
        l.nops > 0 &&
        l.ops.every((x) => isNumber(x) && x.im === 0 && Number.isFinite(x.re))
      )
        return value(l)!;
    }
    return lists.built(e, s.length, s.at);
  };

  const repeatCall = (e: Fn): V => {
    if (e.nops !== 2) decline(e, '`Repeat` with no count (an unbounded list)');
    // The count can change a local read by the repeated value.
    const n = scalar(e.ops[1]);
    const v = cx.canReuseValue(e.ops[0]) ? value(e.ops[0])! : undefined;
    if (type(n).lane !== 'integer' && type(n).lane !== 'real')
      decline(e.ops[1], 'a count of `Repeat` that is not a real number');
    const [one, c] = [b.constant(1, 'integer'), constant(n)];
    const length =
      c !== undefined && Number.isFinite(c)
        ? b.constant(Math.max(0, Math.floor(c)), 'integer')
        : apply(e, ofOp('rangecount'), [one, n, one]);
    return lists.over(
      e,
      { length, at: (k) => k },
      '',
      v === undefined ? e.ops[0] : () => v!,
      false,
      e
    );
  };

  const numericDerivativeCall = (e: Fn): V => {
    // `ND(f, x)` of a function literal of one parameter whose body is a
    // pure real number: the stencil of `D` with no closed form
    // (`_SYS.nd`), which the interpreter's `ND` runs too
    // (`stencilDerivativeAt()`). JavaScript only.
    const [f, x] = e.ops;
    if (!can.hostProgram) decline(e, 'ND on another target than javascript');
    if (!isFunction(f, 'Function') || e.nops !== 2)
      decline(
        e,
        'ND of a value that is not a function literal of one parameter'
      );
    const name = f.nops === 2 ? parameterName(f.ops[1]) : undefined;
    if (name === undefined)
      decline(
        e,
        'ND of a value that is not a function literal of one parameter'
      );
    if (f.ops[0].isPure !== true) decline(e, 'ND of a function with an effect');
    const point = scalar(x);
    if (!isSubLane(type(point).lane, 'real'))
      decline(e, 'the point of a derivative is not real');
    return numericDerivative(e, point, name, f.ops[0]);
  };

  const randomChoiceCall = (e: Fn): V => {
    // Of the unit interval only: the interpreter's draws are its own
    // (`_SYS.randomChoice`), `lo + u·(hi − lo)` of each draw `u`.
    const [d, n] = e.ops;
    const end = (x: Expression) => (isFunction(x, 'Open') ? x.ops[0] : x);
    if (
      e.nops !== 2 ||
      !isFunction(d, 'Interval') ||
      d.nops !== 2 ||
      !isNumber(end(d.ops[0])) ||
      !end(d.ops[0]).isSame(0) ||
      !isNumber(end(d.ops[1])) ||
      !end(d.ops[1]).isSame(1)
    )
      decline(e, '`RandomChoice` of another domain than `Interval(0, 1)`');
    const count = scalar(n);
    if (!isSubLane(type(count).lane, 'real'))
      decline(n, 'a count that is not a real number');
    return region('choice', [count], [], () => [], e)[1];
  };

  /** A bracket span walks one-based positions. Unlike Range, its default
   *  step is always +1. Resolve negative endpoints once, then map positions
   *  before the beginning to zero so At cannot wrap them a second time. */
  const spanWalk = (e: Fn, span: Fn, n: V): Source & { full: boolean } => {
    const int = (x: number) => b.constant(x, 'integer');
    const zero = int(0);
    const one = int(1);
    const [start, end, stride] = span.ops.map((x) => {
      if (isSymbol(x, 'Nothing')) return undefined;
      const v = scalar(x);
      const c = constant(v);
      if (
        type(v).lane !== 'integer' ||
        (c !== undefined && !Number.isSafeInteger(c))
      )
        decline(x, 'a span requires integer bounds and step');
      return v;
    });
    const step = stride ?? one;
    const by = constant(step);
    if (by === 0) decline(span, 'a zero span step');
    const add = (x: V, y: V) => lists.int(e, 'Add', x, y);
    const signed = (x: V, negative: () => V, positive: V): V => {
      const c = constant(x);
      if (c !== undefined) return c < 0 ? negative() : positive;
      if (!can.fullRuntime) decline(span, 'a dynamic signed span operand');
      return branch(
        e,
        apply(e, 'Less', [x, zero]),
        negative,
        () => positive,
        true
      )!;
    };
    const endpoint = (x: V) => signed(x, () => add(n, add(x, one)), x);
    const first =
      start === undefined ? signed(step, () => n, one) : endpoint(start);
    const last = end === undefined ? n : endpoint(end);
    const full = start === undefined && end === undefined && by === 1;
    const a = constant(first);
    const z = constant(last);
    const limit = e.engine.maxCollectionSize;
    let length: V;
    if (a !== undefined && z !== undefined && by !== undefined) {
      const count = Math.max(0, Math.floor((z - a) / by) + 1);
      if (count > limit || !Number.isSafeInteger(count))
        decline(span, 'too many positions in a span');
      length = int(count);
    } else {
      if (!can.fullRuntime) decline(span, 'a span of dynamic length');
      const count = full
        ? n
        : apply(e, ofOp('rangecount'), [first, last, step]);
      length = apply(e, ofOp('span.count'), [
        count,
        step,
        int(Math.min(limit, Number.MAX_SAFE_INTEGER)),
      ]);
    }
    return {
      length,
      full,
      at: (k) => {
        const offset = by === 1 ? k : apply(e, 'Multiply', [k, step]);
        return lists.int(e, 'Max', zero, add(first, offset));
      },
    };
  };

  // Both a materialized span and an immediate reduction walk the
  // captured field at the one-based positions supplied by spanWalk.
  const integerSpan = (e: Fn, span: Fn): Source | undefined => {
    if (e.nops !== 2) return undefined;
    const field = objects.integerSource(e);
    if (!field) return undefined;
    const walk = spanWalk(e, span, field.length);
    return { length: walk.length, at: (k) => field.read(walk.at(k)) };
  };

  const spanRead = (e: Fn, span: Fn): V => {
    const before = b.changes();
    const base = e.ops[0];
    // A prefix of a large Range must not allocate the entire range.
    const l =
      isFunction(base, 'Range') && isLibrary(base)
        ? undefined
        : wholeRows(base);
    const column = e.nops === 3;
    const lane = l === undefined ? undefined : rowsElements.get(l);
    if (l === undefined) {
      if (column) decline(e, 'a column of a range');
    } else {
      const t = type(l);
      const numeric = isSubLane(t.lane, 'real');
      if (column) {
        const rows = t.lane === 'rows' && lane !== undefined;
        const grid =
          numeric &&
          t.shape.length === 2 &&
          (!tuples.has(l) || tuples.get(l) === 1);
        if (!rows && !grid)
          decline(e, 'a column requires numeric rows or points');
      } else if (
        (!numeric && !(can.records && t.head === 'Dictionary')) ||
        t.shape.length !== 1 ||
        tuples.has(l)
      )
        decline(e, 'a span requires a flat numeric list');
    }
    const source = l === undefined ? lists.source(base) : lists.listSource(l);
    // A mutable list local is already eager. Its read makes a snapshot
    // before the bounds run. A lazy base might skip observable work.
    if (
      b.changes() !== before &&
      !(isSymbol(base) && lookup(base.symbol)?.binding.role === 'list')
    )
      decline(e, 'a span over a base with an effect');
    const walk = spanWalk(e, span, source.length);
    if (column && !walk.full) decline(span, 'a column with a partial row span');
    if (l !== undefined && type(l).head === 'Dictionary' && !walk.full) {
      // A missing row makes a subsequent column projection Missing as a
      // whole. Check a dynamic prefix once, only for a final projection
      // where no discharge can observe that absence.
      if (!isSymbol(span.op1, 'Nothing') || !isSymbol(span.ops[2], 'Nothing'))
        decline(span, 'only a prefix of a list of records');
      const n = constant(source.length);
      const k = constant(walk.length);
      if (n !== undefined && k !== undefined) {
        if (k > n) decline(span, 'a record prefix with absent rows');
      } else {
        if (
          !isFunction(rootResult, 'At') ||
          rootResult.op1 !== e ||
          !isString(rootResult.op2)
        )
          decline(
            span,
            'a dynamic record prefix outside a final column projection'
          );
        const length = apply(e, ofOp('span.count'), [
          walk.length,
          b.constant(1, 'integer'),
          source.length,
        ]);
        return lists.over(e, { length, at: source.at }, '', (x) => x, false, e);
      }
    }
    const j = column ? scalar(e.ops[2]) : undefined;
    if (j !== undefined && !isSubLane(type(j).lane, 'real'))
      decline(e, 'a column requires a numeric index');
    const one = b.constant(1, 'integer');
    const read = (k: V): V => {
      if (j !== undefined && l !== undefined)
        return lane === undefined
          ? at(e, source.at(k), j)
          : cellAt(l, lane, lists.int(e, 'Add', k, one), j);
      if (walk.full) return source.at(k);
      const i = walk.at(k);
      if (l !== undefined) return at(e, l, i);
      // Range has no backing list. Only compute a term inside its bounds.
      const inside = apply(e, 'And', [
        apply(e, 'LessEqual', [one, i]),
        apply(e, 'LessEqual', [i, source.length]),
      ]);
      return branch(
        e,
        inside,
        () => source.at(lists.int(e, 'Subtract', i, one)),
        () => b.constant(NaN, 'real'),
        true
      )!;
    };
    return lists.over(
      e,
      { length: walk.length, at: read },
      '',
      (x) => x,
      false,
      e
    );
  };

  const pipeOperand = (x: Expression) => {
    const scope = scopes.at(-1);
    return scope ? ce._inScope(scope, () => x.canonical) : x.canonical;
  };

  const membershipStage = (x: Expression): x is Fn =>
    (isFunction(x, 'Set') || isFunction(x, 'Interval')) && isLibrary(x);

  const atCall = (e: Fn): V => {
    const span = e.ops[1];
    if (
      (e.nops === 2 || e.nops === 3) &&
      isFunction(span, '_IndexSpan') &&
      span.nops === 3 &&
      isLibrary(span)
    ) {
      const read = lists.endlessRead(e);
      if (read !== undefined) return read;
      const source = integerSpan(e, span);
      return source
        ? lists.over(e, source, '', (x) => x, false, e)
        : spanRead(e, span);
    }
    // An element of an endless list, before any read of the operand.
    if (e.nops === 2) {
      const read = lists.endlessRead(e);
      if (read !== undefined) return read;
    }
    // Two scalar indices read a cell even when the rows differ in
    // length. A collection index selects several elements instead.
    if (can.fullRuntime && e.nops === 3) {
      const local = isSymbol(e.op1) ? lookup(e.op1.symbol)?.binding : undefined;
      if (local?.rows?.owned && !isFunction(e.op2, 'Range')) {
        const i = scalar(e.op2);
        const j = scalar(e.ops[2]);
        if (
          !isSubLane(type(i).lane, 'real') ||
          !isSubLane(type(j).lane, 'real')
        )
          decline(e, 'a nonnumeric matrix index');
        const lane = local.rows.lane;
        return b.op(
          lane === 'integer' ? 'getat.cell.int' : 'getat.cell',
          [local.v, i, j],
          scalarType(lane)
        );
      }
      const m = wholeRows(e.ops[0]);
      const t = type(m);
      const g =
        t.shape.length === 2 && !tuples.has(m) && isSubLane(t.lane, 'real')
          ? rowsOfMatrix(m)
          : m;
      const lane = rowsElements.get(g);
      if (type(g).lane === 'rows' && lane !== undefined) {
        // Two ranges select the Cartesian product. Evaluate their bounds
        // once, in order. As in a Map of row reads, an absent row gives
        // an empty list (#638), while an absent cell gives NaN.
        const [, rows, columns] = e.ops;
        if (
          isFunction(rows, 'Range') &&
          isLibrary(rows) &&
          isFunction(columns, 'Range') &&
          isLibrary(columns)
        ) {
          const r = lists.source(rows);
          const c = lists.source(columns);
          return lists.over(
            e,
            r,
            '',
            (i) => {
              const k = b.op('rows.row', [g, i], scalarType('integer'));
              const zero = b.constant(0, 'integer');
              const length = branch(
                e,
                apply(e, 'Less', [k, zero]),
                () => zero,
                () => c.length,
                true
              )!;
              return lists.built(e, length, (j) => cellAt(g, lane, i, c.at(j)));
            },
            false,
            e
          );
        }
        const i = value(e.ops[1])!;
        const j = value(e.ops[2])!;
        const index = (v: V) =>
          type(v).shape.length === 0 && isSubLane(type(v).lane, 'real');
        if (index(i) && index(j)) return cellAt(g, lane, i, j);
      }
    }
    // The bigint mode: the element `At(m, i, j)` of a matrix of integers or
    // of a list of rows of integers (`matrixElement()`).
    if (can.numbers === 'bigint' && e.nops === 3) {
      const v = matrixElement(e, e.ops[0], e.ops[1], e.ops[2]);
      if (v !== undefined) return v;
    }
    // The same mode, the element `At(At(m, i), j)`: the row `At(m, i)` is
    // lowered as any other operand (its own compile handler, a proof that
    // `i` is in range), and `at()` may read it at an index not proved in
    // range. Where it did, the value must be one element of the row, which
    // reads the row: a part of it of a stated length (`At(At(m, i),
    // [1, 2])`) would leave the row read to `dce` under `Length`.
    const row = e.ops[0];
    if (
      can.numbers === 'bigint' &&
      e.nops === 2 &&
      isFunction(row, 'At') &&
      row.nops === 2 &&
      !elementRows.has(row)
    ) {
      elementRows.add(row);
      unprovedRows.delete(row);
      try {
        const v = atCall(e);
        if (unprovedRows.has(row) && type(v).shape.length !== 0)
          decline(
            e,
            'a part, other than one element, of a row at an index that can be out of range'
          );
        return v;
      } finally {
        elementRows.delete(row);
      }
    }
    if (e.nops !== 2) decline(e, '`At` with an index for each level');
    if (can.records && membershipStage(e.op2))
      return lists.membership(e, e.op1, e.op2);
    const lookupField = objects.lookup(e, lists);
    if (lookupField !== undefined) return lookupField;
    const cell = arrays.rowCell(e);
    if (cell !== undefined) return cell;
    // A string is indexed by grapheme cluster, as in Characters(s).
    if (can.records && stringOperand(e.ops[0])) {
      return apply(e, ofOp('text.at'), [characters(e, cx), scalar(e.ops[1])]);
    }
    // A mutable array: a cell, or the cells at a range or a list of
    // indexes; an element of a tuple cell (`lower-arrays.ts`).
    const element = tupleElement(
      e,
      e.ops[0],
      isNumber(e.ops[1]) && e.ops[1].im === 0 ? e.ops[1].re : undefined
    );
    if (element !== undefined) return element;
    const array = arrayBase(e.ops[0]);
    if (array !== undefined) return arrays.at(e, array);
    const outer = e.ops[0];
    // Fuse the two reads so a missing row never becomes a record value.
    // Preserve the base and both key evaluations in source order.
    if (
      can.fullRuntime &&
      isFunction(outer, 'At') &&
      outer.nops === 2 &&
      isLibrary(outer) &&
      !isString(outer.op2) &&
      outer.type.type !== 'error' &&
      outer.op1.type.matches('dictionary<dictionary<number>>') &&
      outer.op2.type.matches('string') &&
      e.op2.type.matches('string')
    ) {
      const d = value(outer.op1)!;
      const i = scalar(outer.op2);
      const j = scalar(e.op2);
      // A local can also name a known row. Keep its field types, in
      // particular the integer lane of an all-integer row.
      const key = b.constants.get(i);
      if (
        !(typeof key === 'string' && type(d).names?.includes(key)) &&
        numericTable(type(d)) &&
        type(i).lane === 'string' &&
        type(j).lane === 'string'
      )
        return b.op('lookup.nested', [d, i, j], scalarType('real'));
      return at(e, at(outer, d, i), j);
    }
    // An element of a list of rows whose lengths can differ (an input
    // or a parameter of the lane `rows`): `At(At(g, i), j)`, NaN where
    // an index is out of range of the list or of its row, as `At` of a
    // number.
    const lane =
      isFunction(outer, 'At') && outer.ops[0] !== undefined
        ? rowsLaneOf(outer.ops[0])
        : undefined;
    if (
      lane !== undefined &&
      isFunction(outer, 'At') &&
      outer.nops === 2 &&
      isSymbol(outer.ops[0])
    ) {
      const g = wholeRows(outer.ops[0]);
      if (type(g).lane === 'rows') {
        const [i, j] = [scalar(outer.ops[1]), scalar(e.ops[1])];
        if (!isSubLane(type(i).lane, 'real'))
          decline(outer.ops[1], 'an index that is not a number');
        if (!isSubLane(type(j).lane, 'real'))
          decline(e.ops[1], 'an index that is not a number');
        return cellAt(g, lane, i, j);
      }
    }
    const p = part(
      e,
      e.ops[0],
      isNumber(e.ops[1]) && e.ops[1].im === 0 ? e.ops[1].re : undefined
    );
    if (p !== undefined) return p;
    // A read of a list local written in place: in order with its writes.
    const owned = isSymbol(e.ops[0]) ? lookup(e.ops[0].symbol) : undefined;
    if (owned?.binding.role === 'list') {
      const l = owned.binding.v;
      const i = value(e.ops[1])!;
      if (
        can.fullRuntime &&
        type(i).shape.length === 1 &&
        !tuples.has(i) &&
        isSubLane(type(l).lane, 'real')
      ) {
        const copy = listCopy(l, type(l).lane);
        if (type(i).lane === 'boolean') return lists.mask(e, copy, i);
        if (isSubLane(type(i).lane, 'real'))
          return lists.over(
            e,
            lists.listSource(i),
            '',
            (x) => at(e, copy, x),
            false,
            e
          );
      }
      if (type(i).shape.length || !isSubLane(type(i).lane, 'real'))
        decline(e.ops[1], 'an index that is not a number');
      return b.op(
        type(l).lane === 'boolean' ? 'getatu' : 'getat',
        [l, i],
        elementType(type(l))
      );
    }
    if (
      isNumber(e.ops[1]) &&
      e.ops[1].isInteger &&
      Number.isSafeInteger(e.ops[1].re)
    ) {
      const selected = readMap(e, e.ops[1].re);
      if (selected !== undefined) return selected;
    }
    // An element of an `Iterate`: the elements up to the index.
    if (lists.isIterate(e.ops[0])) {
      const i = scalar(e.ops[1]);
      return at(e, lists.iterateTo(e, e.ops[0], i), i);
    }
    const effects = b.effects;
    // A row of a `Chunk` or a `Partition` whose rows can have different
    // lengths (`lists.chunks()`): at a constant index in range of a
    // constant count only. Of an input or a parameter of the lane
    // `rows`, also at another index (`row()`), where `Length` of the
    // row is NaN out of range (`rowLengths`).
    const rows = lists.chunks(listOperand(e.ops[0]));
    if (rows !== undefined && typeof rows !== 'number') return readRow(e, rows);
    const l = rows ?? value(listOperand(e.ops[0]))!;
    if (can.records && type(l).head === 'Dictionary') {
      const index = e.op2;
      // A plain empty list is a gather of zero positions.
      const keys =
        isFunction(index, 'List') &&
        isLibrary(index) &&
        index.nops > 0 &&
        index.ops.every(isString)
          ? index.ops.map((x) => x.string)
          : undefined;
      const name = isString(index) ? index.string : undefined;
      if (keys || (name !== undefined && type(l).shape.length === 1)) {
        if (keys && new Set(keys).size !== keys.length)
          decline(e, 'duplicate projected field');
        const project = (row: V) => {
          const read = (key: string) =>
            records.at(e, row, b.constant(key, 'string'));
          return keys
            ? records.dictionaryOf(e, keys, keys.map(read))
            : read(name!);
        };
        return isRecord(type(l))
          ? project(l)
          : lists.over(e, lists.listSource(l), '', project, false, e);
      }
    }
    const i = value(e.ops[1])!;
    const t = type(l);
    // A list of indexes into a list of numbers: the list of the `At` of
    // each index, as the interpreter's.
    const flat = (v: V) => type(v).shape.length === 1 && !tuples.has(v);
    // A boolean mask over a list of numbers or of points: a filter up to
    // the shorter of the two lengths. The interpreter reads a lazy base
    // at the kept positions only, so an effect declines.
    const points = tuples.get(l) === 1 && t.shape.length === 2;
    if (
      flat(i) &&
      type(i).lane === 'boolean' &&
      (flat(l) || points) &&
      isSubLane(t.lane, 'real')
    ) {
      if (b.effects > effects)
        decline(e, 'a mask or a base of a mask with an effect');
      return lists.mask(e, l, i);
    }
    // Of a list of points, each `At` is the point or a point of NaN
    // (`at()`), as `Map(k ↦ At(P, k), I)` is. A list of booleans
    // declines: an index out of range would put `undefined` in it.
    if (
      flat(i) &&
      (flat(l) || points) &&
      isSubLane(t.lane, 'real') &&
      isSubLane(type(i).lane, 'real')
    ) {
      const gathered = lists.over(
        e,
        lists.listSource(i),
        '',
        (x) => at(e, l, x),
        false,
        e
      );
      // A collection index always constructs a List, even when the
      // element type is open or a position can be missing.
      if (can.fullRuntime && !points) cx.listValues.add(gathered);
      return gathered;
    }
    if (type(i).shape.length > 0)
      decline(e.ops[1], 'a list where a scalar is required');
    if (constant(i) === undefined && isSubLane(type(i).lane, 'real')) {
      const pairs = lists.pairRows(e, l);
      if (pairs) return readRow(e, pairs, i);
    }
    return at(e, l, i);
  };

  // The arms around the place being lowered of the calls through a field of
  // a list of records (`applyCall()`), multiplied.
  let fieldArms = 1;
  const MAX_FIELD_ARMS = 256;

  const applyCall = (
    e: Fn,
    want: boolean,
    captures: Map<string, Binding> | undefined,
    chosen?: Expression
  ): V | undefined => {
    // `Apply(Function(body, p1, …), a1, …)`: the body with each
    // parameter bound to its argument, each argument evaluated once, in
    // order, before it. (`Apply(g, x)` of a name is the call `g(x)` in
    // the canonical form.) `Apply(Derivative(g, n…), a1, …)` is the
    // application of the function literal of the derivative; with none,
    // a numerical derivative on JavaScript when the interpreter
    // uses the same stencil. An `Apply` admitted whole passes the
    // admission to the body (`passesWhole()`): a list of rows.
    const wholeValue = passesWhole(e);
    const [g0, ...args] = e.ops;
    let g = g0;
    if (isFunction(g, 'Field') && g.nops === 2) {
      const member = colorMemberCall(g.ops[0], g.ops[1], args);
      if (member !== undefined) return member;
    }
    let f: Expression | undefined = chosen ?? g;
    // A call through a field of a record: Apply binds the arguments as for
    // a literal at this site. Where the field can hold several functions,
    // the code tests its index, and each arm is the call of one function.
    // One arm runs, so the arguments are evaluated once.
    if (
      f === g &&
      can.fullRuntime &&
      isFunction(g, 'Field') &&
      isString(g.op2) &&
      isLibrary(g)
    ) {
      const r = isSymbol(g.op1) ? bound(g.op1.symbol) : value(g.op1);
      const t = r === undefined ? undefined : type(r);
      const k = t && isRecord(t) ? (t.names?.indexOf(g.op2.string) ?? -1) : -1;
      const held = t?.fields?.[k];
      if (held?.engine !== undefined) f = engineValues[held.engine];
      if (held?.functions !== undefined) {
        // The arguments are lowered in each arm, so a call in an argument
        // of another one multiplies the arms.
        const outer = fieldArms;
        if (outer * held.functions.length > MAX_FIELD_ARMS)
          decline(
            e,
            `calls through a field of a list of records, one in an argument of another, with more than ${MAX_FIELD_ARMS} branches`
          );
        const index = records.copying(g, () => records.field(g, r!, k));
        const call = ([j, ...rest]: readonly number[]): V | undefined => {
          const one = () => applyCall(e, want, captures, engineValues[j]);
          if (rest.length === 0) return one();
          const test = b.op(
            'eq',
            [index, b.constant(j, 'integer')],
            scalarType('boolean')
          );
          return branch(e, test, one, () => call(rest), want);
        };
        fieldArms = outer * held.functions.length;
        try {
          return call(held.functions);
        } finally {
          fieldArms = outer;
        }
      }
    }
    // `D(f)` of a function of one variable is `Derivative(f)`.
    if (isFunction(g, 'D') && isFunctionForm('D', g.ops)) {
      if (parameterNames(g.op1)?.length !== 1)
        decline(g, 'a derivative of a function of several variables');
      g = ce._fn('Derivative', [g.op1, ce.One]);
    }
    if (isFunction(g, 'Derivative')) {
      const h = g.ops[0];
      const lit = isSymbol(h) ? userBinding(h as never)?.literal : h;
      const k = g.ops.slice(1).reduce((n, o) => n + Math.floor(o.N().re), 0);
      const large = k >= 3 && lit !== undefined && prefersJetDerivative(lit, k);
      if (!large)
        f = closedForm(
          g,
          () => derivativeClosedForm('Derivative', g.ops),
          true
        );
      if (f === g || f === undefined) {
        // Only when the derivative stays whole does N() take the
        // same stencil (numericDerivativeOfApply). A partial closed
        // form containing another derivative is not such a case.
        const name =
          isFunction(lit, 'Function') && lit.nops === 2
            ? parameterName(lit.ops[1])
            : undefined;
        const order = g.ops[1];
        if (
          !can.hostProgram ||
          g.nops !== 2 ||
          !isNumber(order) ||
          ![1, 2, 3].includes(order.re) ||
          args.length !== 1 ||
          name === undefined ||
          !isFunction(lit, 'Function') ||
          lit.ops[0].isPure !== true
        )
          decline(g, NO_CLOSED_FORM);
        if (large) {
          // Never expand a large third derivative. If even the first
          // differentiation failed, the engine reuses that failure
          // for higher orders (the nested radical in 7kn7eakzkd).
          closedForm(g, () => {
            const first = ce.function('Derivative', [h, ce.One]);
            if (!first.evaluate().isSame(first) || !g.evaluate().isSame(g))
              decline(g, NO_CLOSED_FORM);
            return undefined;
          });
        } else if (!g.evaluate().isSame(g)) decline(g, NO_CLOSED_FORM);
        const point = scalar(args[0]);
        if (!isSubLane(type(point).lane, 'real'))
          decline(e, 'the point of a derivative is not real');
        // The stencil of the call `f(t)`, not of the body written here:
        // a call reads the free names of the body where `f` is defined
        // (a name that this walk binds, a `Sum` index `a`, is not read).
        // The call holds `h` itself, so its binding is the one the
        // derivative was admitted for, not the one of a name in scope.
        const call = ce.function('Apply', [h, ce.symbol(name)]);
        return numericDerivative(e, point, name, call, order.re);
      }
    }
    // A parameter is a name, or a name with a declared type
    // (`Typed(H, 'list<real>')`).
    const names = isFunction(f, 'Function')
      ? f.ops
          .slice(1)
          .map((p) =>
            isFunction(p, 'Optional') ? '' : (parameterName(p) ?? '')
          )
      : [];
    if (
      !isFunction(f, 'Function') ||
      names.length !== args.length ||
      names.includes('')
    )
      decline(
        e,
        '`Apply` of a value that is not a function literal of one parameter per argument'
      );
    let applied: Fn = f;
    // The IR type of each typed parameter, from the literal's signature:
    // a scalar, or a list or a tuple of numbers, or on JavaScript a list
    // of lists of two lengths not stated (`rowsParameter()`). A union
    // (`real | list<real>`) is settled by its argument (below); another
    // type declines. A type that
    // settles no shape (`settlesNoShape()`: `collection<any> | tuple`,
    // the type that the document preparation writes for a parameter
    // read as a point) is no declaration of a shape: the parameter is
    // one of no stated type,
    // as the parameter of a user function (`define()`), and its
    // argument gives the shape (CE-1909).
    //
    // A union of shapes that the program states (`real | list<real>`)
    // is settled on JavaScript by the argument, as at a parameter of a
    // named function (CE-2544, CE-2876): the static type of the
    // argument must prove the union, as the interpreter checks the
    // argument. The literal is boxed again with the parameter declared
    // `any` (`retypeApplied()`), so that no node of the body has the
    // static type of the union: the parameter is one of no stated type,
    // a list argument binds whole, and `v is real` in the body is
    // decided by the static type of the argument, so the arm not taken
    // is not lowered. Where the copy is not the same program, the
    // literal is lowered as written, with the parameter read as one of
    // no stated type.
    const statedType = (lit: Fn, i: number): Type | undefined => {
      const s = lit.type.type;
      return isFunction(lit.ops[i + 1], 'Typed') &&
        typeof s === 'object' &&
        s.kind === 'signature'
        ? s.args?.[i]?.type
        : undefined;
    };
    const parameterIR = (t: Type) =>
      tupleOrInputType(t, cx.wide) ??
      (can.fullRuntime ||
      (can.numbers === 'bigint' && cx.rowsElementLane(t) !== undefined)
        ? rowsParameter(t, cx.wide)
        : undefined);
    const settledUnion = (t: Type | undefined): t is Type =>
      t !== undefined &&
      can.fullRuntime &&
      !settlesNoShape(t) &&
      parameterIR(t) === undefined &&
      isUnionParam(t, true);
    const unions = names.map((_, i) => {
      const t = statedType(applied, i);
      if (!settledUnion(t)) return undefined;
      // A parameter of such a literal, declared `any`, holds a value of
      // the static type of its own argument.
      const own = args[i].valueDefinition;
      const s = (own && cx.appliedParams.get(own)) ?? args[i].type.type;
      checkUnionArgument(args[i], 'Apply', names[i], s, t);
      return s;
    });
    if (unions.some((t) => t !== undefined))
      applied = fns.retypeApplied(e, applied, unions) ?? applied;
    const sig = applied.type.type;
    const declared = applied.ops.slice(1).map((p, i) => {
      if (!isFunction(p, 'Typed')) return undefined;
      const t = statedType(applied, i);
      if (t !== undefined && settlesNoShape(t)) return undefined;
      const ir = t === undefined ? undefined : parameterIR(t);
      // A proven union (above), of a literal that could not be boxed
      // again.
      if (unions[i] !== undefined && settledUnion(t)) return undefined;
      if (t === undefined || ir === undefined)
        decline(
          p,
          `a parameter of \`Apply\` whose type is not a scalar, a list or a tuple of numbers${t === undefined ? '' : ` (\`${engineTypeToString(t)}\`)`}`,
          t !== undefined && hasUnsettledShape(t) ? UNSETTLED_SHAPE : undefined
        );
      return { ...ir, tuple: tupleAxis(t), t };
    });
    // Explicit broadcast maps even when the body reduces or ignores
    // the parameter, or reads it as a scalar bound or condition. Other
    // arguments bind whole. With no declared map, a pointwise use of
    // an untyped parameter permits the same loop as an optimization.
    const broadcast = literalMappedParameters(sig);
    const mapsAt = listMapsAt(sig, applied, broadcast);
    const whole = declared.map((d) => (d?.shape.length ?? 0) > 0);
    const values = args.map((a, i) => {
      const d = declared[i];
      // A parameter of the lane `rows` binds a list of lists of
      // run-time length whole, as a parameter of a user function does:
      // of lists of integers, one of lists of integers only.
      if (d?.lane === 'rows')
        return fns.checkRows(
          e,
          a,
          fns.rowsArgument(a, d.t),
          d,
          `\`${names[i]}\``
        );
      // The checks read the argument before it is widened to the lane
      // of its parameter, so a widening cannot hide a mismatch. `List()`
      // at a parameter declared a flat list of integers or reals is the
      // empty list of that lane.
      const empty = d === undefined ? undefined : emptyListLane(a, d.t);
      const raw =
        empty === undefined
          ? value(d === undefined ? moved(a) : a)!
          : emptyList(a as Fn, empty);
      const v = d === undefined ? raw : widen(raw, d.lane);
      const t = type(raw);
      // An argument at a list or a tuple parameter must have its
      // declared shape (the positions of a tuple, a stated length); a
      // scalar argument, its lane (below).
      const notDeclared = (at: string) =>
        decline(
          a,
          `an argument of \`Apply\` that is not \`${engineTypeToString(d!.t)}\`${at}, the type of its parameter \`${names[i]}\``
        );
      if (d !== undefined && whole[i]) {
        const n = t.shape[0];
        const want = parameterType(d, t);
        // A list parameter (not of tuples) binds a list argument whole,
        // and the interpreter does not check its elements (a `list<real>`
        // argument at a `list<integer>` parameter: CE-1483): a list of
        // reals keeps its own lane, every read gives the interpreter's
        // number. A tuple argument is an `incompatible-type` error.
        if (
          d.tuple === undefined &&
          !tuples.has(raw) &&
          n !== undefined &&
          t.shape.length === d.shape.length &&
          isSubLane(t.lane, 'real') &&
          isSubLane(d.lane, 'real') &&
          isSubType(t, { ...want, lane: t.lane } as IRType, constant)
        )
          return isSubLane(t.lane, d.lane) ? v : raw;
        if (
          n === undefined ||
          !fns.matchesParameter(raw, d, want) ||
          !isSubtype(a.type.type, d.t)
        )
          notDeclared('');
        return v;
      }
      // A tuple is one argument even at a broadcastable parameter.
      const maps =
        mapsAt(i, false) && (broadcast === undefined || tuples.get(raw) !== 0);
      if (d === undefined && t.shape.length > 0 && !maps) {
        whole[i] = true;
        return raw;
      }
      if (t.shape.length > 0 && !(maps && fns.flatNumericList(raw)))
        decline(
          a,
          'a list or a tuple argument of `Apply` (the interpreter may map the function over it)'
        );
      // A typed scalar parameter takes a scalar, or each element of a
      // list mapped over it, of its lane. The engine type of the
      // argument need not prove the declared type: an argument value
      // outside the type of its parameter is unspecified in compiled
      // code (user decision 2026-11-19, CE-1503; `docs/COMPILATION-MODEL.md`,
      // "Caveats of compiled code"), so `a: real | signed_infinity | nan`
      // binds at `p: real` (CE-1498). A value of the real lane binds at
      // an `integer` parameter with its own lane (an untyped local, of
      // the engine type `number`, CE-1485): every integer value gives
      // the interpreter's number (`mode: 'bigint'` has no real value).
      if (d !== undefined && !isSubLane(t.lane, d.lane)) {
        if (t.lane === 'real' && d.lane === 'integer') return raw;
        notDeclared(t.shape.length > 0 ? ' at each element' : '');
      }
      return v;
    });
    // The arguments are lowered once: their effects run once. Lists of
    // different lengths are `incompatible-dimensions` for the
    // interpreter (`applyLiteralMapped()`): of stated lengths, a decline.
    const sources = values.map((v, i) =>
      type(v).shape.length > 0 && !whole[i] ? lists.listSource(v) : undefined
    );
    // A record callback was defined outside this function. Lower its
    // arguments in the caller, but hide its locals from the body (a
    // parameter called Pi must not replace the library constant).
    const isolated = captures !== undefined || isFunction(g, 'Field');
    const bind = (frame: Frame, k?: V) => {
      captures?.forEach((binding, n) => frame.names.set(n, binding));
      names.forEach((n, i) =>
        frame.names.set(n, {
          v: k === undefined ? values[i] : (sources[i]?.at(k) ?? values[i]),
          role: 'index',
        })
      );
    };
    const mapped = sources.filter((s) => s !== undefined);
    if (new Set(mapped.flatMap((s) => constant(s.length) ?? [])).size > 1)
      decline(e, '`Apply` of lists of different lengths');
    if (mapped.length > 0) {
      // The body is an element of the value of `e` (`appliedWhole()`).
      markApply(e, false);
      const length =
        broadcast === undefined
          ? lists.shortest(e, mapped)
          : lists.broadcastLength(e, mapped);
      const cell = (k: V) =>
        withFrame(
          true,
          (frame) => {
            bind(frame, k);
            return value(applied.ops[0])!;
          },
          isolated
        );
      const result = lists.over(
        e,
        { length, at: (k) => k },
        '',
        cell,
        false,
        applied
      );
      mappedLists.add(result);
      return result;
    }
    // The value of `e` is the body (`appliedWhole()`).
    markApply(e, true);
    return withFrame(
      false,
      (frame) => {
        bind(frame);
        return wholeValue
          ? wholeRows(passed(applied.ops[0]))
          : value(passed(applied.ops[0]), want);
      },
      isolated
    );
  };

  const mapCall = (e: Fn): V => {
    if (e.nops > 2) return lists.mapLists(e);
    if (e.nops !== 2) decline(e, '`Map` with no list');
    // The only callback on array rows is a terminal snapshot. Its
    // ListFrom reads this row alone and checkGuards rules out later
    // effects, including in a caller.
    const [fn, xs] = e.ops;
    const table = arrays.table(xs);
    if (table !== undefined && isFunction(fn, 'Function') && fn.nops === 2) {
      const [body, param] = fn.ops;
      const read =
        isFunction(body, 'Block') && body.nops === 1 ? body.ops[0] : body;
      if (
        isSymbol(param) &&
        isFunction(read, 'ListFrom') &&
        read.nops === 1 &&
        isSymbol(read.ops[0], param.symbol) &&
        param.valueDefinition !== undefined &&
        read.ops[0].valueDefinition === param.valueDefinition &&
        isLibrary(e) &&
        isLibrary(fn) &&
        isLibrary(read) &&
        fn.isValid &&
        read.type.type !== 'error'
      )
        return lists.snapshot(e, table, (row) => arrays.listFrom(e, row));
    }
    const callback = isSymbol(fn)
      ? resolveCallback(fn, fn.symbol, 1)
      : undefined;
    if (callback) {
      // Evaluate the list in the caller. The callback sees only its
      // own parameter and the same constants as in a direct call.
      const f = callback.literal;
      const p = isFunction(f.ops[1], 'Typed') ? f.ops[1].op1 : f.ops[1];
      const stated = callback.callback[0];
      if (
        !isSymbol(p) ||
        !f.op1.isPure ||
        !f.isValid ||
        f.type.type === 'error' ||
        !isLibrary(f)
      )
        decline(e, 'an impure or invalid function parameter in Map');
      const s = lists.source(moved(xs));
      const captures = callback.captures?.();
      const element = (x: V) => {
        if (type(x).shape.length !== 0 || !isSubLane(type(x).lane, 'real'))
          decline(e, 'a mapped function parameter requires numeric elements');
        if (
          stated !== undefined &&
          !isUntyped(stated) &&
          !isSubtype(type(x).lane === 'integer' ? 'integer' : 'real', stated)
        )
          decline(
            e,
            `a mapped function parameter of type \`${engineTypeToString(stated)}\`, which the elements do not prove`
          );
        return withFrame(
          true,
          (frame) => {
            captures?.forEach(({ name, definition, v }) =>
              frame.names.set(name, {
                v,
                role: 'index',
                parameter: definition as BoxedValueDefinition,
              })
            );
            frame.names.set(p.symbol, { v: x, role: 'index' });
            return value(moved(f.op1))!;
          },
          true
        );
      };
      const result = lists.over(e, s, '', element, false, f);
      mappedLists.add(result);
      return result;
    }
    return lists.build(e, xs, fn, false);
  };

  /** A product. With a rational constant `p/q` whose denominator is not a
   *  power of two, it is `(p · factors) / q` (`div.q`): `Floor(x/49)` at 49
   *  is 1, where the product by the double of `1/49` gives 0 (`README.md`,
   *  "The contracts"). The constant can be a free name that holds it, or a
   *  local that no `Assign` writes (CE-1191); several are one constant. */
  const product = (e: Fn): V => {
    const ratio = (x: Expression) => {
      const n =
        numberOf(x) ??
        (isSymbol(x) ? lookup(x.symbol)?.binding.exact : undefined);
      const pq = n !== undefined ? n.toRational() : null;
      return pq !== null &&
        pq.every(Number.isSafeInteger) &&
        (BigInt(pq[1]) & (BigInt(pq[1]) - 1n)) !== 0n
        ? pq
        : undefined;
    };
    const rs = can.numbers === 'bigint' ? [] : e.ops.map(ratio);
    let ks = rs.flatMap((r, i) => (r ? [i] : []));
    const of = (is: number[]) =>
      is.reduce(([m, n], i) => [m * rs[i]![0], n * rs[i]![1]], [1, 1]);
    if (!of(ks).every(Number.isSafeInteger)) ks = ks.slice(0, 1);
    const values = e.ops.map((x, i) =>
      ks.includes(i) ? undefined : value(x)!
    );
    const rest = values.filter((v): v is V => v !== undefined);
    if (ks.length === 0 || rest.some((v) => type(v).lane === 'complex'))
      return apply(
        e,
        'Multiply',
        values.map((v, i) => v ?? value(e.ops[i])!)
      );
    for (const c of ks.map((i) => e.ops[i]))
      if (isSymbol(c) && !lookup(c.symbol) && !held(c.symbol)!.library)
        b.captures.add(c.symbol);
    const [p, q] = of(ks);
    const mul = (xs: V[]) =>
      xs.length === 1 ? xs[0] : apply(e, 'Multiply', xs);
    const scalars = rest.filter((v) => type(v).shape.length === 0);
    const lists = rest.filter((v) => type(v).shape.length > 0);
    // The interval mode, with a constant marked `inexact` among the scalars
    // (`π`) and a factor that is not a constant: the product of the rational
    // and the constants is one constant, folded as a closed node (`N()` and
    // one ulp) or else `(π / q) · p` as on the earlier target, computed
    // once, times the other factors. Else the division stays last: `1/3 · 6`
    // is the point 2.
    const c0 =
      can.numbers === 'interval'
        ? scalars.find((v) => inexacts.has(v))
        : undefined;
    if (c0 !== undefined && rest.some((v) => constant(v) === undefined)) {
      const fixed = (i: number) =>
        ks.includes(i) || constant(values[i]!) !== undefined;
      const closed = e.ops.filter((_, i) => fixed(i));
      const others = values.filter((_, i) => !fixed(i)) as V[];
      const folded = closedValue(ce.function('Multiply', closed) as Fn);
      if (folded !== undefined) return mul([folded, ...others]);
      const cq = apply(e, ofOp('div.q'), [c0, b.constant(q, 'integer')]);
      const kq = p === 1 ? cq : mul([cq, b.constant(p, 'integer')]);
      // `c0` once, by position: a constant repeated (`π·π`) is one value.
      const at = scalars.indexOf(c0);
      return mul([kq, ...scalars.filter((_, i) => i !== at), ...lists]);
    }
    let factors = lists;
    if (scalars.length > 0) {
      let s = mul(
        p === 1 || p === -1 ? scalars : [b.constant(p, 'integer'), ...scalars]
      );
      if (p === -1) s = apply(e, 'Negate', [s]);
      factors = [s, ...lists];
    } else if (p !== 1) factors = [b.constant(p, 'integer'), ...lists];
    const v = mul(factors);
    return apply(e, ofOp('div.q'), [v, b.constant(q, 'integer')]);
  };

  /** The numerator and the denominator (`> 0`) of an exact rational literal,
   *  `undefined` for any other expression. */
  const rational = (op: Expression): [bigint, bigint] | undefined => {
    const n = literalNumber(op);
    if (n === undefined || !n.isExact) return undefined;
    const nv = n.numericValue;
    if (typeof nv === 'number')
      return Number.isInteger(nv) ? [BigInt(nv), 1n] : undefined;
    return nv instanceof ExactNumericValue &&
      BigInt(nv.imRational[0]) === 0n &&
      nv.radical === 1
      ? [BigInt(nv.rational[0]), BigInt(nv.rational[1])]
      : undefined;
  };

  // The SSA value proved even on the current path through a loop body.
  // A write, a shadowing declaration or a nested loop that carries the
  // local supplies a different value. No fact attaches to the name.
  let even: V | undefined;

  /** Epsil lowers while to a break on the negated test. When SKIP is
   *  false, a branch that sets it to true was not taken. Read the actual
   *  IR operations so a user definition cannot establish the proof. */
  const testOnPass = (skip: V): V | undefined => {
    if (!can.fullRuntime || can.complex) return;
    const jump = b.producers.get(skip);
    if (jump?.k !== 'if') return;
    const slot = jump.outs.indexOf(skip);
    if (b.constants.get(jump.then.yields[slot]) !== true) return;
    const not = b.defs.get(jump.cond);
    if (not?.op !== 'not') return;
    return not.args[0];
  };

  const evenOnPass = (skip: V): V | undefined => {
    const test = testOnPass(skip);
    if (test === undefined) return;
    const eq = b.defs.get(test);
    if (
      eq?.op !== 'eq' ||
      type(eq.args[1]).lane !== 'integer' ||
      b.constants.get(eq.args[1]) !== 0
    )
      return;
    const mod = b.defs.get(eq.args[0]);
    if (mod?.op !== 'mod.int' || b.constants.get(mod.args[1]) !== 2) return;
    const x = mod.args[0];
    if (type(x).shape.length === 0) return x;
  };

  /** The canonical product by the exact rational 1/2, or a division
   *  that kept its literal divisor. */
  const isHalving = (node: Expression, op: string, args: V[], x: V) => {
    if (!isFunction(node) || node.nops !== 2) return false;
    if (op === 'div' && node.operator === 'Divide')
      return (
        args[0] === x &&
        b.constants.get(args[1]) === 2 &&
        isNumber(node.ops[1]) &&
        node.ops[1].isSame(2)
      );
    if (op !== 'mul' || node.operator !== 'Multiply') return false;
    const i = args.indexOf(x);
    if (i < 0 || b.constants.get(args[1 - i]) !== 0.5) return false;
    const half = rational(node.ops[1 - i]);
    return half?.[0] === 1n && half[1] === 2n;
  };

  /** The bigint mode: `(a − Mod(a, c)) / c` is `⌊a/c⌋`, the floor division
   *  `floordiv.int` of the integers `a` and `c`, because `Mod` is the
   *  remainder with the sign of the divisor. Of a literal `c > 1`, the
   *  canonical form is the product `p/c · (a − Mod(a, c))`, which is
   *  `p·⌊a/c⌋`. The interpreter reads `a` and `c` twice and the code reads
   *  them once, so each must be pure and write no variable. `undefined` when
   *  `e` is not such a quotient of two integers. */
  const flooredQuotient = (e: Fn): V | undefined => {
    if (e.nops !== 2) return undefined;
    // The dividend `x`, the divisor `c` (an expression, or the literal
    // denominator `q`), and the factor `p` of the product.
    let [x, c]: [Expression, Expression | undefined] = [e.ops[0], e.ops[1]];
    let [p, q]: [bigint, bigint | undefined] = [1n, undefined];
    if (e.operator === 'Multiply') {
      const k = e.ops.findIndex((op) => rational(op) !== undefined);
      if (k < 0) return undefined;
      [p, q] = rational(e.ops[k])!;
      if (q === 1n) return undefined;
      [x, c] = [e.ops[1 - k], undefined];
    }
    const library = (y: Expression, name: string, n: number) =>
      isFunction(y, name) && y.nops === n && isLibrary(y as Fn);
    // `a` is the sum of the other terms: the canonical form flattens
    // `(x - 1) - Mod(x - 1, 2)` into `x - Mod(x - 1, 2) - 1`, and
    // `(n - Mod(n, c)) - Mod(n - Mod(n, c), c)` into
    // `n - Mod(n - Mod(n, c), c) - Mod(n, c)`. The loop takes the term
    // `-Mod(a, c)` whose `a` is the sum of the other terms and whose `c` is
    // the divisor.
    if (!isFunction(x, 'Add') || !isLibrary(x) || x.nops < 2) return undefined;
    const terms = x.ops;
    const divisor = (mc: Expression) => {
      if (q === undefined) return mc.isSame(c!);
      const r = rational(mc);
      return r !== undefined && r[1] === 1n && r[0] === q;
    };
    let a: Expression | undefined;
    for (const [k, y] of terms.entries()) {
      if (!library(y, 'Negate', 1)) continue;
      const m = (y as Fn).ops[0];
      if (!library(m, 'Mod', 2) || !divisor((m as Fn).ops[1])) continue;
      const others = terms.filter((_, i) => i !== k);
      const sum = others.length === 1 ? others[0] : ce.function('Add', others);
      // The dividend of the `Mod` is a node of the program: `sum` is built
      // here, outside its scopes.
      if (!(m as Fn).ops[0].isSame(sum)) continue;
      a = (m as Fn).ops[0];
      if (q !== undefined) c = (m as Fn).ops[1];
      break;
    }
    if (a === undefined) return undefined;
    const pure = (y: Expression) =>
      y.isPure === true && facts(y).writes.size === 0;
    if (!pure(a) || !pure(c!)) return undefined;
    const [va, vc] = [value(a)!, value(c!)!];
    if (
      [va, vc].some((v) => type(v).lane !== 'integer' || type(v).shape.length)
    )
      return undefined;
    const quotient = apply(e, ofOp('floordiv.int'), [va, vc]);
    if (p === 1n) return quotient;
    return apply(e, 'Multiply', [
      b.constant(Number.isSafeInteger(Number(p)) ? Number(p) : p, 'integer'),
      quotient,
    ]);
  };

  /** The bigint mode: `(-1)^j` of an integer `j` is `1 - 2·Mod(j, 2)`, for
   *  a negative `j` as well (the value is `±1`, never a rational). A base
   *  that is not the literal `-1` is `undefined`. */
  const signPower = (e: Fn): V | undefined => {
    if (e.nops !== 2 || !isLibrary(e) || e.ops[1].isInteger !== true)
      return undefined;
    const base = rational(e.ops[0]);
    if (base === undefined || base[0] !== -1n || base[1] !== 1n)
      return undefined;
    const j = value(e.ops[1])!;
    if (type(j).lane !== 'integer' || type(j).shape.length !== 0)
      return undefined;
    const int = (k: number) => b.constant(k, 'integer');
    const parity = apply(e, 'Mod', [j, int(2)]);
    return apply(e, 'Subtract', [
      int(1),
      apply(e, 'Multiply', [int(2), parity]),
    ]);
  };

  /** The bigint mode: `x` holds a quotient, a rational literal that is not
   *  an integer or a `Divide`, under `Add`, `Subtract`, `Negate`,
   *  `Multiply` and a `Power` from 2 to 8 of the library: the nodes that
   *  `ratio()` reads. Each node
   *  is read once (`quotients`): each level of a nested sum asks again. */
  const quotients = new WeakMap<Expression, boolean>();
  const hasQuotient = (x: Expression): boolean => {
    let q = quotients.get(x);
    if (q !== undefined) return q;
    const r = rational(x);
    if (r !== undefined) q = r[1] !== 1n;
    else if (!isFunction(x) || !isLibrary(x)) q = false;
    else if (x.operator === 'Divide') q = x.nops === 2;
    // A power from 2 to 8 of a quotient: the quotient of the powers.
    else if (x.operator === 'Power')
      q = smallExponent(x) !== undefined && hasQuotient(x.ops[0]);
    // Of the arity that `ratio()` reads: another one is lowered as written.
    else if (x.operator === 'Negate' && x.nops !== 1) q = false;
    else if (x.operator === 'Subtract' && x.nops !== 2) q = false;
    else q = QUOTIENT_HEADS.has(x.operator) && x.ops.some(hasQuotient);
    quotients.set(x, q);
    return q;
  };

  /** An integer constant of the bigint mode. */
  const bigConstant = (k: bigint): V =>
    b.constant(Number.isSafeInteger(Number(k)) ? Number(k) : k, 'integer');
  const valueOf = (n: V | bigint): V =>
    typeof n === 'bigint' ? bigConstant(n) : n;

  /** The product of `factors`, its constants folded into one first factor
   *  (none when it is 1, a `Negate` when it is −1). */
  const times = (x: Fn, factors: (V | bigint)[]): V | bigint => {
    let k = 1n;
    const vs: V[] = [];
    for (const f of factors)
      if (typeof f === 'bigint') k *= f;
      else vs.push(f);
    if (vs.length === 0) return k;
    const m = vs.length === 1 ? vs[0] : apply(x, 'Multiply', vs);
    if (k === 1n) return m;
    if (k === -1n) return apply(x, 'Negate', [m]);
    return apply(x, 'Multiply', [bigConstant(k), ...vs]);
  };

  /** `r` with a constant denominator: a divisor known at run time is the
   *  checked exact division of the numerator by it. */
  const settled = (x: Fn, r: Ratio): { num: V | bigint; den: bigint } =>
    typeof r.den === 'bigint'
      ? { num: r.num, den: r.den }
      : {
          num: apply(x, ofOp('exactdiv.int'), [valueOf(r.num), r.den]),
          den: 1n,
        };

  /** `num/den` with a constant denominator made positive and reduced with a
   *  constant numerator; a constant denominator 0 is a value (`n/0` is the
   *  pole of its exact division). */
  const normalized = (x: Fn, num: V | bigint, den: V | bigint): Ratio => {
    if (typeof den !== 'bigint') return { num, den };
    if (den === 0n) return { num, den: bigConstant(0n) };
    if (den < 0n) [num, den] = [times(x, [-1n, num]), -den];
    if (typeof num !== 'bigint') return { num, den };
    const g = bigGcd(num, den);
    return { num: num / g, den: den / g };
  };

  /** The product of `rs`: the product of the numerators over the product
   *  of the denominators, the common factor of their constants removed. */
  const ratioProduct = (x: Fn, rs: Ratio[]): Ratio => {
    let [k, c] = [1n, 1n];
    const nums: V[] = [];
    const dens: V[] = [];
    for (const r of rs) {
      if (typeof r.num === 'bigint') k *= r.num;
      else nums.push(r.num);
      if (typeof r.den === 'bigint') c *= r.den;
      else dens.push(r.den);
    }
    // `0·x` is 0, and `x` is still evaluated: it can be a pole.
    const g = k === 0n ? c : bigGcd(k, c);
    [k, c] = [k / g, c / g];
    return {
      num: times(x, [k, ...nums]),
      den: dens.length === 0 ? c : valueOf(times(x, [c, ...dens])),
    };
  };

  /** The sum of `rs` over one common denominator, the least common
   *  multiple of the constant denominators times each denominator known at
   *  run time: one quotient, so that `(n^2 + n)/2` is an integer at an odd
   *  `n`, and `n/m + k/j` is `(n·j + k·m)/(m·j)`. */
  const ratioSum = (x: Fn, rs: Ratio[]): Ratio => {
    const dens = [
      ...new Set(rs.flatMap((r) => (typeof r.den === 'bigint' ? [] : [r.den]))),
    ];
    const lcm = rs.reduce(
      (d, r) =>
        typeof r.den === 'bigint' ? (d / bigGcd(d, r.den)) * r.den : d,
      1n
    );
    let k = 0n;
    // The greatest common divisor of the factors of the terms that are not
    // constants: `num` is `k` modulo it.
    let g = 0n;
    const terms: V[] = [];
    for (const r of rs) {
      if (typeof r.num !== 'bigint' && typeof r.den === 'bigint')
        g = bigGcd(g, lcm / r.den);
      const scale =
        typeof r.den === 'bigint'
          ? [lcm / r.den, ...dens]
          : [lcm, ...dens.filter((d) => d !== r.den)];
      const t = times(x, [...scale, r.num]);
      if (typeof t === 'bigint') k += t;
      else terms.push(t);
    }
    const den = dens.length === 0 ? lcm : valueOf(times(x, [lcm, ...dens]));
    if (terms.length === 0) return normalized(x, k, den);
    if (k !== 0n) terms.push(bigConstant(k));
    const num = terms.length === 1 ? terms[0] : apply(x, 'Add', terms);
    // `n + 1/3` is `(3n + 1)/3`, and `3n + 1` is 1 modulo 3: never a
    // multiple of 3. With constant denominators only.
    const never = dens.length === 0 && k % bigGcd(g, lcm) !== 0n;
    return never ? { num, den, never } : { num, den };
  };

  /** The bigint mode: the value of `x` as a quotient of integers
   *  (`Ratio`). A rational literal is its numerator and its denominator;
   *  `Add`, `Subtract`, `Negate`, `Multiply`, `Divide` and `Power` combine the
   *  quotients of their operands over a common denominator, a constant or
   *  a value known at run time; any other node is a value of the integer
   *  lane, with the denominator 1. The node that needs the value makes it
   *  one checked exact division (`quotient()`). */
  const ratio = (x: Expression): Ratio => {
    const r = rational(x);
    if (r !== undefined)
      return r[1] < 0n ? { num: -r[0], den: -r[1] } : { num: r[0], den: r[1] };
    if (isFunction(x) && hasQuotient(x)) {
      const minus = (q: Ratio) => ratioProduct(x, [{ num: -1n, den: 1n }, q]);
      switch (x.operator) {
        case 'Negate':
          if (x.nops === 1) return minus(ratio(x.ops[0]));
          break;
        case 'Subtract':
          if (x.nops === 2) {
            const p = ratio(x.ops[0]);
            return ratioSum(x, [p, minus(ratio(x.ops[1]))]);
          }
          break;
        case 'Add':
          return ratioSum(x, x.ops.map(ratio));
        case 'Power': {
          const p = ratio(x.ops[0]);
          return ratioProduct(
            x,
            Array.from({ length: smallExponent(x)! }, () => p)
          );
        }
        case 'Multiply': {
          const v = flooredQuotient(x);
          if (v !== undefined) return { num: v, den: 1n };
          return ratioProduct(x, x.ops.map(ratio));
        }
        case 'Divide': {
          const v = flooredQuotient(x);
          if (v !== undefined) return { num: v, den: 1n };
          const p = ratio(x.ops[0]);
          const q = ratio(x.ops[1]);
          // `p/q` is `(p.num · q.den) / (p.den · q.num)`. A divisor that is
          // a constant other than 0 is the product by its inverse.
          if (
            typeof q.num === 'bigint' &&
            typeof q.den === 'bigint' &&
            q.num !== 0n
          ) {
            const s = q.num < 0n ? -1n : 1n;
            return ratioProduct(x, [p, { num: s * q.den, den: s * q.num }]);
          }
          return normalized(
            x,
            times(x, [p.num, q.den]),
            times(x, [p.den, q.num])
          );
        }
      }
    }
    const v = value(x)!;
    if (type(v).lane !== 'integer' || type(v).shape.length > 0)
      decline(
        x,
        'a quotient of a value that is not a scalar integer (the bigint mode)',
        BIGINT_LANE
      );
    const c = b.constants.get(v);
    return {
      num: typeof c === 'bigint' ? c : typeof c === 'number' ? BigInt(c) : v,
      den: 1n,
    };
  };

  /** The bigint mode: the value of the node `e` that holds a quotient
   *  (`hasQuotient()`), an integer, as one exact division: `(n^2 + n)/2` is
   *  `bexactDiv(n^2 + n, 2)`, and a value that is not an integer throws a
   *  `RangeError` at run time. A constant that is not an integer declines.
   *  `undefined` when `e` holds no quotient. */
  const quotient = (e: Fn): V | undefined => {
    if (!hasQuotient(e)) return undefined;
    const r = ratio(e);
    if (r.never)
      decline(
        e,
        'a sum that is not an integer at any value of its operands (the bigint mode)',
        BIGINT_LANE
      );
    const { num, den } = settled(e, r);
    if (den === 1n) return valueOf(num);
    if (typeof num === 'bigint')
      decline(
        e,
        'a number that is not an integer (the bigint mode)',
        BIGINT_LANE
      );
    return apply(e, ofOp('exactdiv.int'), [num, bigConstant(den)]);
  };

  /** The bigint mode: `Floor`, `Ceil`, `Round` or `Truncate` of a quotient
   *  `a/d` of integers (`ratio()`: the canonical form of `n/2` is
   *  `Multiply(1/2, n)`), rounded with the floor division of integers:
   *  `Floor` is `⌊a/d⌋`, `Ceil` is `-⌊-a/d⌋`, `Truncate` is
   *  `sign(a)·sign(d)·⌊|a|/|d|⌋`, and `Round` (ties away from zero, the
   *  default `roundingTies`) is `sign(a)·sign(d)·⌊(2|a| + |d|)/2|d|⌋`. A
   *  divisor 0 is the pole of the floor division. Of the square root of an
   *  integer `t`, the integer square root `s`: `Ceil` adds 1 when `s² < t`,
   *  and `Round` when `s² + s < t` (no square root of an integer is a
   *  tie); a negative `t` is the pole `NaN`, where the interpreter leaves
   *  the rounding of the imaginary root unevaluated. `undefined` when the
   *  operand is neither. */
  const roundedQuotient = (e: Fn): V | undefined => {
    const [x] = e.ops;
    if (e.nops !== 1) return undefined;
    // An integer is its own rounding (the canonical `Floor(2n/2)` is
    // `Floor(n)`).
    if (x.isInteger === true) {
      const v = value(x)!;
      return type(v).lane === 'integer' && type(v).shape.length === 0
        ? v
        : undefined;
    }
    if (isFunction(x, 'Sqrt') && isLibrary(x) && x.nops === 1)
      return roundedRoot(e, x.ops[0]);
    if (!hasQuotient(x)) {
      // A value on the integer lane whose engine type is not `integer` (a
      // name of no declared type, `n - 1`) is its own rounding too.
      const v = value(x)!;
      return type(v).lane === 'integer' && type(v).shape.length === 0
        ? v
        : undefined;
    }
    if (e.operator === 'Round' && !SETTINGS.roundingTies(ce))
      decline(e, '`Round` with a roundingTies other than the default');
    const { num, den } = ratio(x);
    const a = valueOf(num);
    // A constant divisor is positive.
    const positive = typeof den === 'bigint';
    const d = valueOf(den);
    const floorDiv = (n: V, q: V) => apply(e, ofOp('floordiv.int'), [n, q]);
    if (e.operator === 'Floor') return floorDiv(a, d);
    if (e.operator === 'Ceil')
      return apply(e, 'Negate', [floorDiv(apply(e, 'Negate', [a]), d)]);
    const magnitude = apply(e, 'Abs', [a]);
    const size = positive ? d : apply(e, 'Abs', [d]);
    const k =
      e.operator === 'Truncate'
        ? floorDiv(magnitude, size)
        : floorDiv(
            apply(e, 'Add', [
              apply(e, 'Multiply', [bigConstant(2n), magnitude]),
              size,
            ]),
            positive
              ? bigConstant(2n * (den as bigint))
              : apply(e, 'Multiply', [bigConstant(2n), size])
          );
    const sign = apply(e, 'Sign', [a]);
    return apply(e, 'Multiply', [
      positive ? sign : apply(e, 'Multiply', [sign, apply(e, 'Sign', [d])]),
      k,
    ]);
  };

  /** `Floor`, `Ceil`, `Round` or `Truncate` of `Sqrt(t)` of an integer `t`
   *  (`roundedQuotient()`). */
  const roundedRoot = (e: Fn, t: Expression): V => {
    const v = value(t)!;
    if (type(v).lane !== 'integer' || type(v).shape.length > 0)
      decline(
        e,
        `\`${e.operator}\` of the square root of a value that is not an integer (the bigint mode)`,
        BIGINT_LANE
      );
    const s = apply(e, ofOp('integersqrt'), [v]);
    if (e.operator === 'Floor' || e.operator === 'Truncate') return s;
    const square = apply(e, 'Multiply', [s, s]);
    const below = apply(e, 'Less', [
      e.operator === 'Ceil' ? square : apply(e, 'Add', [square, s]),
      v,
    ]);
    return apply(e, 'Add', [s, apply(e, 'Boole', [below])]);
  };

  /** The bigint mode: a comparison with an operand that holds a quotient
   *  (`n < 7/2`, `Equal(n, 1/2)`, `n/m < 3`), exact: no operand is divided.
   *  `a/c < b/d` is `a·d < b·c` when `c` and `d` are constants (positive):
   *  the comparison `2n < 7`, and `2n = 1`, which is `False` at every `n`.
   *  With a denominator known at run time, the product `D` of those
   *  denominators has either sign: the comparison is `(a·d − b·c)·s` with
   *  0, where `s` is the sign of `D` as the floor division `⌊D/|D|⌋`, so
   *  that a denominator 0 is the pole of that division (the interpreter's
   *  `n/0` is not finite). Each operand of a chain is read once, and its
   *  pairs are joined as `node()` joins them. */
  const comparedRatios = (e: Fn, r: OperatorRow): V => {
    let prev = ratio(e.ops[0]);
    const pair = (i: number) => {
      const q = ratio(e.ops[i + 1]);
      const left = times(e, [prev.num, q.den]);
      const right = times(e, [q.num, prev.den]);
      const dens = [prev.den, q.den].filter(
        (d): d is V => typeof d !== 'bigint'
      );
      prev = q;
      if (dens.length === 0)
        return apply(e, r, [valueOf(left), valueOf(right)]);
      const d = valueOf(times(e, dens));
      const sign = apply(e, ofOp('floordiv.int'), [d, apply(e, 'Abs', [d])]);
      const difference = apply(e, 'Subtract', [valueOf(left), valueOf(right)]);
      return apply(e, r, [
        apply(e, 'Multiply', [difference, sign]),
        bigConstant(0n),
      ]);
    };
    return lazily(e, false, pair(0), e.nops - 1, pair);
  };

  /** The booleans `first`, `next(1)`, … `next(n - 1)` joined by `And`
   *  (`decides` false) or `Or` (true): each after the first is lowered in
   *  an arm, only when the values before it do not decide. */
  const lazily = (
    e: Fn,
    decides: boolean,
    first: V,
    n: number,
    next: (i: number) => V
  ): V => {
    const go = (acc: V, i: number): V => {
      if (i === n) return acc;
      const decided = () => b.constant(decides, 'boolean');
      const rest = () => go(next(i), i + 1);
      return branch(
        e,
        acc,
        decides ? decided : rest,
        decides ? rest : decided,
        true
      )!;
    };
    return go(first, 1);
  };

  /** `Xor`, `Equivalent`, `Nand`, `Nor` and `Implies`, made of `And`, `Or`
   *  and `Not`. The last three read an operand only when those before it do
   *  not decide, as the interpreter does; the first two read every operand.
   *  With a list of booleans, every operand is lowered and the operation
   *  threads, as `And` does. */
  const connective = (e: Fn): V => {
    const h = e.operator;
    const not = (v: V) => apply(e, 'Not', [v]);
    const threads = e.ops.some((o) => o.type.matches('list<boolean>'));
    const operand = (i: number): V => {
      const v = threads ? value(e.ops[i])! : scalar(e.ops[i]);
      if (type(v).lane !== 'boolean') decline(e.ops[i], 'not a boolean');
      return v;
    };
    if (!threads && h === 'Implies')
      return lazily(e, true, not(operand(0)), e.nops, operand);
    if (!threads && (h === 'Nand' || h === 'Nor'))
      return not(lazily(e, h === 'Nor', operand(0), e.nops, operand));
    const before = b.effects;
    const vs = e.ops.map((_, i) => operand(i));
    if (threads && b.effects > before)
      decline(e, `\`${h}\` of a list with an effect`);
    if (h === 'Implies') return apply(e, 'Or', [not(vs[0]), vs[1]]);
    if (h === 'Nand') return not(apply(e, 'And', vs));
    if (h === 'Nor') return not(apply(e, 'Or', vs));
    if (h === 'Equivalent') return sameTruth(e, vs[0], vs[1]);
    return vs.reduce((x, y) => not(sameTruth(e, x, y)));
  };

  /** The interpreter's value of a sub-expression of the slice's own heads
   *  with no free name, no effect and no loop, as a literal; `undefined`
   *  when it has another form, or when its evaluation throws (other than a
   *  cancellation, which propagates): the walk lowers it then. */
  const closedValue = (e: Fn): V | undefined => {
    const f = facts(e);
    // A `List` or a `Tuple` is not a number: its elements are folded one by
    // one, and a literal is read as it is, with no `N()` (CE-1065: the cost
    // of a large literal list).
    if (
      options.fold === false ||
      e.operator === 'List' ||
      e.operator === 'Tuple' ||
      !f.slice ||
      f.localCall ||
      f.loop ||
      f.size > CLOSED_SIZE ||
      e.unknowns.length > 0
    )
      return undefined;
    // A name bound in the walk (a parameter named `Pi`) is not the
    // library's; a name with a value declines where it is read.
    const valued = (s: string) =>
      lookup(s) !== undefined ||
      options.vars?.includes(s) === true ||
      (!CONSTANTS.has(s) &&
        s !== 'True' &&
        s !== 'False' &&
        resolvedValueDefinition(ce.box({ sym: s }))?.value !== undefined);
    if ([...f.names].some(valued)) return undefined;
    let n: Expression;
    // The interval mode: the value of `evaluate()` when it is an exact
    // number that is a double, or a safe integer computed in big decimals
    // (`Mod(1, 1/10)` is 0, `Floor(100π)` is 314); else the value of `N()`
    // marked `inexact`, when `N()` computes in big decimals of more digits
    // than a double holds, so that its double is within 1 ulp; else the node
    // is lowered as written, and the kernels enclose it.
    let exact = false;
    try {
      // The bigint mode: the exact value (`N()` of `2^70 + 1` is rounded).
      n = can.numbers !== 'double' ? e.evaluate() : e.N();
      if (can.numbers === 'interval') {
        const nv = isNumber(n) ? n.numericValue : undefined;
        // `N()` computes in big decimals of more digits than the 17 of a
        // double, so that its value read as a double is within 1 ulp: the
        // engine's precision decides big decimals against doubles
        // (`bignumPreferred()`) and sizes them.
        const big = ce.precision >= 18;
        exact =
          typeof nv === 'number'
            ? big && Number.isSafeInteger(nv)
            : nv !== undefined &&
              nv.isExact &&
              exactDoubleValue(nv) !== undefined;
        if (!exact && !big) return undefined;
        if (!exact) n = e.N();
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'CancellationError')
        throw error;
      return undefined;
    }
    if (isSymbol(n, 'True') || isSymbol(n, 'False'))
      return b.constant(isSymbol(n, 'True'), 'boolean');
    if (isString(n)) return b.constant(n.string, 'string');
    // A value that is not an integer (a pole, `Mod(5, 0)`) is lowered as
    // written: its helper throws the pole where the node is evaluated.
    if (!isNumber(n) || (can.numbers === 'bigint' && n.isInteger !== true))
      return undefined;
    const v = number(n, can.numbers === 'interval' && !exact ? 1 : undefined);
    // `N()` gives a float for an exact integer too (`2^61 - 1`).
    if (
      can.fullRuntime &&
      v !== undefined &&
      type(v).lane === 'real' &&
      Number.isInteger(constant(v)) &&
      isExactInteger(e.evaluate())
    )
      realLane.exactIntegers.add(v);
    return v;
  };

  /** The expression that `ask()` gives at compile time for `e` (the closed
   *  form of a derivative, or of a `PDF` or `CDF`), with the values of the
   *  `vars` names hidden from the engine; `undefined` when there is none; a
   *  decline (unless `anyUnit`) under
   *  an angular unit other than radians (the walk converts the units
   *  itself), when `e` or it has more than `CLOSED_SIZE` nodes, and when it
   *  reads a name that the walk would read in another binding (`foreign()`).
   *  An accepted closed form keeps the names that it absorbed as
   *  dependencies of the code (`symbolDeps`): each name of `e` or of a value
   *  that `e` reaches that holds a value, and each user function it reaches.
   *  `inPlace`: the caller lowers the closed form in place of `e`. `own`: the
   *  operands of `e` that name the variables that it binds (those of a
   *  derivative), which are not names that the closed form absorbs. */
  const closedForm = (
    e: Fn,
    ask: () => Expression | undefined,
    inPlace = false,
    own: readonly Expression[] = e.ops
      .slice(1)
      .map((x) => (isFunction(x, 'Limits') ? x.ops[0] : x)),
    anyUnit = false
  ) => {
    // `withVarsValuesHidden()` hides no value of a constant or of a name
    // whose type is inferred from its value.
    const fixed = (n: string) => {
      const d = held(n);
      return (
        d?.value !== undefined &&
        (d.definition.isConstant || d.definition.inferredType)
      );
    };
    if (
      (!anyUnit && ce.angularUnit !== 'rad') ||
      facts(e).size > CLOSED_SIZE ||
      options.vars?.some(fixed)
    )
      decline(e, NO_CLOSED_FORM);
    const vars = options.vars?.map((n) => [n, n]);
    const c = withVarsValuesHidden(e, vars && Object.fromEntries(vars), ask);
    if (c !== undefined && (facts(c).size > CLOSED_SIZE || foreign(e, c)))
      decline(e, NO_CLOSED_FORM);
    // The closed form is lowered in place of `e`: it has the places of `e`,
    // and its nodes are read by it (`nanForAbsent()`). A partial closed form
    // that holds `e` itself gets no place: the places of `e` would then
    // include those of the closed form, and each would ask the other.
    const holds = (x: Expression): boolean =>
      x === e || (isFunction(x) && x.ops.some(holds));
    if (
      inPlace &&
      c !== undefined &&
      !holds(c) &&
      !replaced.get(c)?.includes(e)
    ) {
      const stand = replaced.get(c);
      if (stand === undefined) replaced.set(c, [e]);
      else stand.push(e);
      reachBody(c);
      unreadAsAbsent.clear();
      for (const x of nanAccepted) if (!nanForAbsent(x)) declineNanList(x);
    }
    // The names of the node not bound in the walk or by `e`, the names of the
    // values that it reaches (which their definitions bind), its functions.
    const fns = new Set<string>();
    const names = [...facts(e).names].filter(
      (n) => !lookup(n) && !own.some((x) => isSymbol(x, n))
    );
    if (c !== undefined)
      for (const n of [...names, ...calledNames(e, fns), ...fns])
        if (
          !options.vars?.includes(n) &&
          (fns.has(n) || held(n)?.value !== undefined) &&
          held(n)?.library !== true
        )
          b.captures.add(n);
    return c;
  };
  /** `PDF(dist, x)` or `CDF(dist, x)`, in a function of its own: its locals
   *  are not in the frame of every level of a nested expression.
   *
   *  The closed form that the interpreter gives for the application at
   *  compile time (`distributionFormInDoubles()`), lowered in its place:
   *  `PDF(NormalDistribution(m, s), x)` is the Gaussian in `m`, `s` and `x`.
   *  An application binds no variable. Not with a draw, which the engine
   *  would read once, and the closed form more than once. The angular unit
   *  does not matter: the walk converts the angles of the operands, and a
   *  closed form adds none.
   *
   *  A density whose closed form leaves the doubles where its value does not
   *  (a Poisson mass), or a distribution function whose closed form cancels
   *  (that of a gamma distribution), is a call of its kernel instead, which
   *  reads its operands once as any function does: the parameters, then the
   *  point, as the interpreter evaluates them. A symbol that holds such a
   *  distribution is first replaced by its value.
   *
   *  Not when a name that the application reads, itself or through the values
   *  it reaches, holds a value with an effect: the closed form, or the
   *  distribution that a symbol holds, is read at compile time, and the draw
   *  would be a constant of the code. */
  const distributionApplication = (e: Fn, want: boolean): V | undefined => {
    const drawn = (n: string) => {
      const v = held(n)?.value;
      return v !== undefined && v.isPure !== true;
    };
    if ([...facts(e).names, ...calledNames(e)].some(drawn))
      decline(e, `a \`${e.operator}\` of a draw`);
    const ofValue = isSymbol(e.ops[0])
      ? closedForm(e, () => heldDistributionKernel(e), true, [], true)
      : undefined;
    if (ofValue !== undefined) return value(ofValue, want);
    const kernel = distributionKernel(e);
    const op = kernel && DISTRIBUTION_KERNELS[e.operator]?.[kernel];
    if (op !== undefined && isFunction(e.ops[0])) {
      // The kernel is that of the library's constructor.
      if (!isLibrary(e.ops[0]))
        decline(
          e,
          `the \`${e.operator}\` of a \`${kernel}\` that is not the library's`
        );
      // The kernel of a `PDF` is a function of the JavaScript runtime, of
      // GLSL (`print-glsl.ts`) and of the interval library
      // (`interval/densities.ts`); that of a `CDF`, of the JavaScript
      // runtime only.
      if (can.numbers === 'bigint')
        decline(
          e,
          `the \`${e.operator}\` of a \`${kernel}\` in the \`bigint\` mode`
        );
      if (e.operator === 'CDF' && !can.fullRuntime)
        decline(
          e,
          `the \`CDF\` of a \`${kernel}\`, which only JavaScript computes`
        );
      const parameters = e.ops[0].ops.map(scalar);
      return apply(e, ofOp(op), [scalar(e.ops[1]), ...parameters]);
    }
    if (e.isPure !== true) decline(e, `a \`${e.operator}\` of a draw`);
    const c = closedForm(e, () => distributionFormInDoubles(e), true, [], true);
    if (c === undefined)
      decline(
        e,
        `a \`${e.operator}\` of a distribution with no closed form that is computed in doubles`
      );
    return value(c, want);
  };
  /** The factors of `x`: through a `Multiply`, a `Negate`, a `Sqrt`, a
   *  `Root` and a `Power` of a number exponent. */
  const factors = (x: Expression): Expression[] =>
    isFunction(x) && ['Multiply', 'Negate', 'Sqrt'].includes(x.operator)
      ? x.ops.flatMap(factors)
      : isFunction(x, 'Root') ||
          (isFunction(x, 'Power') && literalNumber(x.ops[1]) !== undefined)
        ? factors(x.ops[0])
        : [x];
  /** The factors of the divisors in `x` (the denominator of a `Divide`, the
   *  base of a `Power` of a negative exponent) and of the value that a name
   *  of one holds; also those of the body of each user function that `x`
   *  calls that read none of its parameters. `always`: only the divisors
   *  that every evaluation of `x` divides by (none in an arm of an `If` or
   *  a `Which`, no base of a `Power` whose exponent is not a number). */
  const divisors = (
    x: Expression,
    always = false,
    out: Expression[] = [],
    seen = new Set<object>()
  ): Expression[] => {
    if (!isFunction(x) || seen.has(x)) return out;
    if (always && (x.operator === 'If' || x.operator === 'Which')) return out;
    seen.add(x);
    const user = userBinding(x as never)?.literal;
    if (isFunction(user, 'Function')) {
      const ps = user.ops.slice(1).map(parameterName);
      for (const f of divisors(user.ops[0], always, [], seen))
        if (![...facts(f).names].some((n) => ps.includes(n))) out.push(f);
    }
    const [p, q] = x.ops;
    const d =
      x.operator === 'Divide'
        ? q
        : x.operator === 'Power' &&
            ((!always && isFunction(q, 'Negate')) ||
              (literalNumber(q)?.re ?? 0) < 0)
          ? p
          : undefined;
    for (const f of d === undefined ? [] : factors(d)) {
      const v = isSymbol(f) ? f.valueDefinition?.value : undefined;
      out.push(f, ...(v === undefined ? [] : factors(v)));
    }
    x.ops.forEach((op) => divisors(op, always, out, seen));
    return out;
  };
  /** `c` reads a name, not its own parameter, that the walk binds other than
   *  as an input (an index, a local, a parameter) and that `e` does not
   *  read, or that a value that `e` reaches reads (`calledNames()`). */
  const foreign = (e: Fn, c: Expression) => {
    const called = calledNames(e);
    const param = (n: string) =>
      isFunction(c, 'Function') &&
      c.ops.slice(1).some((p) => parameterName(p) === n);
    return [...facts(c).names].some(
      (n) =>
        (lookup(n)?.binding.role ?? 'input') !== 'input' &&
        (!facts(e).names.has(n) || called.has(n)) &&
        !param(n)
    );
  };
  /** The names read by the values that `x` reaches: the body of each user
   *  function that it calls or names (other than its parameters) and each
   *  expression that a name of it holds, through other such values. `fns`:
   *  the names of the user functions reached. */
  const calledNames = (
    x: Expression,
    fns = new Set<string>(),
    out = new Set<string>(),
    seen = new Set<object>()
  ) => {
    if (seen.has(x) || !(isFunction(x) || isSymbol(x))) return out;
    seen.add(x);
    const user = userBinding(x as never)?.literal;
    if (user !== undefined) fns.add(isSymbol(x) ? x.symbol : x.operator);
    const v = user ?? (isSymbol(x) ? x.valueDefinition?.value : undefined);
    if (v !== undefined && !seen.has(v)) {
      seen.add(v);
      const [body, ...ps] = isFunction(v, 'Function') ? v.ops : [v];
      const params = ps.map(parameterName);
      for (const n of facts(body).names) if (!params.includes(n)) out.add(n);
      calledNames(body, fns, out, seen);
    }
    if (isFunction(x)) x.ops.forEach((op) => calledNames(op, fns, out, seen));
    return out;
  };

  /** `e` is an integer literal, not a float of a whole value (`1.5e20`). */
  const isExactInteger = (e: Expression): boolean => {
    if (!isNumber(e) || e.isInteger !== true) return false;
    const x = e.numericValue;
    return typeof x === 'number' || x.isExact;
  };

  /** The literal of the number `e`: an integer, a real, or a complex of
   *  finite parts (not `ComplexInfinity`, which a real pole gives).
   *  `inexact`: the mark of a finite real (the interval mode). */
  const number = (
    e: Expression & { re: number; im: number },
    inexact?: number
  ): V | undefined => {
    if (can.numbers === 'bigint') {
      const n = e.isInteger === true ? toBigint(e) : null;
      if (n === null)
        decline(
          e,
          'a number that is not an integer (the bigint mode)',
          BIGINT_LANE
        );
      return b.constant(
        Number.isSafeInteger(Number(n)) ? Number(n) : n,
        'integer'
      );
    }
    if (e.im === 0 && inexact !== undefined && Number.isFinite(e.re))
      return inexactReal(e.re, inexact);
    // The interval mode: an exact number that is a double is that double
    // (`e.re` converts the numerator and the denominator of a rational that
    // is not reduced separately).
    const nv =
      can.numbers === 'interval' && isNumber(e) ? e.numericValue : undefined;
    const re =
      (typeof nv === 'object' && nv.isExact
        ? exactDoubleValue(nv)
        : undefined) ?? e.re;
    if (e.im === 0) {
      const integer = Number.isSafeInteger(re);
      const v = b.constant(re, integer ? 'integer' : 'real');
      // Equal IR constants can stand for different engine literals.
      if (
        can.fullRuntime &&
        (integer || re === 0.5) &&
        (!isNumber(e) || typeof e.numericValue !== 'number') &&
        !e.isSame(re)
      )
        lists.roundedConstants.add(v);
      if (integer) return v;
      if (isExactInteger(e)) realLane.exactIntegers.add(v);
      return v;
    }
    if (Number.isFinite(e.re) && Number.isFinite(e.im))
      return b.constant({ re: e.re, im: e.im }, 'complex');
    return undefined;
  };

  /** The value that the name `name` holds in the innermost binding of
   *  the engine (as the interpreter reads a symbol that is not a call,
   *  docs/SCOPING-MODEL.md), its definition, and whether that binding is
   *  the library's. */
  const held = (name: string) => {
    const binding = ce.lookupDefinition(name);
    const library = ce.contextStack[0]?.lexicalScope.bindings.get(name);
    return binding !== undefined && 'value' in binding
      ? {
          definition: binding.value,
          value: binding.value.value,
          library: binding === library,
        }
      : undefined;
  };

  /** Whether `def` is the binding of `name` in the scope of the
   *  compilation or in a scope that encloses it (a definition that the
   *  scope of the `inputs` option hides): a binding that the entry reads as
   *  its input of that name, never a local or a variable of a binder of the
   *  expression, whose scopes are inside it. */
  const onScopeChain = (
    name: string,
    def: BoxedValueDefinition | undefined
  ): boolean => {
    if (def === undefined) return false;
    for (let s: Scope | null = ce.context.lexicalScope; s; s = s.parent) {
      const binding = s.bindings.get(name);
      if (binding !== undefined && 'value' in binding && binding.value === def)
        return true;
    }
    return false;
  };

  /** The value that the name of `e` holds, when its binding here is the one
   *  that the occurrence reads (always, at the entry). */
  const own = (e: Expression & { symbol: string }) => {
    const h = held(e.symbol);
    return h !== undefined &&
      (cx.inFunction === undefined ||
        h.definition === resolvedValueDefinition(e))
      ? h.value
      : undefined;
  };

  /** Whether `e`, read at the entry, is an occurrence of a variable that
   *  the root function value reads in the activation that it keeps
   *  (`captureNestedLocals()` of `function-utils.ts`): a local of the block
   *  that made the value, or the variable of a binder around it. The
   *  engine has no binding of such a variable outside a run of its block,
   *  and a binding of the engine of the same name is another variable. */
  const readsKeptActivation = (e: Expression & { symbol: string }): boolean => {
    if (cx.inFunction !== undefined || !isFunction(root, 'Function'))
      return false;
    const body = root.ops[0].localScope;
    if (body === undefined || functionValueTemplateOf(body) === undefined)
      return false;
    const def = e.valueDefinition;
    return (
      def !== undefined &&
      readsActivationHalf(def) &&
      held(e.symbol)?.definition !== def
    );
  };

  /** Decline the read `e` of a local of a record of compiled code (CE-1988;
   *  `docs/COMPILATION-MODEL.md`, "Function values"): a function value that
   *  compiled code gave to the host reads it, and the code holds the value
   *  only during its call of the host, where no scope of the engine holds
   *  it. Its value is never put in the code, which could not see that the
   *  value changed. */
  const recordLocal = (e: Expression & { symbol: string }): void => {
    const def = e.valueDefinition;
    if (def === undefined || !isActivatedDefinition(def)) return;
    for (let s: Scope | null | undefined = scopes.at(-1); s; s = s.parent) {
      const values = activationValuesOf(s);
      if (values === undefined || !values.has(def)) continue;
      if (!(values instanceof CompiledRecord)) return;
      // A record of compiled code holds only a real, an integer, a boolean,
      // a colour, a point or a list of numbers or of points
      // (`recordLiteral()`), which the option reads.
      decline(
        e,
        `\`${e.symbol}\`, a local of compiled code that a function value given to the host reads: its value is not put in the code (compile with the option references, which reads it at each run)`
      );
    }
  };

  /** The value of the local of a block that `e` reads at the entry, when
   *  the root is a function value (`readsKeptActivation()`): the value that
   *  the activation which the function value keeps holds for the local, as
   *  a call of the interpreter reads it. Only for a
   *  local that the text of its block writes once, by its declaration
   *  (`blockLocalWrittenOnce()`): no later statement of the block and no
   *  other function value made in it can change the value that the code
   *  holds. `undefined` for any other name, for a name of the options
   *  `inputs` or `symbolic`, for a local with no value yet, and for a
   *  mutable array, whose cells change. */
  const capturedLocal = (
    e: Expression & { symbol: string }
  ): Expression | undefined => {
    // A name that the host gave as an input is read from the inputs.
    if (isSymbolicCompileInput(e.symbol)) return undefined;
    const def = e.valueDefinition;
    if (def === undefined || def._blockLocal !== true || def._programVariable)
      return undefined;
    const body = isFunction(root) ? root.ops[0].localScope : undefined;
    for (let s = body?.parent; s; s = s.parent) {
      const values = activationValuesOf(s);
      if (values === undefined || !values.has(def)) continue;
      const v = values.get(def) as Expression | undefined;
      // The block of the activation, or of the frame of a call.
      const block = scopeActivationTemplate(s) ?? callFrameBodyOf(s) ?? s;
      return v !== undefined &&
        !isMutableArray(v) &&
        blockLocalWrittenOnce(e.symbol, block)
        ? v
        : undefined;
    }
    return undefined;
  };

  // The names whose held value is being lowered (`expression()`).
  const expanding = new Set<string>();
  // The lowerings of the held value of each name (`expression()`) whose
  // region is open, each with the type of the read that lowered it, its
  // region and the values of the names that it reads there.
  const expanded = new Map<
    string,
    (SavedValue & { expression: Expression; type: string })[]
  >();

  /** The held value `v` of the name `name`, which is not a literal, lowered
   *  where `e` reads it. It declines when `v` reads `name` again, has an
   *  effect other than the one draw of a random frame of `v`
   *  (`drawSites()`), or has another rank or lane than the type of `e`,
   *  and when a name that `v` reads (outside a function literal of `v`
   *  that binds it, and outside the body and the condition of a clause of
   *  a `Sum`, a `Product` or a `Comprehension` of `v` that binds it as its
   *  index) is bound here other than as an input, or has another binding
   *  here than in `v` with a value in one of the two (the interpreter reads
   *  the bindings of `v`). */
  const expression = (e: Expression, name: string, v: Expression): V => {
    // A node shared by several paths is walked once per set of names that
    // the function literals around it bind.
    const walked = new Map<Expression, readonly string[]>();
    const reason = (x: Expression, inner: readonly string[]): string => {
      if (walked.get(x) === inner) return '';
      walked.set(x, inner);
      if (isFunction(x, 'Function'))
        inner = [
          ...inner,
          ...x.ops.slice(1).map((p) => (isSymbol(p) ? p.symbol : '')),
        ];
      // A `Sum`, a `Product` or a `Comprehension` binds the index of each
      // clause `Limits(i, …)` or `Element(i, …)` in its body and in the
      // condition of an `Element` clause. The bounds and the lists are
      // checked as reads of the names outside: a later clause that reads an
      // earlier index there can decline, never take another value.
      const clauses =
        isFunction(x) &&
        (x.operator === 'Comprehension' ||
          REDUCTIONS.get(x.operator)?.indexed === true)
          ? x.ops.slice(1)
          : [];
      const indexes = clauses.flatMap((c) =>
        (isFunction(c, 'Limits') || isFunction(c, 'Element')) &&
        isSymbol(c.ops[0])
          ? [c.ops[0].symbol]
          : []
      );
      if (isFunction(x) && indexes.length > 0) {
        const within = [...inner, ...indexes];
        const clause = (c: Expression) =>
          isFunction(c, 'Limits') || isFunction(c, 'Element')
            ? c.ops.reduce(
                (s, op, i) =>
                  s ||
                  (i === 0 && isSymbol(op)
                    ? ''
                    : reason(
                        op,
                        i === 2 && isFunction(c, 'Element') ? within : inner
                      )),
                ''
              )
            : reason(c, inner);
        return clauses.reduce(
          (s, c) => s || clause(c),
          reason(x.ops[0], within)
        );
      }
      if (!isSymbol(x))
        return isFunction(x)
          ? x.ops.reduce((s, op) => s || reason(op, inner), '')
          : '';
      const n = x.symbol;
      if (inner.includes(n)) return '';
      const role = lookup(n)?.binding.role;
      if (role !== undefined && role !== 'input')
        return `${n}, a local or a parameter here`;
      if (n === name || expanding.has(n)) return `${n} again`;
      const [h, d] = [held(n), resolvedValueDefinition(x)];
      return h?.definition !== d &&
        (h?.value !== undefined || d?.value !== undefined)
        ? `${n} of another binding`
        : '';
    };
    const why = facts(v).writes.size > 0 ? 'a write' : reason(v, []);
    if (why) decline(e, `the value of \`${name}\`, which reads ${why}`);
    // The places of `v` and of its nodes (`nanForAbsent()`): a new name
    // that holds `v`, or a read that is not a node of the program, adds
    // places to a node whose list of NaN can already be lowered.
    let h = holders.get(v);
    if (h === undefined)
      holders.set(v, (h = { names: new Set(), other: false }));
    const other = !readers.has(e);
    if (!h.names.has(name) || (other && !h.other)) {
      h.names.add(name);
      h.other ||= other;
      reachBody(v);
      unreadAsAbsent.clear();
      for (const x of nanAccepted) if (!nanForAbsent(x)) declineNanList(x);
    }
    // A later read of the name, where the region of an earlier lowering of
    // `v` is open and the names that `v` reads have the same values, reads
    // that lowering. The value of `v` depends only on those values: it has
    // no write, and no draw outside a frame of one draw site (below), whose
    // draws start at its seed at each read. Without it, the values of a
    // chain of names that each read the previous one several times are
    // lowered a number of times exponential in its length (CE-2930: a
    // seeded shuffle is effectful, so the memo of `value()` does not share
    // it). A name that `v` reads only through the value of another name
    // needs no check: the interpreter reads it in the bindings of that
    // value, and a write to it declines. Reads in two regions that do not
    // enclose each other (the bodies of two `Map`s) lower `v` once each.
    const readType = engineTypeToString(e.type.type);
    const entries = (expanded.get(name) ?? []).filter((m) =>
      b.isOpen(m.region)
    );
    const m = entries.find(
      (m) => m.expression === v && m.type === readType && reusable(m)
    );
    let x: V;
    if (m !== undefined) x = m.v;
    else {
      // The instructions of `v` are those that its lowering adds to the
      // region that is open here.
      const region = b.current();
      // Mapped inputs are stable across reads, including in a closed form
      // such as a/2 with a = sin(y) and y supplied by vars.
      const [effects, start] = [b.changes(), region.body.length];
      expanding.add(name);
      try {
        x = value(seededValue(v) ?? v, true, e.type.type)!;
      } finally {
        expanding.delete(name);
      }
      if (b.changes() !== effects && drawSites(region.body.slice(start)) > 0)
        decline(e, `the value of \`${name}\`, which has an effect`);
      entries.push({
        expression: v,
        type: readType,
        v: x,
        region,
        reads: savedReads(v),
      });
      expanded.set(name, entries);
    }
    // A real value where the name is typed integer is read as it is when
    // the engine types the value `v` itself as integer: the engine can type
    // a value more narrowly than the lowering builds it (the call `f(2)` of
    // a function with a real parameter is typed from its argument, the
    // value is built through the real parameter), and a real holds every
    // integer. The readers of `x` read its lane. A value that the engine
    // does not type as integer (`x/2` under a declared `integer`) declines.
    const t = inputIR(e.type.type);
    const integral = () => inputIR(v.type.type)?.lane === 'integer';
    if (
      t !== undefined &&
      (t.shape.length !== type(x).shape.length ||
        t.shape.some((n, i) => {
          const m = type(x).shape[i];
          const k = typeof m === 'number' ? m : constant(m.v);
          return typeof n === 'number' && k !== undefined && n !== k;
        }) ||
        !(
          widensTo(type(x).lane, t.lane) ||
          (t.lane === 'integer' && type(x).lane === 'real' && integral())
        ))
    )
      decline(
        e,
        `the value of \`${name}\`, of another type than \`${engineTypeToString(e.type.type)}\``
      );
    return x;
  };

  // Only text searches can erase the distinction between character and
  // string literals here. Keep each grapheme in its own list position.
  const searchLiteral = (e: Expression): V | undefined => {
    if (isCharacter(e)) return b.constant(e.string, 'string');
    if (!literalList(cx, e) || !e.nops || !e.ops.some(isCharacter))
      return undefined;
    const items = e.ops.filter((x) => isCharacter(x) || isString(x));
    if (items.length !== e.nops) return undefined;
    return list(
      e,
      items.map((x) => b.constant(x.string, 'string'))
    );
  };

  /** The value of the free name `e`, which holds `v` in the engine: a
   *  literal when `v` is a number, a list, a tuple or a `PointList` of
   *  numbers, or a colour constructor of three real numbers and an
   *  optional alpha (`Hsv(270, 0.4, 0.95)`); any other value is its
   *  expression (`expression()`), but for a name of the library, which
   *  declines. The
   *  name is a capture (`symbolDeps`) unless its binding is the library's.
   *  With `local`, `v` is the value of a local of a block that a root
   *  function value keeps (`capturedLocal()`): the engine has no binding of
   *  the name, and the name is not a capture, since no host can watch it. */
  const captured = (
    e: Expression,
    name: string,
    v: Expression,
    local = false,
    search = false
  ): V => {
    const numbers = (x: Expression): boolean =>
      isNumber(x) ||
      (isFunction(x) &&
        ['List', 'Tuple', 'PointList'].includes(x.operator) &&
        x.nops > 0 &&
        x.ops.every(numbers));
    // A constructor of a colour (`Rgb`, `Hsv`, …).
    const color = isFunction(v) && COLOR_CONSTRUCTORS[v.operator] !== undefined;
    const literal = color
      ? isFunction(v) &&
        (v.nops === 3 || v.nops === 4) &&
        v.ops.every((x) => isNumber(x) && x.im === 0)
      : numbers(v);
    const library = !local && held(name)!.library;
    if (!literal && library)
      decline(
        e,
        color
          ? `a symbol whose colour value is not \`${(v as Fn).operator}\` of three real numbers and an optional alpha`
          : 'a symbol with a value that is not a number or a list of numbers (or a tuple of numbers), or a colour of three numbers'
      );
    // A decline in `expression()` leaves no capture behind.
    const x = literal
      ? undefined
      : ((search ? searchLiteral(v) : undefined) ?? expression(e, name, v));
    if (!library && !local) b.captures.add(name);
    if (x !== undefined) return x;
    // The interval mode: a constant of the library whose value is not exact
    // (`EulerGamma`, `CatalanConstant`) holds the double nearest to a number
    // that is not a double: an enclosure of one ulp on each side, as on the
    // earlier interval target. A decimal of the program is its double
    // (`literalUlps()`).
    if (
      library &&
      can.numbers === 'interval' &&
      isNumber(v) &&
      v.im === 0 &&
      Number.isFinite(v.re)
    ) {
      const nv = v.numericValue;
      if (typeof nv === 'number' ? !Number.isInteger(nv) : !nv.isExact)
        return number(v, 1)!;
    }
    // A `List` or a `Tuple` of numbers (not a `PointList`) is the value
    // that the interpreter reads for the name: listed (`heldLiteral()`).
    const keep = (x: Expression): void => {
      if (!isFunction(x) || (x.operator !== 'List' && x.operator !== 'Tuple'))
        return;
      capturedLiterals.add(x);
      x.ops.forEach(keep);
    };
    keep(v);
    return value(v)!;
  };

  // Like rowsRead, this admits just the next symbol read. Go through
  // value() so normal input, scope and capture checks still apply.
  let searchRead: Expression | undefined;
  const searchText = (e: Expression): V => {
    if (!isSymbol(e)) return searchLiteral(e) ?? value(e)!;
    searchRead = e;
    try {
      return value(e)!;
    } finally {
      searchRead = undefined;
    }
  };

  const symbol = (
    e: Expression & { symbol: string },
    want: boolean
  ): V | undefined => {
    if (isMathematicalLetter(e))
      decline(e, 'a mathematical letter without explicit evaluation');
    const search = searchRead === e;
    searchRead = undefined;
    const admitted = rowsRead === e;
    rowsRead = undefined;
    const part = partsRead === e;
    partsRead = undefined;
    const v = nameValue(e, want, search);
    if (v !== undefined && type(v).lane === 'array') {
      if (type(v).shape.length)
        decline(e, 'a list of arrays outside a row read or a final snapshot');
      if (arrays.rowAlias(v))
        decline(e, 'an array row outside a cell read or store');
    }
    if (v !== undefined && partsInputs.has(v) && !part)
      partsDecline(e, e.symbol);
    // A list of rows whose lengths can differ is read by `rows.at` and
    // passed whole only: `Length`, `Map` or arithmetic of it would read it
    // as a scalar. One whose rows have one length is a matrix there.
    if (v !== undefined && rowsParams.has(v) && !admitted)
      return (
        asMatrix(e, v) ??
        decline(
          e,
          `\`${e.symbol}\` of type \`${engineTypeToString(e.type.type)}\` other than in an element read \`${e.symbol}\`[i][j] or as an argument of a parameter of that type`
        )
      );
    return v;
  };

  const nameValue = (
    e: Expression & { symbol: string },
    want: boolean,
    search = false
  ): V | undefined => {
    const name = e.symbol;
    if (name === 'Nothing') {
      if (want) decline(e, 'Nothing as a value', POSSIBLE_NOTHING);
      return undefined;
    }
    // The base that `Exp` makes, or a `["Module", "Pi"]`: the constant, also
    // where a parameter or an input has its name.
    const constant = CONSTANTS.get(name);
    if (
      constant !== undefined &&
      isQualifiedName(e) &&
      isLibraryConstant(e, name)
    )
      return can.numbers === 'interval'
        ? inexactReal(constant, 1)
        : b.constant(constant, 'real');
    const known = lookup(name);
    if (known !== undefined && lists.isEndlessLocal(known.binding))
      decline(
        e,
        `the endless list \`${name}\` read other than up to an element that the read names`
      );
    if (known?.binding.integerSet === true)
      decline(
        e,
        `the set \`${name}\` read other than by \`Union\`, \`Element\`, \`NotElement\`, \`Length\` or \`ListFrom\``
      );
    // The option `references` (CE-1988, `referencesInForce()`): a free name
    // of a reference is read by its definition, as an input of the type of
    // the reference (at the entry, or passed by each call of the function
    // that reads it), never by its value; a free name of a reference with
    // another definition declines.
    const references = referencesInForce();
    if (
      references?.has(name) === true &&
      (known === undefined || known.binding.role === 'input')
    ) {
      const def = resolvedValueDefinition(e) ?? e.valueDefinition;
      const t = referenceTypeOf(def);
      if (t === undefined)
        decline(
          e,
          `\`${name}\`, the name of a local of a function value that is a reference, read as another variable`
        );
      if (known !== undefined) return known.binding.v;
      if (cx.inFunction === undefined) {
        const v = input(e, name, t);
        exactSources.add(v);
        return v;
      }
      note(name, t);
      return fns.capture(e, name, t, t, def);
    }
    // A parameter that holds a function value (`engineArgument()`): only
    // an argument of a call reads it.
    if (known !== undefined && type(known.binding.v).engine !== undefined)
      decline(
        e,
        `the function value \`${name}\` read other than as the argument of a call of a function of the host or of a user function`
      );
    // The occurrence in an assigned expression can predate the temporary
    // declaration of `inputs`. Rebind free reads only, using that scope.
    if (
      expanding.size > 0 &&
      (known === undefined || known.binding.role === 'input') &&
      hasTypedCompileInput(name) &&
      resolvedValueDefinition(e) === undefined &&
      isUntyped(e.type.type)
    ) {
      const bound = ce.symbol(name);
      if (isSymbol(bound)) e = bound;
    }
    // A name whose value is an array (`namedArray()`).
    if (arrays.isNamed(known?.binding)) return known!.binding.v;
    // An input has one type: an occurrence of another type (a body boxed
    // where the name had another declaration) declines.
    if (
      known?.binding.role === 'input' &&
      !(known.binding.parts !== undefined
        ? tupleParts(e.type.type, cx.wide)
            ?.map((p) => `${p.lane}${p.list ? '[]' : ''}`)
            .join() ===
          known.binding.parts
            .map((x) => `${type(x).lane}${type(x).shape.length ? '[]' : ''}`)
            .join()
        : sameInput(
            type(known.binding.v),
            readAs(e.type.type, resolvedValueDefinition(e))
          ))
    )
      decline(
        e,
        `\`${name}\` read with two types, \`${typeToString(type(known.binding.v))}\` and \`${engineTypeToString(e.type.type)}\``
      );
    if (known?.binding.role === 'input')
      note(name, e.type.type, resolvedValueDefinition(e));
    // A read of a whole list local written in place (`listLocal()`) is a
    // copy of its array at the read, so no later write changes the value
    // read (the interpreter's lists are values), except as the value of
    // its block, after its last write.
    if (known?.binding.rows?.owned && known.binding !== whole)
      return copyRows(known.binding.v, known.binding.rows.lane);
    if (known?.binding.role === 'list' && known.binding !== whole)
      return listCopy(known.binding.v, known.binding.lane!);
    if (known?.binding.parts) {
      if (known.binding.role === 'input') partsDecline(e, name);
      decline(e, 'a tuple of tuples');
    }
    if (known) return known.binding.v;
    const k = options.vars?.indexOf(name) ?? -1;
    if (k >= 0) {
      note(name, e.type.type, resolvedValueDefinition(e));
      given(name, e.type.type);
      // The host's text, in the scope of the entry, read at each use.
      // A function body and a root function literal have no such scope:
      // a read of the inputs object there is an input that each call
      // passes, read at the call in the entry (`free()`).
      const read =
        cx.inFunction !== undefined &&
        !b.literal &&
        options.objectVars?.includes(name) === true;
      if ((cx.inFunction !== undefined || b.literal) && !read)
        decline(e, `the vars name \`${name}\` in a function`);
      // A name of type `any` is read as a real until the end refuses it
      // (`program()`); a capture records the occurrence's own type.
      const t = inputType(e.type.type === 'any' ? 'real' : e.type.type);
      if (t === undefined || t.lane === 'complex' || t.shape.length > 0)
        decline(
          e,
          `the vars name \`${name}\` of type \`${engineTypeToString(e.type.type)}\``
        );
      if (read) return fns.capture(e, name, e.type.type);
      return b.op(hostVarOp(k, t.lane), [], scalarType(t.lane));
    }
    if (name === 'True' || name === 'False')
      return b.constant(name === 'True', 'boolean');
    // The written absent value: NaN, as a selection that takes no arm
    // (`Coalesce(Missing, 3)` is 3).
    if (name === 'Missing') {
      if (isShadowedSymbol(e as never) || held(name)?.library !== true)
        decline(e, 'Missing is not the library symbol here');
      return b.constant(NaN, 'real');
    }
    if (constant !== undefined) {
      // The symbol's binding, and the innermost binding of its name.
      if (isShadowedSymbol(e as never) || held(name)?.library !== true)
        decline(e, `\`${name}\` is not the library constant here`);
      return can.numbers === 'interval'
        ? inexactReal(constant, 1)
        : b.constant(constant, 'real');
    }
    // In a function body the interpreter reads the binding of the body,
    // which need not be the binding of the name where the call is: a name
    // whose binding here is the body's is its value, as at the entry
    // (`compile()` chooses a scope where it is, `compilationScope()`);
    // another name with a value declines; an input is a parameter that
    // each call passes.
    // With the option `references`, a free name whose definition, or the
    // binding of whose name here, is a local of a record (of a function
    // value, of compiled code, of the call in progress) and not a reference
    // declines: its value is never put in the code (CE-1988).
    if (
      references !== undefined &&
      [
        resolvedValueDefinition(e),
        e.valueDefinition,
        held(name)?.definition,
      ].some((d) => d !== undefined && isActivatedDefinition(d))
    )
      decline(
        e,
        `the local \`${name}\` of a function value is not a reference of the compilation (the option references reads a local of a real, an integer, a boolean or a colour, or a tuple or a list of numbers or of points, in the text of one function value)`
      );
    // A variable that the compiled program declares: its value is the one
    // that the program gives it, not one that an earlier run left.
    const def = resolvedValueDefinition(e);
    const variable = def && programVariables.get(def);
    if (variable !== undefined && cx.inFunction !== undefined)
      return programVariable(e, name, e.type.type, def!, variable);
    // A variable of the activation that a root function value keeps is
    // not the name of the engine, also when a variable of the engine has
    // its name (`let k = 6` around `do { let k = 2; (x) => x + k }`).
    recordLocal(e);
    const kept = readsKeptActivation(e);
    const v = kept ? undefined : own(e);
    if (isMutableArray(v)) return namedArray(e, name);
    if (isObject(v)) decline(e, 'a name holding a mutable object');
    if (v !== undefined) return captured(e, name, v, false, search);
    const local = kept ? capturedLocal(e) : undefined;
    if (local !== undefined) return captured(e, name, local, true, search);
    if (cx.inFunction === undefined) return input(e, name, e.type.type);
    if (
      held(name)?.value !== undefined ||
      resolvedValueDefinition(e)?.value !== undefined
    )
      decline(
        e,
        `the function \`${cx.inFunction}\` reads \`${name}\`, which is not a parameter (a capture)`
      );
    note(name, e.type.type);
    return fns.capture(
      e,
      name,
      e.type.type,
      readAs(e.type.type, resolvedValueDefinition(e)),
      resolvedValueDefinition(e),
      false,
      fieldRecord(e, e.type.type)
    );
  };

  // The variables that the statements of the compiled `Program` declare, by
  // their definitions (`noteProgramVariables()`): the frame of the block
  // that binds each one, and whether its declaration is its only write.
  const programVariables = new Map<
    object,
    { frame: Frame; writtenOnce: boolean }
  >();
  const noteProgramVariables = (e: Fn, frame: Frame): void => {
    for (const s of e.ops)
      if (isFunction(s, 'Declare'))
        for (const n of patternNames(s.op1)) {
          const def = held(n)?.definition;
          if (def?._programVariable)
            programVariables.set(def, {
              frame,
              writtenOnce: writtenOnce(n, e.ops, def),
            });
        }
  };

  /** The variable `name` of the compiled `Program`, of the definition `def`,
   *  which a function that `e` calls reads: in the body of a function, an
   *  input of that function; in the program, the value of its local. The
   *  value does not change after the declaration, so two equal calls of the
   *  function have one value (`facts()` does not count the variables that a
   *  body reads): a variable that the program writes again declines. */
  const programVariable = (
    e: Expression,
    name: string,
    t: Type,
    def: BoxedValueDefinition,
    variable: { frame: Frame; writtenOnce: boolean }
  ): V => {
    if (!variable.writtenOnce)
      decline(
        e,
        `a function that reads \`${name}\`, a variable that the program assigns after its declaration: give its value to the function as an argument`
      );
    if (cx.inFunction !== undefined) {
      const own = frames[0].names.get(name);
      if (own?.role === 'input') return own.v;
      return fns.capture(
        e,
        name,
        t,
        readAs(t, def),
        def,
        own !== undefined,
        fieldRecord(e, t)
      );
    }
    // A binding with an `engine` type (a function value) or with `parts`, an
    // endless list and a set are read by their own constructs only.
    const binding = variable.frame.names.get(name);
    if (binding === undefined)
      decline(
        e,
        `a call of a function that reads \`${name}\` before the declaration of \`${name}\``
      );
    if (
      binding.parts !== undefined ||
      binding.integerSet === true ||
      type(binding.v).engine !== undefined ||
      lists.isEndlessLocal(binding)
    )
      decline(
        e,
        `a function that reads \`${name}\`, a variable of the program of type \`${engineTypeToString(t)}\``
      );
    return binding.v;
  };

  /** The input `name` of the type `t`, which a function that `e` calls
   *  reads in the binding `def`: its binding when it is an input here, or a
   *  new input (of the entry, or of the function whose body has the call).
   *  Under a local or an index of that name (the variable of a `Sum` that
   *  the call is in), the input of the outer frame, when `def` is a
   *  binding of the name on the scope chain of the compilation
   *  (`onScopeChain()`), which the local is not (CE-1479). Under a
   *  parameter of that name of the function whose body has the call, on
   *  the same condition, an input of that function that the parameter does
   *  not hide (`capture()`, CE-1502). A positional input of that name at
   *  the entry, another binding (a `vars` name) or a name with a value
   *  declines. */
  /** A name whose value is an array (spec section 10.2): at the entry, the
   *  input that `run()` reads from the definition of the name at each call
   *  (`ArrayUse.names`, not a capture); in a function body, an input of the
   *  function that each call passes. */
  const namedArray = (e: Expression, name: string): V => {
    arrays.heldValue(e, name);
    const h = held(name)!;
    if (cx.inFunction === undefined)
      return arrays.named(e, name, h.definition, h.value!);
    const cells = arrays.namedCells(e, h.value!.type.type);
    const v = fns.capture(
      e,
      name,
      h.value!.type.type,
      h.value!.type.type,
      h.definition,
      false,
      { lane: 'array', shape: [], array: cells }
    );
    arrays.note(frames[0].names.get(name)!);
    return v;
  };

  const free = (
    e: Fn,
    name: string,
    t: Type,
    def?: BoxedValueDefinition
  ): V => {
    // A `local` reference (the option `references`) that the function reads:
    // read here by its definition (`nameValue()`).
    const reference = referenceTypeOf(def);
    if (reference !== undefined && lookup(name) === undefined) {
      note(name, reference);
      return cx.inFunction === undefined
        ? input(e, name, reference)
        : fns.capture(e, name, reference, reference, def);
    }
    const variable = def && programVariables.get(def);
    if (variable !== undefined)
      return programVariable(e, name, t, def!, variable);
    // A variable of `assigns` that holds an array, read by the body of a
    // user function (`define()`): an input of the function of its cells.
    const assigned = assigns.find((x) => x.name === name);
    if (
      assigned?.array !== undefined &&
      cx.inFunction !== undefined &&
      lookup(name) === undefined
    )
      return fns.capture(
        e,
        name,
        t,
        t,
        assigned.definition,
        false,
        arrayType(assigned.array)
      );
    // A name whose value is an array, which a function that `e` calls reads.
    const array = held(name);
    if (
      isMutableArray(array?.value) &&
      (def === undefined || def === array.definition)
    ) {
      const own = lookup(name)?.binding;
      if (own === undefined || arrays.isNamed(own))
        return own?.v ?? namedArray(e, name);
    }
    let known = lookup(name)?.binding;
    // At the root, a variable of the engine that the root function literal
    // assigns, in the binding that the function reads: its value here
    // (CE-1776), of a function that `assignedNames()` scanned.
    const state = assigns.find((x) => x.name === name);
    const callee = calleeKey(e);
    if (state !== undefined && (callee === undefined || !scanned.has(callee)))
      decline(
        e,
        `a call of \`${e.operator}\`, which reads the variable \`${name}\` of the engine, where the function is not called or named in the source (a function value)`
      );
    if (
      cx.inFunction === undefined &&
      state !== undefined &&
      known !== undefined &&
      known === frames[0].names.get(name) &&
      known.role === 'local' &&
      def === state.definition
    ) {
      note(name, t);
      return known.v;
    }
    if (known !== undefined && known.role !== 'input') {
      const outer = frames[0].names.get(name);
      const param =
        outer !== undefined &&
        outer.role !== 'input' &&
        cx.inFunction !== undefined;
      if (
        !onScopeChain(name, def) ||
        (outer !== undefined && outer.role !== 'input' && !param)
      )
        decline(
          e,
          `a call of \`${e.operator}\`, which reads the input \`${name}\`, where \`${name}\` is a local or a parameter`
        );
      if (param) {
        if (held(name)?.value !== undefined)
          decline(
            e,
            `a call of \`${e.operator}\`, which reads the input \`${name}\`, where \`${name}\` has a value`
          );
        note(name, t);
        return fns.capture(
          e,
          name,
          t,
          readAs(t, held(name)?.definition),
          def,
          true,
          fieldRecord(e, t)
        );
      }
      known = outer;
    }
    note(name, t);
    if (known?.parts !== undefined) partsDecline(e, name);
    if (known !== undefined) return known.v;
    const k = options.vars?.indexOf(name) ?? -1;
    // A `vars` name (`symbol()`): its text, read here at the entry.
    if (k >= 0) {
      if (cx.inFunction !== undefined) return fns.capture(e, name, t);
      note(name, t, held(name)?.definition);
      given(name, t);
      const lane = inputType(isUntyped(t) ? 'real' : t)!.lane;
      return b.op(hostVarOp(k, lane), [], scalarType(lane));
    }
    if (held(name)?.value !== undefined)
      decline(
        e,
        `a call of \`${e.operator}\`, which reads the input \`${name}\`, where \`${name}\` has a value`
      );
    // At the entry the input has the type that the scope of the
    // compilation gives the name, which a call checks against the
    // parameter.
    return cx.inFunction === undefined
      ? input(e, name, held(name)?.definition.type.type ?? t)
      : fns.capture(
          e,
          name,
          t,
          readAs(t, held(name)?.definition),
          def,
          false,
          fieldRecord(e, t)
        );
  };

  /** The bigint mode computes integers: the default type of an input of no
   *  declared type (`untyped`: the program and the host declare none) is
   *  `integer`. Its inferred type is `integer` when it is `unknown`, `any`
   *  or a number type (`real`, `complex | infinity`), whatever reads it, and
   *  `list<integer>` when it is a list of numbers of rank 1. A declared
   *  type, and an inferred type that a use settles to another kind (a
   *  boolean, a list of another shape), is `t`. */
  const integerRead = (t: Type, untyped: boolean): Type => {
    if (!untyped) return t;
    if (isUntyped(t) || isSubtype(t, 'number')) return 'integer';
    const r = resolveTypeAlias(t);
    return typeof r === 'object' &&
      r.kind === 'list' &&
      !r.dimensions &&
      !isUntyped(r.elements) &&
      isSubtype(r.elements, 'number')
      ? { ...r, elements: 'integer' }
      : t;
  };

  /** The IR type of an input of the engine type `t`; a tuple is the list of
   *  its elements, which `input()` marks a tuple. `any` is read as
   *  `unknown`: such an input is refused at the end (`program()`). */
  const inputIR = (t: Type) =>
    (can.numbers === 'interval' ? enclosureInput(t) : undefined) ??
    textInput(t) ??
    colorInput(t) ??
    tupleOrInputType(isUntyped(t) ? 'unknown' : t, cx.wide);

  /** A colour input (CE-1952): a colour in sRGB, the space of a cell and of
   *  a framebuffer, which `input()` makes of the host's value. The bigint
   *  and the interval modes decline it. */
  const colorInput = (t: Type): IRType | undefined =>
    t === 'color' && can.numbers === 'double' ? COLOR_INPUT : undefined;

  /** A list of lists of two lengths not stated, on JavaScript: the host's
   *  array of arrays, read on the lane `rows` (`rowsElementLane()`). The
   *  interval mode declines it, and the bigint mode one of reals. Only an
   *  input has it: a name with a value has the type of its value. An input
   *  of the entry of a matrix type is a list of rank 2 that the readers of
   *  the lane read as its rows (`input()`). */
  const rowsInput = (
    t: Type
  ): { lane: Lane; shape: (number | 'run-time')[] } | undefined =>
    can.dynamicLists && cx.rowsElementLane(t) !== undefined
      ? { lane: 'rows', shape: [] }
      : undefined;

  /** A string input (read once by `text.in`, `input()`), or a list of
   *  strings. */
  const textInput = (t: Type) => {
    const x = inputType(t, cx.wide, true);
    return x?.lane === 'string' ? x : undefined;
  };

  /** The type that the interval mode reads an input as, whose binding
   *  `def` declares no type: `real` when the inferred type `t` is a number
   *  type that is not read as a real or an integer (`complex | infinity`,
   *  which the signature of `Gamma` gives `x`). Every value that a host
   *  passes is a real interval, which is within `t`. The bigint mode reads
   *  it as `integerRead()` does. A declared type, and every type on another
   *  target, is `t`. */
  const readAs = (t: Type, def: BoxedValueDefinition | undefined): Type => {
    if (can.numbers === 'bigint')
      return integerRead(t, def?.inferredType !== false);
    if (can.numbers !== 'interval' || def?.inferredType === false) return t;
    if (isUntyped(t) || !isSubtype(t, 'number')) return t;
    const lane = inputIR(t)?.lane;
    return lane === 'real' || lane === 'integer' ? t : 'real';
  };

  /** On GLSL in the default mode, the record of a named tuple input whose
   *  fields are numbers and arrays (`fieldRecordInput()`), read field by
   *  field (`splitRecords()` of `index.ts`). */
  const fieldRecord = (e: Expression, t: Type): IRType | undefined =>
    can.shaderInputs
      ? fieldRecordInput(ce, t, (f) => arrays.cellsOf(e, f))
      : undefined;

  /** `ir`, the type of an input, is the IR type of the engine type `t`. */
  const sameInput = (ir: IRType, t: Type): boolean => {
    if (ir.variant) {
      const list = typeof t === 'object' && t.kind === 'list' && !t.dimensions;
      const other = variantType(ce, list ? t.elements : t);
      return (
        !!other &&
        ir.shape.length === (list ? 1 : 0) &&
        isSubType(list ? elementType(ir) : ir, other)
      );
    }
    if (ir.lane === 'array')
      return sameArrayCells(arrayIRType(t)?.array, ir.array);
    if (ir.lane === 'record') {
      const record = numericRecordInput(ce, t) ?? fieldRecord(cx.root, t);
      return record !== undefined && sameFields(ir, record);
    }
    const x = inputIR(t) ?? rowsInput(t);
    return (
      x !== undefined &&
      x.lane === ir.lane &&
      x.shape.length === ir.shape.length &&
      x.shape.every((n, i) =>
        n === 'run-time' ? typeof ir.shape[i] === 'object' : n === ir.shape[i]
      )
    );
  };

  /** The input `name` of the engine type `t`: a parameter of the entry (a
   *  positional one: of a root function literal). A list of run-time length
   *  has its length as a parameter before it; a matrix of no stated
   *  dimensions has two, its number of rows and the length of its first
   *  row. A positional one of no
   *  declared type is a real (the root function literal declines one whose
   *  uses give it a type that admits a list); one declared `any` declines
   *  (it is not an input that `program()` refuses). */
  const input = (
    e: Expression,
    name: string,
    t: Parameters<typeof inputType>[0],
    positional = false
  ): V => {
    // A root function receives the same positional tuple as a named call.
    if (can.fullRuntime && positional) {
      const resolved = resolveTypeAlias(t);
      if (typeof resolved === 'object' && resolved.kind === 'tuple')
        t = resolved;
    }
    // The binding of the occurrence, or, for a read in a function that `e`
    // calls, of the name in the scope of the compilation (`free()`).
    const def = positional
      ? undefined
      : isSymbol(e)
        ? resolvedValueDefinition(e)
        : held(name)?.definition;
    // An input with no declared type that a parameter declared
    // `broadcastable<T>` types (the axis of a prepared field, declared
    // `broadcastable<real>` so that a list of coordinates maps) is read as
    // a `T`: the host passes one value for it, as for an input of no type.
    // An input that the host declares `broadcastable<T>` has two shapes
    // and declines below.
    if (!positional && def?.inferredType !== false) {
      const r = resolveTypeAlias(t);
      if (
        typeof r === 'object' &&
        r.kind === 'broadcastable' &&
        cannotHoldAList(r.elements)
      )
        t = r.elements;
    }
    if (can.numbers === 'bigint')
      t = integerRead(
        t,
        positional ? isUntyped(t) : def?.inferredType !== false
      );
    if (!positional) {
      note(name, t, def);
      given(name, t);
    }
    // An array (spec section 10.2): the host gives the engine's array, which
    // the entry checks (`arrayEntryCheck()`).
    if (arrayCells(t) !== undefined) {
      const cells = arrays.cellsOf(e, t)!;
      const v = b.param(name, { lane: 'array', shape: [], array: cells });
      if (positional) b.positional += 1;
      frames[0].names.set(name, { v, role: positional ? 'index' : 'input' });
      return v;
    }
    if (can.fullRuntime && typeof t === 'object' && t.kind === 'list') {
      const item = variantType(ce, t.elements);
      if (item && !t.dimensions) {
        const length = b.param(name, scalarType('integer'), true);
        inputLengths.add(length);
        const v = b.param(name, withShape(item, [{ v: length }]));
        if (positional) b.positional += 2;
        frames[0].names.set(name, { v, role: positional ? 'index' : 'input' });
        return v;
      }
    }
    if (can.fullRuntime || can.shaderInputs) {
      const record =
        (can.fullRuntime ? variantType(ce, t) : undefined) ??
        numericRecordInput(ce, t) ??
        fieldRecord(e, t);
      if (record !== undefined) {
        const v = b.param(name, record);
        if (positional) b.positional += 1;
        frames[0].names.set(name, { v, role: positional ? 'index' : 'input' });
        return v;
      }
    }
    const ir = positional
      ? (textInput(t) ??
        colorInput(t) ??
        tupleOrInputType(t, cx.wide) ??
        rowsInput(t))
      : (inputIR(readAs(t, def)) ?? rowsInput(t));
    if (
      ir === undefined &&
      can.numbers === 'interval' &&
      isEnclosureCollection(t)
    )
      decline(e, COLLECTION);
    if (
      !positional &&
      can.numbers === 'interval' &&
      enclosureInput(t) !== undefined
    )
      enclosure = true;
    // A tuple whose parts have different lanes (`tuple<string, integer>`),
    // or a list among them (`tuple<integer, list<list<integer>>>`), on
    // JavaScript: a parameter of the entry for each part, read by `At` at
    // a constant index only (`partsRead`); a list of a run-time length has
    // a parameter of its length too, and a list of the lane `rows` is read
    // as such an input.
    const lanes =
      ir === undefined && !positional && !b.literal && can.fullRuntime
        ? tupleParts(t, cx.wide)
        : undefined;
    if (lanes !== undefined) {
      const parts = lanes.map(({ lane, list }, j) => {
        if (list) {
          const length = b.param(name, scalarType('integer'), true, j);
          inputLengths.add(length);
          return b.param(name, { lane, shape: [{ v: length }] }, false, j);
        }
        const param = b.param(name, scalarType(lane), false, j);
        if (lane === 'rows') rowsParams.add(param);
        return lane === 'string'
          ? b.entryOp('text.in', [param], scalarType('string'))
          : param;
      });
      // No instruction defines it: a read of it that escapes the checks
      // fails the verification of the program.
      const v = b.newValue({ lane: 'string', shape: [lanes.length] });
      partsInputs.add(v);
      frames[0].names.set(name, { v, role: 'input', parts });
      return v;
    }
    // Named by the input, not by its declaration `Typed(…)`.
    if (ir === undefined)
      throw new Decline(
        name,
        `the input \`${name}\` of type \`${engineTypeToString(t)}\``,
        undefined,
        hasUnsettledShape(t) ? UNSETTLED_SHAPE : undefined
      );
    /** A parameter of a length of the input: its length, or with `width`
     *  the length of its first row (`IRFunction.widthOf`). */
    const lengthParam = (width = false): V => {
      const length = b.param(
        name,
        scalarType('integer'),
        true,
        undefined,
        width
      );
      inputLengths.add(length);
      if (positional) b.positional += 1;
      return length;
    };
    const shape = ir.shape.map((n) =>
      n === 'run-time' ? { v: lengthParam() } : n
    );
    let param: V;
    if (ir.lane === 'rows' && isFreeMatrix(t)) {
      // A matrix type states that the rows have one length, which the
      // compiled code does not test (a value with rows of different lengths
      // is outside the type). The input is a list of rank 2 whose two
      // lengths are parameters before it, its number of rows and the length
      // of its first row (README, "Matrices"). The readers of the lane
      // `rows` read it as its rows (`rows.of`, the same array of arrays),
      // whose count and whose length are those two values (`rowCounts`,
      // `rowWidths`).
      const [rows, columns] = [lengthParam(), lengthParam(true)];
      matrixCounts.add(rows);
      const matrix = b.param(name, {
        lane: rowsElementLane(t, cx.wide)!,
        shape: [{ v: rows }, { v: columns }],
      });
      param = b.entryOp('rows.of', [matrix], scalarType('rows'));
      matrixOf.set(param, matrix);
      rowsFrom.set(matrix, param);
      rowCounts.set(param, rows);
      rowWidths.set(param, columns);
    } else if (ir.lane === 'color' && can.hostProgram)
      // A colour input on JavaScript: the host's colour object of any space
      // (the form of a result), read once in sRGB (`color.in`). On GLSL,
      // one `vec4` of the sRGB channels and the alpha, as the host binds it.
      param = b.entryOp(
        'color.in',
        [b.param(name, { lane: 'color', shape: [] })],
        COLOR_INPUT
      );
    else
      param = b.param(
        name,
        ir.lane === 'color' ? COLOR_INPUT : { lane: ir.lane, shape }
      );
    if (ir.lane === 'rows') {
      rowsParams.add(param);
      rowsElements.set(param, rowsElementLane(t, cx.wide)!);
    }
    // A string is read once, as the engine boxes it (`text.in`); a list of
    // strings is read by `StringJoin` only, which conditions its elements.
    const v =
      ir.lane === 'string' && shape.length === 0
        ? b.entryOp('text.in', [param], scalarType('string'))
        : param;
    // The sign that the range of the declared type proves (`real<0..5>`,
    // `integer<1..>`), not the interval mode, whose enclosure of an input is
    // the host's.
    const declared =
      def !== undefined && !def.inferredType ? def.type.type : undefined;
    if (
      can.shader &&
      shape.length === 0 &&
      (ir.lane === 'real' || ir.lane === 'integer') &&
      typeof declared === 'object' &&
      declared.kind === 'numeric' &&
      declared.lower !== undefined &&
      declared.upper !== undefined &&
      Number.isFinite(declared.lower) &&
      Number.isFinite(declared.upper)
    )
      inputBounds.set(v, [
        Math.fround(declared.lower),
        Math.fround(declared.upper),
      ]);
    if (
      can.numbers !== 'interval' &&
      shape.length === 0 &&
      (ir.lane === 'real' || ir.lane === 'integer') &&
      typeof declared === 'object' &&
      declared.kind === 'numeric' &&
      declared.lower !== undefined &&
      declared.lower >= 0
    )
      b.signs.set(
        v,
        declared.lower > 0 || declared.lowerOpen === true
          ? 'positive'
          : 'nonnegative'
      );
    const axis = tupleAxis(t);
    if (axis !== undefined) tuples.set(v, axis);
    if (positional) b.positional += 1;
    frames[0].names.set(name, { v, role: positional ? 'index' : 'input' });
    return v;
  };

  /** A region made by `f`, from the bindings before it: its result, and
   *  the value of each binding of `bindings` after it (the bindings are
   *  restored; an input that `f` reads adds a binding, not in the list). */
  const arm = (
    f: () => V | undefined,
    // A binding is once in the list (the flags of a Loop, `loop()`).
    bindings = [...new Set(frames.flatMap((f) => [...f.names.values()]))]
  ) => {
    const before = bindings.map((x) => x.v);
    let result: V | undefined;
    let after: V[] = [];
    const region = b.region([], () => {
      result = f();
      after = bindings.map((x) => x.v);
      return [];
    });
    bindings.forEach((x, i) => (x.v = before[i]));
    return { region, result, after, bindings, before };
  };

  const ARMS_OF_TWO_TYPES = 'arms of two types';
  /** A conditional on the value `cond`. Each arm starts from the bindings
   *  before it; a binding that an arm changes becomes a result. */
  const branch = (
    node: Expression,
    cond: V,
    then: () => V | undefined,
    otherwise: () => V | undefined,
    want: boolean,
    // The value of the conditional can be a sum (`IRType.arms`): arms of
    // two types that do not join, each an arm of a sum, give the value of
    // the arm taken (`conditional()`, an `If` or a `Which` whose value the
    // program moves, returns or tests).
    makeSum = false
  ): V | undefined => {
    const uniform: V[] = [];
    const a = arm(then);
    const c = arm(otherwise, a.bindings);
    const { bindings, before } = a;
    // The comparison of two constants (a field of a record made from a
    // literal and a literal), which the `fold` pass folds later.
    const comparison = (v: V): Constant | undefined => {
      const d = b.defs.get(v);
      if (d === undefined || d.args.length !== 2) return b.constants.get(v);
      const [x, y] = d.args.map((a) => b.constants.get(a));
      if (x === undefined || y === undefined || typeof x === 'object')
        return undefined;
      if (d.op === 'eq' || d.op === 'text.eq') return x === y;
      if (d.op === 'ne' || d.op === 'text.ne') return x !== y;
      return undefined;
    };
    const known = comparison(cond);
    const tests = isFunction(node, 'If')
      ? [node.ops[0]]
      : isFunction(node, 'Which')
        ? node.ops.filter((_, k) => k % 2 === 0)
        : [];
    const readsField = (x: Expression): boolean =>
      isFunction(x) && (x.operator === 'Field' || x.ops.some(readsField));
    // A condition known at compile time, whose arms do not join, and
    // which reads a field of a record (`If(fig.kind == "circle", …)` of a
    // record made from a literal) or has an arm that is a record: the arm
    // taken, as the interpreter takes it (the shapes of the other arm do
    // not count, as for a `Match` of a constant subject). Arms that join
    // keep the `if`.
    if (
      typeof known === 'boolean' &&
      want &&
      a.result !== undefined &&
      c.result !== undefined &&
      ([a.result, c.result].some((v) => type(v).lane === 'record') ||
        tests.some(readsField)) &&
      joinType(type(a.result), type(c.result)) === undefined
    ) {
      const taken = known ? a : c;
      taken.region.body.forEach((i) => b.current().body.push(i));
      bindings.forEach((x, i) => (x.v = taken.after[i]));
      return taken.result;
    }
    const outs: V[] = [];
    const join = (
      x: V,
      y: V,
      cause: string,
      whole?: Binding['whole'],
      sum = makeSum && cause === ARMS_OF_TWO_TYPES
    ): V => {
      const points =
        whole?.points === true ||
        (can.fullRuntime &&
          cause === ARMS_OF_TWO_TYPES &&
          isSubLane(type(x).lane, 'real') &&
          isSubLane(type(y).lane, 'real'));
      // Colours of two spaces: each arm in OKLCh, a colour that can be of
      // either space at run time (`IRType.mixed`, `lower-colors.ts`). Two
      // colours of one space of which one is `mixed` (a colour input, held
      // in sRGB, and an `Rgb`) join in that space, marked `mixed`: the
      // parts of each arm are already the colour in that space (CE-2078).
      const [tx, ty] = [type(x), type(y)];
      // Empty constructors in both arms have the same value even when
      // each arm made its own length. Keep the branch for its effects.
      if (
        cause === ARMS_OF_TWO_TYPES &&
        emptyLists.has(x) &&
        emptyLists.has(y) &&
        tx.shape.length === 1 &&
        ty.shape.length === 1 &&
        tx.lane === ty.lane
      )
        return emptyList(node, tx.lane);
      const colours = tx.lane === 'color' && ty.lane === 'color';
      const mixed = colours && (tx.space !== ty.space || tx.mixed !== ty.mixed);
      if (colours && tx.space !== ty.space) {
        if (tx.shape.length > 0 || ty.shape.length > 0)
          decline(node, 'arms that are lists of colours of two spaces');
        x = b.reopen(a.region, () => colors.oklch(node, x));
        y = b.reopen(c.region, () => colors.oklch(node, y));
      }
      // In a recursive list builder, [] has no element to establish
      // its constructor family. The nonempty arm supplies that type.
      if (can.fullRuntime && cause === ARMS_OF_TWO_TYPES) {
        if (ty.variant && ty.shape.length === 1 && emptyLists.has(x))
          x = b.reopen(a.region, () => b.emptyListOf(elementType(ty)));
        else if (tx.variant && tx.shape.length === 1 && emptyLists.has(y))
          y = b.reopen(c.region, () => b.emptyListOf(elementType(tx)));
      }
      // An empty literal defaults to integers, including one returned by
      // an Epsil block. The other arm supplies the boolean element type.
      if (
        can.fullRuntime &&
        cause === ARMS_OF_TWO_TYPES &&
        ((tx.lane === 'integer' &&
          emptyLists.has(x) &&
          ty.lane === 'boolean') ||
          (ty.lane === 'integer' &&
            emptyLists.has(y) &&
            tx.lane === 'boolean')) &&
        node.type.matches('list<boolean>')
      ) {
        if (tx.lane === 'integer')
          x = b.reopen(a.region, () => emptyList(node, 'boolean'));
        else y = b.reopen(c.region, () => emptyList(node, 'boolean'));
      }
      // A tuple normally uses a vector when its fields share a lane.
      // In a choice with another kind, keep the literal as a positional
      // record so that an array of the same width is still a list.
      if (
        sum &&
        ((tupleLiterals.has(x) !== tupleLiterals.has(y) &&
          !(tuples.has(x) && tuples.has(y))) ||
          (tupleLiterals.has(x) &&
            tupleLiterals.has(y) &&
            knownElements.get(x)!.length !== knownElements.get(y)!.length))
      ) {
        const positional = (r: Region, v: V) =>
          b.reopen(r, () =>
            records.make(
              node,
              [...knownElements.get(v)!],
              undefined,
              [],
              'Tuple'
            )
          );
        if (tupleLiterals.has(x)) x = positional(a.region, x);
        if (tupleLiterals.has(y)) y = positional(c.region, y);
      }
      let t = joinType(type(x), type(y));
      // Only Tuple proves the positional layout. A list of unlike values
      // can also use a record. Keep the proof across nested Match cases.
      const tupleArms =
        cause === ARMS_OF_TWO_TYPES &&
        cx.tupleProofs.get(x) === 'record' &&
        cx.tupleProofs.get(y) === 'record';
      if (
        tupleArms &&
        t === undefined &&
        pointsOf(tx) &&
        pointsOf(ty) &&
        tx.fields!.length === ty.fields!.length
      ) {
        // A point or scalar that is integral in one arm can occupy a
        // real field in the other. Rebuild only the arm that widens.
        // The ordinary record join still checks all widths and marks.
        const promote = (r: Region, v: V, other: IRType) => {
          const fields = type(v).fields!;
          const widen = fields.map(
            (f, k) => f.lane === 'integer' && other.fields![k].lane === 'real'
          );
          if (!widen.some(Boolean)) return v;
          return b.reopen(r, () => {
            const values = fields.map((_, k) => records.field(node, v, k));
            return records.make(
              node,
              values,
              undefined,
              values.map((z, k) =>
                widen[k] ? { ...type(z), lane: 'real' } : undefined
              ),
              type(v).head
            );
          });
        };
        x = promote(a.region, x, ty);
        y = promote(c.region, y, tx);
        t = joinType(type(x), type(y));
      }
      // An empty list and a list of lists of reals or integers (an input, a
      // literal, a build; CE-2569): both of the lane `rows`, the empty list
      // as a value of no row, on a target with run-time lengths.
      if (t === undefined && can.dynamicLists) {
        // A literal of lists (`List(List(), List())`) is a record of its
        // lists; as an arm beside rows, its lists are the rows
        // (`literalRows()`).
        const rows = (v: V) =>
          type(v).lane === 'rows'
            ? rowsElements.has(v)
            : type(v).shape.length === 2 &&
              !tuples.has(v) &&
              (type(v).lane === 'integer' || type(v).lane === 'real');
        const asRows = (r: Region, v: V): V =>
          b.reopen(r, () =>
            emptyLists.has(v)
              ? lists.rowsList(node as Fn, [])
              : lists.besideRows(node as Fn, v)!
          );
        // A value that is rows only beside a list of lists: an empty list,
        // such a literal, or a value of the lane `rows`, beside which a
        // list of rank 2 is its rows (`If(n < 1, [[1, 2], [3, 4]], m)`).
        const convertible = (v: V) =>
          emptyLists.has(v) ||
          lists.literalRows(v) !== undefined ||
          (type(v).lane === 'rows' && rows(v));
        if ((convertible(x) && rows(y)) || (convertible(y) && rows(x))) {
          [x, y] = [asRows(a.region, x), asRows(c.region, y)];
          t = joinType(type(x), type(y));
        }
      }
      // Flat lists of reals or integers of two lengths: one constant length
      // is a stated length; otherwise the length of the arm taken is a
      // result too, before the list (README, "Lists"). For a whole list local
      // or a JavaScript result, lists of points of one stated width
      // can carry the outer length too. JavaScript also joins flat lists
      // of booleans or strings.
      const [n, m] = [type(x).shape, type(y).shape];
      const lane =
        whole?.element ??
        ((tx.lane === 'held' && ty.lane === 'held') ||
        (type(x).variant && type(y).variant)
          ? joinType(elementType(type(x)), elementType(type(y)))
          : joinType(scalarType(type(x).lane), scalarType(type(y).lane)));
      const stated = (l: Length) => (typeof l === 'number' ? l : constant(l.v));
      const inner = n.slice(1);
      if (
        t === undefined &&
        ((n.length === 1 && !tuples.has(x)) ||
          (points &&
            n.length === 2 &&
            typeof n[1] === 'number' &&
            tuples.get(x) === 1)) &&
        m.length === n.length &&
        inner.every((l, k) => l === m[k + 1]) &&
        tuples.get(x) === tuples.get(y) &&
        (whole?.element !== undefined ||
          lane?.lane === 'held' ||
          isSubLane(lane?.lane ?? 'boolean', 'real') ||
          ((whole !== undefined ||
            (can.fullRuntime && cause === ARMS_OF_TWO_TYPES)) &&
            n.length === 1 &&
            (lane?.lane === 'boolean' ||
              lane?.lane === 'string' ||
              lane?.variant !== undefined)))
      ) {
        const k = stated(n[0]);
        const [p, q] = [rowLength(x), rowLength(y)];
        // A stated length is at least 1: two empty arms keep the form below.
        if (
          k !== undefined &&
          k > 0 &&
          k === stated(m[0]) &&
          p === undefined &&
          q === undefined
        )
          t = withShape(lane!, [k, ...inner]);
        else {
          if (!can.dynamicLists)
            decline(node, 'arms that are lists of two lengths');
          const length = (r: Region, l: Length) => {
            if (typeof l !== 'number') return l.v;
            const out = b.newValue(scalarType('integer'));
            r.body.push({
              k: 'const',
              out,
              value: { lane: 'integer', value: l },
            });
            return out;
          };
          a.region.yields.push(length(a.region, n[0]));
          c.region.yields.push(length(c.region, m[0]));
          const l = b.newValue(scalarType('integer'));
          outs.push(l);
          // A row that can be absent (`rowLengths`) in an arm: the value of
          // `Length` of the arm taken is a result too, NaN where that row
          // is absent.
          if (p !== undefined || q !== undefined) {
            a.region.yields.push(p ?? length(a.region, n[0]));
            c.region.yields.push(q ?? length(c.region, m[0]));
            outs.push(b.newValue(scalarType('integer')));
            rowLengths.set(l, outs[outs.length - 1]);
          }
          t = withShape(lane!, [{ v: l }, ...inner]);
        }
      }
      if (sum && t === undefined && !tuples.has(x) && !tuples.has(y))
        t = sumOf(type(x), type(y));
      if (
        t?.lane === 'sum' &&
        t.shape.length === 0 &&
        [x, y].some((v) => type(v).shape.length > 0 && !plainList(v))
      )
        t = undefined;
      // Arms of two ranks, or a tuple and a list, have no settled shape;
      // lists of two lengths do. Two lanes that do not join (a colour and
      // a real) keep 'outside-profile'.
      if (t === undefined || tuples.get(x) !== tuples.get(y))
        decline(
          node,
          t === undefined ? cause : 'arms of a tuple and a list',
          t !== undefined || n.length !== m.length ? UNSETTLED_SHAPE : undefined
        );
      if (mixed) t = { ...t, mixed: true };
      // Two lists of lists of run-time length that the program reads row by
      // row (`rowsParams`, CE-1736): one of the same rows, of reals where
      // either arm is (on JavaScript a number holds both lanes).
      const [ex, ey] = [rowsElements.get(x), rowsElements.get(y)];
      const gated =
        t.lane === 'rows' && (rowsParams.has(x) || rowsParams.has(y));
      if (gated && (ex === undefined || ey === undefined))
        decline(
          node,
          'arms of a list of lists of run-time length and of another value'
        );
      a.region.yields.push(widenIn(a.region, x, t));
      c.region.yields.push(widenIn(c.region, y, t));
      outs.push(keep(x, b.newValue(t)));
      const out = outs[outs.length - 1];
      if (tupleArms && isRecord(t)) cx.tupleProofs.set(out, 'record');
      if (can.sumValues && t.shape.length === 1 && plainList(x) && plainList(y))
        plainChoices.add(out);
      if (gated) {
        rowsParams.add(out);
        rowsElements.set(
          out,
          ex === 'real' || ey === 'real' ? 'real' : 'integer'
        );
        // Arms of one number of rows, or of one row length, give a value
        // that has it (two matrices of one size): one value, which is made
        // outside the arms, or equal constants.
        const one = (table: Map<V, V>): V | undefined => {
          const [p, q] = [table.get(x), table.get(y)];
          if (p === undefined || q === undefined) return undefined;
          if (p === q) return p;
          const [cp, cq] = [constant(p), constant(q)];
          return cp !== undefined && cp === cq
            ? b.constant(cp, 'integer')
            : undefined;
        };
        const source = rowOrigins.get(x) ?? x;
        if (source === (rowOrigins.get(y) ?? y)) preserveRows(source, out);
        const [count, width] = [one(rowCounts), one(rowWidths)];
        if (count !== undefined) rowCounts.set(out, count);
        if (width !== undefined) rowWidths.set(out, width);
        else if (rowWidths.has(x) && rowWidths.has(y)) uniform.push(out);
        if (matrixValues.has(x) && matrixValues.has(y)) matrixValues.add(out);
      }
      return out;
    };
    const changed = bindings.filter(
      (_, i) => a.after[i] !== before[i] || c.after[i] !== before[i]
    );
    const joined = changed.map((x) => {
      const i = bindings.indexOf(x);
      return join(
        a.after[i],
        c.after[i],
        'a local written with two types',
        x.whole,
        // A local declared with a union of scalar types (`Binding.sum`):
        // the sum of the values of the two arms.
        x.sum !== undefined
      );
    });
    let result: V | undefined;
    if (want) {
      if (a.result === undefined || c.result === undefined)
        decline(node, 'an arm with no value');
      // Lower both arms first to check the binding of Missing and keep
      // effects. Only a literal Missing can adopt the other arm's layout.
      const absentArm = (region: Region, v: V, other: V, i: number): V => {
        if (
          !can.fullRuntime ||
          !isFunction(node, 'If') ||
          node.nops !== 3 ||
          !Number.isNaN(constant(v))
        )
          return v;
        const x = node.ops[i];
        const field = isFunction(x, 'Block') && x.nops === 1 ? x.ops[0] : x;
        if (!isSymbol(field, 'Missing')) return v;
        const t = type(other);
        if (isRecord(t)) {
          const layout = optionalRecord(node.type.type);
          if (layout && isSubType(t, layout))
            return b.reopen(region, () => b.op('record.missing', [], layout));
          return v;
        }
        // A point of NaNs works only where no reader observes its width.
        const [width] = t.shape;
        if (
          makeSum ||
          tuples.get(other) !== 0 ||
          t.shape.length !== 1 ||
          typeof width !== 'number' ||
          !isSubLane(t.lane, 'real') ||
          !nanForAbsent(node)
        )
          return v;
        if (bodies.size === 0) nanAccepted.add(node);
        return b.reopen(region, () =>
          keep(
            other,
            b.list(Array<V>(width).fill(v), { lane: 'real', shape: [width] })
          )
        );
      };
      result = join(
        absentArm(a.region, a.result, c.result, 1),
        absentArm(c.region, c.result, a.result, 2),
        ARMS_OF_TWO_TYPES
      );
    }
    b.emit({ k: 'if', outs, cond, then: a.region, else: c.region });
    // Both arms are rectangular, but their widths can differ or be local.
    for (const v of uniform)
      rowWidths.set(v, b.op('rows.width', [v], scalarType('integer')));
    changed.forEach((x, j) => (x.v = joined[j]));
    return result;
  };

  /** Return a unary vector function only at the JavaScript boundary.
   * The body can read its parameter and immutable numeric values computed
   * in this invocation. No engine lookup or write can escape the call. */
  const vectorFunction = (e: Fn): V => {
    const [body, p] = e.ops;
    const name = p && parameterName(p);
    if (
      e.nops !== 2 ||
      !name ||
      !isFunction(p, 'Typed') ||
      !isString(p.op2) ||
      p.op2.string !== 'list<real>'
    )
      decline(e, 'a returned function without a single real vector parameter');
    const expr = isFunction(body, 'Block') && body.nops === 1 ? body.op1 : body;
    const captured = new Map<string, V>();
    const arithmetic = (x: Expression): boolean => {
      if (isNumber(x)) return true;
      if (isSymbol(x)) {
        if (x.symbol === name) return true;
        const local = frames.at(-1)!.names.get(x.symbol);
        if (!local) return false;
        captured.set(x.symbol, local.v);
        const t = type(local.v);
        return (
          isSubLane(t.lane, 'real') &&
          t.shape.length <= 1 &&
          !t.mayMiss &&
          !t.opaque &&
          !tuples.has(local.v)
        );
      }
      return (
        isFunction(x) &&
        isLibrary(x) &&
        ['Add', 'Negate', 'Multiply', 'Divide'].includes(x.operator) &&
        x.ops.every(arithmetic)
      );
    };
    if (!isFunction(expr) || !arithmetic(expr))
      decline(e, 'a returned function outside local vector arithmetic');
    // A list local can alias an array supplied by the caller. Snapshot
    // its elements once, before the caller can mutate the input.
    for (const [key, v] of captured) {
      if (type(v).shape.length === 0) continue;
      const xs = lists.listSource(v);
      captured.set(key, lists.built(e, xs.length, xs.at));
    }
    const n = b.newValue(scalarType('integer'));
    const row = b.newValue({ lane: 'real', shape: [{ v: n }] });
    return region(
      'callable',
      [],
      [n, row],
      () =>
        withFrame(true, (frame) => {
          for (const [key, v] of captured)
            frame.names.set(key, { v, role: 'constant' });
          frame.names.set(name, { v: row, role: 'index' });
          const y = value(expr)!;
          const t = type(y);
          if (
            !isSubLane(t.lane, 'real') ||
            t.shape.length !== 1 ||
            t.mayMiss ||
            t.opaque ||
            tuples.has(y)
          )
            decline(e, 'a returned function without a real vector result');
          return [y];
        }),
      e
    )[0];
  };

  /** The region instruction of the row `op`, of the operands `args` and the
   *  region `f` with `params`: its results, typed by its row. A function
   *  `op` names the row once `f` has made the region (a build whose element
   *  is a list of run-time length is `rows.build`). */
  const region = (
    which: string | (() => string),
    args: V[],
    params: V[],
    f: () => V[],
    site: Expression,
    pieces?: number,
    closed?: Region,
    trig?: TrigPlan
  ): V[] => {
    const body = b.region(params, f);
    const op = typeof which === 'string' ? which : which();
    const r = regionRow(op)!;
    // A list of arrays only comes from a fresh allocation per pass.
    // rowList() checks the effect and the binding of the comprehension.
    if (
      (op === 'build' || op === 'filter' || op === 'filter.prefix') &&
      body.yields.some((y) => type(y).lane === 'array') &&
      !(
        isFunction(site, 'Comprehension') &&
        isFunction(site.ops[0], 'ArrayFrom')
      )
    )
      decline(site, 'a build or filter of array references');
    // A build or filter yields one record. A flat build concatenates
    // lists of records. Neither can produce a list of lists of records.
    const recordRank =
      op === 'build.flat'
        ? 1
        : op === 'build' || op === 'filter' || op === 'filter.prefix'
          ? 0
          : undefined;
    for (const y of body.yields) {
      const t = type(y);
      if (t.lane === 'nothing')
        decline(site, 'Nothing made in a build, a filter or a random frame');
      if (t.lane === 'record' && t.shape.length !== recordRank)
        decline(
          site,
          recordRank === undefined
            ? 'a record made in a random frame'
            : 'a list of lists of records'
        );
    }
    // The element of a build whose length is a constant value (made in
    // the region, which the result cannot name) has that length.
    const ys = body.yields.map((y): IRType => {
      const t = type(y);
      if (op !== 'build') return t;
      return withShape(
        t,
        t.shape.map((n) => {
          if (typeof n === 'number') return n;
          const c = constant(n.v);
          return c !== undefined && c > 0 ? c : n;
        })
      );
    });
    const outs = r
      .results(args, ys, [])!
      .map(() => b.newValue(scalarType('real')));
    r.results(args, ys, outs)!.forEach((t, k) => (b.types[outs[k]] = t));
    // A build adds an axis. Concatenating lists keeps the tuple axis.
    keep(
      body.yields[body.yields.length - 1],
      outs[outs.length - 1],
      op === 'build.flat' ? 0 : 1
    );
    b.emit({
      k: 'region',
      outs,
      op,
      args,
      regions: closed === undefined ? [body] : [body, closed],
      site: text(site),
      ...(pieces === undefined ? {} : { pieces }),
      ...(trig === undefined ? {} : { trig }),
    });
    return outs;
  };

  /** `x` is draws over literals: each node is a number, a constant of the
   *  library, or a call of the library's definition of a head of
   *  `SEEDED_CONSTANT_HEADS` (no user function of that name, no host compile
   *  handler), whose draws and `Range`s make at most
   *  `MAX_FOLD_EXPANDED_NODES` elements in all, by literal counts. It reads
   *  no name with a value (which a host can supply at run time through
   *  `vars`), no user function and no other effect, so under a constant
   *  seed its value is the same at every call, and its evaluation at compile
   *  time is bounded. */
  const seededConstant = (x: Expression): boolean => {
    if (size(x) > MAX_FOLD_EXPANDED_NODES) return false;
    // The elements that `N()` makes, summed over the whole body: a draw
    // makes its literal count (one with no count), a `Range` its length.
    // The walk has no memo: `size()` bounds the tree, and a shared node is
    // evaluated once per occurrence.
    let made = 0;
    const num = (b: Expression | number) =>
      typeof b === 'number' ? b : isNumber(b) && b.im === 0 ? b.re : NaN;
    const elements = (y: Fn): number => {
      if (y.operator === 'Random') return 1;
      if (y.operator === 'RandomChoice' || y.operator === 'RandomSample')
        return y.nops < 2 ? 1 : num(y.ops[1]);
      if (y.operator !== 'Range') return 0;
      const [lo, hi, step] =
        y.nops === 1 ? [1, y.ops[0], 1] : [y.ops[0], y.ops[1], y.ops[2] ?? 1];
      return Math.max(0, Math.floor((num(hi) - num(lo)) / num(step)) + 1);
    };
    const constant = (y: Expression): boolean => {
      // Only a constant of the library (`Pi`), not shadowed: a declared
      // constant can hold a value that reads a variable, and a name of
      // `vars` is an input.
      if (isSymbol(y))
        return (
          CONSTANTS.has(y.symbol) &&
          !options.vars?.includes(y.symbol) &&
          !isShadowedSymbol(y as never) &&
          held(y.symbol)?.library === true
        );
      if (isNumber(y)) return true;
      if (!isFunction(y) || !SEEDED_CONSTANT_HEADS.has(y.operator))
        return false;
      // The library's definition of the head: not a user function of the
      // same name, and no host compile handler.
      if (!isLibrary(y)) return false;
      made += elements(y);
      if (!(made <= MAX_FOLD_EXPANDED_NODES)) return false;
      return y.ops.every(constant);
    };
    return constant(x);
  };

  /** The interpreter's value of the held value `v`, a literal, when `v` is
   *  draws under a number as the seed that read no variable and have no
   *  other effect (`seededConstant()`): `a := WithRandomSeed(7,
   *  RandomChoice([0, 1), 3))`, a seeded list of Desmos (CE-1524), is the
   *  same at every call. A finite real, or a list of them. */
  const seededValues = new WeakMap<Expression, Expression | null>();
  const seededValue = (v: Expression): Expression | undefined => {
    let r = seededValues.get(v);
    if (r === undefined) {
      r = seededFold(v) ?? null;
      seededValues.set(v, r);
    }
    return r ?? undefined;
  };
  /** A frame of draws over literals under a number as the seed, or the
   *  library's arithmetic of numbers and such frames, with one frame at
   *  least: `2·WithRandomSeed(7, RandomChoice([0, 1), 3)) - 1`, the Desmos
   *  `2random(3)-1`. */
  const seededDraws = (v: Expression, frames = { n: 0 }): boolean => {
    if (isNumber(v)) return true;
    if (!isFunction(v) || !isLibrary(v)) return false;
    if (v.operator === 'WithRandomSeed') {
      frames.n += 1;
      return v.nops === 2 && isNumber(v.ops[0]) && seededConstant(v.ops[1]);
    }
    return (
      SEEDED_ARITHMETIC.has(v.operator) &&
      v.ops.every((x) => seededDraws(x, frames))
    );
  };
  const seededFold = (v: Expression): Expression | undefined => {
    const frames = { n: 0 };
    if (
      options.fold === false ||
      can.numbers === 'bigint' ||
      size(v) > MAX_FOLD_EXPANDED_NODES ||
      !seededDraws(v, frames) ||
      frames.n === 0
    )
      return undefined;
    // An evaluation that throws (not a cancellation) keeps the frame.
    let n: Expression | undefined;
    try {
      n = v.N();
    } catch (error) {
      if (error instanceof Error && error.name === 'CancellationError')
        throw error;
      return undefined;
    }
    if (isNumber(n) && n.im === 0 && Number.isFinite(n.re)) return n;
    return size(n) <= MAX_FOLD_EXPANDED_NODES && finiteReals(n) ? n : undefined;
  };

  /** A region run in a new random frame of `seed`: a binding that it
   *  changes, and its value, are its results. */
  const seededFrame = (
    node: Expression,
    seed: V,
    f: () => V | undefined,
    want: boolean
  ): V | undefined => {
    const start = b.types.length;
    const mark = b.mark();
    const { region: frame, result, after, bindings, before } = arm(f);
    const changed = bindings.filter((_, i) => after[i] !== before[i]);
    // A single choice from a private stream has no effect on the caller.
    // Check the lowered count too. Only pure instructions may leave the
    // frame, and the choice can still throw at its original point of use.
    // In the interval mode the draws are point intervals
    // (`_IA.seededChoice`), where a draw in a frame is the box `[0, 1]`,
    // for a count known at run time only (a slider): a constant count is
    // the interpreter's list (`seededValue()`), or a decline. The seed and
    // the count are plain integers there (`plain.ts`); another seed or a
    // count of another lane keeps the frame.
    const choice = frame.body.at(-1);
    if (
      want &&
      can.numbers !== 'bigint' &&
      Number.isFinite(constant(seed)) &&
      changed.length === 0 &&
      choice?.k === 'region' &&
      choice.op === 'choice' &&
      (can.hostProgram ||
        (can.numbers === 'interval' &&
          type(seed).lane === 'integer' &&
          Number.isSafeInteger(constant(seed)) &&
          type(choice.args[0]).lane === 'integer' &&
          !b.constants.has(choice.args[0]))) &&
      choice.outs[1] === result &&
      frame.body
        .slice(0, -1)
        .every(
          (i) =>
            i.k === 'const' ||
            (i.k === 'op' && rowOfOp(rows, i.op)?.row.effect === 'pure')
        )
    ) {
      b.restore(mark);
      frame.body.slice(0, -1).forEach((i) => b.current().body.push(i));
      const args = [seed, choice.args[0]];
      return region('choice.seeded', args, [], () => [], node)[1];
    }
    if (want && result === undefined) decline(node, 'a frame with no value');
    // A value made in the frame is not visible after it: the length of a
    // list made in the frame is a result too (the row `seeded`), also that
    // of a list local written whole in it (`wholeLocal()`).
    const made = (v: V) =>
      lengthValues(type(v)).filter((n) => n >= start && !inputLengths.has(n));
    const lengths = [
      ...new Set([
        ...changed.flatMap((x) => made(after[bindings.indexOf(x)])),
        ...(want ? made(result!) : []),
      ]),
    ];
    // A length before the lists whose types name it.
    frame.yields.push(...lengths);
    frame.yields.push(...changed.map((x) => after[bindings.indexOf(x)]));
    if (want) frame.yields.push(result!);
    const ys = frame.yields;
    const outs = ys.map((y) => keep(y, b.newValue(type(y))));
    regionRow('seeded')!
      .results([seed], ys.map(type), outs, ys)!
      .forEach((t, k) => (b.types[outs[k]] = t));
    b.emit({
      k: 'region',
      outs,
      op: 'seeded',
      args: [seed],
      regions: [frame],
      site: text(node),
    });
    changed.forEach((x, j) => (x.v = outs[lengths.length + j]));
    // A list of lists of run-time length (`rowsParams`, CE-1736).
    const out = outs[outs.length - 1];
    if (want && rowsParams.has(result!)) {
      rowsParams.add(out);
      rowsElements.set(out, rowsElements.get(result!)!);
    }
    return want ? out : undefined;
  };

  // The value 0 of a check of lengths (`agree()` of `lower-lists.ts`), and
  // the length `n` without such values added (`agreedLength()`).
  const isZero = (z: V): boolean => {
    const d = b.defs.get(z);
    return (
      d !== undefined &&
      (d.op === 'rows.agree' ||
        d.op === 'rows.square' ||
        (d.op === 'add.int' && d.args.every(isZero)))
    );
  };
  const uncheckedLength = (n: Length): Length => {
    if (typeof n === 'number') return n;
    let v = n.v;
    let d = b.defs.get(v);
    while (d?.op === 'add.int' && isZero(d.args[1]))
      d = b.defs.get((v = d.args[0]));
    return v === n.v ? n : (constant(v) ?? { v });
  };

  /** `c` is a list of booleans by its static type: a condition of an `If`
   *  or a `Which` that selects at each position. */
  const mask = (c: Expression) => c.type.matches('list<boolean>');

  /** `If` and `Which` of a list condition: the interpreter's selection at
   *  each position (`numpy.select`), a build over the length of the first
   *  condition whose element is the first arm whose condition is true
   *  there, a list arm read at the position and a scalar or a point (a
   *  condition, an arm) the same at every position; NaN, or a point of NaN,
   *  where none is, with no `otherwise`. The conditions and the arms are
   *  lowered once, before the build: the interpreter evaluates an arm (and
   *  a later condition) only where it is reached, so one that is not pure
   *  (an effect, a write to a name, an operation that can throw such as
   *  `AssertPresent`, a loop, a recursive call) declines, except a `Range`
   *  arm, read at each position and never built, and a build that `eager()`
   *  accepts by its length. The first condition is a
   *  list: before it, a scalar condition that holds selects its arm whole,
   *  a value of another shape. Stated lengths that differ decline (the
   *  interpreter gives `incompatible-dimensions`); on JavaScript, a
   *  run-time length is compared with the mask's once, before the build
   *  (`agree()` of `lower-lists.ts`), and elsewhere lengths that differ
   *  give an unspecified value, as for an element-wise operation.
   *  An `If` with no `otherwise` and a list arm is a restriction, which
   *  ends at the shorter of the mask and the arm. */
  const select = (
    node: Expression,
    clauses: [Expression, Expression][],
    otherwise: Expression | undefined
  ): V => {
    const first = value(clauses[0][0])!;
    const lazy = [
      ...clauses.slice(1).map(([c]) => c),
      ...clauses.map(([, a]) => a),
      ...(otherwise === undefined ? [] : [otherwise]),
    ];
    if (lazy.some((x) => facts(x).writes.size > 0))
      decline(node, 'a selection at each position that writes a name');
    // The length of the mask, which exists: below 2^32.
    const masked = type(first).shape[0];
    // `x` lowered, which declines when it emits an instruction that is not
    // pure, other than a `build` of a length that `safe()` accepts (a build
    // fails only for a length of 2^32 or more), and a check of two lengths
    // that an element-wise operation reads: made once before the selection,
    // it throws where they differ also where no position selects the arm
    // (`docs/COMPILATION-MODEL.md`, the known limitations).
    // `checked`: the length of the build reads such a check.
    const eager = (
      x: Expression,
      safe: (n: Length, v: V, checked: boolean) => boolean
    ): V => {
      const start = b.impure.length;
      const v = value(x)!;
      const ok = (n: Length) => {
        const base = uncheckedLength(n);
        return safe(base, v, base !== n);
      };
      for (const i of b.impure.slice(start))
        if (
          !(i.k === 'op' && i.op === 'rows.agree') &&
          (i.k !== 'region' ||
            i.op !== 'build' ||
            masked === undefined ||
            !ok(type(i.outs[0]).shape[0]))
        )
          decline(
            node,
            'a selection at each position whose arms or later conditions are not pure'
          );
      return v;
    };
    // The interpreter evaluates every list condition up to the first scalar
    // condition that holds, and gives `incompatible-dimensions` for one of
    // another length than the mask: a build of the length of the mask, or
    // of a condition with no scalar condition before it, cannot fail where
    // the selection has a value.
    let scalar = false;
    const conds = [first];
    for (const [c] of clauses.slice(1)) {
      const v = eager(c, (n, v) =>
        [masked!, ...(scalar ? [] : type(v).shape.slice(0, 1))].some((m) =>
          same([n], [m])
        )
      );
      if (type(v).shape.length === 0) scalar = true;
      conds.push(v);
    }
    // The interpreter evaluates an arm only where a position selects it,
    // and reads it at the positions of the mask. A `Range` is the source of
    // its elements, built nowhere: its element at the position is computed
    // there (`ranges`). Another arm accepts a build of the length of the
    // mask only.
    const ranges = new Map<V, Source>();
    const arm = (a: Expression): V => {
      // A `Range` of number literals is a literal list of a stated length.
      if (!isFunction(a, 'Range') || !isLibrary(a) || a.ops.every(isNumber))
        return eager(a, (n, _v, checked) => checked || same([n], [masked!]));
      const start = b.impure.length;
      const s = lists.source(a);
      // The type of an element, from a read in a region that is not
      // emitted; the list is a value that no instruction reads.
      const element = type(
        b.region([], () => [s.at(b.constant(0, 'integer'))]).yields[0]
      );
      if (b.impure.length > start)
        decline(
          node,
          'a selection at each position whose arms or later conditions are not pure'
        );
      const n = constant(s.length);
      const v = b.newValue({
        lane: element.lane,
        shape: [n ?? { v: s.length }],
      });
      ranges.set(v, s);
      return v;
    };
    const arms = clauses.map(([, a]) => arm(a));
    const rest = otherwise === undefined ? undefined : arm(otherwise);
    // A scalar, a flat list, a point, a list of points, or none of them.
    const kind = (v: V) => {
      const [axis, n] = [tuples.get(v), type(v).shape.length];
      if (axis === undefined) return ['scalar', 'list'][n];
      if (axis === 0 && n === 1) return 'point';
      if (axis === 1 && n === 2) return 'points';
      return undefined;
    };
    const listed = (v: V) => kind(v) === 'list' || kind(v) === 'points';
    if (kind(conds[0]) !== 'list')
      decline(clauses[0][0], 'a scalar condition before a list condition');
    conds.forEach((c, j) => {
      if (
        (kind(c) !== 'scalar' && kind(c) !== 'list') ||
        type(c).lane !== 'boolean'
      )
        decline(
          clauses[j][0],
          'a condition that is not a boolean or a list of booleans'
        );
    });
    // The arms are all numbers or booleans, or all points of numbers, as
    // the interpreter requires.
    const values = rest === undefined ? arms : [...arms, rest];
    const pointed = (v: V) => kind(v) === 'point' || kind(v) === 'points';
    for (const v of values)
      if (
        kind(v) === undefined ||
        pointed(v) !== pointed(values[0]) ||
        !(
          isSubLane(type(v).lane, 'real') ||
          (type(v).lane === 'boolean' && !pointed(v))
        )
      )
        decline(
          node,
          'a selection at each position of values that are not all numbers or booleans, or all points of numbers'
        );
    if (rest === undefined && values.some((v) => type(v).lane === 'boolean'))
      decline(
        node,
        'a selection at each position of booleans with no default (the interpreter gives Missing)'
      );
    const stated = new Set(
      [...conds, ...values].flatMap((v) => {
        if (!listed(v)) return [];
        const n = type(v).shape[0];
        const k = typeof n === 'number' ? n : constant(n.v);
        return k === undefined ? [] : [k];
      })
    );
    // An `If` with no else of a list arm is a restriction: it zips the mask
    // with the arm, to the shorter of the two lengths, as the interpreter's
    // (`evaluateRestriction()`).
    const restriction =
      node.operator === 'If' && rest === undefined && listed(arms[0]);
    if (stated.size > 1 && !restriction)
      decline(node, 'lists of two lengths in a selection at each position');
    // Where no condition holds: NaN, or a point of NaN coordinates.
    const absent = (): V => {
      if (!pointed(values[0])) return b.constant(NaN, 'real');
      const t = type(values[0]).shape;
      const n = t[kind(values[0]) === 'point' ? 0 : 1];
      if (typeof n !== 'number')
        decline(node, 'a point whose length is not one number');
      const nan = Array.from({ length: n }, () => b.constant(NaN, 'real'));
      const p = b.list(nan, { lane: 'real', shape: [n] });
      tuples.set(p, 0);
      return p;
    };
    const cell = (v: V, k: V) =>
      (ranges.get(v) ?? (listed(v) ? lists.listSource(v) : undefined))?.at(k) ??
      v;
    const pick = (j: number, k: V): V => {
      if (j === clauses.length)
        return rest === undefined ? absent() : cell(rest, k);
      return branch(
        node,
        cell(conds[j], k),
        () => cell(arms[j], k),
        () => pick(j + 1, k),
        true
      )!;
    };
    const masks = lists.listSource(conds[0]);
    // A list arm or a later list condition whose length is not proved equal
    // to the mask's: on JavaScript the two lengths are compared once, before
    // the selection (`agree()` of `lower-lists.ts`), and the length of the
    // selection reads that check. The interpreter's value is
    // `incompatible-dimensions` for a later list condition that it
    // evaluates, and for an arm of another length where a position selects
    // it; the check throws also where none does (`docs/COMPILATION-MODEL.md`,
    // the known limitations). Not for a restriction, which zips them.
    let length = masks.length;
    if (!restriction && can.dynamicLists)
      for (const v of [...conds.slice(1), ...values]) {
        const n = type(v).shape[0];
        if (!listed(v) || same([uncheckedLength(n)], [masked!])) continue;
        const w = typeof n === 'number' ? b.constant(n, 'integer') : n.v;
        const [k, m] = [lists.knownLength(length), lists.knownLength(w)];
        if (k !== undefined && m !== undefined && k !== m)
          decline(node, 'lists of two lengths in a selection at each position');
        length = lists.agreedLength(node, length, w) ?? length;
      }
    return lists.over(
      node as Fn,
      restriction
        ? {
            ...masks,
            length: lists.shortest(node as Fn, [
              masks,
              lists.listSource(arms[0]),
            ]),
          }
        : { ...masks, length },
      '',
      (_x, k) => pick(0, k),
      false,
      node
    );
  };

  /** `If` and `Which`: a chain of conditionals whose last arm is
   *  `otherwise` (absent: NaN, the value of a selection that takes no
   *  arm; for an `If` or a `Which` of one clause whose arm is a tuple of
   *  numbers, the tuple of NaN, and whose arm is a list of numbers or of
   *  points, a list of NaN of its length: the interpreter gives
   *  `Missing`). `start` is the first value of the
   *  arm before `otherwise`. */
  /** The value of the condition `test` when it is made of tests decided
   *  by IR types (`typeTests`) with `And`, `Or` and `Not`, and is known
   *  from them alone; otherwise `undefined`. */
  const typeDecided = (test: Expression): boolean | undefined => {
    const known = typeTests.get(test);
    if (known !== undefined) return known;
    if (!isFunction(test) || !isLibrary(test)) return undefined;
    if (test.operator === 'Not' && test.nops === 1) {
      const x = typeDecided(test.ops[0]);
      return x === undefined ? undefined : !x;
    }
    if (test.operator !== 'And' && test.operator !== 'Or') return undefined;
    const all = test.ops.map(typeDecided);
    const stop = test.operator === 'Or';
    if (all.includes(stop)) return stop;
    return all.every((x) => x === !stop) ? !stop : undefined;
  };

  /** What the condition `test` says of the names that hold a sum
   *  (`sumTests`), where it holds (`then`) and where it does not (`else`):
   *  for each name, its value and the kinds of the arms that it can be.
   *  A test `x is T`, its `Not`, an `And` of such conditions where it
   *  holds, and an `Or` of them where it does not. The lowering reads no
   *  other condition and follows no other path of control flow: a test
   *  stored in a local says nothing. */
  type Narrowing = { name: string; v: V; kinds: readonly SumKind[] };
  const narrowing = (
    test: Expression
  ): { then: Narrowing[]; else: Narrowing[] } => {
    const direct = sumTests.get(test);
    if (direct !== undefined) {
      // The other arm stays folded, retaining the leaf refinement.
      if (type(direct.v).lane === 'held') return { then: [direct], else: [] };
      const all = type(direct.v).arms!.map((a) => sumArm(a)!);
      return {
        then: [direct],
        else: [
          { ...direct, kinds: all.filter((k) => !direct.kinds.includes(k)) },
        ],
      };
    }
    if (!isFunction(test) || !isLibrary(test)) return { then: [], else: [] };
    if (test.operator === 'Not' && test.nops === 1) {
      const n = narrowing(test.ops[0]);
      return { then: n.else, else: n.then };
    }
    if (test.operator === 'And')
      return { then: test.ops.flatMap((x) => narrowing(x).then), else: [] };
    if (test.operator === 'Or')
      return { then: [], else: test.ops.flatMap((x) => narrowing(x).else) };
    return { then: [], else: [] };
  };
  /** `f` run with each name of `ns` bound to its value as the arms of its
   *  kinds (`sum.take.<lane>` for one arm, `sum.rest` for several, which
   *  emit no code). A name that the arm writes declines: the binding after
   *  the arm would be of the type of one arm. */
  const narrowed = <T>(node: Expression, ns: Narrowing[], f: () => T): T => {
    const taken: [Binding, V, V][] = [];
    for (const n of ns) {
      const x = lookup(n.name)?.binding;
      if (x === undefined || x.v !== n.v || n.kinds.length === 0) continue;
      if (type(n.v).lane === 'held') {
        // Read the dynamic length inside the guard. The view itself
        // shares the original array and the alias of its children.
        const length = b.op('tree.length', [n.v], scalarType('integer'));
        const view = withShape(type(n.v), [{ v: length }]);
        const v = b.op('sum.take.list', [n.v], view);
        taken.push([x, n.v, v]);
        x.v = v;
        continue;
      }
      const arms = type(n.v).arms!.filter((a) => n.kinds.includes(sumArm(a)!));
      let v: V;
      if (arms.length !== 1)
        v = b.op('sum.rest', [n.v], { lane: 'sum', shape: [], arms });
      else {
        const arm = arms[0];
        const op = isRecord(arm)
          ? 'record'
          : sumArm(arm) === 'list'
            ? 'list'
            : arm.lane;
        // Read the selected array's own length only inside this branch.
        const view =
          arm.shape[0] === 'carried'
            ? withShape(scalarType(arm.lane), [
                { v: b.op('sum.length', [n.v], scalarType('integer')) },
              ])
            : fieldValueType(arm);
        v = b.op(`sum.take.${op}`, [n.v], view);
      }
      taken.push([x, n.v, v]);
      x.v = v;
    }
    // The bindings are restored also when the arm declines: a caller can
    // catch the decline and lower another form (`trial()`).
    let written = false;
    let result: T;
    try {
      result = f();
    } finally {
      for (const [x, before, v] of taken) {
        if (x.v !== v) written = true;
        x.v = before;
      }
    }
    if (written)
      decline(
        node,
        'a write to a name in the arm of a conditional that tests its type'
      );
    return result;
  };

  let failure: Fn | undefined;
  const conditional = (
    node: Expression,
    clauses: [Expression, Expression][],
    otherwise: Expression | undefined,
    want: boolean,
    first?: V,
    start = b.types.length,
    whole = false,
    expected?: Expected
  ): V | undefined => {
    // `whole`: the conditional is admitted whole (`passesWhole()`), and so
    // is each arm (a list of lists of run-time length, CE-1736).
    // The value of an arm is the value of the conditional: a sum where
    // the conditional is admitted (`passed()`).
    const lowered = (x: Expression): V | undefined =>
      whole && want
        ? wholeRows(passed(x), expected)
        : value(passed(x), want, expected);
    const makeSum =
      can.sumValues && want && sumAdmitted[sumAdmitted.length - 1] === true;
    // An arm `List()` of a conditional whose type is a flat list of
    // integers or reals (the other arms give the element type,
    // `If(n < 1, [], Range(1, n))`): the empty list of that lane, which
    // `branch()` joins with the other arms as lists of two lengths.
    const arm = (x: Expression, selected = false): V | undefined => {
      if (want && can.fullRuntime && !can.complex && node.operator === 'If') {
        const err =
          isFunction(x, 'Block') && x.nops === 1 && isLibrary(x) ? x.op1 : x;
        if (
          isFunction(err, 'RuntimeError') &&
          isLibrary(err) &&
          err.isValid &&
          err.type.type === 'never' &&
          err.nops === 1 &&
          isString(err.op1)
        ) {
          // The failing arm never returns. Use the integer lane for
          // the join and check that no operation reads it below.
          failure = err;
          return apply(err, ofOp('terminal.error'), [
            b.constant(err.op1.string, 'string'),
          ]);
        }
      }
      // A concrete outer list type takes precedence over the default
      // integer lane inferred for a conditional of empty arms.
      if (selected || expected !== undefined) return lowered(x);
      const lane = want ? emptyListLane(x, node.type.type) : undefined;
      return lane === undefined ? lowered(x) : emptyList(x as Fn, lane);
    };
    if (clauses.length === 0) {
      if (otherwise !== undefined) return arm(otherwise);
      if (!want) return undefined;
      const t = first === undefined ? undefined : type(first);
      // An `If` whose arm is a flat list of numbers or a list of points:
      // the list of NaN, or of points of NaN, of the length of the arm (a
      // Desmos restriction of a list of curves). A length made in the arm
      // is not visible in the other arm, and declines.
      const axis = first === undefined ? undefined : tuples.get(first);
      // A `Which` of one clause is an `If` with no else (the LaTeX of a
      // Desmos restriction, `{0 < c: L}`), and has its missing value.
      const restriction =
        node.operator === 'If' ||
        (node.operator === 'Which' && (node as Fn).nops === 2);
      // The NaN fallback of a partial Which stands for Missing. It
      // cannot establish a numeric alternative beside a record, or beside
      // a tuple of several clauses (one clause gives a tuple of NaN).
      if (
        makeSum &&
        node.operator === 'Which' &&
        t !== undefined &&
        ((axis === 0 && !restriction) || isRecord(t))
      )
        decline(node, ARMS_OF_TWO_TYPES);
      if (
        restriction &&
        t !== undefined &&
        isSubLane(t.lane, 'real') &&
        ((t.shape.length === 1 && axis === undefined) ||
          (t.shape.length === 2 &&
            axis === 1 &&
            typeof t.shape[1] === 'number'))
      ) {
        // The selected arm checks broadcast lengths. The missing arm
        // needs only the underlying length and must not run those checks.
        const [size, m] = t.shape;
        const local = (n: Length) =>
          typeof n !== 'number' && n.v >= start && !inputLengths.has(n.v);
        let n = local(size) ? uncheckedLength(size) : size;
        if (local(n) && typeof size !== 'number') {
          const input = lists.agreedInput(size.v);
          if (input !== undefined) n = { v: input };
        }
        // The interpreter's value is `Missing`, which a discharge, `Length`
        // or `Rest` reads as absent; a list is never absent in compiled
        // code (`absent()`), so the list of NaN is the value only where no
        // such operator can read it (`nanForAbsent()`).
        if (!nanForAbsent(node)) declineNanList(node);
        // A node of a body is accepted for the calls of the body
        // (`bodies`), which a later held value does not change: a name that
        // a reached body reads is never a holder (`heldAsAbsent()`).
        if (bodies.size === 0) nanAccepted.add(node);
        if (local(n))
          decline(
            node,
            `${node.operator === 'Which' ? 'a `Which` of one clause and no `True` clause' : 'an `If` with no else'} whose list arm has a length made in the arm`
          );
        const nan = () => {
          if (m === undefined) return b.constant(NaN, 'real');
          const xs = Array.from({ length: m as number }, () =>
            b.constant(NaN, 'real')
          );
          const p = b.list(xs, { lane: 'real', shape: [m] });
          tuples.set(p, 0);
          return p;
        };
        const length = typeof n === 'number' ? b.constant(n, 'integer') : n.v;
        return lists.over(
          node as Fn,
          { length, at: (k) => k },
          '',
          nan,
          false,
          node
        );
      }
      // The bigint mode: the absent value of an integer is the pole NaN
      // (`absent.int`), which the interpreter's NaN (`If`) or `Missing`
      // (`Which`) is not a finite value of.
      if (
        can.numbers === 'bigint' &&
        t?.lane === 'integer' &&
        t.shape.length === 0
      )
        return apply(node as Fn, ofOp('absent.int'), []);
      if (
        !restriction ||
        t?.shape.length !== 1 ||
        tuples.get(first!) !== 0 ||
        t.lane === 'complex'
      )
        return b.constant(NaN, 'real');
      // The interpreter's value of an `If` is the tuple of NaN; of a
      // `Which`, `Missing`, which `Length` reads as absent (as for a list).
      if (node.operator === 'Which') {
        if (!nanForAbsent(node)) declineNanList(node);
        if (bodies.size === 0) nanAccepted.add(node);
      }
      const nan = Array.from({ length: t.shape[0] as number }, () =>
        b.constant(NaN, 'real')
      );
      return keep(first!, b.list(nan, { lane: 'real', shape: t.shape }));
    }
    const [[test, then], ...rest] = clauses;
    // The entries of an earlier lowering of the same nodes (a function
    // lowered for other types) do not count (`typeDecided()`).
    const forget = (x: Expression): void => {
      typeTests.delete(x);
      sumTests.delete(x);
      if (isFunction(x) && ['And', 'Or', 'Not'].includes(x.operator))
        x.ops.forEach(forget);
    };
    forget(test);
    const cond = scalar(test);
    if (type(cond).lane !== 'boolean')
      decline(test, 'a condition that is not a boolean');
    // A decided condition (a constant: a closed condition is folded, and
    // the interval mode decides one too) takes its arm, and the other is
    // not lowered: the interpreter does not evaluate it, so an arm that
    // would decline (`Less(x, Sqrt(-0.44))`) does not decline the program.
    // A false one with no arm after it is lowered: the shape of the missing
    // value is the shape of its arm.
    // Outside the interval mode, the arms are still compared
    // (`docs/COMPILATION-MODEL.md`, "The arms of a conditional are compared
    // on every target"): an arm is left out only when there is an
    // `otherwise` and the static types of all the arms are one scalar kind
    // (integer, real or boolean), so that the comparison of `branch()`
    // could not decline and its join could not widen the lane of the
    // result (an integer to a real on GLSL, a real to a complex, a number
    // to the NaN of no arm taken). Otherwise both arms are lowered, and the
    // `fold` pass removes the one not taken.
    const arms = [then, ...rest.map(([, a]) => a)];
    if (otherwise !== undefined) arms.push(otherwise);
    const kind = (a: Expression) =>
      isSubtype(a.type.type, 'integer')
        ? 'integer'
        : isSubtype(a.type.type, 'real')
          ? 'real'
          : isSubtype(a.type.type, 'boolean')
            ? 'boolean'
            : undefined;
    const scalarArms =
      otherwise !== undefined &&
      kind(then) !== undefined &&
      arms.every((a) => kind(a) === kind(then));
    // A condition decided by the IR types of its operands in the function
    // lowered for them (`typeTests`, CE-1652, step 4b): the arm taken only,
    // as for a scalar arm. Such a test declines on every target before.
    const typed = typeDecided(test);
    const decided =
      typed ??
      (can.numbers === 'interval' || (options.fold !== false && scalarArms)
        ? b.constants.get(cond)
        : undefined);
    if (decided === true) return arm(then, true);
    if (
      decided === false &&
      (rest.length > 0 || otherwise !== undefined || first !== undefined)
    )
      return conditional(
        node,
        rest,
        otherwise,
        want,
        first,
        start,
        whole,
        expected
      );
    // A test decided false by IR types, with no arm after it and no value
    // read (a statement `if` of no `else`, in a loop over the keys of a
    // dictionary literal): nothing is evaluated, as in the interpreter.
    if (typed === false && !want && first === undefined) return undefined;
    const at = b.types.length;
    // A test of the type of a name that holds a sum (`sumTests`): in the
    // arm that the test selects, the name is its value as the arms for
    // which the test holds; in the other arm, as the other arms.
    const narrows = narrowing(test);
    return branch(
      node,
      cond,
      () => narrowed(node, narrows.then, () => (first = arm(then))),
      () =>
        narrowed(node, narrows.else, () =>
          conditional(node, rest, otherwise, want, first, at, whole, expected)
        ),
      want,
      makeSum
    );
  };

  /** Whether `v` is absent, the test of the discharges (`IsMissing`,
   *  `Coalesce`, `AssertPresent`), chosen from its static type as the
   *  producers spell an absent value (`docs/COMPILATION-MODEL.md`): NaN for
   *  a number (a complex number with a NaN part), a point whose
   *  coordinates are all NaN, `undefined` for a boolean or a string on
   *  JavaScript (only JavaScript has strings). No compiled value of
   *  another kind is absent (a list, the rows, a tuple of another lane, a
   *  boolean on GLSL or in the interval mode: each producer of one
   *  declines), so its test is `false`. A colour has no absent value to
   *  test either, but its producer that can give one (an `At` out of
   *  range) refuses only after the passes: `Coalesce` and `AssertPresent`
   *  keep the colour as their value, so the producer still refuses, while
   *  `IsMissing` would let `dce` remove it first, and declines.
   *  A NaN on the real lane is also a complex value of the interpreter
   *  (`Sqrt(x)` at `x = -4`), which is not absent: the test of an
   *  `operand` whose engine type admits a value that is not real declines,
   *  where its value is on the real lane. An input is not tested: a value
   *  that is not real there is outside its type in `strict` (a `number`
   *  input must be real). */
  const absent = (node: Expression, operand: Expression, v: V): V => {
    const t = type(v);
    const scalarSum = t.lane === 'sum' && t.shape.length === 0;
    if (t.lane === 'nothing') decline(node, `\`${node.operator}\` of Nothing`);
    // These reads always use undefined for a miss, even in programs
    // that also index an unrelated list of records.
    const producer = b.defs.get(v)?.op;
    if (
      producer === 'dict.record' ||
      producer === 'records.element' ||
      producer === 'records.at'
    )
      return b.op('record.absent', [v], scalarType('boolean'));
    if (isRecord(t) || (scalarSum && t.arms!.some(isRecord))) {
      checkRecord(node, t.mayMiss ? t.nominal : undefined, false);
    }
    // Out of range, the read of a tuple cell of a nominal type is the
    // interpreter's tuple of four NaN, which is absent; the record of four
    // NaN that the code reads is not.
    // A record of such a type that a user function returns, or that an arm
    // of an `If` gives, can be that read too: every record of a type that is
    // a tuple cell declines.
    if (
      arrays.recordCell(v) ||
      (t.lane === 'record' &&
        (arrays.tupleCellType(operand.type.type) ||
          arrays.tupleCellNominal(node.engine, t.nominal)))
    )
      decline(
        node,
        `\`${node.operator}\` of a value of a nominal type that is a tuple cell (\`array<${t.nominal === undefined ? operand.type.toString() : keyName(t.nominal)}>\`): the read of such a cell out of range is a tuple of NaN, which compiled code does not test`
      );
    const nan = (x: V) => apply(node, ofOp('isnan'), [x]);
    // The NaN of `MaxBy` and `MinBy` stands for a form that the interpreter
    // leaves unevaluated, which is not absent.
    if (
      (isFunction(operand, 'MaxBy') || isFunction(operand, 'MinBy')) &&
      isLibrary(operand)
    )
      decline(
        node,
        `\`${node.operator}\` of \`${operand.operator}\` (the interpreter leaves it unevaluated where it has no value)`
      );
    if (
      (scalarSum && t.arms!.some((a) => sumArm(a) === 'number')) ||
      (isSubLane(t.lane, 'real') &&
        !(
          isSymbol(operand) &&
          frames[0].names.get(operand.symbol) ===
            lookup(operand.symbol)?.binding
        ))
    ) {
      const ot = operand.type.type;
      const kinds =
        typeof ot === 'object' && ot.kind === 'tuple'
          ? ot.elements.map((x) => x.type)
          : [ot];
      // An integer lookup returns an integer or the absence marker,
      // even if At has the static type number.
      const source = b.defs.get(v)?.op;
      if (
        source === 'dict.integer' ||
        source === 'lookup.integer' ||
        source === 'integers.at'
      )
        return nan(v);
      if (kinds.some((k) => typesOverlap(k, 'imaginary')))
        decline(
          node,
          `\`${node.operator}\` of a value of type \`${operand.type.toString()}\` on the real lane`
        );
    }
    // Only a nonempty positional tuple of all NaNs is a missing point.
    // A list containing those same numbers is present.
    if (
      isRecord(t) &&
      !t.names &&
      t.head !== 'List' &&
      t.fields?.some((f) => f.lane === 'sum') &&
      t.fields.every(
        (f) =>
          !f.shape.length &&
          (isSubLane(f.lane, 'real') ||
            f.arms?.some((a) => sumArm(a) === 'number'))
      )
    )
      decline(
        node,
        'an absence test of a tuple whose alternatives can all be NaN'
      );
    const points = scalarSum ? t.arms! : [t];
    const numericPoints = points.filter(
      (a) =>
        a.head === 'Tuple' &&
        isRecord(a) &&
        a.fields?.length &&
        a.fields.every((f) => !f.shape.length && isSubLane(f.lane, 'real'))
    );
    if (numericPoints.length) {
      const missing = (r: V) =>
        type(r)
          .fields!.map((_, i) => nan(records.field(node, r, i)))
          .reduce((x, y) => apply(node, 'And', [x, y]));
      if (!scalarSum) return missing(v);
      const widths = points.filter((a) => sumArm(a)?.startsWith('tuple:'));
      const check = (k: number): V => {
        const point = numericPoints[k];
        if (!point) return b.op('sum.absent', [v], scalarType('boolean'));
        return branch(
          node,
          tupleArmTest(
            b,
            v,
            widths.length > 1 ? point.fields!.length : undefined
          ),
          () => missing(b.op('sum.take.record', [v], fieldValueType(point))),
          () => check(k + 1),
          true
        )!;
      };
      return check(0);
    }
    // Optional tuples and dictionary lookups use undefined for a miss.
    // Test the value even after passage through a local or a call.
    if (
      can.records &&
      isRecord(t) &&
      t.nominal &&
      t.fields?.some((f) => f.lane === 'string')
    )
      return b.op('record.absent', [v], scalarType('boolean'));
    if (t.object && t.mayMiss)
      return b.op('obj.absent', [v], scalarType('boolean'));
    if (t.variant && !t.shape.length)
      return b.op('variant.absent', [v], scalarType('boolean'));
    if (scalarSum || (t.lane === 'held' && t.shape.length === 0))
      return b.op('sum.absent', [v], scalarType('boolean'));
    if (t.shape.length === 0 && isSubLane(t.lane, 'real')) return nan(v);
    if (t.shape.length === 0 && t.lane === 'complex')
      return apply(node, 'Or', [
        nan(apply(node, ofOp('cre'), [v])),
        nan(apply(node, ofOp('cim'), [v])),
      ]);
    if (tuples.get(v) === 0 && t.shape.length === 1) {
      const n = t.shape[0];
      if (t.lane === 'complex' || typeof n !== 'number')
        decline(node, `\`${node.operator}\` of a point of complex numbers`);
      if (isSubLane(t.lane, 'real'))
        return Array.from({ length: n }, (_, k) =>
          nan(apply(node, 'At', [v, b.constant(k + 1, 'integer')]))
        ).reduce((x, y) => apply(node, 'And', [x, y]));
    }
    if (
      t.shape.length === 0 &&
      (t.lane === 'string' || (t.lane === 'boolean' && can.records))
    )
      return apply(node, ofOp('isundef'), [v]);
    // A row at an index known at run time: absent where its `Length` is.
    const length = rowLength(v);
    if (length !== undefined) return nan(length);
    if (
      t.shape.length === 0 &&
      t.lane === 'color' &&
      node.operator === 'IsMissing'
    )
      decline(node, `\`${node.operator}\` of a colour`);
    return b.constant(false, 'boolean');
  };

  /** Literal branches receive the whole topic, even when a single stage
   *  would map or filter. Lower it once and let the usual loop passes
   *  combine independent reductions. Stored functions and shadowed
   *  names need the interpreter's dispatch. */
  const pipeBranches = (e: Fn): V => {
    const stage = e.op2;
    const branches = isDictionary(stage)
      ? stage.values
      : isFunction(stage, 'Tuple') && isLibrary(stage)
        ? stage.ops
        : [];
    if (!branches.length)
      decline(e, 'Expected a nonempty tuple or dictionary of pipe branches');
    const scope = scopes.at(-1);
    const calls = () => {
      const topic = e.op1.canonical;
      return branches.map((f) => {
        if (
          !isSymbol(f) ||
          !['Sum', 'Min', 'Max', 'Mean', 'Length', 'First', 'Last'].includes(
            f.symbol
          ) ||
          lookup(f.symbol) ||
          options.vars?.includes(f.symbol) ||
          isShadowedSymbol(f as never) ||
          shadowsLibraryName(ce as never, f.symbol)
        )
          decline(
            f,
            'Expected a built-in list reduction or accessor as a pipe branch'
          );
        const call = ce._fn(f.symbol, [topic]) as Fn;
        if (!isLibrary(call) || !call.isValid || call.type.type === 'error')
          decline(f, 'The pipe branch cannot be called with this list');
        return call;
      });
    };
    const reductions = scope ? ce._inScope(scope, calls) : calls();
    // First and Last of an empty list give Missing. A tuple containing
    // Missing is present, but the point of all NaNs is absent. Length
    // supplies a coordinate that is always present, even for an empty list.
    if (
      !isDictionary(stage) &&
      reductions.some((x) => x.operator === 'First' || x.operator === 'Last') &&
      !reductions.some((x) => x.operator === 'Length')
    )
      decline(
        e,
        'A tuple of pipe branches with `First` or `Last` needs `Length`'
      );
    const before = b.changes();
    const input = value(reductions[0].op1)!;
    const t = type(input);
    if (
      b.changes() !== before ||
      t.shape.length !== 1 ||
      tuples.has(input) ||
      !isSubLane(t.lane, 'real')
    )
      decline(e, 'Pipe branches require a pure flat list of real numbers');
    const s = lists.listSource(input);
    const parts = reductions.map((call) => {
      const h = call.operator;
      if (h === 'Length') return s.length;
      if (h === 'First' || h === 'Last')
        return at(call, input, b.constant(h === 'First' ? 1 : -1, 'integer'));
      if (h === 'Mean') return lists.mean(call, [s]);
      const row = rowOfHead(rows, REDUCTIONS.get(h)!.row, 1)!;
      return lists.reduceItems(call, row, [s]);
    });
    if (isDictionary(stage)) return records.dictionaryOf(e, stage.keys, parts);
    const result = tuple(e, parts);
    knownElements.set(result, parts);
    return result;
  };

  /** The call that `Pipe(x, f)` evaluates, or `undefined` for a stage that
   *  is not a canonical function literal of one parameter, a name or a call
   *  that takes the topic as an implicit argument. */
  const pipeCall = (e: Fn): Expression | undefined => {
    if (e.nops !== 2) return undefined;
    // The operator holds its operands as written: the piped value and the
    // stage are read in the innermost local scope of the walk, where the
    // interpreter reads them (a name can be a local of the program).
    const scope = scopes.at(-1);
    const inScope = <T>(read: () => T): T =>
      scope === undefined ? read() : ce._inScope(scope, read);
    const stage = e.ops[1];
    const topic = inScope(() => e.ops[0].canonical);
    if (isFunction(stage, 'Function') || isSymbol(stage)) {
      if (isFunction(stage) && !(stage.isCanonical && stage.nops === 2))
        return undefined;
      const { call } = inScope(() =>
        pipeFunctionCall(ce as never, topic, stage.canonical)
      );
      if (call === undefined)
        decline(
          e,
          '`Pipe` of a function whose use (a call with the piped value, a `Map` or a `Filter`) the static types do not decide'
        );
      return call;
    }
    // A text transformation with a leading slot and literal options
    // consumes the topic once, before any other operand. No option can
    // introduce another slot or capture a binding from the topic.
    if (
      can.fullRuntime &&
      isFunction(stage) &&
      !stage.isCanonical &&
      stage.nops > 1 &&
      isSymbol(stage.op1, '_') &&
      stage.ops.slice(1).every((x) => isString(x) || isNumber(x)) &&
      rowOfHead(rows, stage.operator, stage.nops)?.signatures.some(
        ([args, result]) => args[0] === 'string' && result === 'string'
      )
    ) {
      const call = inScope(() =>
        ce.function(stage.operator, [topic, ...stage.ops.slice(1)])
      );
      if (isFunction(call, stage.operator) && cx.isLibrary(call)) return call;
    }
    // An explicit Map topic follows a function literal, so completing
    // the call neither moves an evaluation nor duplicates the topic.
    if (
      can.fullRuntime &&
      isFunction(stage, 'Map') &&
      !stage.isCanonical &&
      stage.nops === 2 &&
      isFunction(stage.ops[0], 'Function') &&
      stage.ops[0].nops === 2 &&
      !stage.ops[0].has('_') &&
      isSymbol(stage.ops[1], '_')
    ) {
      const call = inScope(() => ce.function('Map', [stage.ops[0], topic]));
      if (isFunction(call, 'Map') && cx.isLibrary(call)) return call;
    }
    const completed = inScope(() => pipeStageAsCall(ce as never, topic, stage));
    return completed?.topicAt !== undefined ? completed.call : undefined;
  };

  const presentSum = ({ mayMiss: _mayMiss, ...t }: IRType): IRType => t;

  /** `Coalesce(a, b, …)`: the first operand that is not absent, or the
   *  last; each operand after the first is lowered in an arm, only when
   *  the operands before it are absent. Arms of two shapes decline.
   *  `whole`: each operand is admitted whole (`passesWhole()`). */
  const coalesce = (e: Fn, i: number, whole: boolean): V => {
    const op = moved(e.ops[i]);
    const v = whole ? wholeRows(op) : value(op)!;
    if (i === e.nops - 1) return v;
    const t = type(v);
    return branch(
      e,
      absent(e, e.ops[i], v),
      () => coalesce(e, i + 1, whole),
      () =>
        (t.variant || t.lane === 'sum') && t.shape.length === 0 && t.mayMiss
          ? b.op('sum.rest', [v], presentSum(t))
          : v,
      true
    )!;
  };

  /** `AssertPresent(v)`: `v`, or on JavaScript and in the interval mode a
   *  throw where `v` is absent (the interpreter gives the error
   *  `expected-present`); a value that can be absent declines on GLSL. */
  const present = (e: Fn, v: V): V => {
    if (rowLength(v) !== undefined)
      decline(e, '`AssertPresent` of a row at an index known at run time');
    const m = absent(e, e.ops[0], v);
    if (b.constants.get(m) === false) return v;
    if (can.shader) decline(e, '`AssertPresent` of a value that can be absent');
    const t = type(v);
    if (t.object) return b.op('obj.present', [m, v], presentSum(t));
    if (
      (t.variant ||
        t.lane === 'sum' ||
        t.lane === 'held' ||
        b.defs.get(m)?.op === 'record.absent') &&
      t.shape.length === 0
    )
      return b.op('sum.present', [m, v], presentSum(t));
    if (t.shape.length === 0) return apply(e, ofOp('present'), [m, v]);
    // A point: each coordinate.
    return tuple(
      e,
      Array.from({ length: t.shape[0] as number }, (_, k) =>
        apply(e, ofOp('present'), [
          m,
          apply(e, 'At', [v, b.constant(k + 1, 'integer')]),
        ])
      )
    );
  };

  /** The list or the tuple `v` that the `List` or the `Tuple` literal `e`
   *  of the values `elements` made: the interpreter holds it as that
   *  literal when `e` is a node of the program or of the literal value of a
   *  free name (`heldLiteral()`; not a literal that the lowering made of a
   *  value of the engine, such as the elements of a `Range` of constants)
   *  and each element is listed (`Listed`; CE-1652, step 5). */
  const literalListed = (e: Fn, elements: V[], v: V): V => {
    if (can.fullRuntime && type(v).shape.length === 1) lists.literals.set(v, e);
    if (!heldLiteral(e) || cx.listed.get(v) === false) return v;
    // A list of records: the `Listed` of each record, as of the fields of a
    // record.
    if (type(v).lane === 'record')
      cx.listed.set(
        v,
        elements.map((x) => listedOf(cx, x))
      );
    else if (elements.every((x) => listedOf(cx, x) === true))
      cx.listed.set(v, true);
    return v;
  };

  /** The value of `ListFrom(L)` (`e`), where `v` is the value of the list
   *  `L`. The interpreter's value is the `List` of the elements of `L`, of
   *  any length, also where it holds `L` as a lazy collection (a `Flatten`
   *  of a `Map`, a `Range`). So a list of scalars is listed (`Listed`;
   *  CE-2170): a copy of `v`, since the other readers of `L` share `v`,
   *  which is not listed. Only in a lowering that tracks the `Listed` of its
   *  values, the only one that reads it. A list of lists or of tuples is
   *  `v`: the interpreter keeps each element as it is, which can be a lazy
   *  collection. */
  const listFromListed = (e: Fn, v: V): V => {
    const t = type(v);
    if (
      !cx.trackListed ||
      fullyListed(listedOf(cx, v)) ||
      t.shape.length !== 1 ||
      tuples.has(v) ||
      !['real', 'integer', 'boolean', 'string'].includes(t.lane)
    )
      return v;
    const s = lists.listSource(v);
    const copy = lists.built(e, s.length, s.at);
    cx.listed.set(copy, true);
    return copy;
  };

  /** The `List` `e` of at least `PACKED_LIST` real number literals, as one
   *  `numbers` instruction: the list that `list()` makes of the constants
   *  that `number()` gives for them (an integer lane when each is a safe
   *  integer), with no constant per element (CE-1946: the cost of lowering
   *  a large literal list, and of every pass over its constants). Not in
   *  the bigint and interval modes, where a number is lowered another
   *  way. */
  const numbersLiteral = (e: Fn): V | undefined => {
    if (can.numbers !== 'double' || !isNumbersList(e)) return undefined;
    const values = numbersOf(e);
    const safe = values.every(Number.isSafeInteger);
    const v = b.numbers(values, safe ? 'integer' : 'real');
    if (!safe && e.ops.every(isExactInteger)) realLane.exactIntegers.add(v);
    packedLists.set(v, values);
    return v;
  };

  /** The elements `elements` of a list: colours of two spaces are each in
   *  OKLCh, a colour that can be of several spaces (`IRType.mixed`,
   *  `lower-colors.ts`). Colours of one space of which some are `mixed`
   *  (a colour input and an `Rgb`) stay in that space: `joinType()` marks
   *  the list `mixed` (CE-2078). */
  const oneSpace = (e: Fn, elements: V[]): V[] =>
    elements.every(
      (v) => type(v).lane === 'color' && type(v).shape.length === 0
    ) && elements.some((v) => type(v).space !== type(elements[0]).space)
      ? elements.map((v) => colors.mixed(e, v))
      : elements;

  /** The list `e` of the values `elements`; a list of tuples when they are
   *  tuples. */
  const list = (e: Fn, elements: V[]): V => {
    if (elements.length === 0) decline(e, 'an empty list');
    // An array is one value of the engine, which a list of the code does
    // not hold (spec section 10.6).
    if (elements.some((v) => type(v).lane === 'array'))
      decline(e, 'a list or a tuple of arrays');
    if (elements.some((v) => tuples.get(v) !== tuples.get(elements[0])))
      decline(e, 'a list of tuples and lists');
    elements = oneSpace(e, elements);
    // Preserve positional records for mixed literals. Only a scalar sum
    // needs every position to have the same set of possible arms.
    if (elements.some((v) => type(v).lane === 'sum')) {
      if (
        !['List', 'Map', 'ReplaceAt', 'Reduce', 'Join', 'ListJoin'].includes(
          e.operator
        )
      )
        decline(e, 'a sum outside a list construction');
      let item = type(elements[0]);
      for (const v of elements) {
        if (type(v).shape.length !== 0 || tuples.has(v))
          decline(e, 'a collection in a list of sums');
        item =
          sumOf(item, type(v)) ??
          joinType(item, type(v)) ??
          decline(e, 'incompatible elements in a list of sums');
      }
      if (item.lane !== 'sum') decline(e, 'a list with no scalar sum');
      return b.list(elements, withShape(item, [elements.length]));
    }
    let t: IRType | undefined = type(elements[0]);
    for (const v of elements) {
      t = joinType(t, type(v));
      if (t === undefined)
        decline(
          e,
          'elements of two types',
          type(v).shape.length !== type(elements[0]).shape.length
            ? UNSETTLED_SHAPE
            : undefined
        );
    }
    if (lengthValues(t).length > 0)
      decline(e, 'a list of lists of run-time length');
    // A list of records of one record type, on JavaScript (README,
    // "Records"); a list of lists of records declines.
    if (t.lane === 'nothing') decline(e, 'a list of Nothing');
    // withShape() describes present variants. A read at an unproved
    // index may be missing and cannot supply an element of that list.
    if (t.variant && t.mayMiss)
      decline(e, 'a list of possibly missing variants');
    if (t.lane === 'record' && (t.shape.length > 0 || !can.records))
      decline(
        e,
        t.shape.length > 0 ? 'a list of lists of records' : 'a list of records'
      );
    const v = b.list(
      elements.map((v) => widen(v, t!.lane)),
      withShape(t, [elements.length, ...t.shape])
    );
    return keep(elements[0], v, 1);
  };

  /** A `Tuple`: the list of its elements, marked a tuple (a tuple of
   *  tuples declines). */
  const tuple = (e: Fn, elements: V[]): V => {
    if (elements.some((v) => tuples.has(v))) decline(e, 'a tuple of tuples');
    const v = list(e, elements);
    if (
      can.fullRuntime &&
      type(v).lane === 'real' &&
      type(v).shape.length === 1
    ) {
      const integers = elements.map((x) => type(x).lane === 'integer');
      if (integers.some(Boolean)) cx.tupleProofs.set(v, integers);
    }
    tuples.set(v, 0);
    return v;
  };

  /** `PointList`: the tuple of its components when none is a list;
   *  otherwise the list of the tuples of the elements of its list
   *  components at each index (a scalar is in every tuple), as long as the
   *  shortest component: the `Min` of the lengths (on a target without
   *  run-time lengths, GLSL, written out through `lists.over()`, a `Map`). */
  const pointList = (e: Fn): V => {
    const parts = e.ops.map((op) => value(op)!);
    if (parts.some((v) => tuples.has(v) || type(v).shape.length > 1))
      decline(e, 'a component that is a point or a list of lists');
    const n = parts.flatMap((v) => type(v).shape);
    if (n.length === 0) return tuple(e, parts);
    const fixed = n.filter((x): x is number => typeof x === 'number');
    const lengths = [
      ...(fixed.length > 0 ? [b.constant(Math.min(...fixed), 'integer')] : []),
      ...new Set(n.flatMap((x) => (typeof x === 'number' ? [] : [x.v]))),
    ];
    const length = lengths.reduce((m, x) => apply(e, 'Min', [m, x]));
    const at = (k: V) =>
      tuple(
        e,
        parts.map((v) =>
          type(v).shape.length === 0 ? v : lists.listSource(v).at(k)
        )
      );
    // A target with no run-time length (GLSL) writes out a list of points
    // of a constant length as a `Map` over it, the tuple at each index: a
    // reader of the points (`Abs`, `PointX`) then reads each one.
    if (!can.runtimeLengths)
      return lists.over(e, { length, at }, '', (x) => x, false, e);
    return lists.built(e, length, at);
  };

  /** The names of the pattern `p` (a name, `_`, or a `Tuple` of patterns)
   *  of the statement `s`, each with its value and the expression of that
   *  value when there is one, as the interpreter binds them: a `Tuple`
   *  value of the length of a `Tuple` pattern binds its elements; another
   *  value, `x` or the value of the expression `x`, must be a positional
   *  record known to be a tuple of that length or a point of
   *  that length (a list or a scalar is an error in the interpreter) and
   *  binds a name to each of its elements. Every element is evaluated, in
   *  order, before a name is bound. A pattern that names a name twice, or
   *  a length that differs, declines. */
  const destructure = (
    s: Expression,
    p: Expression,
    x: Expression | V
  ): [string, V, Expression | undefined, Expression][] => {
    if (can.numbers === 'interval')
      decline(s, 'a destructuring pattern in the interval mode');
    const names = patternNames(p);
    const twice = names.find((n, k) => names.indexOf(n) !== k);
    if (twice !== undefined) decline(s, `a pattern that names ${twice} twice`);
    const out: [string, V, Expression | undefined, Expression][] = [];
    const bind = (q: Expression, y: Expression | V): void => {
      if (isSymbol(q)) {
        const v = typeof y === 'number' ? y : value(y)!;
        if (q.symbol !== '_')
          out.push([q.symbol, v, typeof y === 'number' ? undefined : y, q]);
        return;
      }
      if (!isFunction(q, 'Tuple'))
        decline(s, 'a pattern that is not a name or a `Tuple`');
      if (typeof y !== 'number' && isFunction(y, 'Tuple')) {
        if (y.nops !== q.nops)
          decline(
            s,
            `a pattern of ${q.nops} names for a tuple of ${y.nops} elements`
          );
        q.ops.forEach((z, k) => bind(z, y.ops[k]));
        return;
      }
      const factors = typeof y === 'number' ? undefined : factorsOf(y);
      if (factors !== undefined) {
        if (factors.length !== q.nops)
          decline(
            s,
            `a pattern of ${q.nops} names for a tuple of ${factors.length} elements`
          );
        q.ops.forEach((z, k) => bind(z, factors[k]));
        return;
      }
      const v = typeof y === 'number' ? y : value(y)!;
      const t = type(v);
      const proof = cx.tupleProofs.get(v);
      if (proof === 'record' && isRecord(t) && t.fields?.length === q.nops) {
        q.ops.forEach((z, k) => bind(z, records.field(s, v, k)));
        return;
      }
      if (tuples.get(v) !== 0 || t.shape.length !== 1 || t.shape[0] !== q.nops)
        decline(
          s,
          `a pattern of ${q.nops} names for a value that is not a point of ${q.nops} elements`
        );
      q.ops.forEach((z, k) => {
        const index = b.constant(k, 'integer');
        const x = b.op('elem', [v, index], scalarType(t.lane));
        bind(
          z,
          proof !== 'record' && proof?.[k]
            ? b.op('tuple.int', [x], scalarType('integer'))
            : x
        );
      });
    };
    bind(p, x);
    return out;
  };

  /** The engine type of the first read of `name` in `xs` that has one, or
   *  `real` when `xs` holds a `Power`, which can lower to a real where the
   *  engine type is `integer` (`i^2` of an `i` on the real lane). */
  const readType = (xs: readonly Expression[], name: string): Type => {
    let t: Type = 'unknown';
    const power = (x: Expression): boolean => {
      if (t === 'unknown' && isSymbol(x, name)) t = x.type.type;
      // An integer power (`integerPower()`) stays on the integer lane.
      return (
        isFunction(x) &&
        ((x.operator === 'Power' && integerPower(x) === undefined) ||
          x.ops.some(power))
      );
    };
    return xs.some(power) ? 'real' : t;
  };

  /** The local function that the statement `s` of `block` makes: an untyped
   *  `let f = x => …` or a `function f(x) { … }`, which nothing else in the
   *  block writes. */
  const localFunction = (
    block: Fn,
    s: Expression
  ): { name: string; definition: object; literal: Fn } | undefined => {
    const scope = block.localScope;
    if (!scope || !isFunction(s) || !isSymbol(s.op1)) return undefined;
    if (s.nops !== 2 && !isPlainDefinition(s)) return undefined;
    const literal =
      s.operator === 'DefineFunction'
        ? s.op2
        : s.operator === 'Declare' &&
            isDictionary(s.op2) &&
            s.op2.keys.length === 1
          ? s.op2.get('value')
          : undefined;
    if (!isFunction(literal, 'Function')) return undefined;
    const name = s.op1.symbol;
    const d = scope.bindings.get(name);
    return d !== undefined &&
      'value' in d &&
      d.value._blockLocal &&
      blockLocalWrittenOnce(name, scope)
      ? { name, definition: d.value, literal }
      : undefined;
  };
  /** Bind the local function that the statement `s` makes (CE-3496): a call
   *  of it, also through a function that receives it, is a call of its
   *  literal with the captures read at that call. */
  const bindHelper = (block: Fn, frame: Frame, s: Expression): boolean => {
    const f = can.fullRuntime ? localFunction(block, s) : undefined;
    if (
      f === undefined ||
      !isLibrary(f.literal) ||
      !f.literal.isValid ||
      f.literal.type.type === 'error'
    )
      return false;
    helperLiterals.set(f.definition, f.literal);
    const k = indexOfValue(f.literal);
    if (hostFunctions)
      notHeld.set(
        k,
        new Decline(
          f.name,
          'a local function given to a function of the host',
          undefined,
          undefined,
          f.literal
        )
      );
    else callOnly.add(k);
    frame.names.set(f.name, {
      v: b.op('nothing', [], { lane: 'nothing', shape: [], engine: k }),
      role: 'constant',
      parameter: f.definition,
      helper: { literal: f.literal, owner: frame },
    });
    return true;
  };

  // An ordering can stay in the lexical binding when every use is a
  // sort and the key functions cannot capture a name at the use site.
  const closedOrder = (x: Expression): boolean => {
    if (isFunction(x, 'Reverse') && x.nops === 1 && isLibrary(x))
      return closedOrder(x.op1);
    return (
      isFunction(x, 'By') &&
      x.nops > 0 &&
      isLibrary(x) &&
      x.ops.every((part) =>
        isFunction(part, 'Function')
          ? part.nops === 2 && closedLiteral(part)
          : closedOrder(part)
      )
    );
  };

  const onlyOrderReads = (x: Expression, name: string): boolean => {
    if (isSymbol(x)) return x.symbol !== name;
    if (isDictionary(x)) return x.values.every((v) => onlyOrderReads(v, name));
    if (!isFunction(x)) return true;
    if (
      (x.operator === 'Sort' || x.operator === 'Ordering') &&
      x.nops === 2 &&
      isLibrary(x)
    ) {
      let order = x.op2;
      while (
        isFunction(order, 'Reverse') &&
        order.nops === 1 &&
        isLibrary(order)
      )
        order = order.op1;
      if (isSymbol(order, name)) return onlyOrderReads(x.op1, name);
    }
    return x.operator !== name && x.ops.every((v) => onlyOrderReads(v, name));
  };

  // A materialized set can use its canonical list inside this block only
  // if every read lists its elements or tests membership. Check the later statements
  // including initializers, captures and assignment targets.
  const onlySetReads = (x: Expression, name: string): boolean => {
    if (isSymbol(x)) return x.symbol !== name;
    if (isDictionary(x)) return x.values.every((v) => onlySetReads(v, name));
    if (!isFunction(x)) return true;
    if (
      isFunction(x, 'ListFrom') &&
      x.nops === 1 &&
      isLibrary(x) &&
      isSymbol(x.op1, name)
    )
      return true;
    if (
      isFunction(x, 'Element') &&
      x.nops === 2 &&
      isLibrary(x) &&
      isSymbol(x.op2, name)
    )
      return onlySetReads(x.op1, name);
    return x.operator !== name && x.ops.every((v) => onlySetReads(v, name));
  };

  // A local function statement used once as the test of the following
  // while loop. Each test runs its body in order. It can write cells of
  // captured arrays. Neither it nor the loop can rebind a capture.
  const directTests = new WeakSet<Expression>();
  const loopTest = (
    block: Fn,
    frame: Frame,
    i: number,
    name: string,
    literal: Fn
  ): boolean => {
    const scope = block.localScope;
    const def = scope?.bindings.get(name);
    const loop = block.ops[i + 1];
    if (
      !isFunction(loop, 'Loop') ||
      loop.nops !== 1 ||
      !isFunction(loop.ops[0], 'Block') ||
      !isLibrary(loop) ||
      !scope ||
      !def ||
      !('value' in def) ||
      !def.value._blockLocal ||
      !blockLocalWrittenOnce(name, scope) ||
      literal.nops !== 1 ||
      !isLibrary(literal) ||
      !literal.isValid ||
      literal.type.type === 'error' ||
      functionLiteralReturnMarker(literal) !== undefined ||
      jumps(literal.ops[0]) !== 0
    )
      return false;
    const test = loop.ops[0].ops[0];
    if (
      !isFunction(test, 'If') ||
      !isLibrary(test) ||
      !isFunction(test.ops[0], 'Not') ||
      !isLibrary(test.ops[0]) ||
      !isFunction(test.ops[1], 'Break')
    )
      return false;
    const call = test.ops[0].ops[0];
    if (
      !isFunction(call, name) ||
      call.nops !== 0 ||
      call.valueDefinition !== def.value
    )
      return false;

    const captures = new Map<string, Binding>();
    const writes = new Set<string>();
    let uses = 0;
    const safe = (x: Expression, inside: boolean): boolean => {
      if (isDictionary(x)) return x.values.every((v) => safe(v, inside));
      if (isSymbol(x)) {
        if (x.symbol === name) return false;
        if (!inside) return true;
        const binding = lookup(x.symbol)?.binding;
        if (!binding) return true;
        const d = scope.bindings.get(x.symbol);
        const t = type(binding.v);
        if (
          !d ||
          !('value' in d) ||
          x.valueDefinition !== d.value ||
          !(
            t.lane === 'array' ||
            (!t.shape.length && isSubLane(t.lane, 'real'))
          )
        )
          return false;
        captures.set(x.symbol, { v: binding.v, role: 'constant' });
        return true;
      }
      if (!isFunction(x)) return true;
      if (x.operator === name) return x === call && ++uses === 1;
      if (inside && (x.operator === 'Function' || !isLibrary(x))) return false;
      if (x.operator === 'Assign' || x.operator === 'AddTo') {
        if (isSymbol(x.ops[0])) writes.add(x.ops[0].symbol);
        else if (!isFunction(x.ops[0], 'At')) return false;
      }
      return x.ops.every((y) => safe(y, inside));
    };
    if (
      !safe(literal.ops[0], true) ||
      !block.ops.every((x, k) => k === i || safe(x, false)) ||
      uses !== 1 ||
      ![...captures.values()].some((x) => type(x.v).lane === 'array') ||
      [...captures.keys()].some((n) => writes.has(n))
    )
      return false;
    directTests.add(block.ops[i]);
    // Earlier array sites may already have scanned the enclosing body.
    callbackSites = undefined;
    localCalls.set(call, { owner: frame, literal, captures });
    return true;
  };

  const block = (
    e: Fn,
    want: boolean,
    entryResult: boolean,
    expected?: Expected
  ): V | undefined => {
    // A block that ends in a declaration or an assignment is `Nothing`
    // (below). Where the code does not read that value (`nothingPlace()`:
    // `do { if t > 1 { k = 4 } }`), the statements, and NaN for it.
    if (
      want &&
      ['Assign', 'Declare', 'DefineFunction'].includes(
        e.ops.at(-1)?.operator ?? ''
      ) &&
      nothingPlace(e)
    ) {
      block(e, false, entryResult);
      return b.constant(NaN, 'real');
    }
    // The value of the block, admitted whole where the block is.
    const wholeValue = passesWhole(e);
    return withFrame(false, (frame) => {
      if (isProgramBlock(e)) noteProgramVariables(e, frame);
      let result: V | undefined;
      /** Bind `n`, declared by the statement `s` of index `i` with the
       *  value `v` (of the expression `x`, when there is one) and the type
       *  `typeName`: a list or a tuple is a constant, a scalar a local of
       *  its lane. */
      const bindLocal = (
        s: Expression,
        i: number,
        n: string,
        v: V,
        x: Expression | undefined,
        typeName: string,
        constant: Expression | undefined,
        declaration = s
      ): void => {
        if (type(v).shape.length > 0) {
          if (typeName !== 'unknown')
            decline(
              s,
              `a list value for a local declared \`${typeName}\``,
              UNSETTLED_SHAPE
            );
          frame.names.set(n, { v, role: 'constant' });
          return void (result = v);
        }
        // A local declared of a scalar type holds no record, sum or folded
        // tree: the interpreter refuses such a value.
        if (
          typeName !== 'unknown' &&
          (type(v).variant ||
            ['record', 'nothing', 'sum', 'held'].includes(type(v).lane))
        )
          decline(
            s,
            `a value of type \`${typeToString(type(v), -1)}\` for a local declared \`${typeName}\``,
            UNSETTLED_SHAPE
          );
        // A record (README, "Records") that no later statement writes is a
        // constant. One that the later statements write with whole values
        // only (`out = Figure(…)`, `rebuiltOnly()`) is a local, of the type
        // that a loop carries (`looseRecord()`; CE-1919); a write of a
        // field, and any other write, declines.
        const scope = e.ops.slice(i + 1);
        if (
          can.records &&
          type(v).lane === 'record' &&
          type(v).shape.length === 0 &&
          scope.some((y) => facts(y).writes.has(n))
        ) {
          if (!rebuiltOnly(scope, n))
            decline(
              s,
              `a record in the local ${n}, which a statement writes other than with a whole value`
            );
          const record = looseRecord(type(v), wide.has(s));
          // A first value with an integer field where the local holds a
          // real (CE-1953): the record of the same fields at the local's
          // type, as a loop takes a value of a subtype of its type only.
          const first = asRecordType(s, v, record);
          frame.names.set(n, {
            v: first,
            lane: 'record',
            role: 'local',
            record,
            recordDeclaration: s,
          });
          return void (result = first);
        }
        if (type(v).lane === 'record' || type(v).lane === 'nothing') {
          if (e.ops.some((y) => facts(y).writes.has(n)))
            decline(s, `a record in the local ${n}, which a statement writes`);
          frame.names.set(n, { v, role: 'constant' });
          return void (result = v);
        }
        // An inferred local can be narrower than its sum. Drop the
        // constructor layout (it describes just this value), keeping the
        // initial tags as the bound on whole replacements.
        const initial = type(v);
        if (
          can.fullRuntime &&
          initial.variant?.tags.length === 1 &&
          !initial.mayMiss &&
          !isSymbol(constant, 'True') &&
          scope.some((y) => facts(y).writes.has(n)) &&
          rebuiltOnly(scope, n)
        ) {
          const sum = withShape(initial, []);
          frame.names.set(n, { v, lane: 'variant', role: 'local', sum });
          return void (result = v);
        }
        // Other sums and folded trees must be read-only.
        if (
          type(v).variant ||
          type(v).lane === 'sum' ||
          type(v).lane === 'held'
        ) {
          if (e.ops.some((y) => facts(y).writes.has(n)))
            decline(
              s,
              `a value of type \`${typeToString(type(v), -1)}\`, known only when the code runs, in the local ${n}, which a statement writes`
            );
          frame.names.set(n, { v, role: 'constant' });
          return void (result = v);
        }
        // On JavaScript try the initializer's integer lane. Every write
        // must preserve it, including both arms of a join and every loop
        // pass. A real write restarts lowering from the declaration, so
        // earlier reads and calls see the wider lane too (CE-3230).
        const inferInteger =
          tryIntegers &&
          can.fullRuntime &&
          typeName === 'unknown' &&
          type(v).lane === 'integer' &&
          !wide.has(declaration);
        const lane: Lane =
          typeName !== 'unknown'
            ? (typeName as Lane)
            : can.numbers === 'bigint' ||
                inferInteger ||
                !isSubLane(type(v).lane, 'real') ||
                ((!can.fullRuntime || !tryIntegers) &&
                  type(v).lane === 'integer' &&
                  isSubtype(readType(e.ops.slice(i), n), 'integer'))
              ? type(v).lane
              : 'real';
        // A colour: a loop that writes the local with a colour of another
        // space lowers the program again with the local in OKLCh, a colour
        // that can be of either space (`IRType.mixed`, `wide`). A loop that
        // writes it with a `mixed` colour of its space (a colour input or a
        // reference, held in sRGB) lowers it again with the local marked
        // `mixed` in its space (`marked`, CE-2292).
        const colorLocal =
          lane === 'color' &&
          type(v).lane === 'color' &&
          type(v).shape.length === 0;
        result = !colorLocal
          ? local(s, v, lane)
          : wide.has(s)
            ? colors.mixed(s, v)
            : marked.has(s)
              ? colors.marked(s, v)
              : local(s, v, lane);
        const unwritten = !e.ops.some((y) => facts(y).writes.has(n));
        // A list of lists of run-time length that the program makes or an
        // input (not one of `Chunk` or `Partition`): its elements are of the
        // real lane where a write of reals widens it (`WidenList`, CE-1736).
        const elements = lane === 'rows' ? rowsElements.get(v) : undefined;
        const owned =
          can.fullRuntime &&
          ownership.enabled &&
          elements !== undefined &&
          !isSymbol(constant, 'True') &&
          ownsRows(scope, n);
        if (owned) {
          ownership.used = true;
          result = copyRows(v, wide.has(s) ? 'real' : elements);
        }
        frame.names.set(n, {
          v: result,
          lane,
          integerDeclaration: inferInteger ? declaration : undefined,
          role: isSymbol(constant, 'True') ? 'constant' : 'local',
          exact: unwritten && x !== undefined ? literalNumber(x) : undefined,
          ...(colorLocal
            ? {
                color: {
                  declaration: s,
                  wide: wide.has(s),
                  marked: marked.has(s),
                },
              }
            : {}),
          ...(elements !== undefined
            ? {
                rows: {
                  owned,
                  lane: wide.has(s) ? 'real' : elements,
                  declaration: s,
                },
              }
            : {}),
        });
      };
      const statement = (s: Expression, i: number) => {
        if (isFunction(s, 'Declare')) {
          // `Declare(t, type, value)`, `Declare(t, type, {value})` or
          // `Declare(t, {value})`; a type `unknown`, or none, is the lane
          // of the value. (A declaration with no value is an error of the
          // canonical form.)
          const [name, ...rest] = s.ops;
          const last = rest[rest.length - 1];
          const attributes = isDictionary(last) ? last : undefined;
          const [declared, init] = attributes ? rest.slice(0, -1) : rest;
          const value = init ?? attributes?.get('value');
          // `constant: True` makes a local that no `Assign` writes.
          const constant = attributes?.get('constant');
          const pattern = isFunction(name, 'Tuple') ? name : undefined;
          if (
            (!isSymbol(name) && pattern === undefined) ||
            value === undefined ||
            attributes?.keys.some((k) => k !== 'value' && k !== 'constant') ===
              true ||
            !(
              constant === undefined ||
              isSymbol(constant, 'True') ||
              isSymbol(constant, 'False')
            )
          )
            decline(s, 'a declaration with no value, or with attributes');
          let typeName = isString(declared)
            ? declared.string
            : isSymbol(declared)
              ? declared.symbol
              : 'unknown';
          if (pattern !== undefined) {
            // `let (a, b) = p`: every element is evaluated, then each name
            // is a local of the lane of its value. The interpreter checks
            // a stated type against every element and binds no name when
            // one does not fit.
            if (typeName !== 'unknown')
              decline(s, 'a destructuring declaration that states a type');
            for (const [n, v, x, declaration] of destructure(
              s,
              pattern,
              value
            )) {
              if (
                type(v).shape.length > 0 &&
                e.ops.slice(i + 1).some((y) => writesList(y, n))
              ) {
                if (
                  !x ||
                  !x.type.matches('list') ||
                  x.type.matches('range') ||
                  isSymbol(constant, 'True') ||
                  !rebuiltOnly(e.ops.slice(i + 1), n)
                )
                  decline(s, `a list or a point ${n} that the block writes`);
                frame.names.set(n, wholeLocal(s, v, undefined, typeName));
                continue;
              }
              bindLocal(s, i, n, v, x, typeName, constant, declaration);
            }
            return void (result = undefined);
          }
          // The pattern branch returned: `name` is a symbol (narrows the type).
          if (!isSymbol(name)) return;
          if (
            can.fullRuntime &&
            !declared &&
            isFunction(value, 'Function') &&
            bindHelper(e, frame, s)
          )
            return void (result = undefined);
          // A local that holds an endless list, which the block writes
          // once: its reads are loops that stop (`endlessRead()`). The
          // writes are those of the statements compiled: a `Program` has no
          // scope of its own, and a copy of the block (`subs()`) shares it.
          if (
            !declared &&
            lists.isEndless(value) &&
            writtenOnce(name.symbol, e.ops)
          ) {
            lists.bindEndless(frame, name.symbol, value);
            return void (result = undefined);
          }
          if (!declared) {
            const rows = arrays.localRows(value);
            if (rows !== undefined) {
              frame.names.set(name.symbol, { v: rows, role: 'constant' });
              return void (result = undefined);
            }
          }
          // A list local that the block writes is written in place
          // (`listLocal()`); its declared type can be a list type.
          const written = e.ops
            .slice(i + 1)
            .some((x) => writesList(x, name.symbol));
          if (
            can.hostProgram &&
            !declared &&
            !written &&
            i + 1 < e.nops &&
            (isFunction(value, 'By') || isFunction(value, 'Reverse')) &&
            closedOrder(value) &&
            e.ops.slice(i + 1).every((x) => onlyOrderReads(x, name.symbol))
          ) {
            const binding: Binding = {
              v: b.op('nothing', [], {
                lane: 'nothing',
                shape: [],
                engine: indexOfValue(value),
              }),
              role: 'constant',
            };
            lists.orderings.set(binding, value);
            frame.names.set(name.symbol, binding);
            return void (result = undefined);
          }
          if (
            can.fullRuntime &&
            !declared &&
            !written &&
            i + 1 < e.nops &&
            isFunction(value, 'SetFrom') &&
            isLibrary(value) &&
            e.ops.slice(i + 1).every((x) => onlySetReads(x, name.symbol))
          ) {
            frame.names.set(name.symbol, {
              v: lists.setFrom(value),
              role: 'constant',
            });
            return void (result = undefined);
          }
          // A local of no stated type that holds a set of integers
          // (`integerSet()`), which the later statements read and write
          // only where `integerSetUses()` admits: a list local written whole
          // (`wholeLocal()`), marked `integerSet`.
          if (
            !declared &&
            isFunction(value) &&
            (value.operator === 'Set' || value.operator === 'Union') &&
            isIntegerSet(value) &&
            e.ops.slice(i + 1).every((x) => integerSetUses(x, name.symbol))
          ) {
            if (written && isSymbol(constant, 'True'))
              decline(s, 'a write to a constant set local');
            const v = integerSet(value);
            const owned = written
              ? wholeLocal(s, v, undefined, typeName)
              : { v, role: 'constant' as const };
            if (type(owned.v).lane !== 'integer')
              decline(s, 'a set local that a write makes a set of reals');
            frame.names.set(name.symbol, { ...owned, integerSet: true });
            return void (result = undefined);
          }
          // A stated type that no branch below lowers as such (`number`,
          // `any`, `tuple`, `collection`), and that the value satisfies,
          // makes a local of no stated type: a correct type never makes a
          // compilation decline that the same program without it does not
          // (CE-2726). A local that a later statement writes keeps its
          // stated type unless that type holds every value that a local of
          // no stated type can take (`widenLocalType()`, `number` for
          // `x + 1`): otherwise a write that the interpreter refuses
          // (`let u: integer<0..5> = 3`, then `u = u + 4`) would compile.
          // A record whose widened type is a record is compared with its
          // own field types: a write of a record whose static type has
          // another field type is a static error (`{ok: false, x: r.x / 2}`
          // for `record{ok: boolean, x: integer}`), so a stated record that
          // holds the first value holds each write whose static type is
          // valid.
          let tupleContext: Type | undefined;
          // Only recover a shape from the IR when the static type leaves
          // it open and does not already prove the declaration (CE-3348).
          // For example, `2a` in `let b: number = 2a` may be a list.
          const statedName = typeName;
          const widen = written
            ? (t: Type) => {
                const w = widenLocalType(ce, t);
                const own = resolveTypeAlias(t);
                return typeof w === 'object' &&
                  w.kind === 'record' &&
                  typeof own === 'object' &&
                  own.kind === 'record'
                  ? t
                  : w;
              }
            : undefined;
          let toProve: Type | undefined;
          const proveStated = (v: V): void => {
            if (toProve === undefined) return;
            const proven = loweredTypeOf(
              value.type.type,
              type(v),
              tuples.get(v)
            );
            if (
              proven !== undefined &&
              localProof(proven, toProve, widen) === 'proven'
            )
              return;
            decline(
              s,
              `a value of \`${typeToString(type(v), tuples.get(v) ?? -1)}\` for a local declared \`${statedName}\``,
              UNSETTLED_SHAPE
            );
          };
          let stated = [
            'real',
            'integer',
            'boolean',
            'complex',
            'unknown',
          ].includes(typeName)
            ? undefined
            : ce.type(typeName).type;
          if (!written && typeName === 'unknown') {
            const snapshot = objects.snapshot(value, lists);
            if (snapshot !== undefined) {
              frame.names.set(name.symbol, { v: snapshot, role: 'constant' });
              return void (result = snapshot);
            }
          }
          // A local of an array type: an array of those cells, which a write
          // replaces with another (`assign()`).
          if (stated !== undefined && arrayCells(stated) !== undefined) {
            const cells = arrays.cellsOf(s, stated)!;
            const v = cx.value(value)!;
            if (!sameArrayCells(type(v).array, cells))
              decline(
                s,
                `a value of type \`${typeToString(type(v))}\` for a local declared \`${typeName}\``,
                typeMismatch(
                  typeName,
                  typeToString(type(v), tuples.get(v) ?? -1)
                )
              );
            bindLocal(s, i, name.symbol, v, value, 'unknown', constant);
            return;
          }
          const record =
            stated !== undefined &&
            (tupleBody(stated) !== undefined ||
              isDeclaredRecordType(stated) ||
              isDictionaryType(stated));
          const list = stated !== undefined && isSubtype(stated, 'list');
          const sum =
            can.sumValues && stated !== undefined && !record && !list
              ? ((written ? variantType(ce, stated) : undefined) ??
                declaredSum(stated, 'scalar'))
              : undefined;
          if (
            stated !== undefined &&
            !record &&
            !list &&
            sum === undefined &&
            (tupleOrInputType(stated)?.shape.length ?? 0) === 0
          ) {
            const proof = localProof(value.type.type, stated, widen);
            if (proof === 'proven') {
              // A tuple constructor still needs each position's type, e.g. ([], []).
              if (typeof stated === 'object' && stated.kind === 'tuple')
                tupleContext = stated;
              stated = undefined;
            } else if (proof === 'open') {
              toProve = stated;
              stated = undefined;
            }
            if (stated === undefined) typeName = 'unknown';
          }
          const scalarLocal = stated === undefined;
          // A declared list of tuples can grow and replace elements. Keep
          // the tuple mark and width when the element is a transparent alias.
          const layout =
            can.fullRuntime && written && stated !== undefined
              ? tupleListLayout(stated)
              : stated;
          const points =
            can.fullRuntime && layout !== undefined && tupleAxis(layout) === 1;
          const rebuilt =
            written && rebuiltOnly(e.ops.slice(i + 1), name.symbol, points);
          const listType =
            written && stated !== undefined && !rebuilt
              ? inputType(stated)
              : undefined;
          // A declared string accumulator starts empty. Every subsequent
          // write must join string lists, just as for an inferred one.
          // Characters share its lane but have a different sort order.
          const stringList =
            can.fullRuntime &&
            rebuilt &&
            typeof layout === 'object' &&
            layout.kind === 'list' &&
            layout.elements === 'string' &&
            layout.dimensions === undefined &&
            isEmptyList(value);
          const wholeType =
            rebuilt && layout !== undefined
              ? stringList
                ? inputType(layout, cx.wide, true)
                : tupleOrInputType(layout)
              : undefined;
          const assignedList = () =>
            can.fullRuntime && !written
              ? lists.assignedComprehension(e, i, name.symbol, value)
              : undefined;
          // Records, lists that are never written and scalar unions can
          // bind the initializer directly once it proves the stated type.
          // A writable union also keeps its sum type for later assignments.
          const recordLocal =
            record && listType === undefined && wholeType === undefined;
          if (
            stated !== undefined &&
            (recordLocal || (!written && list) || sum !== undefined)
          ) {
            const proof = localProof(value.type.type, stated);
            if (proof !== 'proven') {
              if (proof === 'incompatible')
                decline(
                  s,
                  `a value of type \`${value.type.toString()}\` for a local declared \`${typeName}\``,
                  typeMismatch(typeName, value.type.toString(), OUTSIDE_PROFILE)
                );
              toProve = stated;
            }
            // Empty lists take the lane of their position in the declared type.
            const v = recordLocal
              ? cx.value(value, true, stated)!
              : list
                ? (assignedList() ?? wholeRows(value, stated))
                : cx.value(moved(value))!;
            if (recordLocal && type(v).lane !== 'record')
              decline(
                s,
                `a value of \`${typeToString(type(v))}\` for a local declared \`${typeName}\`, not a record`
              );
            proveStated(v);
            if (sum !== undefined && !isSubType(type(v), sum))
              decline(
                s,
                `a value of \`${typeToString(type(v), tuples.get(v) ?? -1)}\` for a local declared \`${typeName}\``
              );
            if (sum === undefined || !written) {
              bindLocal(s, i, name.symbol, v, value, 'unknown', constant);
              return;
            }
            if (isSymbol(constant, 'True')) decline(s, 'a write to a constant');
            if (sum.variant && !rebuilt)
              decline(s, 'a write other than a whole replacement of a variant');
            frame.names.set(name.symbol, {
              v,
              role: 'local',
              sum,
              lane: sum.variant ? 'variant' : undefined,
            });
            return void (result = undefined);
          }
          // An untyped [] may need a loop-carried element type or a
          // list whose elements are known at emission (CE-1925).
          const kind =
            rebuilt && typeName === 'unknown'
              ? emptyListKind(e.ops.slice(i + 1), name.symbol, value)
              : undefined;
          if (kind !== undefined) {
            if (isSymbol(constant, 'True'))
              decline(s, 'a write to a constant list local');
            if (typeof kind === 'object' && 'lanes' in kind) {
              const v = emptyList(value, 'integer', () => {
                const fields = kind.lanes.map((lane) =>
                  lane === 'list'
                    ? emptyList(value, 'real')
                    : b.constant(0, lane)
                );
                return kind.names
                  ? records.dictionaryOf(s, kind.names, fields)
                  : records.make(s, fields);
              });
              // A coefficient list can grow independently of the outer list.
              const element = looseRecord(elementType(type(v)), false);
              frame.names.set(name.symbol, {
                v,
                role: 'local',
                lane: 'record',
                whole: {
                  inner: [],
                  points: false,
                  element: { ...element, shape: [] },
                },
              });
              return void (result = v);
            }
            if (typeof kind === 'object') {
              const v = emptyList(value, 'integer', (zero) =>
                tuple(s, Array<V>(kind.width).fill(zero))
              );
              const owned = wholeLocal(s, v, undefined, typeName);
              frame.names.set(name.symbol, owned);
              return void (result = owned.v);
            }
            if (kind === 'strings' || kind === 'fragments') {
              const owned = wholeLocal(
                s,
                emptyList(value, 'string'),
                undefined,
                typeName,
                false,
                true
              );
              owned.fragments = kind === 'fragments';
              frame.names.set(name.symbol, owned);
              return void (result = owned.v);
            }
            const v = emptyKnown(value);
            frame.names.set(name.symbol, {
              v,
              lane: type(v).lane,
              role: 'local',
              known: true,
            });
            return void (result = v);
          }
          // A declared element type supplies the layout before the first
          // write, even when different branches append different tags.
          if (
            can.fullRuntime &&
            rebuilt &&
            isEmptyList(value) &&
            typeof stated === 'object' &&
            stated.kind === 'list' &&
            stated.dimensions === undefined
          ) {
            const element =
              variantType(ce, stated.elements) ??
              namedTupleLayout(stated.elements);
            if (element && !element.variant?.args.length) {
              if (isSymbol(constant, 'True'))
                decline(s, 'a write to a constant list local');
              const v = b.emptyListOf(element);
              frame.names.set(name.symbol, {
                v,
                role: 'local',
                lane: element.lane,
                whole: { inner: [], points: false, element },
              });
              return void (result = v);
            }
            // An explicit empty table has no row from which to infer the
            // cell type. Keep an unannotated [] on its usual flat lane.
            const row = stated.elements;
            const lane =
              typeof row === 'object' &&
              row.kind === 'list' &&
              row.dimensions === undefined
                ? row.elements
                : undefined;
            if (lane === 'real' || lane === 'integer') {
              if (isSymbol(constant, 'True'))
                decline(s, 'a write to a constant list local');
              const v = lists.rowsList(s, [], lane);
              frame.names.set(name.symbol, {
                v,
                lane: 'rows',
                role: 'local',
                rows: { lane, declaration: s, declared: true },
              });
              return void (result = v);
            }
          }
          if (!scalarLocal && listType === undefined && wholeType === undefined)
            decline(s, `a local of type \`${typeName}\``);
          // A constant list that a later statement writes declines (the
          // interpreter refuses the write: `constant-assignment`).
          if (rebuilt && !scalarLocal && isSymbol(constant, 'True'))
            decline(s, 'a write to a constant list local');
          // An empty list of a stated type has the type of the local.
          if (rebuilt && wholeType !== undefined && isEmptyList(value)) {
            const owned = wholeLocal(
              s,
              undefined,
              wholeType,
              typeName,
              points,
              stringList
            );
            frame.names.set(name.symbol, owned);
            return void (result = owned.v);
          }
          // A list (or a tuple) local of no stated type is its value, a
          // local that no `Assign` writes (`assign()` declines one). A list
          // of lists of run-time length is its value too (CE-1736). A
          // `List()` in the value has the lane of its place in the stated
          // type (`let b: list<string> = []`, `Figure(…, [])`; CE-1918).
          // The value of a local of no stated type can be a sum
          // (`moved()`).
          const v =
            (typeName === 'unknown' ? assignedList() : undefined) ??
            wholeRows(
              typeName === 'unknown' ? initializer(value) : value,
              typeName === 'unknown'
                ? (tupleContext ?? value.type.type)
                : ce.type(typeName).type
            );
          proveStated(v);
          // A computed matrix can bind the same rows local as a literal.
          // Each whole replacement supplies its own dimensions. The loop
          // reads the current width only while all paths stay rectangular.
          if (
            can.fullRuntime &&
            rebuilt &&
            typeName === 'unknown' &&
            type(v).shape.length === 2 &&
            !tuples.has(v)
          ) {
            const rows = lists.matrixRows(s, v);
            if (rows !== undefined) {
              if (isSymbol(constant, 'True'))
                decline(s, 'a write to a constant list local');
              bindLocal(s, i, name.symbol, rows, value, 'unknown', constant);
              return;
            }
          }
          // A row or cell write replaces the rows as one value. The
          // rows binding already carries the element lane through loops.
          if (
            can.fullRuntime &&
            written &&
            !rebuilt &&
            typeName === 'unknown' &&
            type(v).shape.length === 2 &&
            isSubLane(type(v).lane, 'real') &&
            !tuples.has(v) &&
            rebuiltOnly(e.ops.slice(i + 1), name.symbol, 'rows')
          ) {
            if (isSymbol(constant, 'True'))
              decline(s, 'a write to a constant list local');
            const rows = rowsOfMatrix(v);
            bindLocal(s, i, name.symbol, rows, value, 'unknown', constant);
            return;
          }
          // For an inferred local, the initializer now proves the tuple
          // axis for a list of tuples with copying indexed writes.
          const rebuildPoints =
            !rebuilt &&
            can.fullRuntime &&
            written &&
            typeName === 'unknown' &&
            tuples.get(v) === 1 &&
            rebuiltOnly(e.ops.slice(i + 1), name.symbol, true);
          if (
            (rebuilt || rebuildPoints) &&
            (!scalarLocal || type(v).shape.length > 0)
          ) {
            if (isSymbol(constant, 'True'))
              decline(s, 'a write to a constant list local');
            // The formal's result can be unknown even when the closed
            // callback body proves a list. A range has the same IR shape.
            // The callback can map over its parameter, or operate on
            // a whole vector. In the latter case an element-wise IR
            // operation proves a list even with an open signature.
            const op = b.defs.get(v)?.op;
            const computedList =
              ((isFunction(value, 'Apply') || isFunction(value, 'Map')) &&
                mappedLists.has(v)) ||
              (isFunction(value, 'Apply') &&
                isFunction(value.op1, 'Field') &&
                op !== undefined &&
                rowOfOp(rows, op)?.row.threads === true);
            const proof = cx.heldParams.has(v)
              ? type(v).proven
              : isFunction(value)
                ? callbackBinding(value)?.literal.ops[0].type.type
                : undefined;
            if (
              typeName === 'unknown' &&
              tuples.get(v) !== 0 &&
              !computedList &&
              !(typeof proof === 'object' && proof.kind === 'list') &&
              (!value.type.matches('list') || value.type.matches('range'))
            )
              decline(
                s,
                `a list local written whole whose value is of type \`${value.type.toString()}\``
              );
            const owned = wholeLocal(
              s,
              v,
              wholeType,
              typeName,
              points,
              lists.stringSet(v) ||
                (can.numbers !== 'bigint' &&
                  isFunction(value, 'List') &&
                  value.nops > 0 &&
                  isSubtype(value.type.type, 'list<string>'))
            );
            frame.names.set(name.symbol, owned);
            return void (result = owned.v);
          }
          if (written && type(v).shape.length > 0) {
            // The interpreter refuses a write to a constant, and to a local
            // whose type it infers from its value as a type that is not a
            // list (`let L = 1..3` is a `range`).
            if (isSymbol(constant, 'True'))
              decline(s, 'a write to a constant list local');
            const proof = cx.heldParams.has(v) ? type(v).proven : undefined;
            if (
              listType === undefined &&
              !(typeof proof === 'object' && proof.kind === 'list') &&
              (!value.type.matches('list') || value.type.matches('range'))
            )
              decline(
                s,
                `a list local written in place whose value is of type \`${value.type.toString()}\``
              );
            const owned = listLocal(s, e.ops.slice(i + 1), name.symbol, v, [
              typeName,
              listType,
            ]);
            if (can.fullRuntime) cx.listValues.add(owned.v);
            frame.names.set(name.symbol, owned);
            return void (result = owned.v);
          }
          if (listType !== undefined)
            decline(
              s,
              `a value that is not a list for a local of type \`${typeName}\``
            );
          bindLocal(s, i, name.symbol, v, value, typeName, constant);
        } else if (isFunction(s, 'DefineFunction')) {
          // `f(x) = …` of a program: the canonical form installed the clause,
          // and a call of `f` is a call of the user function of that binding.
          // The statement writes nothing in compiled code when every call
          // of `f` in the block binds a literal of the same form (not another
          // clause; a recursive literal is canonicalized again); a
          // recursive call in the literal is the function being lowered.
          const [name, literal] = s.ops;
          if (
            can.fullRuntime &&
            !can.complex &&
            isPlainDefinition(s) &&
            isSymbol(name) &&
            isFunction(literal, 'Function') &&
            loopTest(e, frame, i, name.symbol, literal)
          )
            return void (result = undefined);
          if (bindHelper(e, frame, s)) return void (result = undefined);
          // The body of an earlier function statement keeps a call with no
          // definition when `f` is defined after it. That body is not
          // compiled: a call of the earlier function compiles the literal
          // that the engine installed, which was bound again when `f` was
          // defined. Such a call is a call of the installed `f`.
          const binding = isSymbol(name)
            ? ce.lookupDefinition(name.symbol)
            : undefined;
          const candidate =
            binding &&
            ('operator' in binding
              ? (binding.operator as { _lambdaLiteral?: Expression })
                  ._lambdaLiteral
              : binding.value.value);
          const installed = isFunction(candidate, 'Function')
            ? candidate
            : undefined;
          const callsLiteral = (x: Expression, inBody: boolean): boolean => {
            if (!isFunction(x) || x === literal) return true;
            if (isSymbol(name) && x.operator === name.symbol) {
              const unbound =
                x.operatorDefinition === undefined &&
                x.valueDefinition === undefined;
              const called =
                inBody && unbound ? installed : userBinding(x)?.literal;
              if (!called) return false;
              if (!called.isSame(literal)) {
                // Resolving a forward call can prove both factors scalar
                // and reorder them. The repaired literal retains the
                // original operands and the scope in which it read them.
                if (!isFunction(literal, 'Function')) return false;
                const before =
                  provisionalLiteral(literal) ??
                  provisionalLiteral(literal.op1);
                const after =
                  provisionalLiteral(called) ?? provisionalLiteral(called.op1);
                if (
                  !before ||
                  before.ops !== after?.ops ||
                  before.scope !== after.scope
                )
                  return false;
              }
            }
            return x.ops.every((y) => callsLiteral(y, inBody));
          };
          if (
            !isPlainDefinition(s) ||
            !isSymbol(name) ||
            !isFunction(literal, 'Function') ||
            !e.ops.every((x) =>
              callsLiteral(x, isFunction(x, 'DefineFunction'))
            )
          )
            decline(
              s,
              'a function definition that is not the binding of its calls'
            );
          result = undefined;
        } else {
          // The value of the block, `L` or `Typed(L, …)` of a list local
          // of the block written in place: its array, after every write.
          const read = isFunction(s, 'Typed') ? s.ops[0] : s;
          const own =
            i === e.nops - 1 && isSymbol(read)
              ? frame.names.get(read.symbol)
              : undefined;
          const before = whole;
          if (own?.role === 'list' || own?.rows?.owned) whole = own;
          // The value of the last statement is the value of the block: a
          // sum where the block is admitted (`passed()`).
          const last = want && i === e.nops - 1;
          if (last) passed(s);
          try {
            result =
              wholeValue && last
                ? wholeRows(s, expected, entryResult)
                : value(s, last, last ? expected : undefined);
          } finally {
            whole = before;
          }
        }
      };
      // The statements after one that may leave the pass of a Loop (`loop()`)
      // run in the arm where it did not.
      const statements = (from: number): void => {
        for (let i = from; i < e.nops; i++) {
          const skip = lookup(SKIP)?.binding;
          const before = skip?.v;
          statement(e.ops[i], i);
          if (skip === undefined || skip.v === before || i === e.nops - 1)
            continue;
          if (b.constants.get(skip.v) !== true) {
            if (want) decline(e, 'a value after a `Break` or a `Continue`');
            const rest = () => {
              const outer = even;
              even = evenOnPass(skip.v) ?? outer;
              try {
                statements(i + 1);
              } finally {
                even = outer;
              }
              return undefined;
            };
            branch(e, skip.v, () => undefined, rest, false);
          }
          return;
        }
      };
      statements(0);
      // A block that ends in a declaration or an assignment is `Nothing`.
      if (
        want &&
        ['Assign', 'Declare', 'DefineFunction'].includes(
          e.ops[e.nops - 1].operator
        )
      )
        decline(e, 'a block that ends in an assignment (Nothing)');
      if (want && result === undefined) decline(e, 'a block with no value');
      return result;
    });
  };

  /** The list `l` of a `Loop` clause when it is a literal `List` of
   *  `Tuple`s of one length of which a part is a tuple (a tuple of tuples,
   *  `for gap in [(A, B, C), …]`): the list of the parts at each position
   *  (a list of points for the tuples), on JavaScript; otherwise
   *  `undefined`. */
  const tupleColumns = (l: Expression): V[] | undefined => {
    // A literal `List` and `Tuple` rows of the library (a user definition
    // or a host handler takes the normal path).
    if (!can.hostProgram || !literalList(cx, l)) return;
    const rows = l.ops;
    const m = isFunction(rows[0], 'Tuple') ? rows[0].nops : 0;
    if (
      m === 0 ||
      !rows.every(
        (r) => isFunction(r, 'Tuple') && r.nops === m && isLibrary(r)
      ) ||
      !rows.some((r) => (r as Fn).ops.some((x) => x.type.matches('tuple')))
    )
      return undefined;
    // The interpreter reads the elements in order, row by row: they are
    // lowered in that order (a write of a local in an element reads as the
    // interpreter's), then read by column; an effect declines.
    const effects = b.effects;
    const cells = rows.map((r) => (r as Fn).ops.map((x) => value(x)!));
    if (b.effects > effects)
      decline(l, 'a list of tuples of tuples with an effect');
    return Array.from({ length: m }, (_, j) =>
      list(
        l,
        cells.map((c) => c[j])
      )
    );
  };

  /** `Loop(body, Element(i, L), …)`, a statement whose value is
   *  `Nothing`: a counted loop per clause (a later clause is lowered in the
   *  body of the one before it, so it reads its index), whose carried
   *  values are the locals declared outside it that the body writes. Each
   *  pass is a pass of the `iterationBudget` (`passes`). A `Break` sets the
   *  carried flag `DONE`, the `exit` of every clause; a `Break` or a
   *  `Continue` sets `SKIP` (`DONE` itself when there is no `Continue`),
   *  under which `block()` skips the rest of the pass. `Loop(body)`, with
   *  no clause, is one counted loop of 2^53 passes whose `exit` is `DONE`
   *  (JavaScript only): a `Break` or the `iterationBudget` ends it. */
  const loop = (e: Fn, want: boolean, parallel = false): undefined => {
    if (want) decline(e, 'the value of a `Loop` (Nothing)');
    const bare = e.nops === 1;
    if (bare && !can.hostProgram)
      decline(e, 'a `Loop` with no `Element` clause (JavaScript only)');
    const heads = jumps(e.ops[0]);
    if (heads & 4)
      decline(e, 'a `Break` or a `Continue` in a function literal in a `Loop`');
    const flag = (): Binding => ({
      v: b.constant(false, 'boolean'),
      lane: 'boolean',
      role: 'local',
    });
    const done = heads & 1 || bare ? flag() : undefined;
    // A local, and in the body of a user function a variable of the engine
    // that the function captured (`stateWrite()`, CE-1776).
    // A cell store into an array updates it in place. A cell write
    // into a rows local replaces the value, even when the open type
    // left the target as At instead of rewriting it to ReplaceAt.
    const { writes, indexedWrites } = facts(e);
    const names = [...writes];
    for (const n of indexedWrites ?? [])
      if (!writes.has(n) && lookup(n)?.binding.rows) names.push(n);
    const carried = names.flatMap((n) => {
      const x = lookup(n);
      if (x === undefined || x.outer || x.binding.rows?.owned) return [];
      const state =
        cx.inFunction !== undefined &&
        x.binding.role === 'input' &&
        x.binding === frames[0].names.get(n) &&
        assigns.some((s) => s.name === n);
      return x.binding.role === 'local' || state ? [x.binding] : [];
    });
    if (carried.some((x) => x.sum !== undefined && !x.sum.variant))
      decline(
        e,
        'a loop that writes a local declared with a union type (`real | string`)'
      );
    if (done) carried.push(done);
    // A list local written whole is carried as two values: its length, then
    // the list of that length (`wholeLocal()`). `slot` is the position of
    // the value of each binding.
    // A growing list of tuples of vectors needs fixed-width elements.
    // Try the width of each initial vector and check the back edge.
    const widths = new Map<Binding, number>();
    const vectorWidths = carried.flatMap((x) =>
      x.whole?.inner.length === 2 ? [x.whole.inner[1]] : []
    );
    if (vectorWidths.length > 0) {
      for (const x of carried) {
        const n = type(x.v).shape[0];
        if (
          x.whole?.inner.length === 0 &&
          x.whole.tupleLength === undefined &&
          typeof n === 'number' &&
          n > 0 &&
          vectorWidths.includes(n) &&
          rowLength(x.v) === undefined &&
          (x.lane === 'real' || x.lane === 'integer')
        )
          widths.set(x, n);
      }
    }
    const fixed = (x: Binding) => x.whole?.tupleLength ?? widths.get(x);
    let slots = 0;
    const slot = carried.map(
      (x) => (slots += x.whole && fixed(x) === undefined ? 2 : 1) - 1
    );
    const exit = done ? { exit: slots - 1 } : {};
    const carry = (x: Binding): V[] => {
      if (!x.whole || x.whole.tupleLength !== undefined) return [x.v];
      const width = widths.get(x);
      if (width !== undefined) {
        if (type(x.v).shape[0] !== width || rowLength(x.v) !== undefined)
          decline(
            e,
            'a vector whose length changes in a loop of tuples of vectors'
          );
        return [x.v];
      }
      // The carried length is a new value, which `rowLengths` does not
      // name: a row that can be absent would read as present after the
      // loop.
      if (rowLength(x.v) !== undefined)
        decline(e, 'a row at an index known at run time carried by a loop');
      const n = type(x.v).shape[0];
      return [typeof n === 'number' ? b.constant(n, 'integer') : n.v, x.v];
    };
    /** A counted loop from `lo` to `hi` whose pass runs `pass(k)` of its
     *  index `k`, the carried values bound to the parameters. `mark`: the
     *  loop of the first clause of a `ParallelLoop` (`parallel`). */
    const counted = (
      lo: V,
      hi: V,
      pass: (k: V) => void,
      mark = false
    ): void => {
      if (carried.some((x) => x.known))
        decline(
          e,
          'a loop that writes a list local whose elements are known when the code is emitted (only a loop over the keys of a dictionary literal can)'
        );
      const init = carried.flatMap((x) =>
        x.whole ? carry(x) : [widen(x.v, x.lane!)]
      );
      const k = b.newValue(scalarType('integer'));
      const params = carried.flatMap((x) => {
        if (x.whole === undefined) {
          // Records and variants carry their binding type. Even if the
          // first tag is known, the next pass can see any permitted tag.
          const p = b.newValue(
            x.record !== undefined
              ? (x.record as IRType)
              : x.lane === 'array' || x.lane === 'color'
                ? type(x.v)
                : (x.sum ?? scalarType(x.lane!))
          );
          // A list of lists of run-time length (CE-1736): the lane of its
          // elements is that of the local.
          if (x.rows !== undefined) {
            rowsParams.add(p);
            rowsElements.set(p, x.rows.lane);
          }
          return [p];
        }
        const width = fixed(x);
        if (width !== undefined) {
          const shape = [width];
          return [keep(x.v, b.newValue({ lane: x.lane!, shape }))];
        }
        const n = b.newValue(scalarType('integer'));
        const shape = [{ v: n }, ...x.whole.inner];
        const l = b.newValue({ lane: x.lane!, ...x.whole.element, shape });
        if (x.whole.points) tuples.set(l, 1);
        return [n, l];
      });
      const body = b.region([k, ...params], () => {
        carried.forEach((x, i) => (x.v = params[slot[i]]));
        // Read the width of this iteration, never the initial width.
        // Retry without the assumption if the back edge can be ragged.
        if (can.fullRuntime && trialWidths)
          params.forEach((p, i) => {
            if (rowsParams.has(p) && rowWidths.has(init[i]))
              rowWidths.set(p, b.op('rows.width', [p], scalarType('integer')));
          });
        pass(k);
        return carried.flatMap(carry);
      });
      // A colour local that a pass writes with a colour of another space:
      // the local in OKLCh (`wide`). One that a pass writes with a `mixed`
      // colour of its space: the local marked `mixed` in its space
      // (`marked`, CE-2292), so that a store in an `array<color>` reads
      // its sRGB parts.
      carried.forEach((x, i) => {
        if (x.lane !== 'color' || x.whole !== undefined) return;
        const [p, y] = [type(params[slot[i]]), type(body.yields[slot[i]])];
        const sameSpace = p.space === y.space;
        if (sameSpace && (p.mixed === true || y.mixed !== true)) return;
        try {
          decline(
            e,
            sameSpace
              ? 'a colour local that a loop writes with a colour that can be of several spaces'
              : 'a colour local that a loop writes with a colour of another space'
          );
        } catch (d) {
          if (x.color === undefined || x.color.wide) throw d;
          throw new WidenList(
            d as Decline,
            x.color.declaration,
            sameSpace && !x.color.marked
          );
        }
      });
      // The type of a carried list names the length carried before it.
      const outs: V[] = [];
      for (const v of params)
        outs.push(
          keep(
            v,
            b.newValue(mapLengths(type(v), (n) => outs[params.indexOf(n)]))
          )
        );
      for (const [i, v] of params.entries())
        if (rowsParams.has(v)) {
          rowsParams.add(outs[i]);
          rowsElements.set(outs[i], rowsElements.get(v)!);
          // The body can permute rows and write cells. Recover the input
          // width only when every path preserves it, including zero trips.
          const end = body.yields[i];
          if (rowWidths.has(v) && !rowWidths.has(end))
            throw new UnprovedWidth();
          if ((rowOrigins.get(end) ?? end) === v)
            preserveRows(init[i], outs[i]);
        }
      b.emit({
        k: 'loop',
        outs,
        lo,
        hi,
        init,
        body,
        passes: true,
        ...exit,
        ...(mark ? { parallel: true } : {}),
      });
      for (const [i, out] of outs.entries())
        if (rowWidths.has(params[i]) && !rowWidths.has(out))
          rowWidths.set(out, b.op('rows.width', [out], scalarType('integer')));
      carried.forEach((x, i) => (x.v = outs[slot[i]]));
    };
    const clause = (j: number): void => {
      if (j === e.nops)
        return withFrame(false, (frame) => {
          const skip = heads & 2 ? flag() : done;
          if (skip) frame.names.set(SKIP, skip);
          if (done) frame.names.set(DONE, done);
          value(e.ops[0], false);
        });
      const c = e.ops[j];
      if (!isFunction(c, 'Element') || c.nops !== 2)
        decline(c, 'a `Loop` clause that is not `Element(i, L)`');
      const index = c.ops[0];
      if (!isSymbol(index) && !isFunction(index, 'Tuple'))
        decline(c, 'a `Loop` index that is not a name or a `Tuple` of names');
      const columns = tupleColumns(c.ops[1]);
      if (columns !== undefined) {
        // A literal list of tuples of tuples: the loop runs over an index
        // into a list per position of the tuples, and binds the element to
        // the parts at that index (`At` of a constant index reads one).
        const ss = columns.map((l) => lists.listSource(l));
        const hi = b.constant((c.ops[1] as Fn).nops - 1, 'integer');
        return counted(
          b.constant(0, 'integer'),
          hi,
          (k) =>
            withFrame(false, (frame) => {
              const parts = ss.map((s) => s.at(k));
              if (isSymbol(index))
                frame.names.set(index.symbol, { v: k, role: 'index', parts });
              else {
                if (index.nops !== parts.length)
                  decline(
                    c,
                    `a pattern of ${index.nops} names for a tuple of ${parts.length} elements`
                  );
                const names = patternNames(index);
                const twice = names.find((n, i) => names.indexOf(n) !== i);
                if (twice !== undefined)
                  decline(c, `a pattern that names ${twice} twice`);
                index.ops.forEach((q, j) => {
                  for (const [n, v] of destructure(c, q, parts[j]))
                    frame.names.set(n, { v, role: 'index' });
                });
              }
              clause(j + 1);
            }),
          parallel && j === 1
        );
      }
      // `for k in keys(d)` where `d` holds a dictionary literal (a record
      // of the head `Dictionary`, CE-1771): its keys are known when the
      // code is emitted, so the clause is a loop of one pass per key, in
      // the order of the keys, with `k` the key, a string (CE-1920): each
      // pass counts for the `iterationBudget`. A read `d[k]` is then a read
      // of that key. `{->}` has no pass. With a `Break` or a `Continue` or
      // in a `ParallelLoop`, the ordinary list loop reads the keys below.
      const keys = c.ops[1];
      if (
        can.records &&
        heads === 0 &&
        !parallel &&
        isSymbol(index) &&
        isFunction(keys, 'Keys') &&
        keys.nops === 1 &&
        isLibrary(keys)
      ) {
        const t = type(value(keys.ops[0])!);
        if (isRecord(t) && t.head === 'Dictionary') {
          const names = t.names ?? [];
          // A carried local that holds a list whose elements are known when
          // the code is emitted (`Binding.known`, CE-1925): a loop cannot
          // carry it, as each pass can give it another length. The passes
          // are lowered one after the other, with no loop, so they do not
          // count for the `iterationBudget` (`docs/COMPILATION-MODEL.md`,
          // "A limit on `Loop` passes").
          if (carried.some((x) => x.known)) {
            for (const key of names)
              withFrame(false, (frame) => {
                frame.names.set(index.symbol, {
                  v: b.constant(key, 'string'),
                  role: 'index',
                });
                clause(j + 1);
              });
            return;
          }
          for (const key of names)
            counted(b.constant(0, 'integer'), b.constant(0, 'integer'), () =>
              withFrame(false, (frame) => {
                frame.names.set(index.symbol, {
                  v: b.constant(key, 'string'),
                  role: 'index',
                });
                clause(j + 1);
              })
            );
          return;
        }
      }
      const s = objects.recordSource(c.ops[1]) ?? lists.source(c.ops[1]);
      const lo = b.constant(0, 'integer');
      const hi = apply(c, 'Subtract', [s.length, b.constant(1, 'integer')]);
      counted(
        lo,
        hi,
        (k) =>
          withFrame(false, (frame) => {
            // `for (p, q) in L` of a list of points binds each name to an
            // element of the point (`destructure()`).
            const x = s.at(k);
            if (isSymbol(index)) lists.bindIndex(frame, index.symbol, s, k, x);
            else
              for (const [n, v] of destructure(c, index, x))
                frame.names.set(n, { v, role: 'index' });
            clause(j + 1);
          }),
        parallel && j === 1
      );
    };
    loopCarries.push({ fn: cx.inFunction, bindings: carried });
    try {
      if (bare)
        counted(
          b.constant(0, 'integer'),
          b.constant(2 ** 53 - 1, 'integer'),
          () => clause(1)
        );
      else clause(1);
    } finally {
      loopCarries.pop();
    }
    return undefined;
  };

  /** The `Break` (1) and the `Continue` (2) of the Loop whose body is `x`,
   *  not of a Loop in it; 4 when one is in a function literal. Memoized: a
   *  shared node is visited once. */
  const jumped = new WeakMap<Expression, number>();
  const jumps = (x: Expression): number => {
    if (
      !isFunction(x) ||
      x.operator === 'Loop' ||
      x.operator === 'ParallelLoop'
    )
      return 0;
    let k = jumped.get(x);
    if (k !== undefined) return k;
    k = x.operator === 'Break' ? 1 : x.operator === 'Continue' ? 2 : 0;
    for (const op of x.ops) k |= jumps(op);
    if (x.operator === 'Function' && k !== 0) k = 4;
    jumped.set(x, k);
    return k;
  };

  /** The region of the value that `f` lowers, which is not emitted, or
   *  `undefined` when `f` gives no value or declines; the counts of `b`
   *  (`mark()`) are restored. A decline after a user function began to be
   *  lowered in `f` is rethrown, unless `any`. */
  const trial = (f: () => V | undefined, any = false): Region | undefined => {
    const [counts, begun] = [b.mark(), fns.begun()];
    let v: V | undefined;
    const r = b.region([], () => {
      try {
        v = f();
      } catch (error) {
        // A user function whose lowering began stays registered.
        if (
          !(error instanceof Decline) ||
          error instanceof LowerAgain ||
          (!any && fns.begun() !== begun)
        )
          throw error;
      }
      return v === undefined ? [] : [v];
    });
    b.restore(counts);
    return v === undefined ? undefined : r;
  };
  /** The row of `x`, a library head that is not a construct or a reduction. */
  const rowNode = (x: Fn) =>
    isLibrary(x) && !CONSTRUCTS.has(x.operator) && !REDUCTIONS.has(x.operator)
      ? rowOfHead(rows, x.operator)
      : undefined;
  /** The binding of the local that `e` writes as `name`: a local declared
   *  in the walk (not a constant), outside no loop frame around `e`. */
  const writable = (e: Fn, name: Expression): Binding => {
    if (!isSymbol(name)) decline(e, 'a write that is not to a name');
    const known = lookup(name.symbol);
    // In the body of a user function, a variable of the engine that the
    // root function literal assigns: the input of the function that its
    // body captured first (`define()`), which the function returns
    // (CE-1776).
    const s = assigns.find((x) => x.name === name.symbol);
    if (
      cx.inFunction !== undefined &&
      s !== undefined &&
      cx.stateWrites?.includes(s.name) === true &&
      known?.binding.role === 'input' &&
      definitionIn(name, scopes.at(-1)) === s.definition
    )
      return stateWrite(e, name.symbol);
    if (known?.binding.role === 'constant')
      decline(
        e,
        'a write to a constant (the interpreter refuses it) or to a list local'
      );
    if (known?.binding.role !== 'local')
      decline(e, 'a write to a name that is not a local');
    if (known.outer)
      decline(e, 'a write in a loop to a local declared outside it');
    return known.binding;
  };

  /** `Lowering.stateWrite()`: the binding of the variable `name` of the
   *  engine in the frame of the root function literal (a local) or of the
   *  user function being lowered (its input, `define()`), when the
   *  innermost binding of `name` is that one; a write in a frame of a loop
   *  (the body of a `Sum`, a callback of `Map`) declines: the frame does
   *  not carry it. A `Loop` carries it (`loop()`; CE-1776). */
  const stateWrite = (e: Fn, name: string): Binding => {
    const known = lookup(name);
    const home = frames[0].names.get(name);
    if (
      known === undefined ||
      known.binding !== home ||
      home.role !== (cx.inFunction === undefined ? 'local' : 'input')
    )
      decline(
        e,
        `a write of the variable \`${name}\` of the engine where a local or a parameter hides it`
      );
    // A `Loop` carries the variable (`loop()`); a frame of a loop (the
    // body of a `Sum`, of a callback of `Map`) does not.
    const callee = calleeKey(e);
    const host = callee === undefined ? undefined : stateOf(callee).host;
    if (known.outer)
      decline(
        e,
        host === undefined
          ? `a write of the variable \`${name}\` of the engine by a user function, in a loop`
          : `a call of \`${e.operator}\`, which calls the function \`${host}\` of the host, in a body that is evaluated several times (a \`Sum\`, a callback of \`Map\` or \`Filter\`, a function given to an operator), in a function that assigns the variable \`${name}\` of the engine: the body carries no variable`
      );
    // A `Loop` of this body that does not carry the binding: its facts
    // miss the write (a `Declare` of the name later in the loop body).
    if (
      loopCarries.some(
        (l) => l.fn === cx.inFunction && !l.bindings.includes(home)
      )
    )
      decline(
        e,
        `a write of the variable \`${name}\` of the engine by a user function, in a loop that does not carry it (a local of that name is declared in the loop)`
      );
    return home;
  };

  /** The decline of the write of `v` to the colour variable `s` of the
   *  engine where `v` can be the colour that the code read in sRGB
   *  (`mixed`, `color.in`): the interpreter keeps the head of the value it
   *  read, which the code no longer knows (CE-1987). */
  const mixedWrite = (e: Expression, s: Assigned, v: V): void => {
    if (s.lane === 'color' && type(v).mixed === true)
      decline(
        e,
        `an assignment of \`${s.name}\`, of type \`color\`, of a colour that can be its value at the start of the call or a colour input (the code reads them in sRGB, and the interpreter keeps their space): assign it a colour of the body on every path`
      );
  };

  const stageWrite = (name: Expression, binding: Binding): void => {
    if (!stagedAssignments || !isSymbol(name)) return;
    if (frames[0].names.get(name.symbol) !== binding) return;
    const index = assigns.findIndex((x) => !x.read && x.name === name.symbol);
    if (index < 0) return;
    mixedWrite(name, assigns[index], binding.v);
    b.op(
      `state.stage${stateSuffix(assigns[index].lane)}`,
      [b.constant(index, 'integer'), binding.v],
      scalarType('real')
    );
  };

  /** The binding of the list local whose array is the value of its block
   *  (`block()`), read with no copy (`symbol()`). */
  let whole: Binding | undefined;

  /** `List()`, which has no type of its own. */
  const isEmptyList = (x: Expression) => isFunction(x, 'List') && x.nops === 0;

  /** The lane of `x`, `List()`, where the type `t` of the place that
   *  takes it (a conditional of which it is an arm, a parameter) is a flat
   *  list of integers or reals, on a target with run-time lengths; or
   *  `undefined`: then `List()` declines, it has no type of its own. A
   *  conditional whose arms are all `List()` (`list<never>`) takes the
   *  integer lane. */
  const emptyListLane = (
    x: Expression,
    t: Type
  ): 'integer' | 'real' | undefined => {
    if (!isEmptyList(x) || !can.dynamicLists) return undefined;
    const ir = inputType(t);
    if (ir?.shape.length !== 1 || ir.shape[0] !== 'run-time') return undefined;
    return ir.lane === 'integer' || ir.lane === 'real' ? ir.lane : undefined;
  };

  /** A placed empty list takes the lane of the expected element type.
   *  With no context or an open element type it has the default integer
   *  lane. A context we cannot represent (points, unions) still declines. */
  const contextualLane = (t?: Expected): Lane | undefined => {
    if (!can.dynamicLists) return undefined;
    if (t === undefined) return 'integer';
    if (typeof t !== 'object' || t.kind !== 'list') return undefined;
    if (t.elements === 'unknown' || t.elements === 'never') return 'integer';
    if (t.dimensions !== undefined) return undefined;
    const ir = inputType(t, cx.wide, true);
    if (ir?.shape.length !== 1) return undefined;
    const lane = ir.lane;
    return lane === 'integer' ||
      lane === 'real' ||
      lane === 'boolean' ||
      lane === 'string'
      ? lane
      : undefined;
  };

  /** The values that `emptyList()` made: a list of no element, which an
   *  arm of a conditional can give as a list of lists (`branch()`). */
  const emptyLists = new Set<V>();

  /** The list of no element of the lane `lane`: a build of no element (a
   *  stated length is at least 1). `element` makes the element of the
   *  build from the zero of the lane (a point of zeros for a list of
   *  points). */
  const emptyList = (
    e: Expression,
    lane: Lane,
    element: (zero: V) => V = (zero) => zero
  ): V => {
    const zero = b.constant(
      lane === 'boolean' ? false : lane === 'string' ? '' : 0,
      lane
    );
    const k = b.newValue(scalarType('integer'));
    const [out] = region(
      'build',
      [b.constant(0, 'integer')],
      [k],
      () => [element(zero)],
      e
    );
    emptyLists.add(out);
    return out;
  };

  /** `List()` as a list whose elements are known when the code is emitted
   *  (`knownElements`, CE-1925): the empty list of reals, of no element. */
  const emptyKnown = (e: Expression): V => {
    const v = emptyList(e, 'real');
    knownElements.set(v, []);
    return v;
  };

  /** `ListJoin(L1, …, Ln)` where an operand is a local that holds a list
   *  whose elements are known when the code is emitted (`Binding.known`;
   *  CE-1925) and every other one is a `List` literal: the `List` literal
   *  of the elements of all the operands, in order (`[...pairs, (k, v)]`).
   *  Otherwise `undefined`: `lists.join()` lowers it. */
  const knownJoin = (e: Fn): V | undefined => {
    const knownLocal = (x: Expression) =>
      isSymbol(x) && lookup(x.symbol)?.binding.known === true;
    if (
      !isLibrary(e) ||
      !e.ops.some(knownLocal) ||
      !e.ops.every((x) => knownLocal(x) || isFunction(x, 'List'))
    )
      return undefined;
    const elements: V[] = [];
    for (const x of e.ops) {
      if (isEmptyList(x)) continue;
      const v = value(x)!;
      const xs = knownElements.get(v);
      if (xs === undefined)
        decline(
          x,
          'a list whose elements are not known when the code is emitted, joined to a local that holds such a list'
        );
      elements.push(...xs);
    }
    if (elements.length === 0) return emptyKnown(e);
    const v = records.literal(e, elements, false) ?? list(e, elements);
    knownElements.set(v, elements);
    return v;
  };

  /** The pairs of an unfiltered dictionary comprehension over known
   *  keys. Bind each key as a constant, as for a loop over Keys(d).
   *  The source and body must be safe to evaluate eagerly. */
  const dictionaryPairs = (l: Expression): V[] | undefined => {
    if (
      !can.fullRuntime ||
      !isFunction(l, 'Comprehension') ||
      l.nops !== 2 ||
      !isLibrary(l)
    )
      return undefined;
    const [pair, clause] = l.ops;
    if (
      !isFunction(pair, 'Tuple') ||
      pair.nops !== 2 ||
      !isFunction(clause, 'Element') ||
      clause.nops !== 2 ||
      !isSymbol(clause.op1)
    )
      return undefined;
    const keys = clause.op2;
    if (
      !isFunction(keys, 'Keys') ||
      keys.nops !== 1 ||
      !isLibrary(keys) ||
      !cx.canReuseValue(keys) ||
      !cx.canReuseValue(pair)
    )
      return undefined;
    const index = clause.op1.symbol;
    const t = type(value(keys.op1)!);
    if (!isRecord(t) || t.head !== 'Dictionary') return undefined;
    const before = b.changes();
    const pairs = (t.names ?? []).map((key) =>
      withFrame(true, (frame) => {
        frame.names.set(index, { v: b.constant(key, 'string'), role: 'index' });
        return value(pair)!;
      })
    );
    if (b.changes() !== before) decline(l, 'a `Comprehension` with an effect');
    return pairs;
  };

  /** `DictionaryFrom(L)` of a list whose elements are known when the code
   *  is emitted (`knownElements`, CE-1925), each a pair `(k, v)` whose key
   *  is a string known then: the dictionary record of these keys
   *  (`dictionaryOf()` of `lower-records.ts`), in dictionary key order with
   *  the value of the last pair for each key. Otherwise, and on another
   *  target, it declines. */
  const dictionaryFrom = (e: Fn): V => {
    if (!isLibrary(e) || e.nops !== 1 || !can.records)
      decline(
        e,
        '`DictionaryFrom` other than of a list of pairs (JavaScript only)'
      );
    const l = e.ops[0];
    // A literal list, a local holding one, or a comprehension over keys.
    // A spread such as `{...f, k -> v}` still gives an unsupported `Join`.
    const listed =
      isFunction(l, 'List') ||
      (isSymbol(l) && lookup(l.symbol)?.binding.known === true);
    const pairs = !listed
      ? dictionaryPairs(l)
      : isEmptyList(l)
        ? []
        : knownElements.get(value(l)!);
    if (pairs === undefined)
      decline(
        e,
        '`DictionaryFrom` of a list whose elements are not known when the code is emitted'
      );
    // BoxedDictionary enumerates Object.keys: array indices first in
    // ascending order, then other keys in insertion order, last value wins.
    const fields: Record<string, V> = Object.create(null);
    for (const p of pairs) {
      const kv = knownElements.get(p);
      if (kv === undefined || kv.length !== 2)
        decline(e, '`DictionaryFrom` of an element that is not a pair');
      const c = b.constants.get(kv[0]);
      const key = typeof c === 'string' ? c : cx.known(kv[0]);
      if (key === undefined)
        decline(
          e,
          '`DictionaryFrom` of a pair whose key is not a string known when the code is emitted'
        );
      if (typeof c !== 'string') cx.readKnown(kv[0]);
      fields[key] = kv[1];
    }
    return records.dictionaryOf(e, Object.keys(fields), Object.values(fields));
  };

  /** `ParallelLoop(body, Element(x, coll), …)`: the `Loop` of the same
   *  operands, whose passes run in order, as the interpreter runs them. It
   *  declines a body that assigns a name declared outside it other than
   *  with `AddTo`, a `Break` or a `Continue` of the loop, and (`program()`)
   *  a program with a draw or a random frame: the interpreter runs each
   *  pass in a frame of its own, which compiled code does not have. */
  let parallel: Fn | undefined;
  // Only positional selections can contribute to an outer accumulator.
  // A predicate would read the very list the passes are accumulating.
  let parallelLists = new Map<V, string>();
  const parallelLoop = (e: Fn, want: boolean): undefined => {
    const outer = outerWrite(e.ops[0], new Set());
    if (outer !== undefined)
      decline(
        e,
        `a parallel for whose body assigns \`${outer}\`, declared outside it (parallel-outer-write): only \`AddTo\` adds to such a variable`
      );
    if (jumps(e.ops[0]) !== 0)
      decline(e, 'a `Break` or a `Continue` of a parallel for (parallel-exit)');
    parallel ??= e;
    const previous = parallelLists;
    parallelLists = new Map();
    for (const frame of frames)
      for (const [name, binding] of frame.names)
        if (binding.role === 'list') parallelLists.set(binding.v, name);
    try {
      return loop(e, want, can.hostProgram);
    } finally {
      parallelLists = previous;
    }
  };

  /** A name declared outside `x` that `x` writes with `Assign`: a name of
   *  `inner`, a local of a `Block`, an index of a clause and a parameter
   *  of a function literal in `x` are declared inside. */
  const outerWrite = (
    x: Expression,
    inner: ReadonlySet<string>
  ): string | undefined => {
    if (!isFunction(x)) return undefined;
    const names = new Set(inner);
    if (x.operator === 'Function')
      for (const p of x.ops.slice(1)) {
        const n = parameterName(p);
        if (n !== undefined) names.add(n);
      }
    for (const c of x.ops)
      if (isFunction(c, 'Element'))
        for (const n of patternNames(c.ops[0])) names.add(n);
    if (x.operator === 'Assign') {
      const t = x.ops[0];
      for (const n of isFunction(t, 'Tuple') ? t.ops : [t])
        if (isSymbol(n) && !names.has(n.symbol)) return n.symbol;
    }
    for (const op of x.ops) {
      if (x.operator === 'Block' && isFunction(op, 'Declare'))
        for (const n of patternNames(op.ops[0])) names.add(n);
      const w = outerWrite(op, names);
      if (w !== undefined) return w;
    }
    return undefined;
  };

  /** `i` draws from the random frame that it runs in. */
  const drawSite = (i: Instr): boolean =>
    (i.k === 'op' && (i.op === 'draw' || i.op === 'shuffle')) ||
    (i.k === 'region' && (i.op === 'choice' || i.op === 'sample'));

  /** Whether the region `r` draws or holds a random frame. */
  const draws = (r: Region): boolean =>
    r.body.some(
      (i) =>
        drawSite(i) ||
        (i.k === 'region' && (i.op === 'seeded' || i.op === 'choice.seeded')) ||
        regionsOf(i).some(draws)
    );

  /** The number of draw sites of the instructions `is` that are outside the
   *  random frames that `is` holds; `Infinity` when `is` has another effect
   *  (a read of a `vars` name, a call of an effectful function), a draw in
   *  a loop or in a per-element body (`repeated`), or a frame of more than
   *  one site. A frame of one site evaluated once starts its draws at its
   *  seed and makes the interpreter's draws, so its values depend only on
   *  the values that it reads: `WithRandomSeed(7, RandomChoice([0, 1), 4N))`
   *  is a function of `N`. The other frames are those of the warning
   *  `seeded-draw-order` (`seededWarnings()` of `index.ts`), whose draws can
   *  differ from the interpreter's. */
  const drawSites = (is: readonly Instr[], repeated = false): number =>
    is.reduce((n, i) => {
      if (i.k === 'region' && i.op === 'seeded')
        return drawSites(i.regions[0].body) <= 1 ? n : Infinity;
      const own =
        effect(i) !== 'effectful' ? 0 : drawSite(i) && !repeated ? 1 : Infinity;
      const inner = repeated || i.k === 'loop' || i.k === 'region';
      return regionsOf(i).reduce(
        (m, r) => m + drawSites(r.body, inner),
        n + own
      );
    }, 0);

  /** The interpreter stops at the shortest list. Materializing each source
   *  in full must not consume extra draws from an enclosing random frame.
   *  A single draw site in its own seeded frame, such as a seeded shuffle,
   *  has the same isolation as in a stored value. */
  const readToShortest = <T>(e: Fn, lower: () => T): T => {
    const before = b.changes();
    const start = b.current().body.length;
    const result = lower();
    if (
      b.changes() > before &&
      (facts(e).writes.size > 0 || drawSites(b.current().body.slice(start)) > 0)
    )
      decline(
        e,
        `\`${e.operator}\` of a list with an effect (the interpreter reads the lists up to the shortest)`
      );
    return result;
  };

  const cx: Lowering = {
    readToShortest,
    b,
    rows,
    inputBounds,
    frames,
    scopes,
    value,
    moved,
    initializer,
    listOperand,
    integerSource: (e) => objects.integerSource(e),
    passed,
    scalar,
    searchText,
    wholeRows,
    asMatrix,
    freeMatrix,
    rowsOfMatrix,
    withMaterializedMatrices,
    rowsParams,
    root,
    heldParams: new Set<V>(),
    integerResults: new Set<V>(),
    listValues: new Set<V>(),
    realLane,
    leastValues: new Map<V, number>(),
    pointResults: new WeakSet(),
    integerExtrema: new Set<V>(),
    handlerTypes: new Map(),
    handled,
    appliedParams: new WeakMap(),
    realParams,
    staticType,
    revokeReal,
    typeTests,
    sumTests,
    bound,
    listed: new Map(),
    trackListed,
    closures: new Map(),
    known: (v) => {
      // A subject that is not a constant, which a kept constant could make
      // known (a constant subject is decided in every lowering).
      if (!strings.keep && knowable.has(v)) strings.seen = true;
      return knownString(v);
    },
    mayHoldKnown: (v) => knowable.add(v),
    keepsStrings: strings.keep,
    engineArgument: (op) => engineArgument(op),
    fieldFunction: (x) => fieldFunction(x),
    readsLate: (op) =>
      can.fullRuntime &&
      (isFunction(op, 'Function') || helperOf(op) !== undefined),
    recordStores: () => recordStores(),
    keepKnown,
    holdKnown: (v, value, place) => knownStrings.set(v, { value, place }),
    readKnown,
    rowLengths,
    rowsElementLane: (t) => {
      const lane = rowsElementLane(t, can.complex ? 'complex' : 'real');
      // The bigint mode computes no real: rows of integers only.
      return can.numbers === 'bigint' && lane === 'real' ? undefined : lane;
    },
    rowsElements,
    rowWidths,
    preserveRows,
    rowCounts,
    rowsLaneOf,
    at,
    apply,
    type,
    constant,
    nonnegative: (v) => nonnegative(v),
    positive: (v) => positive(v),
    matrixValues,
    inputLengths,
    branch,
    withFrame,
    region,
    list,
    isLibrary,
    reachBody,
    canReuseValue: (e) => e.isPure && facts(e).writes.size === 0,
    free,
    stateOf,
    stateWrite: (e, name) => stateWrite(e, name),
    // `records` is made after this context, before any lowering.
    pack: (e, values) => records.make(e, values),
    field: (e, r, k) => records.field(e, r, k),
    // A `List()` of the program is held as written (`literalListed()`).
    emptyList: (e, lane) =>
      isEmptyList(e)
        ? literalListed(e as Fn, [], emptyList(e, lane))
        : emptyList(e, lane),
    listedByConstructor: (e, op, v, effects) =>
      listedByConstructor(e, op, v, effects),
    widen,
    wide: can.complex ? 'complex' : 'real',
    can,
    fold: options.fold !== false,
    budget: options.iterationBudget,
    unrollSums: options.unrollSums ?? 0,
    unrollBuilds: options.unrollBuilds ?? 0,
    attempted: options.attempted ?? (() => {}),
    numberOf,
    attempt: (f, accept, refund) => {
      const [nodes, begun] = [lowered, fns.begun()];
      const r = trial(() => f(() => lowered - nodes, NODE_LIMIT - nodes));
      if (r === undefined || !accept(r)) {
        // A function lowered in the attempt is called again by the loop.
        if (fns.begun() === begun) {
          lowered = nodes;
          refund();
        }
        return undefined;
      }
      r.body.forEach((i) => b.emit(i));
      return r.yields[0];
    },
    tuples,
    knownElements,
    tupleProofs: new Map(),
    bodies,
  };
  const lists = listLowering(
    cx,
    can.fullRuntime ? (e, a, c): V => matrices.productOf(e, a, c) : undefined
  );
  const matrices = matrixLowering(cx, lists);
  const data = dataLowering(cx, lists, matrices.kernelMatrix);
  const colors = colorLowering(cx);
  // On GLSL, the records of a nominal tuple type of two to four numbers
  // (vectors), in the default mode as for the arrays below.
  const records = recordLowering(cx, (op, d): V | undefined =>
    objects.recordList(op, d, lists)
  );
  const { integral, numericDerivative, elementLeaves } = calculusLowering(
    cx,
    lists,
    options,
    {
      facts,
      trial,
      rowNode,
      closedForm,
      divisors,
      numbers,
      inputShape: (t) => inputIR(t)?.shape,
      boundName: (n) => lookup(n) !== undefined,
      localName: (n) => (lookup(n)?.binding.role ?? 'input') !== 'input',
      libraryName: (n) => held(n)?.library === true,
    }
  );
  const matches = matchLowering(cx, records);
  const protocols = protocolLowering(cx);
  // The program reads or makes an enclosure (`Program.valueKinds`).
  let enclosure = false;
  const enclosures = enclosureLowering(cx, () => (enclosure = true));
  // The mutable arrays of the engine (`lower-arrays.ts`): JavaScript in the
  // default mode, and the read of an input on GLSL. The function literals
  // that are operands, where a read or a store declines, are found at the
  // first read or store.
  let callbackSites: ReturnType<typeof callbackScan> | undefined;
  const arrays = arrayLowering(
    cx,
    lists,
    records,
    () =>
      (callbackSites ??= callbackScan(
        root,
        userBinding,
        namedUser,
        directTests
      )),
    colors
  );

  const objects = objectLowering(cx, arrays);
  const fns = functionLowering(
    cx,
    lists,
    records,
    objects.objectList,
    assumption,
    lengths
  );
  const {
    local,
    asRecordType,
    assign,
    addTo,
    replaceAt,
    listCopy,
    copyRows,
    ownsRows,
    listLocal,
    emptyListKind,
    rebuiltOnly,
    wholeLocal,
  } = assignmentLowering(cx, {
    options,
    wide,
    arrays,
    colors,
    lists,
    records,
    lookup,
    writable,
    stageWrite,
    writesList,
    knownElements,
    spanWalk,
    accumulator: (v) => parallelLists.get(v),
    requireListed(e, v) {
      // A host list is passed as an array. For a user function, track the
      // materialization of every call, just as for a host callback.
      if (cx.inFunction === undefined && b.isEntryParam(v)) return;
      if (!cx.trackListed)
        throw new NeedsListed(text(e), 'a selection write', e.operator);
      if (!fullyListed(listedOf(cx, v)))
        decline(
          e,
          'a selection write requires a materialized list (use ListFrom)'
        );
    },
    isEmptyList,
    emptyKnown,
    emptyList,
    integerSet: (x) => integerSet(x),
    tuple,
    tupleValues: (e, targets, v) =>
      destructure(e, targets, v).map(([, part]) => part),
    fieldPlace: objects.place,
  });

  /** The result of the entry, `v` or its parts: a row at an index known at
   *  run time declines, since out of range it is a list of no element where
   *  the interpreter gives `Missing`. */
  const result = <T extends V | V[]>(v: T): T => {
    for (const x of Array.isArray(v) ? v : [v])
      if (rowLength(x) !== undefined)
        decline(root, 'a row at an index known at run time as the result');
    return v;
  };

  /** The program of the entry `f`, refused when an input that it reads has
   *  no type at any occurrence (`seen`, `typed`). A decline of the lowering
   *  is thrown as it is. */
  const program = (f: () => V | V[]): Program => {
    const p = b.program(f);
    if (failure) {
      // RuntimeError produces an inspectable value in Epsil. A throw
      // agrees only at the result boundary. Check before any pass
      // can erase an unused result or inline a call.
      const site = failure;
      const nested = new Set<string>();
      const failing = new Set<string>();
      const entry = entryOf(p);
      for (const g of p.functions) {
        const visit = (r: Region, tail: boolean): void => {
          for (const i of r.body) {
            const last = tail && i === r.body.at(-1) && r.yields.length === 1;
            const returns = (outs: V[]) =>
              last && outs.length === 1 && outs[0] === r.yields[0];
            if (i.k === 'op' && i.op === 'terminal.error') {
              if (!last || i.out !== r.yields[0])
                decline(site, 'a runtime error inside another computation');
              failing.add(g.name);
            }
            if (i.k === 'call' && (g !== entry || !returns(i.outs)))
              nested.add(i.fn);
            for (const sub of regionsOf(i))
              visit(sub, i.k === 'if' && returns(i.outs));
          }
        };
        visit(g.body, true);
      }
      for (const name of failing)
        if (nested.has(name))
          decline(
            site,
            'a call that can return a runtime error inside another computation'
          );
    }
    const closed = entryOf(p).body.params.length === 0 && !hosts.length;
    // Numeric inputs cannot introduce a host variant, even as a field.
    const numericInputs = entryOf(p).body.params.every(
      (v) => isSubLane(type(v).lane, 'real') || rowsElements.has(v)
    );
    matches.checkFields(closed, !hosts.length && numericInputs);
    checkDividends(p, remainders, realLane);
    fns.checkAssumed(root, p.functions);
    fns.checkCharacterLists(root, p.functions);
    lists.checkMachineValues(p, exactSources);
    lists.checkGuards(p, (i) => effect(i) === 'effectful');
    const parallelKind =
      parallel?.operator === 'ParallelLoop'
        ? 'parallel for'
        : 'parallel comprehension';
    if (parallel !== undefined && p.functions.some((g) => draws(g.body)))
      decline(
        parallel,
        `a ${parallelKind} in a program that draws or has a random frame: the interpreter runs each pass in a random frame of its own`
      );
    const names = [...seen].filter((name) => !typed.has(name));
    if (names.length > 0) throw new UntypedInputs(names);
    // A function that holds a literal over the record and is on a cycle
    // of calls can be entered again between the store of a slot and the
    // call of the host that applies the literal (CE-1988). The cycle is of
    // user functions: the functions of one user function (one per lane of
    // its arguments) count as one, since they store the same slots.
    if (recordSlots.length > 0) {
      const cyclic = recursiveFunctions(p.functions, 'source');
      const store = (r: Region): Expression | undefined => {
        for (const i of r.body) {
          const x =
            i.k === 'op' && i.op === 'slots.store'
              ? storeSites.get(i.out)
              : regionsOf(i).reduce<Expression | undefined>(
                  (y, s) => y ?? store(s),
                  undefined
                );
          if (x !== undefined) return x;
        }
        return undefined;
      };
      for (const g of p.functions) {
        const x =
          g.source !== undefined && cyclic.has(g.source)
            ? store(g.body)
            : undefined;
        if (x !== undefined)
          decline(
            x,
            `a function literal that reads a name of the compiled code, given in the function \`${g.source ?? g.name}\`, which is on a cycle of calls: the function can be entered again before the host applies the literal (the record of compiled code holds one value of each local)`
          );
      }
    }
    if (parallel !== undefined && recordSlots.length > 0)
      decline(
        parallel,
        `a ${parallelKind} in a program that gives the host a function literal that reads \`${recordSlots[0].name}\`, a local of the compiled code (the record of compiled code)`
      );
    objects.check(p, assigns.length, closed);
    const used = arrays.use();
    if (used !== undefined) {
      // An array is a reference of the engine, which a pool loop and the
      // result of the code do not hold (spec section 10.6).
      if (parallel !== undefined)
        decline(parallel, `an array in a ${parallelKind}`);
      if (
        entryOf(p).literal !== true &&
        used.makers.length > 0 &&
        used.names.some(({ definition }) => !definition.isConstant)
      )
        decline(
          root,
          'an expression with an array allocation and a mutable array binding'
        );
      // The value of an assigned variable after the body is not a result
      // of the code: `run()` writes it to the engine (`assigningRun()`).
      const results = entryOf(p).results;
      if (results.slice(0, results.length - assigns.length).some(holdsArray))
        decline(
          root,
          'an array as the result of the compiled code, alone or in a record or a list (the result holds no reference of the engine)'
        );
    }
    return {
      ...p,
      inputs,
      ...(inputBounds.size > 0 ? { inputBounds } : {}),
      ...(enclosure ? { valueKinds: ['enclosure'] } : {}),
      ...(assigns.length > 0 ? { assigns } : {}),
      ...(stagedAssignments ? { stagedAssignments: true as const } : {}),
      ...(hosts.length > 0 ? { hosts } : {}),
      ...(recordSlots.length > 0
        ? {
            record: {
              slots: recordSlots,
              literals: [...recordLiterals.keys()].map((k) => engineValues[k]),
            },
          }
        : {}),
      ...(used !== undefined ? { arrays: used } : {}),
    };
  };
  // The names of the scope of the compilation that a root function literal
  // assigns (`assignedNames()`).
  let assigns: Assigned[] = [];
  let stagedAssignments = false;
  // The functions of the host that the program calls (`hostCall()`).
  const hosts: HostCall[] = [];
  // The function values that the code gives to a function of the host
  // (`engineArgument()`), by the index of `IRType.engine`.
  const engineValues: Expression[] = [];
  // The symbol must read the very definition that nameValue will
  // capture. A constant local can have a different value per activation,
  // and a constant expression can still read a live variable.
  const callbackConstant = (x: Expression & { symbol: string }): boolean => {
    const d = x.valueDefinition;
    if (
      !d?.isConstant ||
      isActivatedDefinition(d) ||
      d !== resolvedValueDefinition(x) ||
      held(x.symbol)?.definition !== d ||
      isSymbolicCompileInput(x.symbol) ||
      options.vars?.includes(x.symbol) ||
      referencesInForce()?.has(x.symbol)
    )
      return false;
    const v = d.value;
    return (
      isNumber(v) && v === d.storedValue && v.im === 0 && Number.isFinite(v.re)
    );
  };
  /** Whether the function literal `f` reads only its parameters, the library
   *  and the constants of `callbackConstant()`, so that a field of a record
   *  can hold it: a record does not carry captures. */
  const closedLiteral = (f: Fn): boolean => {
    const params = f.ops
      .slice(1)
      .map((p) => (isFunction(p, 'Typed') ? p.op1 : p).valueDefinition);
    return (
      isLibrary(f) &&
      f.isValid &&
      f.type.type !== 'error' &&
      functionLiteralReturnMarker(f) === undefined &&
      f.op1.isPure &&
      params.every((d) => d !== undefined) &&
      readsOnlyAllowedNames(ce, f.op1, new Set(params), callbackConstant)
    );
  };
  /** `Lowering.fieldFunction()`. */
  const fieldFunction = (x: Expression): V | undefined => {
    if (!isSymbol(x)) return undefined;
    const held = heldFunction(x, x.symbol);
    if (held === undefined) return undefined;
    if (!isFunction(held.argument, 'Function') || !closedLiteral(held.argument))
      decline(
        x,
        `a field of a record that holds the function \`${x.symbol}\`, which is not a function literal that reads only its parameters, the library and numeric constants, and binds no other name`
      );
    return b.op('nothing', [], {
      lane: 'nothing',
      shape: [],
      engine: held.k,
    });
  };
  // A function parameter already carries the identity of its argument
  // in the specialization key. Lower the literal as a separate
  // function, so its parameters never see names in the calling frame.
  const callbackBinding = (e: Fn) => resolveCallback(e, e.operator, e.nops);
  /** The function value that the parameter `name` holds, when it is the
   *  parameter that the head of `e` (or the symbol `e`) names. */
  const heldFunction = (e: Expression, name: string) => {
    if (!can.fullRuntime || !e.valueDefinition) return undefined;
    const binding = lookup(name)?.binding;
    if (binding?.parameter !== e.valueDefinition) return undefined;
    const k = type(binding.v).engine;
    return k === undefined
      ? undefined
      : {
          k,
          v: binding.v,
          argument: engineValues[k],
          helper: binding.helper,
        };
  };
  /** The local function that the symbol `op` names. */
  const helperOf = (op: Expression) =>
    isSymbol(op) ? heldFunction(op, op.symbol)?.helper : undefined;
  /** The captures of the local function `helper` at the call or at the
   *  argument `e`. */
  const helperCaptures = (
    e: Expression,
    helper: NonNullable<Binding['helper']>
  ): Capture[] => {
    const captures = capturesOf(helper.literal, helper.owner);
    return typeof captures === 'string'
      ? decline(e, `a local function that reads ${captures}`)
      : captures;
  };
  /** The local function `helper`, named by `e`, as the argument of a call
   *  (`functionArgument()`). */
  const helperArgument = (
    e: Expression,
    helper: NonNullable<Binding['helper']>
  ): V => {
    const captures = helperCaptures(e, helper);
    const v = b.newValue({
      lane: 'nothing',
      shape: [],
      engine: indexOfValue(helper.literal),
    });
    b.emit({ k: 'op', out: v, op: 'nothing', args: [] });
    if (captures.length > 0) cx.closures.set(v, captures);
    return v;
  };
  /** The key of a literal called through a parameter of a declared function
   *  type that narrows the types of its parameters (`callbackTypes()`). */
  const typedKeys = new Map<Fn, Map<string, { readonly callback: Fn }>>();
  /** The type that the function `f` states for its parameter `i`. */
  const statedParameter = (f: Expression, i: number): Type | undefined => {
    if (
      isFunction(f, 'Function')
        ? !isFunction(f.ops[i + 1], 'Typed')
        : f.operatorDefinition?.inferredSignature === true
    )
      return undefined;
    const t = isFunction(f)
      ? f.type.type
      : (f.operatorDefinition?.signature?.type ?? f.type.type);
    return typeof t === 'object' && t.kind === 'signature'
      ? (t.args?.[i]?.type ?? t.variadicArg?.type)
      : undefined;
  };
  /** The types that the interpreter checks the arguments of a call against,
   *  where the head of the call is the parameter `head`, which holds `f`: of
   *  the declared type of `head` and of the type that `f` states, the
   *  narrower one, or `undefined` where neither states one. */
  const callbackTypes = (
    head: Expression,
    f: Expression,
    arity: number
  ): (Type | undefined)[] => {
    const t = head.valueDefinition!.type.type;
    const formal =
      typeof t === 'object' && t.kind === 'signature' ? t : undefined;
    if (
      formal !== undefined &&
      (formal.args?.length !== arity ||
        formal.optArgs !== undefined ||
        formal.variadicArg !== undefined)
    )
      decline(
        head,
        `a call with ${arity} arguments of a parameter of type \`${engineTypeToString(t)}\``
      );
    const own = f.type.type;
    const result =
      typeof own === 'object' && own.kind === 'signature'
        ? own.result
        : undefined;
    if (
      formal !== undefined &&
      result !== undefined &&
      !isUntyped(result) &&
      !isUntyped(formal.result) &&
      !isSubtype(result, formal.result) &&
      !isSubtype(formal.result, result)
    )
      decline(
        head,
        `a function of the result type \`${engineTypeToString(result)}\` for a parameter of type \`${engineTypeToString(t)}\``
      );
    return Array.from({ length: arity }, (_, i) => {
      const a = formal?.args?.[i].type;
      const c = statedParameter(f, i);
      if (a === undefined || isUntyped(a)) return c;
      if (c === undefined || isUntyped(c) || isSubtype(a, c)) return a;
      if (isSubtype(c, a)) return c;
      return decline(
        head,
        `a function whose parameter of type \`${engineTypeToString(c)}\` is called through a parameter of type \`${engineTypeToString(t)}\``
      );
    });
  };
  /** The call `e` through a parameter that holds a named function, as the
   *  call of that function (`f(x)` as `sin(x)` or as `rk4(x)`), which has the
   *  signature, the result and the dependencies of any call of it. */
  const namedCall = (e: Fn): Fn | undefined => {
    const f = heldFunction(e, e.operator)?.argument;
    if (f === undefined || !isSymbol(f) || f.operatorDefinition === undefined)
      return undefined;
    // The interpreter does not check an argument against an inferred
    // signature (a list at a parameter read by the pattern `(x, y)`), so the
    // function is called as its literal (`resolveCallback()`), when the
    // literal needs no more than its arguments.
    const own = f.operatorDefinition.inferredSignature
      ? namedUser(f)?.literal
      : undefined;
    if (
      own !== undefined &&
      own.nops === e.nops + 1 &&
      functionLiteralReturnMarker(own) === undefined &&
      capturesOf(own).length === 0
    )
      return undefined;
    const call = ce.function(f.symbol, [...e.ops]);
    if (
      !isFunction(call, f.symbol) ||
      call.operatorDefinition !== f.operatorDefinition ||
      // The canonical form supplies the arguments that have a default.
      call.nops < e.nops ||
      e.ops.some((x, i) => x !== call.ops[i])
    )
      return undefined;
    // The function that has the parameter was scanned without its argument
    // (`assignedNames()`): it does not return a variable that the argument
    // writes, and two equal calls of the parameter share one value
    // (`facts()`), also with a write between them.
    const user = userBinding(call);
    const state = user && stateOf(user.key).uses[0];
    if (state !== undefined)
      decline(
        e,
        `a call through a parameter of \`${f.symbol}\`, which reads or writes \`${state.name}\`, a variable of the engine that the program assigns`
      );
    // The call checks each argument against the type that the function
    // states. A narrower type of the parameter that holds it is checked
    // here, where it is one of numbers: the lane of an argument does not
    // show it.
    callbackTypes(e, f, e.nops).forEach((t, i) => {
      if (
        t !== undefined &&
        isSubtype(t, 'number') &&
        !isSubtype('real', t) &&
        t !== statedParameter(f, i)
      )
        decline(
          e.ops[i],
          `an argument of the function \`${f.symbol}\`, called through a parameter that requires \`${engineTypeToString(t)}\``
        );
    });
    const places = readers.get(e);
    if (places !== undefined) readers.set(call, places);
    return call;
  };
  const resolveCallback = (e: Expression, name: string, arity: number) => {
    const held = heldFunction(e, name);
    if (held === undefined) return undefined;
    const { k, v, argument, helper } = held;
    const refused = uncallable.get(k);
    if (refused !== undefined)
      decline(
        e,
        `a call of parameter \`${name}\` without a closed, unannotated function of matching arity: it reads ${refused}`
      );
    // A declared function has a fixed operator binding. A variable
    // holding a function could be rebound before the call.
    const named = isSymbol(argument) ? namedUser(argument) : undefined;
    const current = isSymbol(argument)
      ? ce.lookupDefinition(argument.symbol)
      : undefined;
    const literal = !isSymbol(argument)
      ? argument
      : named?.key === argument.operatorDefinition &&
          current !== undefined &&
          'operator' in current &&
          current.operator === named?.key &&
          argument.operatorDefinition?.inferredSignature
        ? named?.literal
        : undefined;
    // A result annotation is not discarded.
    if (
      !isFunction(literal, 'Function') ||
      functionLiteralReturnMarker(literal) !== undefined ||
      literal.nops !== arity + 1 ||
      !literal.ops
        .slice(1)
        .every((p) => (isFunction(p, 'Typed') ? p.op1 : p).valueDefinition) ||
      (named !== undefined && capturesOf(literal).length !== 0)
    )
      decline(
        e,
        `a call of parameter \`${name}\` without a closed, unannotated function of matching arity`
      );
    if (isSymbol(argument)) b.captures.add(argument.symbol);
    if (helper !== undefined)
      return {
        key: literal,
        literal,
        // Read after the arguments, which can write a captured name.
        captures: () => helperCaptures(e, helper),
        callback: literal.ops
          .slice(1)
          .map((_, i) => statedParameter(literal, i)),
      };
    const callback = callbackTypes(e, literal, arity);
    let key: object = literal;
    if (callback.some((t, i) => t !== statedParameter(literal, i))) {
      const types = callback
        .map((t) => (t === undefined ? '' : engineTypeToString(t)))
        .join(', ');
      const keys = typedKeys.get(literal) ?? new Map();
      typedKeys.set(literal, keys);
      if (!keys.has(types)) keys.set(types, { callback: literal });
      key = keys.get(types)!;
    }
    const captures = cx.closures.get(v);
    return {
      key,
      literal,
      captures: captures && (() => captures),
      callback,
    };
  };
  // Why a call of a function value declines, by its index: the name that it
  // reads and that a call cannot pass (`capturesOf()`).
  const uncallable = new Map<number, string>();
  // The function values given to a user function only, which the engine was
  // not checked to hold (`engineArgument()`), and, in a lowering with
  // `hostFunctions`, why it does not hold each of the others.
  const callOnly = new Set<number>();
  const notHeld = new Map<number, Decline>();
  // The index of such a value, not the one of the same function where the
  // engine holds it: a callee lowered for one is not called with the other.
  const notHeldIndex = new Map<Expression, number>();
  /** The captures of the function literal `f`, with their values here
   *  (`Lowering.closures`; CE-3496), or the name that `f` reads and that a
   *  call cannot pass. `f` reads the names that it binds, the library, the
   *  user functions that it calls, the constants of `callbackConstant()`,
   *  and the locals and parameters of the code around it, its captures. A
   *  capture is a parameter of the code of `f`, so a write of one declines
   *  as a write of a parameter does. `owner`: the frame of the block where
   *  `f` is a local function, called from a frame inside it. */
  const capturesOf = (f: Fn, owner?: Frame): Capture[] | string => {
    if (capturing.has(f)) return `itself, through another local function`;
    capturing.add(f);
    // A name is the one of the block of the local function, also where the
    // call is in a frame that binds that name again.
    const inner =
      owner === undefined ? [] : frames.splice(frames.indexOf(owner) + 1);
    try {
      return capturesIn(f);
    } finally {
      frames.push(...inner);
      capturing.delete(f);
    }
  };
  const capturing = new Set<Fn>();
  const capturesIn = (f: Fn): Capture[] | string => {
    const library = ce.contextStack[0]?.lexicalScope.bindings;
    const around = f.ops[0].localScope?.parent ?? f.localScope?.parent;
    const ambient = callerScopeOf(ce);
    // The definition of the name `n` in a scope of the code around `f`.
    const local = (n: string): object | undefined => {
      for (let s: Scope | null | undefined = around; s; s = s.parent) {
        if (chainContains(ambient, s)) return undefined;
        const d = s.bindings.get(n);
        if (d !== undefined) return 'value' in d ? d.value : d.operator;
      }
      return undefined;
    };
    const own = new Set<object>();
    const ownNames = new Set<string>();
    const bind = (x: Expression): void => {
      if (isDictionary(x)) x.values.forEach(bind);
      if (!isFunction(x)) return;
      for (const [n, b] of x.localScope?.bindings ?? []) {
        const d = 'value' in b ? b.value : b.operator;
        // A scope of `f` can hold the binding of a name around `f`.
        if (local(n) === d) continue;
        own.add(d);
        ownNames.add(n);
      }
      if (x.operator === 'Function')
        for (const p of x.ops.slice(1)) {
          const n = isFunction(p, 'Typed') ? p.op1 : p;
          if (!isSymbol(n)) continue;
          ownNames.add(n.symbol);
          if (n.valueDefinition) own.add(n.valueDefinition);
        }
      x.ops.forEach(bind);
    };
    bind(f);
    const captured = new Map<object, Capture>();
    // The name `x.symbol`, or the head of the call `x`, when it is refused.
    const name = (x: Expression, n: string): string | undefined => {
      const d = x.valueDefinition ?? x.operatorDefinition;
      if (d === undefined ? ownNames.has(n) : own.has(d)) return undefined;
      const there = local(n);
      if (there !== undefined && (d === undefined || there === d)) {
        if (captured.has(there)) return undefined;
        const known = lookup(n)?.binding;
        const engine = known && type(known.v).engine;
        if (engine !== undefined) {
          const holds = (v: V): boolean =>
            engineValues[type(v).engine ?? -1] === f ||
            (cx.closures.get(v) ?? []).some((c) => holds(c.v));
          if (holds(known!.v))
            return `\`${n}\`, a function that holds this function`;
          captured.set(there, {
            name: n,
            definition: there,
            op: x,
            v: known!.helper ? helperArgument(x, known!.helper) : known!.v,
          });
          return undefined;
        }
        if (
          !isSymbol(x) ||
          (known === undefined
            ? !(
                cx.inFunction === undefined &&
                isFunction(root, 'Function') &&
                root.ops.some(
                  (p) =>
                    (isFunction(p, 'Typed') ? p.op1 : p).valueDefinition ===
                    there
                )
              )
            : type(known.v).lane === 'nothing')
        )
          return `\`${n}\`, a local that the code does not hold`;
        captured.set(there, {
          name: n,
          definition: there,
          op: x,
          v: value(moved(x))!,
        });
        return undefined;
      }
      const system = library?.get(n);
      if (isFunction(x) && isLibrary(x)) return undefined;
      if (
        system !== undefined &&
        ('value' in system
          ? system.value === x.valueDefinition
          : system.operator === x.operatorDefinition)
      )
        return undefined;
      if (isFunction(x) && userBinding(x) !== undefined) return undefined;
      // A user function given to a function that the body calls.
      if (isSymbol(x) && d === x.operatorDefinition && namedUser(x))
        return undefined;
      if (isSymbol(x) && callbackConstant(x)) return undefined;
      return `\`${n}\`, a name of the program`;
    };
    const seen = new Set<Expression>();
    const read = (x: Expression): string | undefined => {
      if (seen.has(x)) return undefined;
      seen.add(x);
      if (isSymbol(x)) return name(x, x.symbol);
      const parts = isFunction(x) ? x.ops : isDictionary(x) ? x.values : [];
      return parts.reduce<string | undefined>(
        (r, y) => r ?? read(y),
        isFunction(x) ? name(x, x.operator) : undefined
      );
    };
    return read(f) ?? [...captured.values()];
  };
  const indexOfValue = (op: Expression): number => {
    const k = engineValues.findIndex(
      (x) =>
        x === op ||
        (isSymbol(x) &&
          isSymbol(op) &&
          x.symbol === op.symbol &&
          x.valueDefinition === op.valueDefinition &&
          x.operatorDefinition === op.operatorDefinition)
    );
    return k < 0 ? engineValues.push(op) - 1 : k;
  };
  /** The function literal or the named function `f`, the argument of a call
   *  of a user function or of a protocol method. The call specializes the function for `f`, so
   *  the code holds no function value: the value names `f` and its captures.
   *  When it reaches a function of the host, the program is lowered again
   *  with `hostFunctions`, and `f` is also given as `hostArgument()` gives
   *  it. */
  const functionArgument = (f: Expression): V => {
    let given: V | undefined;
    let k = indexOfValue(f);
    if (hostFunctions) {
      const pending = pendingStores.length;
      try {
        given = hostArgument(f);
      } catch (error) {
        if (!(error instanceof Decline) || error instanceof LowerAgain)
          throw error;
        pendingStores.length = pending;
        k = notHeldIndex.get(f) ?? engineValues.push(f) - 1;
        notHeldIndex.set(f, k);
        notHeld.set(k, error);
      }
    } else callOnly.add(k);
    const captures = isFunction(f) ? capturesOf(f) : [];
    if (typeof captures === 'string') uncallable.set(k, captures);
    const t: IRType = { lane: 'nothing', shape: [], engine: k };
    if (typeof captures === 'string' || captures.length === 0)
      return given ?? b.op('nothing', [], t);
    // A value of its own: the captures are those of this call.
    const v = b.newValue(t);
    b.emit({ k: 'op', out: v, op: 'nothing', args: [] });
    cx.closures.set(v, captures);
    return v;
  };
  // The definitions of the system scope (`engineArgument()`), made once.
  let libraryDefinitions: Set<object> | undefined;
  // The record of compiled code (CE-1988, `recordLiteral()`): its slots,
  // and the literals given over it, by their index of `IRType.engine`, with
  // the names that each one reads and the slots that it writes.
  const recordSlots: RecordSlot[] = [];
  const recordLiterals = new Map<
    number,
    { names: readonly string[]; written: readonly number[] }
  >();
  // The stores of the record that wait for the call that the literal is an
  // argument of (`recordStores()`): the slot and the binding of the name.
  const pendingStores: { slot: number; binding: Binding; op: Expression }[] =
    [];
  // The literal of each store of the record, by its value (`program()`).
  const storeSites = new Map<V, Expression>();
  /** `Lowering.recordStores()`: before the arguments of a call are lowered,
   *  the function that emits the stores of the record of compiled code
   *  that their literals registered (`recordLiteral()`), in their order,
   *  after the last argument and immediately before the call. */
  const recordStores = (): (() => void) => {
    const from = pendingStores.length;
    return () => {
      for (const { slot, binding, op } of pendingStores.splice(from))
        storeSites.set(
          b.op(
            'slots.store',
            [b.constant(slot, 'integer'), binding.v],
            scalarType('real')
          ),
          op
        );
    };
  };

  /**
   * The function literal `op`, of the index `k` of `IRType.engine`, reads
   * the locals and parameters `captures` of the code (CE-1988;
   * `docs/COMPILATION-MODEL.md`, "Function values"): the code gives the
   * host a function value over the record of compiled code, one for the
   * program, which the code makes once when it is loaded. Each name gets a
   * slot of the record, and the code stores its value there after every
   * argument of the call that `op` is an argument of, immediately before
   * the call (`recordStores()`; no other argument writes a captured name).
   * A function that holds such a literal and is on a cycle of calls
   * declines (`program()`). A name that the
   * literal writes is a `let` local of the lane `real`, `integer` or
   * `boolean`, which the code reads back after the call of the host
   * `host` (`hostCall()`); a literal given to a user function or a
   * protocol method (no `host`) writes none. `hostCall()` checks that each
   * position of the host that the value reaches is declared `keeps: false`.
   * A literal in a body that is evaluated several times (a callback of
   * `Map`, the body of a `Sum`) declines: the record holds one value of
   * each local.
   */
  const recordLiteral = (
    op: Expression,
    k: number,
    captures: ReadonlyMap<object, { name: string; binding: Binding }>,
    host: Fn | undefined
  ): void => {
    const names = [...captures.values()].map((c) => c.name);
    const what = `a function value given to a function that reads \`${names.join('`, `')}\`, a name of the compiled code`;
    if (frames.some((f) => f.loop))
      decline(
        op,
        `${what}, in a body that is evaluated several times (a callback of \`Map\` or \`Filter\`, the body of a \`Sum\`): the record of compiled code holds one value of each local`
      );
    const call = host ?? readers.get(op)?.[0]?.[0];
    if (isFunction(call))
      for (const x of call.ops) {
        const w =
          x === op ? undefined : names.find((m) => facts(x).writes.has(m));
        if (w !== undefined)
          decline(op, `${what}, in a call whose other argument writes ${w}`);
      }
    const writes = facts(op).writes;
    const written: number[] = [...(recordLiterals.get(k)?.written ?? [])];
    for (const [def, { name, binding }] of captures) {
      const v = binding.v;
      const t = type(v);
      const mark = tuples.get(v);
      // Only a value of a reference lane: a real, an integer, a boolean or
      // a colour of one space, a tuple of reals or of integers (a point,
      // CE-2066), or a list of reals or integers or of points of them
      // (CE-2100), the locals that a compilation of the function
      // value by the host can read from the record (`recordLocal()`; the
      // option `references`). A local of another type would make the host
      // run the function on the interpreter.
      const plain =
        binding.role !== 'list' &&
        binding.parts === undefined &&
        binding.whole === undefined &&
        binding.known === undefined &&
        binding.rows === undefined &&
        binding.grid === undefined;
      const numbers =
        (t.lane === 'real' || t.lane === 'integer') && t.engine === undefined;
      const reference =
        plain &&
        ((t.shape.length === 0 &&
          mark === undefined &&
          (numbers ||
            t.lane === 'boolean' ||
            (t.lane === 'color' && unboxable(t, mark) === undefined))) ||
          (numbers && t.shape.length === 1 && mark === undefined) ||
          (numbers &&
            t.shape.length === 1 &&
            mark === 0 &&
            typeof t.shape[0] === 'number') ||
          (numbers &&
            t.shape.length === 2 &&
            mark === 1 &&
            typeof t.shape[1] === 'number'));
      if (!reference)
        decline(
          op,
          `${what}: \`${name}\` is of type \`${typeToString(t, mark ?? -1)}\`; the record of compiled code holds only a real, an integer, a boolean or a colour of one space, a point of reals, or a list of reals or of points of reals`
        );
      let lane: RecordSlot['written'];
      if (writes.has(name)) {
        if (
          (def as { _blockLocal?: boolean })._blockLocal !== true ||
          binding.role !== 'local'
        )
          decline(
            op,
            `${what}: the function writes \`${name}\`, a parameter of the compiled function, which the code does not rebind`
          );
        if (
          (binding.lane !== 'real' &&
            binding.lane !== 'integer' &&
            binding.lane !== 'boolean') ||
          t.shape.length > 0 ||
          binding.whole !== undefined ||
          binding.record !== undefined ||
          binding.color !== undefined ||
          binding.known !== undefined ||
          binding.rows !== undefined ||
          binding.grid !== undefined
        )
          decline(
            op,
            `${what}: the function writes \`${name}\`, a local of type \`${typeToString(t, mark ?? -1)}\`; the code reads back only a local of the lane real, integer or boolean`
          );
        if (host === undefined)
          decline(
            op,
            `${what}: the function writes \`${name}\`, and is given to a user function or a protocol method (the code reads a local back only after the call of the host that receives the literal)`
          );
        lane = binding.lane;
      }
      const slot: RecordSlot = {
        name,
        definition: def as BoxedValueDefinition,
        type: {
          ...t,
          shape: t.shape.map((n) =>
            typeof n === 'number' ? n : (cx.constant(n.v) ?? -1)
          ),
        },
        mark,
        ...(lane === undefined ? {} : { written: lane }),
      };
      let j = recordSlots.findIndex((x) => x.definition === def);
      if (j < 0) j = recordSlots.push(slot) - 1;
      else {
        const before = recordSlots[j];
        const number = (x: RecordSlot) =>
          x.type.shape.length === 0 &&
          x.mark === undefined &&
          (x.type.lane === 'real' || x.type.lane === 'integer');
        if (
          !(number(before) && number(slot)) &&
          typeToString(before.type, before.mark ?? -1) !==
            typeToString(slot.type, slot.mark ?? -1)
        )
          decline(
            op,
            `${what}: \`${name}\` is read with two types, \`${typeToString(before.type, before.mark ?? -1)}\` and \`${typeToString(slot.type, slot.mark ?? -1)}\``
          );
        if (lane !== undefined && before.written === undefined)
          recordSlots[j] = { ...before, written: lane };
      }
      pendingStores.push({ slot: j, binding, op });
      if (lane !== undefined && !written.includes(j)) written.push(j);
    }
    recordLiterals.set(k, { names, written });
  };

  /** `Lowering.engineArgument()`. `host`: the call of a function of the
   *  host whose argument `op` is (`hostCall()`); none for an argument of a
   *  user function or of a protocol method. */
  const engineArgument = (op: Expression, host?: Fn): V | undefined => {
    const helper = host === undefined ? helperOf(op) : undefined;
    if (helper !== undefined) return helperArgument(op, helper);
    return can.fullRuntime &&
      host === undefined &&
      (isFunction(op, 'Function') ||
        (isSymbol(op) &&
          op.operatorDefinition !== undefined &&
          lookup(op.symbol) === undefined &&
          options.vars?.includes(op.symbol) !== true &&
          isSubtype(op.type.type, 'function')))
      ? functionArgument(op)
      : hostArgument(op, host);
  };

  const hostArgument = (op: Expression, host?: Fn): V | undefined => {
    if (!can.fullRuntime) return undefined;
    const given = (n: string) =>
      lookup(n) !== undefined || (options.vars?.includes(n) ?? false);
    if (isSymbol(op)) {
      const known = lookup(op.symbol);
      if (known !== undefined) {
        const k = type(known.binding.v).engine;
        if (k === undefined) return undefined;
        if (host !== undefined) {
          if (callOnly.has(k))
            throw new NeedsHostFunctions(
              new Decline(
                op.symbol,
                'a function value given to a function of the host',
                undefined,
                undefined,
                op
              )
            );
          const error = notHeld.get(k);
          if (error !== undefined) throw error;
        }
        if (
          known.binding.parameter &&
          known.binding.parameter !== op.valueDefinition
        )
          decline(
            op,
            `a different binding of function parameter \`${op.symbol}\``
          );
        return known.binding.v;
      }
      if (given(op.symbol) || !isSubtype(op.type.type, 'function'))
        return undefined;
    } else if (!isFunction(op, 'Function')) return undefined;
    // The engine evaluates the function value when the host calls it, so
    // the function reads only what the engine holds: a binder of the
    // function (a parameter, a `let` local, an index) whose name the engine
    // does not also declare as an input, a library operator or a function
    // of the host, a constant or a name of the engine with a value (a
    // function value or a user function among them is read in turn, also
    // as the head of a call), and a variable of the engine that the
    // program assigns, which the code publishes before a call of the host
    // (`refreshState()`). Anything else declines: a parameter or a local of
    // the program, an input of the compilation (a name with no value, which
    // only the code holds), a call of such a name. The walk does not follow
    // scopes, so a binder of the name of an input declines too. On plain
    // JavaScript, a parameter or a local of the program that a function
    // literal reads is captured instead (`recordLiteral()`, CE-1988).
    const published = (n: string) =>
      assigns.some((s) => s.name === n) &&
      lookup(n)?.binding === frames[0].names.get(n);
    const library = (d: object): boolean => {
      if (libraryDefinitions === undefined) {
        libraryDefinitions = new Set();
        for (const x of ce.contextStack[0]?.lexicalScope.bindings.values() ??
          []) {
          if ('operator' in x) libraryDefinitions.add(x.operator);
          if ('value' in x) libraryDefinitions.add(x.value);
        }
      }
      return libraryDefinitions.has(d);
    };
    // A parameter or a local of the code that the literal `op` reads
    // (CE-1988): the name `n` of the definition `def`, bound in a scope of
    // the code around the literal, not in the scope that the compilation
    // was called in (an input, a variable of the engine), to a value that
    // the code holds (not a function value). The target of an `Assign` has
    // no definition: it is the first binding of the name around the
    // literal, unless the literal binds the name (`bound`).
    const captures = new Map<object, { name: string; binding: Binding }>();
    const around = isFunction(op, 'Function')
      ? op.ops[0].localScope?.parent
      : undefined;
    const ambient = callerScopeOf(ce);
    const capture = (
      n: string,
      def: object | undefined,
      bound: Set<string>
    ): boolean => {
      if (around == null || (def === undefined && bound.has(n))) return false;
      const known = lookup(n);
      if (known === undefined) return false;
      const t = type(known.binding.v);
      if (t.engine !== undefined || t.lane === 'nothing') return false;
      for (let s: Scope | null | undefined = around; s; s = s.parent) {
        if (chainContains(ambient, s)) return false;
        const binding = s.bindings.get(n);
        if (binding === undefined || !('value' in binding)) continue;
        if (def !== undefined && binding.value !== def) continue;
        captures.set(binding.value, { name: n, binding: known.binding });
        return true;
      }
      return false;
    };
    // A name of the engine with no value: an input of the compilation.
    const input = (n: string): boolean => {
      const d = ce.lookupDefinition(n);
      if (d === undefined || !('value' in d)) return false;
      return d.value.value === undefined && !d.value.isConstant;
    };
    const seen = new Set<object>();
    const binders = (f: Expression): Set<string> => {
      const names = new Set<string>();
      const walk = (x: Expression) => {
        if (isDictionary(x)) x.values.forEach(walk);
        if (!isFunction(x)) return;
        if (x.operator === 'Function')
          x.ops.slice(1).forEach((p) => names.add(parameterName(p) ?? ''));
        else if (['Declare', 'Element', 'Limits'].includes(x.operator)) {
          // A name, or a pattern of names (`let (r, c) = p`).
          const bind = (p: Expression): void => {
            if (isSymbol(p)) names.add(p.symbol);
            else if (isFunction(p, 'Tuple') || isFunction(p, 'List'))
              p.ops.forEach(bind);
          };
          bind(x.ops[0]);
        }
        x.ops.forEach(walk);
      };
      walk(f);
      return names;
    };
    type Lambda = { _isLambda?: boolean; _lambdaLiteral?: Expression };
    /** Why the engine does not hold the name `n`, of the definitions `od`
     *  and `vd`, read in a function of the binders `bound`, or `undefined`.
     *  `call`: the call whose head is `n`, which can be a structural form
     *  of no definition (`Typed`). */
    const held = (
      n: string,
      od: object | undefined,
      vd: { value?: unknown; isConstant?: boolean } | undefined,
      bound: Set<string>,
      call?: Expression
    ): string | undefined => {
      if (published(n)) return undefined;
      if (given(n)) {
        // A captured name is read or written only in the text of the
        // literal (CE-1988): the record has no activation for the body of a
        // function that the literal calls, and the code reads back only
        // what the literal writes.
        if (via.length > 0 && !bound.has(n))
          decline(
            op,
            `a function value given to a function that calls \`${via[0]}\`, which reads or writes \`${n}\`, a name of the compiled code: a name of the compiled code is captured only in the text of the function literal`
          );
        return via.length === 0 && capture(n, vd, bound) ? undefined : n;
      }
      if (bound.has(n)) return input(n) ? n : undefined;
      if (od !== undefined) {
        if (library(od)) return undefined;
        const l = od as Lambda;
        if (l._isLambda) return follow(n, l._lambdaLiteral);
        // A call of a protocol method: the engine holds the dispatcher, and
        // the body of each implementation that it can select is followed
        // as the body of a user function (CE-2112). An implementation of
        // the host is not in the list: the engine holds it. One whose body
        // the compiler does not read (a conditional conformance) declines.
        const dispatched = isFunction(call)
          ? protocols.readImplementations(call)
          : undefined;
        if (dispatched === null)
          decline(
            op,
            `a function value given to a function that calls ${n}, a protocol method with an implementation whose body the compiler does not read (a conditional conformance)`
          );
        if (dispatched !== undefined)
          return dispatched.reduce<string | undefined>(
            (m, c) => m ?? follow(n, c.literal),
            undefined
          );
        return isHostFunctionDefinition(od as never) ? undefined : n;
      }
      if (vd === undefined) return call !== undefined ? undefined : n;
      const v = vd.value as Expression | undefined;
      if (v === undefined) return vd.isConstant ? undefined : n;
      return isFunction(v, 'Function') ? follow(n, v) : undefined;
    };
    // The functions that the walk follows from the literal, outermost
    // first (`held()`).
    const via: string[] = [];
    const follow = (n: string, f: Expression | undefined) => {
      via.push(n);
      try {
        return body(f);
      } finally {
        via.pop();
      }
    };
    const read = (x: Expression, bound: Set<string>): string | undefined => {
      if (isSymbol(x))
        return held(x.symbol, x.operatorDefinition, x.valueDefinition, bound);
      const parts = isFunction(x) ? x.ops : isDictionary(x) ? x.values : [];
      const head = isFunction(x)
        ? held(x.operator, x.operatorDefinition, x.valueDefinition, bound, x)
        : undefined;
      return parts.reduce<string | undefined>(
        (n, y) => n ?? read(y, bound),
        head
      );
    };
    const body = (f: Expression | undefined): string | undefined => {
      if (f === undefined || seen.has(f)) return undefined;
      seen.add(f);
      return read(f, binders(f));
    };
    const n = isSymbol(op) ? read(op, new Set()) : body(op);
    if (n !== undefined)
      decline(
        op,
        `a function value given to a function that reads ${n}, a name of the compiled code or an input, which the engine does not hold`
      );
    const k = indexOfValue(op);
    if (captures.size > 0) recordLiteral(op, k, captures, host);
    return b.op('nothing', [], { lane: 'nothing', shape: [], engine: k });
  };

  /** Whether the value `Nothing` of `x` is read only where the code does
   *  not read it: as the value of the root function literal, or as the
   *  last operand of a `Block`, the operand of a `Typed` or an arm of an
   *  `If` or a `Which` that is (`t => do { if k < 3 { draw(…) } }`,
   *  CE-2110). A `Nothing` read as NaN there, and so is the value of a
   *  conditional that takes no arm. The body of a user function whose
   *  declared result is `nothing` is lowered as a statement (`define()` of
   *  `lower-functions.ts`). */
  const nothingPlace = (x: Expression): boolean => {
    const places = readers.get(x) ?? [];
    return (
      places.length > 0 &&
      places.every(
        ([r, i]) =>
          isFunction(r) &&
          ((r === root && r.operator === 'Function' && i === 0) ||
            (r.operator === 'Block' && i === r.nops - 1 && nothingPlace(r)) ||
            (r.operator === 'Typed' && i === 0 && nothingPlace(r)) ||
            (r.operator === 'If' && i > 0 && nothingPlace(r)) ||
            (r.operator === 'Which' && i % 2 === 1 && nothingPlace(r)))
      )
    );
  };

  /** Whether the value `Nothing` of `Swap(a, b)` (`x`) is read only where
   *  the code does not compute with it: a place of `nothingPlace()`, or the
   *  value of the body of a function literal (a user function of no declared
   *  result whose body ends in the exchange, `let step = () => do { …;
   *  swap(cur, next) }`), where the code gives NaN, which the caveats admit
   *  for `Nothing`. The body of a user function has no reader in the
   *  program. */
  const swapPlace = (x: Expression): boolean => {
    const places = readers.get(x) ?? [];
    if (places.length === 0) return cx.inFunction !== undefined && x !== root;
    return places.every(
      ([r, i]) =>
        isFunction(r) &&
        ((r.operator === 'Function' && i === 0) ||
          (r.operator === 'Block' && i === r.nops - 1 && swapPlace(r)) ||
          (r.operator === 'Typed' && i === 0 && swapPlace(r)))
    );
  };

  /** Why a value of the IR type `t` (of the tuple mark `mark`) cannot be
   *  the argument of a function of the host, or `undefined`: a scalar of
   *  the lane `real`, `integer`, `boolean` or `string`; on JavaScript with
   *  records also a list or a tuple of such scalars, and a record of a
   *  named tuple type or of the arguments of a rest parameter whose fields
   *  are such values or `Nothing` (CE-1652, step 5), and a colour of one
   *  space (CE-1952). The code makes
   *  the engine's value of each one before the call (`boxValue()` of
   *  `print-js.ts`). A record of no names made by a `Tuple` or a `List`
   *  literal declines: its type does not say which one made it, so the
   *  engine's value is not known. */
  const unboxable = (
    t: FieldType,
    mark: number | undefined
  ): string | undefined => {
    const scalars = ['real', 'integer', 'boolean', 'string'];
    if (t.shape.length === 0 && mark === undefined && scalars.includes(t.lane))
      return undefined;
    if (!can.fullRuntime)
      return 'not a real, an integer, a boolean or a string';
    // A function value: the call evaluates its expression (CE-1911).
    if (t.engine !== undefined) return undefined;
    // An array of the engine: the host receives the same reference.
    if (t.lane === 'array') return undefined;
    if (t.lane === 'record') {
      if (t.nominal === undefined && t.head === undefined)
        return 'a record of no names (a `Tuple` or a `List` of several types, which the code does not tell apart)';
      return (t.fields ?? [])
        .map((f, k) =>
          f.lane === 'nothing' ? undefined : unboxable(f, t.marks?.[k])
        )
        .find((x) => x !== undefined);
    }
    // A colour: its object has the space of the interpreter's value, whose
    // head the code makes of it (CE-1952). A colour that can be of several
    // spaces at run time is in OKLCh, where the interpreter's head is the
    // space of the arm taken; a list of colours is not passed either.
    if (t.lane === 'color')
      return t.shape.length === 0 &&
        mark === undefined &&
        t.space !== undefined &&
        t.mixed !== true
        ? undefined
        : t.mixed === true
          ? SEVERAL_SPACES
          : 'a list of colours or a colour of no known space';
    if (!scalars.includes(t.lane))
      return `a value of the lane ${t.lane}, not a real, an integer, a boolean, a string, a list, a tuple or a record`;
    return undefined;
  };

  /** The value `v` of the argument `op` of a call is a list of scalars
   *  whose static type is a list, the only argument that the code takes
   *  where the interpreter lists a lazy collection for a function of the
   *  host (`listedHostArguments()` of `listed-element.ts`): a nested list
   *  can hold a `Range`, which the interpreter does not list, and a tuple,
   *  a record or a set is not listed. With it, the length of `v` when it
   *  is known when the code is compiled. */
  const flatListArgument = (
    op: Expression,
    v: V
  ): { length: number | undefined } | undefined => {
    const t = type(v);
    if (t.lane === 'record' || t.shape.length !== 1) return undefined;
    if (tuples.get(v) !== undefined) return undefined;
    if (!isSubtype(op.type.type, 'list')) return undefined;
    const n = t.shape[0];
    return { length: typeof n === 'number' ? n : cx.constant(n.v) };
  };

  /** Whether the interpreter passes the `List` of the elements of the value
   *  `v` of the argument `op` of a call of a function of the host, the
   *  value that the code makes of `v` (CE-1807): the interpreter lists an
   *  argument that is a finite lazy indexed collection, within
   *  `ce.maxCollectionSize` elements, and a `List` stays a `List`. Only a
   *  list of scalars (`flatListArgument()`) of a length known when the code
   *  is compiled, at most that size: a run-time length can be above the
   *  size. */
  const listedByHost = (op: Expression, v: V): boolean => {
    const length = flatListArgument(op, v)?.length;
    return length !== undefined && length <= op.engine.maxCollectionSize;
  };

  /** Whether the constructor function of a declared type receives the
   *  `List` of the elements of the value `v` of its argument `op`. The
   *  interpreter calls such a function as a function of the host
   *  (`isHostFunctionDefinition()`), so it lists the argument as
   *  `listedByHost()` says. The value of a pure `Filter` of the library is
   *  taken too, of a run-time length (`E(e.kind, filter(e.bad, f))`): the
   *  interpreter lists it up to `ce.maxCollectionSize` elements, and keeps
   *  a longer one as a lazy collection, where the code has the list
   *  (`docs/COMPILATION-MODEL.md`, "Known limitations"). The interpreter
   *  lists an argument after it evaluated all the arguments of the call
   *  `e`, where the code has the list as soon as the argument is lowered.
   *  So no argument is taken when one of them writes a name (a predicate
   *  can read it: `P(filter(L, x => x > u), do { u = 2; 1 })`), or has an
   *  effect: `effects` is the count of `Builder.changes()` before the
   *  argument was lowered, and `call()` of `lower-functions.ts` compares
   *  the count after the last one. */
  const listedByConstructor = (
    e: Expression,
    op: Expression,
    v: V,
    effects: number
  ) => {
    const flat = flatListArgument(op, v);
    if (flat === undefined || b.changes() > effects) return false;
    if (facts(e).writes.size > 0) return false;
    if (flat.length !== undefined)
      return flat.length <= op.engine.maxCollectionSize;
    return (
      isFunction(op, 'Filter') &&
      isLibraryLowering(op as never, 'Filter') &&
      isTransitivelyPure(op)
    );
  };

  const stateSuffix = (lane: Lane): string =>
    lane === 'array'
      ? '.arr'
      : lane === 'boolean'
        ? '.bool'
        : lane === 'color'
          ? '.color'
          : '';

  const refreshState = (e: Fn, what: string): (() => void) => {
    const list = assigns.find((s) => s.list || s.rows);
    if (list !== undefined)
      decline(
        e,
        `${what}, in a function that assigns the list variable \`${list.name}\` of the engine (a list is not carried to the host)`
      );
    for (const s of assigns)
      if (lookup(s.name)?.outer)
        decline(
          e,
          `${what}, in a body that is evaluated several times (a \`Sum\`, a callback of \`Map\` or \`Filter\`), in a function that assigns the variable \`${s.name}\` of the engine: the body carries no variable`
        );
    const state = assigns.map((s) => stateWrite(e, s.name));
    return () => {
      state.forEach((x, j) => {
        const lane = assigns[j].lane;
        const v = b.op(
          `state.get${lane === 'integer' ? '.int' : stateSuffix(lane)}`,
          [b.constant(j, 'integer')],
          lane === 'array'
            ? type(x.v)
            : lane === 'color'
              ? { lane: 'color', shape: [] }
              : scalarType(lane)
        );
        // A colour: the host's colour object, read in sRGB, as at the
        // start of the call.
        x.v = lane === 'color' ? b.op('color.in', [v], COLOR_INPUT) : v;
      });
    };
  };

  /** The value of `e`, a call of a function that the host declared with an
   *  `evaluate` function (`isHostDefinition()`, CE-1621): an effectful
   *  operation that calls the interpreter for the call at run time
   *  (`_SYS.hosts` of `print-js.ts`), at each evaluation of `e`, in the
   *  order of the program. Each argument is a scalar of the lane `real`,
   *  `integer`, `boolean` or `string`, or (`unboxable()`; CE-1652, step 5)
   *  a list, a tuple or a record, at most `MAX_HOST_ARGUMENTS` of
   *  them. The static type of the call is `real`, `integer` or `boolean`,
   *  the lane of the value, or `nothing`, which the code reads only as the
   *  value of the root function literal or of a user function whose result
   *  is `nothing` (`nothingPlace()`; NaN there, as the interpreter's
   *  `Nothing` is). Plain JavaScript only: the shader targets cannot call the host,
   *  the interval and `bigint` modes have no lane of its values. In a
   *  function that assigns variables of the engine (`assignedNames()`), the
   *  code publishes executed assignments before the call and reloads each
   *  variable afterward (`state.stage`, `state.get`), since the host
   *  function can read and assign it; the call rebinds each one, as a call
   *  of a user function that writes it does (`stateWrite()`). A list
   *  variable declines, and so does a call in a body that is evaluated
   *  several times (the body of a `Sum`, a callback of `Map`), which carries
   *  no variable. */
  const hostCall = (e: Fn, want: boolean): V | undefined => {
    const name = e.operator;
    const why = (reason: string, code?: DeclineReason): never =>
      decline(
        e,
        `a call of the function \`${name}\` of the host, ${reason}`,
        code
      );
    if (!can.fullRuntime) why('on this target');
    const refresh = refreshState(
      e,
      `a call of the function \`${name}\` of the host`
    );
    if (e.nops > MAX_HOST_ARGUMENTS)
      why(`with more than ${MAX_HOST_ARGUMENTS} arguments`);
    const t = e.type.type;
    const result: Lane | 'nothing' | undefined = isSubtype(t, 'nothing')
      ? 'nothing'
      : isSubtype(t, 'boolean')
        ? 'boolean'
        : isSubtype(t, 'integer')
          ? 'integer'
          : isSubtype(t, 'real')
            ? 'real'
            : undefined;
    if (result === undefined)
      why(
        `of type \`${engineTypeToString(t)}\`, not real, integer, boolean or nothing`
      );
    if (result === 'nothing' && want && !nothingPlace(e))
      why('whose value Nothing is read', POSSIBLE_NOTHING);
    const stores = recordStores();
    const args = e.ops.map((op) => {
      const fv = engineArgument(op, e);
      if (fv !== undefined) return fv;
      const effects = b.changes();
      const v = value(op)!;
      const a = type(v);
      // A list, a tuple or a record: the engine's value is the one that
      // the code makes of it only where `Listed` says so, which this
      // lowering tracks (`NeedsListed`).
      const whole = a.shape.length > 0 || a.lane === 'record';
      if (whole && can.fullRuntime && !cx.trackListed)
        throw new NeedsListed(
          text(e),
          'a list, a tuple or a record argument of a function of the host',
          e.operator
        );
      const refused = unboxable(a, tuples.get(v));
      if (refused !== undefined)
        why(
          `with an argument of type \`${typeToString(a, tuples.get(v) ?? -1)}\`, ${refused}`
        );
      if (whole && !fullyListed(listedOf(cx, v))) {
        if (!listedByHost(op, v))
          why(
            `with an argument that holds a list or a tuple that the interpreter can hold as a lazy collection (\`Range\`, \`Reverse\`, \`Linspace\`) or that the code does not know as a \`List\` or a \`Tuple\` literal`
          );
        // The interpreter lists a view after it evaluated every argument,
        // and keeps a view with an effect whose count it cannot bound
        // without a call (a `Tabulate`); the code builds the list where
        // the argument stands.
        if (b.changes() > effects)
          why(
            `with a list argument that has an effect (the interpreter computes its elements after the other arguments, or keeps it as a lazy collection)`
          );
      }
      return v;
    });
    // A function value over the record of compiled code (CE-1988): only
    // at a position that does not keep it after the call (a record for
    // each run is not built).
    args.forEach((v, j) => {
      const r = recordLiterals.get(type(v).engine ?? -1);
      if (r !== undefined && e.operatorDefinition?.keepsAt(j) !== false)
        why(
          `with a function value that reads ${r.names.join(', ')}, a name of the compiled code, at the operand ${j}, which the function can keep after the call (its definition does not declare keeps: false there; a record for each run is not built)`
        );
    });
    const lanes = args.map((v) => type(v).lane);
    // The IR type of each argument, a run-time length as -1, and its tuple
    // mark: the code makes the engine's value from them (`boxValue()` of
    // `print-js.ts`).
    const types = args.map((v): IRType => {
      const t = type(v);
      return {
        ...t,
        shape: t.shape.map((n) =>
          typeof n === 'number' ? n : (cx.constant(n.v) ?? -1)
        ),
      };
    });
    const marks = args.map((v) => tuples.get(v));
    const values = types.map((t) =>
      t.engine === undefined ? undefined : engineValues[t.engine]
    );
    const key = (ts: readonly IRType[], ms: readonly (number | undefined)[]) =>
      ts.map((t, j) => typeToString(t, ms[j] ?? -1)).join('\u0000');
    const def = e.operatorDefinition!;
    let k = hosts.findIndex(
      (h) =>
        h.definition === def &&
        h.result === result &&
        h.args.length === lanes.length &&
        h.args.every((l, j) => l === lanes[j]) &&
        key(h.types, h.marks) === key(types, marks)
    );
    if (k < 0) {
      k = hosts.length;
      hosts.push({
        name,
        call: e,
        definition: def,
        args: lanes,
        types,
        marks,
        ...(values.some((x) => x !== undefined) ? { values } : {}),
        result: result!,
      });
    }

    stores();
    const v = b.op(
      hostCallOp(k),
      args,
      scalarType(result === 'nothing' ? 'real' : result!)
    );
    // The locals that a literal given to the call writes, read back from
    // the record of compiled code (CE-1988, `recordLiteral()`).
    e.ops.forEach((op, j) => {
      const r = recordLiterals.get(type(args[j]).engine ?? -1);
      if (r === undefined || !isFunction(op, 'Function')) return;
      for (const s of r.written) {
        const slot = recordSlots[s];
        const binding = lookup(slot.name)!.binding;
        const lane = slot.written!;
        binding.v = b.op(
          `slots.read${lane === 'integer' ? '.int' : lane === 'boolean' ? '.bool' : ''}`,
          [b.constant(s, 'integer')],
          scalarType(lane)
        );
      }
    });
    refresh();
    return result === 'nothing' && !want ? undefined : v;
  };

  /** The names that the body of the root function literal `f` assigns (an
   *  `Assign` or an `AddTo` of the name) where the name is a variable of
   *  the scope of the compilation, not a local or a parameter of `f`: the
   *  state that a call of the interpreter changes in the engine (CE-1620).
   *  Each one is a variable with a declared type of the lane `real`,
   *  `integer` or `boolean` (`inputType()`), or a list of that lane of no
   *  stated length (`list<number>`, CE-1662), or a list of lists of
   *  integers or reals of two lengths not stated (`list<list<number>>`,
   *  CE-1721) that only an `Assign` that is a statement of the body
   *  writes, on the plain JavaScript target; another one declines. So
   *  are the names that a user function that `f` calls assigns, itself or
   *  through its calls, where the name in its body is that variable: a
   *  scalar or an array only (CE-1776). Each such function reads and writes
   *  them as inputs and results (`stateOf()`); one that calls a function of
   *  the host, itself or through its calls, reads and writes each one that
   *  is not a list (`hostCall()`). A variable of an array type of machine
   *  cells is the engine's array, which the code takes and returns. */
  const assignedNames = (f: Fn): Assigned[] => {
    const out: Assigned[] = [];
    // The names that the body reads outside a user function, and whether
    // it calls a function of the host there.
    const rootReads = new Set<string>();
    let rootHost = false;
    // For each user function that the body calls: the variables of the
    // engine that its body reads and writes, the functions it calls, and a
    // function of the host that it calls.
    type Touch = {
      reads: Set<string>;
      writes: Set<string>;
      calls: object[];
      host?: string;
    };
    const touched = new Map<object, Touch>();
    // A name of the body of a user function that is the variable of the
    // engine of that name (not a local or a parameter of the function).
    const engineName = (
      x: Expression & { symbol: string },
      scope: Scope | undefined
    ): boolean => {
      const h = held(x.symbol);
      return (
        h !== undefined && !h.library && definitionIn(x, scope) === h.definition
      );
    };
    // The statements of the body: the only places where a list of lists is
    // written (`assign()`).
    const body = f.ops[0];
    const statements = isFunction(body, 'Block') ? body.ops : [body];
    // `bound`: the names that a parameter of a function literal or a
    // `Declare` of a `Block` around `x` binds.
    // `scope`: the innermost local scope around `x` in the body of the
    // user function `helper`.
    // The lazy collections of the program, with the names bound around each.
    const views: { x: Expression; bound: ReadonlySet<string> }[] = [];
    const visit = (
      x: Expression,
      bound: ReadonlySet<string>,
      helper?: Touch,
      outer?: Scope
    ): void => {
      if (isSymbol(x) && helper !== undefined && !bound.has(x.symbol))
        if (engineName(x, outer)) helper.reads.add(x.symbol);
      if (isSymbol(x) && helper === undefined && !bound.has(x.symbol))
        rootReads.add(x.symbol);
      if (helper === undefined && isFunction(x) && isHostBoundary(x))
        rootHost = true;
      // A user function named as an operand (`Map(f, L)`): its body, as
      // for a call.
      const named =
        isSymbol(x) && !bound.has(x.symbol) ? namedUser(x) : undefined;
      // The attributes of a `Declare` (`let a = f(t)`): their values.
      if (isDictionary(x))
        x.values.forEach((v) => visit(v, bound, helper, outer));
      if (!isFunction(x) && named === undefined) return;
      // A call of a user function: its body, once. A call of a protocol
      // method: the body of each implementation that it can select
      // (`implementations()` of `lower-protocols.ts`, CE-1917).
      const user = isFunction(x) ? userBinding(x) : named;
      const dispatched =
        user === undefined && isFunction(x)
          ? protocols.implementations(x)
          : undefined;
      if (
        helper !== undefined &&
        user === undefined &&
        dispatched === undefined &&
        isFunction(x) &&
        isHostBoundary(x)
      )
        helper.host ??= x.operator;
      for (const callee of dispatched ?? (user === undefined ? [] : [user])) {
        scanned.add(callee.key);
        helper?.calls.push(callee.key);
        if (!touched.has(callee.key)) {
          const t: Touch = { reads: new Set(), writes: new Set(), calls: [] };
          touched.set(callee.key, t);
          const params = callee.literal.ops
            .slice(1)
            .map((p) => parameterName(p) ?? '');
          visit(
            callee.literal.ops[0],
            new Set(params),
            t,
            callee.literal.localScope
          );
        }
      }
      if (!isFunction(x)) return;
      if (x.isLazyCollection) views.push({ x, bound });
      const scope = x.localScope ?? outer;
      const binds =
        x.operator === 'Function'
          ? x.ops.slice(1).map((p) => parameterName(p) ?? '')
          : x.operator === 'Block'
            ? x.ops.flatMap((op) =>
                isFunction(op, 'Declare') ? patternNames(op.ops[0]) : []
              )
            : [];
      const inner = binds.length > 0 ? new Set([...bound, ...binds]) : bound;
      // `AddTo(At(L, i), v)` (`L[i] += v`) writes `L`.
      const target =
        x.operator === 'Assign'
          ? x.ops[0]
          : x.operator === 'AddTo'
            ? isFunction(x.ops[0], 'At')
              ? x.ops[0].ops[0]
              : x.ops[0]
            : undefined;
      const targets = isFunction(target, 'Tuple') ? target.ops : [target];
      for (const t of targets) {
        if (!isSymbol(t) || inner.has(t.symbol)) continue;
        // `AddTo(At(a, i), v)` of a name that holds an array stores to a
        // cell: the name is not assigned.
        if (
          x.operator === 'AddTo' &&
          target !== x.ops[0] &&
          isMutableArray(held(t.symbol)?.value)
        )
          continue;
        if (helper !== undefined && !engineName(t, scope)) continue;
        const why = (reason: string) =>
          decline(x, `an assignment of \`${t.symbol}\`, ${reason}`);
        // A list written by a user function: its length can change at
        // each call, which a result of the function does not hold.
        const scalar = (s: Assigned) => {
          if (helper === undefined) return;
          helper.writes.add(s.name);
          if (s.list || s.rows)
            why('a list, by a user function that the body calls');
        };
        // A list of lists is written by an `Assign` of the name that is a
        // statement of the body, so that its value after the body is that
        // of the last such write, a list of rank 2.
        const grid = (s: Assigned) => {
          if (
            s.rows &&
            !(
              x.operator === 'Assign' &&
              x.ops[0] === t &&
              statements.includes(x)
            )
          )
            why(
              'a list of lists, other than by an `Assign` that is a statement of the body'
            );
        };
        const seen = out.find((s) => s.name === t.symbol);
        if (seen !== undefined) {
          grid(seen);
          scalar(seen);
          continue;
        }
        const h = held(t.symbol);
        if (h === undefined || h.library) continue;
        const def = h.definition;
        if (!can.fullRuntime) why('a variable of the engine, on this target');
        if (def.isConstant) why('a constant');
        // A name of `vars`, of `symbolic` or of `inputs` is an input of the
        // host, whose value the compilation hides.
        if (options.vars?.includes(t.symbol) || h.value === undefined)
          why('a name with no value at the compilation, or an input');
        if (def.inferredType)
          why('whose type is inferred from its value: declare its type');
        // A list of lists of two lengths not stated, of integers or reals
        // (CE-1721): the host's rows, as an input of that type.
        const rows = cx.rowsElementLane(def.type.type);
        if (rows !== undefined) {
          const s: Assigned = {
            name: t.symbol,
            definition: def,
            lane: rows,
            rows: true,
          };
          grid(s);
          scalar(s);
          out.push(s);
          continue;
        }
        // An array of machine cells (`lower-arrays.ts`): its reference.
        const array = arrays.cellsOf(x, def.type.type);
        if (array !== undefined) {
          const s: Assigned = {
            name: t.symbol,
            definition: def,
            lane: 'array',
            array,
          };
          scalar(s);
          out.push(s);
          continue;
        }
        // A colour (CE-1987): the object of the code, read in sRGB as a
        // colour input is (`color.in`), and written back as the head of its
        // space (`writeAssigned()` of `print-js.ts`).
        if (def.type.type === 'color') {
          const s: Assigned = {
            name: t.symbol,
            definition: def,
            lane: 'color',
          };
          scalar(s);
          out.push(s);
          continue;
        }
        const ir = inputType(def.type.type);
        const list = ir?.shape.length === 1 && ir.shape[0] === 'run-time';
        const lane = ir?.shape.length === 0 || list ? ir!.lane : undefined;
        if (lane !== 'real' && lane !== 'integer' && lane !== 'boolean')
          return why(`of type \`${engineTypeToString(def.type.type)}\``);
        const s: Assigned = {
          name: t.symbol,
          definition: def,
          lane,
          ...(list ? { list: true } : {}),
        };
        scalar(s);
        out.push(s);
      }
      x.ops.forEach((op) => visit(op, inner, helper, scope));
    };
    visit(f, new Set());
    // In a program that calls the host, itself or through a user function,
    // each name that holds an array and that the program reads: the host
    // function can assign the name another array (`hostCall()`).
    const callsHost =
      rootHost || [...touched.values()].some((t) => t.host !== undefined);
    if (callsHost)
      for (const name of [
        ...rootReads,
        ...[...touched.values()].flatMap((t) => [...t.reads]),
      ]) {
        const h = held(name);
        if (
          out.some((s) => s.name === name) ||
          h === undefined ||
          h.library ||
          h.definition.isConstant ||
          !isMutableArray(h.value)
        )
          continue;
        const array = arrays.namedCells(f, h.value.type.type);
        out.push({
          name,
          definition: h.definition,
          lane: 'array',
          array,
          read: true,
        });
      }
    stagedAssignments =
      callsHost &&
      out.some((s) => !s.read) &&
      !out.some((s) => s.list || s.rows);
    // The variables that each function reads and writes, through its
    // calls too.
    const closure = (key: object) => {
      const [reads, writes] = [new Set<string>(), new Set<string>()];
      let host: string | undefined;
      const seen = new Set<object>();
      const walk = (k: object) => {
        if (seen.has(k)) return;
        seen.add(k);
        const t = touched.get(k)!;
        t.reads.forEach((n) => reads.add(n));
        t.writes.forEach((n) => writes.add(n));
        host ??= t.host;
        t.calls.forEach(walk);
      };
      walk(key);
      // A call of the host reads and writes each variable but a list,
      // whose call declines (`hostCall()`).
      if (host !== undefined)
        for (const s of out)
          if (!s.list && !s.rows) [reads, writes].forEach((x) => x.add(s.name));
      return { reads, writes, host };
    };
    if (out.length > 0)
      for (const key of touched.keys()) {
        const { reads, writes, host } = closure(key);
        const uses = out.filter((s) => reads.has(s.name) || writes.has(s.name));
        if (uses.length > 0)
          stateUses.set(key, {
            uses,
            writes: uses.filter((s) => writes.has(s.name)).map((s) => s.name),
            ...(host === undefined ? {} : { host }),
          });
      }
    // A lazy collection whose callback reads a variable of `assigns`
    // through a user function (`map(getX, [1, 2])`, `map(i => getX(i),
    // 1..2)`) and that reads no variable of the engine itself can stay lazy
    // in the interpreter, which lists a view at its assignment only when it
    // reads a variable (`readsVariable()` of `library/core.ts`;
    // `docs/SCOPING-MODEL.md`, "Callable resolution"). It computes an
    // element at each read, with the value of the variable then; the code
    // builds the list where it stands.
    for (const { x, bound } of views)
      if (
        reachesStateIn(
          x,
          (k) => stateUses.has(k),
          namedUser,
          protocols.implementations
        ) &&
        !readsVariableIn(x, bound)
      )
        decline(
          x,
          'a lazy collection whose callback reads a variable of the engine through a user function, and that reads no variable of the engine itself: the interpreter can compute each element when it is read'
        );
    return out;
  };
  // A root function literal: its parameters, by position, come first. A
  // root name of a library operator is its literal (`operatorLiteral()`).
  if (isSymbol(root))
    root = operatorLiteral(root, rows, undefined, options.vars);
  if (isFunction(root, 'Function') && isLibrary(root)) {
    b.literal = true;
    if (root.localScope !== undefined) scopes.push(root.localScope);
    // A parameter of no declared type is a real. One that the body reads as
    // a collection (`w ↦ Sum(w)`: the type of the literal is `(w:
    // collection) -> number`) has no settled shape: a list there would be
    // read as a number.
    const own = root.type.type;
    return program(() => {
      root.ops.slice(1).forEach((p, i) => {
        const name = parameterName(p);
        if (name === undefined) decline(root, 'a parameter that is not a name');
        // `run()` takes every positional argument: no default fills one.
        if (isFunction(p, 'Optional'))
          decline(root, `the parameter \`${name}\` with a default value`);
        const declared =
          isFunction(p, 'Typed') && isString(p.ops[1])
            ? ce.type(p.ops[1].string).type
            : 'unknown';
        const read =
          typeof own === 'object' && own.kind === 'signature'
            ? own.args?.[i]?.type
            : undefined;
        // A parameter of no declared type that the body reads as a matrix
        // (`A ↦ Determinant(A)`: the type of the literal is
        // `(A: matrix) -> number`) is an input of that type, a matrix of
        // run-time size, as an input of no declared type has the type that
        // its occurrences require (`docs/COMPILATION-MODEL.md`).
        if (
          declared === 'unknown' &&
          read !== undefined &&
          isFreeMatrix(read) &&
          can.fullRuntime &&
          rowsElementLane(read, cx.wide) !== undefined
        )
          return void input(p, name, read, true);
        if (
          declared === 'unknown' &&
          read !== undefined &&
          read !== 'unknown' &&
          read !== 'any' &&
          inputType(read)?.shape.length !== 0
        )
          decline(
            root,
            `the parameter \`${name}\` of no declared type, read as \`${engineTypeToString(read)}\``
          );
        // A parameter of no declared type whose uses give it a type that
        // admits a list (`A ↦ Transpose(A)`: `value`; `v ↦ Norm(v)`: a
        // union of a number and a tensor) declines, as an untyped input
        // does (rule R1): a list passed there, a value of that type, would
        // be read as a number. One of a number type is a real (`x ↦
        // Sin(x)`), and so is one whose uses give it no type (`unknown`:
        // `x ↦ f(x)` with `f` a user function), where a list is outside
        // the type that the body implies.
        // The type is the parameter's own (its definition, which every use
        // in the body shares): no walk of the body, which would also meet
        // an inner binder of the same name.
        const param =
          declared === 'unknown' && isSymbol(p) ? p.type.type : undefined;
        const inferred =
          param !== undefined &&
          param !== 'unknown' &&
          typesOverlap(param, 'list')
            ? param
            : undefined;
        if (inferred !== undefined)
          throw new Decline(
            name!,
            `the parameter \`${name}\` of no declared type (its uses give it the type \`${engineTypeToString(inferred)}\`): declare its type, as \`(${name}: matrix<real>) ↦ …\` or \`(${name}: list<real>) ↦ …\``,
            undefined,
            UNTYPED_PARAMETER
          );
        const v = input(p, name, declared, true);
        // On JavaScript, outside the complex mode, the host gives a real
        // number to a parameter of no declared type: its uses have the
        // static types of `t: real` (CE-2104).
        if (
          declared === 'unknown' &&
          can.hostProgram &&
          !can.complex &&
          b.types[v]?.lane === 'real' &&
          b.types[v].shape.length === 0 &&
          !tuples.has(v)
        )
          realParams.add(v);
      });
      const states = assignedNames(root);
      const hiddenState = states.find((state) =>
        frames[0].names.has(state.name)
      );
      if (hiddenState !== undefined)
        decline(
          root,
          `a parameter that hides the engine variable \`${hiddenState.name}\``
        );
      // A body that is a Loop, or a block that ends in a Loop, an assignment
      // or a declaration, is `Nothing`, which the code gives as NaN
      // (`nothingPlace()`): `do { s = s + 1 }`, `do { a[k] = t }`,
      // `do { for k in 1..4 { a[k] = t } }`.
      const body = root.ops[0];
      const last = isFunction(body, 'Block') ? body.ops.at(-1) : undefined;
      const want = !(
        body.operator === 'Loop' ||
        ['Assign', 'Declare', 'DefineFunction', 'Loop'].includes(
          last?.operator ?? ''
        )
      );
      // The result is read whole: a list of lists of run-time length is the
      // host's array of arrays (CE-1736).
      if (states.length === 0) {
        if (want) return result(wholeRows(body, undefined, true));
        value(body, false);
        return b.constant(NaN, 'real');
      }
      // Each name is a local whose value is a positional parameter after
      // the arguments, and the code returns the value of the body and the
      // value of each name after it (`Program.assigns`). The stored value
      // is hidden while the body is lowered, so that no analysis reads it.
      for (const s of states) {
        if (s.rows) {
          // A list of lists: the host's array of arrays, read as an input
          // of the lane `rows` until a statement of the body writes it
          // (`assign()`).
          b.positional += 1;
          const v = b.param(s.name, { lane: 'rows', shape: [] });
          rowsParams.add(v);
          rowsElements.set(v, s.lane as 'integer' | 'real');
          if (isFreeMatrix(s.definition.type.type)) {
            matrixValues.add(v);
            rowWidths.set(
              v,
              b.entryOp('rows.width', [v], scalarType('integer'))
            );
          }
          frames[0].names.set(s.name, {
            v,
            role: 'local',
            grid: s.lane as 'integer' | 'real',
          });
          continue;
        }
        if (s.list) {
          // A list of a run-time length, its length before it, held as a
          // list local that the body writes whole (`wholeLocal()`): each
          // write can change its length.
          b.positional += 2;
          const n = b.param(s.name, scalarType('integer'), true);
          inputLengths.add(n);
          const v = b.param(s.name, { lane: s.lane, shape: [{ v: n }] });
          const whole = { inner: [], points: false };
          frames[0].names.set(s.name, {
            v,
            lane: s.lane,
            role: 'local',
            whole,
          });
          continue;
        }
        b.positional += 1;
        // An array: the engine's array, a local that the body can bind to
        // another array of the same cells. A colour: the host's colour
        // object that `readAssigned()` makes of the value, read in sRGB, as
        // a colour input (`color.in`).
        const v =
          s.lane === 'color'
            ? b.entryOp(
                'color.in',
                [b.param(s.name, { lane: 'color', shape: [] })],
                COLOR_INPUT
              )
            : b.param(
                s.name,
                s.array !== undefined ? arrayType(s.array) : scalarType(s.lane)
              );
        exactSources.add(v);
        frames[0].names.set(s.name, { v, lane: s.lane, role: 'local' });
      }
      assigns = states;
      // The facts of a call count the variables that it reads and writes:
      // of a user function (`stateOf()`), and of a function of the host.
      known = new WeakMap();
      const hidden = Object.fromEntries(states.map((s) => [s.name, true]));
      const v = withVarsValuesHidden(root, hidden, () =>
        want ? wholeRows(body, undefined, true) : value(body, false)
      );
      return [
        want && v !== undefined ? result(v) : b.constant(NaN, 'real'),
        ...states.map((s) => {
          const x = frames[0].names.get(s.name)!.v;
          // With staged writes, `run()` writes the staged values only
          // (`stageWrite()`), not these.
          if (!stagedAssignments) mixedWrite(root, s, x);
          return x;
        }),
      ];
    });
  }
  return program(() => {
    const v = wholeRows(root, undefined, true);
    return result(rootParts ?? v);
  });
}

/** The definition of the value that the symbol `x` reads: its own, or,
 *  for a name that is not bound (the target of an `Assign`), the binding
 *  of its name in the local scope `scope` or in a scope that encloses it,
 *  as the interpreter finds it (CE-1776). */
/** Whether `x` calls or names a user function that reads or writes a
 *  variable of the engine (`stateUses`). `dispatched`: the implementations
 *  that a call of a protocol method can select (CE-1917). */
function reachesStateIn(
  x: Expression,
  has: (key: object) => boolean,
  named: (x: Expression & { symbol: string }) => { key: object } | undefined,
  dispatched: (x: Fn) => readonly { key: object }[] | undefined
): boolean {
  if (isSymbol(x)) return has(named(x)?.key ?? {});
  if (!isFunction(x)) return false;
  const user = userBinding(x);
  if (user !== undefined && has(user.key)) return true;
  if (user === undefined && dispatched(x)?.some((c) => has(c.key))) return true;
  return x.ops.some((op) => reachesStateIn(op, has, named, dispatched));
}

/** `readsVariable()` of `library/core.ts`, for a variable of the engine
 *  only. A name of `bound` (a parameter or a local of the program) does
 *  not count: the interpreter keeps a view over a local lazy, and a view
 *  that a function returns is assigned where its parameter is not a
 *  variable. */
function readsVariableIn(x: Expression, bound: ReadonlySet<string>): boolean {
  const isVariable = (name: string): boolean => {
    if (bound.has(name)) return false;
    const def = x.engine.lookupDefinition(name);
    if (def === undefined) return false;
    if (isValueDef(def)) return !def.value.isConstant;
    return (
      (def as { _declaredByStatement?: boolean })._declaredByStatement === true
    );
  };
  const walk = (y: Expression): boolean =>
    isSymbol(y)
      ? isVariable(y.symbol)
      : isFunction(y) && (isVariable(y.operator) || y.ops.some(walk));
  return walk(x);
}

function definitionIn(
  x: Expression & { symbol: string },
  scope: Scope | undefined
): BoxedValueDefinition | undefined {
  const own = resolvedValueDefinition(x);
  if (own !== undefined) return own;
  for (let s: Scope | null | undefined = scope; s; s = s.parent) {
    const binding = s.bindings.get(x.symbol);
    if (binding !== undefined)
      return 'value' in binding ? binding.value : undefined;
  }
  return undefined;
}

/** The key of a number for `idOf()`: its kind and its exact value (a
 *  double, the parts of a complex double, of a big decimal, of an exact
 *  number); `undefined` for another kind, such as a numeric value of a
 *  class of another copy of the library, which is then not merged. */
function numberKey(nv: number | NumericValue): string | undefined {
  const d = (x: number) => (Object.is(x, -0) ? '-0' : String(x));
  const q = ([n, m]: readonly (number | bigint)[]) =>
    `${typeof n}${n}/${typeof m}${m}`;
  if (typeof nv === 'number') return `m${d(nv)}`;
  if (nv instanceof MachineNumericValue) return `c${d(nv.decimal)},${d(nv.im)}`;
  if (nv instanceof BigNumericValue) return `b${nv.decimal},${nv.imDecimal}`;
  if (nv instanceof ExactNumericValue)
    return `q${q(nv.rational)}r${nv.radical},${q(nv.imRational)}r${nv.imRadical}`;
  return undefined;
}

/** The exponent of `x` when it is a `Power` of a literal integer exponent
 *  `>= 1` that the engine types `integer` (`n^2` of an integer `n` is
 *  `integer<0..>`), or `undefined`. */
function integerPower(x: Expression): number | undefined {
  const k = literalExponent(x);
  return k !== undefined && isSubtype(x.type.type, 'integer') ? k : undefined;
}

/** The exponent of `x` when it is a `Power` of a literal safe integer
 *  exponent `>= 1`, or `undefined`. */
function literalExponent(x: Expression): number | undefined {
  if (!isFunction(x, 'Power') || x.nops !== 2) return undefined;
  const k = literalNumber(x.ops[1]);
  return k !== undefined &&
    k.isInteger === true &&
    Number.isSafeInteger(k.re) &&
    k.re >= 1
    ? k.re
    : undefined;
}

/** The literal exponent of the power `x` when it is from 2 to 8: the bigint
 *  mode computes such a power by squaring. */
function smallExponent(x: Expression): number | undefined {
  const k = literalExponent(x);
  return k !== undefined && k >= 2 && k <= 8 ? k : undefined;
}

/** The bigint mode: a value as the quotient `num/den` of integers, each a
 *  constant (a `bigint`) or a value of the integer lane. A constant `den`
 *  is positive; a `den` known at run time can be of either sign, or 0.
 *  `never`: the value is not an integer at any value of the operands. */
type Ratio = { num: V | bigint; den: V | bigint; never?: true };

/** The operators whose operands `ratio()` of `lower.ts` reads as quotients. */
const QUOTIENT_HEADS = new Set(['Add', 'Subtract', 'Negate', 'Multiply']);

/** The comparisons that `comparedRatios()` of `lower.ts` reads with a
 *  quotient operand. */
const COMPARISON_HEADS = new Set([
  'Less',
  'LessEqual',
  'Greater',
  'GreaterEqual',
  'Equal',
  'NotEqual',
]);

/**
 * The interval mode: the count of ulps within which the double of the
 * number literal `nv` is its value, or `undefined` when the double is the
 * value. A number that is not exact (a machine number or a decimal: `1.8`)
 * is its double, as on the earlier target and in the JavaScript code (the
 * precision of the target); so is an exact number that is a double (`1/2`,
 * `5`). An exact number with no double value (`1/3`, a radical) is
 * enclosed.
 */
function literalUlps(nv: number | NumericValue): number | undefined {
  if (
    typeof nv === 'number' ||
    !nv.isExact ||
    nv.im !== 0 ||
    !Number.isFinite(nv.re)
  )
    return undefined;
  return exactDoubleValue(nv) === undefined
    ? exactValueDoubleRoundings(nv)
    : undefined;
}
