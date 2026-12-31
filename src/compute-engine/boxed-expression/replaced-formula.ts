import type { Expression } from '../global-types.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { withHiddenValues } from './hidden-values.js';
import {
  isConstructedQuotation,
  isFormulaHead,
  isQuotedOperand,
} from './quotation.js';
import { isDictionary, isFunction, isSymbol } from './type-guards.js';
import { formulaSymbols, withValueShield } from './utils.js';

/**
 * The value `after`, made from the evaluated value `before` by the replacement
 * of a variable that leaves its scope (a loop index, a local) with its value,
 * evaluated again in each part that the replacement changed.
 *
 * The value of `D` or `Limit` keeps the coefficients of its formula as symbols:
 * the element of `[D(k*sin(r), r) for k in 0..1]` is `k * cos(r)`, and the
 * replacement alone gives `0cos(r)`. The names of the part have no value while
 * it is evaluated, because they are symbols of the formula: with `r = 3`, the
 * derivative `2r` stays `2r`.
 *
 * A calculus operator or a solver that gave no closed form while the variable
 * was a symbol can have one for its value: `Integrate(At([1, r^2], i), r)` is
 * `r^3 / 3` once `i` is 2. It is evaluated again too. Its handler reads the
 * values of its bounds, as in the first evaluation (`inFormulaCaller()`). A part
 * that holds such operators is evaluated only when it helps
 * (`computesFormulas()`).
 *
 * A list, a tuple or a dictionary is evaluated part by part. The branches of
 * an `If` or a `Which` with a condition that is not decided are evaluated too
 * (`foldBranches()`). These parts are not evaluated again:
 * - A function literal, a quotation and a lazy collection, which run later.
 * - A part with an effect, which would happen twice.
 * - A part that holds a calculus operator or a solver over the call of a
 *   function literal (`holdsLiteralCall()`).
 */
export function foldReplacedValue(
  before: Expression,
  after: Expression
): Expression {
  // A part can occur many times in a value: each pair is folded once.
  const memo = new Map<Expression, Map<Expression, Expression>>();
  const fold = (before: Expression, after: Expression): Expression => {
    if (after === before) return after;
    let results = memo.get(after);
    if (results === undefined) memo.set(after, (results = new Map()));
    let result = results.get(before);
    if (result === undefined) {
      result = foldPart(before, after, fold);
      results.set(before, result);
    }
    return result;
  };
  return fold(before, after);
}

function foldPart(
  before: Expression,
  after: Expression,
  fold: (before: Expression, after: Expression) => Expression
): Expression {
  const ce = after.engine;

  if (isDictionary(after)) {
    if (!isDictionary(before)) return after;
    const keys = after.keys;
    const values = keys.map((key) => after.get(key)!);
    const folded = values.map((value, i) => {
      const old = before.get(keys[i]);
      return old === undefined ? value : fold(old, value);
    });
    if (folded.every((value, i) => value === values[i])) return after;
    return ce.function(
      'Dictionary',
      keys.map((key, i) =>
        ce.function('KeyValuePair', [ce.string(key), folded[i]])
      )
    );
  }

  if (
    !isFunction(after) ||
    after.operator === 'Function' ||
    after.isLazyCollection ||
    isConstructedQuotation(after) ||
    after._isValueData()
  )
    return after;

  if (after.operator === 'List' || after.operator === 'Tuple') {
    if (!isFunction(before, after.operator) || before.nops !== after.nops)
      return after;
    const olds = before.ops;
    const folded = after.ops.map((op, i) => fold(olds[i], op));
    if (folded.every((op, i) => op === after.ops[i])) return after;
    return ce.function(after.operator, folded);
  }

  if (!after.isValid || !after.isPure) return after;
  const definitions = assignedDefinitions(after);
  const evaluate = () =>
    computesFormulas(before, after)
      ? foldBranches(before, after.evaluate())
      : after;
  return withValueShield(
    ce,
    formulaSymbols(after),
    () => {
      if (definitions.length === 0) return evaluate();
      return withHiddenValues(
        definitions,
        () => ce._withValueShieldKey(evaluate),
        'formula'
      );
    },
    'formula'
  );
}

/**
 * Whether to evaluate the part `after`: it holds no calculus operator and no
 * solver, or one that the replacement changed gives a value now. Only the
 * operators that the replacement changed are tried, because an attempt can be
 * long: with `f(n) = { let k = n; integrate(g(k*x), x) + f(n - 1) }`, the sum
 * holds the integrals of all the inner calls, and only one of them is new.
 *
 * When one gives a value, the evaluation of the part tries the others again.
 * An operator that only the inserted value holds was tried when that value was
 * computed: `k*cos(r)` with an integral for `k` is kept.
 *
 * An operator in a function literal, in a quotation or in a branch does not
 * count, because the evaluation of the part does not run it. The function of
 * an `EvaluateAt` is run: `EvaluateAt(r ↦ Integrate(g, r), 7)` is the integral
 * at the value 7 of its variable.
 */
function computesFormulas(before: Expression, after: Expression): boolean {
  if (!holdsFormulaOperator(after)) return true;
  const unchanged = new Set<Expression>();
  visitParts(before, (e) => {
    if (isFunction(e) && isFormulaHead(e.operator)) unchanged.add(e);
    return false;
  });
  if (unchanged.size === 0) return false;
  // Also in a branch: the evaluation can select it, and nothing tells before it.
  if (
    visitParts(
      after,
      (e) => isFunction(e) && isFormulaHead(e.operator) && holdsLiteralCall(e)
    )
  )
    return false;

  let isDecided = false;
  const changed: Expression[] = [];
  const visited = new Set<Expression>();
  const pending = [after];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (visited.has(e)) continue;
    visited.add(e);
    if (isDictionary(e)) pending.push(...e.values);
    if (
      !isFunction(e) ||
      e.operator === 'Function' ||
      e._numericStore !== undefined ||
      isConstructedQuotation(e)
    )
      continue;
    if (isFormulaHead(e.operator)) {
      if (!unchanged.has(e)) changed.push(e);
      continue;
    }
    if (isLibraryOperator(e, 'EvaluateAt') && isFunction(e.op1, 'Function')) {
      pending.push(e.op1.op1, ...e.ops.slice(1));
      continue;
    }
    if (!isConditional(e)) pending.push(...e.ops);
    else if (holdsFormulaOperator(e.op1)) pending.push(e.op1);
    else {
      // The replacement can decide the first condition. The evaluation then
      // runs the operands that the condition selects. It does not run the
      // operands after a condition that is not decided.
      const condition = e.op1.evaluate();
      isDecided ||= isSymbol(condition, 'True') || isSymbol(condition, 'False');
    }
  }
  if (isDecided) return true;
  // The evaluation of the part is the attempt when the part is the operator.
  if (changed[0] === after) return true;
  return changed.some((e) => !e.evaluate().isSame(e));
}

/** Whether `expr` holds a calculus operator or a solver, at any depth. */
function holdsFormulaOperator(expr: Expression): boolean {
  return visitParts(expr, (e) => isFunction(e) && isFormulaHead(e.operator));
}

/**
 * Whether `expr` holds the call of a function literal that was not made. The
 * evaluation of a calculus operator leaves such a call in its formula when it
 * cannot tell the variable of the operator from a name of the function: with
 * `f = z => { let w = z; t => t*w }`, `integrate(f(x)(3), x)` stays. The
 * replacement of the locals of the function removes the names that show it, and
 * the integral would be `3z * x`.
 */
function holdsLiteralCall(expr: Expression): boolean {
  return visitParts(
    expr,
    (e) => isFunction(e, 'Apply') && isFunction(e.op1, 'Function')
  );
}

/**
 * The evaluated value `value` with the branches of each `If` and `Which` that
 * it still holds evaluated. The evaluation of a conditional whose condition is
 * not decided keeps the branches as they are: with `k = 0`, the derivative of
 * `if r > 0 {k*sin(r)} else {k*r}` would show `0cos(r)`.
 *
 * These branches are kept:
 * - A branch of `before`: the replacement did not change it.
 * - A branch that a program wrote as a block, and a branch that can call a
 *   function of the program or of the host, or that iterates
 *   (`callsOrIterates()`). With no decided condition to stop it, a recursive
 *   function does not end, and a long iteration runs for nothing.
 * - A branch that holds a calculus operator or a solver: it is computed, with
 *   the value that its variable then has, when the condition is decided.
 * - A branch whose value is an error: the condition can exclude it.
 */
function foldBranches(before: Expression, value: Expression): Expression {
  if (!value.has(['If', 'Which'])) return value;
  const unchanged = conditionalBranches(before);
  const memo = new Map<Expression, Expression>();

  const foldBranch = (branch: Expression): Expression => {
    if (
      unchanged.has(branch) ||
      isFunction(branch, 'Block') ||
      // Binding a read in a held operand does not select its branch.
      (isFunction(branch) &&
        branch.operatorDefinition?.lazy &&
        branch.ops.some((op) => !op.isCanonical)) ||
      holdsFormulaOperator(branch) ||
      callsOrIterates(branch)
    )
      return branch;
    const result = branch.evaluate();
    return result.isValid ? fold(result) : branch;
  };

  const fold = (e: Expression): Expression => {
    if (
      !isFunction(e) ||
      e.operator === 'Function' ||
      e.operator === 'Block' ||
      e.isScoped ||
      e.isLazyCollection ||
      e._numericStore !== undefined ||
      e._isValueData()
    )
      return e;
    let result = memo.get(e);
    if (result === undefined) {
      const conditional = isConditional(e);
      const ops = e.ops.map((op, i) => {
        if (conditional) return isBranch(e, i) ? foldBranch(op) : op;
        return isQuotedOperand(e.operator, i) ? op : fold(op);
      });
      result = ops.every((op, i) => op === e.ops[i])
        ? e
        : e.engine.function(e.operator, ops);
      memo.set(e, result);
    }
    return result;
  };
  return fold(value);
}

function isConditional(e: Expression): boolean {
  return isLibraryOperator(e, 'If') || isLibraryOperator(e, 'Which');
}

/** Whether the operand `i` of the conditional `e` is a branch. The operands of
 * a `Which` are pairs of a condition and a branch. */
function isBranch(e: Expression, i: number): boolean {
  return e.operator === 'Which' ? i % 2 === 1 : i > 0;
}

/** The branches of the conditionals of `expr`, at any depth. */
function conditionalBranches(expr: Expression): Set<Expression> {
  const branches = new Set<Expression>();
  visitParts(expr, (e) => {
    if (isFunction(e) && isConditional(e))
      e.ops.forEach((op, i) => {
        if (isBranch(e, i)) branches.add(op);
      });
    return false;
  });
  return branches;
}

/** Whether the evaluation of `expr` can call a function that the program or
 * the host defined, or can iterate (a function literal, a sum, a range). A
 * function with no definition (`h(x)` with `h` not declared) computes
 * nothing. */
export function callsOrIterates(expr: Expression): boolean {
  return visitParts(expr, (e) => {
    if (!isFunction(e) && !isSymbol(e)) return false;
    if (
      isFunction(e) &&
      (e.operator === 'Function' ||
        e.isLazyCollection ||
        // A finite `Repeat` is not a lazy collection, whatever its length.
        e.operator === 'Repeat' ||
        // A block has a scope and does not iterate; a loop in it does.
        (e.isScoped && e.operator !== 'Block'))
    )
      return true;
    if (e.valueDefinition?.value?.type.matches('function')) return true;
    const def = e.operatorDefinition;
    if (def === undefined) return false;
    const name = isSymbol(e) ? e.symbol : e.operator;
    const library = e.engine.contextStack[0]?.lexicalScope.bindings.get(name);
    // The operators of a library of the host are in the same scope.
    if (
      library !== undefined &&
      'operator' in library &&
      library.operator === def &&
      !e.engine._customLibraryOperators.has(name)
    )
      return false;
    return def.evaluate !== undefined || def.evaluateAsync !== undefined;
  });
}

/** Call `visit` once for each part of `expr`, until it returns `true`. */
function visitParts(
  expr: Expression,
  visit: (e: Expression) => boolean
): boolean {
  const visited = new Set<Expression>();
  const pending = [expr];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (visited.has(e)) continue;
    visited.add(e);
    if (visit(e)) return true;
    if (isDictionary(e)) pending.push(...e.values);
    else if (isFunction(e) && e._numericStore === undefined)
      pending.push(...e.ops);
  }
  return false;
}

/**
 * The definitions with an assigned value that the symbols of `expr` are bound
 * to.
 *
 * `withValueShield()` finds a definition by name, from the current scope. A
 * symbol of a formula that another function made can be bound to a global that
 * a parameter or a local of the current scope shadows.
 */
function assignedDefinitions(expr: Expression): object[] {
  const definitions = new Set<object>();
  const visited = new Set<Expression>();
  const pending = [expr];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (visited.has(e)) continue;
    visited.add(e);
    if (isSymbol(e)) {
      const def = e.valueDefinition;
      // A library constant (`Pi`) keeps its value, and so does a function,
      // as in `withValueShield()`.
      if (
        def !== undefined &&
        !def._hasValueProvider &&
        !isLibraryDefinition(e, def) &&
        def.value !== undefined &&
        !def.value.type.matches('function')
      )
        definitions.add(def);
    } else if (isDictionary(e)) pending.push(...e.values);
    else if (isFunction(e) && e._numericStore === undefined)
      pending.push(...e.ops);
  }
  return [...definitions];
}

function isLibraryDefinition(e: Expression, def: object): boolean {
  if (!isSymbol(e)) return false;
  const library = e.engine.contextStack[0]?.lexicalScope.bindings.get(e.symbol);
  return library !== undefined && 'value' in library && library.value === def;
}
