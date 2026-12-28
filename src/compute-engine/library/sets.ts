import { BoxedType } from '../../common/type/boxed-type.js';
// Set operations:
// https://query.wikidata.org/#PREFIX%20wd%3A%20%3Chttp%3A%2F%2Fwww.wikidata.org%2Fentity%2F%3E%0APREFIX%20wdt%3A%20%3Chttp%3A%2F%2Fwww.wikidata.org%2Fprop%2Fdirect%2F%3E%0A%0ASELECT%20DISTINCT%20%3Fitem%0AWHERE%20%7B%0A%20%20%20%20%3Fitem%20wdt%3AP31%2a%20wd%3AQ1964995%0A%7D%0A

import { kleeneAnd, kleeneNot, kleeneOr } from '../../common/kleene.js';
import { parseType } from '../../common/type/parse.js';
import { reduceType, typesOverlap } from '../../common/type/reduce.js';
import { collectionOfOneWalk } from '../boxed-expression/listed-element.js';
import {
  incompleteWalkCount,
  takeBackIncompleteWalks,
} from '../boxed-expression/incomplete-walks.js';
import {
  cannotHoldAList,
  isEmptyType,
  widenAll,
} from '../../common/type/subtype.js';
import {
  collectionElementType,
  isBooleanOrBroadcastableBooleanType,
  resolveTypeAlias,
  typeCouldHoldMissing,
} from '../../common/type/utils.js';
import {
  COLLECTION_SHAPE_TYPE,
  EXTENDED_REAL_TYPE,
} from '../../common/type/primitive.js';
import type { Type } from '../../common/type/types.js';
import { flatten } from '../boxed-expression/flatten.js';
import { exactArithmeticRange } from './range-closed-form.js';
import {
  isCharacter,
  isExpression,
  isFunction,
  isNumber,
  isString,
  isSymbol,
  isUnorderedSet,
  sym,
} from '../boxed-expression/type-guards.js';
import { setElementOrder, sortSetElements } from '../boxed-expression/order.js';
import { checkArity, validateArguments } from '../boxed-expression/validate.js';
import { asBigint } from '../boxed-expression/numerics.js';
import {
  RESIDUE_CLASS_ARITHMETIC,
  residueClassOf,
  residueExpression,
  residueOf,
} from '../boxed-expression/residue-class.js';
import {
  contextAssumptions,
  factsAreAboutSubject,
  factsAreAboutSymbolsOf,
  getFactIndex,
  hasAssumptions,
  isFactTrue,
  membershipType,
  subjectKey,
  subjectOf,
  typeWithFacts,
} from '../boxed-expression/constraint-subject.js';
import { declaredOperator, domainToType } from '../boxed-expression/utils.js';
import { isLibraryOperator } from '../library-shadowing.js';
// The shared type-handler helpers take one `OperandDescriptor` per operand,
// never the operand expression.
import {
  adjoinType,
  matrixSpaceType,
  vectorSpaceType,
  operandLiteralValue as descriptorLiteralValue,
  quotientRingType,
} from './type-handlers.js';
import {
  declareTypeSaturatedSet,
  enumerableFromAllSources,
  holdsConditionalValue,
  shapeIncludedIn,
  typeSaturatedShape,
  typeSaturatedSubsetOf,
  isListValued,
  isTextAtom,
  isValuelessCollectionTyped,
  MAX_SIZE_EAGER_COLLECTION,
  searchMayStillMatch,
  isWalkableFiniteCollection,
  membershipSource,
  pushDistinct,
} from '../collection-utils.js';
import { isPrime as isPrimeNumber } from '../numerics/primes.js';
import { enclosureContains, isEnclosure } from './enclosure-arithmetic.js';
import { exactOperandUnderN } from '../boxed-expression/exact-operand.js';
import { isPrime as isPrimeExpression } from '../boxed-expression/predicates.js';
import type { TypeSaturatedSet } from '../collection-utils.js';
import type {
  Expression,
  FunctionInterface,
  OperandDescriptor,
  Sign,
  SymbolDefinitions,
  TypeHandlerContext,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import {
  cantorEnumerateComplexNumbers,
  cantorEnumerateIntegers,
  cantorEnumeratePositiveRationals,
  cantorEnumerateRationals,
} from '../numerics/numeric.js';
import { smallCount } from '../boxed-expression/collection-count.js';
import { isMergeable } from '../boxed-expression/effects-of.js';
import { isSameValue } from '../boxed-expression/same-value.js';
import { firstFailedElementError } from '../boxed-expression/error-value.js';
import {
  orderIndependentSource,
  peekMembershipPreserving,
} from './order-wrappers.js';
import { searchExactly } from './exact-search.js';

function typeIntersection(a: Type, b: Type): Type {
  return reduceType({ kind: 'intersection', types: [a, b] });
}

// The element types of the `Extended*` number sets.
//
// Every bare numeric name is FINITE, so a set that contains the infinities has
// to name them. This is the one place in the engine where an infinity is a
// MEMBER rather than a marker of unbounded extent: "extended" is exactly the
// claim that the two points at infinity have been added to the line. (A span
// constructor such as `Interval(0, +oo)` reads its infinite endpoint as extent
// and excludes it.)
//
// The two SIGNED infinities only: the extended real line is the two-point
// compactification, so the unsigned `~oo` of the Riemann sphere is not a
// member of any of these three. The extended COMPLEX plane is the one that
// takes it, and it takes every infinite magnitude with it.
//
// The infinities are spelled as the two value types `+oo | -oo` — the
// signed pair {+∞, −∞}, which is also what the retired one-word name
// `non_finite_number` normalizes to on input. An operand typed with the
// pair (`Ln(0)`, a symbol declared with the retired spelling) IS a subtype
// of `real | +oo | -oo`, so its membership decides. The pair excludes both
// `~oo` and NaN, so the two-point claim above is unaffected.
const EXTENDED_RATIONAL_TYPE = parseType('rational | +oo | -oo');
const EXTENDED_INTEGER_TYPE = parseType('integer | +oo | -oo');
const EXTENDED_COMPLEX_TYPE = parseType('complex | infinity');

/**
 * Build the `subsetOf` handler of a number set that contains EVERY value of
 * `elementType` whose sign satisfies `sign` — `Integers` is every value of
 * type `integer` with no sign constraint, `PositiveNumbers` every
 * `real` whose sign is `positive`, and so on.
 *
 * Two such sets are compared by their descriptions alone, with no
 * enumeration. Recording the description with `declareTypeSaturatedSet()` also
 * lets any OTHER collection — a `Range`, a `Set` literal, an `Interval` —
 * decide its own inclusion in this set from its element type and sign, again
 * without enumerating: see `collectionSubset()` in `collection-utils.ts`.
 *
 * `elementType` and `sign` must agree with the set's own `elttype`/`eltsgn`
 * handlers, which report the same two facts to the rest of the engine.
 */
function numberSetSubsetOf(
  name: string,
  elementType: Type,
  sign?: Sign
): (
  collection: Expression,
  other: Expression,
  strict: boolean
) => boolean | undefined {
  return typeSaturatedSubsetOf(
    declareTypeSaturatedSet(name, { elementType, sign })
  );
}

/**
 * Three-valued type membership test used by the `contains` handlers of the
 * mathematical number sets.
 *
 * - `true`: `x` is definitely of type `t` (its type is a subtype of `t`).
 * - `false`: `x` is definitely *not* of type `t` — either its type is disjoint
 *   from `t`, or it is a concrete number literal whose exact value (reflected
 *   in its narrow type) does not match.
 * - `undefined`: membership is indeterminate — e.g. `x` is a symbol of unknown
 *   or broader type that could, but need not, be of type `t`.
 *
 * Returning `undefined` (rather than a spurious `false`) is what allows
 * `Element(x, Integers)` and similar to stay unevaluated for symbols of
 * indeterminate type, instead of collapsing to `False`.
 *
 * The `false` refutation relies on the type lattice computing a correct
 * *meet* for intersections: overlapping numeric primitives intersect to
 * their greatest lower bound (e.g. `integer ∩ real` =
 * `integer`), so an EMPTY meet genuinely means "disjoint types"
 * (`isEmptyType`, `common/type/subtype.ts`) — the empty type is `never`, not
 * `nothing`, which is the unit type inhabited by the symbol `Nothing`
 * (REVIEW.md G15; see `meetPrimitiveTypes` in `common/type/subtype.ts`).
 * This is what makes the precise per-set types used by the `contains`
 * handlers below (e.g. `complex`, `imaginary`) sound: a symbol
 * declared `real` is *not* refuted as an integer.
 */
export function typeMembership(x: Expression, t: Type): boolean | undefined {
  const vt = typeWithFacts(x);
  if (vt.matches(t)) return true;
  if (isEmptyType(typeIntersection(vt.type, t))) return false;
  // The static type overlaps `t` but does not entail it. A concrete number
  // literal has an exact value, so a non-match is definitive; a symbol of
  // indeterminate type is unknown.
  if (isNumber(x)) return false;
  return undefined;
}

/**
 * Three-valued membership for a set defined by a base type together with a
 * sign predicate (e.g. the negative reals). `sign` is the relevant three-valued
 * sign property of `x` (e.g. `x.isNegative`).
 */
function signedMembership(
  x: Expression,
  baseType: Type,
  sign: boolean | undefined
): boolean | undefined {
  const inBase = typeMembership(x, baseType);
  if (inBase === false) return false; // wrong type → definitely not a member
  if (sign === false) return false; // wrong sign → definitely not a member
  if (sign === true) return inBase; // right sign; membership tracks the type
  return undefined; // sign indeterminate
}

// The `contains` handlers of compound sets (e.g. `Union`) combine their
// sub-queries with the three-valued connectives of `common/kleene.ts`, so that
// an indeterminate member test does not collapse to a definitive `false`
// (docs/fungrim/FUNGRIM-PLAN-3-ASSUMPTIONS.md §5.2 invariant).

// Note: the interval reading of ambiguous bracket pairs (`x \in [1, 5]`,
// `(-\infty, 0) \cup (0, \infty)`) happens at the LaTeX boundary
// (`parsedIntervalOperand` in `latex-syntax/dictionary/definitions-sets.ts`).
// A directly-constructed MathJSON `["List", a, b]` or `["Tuple", a, b]` is a
// two-element collection, never an interval, so set operations here apply
// plain collection semantics to it.

/** A literal-only membership claim: a number or string literal tested
 * against a `List`/`Set` literal whose elements are all number or string
 * literals decides `Element` at the type level (boolean value types,
 * `docs/plans/2026-08-29-boolean-value-types.md` §3.1). A member that is
 * the SAME value (`isSame`) proves `true` for both kinds. A `false` proof
 * must match the evaluated `Element`: a `List` holds by `isSame` only, but
 * a `Set` also admits a number that is equal to a member
 * (`literalSetContains`, `library/collections.ts`), so a number tested
 * against a `Set` with a number member that has the same double keeps
 * `boolean`. Any other operand shape (a symbol, a range, a type-style
 * membership, a filtered three-operand form) keeps the declared `boolean`. */
function elementLiteralType(
  ops: ReadonlyArray<OperandDescriptor>,
  _context: TypeHandlerContext
): Type {
  if (ops.length !== 2) return 'boolean';
  const [value, collection] = ops;

  const valueLiteral = literalStructure(value);
  if (valueLiteral === undefined) return 'boolean';

  // The two literal collection shapes: a `List` carries its own structure
  // kind, a `Set` is an ordinary application.
  const source = collection.structureOf?.();
  const isSet = source?.kind === 'application' && source.head === 'Set';
  const members =
    source?.kind === 'list-literal'
      ? source.elements
      : isSet
        ? source.children
        : undefined;
  if (members === undefined) return 'boolean';

  const memberLiterals = members.map((x) => literalStructure(x));
  if (memberLiterals.some((x) => x === undefined)) return 'boolean';

  // A member the descriptor proves is the SAME value settles `true`. A
  // `false` needs the opposite proof for EVERY member, so a single
  // undecided comparison keeps the declared `boolean`.
  let allDiffer = true;
  for (let i = 0; i < members.length; i++) {
    const same = sameLiteralValue(
      value,
      valueLiteral,
      members[i],
      memberLiterals[i]!
    );
    if (same === true) return { kind: 'value', value: true };
    if (same === undefined) allDiffer = false;
  }
  if (!allDiffer) return 'boolean';

  if (isSet && valueLiteral.kind === 'number') {
    // A `Set` also admits a number that is equal to a member and is not
    // the same literal (`0.5` and `1/2`), so a `false` claim has to run
    // that test as well (`literalSetContains`, `library/collections.ts`).
    // Running it needs a machine value on both sides: a literal whose exact
    // value no double holds (an exact rational such as `1/3`, a radical)
    // carries none, and the match cannot be ruled out for it — so the claim
    // is dropped rather than made without the test. Two values with one
    // double can be equal, so they keep `boolean` too.
    const v = approxLiteralValue(value, valueLiteral);
    if (v === undefined) return 'boolean';
    for (let i = 0; i < members.length; i++) {
      const ms = memberLiterals[i]!;
      if (ms.kind !== 'number') continue;
      const e = approxLiteralValue(members[i], ms);
      if (e === undefined) return 'boolean';
      if (e === v) return 'boolean';
    }
  }
  return { kind: 'value', value: false };
}

/** The structural view of an operand that is a number or string LITERAL
 * (the population `isNumber(x) || isString(x)` selects on an expression),
 * or `undefined` for anything else. */
function literalStructure(
  d: OperandDescriptor
):
  | { kind: 'number'; rational?: readonly [bigint, bigint] }
  | { kind: 'string'; text: string }
  | undefined {
  const s = d.structureOf?.();
  if (s?.kind === 'number') return s;
  if (s?.kind === 'string') return s;
  return undefined;
}

/**
 * Are these two literals the same value? Three-valued: `undefined` when the
 * descriptor channels cannot decide.
 *
 * Two strings compare by their text. Two numbers compare by their exact
 * REDUCED terms when both are rationals, and by their machine value
 * otherwise — a value type carries a double only when that double IS the
 * literal's exact value, so the comparison is exact either way. Two literals
 * that answer through DIFFERENT channels (an exact `1/3` against the float
 * `0.5`), and a literal that answers through neither (a radical, whose type
 * carries only an outward-rounded range), are undecided; the expression
 * shape decided them by comparing the operands directly.
 */
function sameLiteralValue(
  a: OperandDescriptor,
  as: NonNullable<ReturnType<typeof literalStructure>>,
  b: OperandDescriptor,
  bs: NonNullable<ReturnType<typeof literalStructure>>
): boolean | undefined {
  if (as.kind === 'string' || bs.kind === 'string') {
    if (as.kind !== 'string' || bs.kind !== 'string') return false;
    return as.text === bs.text;
  }
  if (as.rational !== undefined && bs.rational !== undefined)
    return (
      as.rational[0] === bs.rational[0] && as.rational[1] === bs.rational[1]
    );
  const av = descriptorLiteralValue(a);
  const bv = descriptorLiteralValue(b);
  // `NaN` is the same literal as `NaN`: membership is structural (`isSame`),
  // so `Element(NaN, [1, NaN])` is `True` (user decision 2026-09-26,
  // `SEARCHED_VALUE_POLICY` in `library/collections.ts`). The value type of
  // `NaN` carries the double `NaN`, and `===` reads the pair as different,
  // which proved `false` for a member that is present.
  if (av !== undefined && bv !== undefined)
    return av === bv || (av !== av && bv !== bv);
  // The two literals answer through different channels (an exact `1/3`
  // against the float `0.5`), so equality cannot be settled — but
  // DISEQUALITY still can. Equal values have equal nearest doubles, so two
  // different nearest doubles prove two different values; the converse does
  // not hold, which is why an agreeing pair stays undecided.
  const aa = approxLiteralValue(a, as);
  const ba = approxLiteralValue(b, bs);
  if (aa !== undefined && ba !== undefined && aa !== ba) return false;
  return undefined;
}

/** The largest integer magnitude a double represents exactly. Beyond it a
 * `BigInt` term loses information on the way to a `Number`, so the quotient
 * below is no longer the correctly-rounded one and the reasoning that rests
 * on it does not hold. */
const MAX_EXACT_TERM = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * The double NEAREST the literal's exact value, or `undefined` when the
 * descriptor cannot produce one (a radical, a literal whose type carries
 * only an outward-rounded range and that is not a rational).
 *
 * A value-carrying type answers directly. An exact rational answers from its
 * reduced terms: IEEE division of two exactly representable integers is
 * correctly rounded, so the quotient IS the nearest double to `n/q` while
 * both terms stay inside the exact-integer range. The result is a function
 * of the literal's VALUE alone — equal values have equal reduced terms —
 * which is what lets a caller read a disagreement as a disproof.
 */
function approxLiteralValue(
  d: OperandDescriptor,
  s: NonNullable<ReturnType<typeof literalStructure>>
): number | undefined {
  const exact = descriptorLiteralValue(d);
  if (exact !== undefined) return exact;
  if (s.kind !== 'number' || s.rational === undefined) return undefined;
  const [n, q] = s.rational;
  const magnitude = n < 0n ? -n : n;
  if (magnitude > MAX_EXACT_TERM || q > MAX_EXACT_TERM) return undefined;
  return Number(n) / Number(q);
}

/**
 * The value of a dimension of `MatrixSpace` or `VectorSpace` that is a
 * positive integer, as a safe integer, otherwise `undefined` (a symbol). An
 * inexact integer (`2.0`) counts here, while the type handlers
 * (`matrixSpaceType`, `vectorSpaceType`) read only an exact one and leave
 * the axis open: the type is an upper bound.
 */
function spaceDimension(d: Expression): number | undefined {
  if (!isNumber(d) || !d.isInteger) return undefined;
  const value = d.re;
  return Number.isSafeInteger(value) && value >= 1 ? value : undefined;
}

/**
 * Whether `x` is an element of `MatrixSpace(F, m, n)`, three-valued.
 *
 * A list of lists (also inside `Matrix`) is decided by its shape and by the
 * membership of each entry in `F`: a row that is not a list, a row of
 * another length, a number of rows other than `m`, or an entry that is not
 * in `F` gives `False`. Any other operand is decided by its type: `True`
 * when the type is a matrix of that shape whose cells are in `F`, `False`
 * when no value of the type is such a matrix (a `real`, a matrix of another
 * shape), and `undefined` otherwise. A symbolic dimension decides only
 * `False`.
 */
function matrixSpaceContains(
  space: Expression,
  x: Expression
): boolean | undefined {
  if (!isFunction(space, 'MatrixSpace') || space.nops !== 3) return undefined;
  const [field, m, n] = space.ops;
  const rows = spaceDimension(m);
  const cols = spaceDimension(n);
  const ce = space.engine;

  const data = isLibraryCall(x, 'Matrix') ? x.op1 : x;
  if (isLibraryCall(data, 'List')) {
    if (data.nops === 0) return false;
    let result: boolean | undefined = true;
    if (rows !== undefined && data.nops !== rows) return false;
    let width: number | undefined;
    for (const row of data.ops) {
      if (!isLibraryCall(row, 'List')) {
        if (cannotHoldAList(row.type.type)) return false;
        result = undefined;
        continue;
      }
      if (width === undefined) width = row.nops;
      if (row.nops !== width || row.nops === 0) return false;
      if (cols !== undefined && row.nops !== cols) return false;
      for (const cell of row.ops) {
        const inField = membershipKleene(ce, cell, field, 1);
        if (inField === false) return false;
        if (inField === undefined) result = undefined;
      }
    }
    if (rows === undefined || cols === undefined) return undefined;
    return result;
  }

  const matrix: Type = {
    kind: 'list',
    elements: spaceEntryType(field),
    dimensions: [rows ?? -1, cols ?? -1],
  };
  const r = typeMembership(x, matrix);
  if (r === false) return false;
  if (rows === undefined || cols === undefined) return undefined;
  // The type of `x` proves membership only when every value of the element
  // type of `F` is in `F`: not for `PositiveNumbers` (`set<real>`) or
  // `Primes` (`set<integer>`).
  if (!EXACT_TYPE_SETS.has(sym(field) ?? '')) return undefined;
  return r;
}

/** Whether `x` is a call of the library operator `name` (`List`,
 * `Tuple`, `Matrix`): a user binding of the same name is not a literal. */
function isLibraryCall(
  x: Expression,
  name: string
): x is Expression & FunctionInterface {
  return isFunction(x, name) && isLibraryOperator(x, name);
}

/** The type of the entries of a `MatrixSpace` or `VectorSpace` over the
 * number set `field`: its element type, `number` when it is not known. */
function spaceEntryType(field: Expression): Type {
  return field.type.matches('set<any>')
    ? (collectionElementType(field.type.type) ?? 'number')
    : 'number';
}

/**
 * Whether `x` is an element of `VectorSpace(F, n)`, three-valued.
 *
 * A literal `List` or `Tuple` is decided by its length and by the
 * membership of each entry in `F`: a point `(1, 2)` is an element of
 * `VectorSpace(RealNumbers, 2)`, as a list `[1, 2]` is. Another length, or
 * an entry that is not in `F` (a list, in a matrix) gives `False`. A
 * matrix with one column or one row of `n` entries (a column vector) is not
 * decided. Any other operand is decided by its type: `True` when the type is
 * a vector or a tuple of `n` entries whose type is the element type of `F`,
 * `False` when no value of the type is a list or a tuple of `n` such
 * entries, and `undefined` otherwise. A symbolic dimension decides only
 * `False`. No type is built with `n` slots: `n` can be large.
 */
function vectorSpaceContains(
  space: Expression,
  x: Expression
): boolean | undefined {
  if (!isFunction(space, 'VectorSpace') || space.nops !== 2) return undefined;
  const [field, n] = space.ops;
  const length = spaceDimension(n);
  const ce = space.engine;
  // A dimension of a matrix that can be `n`
  const fits = (d: number) => d === -1 || length === undefined || d === length;

  const data = isLibraryCall(x, 'Matrix') ? x.op1 : x;
  if (
    isLibraryCall(data, 'List') &&
    data.nops > 0 &&
    data.ops.every((row) => isLibraryCall(row, 'List'))
  ) {
    const rows = data.ops as ReadonlyArray<Expression & { nops: number }>;
    const width = rows[0].nops;
    if (rows.some((row) => row.nops !== width)) return false;
    if (
      (width === 1 && fits(rows.length)) ||
      (rows.length === 1 && fits(width))
    )
      return undefined;
    return false;
  }

  if (isLibraryCall(x, 'List') || isLibraryCall(x, 'Tuple')) {
    if (x.nops === 0) return false;
    if (length !== undefined && x.nops !== length) return false;
    let result: boolean | undefined = true;
    for (const entry of x.ops) {
      const inField = membershipKleene(ce, entry, field, 1);
      if (inField === false) return false;
      if (inField === undefined) result = undefined;
    }
    return length === undefined ? undefined : result;
  }

  const entries = spaceEntryType(field);
  // A transparent alias is read as its definition; a nominal type stays
  // opaque.
  const t = resolveTypeAlias(x.type.type);
  // A declared matrix with one column or one row of `n` entries, or a list
  // of lists of any shape, is not decided.
  if (typeof t === 'object' && t.kind === 'list') {
    const dims = t.dimensions;
    if (dims?.length === 2) {
      const [r, c] = dims;
      if (
        ((r === 1 || r === -1) && fits(c)) ||
        ((c === 1 || c === -1) && fits(r))
      )
        return undefined;
    } else if (
      dims === undefined &&
      typeof t.elements === 'object' &&
      t.elements.kind === 'list'
    )
      return undefined;
  }
  const vector: Type = {
    kind: 'list',
    elements: entries,
    dimensions: [length ?? -1],
  };
  const asVector = typeMembership(x, vector);
  // A tuple of `n` entries: the tuple type of `x` is compared by its own
  // arity, so no type of `n` slots is built.
  let asTuple: boolean | undefined;
  if (typeof t === 'object' && t.kind === 'tuple') {
    if (length !== undefined && t.elements.length !== length) asTuple = false;
    else {
      const r = typeMembership(x, {
        kind: 'tuple',
        elements: t.elements.map(() => ({ type: entries })),
      });
      asTuple = r === false ? false : length === undefined ? undefined : r;
    }
  } else asTuple = typeMembership(x, 'tuple') === false ? false : undefined;
  if (asVector === false && asTuple === false) {
    // `False` only when the type settles the shape: a tuple, a list with
    // dimensions, or a type that is no indexed collection (a scalar) or is a
    // string. A collection of no fixed length (a `range`, an `array`, a
    // `list<real>`) can hold a value of `n` entries: `Range(1, 3)` is
    // `[1, 2, 3]`.
    const settled =
      typeof t === 'object'
        ? t.kind === 'tuple' ||
          (t.kind === 'list' && t.dimensions !== undefined) ||
          (t.kind !== 'array' &&
            typeMembership(x, 'indexed_collection') === false)
        : typeMembership(x, 'string') === true ||
          typeMembership(x, 'indexed_collection') === false;
    return settled ? false : undefined;
  }
  if (length === undefined) return undefined;
  // As for `MatrixSpace`: the type proves membership only over a set that
  // holds every value of its element type.
  if (!EXACT_TYPE_SETS.has(sym(field) ?? '')) return undefined;
  if (asVector === true || asTuple === true) return true;
  return undefined;
}

/** The number sets whose members are exactly the values of their element
 * type (`RealNumbers` is `set<real>` and contains every `real`). */
const EXACT_TYPE_SETS = new Set([
  'RealNumbers',
  'ComplexNumbers',
  'Integers',
  'RationalNumbers',
  'ExtendedRealNumbers',
  'ExtendedComplexNumbers',
  'ImaginaryNumbers',
]);

/**
 * `n` of `QuotientRing(Integers, n)` for a positive integer literal `n`,
 * else `undefined`. An exact `n` can have any size. An inexact `n` (`5.0`)
 * must be a safe integer: a larger float does not hold one integer exactly.
 *
 * The modulus is a `bigint` because it is also the count of the ring, and a
 * count larger than `Number.MAX_SAFE_INTEGER` is reported exactly as a
 * `bigint` (`expr.count` converts a smaller one to a `number`).
 */
function integerQuotientModulus(expr: Expression): bigint | undefined {
  if (!isFunction(expr, 'QuotientRing')) return undefined;
  if (sym(expr.op1) !== 'Integers') return undefined;
  const n = expr.op2;
  if (!isNumber(n) || !n.isInteger) return undefined;
  if (!n.isExact && !Number.isSafeInteger(n.re)) return undefined;
  const value = asBigint(n);
  return value !== null && value >= 1n ? value : undefined;
}

/**
 * True when ℤ/nℤ has more elements than a walk can visit: its count `n` is
 * not a safe integer.
 */
function isUnwalkableModulus(n: bigint): boolean {
  return n > BigInt(Number.MAX_SAFE_INTEGER);
}

/**
 * True when the value of `x` is known and is not a residue class: a number
 * literal, a string or a character, `True` or `False`, a constant with a
 * number value (`Pi`), or a collection. A symbol with no value or an
 * unevaluated call can have a class as its value, and is `false` here.
 */
function cannotBeResidueClass(x: Expression): boolean {
  if (isNumber(x) || isString(x) || isCharacter(x)) return true;
  if (isSymbol(x))
    return (
      x.symbol === 'True' ||
      x.symbol === 'False' ||
      (x.isConstant && x.type.matches('number'))
    );
  return x.isCollection === true;
}

/**
 * The result type of a set operation (`Union`, `Intersection`, `SetMinus`,
 * `Complement`, `SymmetricDifference`).
 *
 * A set operation does not compute from an element: it keeps each element
 * as it is, absent ones included (`Union({1, Missing}, {2})` is
 * `{1, 2, Missing}`). So the result is the set of the element types of the
 * operands whose elements can be in the result: `Union` of a `set<integer>`
 * and a `set<real>` is a `set<real>`. `sources` names these operands: every
 * operand (`Union`, `SymmetricDifference`), or only the first one (the
 * result of `Intersection`, `SetMinus` and `Complement` is a part of the
 * first operand).
 *
 * When the type of one of them does not say what its elements are (a label
 * operand, an operand typed `unknown`), the declared result, the bare `set`,
 * applies (`undefined`). The bare `set` also admits absent elements (it
 * matches `set<any>`), but its element type is open. So when the elements of
 * an operand can be absent (a `missing` arm, or `any`, which admits the
 * absence markers: `typeCouldHoldMissing`), the result is `set<any>`
 * instead, a type that states the absent element.
 *
 * The operands come with the `missing` arm of their elements: these
 * operators are in `ABSENT_CELLS_PASS_THROUGH` (`broadcast-lift-type.ts`).
 */
function setOperationResultType(
  ops: ReadonlyArray<OperandDescriptor>,
  sources: 'all' | 'first',
  context: TypeHandlerContext
): BoxedType | undefined {
  const from = sources === 'first' ? ops.slice(0, 1) : ops;
  if (from.length === 0) return undefined;
  const elements: Type[] = [];
  for (const op of from) {
    const elt = collectionElementType(op.type);
    if (elt === undefined || elt === 'unknown')
      return from.some((op) => typeCouldHoldMissing(op.type))
        ? BoxedType.forResult('set<any>', context.engine._typeResolver)
        : undefined;
    elements.push(elt);
  }
  // `widenAll` keeps the arms of a union apart: `integer | missing` widened
  // with `real` is `integer | missing | real`. `reduceType` merges the
  // numeric arms, `missing | real`.
  return BoxedType.forResult(
    { kind: 'set', elements: reduceType(widenAll(elements)) },
    context.engine._typeResolver
  );
}

export const SETS_LIBRARY: SymbolDefinitions = {
  //
  // Constants
  //
  EmptySet: {
    examples: ['IsEmpty(EmptySet)'],
    type: 'set',
    isConstant: true,
    wikidata: 'Q226183',
    description: 'The empty set, a set containing no elements.',
    eq: (b: Expression) => b.type.matches('set<any>') && b.isEmptyCollection,
    collection: {
      iterator: () => ({
        next: () => ({ value: undefined, done: true }),
      }),
      count: () => 0,
      isEmpty: () => true,
      isFinite: () => true,
      contains: () => false,
      // The empty set is a subset of every collection; it is a STRICT subset
      // of every collection that has an element to spare. (Per the handler
      // contract the receiver is the candidate subset — see
      // `types-definitions.ts`.)
      subsetOf: (_, other, strict) => {
        if (!strict) return true;
        if (other.isEmptyCollection === undefined) return undefined;
        return !other.isEmptyCollection;
      },
      eltsgn: () => undefined,
      elttype: () => 'never',
    },
  },

  Numbers: {
    examples: ['2 + 3i in Numbers'],
    type: 'set<number>',
    isConstant: true,
    description: 'The set of all numbers.',
    collection: {
      iterator: complexIterator,
      count: () => Infinity,
      isEmpty: () => false,
      isFinite: () => false,

      contains: (_, x) => typeMembership(x, 'number'),
      subsetOf: numberSetSubsetOf('Numbers', 'number'),
      // Elements include the reals, so no sign claim ('unsigned' would
      // assert a definite imaginary part or NaN).
      eltsgn: () => undefined,
      elttype: () => 'number',
    },
  },

  ComplexNumbers: {
    examples: ['2 + 3i in ComplexNumbers'],
    type: 'set<complex>',
    isConstant: true,
    description: 'The set of all finite complex numbers.',
    collection: {
      iterator: complexIterator,
      count: () => Infinity,
      isEmpty: () => false,
      isFinite: () => false,
      contains: (_, x) => typeMembership(x, 'complex'),
      subsetOf: numberSetSubsetOf('ComplexNumbers', 'complex'),
      // real ⊂ complex: elements include the reals, so no sign claim.
      eltsgn: () => undefined,
      elttype: () => 'complex',
    },
  },

  ExtendedComplexNumbers: {
    examples: ['ComplexInfinity in ExtendedComplexNumbers'],
    type: 'set<complex | infinity>',
    isConstant: true,
    description: 'The set of all complex numbers, including infinities.',
    collection: {
      iterator: complexIterator,
      count: () => Infinity,
      isEmpty: () => false,
      isFinite: () => false,
      contains: (_, x) => typeMembership(x, EXTENDED_COMPLEX_TYPE),
      subsetOf: numberSetSubsetOf(
        'ExtendedComplexNumbers',
        EXTENDED_COMPLEX_TYPE
      ),
      // real ⊂ complex: elements include the reals, so no sign claim.
      eltsgn: () => undefined,
      elttype: () => EXTENDED_COMPLEX_TYPE,
    },
  },

  ImaginaryNumbers: {
    examples: ['3i in ImaginaryNumbers'],
    type: 'set<imaginary>',
    isConstant: true,
    description: 'The set of all imaginary numbers.',
    collection: {
      iterator: imaginaryIterator,
      count: () => Infinity,
      isEmpty: () => false,
      isFinite: () => false,
      contains: (_, x) => typeMembership(x, 'imaginary'),
      subsetOf: numberSetSubsetOf('ImaginaryNumbers', 'imaginary', 'unsigned'),
      eltsgn: () => 'unsigned',
      elttype: () => 'imaginary',
    },
  },

  RealNumbers: {
    examples: ['i in RealNumbers'],
    type: 'set<real>',
    isConstant: true,
    description: 'The set of all finite real numbers.',
    collection: {
      iterator: (self) => rationalIterator(self),
      contains: (_, x) => typeMembership(x, 'real'),
      count: () => Infinity,
      isEmpty: () => false,
      isFinite: () => false,
      subsetOf: numberSetSubsetOf('RealNumbers', 'real'),
      eltsgn: () => undefined,
      elttype: () => 'real',
    },
  },

  ExtendedRealNumbers: {
    examples: ['-Infinity in ExtendedRealNumbers'],
    type: 'set<real | +oo | -oo>',
    isConstant: true,
    description: 'The set of all real numbers, including infinities.',
    collection: {
      iterator: (self) => rationalIterator(self),
      contains: (_, x) => typeMembership(x, EXTENDED_REAL_TYPE),
      count: () => Infinity,
      isEmpty: () => false,
      isFinite: () => false,
      subsetOf: numberSetSubsetOf('ExtendedRealNumbers', EXTENDED_REAL_TYPE),
      eltsgn: () => undefined,
      elttype: () => EXTENDED_REAL_TYPE,
    },
  },

  Integers: {
    examples: ['-7 in Integers'],
    type: 'set<integer>',
    isConstant: true,
    description: 'The set of all finite integers.',
    collection: {
      iterator: integerIterator,
      contains: (_, x) => typeMembership(x, 'integer'),
      count: () => Infinity,
      isEmpty: () => false,
      isFinite: () => false,
      subsetOf: numberSetSubsetOf('Integers', 'integer'),
      eltsgn: () => undefined,
      elttype: () => 'integer',
    },
  },

  ExtendedIntegers: {
    examples: ['Infinity in ExtendedIntegers'],
    type: 'set<integer | +oo | -oo>',
    isConstant: true,
    description: 'The set of all integers, including infinities.',
    collection: {
      iterator: integerIterator,
      contains: (_, x) => typeMembership(x, EXTENDED_INTEGER_TYPE),
      count: () => Infinity,
      isEmpty: () => false,
      isFinite: () => false,
      subsetOf: numberSetSubsetOf('ExtendedIntegers', EXTENDED_INTEGER_TYPE),
      eltsgn: () => undefined,
      elttype: () => EXTENDED_INTEGER_TYPE,
    },
  },

  RationalNumbers: {
    examples: ['Sqrt(2) in RationalNumbers'],
    type: 'set<rational>',
    isConstant: true,
    description: 'The set of all finite rational numbers.',
    collection: {
      iterator: (self) => rationalIterator(self),
      count: () => Infinity,
      isEmpty: () => false,
      isFinite: () => false,
      contains: (_, x) => typeMembership(x, 'rational'),
      subsetOf: numberSetSubsetOf('RationalNumbers', 'rational'),
      eltsgn: () => undefined,
      elttype: () => 'rational',
    },
  },

  ExtendedRationalNumbers: {
    examples: ['-Infinity in ExtendedRationalNumbers'],
    type: 'set<rational | +oo | -oo>',
    isConstant: true,
    description: 'The set of all rational numbers, including infinities.',
    collection: {
      iterator: (self) => rationalIterator(self),
      contains: (_, x) => typeMembership(x, EXTENDED_RATIONAL_TYPE),
      count: () => Infinity,
      isEmpty: () => false,
      isFinite: () => false,
      subsetOf: numberSetSubsetOf(
        'ExtendedRationalNumbers',
        EXTENDED_RATIONAL_TYPE
      ),
      eltsgn: () => undefined,
      elttype: () => EXTENDED_RATIONAL_TYPE,
    },
  },

  // < 0
  NegativeNumbers: {
    examples: ['-0.5 in NegativeNumbers'],
    type: 'set<real>',
    isConstant: true,
    description: 'The set of all negative real numbers.',
    collection: {
      iterator: (self) =>
        rationalIterator(self, { sign: '-', includeZero: false }),
      count: () => Infinity,
      contains: (_, x) => signedMembership(x, 'real', x.isNegative),
      subsetOf: numberSetSubsetOf('NegativeNumbers', 'real', 'negative'),

      eltsgn: () => 'negative',
      elttype: () => 'real',
    },
  },

  // <= 0
  NonPositiveNumbers: {
    examples: ['0 in NonPositiveNumbers'],
    type: 'set<real>',
    isConstant: true,
    description: 'The set of all non-positive real numbers.',
    collection: {
      iterator: (self) =>
        rationalIterator(self, { sign: '-', includeZero: true }),
      contains: (_, x) => signedMembership(x, 'real', x.isNonPositive),
      count: () => Infinity,
      isEmpty: () => false,
      isFinite: () => false,
      subsetOf: numberSetSubsetOf('NonPositiveNumbers', 'real', 'non-positive'),
      eltsgn: () => 'non-positive',
      elttype: () => 'real',
    },
  },

  // >= 0
  NonNegativeNumbers: {
    examples: ['0 in NonNegativeNumbers'],
    type: 'set<real>',
    isConstant: true,
    description: 'The set of all non-negative real numbers.',
    collection: {
      iterator: (self) =>
        rationalIterator(self, { sign: '+', includeZero: true }),
      contains: (_, x) => signedMembership(x, 'real', x.isNonNegative),
      count: () => Infinity,
      isEmpty: () => false,
      isFinite: () => false,
      subsetOf: numberSetSubsetOf('NonNegativeNumbers', 'real', 'non-negative'),
      eltsgn: () => 'non-negative',
      elttype: () => 'real',
    },
  },

  // > 0
  PositiveNumbers: {
    examples: ['0 in PositiveNumbers'],
    type: 'set<real>',
    isConstant: true,
    description: 'The set of all positive real numbers.',
    collection: {
      iterator: (self) =>
        rationalIterator(self, { sign: '+', includeZero: false }),
      contains: (_, x) => signedMembership(x, 'real', x.isPositive),
      count: () => Infinity,
      subsetOf: numberSetSubsetOf('PositiveNumbers', 'real', 'positive'),
      eltsgn: () => 'positive',
      elttype: () => 'real',
    },
  },

  // <= -1
  NegativeIntegers: {
    examples: ['-3 in NegativeIntegers'],
    type: 'set<integer>',
    isConstant: true,
    description: 'The set of all negative integers.',
    collection: {
      iterator: (self) => integerRangeIterator(self.engine, -1, -1),
      contains: (_, x) => signedMembership(x, 'integer', x.isNegative),
      count: () => Infinity,
      isEmpty: () => false,
      isFinite: () => false,
      subsetOf: numberSetSubsetOf('NegativeIntegers', 'integer', 'negative'),
      eltsgn: () => 'negative',
      elttype: () => 'integer',
    },
  },

  // <= 0
  NonPositiveIntegers: {
    examples: ['0 in NonPositiveIntegers'],
    type: 'set<integer>',
    isConstant: true,
    description: 'The set of all non-positive integers.',
    collection: {
      iterator: (self) => integerRangeIterator(self.engine, 0, -1),
      contains: (_, x) => signedMembership(x, 'integer', x.isNonPositive),
      count: () => Infinity,
      isEmpty: () => false,
      isFinite: () => false,
      subsetOf: numberSetSubsetOf(
        'NonPositiveIntegers',
        'integer',
        'non-positive'
      ),
      eltsgn: () => 'non-positive',
      elttype: () => 'integer',
    },
  },

  // >= 0
  NonNegativeIntegers: {
    examples: ['0 in NonNegativeIntegers'],
    type: 'set<integer>',
    isConstant: true,
    description: 'The set of all non-negative integers.',
    collection: {
      iterator: (self) => integerRangeIterator(self.engine, 0, 1),
      contains: (_, x) => signedMembership(x, 'integer', x.isNonNegative),
      count: () => Infinity,
      isEmpty: () => false,
      isFinite: () => false,
      subsetOf: numberSetSubsetOf(
        'NonNegativeIntegers',
        'integer',
        'non-negative'
      ),
      eltsgn: () => 'non-negative',
      elttype: () => 'integer',
    },
  },

  // >= 1
  PositiveIntegers: {
    examples: ['0 in PositiveIntegers'],
    type: 'set<integer>',
    isConstant: true,
    description: 'The set of all positive integers.',
    collection: {
      iterator: (self) => integerRangeIterator(self.engine, 1, 1),
      contains: (_, x) => signedMembership(x, 'integer', x.isPositive),
      count: () => Infinity,
      isEmpty: () => false,
      isFinite: () => false,
      subsetOf: numberSetSubsetOf('PositiveIntegers', 'integer', 'positive'),
      eltsgn: () => 'positive',
      elttype: () => 'integer',
    },
  },

  // The prime numbers, as a lazy infinite set: `Element(7, Primes)` is
  // `True`, iteration yields 2, 3, 5, 7, … on demand, and a big operator
  // over it (`Sum(p^-2, Element(p, Primes))`) binds its index as an integer
  // and stays symbolic, as a sum over the integers does. Unlike the sets
  // above, this set is not saturated by a type and a sign — its elements are
  // a proper subset of the positive integers — so membership and inclusion
  // are decided here rather than by `declareTypeSaturatedSet`.
  Primes: {
    examples: ['Filter(1..30, x => x in Primes)'],
    type: 'set<integer>',
    isConstant: true,
    description: 'The set of all prime numbers.',
    collection: {
      iterator: (self) => primeIterator(self.engine),
      contains: (_, x) => primeMembership(x),
      count: () => Infinity,
      isEmpty: () => false,
      isFinite: () => false,
      subsetOf: primesSubsetOf,
      eltsgn: () => 'positive',
      elttype: () => 'integer',
    },
  },

  //
  // Predicates
  //
  // The set relations and constructors declare `any` operands: their
  // canonical handlers keep a LABEL operand inert — a single-letter symbol,
  // or an implicit product of them, where olympiad geometry (`P = AC ∩ BD`)
  // and group theory (`x ∈ G ∖ H`, `|H ∩ xH|`) write a set — and decide a
  // provably wrong operand themselves (`Subset(3, {1})` is `False`). A
  // `collection<any>` declaration would refuse those labels at the boxing
  // validation seam that checks a `canonical`-handler head against its
  // declaration.
  Element: {
    examples: ['3 in Set(1, 2, 3)'],
    // A restricted collection, `[1]{c}`, is threaded whole, as `Contains`
    // threads its collection: the answer is computed on the present
    // collection and is absent once `c` fails. The value (position 0) is not
    // threaded: an undecided restricted value is held, and a decided absent
    // value is an ordinary element to search for (user decision 2026-09-26).
    threadsConditionals: [1],
    // An absent collection makes the answer absent (`Missing`, the marker of
    // a boolean codomain), as for `Contains`. Only the collection strips
    // `missing`: an absent value is a member where the same marker sits.
    missingBehavior: 'propagate',
    missingStrip: [1],
    type: (ops, context) =>
      BoxedType.forResult(
        elementLiteralType(ops, context),
        context.engine._typeResolver
      ),
    complexity: 11200,
    keywords: ['element of', 'member'],
    // EL-3: Extended signature to support optional condition for filtered iteration
    // The condition is used by Sum/Product to filter values when iterating
    signature: '(any, any, boolean?) -> boolean',
    description:
      'Test whether a value is an element of a collection. ' +
      'Optional third argument is a boolean expression (condition) for filtered iteration in Sum/Product.\n\n' +
      'Element supports two modes of operation:\n' +
      '1. Set membership: Element(3, [List, 1, 2, 3]) checks if 3 is in the list\n' +
      '2. Type-style membership: Element(x, integer) checks if x has type integer\n\n' +
      'Type-style membership works with:\n' +
      '- Mathematical sets: Integers, RealNumbers, ComplexNumbers, etc.\n' +
      '- Type names: integer, rational, real, number, positive_integer, etc.\n' +
      '- Invalid type names remain unevaluated (e.g., Element(2, "Booleans"))',
    canonical: (args, { engine: ce }) => {
      // Let default signature validation handle missing required arguments
      if (args.length === 0) {
        return ce._fn('Element', [ce.error('missing'), ce.error('missing')]);
      }
      if (args.length === 1) {
        return ce._fn('Element', [args[0].canonical, ce.error('missing')]);
      }

      const [value, collection, condition] = args;
      const canonicalCollection = collection.canonical;

      // `\mathbb{C}^+` sugar: the open upper half-plane is the part predicate
      // Im(value) > 0. Canonicalize membership away so assume()/verify(),
      // literal evaluation, and the modular/theta guards all see the
      // inequality directly. There is no standalone UpperHalfPlane set — it is
      // pure LaTeX input shorthand for the constraint.
      if (sym(canonicalCollection) === 'UpperHalfPlane' && !condition) {
        return ce.function('Greater', [
          ce.function('Imaginary', [value]),
          ce.Zero,
        ]);
      }

      // Validate collection type
      if (
        !canonicalCollection.type.matches('collection<any>') &&
        !sym(canonicalCollection) &&
        !canonicalCollection.isValid
      ) {
        return ce._fn('Element', [
          value.canonical,
          ce.error([
            'incompatible-type',
            `'collection'`,
            canonicalCollection.type.toString(),
          ]),
          ...(condition ? [condition.canonical] : []),
        ]);
      }

      // `c in digits` on a not-yet-typed FUNCTION PARAMETER is element-type
      // evidence, the membership counterpart of the collection evidence
      // `Length(cs)` writes onto its operand (see the `Length` canonical
      // handler): narrow the parameter to the collection's element type.
      // Binding-only — a scalar element type never surfaces on a function
      // literal's arrow (`inferredCollectionParameterType` filters it).
      //
      // Two deliberate confinements:
      // - PARAMETERS ONLY (the shadowed-parameter stack is populated exactly
      //   while a literal's body canonicalizes). Membership is a PREDICATE —
      //   `x in [1, 2, 3]` on a string-valued `x` is legitimately `False`,
      //   not a type error — so it must not retype a global symbol: a Solve
      //   domain spec (`Element(x, Range(1, 9))`) would otherwise
      //   permanently narrow the unknown it merely constrains.
      // - VALUE collections only (a list, a string's characters, a range) —
      //   membership in a SET (`x ∈ ℤ`, `x ∈ {1,2,3}`) is how an assumption
      //   is spelled, and set refinements belong to the assume machinery,
      //   which applies them SCOPED (P1-6: a refinement in a pushed scope
      //   must not leak).
      const canonicalValue = value.canonical;
      // The whole decision runs fact-blind, not only the `_infer` write it
      // ends with. The guard reads the collection's EFFECTIVE type to pick the
      // element type, so an assumption that narrows the collection symbol
      // would otherwise choose the type this write then stores on the
      // parameter. Inside the bracket the assumption store reads as empty, so
      // the element type comes from the declaration channel alone.
      ce._withoutFacts(() => {
        if (
          isSymbol(canonicalValue) &&
          ce._isShadowedParameter(canonicalValue.symbol) &&
          canonicalValue.valueDefinition?.inferredType &&
          canonicalValue.type.type === 'unknown' &&
          !canonicalCollection.type.matches('set<any>')
        ) {
          const elt = collectionElementType(canonicalCollection.type.type);
          if (elt !== undefined && elt !== 'any' && elt !== 'unknown')
            canonicalValue._infer(() => elt, 'narrow');
        }
      });

      // Validate optional third argument
      if (condition && sym(condition) !== 'Nothing') {
        // A condition typed `broadcastable<boolean>` (`Sin(P) > x`, with `P`
        // declared `collection<number>`) may be a boolean, so it is accepted
        // (`isBooleanOrBroadcastableBooleanType`). So is a condition typed
        // `boolean | list<boolean | list<any>>` (`a_{k+1} > 0` with `a` of
        // type `unknown`, whose subscript may be a list of any depth).
        if (!isBooleanOrBroadcastableBooleanType(condition.type.type)) {
          return ce._fn('Element', [
            value.canonical,
            canonicalCollection,
            ce.error([
              'incompatible-type',
              `'boolean'`,
              condition.type.toString(),
            ]),
          ]);
        }
        return ce._fn('Element', [
          value.canonical,
          canonicalCollection,
          condition.canonical,
        ]);
      }
      return ce._fn('Element', [value.canonical, canonicalCollection]);
    },
    evaluate: (ops, { engine: ce, numericApproximation, expression }) => {
      const value = ops[0];
      const collection = ops[1];
      // Note: condition is only used during Sum/Product iteration,
      // not for standalone Element evaluation
      if (!collection) return undefined;
      // A tuple is a value, not a collection: membership in it is refused
      // (decision D3 of `docs/plans/2026-11-29-tuple-as-value.md`).
      if (isFunction(collection, 'Tuple'))
        return ce.typeError('collection', collection.type, collection);
      // An enclosure is not a collection: a real is in it when it is between
      // the endpoints, an enclosure when it is a part of it, compared exactly
      // (`enclosureContains()`). An undecided case stays unevaluated.
      if (isEnclosure(collection)) {
        const inside = enclosureMembership(
          ops,
          numericApproximation,
          expression
        );
        return inside === undefined ? undefined : inside ? ce.True : ce.False;
      }
      // A `Tuple`/`List`/`Sequence` of plain SYMBOLS against a scalar (number)
      // collection is the universal math idiom "a, b ∈ ℤ": distribute the
      // membership over the symbols — `Element((a,b), S)` → `And(Element(a,S),
      // Element(b,S))`. Only when every element is a symbol (a tuple of *values*
      // may legitimately be a product-set membership test) and the collection's
      // element type is a number (not itself a tuple/collection).
      if (
        value !== undefined &&
        (isFunction(value, 'Tuple') ||
          isFunction(value, 'List') ||
          isFunction(value, 'Sequence')) &&
        value.nops >= 1 &&
        value.ops.every((el) => sym(el) !== undefined)
      ) {
        const et = collectionElementType(collection.type.type);
        if (et !== undefined && ce.type(et).matches('number'))
          return ce
            .function(
              'And',
              value.ops.map((el) => ce.function('Element', [el, collection]))
            )
            .evaluate();
      }

      // An absent value (`Missing` or `NaN`) is an ordinary
      // element to search for: it is a member where the same marker sits,
      // `Element(NaN, [1, NaN])` is `True` (user decision 2026-09-26,
      // `SEARCHED_VALUE_POLICY` in `library/collections.ts`). An absent
      // COLLECTION makes the answer absent through the missing gate.
      const membership = membershipOfOperands(
        ops,
        numericApproximation,
        expression
      );
      if (membership.answer === true) return ce.True;
      // An undecided membership stays undecided, unless a failed cell of an
      // invalid collection is what leaves it undecided. A valid lazy view
      // whose own `contains` handler declines stays undecided too, also
      // when the reason is an error: the `contains` handler of `Filter`
      // declines when its predicate gives an error for the searched value
      // (a predicate that fails, or a typed parameter that refuses the
      // value). The predicate did not judge that value, so the membership
      // is not known (`test/compute-engine/assumptions/filter-predicate-errors.test.ts`).
      if (membership.answer === undefined && membership.collection.isValid)
        return undecidedMembership('Element', ops, membership);
      // A failed cell (an element that is, or holds, an `Error`) could be
      // the value: only a match among the valid cells decides, otherwise the
      // answer is the error of the cell (`Element(2, [1, <error>])`).
      // A walk that stopped before the end leaves the answer undecided.
      const failed = firstFailedElementError(membership.collection);
      if (failed === 'incomplete') return undefined;
      if (failed !== undefined) return failed;
      return membership.answer === undefined ? undefined : ce.False;
    },
  },

  NotElement: {
    examples: ['4 not in Set(1, 2, 3)'],
    // A restricted collection, `[1]{c}`, is threaded whole, as `Contains`
    // threads its collection: the answer is computed on the present
    // collection and is absent once `c` fails. The value (position 0) is not
    // threaded: an absent value is not a member (user decision 2026-09-26).
    threadsConditionals: [1],
    // An absent collection makes the answer absent (`Missing`, the marker of
    // a boolean codomain), as for `Contains`. Only the collection strips
    // `missing`: an absent value is simply not a member.
    missingBehavior: 'propagate',
    missingStrip: [1],
    complexity: 11200,
    signature: '(any, any) -> boolean',
    description: 'Test whether a value is not an element of a collection.',
    canonical: (args, { engine: ce }) => {
      // Same collection leniency as `Element` (which accepts `K_a \in BC`):
      // without this handler, generic signature validation rejects a label
      // collection (`K_a \notin BC`, where `BC` is a geometry line label).
      if (args.length < 2)
        return ce._fn('NotElement', [
          args[0]?.canonical ?? ce.error('missing'),
          ce.error('missing'),
        ]);
      const [value, collection] = args;
      return ce._fn('NotElement', [value.canonical, collection.canonical]);
    },
    evaluate: (ops, { engine: ce, numericApproximation, expression }) => {
      const collection = ops[1];
      if (!collection) return undefined;
      // As for `Element`: an enclosure is decided by `enclosureContains()`.
      if (isEnclosure(collection)) {
        const inside = enclosureMembership(
          ops,
          numericApproximation,
          expression
        );
        return inside === undefined ? undefined : inside ? ce.False : ce.True;
      }
      // An absent value is an ordinary element to search for (see `Element`).
      const membership = membershipOfOperands(
        ops,
        numericApproximation,
        expression
      );
      if (membership.answer === true) return ce.False;
      if (membership.answer === undefined && membership.collection.isValid)
        return undecidedMembership('NotElement', ops, membership);
      // As for `Element`: a failed cell could be the value.
      const failed = firstFailedElementError(membership.collection);
      if (failed === 'incomplete') return undefined;
      if (failed !== undefined) return failed;
      return membership.answer === undefined ? undefined : ce.True;
    },
  },

  // `Subset`, `SubsetEqual`, `Superset` and `SupersetEqual` declare
  // `(any, any*)`, the carrier the comparison operators use (`Less`,
  // `relational-operator.ts`): a chain `A ⊂ B ⊂ C` is one call with three
  // operands, evaluated as the conjunction of its adjacent pairs
  // (`subsetChain()`). The boxing validation seam checks the operands a
  // canonical handler returns against this declaration, so a binary
  // `(any, any)` would refuse the chain with `unexpected-argument` and a
  // one-operand form (the Fungrim corpus writes `IsHolomorphic(f, Subset(D))`
  // for "on a subset of D") with `missing`. The negated relations have no
  // canonical handler and no chain form; they keep `(any, any)`.
  Subset: {
    examples: ['Subset(Set(1, 2), Set(1, 2, 3))'],
    complexity: 11200,
    // A set relation over an absent set is absent: it computes on the whole
    // collection, so it answers the marker of a boolean codomain, `Missing`.
    missingBehavior: 'propagate',
    signature: '(any, any*) -> boolean',
    parameters: [
      {
        description: 'The collection tested as a strict subset.',
        sample: 'Set(1, 2)',
      },
      {
        description:
          'A collection that strictly contains the collection before it; with more than two arguments, each argument is tested against the next.',
        sample: 'Set(1, 2, 3)',
      },
    ],
    description:
      'Test whether the first collection is a strict subset of the second.',
    canonical: (args, { engine: ce }) =>
      ce._fn(
        'Subset',
        args.map((x) => x.canonical)
      ),
    evaluate: (ops, { engine: ce }) => {
      const result = subsetChain(ops, true);
      if (result === true) return ce.True;
      if (result === false) return ce.False;
      return undefined;
    },
  },

  SubsetEqual: {
    examples: ['SubsetEqual(Set(1, 2, 3), Set(1, 2, 3))'],
    complexity: 11200,
    // A set relation over an absent set is absent: it computes on the whole
    // collection, so it answers the marker of a boolean codomain, `Missing`.
    missingBehavior: 'propagate',
    signature: '(any, any*) -> boolean',
    parameters: [
      {
        description: 'The collection tested as a subset.',
        sample: 'Set(1, 2)',
      },
      {
        description:
          'A collection that contains the collection before it; with more than two arguments, each argument is tested against the next.',
        sample: 'Set(1, 2, 3)',
      },
    ],
    description:
      'Test whether the first collection is a subset (possibly equal) of the second.',
    canonical: (args, { engine: ce }) =>
      ce._fn(
        'SubsetEqual',
        args.map((x) => x.canonical)
      ),
    evaluate: (ops, { engine: ce }) => {
      const result = subsetChain(ops, false);
      if (result === true) return ce.True;
      if (result === false) return ce.False;
      return undefined;
    },
  },

  NotSubset: {
    examples: ['NotSubset(Set(1, 4), Set(1, 2, 3))'],
    complexity: 11200,
    // A set relation over an absent set is absent: it computes on the whole
    // collection, so it answers the marker of a boolean codomain, `Missing`.
    missingBehavior: 'propagate',
    signature: '(lhs:any, rhs: any) -> boolean',
    description:
      'Test whether the first collection is not a strict subset of the second.',
    evaluate: ([lhs, rhs], { engine: ce }) => {
      const result = subsetChain([lhs, rhs], true);
      if (result === true) return ce.False;
      if (result === false) return ce.True;
      return undefined;
    },
  },

  Superset: {
    examples: ['Superset(Set(1, 2, 3), Set(1, 2))'],
    complexity: 11200,
    // A set relation over an absent set is absent: it computes on the whole
    // collection, so it answers the marker of a boolean codomain, `Missing`.
    missingBehavior: 'propagate',
    signature: '(any, any*) -> boolean',
    parameters: [
      {
        description: 'The collection tested as a strict superset.',
        sample: 'Set(1, 2, 3)',
      },
      {
        description:
          'A collection that the collection before it strictly contains; with more than two arguments, each argument is tested against the next.',
        sample: 'Set(1, 2)',
      },
    ],
    description:
      'Test whether the first collection is a strict superset of the second.',
    canonical: (args, { engine: ce }) =>
      ce._fn(
        'Superset',
        args.map((x) => x.canonical)
      ),
    evaluate: (ops, { engine: ce }) => {
      const result = subsetChain(ops, true, true);
      if (result === true) return ce.True;
      if (result === false) return ce.False;
      return undefined;
    },
  },

  SupersetEqual: {
    examples: ['SupersetEqual(Set(1, 2), Set(1, 2))'],
    complexity: 11200,
    // A set relation over an absent set is absent: it computes on the whole
    // collection, so it answers the marker of a boolean codomain, `Missing`.
    missingBehavior: 'propagate',
    signature: '(any, any*) -> boolean',
    parameters: [
      {
        description: 'The collection tested as a superset.',
        sample: 'Set(1, 2, 3)',
      },
      {
        description:
          'A collection that the collection before it contains; with more than two arguments, each argument is tested against the next.',
        sample: 'Set(1, 2)',
      },
    ],
    description:
      'Test whether the first collection is a superset (possibly equal) of the second.',
    canonical: (args, { engine: ce }) =>
      ce._fn(
        'SupersetEqual',
        args.map((x) => x.canonical)
      ),
    evaluate: (ops, { engine: ce }) => {
      // Not strict: "superset, possibly equal" is the mirror of `SubsetEqual`.
      const result = subsetChain(ops, false, true);
      if (result === true) return ce.True;
      if (result === false) return ce.False;
      return undefined;
    },
  },

  NotSuperset: {
    examples: ['NotSuperset(Set(1, 2), Set(1, 2, 3))'],
    complexity: 11200,
    // A set relation over an absent set is absent: it computes on the whole
    // collection, so it answers the marker of a boolean codomain, `Missing`.
    missingBehavior: 'propagate',
    signature: '(lhs:any, rhs: any) -> boolean',
    description:
      'Test whether the first collection is not a strict superset of the second.',
    evaluate: ([lhs, rhs], { engine: ce }) => {
      const result = subsetChain([lhs, rhs], true, true);
      if (result === true) return ce.False;
      if (result === false) return ce.True;
      return undefined;
    },
  },

  NotSupersetEqual: {
    examples: ['NotSupersetEqual(Set(1, 2), Set(1, 2, 3))'],
    complexity: 11200,
    // A set relation over an absent set is absent: it computes on the whole
    // collection, so it answers the marker of a boolean codomain, `Missing`.
    missingBehavior: 'propagate',
    signature: '(lhs:any, rhs: any) -> boolean',
    description:
      'Test whether the first collection is not a superset (possibly equal) of the second.',
    evaluate: ([lhs, rhs], { engine: ce }) => {
      // Not strict: the negation of "superset, possibly equal".
      const result = subsetChain([lhs, rhs], false, true);
      if (result === true) return ce.False;
      if (result === false) return ce.True;
      return undefined;
    },
  },
  // NotSubsetNotEqual: {
  //   complexity: 11200,
  //   signature: {
  //     domain: 'Predicates',
  //     canonical: (args, { engine: ce }) =>
  //       ce._fn('Not', [ce.function('SubsetEqual', args)]),
  //   },
  // },

  //
  // Functions
  //

  // Note: `Intersection`, `Union`, `SetMinus` and `NotElement` tolerate
  // *label operands* (see `isLabelOperand`) where a set is expected:
  // olympiad geometry uses `P = AC \cap BD` (lines through points) and group
  // theory uses `x \in G \setminus H`, `|H \cap xH|`. Such expressions stay
  // inert instead of flagging `incompatible-type`.

  //
  // Ring constructions (inert, v1)
  //
  // `Adjoin` and `QuotientRing` transcribe the two standard ring-construction
  // notations. They are **inert**: they carry an honest type but have no
  // evaluate behavior — no arithmetic in the constructed ring. Staying
  // symbolic IS the exact form here (Evaluate-vs-N contract), so neither
  // declares an `evaluate` handler. The one exception to inertness is the
  // collection handlers of `QuotientRing(Integers, n)`, a finite set.
  //
  Adjoin: {
    examples: ['Adjoin(Integers, Sqrt(2))'],
    description: [
      'The ring obtained by adjoining one or more elements to a base ring.',
      '`Adjoin(Integers, Sqrt(2))` is ℤ[√2]; `Adjoin(Integers, ["Complex", 0, 1])` is the Gaussian integers ℤ[i]; `Adjoin(Integers, "x")` is the polynomial ring ℤ[x].',
      'Inert: the adjunction is not expanded, and membership in it is not decided.',
    ],
    // LaTeX: `\mathbb{Z}[\sqrt2]`, `\mathbb{Z}[\sqrt2,\sqrt3]`, `\mathbb{Z}[x]`.
    // Field adjunction written with PARENTHESES — `\mathbb{Q}(\sqrt2)` — is
    // deliberately NOT parsed in v1: bare parentheses after a symbol are
    // multiplication/application everywhere else in the grammar.
    // `any` (not `value`) for the adjuncts: an indeterminate is typically an
    // undeclared free variable, and a narrower parameter type would INFER a
    // declaration for it (`\Z[x]` retyping `x` for the engine's lifetime).
    signature: '(set<any>, any+) -> set',
    parameters: [
      { description: 'The base ring.', sample: 'integers' },
      {
        description:
          'An element adjoined to the ring: an algebraic number, or a symbol for an indeterminate.',
        sample: 'sqrt(2)',
      },
    ],
    type: (ops, context) =>
      BoxedType.forResult(adjoinType(ops), context.engine._typeResolver),
  },

  QuotientRing: {
    examples: ['QuotientRing(Integers, 5)'],
    description: [
      'The quotient of a ring by the ideal generated by the second argument.',
      '`QuotientRing(Integers, n)` is ℤ/nℤ, the integers modulo `n`.',
      'For an integer literal `n` ≥ 1 it is a finite collection with `n` elements, and `Count` answers. A symbolic modulus, or a base other than `Integers`, stays inert.',
      'The elements of ℤ/nℤ are `ResidueClass(0, n)` … `ResidueClass(n - 1, n)`, which it lists, and the element type is `value`. `Element(ResidueClass(k, n), ℤ/nℤ)` is `True`. An integer is not an element: `Element(7, ℤ/5ℤ)` is `False`, because 7 is a representative of a class, not the class.',
    ],
    // LaTeX: `\mathbb{Z}_n` and `\mathbb{Z}/n\mathbb{Z}` both parse to this;
    // the subscript form is what it serializes back to.
    //
    // NOTE: the engine reads `\mathbb{Z}_p` as ℤ/pℤ (the integers mod p), NOT
    // as the p-adic integers. Both readings are current in the literature; the
    // mod-n reading is the one that dominates the corpus this engine parses,
    // so it is the one claimed. A p-adic ring has no notation in v1.
    //
    // Sign-restricted spellings (`\mathbb{Z}_+`, `\mathbb{R}_-`,
    // `\mathbb{Z}_{\ge0}`, …) are NOT quotients: they are matched by their own,
    // longer LaTeX triggers and resolve to the named sets (`PositiveIntegers`,
    // …) before any subscript parselet runs.
    // `any` for the modulus: see the note on `Adjoin` — a narrower parameter
    // type would infer a declaration for a free `n`/`p`.
    signature: '(set<any>, any) -> set',
    parameters: [
      {
        description:
          'The ring; only `Integers` gives a finite collection, another ring stays inert.',
        sample: 'integers',
      },
      {
        description:
          'The generator of the ideal, the modulus `n` for `Integers`.',
        sample: '5',
      },
    ],
    type: (ops, context) =>
      BoxedType.forResult(quotientRingType(ops), context.engine._typeResolver),
    collection: {
      // Any other base, or a symbolic modulus, is not a collection: the
      // head stays inert.
      isCollection: (expr) => integerQuotientModulus(expr) !== undefined,
      count: (expr) => integerQuotientModulus(expr),
      isEmpty: (expr) =>
        integerQuotientModulus(expr) === undefined ? undefined : false,
      isFinite: (expr) =>
        integerQuotientModulus(expr) === undefined ? undefined : true,
      // A ring whose count is not a safe integer (more than 2^53 elements)
      // is not enumerable, and its iterator yields nothing: a walk of it
      // cannot end. A consumer that walks a finite collection to its end
      // (`Sum`, `Max`, `Mean`) then reads the empty walk of a collection that
      // is not enumerable as a decline, and stays unevaluated, as it does for
      // `Linspace(a, 1, 3)` with a symbolic `a`. Without this, the consumer
      // would not return. The count, the emptiness, the finiteness and the
      // membership do not walk the ring, so they still answer.
      isEnumerable: (expr) => {
        const n = integerQuotientModulus(expr);
        if (n === undefined) return undefined;
        return !isUnwalkableModulus(n);
      },
      // `ResidueClass(0, n)` … `ResidueClass(n - 1, n)`, produced lazily: a
      // modulus of 10^9 is counted without building its classes.
      iterator: (expr) => {
        const n = integerQuotientModulus(expr);
        if (n === undefined || isUnwalkableModulus(n)) return undefined;
        const ce = expr.engine;
        let k = 0n;
        return {
          next: () =>
            k >= n
              ? { value: undefined, done: true as const }
              : {
                  value: residueExpression(ce, { k: k++, n }),
                  done: false as const,
                },
        };
      },
      // A class of ℤ/nℤ is a member. A class of another modulus is not. An
      // operand whose value is known and is not a class is not a member:
      // `7` is a representative of a class, not the class. This agrees with
      // the listed elements, so `Intersection(ℤ/5ℤ, Set(1))` is empty. The
      // membership of an operand whose value is not known (a symbol with no
      // value, an unevaluated call) is not decided.
      contains: (expr, x) => {
        const n = integerQuotientModulus(expr);
        if (n === undefined) return undefined;
        if (x.operator === 'ResidueClass') {
          const r = residueOf(x);
          return r === undefined ? undefined : r.n === n;
        }
        return cannotBeResidueClass(x) ? false : undefined;
      },
      elttype: (expr) =>
        integerQuotientModulus(expr) === undefined ? undefined : 'residue',
    },
  },

  // `MatrixSpace` is inert, as `QuotientRing` is: it has no evaluate handler,
  // and its collection handlers answer the membership of a matrix.
  MatrixSpace: {
    examples: [
      'MatrixSpace(RealNumbers, 2, 3)',
      'Element([[1, 2], [3, 4]], MatrixSpace(RealNumbers, 2, 2))',
    ],
    description: [
      'The set of the matrices with `m` rows and `n` columns whose entries are elements of a number set.',
      '`MatrixSpace(RealNumbers, m, n)` is ℝ^{m×n}, written `\\mathbb{R}^{m\\times n}`.',
      'A dimension is a positive integer or a symbol. `Element(A, MatrixSpace(F, m, n))` is `True` for a matrix of that shape whose entries are in `F`, and `False` for a matrix of another shape, or with an entry that is not in `F`. A symbol is decided from its type when the type settles the answer.',
    ],
    signature: '(set<number>, integer<1..>, integer<1..>) -> set',
    parameters: [
      { description: 'The set of the entries.', sample: 'realNumbers' },
      { description: 'The number of rows.', sample: '2' },
      { description: 'The number of columns.', sample: '3' },
    ],
    type: (ops, context) =>
      BoxedType.forResult(matrixSpaceType(ops), context.engine._typeResolver),
    collection: {
      // The matrices are not listed: a walk of the set yields nothing.
      iterator: () => undefined,
      isEnumerable: () => false,
      // A matrix space over an infinite set is infinite. Over a finite set
      // the count is not computed.
      count: (expr) =>
        isFunction(expr) && expr.op1.isFiniteCollection === false
          ? Infinity
          : undefined,
      isFinite: (expr) =>
        isFunction(expr) && expr.op1.isFiniteCollection === false
          ? false
          : undefined,
      contains: (expr, x) => matrixSpaceContains(expr, x),
    },
  },

  // `VectorSpace` is inert, as `MatrixSpace` is.
  VectorSpace: {
    examples: [
      'VectorSpace(RealNumbers, 3)',
      'Element([1, 2, 3], VectorSpace(RealNumbers, 3))',
    ],
    description: [
      'The set of the vectors with `n` entries that are elements of a number set.',
      '`VectorSpace(RealNumbers, n)` is ℝ^n, written `\\mathbb{R}^n`.',
      'The dimension is a positive integer or a symbol. `Element(v, VectorSpace(F, n))` is `True` for a list or a tuple of `n` entries in `F`: the point `(1, 2)` is an element of ℝ^2. It is `False` for another length, a matrix, or an entry that is not in `F`. A symbol is decided from its type when the type settles the answer.',
    ],
    signature: '(set<number>, integer<1..>) -> set',
    parameters: [
      { description: 'The set of the entries.', sample: 'realNumbers' },
      { description: 'The number of entries.', sample: '3' },
    ],
    type: (ops, context) =>
      BoxedType.forResult(vectorSpaceType(ops), context.engine._typeResolver),
    collection: {
      // The vectors are not listed: a walk of the set yields nothing.
      iterator: () => undefined,
      isEnumerable: () => false,
      // A vector space over an infinite set is infinite. Over a finite set
      // the count is not computed.
      count: (expr) =>
        isFunction(expr) && expr.op1.isFiniteCollection === false
          ? Infinity
          : undefined,
      isFinite: (expr) =>
        isFunction(expr) && expr.op1.isFiniteCollection === false
          ? false
          : undefined,
      contains: (expr, x) => vectorSpaceContains(expr, x),
    },
  },

  ResidueClass: {
    examples: [
      'ResidueClass(7, 5)',
      'ResidueClass(5, 7) + ResidueClass(4, 7)',
      '1 / ResidueClass(3, 7)',
    ],
    description: [
      'An element of ℤ/nℤ: the class of the integer `k` modulo `n`.',
      'The canonical form reduces `k` into 0…n−1, so `ResidueClass(7, 5)` is `ResidueClass(2, 5)`, and two classes are equal when their canonical forms are. `n` must be an exact integer literal ≥ 1, and `k` an exact integer (or a rational with a denominator that is a unit mod `n`); any other call stays inert, a float `k` or `n` included.',
      'Sums, differences, products and integer powers of classes of one modulus are classes. An exact integer or rational next to a class is read in its ring: `ResidueClass(5, 7) + 3` is `ResidueClass(1, 7)`. A float is not. Arithmetic on classes of different moduli stays unevaluated. The inverse, a division and a negative power need a unit: when `gcd(k, n) ≠ 1` they stay unevaluated.',
      'Classes are not ordered, and `Mod` is not this: `Mod(7, 5)` is the integer remainder 2. The elements of `QuotientRing(Integers, n)` are the classes `ResidueClass(0, n)` … `ResidueClass(n - 1, n)`.',
      'LaTeX: `\\overline{k}_{n}`, for integer literals `k` and `n ≥ 1`.',
    ],
    complexity: 1200,
    // `any` for both: a call that is not a class of ℤ/nℤ (`k` a float or a
    // symbol, `n` symbolic or not a positive integer) stays inert, as
    // `QuotientRing` does, and a free `k` or `n` is not inferred an integer.
    // A fraction `k` with a unit denominator reads as `u · v⁻¹`, so
    // `ResidueClass(1/3, 7)` is `ResidueClass(5, 7)`.
    signature: '(k: any, n: any) -> residue',
    parameters: {
      k: {
        description:
          'The representative of the class, an exact integer or a rational whose denominator is a unit mod `n`.',
        sample: '7',
      },
      n: {
        description: 'The modulus, an exact integer literal ≥ 1.',
        sample: '5',
      },
    },
    // A class is a value of a VALUE KIND: this registers `residue` as a kind
    // type in every engine, which is what the recognition of a class reads
    // (`holdsKindValue()`, `residue-class.ts`). The hooks are the residue
    // arithmetic (`RESIDUE_CLASS_ARITHMETIC`).
    arithmetic: RESIDUE_CLASS_ARITHMETIC,
    // Lazy, so that `.N()` does not approximate the operands first: a class
    // is exact, and `ResidueClass(q, 7)` with `q = 1/3` is
    // `ResidueClass(5, 7)` under `.N()` as under `evaluate()`.
    lazy: true,
    canonical: (ops, { engine: ce }) => {
      const args = checkArity(
        ce,
        ops.map((x) => x.canonical),
        2
      );
      // Reduce only a call with two valid operands. A call with an arity
      // error (`ResidueClass(2, 5, 99)`) keeps the error.
      const reduced =
        args.length === 2 && args.every((x) => x.isValid)
          ? residueClassOf(ce, args[0], args[1])
          : undefined;
      return reduced ?? ce._fn('ResidueClass', args);
    },
    // The operands are evaluated exactly, also under `.N()` (see `lazy`).
    // Both operands are evaluated, and nothing else is read of them.
    evaluatesOperands: true,
    evaluate: (ops, { engine: ce }) => {
      if (ops.length !== 2 || !ops.every((x) => x.isValid)) return undefined;
      const [k, n] = ops.map((x) => x.evaluate());
      return residueClassOf(ce, k, n) ?? ce._fn('ResidueClass', [k, n]);
    },
    // Two classes of one modulus are equal when their residues are. Classes
    // of different moduli, or a class and an integer, are not compared: no
    // answer rather than a wrong one.
    eq: (a, b) => {
      const x = residueOf(a);
      const y = residueOf(b);
      if (x === undefined || y === undefined || x.n !== y.n) return undefined;
      return x.k === y.k;
    },
  },

  Complement: {
    examples: ['ListFrom(Complement(Set(1, 2, 3, 4), Set(2, 4)))'],
    // Return the elements of the first argument that are not in any of
    // the subsequent sets
    wikidata: 'Q242767',
    signature: '(set<any>+) -> set',
    parameters: [
      {
        description:
          'The sets: the first one, then the sets whose elements are removed from it.',
        sample: 'Set(1, 2, 3, 4)',
      },
    ],
    type: (ops, context) => setOperationResultType(ops, 'first', context),
    description:
      'Return the elements of the first set that are not in any of the subsequent sets.',
    collection: {
      isEnumerable: (expr) => differenceIsEnumerable(expr, memberOf),
      // Three-valued: `x ∈ col ∧ x ∉ s1 ∧ x ∉ s2 ∧ …` with Kleene
      // combination — indeterminate member tests yield `undefined`, not a
      // spurious definitive answer.
      contains: (expr, x) => {
        if (!isFunction(expr)) return undefined;
        const [col, ...others] = expr.ops;
        return kleeneAnd([
          col.contains(x),
          ...others.map((set) => kleeneNot(set.contains(x))),
        ]);
      },
      count: (expr) => differenceCount(expr, memberOf),
      // Finite when the first set is finite, whatever the other sets are.
      isFinite: (expr) => {
        if (!isFunction(expr)) return undefined;
        if (expr.ops[0]?.isFiniteCollection === true) return true;
        const count = differenceCount(expr, memberOf);
        return count === undefined ? undefined : Number.isFinite(count);
      },

      iterator: complementIterator,
    },
  },

  Intersection: {
    examples: ['Intersection(Set(1, 2, 3), Set(2, 3, 4))'],
    // notation: \cap
    // Accepts any finite collection operand (e.g. a `List`), not just sets:
    // list operands are coerced to a set (deduped) by `intersection`, so
    // `Intersection([1,2,3], [2,3,4])` works without building sets by hand.
    wikidata: 'Q185837',
    // An absent collection operand (`Missing`, or a restricted set whose
    // condition is false) makes the result `Missing`, as a collection
    // operator over an absent collection does (user decision 2026-09-26).
    // A restricted operand whose condition is not decided moves out of the
    // application: `Union([1, 2]{c}, [3])` is `Union([1, 2], [3]){c}`.
    // Declared because the signature is `any`, which the default policy does
    // not read as a collection. An absent ELEMENT inside a set is not
    // changed: `Union({1, Missing}, {2})` keeps it as an element.
    missingBehavior: 'propagate',
    threadsConditionals: true,
    signature: '(any+) -> set',
    parameters: [
      {
        description:
          'A set or another finite collection, whose duplicate elements count once.',
        sample: 'Set(1, 2, 3)',
      },
    ],
    type: (ops, context) => setOperationResultType(ops, 'first', context),
    description: 'Return the intersection of one or more collections as a set.',
    canonical: (args, { engine: ce }) => {
      if (args.length === 0) return ce.symbol('EmptySet');
      // A single operand is NOT the empty set: the intersection of one
      // collection is that collection (as a set — `Intersection([1, 2])`
      // evaluates to `Set(1, 2)`), symmetric with single-operand `Union`.
      // Keep the operator so the `intersection` evaluate handler dedups it.
      const validatedArgs = validateSetArguments(
        ce,
        flatten(
          args.map((arg) => arg.canonical),
          'Intersection'
        ),
        // Deliberately NOT the declared signature `(any+) -> set`. The
        // declaration is `any` so that the check of a `canonical`-handler
        // result against its declaration does not refuse a label operand
        // (`AC ∩ BD`); this handler validates collections and keeps labels.
        '(collection<any>+) -> set',
        () => true
      );
      return ce._fn('Intersection', validatedArgs);
    },
    evaluate: intersection,
    collection: {
      isEnumerable: intersectionIsEnumerable,
      contains: containsAll,
      count: intersectionCount,
      // Finite as soon as one operand is finite, whatever the others are.
      isFinite: (expr) => {
        if (!isFunction(expr)) return undefined;
        if (expr.ops.some((op) => op.isFiniteCollection === true)) return true;
        return intersectionCount(expr) === Infinity ? false : undefined;
      },
      iterator: intersectionIterator,
    },
  },

  Union: {
    examples: ['Union(Set(1, 2), Set(2, 3))'],
    // Works on set, but can also work on lists
    wikidata: 'Q185359',
    // An absent collection operand (`Missing`, or a restricted set whose
    // condition is false) makes the result `Missing`, as a collection
    // operator over an absent collection does (user decision 2026-09-26).
    // A restricted operand whose condition is not decided moves out of the
    // application: `Union([1, 2]{c}, [3])` is `Union([1, 2], [3]){c}`.
    // Declared because the signature is `any`, which the default policy does
    // not read as a collection. An absent ELEMENT inside a set is not
    // changed: `Union({1, Missing}, {2})` keeps it as an element.
    missingBehavior: 'propagate',
    threadsConditionals: true,
    signature: '(any+) -> set',
    parameters: [
      {
        description:
          'A collection whose elements go into the union; an element in several collections appears once.',
        sample: 'Set(1, 2)',
      },
    ],
    type: (ops, context) => setOperationResultType(ops, 'all', context),
    description: 'Return the union of two or more collections as a set.',
    canonical: (args, { engine: ce }) => {
      if (args.length === 0) return ce.symbol('EmptySet');
      const validatedArgs = validateSetArguments(
        ce,
        flatten(
          args.map((arg) => arg.canonical),
          'Union'
        ),
        // Deliberately NOT the declared signature `(any+) -> set`. The
        // declaration is `any` so that the check of a `canonical`-handler
        // result against its declaration does not refuse a label operand
        // (`AC ∪ BD`); this handler validates collections and keeps labels.
        '(collection<any>+) -> set',
        () => true
      );
      // Even if there is only one argument, we still need to call Union
      // to canonicalize the argument, since it may not be a set (it could
      // be a collection)
      return ce._fn('Union', validatedArgs);
    },
    evaluate: union,

    // These handlers are called for a union that is held: one with more than
    // MAX_SIZE_EAGER_COLLECTION elements that has an operand other than a set
    // literal. Any other finite union is evaluated to a set literal.
    collection: {
      isEnumerable: enumerableFromAllSources,
      // Kleene OR over the members: any `true` → `true`, all `false` →
      // `false`, otherwise `undefined` (an indeterminate member test must
      // not collapse to a definitive `false`).
      contains: (col, x) =>
        isFunction(col)
          ? kleeneOr(col.ops.map((op) => op.contains(x)))
          : undefined,
      // A draw (an element that is not `isMergeable()`) is counted even
      // when an earlier operand holds the same tree: the two are two draws,
      // as in the evaluated union.
      count: (col) =>
        countMatchingUnion(
          col,
          (elem, seen) =>
            !isMergeable(elem) || seen.every((e) => !e.contains(elem))
        ),
      // A union is empty iff every operand is empty (Kleene AND).
      isEmpty: (col) =>
        isFunction(col)
          ? kleeneAnd(col.ops.map((op) => op.isEmptyCollection))
          : undefined,
      // A union is finite iff every operand is finite (Kleene AND).
      isFinite: (col) =>
        isFunction(col)
          ? kleeneAnd(col.ops.map((op) => op.isFiniteCollection))
          : undefined,
      iterator: unionIterator,
    },
  },

  SetMinus: {
    examples: ['SetMinus(Set(1, 2, 3, 4), 2, 4)'],
    wikidata: 'Q18192442',
    // An absent first operand (`Missing`, or a restricted set whose
    // condition is false) makes the result `Missing`, as a collection
    // operator over an absent collection does (user decision 2026-09-26).
    // A restricted first operand whose condition is not decided moves out of
    // the application. Declared because the removed values are `value`,
    // which the default policy does not read as a collection. Only the first
    // operand strips `missing`: an absent removed value is still refused.
    missingBehavior: 'propagate',
    missingStrip: [0],
    threadsConditionals: [0],
    signature: '(set<any>, value*) -> set',
    parameters: [
      {
        description: 'The set to remove elements from.',
        sample: 'Set(1, 2, 3, 4)',
      },
      {
        description:
          'A value to remove, or a collection whose elements are removed; a string is removed as one value.',
        sample: '2',
      },
    ],
    type: (ops, context) => setOperationResultType(ops, 'first', context),
    description:
      'Return the set difference between the first set and subsequent values.',
    canonical: (args, { engine: ce }) => {
      // Label tolerance (`G \setminus H`, `G \setminus \{e\}`): without
      // this handler, generic signature validation rejects a label first
      // operand (e.g. `G`, the gravitational constant, types real).
      // Validate against the signature of the live definition, not a copy
      // of its text: a host that redeclares `SetMinus` with a wider
      // signature and this handler must get the wider validation.
      const op = declaredOperator(ce, 'SetMinus');
      if (op === undefined) return ce._fn('SetMinus', args);
      return ce._fn(
        'SetMinus',
        validateSetArguments(ce, args, op.signature.type, (i) =>
          op.stripsMissingAt(i)
        )
      );
    },
    evaluate: setMinus,
    collection: {
      // The difference can be walked only when each exclusion that the walk
      // meets is decided (`differenceIsEnumerable`). An exclusion operand
      // whose memberships cannot be decided (`Integers` for a symbol, a
      // collection whose elements cannot be computed) makes the walk give
      // wrong elements, so the difference is then not walkable.
      isEnumerable: (expr) => differenceIsEnumerable(expr, setMinusExcludes),
      // Three-valued: `x ∈ col ∧ ¬excluded(v1, x) ∧ …` with Kleene
      // combination (mirrors the `membershipKleene` SetMinus decomposition).
      contains: (expr, x) => {
        if (!isFunction(expr)) return undefined;
        const [col, ...values] = expr.ops;
        return kleeneAnd([
          col.contains(x),
          ...values.map((val) =>
            kleeneNot(isExcludedByKleene(expr.engine, val, x))
          ),
        ]);
      },
      count: (expr) => differenceCount(expr, setMinusExcludes),
      // Finite when the first set is finite, whatever the removed values are.
      isFinite: (expr) => {
        if (!isFunction(expr)) return undefined;
        if (expr.ops[0]?.isFiniteCollection === true) return true;
        const count = differenceCount(expr, setMinusExcludes);
        return count === undefined ? undefined : Number.isFinite(count);
      },
      iterator: setMinusIterator,
    },
  },
  SymmetricDifference: {
    examples: ['SymmetricDifference(Set(1, 2, 3), Set(2, 3, 4))'],
    // symmetric difference = disjunctive union  (circled minus)
    /* = Union(Complement(a, b), Complement(b, a) */
    /* Corresponds to XOR in boolean logic */
    wikidata: 'Q1147242',
    signature: '(set<any>, set<any>) -> set',
    parameters: [
      { description: 'The first set.', sample: 'Set(1, 2, 3)' },
      {
        description:
          'The second set; the order of the two sets does not change the result.',
        sample: 'Set(2, 3, 4)',
      },
    ],
    type: (ops, context) => setOperationResultType(ops, 'all', context),
    description:
      'Return the symmetric difference of two sets (elements in either set but not both).',
    evaluate: symmetricDifference,
    collection: {
      isEnumerable: symmetricDifferenceIsEnumerable,
      // Three-valued XOR: decided only when both member tests are decided.
      contains: (expr, x) => {
        if (!isFunction(expr)) return undefined;
        const [a, b] = expr.ops;
        const inA = a.contains(x);
        const inB = b.contains(x);
        if (inA === undefined || inB === undefined) return undefined;
        return inA !== inB;
      },
      count: symmetricDifferenceCount,
      // Finite when both operands are finite, and infinite when exactly one
      // of them is infinite.
      isFinite: (expr) => {
        if (!isFunction(expr)) return undefined;
        const [a, b] = expr.ops;
        const aFinite = a?.isFiniteCollection;
        const bFinite = b?.isFiniteCollection;
        if (aFinite === true && bFinite === true) return true;
        if (aFinite === undefined || bFinite === undefined) return undefined;
        return aFinite === bFinite ? undefined : false;
      },
      iterator: symmetricDifferenceIterator,
    },
  },
};

/**
 * Is `lhs` ⊆ `rhs` (strictly, if `strict`)? `undefined` when undecided.
 *
 * `subsetOf()` answers `receiver ⊆ argument`, so the dispatch is on `lhs`, the
 * candidate SUBSET. That is the direction the public method documents
 * (`Expression.subsetOf`, `types-expression.ts`) and the one the handlers
 * implement.
 */
function subset(
  lhs: Expression,
  rhs: Expression,
  strict = true
): boolean | undefined {
  for (const op of [lhs, rhs]) {
    if (op.isCollection) continue;
    // `isCollection` is also `false` for a symbol DECLARED with a collection
    // type and not yet assigned, and for an inert set-valued shell. Answering
    // `False` for those would be a claim that a later assignment contradicts,
    // so only an operand whose TYPE rules out a collection is a definitive
    // `false`.
    return typesOverlap(op.type.type, 'collection') ? undefined : false;
  }
  return lhs.subsetOf(rhs, strict);
}

/**
 * Evaluate a set-relation chain: `Subset(A, B, C)` is `A ⊂ B` and `B ⊂ C`.
 * The verdict is the Kleene conjunction of the adjacent pairs, so one
 * `false` pair decides the chain and an undecided pair leaves it symbolic.
 * With `reversed`, each pair is tested the other way round (`Superset`).
 * A single operand is an incomplete relation: `undefined`, so the call
 * stays symbolic rather than answering for a relation it cannot test.
 */
function subsetChain(
  ops: ReadonlyArray<Expression>,
  strict: boolean,
  reversed = false
): boolean | undefined {
  if (ops.length < 2) return undefined;
  // An operand with an effect is read by one walk. When its walk misses an
  // element, the operand is tested as it is: a membership can be decided
  // without that element.
  ops = ops.map((op) => {
    const walks = incompleteWalkCount();
    const listed = collectionOfOneWalk(op);
    if (listed === undefined) takeBackIncompleteWalks(walks);
    return listed ?? op;
  });
  const pairs: (boolean | undefined)[] = [];
  for (let i = 0; i + 1 < ops.length; i++) {
    const [lhs, rhs] = reversed ? [ops[i + 1], ops[i]] : [ops[i], ops[i + 1]];
    pairs.push(subset(lhs, rhs, strict));
  }
  return kleeneAnd(pairs);
}

/**
 * The operands `ops` of a set operation, each one that has an effect read by
 * one walk (`collectionOfOneWalk()`): the operation reads the elements, the
 * count and the emptiness of an operand and tests memberships in it, and each
 * of these reads would call the condition of a `Filter` again.
 *
 * The answer is the error of the first failed cell (an element that is, or
 * holds, an `Error`) when an operand has one. The elements of the result of
 * `Union`, `Intersection`, `SetMinus` and `SymmetricDifference` depend on
 * whether a failed cell is the same as another element, which depends on its
 * value: `Union({1, <error>}, {2})` is the error, as `Unique([1, <error>])` is.
 *
 * The answer is `undefined` when the walk of an operand stopped before its end:
 * the operation then stays unevaluated.
 */
function readOperands(
  ops: ReadonlyArray<Expression>
): ReadonlyArray<Expression> | Expression | undefined {
  // An operand whose walk stopped early does not hide a definite error in a
  // later operand.
  let incomplete = false;
  const result: Expression[] = [];
  for (const op of ops) {
    const listed = collectionOfOneWalk(op);
    // An operand that is not listed can hold a definite error too.
    const failed = firstFailedElementError(listed ?? op);
    if (failed !== undefined && failed !== 'incomplete') return failed;
    if (listed === undefined || failed === 'incomplete') incomplete = true;
    else result.push(listed);
  }
  return incomplete ? undefined : result;
}

function union(
  ops: ReadonlyArray<Expression>,
  { engine: ce }: { engine: ComputeEngine }
): Expression | undefined {
  const read = readOperands(ops);
  if (read === undefined || isExpression(read)) return read;
  ops = read;
  // ops should be collections. Keep set-/collection-VALUED operands as sets —
  // including inert set-valued shells whose `isCollection` is false because
  // they carry no collection handler (e.g. `Interior(D)`, a Fungrim
  // member-guard set): wrapping such an operand in `Set([op])` would collapse
  // the whole set into a single literal element (SYM P3-10). Only a genuine
  // scalar (neither a collection nor set-typed) is promoted to a singleton set.
  //
  // The type test is `collection`, not `set`: a symbol declared `list<number>`
  // with no value yet is collection-SHAPED, so promoting it committed the same
  // collapse — `Union(L, Set(1))` answered `Set(L, 1)`, with `L` as a single
  // ELEMENT, where the assigned `L := [5]` gives `Set(5, 1)`. Widening to
  // `collection` subsumes the `set` case (a set is a collection) and leaves
  // such an operand unwrapped, so the finiteness gate below keeps the whole
  // `Union` symbolic until the value arrives.
  let xs = ops.map((op) =>
    op.isCollection ||
    op.type.matches('collection<any>') ||
    // `x * [5, 6]` with `x: any` is a list, whatever its type is.
    isListValued(op)
      ? op
      : ce.function('Set', [op])
  );

  // A Set literal can only be folded when every operand is a FINITE,
  // enumerable collection. If any operand is infinite (Integers, Interval) or
  // non-enumerable (an inert set shell, a set-builder), keep the union
  // symbolic so the set-valued operand is preserved structurally rather than
  // dropped or collapsed into a literal element (SYM P3-10).
  if (!xs.every((op) => isWalkableFiniteCollection(op)))
    return ce._fn('Union', xs);

  // The value of a local can be a held union. Its operands are taken instead:
  // a loop that adds an element to a local (`s = union(s, set(m))`) would
  // otherwise nest one union in another at each step, and the time to walk
  // or count them grows with a power of the depth.
  // An empty operand (the symbol `EmptySet`) adds nothing.
  xs = xs
    .flatMap((op) => (isFunction(op, 'Union') ? op.ops : [op]))
    .filter((op) => op.isEmptyCollection !== true);

  // The elements of a set literal are already in memory, so a union of set
  // literals is a set literal at any size. A union with another operand (a
  // range, a list) and more than `MAX_SIZE_EAGER_COLLECTION` elements is held,
  // with its set literals joined into one. A count that is not a safe integer
  // (a `bigint`) is far above the limit.
  const literals = xs.filter((op) => isFunction(op, 'Set'));
  if (
    literals.length < xs.length &&
    (xs.some((op) => typeof op.count === 'bigint') ||
      xs.reduce((acc, op) => acc + (smallCount(op) ?? 0), 0) >
        MAX_SIZE_EAGER_COLLECTION)
  ) {
    if (literals.length < 2) return ce._fn('Union', xs);
    const joined = literalSet(ce, distinctElements(literals));
    const at = xs.indexOf(literals[0]);
    return ce._fn(
      'Union',
      xs.flatMap((op, i) =>
        i === at ? [joined] : isFunction(op, 'Set') ? [] : [op]
      )
    );
  }

  const elements = distinctElements(xs);
  if (elements.length === 0) return ce.symbol('EmptySet');
  return literalSet(ce, elements);
}

/** The elements of the finite collections `xs`, each one once. */
function distinctElements(xs: ReadonlyArray<Expression>): Expression[] {
  // Keep only unique elements (`isSameValue()`). Two `isSame` elements
  // always have the same hash, so an element is compared only with the
  // elements already kept that have its hash. Two elements with a known
  // effect (`Random()`, a call of a function declared with the `random`
  // effect) are two draws, not one value, so both are kept
  // (`isMergeable()`). Such an element is kept without entering the
  // buckets, so a long run of the same draw does not make each later
  // element scan a long bucket.
  const elements: Expression[] = [];
  const kept = new Map<number, Expression[]>();
  for (const op of xs) {
    for (const elem of op.each()) {
      if (!isMergeable(elem)) {
        elements.push(elem);
        continue;
      }
      const bucket = kept.get(elem.hash);
      if (bucket === undefined) kept.set(elem.hash, [elem]);
      else if (bucket.some((e) => isSameValue(e, elem))) continue;
      else bucket.push(elem);
      elements.push(elem);
    }
  }
  return elements;
}

/**
 * The literal set of `elements`, which hold no two `isSame` elements except
 * draws (two elements that are not `isMergeable()`, each kept), stored
 * in the canonical order as the canonical `Set` handler stores them
 * (`sortSetElements`). The operands of `Union`, `Intersection`, `SetMinus`
 * and `SymmetricDifference` can be lists, and their results are built from
 * parts, so the elements arrive in an order that depends on the written
 * operands. A two-element set with an `Element` or `Condition` operand keeps
 * its order, as in the canonical handler (`isUnorderedSet`).
 */
function literalSet(
  ce: ComputeEngine,
  elements: ReadonlyArray<Expression>
): Expression {
  return ce._fn(
    'Set',
    isUnorderedSet('Set', elements) ? sortSetElements(elements) : elements
  );
}

function intersection(
  ops: ReadonlyArray<Expression>,
  { engine: ce }: { engine: ComputeEngine }
): Expression | undefined {
  const read = readOperands(ops);
  if (read === undefined || isExpression(read)) return read;
  ops = read;
  // Stay symbolic unless every operand is a collection and one operand is
  // finite and enumerable (see below). Folding unknown symbols or tolerated
  // label operands (`H \cap K`, `AC \cap BD`) to literal elements produced
  // a spurious `EmptySet`.
  // A single operand is that collection as a set. A set-shaped operand
  // needs no enumeration or dedup — return it directly (what lets
  // `Intersection(Integers)` evaluate to `Integers`). A finite non-set
  // collection falls through to the dedup path below; an infinite non-set
  // collection stays symbolic.
  if (ops.length === 1 && ops[0].type.matches('set<any>')) return ops[0];

  // An empty operand decides the answer before any membership is asked: the
  // intersection is empty whatever the other operands are, also when an
  // operand is a set with no value (`Intersection(A, EmptySet)`).
  if (
    ops.some((op) => op.isEmptyCollection === true) &&
    ops.every((op) => op.isCollection || isValuelessCollectionTyped(op))
  )
    return ce.symbol('EmptySet');

  if (!ops.every((op) => op.isCollection)) return undefined;

  // Walk a finite operand whose elements can be computed: the first operand
  // if it is one, otherwise the smallest one. With no such operand, stay
  // unevaluated (`Intersection(Integers, Interval(0, 3))`). Both operand
  // orders give the same answer: `Intersection(Integers, Set(1, 2))` and
  // `Intersection(Set(1, 2), Integers)` are both `Set(1, 2)`.
  const walked = isWalkableFiniteCollection(ops[0])
    ? ops[0]
    : smallestWalkableOperand(ops);
  if (walked === undefined) return undefined;
  if ((walked.count ?? Infinity) > MAX_SIZE_EAGER_COLLECTION) return undefined;

  // Keep the elements that every other operand contains (`memberOf`). An
  // undecided membership in another finite set whose elements can be walked
  // drops the element, so different symbols are different elements:
  // `Intersection(Set(a, b), Set(b, c))` is `Set(b)`. An undecided
  // membership in an infinite operand, or in an operand whose elements cannot
  // be computed, is not an absence: `x` may be an integer, so
  // `Intersection(Set(1, x), Integers)` stays unevaluated. A decided
  // membership in such an operand is used: an integer is not an element of
  // `QuotientRing(Integers, 5)`, so `Intersection(Set(1),
  // QuotientRing(Integers, 5))` is `EmptySet`.
  const others = ops.filter((op) => op !== walked);
  const elements: Expression[] = [];
  for (const element of walked.each()) {
    let inAll: boolean | undefined = true;
    for (const op of others) {
      const member = memberOf(op, element);
      if (member === false) {
        inAll = false;
        break;
      }
      if (member === undefined) inAll = undefined;
    }
    if (inAll === undefined) return undefined;
    if (inAll) elements.push(element);
  }

  // Preserve set semantics of the result: dedup (the walked operand may be a
  // list with repeated elements). Two draws (elements that are not
  // `isMergeable()`) are both kept. The membership test above is still
  // structural: it finds a draw of the walked operand in another operand
  // that holds the same tree, as `Element` does (`docs/ERROR-MODEL.md`,
  // "Search is structural"), so `Intersection(List(r(t), r(t)),
  // Set(r(t), 2))` keeps both draws of the list.
  const unique: Expression[] = [];
  const keptUnique = new Map<number, Expression[]>();
  for (const elem of elements)
    pushDistinct(unique, keptUnique, elem, isMergeable);

  if (unique.length === 0) return ce.symbol('EmptySet');
  return literalSet(ce, unique);
}

/**
 * A *label operand*: a symbol conventionally naming a geometric object or a
 * group — a single letter, optionally subscripted or primed (`G`, `K_a`,
 * `C_1`, `B'`) — or an implicit product of such symbols (`AC`, `xH`,
 * `CC_1`). Set operations tolerate these where a set is expected so that
 * olympiad geometry (`P = AC \cap BD`) and group theory
 * (`x \in G \setminus H`) stay inert instead of flagging
 * `incompatible-type`. A *bare* operand must start with an uppercase letter
 * (`G`, `K_a`); inside a product any single-letter symbols qualify (`xH`).
 */
// Some single-letter glyphs bind to well-known constants at parse time
// (`G` → CatalanConstant, `e` → ExponentialE, `i` → ImaginaryUnit). In a
// label context those glyphs still name points or groups, so map the
// constant back to its glyph for the label test.
const CONSTANT_GLYPHS: Record<string, string> = {
  CatalanConstant: 'G',
  ExponentialE: 'e',
  ImaginaryUnit: 'i',
};

function labelSymbolName(x: Expression): string | null {
  if (isFunction(x) && x.operator === 'Prime') return labelSymbolName(x.ops[0]);
  const s = sym(x);
  if (!s) return null;
  const glyph = CONSTANT_GLYPHS[s];
  if (glyph !== undefined) return glyph;
  return /^[a-zA-Z](_.*)?$/.test(s) ? s : null;
}

function isLabelOperand(expr: Expression): boolean {
  if (
    isFunction(expr) &&
    (expr.operator === 'Multiply' || expr.operator === 'InvisibleOperator')
  ) {
    // A product label needs at least one uppercase letter (`AC`, `xH`,
    // `CC_1`): an all-lowercase run such as `kstr` is a genuine type error
    // (see tier4-structural.test.ts), not a geometry/group label.
    const names = expr.ops.map(labelSymbolName);
    return (
      expr.ops.length >= 2 &&
      names.every((n) => n !== null) &&
      names.some((n) => /^[A-Z]/.test(n!))
    );
  }
  const name = labelSymbolName(expr);
  return name !== null && /^[A-Z]/.test(name);
}

/** Validate `args` against `signature`, but keep label operands (see
 * `isLabelOperand`) as-is where validation flagged them. */
function validateSetArguments(
  ce: ComputeEngine,
  args: ReadonlyArray<Expression>,
  signature: string | Type,
  /** The positions where an absent operand (`Missing`) is admitted: the
   * operator propagates absence there, and the evaluation answers
   * `Missing`. */
  stripMissing?: (index: number) => boolean
): ReadonlyArray<Expression> {
  const validated = validateArguments(
    ce,
    args,
    typeof signature === 'string' ? parseType(signature) : signature,
    false,
    false,
    stripMissing
  );
  if (!validated) return args;
  return validated.map((v, i) =>
    !v.isValid && isLabelOperand(args[i]) ? args[i] : v
  );
}

/**
 * The exclusion test of the `SetMinus.contains` handler: `true` when `x` is definitely excluded by the operand, `false`
 * when definitely not, `undefined` when indeterminate.
 */
function isExcludedByKleene(
  ce: ComputeEngine,
  val: Expression,
  x: Expression
): boolean | undefined {
  // Text is atomic — see `setMinusExcludes`, whose rule this mirrors: a
  // string operand excludes itself as a value, never its characters as
  // members.
  if (val.isCollection && !isTextAtom(val)) return val.contains(x);
  // A valueless collection-typed operand excludes its MEMBERS, which are not
  // knowable yet — so the answer is UNDECIDED, not the scalar disequality
  // below. Falling through asked `x = L` where the question is `x ∈ L`; both
  // happen to be undecided for a free `L` today, so this arm currently only
  // corrects the REASON rather than the verdict. Stating it explicitly keeps
  // the three `SetMinus` exclusion rules (this one, `setMinus`'s eager fold,
  // and the `membershipKleene` query decomposition) on one rule: a partial fix
  // reopens the hole on whichever route was left behind, and `notEqualKleene`
  // growing stronger on free variables would turn this into a wrong verdict.
  if (isValuelessCollectionTyped(val)) return undefined;
  // Scalar exclusion: `x` is excluded iff `x = val`
  return kleeneNot(notEqualKleene(ce, x, val));
}

/**
 * Three-valued disequality `x ≠ e`, used by the `SetMinus` query
 * decomposition (docs/fungrim/FUNGRIM-PLAN-3-ASSUMPTIONS.md §5.1c/§5.1d).
 *
 * - `false` when `x` is (structurally or as a concrete number) equal to `e`;
 * - `true` when concrete numbers differ, or when a `NotEqual(x, e)` fact is
 *   stored in the assumptions DB (read directly from the fact index, so it
 *   works inside `verify()`);
 * - `undefined` otherwise (never a definitive answer for an unconstrained
 *   symbol — design §5.2 invariant).
 */
function notEqualKleene(
  ce: ComputeEngine,
  x: Expression,
  e: Expression
): boolean | undefined {
  if (isSameValue(x, e)) return false;

  // Concrete numbers decide definitively
  if (isNumber(x) && isNumber(e)) {
    const r = x.isEqual(e);
    if (r !== undefined) return !r;
    return undefined;
  }

  // Stored disequality facts for the subject (bare symbol or part term)
  if (hasAssumptions(ce)) {
    const subject = subjectOf(x);
    if (subject !== undefined && factsAreAboutSubject(x)) {
      const facts = getFactIndex(ce).bySubject.get(subjectKey(subject));
      if (facts?.notEqual.some((v) => isSameValue(v, e))) return true;
    }
  }

  return undefined;
}

/**
 * Three-valued bound conjunct for the query-side Range/Interval
 * decomposition (`membershipKleene` step 2b), mirroring `assumeBound`
 * (assume.ts):
 *
 * - finite numeric bound → the corresponding three-valued comparison
 *   (which consults stored bound facts);
 * - infinite bound on its natural side (lower −∞ / upper +∞) → vacuously
 *   satisfied, exactly as the assume side skips it;
 * - infinite bound on the wrong side, or a symbolic bound → indeterminate
 *   (the assume side stores no fact that could entail it).
 */
function boundKleene(
  x: Expression,
  op: 'Less' | 'LessEqual' | 'Greater' | 'GreaterEqual',
  bound: Expression
): boolean | undefined {
  const b = bound.re;
  // Symbolic bound (e.g. Range(1, q − 1)): indeterminate
  if (Number.isNaN(b)) return undefined;
  if (!isFinite(b)) {
    // Lower bound of −∞ / upper bound of +∞: vacuously satisfied
    if (b === -Infinity && (op === 'Greater' || op === 'GreaterEqual'))
      return true;
    if (b === Infinity && (op === 'Less' || op === 'LessEqual')) return true;
    // Degenerate direction (e.g. x ≥ +∞): cannot be decided here
    return undefined;
  }
  // The bound itself, not its double: `2π` is above the double of `2π`.
  if (op === 'Less') return x.isLess(bound);
  if (op === 'LessEqual') return x.isLessEqual(bound);
  if (op === 'Greater') return x.isGreater(bound);
  return x.isGreaterEqual(bound);
}

/**
 * The membership of `ops[0]` in the enclosure `ops[1]`, the evaluated
 * operands of `Element` or `NotElement` (`enclosureContains()`). Under
 * `.N()`, each operand is read by its exact value, as the comparisons of a
 * kind read theirs (`exactValue()`, `kind-compare.ts`): the operand as
 * written (`expression.ops`) is evaluated again without the approximation
 * when that gives the same value (`exactOperandUnderN()`); else its
 * approximated value is used: an effect in the second operand
 * (`Block(Assign(x, 2), …)`) would change what the first one reads again.
 * So `Element(Pi, Enclosure(0, 3.141592653589793)).N()` is `False`, as
 * without `.N()`, where the approximated operands would widen the upper
 * endpoint above π. An `N(...)` written inside an operand keeps its
 * meaning: it is part of the operand as written.
 */
function enclosureMembership(
  ops: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined,
  expression: Expression | undefined
): boolean | undefined {
  let [value, set] = ops;
  if (numericApproximation === true) {
    value = exactOperandUnderN(expression, ops.length, 0) ?? value;
    const exact = exactOperandUnderN(expression, ops.length, 1);
    if (exact !== undefined && isEnclosure(exact)) set = exact;
  }
  return enclosureContains(value, set);
}

/** A membership and the operands that it was decided with. */
type Membership = {
  value: Expression;
  collection: Expression;
  isExact: boolean;
  answer: boolean | undefined;
};

/**
 * The membership of `ops[0]` in `ops[1]`, the evaluated operands of `Element`
 * or `NotElement` (`membershipKleene()`). Under `.N()`, the operands are read
 * exactly where their floats do not decide the answer (`searchExactly()`).
 *
 * Membership does not depend on the order of the elements, so a `Sort` that
 * could not order them (`Sort([3, x, 1])`) is read as its source, also under a
 * `Unique`, as for `Contains`.
 */
function membershipOfOperands(
  ops: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined,
  expression: Expression | undefined
): Membership {
  const source = (collection: Expression): Expression =>
    orderIndependentSource(collection, peekMembershipPreserving);
  const value = ops[0];
  const collection = membershipSource(ops[1], value);
  if (collection === undefined)
    return { value, collection: ops[1], isExact: false, answer: undefined };
  const membership = searchExactly(
    value,
    collection,
    {
      numericApproximation,
      expression,
      count: ops.length,
      positions: [0, 1],
    },
    (x, xs) => membershipKleene(x.engine, x, source(xs)),
    (isMember) => isMember
  );
  return { ...membership, collection: source(membership.collection) };
}

/** The value of a call of `operator` whose membership is not decided:
 * `undefined`, so that the call stays unevaluated, or the call with the exact
 * operands when they left it undecided. The approximated operands could decide
 * it wrongly in a later evaluation. */
function undecidedMembership(
  operator: 'Element' | 'NotElement',
  ops: ReadonlyArray<Expression>,
  membership: Membership
): Expression | undefined {
  const { value, collection } = membership;
  if (!membership.isExact) return undefined;
  return value.engine._fn(operator, [value, collection, ...ops.slice(2)]);
}

/**
 * Three-valued set membership `x ∈ collection`, shared by the
 * `Element`/`NotElement` evaluate handlers (design §5.1c).
 *
 * In order:
 * 1. `SetMinus` queries are decomposed exactly like `SetMinus` assumptions —
 *    `x ∈ SetMinus(S, T)` ⇔ `x ∈ S ∧ x ∉ T` with Kleene combination — instead
 *    of using the generic `contains` handler, which collapses an unknown
 *    base membership to a definitive `false` for symbolic elements.
 * 2. The collection's `contains` handler (concrete membership, unchanged).
 * 3. Type-style membership for type names (e.g. `Element(x, real)`).
 * 4. Primitive number-set symbols mapped to types via `domainToType` — the
 *    query-side mirror of the assume-side type refinement, so
 *    `Element(z, ComplexNumbers)` verifies after the same assumption.
 * 5. Stored membership/exclusion facts, matched exactly (`isSame`).
 *
 * Returns `undefined` when membership is indeterminate (design §5.2).
 *
 * Before these steps: an element that holds a conditional value (a restriction,
 * `Which`) whose condition is not decided is indeterminate. The
 * `Element`/`NotElement` call then stays unevaluated and gives the correct
 * answer once the condition is decided. Before this rule, the `contains`
 * handler compared the restriction node itself with the elements, so
 * `Element(2{c}, [1, 2])` was `False`, and stayed `False` after `c` became
 * true (user decision 2026-09-26: an undecided restricted value is held).
 */
function membershipKleene(
  ce: ComputeEngine,
  x: Expression,
  collection: Expression,
  depth = 0
): boolean | undefined {
  if (depth > 4) return undefined;
  if (holdsConditionalValue(x)) return undefined;

  // 1. SetMinus query decomposition (signature is `(set, value*)`: trailing
  //    operands exclude their members when they are collections, themselves
  //    otherwise — mirroring `setMinusExcludes`)
  if (isFunction(collection, 'SetMinus') && collection.nops >= 1) {
    const [base, ...excluded] = collection.ops;
    let result = membershipKleene(ce, x, base, depth + 1);
    if (result === false) return false;
    for (const val of excluded) {
      let conjunct: boolean | undefined;
      if (isFunction(val, 'Set')) {
        // Finite exclusion set: a disequality conjunct per element
        conjunct = true;
        for (const e of val.ops) {
          const ne = notEqualKleene(ce, x, e);
          if (ne === false) return false;
          if (ne === undefined) conjunct = undefined;
        }
      } else if (val.isCollection) {
        // Non-finite exclusion: `x ∉ val`
        const m = membershipKleene(ce, x, val, depth + 1);
        conjunct = m === undefined ? undefined : !m;
      } else if (isValuelessCollectionTyped(val)) {
        // Third copy of the exclusion rule (see `isExcludedByKleene` and the
        // eager fold in `setMinus`): a valueless collection-typed operand
        // excludes its unknown MEMBERS, so the conjunct is undecided rather
        // than the scalar disequality below.
        conjunct = undefined;
      } else {
        conjunct = notEqualKleene(ce, x, val);
      }
      if (conjunct === false) return false;
      if (conjunct === undefined) result = undefined;
    }
    return result;
  }

  // 2. The collection's `contains` handler
  if (typeof collection.contains === 'function') {
    const result = collection.contains(x);
    if (result === true) return true;
    // Not found as written. When an unknown could still make an element
    // equal to `x` (`x ∈ [1, 2]` with `x` free), the answer is not settled
    // yet: the checks below may still decide it, otherwise it stays open.
    if (result === false && !searchMayStillMatch(collection, x)) return false;
  }

  // 2b. Range/Interval queries with a symbolic element: mirror the
  // assume-side decomposition (`assumeElementOfSet` cases 2 & 3, design
  // §3.2/§5.1c) — a type conjunct plus one bound conjunct per finite
  // numeric endpoint, with infinite endpoints skipped exactly as
  // `assumeBound` skips them. Facts stored decomposed thus answer queries
  // decomposed. Symbolic endpoints yield an indeterminate conjunct (the
  // assume side drops them, so no stored fact can entail the bound).
  if (isFunction(collection, 'Range') && collection.nops >= 2) {
    let [lo, hi] = collection.ops;
    const step = collection.ops[2];
    if (step !== undefined && step.isSame(-1)) [lo, hi] = [hi, lo];
    // A range with no step counts down when `hi < lo`: `Range(0, -3)` holds
    // `-2`. Its bounds are swapped when it counts down, and the range is not
    // decomposed when its direction is not known (`Range(0, a)`).
    // When `hi = lo`, both directions give the same range.
    let ordered = true;
    if (step === undefined) {
      if (hi.isLessEqual(lo) === true) [lo, hi] = [hi, lo];
      else if (lo.isLessEqual(hi) !== true) ordered = false;
    }
    // Non-unit steps do not decompose (assume keeps only the type there)
    if (ordered && (step === undefined || step.isSame(1) || step.isSame(-1))) {
      // An integer between the bounds is an element only when the range
      // starts at an integer: `Range(0.5, -1.5)` holds only `0.5`, `-0.5`
      // and `-1.5`. A bound out of range decides `False` on any grid.
      const [start, end] = collection.ops;
      const anchor = start.isFinite === false ? end : start;
      const r = kleeneAnd([
        anchor.isInteger === true && typeWithFacts(x).matches('integer')
          ? true
          : undefined,
        boundKleene(x, 'GreaterEqual', lo),
        boundKleene(x, 'LessEqual', hi),
      ]);
      if (r !== undefined) return r;
    }
  }

  if (isFunction(collection, 'Interval') && collection.nops === 2) {
    let [lo, hi] = collection.ops;
    let loStrict = false;
    let hiStrict = false;
    if (isFunction(lo, 'Open')) {
      loStrict = true;
      lo = lo.op1;
    }
    if (isFunction(hi, 'Open')) {
      hiStrict = true;
      hi = hi.op1;
    }
    const r = kleeneAnd([
      typeWithFacts(x).matches('real') ? true : undefined,
      boundKleene(x, loStrict ? 'Greater' : 'GreaterEqual', lo),
      boundKleene(x, hiStrict ? 'Less' : 'LessEqual', hi),
    ]);
    if (r !== undefined) return r;
  }

  const typeName = sym(collection);
  if (typeName) {
    // 3. Type-style membership, e.g. Element(x, real)
    try {
      const type = ce.type(typeName);
      if (!type.isUnknown) {
        // Three-valued: in particular, a concrete number literal whose type
        // overlaps but does not match is definitively excluded (e.g.
        // `Element(2.5, integer)` → False, even though
        // `rational ∩ integer` is non-empty), while a symbol of
        // overlapping type stays indeterminate (falls through).
        const r = typeMembership(x, type.type);
        if (r !== undefined) return r;
      }
    } catch {
      // If type parsing fails (e.g., "Booleans" is not a valid type),
      // fall through
    }

    // 4. Primitive number-set symbols map to types (query-side mirror of
    //    the assume-side refinement)
    const domType = domainToType(collection);
    if (domType !== 'unknown') {
      const r = typeMembership(x, domType);
      if (r !== undefined) return r;
    }
  }

  // 5. Stored membership/exclusion facts, matched exactly (design §5.1c).
  // The facts are found by the names of the symbols of `x`, so they are
  // read only when they are about the definitions that these symbols read.
  if (hasAssumptions(ce) && factsAreAboutSymbolsOf(x)) {
    const xSymbol = sym(x);
    if (xSymbol) {
      const facts = getFactIndex(ce).membership.get(xSymbol);
      if (facts) {
        if (facts.in.some((s) => isSameValue(s, collection))) return true;
        if (facts.notIn.some((s) => isSameValue(s, collection))) return false;
        // A range that holds no integer excludes each number set of
        // integers: after `x ∈ Range(0.5, 2.5)`, `x ∈ Integers` is false.
        // Only a named set: a query range admits a value within the
        // tolerance of its grid (`Range(0, 1e12, 1e12)` admits `0.5`).
        if (
          isSymbol(collection) &&
          membershipType(collection) === 'integer' &&
          facts.in.some(rangeHoldsNoInteger)
        )
          return false;
      }
    } else {
      // Compound subject (e.g. `NotElement(1 + ℓ + iη, NonPositiveIntegers)`
      // guards): the fact index is keyed by bare symbols, so match stored
      // Element/NotElement facts verbatim against the assumptions DB.
      // `x` reaches this point evaluated, while stored facts are canonical
      // but unevaluated — also compare the evaluated fact subject (cheap:
      // only for facts whose set already matches).
      for (const [fact, records] of contextAssumptions(ce)) {
        if (!isFactTrue(records) || !isFunction(fact)) continue;
        if (fact.operator !== 'Element' && fact.operator !== 'NotElement')
          continue;
        if (fact.nops !== 2) continue;
        if (!isSameValue(fact.op2, collection)) continue;
        if (!isSameValue(fact.op1, x) && !isSameValue(fact.op1.evaluate(), x))
          continue;
        return fact.operator === 'Element';
      }
    }
  }

  return undefined;
}

/** True when `set` is a `Range` that holds no integer: a numeric start that
 * is not an integer and an integer step (`Range(0.5, 2.5)` holds `0.5`,
 * `1.5`, `2.5`). An element is `start + k·step`, so it is not an integer
 * either. The elements are machine numbers, and the rounding of `start +
 * k·step` is at most `|v|·2⁻⁵³`, so the rule holds only when each element
 * (between the start and the end) is too small for the rounding to reach an
 * integer: `Range(0.5, 1e16, 1e16)` holds `1e16`. The `contains` handler of
 * `Range` also admits a value whose grid coordinate `(v − start)/step` is
 * within the engine tolerance of an integer, so the start must be farther
 * than that from each integer: `Range(1e-12, 2)` admits `1`. An infinite or a
 * symbolic bound proves nothing. */
function rangeHoldsNoInteger(set: Expression): boolean {
  if (!isFunction(set, 'Range') || set.nops < 2) return false;
  const [start, end, step] = set.ops;
  if (start.isInteger !== false) return false;
  if (step !== undefined && step.isInteger !== true) return false;
  const lo = start.re;
  const hi = end.re;
  const by = step === undefined ? 1 : Math.abs(step.re);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return false;
  if (!Number.isFinite(by) || by === 0) return false;
  if (start.im !== 0 || end.im !== 0) return false;
  // The distance from the start to the nearest integer. For an integer `n`,
  // the grid coordinate of `n` is at least `gap/by` from an integer.
  const gap = Math.abs(lo - Math.round(lo));
  if (gap <= 2 * set.engine.tolerance * by) return false;
  return Math.max(Math.abs(lo), Math.abs(hi)) < gap * 2 ** 52;
}

function setMinus(
  ops: ReadonlyArray<Expression>,
  { engine: ce }: { engine: ComputeEngine }
): Expression | undefined {
  const read = readOperands(ops);
  if (read === undefined || isExpression(read)) return read;
  ops = read;
  // Compute the difference only when the source collection is finite and
  // enumerable; otherwise stay symbolic — the `contains`/iterator handlers
  // provide the semantics for infinite sets (e.g. SetMinus(ComplexNumbers, {0})).
  const [col, ...values] = ops;
  if (!col || !isWalkableFiniteCollection(col)) return undefined;

  // An empty source is empty whatever is removed from it, also when a
  // removed operand is a set with no value (`SetMinus(EmptySet, A)`).
  if (col.isEmptyCollection === true) return ce.symbol('EmptySet');

  // An exclusion operand that is DEFINITELY collection-typed but carries no
  // value — a symbol declared `list<number>`, or a call whose head returns one
  // — excludes its MEMBERS, and they are not knowable yet. Such an operand is
  // not a collection value, so `setMinusExcludes` would compare it as a value
  // (`val.isSame(element)`, always false here): every element would survive,
  // and the fold would commit a set that the same expression contradicts once
  // the symbol is assigned:
  // `Element(1, SetMinus(Set(1,2), L))` answered `True`, and `False` once
  // `L := [1]`. INVERTING a membership answer is the worst shape this can
  // take, because a wrong `True` feeds assumption discharge. Stay symbolic;
  // the `contains`/iterator handlers answer once `L` has a value.
  if (values.some(isValuelessCollectionTyped)) return undefined;

  // An element is removed when a value excludes it (`setMinusExcludes`). An
  // undecided membership in a finite set whose elements can be walked keeps
  // the element, so different symbols are different elements:
  // `SetMinus(Set(1, x), Set(1))` is `Set(x)`. An undecided membership in an
  // infinite set (`Integers`), or in a collection whose elements cannot be
  // computed (`QuotientRing(Integers, 5)`, `Range(1, n)`), is not an
  // absence: `x` may be an integer, so `SetMinus(Set(1, x), Integers)` stays
  // unevaluated.
  //
  // A source that is not a set (a symbol that holds a list or a string) can
  // hold the same element twice: keep its first occurrence only, as the
  // iterator and the count of the unevaluated form do (`firstOccurrence`), so
  // that `SetMinus(s)` with `s := "hello"` holds one `l`. Two draws are both
  // kept.
  const isNew = firstOccurrence(col);
  const elements: Expression[] = [];
  for (const element of col.each()) {
    let excluded: boolean | undefined = false;
    for (const val of values) {
      const result = setMinusExcludes(val, element);
      if (result === true) {
        excluded = true;
        break;
      }
      if (result === undefined) excluded = undefined;
    }
    if (excluded === undefined) return undefined;
    if (!excluded && isNew(element)) elements.push(element);
  }

  if (elements.length === 0) return ce.symbol('EmptySet');
  return literalSet(ce, elements);
}

/** `SymmetricDifference(a, b)` = elements in `a` or `b` but not both. Only
 * reduced to a literal `Set` when both operands are finite; otherwise stays
 * symbolic (the `collection` handlers above provide membership/iteration
 * semantics for the unevaluated form). */
function symmetricDifference(
  ops: ReadonlyArray<Expression>,
  { engine: ce }: { engine: ComputeEngine }
): Expression | undefined {
  const read = readOperands(ops);
  if (read === undefined || isExpression(read)) return read;
  ops = read;
  const [a, b] = ops;
  if (!a || !b) return undefined;
  if (!isWalkableFiniteCollection(a) || !isWalkableFiniteCollection(b))
    return undefined;

  const elements: Expression[] = [];
  for (const elem of a.each())
    if (b.contains(elem) !== true) elements.push(elem);
  // Each element of `b` is compared with the elements kept so far: group
  // those by hash, so that only elements with the same hash are compared.
  const kept = new Map<number, Expression[]>();
  for (const e of elements) {
    const bucket = kept.get(e.hash);
    if (bucket === undefined) kept.set(e.hash, [e]);
    else bucket.push(e);
  }
  for (const elem of b.each())
    if (a.contains(elem) !== true)
      pushDistinct(elements, kept, elem, isMergeable);

  if (elements.length === 0) return ce.symbol('EmptySet');
  return literalSet(ce, elements);
}

function imaginaryIterator(
  self: Expression
): Iterator<Expression, undefined, any> {
  const iterator = cantorEnumerateRationals();
  return {
    next: (): IteratorResult<Expression, undefined> => {
      const { value, done } = iterator.next();
      if (done) return { value: undefined, done: true };
      const [n, d] = value;
      return {
        // The exact imaginary number `(n/d)·i`. A `Complex` object would be
        // a float, as it holds two doubles.
        value: self.engine.number(
          self.engine._numericValue({ rational: [0, 1], imRational: [n, d] })
        ),
        done: false,
      };
    },
  };
}

function complexIterator(
  self: Expression
): Iterator<Expression, undefined, any> {
  const iterator = cantorEnumerateComplexNumbers();
  return {
    next: (): IteratorResult<Expression, undefined> => {
      const { value, done } = iterator.next();
      if (done) return { value: undefined, done: true };
      const [re, im] = value;
      return {
        // The exact complex number `re + im·i`, with two rational parts. A
        // `Complex` object would be a float, as it holds two doubles.
        value: self.engine.number(
          self.engine._numericValue({ rational: re, imRational: im })
        ),
        done: false,
      };
    },
  };
}

function* rationalIterator(
  self: Expression,
  options?: { sign?: '+' | '-' | '+-'; includeZero?: boolean }
): Generator<Expression> {
  const signOpt = options?.sign ?? '+-';
  const includeZero = options?.includeZero ?? true;

  const iterator =
    signOpt === '+-'
      ? cantorEnumerateRationals()
      : cantorEnumeratePositiveRationals();

  if (!includeZero) iterator.next();

  for (const value of iterator) {
    if (signOpt === '+-') {
      yield self.engine.number(value);
    } else {
      const sign = signOpt === '-' ? -1 : 1;
      const [n, d] = value;
      yield self.engine.number([sign * n, d]);
    }
  }
}

function* integerIterator(self: Expression): Generator<Expression> {
  for (const n of cantorEnumerateIntegers()) yield self.engine.number(n);
}

function* integerRangeIterator(
  ce: ComputeEngine,
  start: number,
  step: number
): Generator<Expression> {
  let n = start;
  while (true) {
    yield ce.number(n);
    n += step;
  }
}

/** The primes in increasing order, by trial division of each candidate
 * (`isPrime`, `numerics/primes.ts`). Adequate for the lazy uses of `Primes`
 * — a `Filter`, a `First`, a bounded walk — none of which reads far. */
function* primeIterator(ce: ComputeEngine): Generator<Expression> {
  yield ce.number(2);
  for (let n = 3; ; n += 2) if (isPrimeNumber(n)) yield ce.number(n);
}

/**
 * Three-valued membership in `Primes`: decided for an integer literal
 * (`Element(7, Primes)`) and for a value that is not a positive integer at
 * all (a non-integer type, a negative or zero value); indeterminate for a
 * symbol that could be a prime. The primality test is the exact one the
 * `IsPrime` operator uses (`boxed-expression/predicates.ts`), which reads an
 * exact integer as a bigint: the double projection `x.re` rounds an integer
 * above 2^53, and `2^61 - 1` was reported composite through it.
 */
function primeMembership(x: Expression): boolean | undefined {
  if (x.isPositive === false) return false;
  return isPrimeExpression(x);
}

/** The shape `Primes` is included in: every prime is a positive integer. */
const PRIMES_SHAPE: TypeSaturatedSet = {
  elementType: 'integer',
  sign: 'positive',
};

/**
 * `Primes ⊆ other`. Every prime is a positive integer, so `Primes` is
 * included in any set saturated by a type that contains `integer` and a sign
 * that positive values satisfy (`PositiveIntegers`, `Integers`,
 * `RealNumbers`, …) — strictly, since such a set also holds non-primes. A
 * finite set cannot hold every prime. Anything else is undecided.
 */
function primesSubsetOf(
  _self: Expression,
  other: Expression,
  strict: boolean
): boolean | undefined {
  if (isSymbol(other) && other.symbol === 'Primes') return !strict;
  const target = typeSaturatedShape(other);
  if (target === undefined)
    return other.isFiniteCollection === true ? false : undefined;
  return shapeIncludedIn(PRIMES_SHAPE, target);
}

/**
 * The walk of the finite collection `op` when it gives its elements one at a
 * time in the canonical order of the elements of a set (`sortSetElements`):
 * a set literal, a union, and a range of integers, which is walked from its
 * least element. `undefined` for any other collection. A range with a step
 * that is not an integer is one: the canonical order does not put every
 * number in ascending order.
 */
function orderedWalk(op: Expression): Iterable<Expression> | undefined {
  if (isFunction(op, 'Set') || isFunction(op, 'Union')) return op.each();
  if (!isFunction(op, 'Range') || op.nops < 2) return undefined;
  if (!op.ops.every((x) => isNumber(x) && x.isInteger)) return undefined;
  const descends =
    op.nops === 3 ? op.op3.isNegative : op.op2.isLess(op.op1) === true;
  if (!descends) return op.each();
  // The same elements from the last one to the first. The elements of a range
  // with a float operand are rounded above 2^53, so it is not reversed.
  const range = exactArithmeticRange(op, false);
  if (range === undefined) return undefined;
  if (range.n === 0n) return [];
  const ce = op.engine;
  const [start, step] = [range.a[0], range.d[0]];
  const last = start + (range.n - 1n) * step;
  return ce
    ._fn('Range', [ce.number(last), ce.number(start), ce.number(-step)])
    .each();
}

/** The walk of a held union. The elements of a finite union are in the
 *  canonical order, as those of a set literal: the ordered walks of its
 *  operands are merged. An operand with no `orderedWalk()` (a list, a `Map`)
 *  is read whole and sorted before the first element is given. */
function* unionIterator(
  col: Expression
): Generator<Expression, undefined, any> {
  if (!isFunction(col)) return;
  if (col.ops.every(isWalkableFiniteCollection)) {
    const walks = col.ops.map((op, i) => {
      const elements = (orderedWalk(op) ?? sortSetElements([...op.each()]))[
        Symbol.iterator
      ]();
      const next = (): Expression | undefined => {
        const { value, done } = elements.next();
        return done ? undefined : value;
      };
      const isNew = firstOccurrence(op);
      const earlier = col.ops.slice(0, i);
      // As below: an element of an earlier operand is not yielded again. The
      // test is made when the element is the least one, not in `next()`: an
      // operand whose elements are all in an earlier one (`1..n` and `2..n`)
      // would be read whole before the first element is given.
      const isYielded = (elem: Expression): boolean =>
        (!isMergeable(elem) || earlier.every((e) => !e.contains(elem))) &&
        isNew(elem);
      return { next, isYielded, head: next() };
    });
    for (;;) {
      let first: (typeof walks)[number] | undefined;
      for (const walk of walks)
        if (
          walk.head !== undefined &&
          (first === undefined || setElementOrder(walk.head, first.head!) < 0)
        )
          first = walk;
      if (first === undefined) return;
      if (first.isYielded(first.head!)) yield first.head!;
      first.head = first.next();
    }
  }
  const seen: Expression[] = [];
  for (const op of col.ops) {
    // A list operand can hold an element more than one time: it is yielded
    // the first time only.
    const isNew = firstOccurrence(op);
    for (const elem of op.each()) {
      // A draw (an element that is not `isMergeable()`) is yielded even when
      // an earlier operand holds the same tree: the two are two draws, as in
      // the evaluated union.
      if (
        (!isMergeable(elem) || seen.every((e) => !e.contains(elem))) &&
        isNew(elem)
      ) {
        yield elem;
      }
    }
    seen.push(op);
  }
}

// The held forms of `Intersection`, `SetMinus`, `Complement` and
// `SymmetricDifference` are walked by their iterators, and by the `count`
// handlers below. A walk decides, for each element of a walked operand,
// whether the element is in the result. That decision is three-valued
// (`memberOf`, `setMinusExcludes`): when it is undecided, the walk cannot give
// the elements, and the operation reports that it cannot be walked (its
// `isEnumerable` handler answers `false`). An iterator then yields nothing,
// never a part of the elements. An operation whose walk would never end (an
// infinite operand, with no finite operand to walk) cannot be walked either,
// except when every element of the walked operand is in the result.

function* setMinusIterator(
  expr: Expression
): Generator<Expression, undefined, any> {
  yield* differenceIterator(expr, setMinusExcludes);
}

function* complementIterator(
  expr: Expression
): Generator<Expression, undefined, any> {
  yield* differenceIterator(expr, memberOf);
}

function* differenceIterator(
  expr: Expression,
  excludes: (val: Expression, elem: Expression) => boolean | undefined
): Generator<Expression, undefined, any> {
  if (!isFunction(expr) || !differenceIsEnumerable(expr, excludes)) return;
  const [col, ...values] = expr.ops;
  const isNew = firstOccurrence(col);
  for (const elem of col.each()) {
    const keep = notExcluded(values, elem, excludes);
    if (keep === undefined) return;
    if (keep && isNew(elem)) yield elem;
  }
}

function* intersectionIterator(
  expr: Expression
): Generator<Expression, undefined, any> {
  if (!isFunction(expr) || !intersectionIsEnumerable(expr)) return;
  const walked = intersectionWalkedOperand(expr.ops);
  if (walked === undefined) {
    // Every element of an infinite operand that is a subset of every other
    // operand is in the intersection.
    const subset = infiniteSubsetOperand(expr.ops);
    if (subset !== undefined) yield* subset.each();
    return;
  }
  const others = expr.ops.filter((op) => op !== walked);
  const isNew = firstOccurrence(walked);
  const ordered = orderedWalk(walked);
  const kept: Expression[] = [];
  for (const elem of ordered ?? walked.each()) {
    const keep = inEveryOperand(others, elem);
    if (keep === undefined) return;
    if (!keep || !isNew(elem)) continue;
    if (ordered) yield elem;
    else kept.push(elem);
  }
  // The other walks are not in the canonical order.
  yield* sortSetElements(kept);
}

function* symmetricDifferenceIterator(
  expr: Expression
): Generator<Expression, undefined, any> {
  if (!isFunction(expr) || !symmetricDifferenceIsEnumerable(expr)) return;
  const [a, b] = expr.ops;
  // Walk a finite operand first: the walk of an infinite operand never ends,
  // and the elements of the other operand would never come.
  const [first, second] = isWalkableFiniteCollection(a) ? [a, b] : [b, a];
  for (const [from, other] of [
    [first, second],
    [second, first],
  ]) {
    const isNew = firstOccurrence(from);
    for (const elem of from.each()) {
      const member = memberOf(other, elem);
      if (member === undefined) return;
      if (!member && isNew(elem)) yield elem;
    }
  }
}

/**
 * Whether the operand `op` of a set operator contains `elem`, for the walks
 * and the `count` handlers of the set operators.
 *
 * An undecided membership in a finite collection whose elements can be
 * walked (a `Set` literal) is read as "not a member": different symbols are
 * different elements, as in the evaluate handlers of the set operators
 * (`intersection()`, `setMinus()`, `symmetricDifference()`). For any other
 * operand (an infinite set such as `Integers`, a collection whose elements
 * cannot be computed, a held set operation that cannot be walked), an
 * undecided membership stays `undefined`.
 */
function memberOf(op: Expression, elem: Expression): boolean | undefined {
  const result = op.contains(elem);
  if (result !== undefined) return result;
  return isWalkableFiniteCollection(op) ? false : undefined;
}

/**
 * True when every membership test against `op` is decided (see `memberOf`):
 * `op` is a finite collection whose elements can be walked.
 */
function decidesMembership(op: Expression): boolean {
  return isWalkableFiniteCollection(op);
}

/** Three-valued: is `elem` in every operand of `ops`? */
function inEveryOperand(
  ops: ReadonlyArray<Expression>,
  elem: Expression
): boolean | undefined {
  let result: boolean | undefined = true;
  for (const op of ops) {
    const member = memberOf(op, elem);
    if (member === false) return false;
    if (member === undefined) result = undefined;
  }
  return result;
}

/** Three-valued: does no value of `values` exclude `elem`? */
function notExcluded(
  values: ReadonlyArray<Expression>,
  elem: Expression,
  excludes: (val: Expression, elem: Expression) => boolean | undefined
): boolean | undefined {
  let result: boolean | undefined = true;
  for (const val of values) {
    const excluded = excludes(val, elem);
    if (excluded === true) return false;
    if (excluded === undefined) result = undefined;
  }
  return result;
}

/**
 * A test that is true the first time it sees an element of the walk of
 * `op`, and false when it sees the same element again. A set and a `Range`
 * cannot hold the same element two times, so for them every element is new
 * and nothing is kept. A list operand (`Intersection` accepts one) can. The
 * elements are grouped by their hash, so that the test is linear. Call the
 * test only for the elements that the walk keeps, so that only those are
 * stored. A draw (an element that is not `isMergeable()`, such as a call of a
 * function declared with the `random` effect) is always new and is not
 * stored: two occurrences of it are two draws, not one value.
 */
function firstOccurrence(op: Expression): (elem: Expression) => boolean {
  if (op.type.matches('set<any>') || op.operator === 'Range') return () => true;
  const seen = new Map<number, Expression[]>();
  return (elem) => {
    if (!isMergeable(elem)) return true;
    const bucket = seen.get(elem.hash);
    if (bucket?.some((x) => isSameValue(x, elem))) return false;
    if (bucket) bucket.push(elem);
    else seen.set(elem.hash, [elem]);
    return true;
  };
}

/**
 * The number of distinct elements of the finite collection `op` for which
 * `keep` is true. `keep` is three-valued: an undecided element makes the
 * count not known (`undefined`). The elements are walked one at a time, and
 * are not copied.
 */
function countDistinct(
  op: Expression,
  keep: (elem: Expression) => boolean | undefined
): number | undefined {
  const isNew = firstOccurrence(op);
  let count = 0;
  for (const elem of op.each()) {
    const kept = keep(elem);
    if (kept === undefined) return undefined;
    if (kept && isNew(elem)) count += 1;
  }
  return count;
}

/**
 * True when the exclusion operand `val` of `SetMinus` or `Complement`
 * removes a finite number of elements: it is a finite collection, or it is a
 * value whose type cannot be a collection (`SetMinus(S, 2)` removes the
 * element 2).
 */
function removesFinitelyMany(val: Expression): boolean {
  if (val.isCollection && !isTextAtom(val))
    return val.isFiniteCollection === true;
  if (isTextAtom(val)) return true;
  return !typesOverlap(val.type.type, COLLECTION_SHAPE_TYPE);
}

/**
 * The operand that the walk of `Intersection(…ops)` walks: the first operand
 * if it is a finite collection whose elements can be walked, otherwise the
 * smallest such operand. `undefined` when there is none.
 */
function intersectionWalkedOperand(
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  return isWalkableFiniteCollection(ops[0])
    ? ops[0]
    : smallestWalkableOperand(ops);
}

/**
 * An infinite operand of `Intersection(…ops)` whose elements can be walked
 * and that is a subset of every other operand (`Integers` in
 * `Intersection(Integers, RealNumbers)`), or `undefined`. Each element of
 * such an operand is in the intersection, so the intersection is infinite.
 */
function infiniteSubsetOperand(
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  return ops.find(
    (op) =>
      op.isFiniteCollection === false &&
      op.isEnumerableCollection === true &&
      ops.every((other) => other === op || op.subsetOf(other, false) === true)
  );
}

/**
 * The number of elements of `Intersection(…ops)`.
 *
 * - An operand with no value: not known.
 * - An empty operand: 0.
 * - At least one finite operand whose elements can be walked: walk it (see
 *   `intersectionWalkedOperand`), and count its elements that every other
 *   operand contains. An undecided membership (see `memberOf`) makes the
 *   count not known. `Intersection(Integers, Set(1, 2))` is 2: an infinite
 *   operand does not make the intersection infinite.
 * - No such operand: infinite only when an infinite operand is a subset of
 *   every other operand (`Intersection(Integers, RealNumbers)`). Otherwise
 *   not known: `Intersection(Integers, Interval(0, 3))` is finite, but no
 *   operand can be walked.
 */
function intersectionCount(expr: Expression): number | undefined {
  if (!isFunction(expr)) return 0;
  const ops = expr.ops;
  // An empty operand decides the count first, even when another operand has
  // no value: `Intersection(A, EmptySet)` is empty.
  if (ops.some((op) => op.isEmptyCollection === true)) return 0;
  if (ops.some(isValuelessCollectionTyped)) return undefined;
  const walked = intersectionWalkedOperand(ops);
  if (walked !== undefined) {
    const others = ops.filter((op) => op !== walked);
    return countDistinct(walked, (elem) => inEveryOperand(others, elem));
  }
  const provenInfinite = ops.some(
    (op) =>
      op.isFiniteCollection === false &&
      ops.every((other) => other === op || op.subsetOf(other, false) === true)
  );
  return provenInfinite ? Infinity : undefined;
}

/**
 * True when the walk of `Intersection(…ops)` gives its elements: a finite
 * walked operand whose memberships in the other operands are all decided,
 * or an infinite operand that is a subset of every other operand.
 */
function intersectionIsEnumerable(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  const ops = expr.ops;
  // An empty operand makes the intersection empty: its walk yields nothing,
  // and that is the answer (the walk walks the empty operand).
  if (ops.some((op) => op.isEmptyCollection === true)) return true;
  if (ops.some(isValuelessCollectionTyped)) return false;
  const walked = intersectionWalkedOperand(ops);
  if (walked === undefined) return infiniteSubsetOperand(ops) !== undefined;
  // When every other operand decides its memberships, no walk is needed to
  // know that the walk is decided. Otherwise the count (computed once and
  // kept) walks the operand.
  if (ops.every((op) => op === walked || decidesMembership(op))) return true;
  return expr.count !== undefined;
}

/**
 * The operand of `ops` with the fewest elements among the finite operands
 * whose elements can be walked, or `undefined` when there is none.
 */
function smallestWalkableOperand(
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  let result: Expression | undefined;
  // A `bigint` count compares correctly with a `number`.
  let size: number | bigint = Infinity;
  for (const op of ops) {
    if (!isWalkableFiniteCollection(op)) continue;
    const n = op.count ?? Infinity;
    if (result === undefined || n < size) {
      result = op;
      size = n;
    }
  }
  return result;
}

/**
 * The number of elements of `SetMinus(col, …values)` or
 * `Complement(col, …values)`: the elements of `col` that no value excludes.
 * `excludes` is three-valued.
 *
 * - An operand with no value: not known.
 * - `col` is finite and its elements can be walked: walk it, and count the
 *   elements that no operand excludes. An undecided exclusion makes the
 *   count not known.
 * - `col` is infinite and each value removes a finite number of elements:
 *   infinite.
 * - Otherwise not known: `SetMinus(Integers, Integers)` is empty.
 */
function differenceCount(
  expr: Expression,
  excludes: (val: Expression, elem: Expression) => boolean | undefined
): number | undefined {
  if (!isFunction(expr)) return 0;
  const [col, ...values] = expr.ops;
  // An empty source decides the count first, even when a value has no
  // value: `SetMinus(EmptySet, A)` is empty.
  if (col === undefined || col.isEmptyCollection === true) return 0;
  if (expr.ops.some(isValuelessCollectionTyped)) return undefined;
  if (isWalkableFiniteCollection(col))
    return countDistinct(col, (elem) => notExcluded(values, elem, excludes));
  if (col.isFiniteCollection === false && values.every(removesFinitelyMany))
    return Infinity;
  return undefined;
}

/**
 * True when the walk of `SetMinus(col, …values)` or `Complement(col,
 * …values)` gives its elements: the walk of `col` ends or every element of
 * it can be decided, and each exclusion is decided.
 *
 * - `col` finite and walkable: every exclusion of its elements is decided.
 *   With values that decide their memberships (finite walkable collections,
 *   or a value that is not a collection for `SetMinus`), no walk is needed;
 *   otherwise the count (computed once and kept) walks `col`.
 * - `col` infinite and walkable: each value removes a finite number of
 *   elements, and decides its memberships. The walk then never meets an
 *   undecided exclusion.
 */
function differenceIsEnumerable(
  expr: Expression,
  excludes: (val: Expression, elem: Expression) => boolean | undefined
): boolean {
  if (!isFunction(expr)) return false;
  const [col, ...values] = expr.ops;
  // An empty source: the walk yields nothing, and that is the answer.
  if (col === undefined || col.isEmptyCollection === true) return true;
  if (expr.ops.some(isValuelessCollectionTyped)) return false;
  const decided = values.every(
    (val) =>
      decidesMembership(val) ||
      (excludes === setMinusExcludes && !isCollectionValue(val))
  );
  if (isWalkableFiniteCollection(col))
    return decided || expr.count !== undefined;
  return (
    col.isFiniteCollection === false &&
    col.isEnumerableCollection === true &&
    values.every(removesFinitelyMany) &&
    decided
  );
}

/**
 * True when `val` is a collection (not a string) or has a type that can be a
 * collection. An exclusion value of `SetMinus` that is not such a value
 * excludes only itself.
 */
function isCollectionValue(val: Expression): boolean {
  if (isTextAtom(val)) return false;
  return val.isCollection || typesOverlap(val.type.type, COLLECTION_SHAPE_TYPE);
}

/**
 * Whether the value `val` of `SetMinus(col, …values)` excludes `elem`. A
 * collection excludes its members (see `memberOf`), and any other value
 * excludes itself.
 *
 * Text is atomic here and excludes itself. A string is an indexed collection
 * of its grapheme clusters, so reading it as a collection would make
 * `SetMinus(Set("ab", "cd"), "ab")` remove the characters `"a"` and `"b"`,
 * which are not members, and keep `"ab"`. Removing the characters of a
 * string is written `SetMinus(s, Characters(t))` (`docs/STRING_ROADMAP.md`,
 * design constraint 5).
 */
function setMinusExcludes(
  val: Expression,
  elem: Expression
): boolean | undefined {
  if (val.isCollection && !isTextAtom(val)) return memberOf(val, elem);
  return isSameValue(val, elem);
}

/**
 * The number of elements of `SymmetricDifference(a, b)`.
 *
 * - An operand with no value: not known.
 * - Both operands finite and walkable: the elements of `a` that are not in
 *   `b`, plus the elements of `b` that are not in `a`.
 * - One operand infinite and the other finite: infinite.
 * - Otherwise not known: `SymmetricDifference(Integers, Integers)` is empty.
 */
function symmetricDifferenceCount(expr: Expression): number | undefined {
  if (!isFunction(expr)) return 0;
  if (expr.ops.some(isValuelessCollectionTyped)) return undefined;
  const [a, b] = expr.ops;
  if (a === undefined || b === undefined) return undefined;
  if (isWalkableFiniteCollection(a) && isWalkableFiniteCollection(b)) {
    const fromA = countDistinct(a, (elem) => negate(memberOf(b, elem)));
    const fromB = countDistinct(b, (elem) => negate(memberOf(a, elem)));
    if (fromA === undefined || fromB === undefined) return undefined;
    return fromA + fromB;
  }
  const aFinite = a.isFiniteCollection;
  const bFinite = b.isFiniteCollection;
  if (
    (aFinite === false && bFinite === true) ||
    (aFinite === true && bFinite === false)
  )
    return Infinity;
  return undefined;
}

/**
 * True when the walk of `SymmetricDifference(a, b)` gives its elements: both
 * operands are finite and walkable, or one is finite and walkable and the
 * other is infinite and walkable, and each element of the finite operand has
 * a decided membership in the infinite one.
 */
function symmetricDifferenceIsEnumerable(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  if (expr.ops.some(isValuelessCollectionTyped)) return false;
  const [a, b] = expr.ops;
  if (a === undefined || b === undefined) return false;
  const aWalkable = isWalkableFiniteCollection(a);
  const bWalkable = isWalkableFiniteCollection(b);
  if (aWalkable && bWalkable) return true;
  const [finite, infinite] = aWalkable ? [a, b] : [b, a];
  if (!isWalkableFiniteCollection(finite)) return false;
  if (
    infinite.isFiniteCollection !== false ||
    infinite.isEnumerableCollection !== true
  )
    return false;
  for (const elem of finite.each())
    if (memberOf(infinite, elem) === undefined) return false;
  return true;
}

function negate(value: boolean | undefined): boolean | undefined {
  return value === undefined ? undefined : !value;
}

/**
 * The number of elements of `Union(…ops)`. `isUnique` tells whether an
 * element of an operand is in none of the operands before it.
 *
 * - An infinite operand: infinite, even when another operand has no value.
 * - An operand that is not a finite collection whose elements can be walked
 *   (an operand with no value, a held set operation that cannot be walked,
 *   an operand whose walk would never end): not known.
 */
function countMatchingUnion(
  expr: Expression,
  isUnique: (elem: Expression, seen: Expression[]) => boolean
): number | undefined {
  if (!isFunction(expr)) return 0;
  if (expr.ops.some((op) => op.count === Infinity)) return Infinity;
  if (!expr.ops.every(isWalkableFiniteCollection)) return undefined;
  const seen: Expression[] = [];
  let count = 0;
  for (const op of expr.ops) {
    // A list operand can hold an element more than one time: it is counted
    // one time only.
    const isNew = firstOccurrence(op);
    for (const elem of op.each()) {
      if (isUnique(elem, seen) && isNew(elem)) count += 1;
    }
    seen.push(op);
  }
  return count;
}

/**
 * Three-valued `contains` for `Intersection`: Kleene AND over the member
 * tests — `false` as soon as one operand definitively excludes `x`, `true`
 * only when every operand definitively contains it, `undefined` otherwise.
 */
function containsAll(expr: Expression, x: Expression): boolean | undefined {
  if (!isFunction(expr)) return undefined;
  return kleeneAnd(expr.ops.map((op) => op.contains(x)));
}
