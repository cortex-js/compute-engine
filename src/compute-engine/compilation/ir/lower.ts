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

import { keyName } from '../../scoped-registry.js';
import { typeToString as engineTypeToString } from '../../../common/type/serialize.js';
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
  isNumber,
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
import { blockLocalWrittenOnce } from '../../boxed-expression/effects-inference.js';
import { referenceTypeOf, referencesInForce } from '../references.js';
import { readsActivationHalf } from '../../boxed-expression/binders.js';
import { typeTextBindingsKey } from '../../boxed-expression/type-value-bindings.js';
import {
  isLibraryLowering,
  isShadowedSymbol,
  shadowsLibraryName,
} from '../../library-shadowing.js';
import { pipeFunctionCall, pipeStageAsCall } from '../../library/core.js';
import { fixedListIntegrals, trigProductOf } from '../../library/calculus.js';
import {
  trigPlanFits,
  trigSumOfPlan,
  type TrigPlan,
} from '../../numerics/oscillatory-quadrature.js';
import { COLOR_MEMBERS } from '../../library/colors.js';
import { literalMappedParameters } from '../../boxed-expression/function-literal.js';
import { pointwiseUntypedParameters } from './pointwise-parameters.js';
import {
  Builder,
  elementIndex,
  entryOf,
  sameArrayCells,
  sameFields,
  SEVERAL_SPACES,
  elementType,
  isRecord,
  withShape,
  isSubLane,
  isSubType,
  integerAsReal,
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
  WidenList,
  BIGINT_LANE,
  decline,
  fullyListed,
  handlerAnswer,
  hasOwnLowering,
  hasUnsettledShape,
  settlesNoShape,
  scalarSumOf,
  isDeclaredRecordType,
  isDictionaryType,
  isUntyped,
  LANE_MISMATCH,
  OUTSIDE_PROFILE,
  typeMismatch,
  listedOf,
  POSSIBLE_NOTHING,
  type DeclineReason,
  declaredRecord,
  STATIC_TYPE_ERROR,
  text,
  tupleBody,
  TUPLE_RULES,
  UNSETTLED_SHAPE,
  UntypedInputs,
  userBinding,
  type Binding,
  type Fn,
  type Frame,
  type Lowering,
  type Source,
} from './lower-context.js';
import { toBigint } from '../../boxed-expression/numerics.js';
import { widenLocalType } from '../../boxed-expression/boxed-value-definition.js';
import {
  isHostFunctionDefinition,
  isValueDef,
} from '../../boxed-expression/definition-guards.js';
import { isTransitivelyPure } from '../../boxed-expression/transitive-purity.js';
import {
  listLowering,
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
import {
  integralClosedForm,
  intervalQuadratureRefusal,
  intervalQuadratureSize,
} from '../interval-quadrature.js';
import { derivativeClosedForm } from '../derivative-closed-form.js';
import { logSpaceProduct } from '../../symbolic/log-space-product.js';
import {
  hasTypedCompileInput,
  compileInputType,
  isSymbolicCompileInput,
  withVarsValuesHidden,
} from '../vars-inputs.js';
import { prefersJetDerivative } from '../jet-derivative.js';
import {
  COLOR_INPUT,
  functionLowering,
  inputType,
  type EffectAssumption,
  isFreeMatrix,
  isUnionParam,
  rowsElementLane,
  tupleAxis,
  tupleOrInputType,
  tupleParts,
} from './lower-functions.js';
import {
  COLLECTION,
  enclosureInput,
  enclosureLowering,
  enclosureRefusal,
  isEnclosureCollection,
  isEnclosureNode,
} from './lower-enclosure.js';
import { MATRIX_HEADS, matrixLowering } from './lower-matrices.js';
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
  // The matrix operators (`matrices.matrix()`).
  ...MATRIX_HEADS,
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
]);

/** What the memo and `closedValue()` read of a node: the names it reads
 *  and writes (outside it), whether it has a loop, whether every head
 *  is a row that is not effectful, a construct or a constant of the slice, and the number of
 *  its nodes counted on every path (at most `CLOSED_SIZE`, plus one). */
type Facts = {
  names: Set<string>;
  writes: Set<string>;
  loop: boolean;
  slice: boolean;
  size: number;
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
 *  depth. A larger node is lowered, and its parts are folded. */
const CLOSED_SIZE = 10_000;

/** The frame names of the flags of a `Loop` (`loop()`): no symbol has a
 *  name that starts with a space. */
const SKIP = ' skip';
const DONE = ' done';

const NO_CLOSED_FORM = `a derivative with no closed form of at most ${CLOSED_SIZE} nodes in radians at compile time`;

/** The most nodes that one compilation lowers. A shared node, and the nodes
 *  equal to it, are lowered once per region (the memo of `value()`), so
 *  the two arms of an `If` that both read a shared graph lower it once
 *  each, and a chain of such `If`s takes a time and gives a text
 *  exponential in its depth. Over the limit the program declines. */
const NODE_LIMIT = 50_000;

/** `fold: false` (the `constantFold: false` option of the profile `ir`):
 *  no closed sub-expression is evaluated with `N()`. `mode: 'complex'`: a
 *  row that can leave the reals takes its complex signature unless its
 *  operands prove a real value (`OperatorRow.leaves`). `mode: 'bigint'`:
 *  every number is an integer, exact at any size (a closed node is the
 *  exact value of `evaluate()`); a real or complex value declines.
 *  `mode: 'interval'`: `'strict'`, with a real literal whose double is not
 *  its value marked `inexact`, and `x^(p/q)` of a literal rational `p/q`
 *  lowered as `Root(x, q)^p`. `iterationBudget`:
 *  a `Sum` or a `Product` of more passes than it is NaN (a list of NaN of
 *  the term's length for a list term). */
export type LowerOptions = {
  readonly fold?: boolean;
  readonly mode?: 'strict' | 'complex' | 'bigint' | 'interval';
  readonly iterationBudget?: number;
  /** The `vars` option: a name read as the host's text (`hostVarOp()`). */
  readonly vars?: readonly string[];
  /** The names of `vars` whose text reads the inputs object
   *  (`readsVarsObject()`): a function body reads one as an input. */
  readonly objectVars?: readonly string[];
  /** The text of each `vars` name, for the closed form of an integral
   *  (`integralClosedForm()`). */
  readonly varsTexts?: Readonly<Record<string, string>>;
  /** `false` (GLSL): a list parameter of a user function of no stated
   *  length takes the stated length of its argument at the first call. */
  readonly runtimeLengths?: boolean;
  /** A `Sum` or a `Product` of constant bounds of at most this many passes
   *  is written out, its body lowered once per index (`aggregate()` of
   *  `lower-lists.ts`). Default 0: none. */
  readonly unrollSums?: number;
  /** With `runtimeLengths`: a build, a `Range` or a reduction over a list
   *  of a constant length of at most this many elements is written out
   *  (`README.md`, "Lists", the short lists). Default 0: none. */
  readonly unrollBuilds?: number;
  /** Called when a sum or a short list starts an attempt to be written
   *  out (`sliceProgram()` lowers the loops again only after one). */
  readonly attempted?: () => void;
  /** The JavaScript target, not the interval mode: the lowerings that only
   *  JavaScript spells, such as the numeric derivative of a derivative with
   *  no closed form and the string lane. */
  readonly javascript?: boolean;
  /** The GLSL target: an array is an input that the code reads
   *  (`lower-arrays.ts`). */
  readonly glsl?: boolean;
  /** JavaScript (not the interval mode) and GLSL: the closed form of a
   *  definite integral in place of the quadrature. */
  readonly closedIntegrals?: boolean;
  /** JavaScript, whose runtime has a quadrature (GLSL has none): where the
   *  closed form of an integral is NaN, the quadrature runs. Without it,
   *  the closed form is the value alone. */
  readonly quadrature?: boolean;
};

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

/** A use of a list local written in place that it cannot have
 *  (`inPlace()` of `lower()`). */
type Misuse = 'write' | 'read' | undefined;
const worse = (a: Misuse, b: Misuse): Misuse =>
  a === 'write' || b === 'write' ? 'write' : (a ?? b);

/** The decline of a call of a function of the host with a list, a tuple
 *  or a record as an argument in a lowering that does not track the
 *  `Listed` of its values (`Lowering.trackListed`): `lowerWide()` lowers
 *  the program again with it on (CE-1652, step 5). No program that
 *  compiled before such arguments were admitted lowers twice. */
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
  options: LowerOptions = {}
): Program {
  const strings = stringConstants(false);
  try {
    return lowerWide(root, rows, options, strings);
  } catch (error) {
    if (
      !(error instanceof Decline) ||
      !strings.seen ||
      options.javascript !== true ||
      options.mode === 'bigint'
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

/** `lowerOnce()`, again with one more list local on the real lane at each
 *  `WidenList`, with the `Listed` of the values tracked after a
 *  `NeedsListed`, and with a call of a function being lowered taken as
 *  `effectful` after another decline of a lowering that took such a call
 *  as `may-fail` (`EffectAssumption`, CE-2255): the first assumption lets a
 *  recursive call be an element of a list (`Comprehension`), and the
 *  second is that of a function whose final effect is `effectful`. */
function lowerWide(
  root: Expression,
  rows: readonly OperatorRow[],
  options: LowerOptions,
  strings: StringConstants
): Program {
  // Each retry widens one more declaration; past `MAX_WIDENED` (a bound on
  // the retries, each a whole lowering) the program declines.
  const MAX_WIDENED = 16;
  const wide = new Set<Expression>();
  // The colour locals held in their space, marked `mixed` (CE-2292); a
  // declaration in `wide` too is held in OKLCh.
  const marked = new Set<Expression>();
  let track = false;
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
        track,
        assumption
      );
    } catch (error) {
      if (error instanceof NeedsListed && !track) {
        track = true;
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
      if (error instanceof Decline && !(error instanceof WidenList) && first)
        throw first;
      if (!(error instanceof WidenList)) throw error;
      if (
        wide.has(error.declaration) ||
        (error.marked && marked.has(error.declaration)) ||
        wide.size + marked.size >= MAX_WIDENED
      )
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

/** `lower()` with the list locals of the declarations `wide` on the real
 *  lane, the colour locals of `marked` marked `mixed` in their space, and
 *  the string constants of `strings`. */
function lowerOnce(
  root: Expression,
  rows: readonly OperatorRow[],
  options: LowerOptions,
  wide: ReadonlySet<Expression>,
  marked: ReadonlySet<Expression>,
  strings: StringConstants,
  trackListed = false,
  assumption?: EffectAssumption
): Program {
  const ce = root.engine;
  const bigint = options.mode === 'bigint';
  const interval = options.mode === 'interval';
  const callee = (name: string) => fns.effect(name);
  const effect = (i: Instr) => ownEffect(rows, i, callee);
  const inputBounds = new Map<V, readonly [number, number]>();
  const b = new Builder(
    (op) => rowOfOp(rows, op)?.row.effect === 'pure',
    effect,
    (i) => i.k === 'op' && isHostVarOp(i.op)
  );
  const frames: Frame[] = [{ names: new Map(), loop: false }];
  // The local scopes of the engine around the node being lowered
  // (`Lowering.scopes`).
  const scopes: Scope[] = [];
  // The memo of `value()`, keyed by the structural id of a node (`idOf()`),
  // so that equal sub-expressions that the source writes as separate nodes
  // are lowered once.
  // An entry keeps the decisions of `typeTests` of its node and of the
  // operands of its `And`, `Or` and `Not` (`testNodes()`): a structurally
  // equal test lowered from the memo is decided as the first one was.
  const memo = new Map<
    number,
    {
      v: V;
      region: Region;
      reads: [string, V | undefined][];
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
      ? !bigint && !interval && isNumbersList(e)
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
  /** The user function that the symbol `x` names, as an operand
   *  (`Map(f, L)`): the binding that its call `f(…)` reads
   *  (`operatorLiteral()` of `lower-lists.ts`). */
  const namedUser = (x: Expression & { symbol: string }) =>
    userBinding({
      operator: x.symbol,
      operatorDefinition: x.operatorDefinition,
      valueDefinition: x.valueDefinition,
      engine: x.engine,
    } as never);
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
      : handlerAnswer(
          e,
          cx.handlerLists,
          interval
            ? 'interval-javascript'
            : options.javascript
              ? 'javascript'
              : 'glsl'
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
  //   in the value are known once the value is lowered.
  // Any other place (a binding, an argument of a function, an element of a
  // list or of a tuple, a value of a dictionary, another list operator) can
  // give the value to a reader that tells an absent list from a list of
  // NaN. Another node that is not in the program (an expression of a
  // compile handler) has no known reader.
  const bodies = new Map<Expression, { nan: () => boolean; read: boolean }>();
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
  // The nodes whose value is a list of NaN for an absent list
  // (`conditional()`), checked again when a held value adds places
  // (`expression()`).
  const nanAccepted = new Set<Expression>();
  const declineNanList = (node: Expression): never =>
    decline(
      node,
      'an `If` with no else of a list arm whose value is read by other than `At`, `First`, `Last`, an arithmetic operator or a reduction'
    );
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
    known =
      (readers.get(e) ?? (body || h ? [] : undefined))?.every(([reader, i]) => {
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
          case 'Typed':
            return i === 0 && nanForAbsent(reader);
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
  // The root `Tuple`, or the last operand of a root `Block` that is one.
  let rootTuple: Expression | undefined = root;
  while (isFunction(rootTuple, 'Block')) rootTuple = rootTuple.ops.at(-1);
  if (!isFunction(rootTuple, 'Tuple')) rootTuple = undefined;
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
  /** `Lowering.sumProven`. */
  const sumProven = new Map<V, Type>();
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
    if (options.mode !== 'complex')
      return (
        options.mode !== 'bigint' &&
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
      if (frames[i].loop) outer = true;
    }
    return undefined;
  };
  const bound = (name: string) => lookup(name)?.binding.v;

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
      rowsElementLane(
        e.type.type,
        options.mode === 'complex' ? 'complex' : 'real'
      )
    );
  };

  const withFrame = <T>(loop: boolean, f: (frame: Frame) => T): T => {
    const frame: Frame = { names: new Map(), loop };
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
        loop: parts.some((t) => t.loop),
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
    };
    if (h === 'Assign' && isSymbol(e.ops[0])) info.writes.add(e.ops[0].symbol);
    // `(a, b) := …` writes each name; `AddTo(s, e)` writes `s`, and
    // `AddTo(At(L, i), e)` writes `L`.
    if (h === 'Assign' && isFunction(e.ops[0], 'Tuple'))
      for (const x of e.ops[0].ops) if (isSymbol(x)) info.writes.add(x.symbol);
    const sum = h === 'AddTo' ? e.ops[0] : undefined;
    const target = isFunction(sum, 'At') ? sum.ops[0] : sum;
    if (isSymbol(target)) info.writes.add(target.symbol);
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
      info.slice &&= t.slice;
      info.answered ||= t.answered;
      info.size = Math.min(CLOSED_SIZE + 1, info.size + t.size);
      t.names.forEach((n) => info.names.add(n));
      t.writes.forEach((n) => info.writes.add(n));
    }
    if (h === 'Block')
      for (const op of e.ops)
        if (isFunction(op, 'Declare'))
          for (const n of patternNames(op.ops[0])) info.writes.delete(n);
    known.set(e, info);
    return info;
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
          b.constant(k, 'real', interval ? 2 : undefined),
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
      !interval &&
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
      (!interval ||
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
      const signature = signatureOf(r, types, complex, bigint);
      if (signature === undefined)
        decline(
          node,
          !r.threads && types.some((t) => t.shape.length > 0)
            ? `\`${r.head}\` of a list`
            : `\`${r.head}\` of ${types.map((t) => `\`${typeToString(t, -1)}\``).join(', ')}${bigint ? ', whose value is not an integer (the bigint mode)' : ''}`,
          // A row off the integer lane: the bigint mode refuses it.
          bigint && signatureOf(r, types, complex, false) !== undefined
            ? BIGINT_LANE
            : undefined
        );
      // An integer power is an integer for an exponent proved `>= 0`
      // only (`n^m` is a rational at `m < 0`).
      const j = r.leaves?.integer;
      if (bigint && j !== undefined && !nonnegative(given[j]))
        decline(
          node,
          `\`${r.head}\` of an exponent that is not proved nonnegative, whose value can be a rational (the bigint mode)`,
          BIGINT_LANE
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
        lists.checks &&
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
      const out = b.op(signature[2], operands, t);
      return tuple === undefined
        ? out
        : keep(tuple, out, t.shape.length - type(tuple).shape.length);
    };
    if (typeof r.arity === 'number' || r.arity === 'chain')
      return operation(args);
    return args.slice(1).reduce((x, y) => operation([x, y]), args[0]);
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

  /** `Equal(x, y)` of two booleans, and of two lists or two tuples of real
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
      const not = (v: V) => apply(node, 'Not', [v]);
      return apply(node, 'Or', [
        apply(node, 'And', [x, y]),
        apply(node, 'And', [not(x), not(y)]),
      ]);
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
      [{ length, at: (k) => apply(node, 'Equal', [p.at(k), q.at(k)]) }],
      b.constant(true, 'boolean'),
      undefined,
      true
    );
    return stated
      ? all
      : apply(node, 'And', [apply(node, 'Equal', [p.length, q.length]), all]);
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
    if (options.runtimeLengths === false && isFunction(node))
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
    if (component && typeof cells === 'object' && !cells.tuple && !cells.color)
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

  /** The first `At` of a list of records at an index not proven in range,
   *  and the first discharge (`IsMissing`, `Coalesce`, `AssertPresent`) of
   *  a record, of this lowering (`absent()`). */
  let recordAt: Expression | undefined;
  let recordDischarge: Expression | undefined;
  /** A record is not absent in compiled code: out of range, `At` of a list
   *  of records gives a value that no discharge reads as absent. So a
   *  lowering with both an `At` of a list of records whose index is not
   *  proven in range and a discharge of a record declines (README,
   *  "Records"), checked as each is lowered, before the passes fold a read
   *  away. */
  const absentRecord = (): void => {
    if (recordAt !== undefined && recordDischarge !== undefined)
      decline(
        recordDischarge,
        `\`${recordDischarge.operator}\` of a record, in a program with ${recordAt.toString()}, an element of a list of records at an index that can be out of range (compiled code does not read the absent record)`
      );
  };

  /** `At(l, i)` of a list or a tuple `l` and a scalar index `i`. */
  const at = (e: Expression, l: V, i: V): V => {
    const t = type(l);
    if (isRecord(t)) return records.at(e, l, i);
    if (t.lane === 'record') {
      const n = t.shape[0];
      const length = typeof n === 'number' ? n : constant(n.v);
      if (elementIndex(length, constant(i)) === undefined) {
        recordAt ??= e;
        absentRecord();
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
    // absent row must not fail, and no program of Tycho's corpus reads
    // one), as do GLSL, the interval mode and the bigint mode. The one
    // exception is a row of a list of lists of numbers of stated lengths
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
      const reals = points && isSubLane(t.lane, 'real');
      const booleans = flat && t.lane === 'boolean';
      if (
        options.javascript &&
        !bigint &&
        !tuples.has(l) &&
        isSubLane(t.lane, 'real') &&
        t.shape.length > 1 &&
        t.shape.slice(1).every((m) => typeof m === 'number') &&
        wholeProgram(e)
      )
        return apply(e, ofOp('atrow'), [l, i]);
      if (!options.javascript || bigint || !(reals || booleans))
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
    if (flat && t.lane === 'string' && options.javascript && !bigint) {
      const j = elementIndex(n, k);
      return j === undefined
        ? apply(e, ofOp('text.at'), [l, i])
        : apply(e, ofOp('text.elem'), [l, b.constant(j, 'integer')]);
    }
    return apply(e, 'At', [l, i]);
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

  /** The list operands of an integrand integrated element by element, each
   *  read as its element at the index of the loop, while the loop is
   *  lowered (`elementIntegral()`). */
  const elementLeaves = new Map<Expression, V>();
  /** The integrals of a list integrand lowered as the integral of one
   *  element (`elementIntegral()`): their integrand is read with
   *  `elementLeaves`, so neither their closed form nor a split applies. */
  const elementIntegrals = new Set<Expression>();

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
  const sums = options.javascript === true && !bigint && !interval;
  let sumRead: Expression | undefined;
  const sumAdmitted: boolean[] = [];
  const sumNodes: Expression[] = [];
  /** `x`, whose value the caller reads even when it is a sum. */
  const moved = (x: Expression): Expression => {
    sumRead = x;
    return x;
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
      `a value of type \`${typeToString(t, -1)}\`, known only when the code runs, ${how}: test its type first (\`if v is ${typeToString(t.arms![t.arms!.length - 1], -1)} { … }\`)`
    );
  b.check = (i: Instr): void => {
    const sum = (v: V) => type(v).lane === 'sum';
    const at = sumNodes[sumNodes.length - 1] ?? root;
    const refuse = (v: V | undefined, how: string) => {
      if (v !== undefined) sumDecline(at, type(v), how);
    };
    if (i.k === 'op') {
      if (!i.op.startsWith('sum.'))
        refuse(i.args.find(sum), `read by the operation \`${i.op}\``);
    } else if (i.k === 'list') refuse(i.args.find(sum), 'in a list or a tuple');
    else if (i.k === 'loop')
      refuse([...i.init, ...i.body.yields].find(sum), 'carried by a loop');
    else if (i.k === 'region')
      refuse(
        [...i.args, ...i.regions.flatMap((r) => r.yields)].find(sum),
        'made at each element of a list'
      );
  };

  /** Lower `e`. With `want` false its value is not used (a statement).
   *  `entryResult` admits tagged dictionaries at the return site, and a
   *  sum. */
  const value = (
    e: Expression,
    want = true,
    entryResult = false
  ): V | undefined => {
    const admitted = entryResult || sumRead === e;
    sumRead = undefined;
    sumAdmitted.push(admitted);
    sumNodes.push(e);
    // The values made from here on are those of this node (`sumProven`).
    const first = b.types.length;
    let v: V | undefined;
    try {
      v = valueOfNode(e, want, entryResult);
    } finally {
      sumAdmitted.pop();
      sumNodes.pop();
    }
    if (v !== undefined && type(v).lane === 'sum') {
      if (!admitted) sumDecline(e, type(v), 'read by an operator');
      // The static type of the node is a type of the value
      // (`Lowering.sumProven`).
      // Only of a node that made the value: the static type of a node that
      // reads a value made before it (a name, a block that ends with one)
      // can hold on its path only, and the table is read on every path.
      const [t, known] = [e.type.type, sumProven.get(v)];
      if (
        v >= first &&
        !isUntyped(t) &&
        (known === undefined || isSubtype(t, known))
      )
        sumProven.set(v, t);
    }
    return v;
  };
  const valueOfNode = (
    e: Expression,
    want: boolean,
    entryResult: boolean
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
    // The root `Tuple` is lowered where it is (`rootParts`), and a literal
    // at a parameter of the lane `rows` (`rowsArgument()`) is of that lane
    // there only: its value is not shared with an equal node elsewhere.
    const shared =
      want &&
      !entryResult &&
      isFunction(e) &&
      e !== rootTuple &&
      facts(e).writes.size === 0 &&
      !emptyLanes.has(e) &&
      !lists.isRowsArgument(e);
    const id = shared ? idOf(e) : 0;
    if (shared) {
      const m = memo.get(id);
      if (
        m !== undefined &&
        b.isOpen(m.region) &&
        // A `mixed` opaque field is lowered at each read, where `field()` of
        // `lower-records.ts` admits only a copy into a constructor.
        type(m.v).opaque !== 'mixed' &&
        m.reads.every(([n, v]) => bound(n) === v)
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
      v = wholeOnly(e, node(e, want, entryResult), admitted);
    } finally {
      if (scope !== undefined) scopes.pop();
      rowsNode = undefined;
    }
    const lane = v === undefined ? undefined : type(v).lane;
    if (bigint && (lane === 'real' || lane === 'complex' || lane === 'color'))
      decline(
        e,
        `a ${lane} value: the bigint mode computes integers and booleans only`,
        BIGINT_LANE
      );
    if (lane === 'string' && (!options.javascript || bigint))
      decline(e, 'a string: text compiles on javascript only');
    if (shared && v !== undefined && b.effects === effects) {
      const reads = [...facts(e).names].map((n): [string, V | undefined] => [
        n,
        bound(n),
      ]);
      const tests = testNodes(e).map((x) => typeTests.get(x));
      const sumsOf = testNodes(e).map((x) => sumTests.get(x));
      memo.set(id, {
        v,
        region,
        reads,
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
    // The fields are read as `ListFrom` reads those of the arguments.
    const r = b.list(
      kept.map((k) =>
        b.op('field', [l, b.constant(k, 'integer')], {
          ...fieldValueType(t.fields![k]),
          constant: undefined,
        })
      ),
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
      !options.runtimeLengths ||
      interval ||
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
  const wholeRows = (e: Expression, entryResult = false): V => {
    rowsRead = e;
    try {
      // A matrix of run-time size is read as its rows where a value of the
      // lane `rows` is read whole (a reader of the rows, a local, an arm,
      // the result).
      const v = value(e, true, entryResult)!;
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
      !options.javascript ||
      bigint ||
      interval ||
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

  const node = (
    e: Expression,
    want: boolean,
    entryResult: boolean
  ): V | undefined => {
    if (++lowered > NODE_LIMIT)
      decline(root, `more than ${NODE_LIMIT} nodes to lower`);
    // A number literal, or a structural `Rational(p, q)` of the library: the
    // number `p/q` (`exactRational()`, CE-1499).
    const n = literalNumber(e);
    if (n !== undefined)
      return (
        number(n, interval ? literalUlps(n.numericValue) : undefined) ??
        decline(e, 'a complex number with an infinite part')
      );
    if (isSymbol(e)) return symbol(e, want);
    if (isString(e)) return b.constant(e.string, 'string');
    if (isDictionary(e)) return records.dictionary(e);
    // An array that a value of a name holds: a reference of the program.
    if (isMutableArray(e)) return arrays.ref(e);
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
    if (interval && typeof claim === 'object' && claim.kind === 'value')
      if (typeof claim.value === 'boolean' && e.isPure === true)
        return b.constant(claim.value, 'boolean');
    const user = userBinding(e);
    // The value kind `enclosure`: a call that the kind cannot lower
    // declines (`enclosureRefusal()`).
    if (interval) {
      const refused = enclosureRefusal(
        e,
        user !== undefined ||
          fns.recursive(e) ||
          (!created.has(e) && hasOwnLowering(e.operator, e.operatorDefinition))
      );
      if (refused !== undefined) decline(e, refused);
    }
    // A protocol method on a record: the implementation that the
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
      // A function whose declared result is `nothing` (`draw(...args) ->
      // nothing`): its value is read only where a call of a function of
      // the host of that result is (`nothingPlace()`); its body is lowered
      // as a statement (`define()` of `lower-functions.ts`; CE-1652,
      // step 5).
      const nothing =
        user !== undefined
          ? fns.declaresNothing(e, user)
          : fns.recursiveNothing(e);
      if (nothing && want && !nothingPlace(e))
        decline(
          e,
          `a call of \`${e.operator}\`, whose value Nothing is read`,
          POSSIBLE_NOTHING
        );
      const v = fns.call(e, user, undefined, () => nanForAbsent(e));
      return nothing && !want ? undefined : v;
    }
    // A host's handler (of a library head, or of a host operator): its
    // expression is lowered in place of `e`.
    const answer = handled(e);
    if (typeof answer === 'string') decline(e, answer);
    if (answer !== undefined)
      return entryResult ? wholeRows(answer, true) : value(answer, want);
    // A closed form is computed with the library's operators.
    if ((e.operator === 'D' || e.operator === 'Integrate') && facts(e).answered)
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
        if (!javascript)
          decline(
            e,
            `a value of the type \`${keyName(d.nominal)}\`, a record: records compile on javascript only`
          );
        return records.payload(e, d);
      }
      // The constructor of a named tuple type: a record. A `List()`
      // operand has the lane of the type of its field (`list<string>`;
      // `placeEmptyLists()`, CE-1918).
      const construct = () =>
        withPlacedEmptyLists(e, 'unknown', () => records.construct(e));
      if (d !== undefined && recordConstructor(e) !== undefined)
        return construct();
      if (isHostDefinition(e)) return hostCall(e, want);
      if (recordConstructor(e) !== undefined) return construct();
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
    if (interval && isEnclosureCollection(e.type.type)) decline(e, COLLECTION);
    if (interval && isEnclosureNode(e)) return enclosures(e);
    checkTextDomains(e);
    checkIntegerDomains(e);
    const closed = closedValue(e);
    if (closed !== undefined) return closed;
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
          whole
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
            whole
          );
        return conditional(
          e,
          clauses,
          undefined,
          want,
          undefined,
          undefined,
          whole
        );
      }
      case 'Block':
        return block(e, want, entryResult);
      case 'List': {
        // A list, or a record of elements of several lanes; a list of
        // lists of run-time length is of the lane `rows` (CE-1736).
        // The interpreter holds it as `List()`, so it is listed when the
        // literal is held as written (`literalListed()`; CE-1906).
        // A `List()` that no place gives a lane (`placeEmptyLists()`, an
        // arm, a parameter) takes the integer lane, as a conditional whose
        // arms are all `List()` does: it has no element that an operator
        // can read, and a join with a list of another lane widens it or
        // declines (`First(Tuple(List(), n))`, #638).
        const empty =
          e.nops !== 0
            ? undefined
            : (emptyLanes.get(e) ??
              (!interval && options.runtimeLengths && !emptyLanes.has(e)
                ? 'integer'
                : undefined));
        if (empty != null) return literalListed(e, [], emptyList(e, empty));
        // A long list of numbers: each element is listed.
        const packed = numbersLiteral(e);
        if (packed !== undefined) return literalListed(e, [], packed);
        const elements = oneSpace(
          e,
          e.ops.map((op) => value(op)!)
        );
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
        const parts =
          e === rootTuple
            ? withMaterializedMatrices((keep) =>
                e.ops.map((op) => {
                  const v = value(op)!;
                  keep(v);
                  return v;
                })
              )
            : e.ops.map((op) => value(op)!);
        const t = parts.map(type);
        // A root `Tuple` (or the last operand of a root `Block`) of tuples
        // or of elements not of one shape (`Tuple(H)` of a list of run-time
        // length) is no value of the program: the entry returns the array
        // of its elements.
        if (
          e !== rootTuple ||
          (!parts.some((v) => tuples.has(v)) &&
            t.every(
              (x) => same(x.shape, t[0].shape) && !lengthValues(x).length
            ))
        ) {
          const v =
            records.literal(e, parts, true, readers.has(e)) ??
            literalListed(e, parts, tuple(e, parts));
          knownElements.set(v, parts);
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
        return lists.comprehension(e);
      case 'ParallelComprehension':
        if (!options.javascript)
          decline(e, 'a parallel comprehension (JavaScript only)');
        parallel ??= e;
        return lists.parallelComprehension(e);
      case 'Zip':
        return readToShortest(e, () => pointList(e));
      case 'ListJoin':
        return knownJoin(e) ?? lists.join(e);
      case 'DictionaryFrom':
        return dictionaryFrom(e);
      case 'Keys': {
        if (!javascript || e.nops !== 1) decline(e, 'unsupported `Keys`');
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
        return lists.joinLists(e);
      case 'RandomChoice': {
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
      }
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
      case 'At': {
        if (e.nops !== 2) decline(e, '`At` with an index for each level');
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
        // An element of a list of rows whose lengths can differ (an input
        // or a parameter of the lane `rows`): `At(At(g, i), j)`, NaN where
        // an index is out of range of the list or of its row, as `At` of a
        // number.
        const outer = e.ops[0];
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
            return b.op(
              lane === 'integer' ? 'rows.at.int' : 'rows.at',
              [g, i, j],
              scalarType(lane)
            );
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
          const i = scalar(e.ops[1]);
          if (!isSubLane(type(i).lane, 'real'))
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
        const rows = lists.chunks(e.ops[0]);
        if (rows !== undefined && typeof rows !== 'number')
          return readRow(e, rows);
        const [l, i] = [rows ?? value(e.ops[0])!, value(e.ops[1])!];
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
        )
          return lists.over(
            e,
            lists.listSource(i),
            '',
            (x) => at(e, l, x),
            false,
            e
          );
        if (type(i).shape.length > 0)
          decline(e.ops[1], 'a list where a scalar is required');
        return at(e, l, i);
      }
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
        const p = part(e, e.ops[0], k);
        if (p !== undefined) return p;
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
        return at(e, rows ?? value(e.ops[0])!, i);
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
        const v = bigint ? roundedQuotient(e) : undefined;
        if (v !== undefined) return v;
        break;
      }
      case 'Divide': {
        const v = bigint ? flooredQuotient(e) : undefined;
        if (v !== undefined) return v;
        break;
      }
      case 'Multiply':
        return (bigint ? flooredQuotient(e) : undefined) ?? product(e);
      case 'Power': {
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
        // local `c` of `let c = n^2` is `number` there); the bigint mode
        // has `pow.int`.
        const m = interval || bigint ? undefined : literalExponent(e);
        const sign = bigint ? signPower(e) : undefined;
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
        if (interval && e.nops === 2) {
          const x = value(e.ops[0])!;
          if (type(x).shape.length > 1 && tuples.get(x) !== 1)
            return apply(e, 'Power', [x, value(e.ops[1])!]);
        }
        const exponent = literalNumber(e.ops[1]);
        const nv = exponent?.numericValue;
        const float =
          !interval || nv === undefined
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
          interval && typeof nv === 'object' && nv.isExact
            ? exponent!.toRational()
            : null;
        if (pq === null || !pq.every(Number.isSafeInteger) || pq[1] < 2) {
          if (!interval || e.nops !== 2) break;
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
        return integerList(e, cx);
      case 'FromDigits':
        return fromDigits(e, cx);
      case 'String': {
        // The text of each operand (`lower-strings.ts`), joined by the
        // rows of `String`.
        const texts = stringOf(e, {
          numbers: javascript && !bigint && !interval,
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
          constant(base) === n && (!interval || type(base).lane === 'integer');
        if (is(10)) return apply(e, 'Log', [x]);
        if (is(2) && type(x).lane !== 'complex' && options.mode !== 'complex')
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
        if (tol === undefined && interval)
          decline(e, '`Chop` with a tolerance that is not a constant');
        return apply(e, 'Chop', [
          x,
          tol === undefined ? stated! : b.constant(tol, 'real'),
        ]);
      }
      case 'Length': {
        // The count of the cells of an array.
        const array = e.nops === 1 ? arrayBase(e.ops[0]) : undefined;
        if (array !== undefined) return arrays.length(e, array);
        // Of a tuple input read part by part (`tupleParts()`): the number
        // of its parts, which its type states (CE-2573).
        const whole = e.nops === 1 ? e.ops[0] : undefined;
        const tuple = isSymbol(whole) ? partsOwner(whole) : undefined;
        if (
          tuple?.binding.role === 'input' &&
          tuple.binding.parts !== undefined
        )
          return b.constant(tuple.binding.parts.length, 'integer');
        // The length of a list local written in place: no write changes it.
        const owned = isSymbol(e.ops[0]) ? lookup(e.ops[0].symbol) : undefined;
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
        // Of a string (its static type): the number of its characters.
        if (e.nops === 1 && isSubtype(e.ops[0].type.type, 'string')) {
          const s = scalar(e.ops[0]);
          if (type(s).lane !== 'string') decline(e, '`Length` of a non-string');
          return apply(e, ofOp('text.length'), [s]);
        }
        // Of a row at an index known at run time: NaN where it is absent.
        const s = lists.source(e.ops[0], true, true);
        if (typeof s !== 'number') return rowLengths.get(s.length) ?? s.length;
        // Read the dictionary once, including effects in its fields.
        const t = type(s);
        if (isRecord(t) && t.head === 'Dictionary')
          return b.constant(t.fields!.length, 'integer');
        decline(e.ops[0], 'a scalar where a list is required');
      }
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
      case 'Sort':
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
        // (`lower-match.ts`); otherwise not compiled.
        const decided = matches.element(e);
        if (decided !== undefined) return decided;
        break;
      }
      case 'StartsWith':
      case 'EndsWith':
        // Of strings: the rows of the string lane (CE-1530); of lists, the
        // list operators (CE-1531).
        if (isSubtype(e.ops[0].type.type, 'string')) break;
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
      case 'MatrixMultiply':
      case 'RowReduce':
      case 'Rank':
      case 'Shape':
      case 'Flatten':
      case 'Reshape':
      case 'Cross':
        return matrices.matrix(e);
      case 'Range': {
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
            l.ops.every(
              (x) => isNumber(x) && x.im === 0 && Number.isFinite(x.re)
            )
          )
            return value(l)!;
        }
        return lists.built(e, s.length, s.at);
      }
      // `Repeat(v, n)`: a build of `n` copies of `v`. A pure `v` is lowered
      // once; the interpreter evaluates a `v` that is not pure once per
      // element, in order (none for a count of 0), so such a `v` is the body
      // of the build, as the body of a `Map`. The count is that of
      // `Range(1, n)`: 0 for `n < 1`.
      case 'Repeat': {
        if (e.nops !== 2)
          decline(e, '`Repeat` with no count (an unbounded list)');
        const v = cx.canReuseValue(e.ops[0]) ? value(e.ops[0])! : undefined;
        const n = scalar(e.ops[1]);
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
      }
      case 'Map':
        if (e.nops > 2) return lists.mapLists(e);
        if (e.nops !== 2) decline(e, '`Map` with no list');
        return lists.build(e, e.ops[1], e.ops[0], false);
      // `ListFrom(L)` has the elements of `L`; for a function of the host
      // it is a `List` where `L` can be a lazy collection
      // (`listFromListed()`).
      case 'ListFrom': {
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
            decline(
              e,
              '`ListFrom` of arguments with a list of a carried length'
            );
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
        if (
          v === undefined ||
          tuples.get(v) === 0 ||
          type(v).shape.length === 0
        )
          decline(e, '`ListFrom` of other than one list');
        return listFromListed(e, v);
      }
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
          ? wholeRows(passed(e.ops[0]))
          : value(passed(e.ops[0]), want);
      case 'WithRandomSeed': {
        // The value of the frame, admitted whole where the frame is.
        const whole = passesWhole(e);
        // `WithRandomSeed(537911, Random())`, the random constant of a host:
        // a number as the seed and one draw give one value at every call,
        // the interpreter's, as a literal.
        if (
          want &&
          options.fold !== false &&
          !bigint &&
          !interval &&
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
        if (want && options.glsl !== true && handled(e) === undefined) {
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
        const c = closedForm(e, () => derivativeClosedForm('D', e.ops));
        if (c !== undefined) return value(c, want);
        const name = e.nops === 2 && isSymbol(x) ? x.symbol : '';
        if (!options.javascript || !name || body.isPure !== true)
          decline(e, NO_CLOSED_FORM);
        if (!lookup(name) && !ce.lookupDefinition(name))
          decline(
            x,
            `the variable \`${name}\` of a derivative is not declared`
          );
        const point = scalar(lookup(name) ? x : ce.box(name));
        if (!isSubLane(type(point).lane, 'real'))
          decline(e, 'the point of a derivative is not real');
        // A read of a `vars` name in the body is not an effect here: it
        // gives the same value at each point of the stencil, as the
        // interpreter's one value of the name (`Builder.changes()`), so a
        // slider of a plot host can set a coefficient (CE-2924).
        const effects = b.changes();
        const [out] = region(
          'derivative',
          [point],
          ...realBody(e, name, body, 'a derivative'),
          e
        );
        if (b.changes() !== effects) decline(e, 'a derivative with an effect');
        return out;
      }
      case 'ND': {
        // `ND(f, x)` of a function literal of one parameter whose body is a
        // pure real number: the stencil of `D` with no closed form
        // (`_SYS.nd`), which the interpreter's `ND` runs too
        // (`stencilDerivativeAt()`). JavaScript only.
        const [f, x] = e.ops;
        if (!options.javascript)
          decline(e, 'ND on another target than javascript');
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
        if (f.ops[0].isPure !== true)
          decline(e, 'ND of a function with an effect');
        const point = scalar(x);
        if (!isSubLane(type(point).lane, 'real'))
          decline(e, 'the point of a derivative is not real');
        // A read of a `vars` name is not counted, as for `D` (CE-2924).
        const effects = b.changes();
        const [out] = region(
          'derivative',
          [point],
          ...realBody(e, name, f.ops[0], 'a derivative'),
          e
        );
        if (b.changes() !== effects) decline(e, 'a derivative with an effect');
        return out;
      }
      case 'Limit': {
        // A closed limit only: its value at compile time, the interpreter's
        // (`N()`). Another limit declines: the interpreter computes a
        // symbolic limit at each point first, which no kernel of the
        // runtime reproduces (the numeric limit is NaN at a jump near the
        // point, CE-1232). The interval mode declines: the double of `N()`
        // need not enclose the limit.
        if (interval) decline(e, 'a limit in the interval mode');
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
        if (!interval || e.nops !== 1) break;
        return apply(e, 'Arctan2', [
          b.constant(0, 'integer'),
          value(e.ops[0])!,
        ]);
      case 'Apply': {
        // `Apply(Function(body, p1, …), a1, …)`: the body with each
        // parameter bound to its argument, each argument evaluated once, in
        // order, before it. (`Apply(g, x)` of a name is the call `g(x)` in
        // the canonical form.) `Apply(Derivative(g, n…), a1, …)` is the
        // application of the function literal of the derivative; with none,
        // the stencil of a first derivative on JavaScript, or a decline; and
        // at a total order of 3 or more of a large
        // body (the rule of the forward mode, `prefersJetDerivative()`)
        // before the engine is asked. An `Apply` admitted whole passes the
        // admission to the body (`passesWhole()`): a list of rows as its
        // value.
        const wholeValue = passesWhole(e);
        const [g, ...args] = e.ops;
        if (isFunction(g, 'Field') && g.nops === 2) {
          const member = colorMemberCall(g.ops[0], g.ops[1], args);
          if (member !== undefined) return member;
        }
        let f: Expression | undefined = g;
        if (isFunction(g, 'Derivative')) {
          const h = g.ops[0];
          const lit = isSymbol(h) ? userBinding(h as never)?.literal : h;
          const k = g.ops
            .slice(1)
            .reduce((n, o) => n + Math.floor(o.N().re), 0);
          if (!(k >= 3) || lit === undefined || !prefersJetDerivative(lit, k))
            f = closedForm(g, () => derivativeClosedForm('Derivative', g.ops));
          if (f === g || f === undefined) {
            // With no closed form, JavaScript takes the stencil of the
            // runtime, as for `D(f(x), x)`, at a first derivative of a
            // function literal of one parameter whose body is a pure real
            // number: the interpreter's numeric value of `f'(a)` (CE-1945).
            // The order is the literal 1, and the engine's `Derivative(f, 1)`
            // stays whole: then the interpreter's `N()` runs the same stencil
            // (`numericDerivativeOfApply()`). A partial closed form (one that
            // keeps `Derivative(Min, 1, 0)`) stays unevaluated there, so it
            // declines.
            const name =
              isFunction(lit, 'Function') && lit.nops === 2
                ? parameterName(lit.ops[1])
                : undefined;
            const order = g.ops[1];
            if (
              !options.javascript ||
              g.nops !== 2 ||
              !isNumber(order) ||
              order.re !== 1 ||
              args.length !== 1 ||
              name === undefined ||
              !isFunction(lit, 'Function') ||
              lit.ops[0].isPure !== true ||
              !isFunction(g.evaluate(), 'Derivative')
            )
              decline(g, NO_CLOSED_FORM);
            const point = scalar(args[0]);
            if (!isSubLane(type(point).lane, 'real'))
              decline(e, 'the point of a derivative is not real');
            // The stencil of the call `f(t)`, not of the body written here:
            // a call reads the free names of the body where `f` is defined
            // (a name that this walk binds, a `Sum` index `a`, is not read).
            // The call holds `h` itself, so its binding is the one the
            // derivative was admitted for, not the one of a name in scope.
            const call = ce.function('Apply', [h, ce.symbol(name)]);
            // A read of a `vars` name is not counted, as for `D` (CE-2924).
            const effects = b.changes();
            const [out] = region(
              'derivative',
              [point],
              ...realBody(e, name, call, 'a derivative'),
              e
            );
            if (b.changes() !== effects)
              decline(e, 'a derivative with an effect');
            return out;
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
        // of lists of two lengths not stated (`rowsInput()`). A union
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
        const settledUnion = (t: Type | undefined): t is Type =>
          t !== undefined &&
          options.javascript === true &&
          !bigint &&
          !interval &&
          !settlesNoShape(t) &&
          (tupleOrInputType(t, cx.wide) ?? rowsInput(t)) === undefined &&
          isUnionParam(t, true);
        const unions = names.map((_, i) => {
          const t = statedType(applied, i);
          if (!settledUnion(t)) return undefined;
          // A parameter of such a literal, declared `any`, holds a value of
          // the static type of its own argument.
          const own = args[i].valueDefinition;
          const s = (own && cx.appliedParams.get(own)) ?? args[i].type.type;
          if (isUntyped(s) || !isSubtype(s, t))
            decline(
              args[i],
              `an argument of \`Apply\` of type \`${engineTypeToString(s)}\` for the parameter \`${names[i]}\` of type \`${engineTypeToString(t)}\`, which does not prove an arm of the union`
            );
          return s;
        });
        if (unions.some((t) => t !== undefined))
          applied = fns.retypeApplied(e, applied, unions) ?? applied;
        const sig = applied.type.type;
        const declared = applied.ops.slice(1).map((p, i) => {
          if (!isFunction(p, 'Typed')) return undefined;
          const t = statedType(applied, i);
          if (t !== undefined && settlesNoShape(t)) return undefined;
          const ir =
            t === undefined
              ? undefined
              : (tupleOrInputType(t, cx.wide) ?? rowsInput(t));
          // A proven union (above), of a literal that could not be boxed
          // again.
          if (unions[i] !== undefined && settledUnion(t)) return undefined;
          if (t === undefined || ir === undefined)
            decline(
              p,
              `a parameter of \`Apply\` whose type is not a scalar, a list or a tuple of numbers${t === undefined ? '' : ` (\`${engineTypeToString(t)}\`)`}`,
              t !== undefined && hasUnsettledShape(t)
                ? UNSETTLED_SHAPE
                : undefined
            );
          return { ...ir, tuple: tupleAxis(t), t };
        });
        // Explicit broadcast maps even when the body reduces or ignores
        // the parameter, or reads it as a scalar bound or condition. Other
        // arguments bind whole. With no declared map, a pointwise use of
        // an untyped parameter permits the same loop as an optimization.
        const broadcast = literalMappedParameters(sig);
        const pointwise =
          broadcast === undefined
            ? pointwiseUntypedParameters(applied, sig)
            : [];
        const whole = declared.map((d) => (d?.shape.length ?? 0) > 0);
        const values = args.map((a, i) => {
          const d = declared[i];
          // A parameter of the lane `rows` binds a list of lists of
          // run-time length whole, as a parameter of a user function does:
          // of lists of integers, one of lists of integers only.
          if (d?.lane === 'rows') {
            // A `List` literal at a parameter of a type other than a matrix
            // type: `List()` and rows of different lengths are of the lane
            // `rows` (`rowsArgument()`, CE-2571, CE-2610).
            const element = isFreeMatrix(d.t)
              ? undefined
              : rowsElementLane(d.t, cx.wide);
            let raw =
              element === undefined
                ? wholeRows(a)
                : lists.rowsArgument(a, element);
            // A list of rank 2 binds as its rows (`matrixRows()`), whose
            // rows have its stated length: at a parameter of a matrix
            // type, and at one of type `list<list<integer>>` (#638).
            if (type(raw).lane !== 'rows')
              raw = lists.matrixRows(e, raw) ?? raw;
            if (type(raw).lane !== 'rows')
              decline(
                a,
                `an argument of \`Apply\` for the parameter \`${names[i]}\`, a list of lists of two lengths not stated, that is not a list of lists of run-time length`
              );
            if (
              rowsElementLane(d.t) === 'integer' &&
              (rowsElements.get(raw) ?? rowsLaneOf(a)) !== 'integer'
            )
              decline(
                a,
                `an argument of \`Apply\` of type \`${engineTypeToString(a.type.type)}\` for the parameter \`${names[i]}\` of lists of integers`
              );
            // A parameter of a matrix type binds a value whose rows have
            // one length (`rowWidths`), which the body reads: the
            // interpreter gives `incompatible-type` for another.
            if (isFreeMatrix(d.t) && !rowWidths.has(raw))
              decline(
                a,
                `an argument of \`Apply\` for the parameter \`${names[i]}\`, a matrix, whose rows can have different lengths`
              );
            return raw;
          }
          // The checks read the argument before it is widened to the lane
          // of its parameter, so a widening cannot hide a mismatch. `List()`
          // at a parameter declared a flat list of integers or reals is the
          // empty list of that lane.
          const empty = d === undefined ? undefined : emptyListLane(a, d.t);
          const raw =
            empty === undefined ? value(a)! : emptyList(a as Fn, empty);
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
            const want: IRType = {
              lane: d.lane,
              shape: d.shape.map((m) => (m === 'run-time' ? n : m)),
            } as IRType;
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
              tuples.get(raw) !== d.tuple ||
              n === undefined ||
              !isSubType(t, want, constant) ||
              !isSubtype(a.type.type, d.t)
            )
              notDeclared('');
            return v;
          }
          // A tuple is one argument even at a broadcastable parameter.
          const maps =
            broadcast === undefined
              ? pointwise[i] === true
              : broadcast(i) && tuples.get(raw) !== 0;
          if (d === undefined && t.shape.length > 0 && !maps) {
            whole[i] = true;
            return raw;
          }
          const flat =
            t.shape.length === 1 &&
            !tuples.has(raw) &&
            (t.lane === 'real' || t.lane === 'integer');
          if (t.shape.length > 0 && !(maps && flat))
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
          type(v).shape.length > 0 && !whole[i]
            ? lists.listSource(v)
            : undefined
        );
        const mapped = sources.filter((s) => s !== undefined);
        if (new Set(mapped.flatMap((s) => constant(s.length) ?? [])).size > 1)
          decline(e, '`Apply` of lists of different lengths');
        if (mapped.length > 0) {
          const length =
            broadcast === undefined
              ? lists.shortest(e, mapped)
              : lists.broadcastLength(e, mapped);
          const cell = (k: V) =>
            withFrame(true, (frame) => {
              names.forEach((n, i) =>
                frame.names.set(n, {
                  v: sources[i]?.at(k) ?? values[i],
                  role: 'index',
                })
              );
              return value(applied.ops[0])!;
            });
          return lists.over(
            e,
            { length, at: (k) => k },
            '',
            cell,
            false,
            applied
          );
        }
        return withFrame(false, (frame) => {
          names.forEach((n, i) =>
            frame.names.set(n, { v: values[i], role: 'index' })
          );
          return wholeValue
            ? wholeRows(applied.ops[0])
            : value(applied.ops[0], want);
        });
      }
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
        // `Pipe(x, f)` is the call that the interpreter evaluates
        // (`pipeStep()` of `library/core.ts`): a stage that takes the topic
        // as an implicit argument (`Take(10)`) is that completed call; a
        // unary function literal or a name is `Filter(x, f)`, `Map(f, x)`
        // or the call `f(x)`, as the static types decide
        // (`pipeFunctionCall()`), and declines when they do not. Any other
        // stage declines.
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
        return absent(e, e.ops[0], value(e.ops[0])!);
      case 'Coalesce':
        return coalesce(e, 0, passesWhole(e));
      case 'AssertPresent':
        if (e.nops !== 1) break;
        return present(e, value(e.ops[0])!);
      // `lower-match.ts`.
      case 'N':
        return matches.numeric(e, want);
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
        const v = value(e.ops[0])!;
        const name = isString(e.ops[1]) ? e.ops[1].string : undefined;
        // A field of a colour (`lower-colors.ts`).
        if (
          type(v).lane === 'color' &&
          type(v).shape.length === 0 &&
          !tuples.has(v)
        )
          return colors.field(e, v, name);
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
    // The pairs of a chain, joined by `And`.
    if (r.arity === 'chain') {
      if (e.nops < 2) decline(e, `\`${e.operator}\` with ${e.nops} operands`);
      // A list makes an ordering chain an element-wise mask. Lower each
      // operand once, including a shared middle operand. Scalar chains
      // short-circuit, and equality of lists compares whole values.
      if (
        javascript &&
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
    const rs = bigint ? [] : e.ops.map(ratio);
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
    const c0 = interval ? scalars.find((v) => inexacts.has(v)) : undefined;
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

  /** The bigint mode: `Floor`, `Ceil`, `Round` or `Truncate` of a product
   *  of exact rational literals and integers (the canonical form of `n/2`
   *  is `Multiply(1/2, n)`) is the quotient of `a = p · integers` by `q`,
   *  where `p/q` is the product of the literals and `q > 0`, rounded with
   *  the floor division of integers: `Ceil` is `-⌊-a/q⌋`, `Truncate` is
   *  `sign(a)·⌊|a|/q⌋`, and `Round` (ties away from zero, the default
   *  `roundingTies`) is `sign(a)·⌊(2|a| + q)/2q⌋`. `undefined` when the
   *  operand is not such a product, or has no literal that is not an
   *  integer. */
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
    // `Floor(a/b)` of two integers, `b` not a literal (a literal `b` is
    // the product by `1/b`): the floor division, `b = 0` a pole as in `Mod`.
    if (
      e.operator === 'Floor' &&
      isFunction(x, 'Divide') &&
      isLibrary(x) &&
      x.nops === 2 &&
      x.ops.every((op) => op.isInteger === true)
    ) {
      const [va, vb] = x.ops.map((op) => value(op)!);
      return [va, vb].every(
        (v) => type(v).lane === 'integer' && type(v).shape.length === 0
      )
        ? apply(e, ofOp('floordiv.int'), [va, vb])
        : undefined;
    }
    if (!isFunction(x, 'Multiply') || !isLibrary(x)) return undefined;
    let [p, q] = [1n, 1n];
    const others: Expression[] = [];
    for (const op of x.ops) {
      const pq = rational(op);
      if (pq === undefined) others.push(op);
      else [p, q] = [p * pq[0], q * pq[1]];
    }
    if (q === 1n || others.length === 0) return undefined;
    if (q < 0n) [p, q] = [-p, -q];
    if (e.operator === 'Round' && !SETTINGS.roundingTies(ce))
      decline(e, '`Round` with a roundingTies other than the default');
    const values = others.map((op) => value(op)!);
    if (values.some((v) => type(v).lane !== 'integer' || type(v).shape.length))
      decline(
        e,
        `\`${e.operator}\` of a product of a rational and a value that is not an integer (the bigint mode)`,
        BIGINT_LANE
      );
    const int = (k: bigint) =>
      b.constant(Number.isSafeInteger(Number(k)) ? Number(k) : k, 'integer');
    const mul = (xs: V[]) =>
      xs.length === 1 ? xs[0] : apply(e, 'Multiply', xs);
    const a =
      p === 1n
        ? mul(values)
        : p === -1n
          ? apply(e, 'Negate', [mul(values)])
          : mul([int(p), ...values]);
    const floorDiv = (n: V, d: bigint) =>
      apply(e, ofOp('floordiv.int'), [n, int(d)]);
    if (e.operator === 'Floor') return floorDiv(a, q);
    if (e.operator === 'Ceil')
      return apply(e, 'Negate', [floorDiv(apply(e, 'Negate', [a]), q)]);
    const magnitude = apply(e, 'Abs', [a]);
    const k =
      e.operator === 'Truncate'
        ? floorDiv(magnitude, q)
        : floorDiv(
            apply(e, 'Add', [
              apply(e, 'Multiply', [int(2n), magnitude]),
              int(q),
            ]),
            2n * q
          );
    return apply(e, 'Multiply', [apply(e, 'Sign', [a]), k]);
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
        resolvedValueDefinition(ce.box(s))?.value !== undefined);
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
      n = bigint || interval ? e.evaluate() : e.N();
      if (interval) {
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
    if (!isNumber(n) || (bigint && n.isInteger !== true)) return undefined;
    return number(n, interval && !exact ? 1 : undefined);
  };

  /** The expression that `ask()` gives at compile time for `e` (the closed
   *  form of a derivative), with the values of the `vars` names hidden from
   *  the engine; `undefined` when there is none; a decline under
   *  an angular unit other than radians (the walk converts the units
   *  itself), when `e` or it has more than `CLOSED_SIZE` nodes, and when it
   *  reads a name that the walk would read in another binding (`foreign()`).
   *  An accepted closed form keeps the names that it absorbed as
   *  dependencies of the code (`symbolDeps`): each name of `e` or of a value
   *  that `e` reaches that holds a value, and each user function it reaches. */
  const closedForm = (e: Fn, ask: () => Expression | undefined) => {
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
      ce.angularUnit !== 'rad' ||
      facts(e).size > CLOSED_SIZE ||
      options.vars?.some(fixed)
    )
      decline(e, NO_CLOSED_FORM);
    const vars = options.vars?.map((n) => [n, n]);
    const c = withVarsValuesHidden(e, vars && Object.fromEntries(vars), ask);
    if (c !== undefined && (facts(c).size > CLOSED_SIZE || foreign(e, c)))
      decline(e, NO_CLOSED_FORM);
    // The names of the node not bound in the walk or by `e`, the names of the
    // values that it reaches (which their definitions bind), its functions.
    const fns = new Set<string>();
    const own = e.ops
      .slice(1)
      .map((x) => (isFunction(x, 'Limits') ? x.ops[0] : x));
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

  /** The literal of the number `e`: an integer, a real, or a complex of
   *  finite parts (not `ComplexInfinity`, which a real pole gives).
   *  `inexact`: the mark of a finite real (the interval mode). */
  const number = (
    e: Expression & { re: number; im: number },
    inexact?: number
  ): V | undefined => {
    if (bigint) {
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
    const nv = interval && isNumber(e) ? e.numericValue : undefined;
    const re =
      (typeof nv === 'object' && nv.isExact
        ? exactDoubleValue(nv)
        : undefined) ?? e.re;
    if (e.im === 0)
      return b.constant(re, Number.isSafeInteger(re) ? 'integer' : 'real');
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
    {
      v: Expression;
      type: string;
      x: V;
      region: Region;
      reads: [string, V | undefined][];
    }[]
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
      (m) =>
        m.v === v &&
        m.type === readType &&
        // As in the memo of `value()`: a `mixed` opaque field is lowered at
        // each read.
        type(m.x).opaque !== 'mixed' &&
        m.reads.every(([n, y]) => bound(n) === y)
    );
    let x: V;
    if (m !== undefined) x = m.x;
    else {
      // The instructions of `v` are those that its lowering adds to the
      // region that is open here.
      const region = b.current();
      const [effects, start] = [b.effects, region.body.length];
      expanding.add(name);
      try {
        x = value(seededValue(v) ?? v)!;
      } finally {
        expanding.delete(name);
      }
      if (b.effects !== effects && drawSites(region.body.slice(start)) > 0)
        decline(e, `the value of \`${name}\`, which has an effect`);
      entries.push({
        v,
        type: readType,
        x,
        region,
        reads: [...facts(v).names].map((n): [string, V | undefined] => [
          n,
          bound(n),
        ]),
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
    local = false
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
    // After `expression()`: a decline in it leaves no capture behind. A
    // `List()` of `v` has the lane of its place in the type of the name
    // while `v` is lowered (`placeEmptyLists()`).
    const x = literal
      ? undefined
      : withPlacedEmptyLists(v, e.type.type, () => expression(e, name, v));
    if (!library && !local) b.captures.add(name);
    if (x !== undefined) return x;
    // The interval mode: a constant of the library whose value is not exact
    // (`EulerGamma`, `CatalanConstant`) holds the double nearest to a number
    // that is not a double: an enclosure of one ulp on each side, as on the
    // earlier interval target. A decimal of the program is its double
    // (`literalUlps()`).
    if (
      library &&
      interval &&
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

  const symbol = (
    e: Expression & { symbol: string },
    want: boolean
  ): V | undefined => {
    const admitted = rowsRead === e;
    rowsRead = undefined;
    const part = partsRead === e;
    partsRead = undefined;
    const v = nameValue(e, want);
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
    want: boolean
  ): V | undefined => {
    const name = e.symbol;
    if (name === 'Nothing') {
      if (want) decline(e, 'Nothing as a value', POSSIBLE_NOTHING);
      return undefined;
    }
    const known = lookup(name);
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
    const c = CONSTANTS.get(name);
    if (c !== undefined) {
      // The symbol's binding, and the innermost binding of its name.
      if (isShadowedSymbol(e as never) || held(name)?.library !== true)
        decline(e, `\`${name}\` is not the library constant here`);
      return interval ? inexactReal(c, 1) : b.constant(c, 'real');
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
    // A variable of the activation that a root function value keeps is
    // not the name of the engine, also when a variable of the engine has
    // its name (`let k = 6` around `do { let k = 2; (x) => x + k }`).
    recordLocal(e);
    const kept = readsKeptActivation(e);
    const v = kept ? undefined : own(e);
    if (isMutableArray(v)) return namedArray(e, name);
    if (v !== undefined) return captured(e, name, v);
    const local = kept ? capturedLocal(e) : undefined;
    if (local !== undefined) return captured(e, name, local, true);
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
    const cells = arrays.cellsOf(e, h.value!.type.type)!;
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

  /** The IR type of an input of the engine type `t`; a tuple is the list of
   *  its elements, which `input()` marks a tuple. `any` is read as
   *  `unknown`: such an input is refused at the end (`program()`). */
  const inputIR = (t: Type) =>
    (interval ? enclosureInput(t) : undefined) ??
    textInput(t) ??
    colorInput(t) ??
    tupleOrInputType(isUntyped(t) ? 'unknown' : t, cx.wide);

  /** A colour input (CE-1952): a colour in sRGB, the space of a cell and of
   *  a framebuffer, which `input()` makes of the host's value. The bigint
   *  and the interval modes decline it. */
  const colorInput = (t: Type): IRType | undefined =>
    t === 'color' && !bigint && !interval ? COLOR_INPUT : undefined;

  /** A list of lists of two lengths not stated, on JavaScript: the host's
   *  array of arrays, read on the lane `rows` (`rowsElementLane()`). The
   *  bigint and the interval modes decline it. Only an input has it: a name
   *  with a value has the type of its value. An input of the entry of a
   *  matrix type is a list of rank 2 that the readers of the lane read as
   *  its rows (`input()`). */
  const rowsInput = (
    t: Type
  ): { lane: Lane; shape: (number | 'run-time')[] } | undefined =>
    options.javascript && !bigint && !interval && rowsElementLane(t, cx.wide)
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
   *  passes is a real interval, which is within `t`. A declared type, and
   *  every type on another target, is `t`. */
  const readAs = (t: Type, def: BoxedValueDefinition | undefined): Type => {
    if (!interval || def?.inferredType === false) return t;
    if (isUntyped(t) || !isSubtype(t, 'number')) return t;
    const lane = inputIR(t)?.lane;
    return lane === 'real' || lane === 'integer' ? t : 'real';
  };

  /** On GLSL in the default mode, the record of a named tuple input whose
   *  fields are numbers and arrays (`fieldRecordInput()`), read field by
   *  field (`splitRecords()` of `index.ts`). */
  const fieldRecord = (e: Expression, t: Type): IRType | undefined =>
    options.glsl === true && cx.wide !== 'complex'
      ? fieldRecordInput(ce, t, (f) => arrays.cellsOf(e, f))
      : undefined;

  /** `ir`, the type of an input, is the IR type of the engine type `t`. */
  const sameInput = (ir: IRType, t: Type): boolean => {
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
    if (javascript || (options.glsl && cx.wide !== 'complex')) {
      const record = numericRecordInput(ce, t) ?? fieldRecord(e, t);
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
    if (ir === undefined && interval && isEnclosureCollection(t))
      decline(e, COLLECTION);
    if (!positional && interval && enclosureInput(t) !== undefined)
      enclosure = true;
    // A tuple whose parts have different lanes (`tuple<string, integer>`),
    // or a list among them (`tuple<integer, list<list<integer>>>`), on
    // JavaScript: a parameter of the entry for each part, read by `At` at
    // a constant index only (`partsRead`); a list of a run-time length has
    // a parameter of its length too, and a list of the lane `rows` is read
    // as such an input.
    const lanes =
      ir === undefined &&
      !positional &&
      !b.literal &&
      options.javascript &&
      !bigint &&
      !interval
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
    } else if (ir.lane === 'color' && options.javascript)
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
      options.glsl &&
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
      !interval &&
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
      whole?: { points?: boolean },
      sum = makeSum && cause === ARMS_OF_TWO_TYPES
    ): V => {
      const points = whole?.points === true;
      // Colours of two spaces: each arm in OKLCh, a colour that can be of
      // either space at run time (`IRType.mixed`, `lower-colors.ts`). Two
      // colours of one space of which one is `mixed` (a colour input, held
      // in sRGB, and an `Rgb`) join in that space, marked `mixed`: the
      // parts of each arm are already the colour in that space (CE-2078).
      const [tx, ty] = [type(x), type(y)];
      const colours = tx.lane === 'color' && ty.lane === 'color';
      const mixed = colours && (tx.space !== ty.space || tx.mixed !== ty.mixed);
      if (colours && tx.space !== ty.space) {
        if (tx.shape.length > 0 || ty.shape.length > 0)
          decline(node, 'arms that are lists of colours of two spaces');
        x = b.reopen(a.region, () => colors.oklch(node, x));
        y = b.reopen(c.region, () => colors.oklch(node, y));
      }
      // An empty literal defaults to integers, including one returned by
      // an Epsil block. The other arm supplies the boolean element type.
      if (
        javascript &&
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
      let t = joinType(type(x), type(y));
      // An empty list and a list of lists of reals or integers (an input, a
      // literal, a build; CE-2569): both of the lane `rows`, the empty list
      // as a value of no row, on a target with run-time lengths.
      if (t === undefined && options.runtimeLengths && !interval && !bigint) {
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
              : type(v).lane === 'rows'
                ? v
                : lists.asRows(node as Fn, v)!
          );
        if ((emptyLists.has(x) && rows(y)) || (emptyLists.has(y) && rows(x))) {
          [x, y] = [asRows(a.region, x), asRows(c.region, y)];
          t = joinType(type(x), type(y));
        }
      }
      // Flat lists of reals or integers of two lengths: one constant length
      // is a stated length; otherwise the length of the arm taken is a
      // result too, before the list (README, "Lists"). With `points` (a
      // list local written whole, `wholeLocal()`), lists of points of one
      // stated length too. JavaScript also joins flat boolean masks.
      const [n, m] = [type(x).shape, type(y).shape];
      const lane = joinType(scalarType(type(x).lane), scalarType(type(y).lane));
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
        (isSubLane(lane?.lane ?? 'boolean', 'real') ||
          ((whole !== undefined ||
            (javascript && cause === ARMS_OF_TWO_TYPES)) &&
            n.length === 1 &&
            lane?.lane === 'boolean'))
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
          t = { lane: lane!.lane, shape: [k, ...inner] };
        else {
          if (interval || !options.runtimeLengths)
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
          t = { lane: lane!.lane, shape: [{ v: l }, ...inner] };
        }
      }
      if (t === undefined && sum && !tuples.has(x) && !tuples.has(y))
        t = sumOf(type(x), type(y));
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
        const [count, width] = [one(rowCounts), one(rowWidths)];
        if (count !== undefined) rowCounts.set(out, count);
        if (width !== undefined) rowWidths.set(out, width);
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
      result = join(a.result, c.result, ARMS_OF_TWO_TYPES);
    }
    b.emit({ k: 'if', outs, cond, then: a.region, else: c.region });
    changed.forEach((x, j) => (x.v = joined[j]));
    return result;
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
    // A build or a filter of records is a list of records (README,
    // "Records"), whose yields join (`joinType()`); a list of records from
    // a region, a record from a random frame, and Nothing decline.
    if (
      body.yields.some(
        (y) =>
          type(y).lane === 'nothing' ||
          (type(y).lane === 'record' &&
            (type(y).shape.length > 0 || (op !== 'build' && op !== 'filter')))
      )
    )
      decline(
        site,
        body.yields.some((y) => type(y).lane === 'nothing')
          ? 'Nothing made in a build, a filter or a random frame'
          : op === 'build' || op === 'filter'
            ? 'a list of lists of records'
            : 'a record made in a random frame'
      );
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
    // A build of tuples is a list of tuples.
    keep(body.yields[body.yields.length - 1], outs[outs.length - 1], 1);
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
      bigint ||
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
    const choice = frame.body.at(-1);
    if (
      want &&
      options.javascript &&
      !bigint &&
      Number.isFinite(constant(seed)) &&
      changed.length === 0 &&
      choice?.k === 'region' &&
      choice.op === 'choice' &&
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
    if (interval)
      decline(node, 'a selection at each position in the interval mode');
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
    const unchecked = (n: Length): Length => {
      if (typeof n === 'number') return n;
      let v = n.v;
      let d = b.defs.get(v);
      while (d?.op === 'add.int' && isZero(d.args[1]))
        d = b.defs.get((v = d.args[0]));
      return v === n.v ? n : (constant(v) ?? { v });
    };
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
      const ok = (n: Length) => safe(unchecked(n), v, unchecked(n) !== n);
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
    if (!restriction && lists.checks)
      for (const v of [...conds.slice(1), ...values]) {
        const n = type(v).shape[0];
        if (!listed(v) || same([unchecked(n)], [masked!])) continue;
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
   *  arm; for an `If` whose arm is a tuple of numbers, the tuple of NaN,
   *  and whose arm is a list of numbers or of points, a list of NaN of its
   *  length: a `Which` gives `Missing`). `start` is the first value of the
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
      const arms = type(n.v).arms!.filter((a) => n.kinds.includes(sumArm(a)!));
      const v =
        arms.length === 1
          ? b.op(`sum.take.${arms[0].lane}`, [n.v], arms[0])
          : b.op('sum.rest', [n.v], { lane: 'sum', shape: [], arms });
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

  const conditional = (
    node: Expression,
    clauses: [Expression, Expression][],
    otherwise: Expression | undefined,
    want: boolean,
    first?: V,
    start = b.types.length,
    whole = false
  ): V | undefined => {
    // `whole`: the conditional is admitted whole (`passesWhole()`), and so
    // is each arm (a list of lists of run-time length, CE-1736).
    // The value of an arm is the value of the conditional: a sum where
    // the conditional is admitted (`passed()`).
    const lowered = (x: Expression): V | undefined =>
      whole && want ? wholeRows(passed(x)) : value(passed(x), want);
    const makeSum =
      sums && want && sumAdmitted[sumAdmitted.length - 1] === true;
    // An arm `List()` of a conditional whose type is a flat list of
    // integers or reals (the other arms give the element type,
    // `If(n < 1, [], Range(1, n))`): the empty list of that lane, which
    // `branch()` joins with the other arms as lists of two lengths.
    const arm = (x: Expression): V | undefined => {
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
      if (
        node.operator === 'If' &&
        t !== undefined &&
        isSubLane(t.lane, 'real') &&
        ((t.shape.length === 1 && axis === undefined) ||
          (t.shape.length === 2 &&
            axis === 1 &&
            typeof t.shape[1] === 'number'))
      ) {
        const [n, m] = t.shape;
        // The interpreter's value is `Missing`, which a discharge, `Length`
        // or `Rest` reads as absent; a list is never absent in compiled
        // code (`absent()`), so the list of NaN is the value only where no
        // such operator can read it (`nanForAbsent()`).
        if (!nanForAbsent(node)) declineNanList(node);
        // A node of a body is accepted for the calls of the body
        // (`bodies`), which a later held value does not change: a name that
        // a reached body reads is never a holder (`heldAsAbsent()`).
        if (bodies.size === 0) nanAccepted.add(node);
        if (typeof n !== 'number' && n.v >= start && !inputLengths.has(n.v))
          decline(
            node,
            'an `If` with no else whose list arm has a length made in the arm'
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
      if (
        node.operator !== 'If' ||
        t?.shape.length !== 1 ||
        tuples.get(first!) !== 0 ||
        t.lane === 'complex'
      )
        return b.constant(NaN, 'real');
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
      (interval || (options.fold !== false && scalarArms)
        ? b.constants.get(cond)
        : undefined);
    if (decided === true) return lowered(then);
    if (
      decided === false &&
      (rest.length > 0 || otherwise !== undefined || first !== undefined)
    )
      return conditional(node, rest, otherwise, want, first, start, whole);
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
          conditional(node, rest, otherwise, want, first, at, whole)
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
    if (t.lane === 'nothing') decline(node, `\`${node.operator}\` of Nothing`);
    if (isRecord(t)) {
      recordDischarge ??= node;
      absentRecord();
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
      isSubLane(t.lane, 'real') &&
      !(
        isSymbol(operand) &&
        frames[0].names.get(operand.symbol) === lookup(operand.symbol)?.binding
      )
    ) {
      const ot = operand.type.type;
      const kinds =
        typeof ot === 'object' && ot.kind === 'tuple'
          ? ot.elements.map((x) => x.type)
          : [ot];
      if (kinds.some((k) => typesOverlap(k, 'imaginary')))
        decline(
          node,
          `\`${node.operator}\` of a value of type \`${operand.type.toString()}\` on the real lane`
        );
    }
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
      (t.lane === 'string' || (t.lane === 'boolean' && options.javascript))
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
    const completed = inScope(() => pipeStageAsCall(ce as never, topic, stage));
    return completed?.topicAt !== undefined ? completed.call : undefined;
  };

  /** `Coalesce(a, b, …)`: the first operand that is not absent, or the
   *  last; each operand after the first is lowered in an arm, only when
   *  the operands before it are absent. Arms of two shapes decline.
   *  `whole`: each operand is admitted whole (`passesWhole()`). */
  const coalesce = (e: Fn, i: number, whole: boolean): V => {
    const v = whole ? wholeRows(e.ops[i]) : value(e.ops[i])!;
    if (i === e.nops - 1) return v;
    return branch(
      e,
      absent(e, e.ops[i], v),
      () => coalesce(e, i + 1, whole),
      () => v,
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
    if (!options.javascript && !interval)
      decline(e, '`AssertPresent` of a value that can be absent');
    const t = type(v);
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
    if (bigint || interval || !isNumbersList(e)) return undefined;
    const values = numbersOf(e);
    const v = b.numbers(
      values,
      values.every(Number.isSafeInteger) ? 'integer' : 'real'
    );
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
    if (t.lane === 'record' && (t.shape.length > 0 || !options.javascript))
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
    if (options.runtimeLengths === false)
      return lists.over(e, { length, at }, '', (x) => x, false, e);
    return lists.built(e, length, at);
  };

  const local = (s: Expression, v: V, lane: Lane): V => {
    if (!widensTo(type(v).lane, lane))
      decline(
        s,
        `a value that is not ${lane}`,
        typeMismatch(
          lane,
          typeToString(type(v), tuples.get(v) ?? -1),
          type(v).lane === 'complex' && isSubLane(lane, 'real')
            ? LANE_MISMATCH
            : OUTSIDE_PROFILE
        )
      );
    return widen(v, lane);
  };

  /** The names of the pattern `p` (a name, `_`, or a `Tuple` of patterns)
   *  of the statement `s`, each with its value and the expression of that
   *  value when there is one, as the interpreter binds them: a `Tuple`
   *  value of the length of a `Tuple` pattern binds its elements; another
   *  value, `x` or the value of the expression `x`, must be a point of
   *  that length (a list or a scalar is an error in the interpreter) and
   *  binds a name to each of its elements. Every element is evaluated, in
   *  order, before a name is bound. A pattern that names a name twice, or
   *  a length that differs, declines. */
  const destructure = (
    s: Expression,
    p: Expression,
    x: Expression | V
  ): [string, V, Expression | undefined][] => {
    if (interval) decline(s, 'a destructuring pattern in the interval mode');
    const names = patternNames(p);
    const twice = names.find((n, k) => names.indexOf(n) !== k);
    if (twice !== undefined) decline(s, `a pattern that names ${twice} twice`);
    const out: [string, V, Expression | undefined][] = [];
    const bind = (q: Expression, y: Expression | V): void => {
      if (isSymbol(q)) {
        const v = typeof y === 'number' ? y : value(y)!;
        if (q.symbol !== '_')
          out.push([q.symbol, v, typeof y === 'number' ? undefined : y]);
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
      const v = typeof y === 'number' ? y : value(y)!;
      const t = type(v);
      if (tuples.get(v) !== 0 || t.shape.length !== 1 || t.shape[0] !== q.nops)
        decline(
          s,
          `a pattern of ${q.nops} names for a value that is not a point of ${q.nops} elements`
        );
      q.ops.forEach((z, k) =>
        bind(z, b.op('elem', [v, b.constant(k, 'integer')], scalarType(t.lane)))
      );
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

  /** The record `v` at the record type `t`, of the same nominal type and
   *  fields, where `t` holds a real at a field (at any depth) that is an
   *  integer in `v` (`looseRecord()` of a widened local, CE-1953): `v`
   *  itself when it is of a subtype of `t`, else the record of its fields,
   *  each at the type of its field in `t`. No code converts a field: on
   *  JavaScript, the one target of record locals, an integer is a number.
   *  `s` is the site of a decline. */
  const asRecordType = (s: Expression, v: V, t: FieldType): V => {
    if (isSubType(type(v), t, constant)) return v;
    const u = type(v);
    const mismatch = (): never => {
      const [expected, actual] = [
        typeToString(t as IRType, -1),
        typeToString(u, -1),
      ];
      return decline(
        s,
        `a value of type \`${actual}\` where a record of type \`${expected}\` is read`,
        typeMismatch(expected, actual)
      );
    };
    if (
      !isRecord(u) ||
      t.lane !== 'record' ||
      u.fields!.length !== t.fields?.length
    )
      mismatch();
    // An opaque field is copied as it is: its type is not its value's.
    const values = u.fields!.map((f, k) => {
      const x = records.copying(s, () => records.field(s, v, k));
      return f.opaque !== undefined || t.fields![k].opaque !== undefined
        ? x
        : asRecordType(s, x, t.fields![k]);
    });
    // An opaque field stays opaque (the read of a field whose value is
    // known is that value, of its own type).
    const fields = values.map((x, k): IRType | undefined => {
      const f = type(x);
      const opaque = u.fields![k].opaque;
      if (opaque !== undefined) return { ...f, opaque };
      return f.lane === 'integer' && t.fields![k].lane === 'real'
        ? { ...f, lane: 'real' }
        : undefined;
    });
    const out = records.make(
      s,
      values,
      { nominal: u.nominal, names: u.names },
      fields,
      u.head
    );
    if (!isSubType(type(out), t, constant)) mismatch();
    return out;
  };

  const block = (e: Fn, want: boolean, entryResult: boolean): V | undefined => {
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
        constant: Expression | undefined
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
        // A record (README, "Records") that no later statement writes is a
        // constant. One that the later statements write with whole values
        // only (`out = Figure(…)`, `rebuiltOnly()`) is a local, of the type
        // that a loop carries (`looseRecord()`; CE-1919); a write of a
        // field, and any other write, declines.
        const scope = e.ops.slice(i + 1);
        if (
          options.javascript &&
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
        // A sum (`IRType.arms`): a local that holds the value, which no
        // statement writes.
        if (type(v).lane === 'sum') {
          if (e.ops.some((y) => facts(y).writes.has(n)))
            decline(
              s,
              `a value of type \`${typeToString(type(v), -1)}\`, known only when the code runs, in the local ${n}, which a statement writes`
            );
          frame.names.set(n, { v, role: 'constant' });
          return void (result = v);
        }
        // With no type, a number is a real: a later write of a real to
        // `let t = 0` is valid. An integer stays one in the bigint mode,
        // and where a later read has an integer engine type (its type
        // after every write) and no `Power` follows (`readType()`): a
        // write that is not an integer then declines (`local()`).
        const lane: Lane =
          typeName !== 'unknown'
            ? (typeName as Lane)
            : bigint ||
                !isSubLane(type(v).lane, 'real') ||
                (type(v).lane === 'integer' &&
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
        frame.names.set(n, {
          v: result,
          lane,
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
            for (const [n, v, x] of destructure(s, pattern, value)) {
              if (
                type(v).shape.length > 0 &&
                e.ops.slice(i + 1).some((y) => facts(y).writes.has(n))
              )
                decline(s, `a list or a point ${n} that the block writes`);
              bindLocal(s, i, n, v, x, typeName, constant);
            }
            return void (result = undefined);
          }
          // The pattern branch returned: `name` is a symbol (narrows the type).
          if (!isSymbol(name)) return;
          // A list local that the block writes is written in place
          // (`listLocal()`); its declared type can be a list type.
          const written = e.ops
            .slice(i + 1)
            .some((x) => facts(x).writes.has(name.symbol));
          // A stated type that no branch below lowers as such (`number`,
          // `any`, `tuple`, `collection`), and that the value satisfies,
          // makes a local of no stated type: a correct type never makes a
          // compilation decline that the same program without it does not
          // (CE-2726). A local that a later statement writes keeps its
          // stated type unless that type holds every value that a local of
          // no stated type can take (`widenLocalType()`, `number` for
          // `x + 1`): otherwise a write that the interpreter refuses
          // (`let u: integer<0..5> = 3`, then `u = u + 4`) would compile.
          if (
            typeName !== 'unknown' &&
            !['real', 'integer', 'boolean', 'complex'].includes(typeName)
          ) {
            const stated = ce.type(typeName).type;
            // The types that a branch below lowers as such: an array, a
            // tuple with element types, a record or a dictionary, a list,
            // a union of scalars (`sums`), a list or a point of numbers
            // (`wholeLocal()`, `listLocal()`). A change to those branches
            // changes this list too.
            const lowered =
              arrayCells(stated) !== undefined ||
              tupleBody(stated) !== undefined ||
              isDeclaredRecordType(stated) ||
              isDictionaryType(stated) ||
              isSubtype(stated, 'list') ||
              (sums && scalarSumOf(stated) !== undefined) ||
              (tupleOrInputType(stated)?.shape.length ?? 0) > 0;
            if (
              !lowered &&
              isSubtype(value.type.type, stated) &&
              (!written ||
                isSubtype(widenLocalType(ce, value.type.type), stated))
            )
              typeName = 'unknown';
          }
          const scalarLocal = [
            'real',
            'integer',
            'boolean',
            'complex',
            'unknown',
          ].includes(typeName);
          // A local that every write of its scope gives a whole value
          // (`wholeLocal()`).
          const rebuilt =
            written && rebuiltOnly(e.ops.slice(i + 1), name.symbol);
          const listType =
            written && !scalarLocal && !rebuilt
              ? inputType(ce.type(typeName).type)
              : undefined;
          const wholeType =
            rebuilt && !scalarLocal
              ? tupleOrInputType(ce.type(typeName).type)
              : undefined;
          // A local of an array type: an array of those cells, which a write
          // replaces with another (`assign()`).
          if (
            !scalarLocal &&
            arrayCells(ce.type(typeName).type) !== undefined
          ) {
            const cells = arrays.cellsOf(s, ce.type(typeName).type)!;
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
          // A local of a named tuple type, a declared record type
          // (`let out: Figure = fig`) or a dictionary type (`let o:
          // dictionary = x`; CE-2580): a record, as a local of no stated
          // type that holds one (`bindLocal()`; CE-1919). Its value proves
          // the stated type.
          const stated = scalarLocal ? undefined : ce.type(typeName).type;
          if (
            stated !== undefined &&
            listType === undefined &&
            wholeType === undefined &&
            (tupleBody(stated) !== undefined ||
              isDeclaredRecordType(stated) ||
              isDictionaryType(stated))
          ) {
            if (!isSubtype(value.type.type, stated))
              decline(
                s,
                `a value of type \`${value.type.toString()}\` for a local declared \`${typeName}\``,
                typeMismatch(typeName, value.type.toString(), OUTSIDE_PROFILE)
              );
            const v = cx.value(value)!;
            if (type(v).lane !== 'record')
              decline(
                s,
                `a value of \`${typeToString(type(v))}\` for a local declared \`${typeName}\`, not a record`
              );
            bindLocal(s, i, name.symbol, v, value, 'unknown', constant);
            return;
          }
          // A local of a list type that no later statement writes
          // (`let b: list<real> = [1]`): a local of no stated type, whose
          // value proves the stated type (CE-1922). A `List()` in the value
          // has the lane of its place in the stated type (CE-1918).
          if (stated !== undefined && !written && isSubtype(stated, 'list')) {
            if (!isSubtype(value.type.type, stated))
              decline(
                s,
                `a value of type \`${value.type.toString()}\` for a local declared \`${typeName}\``,
                typeMismatch(typeName, value.type.toString(), OUTSIDE_PROFILE)
              );
            const v = withPlacedEmptyLists(value, stated, () =>
              wholeRows(value)
            );
            bindLocal(s, i, name.symbol, v, value, 'unknown', constant);
            return;
          }
          // A list local of pairs or of records (`let pairs = []`, then
          // `pairs = [...pairs, (k, v)]`; CE-1925): a list whose elements
          // are known when the code is emitted, rebound at each write.
          if (
            rebuilt &&
            typeName === 'unknown' &&
            knownListLocal(e.ops.slice(i + 1), name.symbol, value)
          ) {
            if (isSymbol(constant, 'True'))
              decline(s, 'a write to a constant list local');
            const v = emptyKnown(value);
            frame.names.set(name.symbol, {
              v,
              lane: type(v).lane,
              role: 'local',
              known: true,
            });
            return void (result = v);
          }
          // A local declared with a union of scalar types (`let v: real |
          // string = 0`; CE-2563): its value is a value of an arm or of
          // the sum. One that no statement writes is a local of no stated
          // type, whose value proves the stated type; one that a statement
          // writes holds a value of the sum of its type (`Binding.sum`).
          const sum =
            sums && stated !== undefined ? scalarSumOf(stated) : undefined;
          if (sum !== undefined) {
            if (!isSubtype(value.type.type, stated!))
              decline(
                s,
                `a value of type \`${value.type.toString()}\` for a local declared \`${typeName}\``,
                typeMismatch(typeName, value.type.toString(), OUTSIDE_PROFILE)
              );
            const v = cx.value(moved(value))!;
            if (!isSubType(type(v), sum))
              decline(
                s,
                `a value of \`${typeToString(type(v), tuples.get(v) ?? -1)}\` for a local declared \`${typeName}\``
              );
            if (!written) {
              bindLocal(s, i, name.symbol, v, value, 'unknown', constant);
              return;
            }
            if (isSymbol(constant, 'True')) decline(s, 'a write to a constant');
            frame.names.set(name.symbol, { v, role: 'local', sum });
            return void (result = undefined);
          }
          if (!scalarLocal && listType === undefined && wholeType === undefined)
            decline(s, `a local of type \`${typeName}\``);
          // A constant list that a later statement writes declines (the
          // interpreter refuses the write: `constant-assignment`).
          if (rebuilt && !scalarLocal && isSymbol(constant, 'True'))
            decline(s, 'a write to a constant list local');
          // An empty list of a stated type has the type of the local.
          if (rebuilt && wholeType !== undefined && isEmptyList(value)) {
            const owned = wholeLocal(s, undefined, wholeType, typeName);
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
          const v = withPlacedEmptyLists(
            value,
            typeName === 'unknown' ? value.type.type : ce.type(typeName).type,
            () => wholeRows(typeName === 'unknown' ? moved(value) : value)
          );
          if (rebuilt && (!scalarLocal || type(v).shape.length > 0)) {
            if (isSymbol(constant, 'True'))
              decline(s, 'a write to a constant list local');
            if (
              typeName === 'unknown' &&
              (!value.type.matches('list') || value.type.matches('range'))
            )
              decline(
                s,
                `a list local written whole whose value is of type \`${value.type.toString()}\``
              );
            const owned = wholeLocal(s, v, wholeType, typeName);
            frame.names.set(name.symbol, owned);
            return void (result = owned.v);
          }
          if (written && type(v).shape.length > 0) {
            // The interpreter refuses a write to a constant, and to a local
            // whose type it infers from its value as a type that is not a
            // list (`let L = 1..3` is a `range`).
            if (isSymbol(constant, 'True'))
              decline(s, 'a write to a constant list local');
            if (
              listType === undefined &&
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
          const calls = (x: Expression): Fn[] =>
            isFunction(x) && x !== literal
              ? [
                  ...(isSymbol(name) && x.operator === name.symbol ? [x] : []),
                  ...x.ops.flatMap(calls),
                ]
              : [];
          if (
            s.nops !== 2 ||
            !isSymbol(name) ||
            !isFunction(literal, 'Function') ||
            calls(e).some((c) => !userBinding(c)?.literal.isSame(literal))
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
          if (own?.role === 'list') whole = own;
          // The value of the last statement is the value of the block: a
          // sum where the block is admitted (`passed()`).
          if (want && i === e.nops - 1) passed(s);
          try {
            result =
              wholeValue && want && i === e.nops - 1
                ? wholeRows(s, entryResult)
                : value(s, want && i === e.nops - 1);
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
            const rest = () => (statements(i + 1), undefined);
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
    if (!options.javascript || interval || !literalList(cx, l)) return;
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
    if (bare && (interval || !options.javascript))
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
    const carried = [...facts(e).writes].flatMap((n) => {
      const x = lookup(n);
      if (x === undefined || x.outer) return [];
      const state =
        cx.inFunction !== undefined &&
        x.binding.role === 'input' &&
        x.binding === frames[0].names.get(n) &&
        assigns.some((s) => s.name === n);
      return x.binding.role === 'local' || state ? [x.binding] : [];
    });
    if (carried.some((x) => x.sum !== undefined))
      decline(
        e,
        'a loop that writes a local declared with a union type (`real | string`)'
      );
    if (done) carried.push(done);
    // A list local written whole is carried as two values: its length, then
    // the list of that length (`wholeLocal()`). `slot` is the position of
    // the value of each binding.
    let slots = 0;
    const slot = carried.map((x) => (slots += x.whole ? 2 : 1) - 1);
    const exit = done ? { exit: slots - 1 } : {};
    const carry = (x: Binding): V[] => {
      if (x.whole === undefined) return [x.v];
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
          // A record local (CE-1919): of the type it carries.
          const p = b.newValue(
            x.record !== undefined
              ? (x.record as IRType)
              : x.lane === 'array' || x.lane === 'color'
                ? type(x.v)
                : scalarType(x.lane!)
          );
          // A list of lists of run-time length (CE-1736): the lane of its
          // elements is that of the local.
          if (x.rows !== undefined) {
            rowsParams.add(p);
            rowsElements.set(p, x.rows.lane);
          }
          return [p];
        }
        const n = b.newValue(scalarType('integer'));
        const shape = [{ v: n }, ...x.whole.inner];
        const l = b.newValue({ lane: x.lane!, shape });
        if (x.whole.points) tuples.set(l, 1);
        return [n, l];
      });
      const body = b.region([k, ...params], () => {
        carried.forEach((x, i) => (x.v = params[slot[i]]));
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
        javascript &&
        heads === 0 &&
        !parallel &&
        isSymbol(index) &&
        isFunction(keys, 'Keys') &&
        keys.nops === 1 &&
        isLibrary(keys)
      ) {
        const t = type(value(keys.ops[0])!);
        if (t.lane === 'record' && t.head === 'Dictionary') {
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
      const s = lists.source(c.ops[1]);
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
            if (isSymbol(index))
              frame.names.set(index.symbol, { v: x, role: 'index' });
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

  /** The interval mode: the pieces of the integral being lowered, and the
   *  function whose body holds it. */
  let quadrature: { n: number; fn?: string } | undefined;
  /** The region of the closed form that `ask()` gives for an integral, or
   *  `undefined` when there is none, when `ask()` or the lowering declines,
   *  when it is not real, and when it holds a loop or a call, whose function
   *  would stay defined after the region is discarded. Its only effects are
   *  reads of `vars` entries, which in the interval mode read the inputs
   *  object: they are not counted there; `effects` is the number of its
   *  effects and `reads` the number of those reads (`Builder.reads`). */
  const closedRegion = (ask: () => Expression | undefined) => {
    let [effects, reads] = [0, 0];
    const r = trial(() => {
      const c = ask();
      if (c === undefined || facts(c).loop || !facts(c).slice) return undefined;
      const [e0, r0] = b.mark();
      const v = scalar(c);
      [effects, reads] = [b.effects - e0, b.reads - r0];
      return v;
    }, true);
    return r && isSubLane(type(r.yields[0]).lane, 'real')
      ? Object.assign(r, { effects, reads })
      : undefined;
  };
  /** The region of the value that `f` lowers, which is not emitted, or
   *  `undefined` when `f` gives no value or declines; the counts of `b`
   *  (`mark()`) are restored. A decline after a user function began to be
   *  lowered in `f` is rethrown, unless `any`. */
  const trial = (f: () => V | undefined, any = false): Region | undefined => {
    const [counts, begun, outer] = [b.mark(), fns.begun(), quadrature];
    let v: V | undefined;
    const r = b.region([], () => {
      try {
        v = f();
      } catch (error) {
        // A user function whose lowering began stays registered.
        if (
          !(error instanceof Decline) ||
          error instanceof WidenList ||
          (!any && fns.begun() !== begun)
        )
          throw error;
        quadrature = outer;
      }
      return v === undefined ? [] : [v];
    });
    b.restore(counts);
    return v === undefined ? undefined : r;
  };
  /** The interval mode: `x` is safe to compute before an integral whose
   *  integrand holds it (an invariant): every head is a pure row of the
   *  library, which lowers to operations only (no reduction, loop, call,
   *  conditional or integral, which can throw or run where the integrand
   *  would not). */
  const early = new WeakMap<Expression, boolean>();
  /** The row of `x`, a library head that is not a construct or a reduction. */
  const rowNode = (x: Fn) =>
    isLibrary(x) && !CONSTRUCTS.has(x.operator) && !REDUCTIONS.has(x.operator)
      ? rowOfHead(rows, x.operator)
      : undefined;
  const speculatable = (x: Expression): boolean => {
    if (!isFunction(x)) return true;
    let known = early.get(x);
    if (known === undefined) {
      known = rowNode(x)?.effect === 'pure' && x.ops.every(speculatable);
      early.set(x, known);
    }
    return known;
  };
  /** The integrals lowered as their quadrature, the arm taken when their
   *  closed form is NaN. */
  const quadratureOnly = new WeakSet<Expression>();
  /** `Integrate(f, Limits(t, a, b))` or `NIntegrate(f, a, b)`, of real
   *  bounds and a real integrand (a function literal of one parameter, or
   *  a body in the name of the `Limits`): the region `integrate`, whose
   *  value is within the tolerance of the engine's quadrature. The
   *  integrand has no effectful operation: the routine chooses its
   *  samples. */
  const integralBounds = (bounds: readonly Expression[]): V[] =>
    bounds.map((x) => {
      const v = scalar(x);
      if (!isSubLane(type(v).lane, 'real'))
        decline(x, 'a bound that is not real');
      return v;
    });
  const integral = (e: Fn, suppliedBounds?: V[]): V => {
    const [f, limits] = e.ops;
    // The interval mode: an indefinite integral (no bounds, or a bound
    // `Nothing`) is its closed form, as on the earlier interval target;
    // with none it is a function, not a number.
    if (
      interval &&
      e.operator === 'Integrate' &&
      (e.nops === 1 ||
        (e.nops === 2 &&
          isFunction(limits, 'Limits') &&
          (limits.nops < 3 ||
            limits.ops.slice(1).some((x) => isSymbol(x, 'Nothing')))))
    ) {
      // The engine would read a draw of the integrand once, at compile time.
      if (!e.isPure) decline(e, 'an integrand with an effect');
      const c = integralClosedForm(e.ops, options.varsTexts ?? {});
      if (c === undefined)
        decline(
          e,
          e.engine.angularUnit !== 'rad'
            ? 'an indefinite integral with an angular unit other than radians (its closed form is not used)'
            : 'an indefinite integral with no closed form (a function, not a number)'
        );
      // The closed form reads the variable of the integral through the
      // binding of its `Limits`; the code reads the input of that name, so
      // its occurrences are read with the binding of the scope of the
      // compilation (its declared type, or no type).
      const variable =
        isFunction(limits, 'Limits') && isSymbol(limits.ops[0])
          ? limits.ops[0].symbol
          : undefined;
      return scalar(
        variable === undefined
          ? c
          : c.subs({ [variable]: e.engine.symbol(variable) })
      );
    }
    const bounds =
      e.operator === 'NIntegrate'
        ? e.nops === 3
          ? e.ops.slice(1)
          : undefined
        : e.nops === 2 && isFunction(limits, 'Limits') && limits.nops === 3
          ? limits.ops.slice(1)
          : undefined;
    if (bounds === undefined)
      decline(e, 'an integral that is not of one variable and two bounds');
    const literal = isFunction(f, 'Function') ? f : undefined;
    const name = literal
      ? literal.nops === 2
        ? parameterName(literal.ops[1])
        : undefined
      : isFunction(limits, 'Limits') && isSymbol(limits.ops[0])
        ? limits.ops[0].symbol
        : undefined;
    if (name === undefined || name === 'Nothing')
      decline(e, 'an integrand that is not a function of one variable');
    // The routine binds the parameter of a literal, the interpreter the name
    // of the `Limits`.
    const variable = isFunction(limits, 'Limits') ? limits.ops[0] : undefined;
    if (
      literal &&
      isSymbol(variable) &&
      variable.symbol !== 'Nothing' &&
      variable.symbol !== name
    )
      decline(
        e,
        'an integrand whose parameter is not the variable of the integral'
      );
    // Read both bounds once. Each upper limit supplies one scalar
    // integral, whose body still sees the original bindings (CE-2868).
    if (
      suppliedBounds === undefined &&
      options.javascript &&
      !interval &&
      !bigint &&
      e.operator === 'Integrate' &&
      variable !== undefined &&
      rankOf(bounds[1]) === 1
    ) {
      const [lo] = integralBounds([bounds[0]]);
      const hi = value(bounds[1]);
      if (hi === undefined || !numbers(hi) || !isSubLane(type(hi).lane, 'real'))
        decline(bounds[1], 'an upper bound that is not a list of reals');
      const source = lists.listSource(hi);
      const k = b.newValue(scalarType('integer'));
      return region(
        'build',
        [source.length],
        [k],
        () => {
          const upper = source.at(k);
          if (!options.closedIntegrals || !e.isPure)
            return [integral(e, [lo, upper])];
          // Give the scalar closed-form search a name for this element.
          // Keep literal bounds (including infinity) visible to the solver.
          // Both the formula and its NaN fallback read the same IR values.
          return withFrame(false, (frame) => {
            const bind = (prefix: string, v: V) => {
              let n = prefix;
              while (
                n === name ||
                facts(e).names.has(n) ||
                lookup(n) ||
                ce.lookupDefinition(n)
              )
                n += '_';
              ce.declare(n, 'real');
              frame.names.set(n, { v, role: 'index' });
              return ce.symbol(n);
            };
            ce.pushScope();
            try {
              const a = isNumber(bounds[0])
                ? bounds[0]
                : bind('lowerBound', lo);
              const z = bind('upperBound', upper);
              const domain = ce._fn('Limits', [variable, a, z]);
              return [scalar(ce._fn('Integrate', [f, domain]))];
            } finally {
              ce.popScope();
            }
          });
        },
        e
      )[0];
    }
    if (
      suppliedBounds === undefined &&
      options.javascript &&
      !interval &&
      !bigint &&
      e.operator === 'Integrate' &&
      literal !== undefined &&
      inputIR(e.type.type)?.shape.length === 1
    ) {
      const parts = fixedListIntegrals(ce, e, literal, name, (leaf) => {
        const t = inputIR(leaf.type.type);
        return t?.shape.length === 1 && typeof t.shape[0] === 'number'
          ? t.shape[0]
          : undefined;
      });
      if (parts !== undefined) {
        const domain = integralBounds(bounds);
        const values = parts.map((p) => {
          if (!isFunction(p, 'Integrate')) decline(e, 'a list integrand');
          return integral(p, domain);
        });
        return b.list(values, { lane: 'real', shape: [values.length] });
      }
    }
    // JavaScript and GLSL: the closed form that the engine gives at compile
    // time, with the guards of `closedForm()`; with none, a guard that
    // fails or a closed form that does not lower, the quadrature (which
    // GLSL declines). Not with a draw, which the engine would read once, and
    // not for an indefinite integral, a function of its variable. Not when
    // the closed form reads the variable that no bound reads (its value
    // outside), or divides by a name that no divisor of `e` reads: it is
    // NaN or loses its digits where the divisor is 0 or near it
    // (`∫₀ˣ cos(a·t) dt` is `sin(a·x)/a`).
    if (
      options.closedIntegrals &&
      suppliedBounds === undefined &&
      !elementIntegrals.has(e) &&
      e.operator === 'Integrate' &&
      e.isPure &&
      !quadratureOnly.has(e) &&
      !bounds.some((x) => isSymbol(x, 'Nothing'))
    ) {
      const [vars, captures] = [options.varsTexts ?? {}, [...b.captures]];
      const c = closedRegion(() => {
        const c = closedForm(e, () => integralClosedForm(e.ops, vars));
        const own = (x: Expression) => facts(x).names.has(name);
        const allowed = divisors(e, true);
        // A factor of a number in effect: its names are library constants.
        const fixed = (f: Expression) =>
          [...facts(f).names].every((n) => !lookup(n) && held(n)?.library);
        const nan = (x: Expression): boolean =>
          isNumber(x) ? x.isNaN === true : isFunction(x) && x.ops.some(nan);
        return c === undefined ||
          nan(c) ||
          (own(c) && !bounds.some(own)) ||
          divisors(c).some(
            (f) => !fixed(f) && !allowed.some((g) => g.isSame(f))
          )
          ? undefined
          : c;
      });
      if (c !== undefined) {
        const [effects, reads] = b.mark();
        c.body.forEach((i) => b.emit(i));
        b.restore([effects + c.effects, reads + c.reads]);
        const v = c.yields[0];
        // The closed form is NaN at a bound where the integrand has an
        // integrable singularity (`∫ ln(t) dt` from `a` = 0 is
        // `a − a·ln(a) − …`): there the quadrature runs. An integral whose
        // quadrature does not lower, or a target with no quadrature (GLSL),
        // keeps the closed form alone, NaN there.
        // A list keeps its closed form: its elements need not all be NaN.
        if (!options.quadrature || type(v).shape.length > 0) return v;
        quadratureOnly.add(e);
        try {
          if (trial(() => integral(e)) === undefined) return v;
          const nan = apply(e, ofOp('isnan'), [v]);
          return branch(
            e,
            nan,
            () => integral(e),
            () => v,
            true
          )!;
        } finally {
          quadratureOnly.delete(e);
        }
      }
      b.captures.clear();
      captures.forEach((n) => b.captures.add(n));
    }
    // JavaScript: a list integrand of a length known when the program
    // runs, one quadrature per element (CE-1910).
    if (
      suppliedBounds === undefined &&
      options.javascript &&
      lists.checks &&
      e.operator === 'Integrate' &&
      literal !== undefined &&
      !elementIntegrals.has(e) &&
      rankOf(e) === 1
    )
      return elementIntegral(e, literal, name, bounds);
    // The interval mode: the pieces of the partition, measured by the
    // outermost integral of a body (`intervalQuadratureSize()`) and taken
    // by every integral in its bounds and its integrand.
    const outer = quadrature;
    if (interval && (outer === undefined || outer.fn !== cx.inFunction)) {
      const size = intervalQuadratureSize(e.ops, 1, true);
      const refusal = intervalQuadratureRefusal(size);
      if (refusal !== undefined) decline(e, refusal);
      quadrature = { n: size.n, fn: cx.inFunction };
    }
    const [lo, hi] = suppliedBounds ?? integralBounds(bounds);
    // A read of a `vars` name in the integrand is not an effect here: it
    // gives the same value at each sample, as the interpreter's one value
    // of the name (`Builder.changes()`), so a slider of a plot host can
    // set a frequency (CE-2922).
    const effects = b.changes();
    // The interval mode: a part of the integrand that does not read its
    // variable and is safe to compute early (`speculatable()`) is lowered
    // once before the region, and the memo of `value()` reads it there, as
    // the earlier interval target computed the invariants of an integrand
    // once. Only the operands of rows and of calls are searched: a part of
    // an arm or of a scope stays in place. Not with an infinite bound, where
    // the integrand never runs.
    const invariant = (x: Expression): void => {
      if (!isFunction(x)) return;
      const k = facts(x);
      if (!k.names.has(name) && k.writes.size === 0 && speculatable(x))
        value(x);
      else if (
        (x.operator === 'Block' && x.nops === 1) ||
        userBinding(x) !== undefined ||
        rowNode(x) !== undefined
      )
        x.ops.forEach(invariant);
    };
    if (interval && !bounds.some((x) => isNumber(x) && x.isInfinity))
      invariant(literal?.ops[0] ?? f);
    // The interval mode: the closed form, as on the earlier interval target,
    // which `_IA.integrateClosed` gives when its scan of the integrand
    // finds no pole (`print-interval.ts`); otherwise the enclosure. Not
    // with a draw in a bound: the engine would read one draw, at compile
    // time, where the bound encloses every draw.
    const closed =
      interval && e.operator === 'Integrate' && e.isPure
        ? closedRegion(() => integralClosedForm(e.ops, options.varsTexts ?? {}))
        : undefined;
    const integrand = literal?.ops[0] ?? f;
    const product = trigProduct(e, bounds, name, integrand);
    const [out] =
      product === undefined
        ? region(
            'integrate',
            [lo, hi],
            ...realBody(e, name, integrand, 'an integrand', true),
            e,
            interval ? quadrature!.n : undefined,
            closed
          )
        : region(
            'integrate.trig',
            [lo, hi, ...product.values],
            ...realBody(
              e,
              name,
              integrand,
              'an integrand',
              true,
              product.envelope
            ),
            e,
            undefined,
            undefined,
            product.trig
          );
    if (b.changes() !== effects) decline(e, 'an integrand with an effect');
    quadrature = outer;
    return out;
  };

  /** JavaScript: the integrand `body` of the variable `name` of `e` as
   *  `P(t)·g(t)` (`trigProductOf`, library/calculus.ts), with `P` a
   *  product of sines and cosines of linear arguments, when one bound is a
   *  literal infinity and the other is not, the engine reads angles in
   *  radians, and each coefficient, frequency and phase of `P` is pure and
   *  lowers to a real. The runtime then integrates each frequency of `P` on
   *  its own when the lobes of the integrand do not give its integral, as
   *  the interpreter does: `∫₀^∞ sin t·cos(√2·t)/t dt` was `NaN`
   *  (CE-2670). `trig` is the plan of `P`, and `values` are the values that
   *  it reads, lowered before the region: a frequency can read an input or
   *  a name bound in the program, `cos(a·t)` (CE-2912). */
  const trigProduct = (
    e: Fn,
    bounds: readonly Expression[],
    name: string,
    body: Expression
  ): { trig: TrigPlan; values: V[]; envelope: Expression } | undefined => {
    if (!options.javascript || interval || bigint || !e.isPure) return;
    const infinite = (x: Expression) => isNumber(x) && x.isInfinity === true;
    if (bounds.filter(infinite).length !== 1 || ce.angularUnit !== 'rad')
      return;
    // The value of `x` at compile time: it reads no name other than a
    // constant of the library, and no draw.
    const real = (x: Expression): number | undefined => {
      if (
        !x.isPure ||
        [...facts(x).names].some(
          (n) =>
            lookup(n) ||
            !held(n)?.library ||
            // A constant of the library that the host maps to an input
            // (`vars: { Pi: … }`) is read when the code runs.
            options.vars?.includes(n) === true
        )
      )
        return undefined;
      const v = x.N();
      return isNumber(v) && v.im === 0 && Number.isFinite(v.re)
        ? v.re
        : undefined;
    };
    // A part of `P` that lowers to a real, which the code computes before
    // the region.
    const lowersReal = (x: Expression) =>
      trial(() => {
        const v = scalar(x);
        return isSubLane(type(v).lane, 'real') ? v : undefined;
      }) !== undefined;
    const product = trigProductOf(
      ce,
      body,
      name,
      real,
      (x) => (x.isPure && lowersReal(x) ? x : undefined),
      trigPlanFits
    );
    if (product === null) return;
    // With one frequency the lobes have a period, and the runtime would not
    // use the decomposition (`integrateTrigProduct`). Without the values,
    // only a plan of one sine or cosine is known to have one frequency.
    const constants = product.parts.map(real);
    const cosines = (p: TrigPlan): number =>
      'cos' in p
        ? 1
        : 'k' in p
          ? 0
          : 'neg' in p
            ? cosines(p.neg)
            : 'div' in p
              ? cosines(p.div[0])
              : ('add' in p ? p.add : p.mul).reduce(
                  (n, x) => n + cosines(x),
                  0
                );
    if (constants.every((c) => c !== undefined)) {
      const trig = trigSumOfPlan(product.plan, constants);
      if (trig === null || new Set(trig.map((t) => Math.abs(t.omega))).size < 2)
        return;
    } else if (cosines(product.plan) < 2) return;
    // The envelope is made of new nodes (`Divide(1, d)`, a `Multiply` of
    // the other factors): when it does not lower to a real, the integral
    // keeps the plain quadrature rather than declining.
    const lowers = trial(() =>
      withFrame(true, (frame) => {
        frame.names.set(name, {
          v: b.newValue(scalarType('real')),
          role: 'index',
        });
        const g = scalar(product.envelope);
        return isSubLane(type(g).lane, 'real') ? g : undefined;
      })
    );
    if (lowers === undefined) return;
    return {
      trig: product.plan,
      values: product.parts.map((x) => scalar(x)),
      envelope: product.envelope,
    };
  };

  /** The rank of the engine type of `x`: 0 for a scalar, 1 for a flat
   *  list, `undefined` for another type or one not settled. */
  const rankOf = (x: Expression): number | undefined => {
    const n = inputIR(x.type.type)?.shape.length;
    return n === 0 || n === 1 ? n : undefined;
  };

  /** Whether the body `x` of an integrand, a list, is element by element
   *  in its list operands (CE-1910): each node of list type that reads a
   *  name of `vars` (the variables of the integrals around it) is a `Block`
   *  of one expression, an `If` or a `Which` of scalar conditions, an
   *  `Integrate` of a function literal of one parameter (added to
   *  `integrals`), or a row of the library that threads over its operands.
   *  A list that reads none of `vars` is a list operand (`leaves`); a
   *  scalar is kept (`scalars`); an `If` or a `Which` sets
   *  `arms.conditional`. */
  const elementPlan = (
    x: Expression,
    vars: ReadonlySet<string>,
    leaves: Expression[],
    integrals: Fn[],
    scalars: Expression[],
    arms: { conditional: boolean }
  ): boolean => {
    const rank = rankOf(x);
    if (rank === undefined) return false;
    if (rank === 0) {
      scalars.push(x);
      return true;
    }
    if (![...facts(x).names].some((n) => vars.has(n))) {
      leaves.push(x);
      return true;
    }
    if (!isFunction(x) || !isLibrary(x)) return false;
    const each = (ys: readonly Expression[], within = vars) =>
      ys.every((y) => elementPlan(y, within, leaves, integrals, scalars, arms));
    const scalar = (y: Expression) => {
      if (rankOf(y) !== 0) return false;
      scalars.push(y);
      return true;
    };
    switch (x.operator) {
      case 'Block':
        return x.nops === 1 && each(x.ops);
      case 'If':
        arms.conditional = true;
        return x.nops >= 2 && scalar(x.ops[0]) && each(x.ops.slice(1));
      case 'Which':
        arms.conditional = true;
        return (
          x.nops % 2 === 0 &&
          x.ops.every((y, j) => (j % 2 === 0 ? scalar(y) : each([y])))
        );
      case 'Integrate': {
        const [f, limits] = x.ops;
        const name =
          isFunction(f, 'Function') && f.nops === 2
            ? parameterName(f.ops[1])
            : undefined;
        if (
          x.nops !== 2 ||
          name === undefined ||
          !isFunction(limits, 'Limits') ||
          limits.nops !== 3 ||
          !isSymbol(limits.ops[0], name) ||
          !limits.ops.slice(1).every(scalar)
        )
          return false;
        integrals.push(x);
        return each([(f as Fn).ops[0]], new Set([...vars, name]));
      }
    }
    const row = rowOfHead(rows, x.operator, x.nops);
    return (
      row !== undefined &&
      row.threads &&
      row.effect === 'pure' &&
      row.signatures.every(
        ([args, result]) => !args.includes('list') && result !== 'element'
      ) &&
      each(x.ops)
    );
  };

  /** `Integrate(f, Limits(t, a, b))` on JavaScript of a function literal
   *  whose body is a list of a length known when the program runs, element
   *  by element in its list operands (`elementPlan()`): a build over the
   *  index of those lists, whose element is the quadrature of the body
   *  with each list operand read as its element at the index, as the
   *  interpreter integrates each element of the evaluated integrand. The
   *  list operands and the bounds are read once, before the build. Two
   *  lengths that differ throw (`agree()` of `lower-lists.ts`), as the
   *  interpreter's value is an error (CE-1910). Under an `If` or a `Which`
   *  the lists must have one length before the program runs: an arm that
   *  is not taken does not read its lists, so their lengths need not
   *  agree. */
  const elementIntegral = (
    e: Fn,
    literal: Fn,
    name: string,
    bounds: readonly Expression[]
  ): V => {
    const leaves: Expression[] = [];
    const integrals: Fn[] = [];
    const scalars: Expression[] = [];
    const arms = { conditional: false };
    const body = literal.ops[0];
    const refuse = () =>
      decline(
        e,
        'a list integrand that is not element by element in lists that do not read the variable'
      );
    if (
      !elementPlan(body, new Set([name]), leaves, integrals, scalars, arms) ||
      leaves.length === 0
    )
      refuse();
    // A scalar part that reads a list operand would read its element.
    const names = new Set(leaves.flatMap((l) => [...facts(l).names]));
    if (scalars.some((s) => [...facts(s).names].some((n) => names.has(n))))
      refuse();
    const sources = leaves.map((l) => {
      const v = value(l);
      if (v === undefined || !numbers(v) || !isSubLane(type(v).lane, 'real'))
        decline(l, 'a list integrand whose list is not a list of reals');
      return lists.listSource(v);
    });
    if (lists.conflictingLengths(sources.map((s) => s.length)))
      decline(e, 'lists of different lengths');
    let length = sources[0].length;
    for (const s of sources.slice(1)) {
      const fixed = lists.knownLength(length);
      if (
        arms.conditional &&
        s.length !== length &&
        (fixed === undefined || fixed !== lists.knownLength(s.length))
      )
        decline(
          e,
          'a list integrand with a condition whose lists can have different lengths'
        );
      length = lists.agreedLength(e, length, s.length)!;
    }
    const domain = integralBounds(bounds);
    const k = b.newValue(scalarType('integer'));
    return region(
      'build',
      [length],
      [k],
      () => {
        const marked = integrals.filter((x) => !elementIntegrals.has(x));
        marked.forEach((x) => elementIntegrals.add(x));
        leaves.forEach((l, j) => elementLeaves.set(l, sources[j].at(k)));
        try {
          return [integral(e, domain)];
        } finally {
          leaves.forEach((l) => elementLeaves.delete(l));
          marked.forEach((x) => elementIntegrals.delete(x));
        }
      },
      e
    )[0];
  };

  /** The parameter and the body of a region of one real parameter, bound to
   *  `name`: the real value of `body` (`what`: the body, in a decline), and
   *  with an `envelope`, its real value too, the second yield. */
  const realBody = (
    e: Fn,
    name: string,
    body: Expression,
    what: string,
    log = false,
    envelope?: Expression
  ): [V[], () => V[]] => {
    const t = b.newValue(scalarType('real'));
    return [
      [t],
      () =>
        withFrame(true, (frame) => {
          frame.names.set(name, { v: t, role: 'index' });
          const y = scalar(body);
          if (!isSubLane(type(y).lane, 'real'))
            decline(e, `${what} that is not real`);
          // The second yield: the envelope of `integrate.trig`.
          const second = (): V[] => {
            if (envelope === undefined) return [];
            const g = scalar(envelope);
            if (!isSubLane(type(g).lane, 'real'))
              decline(e, `${what} whose envelope is not real`);
            return [g];
          };
          // A sample that is not finite: its finite value in log space, if any.
          const form =
            log && options.javascript && logSpaceProduct(body, [name]);
          if (!form) return [y, ...second()];
          const big = b.constant(Infinity, 'real');
          const fin = (v: V) => apply(e, 'Less', [apply(e, 'Abs', [v]), big]);
          const keep = () => y;
          const alt = () => {
            const w = scalar(form);
            return branch(e, fin(w), () => w, keep, true);
          };
          return [branch(e, fin(y), keep, alt, true)!, ...second()];
        }),
    ];
  };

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

  /** A write other than an assignment of one name to a local declared
   *  with a union of scalar types (`Binding.sum`) declines. */
  const sumWrite = (e: Fn): never =>
    decline(
      e,
      'a write other than `=` of one name to a local declared with a union type (`real | string`)'
    );

  const assign = (e: Fn, want: boolean): V | undefined => {
    const name = e.ops[0];
    if (isFunction(name, 'Tuple')) return parallelAssign(e, name, want);
    // `Assign(At(x, i), v)`: the store of a cell of an array.
    if (isFunction(name, 'At')) {
      const stored = arrays.store(e);
      if (stored !== undefined) return stored;
    }
    const owned = isSymbol(name) ? lookup(name.symbol) : undefined;
    if (owned?.binding.role === 'list') {
      // `Assign(L, ReplaceAt(L, i, v))`, the only write of `L` that
      // `inPlace()` admits besides `AddTo`.
      const r = e.ops[1];
      if (!isFunction(r, 'ReplaceAt') || r.nops !== 3 || !isSymbol(r.ops[0]))
        decline(e, 'a write to a list local other than `ReplaceAt`');
      return listWrite(e, owned, r.ops[1], () => scalar(r.ops[2]), false, want);
    }
    const binding = writable(e, name);
    if (binding.grid !== undefined) {
      // A list of lists of a variable of the engine (CE-1721), written by a
      // statement of the body (`assignedNames()`): a list of rank 2 of
      // numbers of its lane, which the entry returns.
      const x = value(e.ops[1]);
      const t = x === undefined ? undefined : type(x);
      if (
        t === undefined ||
        t.shape.length !== 2 ||
        tuples.has(x!) ||
        !isSubLane(t.lane, binding.grid)
      ) {
        const actual =
          t === undefined ? 'nothing' : typeToString(t, tuples.get(x!) ?? -1);
        decline(
          e,
          `a value of type \`${actual}\` written to a list of lists of ${binding.grid} elements`,
          typeMismatch(`list<list<${binding.grid}>>`, actual, OUTSIDE_PROFILE)
        );
      }
      binding.v = x!;
      return binding.v;
    }
    if (binding.known) {
      // A list local whose elements are known when the code is emitted
      // (CE-1925): another such list, of any length and elements.
      const r = e.ops[1];
      const x = isEmptyList(r) ? emptyKnown(r) : value(r);
      if (x === undefined || !knownElements.has(x))
        decline(
          e,
          'a write of a list whose elements are not known when the code is emitted to a local that holds such a list'
        );
      binding.v = x;
      binding.lane = type(x).lane;
      return x;
    }
    if (binding.whole !== undefined) {
      // A list local written whole (`wholeLocal()`).
      const r = e.ops[1];
      const x = isEmptyList(r) ? undefined : value(r);
      if (x === undefined && !isEmptyList(r)) decline(e, 'a write of no value');
      binding.v = fitWhole(e, x, binding.whole, binding.lane!);
      return binding.v;
    }
    if (binding.rows !== undefined) {
      // A local that holds a list of lists of run-time length (CE-1736):
      // the value is another such list. A list of reals written to one of
      // integers widens it, as the interpreter does: the lowering again
      // puts the local on the real lane from its declaration (`WidenList`).
      const x = wholeRows(e.ops[1]);
      const elements = rowsElements.get(x);
      if (type(x).lane !== 'rows' || elements === undefined)
        decline(
          e,
          `a value of type \`${typeToString(type(x), tuples.get(x) ?? -1)}\` written to a local that holds a list of lists of run-time length`
        );
      if (binding.rows.lane === 'integer' && elements === 'real')
        try {
          decline(
            e,
            'a list of lists of reals written to a local that holds one of integers'
          );
        } catch (d) {
          throw new WidenList(d as Decline, binding.rows.declaration);
        }
      binding.v = x;
      // The value of the write is read whole only where it is admitted
      // (`wholeOnly()`): a statement gives none.
      return want ? x : undefined;
    }
    // A record local written whole (CE-1919): a record of a subtype of the
    // type that a loop carries, of the same nominal type and fields.
    if (binding.record !== undefined) {
      const x = value(e.ops[1]);
      // A string field of another value, or a real where the local holds an
      // integer (CE-1953): the lowering again drops the constants of the
      // local's string fields and puts its integer fields on the real lane
      // from its declaration (`looseRecord()`).
      if (
        x !== undefined &&
        binding.recordDeclaration !== undefined &&
        !wide.has(binding.recordDeclaration) &&
        !isSubType(type(x), binding.record, constant) &&
        isSubType(
          integerAsReal(type(x)),
          looseRecord(binding.record, true) as FieldType,
          constant
        )
      )
        try {
          decline(
            e,
            'a record of another string field, or of a real field where the local holds an integer, written to a local that holds a record'
          );
        } catch (d) {
          throw new WidenList(d as Decline, binding.recordDeclaration);
        }
      if (
        x === undefined ||
        (!isSubType(type(x), binding.record, constant) &&
          !isSubType(integerAsReal(type(x)), binding.record, constant))
      ) {
        const expected = typeToString(binding.record as IRType, -1);
        const actual = x === undefined ? 'nothing' : typeToString(type(x), -1);
        decline(
          e,
          `a value of type \`${actual}\` written to a local that holds a record of type \`${expected}\``,
          typeMismatch(expected, actual)
        );
      }
      // An integer field where the widened local holds a real (CE-1953).
      const y = asRecordType(e, x, binding.record);
      binding.v = y;
      return y;
    }
    // A local that holds an array: another array of the same cells.
    if (binding.lane === 'array') {
      const x = value(e.ops[1])!;
      if (!sameFields(type(x), type(binding.v)))
        decline(
          e,
          `a value of type \`${typeToString(type(x))}\` written to a local that holds an \`${typeToString(type(binding.v))}\``,
          typeMismatch(
            typeToString(type(binding.v), tuples.get(binding.v) ?? -1),
            typeToString(type(x), tuples.get(x) ?? -1)
          )
        );
      binding.v = x;
      stageWrite(name, binding);
      return x;
    }
    // The rows of `Chunk` or `Partition` are the result only.
    if (binding.lane === 'rows')
      decline(
        e,
        `a write of ${isSymbol(name) ? `\`${name.symbol}\`` : 'a local'}, a local that holds the rows of a \`Chunk\` or a \`Partition\``
      );
    // A colour local: a colour of any space, in OKLCh when the local is
    // (`wide`), marked `mixed` when the local is (`marked`).
    if (binding.color !== undefined) {
      const x = scalar(e.ops[1]);
      if (type(x).lane !== 'color' || type(x).shape.length > 0)
        decline(
          e,
          `a value of type \`${typeToString(type(x))}\` written to a local that holds a colour`,
          typeMismatch('color', typeToString(type(x), tuples.get(x) ?? -1))
        );
      binding.v = binding.color.wide
        ? colors.mixed(e, x)
        : binding.color.marked
          ? colors.marked(e, x)
          : x;
      stageWrite(name, binding);
      return binding.v;
    }
    // A local declared with a union of scalar types (`Binding.sum`): a
    // value of an arm, or of a sum of some of them.
    if (binding.sum !== undefined) {
      const x = value(moved(e.ops[1]));
      if (x === undefined || !isSubType(type(x), binding.sum)) {
        const expected = typeToString(binding.sum, -1);
        const actual =
          x === undefined
            ? 'nothing'
            : typeToString(type(x), tuples.get(x) ?? -1);
        decline(
          e,
          `a value of type \`${actual}\` written to a local of type \`${expected}\``,
          typeMismatch(expected, actual)
        );
      }
      binding.v = x;
      // The value of the write can be a sum: a statement gives none.
      return want ? x : undefined;
    }
    const v = local(e, scalar(e.ops[1]), binding.lane!);
    binding.v = v;
    stageWrite(name, binding);
    return v;
  };

  /** `Assign(Tuple(a_1, …, a_n), Tuple(e_1, …, e_n))` of locals: every
   *  `e_i` is evaluated, then every `a_i` is written. */
  const parallelAssign = (e: Fn, names: Fn, want: boolean): undefined => {
    const values = e.ops[1];
    if (!isFunction(values, 'Tuple') || values.nops !== names.nops)
      decline(
        e,
        'a parallel assignment whose value is not a `Tuple` of the same length'
      );
    const seen = names.ops.map((x) => (isSymbol(x) ? x.symbol : ''));
    if (new Set(seen).size !== seen.length)
      decline(e, 'a parallel assignment that writes a name twice');
    const bindings = names.ops.map((x) => writable(e, x));
    // A local that holds a list of lists of run-time length is written by
    // `assign()` only, which checks the lane of its elements.
    bindings.forEach((x, k) => {
      if (x.record !== undefined)
        decline(
          e,
          `a parallel write of ${seen[k] ? `\`${seen[k]}\`` : 'a local'}, a local that holds a record`
        );
      if (x.lane === 'rows')
        decline(
          e,
          `a parallel write of ${seen[k] ? `\`${seen[k]}\`` : 'a local'}, a local that holds a list of lists of run-time length`
        );
    });
    if (bindings.some((x) => x.sum !== undefined)) sumWrite(e);
    const vs = values.ops.map((x, k) => local(e, scalar(x), bindings[k].lane!));
    bindings.forEach((x, k) => {
      x.v = vs[k];
      stageWrite(names.ops[k], x);
    });
    if (want) decline(e, 'the value of a parallel assignment');
    return undefined;
  };

  /** `AddTo(s, e)` of a local `s` is `Assign(s, Add(s, e))`; `AddTo(At(L,
   *  i), e)` of a list local written in place adds `e` to its element `i`,
   *  `i` evaluated once, before `e`. */
  const addTo = (e: Fn, want: boolean): V | undefined => {
    if (e.nops !== 2) decline(e, `AddTo with ${e.nops} operands`);
    const [target, increment] = e.ops;
    if (isFunction(target, 'At')) {
      const owned = isSymbol(target.ops[0])
        ? lookup(target.ops[0].symbol)
        : undefined;
      // A cell of an array (`lower-arrays.ts`).
      if (
        owned?.binding.whole === undefined &&
        owned?.binding.role !== 'list'
      ) {
        const stored = arrays.addTo(e);
        if (stored !== undefined) return stored;
      }
      // A list local written whole (a list variable of the engine that the
      // function assigns, CE-1662): `Assign(L, ReplaceAt(L, i, L[i] + v))`,
      // `i` evaluated once, before `v`, as the interpreter does. A write
      // of `L` in `v` would be lost: it declines.
      if (owned?.binding.whole !== undefined && target.nops === 2) {
        const name = (target.ops[0] as Expression & { symbol: string }).symbol;
        if (facts(increment).writes.has(name))
          decline(
            e,
            `\`AddTo\` of an element of \`${name}\` whose value writes it`
          );
        const binding = writable(e, target.ops[0]);
        const v = replaced(e, binding.v, target.ops[1], (old) =>
          apply(e, 'Add', [old(), scalar(increment)])
        );
        binding.v = fitWhole(e, v, binding.whole!, binding.lane!);
        return binding.v;
      }
      if (owned?.binding.role !== 'list' || target.nops !== 2)
        decline(
          e,
          '`AddTo` of an element of a list that is not a list local written in place'
        );
      return listWrite(
        e,
        owned,
        target.ops[1],
        () => scalar(increment),
        true,
        want
      );
    }
    const binding = writable(e, target);
    if (binding.sum !== undefined) sumWrite(e);
    const before = binding.v;
    const v = local(
      e,
      apply(e, 'Add', [before, scalar(increment)]),
      binding.lane!
    );
    binding.v = v;
    stageWrite(target, binding);
    return v;
  };

  /** The array of each list local of integer elements whose lane comes from
   *  its value, and its declaration (`listLocal()`). */
  const widenable = new Map<V, Expression>();

  /** `ReplaceAt(L, i, v)` as a value (a write of a list local is
   *  `assign()`): the list `L` of numbers or of booleans with its element
   *  at `i` (from 1, from the end when negative) replaced by `v`, a build
   *  that copies the others; of an integer list and a real `v`, a list of
   *  reals, as the interpreter's. The interpreter leaves an index that is 0
   *  or out of range unevaluated and gives an error for one that is not an
   *  integer: a constant index declines, one known at run time throws
   *  (`wix`, JavaScript only). */
  const replaceAt = (e: Fn): V => {
    if (e.nops !== 3) decline(e, '`ReplaceAt` with an index for each level');
    return replaced(e, value(e.ops[0])!, e.ops[1], () => scalar(e.ops[2]));
  };

  /** The list `l` with its element at the index `index` replaced by the
   *  value `make(old)`, where `old()` reads the element that it replaces
   *  (`replaceAt()`; `AddTo(At(L, i), v)` of a list local written whole,
   *  `addTo()`). The index is evaluated once, before the value. */
  const replaced = (
    e: Fn,
    l: V,
    index: Expression,
    make: (old: () => V) => V
  ): V => {
    const t = type(l);
    if (
      t.shape.length !== 1 ||
      tuples.has(l) ||
      !(isSubLane(t.lane, 'real') || t.lane === 'boolean')
    )
      decline(
        e,
        '`ReplaceAt` of a value that is not a list of reals, integers or booleans'
      );
    const i = scalar(index);
    if (!isSubLane(type(i).lane, 'real'))
      decline(index, 'an index that is not a number');
    const n = t.shape[0];
    const c = constant(i);
    const source = lists.listSource(l);
    // The value, after the index is checked: a constant index of a list of
    // a stated length is the position `at`.
    const element = (k: V): V => {
      const x = make(() => source.at(k));
      if ((type(x).lane === 'boolean') !== (t.lane === 'boolean'))
        decline(
          e,
          `\`ReplaceAt\` of a ${type(x).lane} value in a list of ${t.lane} elements`
        );
      if (!isSubLane(type(x).lane, 'real') && type(x).lane !== 'boolean')
        decline(e, `ReplaceAt of a ${type(x).lane} value`);
      return x;
    };
    let k: V;
    // A constant index 0 or not an integer: the interpreter leaves the form
    // unevaluated or gives an error, whatever the length.
    if (c !== undefined && (c === 0 || !Number.isInteger(c)))
      decline(
        e,
        `the index ${c} of \`ReplaceAt\` (the interpreter gives no list)`
      );
    if (c !== undefined && typeof n === 'number') {
      const at = elementIndex(n, c);
      if (at === undefined)
        decline(
          e,
          `the index ${c} of \`ReplaceAt\` of a list of ${n} elements (the interpreter leaves it unevaluated)`
        );
      k = b.constant(at, 'integer');
      // A target with no run-time lengths (GLSL) builds no list: the list
      // of the elements.
      if (options.runtimeLengths === false) {
        const x = element(k);
        return list(
          e,
          Array.from({ length: n }, (_, j) =>
            j === at ? x : source.at(b.constant(j, 'integer'))
          )
        );
      }
    } else {
      if (!options.javascript)
        decline(
          e,
          c !== undefined
            ? '`ReplaceAt` at a constant index of a list of a length known at run time (JavaScript only)'
            : '`ReplaceAt` at an index known at run time (JavaScript only)'
        );
      k = b.op(
        'wix',
        [typeof n === 'number' ? b.constant(n, 'integer') : n.v, i],
        scalarType('integer')
      );
    }
    const x = element(k);
    return lists.built(e, source.length, (j) =>
      branch(
        e,
        apply(e, 'Equal', [j, k]),
        () => x,
        () => source.at(j),
        true
      )!
    );
  };

  /** The binding of the list local whose array is the value of its block
   *  (`block()`), read with no copy (`symbol()`). */
  let whole: Binding | undefined;

  /** A copy of the array `v` on the lane `lane` (effectful: it keeps its
   *  place among the writes of `v`). */
  const listCopy = (v: V, lane: Lane): V =>
    b.op(
      lane === 'integer'
        ? 'copy.int'
        : lane === 'boolean'
          ? 'copy.bool'
          : 'copy',
      [v],
      { lane, shape: type(v).shape }
    );

  /** A write of the element `index` of the list local `owned`, in place:
   *  the value `value()` (`add`: plus the element), evaluated after the
   *  index. An index that is 0, not an integer or out of range fails at
   *  run time (`wix`); a constant one out of a stated length declines. */
  const listWrite = (
    e: Fn,
    owned: { binding: Binding; outer: boolean },
    index: Expression,
    value: () => V,
    add: boolean,
    want: boolean
  ): undefined => {
    if (want) decline(e, 'the value of a write to a list local');
    if (owned.outer)
      decline(e, 'a write in a loop to a local declared outside it');
    const l = owned.binding.v;
    const t = type(l);
    const i = scalar(index);
    if (!isSubLane(type(i).lane, 'real'))
      decline(index, 'an index that is not a number');
    const [n, c] = [t.shape[0], constant(i)];
    let k: V;
    if (c !== undefined && typeof n === 'number') {
      const at = elementIndex(n, c);
      if (at === undefined)
        decline(
          e,
          `the index ${c} of a write to a list of ${n} elements (the interpreter gives an error)`
        );
      k = b.constant(at, 'integer');
    } else
      k = b.op(
        'wix',
        [typeof n === 'number' ? b.constant(n, 'integer') : n.v, i],
        scalarType('integer')
      );
    const element = elementType(t);
    const x = add
      ? apply(e, 'Add', [b.op('get', [l, k], element), value()])
      : value();
    if (type(x).shape.length > 0 || !isSubLane(type(x).lane, t.lane)) {
      const mismatch = () =>
        decline(
          e,
          `a ${type(x).lane} value written to a list of ${t.lane} elements (the interpreter changes the type of the list)`,
          typeMismatch(
            typeToString(element, -1),
            typeToString(type(x), tuples.get(x) ?? -1),
            type(x).shape.length === 0 ? LANE_MISMATCH : OUTSIDE_PROFILE
          )
        );
      // A real written to a list of integers of no declared type: the
      // interpreter widens the list to reals, and the lowering again puts
      // the local on the real lane from its declaration (`WidenList`).
      const s = widenable.get(l);
      if (
        s !== undefined &&
        type(x).shape.length === 0 &&
        type(x).lane === 'real'
      )
        try {
          mismatch();
        } catch (d) {
          throw new WidenList(d as Decline, s);
        }
      mismatch();
    }
    b.op(t.lane === 'boolean' ? 'set.bool' : 'set', [l, k, x], element);
    return undefined;
  };

  /** The binding of the list local `name` of the value `v`, which the
   *  statements of its scope (`scope`, in its block after the declaration)
   *  write in place: a copy of `v` that the local owns, of the lane that
   *  its declared type (`typeName`, `listType`) or `v` gives. JavaScript
   *  only. */
  const listLocal = (
    s: Fn,
    scope: readonly Expression[],
    name: string,
    v: V,
    [typeName, listType]: [string, ReturnType<typeof inputType>]
  ): Binding => {
    const misuse = scope.reduce<Misuse>(
      (m, x) => worse(m, inPlace(x, name)),
      undefined
    );
    if (misuse === 'write')
      decline(
        s,
        'a write to a constant (the interpreter refuses it) or to a list local other than `ReplaceAt` or `AddTo` of an element'
      );
    if (!options.javascript || bigint)
      decline(s, 'a list local that its block writes (JavaScript only)');
    const t = type(v);
    if (
      t.shape.length !== 1 ||
      tuples.has(v) ||
      !(isSubLane(t.lane, 'real') || t.lane === 'boolean')
    )
      decline(
        s,
        'a list local written in place that is not a list of reals, integers or booleans'
      );
    let lane = t.lane;
    if (listType !== undefined) {
      const [m, n] = [listType.shape[0], t.shape[0]];
      if (
        listType.shape.length !== 1 ||
        !['real', 'integer', 'boolean'].includes(listType.lane) ||
        !isSubLane(t.lane, listType.lane) ||
        (typeof m === 'number' && typeof n === 'number' && m !== n)
      )
        decline(
          s,
          `a value of type \`${typeToString(t, -1)}\` for a list local of type \`${typeName}\``
        );
      lane = listType.lane;
    } else if (lane === 'integer' && typeName === 'unknown' && wide.has(s))
      lane = 'real';
    if (misuse === 'read')
      decline(
        s,
        `the list local \`${name}\`, written in place, read in a function literal (a capture)`
      );
    const copy = listCopy(v, lane);
    if (listType === undefined && typeName === 'unknown' && lane === 'integer')
      widenable.set(copy, s);
    return { v: copy, lane, role: 'list' };
  };

  /** The worst use of the list local `name` in `x` (a `write` is worse than
   *  a `read`), or `undefined` when each write is the target of
   *  `Assign(name, ReplaceAt(name, i, v))` or of `AddTo(At(name, i), e)`
   *  and no function literal reads `name`. A `read` is a read in a function
   *  literal (a capture), which can run after a later write; a `write` any
   *  other write. Any other read is a copy of the array (`symbol()`), or
   *  `At(name, i)` and `Length(name)`, in order with the writes. */
  const inPlace = (x: Expression, name: string): Misuse => {
    if (isSymbol(x)) return undefined;
    const all = (ys: readonly Expression[]) =>
      ys.reduce<Misuse>((m, y) => worse(m, inPlace(y, name)), undefined);
    if (isDictionary(x)) return all(x.values);
    if (!isFunction(x)) return undefined;
    const own = (y: Expression | undefined) => isSymbol(y, name);
    switch (x.operator) {
      case 'At':
        // The interpreter reads the list before the index, so a write to
        // it in the index is not seen by the read.
        if (x.nops === 2 && own(x.ops[0]))
          return facts(x.ops[1]).writes.has(name)
            ? 'write'
            : inPlace(x.ops[1], name);
        break;
      case 'Assign': {
        const t = x.ops[0];
        const r = x.ops[1];
        if (
          own(t) &&
          isFunction(r, 'ReplaceAt') &&
          r.nops === 3 &&
          own(r.ops[0])
        )
          // The interpreter reads the list before the index and the value:
          // a write to it there would be lost, not made in place.
          return r.ops.slice(1).some((y) => facts(y).writes.has(name))
            ? 'write'
            : all(r.ops.slice(1));
        if (own(t) || (isFunction(t, 'Tuple') && t.ops.some(own)))
          return 'write';
        break;
      }
      case 'AddTo': {
        const t = x.ops[0];
        if (isFunction(t, 'At') && t.nops === 2 && own(t.ops[0])) {
          // The interpreter reads the list before the added value
          // (`addToSteps()`), so a write to it there is lost. It sees a write
          // in the index; that one declines too, a crafted case.
          const ys = [t.ops[1], ...x.ops.slice(1)];
          return ys.some((y) => facts(y).writes.has(name)) ? 'write' : all(ys);
        }
        if (own(t)) return 'write';
        break;
      }
      case 'Declare':
        if (own(x.ops[0])) return 'write';
        break;
      case 'Function':
        // A capture: the function can read the array after a write.
        return worse(all(x.ops), mentions(x, name) ? 'read' : undefined);
    }
    return all(x.ops);
  };
  const mentions = (x: Expression, name: string): boolean =>
    isSymbol(x, name) ||
    (isDictionary(x) && x.values.some((y) => mentions(y, name))) ||
    (isFunction(x) && x.ops.some((y) => mentions(y, name)));

  /** A local `name` of no stated type, declared with the value `init`,
   *  `List()`, and written whole in `scope` (`rebuiltOnly()`), holds a list
   *  whose elements are known when the code is emitted (`Binding.known`;
   *  CE-1925) when a write gives a list that a list local written whole
   *  (`wholeLocal()`) cannot hold: one that is not a list of numbers, of
   *  booleans or of points of numbers (pairs of a key and a value). The
   *  interpreter types such a local `list`, so a write of any list is
   *  valid; a local declared with another value has the type of that
   *  value, which a later write must keep. */
  const knownListLocal = (
    scope: readonly Expression[],
    name: string,
    init: Expression
  ): boolean => {
    if (!options.javascript || bigint || !isEmptyList(init)) return false;
    // An element that a list local written whole cannot hold: a string, a
    // dictionary or a record, or a tuple with an element that is not a
    // number (a pair `(k, v)` of a key and a value). The test is positive:
    // a write whose type states no element (`p = if c { [...p, i] } else
    // { p }`, `b = [...b, ...a]`) keeps the local a list local written
    // whole, as before.
    const unheld = (t: Type): boolean =>
      isSubtype(t, 'string') ||
      isSubtype(t, 'dictionary') ||
      isSubtype(t, 'record') ||
      (typeof t === 'object' &&
        t.kind === 'tuple' &&
        t.elements.some((x) => !isSubtype(x.type, 'number')));
    // A `List` literal written, or joined to the local.
    const literal = (y: Expression): boolean =>
      isFunction(y, 'List') && y.ops.some((x) => unheld(x.type.type));
    const written = (v: Expression): boolean =>
      isFunction(v, 'ListJoin') ? v.ops.some(literal) : literal(v);
    const other = (x: Expression): boolean =>
      isFunction(x) &&
      ((x.operator === 'Assign' &&
        isSymbol(x.ops[0], name) &&
        written(x.ops[1])) ||
        x.ops.some(other));
    return scope.some(other);
  };

  /** Every write of the local `name` in `scope` (the statements of its block
   *  after its declaration) is `Assign(name, value)` of a whole value: no
   *  `ReplaceAt(name, …)` value and no `AddTo` (the forms written in place,
   *  `listLocal()`), no parallel assignment, no write in a function literal
   *  and no declaration of `name` again. */
  const rebuiltOnly = (scope: readonly Expression[], name: string): boolean => {
    const own = (y: Expression) => isSymbol(y, name);
    const ok = (x: Expression): boolean => {
      if (!isFunction(x) || !facts(x).writes.has(name)) return true;
      if (x.operator === 'Function') return false;
      const [t, r] = x.ops;
      if (x.operator === 'Assign' && own(t))
        return !(isFunction(r, 'ReplaceAt') && own(r.ops[0])) && ok(r);
      if (
        (x.operator === 'Assign' &&
          isFunction(t, 'Tuple') &&
          t.ops.some(own)) ||
        (x.operator === 'AddTo' &&
          (own(t) || (isFunction(t, 'At') && own(t.ops[0]))))
      )
        return false;
      return x.ops.every(ok);
    };
    return scope.every(
      (x) => !(isFunction(x, 'Declare') && own(x.ops[0])) && ok(x)
    );
  };

  /** The binding of a list local of the value `v` that its block writes
   *  whole (`rebuiltOnly()`): an SSA value per write, as a scalar local,
   *  whose length can change at each write. Its type (`declared`, of the
   *  stated type `typeName`, or that of `v`) is a list of reals, integers or
   *  booleans, or a list of points of reals or integers, of a run-time
   *  length; a write keeps the rest of its shape. A `Loop` carries its
   *  length and its list (`loop()`), an `if` joins two lengths (`branch()`).
   *  No array is written in place, so a read of the local can share the
   *  array (`M = L`, `f(L)`). JavaScript only. */
  const wholeLocal = (
    s: Fn,
    v: V | undefined,
    declared: ReturnType<typeof inputType>,
    typeName: string
  ): Binding => {
    if (!options.javascript || bigint || !options.runtimeLengths)
      decline(s, 'a list local that its block writes whole (JavaScript only)');
    const t = declared ?? type(v!);
    const points =
      declared !== undefined
        ? tupleAxis(ce.type(typeName).type) === 1
        : tuples.get(v!) === 1;
    const [n, ...inner] = t.shape;
    if (
      (declared === undefined && typeName !== 'unknown') ||
      (declared !== undefined && n !== 'run-time') ||
      (declared === undefined && tuples.get(v!) === 0) ||
      t.shape.length !== (points ? 2 : 1) ||
      !inner.every((x): x is number => typeof x === 'number') ||
      !(
        t.lane === 'real' ||
        t.lane === 'integer' ||
        (t.lane === 'boolean' && !points)
      )
    )
      decline(
        s,
        `a list local written whole of type \`${typeName === 'unknown' ? typeToString(type(v!), tuples.get(v!) ?? -1) : typeName}\`: only a list of reals, integers or booleans, or of points of reals, of a run-time length`
      );
    // A real written to a list of integers of no stated type: the
    // interpreter widens the list, and the lowering again puts the local on
    // the real lane (`WidenList`, as for a list local written in place).
    const lane =
      declared === undefined && t.lane === 'integer' && wide.has(s)
        ? 'real'
        : t.lane;
    const whole = {
      inner,
      points,
      widen: declared === undefined && lane === 'integer' ? s : undefined,
    };
    return { v: fitWhole(s, v, whole, lane), lane, role: 'local', whole };
  };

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
    if (!isEmptyList(x) || interval || !options.runtimeLengths)
      return undefined;
    const ir = inputType(t);
    if (ir?.shape.length !== 1 || ir.shape[0] !== 'run-time') return undefined;
    return ir.lane === 'integer' || ir.lane === 'real' ? ir.lane : undefined;
  };

  /** The lane of each `List()` in the value of a free name that
   *  `captured()` is lowering (`placeEmptyLists()`), and `null` for each
   *  node that holds one: the memo of `value()`, whose key does not have
   *  the place of a node, takes none of them. */
  const emptyLanes = new Map<Expression, Lane | null>();

  /** Adds to `out` each `List()` of `v`, the value of a free name of the
   *  type `t`, with the lane of its place, and each node that holds one
   *  with `null`; returns whether it added one. The places: `v` where `t`
   *  is a list of rank
   *  1 of no stated length, of integers, reals, booleans or strings
   *  (`let x: list<string> = []`); an operand of a `Tuple` at the type of
   *  its position in a tuple type `t`, and an operand of the constructor of
   *  a nominal tuple type at the type of its field (`Figure("circle", [])`).
   *  Walk through nonempty list literals to reach such constructors.
   *  A list of no stated element type (`let pts = []`, `list<unknown>`)
   *  takes the integer lane, as a conditional whose arms are all `List()`
   *  does: it has no element that an operator can read. In any other place,
   *  on a target with no run-time length and in the interval mode, `List()`
   *  declines. */
  const placeEmptyLists = (
    v: Expression,
    t: Type,
    out: Map<Expression, Lane | null>
  ): boolean => {
    if (interval || !options.runtimeLengths || !isFunction(v)) return false;
    // A `List()` whose place gives no lane (a list of points, a union type)
    // is `null`: it declines, where a `List()` that no place reached takes
    // the integer lane (`value()`, #638).
    if (isEmptyList(v)) {
      const open =
        typeof t === 'object' &&
        t.kind === 'list' &&
        (t.elements === 'unknown' || t.elements === 'never');
      const ir =
        typeof t === 'object' && t.kind === 'list' && t.dimensions === undefined
          ? inputType(t, cx.wide, true)
          : undefined;
      const lane = open ? 'integer' : ir?.shape.length === 1 ? ir.lane : null;
      out.set(
        v,
        lane === 'integer' ||
          lane === 'real' ||
          lane === 'boolean' ||
          lane === 'string'
          ? lane
          : null
      );
      return true;
    }
    const fields =
      recordConstructor(v)?.types ??
      (!isFunction(v, 'Tuple')
        ? undefined
        : typeof t === 'object' && t.kind === 'tuple'
          ? t.elements.map((x) => x.type)
          : tupleBody(t)?.map((x) => x.type));
    const held =
      fields?.length === v.nops
        ? v.ops.map((op, k) => placeEmptyLists(op, fields[k], out))
        : isLibraryLowering(v as never, 'List')
          ? v.ops.map((op) => placeEmptyLists(op, 'unknown', out))
          : [];
    if (held.includes(true)) out.set(v, null);
    return out.has(v);
  };

  /** The value of `f()`, while each `List()` of `v`, the value of a place
   *  of the type `t`, has the lane of its place (`placeEmptyLists()`); the
   *  lanes are restored after, since a node of the canonical form can be
   *  at more than one place. */
  const withPlacedEmptyLists = <T>(v: Expression, t: Type, f: () => T): T => {
    const placed = new Map<Expression, Lane | null>();
    placeEmptyLists(v, t, placed);
    const before = [...placed.keys()].map(
      (k) => [k, emptyLanes.get(k)] as const
    );
    for (const [k, lane] of placed) emptyLanes.set(k, lane);
    try {
      return f();
    } finally {
      for (const [k, lane] of before)
        if (lane === undefined) emptyLanes.delete(k);
        else emptyLanes.set(k, lane);
    }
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

  /** `DictionaryFrom(L)` of a list whose elements are known when the code
   *  is emitted (`knownElements`, CE-1925), each a pair `(k, v)` whose key
   *  is a string known then: the dictionary record of these keys
   *  (`dictionaryOf()` of `lower-records.ts`), in dictionary key order with
   *  the value of the last pair for each key. Otherwise, and on another
   *  target, it declines. */
  const dictionaryFrom = (e: Fn): V => {
    if (!isLibrary(e) || e.nops !== 1 || !options.javascript || bigint)
      decline(
        e,
        '`DictionaryFrom` other than of a list of pairs (JavaScript only)'
      );
    const l = e.ops[0];
    // A `List` literal, or a local that holds such a list: another operand
    // (the `Join` of a spread `{...f, k -> v}`) is not lowered.
    const listed =
      isFunction(l, 'List') ||
      (isSymbol(l) && lookup(l.symbol)?.binding.known === true);
    const pairs = !listed
      ? undefined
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

  /** The value `x` written to a list local written whole of the lane `lane`
   *  (`wholeLocal()`): a list of the rank, the lengths after the first and
   *  the tuple mark of the local, of a sub-lane; an empty list (`undefined`
   *  for `List()`) is the empty list of that type. Another value declines:
   *  the interpreter changes the type of the local or gives an error. */
  const fitWhole = (
    e: Fn,
    x: V | undefined,
    whole: NonNullable<Binding['whole']>,
    lane: Lane
  ): V => {
    const t = x === undefined ? { lane, shape: [0] } : type(x);
    if (x === undefined || (t.shape.length === 1 && t.shape[0] === 0))
      return emptyList(e, lane, (zero) =>
        whole.points ? tuple(e, Array<V>(whole.inner[0]).fill(zero)) : zero
      );
    const shaped =
      t.shape.length === 1 + whole.inner.length &&
      whole.inner.every((n, k) => t.shape[k + 1] === n) &&
      (tuples.get(x) === 1) === whole.points &&
      tuples.get(x) !== 0;
    if (shaped && isSubLane(t.lane, lane)) return x;
    const mismatch = () => {
      const actual = typeToString(t, tuples.get(x) ?? -1);
      const expected = typeToString(
        { lane, shape: [{ v: 0 }, ...whole.inner] },
        whole.points ? 1 : -1
      );
      return decline(
        e,
        `a value of type \`${actual}\` written to a list local of type \`${expected}\``,
        typeMismatch(expected, actual, OUTSIDE_PROFILE)
      );
    };
    if (shaped && whole.widen !== undefined && t.lane === 'real')
      try {
        mismatch();
      } catch (d) {
        throw new WidenList(d as Decline, whole.widen);
      }
    return mismatch();
  };

  /** `ParallelLoop(body, Element(x, coll), …)`: the `Loop` of the same
   *  operands, whose passes run in order, as the interpreter runs them. It
   *  declines a body that assigns a name declared outside it other than
   *  with `AddTo`, a `Break` or a `Continue` of the loop, and (`program()`)
   *  a program with a draw or a random frame: the interpreter runs each
   *  pass in a frame of its own, which compiled code does not have. */
  let parallel: Fn | undefined;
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
    return loop(e, want, options.javascript);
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
    passed,
    scalar,
    wholeRows,
    asMatrix,
    rowsOfMatrix,
    withMaterializedMatrices,
    rowsParams,
    root,
    heldParams: new Set<V>(),
    handlerLists: new WeakSet(),
    appliedParams: new WeakMap(),
    realParams,
    staticType,
    revokeReal,
    typeTests,
    sumTests,
    sumProven,
    listed: new Map(),
    trackListed,
    known: (v) => {
      // A subject that is not a constant, which a kept constant could make
      // known (a constant subject is decided in every lowering).
      if (!strings.keep && knowable.has(v)) strings.seen = true;
      return knownString(v);
    },
    mayHoldKnown: (v) => knowable.add(v),
    keepsStrings: strings.keep,
    engineArgument: (op) => engineArgument(op),
    recordStores: () => recordStores(),
    keepKnown,
    holdKnown: (v, value, place) => knownStrings.set(v, { value, place }),
    readKnown,
    rowLengths,
    rowsElementLane: (t) =>
      rowsElementLane(t, options.mode === 'complex' ? 'complex' : 'real'),
    rowsElements,
    rowWidths,
    rowCounts,
    rowsLaneOf,
    apply,
    type,
    constant,
    nonnegative: (v) => nonnegative(v),
    positive: (v) => positive(v),
    matrixValues,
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
    wide: options.mode === 'complex' ? 'complex' : 'real',
    interval,
    fold: options.fold !== false,
    budget: options.iterationBudget,
    runtimeLengths: options.runtimeLengths ?? true,
    bigint,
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
    bodies,
  };
  const lists = listLowering(cx);
  const matrices = matrixLowering(cx, lists);
  const colors = colorLowering(cx);
  // The target holds records (JavaScript, not the interval or the
  // `bigint` mode).
  const javascript = options.javascript === true && !bigint && !interval;
  // On GLSL, the records of a nominal tuple type of two to four numbers
  // (vectors), in the default mode as for the arrays below.
  const records = recordLowering(
    cx,
    javascript,
    options.glsl === true && cx.wide !== 'complex'
  );
  const fns = functionLowering(cx, lists, records, javascript, assumption);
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
    javascript && cx.wide !== 'complex',
    () => (callbackSites ??= callbackScan(root, userBinding, namedUser)),
    colors,
    options.glsl === true && cx.wide !== 'complex'
  );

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
    fns.checkAssumed(root, p.functions);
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
    if (!javascript) return undefined;
    const given = (n: string) =>
      lookup(n) !== undefined || (options.vars?.includes(n) ?? false);
    if (isSymbol(op)) {
      const known = lookup(op.symbol);
      if (known !== undefined)
        return type(known.binding.v).engine !== undefined
          ? known.binding.v
          : undefined;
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
        else if (
          ['Declare', 'Element', 'Limits'].includes(x.operator) &&
          isSymbol(x.ops[0])
        )
          names.add(x.ops[0].symbol);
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
    let k = engineValues.findIndex(
      (x) =>
        x === op ||
        (isSymbol(x) &&
          isSymbol(op) &&
          x.symbol === op.symbol &&
          x.valueDefinition === op.valueDefinition &&
          x.operatorDefinition === op.operatorDefinition)
    );
    if (k < 0) k = engineValues.push(op) - 1;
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
    if (!javascript) return 'not a real, an integer, a boolean or a string';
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
    if (!options.javascript || interval || bigint) why('on this target');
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
      if (whole && javascript && !cx.trackListed)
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
        if (!options.javascript || interval || bigint)
          why('a variable of the engine, on this target');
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
        const array = arrays.cellsOf(f, h.value.type.type)!;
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
          options.javascript &&
          !bigint &&
          !interval &&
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
          options.javascript &&
          cx.wide !== 'complex' &&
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
        if (want) return result(wholeRows(body, true));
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
        want ? wholeRows(body, true) : value(body, false)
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
    const v = wholeRows(root, true);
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
