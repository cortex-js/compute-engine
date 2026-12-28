import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import { asSmallInteger } from '../boxed-expression/numerics.js';
import { rangeCount } from '../numerics/range-count.js';
import {
  extractVariables,
  hasTruthTableRow,
  truthTableBits,
} from '../symbolic/logic-utils.js';
import { isSymbol, isFunction, sym } from '../boxed-expression/type-guards.js';
import { rewriteWithBinders } from '../boxed-expression/binders.js';
import { appliesAsyncOnlyOperator } from '../boxed-expression/async-only-descendants.js';
import { setBuilderVariables } from '../boxed-expression/binding-sites.js';
import { isLiteralWithSequenceElement } from '../boxed-expression/listed-element.js';
import {
  mayHoldRestrictionInValue,
  wholeRestriction,
} from '../boxed-expression/conditional-value.js';
import {
  isPairList,
  readDomainsByElements,
} from '../boxed-expression/element-domains.js';
import {
  checkDeadlineEvery,
  type DeadlineFrame,
} from '../../common/interruptible.js';

/**
 * Quantifier domain helpers and boolean analysis functions.
 * Extracted from logic.ts for better code organization.
 */

/**
 * Result of extracting a finite domain from an Element expression.
 * - `status: 'success'` - Domain was successfully extracted
 * - `status: 'non-enumerable'` - Domain exists but cannot be enumerated (e.g., infinite set, unknown symbol,
 *   a condition that is neither `True` nor `False` at a value: reason `'undecided-condition'`,
 *   an `Interval` read as a set of real numbers: reason `'real-interval'`,
 *   the index of a `Sum` or a `Product` over an absent collection: reason
 *   `'absent-domain'`, or over a collection under a condition that is not
 *   decided: reason `'undecided-domain'`,
 *   or a set-builder with an operator that has only an `evaluateAsync`
 *   handler: reason `'async-only-operator'`)
 * - `status: 'error'` - Invalid Element expression (missing variable, malformed domain)
 */
export type ExtractDomainResult =
  | { status: 'success'; variable: string; values: Expression[] }
  | {
      status: 'non-enumerable';
      variable: string;
      domain: Expression;
      reason: string;
    }
  | { status: 'error'; reason: string };

/**
 * `expr` with `value` in place of the variable `variable`, whose value it is.
 *
 * In a clause of a `Sum`, a written list of two integers is a range, and the
 * value of a variable is not: with `r` bound to the row `[1, 5]`, the index of
 * `Sum(x, Element(x, r))` takes the values 1 and 5. After a plain
 * substitution, the row could not be told from a written list. So where the
 * variable is the domain of such a clause, the list is substituted as
 * `Evaluate([1, 5])`. Every other occurrence gets the list.
 */
export function substituteElement(
  expr: Expression,
  variable: string,
  value: Expression
): Expression {
  if (isPairList(value) && expr.has('Element'))
    expr = rewriteWithBinders(
      expr,
      (symbol) => symbol,
      undefined,
      false,
      undefined,
      (app, ops, shadowed) =>
        shadowed?.has(variable)
          ? undefined
          : readDomainsByElements(app, ops, (domain) =>
              isSymbol(domain, variable)
            )
    );
  return expr.subs({ [variable]: value });
}

/**
 * Filter domain values using a condition expression.
 *
 * The condition is evaluated at each value. A value is kept when the
 * condition is `True` and dropped when it is `False`. An absent verdict
 * (`Missing`) also drops the value, because a condition reads an absent value
 * as `False`, as the condition of an `If` does (`docs/ERROR-MODEL.md`, "A
 * comparison is two-valued"). When the condition at
 * a value is neither `True` nor `False` (it reads a symbol with no value, as
 * in `k > x`, or it is not valid), the filtered domain is not known: the
 * function returns `undefined`, and the operator that iterates the domain
 * (`Sum`, `Product`, a quantifier, a set comprehension) stays unevaluated.
 * To drop such a value would treat an undecided condition as `False`:
 * `Sum(k, Element(k, Set(1, 2, 3), x > 0))` would give `0` for every `x`.
 */
export function filterValuesWithCondition(
  values: Expression[],
  variable: string,
  conditionExpr: Expression
): Expression[] | undefined {
  const kept: Expression[] = [];
  for (const value of values) {
    const verdict = sym(
      substituteElement(conditionExpr, variable, value).evaluate()
    );
    if (verdict === 'True') kept.push(value);
    else if (verdict !== 'False' && verdict !== 'Missing') return undefined;
  }
  return kept;
}

/**
 * True when the `Set` expression `set` is a set-builder
 * (`Set(Power(x, 2), Element(x, Range(1, 3)))`), not a literal set. A
 * set-builder computes its elements, so it is a lazy collection, and a literal
 * set is not.
 */
function isSetBuilder(set: Expression): boolean {
  return set.canonical.isLazyCollection;
}

/**
 * True when the elements of `domain` depend on a set-builder over an
 * `Interval`: the domain is such a set-builder, a symbol that holds one, or a
 * call with one as an operand (`Union({x^2 | x in Interval(1, 2)}, {9})`).
 *
 * A set-builder enumerates the integers of an `Interval`, so a quantifier,
 * which reads an `Interval` as a set of real numbers, cannot use its elements.
 * An `Interval` that is an operand of a call is not such a case: the call reads
 * it as a set of real numbers (`Intersection(Interval(1, 5), {1, 2, 3})`).
 */
function readsIntegersOfInterval(domain: Expression): boolean {
  // The symbol is not evaluated: the evaluation of a held set-builder gives
  // the literal set of its elements.
  const read = isSymbol(domain) ? domain.value : domain;
  if (!read || !isFunction(read)) return false;
  if (read.operator === 'Set' && isSetBuilder(read)) {
    const paths = setBuilderVariables(read)?.domains ?? [];
    return paths.some((path) => {
      let node: Expression = read;
      for (const i of path) {
        if (!isFunction(node)) return false;
        node = node.ops[i];
      }
      const source = node.canonical;
      return readsIntegersOfInterval(source) || isInterval(source);
    });
  }
  if (['Set', 'List', 'Range', 'Interval'].includes(read.operator))
    return false;
  // Only the selected branch of an `If` gives elements.
  if (read.operator === 'If' && read.op1.isPure) {
    const verdict = sym(read.op1.evaluate());
    if (verdict === 'True') return readsIntegersOfInterval(read.op2);
    if (verdict === 'False') return readsIntegersOfInterval(read.op3);
  }
  return read.ops.some(readsIntegersOfInterval);
}

/** True for an `Interval`, and for a symbol or a pure call whose value is one. */
function isInterval(domain: Expression): boolean {
  if (isFunction(domain, 'Interval')) return true;
  return domain.isPure && isFunction(domain.evaluate(), 'Interval');
}

/**
 * The elements of `value` when it is a valid finite collection of at most
 * 1000 elements, `'too-large'` when it has more, and `undefined` otherwise.
 *
 * A view whose source has no value (`Take(L, 2)` with `L` declared and not
 * assigned) has a count and no elements: the result is `undefined`.
 */
function finiteCollectionElements(
  value: Expression
): Expression[] | 'too-large' | undefined {
  if (!value.isValid || value.isFiniteCollection !== true) return undefined;
  const count = value.count;
  if (typeof count !== 'number') return undefined;
  if (count > 1000) return 'too-large';
  const values = [...value.each()];
  return values.length === count ? values : undefined;
}

/**
 * Extract the finite domain from a quantifier's condition.
 * Supports:
 * - ["Element", "x", ["Set", 1, 2, 3]] → [1, 2, 3]
 * - ["Element", "x", ["Range", 1, 5]] → [1, 2, 3, 4, 5]
 * - ["Element", "x", ["Interval", 1, 5]] → [1, 2, 3, 4, 5] (integers only),
 *   when `intervals` is `'integers'`
 * - ["Element", "x", ["Set", 1, 2, 3], condition] → filtered values (EL-3)
 * - ["Element", "x", ["Set", ["Power", "y", 2], ["Element", "y", ["Range", 1, 3]]]]
 *   → [1, 4, 9], when `evaluateCalls` is true
 * Returns detailed result indicating success, non-enumerable domain, or error.
 *
 * `intervals` says what the elements of an `Interval` are. With `'integers'`
 * (the default), they are the integers between the bounds: the index of a
 * `Sum` or a `Product` and the variable of a set comprehension. With
 * `'reals'`, an `Interval` is the set of real numbers between its bounds,
 * which cannot be enumerated: the result is `non-enumerable`, with reason
 * `'real-interval'`. A quantifier uses `'reals'`, so
 * `Exists(Element(x, Interval(1, 2)), x == 1.5)` is not decided from the
 * values 1 and 2 only.
 *
 * With `evaluateCalls` (the default), a pure call whose value is a finite
 * collection (`Element(k, Sort(L))`) is evaluated and its elements are the
 * values, and so are the elements of a finite collection that a symbol holds
 * (`Element(k, L)`). A caller that does not read the values, or that evaluates
 * the domain itself, passes `false`, so that the domain is evaluated once. A
 * literal set that a symbol holds is read whether `evaluateCalls` is true or
 * false.
 */
export function extractFiniteDomainWithReason(
  condition: Expression,
  ce: ComputeEngine,
  intervals: 'integers' | 'reals' = 'integers',
  evaluateCalls = true
): ExtractDomainResult {
  // Check for ["Element", var, set] or ["Element", var, set, condition] pattern
  if (condition.operator !== 'Element') {
    return { status: 'error', reason: 'expected-element-expression' };
  }

  if (!isFunction(condition)) {
    return { status: 'error', reason: 'expected-element-expression' };
  }

  const variable = isSymbol(condition.op1) ? condition.op1.symbol : undefined;
  if (!variable) {
    return { status: 'error', reason: 'expected-index-variable' };
  }

  const domain = condition.op2;
  if (!domain) {
    return { status: 'error', reason: 'expected-domain' };
  }

  // EL-3: Check for optional condition (3rd operand, index 2)
  // Element with condition has form: ["Element", variable, domain, condition]
  // Note: op3 returns Nothing when not present, so we also check nops >= 3
  const maybeCondition = condition.op3;
  const filterCondition =
    condition.nops >= 3 && maybeCondition && sym(maybeCondition) !== 'Nothing'
      ? maybeCondition
      : null;

  // Helper to return success result with optional condition filtering
  const successResult = (values: Expression[]): ExtractDomainResult => {
    if (filterCondition) {
      const filteredValues = filterValuesWithCondition(
        values,
        variable,
        filterCondition
      );
      if (filteredValues === undefined)
        return {
          status: 'non-enumerable',
          variable,
          domain,
          reason: 'undecided-condition',
        };
      return { status: 'success', variable, values: filteredValues };
    }
    return { status: 'success', variable, values };
  };

  // The index of a `Sum` or a `Product` (the only caller with both defaults)
  // does not read the elements of a collection that is absent, or that can
  // become absent: they are `NaN` where the condition fails, and the value is
  // `Missing`. The test comes before the elements are read, so that the filter
  // condition, which can have an effect, is not evaluated for nothing.
  const unsettledDomain = (
    value: Expression
  ): ExtractDomainResult | undefined => {
    if (!evaluateCalls || intervals !== 'integers') return undefined;
    const reason = isSymbol(value, 'Missing')
      ? 'absent-domain'
      : wholeRestriction(value)
        ? 'undecided-domain'
        : undefined;
    return reason === undefined
      ? undefined
      : { status: 'non-enumerable', variable, domain, reason };
  };

  if (evaluateCalls && intervals === 'reals' && readsIntegersOfInterval(domain))
    return {
      status: 'non-enumerable',
      variable,
      domain,
      reason: 'real-interval',
    };

  // An operator with only an `evaluateAsync` handler stays unevaluated in the
  // synchronous enumeration of a set-builder, written or held by a symbol, so
  // equal elements would not be merged.
  const held = isSymbol(domain) ? domain.value : domain;
  if (
    evaluateCalls &&
    isFunction(held, 'Set') &&
    isSetBuilder(held) &&
    appliesAsyncOnlyOperator(held)
  )
    return {
      status: 'non-enumerable',
      variable,
      domain,
      reason: 'async-only-operator',
    };

  // Handle explicit sets: ["Set", 1, 2, 3]
  // The operands of a set-builder are its body and its specification, not its
  // elements, so it is read below, as a call is.
  if (
    (domain.operator === 'Set' && !isSetBuilder(domain)) ||
    domain.operator === 'List'
  ) {
    // A literal with an element that can evaluate to a `Sequence`
    // (`[Tail(u)]`) has its elements only in its value. An impure literal is
    // read as written, for the reason given below for an impure call.
    const literal =
      evaluateCalls && domain.isPure && isLiteralWithSequenceElement(domain)
        ? domain.evaluate()
        : domain;
    const values = isFunction(literal) ? literal.ops : undefined;
    if (values && values.length <= 1000) {
      // EL-1: Special case for 2-element Lists with integer values
      // Treat [a, b] as Range(a, b) in Element context for Sum/Product
      // e.g., ["Element", "n", ["List", 1, 5]] iterates 1, 2, 3, 4, 5
      // A bound that is not an integer literal is evaluated, as in the
      // `Range` branch, so `[1, n]` with `n := 3` is the range 1..3, as
      // `[1, 3]` is. The rule reads the literal as written, with two
      // elements: a `Sequence` of two values (`[Tail(u)]`) is not a range.
      if (
        isFunction(domain, 'List') &&
        domain.nops === 2 &&
        values.length === 2
      ) {
        const smallInteger = (x: Expression): number | null =>
          asSmallInteger(x) ?? asSmallInteger(x.evaluate());
        const start = smallInteger(values[0]);
        const end = smallInteger(values[1]);
        if (start !== null && end !== null) {
          const count = end - start + 1;
          if (count > 0 && count <= 1000) {
            const rangeValues: Expression[] = [];
            for (let i = start; i <= end; i++) {
              rangeValues.push(ce.number(i));
            }
            return successResult(rangeValues);
          }
          if (count > 1000) {
            return {
              status: 'non-enumerable',
              variable,
              domain,
              reason: 'domain-too-large',
            };
          }
        }
      }
      return successResult([...values]);
    }
    if (values && values.length > 1000) {
      return {
        status: 'non-enumerable',
        variable,
        domain,
        reason: 'domain-too-large',
      };
    }
    return { status: 'error', reason: 'empty-domain' };
  }

  // Handle Range: ["Range", start, end] or ["Range", start, end, step]
  if (isFunction(domain, 'Range')) {
    // A bound can be a symbol with an assigned value (`Range(1, k)` with
    // `k := 2`), as it can in a `Limits` clause, so evaluate it when it is not
    // an integer literal.
    const smallInteger = (x: Expression): number | null =>
      asSmallInteger(x) ?? asSmallInteger(x.evaluate());
    const start = smallInteger(domain.op1);
    const end = smallInteger(domain.op2);
    // op3 may be Nothing (a symbol) when not specified, so check ops length
    const step = domain.ops.length >= 3 ? smallInteger(domain.op3) : 1;

    if (start !== null && end !== null && step !== null && step !== 0) {
      const count = rangeCount(start, end, step);
      if (count > 0 && count <= 1000) {
        const values: Expression[] = [];
        for (let i = start; step > 0 ? i <= end : i >= end; i += step) {
          values.push(ce.number(i));
        }
        return successResult(values);
      }
      if (count > 1000) {
        return {
          status: 'non-enumerable',
          variable,
          domain,
          reason: 'domain-too-large',
        };
      }
    }
    // An empty range, a step of 0, or a bound or a step that is not an
    // integer (`Range(1, 4, 0.5)`): the values are the ones `Range` itself
    // enumerates. `Range(5, 1)` and `Range(1, 4, 0)` are empty. A range whose
    // count is unknown (a symbolic bound) cannot be enumerated.
    const rangeSize = domain.count;
    if (typeof rangeSize === 'number' && domain.isFiniteCollection === true) {
      if (rangeSize <= 1000) return successResult([...domain.each()]);
      return {
        status: 'non-enumerable',
        variable,
        domain,
        reason: 'domain-too-large',
      };
    }
    // Range with symbolic bounds
    return {
      status: 'non-enumerable',
      variable,
      domain,
      reason: 'non-integer-bounds',
    };
  }

  // Handle finite integer Interval: ["Interval", start, end]. Read as a set of
  // real numbers (`intervals` is `'reals'`, a quantifier), it is not enumerated.
  // EL-6: Support Open/Closed boundary wrappers
  // e.g., ["Interval", ["Open", 0], 5] → iterates 1, 2, 3, 4, 5
  // e.g., ["Interval", 1, ["Open", 6]] → iterates 1, 2, 3, 4, 5
  if (isFunction(domain, 'Interval')) {
    if (intervals === 'reals')
      return {
        status: 'non-enumerable',
        variable,
        domain,
        reason: 'real-interval',
      };
    let op1: Expression | undefined = domain.op1;
    let op2: Expression | undefined = domain.op2;
    let openStart = false;
    let openEnd = false;

    // Unwrap Open/Closed boundary markers
    if (isFunction(op1, 'Open')) {
      openStart = true;
      op1 = op1.op1;
    } else if (isFunction(op1, 'Closed')) {
      op1 = op1.op1;
    }

    if (isFunction(op2, 'Open')) {
      openEnd = true;
      op2 = op2.op1;
    } else if (isFunction(op2, 'Closed')) {
      op2 = op2.op1;
    }

    let start = asSmallInteger(op1);
    let end = asSmallInteger(op2);

    if (start !== null && end !== null) {
      // Adjust bounds for open intervals (integers only)
      if (openStart) start += 1;
      if (openEnd) end -= 1;

      const count = end - start + 1;
      if (count > 0 && count <= 1000) {
        const values: Expression[] = [];
        for (let i = start; i <= end; i++) {
          values.push(ce.number(i));
        }
        return successResult(values);
      }
      if (count > 1000) {
        return {
          status: 'non-enumerable',
          variable,
          domain,
          reason: 'domain-too-large',
        };
      }
    }
    // Interval with non-integer or symbolic bounds
    return {
      status: 'non-enumerable',
      variable,
      domain,
      reason: 'non-integer-bounds',
    };
  }

  // Check for known infinite sets (e.g., NonNegativeIntegers, Integers, Reals, etc.)
  const domainSymbol = sym(domain);
  if (domainSymbol) {
    const knownInfiniteSets = [
      'Integers',
      'NonNegativeIntegers',
      'PositiveIntegers',
      'NegativeIntegers',
      'Rationals',
      'Reals',
      'PositiveReals',
      'NonNegativeReals',
      'NegativeReals',
      'NonPositiveReals',
      'ExtendedReals',
      'Complexes',
      'ImaginaryNumbers',
      'Numbers',
      'ExtendedComplexes',
      'AlgebraicNumbers',
      'TranscendentalNumbers',
    ];
    if (knownInfiniteSets.includes(domainSymbol)) {
      return {
        status: 'non-enumerable',
        variable,
        domain,
        reason: 'infinite-domain',
      };
    }
    // Check if the symbol has a value that's a finite set
    const domainValue = domain.value;
    // The condition of a held restriction can be decided since the assignment.
    const unsettled = unsettledDomain(
      evaluateCalls && domain.isPure && mayHoldRestrictionInValue(domain)
        ? domain.evaluate()
        : (domainValue ?? domain)
    );
    if (unsettled !== undefined) return unsettled;
    if (
      domainValue &&
      domainValue.operator === 'Set' &&
      isFunction(domainValue) &&
      !isSetBuilder(domainValue)
    ) {
      const values = domainValue.ops;
      if (values && values.length <= 1000) {
        return successResult([...values]);
      }
      if (values && values.length > 1000) {
        return {
          status: 'non-enumerable',
          variable,
          domain,
          reason: 'domain-too-large',
        };
      }
    }
    // Any other finite collection that the symbol holds (a list, a range, a
    // view, a set-builder) is read by its elements, as a computed collection is
    // below: a held list of two integers is not a range. An impure value (a `Map` that
    // draws random numbers) is not read, for the reason given below for an
    // impure call. A string and a dictionary are not function expressions, so
    // they are not read as collections.
    if (
      evaluateCalls &&
      domainValue &&
      isFunction(domainValue) &&
      domainValue.isPure
    ) {
      const values = finiteCollectionElements(domainValue);
      if (values === 'too-large')
        return {
          status: 'non-enumerable',
          variable,
          domain,
          reason: 'domain-too-large',
        };
      if (values !== undefined) return successResult(values);
    }
    // The symbol has no value, or its value is not a finite collection.
    return {
      status: 'non-enumerable',
      variable,
      domain,
      reason: 'unknown-domain',
    };
  }

  // A call whose value is a finite collection (`Sort(L)`, `Reverse(L)`,
  // `Take(L, 2)`), or a set-builder with a finite enumeration
  // (`{x^2 | x in {1, 2, 3}}`): its elements are the values. They are read
  // from the evaluated collection as they are, so a computed list of two integers is
  // not read as a range, as a written `[a, b]` is above. Only a pure call is
  // evaluated: the caller can still give up on the values (a condition or a
  // predicate that is not decided) and return the call as written, so the
  // effects of an impure call would run once more at the next evaluation. The
  // evaluation is synchronous, so a call with only an `evaluateAsync` handler
  // is not read.
  if (
    evaluateCalls &&
    isFunction(domain) &&
    domain.isPure &&
    !domain.type.matches('number') &&
    !domain.type.matches('boolean')
  ) {
    const value = domain.evaluate();
    const unsettled = unsettledDomain(value);
    if (unsettled !== undefined) return unsettled;
    const values = finiteCollectionElements(value);
    if (values === 'too-large')
      return {
        status: 'non-enumerable',
        variable,
        domain,
        reason: 'domain-too-large',
      };
    if (values !== undefined) return successResult(values);
  }

  // Unknown domain structure
  return {
    status: 'non-enumerable',
    variable,
    domain,
    reason: 'unrecognized-domain-type',
  };
}

/**
 * Check if an expression contains a reference to a specific variable.
 */
export function bodyContainsVariable(
  expr: Expression,
  variable: string
): boolean {
  if (sym(expr) === variable) return true;
  if (isFunction(expr)) {
    for (const op of expr.ops) {
      if (bodyContainsVariable(op, variable)) return true;
    }
  }
  return false;
}

/**
 * Combine the answers of a finite quantifier (`ForAll`, `Exists`) over its
 * domain, as `All` and `Any` do over a collection (`quantifierWalk`,
 * `library/collections.ts`). An absent answer (`Missing`) reads as `False`.
 *
 * - an answer that decides (`False` for `ForAll`, `True` for `Exists`) is the
 *   result wherever it is, and the walk stops there;
 * - otherwise, the error of the FIRST answer that failed is the result;
 * - otherwise, when an answer is neither `True` nor `False` (a body with a
 *   free symbol, `x > n`), the result is `undefined` and
 *   the quantifier stays unevaluated, since a value of the free symbol could
 *   still decide it;
 * - otherwise the result is the answer of a walk that met no decision (`True`
 *   for `ForAll`, `False` for `Exists`).
 *
 * `answers` is read lazily, so the bodies after a decision are not evaluated.
 */
export function foldQuantifierAnswers(
  kind: 'ForAll' | 'Exists',
  answers: Iterable<Expression>,
  ce: ComputeEngine
): Expression | undefined {
  const decisive = kind === 'ForAll' ? 'False' : 'True';
  const definite = kind === 'ForAll' ? 'True' : 'False';
  let failed: Expression | undefined = undefined;
  let undetermined = false;
  for (const result of answers) {
    // An absent answer (`Missing`) reads as `False`: the logic
    // is two-valued (user decision 2026-11-02, two-valued comparisons).
    const s0 = sym(result);
    const s = s0 === 'Missing' ? 'False' : s0;
    if (s === decisive) return kind === 'ForAll' ? ce.False : ce.True;
    if (s === definite) continue;
    if (!result.isValid)
      failed ??= result.operator === 'Error' ? result : result.errors[0];
    else undetermined = true;
  }
  if (failed !== undefined) return failed;
  if (undetermined) return undefined;
  return kind === 'ForAll' ? ce.True : ce.False;
}

/**
 * The answers of `body` for each value of `variable`, computed one at a time
 * when the iterator is read.
 */
function* domainAnswers(
  variable: string,
  values: Expression[],
  body: Expression,
  evalOptions?: { numericApproximation: true }
): Generator<Expression> {
  for (const value of values)
    yield substituteElement(body, variable, value).canonical.evaluate(
      evalOptions
    );
}

/**
 * Evaluate a `ForAll` or an `Exists` whose variable takes the finite list
 * `values`, by the rule of `foldQuantifierAnswers`. A quantifier nested in
 * `body` is evaluated once for each value. `evalOptions` is the numeric
 * request of the quantifier, forwarded to each evaluation of the body (see
 * `evaluateForAll`, `logic.ts`).
 */
export function evaluateQuantifierOverDomain(
  kind: 'ForAll' | 'Exists',
  variable: string,
  values: Expression[],
  body: Expression,
  ce: ComputeEngine,
  evalOptions?: { numericApproximation: true }
): Expression | undefined {
  return foldQuantifierAnswers(
    kind,
    domainAnswers(variable, values, body, evalOptions),
    ce
  );
}

/**
 * Check if a boolean expression is satisfiable.
 *
 * Returns `True` if there exists an assignment of truth values to variables
 * that makes the expression true, `False` if no such assignment exists.
 *
 * ## Algorithm
 *
 * Computes the truth table of the expression, all `2^n` rows for `n`
 * variables, in blocks of rows (`hasTruthTableRow()`), and stops at the
 * first block that has a true row. The table of each node of the expression
 * is computed from the tables of its operands with one bitwise operation
 * for 32 rows, so the time is proportional to the size of the expression
 * times `2^n / 32`. The expression is not evaluated for each row.
 *
 * ## Limits
 *
 * - **Maximum 20 variables**: Expressions with more than 20 distinct boolean
 *   variables will return the unevaluated `IsSatisfiable` expression rather
 *   than attempting evaluation (to prevent blocking the thread).
 * - **Propositional formulas only**: an expression that `extractVariables()`
 *   does not accept (it holds a comparison, a quantifier or a function call)
 *   returns the unevaluated `IsSatisfiable` expression, and so does an
 *   expression that `hasTruthTableRow()` has no table for.
 *
 * ## Future Improvements
 *
 * For more than 20 variables, a DPLL-based SAT solver could be implemented.
 *
 * @param expr - A boolean expression to check for satisfiability
 * @param ce - The ComputeEngine instance
 * @returns `True` if satisfiable, `False` if unsatisfiable, or the
 *          unevaluated expression if the variable limit is exceeded
 */
export function isSatisfiable(expr: Expression, ce: ComputeEngine): Expression {
  const variables = extractVariables(expr);
  if (variables === undefined) return ce._fn('IsSatisfiable', [expr]);

  // Handle constant expressions
  if (variables.length === 0) {
    const result = expr.evaluate();
    return sym(result) === 'True' ? ce.True : ce.False;
  }

  // Limit the number of variables to prevent explosion (2^n combinations)
  if (variables.length > 20) return ce._fn('IsSatisfiable', [expr]);

  const satisfiable = hasTruthTableRow(expr, variables, true);
  if (satisfiable === undefined) return ce._fn('IsSatisfiable', [expr]);
  return satisfiable ? ce.True : ce.False;
}

/**
 * Check if a boolean expression is a tautology.
 *
 * Returns `True` if the expression evaluates to true for all possible
 * assignments of truth values to variables, `False` otherwise.
 *
 * ## Algorithm
 *
 * Computes the truth table of the expression, all `2^n` rows for `n`
 * variables, in blocks of rows (`hasTruthTableRow()`), and stops at the
 * first block that has a false row. The time is proportional to the size of
 * the expression times `2^n / 32`, as for `isSatisfiable()`.
 *
 * ## Limits
 *
 * - **Maximum 20 variables**: Expressions with more than 20 distinct boolean
 *   variables will return the unevaluated `IsTautology` expression rather
 *   than attempting evaluation (to prevent blocking the thread).
 * - **Propositional formulas only**: an expression that `extractVariables()`
 *   does not accept (it holds a comparison, a quantifier or a function call)
 *   returns the unevaluated `IsTautology` expression, and so does an
 *   expression that `hasTruthTableRow()` has no table for.
 *
 * ## Future Improvements
 *
 * For more than 20 variables, a DPLL-based approach (checking
 * unsatisfiability of the negation) could be implemented.
 *
 * @param expr - A boolean expression to check
 * @param ce - The ComputeEngine instance
 * @returns `True` if a tautology, `False` if not, or the unevaluated
 *          expression if the variable limit is exceeded
 */
export function isTautology(expr: Expression, ce: ComputeEngine): Expression {
  const variables = extractVariables(expr);
  if (variables === undefined) return ce._fn('IsTautology', [expr]);

  // Handle constant expressions
  if (variables.length === 0) {
    const result = expr.evaluate();
    return sym(result) === 'True' ? ce.True : ce.False;
  }

  // Limit the number of variables to prevent explosion
  if (variables.length > 20) return ce._fn('IsTautology', [expr]);

  const hasFalseRow = hasTruthTableRow(expr, variables, false);
  if (hasFalseRow === undefined) return ce._fn('IsTautology', [expr]);
  return hasFalseRow ? ce.False : ce.True;
}

/**
 * Generate a truth table for a boolean expression.
 *
 * Returns a `List` of `List`s where the first row contains column headers
 * (variable names followed by "Result") and subsequent rows contain the
 * truth values for each assignment.
 *
 * ## Algorithm
 *
 * Computes the value of the expression in all 2^n rows at once
 * (`truthTableBits()`), then writes one row for each truth assignment. This
 * has **O(2^n) time and space complexity**.
 *
 * ## Performance Characteristics
 *
 * | Variables | Rows Generated | Output Size |
 * |-----------|----------------|-------------|
 * | 5         | 32             | ~1 KB       |
 * | 8         | 256            | ~8 KB       |
 * | 10        | 1,024          | ~32 KB      |
 * | > 10      | (rejected)     | N/A         |
 *
 * ## Limits
 *
 * - **Maximum 10 variables**: Expressions with more than 10 distinct boolean
 *   variables will return the unevaluated `TruthTable` expression. This
 *   stricter limit (compared to `IsSatisfiable`/`IsTautology`) accounts for
 *   the memory required to store all rows.
 * - **Propositional formulas only**: an expression that `extractVariables()`
 *   does not accept (it holds a comparison, a quantifier or a function call)
 *   returns the unevaluated `TruthTable` expression, and so does an
 *   expression that `truthTableBits()` has no table for.
 *
 * @param expr - A boolean expression to generate a truth table for
 * @param ce - The ComputeEngine instance
 * @returns A `List` of `List`s representing the truth table, or the
 *          unevaluated expression if the variable limit is exceeded
 */
export function generateTruthTable(
  expr: Expression,
  ce: ComputeEngine
): Expression {
  const variables = extractVariables(expr);

  // Limit the number of variables to prevent explosion
  if (variables === undefined || variables.length > 10) {
    // Too many rows to generate
    return ce._fn('TruthTable', [expr]);
  }

  const table = truthTableBits(expr, variables);
  if (table === undefined) return ce._fn('TruthTable', [expr]);

  const rows: Expression[] = [];

  // Header row: variable names + "Result"
  const header = ce._fn('List', [
    ...variables.map((v) => ce.string(v)),
    ce.string('Result'),
  ]);
  rows.push(header);

  // One row for each assignment. The first variable is the most significant
  // bit of the row number, so the rows count up from all `False` to all
  // `True`.
  const n = variables.length;
  for (let i = 0; i < 1 << n; i++) {
    const cells: Expression[] = [];
    for (let j = 0; j < n; j++)
      cells.push((i >> (n - 1 - j)) & 1 ? ce.True : ce.False);
    cells.push((table[i >>> 5] >>> (i & 31)) & 1 ? ce.True : ce.False);
    rows.push(ce._fn('List', cells));
  }

  return ce._fn('List', rows);
}

//
// =============================================================================
// Quine-McCluskey Algorithm for Prime Implicants/Implicates
// =============================================================================
//

/**
 * A term of the Quine-McCluskey algorithm, as two bit sets over the variables
 * of a formula. Bit `numVars - 1 - j` stands for the variable `j`, as in the
 * number of a truth-table row. The variable is 1 in the term when its bit is
 * set in `ones`, it is absent from the term (it can be 0 or 1) when its bit
 * is set in `dontCares`, and it is 0 otherwise. No bit is set in both.
 */
type QMTerm = { readonly ones: number; readonly dontCares: number };

/** A number that identifies a term among the terms over `numVars` variables. */
function termKey(ones: number, dontCares: number, numVars: number): number {
  return dontCares * 2 ** numVars + ones;
}

/** The number of bits that are set in `bits`. */
function countBits(bits: number): number {
  let count = 0;
  for (; bits !== 0; bits &= bits - 1) count += 1;
  return count;
}

/**
 * The numbers of the truth-table rows where the formula `expr` has the value
 * `value`, in increasing order. In the row `i`, bit
 * `variables.length - 1 - j` of `i` is the value of the variable `j`.
 *
 * The result is `undefined` when `truthTableBits()` has no table for `expr`.
 */
function truthTableRows(
  expr: Expression,
  variables: ReadonlyArray<string>,
  value: boolean
): number[] | undefined {
  const table = truthTableBits(expr, variables);
  if (table === undefined) return undefined;
  const rows: number[] = [];
  for (let i = 0; i < 1 << variables.length; i++)
    if ((((table[i >>> 5] >>> (i & 31)) & 1) === 1) === value) rows.push(i);
  return rows;
}

/**
 * Find all prime implicants using the Quine-McCluskey algorithm.
 *
 * ## Algorithm
 *
 * 1. Generate minterms from the truth table (assignments where expression is true)
 * 2. Group minterms by number of 1s
 * 3. Combine terms differing in exactly one position, marking combined terms
 * 4. Repeat until no more combinations possible
 * 5. Return terms that were never combined (prime implicants)
 *
 * The truth table has `2^n` rows for `n` variables, and the algorithm makes
 * at most `3^n` terms, each one in a time proportional to `n`.
 *
 * ## Limits
 *
 * - **Maximum 12 variables**: Larger expressions return unevaluated.
 * - **Propositional formulas only**: an expression that `extractVariables()`
 *   does not accept returns unevaluated. This also holds for
 *   `findPrimeImplicates()`, `minimalDNF()` and `minimalCNF()`.
 *
 * @param expr - A boolean expression
 * @param ce - The ComputeEngine instance
 * @returns The prime implicants, or `null` when the expression stays
 *          unevaluated
 */
export function findPrimeImplicants(
  expr: Expression,
  ce: ComputeEngine
): Expression[] | null {
  const variables = extractVariables(expr);

  // Limit variables to prevent explosion
  if (variables === undefined || variables.length > 12) {
    return null;
  }

  if (variables.length === 0) {
    // Constant expression
    const result = expr.evaluate();
    if (sym(result) === 'True') return [ce.True];
    if (sym(result) === 'False') return [];
    return null;
  }

  // Collect minterms (assignments where expression is true)
  const minterms = truthTableRows(expr, variables, true);
  if (minterms === undefined) return null;

  // Handle edge cases
  if (minterms.length === 0) {
    return []; // Contradiction - no prime implicants
  }
  if (minterms.length === 1 << variables.length) {
    return [ce.True]; // Tautology - True is the only prime implicant
  }

  // Run Quine-McCluskey
  const primeImplicants = quineMcCluskey(
    minterms,
    variables.length,
    ce._deadlineFrame
  );

  // Convert QM terms back to expressions
  return primeImplicants.map((term) => qmTermToExpression(term, variables, ce));
}

/**
 * Find all prime implicates using the Quine-McCluskey algorithm.
 *
 * Prime implicates are the dual of prime implicants - they are the minimal
 * clauses in CNF. We find them by finding prime implicants of the negation
 * and then negating the result.
 *
 * @param expr - A boolean expression
 * @param ce - The ComputeEngine instance
 * @returns A Set of expressions representing prime implicates (clauses)
 */
export function findPrimeImplicates(
  expr: Expression,
  ce: ComputeEngine
): Expression[] | null {
  const variables = extractVariables(expr);

  // Limit variables to prevent explosion
  if (variables === undefined || variables.length > 12) {
    return null;
  }

  if (variables.length === 0) {
    // Constant expression
    const result = expr.evaluate();
    if (sym(result) === 'True') return [];
    if (sym(result) === 'False') return [ce.False];
    return null;
  }

  // Collect maxterms (assignments where expression is false)
  const maxterms = truthTableRows(expr, variables, false);
  if (maxterms === undefined) return null;

  // Handle edge cases
  if (maxterms.length === 0) {
    return []; // Tautology - no prime implicates
  }
  if (maxterms.length === 1 << variables.length) {
    return [ce.False]; // Contradiction
  }

  // Run Quine-McCluskey on maxterms
  const primeImplicateTerms = quineMcCluskey(
    maxterms,
    variables.length,
    ce._deadlineFrame
  );

  // Convert QM terms to clauses (Or expressions)
  // For maxterms, a 0 means the variable should be true in the clause (positive literal)
  // and a 1 means the variable should be negated in the clause
  return primeImplicateTerms.map((term) => qmTermToClause(term, variables, ce));
}

/**
 * Core Quine-McCluskey algorithm.
 * Takes a list of minterms (as integers) and returns prime implicants as QM terms.
 */
export function quineMcCluskey(
  minterms: number[],
  numVars: number,
  deadline: DeadlineFrame | undefined
): QMTerm[] {
  let currentTerms: QMTerm[] = minterms.map((minterm) => ({
    ones: minterm,
    dontCares: 0,
  }));

  const primeImplicants: QMTerm[] = [];

  // Iterate until no more combinations
  while (currentTerms.length > 0) {
    const indexOfTerm = new Map<number, number>();
    currentTerms.forEach((term, i) =>
      indexOfTerm.set(termKey(term.ones, term.dontCares, numVars), i)
    );

    // Group terms by number of 1s
    const groups: number[][] = Array.from({ length: numVars + 1 }, () => []);
    currentTerms.forEach((term, i) => groups[countBits(term.ones)].push(i));

    const combined = new Uint8Array(currentTerms.length);
    const nextTerms: QMTerm[] = [];
    const nextKeys = new Set<number>();

    // Two terms combine when they have the same absent variables and differ
    // in one variable. The term with one more 1 is found by its key, one
    // lookup for each variable that is 0, so a round takes a time
    // proportional to its number of terms. A comparison of each term with
    // each term of the next group takes a time proportional to the square
    // of that number.
    for (const group of groups) {
      for (const i of group) {
        // A formula of 12 variables can have 500,000 terms: stop when the
        // time limit or the step budget of the caller is spent.
        checkDeadlineEvery(deadline, 0xfff);
        const { ones, dontCares } = currentTerms[i];
        const partners: number[] = [];
        for (let bit = 1; bit < 1 << numVars; bit <<= 1) {
          if (((ones | dontCares) & bit) !== 0) continue;
          const j = indexOfTerm.get(termKey(ones | bit, dontCares, numVars));
          if (j !== undefined) partners.push(j);
        }
        if (partners.length === 0) continue;
        combined[i] = 1;

        // The combined terms are made in the order of the terms of the
        // round, which gives the order of the prime implicants of the
        // result.
        partners.sort((a, b) => a - b);
        for (const j of partners) {
          combined[j] = 1;
          const absent = dontCares | (currentTerms[j].ones ^ ones);
          const key = termKey(ones, absent, numVars);
          if (!nextKeys.has(key)) {
            nextKeys.add(key);
            nextTerms.push({ ones, dontCares: absent });
          }
        }
      }
    }

    // Collect uncombined terms as prime implicants
    currentTerms.forEach((term, i) => {
      if (combined[i] === 0) primeImplicants.push(term);
    });

    currentTerms = nextTerms;
  }

  return primeImplicants;
}

/**
 * Convert a QM term (for minterms) to a Expression.
 * Each term becomes an And of literals.
 */
function qmTermToExpression(
  term: QMTerm,
  variables: string[],
  ce: ComputeEngine
): Expression {
  const literals: Expression[] = [];

  for (let i = 0; i < variables.length; i++) {
    const bit = 1 << (variables.length - 1 - i);
    // An absent variable is omitted
    if ((term.dontCares & bit) !== 0) continue;
    if ((term.ones & bit) !== 0) {
      // Variable is true
      literals.push(ce.symbol(variables[i]));
    } else {
      // Variable is false (negated)
      literals.push(ce._fn('Not', [ce.symbol(variables[i])]));
    }
  }

  if (literals.length === 0) return ce.True;
  if (literals.length === 1) return literals[0];
  return ce._fn('And', literals);
}

/**
 * Convert a QM term (for maxterms) to a clause (Or of literals).
 * For maxterms: 0 means positive literal, 1 means negative literal.
 */
function qmTermToClause(
  term: QMTerm,
  variables: string[],
  ce: ComputeEngine
): Expression {
  const literals: Expression[] = [];

  for (let i = 0; i < variables.length; i++) {
    const bit = 1 << (variables.length - 1 - i);
    // An absent variable is omitted
    if ((term.dontCares & bit) !== 0) continue;
    if ((term.ones & bit) === 0) {
      // Variable should be true in clause (positive literal)
      literals.push(ce.symbol(variables[i]));
    } else {
      // Variable should be negated in clause
      literals.push(ce._fn('Not', [ce.symbol(variables[i])]));
    }
  }

  if (literals.length === 0) return ce.False;
  if (literals.length === 1) return literals[0];
  return ce._fn('Or', literals);
}

/**
 * Find a minimal DNF (sum of products) using prime implicants.
 *
 * This uses the Quine-McCluskey algorithm followed by a greedy covering
 * algorithm to select a minimal set of prime implicants.
 *
 * @param expr - A boolean expression
 * @param ce - The ComputeEngine instance
 * @returns The minimal DNF, or null if too many variables or not a
 *          propositional formula
 */
export function minimalDNF(
  expr: Expression,
  ce: ComputeEngine
): Expression | null {
  const variables = extractVariables(expr);

  if (variables === undefined || variables.length > 12) {
    return null;
  }

  if (variables.length === 0) {
    const result = expr.evaluate();
    return sym(result) === 'True' ? ce.True : ce.False;
  }

  // Collect minterms
  const minterms = truthTableRows(expr, variables, true);
  if (minterms === undefined) return null;

  if (minterms.length === 0) return ce.False;
  if (minterms.length === 1 << variables.length) return ce.True;

  // Get prime implicants
  const primeImplicants = quineMcCluskey(
    minterms,
    variables.length,
    ce._deadlineFrame
  );

  // Find minimal cover using greedy algorithm
  const cover = findMinimalCover(primeImplicants, minterms);

  // Convert to expression
  if (cover.length === 0) return ce.False;
  if (cover.length === 1) return qmTermToExpression(cover[0], variables, ce);

  return ce._fn(
    'Or',
    cover.map((term) => qmTermToExpression(term, variables, ce))
  );
}

/**
 * Find a minimal CNF (product of sums) using prime implicates.
 *
 * @param expr - A boolean expression
 * @param ce - The ComputeEngine instance
 * @returns The minimal CNF, or null if too many variables or not a
 *          propositional formula
 */
export function minimalCNF(
  expr: Expression,
  ce: ComputeEngine
): Expression | null {
  const variables = extractVariables(expr);

  if (variables === undefined || variables.length > 12) {
    return null;
  }

  if (variables.length === 0) {
    const result = expr.evaluate();
    return sym(result) === 'True' ? ce.True : ce.False;
  }

  // Collect maxterms
  const maxterms = truthTableRows(expr, variables, false);
  if (maxterms === undefined) return null;

  if (maxterms.length === 0) return ce.True;
  if (maxterms.length === 1 << variables.length) return ce.False;

  // Get prime implicates
  const primeImplicates = quineMcCluskey(
    maxterms,
    variables.length,
    ce._deadlineFrame
  );

  // Find minimal cover
  const cover = findMinimalCover(primeImplicates, maxterms);

  // Convert to expression
  if (cover.length === 0) return ce.True;
  if (cover.length === 1) return qmTermToClause(cover[0], variables, ce);

  return ce._fn(
    'And',
    cover.map((term) => qmTermToClause(term, variables, ce))
  );
}

/**
 * Find which minterms a QM term covers.
 */
function getCoveredMinterms(term: QMTerm): number[] {
  const covered: number[] = [];

  // Each subset of the absent variables, from all of them to none
  for (let subset = term.dontCares; ; subset = (subset - 1) & term.dontCares) {
    covered.push(term.ones | subset);
    if (subset === 0) break;
  }

  return covered;
}

/**
 * A cover of `termsTocover` by prime implicants/implicates with the fewest
 * terms: the essential primes, then a greedy cover of the rest, then an
 * exact search (`exactCover()`) that replaces the greedy part when it finds
 * a smaller one. The search has a budget of nodes; past it, the best cover
 * found so far stays, which is never larger than the greedy one.
 */
export function findMinimalCover(
  primes: QMTerm[],
  termsTocover: number[]
): QMTerm[] {
  const uncovered = new Set(termsTocover);
  const cover: QMTerm[] = [];

  // First, find essential prime implicants
  // (those that are the only ones covering some minterm)
  const mintermToPrimes: Map<number, number[]> = new Map();

  for (const minterm of termsTocover) {
    mintermToPrimes.set(minterm, []);
  }

  // For each prime, the minterms to cover that it covers, and how many of
  // them are not covered yet.
  const coveredBy: number[][] = [];
  const uncoveredCount: number[] = [];
  for (let i = 0; i < primes.length; i++) {
    const covered = getCoveredMinterms(primes[i]).filter((m) =>
      mintermToPrimes.has(m)
    );
    for (const m of covered) mintermToPrimes.get(m)!.push(i);
    coveredBy.push(covered);
    uncoveredCount.push(covered.length);
  }

  const usedPrimes = new Set<number>();

  // Add a prime to the cover, and mark the minterms it covers as covered.
  // The counts are kept up to date here, so that the greedy choice below
  // does not count the uncovered minterms of each prime again at each step.
  const addToCover = (primeIndex: number): void => {
    usedPrimes.add(primeIndex);
    cover.push(primes[primeIndex]);
    for (const m of coveredBy[primeIndex]) {
      if (!uncovered.delete(m)) continue;
      for (const i of mintermToPrimes.get(m)!) uncoveredCount[i] -= 1;
    }
  };

  // Add essential prime implicants
  for (const [minterm, coveringPrimes] of mintermToPrimes) {
    if (coveringPrimes.length === 1 && uncovered.has(minterm)) {
      const primeIndex = coveringPrimes[0];
      if (!usedPrimes.has(primeIndex)) addToCover(primeIndex);
    }
  }

  // Greedy cover for remaining minterms
  const remaining = [...uncovered];
  const essentialCount = cover.length;
  const essential = new Set(usedPrimes);
  while (uncovered.size > 0) {
    let bestPrime = -1;
    let bestCount = 0;

    for (let i = 0; i < primes.length; i++) {
      if (usedPrimes.has(i)) continue;

      if (uncoveredCount[i] > bestCount) {
        bestCount = uncoveredCount[i];
        bestPrime = i;
      }
    }

    if (bestPrime === -1) break; // Should not happen if primes cover all minterms

    addToCover(bestPrime);
  }

  // The greedy part can have more terms than needed (CE-1858): search for a
  // smaller cover of the minterms that the essential primes leave.
  const greedy = cover.slice(essentialCount);
  if (greedy.length > 1) {
    const candidates = primes.filter((_, i) => !essential.has(i));
    const smaller = exactCover(candidates, remaining, greedy.length - 1);
    if (smaller !== undefined)
      return [...cover.slice(0, essentialCount), ...smaller];
  }

  return cover;
}

/** The number of nodes after which `exactCover()` stops searching. */
const EXACT_COVER_BUDGET = 20_000;

/**
 * A cover of the minterms `toCover` by at most `maxSize` of the `primes`,
 * the smallest that a branch-and-bound search finds within
 * `EXACT_COVER_BUDGET` nodes, or `undefined` when it finds none.
 *
 * At each node the search branches on the uncovered minterm that the
 * fewest primes cover, and cuts a branch whose size plus a lower bound (the
 * uncovered count over the largest cover of one prime) cannot beat the best
 * cover found.
 */
function exactCover(
  primes: readonly QMTerm[],
  toCover: readonly number[],
  maxSize: number
): QMTerm[] | undefined {
  const index = new Map(toCover.map((m, j) => [m, j]));
  // For each prime, the indices (in `toCover`) of the minterms it covers.
  const bits: number[][] = [];
  const kept: QMTerm[] = [];
  for (const prime of primes) {
    const covered = getCoveredMinterms(prime)
      .map((m) => index.get(m))
      .filter((j): j is number => j !== undefined);
    if (covered.length > 0) {
      bits.push(covered);
      kept.push(prime);
    }
  }
  if (kept.length === 0) return undefined;
  // For each minterm, the primes that cover it, largest cover first.
  const coveredBy: number[][] = toCover.map(() => []);
  for (let c = 0; c < kept.length; c++)
    for (const j of bits[c]) coveredBy[j].push(c);
  for (const list of coveredBy)
    list.sort((a, b) => bits[b].length - bits[a].length || a - b);
  const largest = Math.max(...bits.map((b) => b.length));

  const count = new Int32Array(toCover.length);
  let uncoveredCount = toCover.length;
  const chosen: number[] = [];
  let best: number[] | undefined;
  let bestSize = maxSize + 1;
  let nodes = 0;

  const search = (): void => {
    if (++nodes > EXACT_COVER_BUDGET) return;
    if (uncoveredCount === 0) {
      if (chosen.length < bestSize) {
        best = [...chosen];
        bestSize = chosen.length;
      }
      return;
    }
    if (chosen.length + Math.ceil(uncoveredCount / largest) >= bestSize) return;
    let pick = -1;
    for (let j = 0; j < toCover.length; j++)
      if (
        count[j] === 0 &&
        (pick < 0 || coveredBy[j].length < coveredBy[pick].length)
      )
        pick = j;
    for (const c of coveredBy[pick]) {
      for (const j of bits[c]) if (count[j]++ === 0) uncoveredCount -= 1;
      chosen.push(c);
      search();
      chosen.pop();
      for (const j of bits[c]) if (--count[j] === 0) uncoveredCount += 1;
      if (nodes > EXACT_COVER_BUDGET) return;
    }
  };
  search();
  return best?.map((c) => kept[c]);
}
