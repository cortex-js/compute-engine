import {
  operator,
  isEmptySequence,
  missingIfEmpty,
  nops,
  operand,
  operands,
  stringValue,
  symbol,
} from '../../../math-json/utils.js';
import { endsWithSuperscript, joinLatex } from '../tokenizer.js';
import { RING_CONSTANTS } from '../utils.js';
import { MathJsonExpression } from '../../../math-json/types.js';
import {
  LatexDictionary,
  LatexDictionaryEntry,
  Serializer,
  LatexString,
  Parser,
  Terminator,
  DIVISION_PRECEDENCE,
  POSTFIX_PRECEDENCE,
} from '../types.js';
import {
  BRACE_GROUP_CONNECTIVES,
  colonOverConnectives,
  tryInferRangeFromElements,
} from './definitions-core.js';
import { OPEN_DELIMITER_PREFIX } from '../parse.js';
import { matchingBracket, operandEnd } from '../lenient-ambiguity.js';

/**
 * Parse the body of an interval expression and create an Interval MathJSON expression.
 *
 * @param body - The parsed body between the delimiters (typically a Delimiter with comma separator)
 * @param openLeft - If true, the left endpoint is open (excluded)
 * @param openRight - If true, the right endpoint is open (excluded)
 * @returns An Interval expression or null if the body doesn't have exactly 2 elements
 */
function parseIntervalBody(
  body: MathJsonExpression,
  openLeft: boolean,
  openRight: boolean
): MathJsonExpression | null {
  // Handle empty body
  if (isEmptySequence(body)) return null;

  // Extract the two endpoints from the body
  // The body is typically a Delimiter with a comma separator: ["Delimiter", ["Sequence", a, b], ","]
  // or just a Sequence: ["Sequence", a, b]
  let elements: MathJsonExpression[];

  const h = operator(body);
  if (h === 'Delimiter') {
    const delim = stringValue(operand(body, 2));
    // Must be comma-separated
    if (delim !== ',' && delim !== '(,)' && delim !== '[,]') return null;
    const inner = operand(body, 1);
    if (operator(inner) === 'Sequence') {
      elements = [...operands(inner)];
    } else {
      elements = inner ? [inner] : [];
    }
  } else if (h === 'Sequence') {
    elements = [...operands(body)];
  } else {
    // Single element - not valid for interval
    return null;
  }

  // Intervals must have exactly two endpoints
  if (elements.length !== 2) return null;

  const [lower, upper] = elements;

  // Build the Interval expression with Open wrappers for open endpoints
  const lowerExpr: MathJsonExpression = openLeft ? ['Open', lower] : lower;
  const upperExpr: MathJsonExpression = openRight ? ['Open', upper] : upper;

  return ['Interval', lowerExpr, upperExpr];
}

/**
 * Read an ambiguous bracket pair as an interval when it appears as a direct
 * operand of a set operator or relation: in `x \in [1, 5]` or
 * `(-\infty, 0) \cup (0, \infty)`, `[a, b]` (parsed as a 2-element `List`)
 * is a closed interval and a parenthesized pair `(a, b)` is an open one.
 *
 * This reading happens HERE, at the LaTeX boundary. A directly-constructed
 * MathJSON `["List", a, b]` (or an Epsil `[a, b]` literal) is a two-element
 * collection, never an interval — set operations on it use collection
 * semantics (e.g. `Intersection([1,2], [2,3])` → `Set(2)`). Unambiguous
 * interval notations (`[a, b)`, `]a, b[`, …) have dedicated matchfix entries.
 */
function parsedIntervalOperand(
  expr: MathJsonExpression | null
): MathJsonExpression | null {
  if (expr === null) return null;

  // `[a, b]` — a bracket pair, parsed as a 2-element List. A function
  // literal is never the bound of an interval, so a pair with one stays a
  // list: `\prod_{q\in [a\mapsto a+1, a\mapsto 2a]}q(3)` iterates over the
  // two functions.
  if (operator(expr) === 'List' && nops(expr) === 2) {
    const [lower, upper] = [operand(expr, 1)!, operand(expr, 2)!];
    if (operator(lower) === 'Function' || operator(upper) === 'Function')
      return expr;
    return ['Interval', lower, upper];
  }

  // `(a, b)` — a parenthesized pair, parsed as a Delimiter sequence
  if (operator(expr) === 'Delimiter') {
    const delim = stringValue(operand(expr, 2)) ?? '(,)';
    if (delim !== ',' && delim !== '(,)' && delim !== '()') return expr;
    const body = operand(expr, 1);
    if (operator(body) === 'Sequence' && nops(body!) === 2)
      return [
        'Interval',
        ['Open', operand(body!, 1)!],
        ['Open', operand(body!, 2)!],
      ];
  }

  return expr;
}

/**
 * Tokens that may precede an opening bracket or paren without changing what
 * the operand is: a group start, plus every open-delimiter prefix the parser
 * accepts — `\left`/`\mleft`, the delimiter-class command `\mathopen` and the
 * delimiter-size commands.
 *
 * Derived from `OPEN_DELIMITER_PREFIX` (`parse.ts`), the authoritative table
 * the delimiter matcher itself uses, so this probe cannot drift from it as
 * spellings are added.
 */
const DELIMITER_SIZE_PREFIXES = ['<{>', ...Object.keys(OPEN_DELIMITER_PREFIX)];

/** The opening delimiters of the two ambiguous interval spellings. */
const AMBIGUOUS_OPEN_DELIMITERS = ['[', '\\lbrack', '(', '\\lparen'];

/**
 * True if the operand at token index `at` (the one about to be parsed, by
 * default) is spelled with a bracket or paren pair — the only spellings
 * `parsedIntervalOperand()` may re-read as an interval. An explicitly-named
 * `\operatorname{List}(a, b)` stays a `List`: that is how
 * `serializeSetOperand()` spells a two-element list in a set position, which
 * has no unambiguous bracket notation.
 *
 * For an operand that is ALREADY parsed — the lhs of an infix set operator —
 * pass `parser.operandStartIndex`, the position the innermost
 * `parseExpression` started its left operand at.
 *
 * Does not consume anything: the parser index is restored before returning.
 */
function atAmbiguousOpenDelimiter(parser: Parser, at?: number): boolean {
  return ambiguousOpenDelimiterIndex(parser, at) >= 0;
}

/**
 * The token index of the opening bracket or paren of the operand at token
 * index `at` (the one about to be parsed, by default), or `-1` if the operand
 * is not spelled with a bracket or paren pair. See
 * `atAmbiguousOpenDelimiter()`.
 *
 * Does not consume anything: the parser index is restored before returning.
 */
function ambiguousOpenDelimiterIndex(parser: Parser, at?: number): number {
  // The probe reads with `_readAt()`: a move back to the start of a left
  // operand that is already parsed keeps the diagnostics of that operand
  // (an undeclared name in `y \subset x`, CE-2660).
  return parser._readAt(at ?? parser.index, () => {
    parser.skipVisualSpace();
    while (DELIMITER_SIZE_PREFIXES.includes(parser.peek)) {
      parser.nextToken();
      parser.skipVisualSpace();
    }
    return AMBIGUOUS_OPEN_DELIMITERS.includes(parser.peek) ? parser.index : -1;
  });
}

/**
 * In non-strict mode, record an `ambiguous-interval` diagnostic when the
 * right operand of `Element` or `NotElement` starts with a bracket pair that
 * is not read as an interval because an operator follows it: `M in [0,1]^2`
 * is `Element(M, Power(List(0, 1), 2))`, and a person can mean the square of
 * the interval `[0, 1]`. The bracket pair is a pair of two values (`[0,1]`,
 * `(0,1)`) or a range (`[0..1]`). An operand that is only the bracket pair
 * (`M in [0,1]`) is read as an interval and is not reported.
 *
 * `open` is the token index of the opening bracket and `rhs` the right
 * operand that the parser read. The span starts at the opening bracket and
 * ends after the operand that follows the closing bracket (`[0,1]^2`). The
 * reading does not change.
 */
function emitIntervalAmbiguity(
  parser: Parser,
  open: number,
  rhs: MathJsonExpression | null
): void {
  if (!parser._emitAmbiguity || rhs === null) return;
  // Find the leftmost operand of `rhs`: the expression the bracket pair was
  // read as.
  let first: MathJsonExpression | null = rhs;
  while (true) {
    const op = operator(first);
    if (
      op === '' ||
      op === 'List' ||
      op === 'Delimiter' ||
      op === 'Range' ||
      op === 'Interval'
    )
      break;
    const next = operand(first, 1);
    if (next === null) return;
    first = next;
  }
  if (first === rhs) return;
  if (parsedIntervalOperand(first) === first && operator(first) !== 'Range')
    return;
  // Find the closing bracket that matches the opening bracket at `open`.
  const token = (i: number) => parser.latex(i, i + 1);
  const at = (i: number) => token(i) || undefined;
  let close = matchingBracket(at, open, parser.index);
  if (close < 0) close = parser.index;
  let after = close + 1;
  while (after < parser.index && token(after).trim() === '') after += 1;
  if (after >= parser.index) return;
  parser._emitAmbiguity(
    'ambiguous-interval',
    open,
    Math.min(parser.index, operandEnd(at, after))
  );
}

/**
 * Read a plain brace group with commas (`{3, 4}`, not `\{3, 4\}`) as a
 * `Set` when it is the whole operand of a set operator or relation: elsewhere
 * it is a `Tuple`, which a set operator refuses
 * (`docs/plans/2026-11-29-tuple-as-value.md`, D12). `at` is the token index
 * where the operand starts. A pair in parentheses keeps its reading. The
 * brace reading comes before the interval reading: the probe for a bracket
 * pair skips the brace, so `{(1, 2), (3, 4)}` would otherwise be an interval
 * with tuple endpoints, while `{(1, 2)}` is an open interval.
 */
function parsedBraceSetOperand(
  parser: Parser,
  at: number,
  expr: MathJsonExpression
): MathJsonExpression {
  if (operator(expr) !== 'Delimiter' || stringValue(operand(expr, 2)) !== ',')
    return expr;
  const isBrace = parser._readAt(at, () => {
    parser.skipVisualSpace();
    return parser.peek === '<{>';
  });
  if (!isBrace) return expr;
  const body = operand(expr, 1)!;
  return ['Set', ...(operator(body) === 'Sequence' ? operands(body) : [body])];
}

/**
 * The lhs counterpart of `atAmbiguousOpenDelimiter()`: re-read an
 * already-parsed left operand as an interval only if it was spelled with a
 * bracket or paren pair, and as a set if it was spelled with a plain brace
 * group (`parsedBraceSetOperand()`).
 */
function parsedIntervalLhs(
  parser: Parser,
  lhs: MathJsonExpression
): MathJsonExpression {
  const set = parsedBraceSetOperand(parser, parser.operandStartIndex, lhs);
  if (set !== lhs) return set;
  if (!atAmbiguousOpenDelimiter(parser, parser.operandStartIndex)) return lhs;
  return parsedIntervalOperand(lhs)!;
}

/** Split an `Interval`'s operands into endpoints plus their openness. */
function intervalBounds(expr: MathJsonExpression): {
  lower: MathJsonExpression | null;
  upper: MathJsonExpression | null;
  openLower: boolean;
  openUpper: boolean;
} {
  let lower = operand(expr, 1);
  let upper = operand(expr, 2);
  let openLower = false;
  let openUpper = false;
  if (operator(lower) === 'Open') {
    lower = operand(lower, 1);
    openLower = true;
  }
  if (operator(upper) === 'Open') {
    upper = operand(upper, 1);
    openUpper = true;
  }
  return { lower, upper, openLower, openUpper };
}

/**
 * An interval in bracket notation, American convention: `[a, b]` closed,
 * `(a, b)` open, `[a, b)` and `(a, b]` half-open.
 *
 * Only the two half-open spellings re-parse as an `Interval` on their own —
 * they have dedicated, unambiguous matchfix entries. `[a, b]` re-reads as a
 * 2-element `List` and `(a, b)` as a parenthesized `Sequence`, so this form is
 * used ONLY where a set operator forces the set reading on the way back in (see
 * `serializeSetOperand()`). In a neutral position use `serializeInterval()`.
 */
function serializeIntervalBrackets(
  serializer: Serializer,
  expr: MathJsonExpression
): LatexString {
  const { lower, upper, openLower, openUpper } = intervalBounds(expr);
  // With the `openIntervalStyle` option `'reversed-brackets'`, an open
  // interval is written with reversed brackets, `\rbrack a, b\lbrack`. A
  // half-open interval keeps a parenthesis: `\lbrack a, b\lbrack` would be
  // read as the start of a list (`\lbrack0, 1\lbrack\cup\rbrack2, 3\rbrack`).
  const reversed =
    openLower &&
    openUpper &&
    serializer.options.openIntervalStyle(expr, serializer.level) ===
      'reversed-brackets';
  return joinLatex([
    openLower ? (reversed ? '\\rbrack' : '\\lparen') : '\\lbrack',
    serializer.serialize(lower),
    ', ',
    serializer.serialize(upper),
    openUpper ? (reversed ? '\\lbrack' : '\\rparen') : '\\rbrack',
  ]);
}

/**
 * An interval in a position where nothing disambiguates it, so the result has
 * to re-parse as an `Interval` on its own:
 *
 * - half-open: `[a, b)` / `(a, b]` — American notation, unambiguous
 * - open: `]a, b[` — ISO reversed brackets, unambiguous
 * - closed: `\mathrm{Interval}(a, b)` — no bracket spelling is available, since
 *   `[a, b]` is also the notation for a 2-element list, which is how the parser
 *   reads it.
 */
function serializeInterval(
  serializer: Serializer,
  expr: MathJsonExpression
): LatexString {
  const { lower, upper, openLower, openUpper } = intervalBounds(expr);
  if (openLower && openUpper)
    return joinLatex([
      '\\rbrack',
      serializer.serialize(lower),
      ', ',
      serializer.serialize(upper),
      '\\lbrack',
    ]);
  if (!openLower && !openUpper)
    return joinLatex([
      '\\mathrm{Interval}(',
      serializer.serialize(lower),
      ', ',
      serializer.serialize(upper),
      ')',
    ]);
  return serializeIntervalBrackets(serializer, expr);
}

/**
 * Serialize an operand sitting in a *set* position of a set operator (the rhs
 * of `\in`, either side of `\cup`, …).
 *
 * Serialize-side mirror of `parsedIntervalOperand()`: because the operator
 * forces the set reading when this is parsed back, an `Interval` here can use
 * the conventional bracket notation even in the two spellings that are
 * ambiguous on their own.
 *
 * The flip side of that reading: a two-element `List` here cannot use its
 * bracket notation — see `serializeListDomain()`.
 */
function serializeSetOperand(
  serializer: Serializer,
  expr: MathJsonExpression | null,
  prec: number
): LatexString {
  if (expr !== null && operator(expr) === 'Interval' && nops(expr) === 2)
    return serializeIntervalBrackets(serializer, expr);
  const listDomain = serializeListDomain(serializer, expr);
  if (listDomain !== null) return listDomain;
  return serializer.wrap(expr, prec);
}

/**
 * The spelling of a two-element `List` or `Tuple` sitting in a set position
 * (the rhs of `\in`, a big-op indexing set, either side of
 * `\cup`/`\subset`/…): `\operatorname{List}(a, b)` /
 * `\operatorname{Tuple}(a, b)`.
 *
 * Their bracket notations are not available there — a set position reads a
 * bracket pair `[a, b]` back as a closed `Interval` and a paren pair `(a, b)`
 * as an open one (see `parsedIntervalOperand()`), a different value class.
 * A `Tuple` reaches a set position from MathJSON or from
 * `\operatorname{Tuple}`: a plain brace group with a comma there
 * (`[S] \in {2m-2, 2m-1}`) reads as a `Set` (`parsedBraceSetOperand()`).
 * The pretty-JSON stage that runs before this serializer renames a
 * two-element `Tuple` to `Pair`, so the `Pair` head is accepted too and spelled
 * `Tuple`, the head both spellings parse back to. Lists and tuples of any
 * other length are unambiguous and keep their bracket notation, so this
 * returns `null` for them (and for any other expression): the caller
 * serializes as usual.
 */
export function serializeListDomain(
  serializer: Serializer,
  expr: MathJsonExpression | null
): LatexString | null {
  if (expr === null || nops(expr) !== 2) return null;
  const head = operator(expr);
  if (head !== 'List' && head !== 'Tuple' && head !== 'Pair') return null;
  return joinLatex([
    `\\operatorname{${head === 'List' ? 'List' : 'Tuple'}}(`,
    serializer.serialize(operand(expr, 1)),
    ', ',
    serializer.serialize(operand(expr, 2)),
    ')',
  ]);
}

/**
 * The default infix serialization, with the operands selected by `sides`
 * treated as set positions.
 *
 * Serialize-side mirror of `parseSetOperator()` — keep the two in step: the
 * pretty interval spelling is only sound for an operator whose parse handler
 * reads its operands back through `parsedIntervalOperand()`.
 */
function serializeSetOperator(
  latex: string,
  prec: number,
  sides: 'both' | 'rhs'
) {
  return (serializer: Serializer, expr: MathJsonExpression): LatexString => {
    const n = nops(expr);
    if (n === 0) return '';
    // An infix spelling needs two operands. The relation heads admit one
    // (`Subset(D)`, see `library/sets.ts`); spelled infix it would lose its
    // head (`D`), so it is written in function notation instead.
    if (n === 1) return serializer.serializeFunction(expr);
    return joinLatex(
      [...operands(expr)].flatMap((val, i) => {
        const arg =
          sides === 'both' || i > 0
            ? serializeSetOperand(serializer, val, prec + 1)
            : serializer.wrap(val, prec + 1);
        return i < n - 1 ? [arg, latex] : [arg];
      })
    );
  };
}

/**
 * The default infix parse, reading ambiguous bracket pairs among the
 * operands as intervals (`sides` selects which operands are set-valued: both
 * for `\cup`, only the rhs for `\in`).
 *
 * With `sides: 'chain'` both operands are set-valued and a repeated operator
 * folds into one call, the way the comparison chain `a < b < c` parses to
 * `Less(a, b, c)`: `A \subset B \subset C` parses to `Subset(A, B, C)`. The
 * right operand is then read one precedence level up, so the next `\subset`
 * is left to the caller's infix loop and `_appendAssociativeOperand()`
 * extends the chain in place. The other modes parse the right operand at the
 * operator's own precedence (associativity `none`), so those nest to the
 * right.
 */
function parseSetOperator(
  name: string,
  prec: number,
  sides: 'both' | 'rhs' | 'chain'
) {
  return (
    parser: Parser,
    lhs: MathJsonExpression,
    until: Readonly<Terminator>
  ): MathJsonExpression | null => {
    if (lhs === null) return null;
    // In a set position the operand may be spelled `\operatorname{List}(a, b)`
    // (see `serializeSetOperand()`); only a bracket/paren pair is ambiguous
    // enough to be re-read as an interval there. Both probes have to be taken
    // BEFORE the rhs is parsed: they move the parser index.
    // On the second and later links of a chain the left operand is the
    // chain built so far (or an explicit `(A \subset B)` group), never a
    // bracket pair, and `parser.operandStartIndex` still points at the
    // FIRST operand of the expression. The probe is skipped there rather
    // than run against the wrong tokens.
    const newLhs =
      sides === 'rhs' || operator(lhs) === name
        ? lhs
        : parsedIntervalLhs(parser, lhs);
    // A spacing command after the operator (`A \setminus\, B`) is not the
    // right operand. Skip it before the probe, so that a bracket pair after
    // it is still read as an interval, and before the parse: in a chain the
    // right operand is read above the precedence of juxtaposition, so the
    // space alone would be the operand.
    parser.skipVisualSpace();
    const openIndex = ambiguousOpenDelimiterIndex(parser);
    const ambiguousRhs = openIndex >= 0;
    const rhsStart = parser.index;
    const rawRhs = missingIfEmpty(
      parser.parseExpression({
        ...until,
        minPrec: sides === 'chain' ? prec + 1 : prec,
      })
    );
    const braceRhs = parsedBraceSetOperand(parser, rhsStart, rawRhs!);
    const rhs =
      ambiguousRhs && braceRhs === rawRhs
        ? parsedIntervalOperand(rawRhs)!
        : braceRhs;
    if (ambiguousRhs && (name === 'Element' || name === 'NotElement'))
      emitIntervalAmbiguity(parser, openIndex, rawRhs);
    if (sides === 'chain') {
      // Only the infix operator extends the chain. A right operand with the
      // same head is a call, `A \setminus \operatorname{SetMinus}(B, C)`,
      // and stays one operand: `A \setminus (B \setminus C)` is not
      // `(A \setminus B) \setminus C`.
      if (operator(rhs) === name)
        return operator(newLhs) === name
          ? [name, ...operands(newLhs), rhs]
          : [name, newLhs, rhs];
      return parser._appendAssociativeOperand(name, newLhs, rhs);
    }
    const result: MathJsonExpression = [name, newLhs, rhs];
    // The domain of a set-builder variable reads the enclosing scope
    // (`pruneSetBuilderVariables()`).
    if (name === 'Element')
      parser._recordMembershipDomain(result, rhsStart, parser.index);
    return result;
  };
}

// Operator heads that indicate the LHS of a top-level Colon inside `{...}`
// is a boolean predicate (compact-piecewise branch), not a value to type-tag
// (set-builder).
const COMPARISON_HEADS = new Set<string>([
  'Less',
  'LessEqual',
  'Greater',
  'GreaterEqual',
  'Equal',
  'NotEqual',
  'ApproxEqual',
  'NotApproxEqual',
  'And',
  'Or',
  'Not',
]);

/**
 * Is `expr` the condition of a compact-piecewise branch, `{cond: val, …}`,
 * rather than the body of a set-builder? It is when its operator is one of
 * `COMPARISON_HEADS`, or when it is such a condition under a restriction:
 * the parser reads `\{x>0\{c\}: 5, 1\}` with the restriction over the
 * condition, `If(c, Greater(x, 0))`, and that arm is still a branch.
 */
function isPiecewiseCondition(expr: MathJsonExpression): boolean {
  const op = operator(expr);
  if (op === 'If' && nops(expr) === 2) {
    const body = operand(expr, 2);
    return body !== null && isPiecewiseCondition(body);
  }
  return op !== null && COMPARISON_HEADS.has(op);
}

/**
 * Is `lhs: rhs` a branch of a compact piecewise, rather than a set-builder with
 * the body `lhs` and the condition `rhs`? It is when `lhs` is a condition or a
 * logical connective, with one exception: a membership in a connective, with a
 * condition after the colon, is a set-builder. So
 * `\{x \in A \lor x \in B: x > 0\}` is a set-builder, and
 * `\{x \in A \lor x \in B: 2\}` is a branch with the value 2.
 *
 * `COMPARISON_HEADS` does not list all the connectives because a brace group
 * with no colon follows it: `\{a \land b\}` is `If(a \land b, 1)`, and
 * `\{a \implies b\}` is a set of one element.
 */
function isPiecewiseBranch(
  lhs: MathJsonExpression,
  rhs: MathJsonExpression
): boolean {
  // A condition can be under a restriction, as in `isPiecewiseCondition()`.
  const isCondition = (x: MathJsonExpression): boolean => {
    if (operator(x) === 'If' && nops(x) === 2) {
      const body = operand(x, 2);
      return body !== null && isCondition(body);
    }
    return isPiecewiseCondition(x) || BRACE_GROUP_CONNECTIVES.has(operator(x));
  };
  if (!isCondition(lhs)) return false;
  return !(
    BRACE_GROUP_CONNECTIVES.has(operator(lhs)) &&
    operands(lhs).some((x) => operator(x) === 'Element') &&
    isCondition(rhs)
  );
}

/**
 * The set-builder `["Set", body, ["Condition", condition]]` of
 * `{body \mid condition}` or `{body : condition}`.
 *
 * The variable of the set-builder is the body (`{x \mid x > 0}`), or the
 * left operand of a body `x \in S`, or, when the body names no variable
 * (`{2 n_{0} \mid n_{0} \in \Z}`, a body that is an expression of the
 * variable), the left operand of a membership `v \in S` of the condition,
 * at its top level or in a conjunction (`{2k \mid k \in \Z, k > 1}` is
 * `k \in \Z \land k > 1`), when that operand occurs in the body. A variable
 * spelled as a subscript on an indexed collection (`n_{0}` when `n` is a
 * list, read as `At(n, 0)`) is the new name `n_0`, in the body and in the
 * condition, as when `n` is not declared (see `Parser.binderSymbol()`). A
 * subscript in the condition that is not the variable stays an index: the
 * `n_{0}` of `{x \mid x > n_{0}}`, and the `a_{1}` of the side condition
 * `{2k \mid k \in \Z, a_{1} \in S}`, which the body does not read.
 */
function setBuilder(
  parser: Parser,
  body: MathJsonExpression,
  condition: MathJsonExpression
): MathJsonExpression {
  const names = new Set<string>();
  for (const v of [
    body,
    operator(body) === 'Element' ? operand(body, 1) : null,
  ]) {
    const name = parser.binderSymbol(v) ?? null;
    if (name !== null) names.add(name);
  }
  if (names.size === 0) {
    // A membership names the variable only when the body reads it: the
    // rebinding of the body with that name alone changes the body.
    const memberships = (e: MathJsonExpression): void => {
      if (operator(e) === 'Element') {
        const name = parser.binderSymbol(operand(e, 1)) ?? null;
        if (
          name !== null &&
          parser.rebindSubscripts(body, new Set([name])) !== body
        )
          names.add(name);
      } else if (operator(e) === 'And')
        for (const op of operands(e)) memberships(op);
    };
    memberships(condition);
  }
  const rebind = (e: MathJsonExpression) =>
    parser.rebindSubscripts(e, names) ?? e;
  const result: MathJsonExpression = [
    'Set',
    rebind(body),
    ['Condition', rebind(condition)],
  ];
  pruneSetBuilderVariables(parser, result);
  return result;
}

/**
 * With diagnostics on, remove the `undeclared-symbol` diagnostics of the
 * variables of the set-builder `["Set", body, ["Condition", c]]` that the
 * enclosure just read. The variables are those that the boxed `Set` binds,
 * so that a name that `freeVariables` does not report is not reported as
 * undeclared either: the body when it is a symbol (`\{x \mid x > 0\}`), the
 * symbol `v` of a body `v \in S`, and the symbol `v` of each membership
 * `v \in S` of `c`, at its top level or in a conjunction, that the body
 * reads (`\{2k \mid k \in \Z\}`).
 *
 * A variable is bound in the whole enclosure except in the domains `S` of
 * these memberships, which read the enclosing scope: the last `x` of
 * `\{x \mid x \in [0, x]\}` is free. The `\in` and `\ni` parselets record
 * the tokens of each domain (`Parser._recordMembershipDomain()`), and the
 * diagnostics in these tokens are kept. When a domain has no record, a
 * variable that it reads keeps all its diagnostics. A use of the name
 * outside the braces, as the first `x` of `x + \{x \mid x > 0\}`, is not in
 * the enclosure and stays reported.
 *
 * The rule of the boxed `Set` is `setBuilderVariables()` in
 * `boxed-expression/binding-sites.ts`.
 */
function pruneSetBuilderVariables(
  parser: Parser,
  setBuilder: MathJsonExpression
): void {
  // Canonicalization removes the parentheses of a body, at every depth
  // (`\{((x)) \mid x > 0\}` is the set-builder of `x`), but keeps those of a
  // condition.
  let body = operand(setBuilder, 1);
  while (operator(body) === 'Delimiter' && nops(body) === 1)
    body = operand(body, 1);
  const condition = operand(operand(setBuilder, 2), 1);
  if (body === null || condition === null) return;
  const variable = (e: MathJsonExpression | null): string | null => {
    const name = symbol(e);
    return name === 'Nothing' ? null : name;
  };
  // Whether `e` reads `name`, as a symbol or as the head of a function
  // (the free `S` of the domain of `\{S \mid S \in S(t)\}`).
  const reads = (e: MathJsonExpression | null, name: string): boolean =>
    e !== null &&
    (symbol(e) === name ||
      operator(e) === name ||
      operands(e).some((op) => reads(op, name)));

  const names = new Set<string>();
  // The memberships whose domain reads the enclosing scope.
  const memberships: MathJsonExpression[] = [];
  const bodyVariable =
    operator(body) === 'Element' ? variable(operand(body, 1)) : null;
  if (bodyVariable !== null) {
    names.add(bodyVariable);
    memberships.push(body);
  } else {
    const name = variable(body);
    if (name !== null) names.add(name);
    const visit = (c: MathJsonExpression): void => {
      if (operator(c) === 'Element') {
        const v = variable(operand(c, 1));
        if (v === null || !reads(body, v)) return;
        names.add(v);
        memberships.push(c);
      } else if (operator(c) === 'And') for (const op of operands(c)) visit(op);
    };
    visit(condition);
  }
  const keepSpans: [number, number][] = [];
  for (const membership of memberships) {
    const domain = operand(membership, 2);
    const span = parser._membershipDomainSpan(membership);
    if (span !== undefined) {
      keepSpans.push(span);
      continue;
    }
    // A domain with no recorded tokens: keep every diagnostic of a name
    // that it reads.
    for (const name of names) {
      if (!reads(domain, name)) continue;
      names.delete(name);
      // `freeVariables` does not list the head of a function, so the
      // canonical result of `\{S \mid S \in S(t)\}` has `S` only as a bound
      // symbol: tell the bound-only check of `ce.parse()` that the name was
      // processed.
      parser.options.onBoundVariable?.(name);
    }
  }
  parser._pruneUndeclared(
    names,
    parser.matchfixBodyDiagnosticCheckpoint,
    undefined,
    undefined,
    keepSpans
  );
}

/**
 * Is `expr` one of the blackboard-bold ring constants (`Integers`,
 * `RationalNumbers`, ...)?
 *
 * The bracket (`\Z[\sqrt2]`) and subscript (`\Z_n`) notations for the ring
 * constructions are only read back as `Adjoin`/`QuotientRing` when the base is
 * one of these constants (the canonical `At`/`Subscript` dispatch in
 * `library/ring-constructions.ts` gates on the same set). The serializers use
 * this to pick a spelling that round-trips.
 */
function isRingConstant(expr: MathJsonExpression | null | undefined): boolean {
  if (expr === null || expr === undefined) return false;
  const name = symbol(expr);
  return name !== null && RING_CONSTANTS.has(name);
}

/** The heads of the set expressions that `isKnownSet()` accepts. */
const SET_EXPRESSION_HEADS = new Set([
  'Set',
  'Union',
  'Intersection',
  'SetMinus',
  'Complement',
  'SymmetricDifference',
  'Interval',
]);

/**
 * Whether `expr` is known at parse time to be a set: a symbol whose type is a
 * set (a declared set, or a number set such as `\mathbb{Q}`), or a set
 * expression (`\{1, 2\}`, `A \cup B`). `A^{c}` and `\overline{A}` read as the
 * complement only for such an `A`, and keep their other reading otherwise.
 */
export function isKnownSet(
  parser: Parser,
  expr: MathJsonExpression | null
): boolean {
  if (expr === null) return false;
  // `(A \cup B)^{c}`: the parenthesized base is a `Delimiter`.
  if (operator(expr) === 'Delimiter' && nops(expr) === 1)
    return isKnownSet(parser, operand(expr, 1));
  const sym = symbol(expr);
  if (sym !== null)
    return parser.resolveSymbol(sym)?.type.matches('set') === true;
  return SET_EXPRESSION_HEADS.has(operator(expr));
}

/**
 * `\frac{\Z}{n\Z}` — a quotient ring written as a fraction.
 *
 * Called from `parseFraction()` (`definitions-arithmetic.ts`) right before it
 * falls back to `Divide`: the `\frac` parselet has to own both readings, since
 * a second `\frac` entry in this dictionary could not pre-empt it (the indexed
 * dictionary gives precedence to the LAST matching definition, and
 * `DEFINITIONS_ARITHMETIC` is aggregated after `DEFINITIONS_SETS`).
 *
 * The gates mirror the `\Z/n\Z` postfix form below: the numerator must be one
 * of the blackboard-bold RING constants, still reported as a set by the
 * ambient environment, and the denominator must be
 * `<expr> · <the same constant>`. One deliberate broadening over the postfix
 * form: the denominator product may arrive as `Multiply` as well as
 * `InvisibleOperator`, so the explicit `\frac{\Z}{n \cdot \Z}` spelling also
 * matches (the postfix form only sees juxtaposition). Everything else —
 * `\frac{\Z}{n}` (no trailing ring), `\frac{\Z}{n\R}` (a different ring),
 * `\frac{x}{nx}` — returns `null` and stays an ordinary division.
 *
 * As for the slash form, the match is by NAME and set-ness, not by binding
 * identity: that check cannot be made across the parser seam (see the note on
 * the `/` parselet below).
 */
export function parseQuotientRingFraction(
  parser: Parser,
  numer: MathJsonExpression,
  denom: MathJsonExpression
): MathJsonExpression | null {
  const base = symbol(numer);
  if (base === null || !RING_CONSTANTS.has(base)) return null;
  if (parser.resolveSymbol(base)?.type.matches('set<any>') !== true)
    return null;

  const h = operator(denom);
  if (
    (h === 'InvisibleOperator' || h === 'Multiply') &&
    nops(denom) === 2 &&
    symbol(operand(denom, 2)) === base
  )
    return ['QuotientRing', numer, operand(denom, 1)!] as MathJsonExpression;

  return null;
}

/**
 * The parse-only entries of a number set restricted by a relation and a
 * bound, in the subscript or the superscript, after either spelling of the
 * base: `\mathbb{R}_{>0}`, `\mathbb{R}^{>0}`, `\R_{>0}` and `\R^{>0}` are
 * each `PositiveNumbers`, and `\geq`, `\ge` and `\geqslant` are one
 * relation. A spelling of the table that is missing reads as a power of the
 * set whose exponent is an error.
 *
 * A trigger can also be the trigger of the entry that names the set (its
 * serialization): the dictionary allows a shared trigger.
 */
function signedNumberSetTriggers(): LatexDictionary {
  const RELATIONS: Record<string, string[]> = {
    '>': ['>', '\\gt'],
    '>=': ['\\geq', '\\ge', '\\geqslant'],
    '<': ['<', '\\lt'],
    '<=': ['\\leq', '\\le', '\\leqslant'],
  };
  // Each base: its spellings, and the set of each relation with its bound
  const SETS: [string[], [string, string, string][]][] = [
    [
      ['\\mathbb{R}', '\\R'],
      [
        ['>', '0', 'PositiveNumbers'],
        ['>=', '0', 'NonNegativeNumbers'],
        ['<', '0', 'NegativeNumbers'],
        ['<=', '0', 'NonPositiveNumbers'],
      ],
    ],
    [
      ['\\mathbb{Z}', '\\Z'],
      [
        ['>', '0', 'PositiveIntegers'],
        ['>=', '0', 'NonNegativeIntegers'],
        ['<', '0', 'NegativeIntegers'],
        ['<=', '0', 'NonPositiveIntegers'],
      ],
    ],
    [
      ['\\mathbb{N}', '\\N'],
      [
        ['>', '0', 'PositiveIntegers'],
        ['>=', '0', 'NonNegativeIntegers'],
        ['>=', '1', 'PositiveIntegers'],
      ],
    ],
  ];
  const result: Partial<LatexDictionaryEntry>[] = [];
  for (const [bases, restrictions] of SETS)
    for (const base of bases)
      for (const script of ['_', '^'])
        for (const [relation, bound, set] of restrictions)
          for (const rel of RELATIONS[relation])
            result.push({
              latexTrigger: `${base}${script}{${rel}${bound}}`,
              parse: set,
            });
  return result;
}

export const DEFINITIONS_SETS: LatexDictionary = [
  //
  // Constants
  //
  { name: 'AlgebraicNumbers', latexTrigger: '\\overline\\Q' },
  { latexTrigger: '\\bar\\Q', parse: 'AlgebraicNumbers' },
  {
    name: 'ComplexNumbers',
    standaloneSymbol: true,
    latexTrigger: '\\mathbb{C}',
  },
  { latexTrigger: '\\C', parse: 'ComplexNumbers' },
  // The Unicode double-struck letters (ℕ ℤ ℚ ℝ ℂ) read as the matching
  // `\mathbb{…}` set, as the Unicode Greek letters, `≤` and `∞` already do.
  // Parse only: the sets serialize as `\mathbb{…}`.
  { latexTrigger: 'ℂ', parse: 'ComplexNumbers' }, // U+2102 DOUBLE-STRUCK CAPITAL C
  // `\mathbb{C}^+` is input shorthand for the open upper half-plane. In a
  // membership (`z \in \mathbb{C}^+`) it canonicalizes to `Im(z) > 0` (see the
  // Element handler in library/sets.ts); the longer trigger wins over the
  // `\mathbb{C}` + `^+` (PseudoInverse) parse.
  {
    name: 'UpperHalfPlane',
    standaloneSymbol: true,
    latexTrigger: '\\mathbb{C}^+',
  },
  { latexTrigger: '\\mathbb{C}^{+}', parse: 'UpperHalfPlane' },
  // Terse aliases (parse only): `\C^+` mirrors `\C` for `\mathbb{C}`.
  { latexTrigger: '\\C^+', parse: 'UpperHalfPlane' },
  { latexTrigger: '\\C^{+}', parse: 'UpperHalfPlane' },
  { name: 'ImaginaryNumbers', latexTrigger: ['\\imaginaryI', '\\R'] },
  { name: 'EmptySet', standaloneSymbol: true, latexTrigger: ['\\emptyset'] },
  { latexTrigger: ['\\varnothing'], parse: 'EmptySet' }, // Parsing only
  { name: 'Integers', standaloneSymbol: true, latexTrigger: '\\mathbb{Z}' },
  { latexTrigger: '\\Z', parse: 'Integers' },
  { latexTrigger: 'ℤ', parse: 'Integers' }, // U+2124 DOUBLE-STRUCK CAPITAL Z
  // A bare `\mathbb{P}` is the set of primes. Applied, `\mathbb{P}(A)` is a
  // probability: the entry declines, and `\mathbb{P}` reads as the function
  // symbol `P_doublestruck`, as `\mathbb{E}(X)` reads as `E_doublestruck`.
  {
    name: 'Primes',
    standaloneSymbol: true,
    latexTrigger: ['\\mathbb{P}'],
    parse: (parser: Parser): MathJsonExpression | null => {
      const start = parser.index;
      parser.skipSpace();
      const applied =
        parser.match('(') || (parser.match('\\left') && parser.match('('));
      parser.index = start;
      return applied ? null : 'Primes';
    },
  },
  {
    name: 'RationalNumbers',
    standaloneSymbol: true,
    latexTrigger: '\\mathbb{Q}',
  },
  { latexTrigger: '\\Q', parse: 'RationalNumbers' },
  { latexTrigger: 'ℚ', parse: 'RationalNumbers' }, // U+211A DOUBLE-STRUCK CAPITAL Q
  { name: 'RealNumbers', standaloneSymbol: true, latexTrigger: '\\mathbb{R}' },
  { latexTrigger: '\\R', parse: 'RealNumbers' },
  { latexTrigger: 'ℝ', parse: 'RealNumbers' }, // U+211D DOUBLE-STRUCK CAPITAL R
  {
    name: 'TranscendentalNumbers',
    standaloneSymbol: true,
    latexTrigger: '\\R-\\bar\\Q',
  },
  { latexTrigger: '\\R\\backslash\\bar\\Q', parse: 'TranscendentalNumbers' },

  // Real numbers < 0
  {
    name: 'NegativeNumbers',
    standaloneSymbol: true,
    latexTrigger: '\\mathbb{R}_{<0}',
  },
  { latexTrigger: '\\R^-', parse: 'NegativeNumbers' },
  { latexTrigger: '\\R^{-}', parse: 'NegativeNumbers' },
  { latexTrigger: '\\R_-', parse: 'NegativeNumbers' },
  { latexTrigger: '\\R_{-}', parse: 'NegativeNumbers' },
  { latexTrigger: '\\R^{\\lt}', parse: 'NegativeNumbers' },
  { latexTrigger: '\\R^{<}', parse: 'NegativeNumbers' },

  // Real numbers <= 0
  {
    name: 'NonPositiveNumbers',
    standaloneSymbol: true,
    latexTrigger: '\\mathbb{R}_{\\le0}',
  },
  { latexTrigger: '\\R^{-0}', parse: 'NonPositiveNumbers' },
  { latexTrigger: '\\R^{\\leq}', parse: 'NonPositiveNumbers' },
  { latexTrigger: '\\R^{\\le}', parse: 'NonPositiveNumbers' },
  { latexTrigger: '\\R^{\\leqslant}', parse: 'NonPositiveNumbers' },
  { latexTrigger: '\\R^{0-}', parse: 'NonPositiveNumbers' },

  // Real numbers > 0
  {
    name: 'PositiveNumbers',
    standaloneSymbol: true,
    latexTrigger: '\\mathbb{R}_{>0}',
  },
  { latexTrigger: '\\R^+', parse: 'PositiveNumbers' },
  { latexTrigger: '\\R^{+}', parse: 'PositiveNumbers' },
  { latexTrigger: '\\R_+', parse: 'PositiveNumbers' },
  { latexTrigger: '\\R_{+}', parse: 'PositiveNumbers' },
  { latexTrigger: '\\R^{\\gt}', parse: 'PositiveNumbers' },
  { latexTrigger: '\\R^{>}', parse: 'PositiveNumbers' },

  // Real numbers >= 0
  {
    name: 'NonNegativeNumbers',
    standaloneSymbol: true,
    latexTrigger: '\\mathbb{R}_{\\geq0}',
  },
  { latexTrigger: '\\R^{0+}', parse: 'NonNegativeNumbers' },
  { latexTrigger: '\\R^{\\geq}', parse: 'NonNegativeNumbers' },
  { latexTrigger: '\\R^{\\ge}', parse: 'NonNegativeNumbers' },
  { latexTrigger: '\\R^{\\geqslant}', parse: 'NonNegativeNumbers' },

  // Extended Real numbers = \R \cup \{-\infty, +\infty\}
  {
    name: 'ExtendedRealNumbers',
    standaloneSymbol: true,
    latexTrigger: '\\overline\\R',
  },
  { latexTrigger: '\\bar\\R', parse: 'ExtendedRealNumbers' },

  // Integers < 0
  {
    name: 'NegativeIntegers',
    standaloneSymbol: true,
    latexTrigger: '\\mathbb{Z}_{<0}',
  },
  { latexTrigger: '\\Z^-', parse: 'NegativeIntegers' },
  { latexTrigger: '\\Z^{-}', parse: 'NegativeIntegers' },
  { latexTrigger: '\\Z_-', parse: 'NegativeIntegers' },
  { latexTrigger: '\\Z_{-}', parse: 'NegativeIntegers' },
  { latexTrigger: '\\Z^{\\lt}', parse: 'NegativeIntegers' },
  { latexTrigger: '\\Z^{<}', parse: 'NegativeIntegers' },

  // Integers <= 0
  {
    name: 'NonPositiveIntegers',
    standaloneSymbol: true,
    latexTrigger: '\\mathbb{Z}_{\\le0}',
  },
  { latexTrigger: '\\Z^{-0}', parse: 'NonPositiveIntegers' },
  { latexTrigger: '\\Z^{\\leq}', parse: 'NonPositiveIntegers' },
  { latexTrigger: '\\Z^{\\le}', parse: 'NonPositiveIntegers' },
  { latexTrigger: '\\Z^{\\leqslant}', parse: 'NonPositiveIntegers' },
  { latexTrigger: '\\Z^{0-}', parse: 'NonPositiveIntegers' },

  // Integers >  0
  {
    name: 'PositiveIntegers',
    standaloneSymbol: true,
    latexTrigger: '\\mathbb{N}^*',
  },
  { latexTrigger: '\\Z^{+}', parse: 'PositiveIntegers' },
  { latexTrigger: '\\Z_+', parse: 'PositiveIntegers' },
  { latexTrigger: '\\Z_{+}', parse: 'PositiveIntegers' },
  { latexTrigger: '\\Z^{\\gt}', parse: 'PositiveIntegers' },
  { latexTrigger: '\\N^+', parse: 'PositiveIntegers' },
  { latexTrigger: '\\N^{+}', parse: 'PositiveIntegers' },
  { latexTrigger: '\\N^*', parse: 'PositiveIntegers' },
  { latexTrigger: '\\N^{*}', parse: 'PositiveIntegers' },
  { latexTrigger: '\\N^\\star', parse: 'PositiveIntegers' },
  { latexTrigger: '\\N^{\\star}', parse: 'PositiveIntegers' },
  { latexTrigger: '\\N_1', parse: 'PositiveIntegers' },
  { latexTrigger: '\\N_{1}', parse: 'PositiveIntegers' }, // https://mathvault.ca/hub/higher-math/math-symbols/algebra-symbols/

  // Integers >=  0
  // Note that 0 is included in $\N$, following the convention from
  // [ISO/IEC 80000](https://en.wikipedia.org/wiki/ISO_80000-2)
  {
    name: 'NonNegativeIntegers',
    standaloneSymbol: true,
    latexTrigger: '\\mathbb{N}',
  },
  { latexTrigger: 'ℕ', parse: 'NonNegativeIntegers' }, // U+2115 DOUBLE-STRUCK CAPITAL N
  { latexTrigger: '\\Z^{+0}', parse: 'NonNegativeIntegers' },
  { latexTrigger: '\\Z^{\\geq}', parse: 'NonNegativeIntegers' },
  { latexTrigger: '\\Z^{\\ge}', parse: 'NonNegativeIntegers' },
  { latexTrigger: '\\Z^{\\geqslant}', parse: 'NonNegativeIntegers' },
  { latexTrigger: '\\Z^{0+}', parse: 'NonNegativeIntegers' },
  { latexTrigger: '\\N', parse: 'NonNegativeIntegers' },
  { latexTrigger: '\\N_0', parse: 'NonNegativeIntegers' },
  { latexTrigger: '\\N_{0}', parse: 'NonNegativeIntegers' },

  // Extended Integers = \Z \cup \{-\infty, +\infty\}
  {
    name: 'ExtendedIntegers',
    standaloneSymbol: true,
    latexTrigger: '\\overline\\Z',
  },
  { latexTrigger: '\\bar\\Z', parse: 'ExtendedIntegers' },

  // Extended Rationals = \Q \cup \{-\infty, +\infty\}
  {
    name: 'ExtendedRationalNumbers',
    standaloneSymbol: true,
    latexTrigger: '\\overline\\Q',
  },
  { latexTrigger: '\\bar\\Q', parse: 'ExtendedRationalNumbers' },

  // Extended Complex Numbers = \C \cup \{-\infty, +\infty\}
  {
    name: 'ExtendedComplexNumbers',
    standaloneSymbol: true,
    latexTrigger: '\\overline\\C',
  },
  { latexTrigger: '\\bar\\C', parse: 'ExtendedComplexNumbers' },

  //
  // Subscript-/superscript-qualified blackboard-bold sets.
  //
  // A sign restriction written as a relation and a bound (`_{>0}`,
  // `^{\geq0}`) after `\mathbb{R}`, `\R`, `\mathbb{Z}`, `\Z`, `\mathbb{N}` or
  // `\N` has the entries of `signedNumberSetTriggers()`. The `\mathbb{...}`
  // spellings below need their own multi-token triggers (each is longer than
  // the bare `\mathbb{R}` etc., so it wins the longest-match). Where a
  // restriction names an existing set we map to it (round-trips to the
  // canonical LaTeX); the one form with no named set — `\mathbb{N}_{>1}` —
  // falls back to a faithful inert set-builder.
  //
  ...signedNumberSetTriggers(),

  // Reals > 0 / < 0
  { latexTrigger: '\\mathbb{R}_+', parse: 'PositiveNumbers' },
  { latexTrigger: '\\mathbb{R}_{+}', parse: 'PositiveNumbers' },
  { latexTrigger: '\\mathbb{R}_-', parse: 'NegativeNumbers' },
  { latexTrigger: '\\mathbb{R}_{-}', parse: 'NegativeNumbers' },

  // Integers > 0 / < 0
  { latexTrigger: '\\mathbb{Z}_+', parse: 'PositiveIntegers' },
  { latexTrigger: '\\mathbb{Z}_{+}', parse: 'PositiveIntegers' },
  { latexTrigger: '\\mathbb{Z}^+', parse: 'PositiveIntegers' },
  { latexTrigger: '\\mathbb{Z}^{+}', parse: 'PositiveIntegers' },
  { latexTrigger: '\\mathbb{Z}_-', parse: 'NegativeIntegers' },
  { latexTrigger: '\\mathbb{Z}_{-}', parse: 'NegativeIntegers' },

  // Naturals: > 0 is the positive integers; N_0 already includes 0.
  { latexTrigger: '\\mathbb{N}^+', parse: 'PositiveIntegers' },
  { latexTrigger: '\\mathbb{N}^{+}', parse: 'PositiveIntegers' },
  { latexTrigger: '\\mathbb{N}^{*}', parse: 'PositiveIntegers' },
  { latexTrigger: '\\mathbb{N}_0', parse: 'NonNegativeIntegers' },
  { latexTrigger: '\\mathbb{N}_{0}', parse: 'NonNegativeIntegers' },
  { latexTrigger: '\\mathbb{N}_1', parse: 'PositiveIntegers' },
  { latexTrigger: '\\mathbb{N}_{1}', parse: 'PositiveIntegers' },

  // `\mathbb{N}_{>1}` (integers strictly greater than 1) has no named set:
  // transcribe it faithfully as an inert set-builder `{ n ∈ ℕ | n > 1 }`.
  {
    latexTrigger: '\\mathbb{N}_{>1}',
    parse: () =>
      [
        'Set',
        ['Element', 'n', 'NonNegativeIntegers'],
        ['Condition', ['Greater', 'n', 1]],
      ] as MathJsonExpression,
  },
  {
    latexTrigger: '\\N_{>1}',
    parse: () =>
      [
        'Set',
        ['Element', 'n', 'NonNegativeIntegers'],
        ['Condition', ['Greater', 'n', 1]],
      ] as MathJsonExpression,
  },

  //
  // Ring constructions
  //
  // NOTE: the helper `isRingConstant()` (above) gates the
  // bracket/subscript serializations on the base being one of the four
  // blackboard-bold ring constants — the only bases the parse route
  // recognizes.
  //
  // `Adjoin` (ring adjunction) and `QuotientRing` (quotient) are inert
  // operators defined in `library/sets.ts`. Their bracket/subscript input
  // forms are NOT parsed here: `\mathbb{Z}[\sqrt2]` and `\mathbb{Z}_n` are
  // read by the generic postfix-index and subscript parselets, and the
  // canonical handlers of `At`/`Subscript` dispatch to the ring construction
  // when the base is one of the blackboard-bold ring constants (see
  // `library/ring-constructions.ts`). Only the serializers — and the
  // `\mathbb{Z}/n\mathbb{Z}` spelling, which the arithmetic `/` would
  // otherwise claim — live here.
  //
  {
    name: 'Adjoin',
    // `\Z[\sqrt2]`, `\Z[\sqrt2, \sqrt3]`, `\Z[x]`. Reparsed by the postfix
    // `[` index parselet into `At`, which canonicalizes back to `Adjoin`.
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const ops = operands(expr);
      // The bracket notation is only reparsed as a ring adjunction when the
      // base is one of the ring constants (that is the gate of the canonical
      // `At` dispatch). For any other base — a constructed ring such as
      // `Adjoin(Adjoin(Z, x), y)` or `QuotientRing(...)` — fall back to the
      // functional spelling `\mathrm{Adjoin}(...)`, which round-trips.
      if (!isRingConstant(ops[0])) return serializer.serializeFunction(expr);
      const base = serializer.wrap(ops[0] ?? 'Nothing', POSTFIX_PRECEDENCE);
      const adjuncts = ops.slice(1).map((x) => serializer.serialize(x));
      return joinLatex([base, '[', adjuncts.join(', '), ']']);
    },
  },
  {
    name: 'QuotientRing',
    // Serialized in the SUBSCRIPT form `\Z_{n}` (the round-trip target); the
    // `\Z/n\Z` spelling is parse-only.
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      // As for `Adjoin`: the subscript notation is only read back as a
      // quotient ring when the base is a ring constant, so a constructed base
      // gets the functional spelling `\mathrm{QuotientRing}(...)` instead.
      if (!isRingConstant(operand(expr, 1)))
        return serializer.serializeFunction(expr);
      const base = serializer.wrap(
        operand(expr, 1) ?? 'Nothing',
        POSTFIX_PRECEDENCE
      );
      return joinLatex([
        base,
        '_{',
        serializer.serialize(operand(expr, 2)),
        '}',
      ]);
    },
  },
  {
    // `\mathbb{Z}/n\mathbb{Z}` — the quotient ring in ideal notation.
    //
    // Declared POSTFIX on the base so it is tried (step 6 of `parsePrimary`)
    // before the arithmetic `/` infix, which is indexed later in the
    // dictionary and would otherwise always claim the slash.
    //
    // Deliberately narrow: it fires only on the `R / m R` shape with the SAME
    // blackboard-bold RING constant on both sides. Anything else — including
    // `\Z/2`, which has no trailing ring, and `S/nS` over an arbitrary
    // set-typed symbol — restores the index and returns `null`, leaving the
    // slash to `Divide` exactly as before.
    kind: 'postfix',
    precedence: DIVISION_PRECEDENCE,
    latexTrigger: ['/'],
    parse: (
      parser: Parser,
      lhs: MathJsonExpression
    ): MathJsonExpression | null => {
      const base = symbol(lhs);
      if (base === null) return null;
      // Same gate as the canonical `At`/`Subscript` dispatch
      // (`library/ring-constructions.ts`): only the four ring constants, and
      // only while the ambient environment still reports them as sets (a
      // scope that shadows `Integers` with a non-set falls back to `Divide`).
      if (!RING_CONSTANTS.has(base)) return null;
      if (parser.resolveSymbol(base)?.type.matches('set<any>') !== true)
        return null;

      const start = parser.index;
      const rhs = parser.parseExpression({ minPrec: DIVISION_PRECEDENCE });
      if (
        rhs !== null &&
        operator(rhs) === 'InvisibleOperator' &&
        nops(rhs) === 2 &&
        symbol(operand(rhs, 2)) === base
      )
        return ['QuotientRing', lhs, operand(rhs, 1)!] as MathJsonExpression;

      parser.index = start;
      return null;
    },
  },

  //
  // Set Expressions
  //
  // @todo: could also have a `CartesianPower` function with a number `rhs`
  // {
  //   name: 'CartesianProduct',
  //   latexTrigger: ['\\times'],
  //   kind: 'infix',
  //   associativity: 'right', // Caution: cartesian product is not associative
  //   precedence: 390, // Same as Multiply?
  //   parse: (parser, lhs, until) => {
  //     if (390 < until.minPrec) return null;
  //     // Since this is triggered on `\times` we have to be careful we only
  //     // accept arguments that are `Set`
  //     const ce = parser.computeEngine!;

  //     if (!ce || !ce.expr(lhs).domain?.isCompatible('Sets')) return null;

  //     const index = parser.index;
  //     const rhs = parser.parseExpression({ ...until, minPrec: 390 });
  //     // If the rhs argument is not a set, bail
  //     if (rhs === null || ce.expr(lhs).domain?.isCompatible('Sets') !== true) {
  //       parser.index = index;
  //       return null;
  //     }
  //     return ['CartesianProduct', lhs, rhs];
  //   },
  // },
  {
    latexTrigger: ['^', '\\complement'],
    kind: 'postfix',
    parse: (_parser: Parser, lhs: MathJsonExpression) => {
      return ['Complement', lhs] as MathJsonExpression;
    },
    // precedence: 240,
  },
  // `A^{c}` and `A^c` are the complement of `A` when `A` is known to be a set
  // (`isKnownSet()`); otherwise they are the power `A^c`, as before.
  ...[
    ['^', '<{>', 'c', '<}>'],
    ['^', 'c'],
  ].map((latexTrigger) => ({
    latexTrigger,
    kind: 'postfix' as const,
    parse: (parser: Parser, lhs: MathJsonExpression) =>
      isKnownSet(parser, lhs)
        ? (['Complement', lhs] as MathJsonExpression)
        : null,
  })),
  {
    name: 'Complement',
    latexTrigger: ['^', '<{>', '\\complement', '<}>'],
    kind: 'postfix',
    // precedence: 240,
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      // The base is fenced as the base of a power is: `(A\cup B)^\complement`,
      // not `A\cup B^\complement`, which reads as `A \cup B^\complement`.
      // A base that ends with a superscript (`A^\complement`, `A^2`) is
      // fenced too: a second superscript is a TeX error.
      const base = operand(expr, 1);
      let latex = serializer.wrapPowerBase(base);
      if (base !== null && endsWithSuperscript(latex))
        latex = serializer.wrapString(
          latex,
          serializer.options.groupStyle(base, serializer.level + 1)
        );
      return joinLatex([latex, '^\\complement']);
    },
  },
  {
    name: 'Intersection',
    latexTrigger: ['\\cap'],
    kind: 'infix',
    precedence: 350,
    parse: parseSetOperator('Intersection', 350, 'both'),
    serialize: serializeSetOperator('\\cap', 350, 'both'),
  },
  {
    // Unicode ∩ (U+2229 INTERSECTION): literal-glyph spelling of `\cap`.
    latexTrigger: ['∩'],
    kind: 'infix',
    precedence: 350,
    parse: parseSetOperator('Intersection', 350, 'both'),
  },
  {
    name: 'Interval',
    serialize: serializeSet,
  },

  //
  // Interval Parsing - Half-open intervals with mismatched brackets
  //
  // These matchfix entries handle interval notations where the opening and closing
  // delimiters differ, indicating open vs closed endpoints.
  //

  // [a, b) - Closed-open interval (American notation)
  {
    kind: 'matchfix',
    openTrigger: ['['],
    closeTrigger: [')'],
    parse: (
      _parser: Parser,
      body: MathJsonExpression
    ): MathJsonExpression | null => parseIntervalBody(body, false, true),
  },
  {
    kind: 'matchfix',
    openTrigger: ['\\lbrack'],
    closeTrigger: ['\\rparen'],
    parse: (
      _parser: Parser,
      body: MathJsonExpression
    ): MathJsonExpression | null => parseIntervalBody(body, false, true),
  },
  {
    kind: 'matchfix',
    openTrigger: ['\\lbrack'],
    closeTrigger: [')'],
    parse: (
      _parser: Parser,
      body: MathJsonExpression
    ): MathJsonExpression | null => parseIntervalBody(body, false, true),
  },
  {
    kind: 'matchfix',
    openTrigger: ['['],
    closeTrigger: ['\\rparen'],
    parse: (
      _parser: Parser,
      body: MathJsonExpression
    ): MathJsonExpression | null => parseIntervalBody(body, false, true),
  },

  // (a, b] - Open-closed interval (American notation)
  {
    kind: 'matchfix',
    openTrigger: ['('],
    closeTrigger: [']'],
    parse: (
      _parser: Parser,
      body: MathJsonExpression
    ): MathJsonExpression | null => parseIntervalBody(body, true, false),
  },
  {
    kind: 'matchfix',
    openTrigger: ['\\lparen'],
    closeTrigger: ['\\rbrack'],
    parse: (
      _parser: Parser,
      body: MathJsonExpression
    ): MathJsonExpression | null => parseIntervalBody(body, true, false),
  },
  {
    kind: 'matchfix',
    openTrigger: ['\\lparen'],
    closeTrigger: [']'],
    parse: (
      _parser: Parser,
      body: MathJsonExpression
    ): MathJsonExpression | null => parseIntervalBody(body, true, false),
  },
  {
    kind: 'matchfix',
    openTrigger: ['('],
    closeTrigger: ['\\rbrack'],
    parse: (
      _parser: Parser,
      body: MathJsonExpression
    ): MathJsonExpression | null => parseIntervalBody(body, true, false),
  },

  // ]a, b[ - Open interval (ISO/European reversed bracket notation)
  {
    kind: 'matchfix',
    openTrigger: [']'],
    closeTrigger: ['['],
    parse: (
      _parser: Parser,
      body: MathJsonExpression
    ): MathJsonExpression | null => parseIntervalBody(body, true, true),
  },
  {
    kind: 'matchfix',
    openTrigger: ['\\rbrack'],
    closeTrigger: ['\\lbrack'],
    parse: (
      _parser: Parser,
      body: MathJsonExpression
    ): MathJsonExpression | null => parseIntervalBody(body, true, true),
  },

  // Note: ISO notation ]a, b] (open-closed) and [a, b[ (closed-open) are NOT
  // supported with plain brackets because they conflict with nested list parsing.
  // Use the American notation (a, b] and [a, b) instead, or use explicit
  // commands like \rbrack a, b \rbrack which are unambiguous.
  {
    name: 'Multiple',
    serialize: serializeSet,
  },
  {
    name: 'Union',
    latexTrigger: ['\\cup'],
    kind: 'infix',
    precedence: 350,
    parse: parseSetOperator('Union', 350, 'both'),
    serialize: serializeSetOperator('\\cup', 350, 'both'),
  },
  {
    // Unicode ∪ (U+222A UNION): literal-glyph spelling of `\cup`.
    latexTrigger: ['∪'],
    kind: 'infix',
    precedence: 350,
    parse: parseSetOperator('Union', 350, 'both'),
  },

  // \mid as a separator/operator (used in set-builder notation: {x \mid x > 0})
  // Low precedence so it binds loosely — everything on each side is parsed first
  {
    name: 'Divides',
    latexTrigger: ['\\mid'],
    kind: 'infix',
    precedence: 160,
  },

  // Non-divisibility: `a \nmid b` → `NotDivides(a, b)` (canonicalizes to
  // `Not(Divides(a, b))`). `\nmid` is a distinct command, so this does not
  // affect `\mid`'s set-builder / such-that role above.
  {
    name: 'NotDivides',
    latexTrigger: ['\\nmid'],
    kind: 'infix',
    precedence: 160,
  },

  {
    name: 'Set',
    kind: 'matchfix',
    openTrigger: '{',
    closeTrigger: '}',
    parse: (parser: Parser, body: MathJsonExpression): MathJsonExpression => {
      if (parser._isEmptyMatchfixBody(body)) return 'EmptySet';

      // Unwrap a trailing-comma Delimiter (e.g. `{1, 2,}` parses as
      // `Delimiter(Sequence(1,2), ',')`) so the discriminators below see the
      // inner shape directly. Also handles single-element trailing-comma
      // cases like `{cond:val,}` → bare `Colon(cond, val)`.
      if (
        operator(body) == 'Delimiter' &&
        stringValue(operand(body, 2)) === ','
      ) {
        body = operand(body, 1)!;
      }

      // The `:` of an item separates a whole condition from a whole value, so
      // it moves out of the item's logical connectives.
      body =
        operator(body) === 'Sequence'
          ? ['Sequence', ...operands(body).map(colonOverConnectives)]
          : colonOverConnectives(body);

      const h = operator(body);

      // A single condition alone, `\{c\}`, is the value 1 where `c` holds
      // (Desmos's piecewise shorthand for `\{c: 1\}`): `If(c, 1)`. A brace
      // after an expression is a restriction, read by the postfix entry. A
      // restricted condition, `\{x>0\{c\}\}`, is a condition too.
      if (isPiecewiseCondition(body)) return ['If', body, 1];

      // Set-builder via `\mid`: `{expr \mid cond}` parses to Divides(expr, cond).
      if (h === 'Divides') {
        const expr = operand(body, 1);
        const condition = operand(body, 2);
        if (expr !== null && condition !== null)
          return setBuilder(parser, expr, condition);
      }

      // A single Colon at top level could be:
      // - Set-builder `{x : cond}` — LHS is a simple expression (variable/literal)
      // - Compact piecewise `{cond : val}` — LHS is a comparison/boolean expression
      // Detect the piecewise case by checking if LHS has a comparison head.
      if (h === 'Colon') {
        const lhs = operand(body, 1);
        const rhs = operand(body, 2);
        if (lhs !== null && rhs !== null) {
          if (isPiecewiseBranch(lhs, rhs)) {
            // Compact piecewise with a single branch and no default.
            return ['Which', lhs, rhs];
          }
          // Set-builder form: {x : cond}
          return setBuilder(parser, lhs, rhs);
        }
      }

      // Sequence form: check for compact Desmos piecewise. To treat the whole
      // brace as piecewise, EVERY Colon element must have a comparison-head
      // LHS (mirrors the single-Colon discriminator above). A final non-Colon
      // element, if present, becomes the default: True, default.
      if (h === 'Sequence') {
        // A trailing comma (`{1, 2,}`, `{x < 0 : 1, x,}`) is dropped by the
        // comma parselet. An authored `{x < 0 : 1, \mathrm{Nothing}}` is a
        // piecewise with an explicit default and keeps it.
        const elements = operands(body);
        const colonElements = elements.filter((el) => operator(el) === 'Colon');
        const allPiecewise =
          colonElements.length > 0 &&
          colonElements.every((el) => {
            const lhs = operand(el, 1);
            const rhs = operand(el, 2);
            return lhs !== null && rhs !== null && isPiecewiseBranch(lhs, rhs);
          });
        if (allPiecewise) {
          const whichOps: MathJsonExpression[] = [];
          for (let i = 0; i < elements.length; i++) {
            const el = elements[i];
            if (operator(el) === 'Colon') {
              const cond = operand(el, 1);
              const val = operand(el, 2);
              if (cond === null || val === null) {
                // Malformed — fall through to Set.
                return ['Set', ...elements];
              }
              whichOps.push(cond, val);
            } else {
              // Non-Colon element — should be the final default.
              if (i !== elements.length - 1) {
                // Non-Colon in the middle: malformed, fall through to Set.
                return ['Set', ...elements];
              }
              whichOps.push('True', el);
            }
          }
          return ['Which', ...whichOps];
        }
        // Set-builder with a comma-separated condition list:
        // `{k : k \in S, k > 1}` or `{k \mid k \in S, k > 1}`. The `:` and
        // `\mid` bind tighter than the `,` separator, so the sequence's first
        // element is `Colon(body, cond1)` (or `Divides(body, cond1)` for
        // `\mid`) and every later element is a further condition. The
        // conditions are joined under `And`, which gives the same
        // `["Set", body, ["Condition", pred]]` shape as the single-condition
        // form above, so the `Set` operator reads both alike. A first element
        // whose left side is a comparison is a compact piecewise branch, not
        // a set-builder body: the piecewise branch above takes it when every
        // `Colon` element is comparison-headed, and otherwise the sequence is
        // left to the enumerated `Set` fallback below.
        const first = elements[0];
        const firstOp = operator(first);
        if (firstOp === 'Colon' || firstOp === 'Divides') {
          const builderBody = operand(first, 1);
          const cond = operand(first, 2);
          if (
            builderBody !== null &&
            cond !== null &&
            !isPiecewiseBranch(builderBody, cond)
          ) {
            const conditions = [cond, ...elements.slice(1)];
            return setBuilder(
              parser,
              builderBody,
              conditions.length === 1 ? conditions[0] : ['And', ...conditions]
            );
          }
        }
        // An ellipsis element sequence (`{1, \dots, 9}`, `{0, 2, \dots, 10}`)
        // denotes an integer range, the same as the bracket form
        // (`[1, \dots, 9]`). Infer it and return the bare `Range` (NOT wrapped
        // in `Set`), matching `parseBrackets`. A sequence of non-numeric or
        // non-progression elements (`{a, b, c}`, `{1, 2, 3}`) yields `null` and
        // falls through to the enumerated `Set` below.
        const inferred = tryInferRangeFromElements(elements, parser);
        if (inferred) return inferred;
        return ['Set', ...elements];
      }

      return ['Set', body];
    },
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      // Set-builder notation: ["Set", expr, ["Condition", cond]]
      if (nops(expr) === 2 && operator(operand(expr, 2)) === 'Condition') {
        const condition = operand(expr, 2);
        return joinLatex([
          '\\lbrace',
          serializer.serialize(operand(expr, 1)),
          '\\mid',
          // Serialize the inner expression of the Condition wrapper
          serializer.serialize(operand(condition, 1)),
          '\\rbrace',
        ]);
      }
      // Enumerated set: ["Set", ...elements]
      return joinLatex([
        '\\lbrace',
        operands(expr)
          .map((x) => serializer.serialize(x))
          .join(', '),
        '\\rbrace',
      ]);
    },
  },
  {
    name: 'SetMinus',
    latexTrigger: ['\\setminus'],
    kind: 'infix',
    precedence: 650,
    // A chain is one call: `A \setminus B \setminus C` is `SetMinus(A, B, C)`,
    // `(A \setminus B) \setminus C`, not `A \setminus (B \setminus C)`.
    parse: parseSetOperator('SetMinus', 650, 'chain'),
    serialize: serializeSetOperator('\\setminus', 650, 'both'),
  },
  {
    // `\backslash` between two expressions is a common spelling of set
    // difference (`A \backslash B`). As an *infix* entry it only fires when a
    // left-hand side is present, so a standalone `\backslash` (a literal
    // backslash in text) is unaffected. The multi-token `\R\backslash\bar\Q`
    // trigger (transcendental numbers) is longer and still wins.
    latexTrigger: ['\\backslash'],
    kind: 'infix',
    precedence: 650,
    parse: parseSetOperator('SetMinus', 650, 'chain'),
  },
  {
    name: 'SymmetricDifference',
    latexTrigger: ['\\triangle'], // or \\ominus
    kind: 'infix',
    // @todo: parser could check that lhs and rhs are sets
    // The precedence of `\cup` and `\cap`, tighter than a relation:
    // `a \triangle b = c` is `Equal(SymmetricDifference(a, b), c)`.
    precedence: 350,
    parse: parseSetOperator('SymmetricDifference', 350, 'both'),
    serialize: serializeSetOperator('\\triangle', 350, 'both'),
  },

  // Predicates/Relations
  {
    latexTrigger: ['\\ni'],
    kind: 'infix',
    associativity: 'none',
    precedence: 160, // As per MathML, lower precedence
    parse: (parser, lhs, terminator): MathJsonExpression | null => {
      // The collection side is the lhs, so probe its spelling before parsing
      // the rhs moves the parser index.
      const collection = parsedIntervalLhs(parser, lhs);
      // The tokens of the collection, up to the `\ni`.
      const collectionTokens: [number, number] = [
        parser.operandStartIndex,
        parser.index,
      ];
      const rhs = parser.parseExpression(terminator);
      // Reversed membership: the COLLECTION is the lhs (`[1,5] \ni x`)
      if (rhs === null) return null;
      const result: MathJsonExpression = ['Element', rhs, collection];
      parser._recordMembershipDomain(result, ...collectionTokens);
      return result;
    },
  },
  {
    name: 'Element',
    latexTrigger: ['\\in'],
    kind: 'infix',
    // Bind tighter than `Colon` (240) so set-builder notation with a domain,
    // `{x \in \R : x > 0}`, parses as `Colon(Element(x, \R), x>0)` — the
    // membership grouping first, the `:` condition attaching to the whole
    // comprehension — rather than `Element(x, Colon(\R, x>0))`, which nested
    // the condition inside the domain. Still below comparisons (245).
    precedence: 241,
    parse: parseSetOperator('Element', 241, 'rhs'),
    serialize: serializeSetOperator('\\in', 241, 'rhs'),
  },
  {
    // Unicode ∈ (U+2208 ELEMENT OF): literal-glyph spelling of `\in`.
    latexTrigger: ['∈'],
    kind: 'infix',
    precedence: 241,
    parse: parseSetOperator('Element', 241, 'rhs'),
  },
  {
    name: 'NotElement',
    latexTrigger: ['\\notin'],
    kind: 'infix',
    precedence: 240,
    parse: parseSetOperator('NotElement', 240, 'rhs'),
    serialize: serializeSetOperator('\\notin', 240, 'rhs'),
  },
  {
    // Unicode ∉ (U+2209 NOT AN ELEMENT OF): literal-glyph spelling of `\notin`.
    latexTrigger: ['∉'],
    kind: 'infix',
    precedence: 240,
    parse: parseSetOperator('NotElement', 240, 'rhs'),
  },
  {
    name: 'NotSubset',
    latexTrigger: ['\\nsubset'],
    kind: 'infix',
    associativity: 'none',
    precedence: 240,
    parse: parseSetOperator('NotSubset', 240, 'both'),
    serialize: serializeSetOperator('\\nsubset', 240, 'both'),
  },
  {
    name: 'NotSuperset',
    latexTrigger: ['\\nsupset'],
    kind: 'infix',
    associativity: 'none',
    precedence: 240,
    parse: parseSetOperator('NotSuperset', 240, 'both'),
    serialize: serializeSetOperator('\\nsupset', 240, 'both'),
  },
  {
    name: 'NotSubsetNotEqual',
    latexTrigger: ['\\nsubseteq'],
    kind: 'infix',
    associativity: 'none',
    precedence: 240,
    parse: parseSetOperator('NotSubsetNotEqual', 240, 'both'),
    serialize: serializeSetOperator('\\nsubseteq', 240, 'both'),
  },
  {
    name: 'NotSupersetNotEqual',
    latexTrigger: ['\\nsupseteq'],
    kind: 'infix',
    associativity: 'none',
    precedence: 240,
    parse: parseSetOperator('NotSupersetNotEqual', 240, 'both'),
    serialize: serializeSetOperator('\\nsupseteq', 240, 'both'),
  },
  {
    // `\not\in` is the composed spelling of `\notin` (∉).
    latexTrigger: ['\\not', '\\in'],
    kind: 'infix',
    precedence: 240,
    parse: parseSetOperator('NotElement', 240, 'rhs'),
  },
  {
    // `\not\subset` is the composed spelling of `\nsubset` (⊄).
    latexTrigger: ['\\not', '\\subset'],
    kind: 'infix',
    associativity: 'none',
    precedence: 240,
    parse: parseSetOperator('NotSubset', 240, 'both'),
  },
  {
    // `\not\supset` is the composed spelling of `\nsupset` (⊅).
    latexTrigger: ['\\not', '\\supset'],
    kind: 'infix',
    associativity: 'none',
    precedence: 240,
    parse: parseSetOperator('NotSuperset', 240, 'both'),
  },
  {
    // `\not\subseteq`: no dedicated negated head, so wrap `SubsetEqual`.
    latexTrigger: ['\\not', '\\subseteq'],
    kind: 'infix',
    associativity: 'none',
    precedence: 240,
    parse: (parser, lhs, terminator): MathJsonExpression | null => {
      // Both spelling probes have to be taken before the rhs is parsed.
      const newLhs = parsedIntervalLhs(parser, lhs);
      const ambiguousRhs = atAmbiguousOpenDelimiter(parser);
      const rhsStart = parser.index;
      const rhs = parser.parseExpression({ ...terminator, minPrec: 240 });
      if (rhs === null) return null;
      const braceRhs = parsedBraceSetOperand(parser, rhsStart, rhs);
      return [
        'Not',
        [
          'SubsetEqual',
          newLhs,
          ambiguousRhs && braceRhs === rhs
            ? parsedIntervalOperand(rhs)!
            : braceRhs,
        ],
      ];
    },
  },
  {
    name: 'SquareSubset', // MathML: square image of
    latexTrigger: ['\\sqsubset'],
    kind: 'infix',
    associativity: 'none',
    precedence: 265,
  },
  {
    name: 'SquareSubsetEqual', // MathML: square image of or equal to
    latexTrigger: ['\\sqsubseteq'],
    kind: 'infix',
    associativity: 'none',
    precedence: 265,
  },
  {
    name: 'SquareSuperset', // MathML: square original of
    latexTrigger: ['\\sqsupset'],
    kind: 'infix',
    associativity: 'none',
    precedence: 265,
  },
  {
    name: 'SquareSupersetEqual', // MathML: square original of or equal
    latexTrigger: ['\\sqsupseteq'],
    kind: 'infix',
    associativity: 'none',
    precedence: 265,
  },
  {
    name: 'Subset',
    latexTrigger: ['\\subset'],
    kind: 'infix',
    associativity: 'none',
    precedence: 240,
    parse: parseSetOperator('Subset', 240, 'chain'),
    // `Subset` is a proper subset. It is written `\subsetneq`, since some
    // readers take `\subset` for "subset or equal" (CE-2512 C5).
    serialize: serializeSetOperator('\\subsetneq', 240, 'both'),
  },
  {
    latexTrigger: ['\\subsetneq'],
    kind: 'infix',
    associativity: 'none',
    precedence: 240,
    parse: parseSetOperator('Subset', 240, 'chain'),
  },
  // The other spellings of a proper subset (amssymb).
  ...['\\varsubsetneqq', '\\subsetneqq', '\\varsubsetneq'].map(
    (trigger): LatexDictionary[number] => ({
      latexTrigger: [trigger],
      kind: 'infix',
      associativity: 'none',
      precedence: 240,
      parse: parseSetOperator('Subset', 240, 'chain'),
    })
  ),
  {
    name: 'SubsetEqual',
    latexTrigger: ['\\subseteq'],
    kind: 'infix',
    associativity: 'none',
    precedence: 240,
    parse: parseSetOperator('SubsetEqual', 240, 'chain'),
    serialize: serializeSetOperator('\\subseteq', 240, 'both'),
  },
  {
    name: 'Superset',
    latexTrigger: ['\\supset'],
    kind: 'infix',
    associativity: 'none',
    precedence: 240,
    parse: parseSetOperator('Superset', 240, 'chain'),
    // A proper superset, written `\supsetneq` as `Subset` is `\subsetneq`.
    serialize: serializeSetOperator('\\supsetneq', 240, 'both'),
  },
  {
    latexTrigger: ['\\supsetneq'],
    kind: 'infix',
    associativity: 'none',
    precedence: 240,
    parse: parseSetOperator('Superset', 240, 'chain'),
  },
  // The other spellings of a proper superset (amssymb).
  ...['\\varsupsetneq', '\\supsetneqq', '\\varsupsetneqq'].map(
    (trigger): LatexDictionary[number] => ({
      latexTrigger: [trigger],
      kind: 'infix',
      associativity: 'none',
      precedence: 240,
      parse: parseSetOperator('Superset', 240, 'chain'),
    })
  ),
  {
    name: 'SupersetEqual',
    latexTrigger: ['\\supseteq'],
    kind: 'infix',
    associativity: 'none',
    precedence: 240,
    parse: parseSetOperator('SupersetEqual', 240, 'chain'),
    serialize: serializeSetOperator('\\supseteq', 240, 'both'),
  },
];

// Compact:     \R^*
// Regular       R \setminus { 0 }
// Interval     ]-\infty, 0( \union )0, \infty ]
// Set builder  { x \in \R | x \ne 0 }

// Serialize:
// - Set
// - Range
// - Interval
// - Multiple

// Note: does not serialize
// - Union
// - Intersection
// - SymmetricDifference
// - SetMinus

function serializeSet(
  serializer: Serializer,
  expr: MathJsonExpression | null
): LatexString {
  if (expr === null) return '';
  const h = operator(expr);
  if (!h) return '';

  // Note: `Set` serialization is handled by the matchfix entry's inline serializer.

  //
  // Multiple
  //
  if (h === 'Multiple') {
  }

  //
  // `Range`
  //
  if (h === 'Range') {
    return joinLatex([
      '\\mathopen\\lbrack',
      serializer.serialize(operand(expr, 1)),
      ', ',
      serializer.serialize(operand(expr, 2)),
      '\\mathclose\\rbrack',
    ]);
  }
  //
  // `Range`
  //
  if (h === 'Interval')
    return nops(expr) === 2
      ? serializeInterval(serializer, expr)
      : serializer.serializeFunction(expr);

  // -----
  const style = serializer.numericSetStyle(expr, serializer.level);

  if (style === 'compact') {
    // A domain with one or more modifier:
    // ^* if 0 is excluded (when it would normally be included)
    // ^0 if 0 is included (when it would normally be excluded)
    // _+ if negative < 0 numbers are excluded
    // _- if positive > 0 numbers are excluded
  } else if (style === 'interval') {
  } else if (style === 'regular') {
  } else if (style === 'set-builder') {
  }
  return '';
}

// Return true if `["Set", 0]`
// function isZeroSet(expr: MathJsonExpression): boolean {
//   return (
//     getFunctionName(expr) === 'Set' && getNumberValue(getArg(expr, 1)) === 0
//   );
// }

// | `NaturalNumber`
//| \\(= \mathbb{N}\\).
// Counting numbers, \\(0, 1, 2, 3\ldots\\)<br>Note that \\(0\\) is included, following the convention from [ISO/IEC 80000](https://en.wikipedia.org/wiki/ISO_80000-2)                                                                              |
