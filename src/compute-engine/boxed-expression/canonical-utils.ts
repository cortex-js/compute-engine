import type {
  Expression,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';
import type { Rational } from '../numerics/types.js';
import { isZero } from '../numerics/rationals.js';
import { SMALL_INTEGER } from '../numerics/numeric.js';
import { ExactNumericValue } from '../numeric-value/exact-numeric-value.js';
import {
  isFunction,
  isNumber,
  isSymbol,
  isFreeName,
  freeBinding,
} from './type-guards.js';
import {
  isFunctionLiteralCapture,
  isFunctionLiteralParameter,
} from './function-literal.js';
import { isScalarBinderDefinition } from './binding-sites.js';
import type { Type } from '../../common/type/types.js';
import { isSubtype } from '../../common/type/subtype.js';
import { parseType } from '../../common/type/parse.js';
import { isLibraryOperator } from '../library-shadowing.js';

export const COMPLEX_COMPONENT_SIGNATURE = 'real | signed_infinity | nan';
export const COMPLEX_COMPONENT_TYPE = parseType(COMPLEX_COMPONENT_SIGNATURE);

/**
 * Ensure all expressions in the array are in canonical form
 */
export function canonical(
  ce: ComputeEngine,
  xs: ReadonlyArray<Expression>,
  scope?: Scope
): ReadonlyArray<Expression> {
  // Avoid memory allocation if possible
  if (xs.every((x) => x.isCanonical)) return xs;

  return xs.map((x) => ce.expr(x, { scope }));
}

/**
 * The exact real component (`rational · √radical`) of a boxed expression that
 * is an exact real number literal, or `null` for anything else (an inexact
 * float, a complex value, NaN, an infinity, a non-number). Used to build exact
 * complex literals from their components.
 */
export function exactRealComponent(
  op: Expression
): { rational: Rational; radical: number } | null {
  if (!isNumber(op)) return null;
  const nv = op.numericValue;
  if (typeof nv === 'number') {
    if (!Number.isInteger(nv)) return null;
    return { rational: [nv, 1], radical: 1 };
  }
  if (nv.isComplex) return null;
  const exact = nv.asExact;
  if (!(exact instanceof ExactNumericValue)) return null;
  if (exact.isNaN || exact.isPositiveInfinity || exact.isNegativeInfinity)
    return null;
  return { rational: exact.rational, radical: exact.radical };
}

/** The two exact real components of `re + im·i`, when both operands are exact
 * real literals and the imaginary part is not zero; `null` otherwise. */
function exactComplexParts(
  reOp: Expression,
  imOp: Expression
): {
  re: { rational: Rational; radical: number };
  im: { rational: Rational; radical: number };
} | null {
  const re = exactRealComponent(reOp);
  if (re === null) return null;
  const im = exactRealComponent(imOp);
  if (im === null || isZero(im.rational)) return null;
  return { re, im };
}

/**
 * The EXACT complex literal `re + im·i` built from two exact components, or
 * `null` when one exact literal cannot hold the pair. One literal holds a
 * pure-imaginary value, or two components with the same radical (`√2 + √2·i`);
 * two different radicals (`√2 + √3·i`) do not fit, and a radical past
 * `SMALL_INTEGER` is not reduced. This is what makes
 * `ExactNumericValue.toJSON()` lossless: `['Complex', ['Rational', 1, 2], 3]`
 * re-boxes to the exact `1/2 + 3i`, not a machine float.
 */
function exactComplexLiteral(
  ce: ComputeEngine,
  parts: NonNullable<ReturnType<typeof exactComplexParts>>,
  options?: Parameters<ComputeEngine['number']>[1]
): Expression | null {
  const { re, im } = parts;
  if (!(isZero(re.rational) || re.radical === im.radical)) return null;
  if (im.radical > SMALL_INTEGER || re.radical > SMALL_INTEGER) return null;
  return ce.number(
    ce._numericValue({
      rational: re.rational,
      radical: re.radical,
      imRational: im.rational,
      imRadical: im.radical,
    }),
    options
  );
}

/** Fold validated numeric components while retaining their precision. */
export function foldComplexComponents(
  ce: ComputeEngine,
  real: Expression,
  imaginary: Expression,
  options?: Parameters<ComputeEngine['number']>[1]
): Expression | undefined {
  if (!isNumber(real) || !isNumber(imaginary)) return undefined;
  if (real.isNaN || imaginary.isNaN) return ce.NaN;

  const exact = exactComplexParts(real, imaginary);
  // Some pairs of exact radicals need an arithmetic expression.
  if (exact !== null)
    return exactComplexLiteral(ce, exact, options) ?? undefined;

  // A decimal component can underflow or overflow in a double.
  const im = imaginary.bignumRe ?? imaginary.re;
  if (typeof im === 'number' ? im === 0 : im.isZero())
    return (real.bignumRe?.isZero() ?? real.re === 0) ? ce.Zero : real;
  return ce.number(
    ce._numericValue({ re: real.bignumRe ?? real.re, im }),
    options
  );
}

/**
 * The number literal `coefficient · i` (a pure imaginary number) for a
 * number-literal coefficient.
 *
 * An exact coefficient (an integer of any size, a rational, a radical) gives
 * the EXACT pure-imaginary literal, the same value that `["Complex", 0, c]`
 * boxes to and that `i · c` multiplies to, so that `√(4i)` is `√2(1 + i)` and
 * `(4i)²` is computed exactly. An inexact coefficient (`1.5i`) gives an
 * INEXACT (floating-point) value, with the precision of the coefficient. A
 * zero coefficient is the real zero.
 */
export function imaginaryNumber(
  ce: ComputeEngine,
  coefficient: Expression,
  options?: Parameters<ComputeEngine['number']>[1]
): Expression {
  const c = exactRealComponent(coefficient);
  if (c !== null) {
    if (isZero(c.rational)) return ce.Zero;
    if (c.radical <= SMALL_INTEGER)
      return ce.number(
        ce._numericValue({
          rational: [0, 1],
          imRational: c.rational,
          imRadical: c.radical,
        }),
        options
      );
  }
  // An inexact coefficient keeps its big decimal when it has one: the double
  // constructor `ce.complex()` would round `10^{-800}` to `0`.
  return ce.number(
    ce._numericValue({
      re: 0,
      im: coefficient.bignumRe ?? coefficient.re ?? NaN,
    }),
    options
  );
}

/**
 * The operators of an arithmetic cell of a literal list that the type of the
 * list reads as a number when its leaves are numbers and free symbols
 * (`isArithmeticOverFreeSymbols()`).
 */
export const FREE_SYMBOL_ARITHMETIC_OPERATORS: ReadonlySet<string> = new Set([
  'Negate',
  'Add',
  'Subtract',
  'Multiply',
  'Divide',
  'Power',
  'Sqrt',
  'Root',
]);

/**
 * True when `op` is a free symbol: a symbol with no value, which is not a
 * constant, not a pattern wildcard (a name that
 * starts with `_`), and which a scope of the current context binds, other
 * than the system scope. The type of the symbol is not tested.
 *
 * Some bindings are not free in this sense: a parameter of a function
 * literal can receive any value (with `g := x ↦ [x]`, the call
 * `g(Set(1, 2))` is `[Set(1, 2)]`), a `let` local of a block has a type
 * that is not known yet, the variable of a binder (a `Sum` index) is typed
 * by its binder, and a wildcard such as `_a` matches any expression in a
 * pattern. A symbol of a scope that `ce.pushScope()` added is free, as a
 * symbol of the global scope is.
 *
 * The symbol node of an operand descriptor carries this fact (`free`, set
 * by `structureOfExpression()` in `operand-descriptor.ts`), and the type of
 * a literal list reads a symbol as a number cell only when the fact is
 * present. `narrowFreeSymbolCells()` infers as numbers only the free
 * symbols of an arithmetic cell, not a free symbol that is an element.
 *
 * A free name (`isFreeName()`, `binding-unit.ts`) is a free symbol when
 * its name resolves to no definition. When it resolves to a value
 * definition, that definition is tested as an own definition is.
 */
export function isFreeSymbol(op: Expression): boolean {
  if (!isSymbol(op)) return false;
  // A free name that resolves to no definition is free; one that resolves
  // to a value definition is tested on that definition.
  const binding = isFreeName(op) ? freeBinding(op) : undefined;
  if (isFreeName(op) && (binding === undefined || !('value' in binding)))
    return binding === undefined && !op.symbol.startsWith('_');
  const def =
    binding !== undefined && 'value' in binding
      ? binding.value
      : op.valueDefinition;
  if (def === undefined || def._blockLocal === true) return false;
  if (def.value !== undefined || def.isConstant) return false;
  if (op.symbol.startsWith('_')) return false;
  if (isFunctionLiteralParameter(def)) return false;
  const ce = op.engine;
  const system = ce.contextStack[0]?.lexicalScope;
  // The scope of a context can be absent, and the root scope's `parent` can
  // be `undefined` at run time, not `null`: the loop stops on either.
  for (
    let s: Scope | null | undefined = ce.context?.lexicalScope;
    s;
    s = s.parent
  ) {
    const b = s.bindings.get(op.symbol);
    if (b === undefined) continue;
    // The first binding of the name is the one a lookup finds. When it is
    // not `def`, the symbol is not visible from the current context.
    if (typeof b !== 'object' || !('value' in b) || b.value !== def)
      return false;
    return s !== system && s.binderNames?.has(op.symbol) !== true;
  }
  return false;
}

/**
 * True when `op` is the variable of a scalar binder (`D`, `Integrate`,
 * `Limit`, `Series`, the index of a `Sum` or a `Product` over a range;
 * `recordScalarBinderNames()`, `binding-sites.ts`). Such a variable takes
 * one scalar value at a time; the iterator of an `Element(x, L)` clause is
 * not one.
 */
export function isScalarBinderVariable(op: Expression): boolean {
  return isSymbol(op) && isScalarBinderDefinition(op.valueDefinition);
}

/**
 * True when `op` is an occurrence of the body of a function literal that
 * reads a symbol from outside the literal (`isFunctionLiteralCapture()`),
 * and the symbol has no value now. When the body is evaluated, the
 * occurrence reads the value that the symbol has at that time: with
 * `f := t ↦ g(y)`, a later `y := [1, 2, 3]` is the value that `f(1)` reads.
 * The type of the symbol is not tested.
 *
 * The symbol node of an operand descriptor carries this fact (`captured`,
 * set by `structureOfExpression()` in `operand-descriptor.ts`).
 */
export function isCapturedValuelessSymbol(op: Expression): boolean {
  if (!isSymbol(op) || !isFunctionLiteralCapture(op)) return false;
  const def = op.valueDefinition;
  if (def === undefined) return true;
  return def.value === undefined && !def.isConstant;
}

/** True when `op` is a free symbol (`isFreeSymbol()`) of type `unknown`. */
function isFreeSymbolCell(op: Expression): boolean {
  return isSymbol(op) && op.type.type === 'unknown' && isFreeSymbol(op);
}

/**
 * True when `t` is the type of a call of a library arithmetic operator that
 * can broadcast over an operand of type `unknown`: a type other than `any`
 * that admits `number` and is not a subtype of it. `.add()` gives `Add(-t, 2)`
 * the type `list<…> | number | tuple`.
 */
function isBroadcastArithmeticType(t: Type): boolean {
  if (t === 'any') return false;
  return isSubtype('number', t) && !isSubtype(t, 'number');
}

/**
 * True when `op` is an application of one of the
 * `FREE_SYMBOL_ARITHMETIC_OPERATORS`, and each of its operands is a number
 * literal, a free symbol (`isFreeSymbolCell()`), an expression of a numeric
 * type, or such an application. The free symbols are added to `symbols`.
 *
 * The application has the type `unknown`, or it is a call of the library
 * operator whose type can broadcast (`isBroadcastArithmeticType()`). Then
 * `found.broadcast` is set. Such an application does not have a numeric
 * type only because a free symbol in it is `unknown`: `.neg()` gives
 * `Negate(t)` the type `unknown`, and `.add()` gives `Add(-t, 2)` the type
 * `list<…> | number | tuple`, without the inference that `ce.box()` makes on
 * the operands. A user operator that shadows the name (`Sqrt` declared to
 * return a list, or `unknown`) is not one of these applications.
 */
function isArithmeticOverFreeSymbols(
  op: Expression,
  symbols: Expression[],
  found: { broadcast: boolean }
): boolean {
  if (!isFunction(op) || !FREE_SYMBOL_ARITHMETIC_OPERATORS.has(op.operator))
    return false;
  const t = op.type.type;
  if (t !== 'unknown' && !isBroadcastArithmeticType(t)) return false;
  if (!isLibraryOperator(op)) return false;
  if (t !== 'unknown') found.broadcast = true;
  for (const x of op.ops) {
    if (isNumber(x)) continue;
    if (isFreeSymbolCell(x)) {
      symbols.push(x);
      continue;
    }
    if (isArithmeticOverFreeSymbols(x, symbols, found)) continue;
    if (x.type.matches('number')) continue;
    return false;
  }
  return true;
}

/**
 * True when each element of `list` is a number literal, an expression of a
 * numeric type, a free symbol (`isFreeSymbolCell()`) or an arithmetic cell
 * over free symbols (`isArithmeticOverFreeSymbols()`): `list` is a vector
 * of numbers when its free symbols are numbers.
 */
function isScalarCellList(
  list: Expression & { ops: ReadonlyArray<Expression> }
): boolean {
  return list.ops.every(
    (x) =>
      isNumber(x) ||
      isFreeSymbolCell(x) ||
      isArithmeticOverFreeSymbols(x, [], { broadcast: false }) ||
      x.type.matches('number')
  );
}

/**
 * Infer the type `number` on each free symbol of an arithmetic cell of the
 * literal list `list`, when the type of the list reads the cell as a
 * number, and return `list`.
 *
 * The type of a literal list reads an arithmetic cell over free symbols
 * (`isArithmeticOverFreeSymbols()`) as a number. Such a cell is typed
 * `unknown` only because `.neg()`, `.add()` and `.div()` build it without
 * the operand inference of `ce.box()`, and the arithmetic operator does
 * require a number of each operand. So the free symbols of the cell are
 * inferred as numbers, and the type of the cell is then `number`: the cells
 * `-y` and `x / (x·w - y·z)` of `AdjugateMatrix` and `PseudoInverse` of
 * `[[x, y], [z, w]]` are typed as numbers, and the value is a matrix.
 *
 * An element that is a free symbol is NOT inferred. The type of the list
 * reads it as a `number` cell (`classifyCellD()`, `library/collections.ts`:
 * `[p, q]` is typed `vector<2>`), but the list does not require a number:
 * `[p, q]` is also a list of propositions or of strings. When the symbol was
 * inferred as a number, boxing `[p, q]` made a later `p ∧ q` an
 * `incompatible-type` error, and the result depended on the order of the
 * uses. As a consequence, with `L := [u, v]`, `At(L, 1)` is typed `number`
 * and its value `u` is typed `unknown`. A use that does require a number
 * infers the symbol: `u + 1`, or a matrix operator applied to the literal
 * (the `inferOperandTypes` handler of `List`, `library/collections.ts`).
 *
 * The inference applies only when the type of the list gives its cells a
 * known type: when another element blocks that reading (an application of
 * unknown result type), the element type of the list is `unknown` and the
 * symbols stay as they are.
 *
 * A cell whose type can broadcast (`Add(-t, 2)`, typed
 * `list<…> | number | tuple`) is not read as a number by the type of the
 * list. Its free symbols are inferred only when every element of the list is
 * a scalar cell (`isScalarCellList()`): the list is then a vector of numbers,
 * and the cell `2 - y` that the evaluation of a function body rebuilds is a
 * number, as the cell `-y` is. The symbols of the other arithmetic cells of
 * the list are inferred too, also when the list holds a bare free symbol
 * (`[2 - y, y]`), whose type `unknown` makes the type of the list
 * `list<unknown>` before the inference. In a list with a list element
 * (`[2 - w, [1, 1]]`), the symbols stay as they are.
 *
 * User decisions: option (a) of CE-39.6 (2026-10-25), and CE-663
 * (2026-10-30, GitHub issue #485), which reversed option (a) of CE-39.4, in
 * `ROADMAP.md`.
 */
export function narrowFreeSymbolCells(list: Expression): Expression {
  if (!isFunction(list)) return list;
  let candidates: Expression[] | undefined;
  let broadcast: Expression[] | undefined;
  for (const op of list.ops) {
    if (isFunction(op) && FREE_SYMBOL_ARITHMETIC_OPERATORS.has(op.operator)) {
      // The operator is tested first: reading the type of every element of
      // a large list here would compute the element types during the
      // canonical form, before any reader asks for them.
      const symbols: Expression[] = [];
      const found = { broadcast: false };
      if (
        isArithmeticOverFreeSymbols(op, symbols, found) &&
        symbols.length > 0
      ) {
        if (found.broadcast) (broadcast ??= []).push(...symbols);
        else (candidates ??= []).push(...symbols);
      }
    }
  }
  if (broadcast !== undefined && isScalarCellList(list)) {
    // Each element is a scalar cell, so the list is a vector of numbers once
    // the symbols of its arithmetic cells are numbers. Its type, read before
    // the inference, can still be `list<unknown>` (`[2 - y, y]`), and the
    // test of the element type below does not apply.
    for (const op of [...(candidates ?? []), ...broadcast])
      op._infer(() => 'number', 'narrow');
    return list;
  }
  if (candidates === undefined) return list;
  const t = list.type.type;
  if (typeof t === 'string' || t.kind !== 'list') return list;
  const e = t.elements;
  if (
    e === 'unknown' ||
    (typeof e !== 'string' &&
      e.kind === 'union' &&
      e.types.some((x) => x === 'unknown'))
  )
    return list;
  for (const op of candidates) op._infer(() => 'number', 'narrow');
  return list;
}
