import type { BigDecimal } from '../../big-decimal/index.js';
import { getImaginaryFactor } from './utils.js';

import { flatten } from './flatten.js';
import { isSpread, isSpreadArithmetic } from './spread-argument.js';
import { isInvalidNonCollection } from './error-value.js';
import { order, sortAddTerms } from './order.js';
import { holdsKindValue } from './residue-class.js';
import { kindArithmetic } from './kind-dispatch.js';
import { isMergeable } from './effects-of.js';
import { Type, type TypeReference } from '../../common/type/types.js';
import {
  type AliasDescent,
  collectionElementType,
  descendIntoConstructor,
  isBareCutOnDescent,
  resolveTypeAlias,
  stripNumericRanges,
  unfoldAliasOnDescent,
  widen,
  widenAll,
} from '../../common/type/utils.js';
import { isSubtype } from '../../common/type/subtype.js';
import { closeImaginaryUnderArithmetic } from '../../common/type/reduce.js';
import { declarationOf } from '../../common/type/reference.js';
import { COLLECTION_SHAPE_TYPE } from '../../common/type/primitive.js';
import type {
  Expression,
  NumberLiteralInterface,
  Tensor,
  TensorDataType,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import {
  elementFloatMask,
  isTensorValue,
  packTensor,
  tensorCellExpression,
} from './tensor-view.js';
import {
  isNumber,
  isFunction,
  isAbsentSymbol,
  isAbsentArithmeticOperand,
  isContinuationOperand,
} from './type-guards.js';
import {
  isImaginaryPartSafeInteger,
  isRealPartZero,
} from './imaginary-part.js';
import {
  isBroadcastCollectionType,
  isNumericTupleCarrier,
  operandHoldsIndexReadTuple,
  isPointListCarrier,
  isProvablyNumberList,
  isProvablyNumberOrNumberList,
  provenShapeMismatch,
  isTuple,
  numericTupleArity,
  hasAccessibleComponents,
  isProvablyScalarNumber,
  isFiniteBroadcastParticipant,
  isBroadcastableCollection,
  isUnknownLengthBroadcast,
  hasUnresolvedCollectionOperand,
  walksImpureCollection,
  isUnresolvedCollectionOperand,
  isUnresolvedList,
  broadcastLengthMismatch,
  lazyBroadcastMap,
  broadcastOverIndexedCollections,
  isAbsentScalarTerm,
  MAX_SIZE_EAGER_COLLECTION,
} from '../collection-utils.js';
import {
  callsLibraryReplacement,
  libraryFn,
  libraryFunction,
} from '../library-shadowing.js';
import { machinePairBroadcast } from './machine-broadcast.js';
import { holdsErrorAtInfinity, isNeverFinite } from './maybe-zero.js';

import type { NumericValue } from '../numeric-value/types.js';
import { ExactNumericValue } from '../numeric-value/exact-numeric-value.js';

/**
 * Test whether `x` carries a `ContinuationPlaceholder` reachable through
 * additive structure (`Add`/`Subtract`/`Negate`). Used by the ellipsis fold
 * barrier to detect a subtraction-spelled ellipsis (`… - \dots`) whose
 * placeholder the parser buries inside a `Subtract` grouping.
 */
function hasAdditiveContinuation(x: Expression): boolean {
  if (isContinuationOperand(x)) return true;
  if (isFunction(x, 'Add') || isFunction(x, 'Subtract'))
    return x.ops.some((op) => hasAdditiveContinuation(op));
  if (isFunction(x, 'Negate')) return hasAdditiveContinuation(x.op1);
  return false;
}

/**
 * Expand `x` into a flat list of additive terms, decomposing `Add`/`Subtract`/
 * `Negate` structure WITHOUT folding numeric literals, so a notational sum's
 * visible samples are preserved. `negate` tracks the accumulated sign from
 * enclosing `Subtract`/`Negate`. Leaves are canonicalized individually (e.g.
 * `Negate(2)` → `-2`) but never combined with one another. A sum with a spread
 * argument (`Add(...xs)`) is one term.
 */
function additiveTerms(
  x: Expression,
  negate: boolean,
  out: Expression[]
): void {
  if (isFunction(x, 'Add') && !isSpreadArithmetic(x)) {
    for (const op of x.ops) additiveTerms(op, negate, out);
    return;
  }
  if (isFunction(x, 'Subtract') && !isSpreadArithmetic(x)) {
    additiveTerms(x.op1, negate, out);
    additiveTerms(x.op2, !negate, out);
    return;
  }
  // Preserve `Negate(ContinuationPlaceholder)` as an atomic term; otherwise
  // descend through the negation.
  if (isFunction(x, 'Negate') && !isContinuationOperand(x)) {
    additiveTerms(x.op1, !negate, out);
    return;
  }
  out.push(negate ? x.engine._fn('Negate', [x]).canonical : x.canonical);
}

/**
 *
 * The canonical form of `Add`:
 * - canonicalize the arguments
 * - remove `0`
 * - capture complex numbers (`a + ib` or `ai + b`)
 * - sort the terms
 *
 */
export function canonicalAdd(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): Expression {
  // Ellipsis fold barrier: an `Add` carrying a `ContinuationPlaceholder`
  // (from `\dots`/`\cdots` in a sum) is a *notational* object, not an
  // arithmetic one. Do not remove zeros, fold numerics, or sort — preserve
  // the source samples so the elided pattern reads correctly, e.g.
  // `1 + 2 + … + n` stays `Add(1, 2, …, n)`.
  //
  // A subtraction-spelled ellipsis buries the placeholder inside the `Subtract`
  // groupings the parser emits: `1 - 2 + 4 - \dots + x` parses to
  // `Add(Subtract(1,2), Subtract(4, …), x)`. Detect the continuation through
  // that additive structure and expand into flat signed terms *without*
  // folding, so `1` and `-2` stay distinct samples rather than collapsing to
  // `-1`. Checked before `flatten` so nested anchors (`2n`) are not lifted.
  if (ops.some((x) => hasAdditiveContinuation(x))) {
    const terms: Expression[] = [];
    for (const op of ops) additiveTerms(op, false, terms);
    return libraryFn(ce, 'Add', terms);
  }

  // Make canonical, flatten, and lift nested expressions (associative)
  ops = flatten(ops, 'Add');

  // A continuation-bearing inner `Add` may have been lifted by `flatten`
  // (e.g. `x + (1 + 2 + … + n)`); if a placeholder surfaced, stay inert and
  // skip the fold/sort below. (Operand order for the nested case is not
  // guaranteed to match the source.)
  if (ops.some((x) => isContinuationOperand(x)))
    return libraryFn(ce, 'Add', ops);

  // A sum with a residue class is only flattened and sorted: only the residue
  // rules of the evaluate handler know its ring. The folds below would read
  // `c + ∞` as `∞` (see `holdsKindValue()`).
  if (ops.some(holdsKindValue))
    return ops.length === 1 ? ops[0] : libraryFn(ce, 'Add', sortAddTerms(ops));

  // A numeric tuple (point/vector in ℝⁿ) cannot be added to a scalar. Reject
  // `scalar + tuple` at canonicalization when provable: some operand is a
  // numeric tuple and another is a *declared/literal* scalar number (not a
  // tuple). Unknown/`any`-typed operands — and operands whose numeric type was
  // merely INFERRED, or that a broadcastable operator computed from one —
  // stay symbolic (inference is retractable evidence; `isProvablyScalarNumber`).
  //
  // An operand whose type carries an ABSENCE arm (`missing | tuple<…>`, what a
  // restricted point has) or a UNION of numeric tuple spellings is rejected
  // the same way, because every non-absent value it can take is a tuple —
  // hence `isNumericTupleCarrier` rather than the exact `isNumericTuple`.
  // Before this, `q + 2` with `q: missing | tuple<number, number>` was
  // admitted and typed `number | tuple<number, number>`, and the JavaScript
  // compiler trusted that type and emitted scalar code over the tuple, which
  // returned the string "21,2".
  const hasPoint = ops.some(isNumericTupleCarrier);
  if (hasPoint) {
    if (ops.some(isProvablyScalarNumber))
      return ce.error(['incompatible-type', 'tuple', 'number']);
    if (ops.some(isProvablyNumberList))
      return ce.error(['incompatible-type', 'tuple', 'list<number>']);
  }

  // A scalar-or-list union is incompatible with either a point or a list
  // of points. Only ask about the other operands when there is a point.
  const hasPointList = ops.some(isPointListCarrier);
  if (hasPoint || hasPointList) {
    const either = ops.find(isProvablyNumberOrNumberList);
    if (either !== undefined)
      return ce.error([
        'incompatible-type',
        hasPoint ? 'tuple' : 'list<tuple>',
        either.type.toString(),
      ]);
    if (hasPointList) {
      if (ops.some(isProvablyScalarNumber))
        return ce.error(['incompatible-type', 'list<tuple>', 'number']);
      if (ops.some(isProvablyNumberList))
        return ce.error(['incompatible-type', 'list<tuple>', 'list<number>']);
    }
  }

  // Lists whose types prove that their lengths differ have no element-wise
  // sum: `p + q` with `p: list<real^2>` and `q: list<real^3>` is the
  // `incompatible-dimensions` error that its evaluation gives, so the error
  // is reported when the sum is built (`provenShapeMismatch`). The message
  // names the shapes in the order of the sorted terms, which the evaluation
  // compares, so that for two terms the two give the same error
  // (`2x2 vs 2x3`, whichever matrix is written first). For three or more
  // terms the evaluation can name another pair.
  const mismatch = provenShapeMismatch(ce, ops);
  if (mismatch !== undefined)
    return provenShapeMismatch(ce, sortAddTerms(ops)) ?? mismatch;

  // A sum of several terms that folds down to a lone absent term
  // (`Add(Missing, 0)`, `Add(Missing, 1, -1)`) is `Missing`: `Missing` is
  // a result only, and an operator over it gives `Missing`
  // (`docs/ERROR-MODEL.md`). `Add(Missing, x)` is not folded here: it
  // stays a sum, and its evaluation answers `Missing`.
  // A lone spread argument stands for any number of terms, so its sum stays.
  const severalTerms = ops.length > 1;
  const lone = (x: Expression): Expression => {
    if (isSpread(x)) return libraryFn<Expression>(ce, 'Add', [x]);
    return severalTerms && isAbsentSymbol(x) ? ce.Missing : x;
  };

  // Remove an exact literal 0. A float `0.0` is kept: a float operand makes
  // the sum numeric, so `0.0 + x` stays `0.0 + x`, as it does in Mathematica.
  ops = ops.filter((x) => !isNumber(x) || !x.isExact || !x.isSame(0));

  if (ops.length === 0) return ce.Zero;
  if (ops.length === 1 && !ops[0].isIndexedCollection) return lone(ops[0]);

  //
  // Fold exact numeric operands (integers, rationals, radicals, exact
  // complex values and Gaussian integers)
  // e.g. Add(2, x, 5) → Add(x, 7), Add(√2, x, √2) → Add(x, 2√2),
  //      Add(2, 3i, x) → Add(x, 2+3i) — with `2+3i` a single EXACT literal
  //
  {
    const exactNumerics: NumericValue[] = [];
    const rest: Expression[] = [];
    for (const op of ops) {
      if (isNumber(op) && !op.isInfinity && !op.isNaN) {
        const nv = op.numericValue;
        if (typeof nv === 'number' || nv.isExact) {
          exactNumerics.push(
            typeof nv === 'number' ? ce._numericValue(nv) : nv
          );
          continue;
        }
      }
      rest.push(op);
    }
    if (exactNumerics.length >= 2) {
      const summed = nvSum(ce, exactNumerics);
      for (const nv of summed) {
        if (!nv.isZero) rest.push(ce.number(nv));
      }
      ops = rest;
      if (ops.length === 0) return ce.Zero;
      if (ops.length === 1 && !ops[0].isIndexedCollection) return lone(ops[0]);
    }
    // else: 0 or 1 exact numerics — ops is unchanged, no folding needed
  }

  // Combine pure-real and pure-imaginary BoxedNumber operands into complex numbers.
  // Exact complex literals (already folded above) are NOT captured: routing
  // them through the float `im` accessor would degrade them to inexact.
  // The one exception is an exact pure-imaginary literal with an INTEGER
  // coefficient (`2i`, `-3i`) beside an inexact real or pure-imaginary
  // literal: `1.5 + 2i` and `3i + 1.5i` are one inexact literal (`1.5 + 2i`,
  // `4.5i`) however they are spelled, since the sum is inexact whatever is
  // done with the exact part, and an integer coefficient is exact as a float,
  // so the pairing loses nothing. A rational or radical coefficient (`i/3`,
  // `√2·i`) would be rounded by the pairing, so it is kept exact. With no
  // inexact partner (`2i + x`, `2i + 3`), or with a partner the pairing cannot
  // use (an inexact complex literal with a real part, `(1.5 + 2.5i) + 2i`),
  // the exact literal is left alone.
  const hasInexactPartner = ops.some((op) => {
    if (!isNumber(op) || op.isInfinity || op.isNaN) return false;
    const nv = op.numericValue;
    if (typeof nv === 'number' || nv.isExact) return false;
    return !nv.isComplex || isRealPartZero(nv);
  });
  const isExactComplexLiteral = (op: Expression): boolean => {
    if (!isNumber(op)) return false;
    const nv = op.numericValue;
    if (typeof nv === 'number' || !nv.isComplex || !nv.isExact) return false;
    return !(
      hasInexactPartner &&
      isRealPartZero(nv) &&
      isImaginaryPartSafeInteger(nv)
    );
  };

  // The imaginary part of a pure-imaginary number literal, or `undefined`
  // when `op` is not one or its imaginary part is zero. An inexact imaginary
  // part held as a big decimal (at a precision above the machine precision)
  // is returned as that big decimal: its double keeps only about 16 digits,
  // and `1 + 0.123456789012345678901234567i` at precision 30 would then
  // become `1 + 0.12345678901234568i`.
  const imaginaryLiteralPart = (
    op: Expression
  ): number | BigDecimal | undefined => {
    const facExpr = getImaginaryFactor(op);
    if (facExpr === undefined || !isNumber(facExpr)) return undefined;
    const f = facExpr.numericValue;
    if (typeof f === 'number') return f !== 0 ? f : undefined;
    const big = f.isExact ? undefined : f.bignumRe;
    if (big !== undefined) return big.isZero() ? undefined : big;
    return f.re !== 0 ? f.re : undefined;
  };

  // First pass: check if there are any imaginary terms (otherwise skip entirely)
  const xs: Expression[] = [];
  {
    // The sum of the imaginary parts. It is a double until a part is a big
    // decimal, and a big decimal from then on.
    let imSum: number | BigDecimal = 0;
    let hasIm = false;

    for (const op of ops) {
      if (isNumber(op) && !isExactComplexLiteral(op)) {
        const im = imaginaryLiteralPart(op);
        if (im !== undefined) {
          if (typeof imSum !== 'number')
            imSum = imSum.addBounded(im, ce.precision);
          else if (typeof im !== 'number')
            imSum = im.addBounded(imSum, ce.precision);
          else imSum += im;
          hasIm = true;
        }
      }
    }

    if (hasIm) {
      // We have imaginary terms: find the first real float/integer to pair with
      let realVal: number | BigDecimal | undefined;
      let realFound = false;

      for (const op of ops) {
        if (isNumber(op) && !isExactComplexLiteral(op)) {
          // Skip pure imaginary terms (already summed above)
          if (imaginaryLiteralPart(op) !== undefined) continue;

          // Take only the first real to combine with imaginary
          if (!realFound) {
            const nv = op.numericValue;
            if (
              typeof nv === 'number' ||
              (isSubtype(nv.type, 'real') && !nv.isExact) ||
              isSubtype(nv.type, 'integer')
            ) {
              // A big decimal real part (at a precision above the machine
              // precision), or an exact integer that is not a safe integer,
              // is kept as a big decimal: its double would round it.
              if (
                typeof nv !== 'number' &&
                nv.bignumReAt(ce.precision) !== undefined &&
                !(nv.isExact && Number.isSafeInteger(nv.re))
              ) {
                realVal = nv.bignumReAt(ce.precision)!;
                realFound = true;
                continue;
              }
              const re = typeof nv === 'number' ? nv : nv.re;
              if (typeof re === 'number') {
                realVal = re;
                realFound = true;
                continue;
              }
            }
          }
        }
        xs.push(op);
      }

      if (realFound)
        xs.push(ce.number(ce._numericValue({ re: realVal!, im: imSum })));
      else if (typeof imSum === 'number' ? imSum !== 0 : !imSum.isZero())
        xs.push(ce.number(ce._numericValue({ re: 0, im: imSum })));
    } else {
      // No imaginary terms — nothing to combine. A loop, not `push(...ops)`:
      // a spread passes every operand as a call argument, and a flattened
      // sum of a few hundred thousand terms (a DAG-shared value written out
      // as a tree) overflows the call stack that way.
      for (const op of ops) xs.push(op);
    }
  }

  // Every operand was an inexact pure-imaginary literal and their parts
  // cancel (`2.5i - 2.5i`). Cancelled imaginary literals leave no term, as in
  // `x + 2.5i - 2.5i` → `x`, so the sum is the empty sum `0`. Without this,
  // the result was an `Add` with no operand, which `add()` and `addN()`
  // cannot handle.
  if (xs.length === 0) return ce.Zero;

  if (xs.length === 1) return lone(xs[0]);

  // Commutative: sort. The sum is a call of the library `Add`, also in a
  // scope where a user function `Add` shadows it (`libraryFn()`).
  return libraryFn(ce, 'Add', sortAddTerms(xs));
}

/**
 * The result type of an elementwise arithmetic operation whose single shaped
 * COLLECTION operand absorbs scalar co-operands into its cells: the
 * collection's structure with its element type widened by the scalar types.
 *
 * This keeps the declared type a sound upper bound of the evaluated value.
 * Echoing the collection operand's type verbatim claimed `integer` cells for
 * `(1..4)·1/2`, whose values are `1/2, 1, 3/2, 2` — and a comprehension
 * binder declared from that element type then rejected its own first value.
 *
 * Structure is preserved wherever the type can carry it: a `list` kind keeps
 * its dimensions, a parameterized `collection`/`indexed_collection`/`set`
 * keeps its kind. A collection spelling whose element type is baked into the
 * NAME cannot carry a widened element — `range`'s members are integers by
 * definition — so those degrade to `indexed_collection<E>`.
 *
 * A cell that is ITSELF a collection (`list<list<number>>`, whose inner shape
 * lives in `elements` rather than in `dimensions`) absorbs the scalars one
 * level further down, recursively: the scalar joins the innermost cells, never
 * the collection cell itself. A union of a scalar and a collection would be a
 * type no evaluated value ever has, and union matching is all-members, so it
 * also makes `type.matches('collection')` answer a confident `false`.
 *
 * A cell that is a UNION with collection arms (`list<list<integer> |
 * integer>`) absorbs the scalars arm by arm, as the element-wise sum does
 * with each value: `[[1, 2], 3] + 0.5` is `[[1.5, 2.5], 3.5]`, so the
 * collection arm becomes `list<real>`, not `list<integer>`. A transparent
 * alias in the cells is unfolded and absorbs the scalars like the type it
 * names (see `absorbScalarsIntoCell`).
 *
 * With `options.combinesCells`, `collectionType` is the join of the types
 * of two or more sibling collections that the operation combines cell by
 * cell (`[i] + [-i]`, `L · M`). The cells are then walked even when there is
 * no scalar, because combining two cells is not closed either: a sum or a
 * product of two imaginary cells can be real (`i + (-i) = 0`, `i · i = -1`),
 * so an imaginary cell is `complex`, and a sum of two `range` cells is a
 * list of integers, not a range.
 *
 * Returns `collectionType` unchanged when there is nothing to sharpen: no
 * scalars (and no combined cells), an element type that already covers
 * them, a type whose element type is unknown (`any`, or a non-collection),
 * or a collection cell this function cannot rebuild (`record`,
 * `dictionary`, or a reference to a nominal type).
 */
export function absorbScalarsIntoCells(
  collectionType: Readonly<Type>,
  scalarTypes: ReadonlyArray<Type>,
  options?: { combinesCells?: boolean }
): Type {
  // A transparent alias of a collection is unfolded FIRST, so the scalars
  // fold into the cells it names and the result is the structure, never the
  // alias name: `0.5 · L` for `L: myints` (an alias of `list<integer>`) is
  // `list<real>`, which the name `myints` no longer describes. This holds
  // with no scalars too (`L + L` is `list<integer>`): the alias policy of
  // the broadcast lift types every cell-wise result by what it builds.
  // Here only the operand itself is unfolded. An alias in the CELLS is
  // unfolded by `absorbScalarsIntoCell`, under the descent guard
  // (`unfoldAliasOnDescent`): the guard stops a self-referential alias when
  // it reaches itself again, which is what makes that walk terminate.
  collectionType = resolveTypeAlias(collectionType);
  if (scalarTypes.length === 0 && options?.combinesCells !== true)
    return collectionType as Type;
  // A `broadcastable<S>` co-operand is either a scalar `S` or an indexed
  // collection of `S` that zips with these cells (a length mismatch is an
  // `incompatible-dimensions` error, not a wider result), so its per-CELL
  // contribution is `S`. Widening the wrapper itself into the cells nested it
  // inside the collection (`list<broadcastable<number>^2>`), a type no
  // evaluated value has.
  // Range/sign decorations are stripped before any cell JOIN below: a join
  // is a set union, and neither a sum nor a product of a cell and a scalar
  // lies in the union of their ranges (see `stripNumericRanges`).
  const scalars = scalarTypes.map((t) =>
    stripNumericRanges(
      typeof t !== 'string' && t.kind === 'broadcastable' ? t.elements : t
    )
  );
  // The cell type ONE level down, not the type one index yields. On a `list`
  // kind a multi-dimensional shape lives in `dimensions` rather than in nested
  // `elements`, so read `elements` directly: `collectionElementType` would
  // answer a `matrix`'s ROW type (`vector`), and widening a scalar into that
  // produced the nonsense `list<list<integer | vector>>` for `2Y`. The same
  // holds for a `broadcastable<S>` collection operand, whose cells are `S`
  // (one index into its tensor arm yields `S | tensor<S>`, and reading that
  // typed `2h(x) - 1` as `broadcastable<number | tensor>`).
  const elt =
    typeof collectionType !== 'string' &&
    (collectionType.kind === 'list' || collectionType.kind === 'broadcastable')
      ? collectionType.elements
      : collectionElementType(collectionType);
  if (elt === undefined || elt === 'any') return collectionType as Type;
  // The first walk answers a self-referential alias, where it reaches
  // itself through a constructor, with the alias unchanged. That answer is
  // exact when the scalars widen no leaf of that alias: the alias then
  // describes every deeper value too. When some unfold of the alias changed
  // (a leaf widened), the deeper values the alias stands for widen as well,
  // so the walk runs again and answers `unknown` at the cuts of THAT alias,
  // which admits them. The cuts of an alias whose unfolds did not change
  // keep the alias (`b` in `list<b | integer> + 0.5` for `type alias b =
  // list<b | real>`). A walk that answers `unknown` at a cut can change
  // another alias that contains the cut, so the walk is repeated until no
  // kept cut belongs to a changed alias. Each repeat adds at least one alias
  // to the set that is widened, so the loop ends (see
  // `absorbScalarsIntoCell`).
  let walk: AbsorbWalk = {
    widenAt: new Set(),
    cuts: new Set(),
    changed: new Set(),
  };
  let cell = absorbScalarsIntoCell(elt, scalars, undefined, walk);
  // Nothing was sharpened (the new cell type is equivalent to the element
  // type, either because the widen added nothing or because the nested recursion
  // came back unchanged): hand back the original spelling so `2·(1..4)` still
  // types as it did.
  if (isSubtype(cell, elt)) return collectionType as Type;
  while (
    [...walk.cuts].some((d) => walk.changed.has(d) && !walk.widenAt.has(d))
  ) {
    walk = {
      widenAt: new Set([...walk.widenAt, ...walk.changed]),
      cuts: new Set(),
      changed: new Set(),
    };
    cell = absorbScalarsIntoCell(elt, scalars, undefined, walk);
  }
  // Rebuild in place only for the kinds whose `elements` IS a single cell
  // type. A `tuple` keeps an ARRAY there, a `record` a field map and a
  // `dictionary` none at all, so writing a cell type into those would produce
  // a malformed type; they keep their own spelling.
  if (typeof collectionType !== 'string') {
    if (
      collectionType.kind === 'list' ||
      collectionType.kind === 'collection' ||
      collectionType.kind === 'indexed_collection' ||
      collectionType.kind === 'set'
    )
      return { ...collectionType, elements: cell };
    return collectionType as Type;
  }
  // A bare `list` and an index span (`range`, a `list<integer>` whose
  // elements were sharpened away from `integer`) stay lists; a bare
  // `indexed_collection` or `collection` keeps its own kind.
  if (collectionType === 'list' || collectionType === 'range')
    return { kind: 'list', elements: cell };
  if (collectionType === 'collection')
    return { kind: 'collection', elements: cell };
  return { kind: 'indexed_collection', elements: cell };
}

/**
 * The type of one CELL of a collection after the scalars (already stripped
 * of their range decorations) are folded into it, for
 * `absorbScalarsIntoCells`. A cell whose type does not change comes back
 * with its original spelling.
 *
 * - A scalar cell is joined with the scalars.
 * - A `tuple` cell (a point) has the scalars folded into each of its
 *   components, as into a cell: `[(3,4)] · 0.5` is `[(1.5, 2)]`.
 * - A `range` cell becomes a `list` of the absorbed integer cells.
 * - A `list`, `collection`, `indexed_collection` or `set` cell absorbs the
 *   scalars into its own cells, recursively: the scalar joins the innermost
 *   cells, never the collection cell itself. A union of a scalar and a
 *   collection would be a type no evaluated value has, and union matching is
 *   all-members, so it also makes `type.matches('collection')` answer a
 *   confident `false`.
 * - A union cell (`list<integer> | integer`) absorbs the scalars arm by arm,
 *   as the element-wise operation does with each value. Its scalar arms are
 *   joined with the scalars together, as one scalar cell.
 * - A transparent alias is unfolded and absorbs the scalars like the type
 *   it names. An alias of a scalar is joined as a whole, as a scalar cell.
 * - Any other collection cell (`record`, `dictionary`, a nominal reference,
 *   a bare kind name such as `list`) is returned unchanged. Its parts are
 *   not uniformly scaled, or are unknown.
 *
 * The alias unfolds under the descent guard (`unfoldAliasOnDescent`): a
 * self-referential alias stops when it reaches itself again, and without
 * the guard the walk overflows the stack. What the occurrence gives depends
 * on how it was reached:
 * - as a bare arm of its own union, with no constructor entered since the
 *   alias was last unfolded (`type alias cyc = cyc | list<integer>`), it adds
 *   no value of its own: it is returned unchanged, and the other arms, which
 *   absorb the scalars, hold every value;
 * - through a constructor (the inner `b` of `type alias b = list<b |
 *   integer>`), it stands for deeper values. When the alias is not in
 *   `walk.widenAt`, it is returned unchanged and recorded in `walk.cuts`;
 *   when it is, it gives `unknown`, which admits every deeper value. Each
 *   alias whose unfold gave a type other than the alias is recorded in
 *   `walk.changed`: its deeper values then hold widened leaves, which the
 *   alias no longer describes, and the caller runs the walk again with that
 *   alias in `walk.widenAt`.
 */
function absorbScalarsIntoCell(
  t: Readonly<Type>,
  scalars: ReadonlyArray<Type>,
  seen: AliasDescent,
  walk: AbsorbWalk
): Type {
  const r = absorbScalarsIntoCellBody(t, scalars, seen, walk);
  // An alias that was unfolded and gave another type changed. A cut gives
  // the alias itself, or `unknown` for an alias that is already in
  // `walk.widenAt`, so recording it there too adds nothing new.
  if (r !== t && typeof t === 'object' && t.kind === 'reference' && t.alias)
    walk.changed.add(declarationOf(t));
  return r;
}

/**
 * The state of one walk of `absorbScalarsIntoCell` over the cells of a
 * collection, for the self-referential aliases the walk cuts where they
 * reach themselves through a constructor. Each alias is identified by its
 * declaration (`declarationOf`).
 */
type AbsorbWalk = {
  /** The aliases whose cuts give `unknown` in this walk. */
  readonly widenAt: ReadonlySet<TypeReference>;
  /** The aliases this walk cut and returned unchanged. */
  readonly cuts: Set<TypeReference>;
  /** The aliases of which an unfold, in this walk, gave a type other than
   * the alias. */
  readonly changed: Set<TypeReference>;
};

/** Whether a cell of type `t` has parts that the scalars are folded into: a
 * collection, or a tuple (a value that is not a collection, whose components
 * are scaled, `docs/plans/2026-11-29-tuple-as-value.md`). */
function hasCellShape(t: Readonly<Type>): boolean {
  return isSubtype(t, COLLECTION_SHAPE_TYPE) || isSubtype(t, 'tuple');
}

/** The body of `absorbScalarsIntoCell`, without the record of the aliases
 * that changed. */
function absorbScalarsIntoCellBody(
  t: Readonly<Type>,
  scalars: ReadonlyArray<Type>,
  seen: AliasDescent,
  walk: AbsorbWalk
): Type {
  const scalarCell = (c: Readonly<Type>): Type => {
    // Neither sum nor product is closed over `imaginary`: `i + (-i) = 0` and
    // `i · i = -1` are both real. Each imaginary member of the join
    // (`imaginary`, or the `imaginary` arm of `imaginary | integer`) is
    // `complex`, which covers the closure — the same repair the scalar tail
    // of `addTypeOnTypes` applies to its final widen.
    const r = closeImaginaryUnderArithmetic(
      widen(stripNumericRanges(c as Type), ...scalars) as Type
    );
    return isSubtype(r, c) ? (c as Type) : r;
  };
  const isAlias =
    typeof t === 'object' && t.kind === 'reference' && t.alias === true;
  if (
    !isAlias &&
    (typeof t !== 'object' || t.kind !== 'union') &&
    !hasCellShape(t)
  )
    return scalarCell(t);
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) {
    if (isBareCutOnDescent(t, seen)) return t as Type;
    const decl = declarationOf(t as TypeReference);
    if (walk.widenAt.has(decl)) return 'unknown';
    walk.cuts.add(decl);
    return t as Type;
  }
  const u = unfolded.type;
  seen = unfolded.seen;
  // `range` is the one collection name that carries its element type,
  // `integer`, in the name. A range cell with a scalar folded in is a list
  // of the absorbed integer cells, never a range: `[1..3, 5] · 2` is
  // `[[2, 4, 6], 10]`, and `[2, 4, 6]` is a list, not an index span, even
  // when its elements stay integers. The other collection names (`list`,
  // `set`, `tuple`, `record`, …) have no element type in the name, so they
  // admit every cell value and are returned unchanged. A `string` cell is
  // returned unchanged too: a number and a string do not combine, and that
  // per-cell error is not spelled by a static type.
  if (u === 'range') return { kind: 'list', elements: scalarCell('integer') };
  if (typeof u === 'string')
    return hasCellShape(u) ? (t as Type) : scalarCell(t);
  if (u.kind === 'union') {
    const scalarArms: Type[] = [];
    const shapedArms: Type[] = [];
    for (const a of u.types) {
      if (
        (typeof a === 'object' &&
          (a.kind === 'reference' || a.kind === 'union')) ||
        hasCellShape(a)
      )
        shapedArms.push(a);
      else scalarArms.push(a);
    }
    // A union of scalars only is a scalar cell.
    if (shapedArms.length === 0) return scalarCell(t);
    const parts: Type[] = shapedArms.map((a) =>
      absorbScalarsIntoCell(a, scalars, seen, walk)
    );
    // `widen` drops an `unknown` member in favour of the other members, so
    // an arm that gave `unknown` (a cut alias) makes the whole cell
    // `unknown`, which admits every value of every arm.
    if (parts.includes('unknown')) return 'unknown';
    if (scalarArms.length > 0)
      parts.push(
        scalarCell(
          scalarArms.length === 1
            ? scalarArms[0]
            : { kind: 'union', types: scalarArms }
        )
      );
    const r = widenAll(parts) as Type;
    return isSubtype(r, t) ? (t as Type) : r;
  }
  if (u.kind === 'tuple') {
    // Each component is a cell of its own: a scalar component is joined
    // with the scalars (with the `imaginary` repair: `(i, 1) · i` is
    // `(-1, i)`), and a collection or alias component absorbs them into
    // its own cells.
    const componentSeen = descendIntoConstructor(seen);
    const r: Type = {
      kind: 'tuple',
      elements: u.elements.map((e) => ({
        ...e,
        type: absorbScalarsIntoCell(e.type, scalars, componentSeen, walk),
      })),
    };
    return isSubtype(r, t) ? (t as Type) : r;
  }
  if (
    u.kind === 'list' ||
    u.kind === 'collection' ||
    u.kind === 'indexed_collection' ||
    u.kind === 'set'
  ) {
    const inner = absorbScalarsIntoCell(
      u.elements,
      scalars,
      descendIntoConstructor(seen),
      walk
    );
    if (isSubtype(inner, u.elements)) return t as Type;
    return { ...u, elements: inner };
  }
  return hasCellShape(u) ? (t as Type) : scalarCell(t);
}

export function add(...xs: ReadonlyArray<Expression>): Expression {
  // A sum that walks a collection beside an impure operand stays as written
  // (`walksImpureCollection()`). The `Add` evaluate handler calls
  // `addArray()`, which walks it at each evaluation.
  if (xs.length > 1 && walksImpureCollection(xs))
    return libraryFunction(xs[0].engine, 'Add', xs);
  return addArray(xs);
}

/**
 * `add()` with the terms given as one array. A caller that holds the terms of
 * a sum of arbitrary length (the operands of an `Add` expression) uses this
 * form: the call `add(...xs)` passes each term as a separate argument, and
 * JavaScript throws `RangeError: Maximum call stack size exceeded` when the
 * number of arguments is too large (about 100 000 terms or more).
 */
export function addArray(xs: ReadonlyArray<Expression>): Expression {
  console.assert(xs.length > 0);
  if (xs.some(isInvalidNonCollection))
    return libraryFn(xs[0].engine, 'Add', xs);

  // Ellipsis fold barrier: a direct `ContinuationPlaceholder` operand makes
  // this a notational sum; stay inert (do not fold via `Terms`).
  if (xs.some((x) => isContinuationOperand(x)))
    return libraryFn(
      xs[0].engine,
      'Add',
      xs.map((x) => x.canonical)
    );

  // A term that is collection-TYPED but has no collection value yet (a
  // declared-but-unassigned `list<number>` symbol) is not a broadcast
  // participant, so each branch below would splice it whole into every cell as
  // if it were a scalar — freezing an outer sum into the stored form. Decline
  // the element-wise dispatch and leave the sum inert; once the operand
  // resolves, re-evaluating that sum zips.
  const unresolvedTerm = hasUnresolvedCollectionOperand(
    xs,
    isBroadcastableCollection
  );
  // The one thing that outranks the veto: a length disagreement among the terms
  // that DO have values. No assignment to the unresolved term can reconcile 2
  // elements against 3, so the sum is reported as an error instead of held —
  // the same error `Add([1,2], [3,4,5])` gives without the unresolved term.
  if (unresolvedTerm) {
    const mismatch = broadcastLengthMismatch(xs[0].engine, xs);
    if (mismatch) return mismatch;
  }

  // An unknown/infinite-length indexed collection (a `Cycle`, a `Filter`, a
  // symbolic-length `Range`) can't be materialized or eagerly zipped without
  // truncating — return the lazy `Map` form. Checked BEFORE the tensor and
  // finite-broadcast branches so a mixed finite+infinite sum (`Add(List(…),
  // Cycle(…))`, where the finite `List` is a rank-1 tensor) maps ALL
  // collections as `Map` sources rather than routing to `addTensors`, which
  // would broadcast over the finite operand and splice the infinite one whole.
  // A finite tensor never triggers this (its `count` is known-finite), so pure
  // tensor sums fall through unchanged. Tuples stay atomic
  // (`isBroadcastableCollection` excludes them).
  if (!unresolvedTerm && xs.some(isUnknownLengthBroadcast))
    return lazyBroadcastMap(
      xs[0].engine,
      'Add',
      xs,
      isBroadcastableCollection,
      false
    );

  // Check if any operands are tensors
  const hasTensors = xs.some((x) => isTensorValue(x));
  if (!unresolvedTerm && hasTensors) {
    const r = addTensors(xs[0].engine, xs, false);
    if (r) return r;
  }

  // Broadcast over a non-tensor finite indexed collection that only became a
  // collection through evaluation — e.g. `L^2 - 2` = `Add(-2, List(1,4,9))`,
  // where `Power(L, 2)` already evaluated to a plain (non-tensor) List. The
  // pre-evaluation broadcast in `_computeValue` misses these (the raw operand
  // was still a `Power`), and `Add` is lazy, so the shape only surfaces here.
  // Checked BEFORE the tuple branch (mirroring `mul`) so a collection wins the
  // dispatch and a mixed `List + Tuple` (point-list + point) broadcasts the
  // tuple over the list instead of falling inert in `addTuples`. Tuples
  // themselves are excluded — they add component-wise, never broadcast.
  if (!unresolvedTerm && xs.some((x) => isFiniteBroadcastParticipant(x))) {
    const r = broadcastOverIndexedCollections(
      xs[0].engine,
      'Add',
      xs,
      false,
      true
    );
    if (r) return r;
  }

  // Tuples (points/vectors, incl. a tuple with a collection component such as
  // `(-6, n)` with `n` a list) add component-wise (never broadcast).
  if (xs.some((x) => isTuple(x))) return addTuples(xs[0].engine, xs, false);

  // An absent term (`Missing`, or a product or negation of one) makes the
  // sum `Missing`, as the `Add` operator answers at evaluation: `Missing`
  // is a result only, and an operator over it gives `Missing`
  // (`docs/ERROR-MODEL.md`). So `ce.box('Missing').add(ce.box(1))` is
  // `Missing`. A term that is collection-typed but has no value yet
  // (`L: list<number>`) keeps the sum inert: once it resolves, the absence
  // is broadcast over its cells.
  if (
    xs.some((x) => isAbsentArithmeticOperand(x)) &&
    !xs.some((x) => !isAbsentSymbol(x) && isUnresolvedCollectionOperand(x))
  )
    return xs[0].engine.Missing;

  // A kind value among the terms (a residue class): only the hooks of the
  // kinds apply, after the broadcast over a collection above
  // (`kindArithmetic()`). The terms that hold no kind value are added by
  // this function.
  const kind = kindArithmetic(xs[0].engine, 'Add', xs, addArray);
  if (kind !== undefined) return kind;

  return new Terms(xs[0].engine, xs).asExpression();
}

export function addN(...xs: ReadonlyArray<Expression>): Expression {
  return addNEvaluated(xs);
}

/**
 * The same as `addN`, but an operand `xs[i]` with `numeric[i] === true` is
 * already the result of a numeric evaluation, and it is not numericized
 * again. The `Add` evaluate handler uses this: it has already evaluated its
 * operands numerically, and a second numeric evaluation of each operand
 * made the cost of nested sums and products double at each level.
 *
 * The other operands are numericized once, with `.N()`, and the terms are
 * not numericized again after that. So a term can stay exact in one case:
 * when the `.N()` of a symbol returns the symbol's value WITHOUT
 * numericizing it. `BoxedSymbol._N` does this for a call-frame value that
 * mentions the symbol itself (a self-referential binding), to stop an
 * infinite recursion. That guard is a backstop: in the usual routes, the
 * lookup of the value skips the call frame and the value is numericized.
 * Do not add a second `.N()` of every term to cover this case: that second
 * `.N()` is what made the cost of nested sums double at each level.
 */
export function addNEvaluated(
  xs: ReadonlyArray<Expression>,
  numeric?: ReadonlyArray<boolean>
): Expression {
  console.assert(xs.length > 0);
  if (xs.some(isInvalidNonCollection))
    return libraryFn(xs[0].engine, 'Add', xs);

  // Ellipsis fold barrier: stay inert for a notational sum.
  if (xs.some((x) => isContinuationOperand(x)))
    return libraryFn(
      xs[0].engine,
      'Add',
      xs.map((x) => x.canonical)
    );

  // An operand typed by index reads only (`operandHoldsIndexReadTuple()`) is
  // evaluated before any dispatch: its type says `tuple`, and the
  // collection dispatches below would hold it whole, as a point, while its
  // value can be a list. `L ↦ L[1] + L + Range(1, 2)` on `[3, 4]` is
  // `[7, 9]`, not `[[7, 8], [8, 9]]`. The operand is then marked numeric, so
  // a valueless one is not evaluated again.
  if (xs.some((x, i) => !numeric?.[i] && operandHoldsIndexReadTuple(x))) {
    const marked = xs.map(
      (x, i) => numeric?.[i] === true || operandHoldsIndexReadTuple(x)
    );
    return addNEvaluated(
      xs.map((x, i) => (marked[i] && !numeric?.[i] ? x.N() : x)),
      marked
    );
  }

  // A collection-TYPED but valueless term vetoes the element-wise dispatch
  // here exactly as it does on the exact route (see `add`).
  let unresolvedTerm = hasUnresolvedCollectionOperand(
    xs,
    isBroadcastableCollection
  );
  // A definite length disagreement outranks the veto here too (see `add`).
  if (unresolvedTerm) {
    const mismatch = broadcastLengthMismatch(xs[0].engine, xs);
    if (mismatch) return mismatch;
  }

  // Unknown/infinite-length indexed collection → lazy `Map` (see `add`, which
  // documents why this precedes the tensor branch); the `N`-wrap threads
  // through so elements float on access.
  if (!unresolvedTerm && xs.some(isUnknownLengthBroadcast))
    return lazyBroadcastMap(
      xs[0].engine,
      'Add',
      xs,
      isBroadcastableCollection,
      true
    );

  // Check if any operands are tensors
  const hasTensors = xs.some((x) => isTensorValue(x));
  if (!unresolvedTerm && hasTensors) {
    // Evaluate tensors numerically
    xs = xs.map((x, i) =>
      numeric?.[i] ? x : isTensorValue(x) ? x.evaluate() : x.N()
    );
    const r = addTensors(xs[0].engine, xs, true);
    if (r) return r;
  }

  // Broadcast over a non-tensor finite indexed collection (see `add` — checked
  // before the tuple branch so `List + Tuple` broadcasts; tuples excluded).
  if (!unresolvedTerm && xs.some((x) => isFiniteBroadcastParticipant(x))) {
    const r = broadcastOverIndexedCollections(
      xs[0].engine,
      'Add',
      xs,
      true,
      true
    );
    if (r) return r;
  }

  // Tuples (points/vectors) add component-wise (never broadcast). An INERT
  // result (still an `Add`) falls through: a raw sibling operand (an
  // unevaluated `Multiply` that yields a tuple, say) blocks the combine
  // here, but becomes visible to the post-evaluation re-dispatch below,
  // whose tuple branch returns unconditionally (Tycho item 52).
  // A collection-TYPED co-operand that is not yet a collection by capability
  // (a pure raw operand, evaluated once by the `.N()` map below) would be
  // mis-combined here as a point component; the post-evaluation re-dispatch
  // sees it as the collection it becomes — see the matching guard in `mulN`.
  let tupleInert = false;
  if (xs.some((x) => isTuple(x))) {
    if (xs.some((x) => !isTuple(x) && isBroadcastCollectionType(x)))
      tupleInert = true;
    else {
      const r = addTuples(xs[0].engine, xs, true);
      if (r.operator !== 'Add') return r;
      tupleInert = true;
    }
  }

  // Don't N() the number literals (fractions) to avoid losing precision
  xs = xs.map((x, i) =>
    numeric?.[i] ? x : isNumber(x) ? x.evaluate() : x.N()
  );

  // Post-evaluation re-dispatch (Tycho item 52): an operand may only have
  // BECOME a collection through the numeric evaluation above (`Mod(L,11)`
  // over a list `L` → a lazy `Map`) — the raw-operand dispatches missed it
  // and the sum was left inert (`0.2·collection + k` unreduced). Mirrors the
  // pre-evaluation branches; linear (no re-entry), so a non-broadcastable
  // fall-through can't loop. Gated on a function-headed mapped operand so
  // the hot all-numeric path (every element of a broadcast drain) pays a
  // single cheap `isFunction` sweep, not per-operand type computations.
  if (tupleInert || xs.some((x) => isFunction(x))) {
    // Recomputed over the numericized operands: `.N()` can turn a raw operand
    // into a collection, which changes who the participants are.
    unresolvedTerm = hasUnresolvedCollectionOperand(
      xs,
      isBroadcastableCollection
    );
    if (unresolvedTerm) {
      const mismatch = broadcastLengthMismatch(xs[0].engine, xs);
      if (mismatch) return mismatch;
    }
    if (!unresolvedTerm && xs.some(isUnknownLengthBroadcast))
      return lazyBroadcastMap(
        xs[0].engine,
        'Add',
        xs,
        isBroadcastableCollection,
        true
      );
    if (!unresolvedTerm && xs.some((x) => isTensorValue(x))) {
      const rt = addTensors(xs[0].engine, xs, true);
      if (rt) return rt;
    }
    if (!unresolvedTerm && xs.some((x) => isFiniteBroadcastParticipant(x))) {
      const r = broadcastOverIndexedCollections(
        xs[0].engine,
        'Add',
        xs,
        true,
        true
      );
      if (r) return r;
    }
    if (xs.some((x) => isTuple(x))) return addTuples(xs[0].engine, xs, true);
  }

  // Every operand is now the result of a numeric evaluation, so `Terms.N()`
  // does not numericize the terms again. A value that the self-referential
  // backstop of `BoxedSymbol._N` returns without numericizing it stays as it
  // is (see the comment of this function).
  return new Terms(xs[0].engine, xs).N(true);
}

/**
 * Add numeric tuples (points/vectors in ℝⁿ) component-wise.
 * - All operands literal tuples of equal arity → a component-wise `Tuple`.
 * - A scalar operand mixed in → `incompatible-type` (defensive; T2 rejects
 *   most `scalar + tuple` at canonicalization).
 * - Statically-known unequal arity → `incompatible-type` at evaluation.
 * - A symbolic tuple operand (no accessible components) → symbolic `Add`.
 */
function addTuples(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  numericApproximation: boolean
): Expression {
  // A declared/literal scalar cannot be added to a point. A merely-inferred
  // scalar stays symbolic (inference is retractable — see
  // `isProvablyScalarNumber`), falling through to the symbolic `Add` below.
  if (ops.some((x) => isProvablyScalarNumber(x)))
    return ce.error(['incompatible-type', 'tuple', 'number']);

  // An absent addend (`Missing`) beside a point makes the
  // whole point absent: a tuple is atomic, so there is no cell for the
  // absence to land in (`docs/ERROR-MODEL.md` §3). The `Add` operator already
  // answers `Missing` at evaluation; the `.add()` method stayed an inert
  // `"Missing" + (1, 2)`. A negated or scaled absence is an absent addend
  // too (`isAbsentArithmeticOperand`): `(1, 2).sub(Missing)` adds
  // `Negate(Missing)`, and it stayed an inert `(1, 2) - "Missing"`.
  if (ops.some((x) => isAbsentScalarTerm(x))) return ce.Missing;

  // Enforce equal arity when statically known.
  const arities = ops.map((x) => numericTupleArity(x));
  const arity = arities[0];
  if (
    arity !== undefined &&
    arities.every((a) => a !== undefined) &&
    !arities.every((a) => a === arity)
  )
    return ce.error(['incompatible-type', 'tuple', 'tuple']);

  // Compute now only when every tuple exposes its components; otherwise stay
  // symbolic (e.g. `z + (1,2)` with `z` a tuple-typed symbol).
  if (!ops.every((x) => hasAccessibleComponents(x) && isFunction(x)))
    return libraryFn(ce, 'Add', ops);

  const n = isFunction(ops[0]) ? ops[0].nops : 0;
  const components: Expression[] = [];
  for (let i = 0; i < n; i++) {
    // Evaluate each part first: a raw component like `0.3n` with `n` a list
    // must materialize before the sum, or the recursive `add`/`addN` sees a
    // non-iterable operand and stays inert.
    const parts = ops.map((x) => {
      const c = isFunction(x) ? x.ops[i] : x;
      return numericApproximation ? c.N() : c.evaluate();
    });
    // An absent component (`Missing`) makes the sum of the components
    // `Missing`, as the `Add` operator answers: `(1, Missing) + (1, 1)` is
    // `(2, Missing)`, as `-(1, Missing)` is `(-1, Missing)`.
    if (parts.some((p) => isAbsentSymbol(p))) {
      components.push(ce.Missing);
      continue;
    }
    components.push(
      numericApproximation ? addNEvaluated(parts) : addArray(parts)
    );
  }
  return ce.tuple(...components);
}

/**
 * Add tensors element-wise, with scalar broadcasting support.
 * - Tensor + Tensor: element-wise addition (shapes must match)
 * - Scalar + Tensor: broadcast scalar to all elements
 *
 * When `numericApproximation` is true (the `addN` route), each cell sum is
 * made numeric. Otherwise each cell sum stays exact.
 */
function addTensors(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  numericApproximation: boolean
): Expression | undefined {
  // Separate tensors and scalars. Pack each tensor operand once, here at
  // entry (not per element access below).
  const tensors: Tensor<TensorDataType>[] = [];
  // For each tensor, which of its elements are floats (`elementFloatMask()`).
  // Each cell sum is a float when one of its elements is a float.
  const floatMasks: (readonly boolean[] | undefined)[] = [];
  const scalars: Expression[] = [];

  // This kernel is for a sum of two or more tensors (see the decline for a
  // lone tensor below). The operands are counted before any is packed:
  // packing a list of ten thousand numbers to find that it is the only
  // tensor cost more than the element-wise route that then adds it.
  const values = ops.map((op) => op.evaluate());
  let tensorCount = 0;
  for (const value of values) if (isTensorValue(value)) tensorCount += 1;
  if (tensorCount < 2) return undefined;

  // Two long lists of machine numbers are added on their doubles.
  const pair = machinePairBroadcast(
    ce,
    'Add',
    values,
    MAX_SIZE_EAGER_COLLECTION,
    numericApproximation
  );
  if (pair !== undefined) return pair;

  for (const evaluated of values) {
    if (isTensorValue(evaluated)) {
      const packed = packTensor(ce, evaluated);
      // A tensor-VALUED operand that fails to pack (non-kernel-admissible
      // cells — colors, tuples, …) must NOT fall into the scalar bucket:
      // "adding" a whole collection to every cell would produce a wrong,
      // nested result. Decline the entire kernel; the caller falls through
      // to the generic elementwise broadcast path.
      if (!packed) return undefined;
      tensors.push(packed);
      floatMasks.push(elementFloatMask(evaluated, packed));
    } else {
      // A COLLECTION that is not a tensor value (a `Range`, a `Filter`/
      // `Take`/`Reverse` view, or the lazy `Map` that a broadcast over more
      // than `MAX_SIZE_EAGER_COLLECTION` elements produces) must NOT fall
      // into the scalar bucket: the loops below start each cell's sum at the
      // combined SCALAR sum, so a collection there makes every cell of the
      // result a whole collection — `[1,2,3] + [4,5,6] + Range(1,3)` became
      // `[[6,7,8],[8,9,10],[10,11,12]]` instead of the element-wise
      // `[6,9,12]`, with only the diagonal correct. Decline the kernel so the
      // caller falls through to `broadcastOverIndexedCollections`, which zips
      // it. The `tensors.length < 2` decline below does NOT cover this: two
      // plain lists plus one collection view leaves exactly two tensors.
      // Tuples are excluded by `isBroadcastableCollection` — they add
      // component-wise by design (`addTuples`).
      if (isBroadcastableCollection(evaluated)) return undefined;
      scalars.push(evaluated);
    }
  }

  // A lone tensor combined only with scalars is an *elementwise* broadcast
  // (scalar added to every cell). Per the tensor-view design that case uses
  // the generic broadcast path (no packing), which preserves the honest cell
  // type of the result; `addTensors` re-boxes to a literal `List` that takes
  // the legacy numeric-lift type. Decline here so the caller falls through to
  // `broadcastOverIndexedCollections`. Also covers the "nothing packed"
  // case (every tensor-valued operand was non-kernel-admissible, e.g. a
  // point-list of tuples). Genuine tensor⊗tensor sums stay on this path.
  if (tensors.length < 2) return undefined;

  // Get the reference shape from the first tensor
  const referenceShape = tensors[0].shape;

  // Tensors of different ranks whose shapes nest (the shape of each one is a
  // prefix of the shape of the deepest) add element by element along the
  // first axes: element `i` of a vector is added to row `i` of a matrix, so
  // `[1, 2] + [[1, 2, 3], [4, 5, 6]]` is `[[2, 3, 4], [6, 7, 8]]`. That is the
  // element-wise broadcast, which the caller applies when this kernel
  // declines. The same sum of symbols that hold these values took that route
  // already (user decision 2026-10-23, ROADMAP CE-399). Shapes that do not
  // nest (`[3]` against `[2, 2]`) are an error below.
  const deepest = tensors.reduce((a, t) =>
    t.shape.length > a.shape.length ? t : a
  ).shape;
  if (
    tensors.some((t) => t.shape.length !== deepest.length) &&
    tensors.every((t) => t.shape.every((dim, j) => dim === deepest[j]))
  )
    return undefined;

  // Validate all tensors have the same shape
  for (let i = 1; i < tensors.length; i++) {
    const shape = tensors[i].shape;
    if (
      shape.length !== referenceShape.length ||
      !shape.every((dim, j) => dim === referenceShape[j])
    ) {
      return ce.error(
        'incompatible-dimensions',
        `${referenceShape.join('x')} vs ${shape.join('x')}`
      );
    }
  }

  // The sum of one cell: the scalars plus the cell of each tensor at the
  // same position. The `.add()` method is fast, but it folds two exact
  // number literals to a float: `[√2, 2] + [1, 1]` became `[2.414…, 3]`
  // instead of `[1 + √2, 3]`. So the method is used only where it cannot
  // lose exactness: under a numeric approximation (the terms are already
  // numeric), and for number literals when the result is exact or a term is
  // a float. The other cells go to the exact `add()` function, which costs
  // about four times more per cell.
  const cellSum = (cells: Expression[]): Expression => {
    const terms = [...scalars, ...cells];
    if (numericApproximation || terms.every((x) => isNumber(x))) {
      let sum: Expression = ce.Zero;
      for (const x of terms) sum = sum.add(x);
      sum = sum.evaluate();
      if (
        numericApproximation ||
        !isNumber(sum) ||
        sum.isExact ||
        terms.some((x) => isNumber(x) && !x.isExact)
      )
        return sum;
    }
    return addArray(terms).evaluate();
  };

  // Build the nested `List` of the cell sums, for a tensor of any rank. The
  // data of a packed tensor and its float mask are in row-major order, so the
  // cells are visited in the order of their flat index.
  let flat = 0;
  const build = (axis: number): Expression => {
    const items: Expression[] = [];
    for (let i = 0; i < referenceShape[axis]; i++) {
      if (axis + 1 < referenceShape.length) {
        items.push(build(axis + 1));
        continue;
      }
      const k = flat++;
      items.push(
        cellSum(
          tensors.map((tensor, t) =>
            tensorCellExpression(
              ce,
              tensor.data[k] ?? ce.Zero,
              floatMasks[t]?.[k] === true
            )
          )
        )
      );
    }
    return ce.expr(['List', ...items]);
  };
  return build(0);
}

/**
 * True when `x` is a sum whose terms the sum of `Terms` can read: a call
 * `Add(…)` that is not a call of a user function `Add`
 * (`callsLibraryReplacement()`). A call of a user `Add` is one term, and so is
 * a sum with a spread argument, `Add(...xs)`.
 */
function isLibrarySum(x: Expression): x is Expression & { ops: Expression[] } {
  return (
    isFunction(x, 'Add') &&
    !callsLibraryReplacement(x, 'Add') &&
    !isSpreadArithmetic(x)
  );
}

//
// Terms class — represents a sum of terms with coefficients
//

// Represent a sum of terms
export class Terms {
  private engine: ComputeEngine;
  private terms: {
    coef: NumericValue[];
    term: Expression;
    original?: Expression;
    /** The coefficient and the term as given, when `term` is the split form
     * of a root (`splitNumericRoot()`). The constructor restores them when no
     * like term was found. */
    unsplit?: { coef: NumericValue; term: Expression };
  }[] = [];
  /** The indexes in `terms` of the entries whose `term` has a given hash, in
   * increasing order. `find` reads only the entries with the hash of its
   * argument, so finding a like term does not scan all the terms. This is
   * correct because two expressions that are `isSame` have the same hash.
   * Entries with the same hash that are not `isSame` (a hash collision) are
   * told apart by the `isSame` test in `find`. */
  private index = new Map<number, number[]>();

  constructor(ce: ComputeEngine, terms: ReadonlyArray<Expression>) {
    this.engine = ce;
    let posInfinityCount = 0;
    let negInfinityCount = 0;
    // Whether a term `±∞·c` with a `c` of unknown sign was kept in the sum.
    let unsignedInfiniteTerm = false;
    // We're going to keep track of numeric values in an array, so that we can
    // sum them exactly at the end (some inexact values may cancel each other,
    // for example (0.1 - 0.1 + 1/4) -> 1/4.
    // If we added as we go, we would get 0.25.
    const numericValues: NumericValue[] = [];
    // Add one term, scaled by `scale` when it is a term of a sum that is a
    // term of this one. Return true when the term absorbs the whole sum
    // (`~oo` or `NaN`).
    const addTerm = (term: Expression, scale?: NumericValue): boolean => {
      // `~oo` absorbs the whole sum: adding anything to the single undirected
      // point at infinity leaves it there, and it must be caught HERE, before
      // the signed-infinity counters below — those track only real ±∞ and
      // would otherwise return `+oo` for `∞ + ~oo`, silently dropping the
      // `~oo` term.
      //
      // The test is on the VALUE, not the type: `~oo` types `number` (the
      // non-finite typing convention admits an undirected infinity at the top
      // type only), so a `complex` type test — which is what this guard used —
      // no longer selects it. An infinity with a non-zero imaginary part is
      // exactly the undirected one: a real ±∞ has `im === 0`.
      // `isNumber` is tested first: it is cheap, and `isInfinity` on a
      // function expression computes the type of the whole expression.
      if (isNumber(term) && term.isInfinity && term.isComplex) {
        this.terms = [{ term: ce.ComplexInfinity, coef: [] }];
        return true;
      }
      // A function expression never answers `isNaN === true` (it answers
      // `false` or `undefined`), and for it the question computes the type
      // of the whole expression. So it is not asked of a function: for an
      // `Add` of many terms, that type walk made each addition cost as much
      // as the number of terms.
      //
      // The answer is `NaN`.
      //
      // Only a NUMBER LITERAL is read here: `isNaN` of a symbol reads its
      // current value, and a sum built from the symbol must not depend on it
      // (with `w := NaN`, `w + 1` stayed `NaN` after `w := 4`). The symbol
      // stays a term, and `evaluate()` reads its value.
      if (isNumber(term) && term.isNaN) {
        this.terms = [{ term: ce.NaN, coef: [] }];
        return true;
      }

      // A term that is a sum is not split: the split of the whole sum
      // (`toNumericValue()`) factors it, which costs as much as the sum is
      // large, and its common factor is a float when one coefficient is a
      // float with an integer value: `(6x + 4.0y) + z` became
      // `6.0x + 4.0y + z`.
      const [split, factor] = isFunction(term, 'Add')
        ? [ce._numericValue(1), term]
        : exactSplit(ce, term);
      const [coef, rest] = scale
        ? scaleSplit(ce, scale, split, factor)
        : [split, factor];
      // A sum, or a multiple of a sum `k·(a + b)`: each of its terms, scaled
      // by `k`, goes through the tests below, as in the expanded sum. An
      // `∞`, a `±∞·c` of unknown sign or a `NaN` inside it then decides the
      // result as it does in the flat sum: added whole, `(∞·c + x) − ∞` gave
      // `−∞`. With an infinite `k`, the terms are not tested one by one:
      // `−∞·(x + 1)` is `+∞` at `x = −2`, where `−∞·x − ∞` is `∞ − ∞`. The
      // tests below read `k·(a + b)` as one term, with the sign of the sum.
      const notFinite =
        coef.isPositiveInfinity ||
        coef.isNegativeInfinity ||
        coef.isComplexInfinity ||
        coef.isNaN;
      if (isLibrarySum(rest) && !notFinite) {
        for (const x of rest.ops) if (addTerm(x, coef)) return true;
        return false;
      }
      // An infinite coefficient absorbs the sum only when the sign of the
      // term is known: a pure `±∞`, or `±∞·c` with a `c` of decided sign,
      // which can flip it. With a `c` of unknown sign the term stays in the
      // sum: `∞·c + 1` is `−∞` at `c < 0` and `0·∞` at `c = 0`, so it is
      // not `+∞`. (`∫_{−∞}^{x} e^{−(z−m)²/(2s²)} dz` reached this fold with
      // `−∞·√(s⁻²) + m·√(s⁻²)`, the argument of its `Erf` at the lower
      // bound, and lost the guard `√(s⁻²) > 0` that the same integral
      // carries at `m = 0`.)
      if (coef.isPositiveInfinity || coef.isNegativeInfinity) {
        const restSign = rest.isSame(1)
          ? 1
          : rest.isPositive === true
            ? 1
            : rest.isNegative === true
              ? -1
              : 0;
        if (restSign !== 0) {
          if (coef.isPositiveInfinity === (restSign === 1))
            posInfinityCount += 1;
          else negInfinityCount += 1;
        } else unsignedInfiniteTerm = true;
      }

      if (rest.isSame(1)) {
        if (!coef.isZero || !coef.isExact) numericValues.push(coef);
      } else this._add(coef, rest, scale ? undefined : term);
      return false;
    };
    for (const term of terms) if (addTerm(term)) return;

    // `∞·c − ∞·c` with a `c` of unknown sign: both infinite coefficients
    // were kept on the same term, and their sum has no value. The form is
    // indeterminate, as `∞ − ∞` is below.
    if (unsignedInfiniteTerm) {
      for (const { coef } of this.terms) {
        if (
          coef.some((v) => v.isPositiveInfinity) &&
          coef.some((v) => v.isNegativeInfinity)
        ) {
          this.terms = [{ term: ce.NaN, coef: [] }];
          return;
        }
      }
    }

    // `∞ − ∞` is the indeterminate form: `NaN`.
    if (posInfinityCount > 0 && negInfinityCount > 0) {
      this.terms = [{ term: ce.NaN, coef: [] }];
      return;
    }
    // A signed infinity absorbs the sum only when no term `±∞·c` of unknown
    // sign was kept: `∞·c + ∞` is `∞ − ∞` at `c < 0`, so it stays a sum
    // (the pure `∞` is a numeric term of it).
    if (unsignedInfiniteTerm) {
      posInfinityCount = 0;
      negInfinityCount = 0;
    }
    if (posInfinityCount > 0) {
      this.terms = [{ term: ce.PositiveInfinity, coef: [] }];
      return;
    }
    if (negInfinityCount > 0) {
      this.terms = [{ term: ce.NegativeInfinity, coef: [] }];
      return;
    }
    if (numericValues.length === 1) {
      this._add(numericValues[0], ce.One);
    } else if (numericValues.length > 0) {
      // We're doing an exact sum, we may have multiple terms: a
      // rational and a radical. We need to sum them separately.
      nvSum(ce, numericValues).forEach((x) => this._add(x, ce.One));
    }

    // A root that merged with no other term is kept as it was given
    for (const x of this.terms) {
      if (x.unsplit === undefined || x.coef.length !== 1) continue;
      x.coef = [x.unsplit.coef];
      x.term = x.unsplit.term;
    }
  }

  private _add(
    coef: NumericValue,
    term: Expression,
    original?: Expression
  ): void {
    if (term.isSame(0)) return;
    // A float `0` coefficient (`0.0·x`, or `0.0` itself) is the float `0`:
    // it is kept as a numeric term, so the sum stays numeric.
    // A list with no value yet, and a term with no finite value, go on with
    // their zero coefficient, so that they merge with a like term: see
    // `zeroTimesTerm()`.
    if (coef.isZero && !staysWithZeroCoefficient(term)) {
      if (!coef.isExact && !term.isSame(1)) this._add(coef, this.engine.One);
      else if (!coef.isExact)
        this.push({ coef: [], term: this.engine.number(coef) });
      return;
    }
    if (term.isSame(1)) {
      // We have a numeric value. Keep it in the terms,
      // so that "1+sqrt(3)" remains exact.
      const ce = this.engine;
      this.push({ coef: [], term: ce.number(coef) });
      return;
    }

    // A sum with a coefficient that is not finite is kept whole:
    // `−∞·(x + 1)` is `+∞` at `x = −2`, where `−∞·x − ∞` is `∞ − ∞`.
    if (
      isLibrarySum(term) &&
      !(
        coef.isPositiveInfinity ||
        coef.isNegativeInfinity ||
        coef.isComplexInfinity ||
        coef.isNaN
      )
    ) {
      for (const x of term.ops) {
        const [c, t] = exactSplit(this.engine, x);
        this._add(coef.mul(c, this.engine.precision), t);
      }
      return;
    }

    if (
      isFunction(term, 'Negate') &&
      !callsLibraryReplacement(term, 'Negate')
    ) {
      this._add(coef.neg(), term.op1);
      return;
    }

    // A number is a factor that the coefficient cannot hold: `√1009·√1013` has
    // no exact value, and its split is the coefficient `√1009` and the term
    // `√1013`.
    if (isNumber(term))
      [coef, term] = normalizeRadicalSplit(this.engine, coef, term);

    // `∛(2y)` and `∛2·∛y` are like terms: a product of roots has the split
    // form, so the root is compared in that form.
    let unsplit: { coef: NumericValue; term: Expression } | undefined;
    const split = splitNumericRoot(term);
    if (split !== undefined) {
      unsplit = { coef, term };
      coef = coef.mul(split[0], this.engine.precision);
      term = split[1];
    }

    // Try to find a like term, i.e. if "2x", look for "x". A term that draws
    // (`Random()`, a call of a function with the `random` effect) is not
    // merged with a like term: two draws are two independent values, and
    // `Random() + Random()` is not `2Random()`. The test is made only when a
    // like term was found, so a sum with no repeated term does not pay for it.
    const i = this.find(term);
    if (i >= 0 && isMergeable(term)) {
      // There was an existing term matching: add the coefficients
      this.terms[i].coef.push(coef);
      return;
    }

    // This is a new term: just add it
    console.assert(!isNumber(term) || term.isExact);
    this.push({ coef: [coef], term, original, unsplit });
  }

  /** Add an entry at the end of `terms`, and record its index in `index`. */
  private push(entry: {
    coef: NumericValue[];
    term: Expression;
    original?: Expression;
    unsplit?: { coef: NumericValue; term: Expression };
  }): void {
    const h = entry.term.hash;
    const bucket = this.index.get(h);
    if (bucket) bucket.push(this.terms.length);
    else this.index.set(h, [this.terms.length]);
    this.terms.push(entry);
  }

  /** The index of the first entry whose `term` is `isSame` as `term`, or -1.
   * The bucket holds its indexes in increasing order, so the result is the
   * same as a linear scan of `terms`. */
  private find(term: Expression): number {
    const bucket = this.index.get(term.hash);
    if (!bucket) return -1;
    for (const i of bucket) if (this.terms[i].term.isSame(term)) return i;
    return -1;
  }

  /** The numeric value of the sum.
   *
   * When `termsAreNumeric` is true, the caller states that each operand given
   * to the constructor is already the result of a numeric evaluation. Then a
   * term (an operand, or a part of an operand such as `x` in `2x`) is not
   * numericized again. Numericizing it again evaluated each nested sum or
   * product one more time at each level of nesting, so the cost doubled at
   * each level. A term that is not numeric stays as it is: see
   * `addNEvaluated` for the one case (the self-referential backstop of
   * `BoxedSymbol._N`) where an operand can be not fully numeric. */
  N(termsAreNumeric = false): Expression {
    const ce = this.engine;

    const terms = this.terms;

    if (terms.length === 0) return ce.Zero;

    const rest: Expression[] = [];
    const numericValues: NumericValue[] = [];
    // The float `0` of like terms that cancel, and whether a term kept in
    // the sum has a float coefficient: see `asExpression()`.
    let cancelledFloat: NumericValue | undefined;
    let floatTermKept = false;

    // Gather all the numericValues and the rest
    for (const { coef, term } of terms) {
      if (coef.length === 0) {
        if (isNumber(term)) {
          if (typeof term.numericValue === 'number')
            numericValues.push(ce._numericValue(term.numericValue));
          else numericValues.push(term.numericValue);
        } else rest.push(term);
      } else {
        const sum = coef
          .reduce((acc, x) => acc.add(x, ce.precision))
          .N(ce.precision);
        // A sum of coefficients with a float in it is a float coefficient:
        // `0.5x + 0.5x` is `1.0·x`, and `0.5x - 0.5x` is the float `0`
        const exactCoef = coef.every((x) => x.isExact);

        if (sum.isZero) {
          const kept = zeroTimesTerm(ce, sum, term);
          if (kept?.isNaN && !this.outlastsNaN()) return ce.NaN;
          if (kept !== undefined) rest.push(kept);
          else if (!exactCoef) cancelledFloat ??= sum;
          continue;
        }

        if (!exactCoef) floatTermKept = true;
        const termN = termsAreNumeric ? term : term.N();
        if (sum.eq(1, ce.precision) && exactCoef) rest.push(termN);
        else if (sum.eq(-1, ce.precision) && exactCoef) rest.push(termN.neg());
        else rest.push(termN.mul(ce.expr(sum)));
      }
    }
    if (cancelledFloat && !floatTermKept) numericValues.push(cancelledFloat);

    const sum = nvSumN(ce, numericValues);
    if (!sum.isZero || numericValues.some((x) => !x.isExact)) {
      if (rest.length === 0) return ce.expr(sum);
      rest.push(ce.expr(sum));
    }
    return canonicalAdd(ce, rest);
  }

  /**
   * Does a term keep the sum when another term is `NaN`? With a list with no
   * value yet, the sum is a list of `NaN`. With a term whose evaluation gives an
   * error (`sin(∞·x)`), the sum is that error.
   */
  private outlastsNaN(): boolean {
    return this.terms.some(
      (t) => isUnresolvedList(t.term) || holdsErrorAtInfinity(t.term)
    );
  }

  asExpression(): Expression {
    const ce = this.engine;

    const terms = this.terms;

    if (terms.length === 0) return ce.Zero;

    // Like terms whose float coefficients cancel (`0.5x - 0.5x`) give the
    // float `0`, which keeps a sum of exact terms numeric: `0.5x - 0.5x + y`
    // is `y + 0.0`. When another term of the sum has a float coefficient,
    // the sum is numeric without it, and the float `0` is left out:
    // `0.5x - 0.5x + 0.3y` is `0.3y`, not `0.3y + 0.0`.
    const cancelledFloats = new Set<Expression>();
    let floatTermKept = false;

    const ops = terms.map(({ coef, term, original }) => {
      // Add the coefficients
      if (coef.length === 0) return term;

      const coefs = nvSum(ce, coef);
      if (coefs.length === 0) return term;
      if (coefs.length > 1) {
        if (coefs.some((x) => !x.isExact)) floatTermKept = true;
        const coefSum = canonicalAdd(
          ce,
          coefs.map((x) => ce.expr(x))
        );
        if (term.isSame(1)) return coefSum;
        // Two numbers are ordered by the canonical product, by their
        // radicals: `2√1009·√1013`
        if (isNumber(term))
          return libraryFunction(ce, 'Multiply', [coefSum, term]);
        return libraryFn(ce, 'Multiply', [coefSum, term].sort(order));
      }
      const sum = coefs[0];
      if (sum.isNaN) return ce.NaN;
      // A float sum of coefficients stays a float coefficient: `0.5x + 0.5x`
      // is `1.0·x`, and `0.5x - 0.5x` is the float `0`
      if (sum.isZero) {
        const kept = zeroTimesTerm(ce, sum, term);
        if (kept !== undefined) return kept;
        if (sum.isExact) return ce.Zero;
        // A new boxed number: the filter below tells it apart from a
        // float `0` operand of the sum by its identity.
        const zero = ce.number(sum);
        cancelledFloats.add(zero);
        return zero;
      }
      if (!sum.isExact) floatTermKept = true;
      if (sum.eq(1, ce.precision) && sum.isExact) return term;
      if (sum.eq(-1, ce.precision) && sum.isExact) return term.neg();
      if (term.isSame(1)) return ce.expr(sum);

      // The product of two exact numbers that has no exact value stays a
      // product: `term.mul()` would compute it as a float.
      if (isNumber(term) && sum instanceof ExactNumericValue)
        return libraryFunction(ce, 'Multiply', [ce.number(sum), term]);

      // The original canonical product has this same exact coefficient
      // and remainder, so keep it and its cached type. A collection still
      // goes through multiplication, which broadcasts over its elements.
      if (
        coef.length === 1 &&
        isFunction(original, 'Multiply') &&
        original.isCanonical &&
        original.isValid &&
        original.ops.length === 2 &&
        original.op2 === term &&
        isNumber(original.op1) &&
        original.op1.isExact &&
        isSubtype(sum.type, 'rational') &&
        original.op1.isSame(ce.number(sum)) &&
        term.type.matches('number')
      )
        return original;

      return term.mul(ce.expr(sum));
    });

    // `ln(∞·x) - ln(∞·x) + y` is `NaN`: the `NaN` absorbs the other terms,
    // except those of `outlastsNaN()`.
    if (ops.some((x) => isNumber(x) && x.isNaN) && !this.outlastsNaN())
      return ce.NaN;

    if (cancelledFloats.size === 0) return canonicalAdd(ce, ops);
    const others = ops.filter((x) => !cancelledFloats.has(x));
    if (floatTermKept) return canonicalAdd(ce, others);

    // The float `0` is added to the terms that are numbers or constants with
    // a numeric value, as `N()` does: `0.5x - 0.5x + 1` is `1.0` and
    // `0.5x - 0.5x + 2π` is `6.283…`, not the sums `0.0 + 1` and `0.0 + 2π`,
    // which a second evaluation turned into a float.
    const values: NumericValue[] = [];
    const rest: Expression[] = [];
    for (const x of [...cancelledFloats, ...others]) {
      const n = isNumber(x) || !x.isConstant ? x : x.N();
      if (isNumber(n) && n.isFinite === true) {
        const nv = n.numericValue;
        values.push(typeof nv === 'number' ? ce._numericValue(nv) : nv);
      } else rest.push(x);
    }
    if (values.length === cancelledFloats.size) return canonicalAdd(ce, ops);
    return canonicalAdd(ce, [...rest, ce.number(nvSumN(ce, values))]);
  }
}

/** Does the term of a sum change the sum when its coefficient is 0? See
 * `zeroTimesTerm()`. */
function staysWithZeroCoefficient(term: Expression): boolean {
  return (
    isUnresolvedList(term) || isNeverFinite(term) || holdsErrorAtInfinity(term)
  );
}

/**
 * The term of a sum with a zero coefficient, when it changes the sum;
 * `undefined` otherwise.
 *
 * - With `L: list<real>` and no value, `0·L` and `L - L` are lists of zeros of
 *   the length of `L`, so they stay in the sum: `L - L + 1` is a list of ones,
 *   not the scalar `1`.
 * - `0·ln(∞·x)` and `ln(∞·x) - ln(∞·x)` are `NaN` (`isNeverFinite()`).
 * - The evaluation of `0·sin(∞·x)` gives an error when `x` has a value, so the
 *   term stays (`holdsErrorAtInfinity()`).
 */
function zeroTimesTerm(
  ce: ComputeEngine,
  coef: NumericValue,
  term: Expression
): Expression | undefined {
  if (isUnresolvedList(term) || holdsErrorAtInfinity(term))
    return libraryFn(ce, 'Multiply', [
      coef.isExact ? ce.Zero : ce.number(coef),
      term,
    ]);
  return isNeverFinite(term) ? ce.NaN : undefined;
}

function nvSum(
  ce: ComputeEngine,
  numericValues: NumericValue[]
): NumericValue[] {
  const factory = ce._inexactNumericValue;
  return ExactNumericValue.sum(numericValues, factory, ce.precision);
}

function nvSumN(
  ce: ComputeEngine,
  numericValues: NumericValue[]
): NumericValue {
  const makeExact = (x: ConstructorParameters<typeof ExactNumericValue>[0]) =>
    new ExactNumericValue(x, factory);
  const factory = ce._inexactNumericValue;
  const prec = ce.precision;
  const result = ExactNumericValue.sum(numericValues, factory, prec);

  if (result.length === 0) return makeExact(0);
  if (result.length === 1) return result[0].N(prec);

  return result.reduce((acc, x) => acc.add(x, prec).N(prec));
}

/**
 * The coefficient and the rest of `term` (`term.toNumericValue()`), except
 * that a term with no float in it keeps an exact coefficient.
 * `toNumericValue()` computes the coefficient of `√(1 + 10⁻³⁰)` as the
 * square root of the rational `1 + 10⁻³⁰`, which has no exact form: it is
 * a big float, and at 21 digits it is `1`. Then `√(1 + 10⁻³⁰) − 1` was an
 * exact `0`. Such a term is kept whole, with the coefficient `1`.
 *
 * The coefficient is tested for the exact representation, not with
 * `isExact`: a big float with an integer value (the `1` above) answers
 * `isExact`. A non-finite coefficient (`∞`) is kept: the sum counts the
 * infinities by their coefficient. A number literal or a symbol is its own
 * coefficient, as before.
 */
function exactSplit(
  ce: ComputeEngine,
  term: Expression
): [NumericValue, Expression] {
  const [coef, rest] = term.toNumericValue();
  if (
    !isFunction(term) ||
    coef instanceof ExactNumericValue ||
    coef.isNaN ||
    coef.isPositiveInfinity ||
    coef.isNegativeInfinity ||
    coef.isComplexInfinity ||
    containsInexactLiteral(term)
  )
    return [coef, rest];
  return [ce._numericValue(1), term];
}

/**
 * The coefficient and the rest of a root, or of a fractional power, of a
 * product with a numeric factor, with that factor under its own root:
 * `∛(2y)` is `∛2·∛y`, and `∛(16y)` is `2·∛2·∛y`. This is the form that
 * `Product` gives to the root as a factor of a product. `undefined` when
 * `term` is not such a root, or when it cannot be split exactly.
 */
function splitNumericRoot(
  term: Expression
): [NumericValue, Expression] | undefined {
  if (!isFunction(term, 'Root') && !isFunction(term, 'Power')) return undefined;
  if (callsLibraryReplacement(term, term.operator)) return undefined;
  const base = term.op1;
  if (!isFunction(base, 'Multiply') && !isFunction(base, 'Divide'))
    return undefined;
  const numbers = base.ops.filter((x) => isNumber(x));
  if (!numbers.some((x) => x.isExact)) return undefined;
  // `∛(i·x)` is not `∛i·∛x` for a negative `x`
  if (numbers.some((x) => x.isComplex)) return undefined;
  if (!isNumber(term.op2) || !term.op2.isExact) return undefined;
  if (isFunction(term, 'Power') && term.op2.isInteger !== false)
    return undefined;
  if (!isMergeable(term) || !term.type.matches('number')) return undefined;
  // The product with the number literal `1` goes through `Product`
  const [coef, rest] = term.mul(term.engine.One).toNumericValue();
  if (!(coef instanceof ExactNumericValue) || rest.isSame(term))
    return undefined;
  return [coef, rest];
}

/**
 * The coefficient and the rest of `scale·split·rest`, where `split` and `rest`
 * are the split of a term.
 *
 * The product of two exact coefficients can have no exact value
 * (`√1013·√1009`): the coefficient would be a float. The split is then made
 * on the canonical product, which keeps one of the radicals as a factor of the
 * rest. A `rest` that is a number is such a factor, and the canonical product
 * can fold it with `scale`: `√1009·(√1009·√1013)` is `1009√1013`.
 */
function scaleSplit(
  ce: ComputeEngine,
  scale: NumericValue,
  split: NumericValue,
  rest: Expression
): [NumericValue, Expression] {
  const coef = scale.mul(split, ce.precision);
  const losesExactness =
    scale instanceof ExactNumericValue &&
    split instanceof ExactNumericValue &&
    !(coef instanceof ExactNumericValue) &&
    !coef.isNaN;
  if (!losesExactness && (!isNumber(rest) || rest.isSame(1)))
    return [coef, rest];
  return libraryFunction(ce, 'Multiply', [
    ce.number(scale),
    ce.number(split),
    rest,
  ]).toNumericValue();
}

/**
 * The coefficient and the term of the product of two exact numbers, written so
 * that like products have the same term: the term is the larger of the two
 * square roots, and the coefficient holds the rational factor, the sign and the
 * imaginary unit. `√1013·(−√1009·i)` is the coefficient `−√1009·i` and the term
 * `√1013`, as `√1013·(√1009·i)` is `√1009·i` and `√1013`. When one of the
 * numbers is a float, they are returned as given.
 */
function normalizeRadicalSplit(
  ce: ComputeEngine,
  coef: NumericValue,
  term: Expression & NumberLiteralInterface
): [NumericValue, Expression] {
  const value = term.numericValue;
  if (
    !(coef instanceof ExactNumericValue) ||
    !(value instanceof ExactNumericValue)
  )
    return [coef, term];

  // An exact value is one radical times a Gaussian rational
  const radicand = (x: ExactNumericValue) =>
    x.radical === 1 ? x.imRadical : x.radical;
  const root = (radical: number) => ce._numericValue({ radical });
  const prec = ce.precision;
  const [a, b] = [radicand(coef), radicand(value)];
  // `1/√r` is `√r/r`
  const inverse = (radical: number) =>
    ce._numericValue({ radical, rational: [1, radical] });
  const factor = coef
    .mul(inverse(a), prec)
    .mul(value.mul(inverse(b), prec), prec);
  return [
    factor.mul(root(Math.min(a, b)), prec),
    ce.number(root(Math.max(a, b))),
  ];
}

/** True when a number literal of `x`, at any depth, is not exact (a
 *  float). The value of a symbol is not read. */
function containsInexactLiteral(x: Expression): boolean {
  if (isNumber(x)) return !x.isExact;
  if (isFunction(x)) return x.ops.some((op) => containsInexactLiteral(op));
  return false;
}
