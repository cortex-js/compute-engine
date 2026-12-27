import type {
  BoxedDefinition,
  BoxedValueDefinition,
  Expression,
  ExpressionMapInterface,
  FactRecord,
  FactSubject,
  FunctionInterface,
  IComputeEngine as ComputeEngine,
  IntervalBounds,
  NumberLiteralInterface,
  Scope,
  Sign,
} from '../global-types.js';
import type { BoxedType } from '../../common/type/boxed-type.js';
import { isMathematicalLetter } from '../mathematical-scope.js';
import type { NumericValue } from '../numeric-value/types.js';
import {
  ExactNumericValue,
  orderExactAgainstInexact,
} from '../numeric-value/exact-numeric-value.js';
import type { Type } from '../../common/type/types.js';
import { makeNumericRangeType } from '../../common/type/numeric-range.js';
import { reduceType } from '../../common/type/reduce.js';
import {
  inStaticTypingView,
  withoutStaticTypingView,
} from '../static-typing-view.js';
import { nextDown, nextUp } from '../numerics/numeric.js';
import {
  areFloatsEqualOnceRounded,
  differByRounding,
  provableOrderOfDoubleAndDecimal,
} from './number-values.js';
import {
  hasInferredType,
  isDictionary,
  isFunction,
  isSymbol,
  isNumber,
} from './type-guards.js';
import { restrictionParts } from './conditional-value.js';
import {
  type LinearForm,
  linearForm,
  signFromLinearFacts,
} from './linear-form.js';
import { ExpressionMap } from './expression-map.js';
import { scopeChainDeclarationCount } from '../scope-declaration-count.js';
import { isTransitivelyPure } from './transitive-purity.js';
import {
  exactArgumentSourceOf,
  exactArgumentValueOf,
  exactValueOfNumber,
  hasExactSource,
  hasExactSourceEntries,
  sourceOfNumber,
} from './exact-argument-source.js';
import { hasRecordedArgument } from './recorded-calls.js';
import { domainToType, SIGNED_NUMBER_SETS } from './number-set-types.js';

/**
 * Constraint subjects (docs/fungrim/FUNGRIM-PLAN-3-ASSUMPTIONS.md §2).
 *
 * The assumptions system keys facts not just on bare symbols, but on a small
 * algebra of "subjects": a symbol, or one of the four part-extractors
 * (`Real`, `Imaginary`, `Abs`, `Argument`) applied to exactly a bare symbol.
 *
 * This module is near the bottom of the import graph: `compare.ts` and
 * `assume.ts` import it, so it imports neither, nor a module that does. Do not
 * add imports that could create cycles (`npm run check:deps`).
 */

/** The "part" of a symbol that a constraint subject refers to. */
export type SubjectPart = 'self' | 're' | 'im' | 'abs' | 'arg';

/**
 * A constraint subject: either a symbol itself (`part: 'self'`) or a
 * part-extractor (`Real`, `Imaginary`, `Abs`, `Argument`) applied to a
 * bare symbol.
 */
export type Subject = { symbol: string; part: SubjectPart };

/** Map from CE canonical operator names to subject parts. */
const PART_OPERATORS: Record<string, SubjectPart> = {
  Real: 're',
  Imaginary: 'im',
  Abs: 'abs',
  Argument: 'arg',
};

/**
 * Recognize a canonical subject term:
 * - a bare symbol → `{ symbol, part: 'self' }`
 * - `Real(x)`, `Imaginary(x)`, `Abs(x)`, `Argument(x)` where `x` is a bare
 *   symbol → `{ symbol: x, part: 're'|'im'|'abs'|'arg' }`
 *
 * Nothing deeper is recognized: `Real(z + w)` is **not** a subject, nor is
 * `Abs(Real(z))`.
 */
export function subjectOf(expr: Expression): Subject | undefined {
  if (isSymbol(expr)) return { symbol: expr.symbol, part: 'self' };
  if (isFunction(expr)) {
    const part = PART_OPERATORS[expr.operator];
    if (part !== undefined && expr.ops.length === 1 && isSymbol(expr.op1))
      return { symbol: expr.op1.symbol, part };
  }
  return undefined;
}

/**
 * A stable string key for a subject, for indexing: `"self:x"`, `"re:s"`,
 * `"im:tau"`, `"abs:q"`, `"arg:z"`.
 */
export function subjectKey(subject: Subject): string {
  return `${subject.part}:${subject.symbol}`;
}

/** Convert a `string | Subject` argument to a `Subject` ('self' part). */
export function toSubject(subjectOrSymbol: string | Subject): Subject {
  if (typeof subjectOrSymbol === 'string')
    return { symbol: subjectOrSymbol, part: 'self' };
  return subjectOrSymbol;
}

/**
 * True if `expr` is exactly the subject term for `subject` (a bare symbol
 * for `part: 'self'`, or the corresponding part-extractor applied to the
 * symbol otherwise).
 */
export function matchesSubject(expr: Expression, subject: Subject): boolean {
  if (subject.part === 'self') return isSymbol(expr, subject.symbol);
  const s = subjectOf(expr);
  return (
    s !== undefined && s.part === subject.part && s.symbol === subject.symbol
  );
}

/** Numeric (real, finite) value of a number literal term, or undefined. */
export function finiteNumericValue(
  term: Expression | undefined
): number | undefined {
  if (term === undefined || !isNumber(term)) return undefined;
  const val =
    typeof term.numericValue === 'number'
      ? term.numericValue
      : term.numericValue?.re;
  if (val !== undefined && Number.isFinite(val)) return val;
  return undefined;
}

/** True when `term` is a number literal holding a finite real value. */
function isFiniteRealNumber(
  term: Expression
): term is Expression & NumberLiteralInterface {
  return isNumber(term) && term.isFinite === true && !term.isComplex;
}

/**
 * True when `x` is an EXACT real number literal with a finite value: an
 * integer, a rational, or a rational times the square root of an integer.
 * These are the values that can be rounded and ordered exactly with integer
 * arithmetic.
 */
export function isExactRealLiteral(x: Expression): boolean {
  return isNumber(x) && x.isExact && !x.isComplex && x.isFinite === true;
}

/**
 * The exact value of `original`, when it is an exact real number literal
 * (see `isExactRealLiteral()`), or `undefined`.
 *
 * `original` is an operand before its numeric approximation. A function
 * whose result jumps at a point (`Floor`, `Round`, `Less`, `Sign`) must see
 * an exact operand exactly under `.N()`, because the float of the operand
 * can be on the other side of the point: the float of `(25! − 1)/24!` at 21
 * digits is `25`, and its floor is `24`. A literal is returned as it is. An
 * expression is evaluated exactly only when it is pure, so that an operand
 * with a side effect (a random number, an assignment) is not evaluated a
 * second time. The stored values of its symbols must be pure too
 * (`isTransitivelyPure()`): `isPure` of a symbol `r` that holds `Random()`
 * is true, but an evaluation of `r` draws a new number. The caller does this
 * only when the float of the operand is near the point, because an exact
 * evaluation can cost much more than a numeric one.
 *
 * A parameter of a user function is bound to the approximation the caller
 * computed, and its activation records the argument the caller wrote when
 * that argument is pure and ground (`exact-argument-source.ts`): the exact
 * value is then the value of that argument, evaluated here, exactly, for
 * this re-read only. `f((25! − 1)/24!).N()` for `f := x ↦ Floor(x)` is 24,
 * as `Floor((25! − 1)/24!).N()` is.
 *
 * A literal that a broadcast computed under `.N()` records the expression that
 * it comes from (`numberWithExactSource()`): the exact value is the value of
 * that expression.
 */
export function exactRealValueOf(
  original: Expression | undefined
): Expression | undefined {
  if (original === undefined) return undefined;
  if (isNumber(original) && !hasExactSource(original))
    return isExactRealLiteral(original) ? original : undefined;
  const value = isNumber(original)
    ? exactValueOfNumber(original)
    : exactSourceOf(original)?.evaluate();
  return value !== undefined && isExactRealLiteral(value) ? value : undefined;
}

/**
 * The expression whose exact evaluation gives the exact value of `written`,
 * an operand before its numeric approximation; `undefined` when `written`
 * cannot be evaluated again.
 *
 * It is `written` itself when it is pure (`isTransitivelyPure()`), with the
 * recorded argument in place of each parameter that is bound to the float of
 * its argument (`withRecordedArguments()`). It is `undefined` too when that
 * replacement is not possible: the evaluation of `written` can then give an
 * exact number that comes from the float of the argument. The value can be of
 * any type: the caller tests it.
 */
export function exactSourceOf(written: Expression): Expression | undefined {
  if (isSymbol(written)) {
    const ce = written.engine;
    const def = ce.lookupDefinition(written.symbol);
    const source =
      def !== undefined && 'value' in def
        ? exactArgumentSourceOf(def.value, ce.context.lexicalScope)
        : undefined;
    if (source !== undefined) return source;
  }
  if (!isTransitivelyPure(written)) return undefined;
  return readsRecordedParameter(written)
    ? withRecordedArguments(written)
    : written;
}

/**
 * True when `value`, the value that `.N()` gave for the operand `written`, is
 * an exact real number that can come from a rounding: `tanh(100)` is the
 * machine number `1`, whose `isExact` is `true`.
 *
 * A number, a symbol that holds an exact number, and an expression of the type
 * `integer` are not rounded to another number. Any other expression can be, and
 * so can a number or a parameter that records such an expression.
 *
 * Reading the type of an application can be slow, so a caller tests first that
 * the value is near a jump.
 */
export function mayBeRounded(written: Expression, value: Expression): boolean {
  if (!isExactRealLiteral(value)) return false;
  if (isNumber(written)) {
    const source = hasExactSource(written)
      ? sourceOfNumber(written)
      : undefined;
    return source !== undefined && mayBeRounded(source, value);
  }
  if (isSymbol(written)) {
    const ce = written.engine;
    const def = ce.lookupDefinition(written.symbol);
    if (def === undefined || !('value' in def)) return false;
    const source = exactArgumentSourceOf(def.value, ce.context.lexicalScope);
    if (source !== undefined) return mayBeRounded(source, value);
    const held = def.value.value;
    return held !== undefined && !isNumber(held) && mayBeRounded(held, value);
  }
  return !written.type.matches('integer');
}

/**
 * `exactSourceOf()`, and `written` itself when it is pure but a parameter in
 * it cannot be replaced by the recorded argument (`Range(L[1], h(p), 1/3)`
 * for a user function `h`).
 *
 * The evaluation then reads the float of the argument. It is at least as
 * precise as the approximation that the caller already has, since the rest of
 * the operand is exact. A caller whose result jumps next to an exact number
 * uses `exactSourceOf()`.
 */
export function rereadSourceOf(written: Expression): Expression | undefined {
  return (
    exactSourceOf(written) ??
    (isTransitivelyPure(written) ? written : undefined)
  );
}

/** The exact value of `rereadSourceOf()`. The exact value of a recorded
 * argument is computed once for each call (`exactArgumentValueOf()`). */
export function rereadValueOf(written: Expression): Expression | undefined {
  if (isSymbol(written)) {
    const ce = written.engine;
    const def = ce.lookupDefinition(written.symbol);
    const value =
      def !== undefined && 'value' in def
        ? exactArgumentValueOf(def.value, ce.context.lexicalScope)
        : undefined;
    if (value !== undefined) return value;
  }
  if (!isTransitivelyPure(written)) return undefined;
  const source = readsRecordedParameter(written)
    ? withRecordedArguments(written, true)
    : undefined;
  return (source ?? written).evaluate();
}

/**
 * `expr` with each parameter that `readsRecordedParameter()` counts
 * replaced by the argument its activation records, for an exact evaluation
 * of `expr` near a jump; `undefined` when `expr` can iterate.
 *
 * Such a parameter is bound to the float of the argument, so an exact
 * evaluation of `expr` reads that float. With the recorded argument in its
 * place, the evaluation gives the exact value of `expr`: with
 * `r := x ↦ Block(If(x < 30, Return(Floor(2x))), r(x − 1))`,
 * `r((25! − 1)/(2·24!)).N()` was 25, the floor of twice the float `12.5`,
 * where the value is 24.
 *
 * The cost is one exact evaluation of `expr`, made only near a jump. So
 * `expr` must not iterate on the exact argument (`visitWithoutIteration()`),
 * and no symbol in it holds a value that is not a number, which could name a
 * function (`sq := Square`, `Apply(At(L, 1), x)`). Each other symbol reads its
 * value in the current scope, as in `expr`. A recorded argument has no free
 * symbol (`exactArgumentSources` in `function-utils.ts`), so it reads the
 * same in the body as in the caller, except below an operator of `expr` that
 * binds one of its variables: there is no replacement then.
 *
 * With `values`, the exact value of the argument is used in place of the
 * argument, when it has no free symbol: it is computed once for each call.
 */
function withRecordedArguments(
  expr: Expression,
  values = false
): Expression | undefined {
  const ce = expr.engine;
  const scope = ce.context.lexicalScope;
  // With no prototype, a parameter named `constructor` is not already a key.
  const substitution: Record<string, Expression> = Object.create(null);
  const bound = visitWithoutIteration(expr, (name) => {
    if (Object.hasOwn(substitution, name)) return true;
    const def = ce.lookupDefinition(name);
    if (def === undefined) return true;
    if ('operator' in def) return false;
    if (!('value' in def)) return true;
    const source = exactArgumentSourceOf(def.value, scope);
    if (
      source !== undefined &&
      !boundValueIsExactSource(def.value.value, source)
    ) {
      const value = values ? exactArgumentValueOf(def.value, scope) : undefined;
      substitution[name] =
        value !== undefined && value.symbols.length === 0 ? value : source;
      return true;
    }
    const value = def.value.value;
    return value === undefined || isNumber(value);
  });
  if (bound === undefined) return undefined;
  if (bound.size > 0)
    for (const [name, value] of Object.entries(substitution))
      if (bound.has(name) || value.symbols.some((s) => bound.has(s)))
        return undefined;
  return expr.subs(substitution);
}

/** The operators that apply a function, or evaluate a body, one time for each
 * element of their sources. */
const ELEMENTWISE_OPERATORS: ReadonlySet<string> = new Set([
  'Map',
  'Filter',
  'Comprehension',
]);

/** The largest exponent that `isSmallSource()` accepts. */
const MAX_ELEMENT_EXPONENT = 16;

/** True when `source` is a written list or range of small numbers. */
function isSmallSource(source: Expression): boolean {
  return (
    (isFunction(source, 'List') || isFunction(source, 'Range')) &&
    source.nops <= MAX_ELEMENT_EXPONENT &&
    source.ops.every(
      (x) =>
        isNumber(x) && !x.isComplex && Math.abs(x.re) <= MAX_ELEMENT_EXPONENT
    )
  );
}

/**
 * Call `visit` with the name of each symbol that `expr` reads, except where
 * `expr` binds it, and give the names that `expr` binds; `undefined` when
 * `visit` gives `false`, or when an evaluation of `expr` can iterate on a value.
 *
 * An exact rational can double in size at each step of an iteration
 * (`Iterate(Square, x, 20)`). So each application in `expr` is a library
 * operator that is not scoped (no `Sum`, no loop, no user function), and no
 * operand is a function. The operators of `ELEMENTWISE_OPERATORS` are accepted
 * with their function or their body, because each element goes through it one
 * time: `Filter(p, x ↦ x > 2)`. They are accepted only where their elements are
 * not combined into one value: the exact sum of the elements of
 * `Map(k ↦ k/p, Range(1, 10^6))` has a very large denominator. A power whose
 * exponent changes with the element is accepted only for a base that is a number
 * (`10^k`), or for the small elements of a written source (`isSmallSource()`):
 * `p^k` has `k` times as many digits as `p`.
 *
 * With `acceptsFunction`, `expr` can be a function literal.
 */
export function visitWithoutIteration(
  expr: Expression,
  visit: (name: string) => boolean,
  acceptsFunction = false
): ReadonlySet<string> | undefined {
  const bound = new Set<string>();
  type Names = ReadonlyMap<string, boolean>;
  // Each node, whether its elements stay separate in the value of `expr`, and
  // the names that are bound where it is, with `true` for a name whose values
  // are small
  const pending: [node: Expression, isSeparate: boolean, inner: Names][] = [];
  const binding = (
    outer: Names,
    names: Iterable<string>,
    isSmall: boolean
  ): Names => {
    const inner = new Map(outer);
    for (const name of names) {
      bound.add(name);
      inner.set(name, isSmall);
    }
    return inner;
  };
  const pushFunction = (
    fn: Expression,
    isSeparate: boolean,
    outer: Names,
    isSmall = false
  ): boolean => {
    if (!isFunction(fn, 'Function')) return false;
    let body = fn.op1;
    const names = fn.ops.slice(1).flatMap((param) => [...param.symbols]);
    if (isFunction(body, 'Block')) {
      if (body.nops !== 1) return false;
      body = body.op1;
    }
    pending.push([body, isSeparate, binding(outer, names, isSmall)]);
    return true;
  };
  if (acceptsFunction && isFunction(expr, 'Function')) {
    if (!pushFunction(expr, true, new Map())) return undefined;
  } else pending.push([expr, true, new Map()]);

  while (pending.length > 0) {
    const [node, isSeparate, outer] = pending.pop()!;
    if (isSymbol(node)) {
      if (!outer.has(node.symbol) && !visit(node.symbol)) return undefined;
      continue;
    }
    if (isDictionary(node)) {
      for (const value of node.values) pending.push([value, isSeparate, outer]);
      continue;
    }
    if (!isFunction(node) || node._numericStore !== undefined) continue;
    const def = node.operatorDefinition;
    if (def === undefined || def.isUserFunctionDefinition) return undefined;
    if (
      node.operator === 'Power' &&
      !isNumber(node.op1) &&
      node.op2.symbols.some((name) => outer.has(name)) &&
      !(isSymbol(node.op2) && outer.get(node.op2.symbol) === true)
    )
      return undefined;
    const isElementwise =
      isSeparate && ELEMENTWISE_OPERATORS.has(node.operator);
    const isSmall =
      isElementwise &&
      node.ops.every((op, i) =>
        node.isScoped
          ? i === 0 || (isFunction(op, 'Element') && isSmallSource(op.op2))
          : isFunction(op, 'Function') || isSmallSource(op)
      );
    let inner = outer;
    if (node.isScoped) {
      if (!isElementwise) return undefined;
      inner = binding(outer, node.localScope!.bindings.keys(), isSmall);
    }
    const separates =
      isSeparate &&
      (node.isCollection ||
        node.operator === 'Tuple' ||
        node.operator === 'NumericApproximation');
    if (node.operator === 'Apply' && isFunction(node.op1, 'Function')) {
      // The literal is applied one time, to operands that are visited too.
      if (!pushFunction(node.op1, isSeparate, outer)) return undefined;
      for (const op of node.ops.slice(1)) pending.push([op, false, outer]);
      continue;
    }
    for (const op of node.ops) {
      if (isElementwise) {
        if (isFunction(op, 'Function')) {
          // The value of the function is one element. A function that is the
          // body of a comprehension is applied later, to any argument.
          if (!pushFunction(op, true, inner, isSmall && !node.isScoped))
            return undefined;
          continue;
        }
        // The source of a clause does not read the variable of the clause.
        if (node.isScoped && isFunction(op, 'Element')) {
          pending.push([op.op1, false, inner], [op.op2, separates, outer]);
          for (const guard of op.ops.slice(2))
            pending.push([guard, false, inner]);
          continue;
        }
        // `Map(Floor, p)`
        const callee = isSymbol(op) ? op.operatorDefinition : undefined;
        if (callee !== undefined && !callee.isUserFunctionDefinition) continue;
      } else if (isFunction(op, 'Function')) return undefined;
      pending.push([op, separates, inner]);
    }
  }
  return bound;
}

/**
 * True when `expr` reads a parameter whose activation records the written
 * argument (`exact-argument-source.ts`).
 *
 * Such a parameter is bound to the float of the argument, so an exact
 * evaluation of an expression that reads it is not the exact value of the
 * expression, and it can still be an exact number: `Floor(x)` with `x`
 * bound to the float `25` of `(25! − 1)/24!` evaluates to the integer `25`,
 * where the exact value is `24`. `Floor(x) = 24` under `.N()` then compared
 * that false exact value and was `False`. With no exact value, the caller
 * uses the float of the operand, which is `24` here.
 *
 * A parameter whose bound value is exactly its recorded argument does not
 * count: an integer argument `3` bound as the float `3` is read correctly by
 * an exact evaluation, and `Floor(√x·√3)` at that `x` must still be `3`, not
 * the `2` of the floats `√3·√3 = 2.999…`.
 */
export function readsRecordedParameter(expr: Expression): boolean {
  const ce = expr.engine;
  return expr.symbols.some((name) => {
    const def = ce.lookupDefinition(name);
    if (def === undefined || !('value' in def)) return false;
    const source = exactArgumentSourceOf(def.value, ce.context.lexicalScope);
    if (source === undefined) return false;
    return !boundValueIsExactSource(def.value.value, source);
  });
}

/**
 * True when the operand `written` reads a recorded parameter
 * (`readsRecordedParameter()`), or did when it was evaluated: the record of the
 * operands (`operand-record.ts`) holds the argument in place of a parameter that
 * a later operand can assign.
 *
 * The argument in a record can be a constant such as `Pi`, which has no mark. A
 * constant outside a record gives `true` too: its value is exact there, so the
 * caller finds nothing to read again.
 */
export function readsRecordedArgument(written: Expression): boolean {
  return (
    hasRecordedArgument(written) ||
    (isSymbol(written) && written.isConstant) ||
    readsRecordedParameter(written)
  );
}

/**
 * True when a jump evaluated with no numeric request must still read the
 * exact argument behind its operand: `written`, the operand as written,
 * reads a parameter whose activation records the argument the caller wrote
 * (`exact-argument-source.ts`), and `value`, the operand evaluated, is a
 * float.
 *
 * An activation records the written arguments only under `.N()`, and only
 * the last statement of a body is evaluated with the numeric request
 * (`resultStatementRequest` in `function-utils.ts`). A jump in another
 * statement, or in a body that applies itself, runs exactly, and read the
 * float: with `r := x ↦ Block(If(x < 30, Return(Floor(x))), r(x − 1))`,
 * `r((25! − 1)/24!).N()` was 25, the floor of the float, where the value is
 * 24. With this test, the jump re-reads the exact argument near the jump,
 * as it does under the request, and keeps the result form of an exact
 * evaluation.
 *
 * An operand that computes from the parameter (`Floor(2x)`) is read the
 * same way: its exact value is computed with the recorded argument in place
 * of the parameter (`withRecordedArguments()`), only near the jump.
 */
export function readsApproximatedParameter(
  written: Expression | undefined,
  value: Expression
): boolean {
  if (written === undefined || !isNumber(value) || value.isExact) return false;
  return readsRecordedArgument(written);
}

/**
 * `readsApproximatedParameter()`, for a comparison: `value` can also be an exact
 * number, because the argument `tanh(100)` is bound as the machine number `1`,
 * which reads as exact (`mayBeRounded()`).
 */
export function readsRoundedParameter(
  written: Expression | undefined,
  value: Expression
): boolean {
  if (written === undefined || !isNumber(value)) return false;
  // When no call has recorded its arguments, `written` is not walked.
  if (!hasExactSourceEntries(value.engine.context.lexicalScope)) return false;
  return readsRecordedArgument(written);
}

/**
 * True when the value bound to a parameter is exactly the argument it was
 * computed from: the bound value is itself exact and does not come from a
 * rounding (`mayBeRounded()`), or the argument is an integer literal that a
 * double holds exactly (|n| < 2^53).
 *
 * The integrality is read from the exact value of the literal
 * (`isInteger`), not from its double: the double of the exact
 * `1 − 10⁻³⁰` is the integer `1`. For an exact integer `n`, the double
 * `re` is `n` rounded, and rounding is monotone, so `|re| < 2^53`
 * (`Number.isSafeInteger`) holds only when `|n| < 2^53`, where `re` is `n`.
 */
export function boundValueIsExactSource(
  bound: Expression | undefined,
  source: Expression
): boolean {
  if (bound !== undefined && isNumber(bound) && bound.isExact)
    return !mayBeRounded(source, bound);
  if (!isNumber(source) || !source.isExact || source.isInteger !== true)
    return false;
  return Number.isSafeInteger(source.re);
}

/**
 * Order two finite real number literals EXACTLY: `-1`, `0` or `1`, or
 * `undefined` when either side is not a finite real number literal.
 *
 * Two exact values (integers, rationals, radicals) compare exactly. An
 * inexact value compares by the value it holds: a big decimal, or a double.
 * A double is read by its binary value beside an exact value, and by its
 * shortest digits beside a big decimal. An order of values must not mix the two
 * readings: see `orderOfDoubleAndDecimal()`. No tolerance is applied: the
 * engine's `cmp` orders two numbers within `ce.tolerance` as EQUAL, and a
 * reader that decides whether a bound ENTAILS a comparison must not take
 * `1 + 10⁻¹²` for `1`.
 *
 * The bounds of a symbol are compared with `orderOfAssumedBound()`, not by
 * their machine projections, which round an exact bound to the nearest double
 * in either direction. The operators that order values (`Max`, `Sort`,
 * `Median`) use this function, through `exactOrder`.
 */
export function exactCompareNumbers(
  a: Expression,
  b: Expression | number
): -1 | 0 | 1 | undefined {
  if (!isFiniteRealNumber(a)) return undefined;
  const av = a.numericValue;
  let bv: number | NumericValue;
  if (typeof b === 'number') {
    if (!Number.isFinite(b)) return undefined;
    bv = b;
  } else {
    if (!isFiniteRealNumber(b)) return undefined;
    bv = b.numericValue;
  }
  if (typeof av === 'number' && typeof bv === 'number')
    return av < bv ? -1 : av > bv ? 1 : 0;
  // An exact value against an inexact one: the inexact value is the exact
  // rational it holds (a double or a big decimal), so the pair is ordered
  // exactly. `lt`/`gt` of an exact value round it to the working precision
  // first, and `1/3` against the 22-digit decimal `0.3333333333333333333333`
  // got the wrong sign.
  const inexactOf = (
    v: number | NumericValue
  ): number | NonNullable<NumericValue['bignumRe']> | undefined =>
    typeof v === 'number'
      ? Number.isSafeInteger(v)
        ? undefined
        : v
      : v instanceof ExactNumericValue
        ? undefined
        : (v.bignumRe ?? v.re);
  if (av instanceof ExactNumericValue) {
    const y = inexactOf(bv);
    if (y !== undefined) return orderExactAgainstInexact(av, y);
  } else if (bv instanceof ExactNumericValue) {
    const y = inexactOf(av);
    if (y !== undefined) {
      const o = orderExactAgainstInexact(bv, y);
      return o === undefined ? undefined : (-o as -1 | 0 | 1);
    }
  }
  // The order is read from `lt` and `gt` only, never from `eq`: an exact
  // value's `eq(number)` answers `true` for an INTEGER only, so `1/2`
  // against the double `0.5` was "not equal", and the fallthrough ordered
  // it strictly greater — after `assume(x ≥ 1/2)`, `x.isGreater(0.5)` was
  // `true`. `lt` and `gt` both go through the exact ordering.
  const order = (x: NumericValue, y: number | NumericValue) => {
    const lt = x.lt(y, a.engine.precision);
    if (lt === undefined) return undefined;
    if (lt) return -1;
    const gt = x.gt(y, a.engine.precision);
    if (gt === undefined) return undefined;
    return gt ? 1 : 0;
  };
  if (typeof av === 'number') {
    const o = order(bv as NumericValue, av);
    return o === undefined ? undefined : (-o as -1 | 0 | 1);
  }
  return order(av, bv);
}

/**
 * The exact order of a bound and the number `k`: `-1`, `0` or `1`, or
 * `undefined` when either is not a finite real number, or when the two are
 * different but too close for the working precision: a double and a decimal
 * (`provableOrderOfDoubleAndDecimal()`), or an exact number and a float
 * (`differByRounding()`). For the last pair, a comparison with a constant can
 * still use the bound: see `boundsBeside()`. Two decimals, or two doubles, are
 * ordered exactly, also when they are equal once rounded: a reader that proves a
 * comparison from that order uses `boundsBeside()`, `orderOfBoundBeside()` or
 * `orderOfLowerAndUpper()`.
 *
 * The bound comes from an assumption, or it is the outermost value that a type
 * range admits (`symbolBounds()` in `compare.ts`). Beside a decimal, a double
 * is read by its binary value: at 21 digits, the double nearest to
 * `14/15` is above the decimal `0.9333333333333333` of its shortest digits,
 * and `y ≥ 0.9333333333333333` does not prove that `y` is at least that
 * double. At machine precision, the two are equal. A JavaScript number `k` is
 * read as `ce.number(k)`.
 */
export function orderOfAssumedBound(
  bound: Expression,
  k: Expression | number
): -1 | 0 | 1 | undefined {
  if (typeof k === 'number') {
    if (Number.isSafeInteger(k)) return exactCompareNumbers(bound, k);
    k = bound.engine.number(k);
  }
  const pair = provableOrderOfDoubleAndDecimal(bound, k);
  if (pair !== undefined) return pair.order;
  return differByRounding(bound, k) ? undefined : exactCompareNumbers(bound, k);
}

/**
 * The order of a lower bound and an upper bound (`orderOfAssumedBound()`), for a
 * reader that takes the order `1` as a proof that a value of the first is
 * greater than a value of the second. The order is `0` when the lower bound is
 * the greater one but the two are floats that are equal once rounded: at 17
 * digits, `0.3000000000000000001` is not greater than `0.3` for a comparison.
 */
export function orderOfLowerAndUpper(
  lower: Expression,
  upper: Expression
): -1 | 0 | 1 | undefined {
  const order = orderOfAssumedBound(lower, upper);
  return order === 1 && areFloatsEqualOnceRounded(lower, upper) ? 0 : order;
}

/** The order of the lower or upper bound `bound` against the number `k`, which
 *  is `0` when the bound is past `k` only before the two are rounded: see
 *  `orderOfLowerAndUpper()`. */
export function orderOfBoundBeside(
  bound: Expression,
  k: Expression,
  side: 'lower' | 'upper'
): -1 | 0 | 1 | undefined {
  if (side === 'lower') return orderOfLowerAndUpper(bound, k);
  const order = orderOfLowerAndUpper(k, bound);
  return order === undefined || order === 0 ? order : order === 1 ? -1 : 1;
}

/**
 * What the bounds of an assumption prove beside the number `k`, for a reader
 * that orders each bound against `k`.
 *
 * A bound and `k` that `differByRounding()` are equal for a comparison, but
 * their exact values are not. Rounding keeps the order of two numbers but can
 * make them equal, so for a lower bound (an upper bound is the same):
 * - `y > 0.1` proves `y > 1/10`: the value of `y` at the working precision is
 *   greater than the value of both. The bound becomes `y > k`.
 * - `y ≥ 0.1` proves nothing: `y` can be `1/10`, or an exact number just below
 *   it that rounds to `0.1`. The bound is left out.
 * - `y ≥ 1/3` and `y > 1/3` prove `y ≥ 0.3333333333333333`, but not that `y` is
 *   greater, because `y` can round to the float. The bound becomes `y ≥ k`.
 *
 * A bound with the same value as `k` is kept as it is: `y > 1/2` proves
 * `y > 0.5`. Only a value of `y` nearer to the bound than the working
 * precision refutes that, and without the rule `p < 0.5` would not be decided
 * after `0 < p < 1/2`.
 *
 * Two floats can also be equal once rounded. With `D = 0.3` and
 * `k = 0.3000000000000000001` at 17 digits, for an upper bound (a lower bound is
 * the same):
 * - `y ≤ D` proves `y ≤ k`, but not `y < k`, because `D < k` is false. The bound
 *   becomes `y ≤ k`, and `y < D` becomes `y < k`.
 * - `y ≤ k` and `y < k` prove nothing beside `D`: `y` can be between the two.
 *   The bound is kept, and its order against `D` decides nothing.
 */
export function boundsBeside(
  bounds: IntervalBounds,
  k: Expression | number
): IntervalBounds {
  if (typeof k === 'number') {
    const ce = (bounds.lower ?? bounds.upper)?.engine;
    if (ce === undefined) return bounds;
    k = ce.number(k);
  }
  const lower = boundBeside(bounds.lower, bounds.lowerStrict, k, 'lower');
  const upper = boundBeside(bounds.upper, bounds.upperStrict, k, 'upper');
  if (lower === undefined && upper === undefined) return bounds;

  const result = { ...bounds };
  if (lower !== undefined) {
    result.lower = lower.bound;
    result.lowerStrict = lower.strict;
  }
  if (upper !== undefined) {
    result.upper = upper.bound;
    result.upperStrict = upper.strict;
  }
  return result;
}

/** What one bound of `boundsBeside()` becomes, or `undefined` when it is
 *  kept. */
function boundBeside(
  bound: Expression | undefined,
  isStrict: boolean | undefined,
  k: Expression,
  side: 'lower' | 'upper'
): { bound: Expression | undefined; strict: boolean } | undefined {
  if (bound === undefined) return undefined;
  const strict = isStrict === true;
  if (differByRounding(bound, k)) {
    if (!isExactRealLiteral(k)) return { bound: k, strict: false };
    return { bound: strict ? k : undefined, strict };
  }
  return orderOfBoundBeside(bound, k, side) === 0
    ? { bound: k, strict }
    : undefined;
}

/**
 * True when the bound `from` of a subject implies its bound `into`, on the same
 * side, for two bounds that `differByRounding()`: see `boundsBeside()`. For any
 * two such bounds, one implies the other.
 */
function impliesNearBound(
  from: Expression,
  fromStrict: boolean | undefined,
  into: Expression,
  intoStrict: boolean | undefined
): boolean {
  if (!differByRounding(from, into)) return false;
  return isExactRealLiteral(into) ? fromStrict === true : intoStrict !== true;
}

/**
 * False when a float64 cannot hold the magnitude of the real part of the
 * number literal `x`: its value is finite and nonzero, but its machine value
 * `x.re` overflows to ±Infinity or underflows to 0 (the exact `10^400` and
 * `10^-400`, or the decimal `1e-400`). Such a value has a big decimal real
 * part (`bignumRe`). A machine number, a zero, an infinity and NaN are held
 * by a float64, and so is any expression that is not a number literal: they
 * return true.
 *
 * The test must be cheap, because tensor packing runs it on every inexact
 * cell. A big decimal converts to a machine number through a decimal string,
 * so its magnitude is read from its decimal exponent instead, and the
 * conversion is made only near the limits of the float64 range. An exact
 * value computes its machine value cheaply but its big decimal by a
 * division, so it reads the machine value first.
 */
export function float64HoldsNumber(x: Expression): boolean {
  if (!isNumber(x)) return true;
  if (typeof x.numericValue === 'number') return true;
  if (x.isExact) {
    const re = x.re;
    if (Number.isFinite(re) && re !== 0) return true;
  }
  const big = x.bignumRe;
  if (big === undefined || !big.isFinite() || big.isZero()) return true;
  // The value is `significand × 10^exponent`, so its magnitude is at least
  // `10^exponent` and less than `10^(exponent + digits)`. Both limits are
  // well inside the float64 range (about 5e-324 to 1.8e308) here.
  if (big.exponent > -300 && big.exponent + big._digitCount() < 300)
    return true;
  const re = big.toNumber();
  return Number.isFinite(re) && re !== 0;
}

/**
 * Extract the bound contribution of a single normalized inequality
 * assumption — `Less(lhs, 0)` or `LessEqual(lhs, 0)` — for `subject`.
 *
 * Recognized lhs shapes (mirroring the historical symbol-only logic, with
 * the bare symbol generalized to a subject term):
 *
 * - `Negate(subject)` → lower bound 0 (i.e. `subject > 0` / `subject ≥ 0`)
 * - `subject` → upper bound 0
 * - `Add(..., Negate(subject), ..., k…)` with numeric terms summing to
 *   `k ≠ 0` → lower bound `k`
 * - `Add(..., subject, ..., k…)` with numeric terms summing to `k ≠ 0` →
 *   upper bound `-k`
 *
 * Returns `undefined` if the assumption carries no bound for `subject`.
 *
 * The bound is stored EXACTLY, as the number expression the inequality
 * carries (`1/3`, `1 − 10⁻³⁰`), never as its machine projection. Summing the
 * constant terms in a JavaScript number rounded the bound to the nearest
 * double in EITHER direction, and every reader then took the stored value
 * as exact: `assume(v > 1 − 10⁻³⁰)` stored a strict lower bound of exactly
 * 1, from which `v > 1` was "proven" — refuted by `v = 1 − 10⁻³¹`. A reader
 * that needs a machine number projects the stored expression itself, in
 * the direction that weakens the bound (`boundRange`), or compares exactly
 * (`orderOfAssumedBound`).
 */
export function boundsFromNormalizedInequality(
  assumption: Expression,
  subject: Subject
): IntervalBounds | undefined {
  const op = assumption.operator;
  if (op !== 'Less' && op !== 'LessEqual') return undefined;
  if (!isFunction(assumption)) return undefined;

  const ops = assumption.ops;
  if (ops.length !== 2) return undefined;

  const [lhs, rhs] = ops;

  // RHS must be 0 for normalized assumptions
  if (!rhs.isSame(0)) return undefined;

  const ce = assumption.engine;
  const isStrict = op === 'Less';
  const result: IntervalBounds = {};

  // Case 1: Negate(subject) < 0 => subject > 0 — lower bound 0
  if (isFunction(lhs, 'Negate') && matchesSubject(lhs.op1, subject)) {
    result.lower = ce.Zero;
    result.lowerStrict = isStrict;
  }

  // Case 2: subject < 0 — upper bound 0
  if (matchesSubject(lhs, subject)) {
    result.upper = ce.Zero;
    result.upperStrict = isStrict;
  }

  if (isFunction(lhs, 'Add')) {
    let hasSubject = false;
    let hasNegatedSubject = false;
    const constants: Expression[] = [];
    // A term that is neither the subject nor a finite real constant —
    // another symbol, an application — makes the inequality relate the
    // subject to an UNKNOWN quantity, so no numeric bound is entailed.
    // Dropping such a term used to record a bound anyway: `b > y + 1`
    // normalizes to `Add(Negate(b), y, 1) < 0`, and skipping `y` recorded
    // `b > 1`, which `y = -2, b = 0` refutes. No bound may come from an
    // inequality with a foreign term.
    let hasForeignTerm = false;

    for (const term of lhs.ops) {
      if (isFunction(term, 'Negate') && matchesSubject(term.op1, subject)) {
        hasNegatedSubject = true;
      } else if (matchesSubject(term, subject)) {
        hasSubject = true;
      } else if (isFiniteRealNumber(term)) {
        constants.push(term);
      } else {
        hasForeignTerm = true;
      }
    }

    // The constant is kept as an exact number expression. A stored fact has
    // been evaluated, so its constant terms are normally already folded into
    // one literal; several literals are summed by the engine's own
    // arithmetic, which folds exact literals exactly.
    const k =
      hasForeignTerm || constants.length === 0
        ? undefined
        : constants.length === 1
          ? constants[0]
          : ce.function('Add', constants);
    if (k !== undefined && isFiniteRealNumber(k) && !k.isSame(0)) {
      // Case 3: Add(Negate(subject), k) < 0 => k - subject < 0 => subject > k
      if (hasNegatedSubject) {
        result.lower = k;
        result.lowerStrict = isStrict;
      }

      // Case 4: Add(subject, k) < 0 => subject < -k
      if (hasSubject) {
        result.upper = k.neg();
        result.upperStrict = isStrict;
      }
    }
  }

  if (result.lower === undefined && result.upper === undefined)
    return undefined;
  return result;
}

/**
 * Merge `from` into `into`, keeping the tightest bounds. Both hold bounds
 * that come from assumptions, or a zero that comes from a sign.
 *
 * A candidate replaces the current bound when it is strictly tighter. Two
 * bounds are ordered by `orderOfAssumedBound` when both are finite
 * real numbers, else with `isGreater`/`isLess`. Of two bounds that are equal
 * only once rounded, the one that implies the other is kept
 * (`impliesNearBound()`). When the two bounds have
 * the same value, a strict bound wins: `x ≥ 0` and `x > 0` together give
 * `x > 0`, whatever the order of the two facts. Before, the bound seen
 * first kept its strictness, so `assume(x ≥ 0)` in a scope and
 * `assume(x > 0)` in a nested scope gave only `x ≥ 0`.
 *
 * One bound is kept for each side. Of two floats that are equal only once
 * rounded, it is the tighter one: at 17 digits, `x < 0.3000000000000000001` is
 * not proved after `x ≤ 0.3` is assumed too.
 */
export function mergeTightestBounds(
  into: IntervalBounds,
  from: IntervalBounds
): void {
  if (from.lower !== undefined) {
    const order =
      into.lower === undefined
        ? 1
        : (orderOfAssumedBound(from.lower, into.lower) ??
          (from.lower.isGreater(into.lower) === true ||
          impliesNearBound(
            from.lower,
            from.lowerStrict,
            into.lower,
            into.lowerStrict
          )
            ? 1
            : undefined));
    if (order === 1) {
      into.lower = from.lower;
      into.lowerStrict = from.lowerStrict;
    } else if (order === 0 && from.lowerStrict === true)
      into.lowerStrict = true;
  }
  if (from.upper !== undefined) {
    const order =
      into.upper === undefined
        ? -1
        : (orderOfAssumedBound(from.upper, into.upper) ??
          (from.upper.isLess(into.upper) === true ||
          impliesNearBound(
            from.upper,
            from.upperStrict,
            into.upper,
            into.upperStrict
          )
            ? -1
            : undefined));
    if (order === -1) {
      into.upper = from.upper;
      into.upperStrict = from.upperStrict;
    } else if (order === 0 && from.upperStrict === true)
      into.upperStrict = true;
  }
}

//
// ─── The fact store ─────────────────────────────────────────────────────────
//

/** The scoped assumptions store: normalized fact expression → assertions. */
export type AssumptionStore = ExpressionMapInterface<ReadonlyArray<FactRecord>>;

/**
 * The map every QUERY reader consults while facts are suppressed. Shared and
 * frozen because nothing ever writes to it: a reader that finds `size === 0`
 * stops before touching it further.
 */
const EMPTY_ASSUMPTIONS: AssumptionStore = Object.freeze(
  new ExpressionMap<ReadonlyArray<FactRecord>>()
);

/**
 * The assumptions the current context puts in force, for a consumer that
 * ASKS the store what is known.
 *
 * Every such consumer goes through this accessor rather than reading
 * `ce.context.assumptions`, because a computation may be bracketed so that
 * it derives its answer WITHOUT the facts: while `ce._factSuppressionDepth`
 * is above zero the accessor hands back an empty store and the consumer
 * answers as if nothing were assumed. Sites that COPY or SNAPSHOT the store
 * — a scope push, the scope dump — are exempt and read
 * `ce.context.assumptions` by identity, since a scope pushed inside such a
 * bracket must still carry the real facts.
 *
 * The store holds only the assertions about the definitions that the names
 * resolve to in the lexical scope of the context (`liveAssumptions()`).
 * The facts about the type of a definition are read from all the
 * assertions (`assertionStore()`), because they are keyed by definition.
 */
export function contextAssumptions(ce: ComputeEngine): AssumptionStore {
  const store = assertionStore(ce);
  if (store.size === 0) return store;
  return liveAssumptions(ce, store);
}

/**
 * All the assertions of the current context, also those about a definition
 * that the name of its subject does not resolve to in the lexical scope of
 * the context. Empty while facts are suppressed, as `contextAssumptions()`.
 * Only a reader that selects the assertions by definition uses it.
 */
function assertionStore(ce: ComputeEngine): AssumptionStore {
  if (ce._factSuppressionDepth > 0) return EMPTY_ASSUMPTIONS;
  return ce.context?.assumptions ?? EMPTY_ASSUMPTIONS;
}

type LiveAssumptionsCacheEntry = {
  /** `ce._anyVersion` at build time. */
  generation: number;
  /** The `version` of the store at build time. */
  version: number;
  /** The lexical scope of the context at build time. */
  scope: Scope;
  /** The number of declarations made in the chain of `scope` at build time
   * (`scopeChainDeclarationCount()`): a declaration changes the definition
   * that a name resolves to, and the declaration of a parameter or in a
   * scratch scope does not advance `ce._anyVersion`. */
  declarations: number;
  live: AssumptionStore;
};

/** Keyed by the store of a context, as `factIndexCache`. */
const liveAssumptionsCache = new WeakMap<
  AssumptionStore,
  LiveAssumptionsCacheEntry
>();

/**
 * The assertions of `store` whose subjects are each the definition that the
 * name of the subject resolves to in the lexical scope of the current
 * context: `store` itself when every assertion is one, otherwise a copy
 * without the other assertions.
 *
 * A fact expression is written with names, and the readers of the store
 * match it by name. A pushed context copies the store of the enclosing one,
 * so after `assume(x > 0)`, `pushScope()` and `declare('x', 'real')`, the
 * assertion about the outer `x` is in the store of the inner context, and
 * read by name it would make the inner `x` positive. In that scope the name
 * `x` does not reach the outer definition, so its assertion is left out.
 */
function liveAssumptions(
  ce: ComputeEngine,
  store: AssumptionStore
): AssumptionStore {
  const scope = ce.context.lexicalScope;
  const declarations = scopeChainDeclarationCount(scope);
  const cached = liveAssumptionsCache.get(store);
  if (
    cached !== undefined &&
    cached.generation === ce._anyVersion &&
    cached.version === store.version &&
    cached.scope === scope &&
    cached.declarations === declarations
  )
    return cached.live;

  const resolved = new Map<string, BoxedValueDefinition | undefined>();
  const isLive = (record: FactRecord): boolean =>
    record.subjects.every((s) => {
      if (!resolved.has(s.symbol)) {
        const def = ce.lookupDefinition(s.symbol);
        resolved.set(
          s.symbol,
          def !== undefined && 'value' in def ? def.value : undefined
        );
      }
      return resolved.get(s.symbol) === s.def;
    });

  let allLive = true;
  for (const [, records] of store)
    if (!records.every(isLive)) {
      allLive = false;
      break;
    }
  let live = store;
  if (!allLive) {
    const entries: [Expression, ReadonlyArray<FactRecord>][] = [];
    for (const [fact, records] of store) {
      const kept = records.filter(isLive);
      if (kept.length > 0) entries.push([fact, kept]);
    }
    live = new ExpressionMap<ReadonlyArray<FactRecord>>(entries);
  }
  liveAssumptionsCache.set(store, {
    generation: ce._anyVersion,
    version: store.version,
    scope,
    declarations,
    live,
  });
  return live;
}

/**
 * Record against `to` the assertions and the assumed value that name `from`,
 * when a declaration in `scope` replaces the binding `from` with `to`
 * (`assume(x > 0)`, then `declare('x', 'real')`).
 *
 * The readers of the store read only the assertions about the definitions
 * that the names resolve to (`liveAssumptions()`). Without this move, the
 * replacement would lose the facts of the name. Only the contexts whose
 * chain of scopes holds `scope` see the binding, so only their stores
 * change. A record is frozen and its list is shared between the stores of
 * the contexts, so each changed list is replaced by a new list of new
 * records, built once for each list.
 */
export function moveFactsToDefinition(
  ce: ComputeEngine,
  scope: Scope,
  from: BoxedValueDefinition,
  to: BoxedValueDefinition,
  restore = false
): void {
  const moved = new Map<ReadonlyArray<FactRecord>, ReadonlyArray<FactRecord>>();
  const names = (r: FactRecord) => r.subjects.some((s) => s.def === from);
  const move = (
    records: ReadonlyArray<FactRecord>
  ): ReadonlyArray<FactRecord> => {
    let result = moved.get(records);
    if (result !== undefined) return result;
    result = records.some(names)
      ? records.map((r) =>
          names(r)
            ? Object.freeze({
                ...r,
                subjects: Object.freeze(
                  r.subjects.map((s) =>
                    s.def === from ? Object.freeze({ ...s, def: to }) : s
                  )
                ),
              })
            : r
        )
      : records;
    moved.set(records, result);
    return result;
  };

  for (const context of ce._evalContextStack) {
    // The root scope has no `parent` property, though its type says `null`.
    let chain: Scope | null | undefined = context.lexicalScope;
    while (chain && chain !== scope) chain = chain.parent;
    if (!chain) continue;

    const changes: [Expression, ReadonlyArray<FactRecord>][] = [];
    for (const [fact, records] of context.assumptions) {
      const next = move(records);
      if (next !== records) changes.push([fact, next]);
    }
    for (const [fact, records] of changes)
      context.assumptions.set(fact, records);

    // The assumed value goes with the equality that gives it, when that
    // equality is still in force (`forget()` removes the assertions of a
    // name, and can leave the value of a definition that `undeclare()`
    // removed), and never in place of a value that the new declaration
    // gives. With `restore`, the move undoes an earlier move, and the value
    // goes back as it is.
    const values = context.assumedValues;
    if (
      values.has(from) &&
      !values.has(to) &&
      (restore ||
        (to.storedValue === undefined &&
          givesValue(changes, to, values.get(from)!)))
    ) {
      values.set(to, values.get(from)!);
      values.delete(from);
    }
  }
}

/** Whether one of `facts` is an equality in force between the symbol of
 * `def` and `value` (`x = 1`), the equality that gives `def` the assumed
 * value `value`. */
function givesValue(
  facts: ReadonlyArray<[Expression, ReadonlyArray<FactRecord>]>,
  def: BoxedValueDefinition,
  value: Expression
): boolean {
  return facts.some(([fact, records]) => {
    if (!isFunction(fact, 'Equal') || fact.nops !== 2) return false;
    return records.some(
      (r) =>
        r.truth === true &&
        r.subjects.some(
          (s) =>
            s.def === def &&
            s.part === 'self' &&
            ((isSymbol(fact.op1) &&
              fact.op1.symbol === s.symbol &&
              fact.op2.isSame(value)) ||
              (isSymbol(fact.op2) &&
                fact.op2.symbol === s.symbol &&
                fact.op1.isSame(value)))
        )
    );
  });
}

/**
 * For each scope, the value definitions that `undeclare()` removed from it
 * while an assertion of the current context named them, by name, until a
 * later declaration of the name in the scope.
 *
 * An assumption about the name applies to a new declaration of it in the
 * same scope (`IComputeEngine.undeclare()`). The assertion names the removed
 * definition, so the new declaration takes over its assertions
 * (`moveFactsToDefinition()`, in `declareSymbolValue()`).
 */
const undeclaredValues = new WeakMap<
  Scope,
  Map<string, BoxedValueDefinition>
>();

/** Note that `undeclare()` removed `def`, the definition of `name`, from
 * `scope`, when an assertion of the current context names it. */
export function noteUndeclaredValue(
  ce: ComputeEngine,
  scope: Scope,
  name: string,
  def: BoxedValueDefinition
): void {
  let named = false;
  for (const [, records] of ce.context.assumptions) {
    named = records.some((r) => r.subjects.some((s) => s.def === def));
    if (named) break;
  }
  if (!named) return;
  let names = undeclaredValues.get(scope);
  if (names === undefined) {
    names = new Map();
    undeclaredValues.set(scope, names);
  }
  names.set(name, def);
}

/** The value definition that `undeclare()` removed last from `scope` under
 * `name`, if no declaration of the name in the scope followed. With `take`,
 * the entry is removed. */
export function takeUndeclaredValue(
  scope: Scope,
  name: string,
  take = true
): BoxedValueDefinition | undefined {
  const names = undeclaredValues.get(scope);
  const def = names?.get(name);
  if (take && def !== undefined) names!.delete(name);
  return def;
}

/** Put back an entry that {@link takeUndeclaredValue} removed: the
 * declaration that took it was undone. */
export function restoreUndeclaredValue(
  scope: Scope,
  name: string,
  def: BoxedValueDefinition
): void {
  let names = undeclaredValues.get(scope);
  if (names === undefined) {
    names = new Map();
    undeclaredValues.set(scope, names);
  }
  names.set(name, def);
}

/** The values `assume(x = …)` put in force, keyed by definition. */
export type AssumedValueOverlay = ReadonlyMap<BoxedValueDefinition, Expression>;

/** Shared and frozen for the same reason as {@link EMPTY_ASSUMPTIONS}. */
const EMPTY_ASSUMED_VALUES: AssumedValueOverlay = Object.freeze(
  new Map<BoxedValueDefinition, Expression>()
);

/**
 * The assumed-value overlay in force for the current context — the value
 * channel's twin of {@link contextAssumptions}, and empty for exactly the
 * same reason while facts are suppressed: a value an assumption put in force
 * is a FACT about the current state, so a computation whose result is stored
 * must not see it.
 */
export function contextAssumedValues(ce: ComputeEngine): AssumedValueOverlay {
  if (ce._factSuppressionDepth > 0 || inStaticTypingView(ce))
    return EMPTY_ASSUMED_VALUES;
  return ce.context?.assumedValues ?? EMPTY_ASSUMED_VALUES;
}

//
// ─── The recording-time value shield ────────────────────────────────────────
//

/**
 * The definitions whose value is hidden while `assume()` records a predicate.
 *
 * Without it, `w := 5; assume(w > 0)` folds through the value to `5 > 0` and
 * returns `'tautology'`, recording nothing: the fact about the SYMBOL `w` is
 * lost. `assume()` therefore checks consistency with the values applied
 * first, then records the predicate with the values of the symbols it
 * mentions hidden. The shield hides the assumed-value overlay too, so
 * re-asserting an assumed equality (`assume(one = 1)` twice) is still
 * recorded rather than answering `'tautology'` against the value it
 * installed itself.
 *
 * Module state rather than a field on the engine: `assume()` is synchronous
 * and the window is one dispatch, and the shield must be visible to the
 * definition's own value read, which cannot import `assume.ts`.
 */
let _shieldedDefinitions: ReadonlySet<BoxedValueDefinition> | undefined;

/** Run `fn` with the value of every definition in `defs` hidden from
 * {@link isValueShielded}. Re-entrant: an inner window restores the outer
 * one, and the two sets are unioned so an inner call never un-hides a value
 * the outer one hid. */
export function withShieldedValues<T>(
  defs: ReadonlySet<BoxedValueDefinition>,
  fn: () => T
): T {
  if (defs.size === 0) return fn();
  const saved = _shieldedDefinitions;
  _shieldedDefinitions =
    saved === undefined ? defs : new Set([...saved, ...defs]);
  try {
    return fn();
  } finally {
    _shieldedDefinitions = saved;
  }
}

/** True while this definition's value is hidden by a recording-time shield. */
export function isValueShielded(def: BoxedValueDefinition): boolean {
  return _shieldedDefinitions?.has(def) === true;
}

/**
 * The definitions that take their declared type only, without the facts the
 * assumptions prove about them (`typeWithFacts()`). A compilation
 * sets this for a `vars`-mapped input (`withVarsValuesHidden` in
 * `compilation/vars-inputs.ts`): the compiled code reads the input, so the
 * symbol must read as the input of its declared type. Without this,
 * `assume(a = 4)` would type `a` as an integer and a compiled `⌊a⌋` would
 * drop the floor.
 *
 * This is separate from the value shield above. `assume()` also shields
 * names whose value is put in force by an assumption, and there the facts
 * must still apply: after `assume(a = 4)`, `assume(a > 0)` must see the type
 * the facts give `a`. Module state for the same reason as the shield: the
 * window is one synchronous call, and the definition's own type read cannot
 * import the compiler.
 */
let _declaredTypeOnlyDefinitions: ReadonlySet<BoxedValueDefinition> | undefined;

/** Run `fn` with every definition in `defs` typed by its declared type only
 * ({@link isDeclaredTypeOnly}). Re-entrant: an inner window restores the
 * outer one, and the two sets are unioned. */
export function withDeclaredTypeOnly<T>(
  defs: ReadonlySet<BoxedValueDefinition>,
  fn: () => T
): T {
  if (defs.size === 0) return fn();
  const saved = _declaredTypeOnlyDefinitions;
  _declaredTypeOnlyDefinitions =
    saved === undefined ? defs : new Set([...saved, ...defs]);
  try {
    return fn();
  } finally {
    _declaredTypeOnlyDefinitions = saved;
  }
}

/** True while this definition must take its declared type only. */
export function isDeclaredTypeOnly(def: BoxedValueDefinition): boolean {
  return _declaredTypeOnlyDefinitions?.has(def) === true;
}

/**
 * The definitions that take a type other than their own for the time of a
 * window, each with that type. A compilation sets this for a definition
 * whose type was inferred from its value and that the `inputs` option gives
 * a wider type (`withVarsValuesHidden` in `compilation/vars-inputs.ts`): the
 * compiled code reads a value of the wider type, so the bodies that read the
 * definition must be typed with it. Module state for the same reason as the
 * sets above. The caller runs the window under a cache key of its own
 * (`IComputeEngine._withValueShieldKey`), so a type computed inside it is
 * not served outside it, and the reverse.
 */
let _typedAsDefinitions:
  ReadonlyMap<BoxedValueDefinition, BoxedType> | undefined;

/** Run `fn` with each definition of `types` typed with its type there
 * ({@link typedAs}). Re-entrant: an inner window restores the outer one, and
 * an entry of the inner window replaces the entry of the outer one. */
export function withTypedAs<T>(
  types: ReadonlyMap<BoxedValueDefinition, BoxedType>,
  fn: () => T
): T {
  if (types.size === 0) return fn();
  const saved = _typedAsDefinitions;
  _typedAsDefinitions =
    saved === undefined ? types : new Map([...saved, ...types]);
  try {
    return fn();
  } finally {
    _typedAsDefinitions = saved;
  }
}

/** The type that a window of {@link withTypedAs} gives this definition, or
 * `undefined`. */
export function typedAs(def: BoxedValueDefinition): BoxedType | undefined {
  return _typedAsDefinitions?.get(def);
}

/**
 * Whether the fact keyed by a list of assertions holds.
 *
 * One key can carry several assertions — an inner scope inherits the
 * enclosing scope's records and may assert the same normalized fact against
 * its own definition of a name — so the list, not a single value, decides.
 * The fact holds when ANY of its assertions claims it does.
 */
export function isFactTrue(records: ReadonlyArray<FactRecord>): boolean {
  for (const record of records) if (record.truth === true) return true;
  return false;
}

//
// ─── Fact index (docs/fungrim/FUNGRIM-PLAN-3-ASSUMPTIONS.md §3.1) ────────────────────────
//

/** Facts indexed for a single subject. */
export type SubjectFacts = {
  bounds: IntervalBounds;
  /** Values `v` for which `NotEqual(subject, v)` is assumed. */
  notEqual: Expression[];
};

/** Membership facts for a single symbol. */
export type MembershipFacts = {
  /** Set expressions `S` for which `Element(symbol, S)` is assumed. */
  in: Expression[];
  /** Set expressions `S` for which `NotElement(symbol, S)` is assumed. */
  notIn: Expression[];
};

/**
 * A derived, read-only index over the scoped assumptions `ExpressionMap`.
 *
 * The `ExpressionMap` remains the single source of truth; this index is
 * rebuilt lazily whenever the assumptions change (see `getFactIndex`).
 * Consumers must treat it as immutable.
 */
export type FactIndex = {
  bySubject: Map<string, SubjectFacts>;
  membership: Map<string, MembershipFacts>;
  /**
   * Directed ≥ edges between bare symbols derived from symbol-vs-symbol
   * inequality assumptions. An edge `u → { to: v, strict }` means the
   * assumptions entail `u ≥ v` (`u > v` when `strict`). Used by
   * `relationFromChains` for transitive-closure / antisymmetry reasoning.
   */
  geEdges: Map<string, GeEdge[]>;
  /**
   * Every subject mentioned in any normalized inequality entry (as a bare
   * term, `Negate(term)`, `Subtract` operand, or `Add` summand) — collected
   * regardless of the entry's truth value. A subject absent from this set
   * provably cannot be decided by the legacy linear-scan sign inference, so
   * callers may skip that O(#assumptions) fallback without changing any
   * answer (the gate over-approximates the scan's reach; it never turns
   * "unknown" into a definite sign).
   */
  inequalitySubjects: Set<string>;
  /**
   * The normalized inequalities in force, `Less(f, 0)` or `LessEqual(f, 0)`,
   * whatever the shape of `f`. Read by `signFromInequalities()`.
   */
  inequalities: (Expression & FunctionInterface)[];
  /**
   * What the facts prove about the TYPE of each subject definition, as the
   * operands of one intersection the reader reduces together with the
   * definition's declared type (see `typeWithFacts()`).
   *
   * Keyed by DEFINITION, never by name — the identity rule of
   * `docs/plans/2026-08-29-assumptions-as-facts-type.md` §2.2: a fact
   * contributes to the definition the assertion was recorded against and to
   * no other, so re-declaring a name in an inner scope leaves the facts about
   * the outer definition alone and each of two definitions of one name keeps
   * its own contributions.
   */
  typeByDefinition: Map<BoxedValueDefinition, Type[]>;
  /**
   * The exclusions (`!0`, from a disequality) that the facts prove about a
   * subject definition whose declared type is `unknown`. They are not in
   * `typeByDefinition`: an exclusion needs a base to be excluded from. A
   * read that supplies its own base, the type that a binding unit reads
   * for an occurrence (`BoxedValueDefinition._typeWithFacts()`), adds them
   * to that base.
   */
  exclusionsByDefinition: Map<BoxedValueDefinition, Type[]>;
  /**
   * For each symbol name, the definitions that the assertions about this
   * name were recorded against. `factsAreAbout()` tests the definition of a
   * parameter, a binder variable or a block local against this set before a
   * read from an index keyed by name.
   */
  definitionsByName: Map<string, Set<BoxedValueDefinition>>;
};

/** A single ≥ edge `u ≥ to` (strict = `u > to`) in the assumed-inequality graph. */
type GeEdge = { to: string; strict: boolean };

const EMPTY_FACT_INDEX: FactIndex = Object.freeze({
  bySubject: new Map<string, SubjectFacts>(),
  membership: new Map<string, MembershipFacts>(),
  geEdges: new Map<string, GeEdge[]>(),
  inequalitySubjects: new Set<string>(),
  inequalities: [],
  typeByDefinition: new Map<BoxedValueDefinition, Type[]>(),
  exclusionsByDefinition: new Map<BoxedValueDefinition, Type[]>(),
  definitionsByName: new Map<string, Set<BoxedValueDefinition>>(),
});

/** The type available to a proof about this expression in the current context.
 * `symbolType` gives the type of each symbol that the expression reads. */
export function typeWithFacts(
  expr: Expression,
  symbolType: (symbol: Expression) => BoxedType = symbolTypeWithFacts
): BoxedType {
  if (!hasAssumptions(expr.engine)) return expr.type;
  return typeFromSymbolTypes(expr, symbolType);
}

/** The type of `expr` when each symbol that it reads has the type that
 * `symbolType` gives. The type of a function is never wider than `expr.type`.
 * `types` keeps the answers for the operands. A caller that reads many
 * expressions in one proof, with the same `symbolType`, can share it. */
export function typeFromSymbolTypes(
  expr: Expression,
  symbolType: (symbol: Expression) => BoxedType,
  types: Map<Expression, BoxedType> = new Map()
): BoxedType {
  if (isSymbol(expr)) return symbolType(expr);
  if (!isFunction(expr)) return expr.type;

  // A shared operand can occur on many paths through one expression. Keep
  // the answers for this proof only. A later query can see different facts.
  const read = (node: Expression): BoxedType => {
    const prior = types.get(node);
    if (prior) return prior;
    let result: BoxedType;
    if (isSymbol(node)) result = symbolType(node);
    else if (isFunction(node)) {
      const call = node as Expression & {
        _typeForProof?(read: (operand: Expression) => BoxedType): BoxedType;
      };
      result = call._typeForProof?.(read) ?? node.type;
    } else result = node.type;
    types.set(node, result);
    return result;
  };
  return read(expr);
}

/**
 * Whether the facts recorded under the name of the symbol `expr` apply to
 * this occurrence.
 *
 * An assertion is about a definition, but every index of `FactIndex` other
 * than the two keyed by definition is keyed by the name of its subject. A
 * parameter of a function literal, the variable of a binder (the index of a
 * sum) or the local of a block can have the name of a symbol with
 * assumptions, and it is another variable: after `assume(k > 0)`, the `k` of
 * `Sum(Abs(k), Limits(k, -3, 3))` takes negative values. A reader that holds
 * the occurrence calls this function before a read by name, and reads
 * nothing when the answer is `false`.
 *
 * An occurrence that reads by name a definition that its name does not
 * reach in the current context is another variable too: a symbol boxed in
 * a scope, read in a nested scope that declares its name again.
 *
 * `false` when no assertion under its name was recorded against the
 * definition that the occurrence reads: for a symbol found by its name in a
 * chain of scopes, the definition its name resolves to
 * (`_readDefinition()`); otherwise its own definition. The store holds only
 * the assertions about the definitions that the names resolve to in the
 * current context (`liveAssumptions()`).
 */
export function factsAreAbout(expr: Expression): boolean {
  if (!isSymbol(expr)) return true;
  if (isMathematicalLetter(expr)) return false;
  const ce = expr.engine;
  if (!hasAssumptions(ce)) return true;
  const defs = getFactIndex(ce).definitionsByName.get(expr.symbol);
  if (defs === undefined) return true;
  const symbol = expr as Expression & {
    _readDefinition?(): BoxedDefinition | undefined;
  };
  const binding = symbol._readDefinition?.();
  const def =
    binding === undefined
      ? expr.valueDefinition
      : 'value' in binding
        ? binding.value
        : undefined;
  return def === undefined || defs.has(def);
}

/**
 * `factsAreAbout()` for the symbol of a subject term: `expr` itself for a
 * bare symbol, its operand for a part extractor (`Real(x)`, `Abs(x)`).
 * `true` for an expression that is not a subject term.
 */
export function factsAreAboutSubject(expr: Expression): boolean {
  if (isSymbol(expr)) return factsAreAbout(expr);
  if (subjectOf(expr) === undefined || !isFunction(expr)) return true;
  return factsAreAbout(expr.op1);
}

/** `factsAreAbout()` for every symbol that occurs in `expr`. */
export function factsAreAboutSymbolsOf(expr: Expression): boolean {
  if (!hasAssumptions(expr.engine)) return true;
  const visited = new Set<Expression>();
  const visit = (node: Expression): boolean => {
    if (isSymbol(node)) return factsAreAbout(node);
    if (!isFunction(node) || visited.has(node)) return true;
    visited.add(node);
    return node.ops.every(visit);
  };
  return visit(expr);
}

function symbolTypeWithFacts(expr: Expression): BoxedType {
  const base = expr.type;
  const symbol = expr as Expression & {
    _readDefinition?(): BoxedDefinition | undefined;
  };
  const binding = symbol._readDefinition?.();
  const def =
    binding === undefined
      ? expr.valueDefinition
      : 'value' in binding
        ? binding.value
        : undefined;
  if (!def) return base;
  const declared = def.declaredType;
  if (base === declared) return def._typeWithFacts(declared, true);
  const refined = def._typeWithFacts(base, false);
  // A use-site requirement can conflict with a fact about its binding.
  // In that case the proof follows the binding itself.
  return refined.type === 'never'
    ? def._typeWithFacts(declared, true)
    : refined;
}

/** The type contributions the facts make to `def`, or an empty array. */
export function typeFor(index: FactIndex, def: BoxedValueDefinition): Type[] {
  return index.typeByDefinition.get(def) ?? [];
}

/** The exclusions the facts make to `def` when its declared type is
 * `unknown` (`FactIndex.exclusionsByDefinition`), or an empty array. */
export function exclusionsFor(
  index: FactIndex,
  def: BoxedValueDefinition
): Type[] {
  return index.exclusionsByDefinition.get(def) ?? [];
}

/**
 * The type the facts in force prove about `def` ON THEIR OWN — the reduced
 * intersection of their contributions, without the declared type — or
 * `undefined` when they prove nothing.
 *
 * This is what a CONSTRAINT check reads: an assumption is an assertion, not a
 * guess, so a value must satisfy it whether the declaration was a contract or
 * an inferred guess, and whether or not the definition already holds a value
 * (its type deliberately does not narrow, but the facts still bind it).
 */
export function provenTypeNode(
  ce: ComputeEngine,
  def: BoxedValueDefinition
): Type | undefined {
  if (!hasAssumptions(ce)) return undefined;
  const contributions = typeFor(getFactIndex(ce), def);
  if (contributions.length === 0) return undefined;
  return reduceType({ kind: 'intersection', types: contributions });
}

/**
 * The fact in force that a candidate `value` for `def` REFUTES, or `undefined`
 * when every fact about `def` survives it.
 *
 * What a fact contributes to a type is a summary, and a coarse one: an
 * equality contributes only the promoted TIER of its value (`x = 5`
 * contributes `integer`), so a type-only check accepts `assign(x, 7)` while
 * `x = 5` is in force. This puts the candidate value back into the fact
 * expression and asks whether the fact still holds. A fact that still mentions
 * an unknown after the substitution is left undecided: a value is refused only
 * on a fact that is definitely false with it.
 */
export function refutingFact(
  ce: ComputeEngine,
  def: BoxedValueDefinition,
  value: Expression
): Expression | undefined {
  // The assertions are selected by definition, so all of them are read
  // (`assertionStore()`).
  const assumptions = assertionStore(ce);
  if (assumptions.size === 0) return undefined;

  for (const [fact, records] of assumptions.entries()) {
    // The assertions under one key share the fact EXPRESSION, so the first one
    // asserted about `def` decides which symbol of it stands for this value.
    let subject: FactSubject | undefined;
    for (const record of records) {
      if (record.truth !== true) continue;
      subject = record.subjects.find((s) => s.def === def && s.part === 'self');
      if (subject !== undefined) break;
    }
    if (subject === undefined || subject.def.disposed) continue;

    // A restriction (`7 {a > 0}`) holds its value operand when the condition
    // is true and the absence marker when it is false. A fact is a claim
    // about the value the symbol HOLDS, so it is asked of that operand.
    // Substituting the whole restriction left the condition's own unknowns in
    // the result, which the undecided test below then skipped: `assume(x = 5)`
    // accepted `x := 7 {a > 0}` while it refused the identical ungated `7`.
    // Stacked restrictions canonicalize into one restriction, but a value that was
    // not canonicalized can still nest, so walk to the innermost operand.
    // (2026-09-22)
    let candidate = value;
    for (
      let r = restrictionParts(candidate);
      r;
      r = restrictionParts(candidate)
    )
      candidate = r.value;

    const substituted = fact.subs({ [subject.symbol]: candidate });
    if (substituted.unknowns.length !== 0) continue;
    // An equality is decided ARITHMETICALLY rather than by evaluation, so that
    // `x = 1` and a candidate `2/2` agree.
    if (isFunction(substituted, 'Equal') && substituted.ops.length === 2) {
      if (substituted.op1.isEqual(substituted.op2) === false) return fact;
      continue;
    }
    if (isSymbol(substituted.evaluate(), 'False')) return fact;
  }
  return undefined;
}

type FactIndexCacheEntry = {
  /** `ce._anyVersion` at build time. `assume()`/`forget()` bump it. */
  generation: number;
  /**
   * The map's own mutation counter at build time. Catches a `.set()` or
   * `.delete()` that changed the contents without advancing the engine's
   * generation — internal
   * storage of a normalized fact can replace one key's records.
   */
  version: number;
  /** The assertions in force that the indexes keyed by name were built
   * from (`liveAssumptions()`). */
  live: AssumptionStore;
  index: FactIndex;
};

/**
 * Keyed by the assumptions map itself rather than by the engine: a scope
 * push installs a fresh copy of the map (`engine-scope.ts`), so a single
 * per-engine slot would rebuild the index on every push — and a read-only
 * scoped probe pushes and pops per read. Keeping one entry per map lets the
 * enclosing scope's index survive a nested scope, and an entry dies with the
 * map it describes.
 */
const factIndexCache = new WeakMap<AssumptionStore, FactIndexCacheEntry>();

/** Collect the distinct subjects appearing as top-level terms of a
 * normalized inequality lhs (bare term, `Negate(term)`, or summands of an
 * `Add`). */
function subjectsInNormalizedLhs(lhs: Expression): Subject[] {
  const found = new Map<string, Subject>();
  const consider = (term: Expression) => {
    const inner =
      isFunction(term, 'Negate') && term.ops.length === 1 ? term.op1 : term;
    const s = subjectOf(inner);
    if (s !== undefined) found.set(subjectKey(s), s);
  };
  if (isFunction(lhs, 'Add')) for (const term of lhs.ops) consider(term);
  else if (isFunction(lhs, 'Subtract') && lhs.ops.length === 2) {
    // Not produced by canonical normalization, but the legacy scan matches
    // `Subtract` operands, so the `inequalitySubjects` gate must see them.
    // Harmless for the bounds path (`boundsFromNormalizedInequality`
    // recognizes no `Subtract` shape and yields no bound for these).
    consider(lhs.ops[0]);
    consider(lhs.ops[1]);
  } else consider(lhs);
  return [...found.values()];
}

/**
 * Recognize a normalized inequality lhs of the pure symbol-difference shape
 * `Add(sym, Negate(sym))` (i.e. `pos - neg`) with two bare symbols and no other
 * terms. Returns `{ pos, neg }` (the bare symbol name and the negated symbol
 * name), or `undefined`.
 */
function symbolDifference(
  lhs: Expression
): { pos: string; neg: string } | undefined {
  if (!isFunction(lhs, 'Add') || lhs.ops.length !== 2) return undefined;
  let pos: string | undefined;
  let neg: string | undefined;
  for (const t of lhs.ops) {
    if (isSymbol(t)) {
      if (pos !== undefined) return undefined; // two bare terms
      pos = t.symbol;
    } else if (
      isFunction(t, 'Negate') &&
      t.ops.length === 1 &&
      isSymbol(t.op1)
    ) {
      if (neg !== undefined) return undefined;
      neg = t.op1.symbol;
    } else return undefined;
  }
  if (pos === undefined || neg === undefined) return undefined;
  return { pos, neg };
}

/**
 * Recognize a normalized-inequality lhs of the form `±Part(x) + k` where
 * `Part ∈ {Real, Imaginary, Abs, Argument}` and `k` is an optional numeric
 * constant. Returns the (non-self) subject, or `undefined`.
 *
 * Deliberately stricter than `boundsFromNormalizedInequality`: an lhs with
 * a non-numeric extra term (e.g. `Re(s) + Im(s)`) is *not* a part-bound and
 * is stored opaque instead.
 */
export function partBoundSubject(lhs: Expression): Subject | undefined {
  const partOf = (term: Expression): Subject | undefined => {
    const inner =
      isFunction(term, 'Negate') && term.ops.length === 1 ? term.op1 : term;
    const s = subjectOf(inner);
    return s !== undefined && s.part !== 'self' ? s : undefined;
  };

  const direct = partOf(lhs);
  if (direct !== undefined) return direct;

  if (!isFunction(lhs, 'Add')) return undefined;
  let subject: Subject | undefined = undefined;
  for (const term of lhs.ops) {
    const s = partOf(term);
    if (s !== undefined) {
      if (subject !== undefined) return undefined; // more than one part term
      subject = s;
    } else if (!isNumber(term)) {
      return undefined; // non-numeric extra term
    }
  }
  return subject;
}

/** True if `expr` contains a part term anywhere: `Real`, `Imaginary`, `Abs`
 * or `Argument` of a symbol (`Abs(z)`) or of any other expression
 * (`Abs(z + 1)`). An inequality with a part term holds for a complex value of
 * its unknown (`|z + 1| < 1` at `z = -1 - i/2`), so it does not prove that
 * the unknown is real (CE-2662). */
export function containsPartTerm(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  if (PART_OPERATORS[expr.operator] !== undefined && expr.ops.length === 1)
    return true;
  return expr.ops.some(containsPartTerm);
}

//
// ─── Type contributions (design §2.3) ───────────────────────────────────────
//
// What a stored fact proves about the TYPE of the definition it is about.
// These producers used to be TYPE WRITES inside `assume()`; they now derive
// the same types at read time, so that retracting a fact retracts the type it
// proved and no stored contract can be built from one
// (`docs/plans/2026-08-29-assumptions-as-facts-type.md` §2.3).
//

function addContribution(
  out: Map<BoxedValueDefinition, Type[]>,
  def: BoxedValueDefinition,
  type: Type
): void {
  const existing = out.get(def);
  if (existing === undefined) out.set(def, [type]);
  else existing.push(type);
}

/**
 * The subject a whole-value fact is ABOUT: its one `'self'` subject that is
 * an unknown quantity.
 *
 * A fact relating two unknowns (`x > y`) has two and proves nothing about
 * either one's type. The other symbols a fact may mention are quantities it
 * is not about — a constant (`x + 1 < π`), or a symbol holding a value
 * (`w := 5; assume(x + w < 0)`) — so a subject WITHOUT a value wins over one
 * with a value. A fact about a valued symbol alone (`assign u 5; assume u >
 * 3`) still names it: the type merge skips a valued definition, but a
 * CONSTRAINT check on the next assignment reads those contributions.
 */
function soleSelfSubject(record: FactRecord): FactSubject | undefined {
  const variables = record.subjects.filter(
    (s) => s.part === 'self' && s.def.isConstant !== true
  );
  const valueless = variables.filter((s) => s.def.value === undefined);
  if (valueless.length === 1) return valueless[0];
  if (valueless.length === 0 && variables.length === 1) return variables[0];
  return undefined;
}

/** The subject of `record` named `symbol` with the given part, if any. */
function subjectNamed(
  record: FactRecord,
  symbol: string,
  part: SubjectPart
): FactSubject | undefined {
  return record.subjects.find((s) => s.symbol === symbol && s.part === part);
}

/**
 * The range a normalized inequality proves for its bare-symbol subject:
 * `x > k` proves the OPEN range `real<k<..>`, `x ≥ k` the closed `real<k..>`,
 * and the two upper-bound twins (open-bound ranged types,
 * `docs/plans/2026-08-28-open-bounds-in-ranged-types.md` §3.4) — the type is
 * the single channel for a symbol's own strict magnitude bound.
 *
 * `undefined` when the inequality is not a simple comparison against a
 * finite real literal; the caller then falls back to bare `real`, which is
 * all an inequality proves about a symbol on its own.
 */
function rangeFromNormalizedInequality(
  assumption: Expression,
  symbol: string
): Type | undefined {
  if (!isFunction(assumption)) return undefined;
  const op = assumption.operator;
  if (op !== 'Less' && op !== 'LessEqual') return undefined;
  const ops = assumption.ops;
  if (ops.length !== 2 || !ops[1].isSame(0)) return undefined;

  const lhs = ops[0];
  const strict = op === 'Less';
  const ce = assumption.engine;
  const subject: Subject = { symbol, part: 'self' };

  // `−x < 0` ⇔ `x > 0`, and `x < 0` is its upper-bound twin: the bound is
  // the literal zero, which is machine-exact.
  if (isFunction(lhs, 'Negate') && matchesSubject(lhs.op1, subject))
    return boundRange(true, ce.Zero, strict);
  if (matchesSubject(lhs, subject)) return boundRange(false, ce.Zero, strict);

  // `k − x (<|≤) 0` ⇔ `x (>|≥) k`, and `x + k (<|≤) 0` ⇔ `x (<|≤) −k`.
  if (!isFunction(lhs, 'Add') || lhs.ops.length !== 2) return undefined;
  let isLower: boolean | undefined;
  let constant: Expression | undefined;
  for (const term of lhs.ops) {
    if (isFunction(term, 'Negate') && matchesSubject(term.op1, subject)) {
      if (isLower !== undefined) return undefined;
      isLower = true;
    } else if (matchesSubject(term, subject)) {
      if (isLower !== undefined) return undefined;
      isLower = false;
    } else if (constant === undefined && isNumber(term)) {
      constant = term;
    } else return undefined;
  }
  if (isLower === undefined || constant === undefined) return undefined;
  return boundRange(isLower, isLower ? constant : constant.neg(), strict);
}

/**
 * The ranged type for one bound.
 *
 * `bound` may be an EXACT value the machine cannot represent (`1/3`, `1 −
 * 10⁻³⁰`). Its machine projection is then a ROUNDING, so the range takes the
 * projection moved OUTWARD by one ulp — a lower bound down, an upper bound up
 * — so that the range still admits every value the assumption admits, and the
 * open flag is demoted to closed: the strict fact was about the original
 * endpoint, and the moved bound is no longer that endpoint.
 *
 * The end of a range is the decimal of the shortest digits of `k`, so a bound
 * that is a double is moved too when its value at the working precision is not
 * that decimal: `x < h` admits the values between the two.
 */
function boundRange(
  isLower: boolean,
  bound: Expression,
  strict: boolean
): Type | undefined {
  if (bound.im !== 0) return undefined;
  const re = finiteNumericValue(bound);
  if (re === undefined) return undefined;
  const exact = orderOfAssumedBound(bound, bound.engine.number(re)) === 0;
  const k = exact ? re : isLower ? nextDown(re) : nextUp(re);
  const open = strict && exact;
  return isLower
    ? makeNumericRangeType('real', k, Infinity, open, false)
    : makeNumericRangeType('real', -Infinity, k, false, open);
}

/** The type a membership fact `x ∈ S` proves, or `undefined` for a set the
 * type system cannot express (an inert set, a user-defined finite literal
 * set). The bounds a `Range`/`Interval` also carries reach the type through
 * the separate bound facts `assume()` records alongside the membership.
 *
 * Exported so that `assume()` judges a membership against the SAME tier the
 * index will later contribute: the two must not disagree about what `x ∈ S`
 * proves, or a membership is refused for a tier no reader ever sees. */
export function membershipType(setExpr: Expression): Type | undefined {
  const primitive = domainToType(setExpr);
  if (primitive !== 'unknown') return primitive;
  if (isSymbol(setExpr)) return SIGNED_NUMBER_SETS[setExpr.symbol]?.type;
  if (isFunction(setExpr, 'Range') && setExpr.ops.length >= 2)
    return rangeMembershipType(setExpr);
  if (isFunction(setExpr, 'Interval') && setExpr.ops.length === 2)
    return 'real';
  if (isFunction(setExpr, 'Union') && setExpr.ops.length > 0) {
    if (
      setExpr.ops.every(
        (s) => isFunction(s, 'Range') && rangeMembershipType(s) === 'integer'
      )
    )
      return 'integer';
    if (
      setExpr.ops.every(
        (s) => isFunction(s, 'Interval') || isFunction(s, 'Range')
      )
    )
      return 'real';
  }
  // Removing elements from a set never adds any: `x ∈ S ∖ T` implies `x ∈ S`,
  // so the base proves the tier and the exclusion only sharpens it (which the
  // separate disequality facts `assume()` records alongside carry). Without
  // this arm `x ∈ (Range(1, 3) ∪ Range(5, 7)) ∖ {2}` proved nothing, because
  // evaluating that difference materializes it into a finite set literal.
  if (isFunction(setExpr, 'SetMinus') && setExpr.ops.length === 2)
    return membershipType(setExpr.op1);
  return undefined;
}

/** The type that `x ∈ Range(start, end[, step])` proves. An element is
 * `start + k·step`, so it is an integer only when the start and the step are
 * integers: `Range(0.5, 2.5)` holds `0.5`, `1.5` and `2.5`. When the start is
 * infinite, the end is the anchor of the grid (`Range(-oo, -1)`), as in the
 * query side (`membershipKleene` in `library/sets.ts`). A start or a step
 * that is not known to be an integer proves only `real`. `Range(n)` is
 * `Range(1, n)`. */
function rangeMembershipType(range: Expression): Type {
  if (!isFunction(range, 'Range')) return 'real';
  if (range.ops.length < 2) return 'integer';
  const [start, end, step] = range.ops;
  const anchor = start.isFinite === false ? end : start;
  const anchorIsInteger =
    anchor.isFinite === false || anchor.isInteger === true;
  const stepIsInteger = step === undefined || step.isInteger === true;
  return anchorIsInteger && stepIsInteger ? 'integer' : 'real';
}

/**
 * The tier an equality `x = v` proves for `x`: the promotion drops the detail
 * a single value carries — a range, or a literal type — and keeps only the
 * tier a symbol can be re-assigned within.
 *
 * This table must stay identical to its two siblings,
 * `widenAssignedType`/`inferTypeFromValue` in `boxed-value-definition.ts` and
 * `promotedValueType` in `engine-declarations.ts`: a symbol must get the same
 * type whether an assumption, a fresh declaration or an assignment supplied
 * its value.
 */
function promotedTierOfValue(value: Expression): Type {
  const t = value.type;
  if (t.matches('integer')) return 'integer';
  if (t.matches('rational')) return 'real';
  if (t.matches('real')) return 'real';
  if (t.matches('complex')) return 'number';
  // An infinite value and NaN are disjoint from `real` and from `complex`, so
  // they reach none of the rungs above. Each promotes to its own tier.
  if (t.matches('infinity')) return 'infinity';
  if (t.matches('nan')) return 'nan';
  return t.type;
}

/** The plain machine number a disequality excludes, or `undefined`. An exact
 * value the machine cannot represent (`x ≠ √2`) excludes nothing a type can
 * say: `numericValue` is a plain JS number for exactly the machine
 * literals. */
function machineNumberValue(expr: Expression): number | undefined {
  if (!isNumber(expr)) return undefined;
  const v = expr.numericValue;
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** Collect the type contributions of one assertion into `out`. */
function collectTypeContributions(
  assumption: Expression,
  record: FactRecord,
  out: Map<BoxedValueDefinition, Type[]>,
  exclusions: Map<BoxedValueDefinition, Type[]>
): void {
  if (record.truth !== true) return;
  // An assertion about a definition whose scope is gone is about a value that
  // no longer exists, so it proves nothing about any live type.
  for (const s of record.subjects) if (s.def.disposed) return;

  if (!isFunction(assumption)) return;
  const op = assumption.operator;
  const ops = assumption.ops;

  if (op === 'Less' || op === 'LessEqual') {
    if (ops.length !== 2 || !ops[1].isSame(0)) return;
    const lhs = ops[0];
    const part = partBoundSubject(lhs);
    if (part !== undefined) {
      const target = subjectNamed(record, part.symbol, part.part);
      if (target === undefined) return;
      // A predicate over `Re(x)`/`Im(x)`/`Abs(x)`/`Arg(x)` implies at most
      // that `x` is a number — never that it is real. A FINITE upper bound on
      // `|x|` implies more: the value is finite, so `complex`, the widest
      // finite numeric type. `complex` is the honest claim and it is
      // deliberately not narrowed: a bound on the modulus says nothing about
      // the imaginary part, so the real-only rewrites correctly decline (the
      // rewrite `√(q²) → |q|` is false at `q = i`).
      const bounds = boundsFromNormalizedInequality(assumption, part);
      const finiteModulus =
        part.part === 'abs' &&
        bounds !== undefined &&
        finiteNumericValue(bounds.upper) !== undefined;
      addContribution(out, target.def, finiteModulus ? 'complex' : 'number');
      return;
    }
    // A part term the part-bound shape does not recognize (`Re(s) + Im(s) <
    // 0`) proves nothing about the whole value either.
    if (containsPartTerm(lhs)) return;
    const target = soleSelfSubject(record);
    if (target === undefined) return;
    addContribution(
      out,
      target.def,
      rangeFromNormalizedInequality(assumption, target.symbol) ?? 'real'
    );
    return;
  }

  if (op === 'Element') {
    if (ops.length !== 2 || !isSymbol(ops[0])) return;
    const target = subjectNamed(record, ops[0].symbol, 'self');
    if (target === undefined) return;
    const type = membershipType(ops[1]);
    if (type !== undefined) addContribution(out, target.def, type);
    return;
  }

  if (op === 'NotEqual') {
    if (ops.length !== 2) return;
    for (const [side, other] of [
      [ops[0], ops[1]],
      [ops[1], ops[0]],
    ]) {
      if (!isSymbol(side)) continue;
      const target = subjectNamed(record, side.symbol, 'self');
      if (target === undefined) continue;
      const k = machineNumberValue(other);
      if (k === undefined) continue;
      // An exclusion needs a base to be excluded FROM. Against a declared
      // type it sharpens it (`real & !2`), but `unknown & !3` reduces to a
      // bare `!3` — a type with no tier — which a consumer that reads a
      // symbol's type as a numeric DOMAIN cannot use: the solver's root
      // filter answered "no roots at all" for `assume(x ≠ 3); Solve(x² = 9)`.
      // The disequality stays a fact either way, and the fact index serves it
      // to every query that asks. A read that supplies its own base gets
      // the exclusion (`FactIndex.exclusionsByDefinition`).
      addContribution(
        target.def.declaredType.isUnknown ? exclusions : out,
        target.def,
        { kind: 'negation', type: { kind: 'value', value: k } }
      );
    }
    return;
  }

  if (op === 'Equal') {
    if (ops.length !== 2) return;
    for (const [side, other] of [
      [ops[0], ops[1]],
      [ops[1], ops[0]],
    ]) {
      if (!isSymbol(side) || other.has(side.symbol) || !other.isValid) continue;
      const target = subjectNamed(record, side.symbol, 'self');
      if (target === undefined) continue;
      addContribution(out, target.def, promotedTierOfValue(other));
      return;
    }
  }
}

function buildFactIndex(
  all: Iterable<[Expression, ReadonlyArray<FactRecord>]>,
  live: Iterable<[Expression, ReadonlyArray<FactRecord>]>
): FactIndex {
  const bySubject = new Map<string, SubjectFacts>();
  const membership = new Map<string, MembershipFacts>();
  const geEdges = new Map<string, GeEdge[]>();
  const inequalitySubjects = new Set<string>();
  const inequalities: (Expression & FunctionInterface)[] = [];
  const typeByDefinition = new Map<BoxedValueDefinition, Type[]>();
  const exclusionsByDefinition = new Map<BoxedValueDefinition, Type[]>();
  const definitionsByName = new Map<string, Set<BoxedValueDefinition>>();

  const addGeEdge = (from: string, to: string, strict: boolean): void => {
    let arr = geEdges.get(from);
    if (!arr) {
      arr = [];
      geEdges.set(from, arr);
    }
    arr.push({ to, strict });
  };

  const subjectFacts = (subject: Subject): SubjectFacts => {
    const key = subjectKey(subject);
    let facts = bySubject.get(key);
    if (!facts) {
      facts = { bounds: {}, notEqual: [] };
      bySubject.set(key, facts);
    }
    return facts;
  };

  const membershipFacts = (symbol: string): MembershipFacts => {
    let facts = membership.get(symbol);
    if (!facts) {
      facts = { in: [], notIn: [] };
      membership.set(symbol, facts);
    }
    return facts;
  };

  // Type contributions are collected PER ASSERTION, because each assertion
  // names the definition it is about (the identity rule of §2.2). So they
  // are collected from all the assertions: a symbol boxed in an enclosing
  // scope keeps the facts about its definition in a scope that declares its
  // name again.
  for (const [assumption, records] of all) {
    if (!isFunction(assumption)) continue;
    for (const record of records)
      collectTypeContributions(
        assumption,
        record,
        typeByDefinition,
        exclusionsByDefinition
      );
  }

  // Every other index below is keyed by subject NAME and reads the key's
  // assertions as a whole, so it reads only the assertions about the
  // definitions that the names resolve to (`liveAssumptions()`).
  for (const [assumption, records] of live) {
    const op = assumption.operator;
    if (!op || !isFunction(assumption)) continue;

    for (const record of records) {
      for (const subject of record.subjects) {
        const defs = definitionsByName.get(subject.symbol);
        if (defs === undefined)
          definitionsByName.set(subject.symbol, new Set([subject.def]));
        else defs.add(subject.def);
      }
    }

    // Collect the legacy-scan gate set BEFORE the truth-value filter: the
    // legacy scan iterates every stored entry regardless of its value, so
    // the gate must over-approximate its reach to stay fail-closed.
    if (op === 'Less' || op === 'LessEqual') {
      const ops = assumption.ops;
      if (ops.length === 2 && ops[1].isSame(0))
        for (const subject of subjectsInNormalizedLhs(ops[0]))
          inequalitySubjects.add(subjectKey(subject));
    }

    if (!isFactTrue(records)) continue;

    //
    // Normalized inequalities: Less/LessEqual(lhs, 0)
    //
    if (op === 'Less' || op === 'LessEqual') {
      const ops = assumption.ops;
      if (ops.length !== 2 || !ops[1].isSame(0)) continue;
      inequalities.push(assumption);
      for (const subject of subjectsInNormalizedLhs(ops[0])) {
        const partial = boundsFromNormalizedInequality(assumption, subject);
        if (partial !== undefined)
          mergeTightestBounds(subjectFacts(subject).bounds, partial);
      }
      // Symbol-vs-symbol edge: `pos - neg (≤|<) 0` ⇔ `neg ≥ pos` (or `neg > pos`).
      const diff = symbolDifference(ops[0]);
      if (diff !== undefined) addGeEdge(diff.neg, diff.pos, op === 'Less');
      continue;
    }

    //
    // Disequalities: NotEqual(subject, v) (either side may be the subject)
    //
    if (op === 'NotEqual') {
      const ops = assumption.ops;
      if (ops.length !== 2) continue;
      const [a, b] = ops;
      const sa = subjectOf(a);
      if (sa !== undefined) subjectFacts(sa).notEqual.push(b);
      const sb = subjectOf(b);
      if (sb !== undefined && !b.isSame(a)) subjectFacts(sb).notEqual.push(a);
      continue;
    }

    //
    // Membership: Element/NotElement(symbol, setExpr)
    //
    if (op === 'Element' || op === 'NotElement') {
      const ops = assumption.ops;
      if (ops.length !== 2) continue;
      const [x, setExpr] = ops;
      if (!isSymbol(x)) continue;
      const facts = membershipFacts(x.symbol);
      if (op === 'Element') facts.in.push(setExpr);
      else facts.notIn.push(setExpr);
      continue;
    }
  }

  return {
    bySubject,
    membership,
    geEdges,
    inequalitySubjects,
    inequalities,
    typeByDefinition,
    exclusionsByDefinition,
    definitionsByName,
  };
}

/**
 * Lazily-built, cached index over the current context's assumptions.
 *
 * - Returns a shared empty index (cheaply, with no cache machinery) when
 *   there are no assumptions — hot paths with zero assumptions pay only an
 *   emptiness check.
 * - Otherwise, the index is cached against the assumptions map itself and
 *   invalidated when `ce._anyVersion` changes (bumped by `assume()`,
 *   `forget()`, declarations…) or when the map's own `version` changes
 *   (any `.set()`/`.delete()`/`.clear()`, including one that leaves the
 *   entry count unchanged).
 *
 * The returned index must be treated as read-only.
 */
export function getFactIndex(ce: ComputeEngine): FactIndex {
  // The accessor hands back an empty store while facts are suppressed, so
  // that case exits here and needs no place in the cache key.
  const assumptions = assertionStore(ce);
  if (assumptions.size === 0) return EMPTY_FACT_INDEX;
  // A new store whenever the assertions in force change, so its identity
  // is a part of the cache key.
  const live = liveAssumptions(ce, assumptions);

  const cached = factIndexCache.get(assumptions);
  if (
    cached &&
    cached.generation === ce._anyVersion &&
    cached.version === assumptions.version &&
    cached.live === live
  )
    return cached.index;

  // The builder derives TYPE contributions, and a type read goes back through
  // the effective type, which asks for this very index. Building with the
  // facts suppressed breaks that cycle and is also what makes a contribution
  // a function of declarations and literals alone. The map was captured
  // ABOVE, before the suppression: a builder reading through
  // `contextAssumptions()` would index the empty store.
  //
  // The RECORDING shield comes down for the build, because the index is
  // cached on `(map.version, ce._anyVersion)` and neither moves when the
  // shield goes up or down: an index built while `assume()` was recording
  // would otherwise be served to every later read of that generation.
  // `soleSelfSubject` reads `s.def.value` to decide which subject a fact is
  // about, and the shield hides exactly that, so a shielded build and a live
  // build do not agree. For the same reason the index is built outside the
  // static view, where a variable has no value: the index is not keyed on
  // the view, and a build in a type computation was served to every read.
  //
  // A memo filled by a producer read inside this window — `BoxedFunction`'s
  // `_type`/`_sgn`/`_structural` through `cachedValue`, the `_typeGeneration`
  // fast path, `BoxedDictionary._type` — keys on `ce._cacheGeneration()`,
  // which carries the suppression state in its low bit. So the fact-free
  // answer this build produces is stored apart from the live one and is never
  // served to a read made outside the window. The complete list of the memos
  // that observe the state, and of the ones that provably cannot reach a
  // fact, is `docs/plans/2026-08-30-assumptions-memo-inventory.md`.
  const shielded = _shieldedDefinitions;
  _shieldedDefinitions = undefined;
  let index: FactIndex;
  try {
    index = withoutStaticTypingView(() =>
      ce._withoutFacts(() => buildFactIndex(assumptions, live))
    );
  } finally {
    _shieldedDefinitions = shielded;
  }
  factIndexCache.set(assumptions, {
    generation: ce._anyVersion,
    version: assumptions.version,
    live,
    index,
  });
  return index;
}

//
// ─── Query helpers (docs/fungrim/FUNGRIM-PLAN-3-ASSUMPTIONS.md §5.1) ─────────────────────
//

/**
 * Fast emptiness check for the assumptions store. The P3 query hooks
 * (relational operators, sgn fallbacks, membership lookups, symbol
 * predicates) are gated on this so that zero-assumption engines pay only
 * one size read before any subject or index work.
 */
export function hasAssumptions(ce: ComputeEngine): boolean {
  // The whole store: a gate, and a symbol boxed in an enclosing scope reads
  // the type facts of an assertion that is not in force by name.
  return assertionStore(ce).size !== 0;
}

/**
 * Decide a comparison of a subject against the numeric constant `k` from
 * the subject's assumed interval bounds (design §5.1a).
 *
 * Strict three-valued discipline (design §5.2): returns `true` only when
 * the bounds entail the comparison, `false` only when they refute it, and
 * `undefined` otherwise.
 */
export function decideComparisonFromBounds(
  bounds: IntervalBounds,
  k: Expression | number,
  query: 'less' | 'lessEqual' | 'greater' | 'greaterEqual'
): boolean | undefined {
  // The order of each bound against `k`, decided exactly: a bound and a
  // query constant that differ by less than a double's spacing (`1 − 10⁻³⁰`
  // against `1`) are DIFFERENT values, and reading them as equal doubles
  // proved comparisons the assumption does not entail.
  bounds = boundsBeside(bounds, k);
  const lower =
    bounds.lower === undefined
      ? undefined
      : orderOfAssumedBound(bounds.lower, k);
  const upper =
    bounds.upper === undefined
      ? undefined
      : orderOfAssumedBound(bounds.upper, k);
  const lowerStrict = bounds.lowerStrict === true;
  const upperStrict = bounds.upperStrict === true;

  switch (query) {
    case 'less': // subject < k
      // Entailed by subject < upper ≤ k (or ≤ upper < k)
      if (upper !== undefined && (upper < 0 || (upper === 0 && upperStrict)))
        return true;
      // Refuted by subject ≥ lower ≥ k (strictness immaterial)
      if (lower !== undefined && lower >= 0) return false;
      return undefined;
    case 'lessEqual': // subject ≤ k
      if (upper !== undefined && upper <= 0) return true;
      if (lower !== undefined && (lower > 0 || (lower === 0 && lowerStrict)))
        return false;
      return undefined;
    case 'greater': // subject > k
      if (lower !== undefined && (lower > 0 || (lower === 0 && lowerStrict)))
        return true;
      if (upper !== undefined && upper <= 0) return false;
      return undefined;
    case 'greaterEqual': // subject ≥ k
      if (lower !== undefined && lower >= 0) return true;
      if (upper !== undefined && (upper < 0 || (upper === 0 && upperStrict)))
        return false;
      return undefined;
  }
}

/**
 * Order two subjects purely from their interval bounds (design
 * §5.1a, generalized to two bounded subjects).
 *
 * Returns a definite relation only when the bounds separate the two values;
 * `undefined` otherwise. Strict three-valued / fail-closed discipline:
 * - `'>'`/`'<'` when the separation is strict,
 * - `'>='`/`'<='` when the values touch at a shared, non-strict endpoint,
 * - `undefined` when the bounds overlap or don't separate.
 *
 * Two bounds that `orderOfAssumedBound()` does not order because they
 * `differByRounding()` separate the values only when the float is strict:
 * `a > 0.1` and `b ≤ 1/10` prove `a > b`, because the rounded value of `a` is
 * greater. `a ≥ 0.1` and `b ≤ 1/10` prove nothing.
 *
 * Two floats that are equal only once rounded touch: `orderOfLowerAndUpper()`.
 */
export function compareBounds(
  a: IntervalBounds,
  b: IntervalBounds
): '<' | '>' | '<=' | '>=' | undefined {
  // a > b (or a ≥ b): a's lower bound sits at/above b's upper bound.
  if (a.lower !== undefined && b.upper !== undefined) {
    const order = orderOfLowerAndUpper(a.lower, b.upper);
    if (order === 1) return '>';
    if (order === 0)
      return a.lowerStrict === true || b.upperStrict === true ? '>' : '>=';
    if (order === undefined && differByRounding(a.lower, b.upper)) {
      const floatIsStrict = isExactRealLiteral(a.lower)
        ? b.upperStrict
        : a.lowerStrict;
      if (floatIsStrict === true) return '>';
    }
  }

  // a < b (or a ≤ b): a's upper bound sits at/below b's lower bound.
  if (a.upper !== undefined && b.lower !== undefined) {
    const order = orderOfLowerAndUpper(b.lower, a.upper);
    if (order === 1) return '<';
    if (order === 0)
      return a.upperStrict === true || b.lowerStrict === true ? '<' : '<=';
    if (order === undefined && differByRounding(a.upper, b.lower)) {
      const floatIsStrict = isExactRealLiteral(a.upper)
        ? b.lowerStrict
        : a.upperStrict;
      if (floatIsStrict === true) return '<';
    }
  }

  return undefined;
}

/**
 * Derive a `Sign` from assumed interval bounds (design §5.1b — the
 * `Real`/`Imaginary`/`Abs`/`Argument` sgn fallbacks).
 *
 * Returns a sign only when the bounds entail it; `undefined` otherwise.
 */
export function signFromBounds(bounds: IntervalBounds): Sign | undefined {
  const lower =
    bounds.lower === undefined
      ? undefined
      : exactCompareNumbers(bounds.lower, 0);
  const upper =
    bounds.upper === undefined
      ? undefined
      : exactCompareNumbers(bounds.upper, 0);
  // `x ≥ 0` and `x ≤ 0` together give `x = 0`.
  if (
    lower === 0 &&
    upper === 0 &&
    bounds.lowerStrict !== true &&
    bounds.upperStrict !== true
  )
    return 'zero';
  if (lower !== undefined) {
    if (lower > 0 || (lower === 0 && bounds.lowerStrict === true))
      return 'positive';
    if (lower === 0) return 'non-negative';
  }
  if (upper !== undefined) {
    if (upper < 0 || (upper === 0 && bounds.upperStrict === true))
      return 'negative';
    if (upper === 0) return 'non-positive';
  }
  return undefined;
}

//
// ─── Transitive-closure reasoning over assumed ≥/≤ chains ────────────────────
//

/**
 * Reachability from `start` over the directed ≥ edges. Returns a map from each
 * reachable node to a boolean: `true` if some path `start → … → node` uses at
 * least one strict edge (so `start > node`), `false` otherwise (`start ≥ node`).
 * `start` itself maps to `false`.
 *
 * A monotone fixpoint (a node's flag only flips `false → true`, and nodes are
 * only added), bounded by the number of edges so a cyclic graph cannot loop.
 */
function reachGE(
  geEdges: Map<string, GeEdge[]>,
  start: string
): Map<string, boolean> {
  const reached = new Map<string, boolean>([[start, false]]);
  let edgeCount = 0;
  for (const arr of geEdges.values()) edgeCount += arr.length;

  let changed = true;
  let guard = 0;
  const maxIterations = (edgeCount + 1) * (edgeCount + 1) + 1;
  while (changed && guard++ < maxIterations) {
    changed = false;
    for (const [u, strictU] of [...reached]) {
      const edges = geEdges.get(u);
      if (!edges) continue;
      for (const e of edges) {
        const newStrict = strictU || e.strict;
        const prev = reached.get(e.to);
        if (prev === undefined) {
          reached.set(e.to, newStrict);
          changed = true;
        } else if (!prev && newStrict) {
          reached.set(e.to, true);
          changed = true;
        }
      }
    }
  }
  return reached;
}

/**
 * Decide the order relation between two bare symbols purely from the assumed
 * ≥/≤ chains (transitive closure + antisymmetry).
 *
 * Returns:
 * - `'='` when `a ≥ … ≥ b` and `b ≥ … ≥ a` (an antisymmetric cycle),
 * - `'>'` / `'>='` when only `a` reaches `b` (strict if the chain has a strict link),
 * - `'<'` / `'<='` when only `b` reaches `a`,
 * - `undefined` when the chains do not relate them.
 */
export function relationFromChains(
  ce: ComputeEngine,
  a: string,
  b: string
): '>' | '>=' | '=' | '<' | '<=' | undefined {
  if (a === b) return '=';
  const geEdges = getFactIndex(ce).geEdges;
  if (geEdges.size === 0) return undefined;

  const fromA = reachGE(geEdges, a);
  const fromB = reachGE(geEdges, b);
  const aGeB = fromA.has(b); // a ≥ … ≥ b
  const bGeA = fromB.has(a); // b ≥ … ≥ a

  // Antisymmetry: a ≥ b and b ≥ a ⇒ a = b (takes precedence over any strict
  // flag; a strict link inside such a cycle is an inconsistent assumption set).
  if (aGeB && bGeA) return '=';
  if (aGeB) return fromA.get(b) === true ? '>' : '>=';
  if (bGeA) return fromB.get(a) === true ? '<' : '<=';
  return undefined;
}

/** The linear form of each stored inequality that a query has read, or
 * `undefined` for an inequality that holds a float. */
const inequalityForms = new WeakMap<Expression, LinearForm | undefined>();

/**
 * The sign of `lhs - rhs` that one assumed inequality proves, whatever the
 * side on which each term is written: with `p > 1` assumed, `1 - p` and `0`,
 * `-p` and `-1`, or `2` and `2p` give `'negative'`. See
 * `signFromLinearFacts()`.
 *
 * `undefined` when an operand can be complex or is not a number (a list, a
 * tuple): it has no order, also when the difference is a real number, as in
 * `L + y < L - 1`, or in `a < 3 - b` for `a = 1 + i` and `b = 1 - i`. A
 * symbol that is not declared is read as a real number in this test.
 *
 * `undefined` too when an operand holds a float, and an inequality that holds
 * a float is not used (`linearForm()`).
 */
export function signFromInequalities(
  lhs: Expression,
  rhs: Expression
): Sign | undefined {
  const { inequalities, definitionsByName } = getFactIndex(lhs.engine);
  if (inequalities.length === 0) return undefined;
  const hasFacts = (name: string) => definitionsByName.has(name);
  if (!lhs.symbols.some(hasFacts) && !rhs.symbols.some(hasFacts))
    return undefined;
  if (!mayBeReal(lhs) || !mayBeReal(rhs)) return undefined;
  // The terms are found by the names of their symbols, so the facts are read
  // only when they are about the definitions that these symbols read.
  if (!factsAreAboutSymbolsOf(lhs) || !factsAreAboutSymbolsOf(rhs))
    return undefined;

  const form = linearForm(lhs, rhs);
  if (form === undefined || form.terms.length === 0) return undefined;
  // A term that cancels, in whole or in part, can be infinite or complex,
  // unless its type or a fact about it says that it is not: `w + y < w` is
  // false for an infinite `w`.
  const maybeNotReal = (x: Expression): boolean => {
    const t = typeWithFacts(x);
    return !t.isUnknown && !t.matches('real');
  };
  if (form.cancelled.some(maybeNotReal)) return undefined;
  // The other terms are in the assumption, which makes their sum real, but not
  // each term: `a + b < 3` is true for `a = 1 + i` and `b = 1 - i`. So when
  // two or more terms can be complex, they must all be on one side. The same
  // holds for terms that can be infinite: `a <= b` is true for `a = b = +∞`,
  // and `a < b + 1` is then false.
  const notFiniteReal = form.terms.filter(({ term }) => {
    const t = typeWithFacts(term, realUnlessDeclared);
    return !t.isUnknown && !t.matches('real');
  });
  if (notFiniteReal.length > 1) {
    const hasSuchTerm = (side: Expression): boolean =>
      linearForm(side)!.terms.some((t) =>
        notFiniteReal.some(({ term }) => term.isSame(t.term))
      );
    if (hasSuchTerm(lhs) && hasSuchTerm(rhs)) return undefined;
  }
  return signFromLinearFacts(
    form,
    inequalities.flatMap((fact) => {
      if (!inequalityForms.has(fact))
        inequalityForms.set(fact, linearForm(fact.op1));
      const f = inequalityForms.get(fact);
      if (f === undefined) return [];
      return [{ form: f, strict: fact.operator === 'Less' }];
    })
  );
}

/** The type of a symbol, with `real` for a symbol that is not declared and
 * whose type admits the real numbers: `2t` infers `number` for `t`. */
function realUnlessDeclared(symbol: Expression): BoxedType {
  const t = symbolTypeWithFacts(symbol);
  const real = symbol.engine.type('real');
  return hasInferredType(symbol) && (t.isUnknown || real.matches(t)) ? real : t;
}

/** True when the type of `x` is a numeric type that is not complex only, or
 * is not known. */
function mayBeReal(x: Expression): boolean {
  const t = x.type;
  return t.isUnknown || (t.matches('number') && !isNonRealComplex(x));
}

/** True when the type of `x` is complex and excludes every real value
 *  (for example `π + i`, or a symbol declared `complex`). An unknown type,
 *  a real type and the `number` type (which includes the reals) give
 *  `false`. */
export function isNonRealComplex(x: Expression): boolean {
  const t = x.type;
  return t.matches('complex') && !t.matches('real | signed_infinity');
}

/** Map an order relation to the sign of `lhs - rhs`. */
function relationToSign(
  rel: '>' | '>=' | '=' | '<' | '<=' | undefined
): Sign | undefined {
  switch (rel) {
    case '>':
      return 'positive';
    case '>=':
      return 'non-negative';
    case '<':
      return 'negative';
    case '<=':
      return 'non-positive';
    case '=':
      return 'zero';
    default:
      return undefined;
  }
}

/** Multiply two (strict) signs; only strict/zero inputs yield a definite sign. */
function multiplySigns(
  a: Sign | undefined,
  b: Sign | undefined
): Sign | undefined {
  const v = (s: Sign | undefined): number | undefined =>
    s === 'positive' ? 1 : s === 'negative' ? -1 : s === 'zero' ? 0 : undefined;
  const va = v(a);
  const vb = v(b);
  if (va === 0 || vb === 0) return 'zero';
  if (va === undefined || vb === undefined) return undefined;
  return va * vb > 0 ? 'positive' : 'negative';
}

/** Parse a term shaped `coef · sym²` (coef a numeric literal, exponent 2). */
function scaledSquare(
  term: Expression
): { coef: number; base: string } | undefined {
  let coef = 1;
  // Unwrap a leading Negate (e.g. `-y²` canonicalizes to `Negate(Power(y,2))`
  // when the coefficient magnitude is 1).
  if (isFunction(term, 'Negate') && term.ops.length === 1) {
    coef = -1;
    term = term.op1;
  }
  let powerTerm: Expression | undefined;
  if (isFunction(term, 'Power')) {
    powerTerm = term;
  } else if (isFunction(term, 'Multiply')) {
    for (const f of term.ops) {
      if (isFunction(f, 'Power')) {
        if (powerTerm !== undefined) return undefined;
        powerTerm = f;
      } else {
        const val = finiteNumericValue(f);
        if (val === undefined) return undefined;
        coef *= val;
      }
    }
  } else return undefined;

  if (powerTerm === undefined || !isFunction(powerTerm, 'Power'))
    return undefined;
  if (powerTerm.ops.length !== 2) return undefined;
  const base = powerTerm.op1;
  if (!isSymbol(base)) return undefined;
  if (finiteNumericValue(powerTerm.op2) !== 2) return undefined;
  return { coef, base: base.symbol };
}

/**
 * Recognize a difference of equally-scaled squares
 * `k·a² − k·b²` (`k > 0`). Returns the base symbols so the sign reduces to
 * `sign(a − b) · sign(a + b)`.
 */
function differenceOfSquares(
  expr: Expression
): { a: string; b: string } | undefined {
  if (!isFunction(expr, 'Add') || expr.ops.length !== 2) return undefined;
  const t0 = scaledSquare(expr.ops[0]);
  const t1 = scaledSquare(expr.ops[1]);
  if (t0 === undefined || t1 === undefined) return undefined;
  if (t0.coef === 0 || t1.coef === 0) return undefined;
  if (Math.sign(t0.coef) === Math.sign(t1.coef)) return undefined;
  if (Math.abs(t0.coef) !== Math.abs(t1.coef)) return undefined;
  const pos = t0.coef > 0 ? t0 : t1;
  const neg = t0.coef > 0 ? t1 : t0;
  return { a: pos.base, b: neg.base };
}

/**
 * Best-effort sign of `expr` derived from assumed ≥/≤ chains, beyond what the
 * bounds-based `expr.sgn` already delivers. Deliberately NARROW — it handles
 * exactly two structures:
 * - a bare symbol difference `a − b` (from the transitive closure),
 * - a difference of equally-scaled squares `k(a² − b²)` via
 *   `sign(a − b)·sign(a + b)` (even-power monotonicity), where only the inner
 *   `a ± b` factors may consult the engine's own `.sgn` machinery.
 *
 * There is intentionally no general `.sgn` fallback at the top level: routing
 * ambient sign knowledge (e.g. `√a > 0` under `a > 0`) into relational
 * comparisons changes behaviors that deliberately stay conservative, such as
 * solve()'s root filtering keeping both `±√a` roots.
 *
 * Returns a definite `Sign` only when the chains entail it; `undefined`
 * otherwise.
 */
export function signFromChains(
  ce: ComputeEngine,
  expr: Expression
): Sign | undefined {
  const d = symbolDifference(expr);
  const dsq = differenceOfSquares(expr);
  if (d === undefined && dsq === undefined) return undefined;

  // The chains are found by the names of the two symbols, so they are read
  // only when they are about the definitions that the symbols of `expr` read.
  if (!factsAreAboutSymbolsOf(expr)) return undefined;

  // Bare symbol difference a - b.
  if (d !== undefined) {
    const s = relationToSign(relationFromChains(ce, d.pos, d.neg));
    if (s !== undefined) return s;
  }

  // Difference of equally-scaled squares k(a² − b²) = k(a−b)(a+b), k > 0.
  if (dsq !== undefined) {
    const a = ce.symbol(dsq.a);
    const b = ce.symbol(dsq.b);
    const s = multiplySigns(
      innerFactorSign(ce, a, b, -1),
      innerFactorSign(ce, a, b, +1)
    );
    if (s !== undefined) return s;
  }

  return undefined;
}

/**
 * Sign of the inner factor `a − b` (direction −1) or `a + b` (direction +1) of
 * a difference of squares. Consults the assumed chains first; for the sum
 * factor it may combine a chain relation with the engine's own `.sgn` of the
 * operands (x > y and y > 0 ⇒ x + y > 0), and finally falls back to the
 * factor's own `.sgn` (bounds machinery). This `.sgn` use is scoped to these
 * inner factors only — see the `signFromChains` doc comment.
 */
function innerFactorSign(
  ce: ComputeEngine,
  a: Expression,
  b: Expression,
  direction: -1 | 1
): Sign | undefined {
  if (direction === -1) {
    if (isSymbol(a) && isSymbol(b)) {
      const s = relationToSign(relationFromChains(ce, a.symbol, b.symbol));
      if (s !== undefined) return s;
    }
    return a.sub(b).sgn ?? undefined;
  }

  // Sum factor a + b: positive when one operand is positive and the other is
  // at least as large (chains) or itself non-negative (bounds).
  const sa = a.sgn;
  const sb = b.sgn;
  if (sa === 'positive' && (sb === 'positive' || sb === 'non-negative'))
    return 'positive';
  if (sb === 'positive' && (sa === 'positive' || sa === 'non-negative'))
    return 'positive';
  if (sb === 'positive' && isSymbol(a) && isSymbol(b)) {
    // a ≥ b (chains) and b > 0 (bounds) ⇒ a + b > 0.
    const rel = relationFromChains(ce, a.symbol, b.symbol);
    if (rel === '>' || rel === '>=' || rel === '=') return 'positive';
  }
  if (sa === 'positive' && isSymbol(a) && isSymbol(b)) {
    const rel = relationFromChains(ce, b.symbol, a.symbol);
    if (rel === '>' || rel === '>=' || rel === '=') return 'positive';
  }
  return a.add(b).sgn ?? undefined;
}
