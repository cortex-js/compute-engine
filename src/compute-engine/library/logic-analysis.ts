import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import { asSmallInteger } from '../boxed-expression/numerics.js';
import { rangeCount } from '../numerics/range-count.js';
import {
  extractVariables,
  evaluateWithAssignment,
  generateAssignments,
} from '../symbolic/logic-utils.js';
import { isSymbol, isFunction, sym } from '../boxed-expression/type-guards.js';

/**
 * Quantifier domain helpers and boolean analysis functions.
 * Extracted from logic.ts for better code organization.
 */

/**
 * Result of extracting a finite domain from an Element expression.
 * - `status: 'success'` - Domain was successfully extracted
 * - `status: 'non-enumerable'` - Domain exists but cannot be enumerated (e.g., infinite set, unknown symbol,
 *   a condition that is neither `True` nor `False` at a value: reason `'undecided-condition'`,
 *   or an `Interval` read as a set of real numbers: reason `'real-interval'`)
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
    const verdict = sym(conditionExpr.subs({ [variable]: value }).evaluate());
    if (verdict === 'True') kept.push(value);
    else if (verdict !== 'False' && verdict !== 'Missing') return undefined;
  }
  return kept;
}

/**
 * Extract the finite domain from a quantifier's condition.
 * Supports:
 * - ["Element", "x", ["Set", 1, 2, 3]] → [1, 2, 3]
 * - ["Element", "x", ["Range", 1, 5]] → [1, 2, 3, 4, 5]
 * - ["Element", "x", ["Interval", 1, 5]] → [1, 2, 3, 4, 5] (integers only),
 *   when `intervals` is `'integers'`
 * - ["Element", "x", ["Set", 1, 2, 3], condition] → filtered values (EL-3)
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
 * values. A caller that does not read the values, or that evaluates the
 * domain itself, passes `false`, so that the domain is evaluated once.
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

  // Handle explicit sets: ["Set", 1, 2, 3]
  if (domain.operator === 'Set' || domain.operator === 'List') {
    const values = isFunction(domain) ? domain.ops : undefined;
    if (values && values.length <= 1000) {
      // EL-1: Special case for 2-element Lists with integer values
      // Treat [a, b] as Range(a, b) in Element context for Sum/Product
      // e.g., ["Element", "n", ["List", 1, 5]] iterates 1, 2, 3, 4, 5
      // A bound that is not an integer literal is evaluated, as in the
      // `Range` branch, so `[1, n]` with `n := 3` is the range 1..3, as
      // `[1, 3]` is.
      if (domain.operator === 'List' && values.length === 2) {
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
    if (
      domainValue &&
      domainValue.operator === 'Set' &&
      isFunction(domainValue)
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
    // Unknown symbol - could be a finite set, but we can't determine
    return {
      status: 'non-enumerable',
      variable,
      domain,
      reason: 'unknown-domain',
    };
  }

  // A call whose value is a finite collection (`Sort(L)`, `Reverse(L)`,
  // `Take(L, 2)`): its elements are the values. They are read from the
  // evaluated collection as they are, so a computed list of two integers is
  // not read as a range, as a written `[a, b]` is above. Only a pure call is
  // evaluated: the caller can still give up on the values (a condition or a
  // predicate that is not decided) and return the call as written, so the
  // effects of an impure call would run once more at the next evaluation. The
  // evaluation is synchronous, so a call with only an `evaluateAsync` handler
  // is not read. A view whose source has no value (`Take(L, 2)` with `L`
  // declared and not assigned) has a count and no elements: it is not
  // enumerated.
  if (
    evaluateCalls &&
    isFunction(domain) &&
    domain.isPure &&
    !domain.type.matches('number') &&
    !domain.type.matches('boolean')
  ) {
    const value = domain.evaluate();
    const count = value.count;
    if (
      value.isValid &&
      value.isFiniteCollection === true &&
      typeof count === 'number'
    ) {
      if (count > 1000)
        return {
          status: 'non-enumerable',
          variable,
          domain,
          reason: 'domain-too-large',
        };
      const values = [...value.each()];
      if (values.length === count) return successResult(values);
    }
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
    yield body.subs({ [variable]: value }).canonical.evaluate(evalOptions);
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
 * Uses brute-force enumeration of all possible truth assignments.
 * This has **O(2^n) time complexity** where n is the number of variables.
 *
 * ## Performance Characteristics
 *
 * | Variables | Assignments | Approximate Time |
 * |-----------|-------------|------------------|
 * | 10        | 1,024       | < 1ms            |
 * | 15        | 32,768      | ~10ms            |
 * | 20        | 1,048,576   | ~100ms-1s        |
 * | > 20      | (rejected)  | N/A              |
 *
 * ## Limits
 *
 * - **Maximum 20 variables**: Expressions with more than 20 distinct boolean
 *   variables will return the unevaluated `IsSatisfiable` expression rather
 *   than attempting evaluation (to prevent blocking the thread).
 * - **Propositional formulas only**: an expression that `extractVariables()`
 *   does not accept (it holds a comparison, a quantifier or a function call)
 *   returns the unevaluated `IsSatisfiable` expression.
 *
 * ## Future Improvements
 *
 * For better performance on larger expressions, a DPLL-based SAT solver
 * could be implemented. The current brute-force approach is suitable for
 * small expressions typically encountered in educational and verification
 * contexts.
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
  if (variables.length > 20) {
    // Too many variables, return undefined
    return ce._fn('IsSatisfiable', [expr]);
  }

  // Try all possible assignments
  for (const assignment of generateAssignments(variables)) {
    const result = evaluateWithAssignment(expr, assignment, ce);
    if (sym(result) === 'True') {
      return ce.True;
    }
  }

  return ce.False;
}

/**
 * Check if a boolean expression is a tautology.
 *
 * Returns `True` if the expression evaluates to true for all possible
 * assignments of truth values to variables, `False` otherwise.
 *
 * ## Algorithm
 *
 * Uses brute-force enumeration of all possible truth assignments.
 * This has **O(2^n) time complexity** where n is the number of variables.
 *
 * ## Performance Characteristics
 *
 * | Variables | Assignments | Approximate Time |
 * |-----------|-------------|------------------|
 * | 10        | 1,024       | < 1ms            |
 * | 15        | 32,768      | ~10ms            |
 * | 20        | 1,048,576   | ~100ms-1s        |
 * | > 20      | (rejected)  | N/A              |
 *
 * ## Limits
 *
 * - **Maximum 20 variables**: Expressions with more than 20 distinct boolean
 *   variables will return the unevaluated `IsTautology` expression rather
 *   than attempting evaluation (to prevent blocking the thread).
 * - **Propositional formulas only**: an expression that `extractVariables()`
 *   does not accept (it holds a comparison, a quantifier or a function call)
 *   returns the unevaluated `IsTautology` expression.
 *
 * ## Future Improvements
 *
 * For better performance on larger expressions, a DPLL-based approach
 * (checking unsatisfiability of the negation) could be implemented.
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
  if (variables.length > 20) {
    // Too many variables, return undefined
    return ce._fn('IsTautology', [expr]);
  }

  // Check all possible assignments
  for (const assignment of generateAssignments(variables)) {
    const result = evaluateWithAssignment(expr, assignment, ce);
    if (sym(result) !== 'True') {
      return ce.False;
    }
  }

  return ce.True;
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
 * Generates all 2^n possible truth assignments and evaluates the expression
 * for each. This has **O(2^n) time and space complexity**.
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
 *   returns the unevaluated `TruthTable` expression.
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

  const rows: Expression[] = [];

  // Header row: variable names + "Result"
  const header = ce._fn('List', [
    ...variables.map((v) => ce.string(v)),
    ce.string('Result'),
  ]);
  rows.push(header);

  // Generate all rows
  for (const assignment of generateAssignments(variables)) {
    const result = evaluateWithAssignment(expr, assignment, ce);
    const row = ce._fn('List', [
      ...variables.map((v) => (assignment[v] ? ce.True : ce.False)),
      result,
    ]);
    rows.push(row);
  }

  return ce._fn('List', rows);
}

//
// =============================================================================
// Quine-McCluskey Algorithm for Prime Implicants/Implicates
// =============================================================================
//

/**
 * Represents a term in the Quine-McCluskey algorithm.
 * Each position is 0 (false), 1 (true), or -1 (don't care).
 */
type QMTerm = number[];

/**
 * Convert an integer minterm to a QM term representation.
 */
function mintermToQMTerm(minterm: number, numVars: number): QMTerm {
  const term: QMTerm = [];
  for (let i = numVars - 1; i >= 0; i--) {
    term.push((minterm >> i) & 1);
  }
  return term;
}

/**
 * Count the number of 1s in a QM term (ignoring don't cares).
 */
function countOnes(term: QMTerm): number {
  return term.filter((x) => x === 1).length;
}

/**
 * Check if two terms can be combined (differ in exactly one position,
 * ignoring don't cares which must match).
 * Returns the differing position index, or -1 if cannot combine.
 */
function canCombine(term1: QMTerm, term2: QMTerm): number {
  let diffPos = -1;
  for (let i = 0; i < term1.length; i++) {
    // Don't cares must match
    if (term1[i] === -1 || term2[i] === -1) {
      if (term1[i] !== term2[i]) return -1;
    } else if (term1[i] !== term2[i]) {
      if (diffPos !== -1) return -1; // More than one difference
      diffPos = i;
    }
  }
  return diffPos;
}

/**
 * Combine two terms at the given position, replacing the difference with don't care.
 */
function combineTerms(term1: QMTerm, diffPos: number): QMTerm {
  const result = [...term1];
  result[diffPos] = -1;
  return result;
}

/**
 * Convert a QM term to a string for comparison/deduplication.
 */
function termToString(term: QMTerm): string {
  return term.map((x) => (x === -1 ? '-' : x.toString())).join('');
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
 * ## Performance Characteristics
 *
 * | Variables | Max Minterms | Approximate Time |
 * |-----------|--------------|------------------|
 * | 5         | 32           | < 1ms            |
 * | 8         | 256          | ~10ms            |
 * | 10        | 1,024        | ~100ms           |
 * | > 12      | (rejected)   | N/A              |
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
  const minterms: number[] = [];
  let index = 0;
  for (const assignment of generateAssignments(variables)) {
    const result = evaluateWithAssignment(expr, assignment, ce);
    if (sym(result) === 'True') {
      minterms.push(index);
    }
    index++;
  }

  // Handle edge cases
  if (minterms.length === 0) {
    return []; // Contradiction - no prime implicants
  }
  if (minterms.length === 1 << variables.length) {
    return [ce.True]; // Tautology - True is the only prime implicant
  }

  // Run Quine-McCluskey
  const primeImplicants = quineMcCluskey(minterms, variables.length);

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
  const maxterms: number[] = [];
  let index = 0;
  for (const assignment of generateAssignments(variables)) {
    const result = evaluateWithAssignment(expr, assignment, ce);
    if (sym(result) === 'False') {
      maxterms.push(index);
    }
    index++;
  }

  // Handle edge cases
  if (maxterms.length === 0) {
    return []; // Tautology - no prime implicates
  }
  if (maxterms.length === 1 << variables.length) {
    return [ce.False]; // Contradiction
  }

  // Run Quine-McCluskey on maxterms
  const primeImplicateTerms = quineMcCluskey(maxterms, variables.length);

  // Convert QM terms to clauses (Or expressions)
  // For maxterms, a 0 means the variable should be true in the clause (positive literal)
  // and a 1 means the variable should be negated in the clause
  return primeImplicateTerms.map((term) => qmTermToClause(term, variables, ce));
}

/**
 * Core Quine-McCluskey algorithm.
 * Takes a list of minterms (as integers) and returns prime implicants as QM terms.
 */
function quineMcCluskey(minterms: number[], numVars: number): QMTerm[] {
  // Convert minterms to QM terms
  let currentTerms: Map<string, { term: QMTerm; combined: boolean }> =
    new Map();

  for (const minterm of minterms) {
    const term = mintermToQMTerm(minterm, numVars);
    currentTerms.set(termToString(term), { term, combined: false });
  }

  const primeImplicants: QMTerm[] = [];

  // Iterate until no more combinations
  while (currentTerms.size > 0) {
    const nextTerms: Map<string, { term: QMTerm; combined: boolean }> =
      new Map();

    // Group terms by number of 1s
    const groups: Map<number, Array<{ key: string; term: QMTerm }>> = new Map();
    for (const [key, { term }] of currentTerms) {
      const ones = countOnes(term);
      if (!groups.has(ones)) {
        groups.set(ones, []);
      }
      groups.get(ones)!.push({ key, term });
    }

    // Try to combine adjacent groups (differ by one 1)
    const sortedGroupKeys = Array.from(groups.keys()).sort((a, b) => a - b);

    for (let i = 0; i < sortedGroupKeys.length - 1; i++) {
      const group1 = groups.get(sortedGroupKeys[i])!;
      const group2 = groups.get(sortedGroupKeys[i + 1])!;

      for (const { key: key1, term: term1 } of group1) {
        for (const { key: key2, term: term2 } of group2) {
          const diffPos = canCombine(term1, term2);
          if (diffPos !== -1) {
            // Mark both as combined
            const entry1 = currentTerms.get(key1)!;
            const entry2 = currentTerms.get(key2)!;
            entry1.combined = true;
            entry2.combined = true;

            // Create combined term
            const newTerm = combineTerms(term1, diffPos);
            const newKey = termToString(newTerm);
            if (!nextTerms.has(newKey)) {
              nextTerms.set(newKey, { term: newTerm, combined: false });
            }
          }
        }
      }
    }

    // Collect uncombined terms as prime implicants
    for (const { term, combined } of currentTerms.values()) {
      if (!combined) {
        primeImplicants.push(term);
      }
    }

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

  for (let i = 0; i < term.length; i++) {
    if (term[i] === 1) {
      // Variable is true
      literals.push(ce.symbol(variables[i]));
    } else if (term[i] === 0) {
      // Variable is false (negated)
      literals.push(ce._fn('Not', [ce.symbol(variables[i])]));
    }
    // Don't care (-1) is omitted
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

  for (let i = 0; i < term.length; i++) {
    if (term[i] === 0) {
      // Variable should be true in clause (positive literal)
      literals.push(ce.symbol(variables[i]));
    } else if (term[i] === 1) {
      // Variable should be negated in clause
      literals.push(ce._fn('Not', [ce.symbol(variables[i])]));
    }
    // Don't care (-1) is omitted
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
  const minterms: number[] = [];
  let index = 0;
  for (const assignment of generateAssignments(variables)) {
    const result = evaluateWithAssignment(expr, assignment, ce);
    if (sym(result) === 'True') {
      minterms.push(index);
    }
    index++;
  }

  if (minterms.length === 0) return ce.False;
  if (minterms.length === 1 << variables.length) return ce.True;

  // Get prime implicants
  const primeImplicants = quineMcCluskey(minterms, variables.length);

  // Find minimal cover using greedy algorithm
  const cover = findMinimalCover(primeImplicants, minterms, variables.length);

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
  const maxterms: number[] = [];
  let index = 0;
  for (const assignment of generateAssignments(variables)) {
    const result = evaluateWithAssignment(expr, assignment, ce);
    if (sym(result) === 'False') {
      maxterms.push(index);
    }
    index++;
  }

  if (maxterms.length === 0) return ce.True;
  if (maxterms.length === 1 << variables.length) return ce.False;

  // Get prime implicates
  const primeImplicates = quineMcCluskey(maxterms, variables.length);

  // Find minimal cover
  const cover = findMinimalCover(primeImplicates, maxterms, variables.length);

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
function getCoveredMinterms(term: QMTerm, numVars: number): number[] {
  const covered: number[] = [];
  const dontCarePositions: number[] = [];

  for (let i = 0; i < term.length; i++) {
    if (term[i] === -1) {
      dontCarePositions.push(i);
    }
  }

  // Generate all combinations for don't care positions
  const numDontCares = dontCarePositions.length;
  const numCombinations = 1 << numDontCares;

  for (let combo = 0; combo < numCombinations; combo++) {
    let minterm = 0;
    for (let i = 0; i < numVars; i++) {
      const dcIndex = dontCarePositions.indexOf(i);
      let bit: number;
      if (dcIndex !== -1) {
        bit = (combo >> (numDontCares - 1 - dcIndex)) & 1;
      } else {
        bit = term[i];
      }
      minterm = (minterm << 1) | bit;
    }
    covered.push(minterm);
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
function findMinimalCover(
  primes: QMTerm[],
  termsTocover: number[],
  numVars: number
): QMTerm[] {
  const uncovered = new Set(termsTocover);
  const cover: QMTerm[] = [];

  // First, find essential prime implicants
  // (those that are the only ones covering some minterm)
  const mintermToPrimes: Map<number, number[]> = new Map();

  for (const minterm of termsTocover) {
    mintermToPrimes.set(minterm, []);
  }

  for (let i = 0; i < primes.length; i++) {
    const covered = getCoveredMinterms(primes[i], numVars);
    for (const m of covered) {
      if (mintermToPrimes.has(m)) {
        mintermToPrimes.get(m)!.push(i);
      }
    }
  }

  // Add essential prime implicants
  const usedPrimes = new Set<number>();

  for (const [minterm, coveringPrimes] of mintermToPrimes) {
    if (coveringPrimes.length === 1 && uncovered.has(minterm)) {
      const primeIndex = coveringPrimes[0];
      if (!usedPrimes.has(primeIndex)) {
        usedPrimes.add(primeIndex);
        cover.push(primes[primeIndex]);
        // Mark all minterms covered by this prime as covered
        const coveredByPrime = getCoveredMinterms(primes[primeIndex], numVars);
        for (const m of coveredByPrime) {
          uncovered.delete(m);
        }
      }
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

      const covered = getCoveredMinterms(primes[i], numVars);
      const count = covered.filter((m) => uncovered.has(m)).length;

      if (count > bestCount) {
        bestCount = count;
        bestPrime = i;
      }
    }

    if (bestPrime === -1) break; // Should not happen if primes cover all minterms

    usedPrimes.add(bestPrime);
    cover.push(primes[bestPrime]);

    const coveredByPrime = getCoveredMinterms(primes[bestPrime], numVars);
    for (const m of coveredByPrime) {
      uncovered.delete(m);
    }
  }

  // The greedy part can have more terms than needed (CE-1858): search for a
  // smaller cover of the minterms that the essential primes leave.
  const greedy = cover.slice(essentialCount);
  if (greedy.length > 1) {
    const candidates = primes.filter((_, i) => !essential.has(i));
    const smaller = exactCover(
      candidates,
      remaining,
      numVars,
      greedy.length - 1
    );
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
  numVars: number,
  maxSize: number
): QMTerm[] | undefined {
  const index = new Map(toCover.map((m, j) => [m, j]));
  // For each prime, the indices (in `toCover`) of the minterms it covers.
  const bits: number[][] = [];
  const kept: QMTerm[] = [];
  for (const prime of primes) {
    const covered = getCoveredMinterms(prime, numVars)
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
