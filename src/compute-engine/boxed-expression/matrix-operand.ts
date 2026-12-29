import type { Expression } from '../global-types.js';
import type { Type } from '../../common/type/types.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import { readTypeVariablesAsBounds } from '../../common/type/instantiate.js';
import { isSubtype } from '../../common/type/subtype.js';
import {
  functionResult,
  resolveTypeAlias,
  signatureArms,
} from '../../common/type/utils.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { isFunction, isSymbol } from './type-guards.js';
import { isFunctionLiteralParameter } from './function-literal.js';
import { isWildcard } from './pattern-utils.js';
import { isListWaitingForRank } from './call-cells.js';
import { readsPossibleList } from './tensor-view.js';

/** An unknown source contract cannot acquire a scalar type from its use. */
function isFixedUnknownSymbol(x: Expression): boolean {
  return (
    isSymbol(x) &&
    x.type.type === 'unknown' &&
    x.valueDefinition?._fixedInitializationType === true
  );
}

/**
 * Can this operand be a matrix, although its type does not say so? This is
 * `true` when the type of the operand is not known to exclude a collection:
 * the type is `unknown` or `any` (the call `g(x)` of a function that was not
 * declared), a union such as `number | matrix`, or a collection that is not
 * known to be a matrix or a vector (`g(A)` with `A` a matrix has the type
 * `matrix<unknown^(2x2)>`). A tuple is not a matrix. An operand of a scalar
 * type (`number`, `real`, `integer`) is `false`.
 *
 * A symbol of type `unknown` (a symbol with no declaration and no value) is
 * `false`: a symbol used in a product is a number. `ce.box(['Multiply', 'A',
 * 'x'])` infers the type `number` for `x`, but `ce.parse('A x')` leaves it
 * `unknown`, and the two must give the same product. A fixed unknown source
 * contract is different: it cannot be inferred scalar and may hold a matrix.
 * A symbol declared with
 * the type `any` is not inferred to be a number, so it is `true`.
 *
 * In a product with a matrix, such an operand must not move past a matrix
 * or past another operand of this kind: if it is a matrix, the two factors
 * do not commute. A nested product that is not canonical yet is spliced
 * into the outer product before its operands are made canonical (see
 * `flattenRawProductOperands()` in `canonical-numeric.ts`), so that
 * `['Multiply', 'A', ['Multiply', ['g', 'x'], ['k', 'x'], ['g', 'x']]]`
 * keeps the written order `A·g(x)·k(x)·g(x)`.
 *
 * This function is in its own file because `arithmetic-power.ts` and
 * `order.ts` both use it, and `order.ts` imports `arithmetic-power.ts`.
 */
export function mayBeTensorProductOperand(x: Expression): boolean {
  if (isFunctionParameterSymbol(x) && readsPossibleList(x)) return true;
  const facts = x.type.facts;
  if (facts.collection === false) return false;
  return !(isSymbol(x) && x.type.type === 'unknown') || isFixedUnknownSymbol(x);
}

/** x*(y*A) applies A to y first. With two vectors, (x*y)*A instead
 * applies A to their entrywise product. */
export function keepProductGroup(
  left: readonly Expression[],
  right: readonly Expression[]
): boolean {
  return (
    left.some(isTensorProductOperand) &&
    right.filter(isTensorProductOperand).length > 1 &&
    [...left, ...right].some(
      (x) => isTensorProductOperand(x) && !x.type.facts.matrix
    )
  );
}

/**
 * Can the base `x` of a power be a matrix, although its type does not say
 * so? This includes an undeclared call, even though `canonicalPower()`
 * writes its reciprocal as a quotient when the result type is unknown.
 * A list of numbers (`[1, 2, 3]`, a symbol declared
 * `vector<3>` or `list<number>`) has one dimension, so it is not a
 * matrix, and its power is element-wise.
 *
 * A negative integer power of such a base is the matrix inverse (or a power
 * of it) when the base is a matrix. A power kept by `canonicalPower()`
 * stays out of the denominator of a product (`Product` in
 * `arithmetic-mul-div.ts`), and it is
 * not written as a fraction (`serialize.ts` and the LaTeX serializer). The
 * quotient `1/g(x)` is the element-wise reciprocal of a matrix.
 */
export function mayBeMatrixPowerBase(x: Expression): boolean {
  return (
    mayBeTensorProductOperand(x) &&
    !x.type.matches(new BoxedType('list<number>'))
  );
}

/**
 * Can the product of the factors `xs` be a product of matrices, so that an
 * integer power of it is not the product of the powers of the factors?
 * `(p·q)^2` is `p·q·p·q`, not `p^2·q^2`, when `p` and `q` are matrices.
 *
 * This is `true` when two factors or more can be a collection and one of them
 * can be a matrix: the product of a matrix and a vector is a vector, whose
 * power is element-wise. A scalar factor commutes with every factor, and the
 * product of two lists of numbers is element-wise. A list of parameters that can
 * be rows (`[x, y]`) can be a matrix, although its type is a vector
 * (`isListWaitingForRank()`). So can a parameter beside a collection
 * (`matrixProductFactors()`).
 */
export function mayBeMatrixProduct(xs: ReadonlyArray<Expression>): boolean {
  const factors = matrixProductFactors(xs);
  return (
    factors.length > 1 &&
    factors.some(
      (x) =>
        !mayBeTensorProductOperand(x) ||
        mayBeMatrixPowerBase(x) ||
        isListWaitingForRank(x)
    )
  );
}

/**
 * The factors of the product `xs` that can be a collection. This includes
 * untyped parameters even when every factor is a parameter. Beside a known
 * collection also check expressions that read such parameters.
 */
export function matrixProductFactors(
  xs: ReadonlyArray<Expression>
): Expression[] {
  const besideCollection = xs.some((x) => x.type.facts.collection === true);
  return xs.filter(
    (x) =>
      mayBeTensorProductOperand(x) || (besideCollection && readsPossibleList(x))
  );
}

/**
 * Can the quotient `num/denom` be a matrix that is divided entry by entry, so
 * that an integer power of it is not the quotient of the powers? The power of
 * a matrix is not element-wise: `(2/q)^2` is not `4/q^2` when `q` is a matrix.
 *
 * This is `false` when the denominator is a scalar (`(p/2)^2` is `p^2/4`) and
 * when no operand can be a matrix (the power of a list of numbers is
 * element-wise). The call `g(x)` of a function that was not declared is read
 * as a scalar here (`mayBeMatrixValued()`): `(2/g(x))^2` is `4/g(x)^2`.
 */
export function mayBeElementwiseMatrixQuotient(
  num: Expression,
  denom: Expression
): boolean {
  return (
    mayBeMatrixValued(denom) ||
    (mayBeTensorProductOperand(denom) && mayBeMatrixValued(num))
  );
}

/**
 * Can the value of `x` be a matrix of numbers, by the type of `x`? This is
 * `true` for a symbol or a call typed `matrix`, `tensor<number>`,
 * `list<list<number>>`, a bare `list`, `list<unknown>`, `any`,
 * `broadcastable<number>` or `number | matrix`, and for a parameter of a
 * function literal typed `expression`, which receives a matrix argument whole
 * (`docs/BROADCAST-MODEL.md`). It is `false` for another operand typed
 * `expression` (a symbol declared `expression` is a symbolic expression, not
 * a numeric array), for an operand typed `unknown` (the call `g(x)` of a
 * function that was not declared), for
 * a vector or a list of numbers (one axis), for a type whose cells cannot be
 * numbers (`list<string>`, `list<boolean>`), for a set, and for a list of
 * tuples (points).
 *
 * The product of two matrices is the matrix product, which does not
 * commute, and the product of such operands is evaluated from their values.
 * So a product with two of these operands keeps them in their written order
 * (`sortProductOperands()` in `order.ts`): `q·p` with `p` and `q` declared
 * `tensor<number>` and holding matrices is not `p·q`. The simplification of
 * a product does not move one of them past another either
 * (`Product.hasMatrixFactor()` in `arithmetic-mul-div.ts`, the product rule
 * of `simplify-rules.ts`): `p·q·p` is not `p^2·q`. An operand typed
 * inferable `unknown` keeps its written order only beside such an operand, so that a
 * product of calls of functions that were not declared (`f(x)·g(x)`) is
 * still sorted.
 */
export function typeMayHoldMatrix(x: Expression): boolean {
  return typeMayHoldMatrixIn(x, 0, new Map());
}

/** How many levels of element-wise applications `typeMayHoldMatrix()` reads
 * through before it reads a type. */
const MATRIX_OPERAND_DESCENT = 8;

/** The walk of `typeMayHoldMatrix()`. A true answer ends the whole walk, so
 * each walk that `walked` records gave false: `walked` maps a node to a bit
 * set of the depths at which it was walked, and a node shared by several
 * operands is walked once at each depth, not once per path. The answer at
 * a node depends on its depth (the descent stops at
 * `MATRIX_OPERAND_DESCENT`), so the depth is part of the key. */
function typeMayHoldMatrixIn(
  x: Expression,
  depth: number,
  walked: Map<Expression, number>
): boolean {
  // A numeric use can infer a scalar type for an untyped parameter.
  // Its call can still supply a matrix, so preserve its position.
  if (isFunctionParameterSymbol(x) && readsPossibleList(x)) return true;
  // An application of an element-wise operator (`Power`, `Add`, `Sin`, …)
  // has the shape of its operands, so its operands are read, not its type:
  // `g(x)^2` with `g` a function that was not declared is typed
  // `broadcastable<number>`, but it is a matrix only if `g(x)` is, and
  // `g(x)` is typed `unknown`.
  if (
    depth < MATRIX_OPERAND_DESCENT &&
    isFunction(x) &&
    x.operator !== 'List' &&
    x.operatorDefinition?._mapsEveryOperand === true
  ) {
    const bit = 1 << depth;
    const depths = walked.get(x) ?? 0;
    if ((depths & bit) !== 0) return false;
    walked.set(x, depths | bit);
    if (x.ops.some((op) => typeMayHoldMatrixIn(op, depth + 1, walked)))
      return true;
    // The value of a library operator for scalars is a scalar. A function that
    // the host declares with `broadcastable` parameters can give a matrix for
    // one scalar, so the type of its call is read too. A declared result that
    // is a scalar is not: with `f: (broadcastable<real>) -> real` and `g` not
    // declared, `f(g(x))` is typed `broadcastable<real>`, but it is a matrix
    // only if `g(x)` is.
    if (isLibraryOperator(x) || hasScalarDeclaredResult(x)) return false;
  }
  const t = x.type.type;
  if (t === 'unknown') return isFixedUnknownSymbol(x);
  if (resolveTypeAlias(t) === 'expression') return isFunctionParameterSymbol(x);
  if (!mayBeTensorProductOperand(x)) return false;
  return mayHoldNumericArray(t, 2, 0);
}

/** Do all the signatures of the function that `x` calls declare a result
 * that is not a collection? */
function hasScalarDeclaredResult(x: Expression): boolean {
  const signature = x.operatorDefinition?.signature.type;
  if (signature === undefined) return false;
  // `BoxedType` does not accept a result that is a type variable (`T`).
  const arms = signatureArms(readTypeVariablesAsBounds(signature));
  return (
    arms !== undefined &&
    arms.every((arm) => new BoxedType(arm.result).facts.collection === false)
  );
}

/** Is `x` a parameter of a function literal: one being boxed (it has a
 * parameter record), or one of a canonical literal? */
function isFunctionParameterSymbol(x: Expression): boolean {
  if (!isSymbol(x)) return false;
  const v = x.valueDefinition;
  if (v === undefined) return false;
  return (
    isFunctionLiteralParameter(v) || x.engine._parameterRecord(v) !== undefined
  );
}

/**
 * Is `x` provably a square matrix by its type: a list type with two known
 * and equal dimensions (`matrix<number^(3x3)>`)? The inverse of a product of
 * square matrices is the product of their inverses in reverse order. A
 * vector, a tensor of unknown rank and a matrix of unknown size are not
 * provably square matrices: their power is element-wise or has no value.
 */
export function isSquareMatrixTyped(x: Expression): boolean {
  const t = resolveTypeAlias(x.type.type);
  if (typeof t === 'string' || t.kind !== 'list') return false;
  const d = t.dimensions;
  return !!d && d.length === 2 && d[0] >= 0 && d[0] === d[1];
}

/**
 * Is the value of `x` provably a number: a number literal, a symbol with no
 * declared type (an inferable symbol used in a product is a number), or an operand
 * whose type is a number type? A call typed `unknown` (`h(x)` of a function
 * that was not declared) and an operand typed `any` are not: they may be
 * matrices.
 */
export function isProvablyScalar(x: Expression): boolean {
  if (isSymbol(x) && x.type.type === 'unknown') return !isFixedUnknownSymbol(x);
  return x.type.matches(new BoxedType('number'));
}

/**
 * Can the type of `x` hold a number? A sum of a matrix and a number adds the
 * number to every entry of the matrix (it is not the number times the identity
 * matrix), so a sum whose terms are not all provably matrices cannot be
 * expanded as a sum of matrices. This is `false` for a matrix, a tensor and
 * a list of lists; `true` for a number, `any`, `value` and a union with a
 * number arm.
 */
export function typeMayHoldNumber(x: Expression): boolean {
  return mayHoldNumericArray(x.type.type, 0, 0);
}

/**
 * Does `x` compute with a name whose declared type admits a number and also
 * another value: a name declared `any`, `value`,
 * `number | tuple<number, number>`, `broadcastable<number>` or `list<any>`,
 * or a call of a function whose declared result is such a type?
 *
 * The declared types of the names are read, at any depth, not the types of
 * the library operators that hold them: `3p` and `Integrate(p, …)` are typed
 * `number` with `p` declared `any`, and are points when `p` is. A list of
 * numbers does not count: its sum and its length are numbers. The answer is
 * also true for a call such as `If(c, q, 2)` with `q` a point, whose value is
 * a point or a number.
 *
 * A name with no declared type is read as a number (`docs/TYPE-SYSTEM.md`,
 * "Lists, tensors and `broadcastable`"). A call of a function that is not
 * declared, or that is declared `function`, can be a point, but it is read as
 * a number here too: without that, `h(x) + y = y + 2` would not simplify.
 */
export function mayHoldNonNumber(x: Expression): boolean {
  // A node that several operands share is read once.
  const seen = new Set<Expression>([x]);
  for (const operand of seen) {
    // A held operand (`Hold(p)`, `Expand(p)`) is not bound yet.
    const node =
      isSymbol(operand) && !operand.isCanonical ? operand.canonical : operand;
    const t = node.type.type;
    if (isSymbol(node)) {
      if (isFixedUnknownSymbol(node)) return true;
      const def = node.valueDefinition;
      if (def === undefined) {
        // A name with no declaration, or the name of a function.
        if (
          node.operatorDefinition === undefined ||
          isLibraryOperator({
            operator: node.symbol,
            operatorDefinition: node.operatorDefinition,
            valueDefinition: def,
            engine: node.engine,
          })
        )
          continue;
      } else if (def.inferredType && def.value === undefined) {
        // The type that the uses give to a name (`collection` for the `s` of
        // `Sum(s)`) is not a declaration.
        continue;
      }
      if (admitsNumberAndOther(t, 0)) return true;
    } else if (isFunction(node)) {
      if (!isLibraryOperator(node)) {
        if (admitsNumberAndOther(t, 0)) return true;
        // The type of a call can say less than the declared result: a
        // declared result `unknown` promises no number.
        const declared = declaredSignature(node);
        if (declared && admitsNumberAndOther(declared, 0)) return true;
      } else if (NUMBER_RESULT_OPERATORS.has(node.operator)) continue;
      else if (mayGiveOperandShape(node)) return true;
      for (const op of node.ops) seen.add(op);
    }
  }
  return false;
}

/** Library operators whose value is a number (or an error) for every
 * operand: a name in their operands does not give its shape to the value.
 * `Norm` is not one: the norm of a list of points is a list. */
const NUMBER_RESULT_OPERATORS: ReadonlySet<string> = new Set([
  'Count',
  'Length',
]);

/**
 * Can the value of the library call `x` be a point or a list, taken from an
 * operand, although the type of `x` admits a number: a branch of `If` or
 * `Which`, the body of a limit (a limit is typed `number` whatever its body
 * is), or an element of a collection (`Sum(ps)`, `Reduce([p, q], f)`)?
 */
function mayGiveOperandShape(
  x: Expression & { readonly ops: ReadonlyArray<Expression> }
): boolean {
  const isPointOrList = (op: Expression | undefined) =>
    op !== undefined && isTupleOrListType(op.type.type);
  if (x.operator === 'If') return x.ops.slice(1).some(isPointOrList);
  if (x.operator === 'Which')
    return x.ops.some((op, i) => i % 2 === 1 && isPointOrList(op));
  if (x.operator === 'Limit') {
    const body = x.ops[0];
    return isPointOrList(isFunction(body, 'Function') ? body.op1 : body);
  }
  if (x.operatorDefinition?._mapsEveryOperand === true) return false;
  if (x.type.matches(new BoxedType('number'))) return false;
  return x.ops.some((op) => {
    const element = listElementType(op.type.type);
    return element !== undefined && isTupleOrListType(element);
  });
}

function isTupleOrListType(t: Type): boolean {
  const r = resolveTypeAlias(t);
  if (typeof r === 'string')
    return r === 'tuple' || r === 'list' || r === 'indexed_collection';
  return (
    r.kind === 'tuple' || r.kind === 'list' || r.kind === 'indexed_collection'
  );
}

/** The signature that a declaration gives to the function that `x` calls;
 * `undefined` when it is inferred from the body or from the uses. */
function declaredSignature(x: Expression): Type | undefined {
  const op = x.operatorDefinition;
  if (op) return op.inferredSignature ? undefined : op.signature.type;
  const v = x.valueDefinition;
  return v === undefined || v.inferredType ? undefined : v.type.type;
}

/** The type of an element of a value of type `t`, when `t` is a list, a set
 * or another collection with an element type: a row for a matrix. */
function listElementType(t: Type): Type | undefined {
  const r = resolveTypeAlias(t);
  if (typeof r === 'string') return undefined;
  if (r.kind === 'list')
    return r.dimensions && r.dimensions.length > 1
      ? { ...r, dimensions: r.dimensions.slice(1) }
      : r.elements;
  return r.kind === 'collection' ||
    r.kind === 'indexed_collection' ||
    r.kind === 'set'
    ? r.elements
    : undefined;
}

/** Does the type `t` admit a number and another value, or is it a collection
 * or a function whose elements or result have such a type? */
function admitsNumberAndOther(t: Type, depth: number): boolean {
  // The depth limit stops a self-referential alias.
  if (depth > 16) return true;
  const r = resolveTypeAlias(t);
  if (typeof r === 'string')
    return (
      r === 'any' ||
      r === 'value' ||
      r === 'scalar' ||
      r === 'list' ||
      r === 'collection' ||
      r === 'indexed_collection' ||
      r === 'set' ||
      r === 'tuple' ||
      r === 'record' ||
      r === 'dictionary' ||
      r === 'expression' ||
      // The elements of a `list<unknown>` can be points.
      (r === 'unknown' && depth > 0)
    );
  const next = (u: Type) => admitsNumberAndOther(u, depth + 1);
  switch (r.kind) {
    case 'union': {
      const numbers = r.types.filter((arm) => isSubtype(arm, 'number'));
      if (numbers.length > 0 && numbers.length < r.types.length) return true;
      if (r.types.some(next)) return true;
      // The first element of a `list<number> | list<tuple<number, number>>`
      // is a number or a point.
      const elements = r.types
        .map(listElementType)
        .filter((e) => e !== undefined);
      return elements.length > 1 && next({ kind: 'union', types: elements });
    }
    case 'intersection':
      return r.types.every(next);
    case 'broadcastable':
      return true;
    case 'list':
      // A tensor of unknown rank (`tensor<U>`) reduces to a number or a list.
      return r.dimensions === null || next(r.elements);
    case 'collection':
    case 'indexed_collection':
    case 'set':
      return next(r.elements);
    case 'tuple':
      return r.elements.some((e) => next(e.type));
    case 'record':
      return Object.values(r.elements).some(next);
    case 'dictionary':
      return next(r.values);
    case 'signature': {
      const result = functionResult(r);
      return result === undefined || next(result);
    }
    case 'expression':
      return true;
    default:
      // A number, a string, a symbol, a nominal type.
      return false;
  }
}

/**
 * Can the value of `x` be a matrix (two axes): is `x` a `Matrix` literal, an
 * operand typed `matrix`, or an operand whose type admits a matrix
 * (`typeMayHoldMatrix()`)? A vector, a list of numbers, a number and an
 * operand typed `unknown` answer `false`.
 */
export function mayBeMatrixValued(x: Expression): boolean {
  return (
    isFunction(x, 'Matrix') ||
    x.type.facts.matrix === true ||
    typeMayHoldMatrix(x)
  );
}

/**
 * Can the product of `a` and `b` be a product with a matrix, where the type
 * of one of them admits a matrix (`mayBeMatrixValued()`)? A quotient by a
 * matrix is element-wise, so `(p/a)/b` is then not `p/(a·b)`, and `a/(p/b)`
 * is not `(a·b)/p`. A scalar factor scales each entry, so a product with a
 * scalar is `false`.
 */
export function mayBeProductWithMatrix(a: Expression, b: Expression): boolean {
  return (
    mayBeTensorProductOperand(a) &&
    mayBeTensorProductOperand(b) &&
    (mayBeMatrixValued(a) || mayBeMatrixValued(b))
  );
}

/**
 * Is the type of `x` a list of tuples (a list of points), `list<tuple<...>>`?
 * A list of points is a list that scales by numbers, not a matrix.
 */
export function isPointListOperand(x: Expression): boolean {
  return isPointListType(x.type.type);
}

/**
 * Can a value of the declared type `t` be a matrix of numbers? This is
 * `true` for `matrix`, `tensor<number>`, `list<list<number>>`, a bare
 * `list`, a union with such an arm, and `expression`, which a parameter
 * receives whole (`docs/BROADCAST-MODEL.md`). It is `false` for `unknown` (a
 * parameter with no declared type), for `any` and `value` (a parameter
 * typed so by a declaration would stop narrowing from its uses, and `x/x`
 * would not fold), for a number type, for a vector and for a list of
 * tuples.
 *
 * A parameter of a function literal that a declared signature types so is
 * annotated with that type before the body is canonicalized
 * (`declarationTypedFunctionLiteral()` in `function-utils.ts`): a bare
 * parameter is a number, so `a·b − b·a` would be sorted to `a·b − a·b`,
 * which is `0` for two matrices that do not commute.
 */
export function declaredTypeMayHoldMatrix(t: Type): boolean {
  const r = resolveTypeAlias(t);
  if (r === 'expression') return true;
  if (r === 'unknown' || r === 'any' || r === 'value') return false;
  if (isPointListType(t)) return false;
  return mayHoldNumericArray(t, 2, 0);
}

function isPointListType(t: Type): boolean {
  const r = resolveTypeAlias(t);
  if (typeof r === 'string' || r.kind !== 'list') return false;
  const e = resolveTypeAlias(r.elements);
  return typeof e === 'string' ? e === 'tuple' : e.kind === 'tuple';
}

/**
 * Whether a value of type `t` may be an array of numbers with `rank` axes
 * or more (`rank` 0: a number). A type that states nothing (`any`,
 * `unknown`, a bare `list`) answers `true`. A tuple, a set, a string, a
 * boolean, a record and a function answer `false`.
 */
function mayHoldNumericArray(t: Type, rank: number, depth: number): boolean {
  // The depth limit stops a self-referential alias.
  if (depth > 16) return true;
  const r = resolveTypeAlias(t);
  if (typeof r === 'string') {
    if (
      r === 'any' ||
      r === 'unknown' ||
      r === 'value' ||
      r === 'list' ||
      r === 'collection' ||
      r === 'indexed_collection'
    )
      return true;
    return rank === 0 && isSubtype(r, 'number');
  }
  const next = (u: Type, n: number) => mayHoldNumericArray(u, n, depth + 1);
  switch (r.kind) {
    case 'union':
      return r.types.some((arm) => next(arm, rank));
    case 'intersection':
      return r.types.every((arm) => next(arm, rank));
    case 'numeric':
      return rank === 0;
    case 'value':
      // A literal type: `1` is the type of the number 1.
      return rank === 0 && isSubtype(r, 'number');
    case 'list': {
      if (rank === 0) return false;
      const dims = r.dimensions;
      // A tensor of unknown rank (`tensor<U>`) holds every rank.
      if (dims === null) return next(r.elements, 0);
      if (dims !== undefined) return dims.length >= rank && next(r.elements, 0);
      return next(r.elements, rank - 1);
    }
    case 'collection':
    case 'indexed_collection':
      return rank > 0 && next(r.elements, rank - 1);
    case 'broadcastable':
      // `broadcastable<T>` is `T` or a tensor of `T` cells of any rank. When
      // `T` is a list of numbers, a list of `T` is a matrix.
      return (
        next(r.elements, 0) ||
        next(r.elements, rank) ||
        (rank > 1 && next(r.elements, rank - 1))
      );
    default:
      // A tuple, a set, a record, a dictionary, a function.
      return false;
  }
}

/**
 * Is this operand a matrix or a vector (a concrete tensor, a `Matrix(…)`
 * literal, or a symbol declared `matrix` or `vector`), or an operand whose
 * type admits a matrix value (`typeMayHoldMatrix()`: a symbol declared
 * `tensor<number>`, `list<list<number>>`, `list` or `any`)? A product of two
 * or more such operands is not commutative, because the product of two
 * matrices is the matrix product, so the canonical sort never reorders them:
 * `M·P − P·M` is not `0`. The check reads the type: a concrete tensor and a
 * `Matrix` literal have a matrix or a vector type too, and a symbol with a
 * scalar type or no type does not match, so a product such as `x·y` is
 * still sorted.
 */
export function isTensorProductOperand(x: Expression): boolean {
  if (isFunction(x, 'Matrix')) return true;
  const facts = x.type.facts;
  return facts.matrix || facts.vector || typeMayHoldMatrix(x);
}

/**
 * The operands of the product `xs` that keep their written order, as one
 * boolean per operand, or `undefined` when the product is commutative and is
 * sorted whole. A product keeps the order of its matrix operands
 * (`isTensorProductOperand()`) when it has two or more of them. An operand
 * that can be a matrix (`mayBeTensorProductOperand()`) counts as one when
 * the product has at least one matrix operand, or when `matrixContext` is
 * `true`: `xs` are then a part of a larger product that has a matrix
 * operand.
 *
 * A wildcard of a pattern (`_x`, `__x`) stands for any operand, so it counts
 * as an operand that can be a matrix: the pattern `A·_x·C` with `A` and `C`
 * matrices keeps `_x` between them.
 *
 * `sortProductOperands()` in `order.ts` sorts a canonical product by this
 * choice, and the pattern matcher (`matchOrderedProduct()` in `match.ts`)
 * reads it to know which operands of a product a rule can take in another
 * order.
 */
export function orderedProductOperands(
  xs: ReadonlyArray<Expression>,
  matrixContext = false
): boolean[] | undefined {
  // The tensor predicate does type-matching work: evaluate it once per
  // operand.
  const isTensor = xs.map(isTensorProductOperand);
  if (matrixContext || isTensor.some(Boolean)) {
    for (let i = 0; i < xs.length; i++)
      if (!isTensor[i])
        isTensor[i] = mayBeTensorProductOperand(xs[i]) || isWildcard(xs[i]);
    // A list of points scales by numbers: it is not a matrix. Beside ONE
    // other factor that is a matrix only by its type admitting one (`any`, a
    // bare `list`, `tensor<number>`, `broadcastable<number>`), it is sorted
    // with the scalars, as before the product of matrices was the matrix
    // product. Beside a factor typed `matrix` or `vector`, beside two other
    // factors that may be matrices, or alone, it keeps the written order.
    const points = xs.map(isPointListOperand);
    if (points.some(Boolean)) {
      const others = xs.filter((_, i) => isTensor[i] && !points[i]);
      if (
        others.length === 1 &&
        !others[0].type.facts.matrix &&
        !others[0].type.facts.vector &&
        !isFunction(others[0], 'Matrix')
      )
        for (let i = 0; i < xs.length; i++) if (points[i]) isTensor[i] = false;
    }
  }
  return isTensor.filter(Boolean).length >= 2 ? isTensor : undefined;
}

/**
 * Can a product with the canonical factors `xs` have a matrix factor? This
 * is `true` when a factor can be a matrix (`mayBeTensorProductOperand()`: a
 * matrix, a collection, the call `g(x)` of a function that was not
 * declared) and every factor is valid.
 *
 * A nested product is spliced into the outer product before it is sorted
 * only when this is `true`: then the outer product keeps the order of the
 * factors that can be matrices. Otherwise the order of the factors does not
 * matter, and the nested product is made canonical on its own, as it was
 * before. A product with an invalid factor is not sorted at all, so a splice
 * would change its form.
 */
export function productMayHaveMatrix(xs: ReadonlyArray<Expression>): boolean {
  return xs.every((x) => x.isValid) && xs.some(mayBeTensorProductOperand);
}
