/**
 * Leaf module for wildcard pattern utility functions.
 *
 * These are extracted from boxed-patterns.ts to break circular dependencies:
 * match.ts needs these functions, but boxed-patterns.ts
 * has dependencies that create cycles through boxed-symbol.ts.
 */

import type { Expression } from '../global-types.js';
import { isFunction, isSymbol } from './type-guards.js';

/**
 * Check if an expression is a wildcard (universal, sequence, or optional sequence).
 *
 * @param expr - The expression to check
 * @returns `true` if the expression is any type of wildcard
 */
export function isWildcard(expr: Expression): boolean {
  return (
    (isSymbol(expr) && expr.symbol.startsWith('_')) ||
    expr.operator === 'Wildcard' ||
    expr.operator === 'WildcardSequence' ||
    expr.operator === 'WildcardOptionalSequence'
  );
}

/**
 * Get the string representation of a wildcard expression.
 *
 * Returns the wildcard symbol including its name (if any):
 * - `'_'` for anonymous universal wildcard
 * - `'_a'` for named universal wildcard
 * - `'__'` for anonymous sequence wildcard
 * - `'__args'` for named sequence wildcard
 * - `'___'` for anonymous optional sequence wildcard
 * - `'___rest'` for named optional sequence wildcard
 *
 * @param expr - The expression to get the wildcard name from
 * @returns The wildcard string, or `null` if not a wildcard
 */
export function wildcardName(expr: Expression): string | null {
  if (isSymbol(expr) && expr.symbol.startsWith('_')) return expr.symbol;

  if (isFunction(expr) && expr.nops === 1) {
    const arg = expr.op1;
    if (expr.operator === 'Wildcard') return `_${arg}`;
    if (expr.operator === 'WildcardSequence') return `__${arg}`;
    if (expr.operator === 'WildcardOptionalSequence') return `___${arg}`;
  }

  if (expr.operator === 'Wildcard') return '_';
  if (expr.operator === 'WildcardSequence') return '__';
  if (expr.operator === 'WildcardOptionalSequence') return '___';

  return null;
}

/**
 * Determine the type of wildcard.
 *
 * @param expr - A Expression or wildcard symbol string
 * @returns
 * - `'Wildcard'` - Universal wildcard (`_` or `_name`), matches exactly one element
 * - `'Sequence'` - Sequence wildcard (`__` or `__name`), matches one or more elements
 * - `'OptionalSequence'` - Optional sequence (`___` or `___name`), matches zero or more elements
 * - `null` - Not a wildcard
 */
export function wildcardType(
  expr: Expression | string
): 'Wildcard' | 'Sequence' | 'OptionalSequence' | null {
  if (typeof expr === 'string') {
    if (expr.startsWith('_')) {
      if (expr.startsWith('__')) {
        if (expr.startsWith('___')) return 'OptionalSequence';
        return 'Sequence';
      }
      return 'Wildcard';
    }
    return null;
  }

  if (isSymbol(expr)) {
    const symbol = expr.symbol;
    if (!symbol.startsWith('_')) return null;
    if (!symbol.startsWith('__')) return 'Wildcard';
    return symbol.startsWith('___') ? 'OptionalSequence' : 'Sequence';
  }

  if (isFunction(expr)) {
    if (expr.operator === 'Wildcard') return 'Wildcard';
    if (expr.operator === 'WildcardSequence') return 'Sequence';
    if (expr.operator === 'WildcardOptionalSequence') return 'OptionalSequence';
  }

  return null;
}

/**
 * Whether a number-literal pattern matches a number-literal subject.
 *
 * Numbers compare by mathematical equality (`isEqual`), so `1.0` matches `1`.
 * `isEqual` follows IEEE for a value with no number (`NaN` is not equal to
 * itself), so a pattern or a subject that is `NaN`
 * compares structurally (`isSame`) instead: `NaN` matches `NaN` and no
 * other number.
 */
export function numberPatternMatches(
  pattern: Expression,
  subject: Expression
): boolean {
  if (pattern.isNaN === true || subject.isNaN === true)
    return pattern.isSame(subject);
  return pattern.isEqual(subject) === true;
}

/**
 * The names of the library symbols that box to a number literal (`NaN` boxes
 * to the `NaN` literal, `PositiveInfinity` to `+∞`, and so on). A raw pattern
 * keeps such a name as a symbol, but an evaluated subject is the number
 * literal, so a pattern symbol with one of these names must be compared as
 * that number literal.
 */
export const NUMBER_LITERAL_SYMBOLS: ReadonlySet<string> = new Set([
  'NaN',
  'Indeterminate',
  'PositiveInfinity',
  'NegativeInfinity',
  'ComplexInfinity',
]);

/** A capture: the wildcard substitution key (`_a`, `__terms`, `___rest`) and
 * the bare parameter name it lowers to in a case body (`a`, `terms`, `rest`). */
export interface Capture {
  key: string;
  name: string;
}

/**
 * Collect the named wildcards of `pattern` in first-occurrence order, deduped
 * by bare name. Anonymous wildcards (`_`, `__`, `___`) capture nothing and are
 * skipped. An operator-position wildcard (`["_f", …]`) is captured too.
 */
export function collectCaptures(pattern: Expression): Capture[] {
  const seen = new Set<string>();
  return namedWildcards(pattern).filter(({ name }) => {
    if (seen.has(name)) return false;
    seen.add(name);
    return true;
  });
}

/**
 * Rename the captures in the pattern of a match case. A pin reads the
 * enclosing scope. A wildcard in operator position binds its head as well.
 */
export function renamePatternCaptures(
  pattern: Expression,
  fresh: ReadonlyMap<string, string>
): Expression {
  const ce = pattern.engine;
  const renameKey = (key: string): string => {
    const name = key.replace(/^_+/, '');
    const replacement = fresh.get(name);
    return replacement === undefined
      ? key
      : key.slice(0, key.length - name.length) + replacement;
  };
  if (isWildcard(pattern)) {
    const key = wildcardName(pattern);
    if (key === null) return pattern;
    const next = renameKey(key);
    if (next === key) return pattern;
    if (isSymbol(pattern)) return ce.symbol(next, { canonical: false });
    const symbol = ce.symbol(next.replace(/^_+/, ''), { canonical: false });
    return ce.function(pattern.operator, [symbol], { form: 'raw' });
  }
  if (
    !isFunction(pattern) ||
    pattern.operator === 'Pin' ||
    pattern._numericStore !== undefined
  )
    return pattern;
  const head = pattern.operator.startsWith('_')
    ? renameKey(pattern.operator)
    : pattern.operator;
  const ops = pattern.ops.map((op) => renamePatternCaptures(op, fresh));
  if (head === pattern.operator && ops.every((op, i) => op === pattern.ops[i]))
    return pattern;
  return ce.function(head, ops, { form: 'raw' });
}

/**
 * The pairs of keys of `pattern` that have the same bare name: `_r` and `___r`
 * in `[_r, ___r]`. The first key of each pair is the one that
 * `collectCaptures()` keeps.
 *
 * The matcher captures such keys separately, because `_a` and `__a` are two
 * wildcards in a rule. In a `Match` they are one name, so the case applies only
 * when their captures are the same.
 */
export function sameNameKeys(pattern: Expression): [string, string][] {
  const firstKeys = new Map<string, string>();
  const result = new Map<string, string>();
  for (const { key, name } of namedWildcards(pattern)) {
    const first = firstKeys.get(name);
    if (first === undefined) firstKeys.set(name, key);
    else if (first !== key) result.set(key, first);
  }
  return [...result].map(([key, first]) => [first, key]);
}

/** Every occurrence of a named wildcard in `pattern`, in order. */
function namedWildcards(pattern: Expression): Capture[] {
  const result: Capture[] = [];

  const push = (key: string | null): void => {
    if (key === null) return;
    const name = key.replace(/^_+/, '');
    if (name.length > 0) result.push({ key, name });
  };

  const walk = (expr: Expression): void => {
    if (isWildcard(expr)) {
      push(wildcardName(expr));
      return;
    }
    if (isFunction(expr)) {
      // Pinned expressions are resolved values by now, but be defensive and do
      // not descend into a Pin marker (its content never binds).
      if (expr.operator === 'Pin') return;
      if (expr.operator.startsWith('_')) push(expr.operator);
      for (const op of expr.ops) walk(op);
    }
  };

  walk(pattern);
  return result;
}

/**
 * The external references a `Match` case pattern contributes, for the compiler's
 * reference analysis (`analyzeReferences`):
 * - `captures`: bare names the pattern binds (they shadow the guard/body's free
 *   symbols; not themselves free).
 * - `pinExprs`: the operand of every `["Pin", e]` node — `e` is evaluated in the
 *   enclosing scope at match time, so its free symbols ARE external references.
 */
export function matchPatternReferences(pattern: Expression): {
  captures: string[];
  pinExprs: Expression[];
} {
  const captures = collectCaptures(pattern).map((c) => c.name);
  const pinExprs: Expression[] = [];
  const walk = (e: Expression): void => {
    if (isFunction(e, 'Pin')) {
      if (e.op1 !== undefined) pinExprs.push(e.op1);
      return;
    }
    if (isFunction(e)) for (const op of e.ops) walk(op);
  };
  walk(pattern);
  return { captures, pinExprs };
}

/** Named Rule captures in predicate argument order. Unlike Match, the
 * replacement uses the full spelling, including the sequence prefix. */
export function ruleWildcardNames(pattern: Expression): Set<string> {
  const names = new Set<string>();
  const seen = new Set<Expression>();
  const stack = [pattern];
  while (stack.length) {
    const part = stack.pop()!;
    if (seen.has(part)) continue;
    seen.add(part);
    const name = wildcardName(part);
    if (name !== null) {
      if (!/^_+$/.test(name)) names.add(name);
    } else if (isFunction(part)) {
      for (let i = part.nops - 1; i >= 0; --i) stack.push(part.ops[i]);
    }
  }
  return names;
}
