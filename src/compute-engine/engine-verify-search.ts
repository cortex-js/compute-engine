import type {
  Expression,
  IComputeEngine,
  VerifyResult,
} from './global-types.js';

import { isFunction, isSymbol } from './boxed-expression/type-guards.js';
import { isExactRationalLiteral } from './boxed-expression/arithmetic-mul-div.js';
import { asRational } from './boxed-expression/numerics.js';
import { contextAssumptions } from './boxed-expression/constraint-subject.js';
import { isTransitivelyPure } from './boxed-expression/transitive-purity.js';
import { isShadowedSymbol } from './library-shadowing.js';
import { throwIfCallerCancellation } from '../common/interruptible.js';
import { add, neg } from './numerics/rationals.js';

import { boxPredicate, verify } from './engine-assumptions.js';

/**
 * The candidate values of a free variable, in the order they are tried. All
 * are exact. A candidate is used for a variable only when it is a member of
 * the variable's type, so a variable of type `integer` gets the integers of
 * the list and a ranged type gets the values inside its range.
 */
const CANDIDATES: ReadonlyArray<number | [number, number]> = [
  0,
  1,
  -1,
  2,
  -2,
  [1, 2],
  [-1, 2],
  3,
  -3,
  [3, 2],
  [-3, 2],
  [1, 3],
  [-1, 3],
  5,
  -5,
  10,
  -10,
  [1, 10],
  [-1, 10],
  100,
  -100,
];

/** The most points the search examines, whatever the number of variables. */
const MAX_POINTS = 64;

/** The step budget of the whole search (`ce._withBudget`). The points are
 * tried in a fixed order and the first counterexample and the first example
 * are reported, so a limit that ends the search early can only leave a point
 * out, never report another one. */
export const SEARCH_STEPS = 200_000;

/** A wall-clock limit, a guard against a hang in code that does not count
 * steps. It can end the search before the step budget does, on a slow
 * machine, with the effect described at `SEARCH_STEPS`. */
const SEARCH_MS = 2_000;

const SEARCH_SPAN = 'verify:search';

/**
 * `ce.verify()`: the answer of `verify()` and, when it is `undefined`, a
 * counterexample and an example found at exact points.
 *
 * `value` is exactly what `verify()` returns: the search never changes it.
 */
export function verifyWithEvidence(
  ce: IComputeEngine,
  query: Expression | string
): VerifyResult {
  const value = verify(ce, query);
  // A re-entrant call inside a `verify()` returns `undefined` by design, and
  // gets no search either.
  if (value !== undefined || ce._isVerifying) return { value };

  const predicate = boxPredicate(ce, query, 'verify').canonical;
  const evidence = searchEvidence(ce, predicate);
  return { value, ...evidence };
}

/**
 * Look for a point where `predicate` is exactly `False` (a counterexample)
 * and one where it is exactly `True` (an example).
 *
 * The points give each free variable a value of `CANDIDATES` that is a
 * member of its type. A point is kept only when every assumption about the
 * variables holds there exactly. The predicate is decided at a kept point by
 * `decideExactly()`: a relation is decided only between exact rational
 * numbers, so no floating-point comparison is evidence.
 */
function searchEvidence(
  ce: IComputeEngine,
  predicate: Expression
): Pick<VerifyResult, 'counterexample' | 'example'> {
  const vars = [...predicate.unknowns];
  if (vars.length === 0) return {};

  // The values of each variable that are members of its type. The type is
  // read from the occurrences of the variable in the predicate, which keep
  // the binding they were boxed with, as `verify()` does. A variable of a
  // type that is not numeric gets no search. A variable of type `unknown`
  // (one that is not declared) admits every value, numbers included. A
  // candidate is used only when its type is a subtype of the variable's, so
  // a ranged type that holds no such candidate gets no evidence.
  const values: Expression[][] = [];
  for (const name of vars) {
    const types = symbolTypes(predicate, name);
    if (types.length === 0) types.push(ce.symbol(name).type);
    if (types.some((t) => !t.isUnknown && !t.matches('number'))) return {};
    const members = CANDIDATES.map((c) => ce.number(c)).filter((c) =>
      types.every((t) => c.type.matches(t))
    );
    if (members.length === 0) return {};
    values.push(members);
  }

  // The assumptions that mention a variable of the predicate. An assumption
  // about other symbols only does not constrain the point.
  const facts: { fact: Expression; truth: boolean }[] = [];
  for (const [fact, records] of contextAssumptions(ce)) {
    if (!fact.unknowns.some((name) => vars.includes(name))) continue;
    for (const record of records) facts.push({ fact, truth: record.truth });
  }

  // An evaluation at a point must give the same value at a replay and run no
  // side effect: the predicate and the assumptions it is checked against
  // must be transitively pure (`Random`, a stateful handler).
  const visited = new Set<unknown>();
  if (
    !isTransitivelyPure(predicate, visited) ||
    !facts.every((f) => isTransitivelyPure(f.fact, visited))
  )
    return {};

  let counterexample: Record<string, Expression> | undefined;
  let example: Record<string, Expression> | undefined;

  const search = () => {
    for (const indices of indexTuples(
      values.map((v) => v.length),
      MAX_POINTS
    )) {
      const point: Record<string, Expression> = {};
      vars.forEach((name, i) => (point[name] = values[i][indices[i]]));

      let result: boolean | undefined;
      try {
        if (!facts.every((f) => decideExactly(f.fact, point) === f.truth))
          continue;
        result = decideExactly(predicate, point);
      } catch (e) {
        // A cancellation ends the search; any other error at a point is no
        // evidence there.
        if (e instanceof Error && e.name === 'CancellationError') throw e;
        continue;
      }

      if (result === false && counterexample === undefined)
        counterexample = point;
      else if (result === true && example === undefined) example = point;
      if (counterexample !== undefined && example !== undefined) return;
    }
  };

  try {
    ce._withBudget(
      { steps: SEARCH_STEPS, ms: SEARCH_MS, label: SEARCH_SPAN },
      search
    );
  } catch (e) {
    // This runs after the span has closed, so `ce._deadlineFrame` is the
    // frame of the caller: the expiry of an enclosing span is thrown again.
    throwIfCallerCancellation(e, ce._deadlineFrame);
    if (!(e instanceof Error && e.name === 'CancellationError')) throw e;
    // The search's own budget is spent: keep what it found.
  }

  return {
    ...(counterexample !== undefined ? { counterexample } : {}),
    ...(example !== undefined ? { example } : {}),
  };
}

/** The types of the occurrences of the symbol `name` in `expr`. */
function symbolTypes(
  expr: Expression,
  name: string
): Array<Expression['type']> {
  const types: Array<Expression['type']> = [];
  const visit = (e: Expression) => {
    if (isSymbol(e)) {
      if (e.symbol === name) types.push(e.type);
    } else if (isFunction(e)) for (const op of e.ops) visit(op);
  };
  visit(expr);
  return types;
}

/**
 * The tuples of indices into lists of the given lengths, in the order of
 * the sum of their indices, then lexicographically, at most `max` of them.
 * Each variable varies on its own, not only along the diagonal.
 */
function* indexTuples(
  lengths: ReadonlyArray<number>,
  max: number
): Generator<number[]> {
  const maxSum = lengths.reduce((acc, n) => acc + n - 1, 0);
  let count = 0;
  for (let sum = 0; sum <= maxSum; sum++) {
    for (const tuple of tuplesWithSum(lengths, 0, sum)) {
      yield tuple;
      count += 1;
      if (count >= max) return;
    }
  }
}

function* tuplesWithSum(
  lengths: ReadonlyArray<number>,
  start: number,
  sum: number
): Generator<number[]> {
  if (start === lengths.length - 1) {
    if (sum < lengths[start]) yield [sum];
    return;
  }
  for (let i = 0; i <= Math.min(sum, lengths[start] - 1); i++)
    for (const rest of tuplesWithSum(lengths, start + 1, sum - i))
      yield [i, ...rest];
}

/**
 * The named sets whose membership of an exact rational `decideExactly()`
 * decides, with the test it uses. The engine decides the membership of an
 * exact rational in each of them exactly, with the same result.
 */
const NAMED_SETS: Readonly<
  Record<string, (r: [number, number] | [bigint, bigint]) => boolean>
> = {
  Numbers: () => true,
  ComplexNumbers: () => true,
  ExtendedComplexNumbers: () => true,
  RealNumbers: () => true,
  ExtendedRealNumbers: () => true,
  RationalNumbers: () => true,
  Integers: (r) => isIntegerRational(r),
  PositiveIntegers: (r) => isIntegerRational(r) && rationalSign(r) > 0,
  NegativeIntegers: (r) => isIntegerRational(r) && rationalSign(r) < 0,
  NonNegativeIntegers: (r) => isIntegerRational(r) && rationalSign(r) >= 0,
  NonPositiveIntegers: (r) => isIntegerRational(r) && rationalSign(r) <= 0,
  PositiveNumbers: (r) => rationalSign(r) > 0,
  NegativeNumbers: (r) => rationalSign(r) < 0,
  NonNegativeNumbers: (r) => rationalSign(r) >= 0,
  NonPositiveNumbers: (r) => rationalSign(r) <= 0,
};

function isIntegerRational(r: [number, number] | [bigint, bigint]): boolean {
  return BigInt(r[0]) % BigInt(r[1]) === BigInt(0);
}

const RELATIONS = new Set([
  'Equal',
  'NotEqual',
  'Less',
  'LessEqual',
  'Greater',
  'GreaterEqual',
]);

/**
 * The truth value of `expr` with the values of `point` substituted, decided
 * without a floating-point comparison, or `undefined` when it is not decided
 * that way.
 *
 * A relation is decided only when each of its operands evaluates (exactly,
 * with `evaluate()`) to an exact rational number literal; the comparison is
 * then made in exact rational arithmetic. `Element` and `NotElement` are
 * decided when the element evaluates to an exact rational number literal and
 * the set is one of `NAMED_SETS`, bound to its standard-library definition. The logical connectives combine their
 * operands with the Kleene rule. Every other form is `undefined`.
 */
function decideExactly(
  expr: Expression,
  point: Record<string, Expression>
): boolean | undefined {
  if (isSymbol(expr)) {
    if (expr.symbol === 'True') return true;
    if (expr.symbol === 'False') return false;
    return undefined;
  }
  if (!isFunction(expr)) return undefined;

  const op = expr.operator;

  if (RELATIONS.has(op)) {
    if (expr.nops < 2) return undefined;
    const signs: Array<-1 | 0 | 1> = [];
    let previous: ReturnType<typeof asRational>;
    for (const operand of expr.ops) {
      const value = operand.subs(point).evaluate();
      if (!isExactRationalLiteral(value)) return undefined;
      const r = asRational(value);
      if (r === undefined) return undefined;
      if (previous !== undefined)
        signs.push(rationalSign(add(previous, neg(r))));
      previous = r;
    }
    // A chain `a < b < c` holds when every link holds.
    return signs.every((s) => relationHolds(op, s));
  }

  // Membership of an exact rational in a named set of `NAMED_SETS`.
  if ((op === 'Element' || op === 'NotElement') && expr.nops === 2) {
    const set = expr.op2;
    const test =
      isSymbol(set) &&
      Object.hasOwn(NAMED_SETS, set.symbol) &&
      !isShadowedSymbol(set)
        ? NAMED_SETS[set.symbol]
        : undefined;
    if (test === undefined) return undefined;
    const value = expr.op1.subs(point).evaluate();
    if (!isExactRationalLiteral(value)) return undefined;
    const r = asRational(value);
    if (r === undefined) return undefined;
    return test(r) === (op === 'Element');
  }

  const ops = expr.ops.map((x) => () => decideExactly(x, point));

  switch (op) {
    case 'Not':
      return kleeneNot(ops[0]?.());
    case 'And':
      return kleeneAnd(ops);
    case 'Or':
      return kleeneOr(ops);
    case 'Nand':
      return kleeneNot(kleeneAnd(ops));
    case 'Nor':
      return kleeneNot(kleeneOr(ops));
    case 'Implies': {
      if (ops.length !== 2) return undefined;
      return kleeneOr([() => kleeneNot(ops[0]()), ops[1]]);
    }
    case 'Equivalent':
    case 'Xor': {
      if (ops.length !== 2) return undefined;
      const a = ops[0]();
      if (a === undefined) return undefined;
      const b = ops[1]();
      if (b === undefined) return undefined;
      return op === 'Equivalent' ? a === b : a !== b;
    }
  }
  return undefined;
}

/** The sign of `lhs - rhs`, given that difference as a rational. */
function rationalSign(r: [number, number] | [bigint, bigint]): -1 | 0 | 1 {
  const s = Math.sign(Number(r[0])) * Math.sign(Number(r[1]));
  return s > 0 ? 1 : s < 0 ? -1 : 0;
}

/** Whether `a op b` holds, given the sign of `a - b`. */
function relationHolds(op: string, sign: -1 | 0 | 1): boolean {
  switch (op) {
    case 'Equal':
      return sign === 0;
    case 'NotEqual':
      return sign !== 0;
    case 'Less':
      return sign < 0;
    case 'LessEqual':
      return sign <= 0;
    case 'Greater':
      return sign > 0;
    case 'GreaterEqual':
      return sign >= 0;
  }
  return false;
}

function kleeneNot(a: boolean | undefined): boolean | undefined {
  return a === undefined ? undefined : !a;
}

function kleeneAnd(
  ops: ReadonlyArray<() => boolean | undefined>
): boolean | undefined {
  let unknown = false;
  for (const op of ops) {
    const r = op();
    if (r === false) return false;
    if (r === undefined) unknown = true;
  }
  return unknown ? undefined : true;
}

function kleeneOr(
  ops: ReadonlyArray<() => boolean | undefined>
): boolean | undefined {
  let unknown = false;
  for (const op of ops) {
    const r = op();
    if (r === true) return true;
    if (r === undefined) unknown = true;
  }
  return unknown ? undefined : false;
}
