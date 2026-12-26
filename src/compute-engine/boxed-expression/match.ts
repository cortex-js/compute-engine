import type {
  BoxedSubstitution,
  ExpressionInput,
  PatternMatchOptions,
  Expression,
} from '../global-types.js';

import { checkDeadline } from '../../common/interruptible.js';
import { permutations } from '../../common/utils.js';

import {
  isWildcard,
  NUMBER_LITERAL_SYMBOLS,
  numberPatternMatches,
  wildcardName,
  wildcardType,
} from './pattern-utils.js';
import { isOperatorDef } from './utils.js';
import { orderedProductOperands } from './matrix-operand.js';
import { sameNamesAndCallHeads, sameSyntactic } from './compare.js';
import { isLibraryConstant, isLibraryOperator } from '../library-shadowing.js';
import { readsActivationHalf, withCallableBinding } from './binders.js';
import {
  isDictionary,
  isNumber,
  isFunction,
  isSymbol,
  isString,
  isObjectOrArray,
  isUnorderedSet,
} from './type-guards.js';
import { parse as parseLatex } from '../latex-syntax/latex-syntax.js';

/**
 * The options of `match()` that only the engine sets.
 *
 * `calculus`: a pattern head that is a library name also admits a call of an
 * extension made with `calculus: 'inherit'` (`headAdmits()`). The rule scan
 * of `Integrate` sets it: its tables are keyed on the operator name, and such
 * an extension is the operator they describe. A nested match (a rule
 * condition, the boxing of a replacement) has options of its own and does not
 * read it.
 *
 * `accept`: the test of a match, such as the condition of a rule. It is
 * called with the captures of each complete match, and the search goes on
 * with the next match while it gives `false`, so `_k·__v` matches `3·b·c`
 * with `3`, `b` or `c` for `_k`, the one that the test accepts. It is called
 * once for each set of captures. The matcher of a symbol, a number or a call
 * calls it; the other classes of expressions (a string, a dictionary) have
 * one match at most and do not (`firstAccepted()`). It is not combined with
 * `recursive` or `matchMissingTerms`.
 *
 * `onSearchLimit`: called when a search with `accept` gives no match, but a
 * limit stopped it before it tried them all, and no part of the pattern shows
 * that the subject does not match (`cannotMatch()`). The result of `match()`
 * is `null`, as for no match.
 *
 * `captureTest`: a condition on one capture that `accept` requires, such as the
 * type of a name. Only `cannotMatch()` reads it, to exclude a subject.
 *
 * `literal`: the pattern is a value. A symbol or a head whose name starts with
 * `_`, and a call of `Wildcard`, `WildcardSequence` or
 * `WildcardOptionalSequence`, is compared as any other one, and the match
 * captures nothing.
 *
 * `pins`: a call `Pin(v)` in the pattern stands for the value `v`, which is
 * compared with `matchesValue()`. A `match` case sets it for the values that
 * hold a wildcard. Without it, `Pin` is a head like any other.
 */
export type InternalMatchOptions = PatternMatchOptions & {
  calculus?: boolean;
  accept?: (captures: BoxedSubstitution) => boolean;
  onSearchLimit?: () => void;
  captureTest?: (name: string, value: Expression) => boolean;
  literal?: boolean;
  pins?: boolean;
};

/**
 * Internal options extending the public PatternMatchOptions
 *
 * `signedTerm`: the pattern is a term of a difference (`matchSignedSum()`),
 * so a `Negate` pattern also matches a quotient whose numerator is a sum with
 * at least one negative term; outside a difference, every term of the
 * numerator must be negative (`hasNegativeCoefficient()`). It applies to the
 * term only, not to its operands.
 *
 * `accept`: see `InternalMatchOptions`. A function of the matcher that gets
 * it returns only a substitution that it accepts, and tries its other matches
 * before it gives `null`. For an operand of a call, it holds the rest of the
 * search: the match of the other operands (`matchThen()`).
 *
 * `search`: the state of a search with `accept`, shared by all its steps.
 * `opposites` holds the opposite of each term that a `Negate` pattern was
 * tried on, so that a capture of it is one node (`acceptOnce()`). `incomplete`
 * is `true` when a limit made the search leave out some matches. `settled` is
 * `true` when `accept` refused the only captures that a match can have.
 */
type MatchOptions = InternalMatchOptions & {
  acceptVariants?: boolean;
  signedTerm?: boolean;
  search?: SearchState;
};

type SearchState = {
  engine: Expression['engine'];
  steps: number;
  opposites: Map<Expression, Expression>;
  incomplete: boolean;
  settled: boolean;
};

function newSearch(engine: Expression['engine']): SearchState {
  return {
    engine,
    steps: 0,
    opposites: new Map(),
    incomplete: false,
    settled: false,
  };
}

/**
 * The number of matches, of the whole pattern or of an operand, that a search
 * with `accept` tries before it gives up. The number of matches of
 * a sum or a product grows as the factorial of the number of its operands. A
 * subject that reaches the limit does not match, and `onSearchLimit` tells the
 * caller that it is not known (`InternalMatchOptions`).
 */
export const MAX_ACCEPT_STEPS = 10_000;

/** Thrown to end a search with `accept`, and caught by `matchOrStop()`: the
 * search reached `MAX_ACCEPT_STEPS`, or it is settled. */
class SearchStopped extends Error {}

/** `matchOnce()`, or `null` when the search was stopped. */
function matchOrStop(
  expr: Expression,
  pattern: Expression,
  substitution: BoxedSubstitution,
  options: MatchOptions
): BoxedSubstitution | null {
  try {
    return matchOnce(expr, pattern, substitution, options);
  } catch (e) {
    if (!(e instanceof SearchStopped)) throw e;
    return null;
  }
}

/** Record that a limit makes the search leave out some matches. The result is
 * `null`, the value of the part of the search that stops. */
function leftOut(options: MatchOptions): null {
  if (options.search !== undefined) options.search.incomplete = true;
  return null;
}

/** `sub`, the captures of a complete match, or `null` when `options.accept`
 * refuses them. */
function accepted(
  sub: BoxedSubstitution,
  options: MatchOptions
): BoxedSubstitution | null {
  if (options.accept === undefined) return sub;
  countStep(options);
  return options.accept(sub) ? sub : null;
}

/** Count a step of a search with `accept`, and stop the search at
 * `MAX_ACCEPT_STEPS` or at the time limit of the engine. */
function countStep(options: MatchOptions): void {
  const search = options.search;
  if (!search) return;
  if (search.settled) throw new SearchStopped();
  if (++search.steps > MAX_ACCEPT_STEPS) {
    search.incomplete = true;
    throw new SearchStopped();
  }
  // A test can cost much more than a step of the matcher.
  if ((search.steps & 0x3f) === 0) checkDeadline(search.engine._deadlineFrame);
}

/**
 * Match the operand `expr` with `pattern`, then the rest of the pattern with
 * `next`, which gets the captures of the operand and returns the captures of
 * the complete match, or `null`.
 *
 * With `accept`, the other matches of the operand are tried when `next` gives
 * `null`. Without it, only the first match of the operand is.
 */
function matchThen(
  expr: Expression,
  pattern: Expression,
  substitution: BoxedSubstitution,
  options: MatchOptions,
  next: (captures: BoxedSubstitution) => BoxedSubstitution | null
): BoxedSubstitution | null {
  if (options.accept === undefined) {
    const captures = matchOnce(expr, pattern, substitution, options);
    return captures === null ? null : next(captures);
  }
  let result: BoxedSubstitution | null = null;
  matchOnce(expr, pattern, substitution, {
    ...options,
    accept: (captures) => {
      result = next(captures);
      return result !== null;
    },
  });
  return result;
}

/**
 * The test `accept`, called once for each set of captures. The search can
 * reach one set of captures several times: two orders of the operands of a
 * pattern can give the same captures. A capture that the matcher makes again
 * each time it reads the subject in another form (the numerator of `3/2` read
 * as a quotient) counts as a new one.
 *
 * A pattern with no name (`Set(_, _, ___)`) has one set of captures, the empty
 * one: when it is refused, the search is settled.
 */
function acceptOnce(
  accept: (captures: BoxedSubstitution) => boolean,
  search: SearchState
): (captures: BoxedSubstitution) => boolean {
  const ids = new Map<Expression, number>();
  // A capture is a part of the subject, or a call that the matcher made to
  // hold several of its operands (none, for an empty `Sequence`). The parts of
  // the subject are compared by identity.
  const keyOf = (expr: Expression): string => {
    if (
      isFunction(expr) &&
      (!isBoundNode(expr) || (expr.operator === 'Sequence' && expr.nops === 0))
    )
      return `${expr.operator}(${expr.ops.map(keyOf).join()})`;
    let id = ids.get(expr);
    if (id === undefined) {
      id = ids.size;
      ids.set(expr, id);
    }
    return String(id);
  };
  const refused = new Set<string>();
  return (captures) => {
    const key = Object.keys(captures)
      .sort()
      .map((name) => `${name}=${keyOf(captures[name])}`)
      .join(';');
    if (refused.has(key)) return false;
    if (accept(captures)) return true;
    refused.add(key);
    if (key === '') search.settled = true;
    return false;
  };
}

/** True when `expr` is a call of `operator` or holds one at any depth. */
function holdsCall(expr: Expression, operator: string): boolean {
  if (!isFunction(expr)) return false;
  return (
    expr.operator === operator || expr.ops.some((op) => holdsCall(op, operator))
  );
}

/** The type of the wildcard `pattern`, or `null` when it is not one: with the
 * option `literal`, no part of a pattern is a wildcard. */
function patternWildcardType(
  pattern: Expression,
  options: MatchOptions
): ReturnType<typeof wildcardType> {
  return options.literal ? null : wildcardType(pattern);
}

export function hasWildcards(expr: string | Expression): boolean {
  if (typeof expr === 'string') return expr.startsWith('_');

  if (isWildcard(expr)) return true;

  if (isFunction(expr))
    return hasWildcards(expr.operator) || expr.ops.some(hasWildcards);

  return false;
}

/**
 * True when an operand matches `pattern` in one way at most: a pattern with
 * no wildcard, a wildcard for one operand, or a list or a tuple of such
 * patterns, which matches by position. The rest of the search is then not
 * needed to choose a match of the operand.
 */
export function hasOneMatch(pattern: Expression): boolean {
  if (wildcardType(pattern) === 'Wildcard') return true;
  if (isFunction(pattern, 'List') || isFunction(pattern, 'Tuple'))
    return pattern.ops.every(hasOneMatch);
  return !hasWildcards(pattern);
}

/**
 * Return `true` if `expr` contains a wildcard that is NOT already bound in
 * `substitution`.
 *
 * A wildcard bound in the substitution is no longer a free pattern variable:
 * it denotes a concrete (sub)expression. For example, during equation
 * solving the unknown is renamed to the literal symbol `_x` and pre-bound
 * (`{_x: ce.symbol('_x')}`), so capturing a subexpression that contains `_x`
 * is a legitimate capture of a concrete expression — while still rejecting
 * captures that contain genuinely free wildcards (which would make the match
 * ill-defined). Anonymous wildcards (`_`, `__`, `___`) are never bound, so
 * any expression containing them is always rejected.
 */
function hasUnboundWildcards(
  expr: Expression,
  substitution: BoxedSubstitution
): boolean {
  if (isWildcard(expr)) {
    const name = wildcardName(expr);
    return name === null || !(name in substitution);
  }

  if (isFunction(expr))
    return (
      (expr.operator.startsWith('_') && !(expr.operator in substitution)) ||
      expr.ops.some((op) => hasUnboundWildcards(op, substitution))
    );

  return false;
}

/**
 * Return a new substitution based on arg. `substitution`, but with wildcard (of value *expr*)
 * added.
 * Returns given *substitution* unchanged if wildcard is a unnamed, or is already present in
 * substitution.
 *
 * Returns `null` in cases either of attempting to an existing wildcard/substitution with a
 * different value, or if the given *expr* is, or contains, a wildcard expression.
 *
 * @param wildcard
 * @param expr
 * @param substitution
 * @returns
 */
function captureWildcard(
  wildcard: string,
  expr: Expression,
  substitution: BoxedSubstitution
): BoxedSubstitution | null {
  console.assert(wildcard.startsWith('_'));

  // If this is a universal wildcard, it always matches and no need to add it
  // to the substitution record.
  if (wildcard === '_' || wildcard === '__' || wildcard === '___')
    return substitution;

  if (wildcard in substitution) {
    // There was already a matching wildcard, make sure this one is identical.
    // Two parts of the subject are compared by structure, with the head of
    // each call compared by its binding (`sameNamesAndCallHeads()`): in
    // `Tuple(_x, _x)`, a call of the library `Sqrt` and a call of a user
    // function `Sqrt` are two different values. Symbols are compared by
    // name: a part can contain a variable that a scoped node of the subject
    // binds (the parameter `x` of the `Function` of a canonical `Integrate`),
    // and the same variable has another definition in another part (the `x`
    // of its `Limits`). A part that is not bound is compared by syntax: a
    // capture can contain pattern-side artifacts (a pre-bound wildcard like
    // the unknown `_x` during equation solving, raw by construction), or be
    // a raw node that the matcher built (a `Sequence` of captured operands).
    const previous = substitution[wildcard];
    const consistent =
      isBoundNode(expr) && isBoundNode(previous)
        ? sameNamesAndCallHeads(expr, previous)
        : sameSyntactic(expr, previous);
    if (!consistent) return null;
    // A pattern variable that occurs as the parameter of a function literal
    // and outside it (`Apply(Function(…_z…, _z), _z)`) captures two
    // variables of one name: keep the free one, which the guards and the
    // replacement are about. The bound one has none of the assumptions
    // about its name (`factsAreAbout()`), and a replacement that held it
    // would carry it outside its binder.
    if (
      isBoundVariable(previous) &&
      isSymbol(expr) &&
      expr.isCanonical &&
      !isBoundVariable(expr)
    )
      return { ...substitution, [wildcard]: expr };
    return substitution;
  }

  // Reject captures containing free (unbound) wildcards. Wildcards that are
  // pre-bound in the substitution (e.g. the unknown `_x` during equation
  // solving) are concrete and may appear in captures: rule conditions (e.g.
  // `filter()` in solve.ts) decide whether such captures are acceptable.
  if (hasUnboundWildcards(expr, substitution)) return null;

  return { ...substitution, [wildcard]: expr };
}

/**
 * Add the capture `expr` of `wildcard` to `captures`, and return `true`.
 * Return `false` when `captures` has another value for the wildcard, by the
 * comparison of the matcher (`captureWildcard()`).
 *
 * For the code that matches the parts of a subject one by one and collects
 * their captures: the entries of a dictionary, which `matchOnce()` does not
 * match. `expr` is in structural form, as the captures of `match()` are: the
 * number `sqrt(2)` and its structural form, a call, are not the same.
 */
export function addCapture(
  captures: BoxedSubstitution,
  wildcard: string,
  expr: Expression
): boolean {
  if (!Object.hasOwn(captures, wildcard)) {
    captures[wildcard] = expr;
    return true;
  }
  if (captures[wildcard] === expr) return true;
  const merged = captureWildcard(wildcard, expr, captures);
  if (merged === null) return false;
  captures[wildcard] = merged[wildcard];
  return true;
}

/**
 * True when `subject` is equal to `value`, by the comparison of the matcher:
 * numbers compare by value (`numberPatternMatches()`) and the operands of a sum
 * in any order. `value` is a value and not a pattern, such as the value of a
 * pin: a wildcard in it is a plain symbol, which equals only itself.
 */
export function matchesValue(subject: Expression, value: Expression): boolean {
  if (isDictionary(value)) return matchesDictionaryValue(subject, value);
  if (isSymbol(value) || isFunction(value))
    return match(subject, value, { literal: true }) !== null;
  return subject.match(value) !== null;
}

/**
 * True when `subject` is a dictionary equal to the dictionary `value`: they
 * are the same (`isSame()`), or they have the same keys, in any order, and
 * each value is the same or matches (`matchesValue()`).
 *
 * `match()` of a dictionary ignores the keys of the subject that the pattern
 * does not have. This comparison does not: it is for a dictionary that is a
 * value and not a pattern, such as the value of a pin. The values are matched
 * because the matcher compares numbers by value (`numberPatternMatches()`) and
 * `isSame()` does not: `{x: 1.0}` equals `{x: 1}` here, as `[1.0]` matches
 * `[1]`.
 */
function matchesDictionaryValue(
  subject: Expression,
  value: Expression
): boolean {
  if (!isDictionary(subject) || !isDictionary(value)) return false;
  if (subject.isSame(value)) return true;
  const keys = value.keys;
  if (subject.keys.length !== keys.length) return false;
  return keys.every((key) => {
    const a = subject.get(key);
    const b = value.get(key);
    if (a === undefined || b === undefined) return false;
    return a.isSame(b) || matchesValue(a, b);
  });
}

/**
 * True when `expr` is an occurrence of a parameter of a function literal, of
 * the variable of a binder or of a local of a block: a canonical symbol whose
 * value is read in an activation (`readsActivationHalf()`).
 */
function isBoundVariable(expr: Expression): boolean {
  if (!isSymbol(expr) || !expr.isCanonical) return false;
  const def = expr.valueDefinition;
  return def !== undefined && readsActivationHalf(def);
}

/**
 * True when `expr` is bound: a canonical or structural call, or a
 * canonical symbol or literal. A raw node (a node that the matcher built, a
 * raw symbol of a pattern) is not bound.
 */
function isBoundNode(expr: Expression): boolean {
  if (isFunction(expr)) return expr.isCanonical || expr.isStructural;
  return expr.isCanonical;
}

/**
 * The operator definition of `name` in the system scope, where the standard
 * library and the libraries of the constructor's `libraries` option are
 * installed, or `undefined` when the system scope does not define `name` as
 * an operator.
 */
function systemOperatorDefinition(
  ce: Expression['engine'],
  name: string
): OperatorDefinitionLike | undefined {
  const binding = ce._evalContextStack[0]?.lexicalScope.bindings.get(name);
  if (binding === undefined || !isOperatorDef(binding)) return undefined;
  return binding.operator;
}

type OperatorDefinitionLike = { readonly commutativeMatch?: boolean };

/**
 * True when the pattern head `name` admits the subject call `subject`.
 *
 * A pattern is made structural in the current scope, so the binding of its
 * head is not read: a pattern head that is a library name (a name that the
 * system scope defines as an operator, and that no caller library defined)
 * means the library function. Rule sets are boxed in a scope that inherits
 * only from the system scope, so they cannot name a user function with a
 * library name in any case. Such a head admits a subject call only when the
 * subject is a call of the library operator (`isLibraryOperator()`): a call
 * of a user function `Sqrt` is another function, and a library rule for
 * `Sqrt` must not apply to it. A pattern head that is not a library name
 * matches by name. With the option `calculus`, the head also admits a call of
 * an extension made with `calculus: 'inherit'` (`InternalMatchOptions`).
 *
 * `subject` is the call whose operator the matcher reads, before the matcher
 * builds a variant of it: for the pattern `Divide(_a, _b)` and the subject
 * `Multiply(x, 1/2)`, read as a division, it is the `Multiply` call. A raw
 * subject has no binding: only a node that the matcher built is raw here
 * (`match()` makes the subject structural, which binds each call), and the
 * matcher builds such a node only from a subject that this test admitted,
 * so it is admitted.
 */
function headAdmits(
  name: string,
  subject: Expression,
  options: { calculus?: boolean }
): boolean {
  const ce = subject.engine;
  if (systemOperatorDefinition(ce, name) === undefined) return true;
  if (
    ce._customLibraryOperators.size > 0 &&
    ce._customLibraryOperators.has(name)
  )
    return true;
  if (!isBoundNode(subject)) return true;
  return isLibraryOperator(
    subject,
    undefined,
    options.calculus === true ? { calculus: true } : undefined
  );
}

/**
 * True when every call of the literal pattern `pattern` (a pattern with no
 * wildcard) admits the call at the same position in `subject`
 * (`headAdmits()`). `sameSyntactic()` compares the two by name only, so this
 * test is made after it. Where the two do not have the same operator and
 * the same number of operands at a position (a `Range` that
 * `sameSyntactic()` compares with a `List`, the elements of a set, which it
 * compares in any order), the operands are not walked: the test is then a
 * necessary condition only, and the matcher compares each anchor again with
 * `matchOnce()`, which applies `headAdmits()`.
 */
function literalHeadsAdmit(
  subject: Expression,
  pattern: Expression,
  options: MatchOptions
): boolean {
  if (!isFunction(pattern) || !isFunction(subject)) return true;
  if (subject.operator !== pattern.operator) return true;
  if (!headAdmits(pattern.operator, subject, options)) return false;
  if (subject.nops !== pattern.nops) return true;
  if (isUnorderedSet(pattern.operator, pattern.ops)) return true;
  const ops = subject.ops;
  return pattern.ops.every((op, i) => literalHeadsAdmit(ops[i], op, options));
}

/**
 * True when the subject operand `subject` is the literal pattern operand
 * `pattern`: the same syntax (`sameSyntactic()`), and each call of the
 * pattern admits the call of the subject at its position
 * (`literalHeadsAdmit()`).
 */
function sameLiteral(
  subject: Expression,
  pattern: Expression,
  options: MatchOptions
): boolean {
  return (
    sameSyntactic(subject, pattern) &&
    literalHeadsAdmit(subject, pattern, options)
  );
}

/**
 * The operator definition that gives the flags of the pattern head that
 * the matcher reads (`commutativeMatch`). For a name that the system scope
 * defines as an operator, it is the system-scope definition: the pattern is
 * made structural in the current scope, which can bind the head to a user
 * function of the same name. For another name, it is the definition of the
 * pattern head (a user function declared in the scope of the caller).
 */
export function patternOperatorDefinition(
  pattern: Expression
): OperatorDefinitionLike | undefined {
  return (
    systemOperatorDefinition(pattern.engine, pattern.operator) ??
    pattern.operatorDefinition
  );
}

/**
 * If `expr` matches pattern, given `substitution` (checks for inconsistency)
 * return `substitution`, amended with additional matched. Otherwise, `null`.
 *
 * When `acceptVariants` and `useVariations` are `true`, the function will
 * attempt to match the expression to a variations of the pattern
 * (e.g. `5` to `5+_`).
 *
 * Set `acceptVariants` to `false` to prevent recursive matching of variants.
 *
 */
function matchOnce(
  expr: Expression,
  pattern: Expression,
  substitution: BoxedSubstitution,
  options: MatchOptions
): BoxedSubstitution | null {
  //
  // Match a wildcard
  //
  if (!options.literal && isWildcard(pattern)) {
    const sub = captureWildcard(wildcardName(pattern)!, expr, substitution);
    return sub === null ? null : accepted(sub, options);
  }

  //
  // Match a value that holds a wildcard, which is a plain symbol there
  //
  if (options.pins && isFunction(pattern, 'Pin'))
    return matchesValue(expr, pattern.op1)
      ? accepted(substitution, options)
      : null;

  //
  // Match an object
  //
  // An object matches nothing but itself: there is no destructuring of
  // objects in v1, and a contents match would be as time-varying as contents
  // equality. Decided here so that neither side can fall into a structural
  // branch (an object on either side of a comparison answers by reference
  // identity, everywhere).
  //
  // A mutable array, the same.
  if (isObjectOrArray(pattern) || isObjectOrArray(expr))
    return expr === pattern ? accepted(substitution, options) : null;

  // Reset accept variant (we don't want to call it recursively for the same
  // expression, but we do want to call it for the arguments)
  const acceptVariants = options.acceptVariants ?? true;
  const signedTerm = options.signedTerm ?? false;
  options = { ...options, acceptVariants: true, signedTerm: false };

  //
  // Match a number
  //
  if (isNumber(pattern)) {
    if (!isNumber(expr)) return null;
    if (numberPatternMatches(pattern, expr))
      return accepted(substitution, options);

    // Attempt to match the expression to a variant of the pattern
    // (e.g. `5` to `5+_`).

    if (!acceptVariants) return null;
    return matchVariations(expr, pattern, substitution, options);
  }

  //
  // Match a string
  //
  if (isString(pattern)) {
    const str = pattern.string;
    return isString(expr) && expr.string === str
      ? accepted(substitution, options)
      : null;
  }

  //
  // Match a symbol
  //
  if (isSymbol(pattern)) {
    const symbol = pattern.symbol;
    if (isSymbol(expr) && symbol === expr.symbol)
      return accepted(substitution, options);
    // A raw pattern keeps `NaN` or `PositiveInfinity` as a symbol, but the
    // subject is the number literal the symbol boxes to.
    if (
      isNumber(expr) &&
      NUMBER_LITERAL_SYMBOLS.has(symbol) &&
      numberPatternMatches(expr.engine.box(symbol), expr)
    )
      return accepted(substitution, options);
    // Match the symbol to a variant of the pattern
    // (e.g. `x` to `0+x`).
    if (!acceptVariants) return null;
    return matchVariations(expr, pattern, substitution, options);
  }

  //
  // Match a function
  //

  if (isFunction(pattern)) {
    const useVariations = options.useVariations ?? false;
    const ce = expr.engine;

    let result: BoxedSubstitution | null = null;

    const operator = pattern.operator;

    // Special case: match a term with a negative coefficient (`-3`, `-2y`)
    // against a Negate pattern. The canonical form of `-2y` is
    // `Multiply(-2, y)`, with no `Negate`. The subject has another operator
    // than the pattern, so none of the cases below replaces this result.
    if (
      operator === 'Negate' &&
      hasNegativeCoefficient(expr, options, signedTerm)
    ) {
      const opposite =
        options.search?.opposites.get(expr) ?? oppositeTerm(expr);
      options.search?.opposites.set(expr, opposite);
      result = matchOnce(opposite, pattern.op1, substitution, options);
    }

    // Special case: Match a BoxedNumber rational against a Divide pattern
    // This allows patterns like ['Divide', '_num', '_den'] to match rationals like 3/2
    if (
      operator === 'Divide' &&
      isNumber(expr) &&
      !expr.denominator.isSame(1)
    ) {
      // Create a synthetic Divide expression to match against
      const divideExpr = ce.function(
        'Divide',
        [expr.numerator, expr.denominator],
        { form: 'structural' }
      );
      return matchArguments(divideExpr, pattern.ops, substitution, options);
    }

    // Special case: Match Multiply(Rational(1, n), x) against a Divide pattern
    // This handles cases like x/2 which is canonicalized as x * (1/2)
    if (
      operator === 'Divide' &&
      isFunction(expr) &&
      expr.operator === 'Multiply' &&
      headAdmits(operator, expr, options)
    ) {
      const ops = expr.ops;
      for (let i = 0; i < ops.length; i++) {
        const op = ops[i];

        // Check if op is a rational number with numerator 1 (i.e., 1/n form)
        if (
          isNumber(op) &&
          op.numerator.isSame(1) &&
          !op.denominator.isSame(1)
        ) {
          // Collect all other operands
          const others = ops.filter((_, j) => j !== i);
          const numerator =
            others.length === 1
              ? others[0]
              : ce.function('Multiply', [...others], { form: 'raw' });

          // Create a synthetic Divide expression to match against
          const divideExpr = ce.function(
            'Divide',
            [numerator, op.denominator],
            { form: 'structural' }
          );
          const result = matchArguments(
            divideExpr,
            pattern.ops,
            substitution,
            options
          );
          if (result !== null) return result;
        }
      }
    }

    // Special case: Match Divide(1, x) against a Power pattern
    // This handles cases like x^-1 which is canonicalized as 1/x
    if (
      operator === 'Power' &&
      isFunction(expr) &&
      expr.operator === 'Divide' &&
      expr.op1.isSame(1) &&
      headAdmits(operator, expr, options)
    ) {
      // Create a synthetic Power expression: Power(x, -1)
      const powerExpr = ce.function('Power', [expr.op2, ce.number(-1)], {
        form: 'structural',
      });
      const result = matchArguments(
        powerExpr,
        pattern.ops,
        substitution,
        options
      );
      if (result !== null) return result;
    }

    // Special case: Match Root(x, n) against a Power pattern
    // This handles cases like x^(1/3) which is canonicalized as Root(x, 3)
    if (
      operator === 'Power' &&
      isFunction(expr, 'Root') &&
      headAdmits(operator, expr, options)
    ) {
      // Create a synthetic Power expression: Power(x, 1/n)
      const powerExpr = ce.function(
        'Power',
        [expr.op1, ce.expr(['Divide', 1, expr.op2], { form: 'raw' })],
        { form: 'structural' }
      );
      const result = matchArguments(
        powerExpr,
        pattern.ops,
        substitution,
        options
      );
      if (result !== null) return result;
    }

    if (!options.literal && operator.startsWith('_')) {
      //
      // 1. The pattern operator is a wildcard
      //
      result = captureWildcard(
        operator,
        ce.expr({ sym: expr.operator }),
        substitution
      );
      if (result !== null)
        result = matchArguments(expr, pattern.ops, result, options);
    } else if (
      operator === expr.operator &&
      headAdmits(operator, expr, options)
    ) {
      //
      // 2. Both operator names match, and a pattern head that is a library
      // name admits the subject only when the subject is a call of the
      // library operator (`headAdmits()`). The test is made here, on the
      // subject, before `matchWithMissingTerms()` below builds a sub-pattern.
      //
      // Operators that admit permutation matching (`commutativeMatch`,
      // which defaults to `commutative`) try operand permutations unless
      // matchPermutations is false. The flag is decoupled from canonical
      // sorting so the ordered, short-circuit `And`/`Or` still match
      // commutatively.
      //
      // A `Set` admits permutation matching, except a two-operand set-builder
      // (`Set(2k, Element(k, S))`), whose operands are a body and an indexing
      // set: `isSame` compares it by position, and the matcher must agree.
      // Both sides must be unordered sets: a pattern with no `Element` or
      // `Condition` operand (`Set(_spec, 2k)`) must not match a set-builder
      // subject with its body and indexing set swapped.
      const matchPerms =
        (options.matchPermutations ?? true) &&
        (operator !== 'Set' ||
          (isUnorderedSet(operator, pattern.ops) &&
            isFunction(expr) &&
            isUnorderedSet(operator, expr.ops)));
      // Note: the pattern operator may have no definition, e.g. a user-defined
      // function in a rule pattern (rules are boxed in a scope that only
      // inherits from the system scope). The flag of a library name is read
      // from the system-scope definition (`patternOperatorDefinition()`).
      const commutativeMatch =
        patternOperatorDefinition(pattern)?.commutativeMatch === true;
      result =
        commutativeMatch && matchPerms
          ? matchCommutative(expr, pattern, substitution, options)
          : matchArguments(expr, pattern.ops, substitution, options);

      // When matchMissingTerms is enabled and the expression has fewer
      // operands than the pattern (e.g. `3x^2+5` vs pattern `ax^2+bx+c`),
      // try designating some pattern ops as identity terms (0 for Add, 1 for
      // Multiply) and match the rest normally.
      if (
        result === null &&
        options.matchMissingTerms &&
        isFunction(expr) &&
        isFunction(pattern) &&
        expr.nops < pattern.nops
      ) {
        result = matchWithMissingTerms(
          expr,
          pattern,
          substitution,
          options,
          ce
        );
      }
    }

    // Special case: Match a sum against a pattern that is a difference.
    // The canonical form of `x - y` is `Add(x, Negate(y))`, and the
    // canonical form of the pattern `_a - _b` is `Add(_a, Negate(_b))`, but
    // the canonical form of `x - 2y` is `Add(x, Multiply(-2, y))`: a
    // `Negate` operand of a sum pattern is a subtracted term.
    if (
      result === null &&
      isFunction(expr, 'Add') &&
      (operator === 'Subtract' ||
        (operator === 'Add' &&
          pattern.ops.some(
            (op) => isFunction(op, 'Subtract') || isFunction(op, 'Negate')
          ))) &&
      headAdmits(operator, expr, options)
    )
      result = matchSignedSum(expr, pattern, substitution, options);

    if (result === null && useVariations) {
      //
      // 3. The operators may or may not match, try some variations
      //
      if (!acceptVariants) return null;
      result = matchVariations(expr, pattern, substitution, options);
    }

    if (result !== null) substitution = result;

    // If requested, try to match the pattern recursively
    if (options.recursive && isFunction(expr))
      result =
        matchRecursive(expr, pattern, substitution, {
          ...options,
          acceptVariants,
        }) ?? result;

    return result;
  }

  //
  // Match a dictionary that is an operand of the pattern: the whole value
  //
  if (isDictionary(pattern))
    return matchesDictionaryValue(expr, pattern)
      ? accepted(substitution, options)
      : null;

  return null; // no match
}

/**
 * Match the sum `expr` with a pattern that has a `Subtract`: `_a - _b`, or a
 * chain such as `_a - _b + _c`. The canonical form of a difference is one sum
 * of signed terms, so the pattern is read as one too: `_a - (_b - _c)` is
 * `Add(_a, Negate(_b), _c)`.
 *
 * The written order is tried first, so that `_a - _b` matches `-y - z` with
 * `-y` for `_a`.
 */
function matchSignedSum(
  expr: Expression,
  pattern: Expression,
  substitution: BoxedSubstitution,
  options: MatchOptions
): BoxedSubstitution | null {
  const terms = signedTerms(pattern, false, options);
  const termOptions: MatchOptions = { ...options, signedTerm: true };
  const result = matchArguments(expr, terms, substitution, termOptions);
  if (result !== null || options.matchPermutations === false) return result;
  const sum = expr.engine.function('Add', terms, { form: 'raw' });
  return matchCommutative(expr, sum, substitution, termOptions);
}

/** The terms of the sum `pattern`, or of its opposite when `negative`. */
function signedTerms(
  pattern: Expression,
  negative: boolean,
  options: MatchOptions
): Expression[] {
  // The terms of a pinned value are values too. The sign stays outside, where
  // `matchOnce()` reads it: `Negate(Pin(v))`.
  if (options.pins && isFunction(pattern, 'Pin')) {
    const raw = (operator: string, op: Expression) =>
      pattern.engine.function(operator, [op], { form: 'raw' });
    const valueOptions = { ...options, pins: false, literal: true };
    return signedTerms(pattern.op1, negative, valueOptions).map((term) =>
      isFunction(term, 'Negate')
        ? raw('Negate', raw('Pin', term.op1))
        : raw('Pin', term)
    );
  }
  if (isFunction(pattern, 'Add'))
    return pattern.ops.flatMap((op) => signedTerms(op, negative, options));
  if (isFunction(pattern, 'Subtract') && pattern.nops === 2)
    return [
      ...signedTerms(pattern.op1, negative, options),
      ...signedTerms(pattern.op2, !negative, options),
    ];
  if (isFunction(pattern, 'Negate'))
    return signedTerms(pattern.op1, !negative, options);
  if (!negative) return [pattern];

  // To subtract `-3` is to add `3`
  if (hasNegativeCoefficient(pattern, options, true))
    return [oppositeTerm(pattern)];
  return [pattern.engine.function('Negate', [pattern], { form: 'raw' })];
}

/**
 * True when `expr` is a term that a difference subtracts and that its
 * canonical form does not write with `Negate`: a negative number, or a
 * product or a quotient with a negative coefficient.
 *
 * The canonical form of `x - (y - 1) / z` and of `x + (1 - y) / z` is the
 * same, so in a difference (`signedTerm`), a quotient whose numerator is a
 * sum is a subtracted term when a term of the numerator is negative. Outside
 * a difference, it is an opposite only when every term of the numerator is
 * negative: `(x - y) / z` and `(y - x) / z` would otherwise both be
 * opposites, and a rule that moves the sign would rewrite each into the
 * other.
 */
function hasNegativeCoefficient(
  expr: Expression,
  options: MatchOptions,
  signedTerm: boolean
): boolean {
  if (isNumber(expr)) return expr.re < 0 || (expr.re === 0 && expr.im < 0);
  if (!isFunction(expr) || !headAdmits('Negate', expr, options)) return false;
  // The structural form of a complex number is a call
  if (expr.operator === 'Complex')
    return isNegativeTerm(expr.op1.isSame(0) ? expr.op2 : expr.op1, options);
  // The numerator of `-(y + 1) / z` is `-y - 1`
  if (expr.operator === 'Divide' || expr.operator === 'Rational') {
    if (!isFunction(expr.op1, 'Add') || !headAdmits('Add', expr.op1, options))
      return isNegativeTerm(expr.op1, options);
    const negative = (op: Expression) => isNegativeTerm(op, options);
    return signedTerm
      ? expr.op1.ops.some(negative)
      : expr.op1.ops.every(negative);
  }
  // The first factor carries the sign only when it is a coefficient
  // (`oppositeTerm()`): the opposite of `(-2x)·y` has no simpler form
  if (expr.operator === 'Multiply')
    return isCoefficient(expr.op1) && isNegativeTerm(expr.op1, options);
  return false;
}

function isNegativeTerm(expr: Expression, options: MatchOptions): boolean {
  if (isFunction(expr, 'Negate')) return headAdmits('Negate', expr, options);
  return hasNegativeCoefficient(expr, options, false);
}

/**
 * The opposite of a term. The coefficient of a product or of a quotient
 * carries the sign: the opposite of `-2y` is `2y`. A call of a user function
 * with the name of a library operator (`headAdmits()`) has no such parts.
 */
function oppositeTerm(expr: Expression): Expression {
  if (isNumber(expr)) return expr.neg();
  const form = isBoundNode(expr) ? 'structural' : 'raw';
  if (!headAdmits(expr.operator, expr, {}))
    return expr.engine.function('Negate', [expr], { form });
  if (isFunction(expr, 'Negate')) return expr.op1;
  if (isFunction(expr, 'Complex'))
    return withOperands(expr, expr.ops.map(oppositeTerm));
  if (
    (isFunction(expr, 'Multiply') && isCoefficient(expr.op1)) ||
    isFunction(expr, 'Divide') ||
    isFunction(expr, 'Rational')
  ) {
    const [first, ...rest] = expr.ops;
    const opposite =
      isFunction(first, 'Add') && headAdmits('Add', first, {})
        ? withOperands(first, first.ops.map(oppositeTerm))
        : oppositeTerm(first);
    return withOperands(expr, [opposite, ...rest]);
  }
  return expr.engine.function('Negate', [expr], { form });
}

/**
 * True when the first factor `expr` of a product carries its sign: a number,
 * in any of its structural forms, or an opposite. The opposite of `w·z`, which
 * has no such factor, is `Negate(Multiply(w, z))`.
 */
function isCoefficient(expr: Expression): boolean {
  if (isNumber(expr)) return true;
  if (!isFunction(expr)) return false;
  if (expr.operator === 'Negate' || expr.operator === 'Complex') return true;
  return (
    ['Rational', 'Divide', 'Multiply', 'Sqrt'].includes(expr.operator) &&
    expr.ops.every(isCoefficient)
  );
}

/**
 * The call `expr` with other operands. A bound call keeps its binding: the
 * current scope can have a user function with the name of its operator.
 */
function withOperands(
  expr: Expression,
  ops: ReadonlyArray<Expression>
): Expression {
  const form = isBoundNode(expr) ? 'structural' : 'raw';
  return withCallableBinding(expr, () =>
    expr.engine.function(expr.operator, ops, { form })
  );
}

/** Assuming expr is a function, attempts to match the patterns
 * to the arguments of the function.
 */
function matchRecursive(
  expr: Expression,
  pattern: Expression,
  substitution: BoxedSubstitution,
  options: MatchOptions
): BoxedSubstitution | null {
  console.assert(isFunction(expr));
  if (!isFunction(expr)) return null;
  let result: BoxedSubstitution | null = null;
  for (const op of expr.ops) {
    const r = matchOnce(op, pattern, substitution, options);
    if (r !== null) {
      result = r;
      substitution = r;
    }
  }

  return result;
}

/** For some patterns, we accept "variants" to avoid having to
 * specify all possible forms of the pattern.
 *
 * For example, we accept `0+x` as a match for `x`, and
 * 'Square(x)' as a match for 'Power(x, 2)`.
 *
 * A variant that reads the operator of the subject (`a - b` read as
 * `a + (-b)`) is tried only when the pattern head admits the subject call
 * (`headAdmits()`): a call of a user function `Negate` is not a negation.
 * The test is made on the subject, before the variant is built: the variant
 * is a raw node, which has no binding.
 */
function matchVariations(
  expr: Expression,
  pattern: Expression,
  substitution: BoxedSubstitution,
  options: MatchOptions
): BoxedSubstitution | null {
  if (!options.useVariations) return null;
  const ce = expr.engine;
  const varOptions = { ...options, acceptVariants: false };

  const matchVariation = (op: string, ops: ReadonlyArray<ExpressionInput>) =>
    matchOnce(
      ce.function(op, ops, { form: 'raw' }),
      pattern,
      substitution,
      varOptions
    );

  const operator = pattern.operator;

  if (operator === 'Negate') {
    // 0 -> -x (if x=0)
    if (expr.isSame(0) && isFunction(pattern))
      return matchOnce(ce.Zero, pattern.op1, substitution, varOptions);
  }

  if (operator === 'Add') {
    // x -> 0+x
    let result = matchVariation('Add', [0, expr]);
    if (result !== null) return result;

    // a-b -> a+(-b)
    if (isFunction(expr, 'Subtract') && headAdmits(operator, expr, options))
      result = matchVariation('Add', [expr.op1, ['Negate', expr.op2]]);

    if (result !== null) return result;
  }

  // The pattern is ['Subtract', a, b]
  if (operator === 'Subtract') {
    // a -> a-0
    let result = matchVariation('Subtract', [expr, 0]);
    if (result !== null) return result;

    // -a -> 0-a
    if (isFunction(expr, 'Negate') && headAdmits(operator, expr, options))
      result = matchVariation('Subtract', [0, expr.op1]);

    if (result !== null) return result;
  }

  // The pattern is ['Multiply', a, b]
  if (operator === 'Multiply') {
    // x -> 1*x
    let result = matchVariation('Multiply', [1, expr]);
    if (result !== null) return result;

    // -x -> -1*x
    if (isFunction(expr, 'Negate') && headAdmits(operator, expr, options)) {
      result = matchVariation('Multiply', [-1, expr.op1]);
      if (result !== null) return result;
    }

    // x/a -> (1/a)*x
    if (isFunction(expr, 'Divide') && headAdmits(operator, expr, options)) {
      result = matchVariation('Multiply', [expr.op1, ['Divide', 1, expr.op2]]);
      if (result !== null) return result;
    }
  }

  if (operator === 'Divide') {
    // x/1 -> x
    const result = matchVariation('Divide', [expr, 1]);
    if (result !== null) return result;
  }

  if (operator === 'Square') {
    // Power(x, 2) -> Square(x)
    const result = matchVariation('Power', [expr, 2]);
    if (result !== null) return result;
  }

  if (operator === 'Exp') {
    // Power(E, x) -> Exp(x): a subject `e^z` (canonicalized to
    // `Power(E, z)`) matches an `Exp` pattern as `Exp(z)`
    if (
      isFunction(expr, 'Power') &&
      isLibraryConstant(expr.op1, 'ExponentialE') &&
      headAdmits(operator, expr, options)
    ) {
      const result = matchVariation('Exp', [expr.op2]);
      if (result !== null) return result;
    }
  }

  if (operator === 'Power' && isFunction(pattern)) {
    // Square(x) -> Power(x, 2)
    if (pattern.op2.re === 2 && pattern.op2.im === 0) {
      const result = matchVariation('Square', [expr]);
      if (result !== null) return result;
    }
    // Exp(x) -> Power(E, x)
    if (isLibraryConstant(pattern.op1, 'ExponentialE')) {
      const result = matchVariation('Exp', [expr]);
      if (result !== null) return result;
    }
    // x -> Power(x, 1)
    {
      const result = matchVariation('Power', [expr, 1]);
      if (result !== null) return result;
    }
  }

  return null;
}

/**
 *
 * Try all needed permutations of the operands of a pattern expression, against the operands of a
 * match target. Assumes that *expr* and *pattern* have the same operator.
 *
 * For patterns containing sequence wildcards (__) with anchor elements (non-wildcards),
 * uses anchor-based matching: anchors match against specific expression elements,
 * and sequence wildcards capture ALL remaining elements.
 *
 * @param expr
 * @param pattern
 * @param substitution
 * @param options
 * @returns
 */
function matchPermutation(
  expr: Expression,
  pattern: Expression,
  substitution: BoxedSubstitution,
  options: MatchOptions
): BoxedSubstitution | null {
  console.assert(expr.operator === pattern.operator);
  console.assert(isFunction(expr) && isFunction(pattern));
  if (!isFunction(expr) || !isFunction(pattern)) return null;

  const patternOps = pattern.ops;
  const exprOps = expr.ops;

  // === Phase 1.1: Arity Guard ===
  // Count wildcard types in pattern for early rejection
  let universalCount = 0;
  let sequenceCount = 0;
  let optionalSequenceCount = 0;
  let anchorCount = 0;

  for (const op of patternOps) {
    const wType = patternWildcardType(op, options);
    if (wType === null) {
      anchorCount++;
    } else if (wType === 'Wildcard') {
      universalCount++;
    } else if (wType === 'Sequence') {
      sequenceCount++;
    } else {
      optionalSequenceCount++;
    }
  }

  // Arity feasibility check
  if (sequenceCount === 0 && optionalSequenceCount === 0) {
    // Without sequence wildcards, lengths must match exactly
    if (exprOps.length !== patternOps.length) return null;
  } else {
    // With sequence wildcards, ensure minimum operands available
    // Each universal wildcard needs 1, each sequence wildcard needs at least 1
    const minRequired = anchorCount + universalCount + sequenceCount;
    if (exprOps.length < minRequired) return null;
  }

  // === Phase 1.2: Anchor Fingerprint ===
  // Verify all anchors exist in expression (handles multiplicity)
  // An operand that holds a `Negate` is left out: the subject can write the
  // opposite in another syntax (`-3` for `Negate(3)`, `-2y` for
  // `Negate(2y)`), which `matchOnce()` reads. So is an operand that holds a
  // pinned value (the option `pins`): `Pin(v)` is not the syntax of `v`.
  const isLiteralAnchor = (op: Expression) =>
    (options.literal || !hasWildcards(op)) &&
    !holdsCall(op, 'Negate') &&
    !(options.pins && holdsCall(op, 'Pin'));
  if (anchorCount > 0) {
    // Phase 3: Use hash bucketing for patterns with many anchors (4+)
    // against large expressions (6+) to reduce O(n*m) to O(n+m) average case
    if (anchorCount >= 4 && exprOps.length >= 6) {
      // Build hash index: hash -> list of indices with that hash
      const hashIndex = new Map<number, number[]>();
      for (let i = 0; i < exprOps.length; i++) {
        const h = exprOps[i].hash;
        const bucket = hashIndex.get(h);
        if (bucket) bucket.push(i);
        else hashIndex.set(h, [i]);
      }

      // Track which expression indices have been used
      const usedIndices = new Set<number>();

      for (const op of patternOps) {
        if (isLiteralAnchor(op)) {
          const h = op.hash;
          const candidates = hashIndex.get(h);
          if (!candidates) return null; // No candidates with this hash

          // Find a matching candidate that hasn't been used
          let found = false;
          for (const idx of candidates) {
            // Anchor matching compares a PATTERN operand (raw by
            // construction — see `sameSyntactic`) against subject operands, so
            // it asks about syntax, not about which binding a symbol denotes.
            // A call of the pattern that is a library name admits only a
            // call of the library operator (`sameLiteral()`).
            if (
              !usedIndices.has(idx) &&
              sameLiteral(exprOps[idx], op, options)
            ) {
              usedIndices.add(idx);
              found = true;
              break;
            }
          }
          if (!found) return null; // Anchor not found
        }
      }
    } else {
      // Original linear approach for small cases
      const availableOps = [...exprOps];
      for (const op of patternOps) {
        if (isLiteralAnchor(op)) {
          const idx = availableOps.findIndex((e) =>
            sameLiteral(e, op, options)
          );
          if (idx === -1) return null; // Anchor not found
          availableOps.splice(idx, 1); // Remove to handle multiplicity
        }
      }
    }
  }

  // === Phase 2: Universal Anchoring ===
  // Use anchor-based matching for all patterns with anchors (not just sequence wildcards)
  const hasAnchor = anchorCount > 0;

  if (hasAnchor) {
    const result = matchCommutativeWithAnchors(
      expr,
      pattern,
      substitution,
      options
    );
    if (result !== null) return result;
    // Fall through to permutation only if anchor-based matching fails
  }
  // Fall back to permutation-based matching
  // Filter out invalid permutations with consecutive multi-element wildcards:
  // - Sequence followed by Sequence or OptionalSequence
  // - OptionalSequence followed by Sequence or OptionalSequence
  // Note: Sequence/OptionalSequence followed by universal Wildcard (_) is VALID
  // because the single-element wildcard provides an anchor point.
  const cond = (xs: ReadonlyArray<Expression> /* , generated: Set<string> */) =>
    !xs.some((x, index) => {
      const xType = patternWildcardType(x, options);
      if (xType !== 'Sequence' && xType !== 'OptionalSequence') return false;

      const next = xs[index + 1];
      if (!next) return false;

      const nextType = patternWildcardType(next, options);
      // Only exclude consecutive multi-element wildcards
      return nextType === 'Sequence' || nextType === 'OptionalSequence';
    });

  const patterns = permutations(patternOps, cond);

  for (const pat of patterns) {
    const result = matchArguments(expr, pat, substitution, options);
    if (result !== null) return result;
  }
  return null;
}

/**
 * Match pattern operands against expression operands using anchor-based matching.
 *
 * For commutative operators with sequence wildcards and anchors (non-wildcard elements),
 * this allows anchors to match anywhere in the expression, with ALL remaining elements
 * captured by sequence wildcards.
 *
 * This solves the case where permuting pattern operands alone isn't sufficient:
 * Pattern: ['Add', 1, '__a'] matching Expression: ['Add', 'x', 1, 2, 3, 5]
 * - Anchor `1` matches position 1 in the expression
 * - Sequence `__a` captures all remaining: ['x', 2, 3, 5] → ['Add', 'x', 2, 3, 5]
 */
// Maximum number of combinations to try before giving up (prevents exponential blowup)
const MAX_COMBINATIONS = 1000;

/**
 * The number of captures that `matchCommutativeWithAnchors()` tries for a
 * pattern of wildcards only, before it gives up. The number of ways to give
 * the operands to the wildcards grows as a factorial, and a wildcard that
 * occurs twice can refuse them all: `_p·_q·…·_p` for a product of twelve
 * different symbols.
 */
const MAX_WILDCARD_CAPTURES = 100_000;

/**
 * Calculate anchor specificity for ordering.
 * Higher specificity = more constrained = should match first.
 * - Number literals: highest specificity (exact match)
 * - Symbols: high specificity
 * - Simple functions: medium specificity
 * - Complex expressions: lower specificity
 */
function anchorSpecificity(anchor: Expression): number {
  if (isNumber(anchor)) return 100;
  if (isSymbol(anchor)) return 80;
  if (isString(anchor)) return 90;
  // Functions - specificity based on depth/complexity
  if (isFunction(anchor)) {
    // More operands = more specific
    const opCount = anchor.nops;
    // Count non-wildcard children for extra specificity
    let nonWildcardChildren = 0;
    for (const op of anchor.ops) {
      if (wildcardType(op) === null) nonWildcardChildren++;
    }
    return 50 + opCount + nonWildcardChildren * 5;
  }
  return 0;
}

function matchCommutativeWithAnchors(
  expr: Expression,
  pattern: Expression,
  substitution: BoxedSubstitution,
  options: MatchOptions
): BoxedSubstitution | null {
  const ce = expr.engine;
  if (!isFunction(expr) || !isFunction(pattern)) return null;
  const patternOps = pattern.ops;
  const exprOps = [...expr.ops];

  // Categorize pattern operands
  const anchors: Expression[] = [];
  const universalWildcards: Expression[] = [];
  const sequenceWildcards: Expression[] = [];
  const optionalSeqWildcards: Expression[] = [];

  for (const op of patternOps) {
    const wType = patternWildcardType(op, options);
    if (wType === null) {
      anchors.push(op);
    } else if (wType === 'Wildcard') {
      universalWildcards.push(op);
    } else if (wType === 'Sequence') {
      sequenceWildcards.push(op);
    } else {
      // OptionalSequence
      optionalSeqWildcards.push(op);
    }
  }

  // Early termination: check if we have enough elements
  const minNeeded =
    anchors.length + universalWildcards.length + sequenceWildcards.length;
  const maxAllowed =
    anchors.length +
    universalWildcards.length +
    (sequenceWildcards.length + optionalSeqWildcards.length > 0 ? Infinity : 0);

  if (exprOps.length < minNeeded) return null;
  if (
    sequenceWildcards.length === 0 &&
    optionalSeqWildcards.length === 0 &&
    exprOps.length > maxAllowed
  )
    return null;

  // Sort anchors by specificity (most specific first)
  // This reduces backtracking by pruning impossible branches early
  const sortedAnchors = [...anchors].sort(
    (a, b) => anchorSpecificity(b) - anchorSpecificity(a)
  );

  // The captures tried so far, and their limit
  let captureCount = 0;
  const maxCaptures = anchors.length === 0 ? MAX_WILDCARD_CAPTURES : Infinity;

  // Try to match anchors against expression elements using backtracking
  return tryMatchAnchors(0, exprOps, substitution);

  function tryMatchAnchors(
    anchorIndex: number,
    remainingOps: Expression[],
    sub: BoxedSubstitution
  ): BoxedSubstitution | null {
    // All anchors matched - now assign remaining ops to wildcards
    if (anchorIndex >= sortedAnchors.length) {
      return assignWildcards(remainingOps, sub);
    }

    // Early pruning: check if we have enough remaining elements
    const anchorsLeft = sortedAnchors.length - anchorIndex;
    const minWildcardNeeds =
      universalWildcards.length + sequenceWildcards.length;
    if (remainingOps.length < anchorsLeft + minWildcardNeeds) {
      return null;
    }

    const anchor = sortedAnchors[anchorIndex];

    // Find all positions where this anchor matches
    for (let i = 0; i < remainingOps.length; i++) {
      // Remove this element and try matching remaining anchors
      const finalResult = matchThen(
        remainingOps[i],
        anchor,
        sub,
        options,
        (captures) => {
          const newRemaining = [...remainingOps];
          newRemaining.splice(i, 1);
          return tryMatchAnchors(anchorIndex + 1, newRemaining, captures);
        }
      );
      if (finalResult !== null) return finalResult;
    }

    return null; // No position worked for this anchor
  }

  function assignWildcards(
    remainingOps: Expression[],
    sub: BoxedSubstitution
  ): BoxedSubstitution | null {
    const result: BoxedSubstitution | null = sub;

    // Calculate minimum required elements
    const neededForUniversal = universalWildcards.length;
    const minNeededForSequence = sequenceWildcards.length; // Each needs at least 1

    const totalNeeded = neededForUniversal + minNeededForSequence;

    if (remainingOps.length < totalNeeded) return null;

    // For multiple wildcards, we need to try different assignments
    // Use recursive backtracking to assign elements to wildcards
    return tryAssignWildcards(
      [...universalWildcards, ...sequenceWildcards, ...optionalSeqWildcards],
      remainingOps,
      result
    );
  }

  function tryAssignWildcards(
    wildcards: Expression[],
    remaining: Expression[],
    sub: BoxedSubstitution
  ): BoxedSubstitution | null {
    if (wildcards.length === 0) {
      // All wildcards assigned - remaining must be empty
      return remaining.length === 0 ? accepted(sub, options) : null;
    }

    const [wc, ...restWildcards] = wildcards;
    const wcType = wildcardType(wc);
    const wcName = wildcardName(wc)!;

    if (wcType === 'Wildcard') {
      // Universal wildcard - try each remaining element
      for (let i = 0; i < remaining.length; i++) {
        if (++captureCount > maxCaptures) return leftOut(options);
        const newSub = captureWildcard(wcName, remaining[i], sub);
        if (newSub !== null) {
          const newRemaining = [...remaining];
          newRemaining.splice(i, 1);
          const result = tryAssignWildcards(
            restWildcards,
            newRemaining,
            newSub
          );
          if (result !== null) return result;
        }
      }
      return null;
    }

    // The last wildcard takes all the elements that are left: with fewer, the
    // match is not complete.
    const isLast = restWildcards.length === 0;

    if (wcType === 'Sequence') {
      // Sequence wildcard needs at least 1 element
      // Try capturing different numbers of elements (greedy: start with all)
      const maxCapture = remaining.length - countMinNeeded(restWildcards);
      const minCapture = isLast ? Math.max(1, maxCapture) : 1;

      for (let count = maxCapture; count >= minCapture; count--) {
        // Try capturing 'count' elements from any positions
        if (captureCount > maxCaptures) return leftOut(options);
        const combinations = getCombinations(remaining.length, count);
        for (const indices of combinations) {
          if (++captureCount > maxCaptures) return leftOut(options);
          const captured = indices.map((i) => remaining[i]);
          const capturedExpr = wrapCaptured(captured);
          const newSub = captureWildcard(wcName, capturedExpr, sub);
          if (newSub !== null) {
            const newRemaining = remaining.filter(
              (_, i) => !indices.includes(i)
            );
            const result = tryAssignWildcards(
              restWildcards,
              newRemaining,
              newSub
            );
            if (result !== null) return result;
          }
        }
      }
      return null;
    }

    // OptionalSequence - can capture 0 or more elements
    const maxCapture = remaining.length - countMinNeeded(restWildcards);

    const minCapture = isLast ? maxCapture : 0;

    for (let count = maxCapture; count >= minCapture; count--) {
      if (count === 0) {
        // Capture identity element: an empty `Sequence` for an operator
        // other than `Add` and `Multiply`, which a substitution splices out
        // of the operands (`Nothing` would be kept as an operand).
        const identity =
          expr.operator === 'Add'
            ? ce.Zero
            : expr.operator === 'Multiply'
              ? ce.One
              : ce._fn('Sequence', []);
        const newSub = captureWildcard(wcName, identity, sub);
        if (newSub !== null) {
          const result = tryAssignWildcards(restWildcards, remaining, newSub);
          if (result !== null) return result;
        }
      } else {
        if (captureCount > maxCaptures) return leftOut(options);
        const combinations = getCombinations(remaining.length, count);
        for (const indices of combinations) {
          if (++captureCount > maxCaptures) return leftOut(options);
          const captured = indices.map((i) => remaining[i]);
          const capturedExpr = wrapCaptured(captured);
          const newSub = captureWildcard(wcName, capturedExpr, sub);
          if (newSub !== null) {
            const newRemaining = remaining.filter(
              (_, i) => !indices.includes(i)
            );
            const result = tryAssignWildcards(
              restWildcards,
              newRemaining,
              newSub
            );
            if (result !== null) return result;
          }
        }
      }
    }
    return null;
  }

  function countMinNeeded(wildcards: Expression[]): number {
    return wildcards.reduce((sum, wc) => {
      const wType = wildcardType(wc);
      if (wType === 'Wildcard') return sum + 1;
      if (wType === 'Sequence') return sum + 1;
      return sum; // OptionalSequence needs 0
    }, 0);
  }

  function wrapCaptured(captured: Expression[]): Expression {
    if (captured.length === 1) return captured[0];
    // For associative operators, wrap in the same operator
    const def = ce.lookupDefinition(expr.operator);
    if (def && isOperatorDef(def) && def.operator.associative) {
      return ce.function(expr.operator, captured, { form: 'raw' });
    }
    return ce.function('Sequence', captured, { form: 'raw' });
  }

  function getCombinations(n: number, k: number): number[][] {
    // Early check: if combinations would exceed limit, return empty
    // C(n,k) = n! / (k! * (n-k)!)
    // Use approximation to avoid computing large factorials
    if (n > 20 && k > 2 && k < n - 2) {
      // For large n and moderate k, combinations grow fast
      // Approximate: if n > 15 and k > 3, check more carefully
      let approxCount = 1;
      for (let i = 0; i < Math.min(k, n - k); i++) {
        approxCount = (approxCount * (n - i)) / (i + 1);
        if (approxCount > MAX_COMBINATIONS) {
          leftOut(options);
          return [];
        }
      }
    }

    // Generate all combinations of k indices from 0..n-1
    const result: number[][] = [];
    const combo: number[] = [];

    function backtrack(start: number) {
      if (result.length >= MAX_COMBINATIONS) {
        leftOut(options);
        return;
      }
      if (combo.length === k) {
        result.push([...combo]);
        return;
      }
      // Stop where too few indices are left to complete the combination.
      // Without this bound the search visits every subset of fewer than `k`
      // indices: for `k = n - 1` that is about `2^n` steps for `n`
      // combinations. Solving `x + x^2 + … + x^{23} + sin(x) = 2`, whose
      // root templates capture all the other terms of the sum with a
      // sequence wildcard, took 39 s. The combinations and their order do
      // not change.
      for (let i = start; i <= n - (k - combo.length); i++) {
        combo.push(i);
        backtrack(i + 1);
        combo.pop();
      }
    }

    backtrack(0);
    return result;
  }
}

/**
 * Match the operands of `expr` with the operands of `pattern`, for an
 * operator whose operands a pattern can give in any order
 * (`commutativeMatch`). `expr` and `pattern` are calls of the same operator.
 *
 * A product that keeps the order of its matrix operands
 * (`orderedProductOperands()`) is not commutative: `C·A` and `A·C` are two
 * different values. Such a product is matched by `matchOrderedProduct()`.
 */
function matchCommutative(
  expr: Expression,
  pattern: Expression,
  substitution: BoxedSubstitution,
  options: MatchOptions
): BoxedSubstitution | null {
  if (!isFunction(expr) || !isFunction(pattern)) return null;
  // The permutation search is bounded (its permutation generator refuses
  // more than six operands, and the anchor-based path has its own
  // combination cap), so a pattern it declines could still match in the
  // written order. The match in the written order is one of the
  // permutations: the bound must not lose it.
  //
  // The permutations take the operands of the subject in their order, so a
  // wildcard of `_k·__v` takes the first factor of `a·b·c` or the last one.
  // The last search tries each operand. For a pattern with an operand that is
  // not a wildcard, `matchPermutation()` made it.
  const onlyWildcards = pattern.ops.every(
    (op) => patternWildcardType(op, options) !== null
  );
  const inAnyOrder = (options: MatchOptions) =>
    matchPermutation(expr, pattern, substitution, options) ??
    matchArguments(expr, pattern.ops, substitution, options) ??
    (onlyWildcards
      ? matchCommutativeWithAnchors(expr, pattern, substitution, options)
      : null);

  // With `accept`, a match in any order is not given to the test when the
  // product keeps the order of its matrix operands: the search in any order
  // stops at its first match, and the ordered search below replaces it.
  const accept = options.accept;
  if (accept !== undefined && expr.operator === 'Multiply') {
    let ordered: ReadonlyArray<boolean> | undefined;
    let known = false;
    const result = inAnyOrder({
      ...options,
      accept: (captures) => {
        if (!known) ordered = orderedProductOperands(expr.ops);
        known = true;
        return ordered !== undefined || accept(captures);
      },
    });
    if (ordered === undefined) return result;
    return (
      matchArguments(expr, pattern.ops, substitution, options) ??
      matchOrderedProduct(expr.ops, ordered, pattern.ops, substitution, options)
    );
  }

  const result = inAnyOrder(options);

  // The search above takes the operands in any order, so its match is not
  // one for a product of matrices. The test for such a product reads the
  // type of each operand, so it is made only for a product that matches in
  // some order: most products that a rule is tried on match in none, and a
  // product that matches in no order does not match in the written order.
  if (result === null || expr.operator !== 'Multiply') return result;
  const ordered = orderedProductOperands(expr.ops);
  if (ordered === undefined) return result;
  // The match in the written order moves no operand, so it is a match for
  // a product of matrices too. It is tried first: a pattern whose operands
  // are in the order of the subject (`_k·__x` for `2·A·B`) keeps the
  // captures it has for a commutative product.
  return (
    matchArguments(expr, pattern.ops, substitution, options) ??
    matchOrderedProduct(expr.ops, ordered, pattern.ops, substitution, options)
  );
}

/**
 * The number of steps of the search of `matchOrderedProduct()` before it
 * gives up. The search tries each scalar operand for each operand of the
 * pattern, each number of ordered operands for each sequence wildcard, and
 * each sequence wildcard for each scalar operand that is left, so its time
 * grows as a power of the number of operands. A product that reaches the
 * limit does not match.
 */
const MAX_ORDERED_PRODUCT_STEPS = 1000;

/**
 * Match the operands `ops` of a product of matrices with the operands
 * `patterns` of a pattern that is a product. `ordered[i]` is `true` when
 * `ops[i]` keeps its written order (a matrix, or an operand that can be
 * one), and `false` when it is a scalar (`orderedProductOperands()`).
 *
 * The product of two matrices does not commute, and a scalar commutes with
 * every operand. So the operands of the pattern are taken in their written
 * order, and each one matches any scalar operand that is not taken yet or
 * the next ordered operand: `A·C` does not match `C·A`, and `A·_k·C` matches
 * both `2·A·C` and `A·B·C`. A scalar operand is tried first, so a wildcard
 * that can take a scalar or a matrix takes the scalar. A sequence wildcard
 * (`__x`, `___x`) takes the next ordered operands, as many as the match
 * needs. The scalar operands that no operand of the pattern takes go to the
 * sequence wildcards (`captureSequences()`): `A·__x` matches `2·A·B` with
 * `2·B` for `__x`.
 *
 * The classification comes from the operands of the subject, not from the
 * pattern: the names of the pattern of a rule are not bound to the
 * declarations of the caller, so their types do not say which are matrices.
 */
function matchOrderedProduct(
  ops: ReadonlyArray<Expression>,
  ordered: ReadonlyArray<boolean>,
  patterns: ReadonlyArray<Expression>,
  substitution: BoxedSubstitution,
  options: MatchOptions
): BoxedSubstitution | null {
  const scalars = ops.filter((_, i) => !ordered[i]);
  const tensors = ops.filter((_, i) => ordered[i]);

  const isSequence = patterns.map((p) => {
    const type = patternWildcardType(p, options);
    return type === 'Sequence' || type === 'OptionalSequence';
  });
  if (!isSequence.some(Boolean) && patterns.length !== ops.length) return null;

  // The scalar operands that an operand of the pattern has taken.
  const taken = scalars.map(() => false);
  // For each sequence wildcard, the ordered operands it takes: those from
  // `runs[i][0]` to `runs[i][1]`, the last one excluded.
  const runs: ([number, number] | undefined)[] = patterns.map(() => undefined);
  let steps = 0;

  // The captures of the sequence wildcards, once every other operand of the
  // pattern has its operand. Each scalar that is left goes to one sequence
  // wildcard: the first wildcard is tried first, so it takes them all
  // unless another wildcard needs one. A wildcard `__x` takes one operand or
  // more, so `__x·A·__y·B` matches `s·t·A·B` with `s` for `__x` and `t` for
  // `__y`, and a wildcard that has a value already takes the same value.
  const captureSequences = (
    sub: BoxedSubstitution
  ): BoxedSubstitution | null => {
    const rest = scalars.filter((_, i) => !taken[i]);
    const sequences = patterns.flatMap((_, i) => (runs[i] ? [i] : []));
    if (sequences.length === 0)
      return rest.length > 0 ? null : accepted(sub, options);
    // `shares[n]` holds the scalars that go to the wildcard `sequences[n]`.
    const shares: Expression[][] = sequences.map(() => []);

    const capture = (): BoxedSubstitution | null => {
      let result: BoxedSubstitution | null = sub;
      for (let n = 0; n < sequences.length && result !== null; n++) {
        const i = sequences[n];
        const [start, end] = runs[i]!;
        const captured = [...shares[n], ...tensors.slice(start, end)];
        if (captured.length === 0 && wildcardType(patterns[i]) === 'Sequence')
          return null;
        result = captureWildcard(
          wildcardName(patterns[i])!,
          capturedProduct(ops[0].engine, captured),
          result
        );
      }
      return result === null ? null : accepted(result, options);
    };

    // Give the scalars from `rest[k]` to the wildcards.
    const share = (k: number): BoxedSubstitution | null => {
      steps += 1;
      if (steps > MAX_ORDERED_PRODUCT_STEPS) return leftOut(options);
      if (k === rest.length) return capture();
      for (const scalarsOfWildcard of shares) {
        scalarsOfWildcard.push(rest[k]);
        const result = share(k + 1);
        scalarsOfWildcard.pop();
        if (result !== null) return result;
      }
      return null;
    };
    return share(0);
  };

  // Match the operands of the pattern from `patterns[i]`, with the ordered
  // operands from `tensors[j]` and the scalars that are not taken.
  const search = (
    i: number,
    j: number,
    sub: BoxedSubstitution
  ): BoxedSubstitution | null => {
    steps += 1;
    if (steps > MAX_ORDERED_PRODUCT_STEPS) return leftOut(options);
    if (i === patterns.length)
      return j === tensors.length ? captureSequences(sub) : null;
    const pattern = patterns[i];

    if (isSequence[i]) {
      for (let end = j; end <= tensors.length; end++) {
        runs[i] = [j, end];
        const result = search(i + 1, end, sub);
        if (result !== null) return result;
      }
      runs[i] = undefined;
      return null;
    }

    for (let k = 0; k < scalars.length; k++) {
      if (taken[k]) continue;
      const result = matchThen(
        scalars[k],
        pattern,
        sub,
        options,
        (captures) => {
          taken[k] = true;
          const rest = search(i + 1, j, captures);
          taken[k] = false;
          return rest;
        }
      );
      if (result !== null) return result;
    }
    if (j < tensors.length)
      return matchThen(tensors[j], pattern, sub, options, (captures) =>
        search(i + 1, j + 1, captures)
      );
    return null;
  };

  return search(0, 0, substitution);
}

/**
 * The value that a sequence wildcard of a product captures: `1` for no
 * operand, the operand when there is one, and their product, in the order
 * given, when there are more (as `captureOps()` of `matchArguments()`).
 */
function capturedProduct(
  ce: Expression['engine'],
  ops: ReadonlyArray<Expression>
): Expression {
  if (ops.length === 0) return ce.One;
  if (ops.length === 1) return ops[0];
  return ce.function('Multiply', ops, { form: 'raw' });
}

/**
 * Match a list of patterns against operands of expression, appending wildcards (named) to
 * *substitution* (along the way). If a successful match, returns the new substitution (or the same
 * if no named wildcard), or *null* for no match.
 *
 * @param expr
 * @param patterns
 * @param substitution
 * @param options
 * @returns
 */
function matchArguments(
  expr: Expression,
  patterns: ReadonlyArray<Expression>,
  substitution: BoxedSubstitution,
  options: MatchOptions
): BoxedSubstitution | null {
  if (patterns.length === 0) {
    if (isFunction(expr) && expr.ops.length === 0)
      return accepted(substitution, options);
    return null;
  }

  const ce = patterns[0].engine;

  // The options of a test of one operand alone, before the rest of the
  // pattern is matched.
  const operandOptions: MatchOptions = { ...options, accept: undefined };

  // We're going to consume the ops array, so make a copy
  if (!isFunction(expr)) return null;
  let ops = [...expr.ops];

  return matchRemaining(patterns, substitution);

  /*
   * Local f().
   */
  /**
   * Match a list of patterns against *remaining* (locally scoped) `ops` and consume this list along
   * the way, whilst appending to `substitution`. If a complete/successful match, return this new
   * substitution; else return `null`.
   *
   * @note: calls recursively (permutations) for sequence wildcards
   *
   * @param patterns
   * @param substitution
   * @returns
   */
  function matchRemaining(
    patterns: ReadonlyArray<Expression>,
    substitution: BoxedSubstitution
  ): BoxedSubstitution | null {
    let result: BoxedSubstitution | null = { ...substitution };

    let i = 0; // Index in pattern

    while (i < patterns.length) {
      const pat = patterns[i];
      const argName = options.literal ? null : wildcardName(pat);

      if (argName !== null) {
        if (argName.startsWith('__')) {
          // Match 1 or more expressions (__) or 0 or more (___)
          const nextPattern = patterns[i + 1];

          const isOptionalSeq = argName.startsWith('___');

          if (nextPattern === undefined) {
            // No more args in the pattern after, go till the end
            if (ops.length === 0 && !isOptionalSeq) return null;
            result = captureWildcard(argName, captureOps(ops.length), result);
          } else {
            /** Total qty. of operands to be consumed by this sequence (of those remaining).
             * If a non-optional sequence, minimum must be 1.
             */
            let j = isOptionalSeq ? 0 : 1;

            // The next pattern should not be another required sequence wildcard
            // (^@todo?: validate beforehand; should never be permitted?)
            console.assert(
              !(
                isWildcard(nextPattern) &&
                wildcardType(nextPattern) === 'Sequence'
              )
            );

            // The next 'applicable' pattern.
            // If this sequence is qualified by one, or more optional-sequence wildcards, then these
            // should effectively be 'merged' with this sequence, and hence be marked as capturing
            // '0' operands. In this case, skip over these, arriving at the next applicable pattern,
            // and capture the optional wildcards subsequently.
            let nextAppPattern = nextPattern;
            let nextAppPatternIndex = i + 1;

            while (
              isWildcard(nextAppPattern) &&
              wildcardType(nextAppPattern) === 'OptionalSequence'
            ) {
              if (!patterns[nextAppPatternIndex + 1]) break;
              // @note: if pattern has been validated prior, the next should never be a '_'
              // (universal) or '__' (regular sequence) wildcard
              nextAppPattern = patterns[++nextAppPatternIndex];
            }

            // Set to `true` if there is at least one op. (remaining to be consumed) which matches
            // the next pattern.
            let found = false;
            while (!found && j < ops.length) {
              found =
                matchOnce(ops[j], nextAppPattern, result, operandOptions) !==
                null;
              if (!found) j += 1;
            }

            // The next pattern does not match against any of the remaining ops.
            if (!found) {
              // If not an optional-seq., can assume no overall match.
              if (!isOptionalSeq) return null;
              // Capture a 0-length match wildcard
              //(?Never?Must indicate being at end of ops. at this point...?)
              result = captureWildcard(argName, captureOps(0), result);
            } else {
              // If have encountered optional-sequences following this sequence wildcard, capture
              // these (i.e. as corresponding to 0 operands)
              if (nextAppPattern !== nextPattern) {
                // Index of pattern which is an optional-sequence Wildcard:
                let wildcardIndex = i + 1;
                while (wildcardIndex < nextAppPatternIndex && result !== null) {
                  result = captureWildcard(
                    wildcardName(patterns[wildcardIndex++])!,
                    captureOps(0),
                    result
                  );
                }
                // If capturing optional sequences failed, no match
                if (result === null) return null;
              }

              // A sequence wildcard has matched up until the *first* operand that the next (valid) pattern matches.
              // First try matching remaining ops. against remaining patterns with the sequence
              // only capturing the operands leading up to this...
              // Otherwise, continue to see if the next pattern matches (even) further ahead: and
              // allow this sequence wildcard to capture even more operands.
              // (^Necessary, for instance, if considering a pattern such as '...a + _n + b' matched
              // against '3 + 4 + x + b'...: the sequence will have initially captured just '3', but
              // this will result in a final overall no-match. In this case. allow the sequence to
              // capture '3 + 4' (finally permitting a 'total' match)
              // Save the substitution before entering the loop, so we can use it
              // for pattern matching checks even after matchRemaining returns null
              const savedSubstitution = result!;

              // When no sequence wildcard follows, the patterns that are left
              // take one operand each: this sequence takes all the others.
              const rest = patterns.slice(nextAppPatternIndex);
              let last = ops.length;
              if (!rest.some((x) => wildcardName(x)?.startsWith('__'))) {
                last = ops.length - rest.length;
                j = Math.max(j, last);
              }

              result = null;
              while (j <= last) {
                // Skip an operand that the next pattern does not match,
                // before the operands are copied and captured.
                if (
                  j < ops.length &&
                  matchOnce(
                    ops[j],
                    nextAppPattern,
                    savedSubstitution,
                    operandOptions
                  ) === null
                ) {
                  result = null;
                  j++;
                  continue;
                }

                // The match of the next operand counts no step when it has
                // one match (a wildcard, or see below), so this attempt does:
                // several sequences separated by such operands have a number
                // of splits that grows as a power of the number of operands.
                if (options.accept !== undefined && hasOneMatch(nextAppPattern))
                  countStep(options);

                // Snapshot the FULL remaining ops: the recursive `matchRemaining`
                // below consumes from this same shared array (`captureOps`
                // splices it, single wildcards shift it), so a failed attempt
                // must roll back *everything* it consumed — not just this
                // sequence's own capture. Restoring only the sequence capture
                // left the recursive attempt's consumption applied, silently
                // dropping operands from the match.
                const savedOps = [...ops];

                // Capture `j` operands for this sequence. `null` means the
                // capture *conflicts* with an existing binding for this
                // (repeated) wildcard: this split fails — a different `j` may
                // still produce a capture consistent with the prior binding,
                // so treat it like a failed recursive match, not a success
                // with the capture silently dropped.
                const capture = captureWildcard(
                  argName,
                  captureOps(j),
                  savedSubstitution
                );

                result =
                  capture === null ? null : matchRemaining(rest, capture);

                // A complete overall match with this sequence capturing 'j' operands.
                if (result) break;

                // No match: restore the shared ops array to its exact
                // pre-attempt state.
                ops = savedOps;

                j++;
              }

              // If successful, have matched til' the end: else, the result will be 'null'
              return result;
            }
          }
          /*
           * End of seq. wildcard matching
           */
        } else if (argName.startsWith('_')) {
          // Match a single expression
          if (ops.length === 0) return null;
          result = captureWildcard(argName, ops.shift()!, result);
        } else {
          result = matchOnce(ops.shift()!, pat, result, options);
        }
        /*
         * ↓Must be *non-wildcard*
         */
      } else {
        const arg = ops.shift();
        if (!arg) return null;
        // An operand with one match needs no call for the rest of the
        // pattern: a list pattern can have thousands of them.
        if (options.accept !== undefined && !hasOneMatch(pat)) {
          const rest = ops;
          return matchThen(arg, pat, result, options, (captures) => {
            ops = [...rest];
            return matchRemaining(patterns.slice(i + 1), captures);
          });
        }
        result = matchOnce(arg, pat, result, operandOptions);
      }

      if (result === null) return null;
      i += 1;
    }
    // If there are some arguments left in the subject that were not matched, it's
    // not a match
    if (ops.length > 0) return null;

    return accepted(result, options);

    /*
     * Local f.
     */
    /**
     *
     * Capture *qty* of remaining expessions/operands from the beginning of `ops` & return an an
     * appropriate expression, considering the containing expression operator.
     *
     * (Assumes that, given a `qty` of 0, the match *must* have been from an optional
     * sequence-wildcard match.)
     *
     * @param qty
     * @returns
     */
    function captureOps(qty: number): Expression {
      let value: Expression;
      if (qty < 1) {
        // Otherwise must be an optional-sequence match: this is permitted.
        if (expr.operator === 'Add') value = ce.Zero;
        else if (expr.operator === 'Multiply') value = ce.One;
        else value = ce._fn('Sequence', []);
      } else if (qty === 1) {
        // Capturing a single element/operand
        value = ops.shift()!;
      } else {
        // >1 operands captured
        const def = ce.lookupDefinition(expr.operator);
        const args = ops.splice(0, qty);
        if (def && isOperatorDef(def) && def.operator.associative) {
          value = ce.function(expr.operator, args, { form: 'raw' });
        } else {
          value = ce.function('Sequence', args, { form: 'raw' });
        }
      }

      return value;
    }
  }
}

/**
 * When useVariations is enabled and a commutative operator (Add/Multiply) has
 * fewer expression operands than pattern operands, try all ways to pick which
 * pattern ops are "missing" (identity terms), match the rest normally, then
 * resolve the missing ones.
 *
 * For Add: missing terms are 0 — a free wildcard inside a Multiply is set to 0
 * (since 0 * anything = 0).
 * For Multiply: missing terms are 1 — a free wildcard inside a Power is set to 0
 * (since anything^0 = 1).
 */
function matchWithMissingTerms(
  expr: Expression,
  pattern: Expression,
  substitution: BoxedSubstitution,
  options: PatternMatchOptions & { acceptVariants?: boolean },
  ce: Expression['engine']
): BoxedSubstitution | null {
  if (!isFunction(expr) || !isFunction(pattern)) return null;

  const operator = expr.operator;
  const identity =
    operator === 'Add' ? ce.Zero : operator === 'Multiply' ? ce.One : null;
  if (!identity) return null;

  const patOps = pattern.ops;
  const missing = patOps.length - expr.nops;
  if (missing <= 0) return null;

  // Try all combinations of which pattern ops are identity terms.
  // Sort so combinations with simpler identity terms are tried first
  // (a bare wildcard `_c` is a better identity candidate than a complex
  // pattern like `Multiply(_a, Power(_x, 2))`).
  const combos = combinations(patOps.length, missing);
  combos.sort((a, b) => {
    const scoreA = a.reduce((s, i) => s + patternComplexity(patOps[i]), 0);
    const scoreB = b.reduce((s, i) => s + patternComplexity(patOps[i]), 0);
    return scoreA - scoreB;
  });

  for (const identityIndices of combos) {
    const activePatOps = patOps.filter((_, i) => !identityIndices.includes(i));
    const identityPatOps = identityIndices.map((i) => patOps[i]);

    // Create a sub-pattern with only the active ops and try matching
    const subPattern = ce.function(operator, activePatOps, { form: 'raw' });
    let sub = matchCommutative(expr, subPattern, substitution, options);
    if (sub === null) continue;

    // For each identity pattern op, try to match it against the identity value
    let failed = false;
    for (const patOp of identityPatOps) {
      const result = matchIdentityTerm(patOp, identity, sub, options, ce);
      if (result === null) {
        failed = true;
        break;
      }
      sub = result;
    }
    if (!failed) return sub;
  }

  return null;
}

/**
 * True when it is certain that `expr` does not match `pattern` with captures
 * that pass `options.captureTest`, whatever `accept` says. For a search that stopped at a limit: with the pattern
 * `(Set(_a, _b, _c, ___r), 8)` and a pair that ends with `7`, the search tries
 * the elements of the set until the limit, and the pair never matches.
 *
 * The answer is `true` when a complete search finds no match, or when the
 * number of operands or the operands of the pattern, each tested alone, exclude
 * every match. It is `false` when that is not known.
 */
function cannotMatch(
  expr: Expression,
  pattern: Expression,
  substitution: BoxedSubstitution,
  options: MatchOptions
): boolean {
  const search = newSearch(expr.engine);
  const test = options.captureTest;
  const accept = (captures: BoxedSubstitution) =>
    test === undefined ||
    Object.keys(captures).every((name) => test(name, captures[name]));
  const anyMatch = { ...options, accept, search };
  if (matchOrStop(expr, pattern, substitution, anyMatch) !== null) return false;
  if (!search.incomplete) return true;

  if (!isFunction(expr) || !isFunction(pattern)) return false;
  const operator = pattern.operator;
  if (operator !== expr.operator && !operator.startsWith('_')) return false;
  // The operands of these patterns are not matched one by one with those of
  // the subject: `-(_a + _b)` matches a sum of opposites, and `_a - _b` is read
  // as a sum of signed terms (`matchSignedSum()`).
  if (
    operator === 'Negate' ||
    operator === 'Subtract' ||
    (operator === 'Add' &&
      pattern.ops.some((op) => ['Negate', 'Subtract'].includes(op.operator)))
  )
    return false;

  const ops = expr.ops;
  const patterns = pattern.ops;
  const isSequence = (p: Expression) => {
    const type = wildcardType(p);
    return type === 'Sequence' || type === 'OptionalSequence';
  };
  const required = patterns.filter(
    (p) => wildcardType(p) !== 'OptionalSequence'
  ).length;
  const first = patterns.findIndex(isSequence);
  if (first < 0 ? ops.length !== required : ops.length < required) return true;

  let known = substitution;
  const excludes = (i: number, p: Expression) =>
    cannotMatch(ops[i], p, known, options);

  if (patternOperatorDefinition(pattern)?.commutativeMatch === true)
    return !canAssign(
      patterns.filter((p) => !isSequence(p)),
      ops.length,
      (p, i) => !excludes(i, p)
    );

  // The operands before the first sequence and after the last one have one
  // position. The others match operands of the subject in their order.
  let last = patterns.length - 1;
  while (last >= 0 && !isSequence(patterns[last])) last--;
  const end = ops.length - (patterns.length - 1 - last);
  const fixed = patterns.flatMap((p, i): [number, Expression][] =>
    first < 0 || i < first
      ? [[i, p]]
      : i > last
        ? [[end + i - last - 1, p]]
        : []
  );
  // The name of such an operand has one value, which the other operands that
  // repeat the name must have too.
  for (const [i, p] of fixed) {
    if (!isWildcard(p)) continue;
    const captures = captureWildcard(wildcardName(p)!, ops[i], known);
    if (captures === null) return true;
    known = captures;
  }
  if (fixed.some(([i, p]) => excludes(i, p))) return true;
  if (first < 0) return false;
  let next = first;
  for (const p of patterns.slice(first, last)) {
    if (isSequence(p)) continue;
    while (next < end && excludes(next, p)) next++;
    if (next >= end) return true;
    next++;
  }
  return false;
}

/** True when each of `patterns` can have an operand of its own among `count`
 * operands, where `admits(p, i)` tells if the operand `i` can match `p`. */
function canAssign(
  patterns: ReadonlyArray<Expression>,
  count: number,
  admits: (p: Expression, i: number) => boolean
): boolean {
  // The pattern that has the operand `i`. A pattern takes an operand that is
  // free, or whose pattern can move to another operand.
  const holder: (number | undefined)[] = Array(count).fill(undefined);
  const table = patterns.map((): (boolean | undefined)[] => []);
  const assign = (n: number, tried: Set<number>): boolean => {
    for (let i = 0; i < count; i++) {
      if (tried.has(i) || !(table[n][i] ??= admits(patterns[n], i))) continue;
      tried.add(i);
      const other = holder[i];
      if (other === undefined || assign(other, tried)) {
        holder[i] = n;
        return true;
      }
    }
    return false;
  };
  return patterns.every((_, n) => assign(n, new Set()));
}

/**
 * The first match of `search` that `accept` accepts, or `null`.
 *
 * `search` gives its argument to the matcher (`InternalMatchOptions.accept`),
 * which asks it for each match. A match that the matcher did not ask it for
 * (the class of the subject has one match at most) is tested here.
 */
export function firstAccepted(
  accept: (captures: BoxedSubstitution) => boolean,
  search: (
    accept: (captures: BoxedSubstitution) => boolean
  ) => BoxedSubstitution | null
): BoxedSubstitution | null {
  let tested: BoxedSubstitution | undefined;
  const captures = search((x) => {
    tested = x;
    return accept(x);
  });
  if (captures === null || captures === tested) return captures;
  return accept(captures) ? captures : null;
}

/** Try to match a pattern operand against the identity value (0 for Add, 1
 * for Multiply). If direct matching fails and the pattern is a product with
 * a free wildcard, set that wildcard to 0 (since 0 * anything = 0). */
function matchIdentityTerm(
  patOp: Expression,
  identity: Expression,
  sub: BoxedSubstitution,
  options: PatternMatchOptions & { acceptVariants?: boolean },
  ce: Expression['engine']
): BoxedSubstitution | null {
  // Try direct match first (handles simple wildcards like _c → 0)
  const result = matchOnce(identity, patOp, sub, options);
  if (result !== null) return result;

  // For Add identity (0): if the pattern op is a Multiply, setting any
  // free wildcard to 0 makes the whole product 0
  if (identity.isSame(0) && isFunction(patOp, 'Multiply')) {
    for (const op of patOp.ops) {
      const wn = wildcardName(op);
      if (wn && !(wn in sub)) {
        return captureWildcard(wn, identity, sub);
      }
    }
  }

  // For Multiply identity (1): if the pattern op is a Power, setting the
  // exponent wildcard to 0 makes it anything^0 = 1
  if (identity.isSame(1) && isFunction(patOp, 'Power')) {
    const expOp = patOp.ops[1];
    if (expOp) {
      const wn = wildcardName(expOp);
      if (wn && !(wn in sub)) {
        return captureWildcard(wn, ce.Zero, sub);
      }
    }
  }

  return null;
}

/** Compute a complexity score for a pattern operand. Simpler patterns (bare
 * wildcards) get lower scores and are preferred as identity terms. */
function patternComplexity(expr: Expression): number {
  if (isWildcard(expr)) return 0;
  if (isNumber(expr) || isSymbol(expr) || isString(expr)) return 1;
  if (isFunction(expr))
    return 1 + expr.ops.reduce((s, op) => s + patternComplexity(op), 0);
  return 1;
}

/** Generate all combinations of `k` indices from `0..n-1` */
function combinations(n: number, k: number): number[][] {
  const result: number[][] = [];
  const combo: number[] = [];
  function backtrack(start: number) {
    if (combo.length === k) {
      result.push([...combo]);
      return;
    }
    // Stop where too few indices are left to complete the combination (see
    // `getCombinations()`): the combinations and their order do not change.
    for (let i = start; i <= n - (k - combo.length); i++) {
      combo.push(i);
      backtrack(i + 1);
      combo.pop();
    }
  }
  backtrack(0);
  return result;
}

/**
 * The function attempts to match a subject expression to a
 * [pattern](/compute-engine/guides/patterns-and-rules/).
 *
 * If the match is successful, it returns a `Substitution` indicating how to
 * transform the pattern to become the subject.
 *
 * If the expression does not match the pattern, it returns `null`.
 *
 * ## Canonicalization-Aware Matching
 *
 * The matching handles expressions that have been canonicalized to different
 * but mathematically equivalent forms:
 *
 * - **Rational/Divide**: A `Rational` pattern is treated as equivalent to
 *   `Divide`. Expressions like `['Rational', 'x', 2]` which are canonicalized
 *   to `['Multiply', ['Rational', 1, 2], 'x']` (i.e., `x * 1/2`) will still
 *   match a `['Divide', '_num', '_den']` or `['Rational', '_num', '_den']`
 *   pattern, returning `{_num: x, _den: 2}`.
 *
 * - **BoxedNumber rationals**: Numeric rationals like `['Rational', 3, 2]`
 *   which become `BoxedNumber` values will match `Divide` or `Rational`
 *   patterns by extracting the numerator and denominator.
 *
 * - **Power/Divide**: Expressions like `['Power', 'x', -1]` which are
 *   canonicalized to `['Divide', 1, 'x']` will match a `Power` pattern,
 *   returning `{_base: x, _exp: -1}`.
 *
 * - **Power/Root**: Expressions like `['Root', 'x', 3]` (cube root) will
 *   match a `Power` pattern, returning `{_base: x, _exp: ['Divide', 1, 3]}`.
 *
 * - **Subtract/Add**: Expressions like `['Subtract', 'x', 'y']` which are
 *   canonicalized to `['Add', 'x', ['Negate', 'y']]` will match a raw
 *   `['Subtract', '_a', '_b']` pattern (the pattern of a rule, or an
 *   expression made with `form: 'raw'`), returning `{_a: x, _b: y}`. A term
 *   with a negative coefficient is a subtracted term: for `x - 2y`, `_b` is
 *   `2y`. A chain is one sum: `_a - _b` does not match `x + y - z`.
 *
 * - **Negate/negative coefficient**: The canonical form of `-2y` is
 *   `['Multiply', -2, 'y']`, and `-3` is a number. Both match a
 *   `['Negate', '_a']` pattern, at any position in the pattern, returning
 *   `{_a: 2y}` and `{_a: 3}`.
 *
 * ## Library Names in a Pattern
 *
 * A pattern head that is the name of a library function (for example
 * `Sqrt`) means the library function, in every scope. It matches a call of
 * the library function only: in a scope where a user function `Sqrt` is
 * declared, a call `Sqrt(y)` of the user function does not match the
 * pattern `['Sqrt', '_x']`, and a library rule does not apply to it. The
 * same test is made when the matcher reads a subject in another form (a
 * `Multiply` read as a `Divide`, a `Negate` read as a `Subtract`). A
 * pattern head that is not a library name matches a call by its name. A
 * wildcard head (`['_f', '_x']`) captures the name of the operator.
 *
 * A wildcard that occurs more than once in the pattern (`['Tuple', '_x',
 * '_x']`) matches only parts of the subject with the same structure, the
 * same names, and call heads with the same binding: a call of the library
 * `Sqrt` and a call of a user function `Sqrt` are two different values.
 * Symbols are compared by name, so a variable bound by a scoped part of the
 * subject (the parameter `x` of a `Function`) matches the same variable in
 * another part (the `x` of `Limits(x, 0, 1)`).
 *
 * <!--
 * @consider?
 * - pattern 'validation' (not quite the right term in this context) here? In a similar way to the
 * check/condition supplied in 'matchPermutation()'? (i.e. inspect for redundant sequences of
 * wildcard combinations).
 * -->
 *
 */
export function match(
  subject: Expression,
  pattern: string | ExpressionInput,
  options?: InternalMatchOptions
): BoxedSubstitution | null {
  const ce = subject.engine;
  let autoWildcard = false;
  let boxedPattern: Expression;

  if (typeof pattern === 'string') {
    // String pattern: parse as LaTeX, auto-wildcard single-char symbols
    autoWildcard = true;
    boxedPattern = ce
      .expr(parseLatex(pattern) ?? 'Nothing')
      .map(
        (x) =>
          isSymbol(x) && x.symbol.length === 1 ? ce.symbol('_' + x.symbol) : x,
        { canonical: false }
      );
  } else if ('engine' in (pattern as object)) {
    // Already an Expression
    boxedPattern = pattern as Expression;
  } else {
    // Raw MathJSON — box it
    boxedPattern = ce.expr(pattern as ExpressionInput);
  }

  boxedPattern = boxedPattern.structural;

  // Note: Pattern validation is available via validatePattern() for explicit checks,
  // but not called here because canonicalization may reorder operands, making valid
  // patterns appear invalid. The permutation filter handles ambiguous cases during matching.

  // Default options. When a string pattern is used, default to flexible
  // matching (useVariations + matchMissingTerms) since the string convenience
  // implies "match flexibly".
  const useVariations = options?.useVariations ?? autoWildcard;
  const opts: MatchOptions = {
    recursive: options?.recursive ?? false,
    useVariations,
    acceptVariants: useVariations,
    matchPermutations: options?.matchPermutations ?? true,
    matchMissingTerms: options?.matchMissingTerms ?? autoWildcard,
    calculus: options?.calculus,
    literal: options?.literal,
    pins: options?.pins,
  };
  if (options?.accept !== undefined) {
    opts.search = newSearch(ce);
    opts.accept = acceptOnce(options.accept, opts.search);
  }

  // For string patterns, accept unprefixed keys in substitution
  // (e.g., { x: ce.expr('x') } becomes { _x: ce.expr('x') })
  let substitution = options?.substitution ?? {};
  if (autoWildcard && Object.keys(substitution).length > 0) {
    const prefixed: BoxedSubstitution = {};
    for (const [k, v] of Object.entries(substitution)) {
      if (k.startsWith('_')) {
        prefixed[k] = v;
      } else {
        // Only add the prefixed version if not already present
        if (!(`_${k}` in substitution)) prefixed[`_${k}`] = v;
        // Keep the original too (it might be a multi-char symbol)
        prefixed[k] = v;
      }
    }
    substitution = prefixed;
  }

  // Use 'structural' form, because we want to be able to
  // match the numerator/denominator of a fraction, for example.

  const expr = subject.structural;
  boxedPattern = boxedPattern.structural;
  const result = matchOrStop(expr, boxedPattern, substitution, opts);

  if (!result) {
    if (
      options?.onSearchLimit !== undefined &&
      opts.search?.incomplete &&
      !opts.search.settled &&
      !cannotMatch(expr, boxedPattern, substitution, {
        ...opts,
        captureTest: options.captureTest,
      })
    )
      options.onSearchLimit();
    return null;
  }

  // For string patterns: return only unprefixed keys, filtering out
  // self-matches (e.g., _x captured symbol x)
  if (autoWildcard) {
    const clean: BoxedSubstitution = {};
    for (const [k, v] of Object.entries(result)) {
      if (!k.startsWith('_')) continue;
      const name = k.slice(1);
      // Skip self-matches: wildcard _x captured symbol x
      if (isSymbol(v) && v.symbol === name) continue;
      clean[name] = v;
    }
    return clean;
  }

  return result;
}
