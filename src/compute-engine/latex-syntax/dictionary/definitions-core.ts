import {
  MathJsonExpression,
  MathJsonSymbol,
} from '../../../math-json/types.js';
import { numberListHandler } from '../number-list-handlers.js';
import {
  isNumberExpression,
  machineValue,
  matchesNumber,
  mapArgs,
  operand,
  nops,
  stringValue,
  operator,
  operands,
  missingIfEmpty,
  isEmptySequence,
  unhold,
  symbol,
  dictionaryFromEntries,
  isDictionaryObject,
} from '../../../math-json/utils.js';
import { numberListData } from '../../../math-json/number-list.js';
import {
  ADDITION_PRECEDENCE,
  ARROW_PRECEDENCE,
  ASSIGNMENT_PRECEDENCE,
  DIVISION_PRECEDENCE,
  MULTIPLICATION_PRECEDENCE,
  POSTFIX_PRECEDENCE,
  InfixParseHandler,
  PrefixParseHandler,
  LatexDictionary,
  LatexDictionaryEntry,
  Parser,
  PostfixEntry,
  Serializer,
  Terminator,
} from '../types.js';
import { endsWithSuperscript, joinLatex, supsub } from '../tokenizer.js';
import { latexTemplate } from '../serializer-style.js';
import {
  escapeText,
  isEquationOperator,
  isInequalityOperator,
} from '../utils.js';
import { BoxedType } from '../../../common/type/boxed-type.js';
import { parseType } from '../../../common/type/parse.js';
import {
  CLOSE_DELIMITER_PREFIX,
  DELIMITER_SHORTHAND,
  OPEN_DELIMITER_PREFIX,
  OPENING_PARENTHESIS,
} from '../delimiter-tables.js';
import { GROUP_POSTFIX_LATEX } from '../../group-postfixes.js';
import { reducedRationalFromDecimal } from '../../numerics/rationals.js';
import { parseQuantifier } from './definitions-logic.js';
import { absorbSymbolSubscripts } from '../parse-symbol.js';
import { continuationRanges } from '../range-provenance.js';

/** Negative-signed-set modifier for a base number set: `\mathbb{Z}^-` is the
 * negative integers, `\mathbb{R}^-` the negative reals. Sets with no
 * negative counterpart (`\mathbb{N}`, `\mathbb{C}`) are left to the general
 * `Superminus` postfix. */
const NEGATIVE_SET_MODIFIER: Record<string, string> = {
  Integers: 'NegativeIntegers',
  RealNumbers: 'NegativeNumbers',
};

/** Base number-set symbols. A `+`/`-`/`*` superscript on one of these is a
 * signed-set modifier, not a matrix operation (see the `PseudoInverse`
 * postfix and the `^*` postfix). Includes the parsed names for `\Z`, `\N`,
 * `\Q`, `\R`, `\C` and their extended/derived variants. */
export const KNOWN_SET_SYMBOLS = new Set<string>([
  'Integers',
  'RationalNumbers',
  'RealNumbers',
  'ComplexNumbers',
  'NonNegativeIntegers', // \N
  'AlgebraicNumbers',
  'TranscendentalNumbers',
  'ImaginaryNumbers',
  'ExtendedRealNumbers',
  'ExtendedIntegers',
  'ExtendedRationalNumbers',
  'ExtendedComplexNumbers',
]);

/** Operators whose value is a set: a `*` superscript on one is a modifier
 * of the set, not a conjugate transpose. */
const SET_OPERATORS = new Set<string>([
  'QuotientRing',
  'Union',
  'Intersection',
  'SetMinus',
  'Complement',
  'CartesianProduct',
  'Set',
]);

/** Number sets with a sign (`\mathbb{R}_{\geq0}`), also sets for the `^*`
 * postfix. */
const SIGNED_SET_SYMBOLS = new Set<string>([
  'PositiveIntegers',
  'NegativeIntegers',
  'NonPositiveIntegers',
  'PositiveNumbers',
  'NegativeNumbers',
  'NonNegativeNumbers',
  'NonPositiveNumbers',
]);

/** Whether a symbol of the type `t` takes a subscript as an index: an
 * indexed collection, or a tuple, which is not a collection but whose
 * components `At` reads (`docs/plans/2026-11-29-tuple-as-value.md`,
 * item 3). One union, so that a type that mixes both arms
 * (`list<number> | tuple<number, number>`) is indexed too. */
export function isIndexedBaseType(t: BoxedType | undefined): boolean {
  if (t === undefined) return false;
  return t.matches('indexed_collection<any> | tuple');
}

/** Is the operand of a `*` superscript a set: a number-set symbol, a
 * blackboard-bold letter, a number set with a subscript, or an operation on
 * sets, possibly in parentheses? */
export function isSetOperand(x: MathJsonExpression): boolean {
  while (operator(x) === 'Delimiter' && nops(x) === 1) x = operand(x, 1)!;
  const name = symbol(x);
  // A blackboard-bold letter is a set (`\mathbb{K}^*`, `\mathbb{F}_q^*`)
  if (name !== null)
    return (
      KNOWN_SET_SYMBOLS.has(name) ||
      SIGNED_SET_SYMBOLS.has(name) ||
      name.includes('_doublestruck')
    );
  // `\mathbb{Z}_n`, the spelling of `QuotientRing(Integers, n)`
  if (operator(x) === 'Subscript') return isSetOperand(operand(x, 1)!);
  return SET_OPERATORS.has(operator(x));
}

// ---------------------------------------------------------------------------
// Component-access member-name table (C2)
// ---------------------------------------------------------------------------

const COMPONENT_ACCESS_HEADS: Record<string, string> = {
  // Point-coordinate accessors: `PointX`/`PointY`/`PointZ` extract a coordinate
  // and broadcast over a list of points (Desmos semantics), unlike the
  // element-indexing `First`/`Second`/`Third`. On a single point they coincide.
  x: 'PointX',
  y: 'PointY',
  z: 'PointZ',
  real: 'Real',
  re: 'Real',
  imag: 'Imaginary',
  im: 'Imaginary',
  count: 'Length',
  length: 'Length',
  total: 'Sum',
  max: 'Max',
  min: 'Min',
  // Desmos list members. Desmos `stdev` is the sample standard deviation, and
  // `unique` keeps the first occurrence of each element, as `Unique` does.
  mean: 'Mean',
  median: 'Median',
  stdev: 'StandardDeviation',
  sort: 'Sort',
  unique: 'Unique',
};

function memberHead(name: string): string | null {
  return COMPONENT_ACCESS_HEADS[name] ?? null;
}

// Member METHODS: a postfix method call `receiver.\operatorname{name}(args)`
// parses as the prefix call `Name(receiver, ...args)` — the receiver becomes
// the first argument (Desmos list-method semantics). This is separate from the
// no-argument accessors above on purpose: a method CONSUMES a following
// `(...)` as its argument list, whereas an accessor must leave `(...)` for
// implicit multiplication (`L.\operatorname{total}(x+1)` is `Sum(L)·(x+1)`, not
// `Sum(L, x+1)`). Only `join` occurs with arguments in the document corpus, so
// it is the only method mapped here; other Desmos list methods (`shuffle`,
// `random`) can be added when a document needs them. `sort` is an accessor
// above: the corpus has `.sort` with no argument list only.
const COMPONENT_METHOD_HEADS: Record<string, string> = {
  join: 'Join',
};

/**
 * Is the next token the start of a parenthesized group — a bare `(` or a
 * `\left(`? Looks one token past `\left` by advancing and restoring the
 * parser's index, since the parser exposes no two-token peek.
 */
function nextIsParenthesis(parser: Parser): boolean {
  if (parser.peek === '(') return true;
  if (parser.peek !== '\\left') return false;
  const saved = parser.index;
  parser.nextToken();
  // Annotated as `string`: TypeScript narrowed `parser.peek` to `'\left'`
  // above and does not know `nextToken()` advanced it, so the comparison
  // below would otherwise be flagged as impossible.
  const next: string = parser.peek;
  parser.index = saved;
  return next === '(';
}

/**
 * Extract the decimal digit string of a non-negative decimal integer numeral
 * `lhs` (a machine number or a big-integer `{num}` object), or `null` if it is
 * not one. Shared by the literal-base and symbolic-base numeral readers.
 */
function baseFormDecimalDigits(lhs: MathJsonExpression): string | null {
  let digits: string | null = null;
  if (typeof lhs === 'number') {
    if (Number.isSafeInteger(lhs) && lhs >= 0) digits = lhs.toString();
  } else if (
    typeof lhs === 'object' &&
    lhs !== null &&
    !Array.isArray(lhs) &&
    typeof (lhs as { num?: unknown }).num === 'string'
  ) {
    const num = (lhs as { num: string }).num;
    if (/^[0-9]+$/.test(num)) digits = num;
  }
  if (digits === null || !/^[0-9]+$/.test(digits)) return null;
  return digits;
}

/**
 * Base-subscript numeral reading.
 *
 * A decimal numeral literal (`lhs`) subscripted by a base (`rhs`) denotes that
 * numeral read in the given base. Two cases are handled:
 *
 *  - **Integer base ≥ 2** (`10111_2` → binary 23, `2748_{16}` → hex 10056,
 *    `235935623_{74}`): returns `BaseForm(value, base)`, where `value` is the
 *    concrete integer. The value is accumulated with `BigInt` so large
 *    numerals stay exact, and boxed via the machine-number shorthand only when
 *    it fits exactly.
 *  - **Symbol base** (`161_b`, `161_{b}`): returns `BaseForm(poly, b)`, where
 *    `poly` is the positional expansion of the digits as a polynomial in the
 *    base symbol (`161_b` → `b² + 6·b + 1`). The polynomial fills the value
 *    slot, so the wrapper still participates in arithmetic, while the base
 *    symbol lets the serializer reconstruct the `digits_{b}` numeral.
 *
 * Returns `null` when neither reading applies, in which case the caller keeps
 * the generic `Subscript` reading:
 *  - the base is neither an integer literal ≥ 2 nor a symbol;
 *  - `lhs` is not a non-negative decimal integer numeral;
 *  - any digit of the numeral is not a valid digit for an integer base
 *    (`19_2`).
 */
function parseBaseFormNumeral(
  lhs: MathJsonExpression,
  rhs: MathJsonExpression
): MathJsonExpression | null {
  // Symbol base: `161_b` / `161_{b}` → BaseForm(digit polynomial, b).
  // (An integer literal ≥ 2 is handled by the concrete-base path below.)
  if (!(typeof rhs === 'number' && Number.isInteger(rhs) && rhs >= 2)) {
    const baseSym = symbol(rhs);
    if (baseSym === null || baseSym === 'Nothing') return null;

    const digits = baseFormDecimalDigits(lhs);
    if (digits === null) return null;

    // Positional expansion in descending powers, skipping zero digits.
    // digit d at index i (0 = most significant) has power k = len-1-i.
    const terms: MathJsonExpression[] = [];
    const len = digits.length;
    for (let i = 0; i < len; i++) {
      const d = digits.charCodeAt(i) - 48;
      if (d === 0) continue;
      const k = len - 1 - i;
      if (k === 0) {
        terms.push(d);
      } else if (k === 1) {
        terms.push(d === 1 ? baseSym : ['Multiply', d, baseSym]);
      } else {
        const pow: MathJsonExpression = ['Power', baseSym, k];
        terms.push(d === 1 ? pow : ['Multiply', d, pow]);
      }
    }

    const poly: MathJsonExpression =
      terms.length === 0
        ? 0
        : terms.length === 1
          ? terms[0]
          : ['Add', ...terms];

    return ['BaseForm', poly, baseSym];
  }

  // Integer base ≥ 2.
  const base = rhs;

  const digits = baseFormDecimalDigits(lhs);
  if (digits === null) return null;

  // Every digit must be a valid digit for the base.
  const bigBase = BigInt(base);
  let value = 0n;
  for (let i = 0; i < digits.length; i++) {
    const d = digits.charCodeAt(i) - 48;
    if (d >= base) return null;
    value = value * bigBase + BigInt(d);
  }

  const valueExpr: MathJsonExpression =
    value <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(value)
      : { num: value.toString() };

  return ['BaseForm', valueExpr, base];
}

/**
 * Extract the exact non-negative integer value of a MathJSON numeral as a
 * `bigint`, or `null` if it is not an integer literal. Used by the `BaseForm`
 * serializer, which must not truncate values outside the machine range.
 */
function baseFormBigintValue(
  expr: MathJsonExpression | null | undefined
): bigint | null {
  if (typeof expr === 'number')
    return Number.isSafeInteger(expr) ? BigInt(expr) : null;
  if (
    typeof expr === 'object' &&
    expr !== null &&
    !Array.isArray(expr) &&
    typeof (expr as { num?: unknown }).num === 'string'
  ) {
    const s = (expr as { num: string }).num;
    if (/^[+-]?[0-9]+$/.test(s)) return BigInt(s);
  }
  return null;
}

/**
 * Symbolic-base numeral reconstruction (serialize side).
 *
 * Given the value slot `poly` of a `BaseForm(poly, b)` whose base is the symbol
 * `baseSym`, recover the decimal digit string of the numeral if `poly` is the
 * positional expansion of a numeral in `baseSym` — a polynomial in `baseSym`
 * whose coefficients are all integers 0–9 and whose degree is ≤ 40. Returns the
 * digit string (e.g. `b² + 6·b + 1` → `"161"`), or `null` when `poly` is not
 * such an expansion, in which case the caller falls back to the functional
 * form. This is the inverse of the symbol-base branch of
 * `parseBaseFormNumeral`.
 */
function baseFormSymbolicDigits(
  poly: MathJsonExpression | null | undefined,
  baseSym: string
): string | null {
  if (poly === null || poly === undefined) return null;

  const terms: MathJsonExpression[] =
    operator(poly) === 'Add' ? [...operands(poly)] : [poly];

  const coeffByDegree = new Map<number, number>();
  for (const term of terms) {
    let coeff: number;
    let degree: number;

    // Degree of a `baseSym`-power factor, or null if it is not one. Handles
    // the bare symbol (`b`), `Square(b)` (the MathJSON serialization of
    // `Power(b, 2)`), and `Power(b, n)`.
    const powerDegree = (e: MathJsonExpression): number | null => {
      if (symbol(e) === baseSym) return 1;
      if (operator(e) === 'Square' && symbol(operand(e, 1)) === baseSym)
        return 2;
      if (operator(e) === 'Power' && symbol(operand(e, 1)) === baseSym) {
        const n = machineValue(operand(e, 2));
        return n === null ? null : n;
      }
      return null;
    };

    const s = symbol(term);
    if (s !== null) {
      // A bare symbol term: must be the base symbol (degree 1, coefficient 1).
      if (s !== baseSym) return null;
      coeff = 1;
      degree = 1;
    } else if (operator(term) === 'Power' || operator(term) === 'Square') {
      const deg = powerDegree(term);
      if (deg === null) return null;
      coeff = 1;
      degree = deg;
    } else if (operator(term) === 'Multiply') {
      const args = [...operands(term)];
      if (args.length !== 2) return null;
      const k = machineValue(args[0]);
      if (k === null) return null;
      coeff = k;
      const deg = powerDegree(args[1]);
      if (deg === null) return null;
      degree = deg;
    } else {
      // A numeric literal (the constant term).
      const v = machineValue(term);
      if (v === null) return null;
      coeff = v;
      degree = 0;
    }

    if (!Number.isInteger(coeff) || coeff < 0 || coeff > 9) return null;
    if (!Number.isInteger(degree) || degree < 0 || degree > 40) return null;
    if (coeffByDegree.has(degree)) return null; // Not a canonical expansion.
    coeffByDegree.set(degree, coeff);
  }

  const maxDeg = Math.max(0, ...coeffByDegree.keys());
  let digits = '';
  for (let k = maxDeg; k >= 0; k--) digits += String(coeffByDegree.get(k) ?? 0);
  return digits;
}

/**
 * Render a non-negative `bigint` as a numeral in `base` (2–36 use 0–9a–z).
 * Returns `null` if any digit cannot be represented (base > 36 with a digit
 * ≥ 36), in which case the caller falls back to the functional form.
 */
function bigintToBaseDigits(value: bigint, base: number): string | null {
  if (value === 0n) return '0';
  const bigBase = BigInt(base);
  const out: string[] = [];
  let v = value;
  while (v > 0n) {
    const d = Number(v % bigBase);
    if (d < 10) out.push(String.fromCharCode(48 + d));
    else if (d < 36) out.push(String.fromCharCode(97 + d - 10));
    else return null;
    v = v / bigBase;
  }
  return out.reverse().join('');
}

/**
 * True when the tokens before token `end` are a superscript whose braced
 * content is only digits, with an optional sign: `^{2}`, `^{-1}`. The
 * tokenizer reads a Unicode superscript (`x²`) as such a group.
 */
function digitSuperscriptBefore(parser: Parser, end: number): boolean {
  if (parser.latex(end - 1, end) !== '}') return false;
  let k = end - 2;
  while (k >= 0 && /^[0-9]$/.test(parser.latex(k, k + 1))) k -= 1;
  if (k === end - 2) return false;
  if (parser.latex(k, k + 1) === '-') k -= 1;
  return parser.latex(k, k + 1) === '{' && parser.latex(k - 1, k) === '^';
}

// ---------------------------------------------------------------------------
// Component-access postfix parse function (C3)
// ---------------------------------------------------------------------------
//
// Called after the '.' trigger has already been consumed.
// Handles three forms:
//   Form 1: \operatorname{name}
//   Form 2: \command-name   (e.g. \max, \min)
//   Form 3: bare letter     (x, y, z)
//
function parseComponentAccess(
  parser: Parser,
  lhs: MathJsonExpression
): MathJsonExpression | null {
  // The '.' trigger is the token just before the current index.
  const dotIndex = parser.index - 1;
  parser.skipVisualSpace();

  // Dot-number juxtaposition: `\left(1-t\right).9`, `t^{i}.4`. A digit can
  // never start a member name, so `.9` after an operand is a decimal literal
  // juxtaposed with it (implicit multiplication, as in Desmos). A number
  // lhs is excluded: `1.2.3` is a degenerate dot sequence, kept as an error.
  if (
    !isNumberExpression(lhs) &&
    typeof parser.peek === 'string' &&
    /^\d$/.test(parser.peek)
  ) {
    let digits = '';
    while (typeof parser.peek === 'string' && /^\d$/.test(parser.peek))
      digits += parser.nextToken();
    // In non-strict mode, report an operand followed by `.digits` (`x.5`)
    // when diagnostics are enabled: the source may be a mistyped decimal
    // number, a member access, or a period used as a multiplication dot
    // (`(x+1).5` as `(x+1)·5`), and it is read as the product
    // `(x+1) \cdot 0.5`. The operand can be a symbol (`x.5`), a radical
    // (`√b.5`), a power (`e^f.5`) or a group (`(x+1).5`). `detail.name` is
    // given only for a symbol. An operand that is not a symbol and ends
    // with a LaTeX brace or with `\right)` is not reported: `t^{i}.4` and
    // `\left(1-t\right).9` are the spelling of Desmos for a product with a
    // decimal number. A superscript of digits is reported, braced or not:
    // the tokenizer reads `x².5` as `x^{2}.5`, so the two spellings cannot
    // be told apart (as for the `!` of `M^{3}!`, see `ambiguous-factorial`).
    // An operand that is an `Error` is not reported: `1.2.3` already holds
    // the error of its first `.`.
    const latexEnd =
      symbol(lhs) === null &&
      ((parser.latex(dotIndex - 1, dotIndex) === '}' &&
        !digitSuperscriptBefore(parser, dotIndex)) ||
        parser.latex(dotIndex - 2, dotIndex - 1) === '\\right');
    if (
      parser.options.strict === false &&
      !latexEnd &&
      operator(lhs) !== 'Error'
    )
      parser._emitAmbiguity?.(
        'ambiguous-letter-decimal',
        dotIndex,
        parser.index,
        symbol(lhs) !== null ? { name: symbol(lhs) } : {}
      );
    return [
      'InvisibleOperator',
      lhs,
      { num: '0.' + digits },
    ] as MathJsonExpression;
  }

  // Form 1: \operatorname{name}
  if (parser.match('\\operatorname')) {
    const name = parser.parseStringGroup();
    if (name === null) return null;
    const trimmed = name.trim();
    // Method form first: `receiver.\operatorname{join}(args)` →
    // `Join(receiver, ...args)`. The receiver is prepended as the first
    // argument. An enclosure argument list is consumed if present; a bare
    // method name with no `(...)` yields the receiver-only call.
    const methodHead = COMPONENT_METHOD_HEADS[trimmed];
    if (methodHead !== undefined) {
      // Only a PARENTHESIZED argument list belongs to the method:
      // `parseArguments('enclosure')` would otherwise accept any matchfix
      // (`L.\operatorname{join}[3]`, `L.\operatorname{join}|3|`), swallowing a
      // following index or literal as arguments. Anything else is left for the
      // caller, so `[…]` stays an index and the method is the receiver-only
      // call.
      const args = nextIsParenthesis(parser)
        ? (parser.parseArguments('enclosure') ?? [])
        : [];
      return [methodHead, lhs, ...args] as MathJsonExpression;
    }
    const head = memberHead(trimmed);
    if (head === null) return null;
    return [head, lhs] as MathJsonExpression;
  }

  // Form 2: \command-name  (e.g. \max → 'max', \min → 'min')
  const tok = parser.peek;
  if (typeof tok === 'string' && tok.startsWith('\\')) {
    const bare = tok.slice(1); // strip leading backslash
    const head = memberHead(bare);
    if (head !== null) {
      parser.nextToken(); // consume the command token
      return [head, lhs] as MathJsonExpression;
    }
    // Unknown command — don't consume, return null
    return null;
  }

  // Form 3: bare letter (single character a–z or A–Z)
  if (typeof tok === 'string' && /^[a-zA-Z]$/.test(tok)) {
    // Dictionary key access: when the LHS is a symbol declared as a
    // `dictionary`, `.member` reads a run of letters as a string key —
    // `data.height` → `At(data, "height")`. The key is constrained to
    // alphabetic, space-free names to keep `.` unambiguous. This is checked
    // before the component-access heads, so a dictionary's `.x` / `.real` is a
    // key lookup, not a `First` / `Real` component. Non-dictionary LHS keep the
    // existing (deliberately tight) single-letter member behavior below.
    const lhsSym = symbol(lhs);
    if (
      lhsSym !== null &&
      parser.resolveSymbol(lhsSym)?.type.matches('dictionary<any>')
    ) {
      let key = '';
      while (typeof parser.peek === 'string' && /^[a-zA-Z]$/.test(parser.peek))
        key += parser.nextToken();
      return ['At', lhs, { str: key }] as MathJsonExpression;
    }

    const head = memberHead(tok);
    if (head === null) return null;
    parser.nextToken(); // consume the letter
    return [head, lhs] as MathJsonExpression;
  }

  return null;
}

// ---------------------------------------------------------------------------
// Restriction postfix parse function (D3)
// ---------------------------------------------------------------------------
//
// Handles `expr\left\{cond\right\}` → `If(cond, expr)`, marked as a
// restriction: the parser moves the condition to the root of the group that
// holds the restriction (`Parser._liftRestrictions()`), so `y=x\{c\}` is
// `If(c, Equal(y, x))`. Called after the trigger tokens have been consumed.
//
// Two postfix entries use this function:
//   - trigger ['\\left', '\\{']  → close ['\\right', '\\}']
//   - trigger ['\\{']            → close ['\\}']
//

/** The comma elements of a brace group: `a, b` parses to
 * `["Delimiter", ["Sequence", a, b], "','"]`. A single element is returned
 * as a one-element list. */
function braceGroupElements(
  expr: MathJsonExpression
): ReadonlyArray<MathJsonExpression> {
  let seq = expr;
  if (operator(seq) === 'Delimiter') seq = operand(seq, 1) ?? seq;
  if (operator(seq) === 'Sequence') return operands(seq);
  return [expr];
}

/**
 * The logical connectives that bind more loosely than `:` and whose value is a
 * boolean. `Proves`, `Entails` and `Satisfies` also bind more loosely, but they
 * state a relation between formulas and do not give a condition.
 */
export const BRACE_GROUP_CONNECTIVES: ReadonlySet<string> = new Set([
  'And',
  'Or',
  'Xor',
  'Nand',
  'Nor',
  'Implies',
  'Equivalent',
]);

/**
 * An item of a brace group, with its `:` moved out of its logical connectives
 * (`BRACE_GROUP_CONNECTIVES`).
 *
 * `:` binds tighter than these connectives, which is right outside a brace
 * group. Inside one, the `:` separates a whole condition from a whole value:
 * `\{m = 1 \land z < 1: 2\}` is the condition `m = 1 \land z < 1` with the value
 * 2, and it parses as `And(m = 1, Colon(z < 1, 2))`. In the same way,
 * `\{x \in S: x > 0 \implies x > 1\}` has the condition `x > 0 \implies x > 1`,
 * and it parses as `Implies(Colon(x \in S, x > 0), x > 1)`. An item with two `:`
 * under one connective has no such reading, and it stays as it is.
 */
export function colonOverConnectives(
  expr: MathJsonExpression
): MathJsonExpression {
  const op = operator(expr);
  if (!BRACE_GROUP_CONNECTIVES.has(op)) return expr;
  const ops = operands(expr).map(colonOverConnectives);
  const isColon = (x: MathJsonExpression) =>
    operator(x) === 'Colon' && nops(x) === 2;
  const i = ops.findIndex(isColon);
  if (i < 0 || ops.some((x, k) => k !== i && isColon(x))) return expr;
  const before = ops.slice(0, i);
  const after = ops.slice(i + 1);
  const left = operand(ops[i], 1)!;
  const right = operand(ops[i], 2)!;
  return [
    'Colon',
    before.length > 0 ? [op, ...before, left] : left,
    after.length > 0 ? [op, right, ...after] : right,
  ];
}

/** Is this a condition on its own (relational/logical), i.e. the Desmos
 * piecewise shorthand for `cond: 1`? */
function isBraceCondition(expr: MathJsonExpression): boolean {
  const op = operator(expr);
  return (
    isInequalityOperator(op) ||
    isEquationOperator(op) ||
    ['And', 'Or', 'Not', 'Element', 'NotElement'].includes(op)
  );
}

/** Is this an item of a Desmos brace group that reads as a condition: a
 * condition on its own (`isBraceCondition()`), or a condition under its own
 * restriction? The parser moves a restriction to the root of its comma
 * item, so the item `x>0\{x<1\}` of `e\{x>0\{x<1\}, x>2\{x<3\}\}` is
 * `If(x<1, Greater(x, 0))`, and the group is still the union of two
 * conditions. */
function isBraceGroupCondition(expr: MathJsonExpression): boolean {
  if (operator(expr) === 'If' && nops(expr) === 2) {
    const body = operand(expr, 2);
    return body !== null && isBraceGroupCondition(body);
  }
  return isBraceCondition(expr);
}

/** Build the flat `Which` clause list (`c1, v1, c2, v2, …, True, else?`) for
 * a Desmos piecewise brace group (`{c1: v1, …}` with an optional trailing
 * bare else value). Returns `null` if the elements don't fit that shape. */
function whichClausesFromBraceGroup(
  elements: ReadonlyArray<MathJsonExpression>
): MathJsonExpression[] | null {
  const clauses: MathJsonExpression[] = [];
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (operator(el) === 'Colon' && nops(el) === 2) {
      clauses.push(operand(el, 1)!, operand(el, 2)!);
    } else if (isBraceGroupCondition(el)) {
      // A bare condition is shorthand for `cond: 1`.
      clauses.push(el, 1);
    } else if (i === elements.length - 1) {
      // A trailing bare value is the else branch.
      clauses.push('True', el);
    } else return null;
  }
  return clauses;
}

function parseRestriction(
  parser: Parser,
  lhs: MathJsonExpression,
  close: string[]
): MathJsonExpression | null {
  // Add a boundary so that parseExpression stops before the close delimiter.
  parser.addBoundary(close);

  parser.skipVisualSpace();
  const cond = parser.parseExpression({ minPrec: 0 });

  if (cond === null) {
    parser.removeBoundary();
    return null;
  }

  parser.skipVisualSpace();

  // matchBoundary() pops the boundary on success only; on failure the
  // boundary stays on the stack, so we must remove it before bailing out
  // or subsequent parsing will see a stray boundary.
  if (!parser.matchBoundary()) {
    parser.removeBoundary();
    return null;
  }

  // Desmos brace-group semantics (beyond the single-condition restriction):
  //
  // - `expr\{c1: v1, c2: v2\}` is a piecewise *value selector*: a brace group
  //   is a first-class value in Desmos ({cond} ≡ {cond: 1}), attached by
  //   juxtaposition — i.e. multiplication. Lower to
  //   `Multiply(expr, Which(c1, v1, c2, v2, …))`; a trailing bare value is
  //   the else branch (`True` clause), and a bare condition means `cond: 1`.
  //
  // - `expr\{c1, c2\}` (comma, no colons): each element is shorthand for
  //   `cond: 1`, evaluated first-match — the expression is defined where ANY
  //   condition holds. Comma combines as a union (`Or`), unlike *stacked*
  //   braces which AND-combine.
  const elements = braceGroupElements(cond).map(colonOverConnectives);
  if (elements.length > 1 || operator(elements[0]) === 'Colon') {
    if (elements.some((el) => operator(el) === 'Colon')) {
      const clauses = whichClausesFromBraceGroup(elements);
      if (clauses !== null)
        return ['Multiply', lhs, ['Which', ...clauses]] as MathJsonExpression;
    } else if (elements.every(isBraceGroupCondition)) {
      return parser._restriction(lhs, ['Or', ...elements]);
    }
  }

  return parser._restriction(lhs, cond);
}

// function isSpacingToken(token: string): boolean {
//   return (
//     token === '<space>' ||
//     token === '\\qquad' ||
//     token === '\\quad' ||
//     token === '\\enskip' ||
//     token === '\\;' ||
//     token === '\\,' ||
//     token === '\\ ' ||
//     token === '~'
//   );
// }

// Algebraic-structure notation (`(A, +)`, `(K, +, \cdot)`,
// `(\mathbb{Z}_n, +, \cdot)`) lists *operators* as sequence elements. A bare
// operator token in element position is not parseable as an expression, so
// tolerate it as an inert symbol naming the operation — but only when it is
// immediately followed by the separator or the end of the sequence, which is
// always an error today (no valid input changes meaning).
const BARE_OPERATOR_ELEMENTS: Record<string, MathJsonSymbol> = {
  '+': 'Add',
  '-': 'Subtract',
  '*': 'Multiply',
  '\\cdot': 'Multiply',
  '\\times': 'Multiply',
  '\\circ': 'Ring',
  '\\cup': 'Union',
  '\\cap': 'Intersection',
  '\\oplus': 'CirclePlus',
  '\\otimes': 'CircleTimes',
  '\\star': 'Star',
};

function parseBareOperatorElement(
  parser: Parser,
  terminator: Readonly<Terminator> | undefined,
  sep: string
): MathJsonSymbol | null {
  const name = BARE_OPERATOR_ELEMENTS[parser.peek];
  if (name === undefined) return null;
  const start = parser.index;
  parser.nextToken();
  parser.skipSpace();
  if (parser.peek === sep || parser.atTerminator(terminator)) return name;
  // Not a bare operator (e.g. `(A, +B)`): backtrack and parse normally
  parser.index = start;
  return null;
}

/**
 * The positions of the empty segments of a `Sequence` array that the `;`
 * parselet built, as operand indices (the first operand is `1`). An empty
 * segment (`[1;;2]`) and an authored `\mathrm{Nothing}`
 * (`[1;\mathrm{Nothing}]`) both give the symbol `Nothing`, and a matrix row
 * of the bracket handler must tell them apart: an empty row is `List()`, an
 * authored one is `List(Nothing)`. The record is keyed by the array object
 * itself, so it lives as long as the parse result and needs no reset.
 */
const EMPTY_SEGMENTS = new WeakMap<object, ReadonlySet<number>>();

/** Is operand `index` (the first operand is `1`) of this `Sequence` an empty
 * segment of a `;` list, not an authored expression? `false` for a
 * `Sequence` that the `;` parselet did not build. */
function isEmptySegment(
  seq: MathJsonExpression | null,
  index: number
): boolean {
  return (
    typeof seq === 'object' &&
    seq !== null &&
    (EMPTY_SEGMENTS.get(seq)?.has(index) ?? false)
  );
}

/**
 * Parse a sequence of expressions separated with `sep`
 *
 * `out.trailingEmpty` reports whether the LAST element came from an EMPTY
 * token segment (nothing between the final `sep` and the terminator) rather
 * than from a parsed expression. Both push the symbol `Nothing`, so the
 * caller cannot tell them apart from the result alone — and the `;` parselet
 * must, since an empty trailing segment is a block marker to drop while an
 * authored `\mathrm{Nothing}` is a statement to keep.
 *
 * `out.emptyIndices`, when given, receives the index in the result of each
 * element that came from an empty token segment, at any position.
 *
 * With `out.emptyIsError`, an empty segment that is not the last one (the
 * empty slot of `(3,,4)`, or the leading one of `(,4)`) is the parse error
 * `missing`, not the symbol `Nothing`. The last empty segment (a trailing
 * `sep`) is still the symbol `Nothing`, and `out.trailingEmpty` reports it.
 */
function parseSequence(
  parser: Parser,
  terminator: Readonly<Terminator> | undefined,
  lhs: MathJsonExpression | null,
  prec: number,
  sep: string,
  out?: {
    trailingEmpty: boolean;
    emptyIndices?: Set<number>;
    emptyIsError?: boolean;
  }
): MathJsonExpression[] | null {
  if (terminator && terminator.minPrec >= prec) return null;

  // A bare `Sequence` element splices into the enclosing sequence (per the
  // MathJSON `Sequence` contract), so `a_1, a_2, a_3 \ldots` — where the
  // trailing-ellipsis recovery yields `Sequence(a_3, ContinuationPlaceholder)`
  // — collects the same flat elements as `a_1, a_2, a_3, \ldots`.
  const push = (x: MathJsonExpression) => {
    if (operator(x) === 'Sequence') result.push(...operands(x));
    else result.push(x);
  };

  const result: MathJsonExpression[] = [];
  const pushEmpty = (trailing = false) => {
    out?.emptyIndices?.add(result.length);
    result.push(
      out?.emptyIsError && !trailing
        ? parser.error('missing', parser.index)
        : 'Nothing'
    );
  };
  if (lhs) push(lhs);
  else pushEmpty();
  let done = false;
  while (!done) {
    done = true;

    parser.skipSpace();
    while (parser.match(sep)) {
      pushEmpty();
      parser.skipSpace();
    }
    parser.skipVisualSpace();

    if (parser.atTerminator(terminator)) {
      // An empty segment at the very end of the sequence. `done` is still
      // `true`, so this is necessarily the last element.
      pushEmpty(true);
      if (out) out.trailingEmpty = true;
    } else {
      const bareOp = parseBareOperatorElement(parser, terminator, sep);
      if (bareOp !== null) {
        result.push(bareOp);
        done = false;
      } else {
        const elementStart = parser.index;
        const rhs = parser.parseExpression({ ...terminator, minPrec: prec });
        if (rhs !== null) push(rhs);
        else pushEmpty();
        // An element that is only a presentational command (`\phantom{x}`,
        // `\displaystyle`) reads tokens and gives no expression. It is an
        // empty element, as in `a,,b`, and the sequence goes on: before,
        // `f(a, \phantom{x}, b)` ended the sequence after `a`.
        done = rhs === null && parser.index === elementStart;
      }
    }
    if (!done) {
      parser.skipSpace();
      done = !parser.match(sep);
      if (!done) parser.skipVisualSpace();
    }
  }

  return result;
}

/** Serialize a `Sequence`: juxtapose operands with a space, but fall back to a
 *  comma at any boundary where the left side ends with a digit and the right
 *  side starts with a digit or sign, which would otherwise fuse into a single
 *  number on re-parse (e.g. `1 2` → `12`). */
function serializeSequence(
  serializer: Serializer,
  expr: MathJsonExpression | null
): string {
  if (!expr) return '';
  const xs = operands(expr);
  if (xs.length === 0) return '';
  if (xs.length === 1) return serializer.serialize(xs[0]);

  const parts = xs.map((x) => serializer.serialize(x));
  const ys: string[] = [parts[0]];
  for (let i = 1; i < parts.length; i++) {
    const prev = parts[i - 1];
    const cur = parts[i];
    const fuses = /[0-9]$/.test(prev) && /^[-+0-9]/.test(cur);
    ys.push(fuses ? ', ' : ' ', cur);
  }
  return joinLatex(ys);
}

/**
 * True when `op` is a two-operand `Divide`/`Rational` that will render with a
 * solidus (`a/b`) under the current style options. The style callback is
 * consulted with the level the operand will actually serialize at
 * (`serializer.level + 1`), mirroring `serializeFraction`.
 */
function rendersAsSolidus(
  serializer: Serializer,
  op: MathJsonExpression
): boolean {
  const h = operator(op);
  if ((h !== 'Divide' && h !== 'Rational') || nops(op) !== 2) return false;
  if (!serializer.options.prettify) return false;
  const style = serializer.options.fractionStyle(op, serializer.level + 1);
  return style === 'inline-solidus' || style === 'nice-solidus';
}

/**
 * Library constants that every engine declares with a numeric type. A
 * juxtaposition of one of these with a parenthesized group re-parses as a
 * product in any engine, so the serializer needs no explicit multiplication
 * between them.
 */
export const ALWAYS_DECLARED_CONSTANTS = new Set([
  'Pi',
  'ExponentialE',
  'ImaginaryUnit',
  'GoldenRatio',
  'EulerGamma',
  'CatalanConstant',
]);

/**
 * Serializer for a non-canonical `InvisibleOperator`: join the operands by
 * juxtaposition. A solidus-rendered fraction absorbs the FOLLOWING factor on
 * re-parse (`1/2(sq)` → `1/(2(sq))`, a different value), so a
 * `Divide`/`Rational` operand that will render with a solidus keeps explicit
 * grouping when more material follows (Tycho item 53 — same round-trip class
 * as the `Mod` handling in `serializeMultiply`). A `\frac` needs no wrap: it
 * is visually grouped and re-parses as a single factor.
 *
 * Separately, a single UPPERCASE-letter symbol immediately followed by a
 * parenthesized group re-parses as a function CALL regardless of what the
 * symbol resolves to (the parser's predicate heuristic reads `K(…)` as an
 * application), so an explicit multiplication is forced between them (Tycho
 * item 71). No other symbol gets one here: an `InvisibleOperator` is the
 * juxtaposition as written, and `x(a+b)` parsed non-canonically must
 * serialize back to `x(a+b)`, which re-parses to the same node. The canonical
 * `Multiply` serializer is the one that must survive the call reading of
 * `x(a+b)`, and it forces the separator for every symbol
 * (`serializeMultiply`).
 *
 * An operand that is NOT a `Delimiter` is fenced by the rule the `Multiply`
 * serializer uses for its factors, because juxtaposition re-parses tighter
 * than `+`, `-` and `\bmod`:
 *  - an operand with a precedence below multiplication (`Add`, a `Negate` or
 *    a negative number after the first operand) is wrapped, so `x+1` next to
 *    `x+2` does not re-parse as a sum and `y` next to `-x` does not re-parse
 *    as `y-x`. A leading `Negate` or negative number is not wrapped: `-xy`
 *    re-parses as the negation of the product, the same value;
 *  - a two-operand `Mod` is always wrapped, so an adjacent factor is not
 *    absorbed into it (`R\bmod2\sin(a)` re-parses as `Mod(R, 2\sin(a))`).
 * The parentheses of such a fence were not written by the user, so a bare
 * symbol before them gets an explicit multiplication separator, as in the
 * `Multiply` serializer: `x\times(R\bmod2)`, not `x(R\bmod2)`, which
 * re-parses as a call of `x`. A library constant (`\pi`) keeps the
 * juxtaposition. Two digits that would touch (`3` then `2^2`, or `2^2` then
 * `3`) also get an explicit separator, or they re-parse as one number.
 */
function serializeInvisibleOperator(
  serializer: Serializer,
  expr: MathJsonExpression | null
): string {
  if (!expr) return '';
  const xs = operands(expr);
  if (xs.length === 0) return '';
  if (xs.length === 1) return serializer.serialize(xs[0]);

  // The value of `x` if it is an EXACT integer literal, `null` otherwise. A
  // float literal such as `{num: "1.0"}` has an integer value, but it is not
  // exact. The value is a machine number, so it is only used to recognize a
  // shape, never to write the literal.
  const exactInteger = (x: MathJsonExpression | null): number | null => {
    if (x === null || !isNumberExpression(x)) return null;
    const v = machineValue(x);
    if (v === null || !Number.isInteger(v)) return null;
    if (typeof x === 'number') return v;
    const s = typeof x === 'string' ? x : x.num;
    return /^[+-]?\d+n?$/.test(String(s)) ? v : null;
  };

  // True if `x` is an exact integer literal, or the negation of one.
  const isInteger = (x: MathJsonExpression): boolean => {
    if (operator(x) === 'Negate' && nops(x) === 1)
      return isInteger(operand(x, 1)!);
    return exactInteger(x) !== null;
  };

  // The parser reads an integer followed by a fraction as a mixed number:
  // `2\frac{1}{3}` is `2 + 1/3`, and `-2\frac{1}{3}` is `-2 - 1/3`. It does
  // this when the integer, the numerator and the denominator are exact
  // integer literals, the numerator is from 1 to 1000 and the denominator is
  // from 2 to 1000 (see `canonicalInvisibleOperator()`). For this shape, the
  // fraction is always written `\frac{n}{d}`. The other fraction styles do
  // not read back as a mixed number: `2\times3^{-1}` and `2\times1/3` are
  // `2/3`, not `7/3`.
  const isFractionPart = (x: MathJsonExpression): boolean => {
    const h = operator(x);
    if ((h !== 'Divide' && h !== 'Rational') || nops(x) !== 2) return false;
    const nv = exactInteger(operand(x, 1));
    const dv = exactInteger(operand(x, 2));
    if (nv === null || dv === null) return false;
    return nv >= 1 && nv <= 1000 && dv >= 2 && dv <= 1000;
  };
  if (xs.length === 2 && isInteger(xs[0]) && isFractionPart(xs[1]))
    return joinLatex([
      serializer.serialize(xs[0]),
      `\\frac{${serializer.serialize(operand(xs[1], 1))}}{${serializer.serialize(operand(xs[1], 2))}}`,
    ]);

  const parts = xs.map((op, i) => {
    const h = operator(op);
    let s: string;
    if (h === 'Mod' && nops(op) === 2)
      s = serializer.wrap(op, DIVISION_PRECEDENCE + 1);
    else if (h === 'Negate')
      // `Negate` has a tight prefix precedence, but its leading `-` re-parses
      // as a subtraction after another operand.
      s = i === 0 ? serializer.serialize(op) : serializer.wrap(op);
    else if (i === 0 && isNumberExpression(op)) s = serializer.serialize(op);
    else s = serializer.wrap(op, MULTIPLICATION_PRECEDENCE);
    if (
      (i < xs.length - 1 && rendersAsSolidus(serializer, op)) ||
      // A part after the first that starts with a minus sign re-parses as a
      // subtraction: `InvisibleOperator(2, Divide(-3, 4))` written
      // `2-\frac{3}{4}` reads back as `5/4`, not `-3/2`.
      (i > 0 && s.startsWith('-'))
    )
      return serializer.wrapString(
        s,
        serializer.groupStyle(expr, serializer.level + 1)
      );
    return s;
  });

  let result = parts[0];
  for (let i = 1; i < parts.length; i++) {
    const prevSym = symbol(xs[i - 1]);
    const opensWithParen = OPENING_PARENTHESIS.test(parts[i]);
    if (
      (prevSym !== null &&
        opensWithParen &&
        (/^[A-Z]$/.test(prevSym) ||
          (operator(xs[i]) !== 'Delimiter' &&
            !ALWAYS_DECLARED_CONSTANTS.has(prevSym)))) ||
      (/\d$/.test(result) && /^\d/.test(parts[i])) ||
      // A digit followed by a fraction of two integers reads back as a
      // mixed number. The test is on the text, not on the operands: the
      // `factor` style writes `1.5/3` as `\frac{1}{3}\times1.5`, so after `2`
      // it reads back as `(2 + 1/3)·1.5`, and it writes `3/x` as
      // `\frac{1}{x}\times3`, so before `\frac{1}{2}` it reads back as
      // `\frac{1}{x}·(3 + 1/2)`.
      (/\d$/.test(result) &&
        /^\\[dt]?frac\{\d[\d\\,]*\}\{\d[\d\\,]*\}/.test(parts[i]))
    )
      result = latexTemplate(serializer.options.multiply, result, parts[i]);
    else result = joinLatex([result, parts[i]]);
  }
  return result;
}

function serializeOps(sep = '') {
  return (serializer: Serializer, expr: MathJsonExpression | null): string => {
    if (!expr) return '';
    const xs = operands(expr);
    if (xs.length === 0) return '';
    if (xs.length === 1) return serializer.serialize(xs[0]);

    sep =
      {
        '&': '\\&',
        ':': '\\colon',
        '|': '\\mvert',
        '-': '-',
        '\u00b7': '\\cdot', // U+00B7 MIDDLE DOT
        '\u2012': '-', // U+2012 FIGURE DASH
        '\u2013': '--', // U+2013 EN DASH
        '\u2014': '---', // U+2014 EM DASH
        '\u2015': '-', // U+2015 HORIZONTAL BAR
        '\u2022': '\\bullet', // U+2022 BULLET
        '\u2026': '\\ldots',
      }[sep] ?? sep;

    const ys = xs.reduce((acc, item) => {
      acc.push(serializer.serialize(item), sep);
      return acc;
    }, [] as string[]);

    ys.pop();

    return joinLatex(ys);
  };
}

//
// Keyword constructs
//
// Several control-flow / logic keywords (`if`/`then`/`else`, `for`/`from`/
// `to`/`do`, `where`, `and`, `or`, the quantifiers, …) can be written three
// equivalent ways:
//   - `\text{if}`        — text-mode spelling (conventional, but switches the
//                          editor to text mode, which is awkward to input)
//   - `\keyword{if}`     — math-mode keyword command, with symmetric keyword
//                          spacing on both sides (unlike `\operatorname`, whose
//                          spacing is tuned for function application)
//   - `\operatorname{if}` / `\mathrm{if}` — operator-name spelling
//
// Rather than hand-writing an entry per (keyword × spelling), the KEYWORDS
// table below is the single source of truth, and `keywordEntries()` generates
// the `\text`- and `\keyword`-triggered entries (plus an `\operatorname`/symbol
// entry where `operatorname` is set) for each. Inner keywords (`then`, `else`,
// `from`, `to`, `do`, `with`) are matched on demand by `matchKeyword()`, which
// accepts all three spellings.
//

type KeywordPrefixBuild = (
  parser: Parser,
  until?: Readonly<Terminator>
) => MathJsonExpression | null;

type KeywordInfixBuild = (
  parser: Parser,
  lhs: MathJsonExpression,
  until: Readonly<Terminator>
) => MathJsonExpression | null;

type KeywordDef =
  | {
      surface: string;
      kind: 'prefix';
      precedence: number;
      operatorname?: boolean;
      build: KeywordPrefixBuild;
    }
  | {
      surface: string;
      kind: 'infix';
      precedence: number;
      associativity?: 'right' | 'none';
      operatorname?: boolean;
      /** True when `build` can return null for some right operands, so the
       * keyword text alone does not tell that the entry matches. */
      mayDecline?: boolean;
      build: KeywordInfixBuild;
    };

const KEYWORDS: KeywordDef[] = [
  // Control flow
  {
    surface: 'if',
    kind: 'prefix',
    precedence: 245,
    operatorname: true,
    build: parseIfExpression,
  },
  {
    surface: 'for',
    kind: 'prefix',
    precedence: 245,
    operatorname: true,
    build: parseForExpression,
  },
  {
    surface: 'for',
    kind: 'infix',
    precedence: 19, // Just below comma (20), so the body is captured whole
    associativity: 'none',
    mayDecline: true,
    operatorname: true,
    build: (parser, lhs, until) => {
      // First try to parse the clause as a comprehension binding list
      // (`for x = L_1, ...`). If that doesn't apply, rewind and try to parse
      // it as a trailing qualifier condition (`... for n \ge 2`), producing a
      // `ForAll`.
      const start = parser.index;
      const comprehension = parseForComprehension(parser, lhs, until);
      if (comprehension !== null) return comprehension;
      parser.index = start;
      const condition = parseTrailingCondition(parser, until);
      if (condition === null) {
        parser.index = start;
        return null;
      }
      return [
        'ForAll',
        condition,
        normalizeQualifierBody(lhs),
      ] as MathJsonExpression;
    },
  },
  {
    // `let k \coloneq v` declares a local `k` and assigns it, as in Epsil:
    // `Declare(k)` then `Assign(k, v)`. A bare `k \coloneq v` is only the
    // assignment, which changes a `k` outside the block when there is one.
    surface: 'let',
    kind: 'prefix',
    precedence: 245,
    operatorname: true,
    build: parseLetStatement,
  },
  {
    surface: 'break',
    kind: 'prefix',
    precedence: 245,
    operatorname: true,
    build: () => ['Break'] as MathJsonExpression,
  },
  {
    surface: 'continue',
    kind: 'prefix',
    precedence: 245,
    operatorname: true,
    build: () => ['Continue'] as MathJsonExpression,
  },
  {
    surface: 'return',
    kind: 'prefix',
    precedence: 245,
    operatorname: true,
    build: (parser, until) =>
      [
        'Return',
        parser.parseExpression(until) ?? 'Nothing',
      ] as MathJsonExpression,
  },

  // Quantifiers
  {
    surface: 'for all',
    kind: 'prefix',
    precedence: 200, // Same as \forall
    build: (parser, until) =>
      parseQuantifier('ForAll', { splitAtSpace: false })(parser, until!),
  },
  {
    // Trailing qualifier form: `<body> \text{for all } n \ge 1`. The prefix
    // entry above handles `for all` in leading position; here we handle it as
    // a low-precedence infix so the body is captured whole and the clause
    // parses as a `ForAll` condition, mirroring the infix `for` fallback.
    surface: 'for all',
    kind: 'infix',
    precedence: 19, // Same as the infix `for` fallback
    associativity: 'none',
    mayDecline: true,
    build: (parser, lhs, until) => {
      const start = parser.index;
      const condition = parseTrailingCondition(parser, until);
      if (condition === null) {
        parser.index = start;
        return null;
      }
      return [
        'ForAll',
        condition,
        normalizeQualifierBody(lhs),
      ] as MathJsonExpression;
    },
  },
  {
    surface: 'there exists',
    kind: 'prefix',
    precedence: 200, // Same as \exists
    build: (parser, until) =>
      parseQuantifier('Exists', { splitAtSpace: false })(parser, until!),
  },

  // Variable binding / constraints
  {
    surface: 'where',
    kind: 'infix',
    precedence: 21, // Above ; (19) and , (20), very low binding
    associativity: 'none',
    mayDecline: true,
    operatorname: true,
    build: (parser, lhs, until) => parseWhereExpression(parser, lhs, until),
  },
  {
    surface: 'such that',
    kind: 'infix',
    precedence: 21, // Low precedence to capture full condition (like 'where')
    associativity: 'right',
    build: (parser, lhs, until) =>
      [
        'Colon',
        lhs,
        parser.parseExpression({ ...until, minPrec: 21 }) ??
          parser.error('missing', parser.index),
      ] as MathJsonExpression,
  },

  // Logical connectives
  {
    // English enumeration connective in leading position: `A, B, \text{and } C`.
    // When `and` appears where an operand is expected (e.g. after a comma in a
    // list), it is a purely connective word — absorb it and return the
    // following expression, so `A, B, and C` parses as the list `A, B, C`
    // rather than treating `and` as a stray text token.
    surface: 'and',
    kind: 'prefix',
    precedence: 235, // Same as \land
    build: (parser, until) => {
      parser.skipVisualSpace();
      return parser.parseExpression(until) ?? 'Nothing';
    },
  },
  {
    surface: 'and',
    kind: 'infix',
    precedence: 235, // Same as \land
    associativity: 'right',
    // With no right operand (`x \text{and}`), the operand is a `missing`
    // error, as for `x \land`.
    build: (parser, lhs, until) =>
      [
        'And',
        lhs,
        parser.parseExpression({ ...until, minPrec: 235 }) ??
          parser.error('missing', parser.index),
      ] as MathJsonExpression,
  },
  {
    surface: 'or',
    kind: 'infix',
    precedence: 230, // Same as \lor
    associativity: 'right',
    build: (parser, lhs, until) =>
      [
        'Or',
        lhs,
        parser.parseExpression({ ...until, minPrec: 230 }) ??
          parser.error('missing', parser.index),
      ] as MathJsonExpression,
  },
  {
    surface: 'implies',
    kind: 'infix',
    precedence: 220, // Same as \implies
    associativity: 'right',
    operatorname: true,
    build: (parser, lhs, until) =>
      [
        'Implies',
        lhs,
        parser.parseExpression({ ...until, minPrec: 220 }) ??
          parser.error('missing', parser.index),
      ] as MathJsonExpression,
  },
  {
    surface: 'iff',
    kind: 'infix',
    precedence: 219, // Same as \iff
    associativity: 'right',
    operatorname: true,
    build: (parser, lhs, until) =>
      [
        'Equivalent',
        lhs,
        parser.parseExpression({ ...until, minPrec: 219 }) ??
          parser.error('missing', parser.index),
      ] as MathJsonExpression,
  },
  {
    surface: 'if and only if',
    kind: 'infix',
    precedence: 219,
    associativity: 'right',
    build: (parser, lhs, until) =>
      [
        'Equivalent',
        lhs,
        parser.parseExpression({ ...until, minPrec: 219 }) ??
          parser.error('missing', parser.index),
      ] as MathJsonExpression,
  },
];

/**
 * True when the braced content `text` of `\text{…}` is the surface of a
 * keyword (`and`, `if`, `such that`), which the parser can read as that
 * keyword instead of a string. Runs of white space count as one space, as in
 * `matchBracedKeyword()`.
 */
export function isKeywordText(text: string): boolean {
  const normalized = text.trim().replace(/\s+/g, ' ');
  return KEYWORDS.some((kw) => kw.surface === normalized);
}

/**
 * The parse handlers of the infix entries made from `KEYWORDS`, each with the
 * keyword it matches.
 *
 * `braced` is true for the `\text{…}` and `\keyword{…}` entries. Such a
 * handler, when not marked `mayDecline`, matches exactly when the braced
 * content is its keyword, so the parser can compare the content with the
 * keywords of the active entries instead of calling the handlers, which
 * parse the right operand.
 *
 * `braced` is false for the `\operatorname{…}` entries, which are found by
 * the symbol name ahead (also `\text{where}`), so the keyword always matches.
 */
export const KEYWORD_INFIX_PARSE_HANDLERS = new Map<
  unknown,
  { surface: string; mayDecline: boolean; braced: boolean }
>();

/**
 * The parse handlers of every entry made from `KEYWORDS` (prefix and infix,
 * with any trigger), each with the `build` function of its keyword, the
 * keyword, and `braced`, true for a `\text{…}` or `\keyword{…}` entry.
 *
 * When all the operator entries for the tokens ahead are such entries and
 * none of them matches, the tokens are not an operator: the parser reads
 * `x \text{where}` as `x` followed by the text "where".
 *
 * `\text{for}` is read by two entries, the `\text` entry and the
 * `\operatorname{for}` entry (found by the symbol name ahead). Both end at
 * the same token and call the same `build`, so the parser calls it once.
 */
export const KEYWORD_PARSE_HANDLERS = new Map<
  unknown,
  { build: unknown; surface: string; braced: boolean }
>();

/** Runs of white space count as one space, as in `matchBracedKeyword()`. */
export function normalizeKeywordText(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

/**
 * Generate the LaTeX dictionary entries for every keyword in `KEYWORDS`.
 *
 * For each keyword we emit a `\text{…}`- and a `\keyword{…}`-triggered entry of
 * the keyword's kind/precedence, and — when `operatorname` is set — an
 * `\operatorname{…}` / `\mathrm{…}` (symbol-trigger) entry. The `\text`/
 * `\keyword` entries match the braced surface form (the framework has already
 * consumed the trigger token) before delegating to the keyword's `build`.
 *
 * A final catch-all routes `\keyword{…}` whose content is not a known keyword
 * to a plain text run (a `String`), mirroring `\text{…}`. That is what lets
 * `\keyword{otherwise}` / `\keyword{else}` act as `cases` default markers
 * without any special-casing in the `cases` parser.
 */
function keywordEntries(): LatexDictionary {
  const entries: Partial<LatexDictionaryEntry>[] = [];

  for (const kw of KEYWORDS) {
    const surface = kw.surface;
    for (const trigger of ['\\text', '\\keyword'] as const) {
      if (kw.kind === 'prefix') {
        const build = kw.build;
        const parse: PrefixParseHandler = (parser, until) => {
          const start = parser.index;
          if (!matchBracedKeyword(parser, surface)) {
            parser.index = start;
            return null;
          }
          return build(parser, until);
        };
        KEYWORD_PARSE_HANDLERS.set(parse, { build, surface, braced: true });
        entries.push({
          latexTrigger: [trigger],
          kind: 'prefix',
          precedence: kw.precedence,
          parse,
        });
      } else {
        const build = kw.build;
        const parse: InfixParseHandler = (parser, lhs, until) => {
          const start = parser.index;
          if (!matchBracedKeyword(parser, surface)) {
            parser.index = start;
            return null;
          }
          return build(parser, lhs, until);
        };
        KEYWORD_INFIX_PARSE_HANDLERS.set(parse, {
          surface,
          mayDecline: kw.mayDecline === true,
          braced: true,
        });
        KEYWORD_PARSE_HANDLERS.set(parse, { build, surface, braced: true });
        entries.push({
          latexTrigger: [trigger],
          kind: 'infix',
          associativity: kw.associativity ?? 'right',
          precedence: kw.precedence,
          parse,
        });
      }
    }

    // \operatorname{…} / \mathrm{…} spelling (single-word keywords only).
    if (kw.operatorname) {
      if (kw.kind === 'prefix') {
        const build = kw.build;
        const parse: PrefixParseHandler = (parser, until) =>
          build(parser, until);
        KEYWORD_PARSE_HANDLERS.set(parse, { build, surface, braced: false });
        entries.push({
          symbolTrigger: surface,
          kind: 'prefix',
          precedence: kw.precedence,
          parse,
        });
      } else {
        const build = kw.build;
        const parse: InfixParseHandler = (parser, lhs, until) =>
          build(parser, lhs, until);
        KEYWORD_INFIX_PARSE_HANDLERS.set(parse, {
          surface,
          mayDecline: kw.mayDecline === true,
          braced: false,
        });
        KEYWORD_PARSE_HANDLERS.set(parse, { build, surface, braced: false });
        entries.push({
          symbolTrigger: surface,
          kind: 'infix',
          associativity: kw.associativity ?? 'right',
          precedence: kw.precedence,
          parse,
        });
      }
    }
  }

  // Catch-all: `\keyword{…}` with non-keyword content parses as a text run,
  // exactly like `\text{…}`. (Known keywords are handled by the prefix/infix
  // entries above, which are tried first.)
  entries.push({
    latexTrigger: ['\\keyword'],
    parse: (parser: Parser) => parseTextRun(parser),
  });

  return entries;
}

/**
 * Serialize a keyword (`if`, `then`, `else`, `for`, …) according to the
 * `keywordStyle` serialization option.
 *
 * `lead`/`trail` request a surrounding space. For the `'text'` style the space
 * is placed inside the braces (the conventional spelling, e.g. `\text{ then }`);
 * for `'keyword'`/`'operatorname'` the renderer applies keyword spacing, so the
 * braces hold only the word.
 */
function serializeKeyword(
  serializer: Serializer,
  word: string,
  opts?: { lead?: boolean; trail?: boolean }
): string {
  const style = serializer.options.keywordStyle ?? 'text';
  if (style === 'keyword') return `\\keyword{${word}}`;
  if (style === 'operatorname') return `\\operatorname{${word}}`;
  const lead = opts?.lead ? ' ' : '';
  const trail = opts?.trail ? ' ' : '';
  return `\\text{${lead}${word}${trail}}`;
}

// Pipeline operator (`\rhd`, `\triangleright`, `|>`): the argument on the
// left is applied to the function on the right, e.g. `x |> f` -> `f(x)`.
//
// A topic marker `\square` in the right-hand side names the position the
// left-hand side fills, so the right-hand side may be a multi-argument call,
// e.g. `x |> \operatorname{Solve}(\square, y)` -> `Solve(x, y)`. Without a
// marker, preserve the pipeline as `Pipe(lhs, rhs)`. `Pipe` evaluates by
// applying the right-hand side while retaining the held-operand semantics that
// distinguish a pipeline from an eager `Apply(rhs, lhs)`.

// The internal symbol a bare `\square` parses to (see the `Quadrilateral`
// definition in definitions-other.ts). Within a pipeline it acts as the
// topic marker / hole for the piped value. Deliberately not named `square`:
// a user symbol with that name (e.g. a function called `square`) must not be
// captured by topic substitution.
export const PIPE_TOPIC_MARKER = 'topic_marker';

// Substitute `replacement` for every topic marker in `expr`. Returns the
// (possibly) rewritten expression and whether any marker was found.
function substituteTopic(
  expr: MathJsonExpression,
  replacement: MathJsonExpression
): [MathJsonExpression, boolean] {
  if (symbol(expr) === PIPE_TOPIC_MARKER) return [replacement, true];

  const op = operator(expr);
  if (!op) return [expr, false];

  let found = false;
  const args = operands(expr).map((arg) => {
    const [sub, f] = substituteTopic(arg, replacement);
    if (f) found = true;
    return sub;
  });
  if (!found) return [expr, false];
  return [[op, ...args] as MathJsonExpression, true];
}

// Build a pipeline stage: substitute `arg` for an explicit topic marker in
// `rhs`; otherwise retain the stage as `Pipe(arg, rhs)`.
function buildPipe(
  rhs: MathJsonExpression,
  arg: MathJsonExpression
): MathJsonExpression {
  const [body, found] = substituteTopic(rhs, arg);
  if (found) return body;
  return ['Pipe', arg, rhs] as MathJsonExpression;
}

function parsePipeline(
  parser: Parser,
  lhs: MathJsonExpression,
  _until: Readonly<Terminator>
): MathJsonExpression {
  const rhs = parser.parseExpression({ minPrec: 21 }) ?? 'Nothing';
  return buildPipe(rhs, lhs);
}

// Prefix pipeline (`|> f`, `|> \operatorname{Solve}(\square, x)`): the
// left-hand side is implied, so the stage becomes an anonymous unary function
// over the topic. The caller applies it to the value it wants to pipe in.
// e.g. `|> f` -> `Function(Pipe(_, f), _)`; `|> Solve(\square, x)` ->
// `Function(Solve(_, x), _)`.
function parsePipelinePrefix(
  parser: Parser,
  _until?: Readonly<Terminator>
): MathJsonExpression {
  const rhs = parser.parseExpression({ minPrec: 21 }) ?? 'Nothing';
  const param = '_';
  return ['Function', buildPipe(rhs, param), param] as MathJsonExpression;
}

/**
 * The explicit function-call spelling of a `Block` — the all-relation
 * statement list's spelling (see the `Block` serializer).
 */
const BLOCK_CALL_PREFIX = '\\operatorname{Block}(';

/** The precedence of the `Colon` operator: below comparisons (245) and
 * arrows (270), see the `Colon` entry. */
const COLON_PRECEDENCE = 240;

// The delimiters `parseParameterTypeAnnotation` tracks while it scans ahead
// for the end of an annotation and for the `\mapsto` that makes it one: every
// spelling the parser accepts for `(`, `[`, `{` and `<` (`DELIMITER_SHORTHAND`),
// the group braces the tokenizer emits, and the angle brackets of the type
// grammar itself (`tuple<integer, integer>`), whose inner comma must not end
// the annotation.
const ANNOTATION_OPENERS = new Set<string>([
  ...DELIMITER_SHORTHAND['('],
  ...DELIMITER_SHORTHAND['['],
  ...DELIMITER_SHORTHAND['{'],
  ...DELIMITER_SHORTHAND['<'],
  '<{>',
]);
const ANNOTATION_CLOSERS = new Set<string>([
  ...DELIMITER_SHORTHAND[')'],
  ...DELIMITER_SHORTHAND[']'],
  ...DELIMITER_SHORTHAND['}'],
  ...DELIMITER_SHORTHAND['>'],
  '<}>',
]);

// Matches every sizing prefix on a delimiter (`\left`, `\bigl`, `\mright`, …)
// as a whole command, for stripping it from the type text
// (`\bigl(real\bigr) -> real` is the type `(real) -> real`).
const DELIMITER_PREFIX_PATTERN = new RegExp(
  `(?:${[...Object.keys(OPEN_DELIMITER_PREFIX), ...CLOSE_DELIMITER_PREFIX]
    .map((c) => c.replace(/\\/g, '\\\\'))
    .join('|')})(?![a-zA-Z])`,
  'g'
);

/**
 * Is `text` a type the LaTeX parser can hand to the engine as a parameter
 * annotation? Either the type parser accepts it, or it is a plain name: a
 * type declared in the engine (`Point`) is unknown to the type parser here —
 * the LaTeX parser has no type resolver — and is resolved when the function
 * literal is boxed, so a name passes on its shape alone.
 */
function isParameterTypeText(text: string): boolean {
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(text)) return true;
  try {
    return parseType(text) !== undefined;
  } catch {
    return false;
  }
}

/**
 * Advance the parser over a type annotation and return the index where it
 * ends: the first token at the annotation's own nesting depth for which
 * `stops` is true, or -1 when the input ends first. The angle brackets of the
 * type grammar and the delimiters nest, the `>` of an arrow `->` is not a
 * closing bracket, and a quoted value type (`"a,b"`) is skipped whole. A
 * sizing prefix before the closing delimiter (`\left(x\colon real\right)`)
 * belongs to the delimiter: the annotation ends before it, so the parser
 * resumes on the prefix and the group closes as usual.
 */
function scanTypeAnnotation(
  parser: Parser,
  stops: (tok: string) => boolean
): number {
  const start = parser.index;
  let depth = 0;
  let quoted = false;
  let lastTok = '';
  let lastIndex = start;
  while (!parser.atEnd) {
    const tok = parser.peek;
    const isArrowHead = tok === '>' && lastTok === '-';
    if (tok === '"') quoted = !quoted;
    else if (!quoted && !isArrowHead) {
      if (depth === 0 && stops(tok))
        return CLOSE_DELIMITER_PREFIX.has(lastTok) ? lastIndex : parser.index;
      if (ANNOTATION_OPENERS.has(tok)) depth += 1;
      else if (ANNOTATION_CLOSERS.has(tok)) depth -= 1;
    }
    lastTok = tok;
    lastIndex = parser.index;
    parser.nextToken();
  }
  return -1;
}

/**
 * The type text between `start` and `end`, or `null` when it is not a type
 * (see `isParameterTypeText()`). A sizing prefix on a delimiter INSIDE the
 * type (`\bigl(real\bigr) -> real`) is not part of the type and is dropped,
 * and a `\mathrm{…}`, `\text{…}` or `\operatorname{…}` wrapper is unwrapped.
 */
function typeAnnotationText(
  parser: Parser,
  start: number,
  end: number
): string | null {
  let text = parser.latex(start, end).replace(DELIMITER_PREFIX_PATTERN, '');
  text = text.trim();
  const wrapped = /^\\(?:mathrm|text|operatorname)\{(.*)\}$/s.exec(text);
  if (wrapped) text = wrapped[1].trim();
  return text !== '' && isParameterTypeText(text) ? text : null;
}

/**
 * Read the type annotation of an anonymous function's parameter — the
 * `x: T` of `(x: T) \mapsto …`, `(x: T, y: U) \mapsto …` or `x: T \mapsto …`
 * — into `["Typed", x, "T"]`, or return `null` when the colon after `lhs` is
 * not one.
 *
 * Called by the `Colon` parselet with the parser just past the colon. The
 * annotation is read as TEXT rebuilt from the token stream (`parser.latex`),
 * not as a parsed expression: a type such as `list<integer>` has no
 * expression reading (`integer` would be a product of six symbols, `<` a
 * comparison), and the type parser is the authority on the text. The text
 * runs to the first `,`, closing delimiter or `\mapsto` at the annotation's
 * own nesting depth, where the angle brackets of the type grammar and a
 * quoted value type (`"a,b"`) nest too. It is an annotation only when a
 * `\mapsto` follows: directly, or after the closing delimiter of the
 * parameter list the annotation sits in. Anything else — a set-builder
 * `{x : x > 0}`, a compact piecewise `{x < 0 : 1, x}`, a mapping
 * `f: A \to B` — leaves the parser where it was and answers `null`, so the
 * ordinary `Colon` reading applies. A `\mathrm{…}`, `\text{…}` or
 * `\operatorname{…}` wrapper around the type name is unwrapped, so a type
 * written as a word (`\mathrm{integer}`) reads the same as the bare word.
 */
function parseParameterTypeAnnotation(
  parser: Parser,
  lhs: MathJsonExpression
): MathJsonExpression | null {
  const name = symbol(lhs);
  if (!name) return null;
  const start = parser.index;

  // 1. The end of the annotation text, at the annotation's own depth.
  const end = scanTypeAnnotation(
    parser,
    (tok) => tok === ',' || tok === '\\mapsto' || ANNOTATION_CLOSERS.has(tok)
  );
  if (end < 0 || end === start) {
    parser.index = start;
    return null;
  }

  // 2. The `\mapsto` that makes it an annotation: right here, or after the
  //    closing delimiter of the enclosing parameter list.
  let isAnnotation = parser.peek === '\\mapsto';
  if (!isAnnotation) {
    let nested = 0;
    let previous = '';
    while (!parser.atEnd) {
      const tok = parser.nextToken();
      const arrowHead = tok === '>' && previous === '-';
      previous = tok;
      if (arrowHead) continue;
      if (ANNOTATION_OPENERS.has(tok)) nested += 1;
      else if (ANNOTATION_CLOSERS.has(tok)) {
        if (nested === 0) break;
        nested -= 1;
      }
    }
    parser.skipSpace();
    isAnnotation = parser.peek === '\\mapsto';
  }
  if (!isAnnotation) {
    parser.index = start;
    return null;
  }

  // 3. The type itself.
  const text = typeAnnotationText(parser, start, end);
  if (text === null) {
    parser.index = start;
    return null;
  }
  parser.index = end;
  return ['Typed', name, { str: text }];
}

/**
 * The `Colon` parselet: a parameter type annotation when one is being read
 * (`parseParameterTypeAnnotation`), else the ordinary right-associative
 * `Colon(lhs, rhs)` — a missing right side is the `missing` error, as for
 * every infix operator.
 */
function parseColon(
  parser: Parser,
  lhs: MathJsonExpression,
  until: Readonly<Terminator>
): MathJsonExpression | null {
  if (lhs === null) return null;
  const typed = parseParameterTypeAnnotation(parser, lhs);
  if (typed !== null) return typed;
  const rhs = missingIfEmpty(
    parser.parseExpression({ ...until, minPrec: COLON_PRECEDENCE })
  );
  // Each side is a group: its restrictions stay in it, so the arm
  // `c_1: a\{c_2\}` of a piecewise is `Colon(c_1, If(c_2, a))`, and an
  // outer lift does not move `c_2` over the `Colon`. On the left side, the
  // condition `a\{c\}: 5` of an arm is `Colon(If(c, a), 5)`: if the comma
  // item held the restriction instead, it would be `If(c, Colon(a, 5))`,
  // which is not an arm, and `\{a\{c\}: 5, 1\}` would not read as a
  // piecewise.
  return [
    'Colon',
    parser._liftRestrictions(lhs),
    parser._liftRestrictions(rhs),
  ];
}

/**
 * Operators whose MathJSON form is a literal list. The `Tuple` serializer
 * uses them when it has no type information (see `serializeTuple()`).
 */
const LIST_LITERAL_OPERATORS = new Set(['List', 'Range', 'Linspace']);

/**
 * Serialize a `Tuple` (and its shorthands `Pair`, `Triple`, `Single`).
 *
 * The usual spelling is a parenthesized list, `(a, b)`. A one-element tuple
 * needs a trailing comma: `(x)` would re-parse as the plain expression `x`,
 * losing the tuple, while `(x,)` re-parses as `Tuple(x)`.
 *
 * A parenthesized list with a list of numbers as an operand parses as a LIST
 * OF POINTS (`PointList`), not as a `Tuple`: `([1, 2], [3, 4])`, or `(A, B)`
 * when `A` and `B` hold lists of numbers, or `(t, t)` in the body of
 * `t ↦ …` (see the `Delimiter` canonical
 * handler in `library/core.ts`). Such a tuple is spelled
 * `\operatorname{Tuple}(…)`, which parses back as a `Tuple`.
 *
 * The parser decides from the operand TYPES. The compute engine supplies the
 * `readsAsPointList` option, which reads the types (see
 * `latexSerializeOptions()`). Without it (the
 * `LatexSyntax` class used alone, with no types), a tuple with a list literal
 * operand gets the `\operatorname{Tuple}` spelling.
 *
 * The option `tupleStyle: 'parentheses'` always uses the parenthesized list,
 * for a display that is not parsed back.
 */
function serializeTuple(
  serializer: Serializer,
  expr: MathJsonExpression
): string {
  const body = serializeOps(',')(serializer, expr);
  const ops = operands(expr);
  // With `tupleStyle: 'parentheses'`, the caller accepts that the LaTeX can
  // parse back as a `PointList`.
  const readsAsPointList =
    serializer.options.tupleStyle !== 'parentheses' &&
    (serializer.options.readsAsPointList?.(ops) ??
      ops.some((x) => LIST_LITERAL_OPERATORS.has(operator(x))));
  if (readsAsPointList) return joinLatex(['\\operatorname{Tuple}(', body, ')']);
  // Do not pass an empty segment to `joinLatex`: it reads the empty string as
  // text that starts with a letter, and puts a space after a body that ends in
  // a command (`(A,\sin )`).
  if (nops(expr) === 1) return joinLatex(['(', body, ',)']);
  return joinLatex(['(', body, ')']);
}

/** `\constant{c_{k}}` (letter `c`) or `\constant{n_{k}}` (letter `n`) for a
 * valid call; any other call is written as a function. */
function serializeArbitrary(
  letter: 'c' | 'n'
): (serializer: Serializer, expr: MathJsonExpression) => string {
  return (serializer, expr) => {
    const k = nops(expr) === 1 ? machineValue(operand(expr, 1)) : null;
    if (k !== null && Number.isSafeInteger(k) && k >= 1)
      return `\\constant{${letter}_{${k}}}`;
    return serializer.serializeFunction(expr);
  };
}

export const DEFINITIONS_CORE: LatexDictionary = [
  //
  // Constants
  //
  {
    latexTrigger: ['\\placeholder'],
    kind: 'symbol',
    parse: (parser: Parser) => {
      // Parse, but ignore, the optional and required LaTeX args
      while (parser.match('<space>')) {}
      if (parser.match('['))
        while (!parser.match(']') && !parser.atBoundary) parser.nextToken();

      while (parser.match('<space>')) {}
      if (parser.match('<{>'))
        while (!parser.match('<}>') && !parser.atBoundary) parser.nextToken();

      return 'Nothing';
    },
  },

  // ContinuationPlaceholder serializes to `\dots` (its `latexTrigger`), which
  // is what existing round-trip snapshots expect. The additional triggers
  // below all parse to the same symbol.
  {
    name: 'ContinuationPlaceholder',
    standaloneSymbol: true,
    latexTrigger: ['\\dots'],
  },
  { latexTrigger: ['\\ldots'], parse: 'ContinuationPlaceholder' },
  { latexTrigger: ['\\cdots'], parse: 'ContinuationPlaceholder' },
  { latexTrigger: ['\\dotsb'], parse: 'ContinuationPlaceholder' },
  { latexTrigger: ['\\dotsc'], parse: 'ContinuationPlaceholder' },
  { latexTrigger: ['\\dotsm'], parse: 'ContinuationPlaceholder' },
  // … U+2026 HORIZONTAL ELLIPSIS
  { latexTrigger: ['…'], parse: 'ContinuationPlaceholder' },
  { latexTrigger: ['.', '.', '.'], parse: 'ContinuationPlaceholder' },
  // Vertical/diagonal ellipses (matrix rows, column continuations) mean the
  // same "omitted elements"; they don't round-trip (serialize as `\dots`).
  { latexTrigger: ['\\vdots'], parse: 'ContinuationPlaceholder' },
  { latexTrigger: ['\\ddots'], parse: 'ContinuationPlaceholder' },

  //
  // Functions
  //

  // Type ascription. A `Typed` PARAMETER of a `Function` has a notation —
  // `(x\colon integer)\mapsto 2x`, read by `parseParameterTypeAnnotation`
  // and written by the `Function` serializer below. Any other `Typed` node
  // (the return-type marker inside a `Function` body, a stray ascription)
  // has none: it serializes as the expression alone, dropping the
  // annotation.
  {
    name: 'Typed',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      serializer.serialize(operand(expr, 1)),
  },

  // Anonymous function, i.e. `(x) \mapsto x^2`
  {
    name: 'Function',
    latexTrigger: ['\\mapsto'],
    kind: 'infix',
    precedence: ARROW_PRECEDENCE, // MathML rightwards arrow
    parse: (parser: Parser, lhs: MathJsonExpression, until) => {
      // Diagnostics: the parameter(s) are the (already-parsed) left operand.
      // `operandDiagnosticCheckpoint` points just before it, so pruning covers
      // both the parameter references and the body below.
      const diagCp = parser.operandDiagnosticCheckpoint;
      // A parameter is a symbol, or a `Typed(symbol, type)` annotation built
      // by the `Colon` parselet (`(x\colon integer)\mapsto …`). The names
      // feed the undeclared-symbol pruning; the parameters themselves,
      // annotation included, become the `Function`'s operands.
      const params: MathJsonExpression[] = [];
      const names: string[] = [];
      // A parameter spelled as a subscript on an indexed collection
      // (`n_{0}` when `n` is a list, read as `At(n, 0)`) is the new name
      // `n_0`. Its occurrences in the body read as that name, because the
      // body is read with the parameters declared.
      const binderName = (e: MathJsonExpression | null) =>
        parser.binderSymbol(e) ?? symbol(e);
      const addParam = (x: MathJsonExpression): boolean => {
        const typed = operator(x) === 'Typed';
        const name = binderName(typed ? operand(x, 1) : x);
        if (!name) return false;
        names.push(name);
        params.push(
          !typed
            ? name
            : symbol(operand(x, 1)) !== null
              ? x
              : (['Typed', name, ...operands(x).slice(1)] as MathJsonExpression)
        );
        return true;
      };
      // An empty parameter list, `() \mapsto …`, declares NO parameter: the
      // literal is `["Function", body]`, and canonicalization reads the
      // parameters off the wildcards of the body (`_`, `_1`, `_2`, …), so
      // `() \mapsto \_ + 1` is the one-parameter function `_1 \mapsto _1 + 1`
      // and `() \mapsto 2` takes no argument. Pushing the empty group's
      // `Nothing` as a parameter instead made `() \mapsto 2` a ONE-parameter
      // function whose parameter was named `Nothing`, and left the `_` of
      // `() \mapsto \_ + 1` unbound. The `Function` serializer below writes
      // the wildcard-parameter form as `()\mapsto…` only when the body has
      // no wildcard or uses a bare `_`; with numbered wildcards it writes
      // them as the parameter list.
      let explicitParams = true;
      if (operator(lhs) === 'Delimiter') {
        const inner = operand(lhs, 1);
        if (inner === undefined || inner === null || inner === 'Nothing')
          explicitParams = false;
        else lhs = inner;
      }
      if (explicitParams) {
        if (operator(lhs) === 'Sequence') {
          for (const x of operands(lhs)) if (!addParam(x)) return null;
        } else if (!addParam(lhs)) return null;
      }

      // The body extends as far as possible — through comparisons and logical
      // connectives (`n \mapsto n > 102`, `n \mapsto n > 2 \wedge n < 5`) —
      // stopping only at the comma/sequence level (20), so a lambda in an
      // argument list does not swallow the following `, arg`. Parsing the body
      // at ARROW_PRECEDENCE (270) instead would close the lambda before a
      // comparison (245), mis-parsing `n \mapsto n > 102` as
      // `(n \mapsto n) > 102`.
      let rhs: MathJsonExpression;
      parser.pushSymbolTable();
      try {
        for (const param of params) {
          const name =
            operator(param) === 'Typed'
              ? symbol(operand(param, 1))
              : symbol(param);
          if (!name) continue;
          const annotation =
            operator(param) === 'Typed' ? operand(param, 2) : null;
          // An unannotated callable parameter keeps the existing call spelling;
          // boxing still binds it locally, never to the outer function body.
          let type: BoxedType | 'unknown' | 'value' | 'function' =
            annotation === null &&
            parser.resolveSymbol(name)?.type.matches('function')
              ? 'function'
              : 'value';
          if (annotation !== null) {
            try {
              type = new BoxedType(
                stringValue(annotation) ?? symbol(annotation) ?? 'unknown'
              );
            } catch {
              // Nominal annotations are resolved by the engine at boxing.
              // They still bind the parameter and shadow external facts.
            }
          }
          parser.addSymbol(name, type);
        }
        rhs =
          parser.parseExpression({ ...(until ?? {}), minPrec: 21 }) ??
          'Nothing';
      } finally {
        parser.popSymbolTable();
      }
      // A delimited body is DATA — a Tuple — whatever its separator, matching
      // the `f(t) := …` form and the generic `Delimiter` canonicalization. A
      // genuine statement block has already been built as a `Block` by the `;`
      // infix parser (which fires only when the sequence contains an `Assign`),
      // so it arrives here as `Delimiter(Block(…))` and never as a `Sequence`.
      // Treating every delimited Sequence as a Block instead silently dropped
      // all but the LAST component of a point-valued body — a `Block` evaluates
      // to its final statement — so `t \mapsto (\cos t, \sin t)` lost its
      // x-component on every compilation target.
      // A delimited sequence is kept as the `Delimiter`, as in the
      // `f(t) := …` form: its canonical handler makes it a `Tuple`, or a
      // `PointList` when a coordinate reads a parameter that may receive a
      // list (`t \mapsto (t, t^2)`, see the `Delimiter` canonical handler in
      // `library/core.ts`).
      let delimited = false;
      if (
        operator(rhs) === 'Delimiter' &&
        operator(operand(rhs, 1)) === 'Sequence'
      ) {
        parser._pruneUndeclared(names, diagCp);
        return ['Function', rhs, ...params] as MathJsonExpression;
      }
      if (operator(rhs) === 'Delimiter') {
        delimited = true;
        rhs = operand(rhs, 1) ?? 'Nothing';
      }
      if (operator(rhs) === 'Sequence')
        rhs = [delimited ? 'Tuple' : 'Block', ...operands(rhs)];

      parser._pruneUndeclared(names, diagCp);

      return ['Function', rhs, ...params] as MathJsonExpression;
    },
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const args = operands(expr);
      // A typed parameter (`["Typed", x, "integer"]`, or the symbol form
      // `["Typed", x, integer]`) is written as `x\colon integer`, the
      // notation `parseParameterTypeAnnotation` reads back — only for a type
      // text that reader accepts (`isParameterTypeText`); any other `Typed`
      // has no notation and is written as the bare parameter. A typed
      // parameter list is always parenthesized, so the annotation cannot run
      // into the body.
      const typeText = (x: MathJsonExpression): string | null => {
        if (operator(x) !== 'Typed') return null;
        const t = operand(x, 2);
        const text = stringValue(t) ?? symbol(t);
        return text !== null && isParameterTypeText(text) ? text : null;
      };
      const isTyped = (x: MathJsonExpression): boolean => typeText(x) !== null;
      const serializeParam = (x: MathJsonExpression): string => {
        if (operator(x) !== 'Typed') return serializer.serialize(x);
        const name = serializer.serialize(operand(x, 1) ?? 'Nothing');
        const type = typeText(x);
        return type === null ? name : joinLatex([name, '\\colon', type]);
      };
      // A tuple pattern parameter is a `Tuple`. The pretty MathJSON names a
      // tuple of one, two or three elements `Single`, `Pair` or `Triple`
      // (`serializeJsonFunction()`, `boxed-expression/serialize.ts`), and
      // the serializer can receive that form.
      const isTuplePattern = (x: MathJsonExpression): boolean =>
        ['Tuple', 'Single', 'Pair', 'Triple'].includes(operator(x));
      // A parameter operand written with its MathJSON operator name, which
      // the parser reads back as the same operand: `\mathrm{Tuple}(x, y)`,
      // `\mathrm{Spread}(r)`, `\mathrm{Optional}(k, 2)` and
      // `\mathrm{Typed}(k, \text{integer})`. A tuple pattern needs the
      // name: `(x, y)` reads back as a `Delimiter`, which is not a
      // parameter, and `\mathrm{Pair}(x, y)` reads back as a `Pair`, which
      // is not a pattern.
      const serializeMathJsonParam = (x: MathJsonExpression): string => {
        const h = operator(x);
        const ops = operands(x);
        let name: string;
        let list: string[];
        if (isTuplePattern(x) || h === 'Spread') {
          // Each element of a pattern is a parameter form again (a nested
          // pattern).
          name = h === 'Spread' ? 'Spread' : 'Tuple';
          list = ops.map(serializeMathJsonParam);
        } else if (h === 'Optional' || h === 'Typed') {
          // The first operand names the parameter (the `Typed` of a default
          // value with a type); the second one is a value or a type, written
          // as such.
          name = h;
          list = [
            serializeMathJsonParam(ops[0] ?? 'Nothing'),
            ...ops.slice(1).map((y) => serializer.serialize(y)),
          ];
        } else return serializer.serialize(x);
        return (
          `\\mathrm{${name}}` + serializer.wrapString(list.join(', '), 'normal')
        );
      };
      if (args.length < 1) return '()\\mapsto()';
      // The canonical body of a function literal is a `Block`. A block of
      // one statement is written as that statement, which reads back as the
      // same literal. Written as a block, it is fenced (`x\mapsto\left(f;
      // \right)`), as `prettify` already avoided.
      const body = functionLiteralBody(operand(expr, 1));
      // A literal with no parameter operand, `["Function", body]`, takes its
      // parameters from the wildcards of its body. The pretty MathJSON
      // serializer (`serializePrettyJsonFunction`,
      // `boxed-expression/serialize.ts`) only drops a parameter list that
      // this reading reconstructs.
      //
      // When the body uses the numbered wildcards `_1` to `_9`, they are
      // written as the parameter list (`\operatorname{\_1}\mapsto
      // \frac{\operatorname{\_1}}{n}`, `freeWildcardParameters()`). Otherwise
      // the literal is written `()\mapsto body`: a body with no wildcard,
      // `()\mapsto 2`, is a function of no argument, and the parser reads
      // `()` with a body that uses a bare `_` as the function of that
      // wildcard. Both forms read back as the same literal; `()\mapsto` with
      // a body that uses `\_1` does too, but it looks like a function of no
      // argument.
      if (args.length === 1) {
        const params = freeWildcardParameters(operand(expr, 1)!);
        if (params === null || params.length === 0)
          return joinLatex(['()', '\\mapsto', serializer.serialize(body)]);
        const list = params.map((p) => serializer.serialize(p)).join(', ');
        return joinLatex([
          params.length === 1 ? list : serializer.wrapString(list, 'normal'),
          '\\mapsto',
          serializer.serialize(body),
        ]);
      }

      // A literal with a tuple pattern, a rest parameter or a parameter with
      // a default value has no `\mapsto` notation that the parser reads
      // back: `(x, y)\mapsto xy` is a function of two parameters, not of one
      // pair, and `\mathrm{Spread}(r)\mapsto…` and `(x, k = 2)\mapsto…` do
      // not parse as functions. Such a literal is written with its MathJSON
      // operands, `\mathrm{Function}(xy, \mathrm{Tuple}(x, y))`, which reads
      // back as the same literal. Every parameter is then written in this
      // form, so a `Typed` keeps its type also when that type has no
      // `\colon` notation. A body of several statements is written
      // `\mathrm{Block}(s_1, s_2)`: the fenced form `\left(s_1; s_2\right)`
      // reads back as a `Delimiter`, and the `Function` canonical form
      // puts that body in a second `Block`. An `Assign` statement is
      // written `\mathrm{Assign}(k, v)`, as the `Block` serializer writes
      // it: the shorthand of the `Assign` serializer, `g(t)\coloneq t` for
      // a function value, drops the type of a typed parameter `t`.
      //
      // A literal with no parameter whose body has a free wildcard has the
      // parameter operand `"() -> unknown"` (`withNoParameterMarker()`,
      // `boxed-expression/function-literal.ts`). It is written in the same
      // form, `\mathrm{Function}(\operatorname{\_}+1, \text{() -> unknown})`:
      // the parser reads `()\mapsto\operatorname{\_}+1` as the function of
      // the wildcard.
      const params = args.slice(1);
      const isNoParameterMarker =
        params.length === 1 &&
        stringValue(params[0])?.replace(/\s+/g, '') === '()->unknown';
      if (
        isNoParameterMarker ||
        params.some(
          (p) =>
            isTuplePattern(p) || ['Spread', 'Optional'].includes(operator(p))
        )
      ) {
        const bodyLatex =
          operator(body) === 'Block'
            ? '\\mathrm{Block}' +
              serializer.wrapString(
                operands(body)
                  .map((x) =>
                    operator(x) === 'Assign'
                      ? serializer.serializeFunction(x)
                      : serializer.serialize(x)
                  )
                  .join(', '),
                'normal'
              )
            : serializer.serialize(body);
        return (
          '\\mathrm{Function}' +
          serializer.wrapString(
            [bodyLatex, ...params.map(serializeMathJsonParam)].join(', '),
            'normal'
          )
        );
      }

      // A single parameter is written without parentheses, unless it is
      // annotated.
      if (args.length === 2 && !isTyped(operand(expr, 2)!)) {
        return joinLatex([
          serializer.serialize(operand(expr, 2)!),
          '\\mapsto',
          serializer.serialize(body),
        ]);
      }

      return joinLatex([
        serializer.wrapString(
          operands(expr)?.slice(1).map(serializeParam).join(', '),
          'normal'
        ),
        '\\mapsto',
        serializer.serialize(body),
      ]);
    },
  },

  // `ApplyWhole` (engine-internal: `Apply` with its arguments bound whole,
  // `library/core.ts`) reads as the application it performs.
  {
    name: 'ApplyWhole',
    kind: 'function',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      // The same expression in another form: at the same depth, so that the
      // `Apply` it becomes knows whether it is nested.
      serializer.serializeAtDepth(
        ['Apply', ...operands(expr)] as MathJsonExpression,
        serializer.depth
      ),
  },

  // `CallOrMultiply(f, x, …postfixes)` (engine-internal, `library/core.ts`) is
  // the juxtaposition `f(x)` that it was read from, with its postfixes:
  // `f(x)^{2}`.
  {
    name: 'CallOrMultiply',
    kind: 'function',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const [head, arg, ...postfixes] = operands(expr);
      if (head === undefined || arg === undefined)
        return serializer.serializeFunction(expr);
      // The call `f(1)` of a function that is not in the library was read from
      // `f_1`. As `f(1)(x)` it would read back as a product.
      const base = operator(head);
      const index = operands(head);
      const isSubscripted =
        base !== '' &&
        index.length > 0 &&
        !(
          serializer.options.readsAsLibraryCall?.(head) ??
          serializer.dictionary.ids.has(base)
        );
      return postfixes.reduce<string>(
        (latex, postfix) => {
          const script =
            GROUP_POSTFIX_LATEX.get(symbol(postfix) ?? '') ??
            supsub('^', '', serializer.serialize(postfix));
          // Only a second superscript needs braces. Around the first one, they
          // would apply it to the product.
          return script.startsWith('^') && endsWithSuperscript(latex)
            ? `{${latex}}${script}`
            : latex + script;
        },
        joinLatex([
          isSubscripted
            ? serializer.serialize([
                'Subscript',
                base,
                index.length === 1 ? index[0] : ['Sequence', ...index],
              ])
            : serializer.wrap(head, POSTFIX_PRECEDENCE),
          serializer.serialize(['Delimiter', arg]),
        ])
      );
    },
  },

  // `Module(Pi)`, the library definition of a name that a local definition
  // shadows, is written as the name (`\pi`): LaTeX has no spelling of the
  // qualifier, so a parse in the scope of the local definition reads the
  // local.
  {
    name: 'Module',
    kind: 'function',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const name = nops(expr) === 1 ? operand(expr, 1) : null;
      if (name === null || symbol(name) === null)
        return serializer.serializeFunction(expr);
      return serializer.serializeAtDepth(name, serializer.depth);
    },
  },

  {
    name: 'Apply',
    kind: 'function',
    symbolTrigger: 'apply',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const lhs = operand(expr, 1); // The function body

      const formula = writtenFormula(expr);
      if (formula !== null)
        return serializer.serializeAtDepth(formula, serializer.depth);

      const h = operator(lhs);
      // A call of a library function whose name a local definition shadows,
      // `Apply(Module(Floor), x)`, is written as the call `Floor(x)`: LaTeX
      // has no spelling of the qualifier, so a parse in the scope of the local
      // definition reads the local.
      if (h === 'Module' && nops(lhs) === 1) {
        const name = symbol(operand(lhs, 1));
        if (name !== null)
          return serializer.serializeAtDepth(
            [name, ...operands(expr).slice(1)] as MathJsonExpression,
            serializer.depth
          );
      }
      if (h === 'Derivative') {
        // A multi-index partial derivative applied to plain symbols reads best
        // in Leibniz notation, e.g. ∂/∂x f(x,y). Univariate/prime derivatives
        // and compound arguments fall through to the Lagrange form below.
        const leibniz = serializeLeibnizPartial(serializer, expr);
        if (leibniz !== null) return leibniz;
        // A negative order is written `\operatorname{Derivative}(f, -1)`, and
        // a call that follows it would read as a product. The same call is
        // written when the Lagrange text does not read back with an argument
        // list either (`(x\mapsto x^2)^{(4)}(x)`, `\ln^{(4)}(x)`), unless a
        // host replaced the `Derivative` entry: its notation is its own.
        if (
          hasNegativeOrder(lhs) ||
          (isBuiltinDerivativeEntry(serializer) &&
            !lagrangeReadsBack(serializer, lhs!, true))
        )
          return `\\operatorname{Apply}(${operands(expr)
            .map((x) => serializer.serialize(x))
            .join(', ')})`;
      }
      if (h === 'InverseFunction' || h === 'Derivative') {
        // For inverse functions and derivatives display as a regular function,
        // e.g. \sin^{-1} x, f'(x) instead of x \rhd f' and x \rhd \sin^{-1}
        const style = serializer.options.applyFunctionStyle(
          expr,
          serializer.level
        );
        const args = operands(expr).slice(1) as MathJsonExpression[];
        // The argument list tells the parser that the base of a derivative
        // is a function, so the Lagrange text reads back also for a name
        // that is not declared: `f^{(4)}(x)`. A `Derivative` entry that a
        // host replaced keeps its own notation.
        return (
          (h === 'Derivative' && isBuiltinDerivativeEntry(serializer)
            ? serializeLagrangeDerivative(serializer, lhs!)
            : serializer.serializeFunction(
                lhs!,
                serializer.dictionary.ids.get(h!)
              )) +
          serializer.wrapString(
            args.map((x) => serializer.serialize(x)).join(', '),
            style
          )
        );
      }

      // A function literal applied inline is written the way it is read:
      // the parenthesized literal followed by its parenthesized argument
      // list, `(x\mapsto 2x)(3)` (see `canonicalInvisibleOperator`). Both
      // pairs of parentheses are the notation itself, so the
      // `applyFunctionStyle` option does not apply here: without them the
      // text would read as a product.
      if (h === 'Function') {
        const args = operands(expr).slice(1) as MathJsonExpression[];
        return joinLatex([
          serializer.wrapString(serializer.serialize(lhs), 'normal'),
          serializer.wrapString(
            args.map((x) => serializer.serialize(x)).join(', '),
            'normal'
          ),
        ]);
      }

      // A symbol head is displayed as a regular function
      const rhs = operand(expr, 2); // The first argument
      if (typeof lhs === 'string') {
        // e.g. "Apply(f, x)" -> "f(x)": the operands of `Apply` — head
        // followed by its arguments — are exactly the application expression
        const fn = operands(expr) as unknown as MathJsonExpression;
        return serializer.serializeAtDepth(fn, serializer.depth);
      }

      if (rhs !== null && nops(expr) === 2) {
        // If there's a single argument, we can use the pipeline operator
        // (i.e. `\rhd` `|>`). `\lhd` has precedence 20, below every other
        // operator, so an `Apply` nested in another expression is written in
        // parentheses: `Multiply(-2, Apply(Apply(Derivative(f, 2), x),
        // f(x)-y))` written `-2f''(x)\lhd f(x)-y` re-parses as
        // `Apply(Multiply(-2, f''(x)), f(x)-y)` (Tycho ledger row 387). (A
        // symbol head is written as a call above and never reaches here.)
        const latex = joinLatex([
          serializer.wrap(lhs, 20),
          '\\lhd',
          serializer.wrap(rhs, 20),
        ]);
        return serializer.depth > 0
          ? serializer.wrapString(
              latex,
              serializer.options.groupStyle(expr, serializer.level + 1)
            )
          : latex;
      }

      // Another head with no argument or with several arguments:
      // `\operatorname{Apply}(f_{(k)}, x, y)` for
      // `Apply(Subscript(f, k), x, y)`, which the parser reads back as the
      // same `Apply`.
      const style = serializer.options.applyFunctionStyle(
        expr,
        serializer.level
      );
      return joinLatex([
        '\\operatorname{Apply}',
        serializer.wrapString(
          operands(expr)
            .map((x) => serializer.serialize(x))
            .join(', '),
          style
        ),
      ]);
    },
  },
  {
    latexTrigger: '\\lhd',
    kind: 'infix',
    precedence: 20,
    parse: 'Apply',
  },
  // The topic marker serializes back to `\square`. (Parsing `\square` is
  // handled by the `Quadrilateral` geometry mark in definitions-other.ts,
  // whose bare form falls back to this symbol.)
  {
    name: PIPE_TOPIC_MARKER,
    standaloneSymbol: true,
    serialize: '\\square',
  },
  // Pipeline operator: `x \rhd f` (also `x \triangleright f`,
  // `x \vartriangleright f`, `x |> f`) applies the function on the right to
  // the argument on the left
  {
    name: 'Pipe',
    latexTrigger: '\\rhd',
    kind: 'infix',
    precedence: 20,
    parse: parsePipeline,
  },
  {
    latexTrigger: '\\triangleright',
    kind: 'infix',
    precedence: 20,
    parse: parsePipeline,
  },
  {
    latexTrigger: '\\vartriangleright',
    kind: 'infix',
    precedence: 20,
    parse: parsePipeline,
  },
  {
    latexTrigger: '|>',
    kind: 'infix',
    precedence: 20,
    parse: parsePipeline,
  },
  {
    latexTrigger: ['⊳'], // U+22B3 CONTAINS AS NORMAL SUBGROUP
    kind: 'infix',
    precedence: 20,
    parse: parsePipeline,
  },
  // Prefix forms of the pipeline operator: the left-hand side is implied and
  // the stage becomes an anonymous unary function (see `parsePipelinePrefix`).
  {
    latexTrigger: '|>',
    kind: 'prefix',
    precedence: 20,
    parse: parsePipelinePrefix,
  },
  {
    latexTrigger: '\\rhd',
    kind: 'prefix',
    precedence: 20,
    parse: parsePipelinePrefix,
  },
  {
    latexTrigger: '\\triangleright',
    kind: 'prefix',
    precedence: 20,
    parse: parsePipelinePrefix,
  },
  {
    latexTrigger: '\\vartriangleright',
    kind: 'prefix',
    precedence: 20,
    parse: parsePipelinePrefix,
  },
  {
    latexTrigger: ['⊳'], // U+22B3 CONTAINS AS NORMAL SUBGROUP
    kind: 'prefix',
    precedence: 20,
    parse: parsePipelinePrefix,
  },

  {
    name: 'EvaluateAt',
    openTrigger: '.',
    closeTrigger: '|',

    kind: 'matchfix',
    // The subscript and the superscript after the closing bar are the points,
    // in the forms that `serialize` below writes:
    // - `\left.\left(F\right)\right|_{x=3}` is `EvaluateAt(Function(F, x), 3)`;
    // - `\left.\left(F\right)\right|_{x=1, y=2}` is
    //   `EvaluateAt(Function(F, x, y), Tuple(1, 2))`, the value at one point;
    // - `\left.\left(F\right)\right|_{x=a}^{b}` is
    //   `EvaluateAt(Function(F, x), a, b)`, the difference `F(b) − F(a)`;
    // - with no `name=`, `\left.F\right|_{a}^{b}` is `EvaluateAt(F, a, b)`,
    //   and, with the function in parentheses as `serialize` writes it,
    //   `\left.\left(f\right)\right|_{a}` is `EvaluateAt(f, a)` and
    //   `\left.\left(f\right)\right|_{a, b}` is the difference
    //   `EvaluateAt(f, a, b)` (a list of more points is kept as it is);
    // - `\left.\left(F\right)\right|` with no subscript is `EvaluateAt(F)`.
    // A tuple in parentheses, `_{(1, 2)}`, is one point.
    // Any other subscript is not a point, and the form is `EvaluateAt(F)`
    // followed by the subscript: `\left.f\right|_{A}` (the restriction of
    // `f` to `A`) and a list that mixes `name=` points and other points
    // (`\left.a\right|_{x=1, 2}`).
    parse: (parser: Parser, body: MathJsonExpression): MathJsonExpression => {
      const start = parser.index;
      const notAPoint = (): MathJsonExpression => {
        parser.index = start;
        return ['EvaluateAt', body];
      };
      parser.skipSpace();
      const sub = parser.match('_')
        ? (parser.parseGroup() ?? parser.parseToken())
        : null;
      if (sub === null) return notAPoint();
      const afterSub = parser.index;
      parser.skipSpace();
      const sup = parser.match('^')
        ? (parser.parseGroup() ?? parser.parseToken())
        : null;
      if (sup === null) parser.index = afterSub;

      // The function written in parentheses, as `serialize` writes it.
      const parenthesized = operator(body) === 'Delimiter' && nops(body) === 1;
      const fn = parenthesized ? operand(body, 1)! : body;
      // The points: one expression, or a list separated by commas. A tuple
      // in parentheses, `_{(1, 2)}`, is one point.
      let points: MathJsonExpression[] = [sub];
      if (
        operator(sub) === 'Delimiter' &&
        stringValue(operand(sub, 2)) === ',' &&
        operator(operand(sub, 1)) === 'Sequence'
      )
        points = [...operands(operand(sub, 1))];

      const isNamed = (p: MathJsonExpression): boolean =>
        operator(p) === 'Equal' && symbol(operand(p, 1)) !== null;
      const named = points.filter(isNamed).length;
      if (named > 0 && named < points.length) return notAPoint();
      // The two-point form `F |_a^b` has one lower point, and a bound is
      // not a tuple: `\left.\left(F\right)\right|_{(1, 2)}^{3}` keeps the
      // parse it had, a `Subscript` and a `Power`.
      if (sup !== null && points.length !== 1) return notAPoint();
      const bound = isNamed(points[0]) ? operand(points[0], 2) : points[0];
      if (
        sup !== null &&
        operator(bound) === 'Delimiter' &&
        operator(operand(bound, 1)) === 'Sequence'
      )
        return notAPoint();

      if (named > 0) {
        const literal: MathJsonExpression = [
          'Function',
          fn,
          ...points.map((p) => operand(p, 1)!),
        ];
        const values = points.map((p) => operand(p, 2)!);
        if (sup !== null) return ['EvaluateAt', literal, values[0], sup];
        return [
          'EvaluateAt',
          literal,
          values.length === 1 ? values[0] : ['Tuple', ...values],
        ];
      }
      if (sup !== null) return ['EvaluateAt', fn, points[0], sup];
      if (!parenthesized) return notAPoint();
      return ['EvaluateAt', fn, ...points];
    },
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const fn = operand(expr, 1);
      if (!fn) return '';
      const args = operands(expr).slice(1);
      const s = (x: MathJsonExpression | null) => serializer.serialize(x);
      const enclosed = (x: MathJsonExpression | null) =>
        `\\left.\\left(${s(x)}\\right)\\right|`;

      if (operator(fn) === 'Function') {
        const parameters = operands(fn).slice(1);
        let body = operand(fn, 1);
        if (operator(body) === 'Block' && nops(body) === 1)
          body = operand(body, 1);
        // Two points are the bounds of a difference, `F(b) − F(a)` (produced
        // by the `Integrate` evaluator applying the bounds): the textbook
        // bracket F |_{x=a}^b. The name of a single parameter is written, so
        // that the form parses back to the same function.
        // With several parameters, the literal itself is written, so that
        // the parameters are kept.
        if (args.length === 2)
          return parameters.length === 1
            ? `${enclosed(body)}_{${s(parameters[0])}=${s(args[0])}}^{${s(
                args[1]
              )}}`
            : `${enclosed(fn)}_{${s(args[0])}}^{${s(args[1])}}`;
        if (args.length === 1 && parameters.length === 1)
          return `${enclosed(body)}_{${s(parameters[0])}=${s(args[0])}}`;
        // One point of several coordinates, one per parameter. The
        // serializer receives a `Tuple` of two or three elements as a
        // `Pair` or a `Triple`.
        const point = args[0];
        if (
          args.length === 1 &&
          parameters.length > 1 &&
          ['Tuple', 'Pair', 'Triple'].includes(operator(point)) &&
          nops(point) === parameters.length
        ) {
          const values = operands(point);
          return `${enclosed(body)}_{${parameters
            .map((x, i) => `${s(x)}=${s(values[i])}`)
            .join(', ')}}`;
        }
      }

      if (args.length === 0) return enclosed(fn);
      if (args.length === 2)
        return `${enclosed(fn)}_{${s(args[0])}}^{${s(args[1])}}`;
      return `${enclosed(fn)}_{${args.map((x) => s(x)).join(', ')}}`;
    },
  },

  // The mathtools package includes several synonmyms for \colonequals. The
  // preferred one as of summer 2022 is `\coloneq` (see § 3.7.3 https://ctan.math.illinois.edu/macros/latex/contrib/mathtools/mathtools.pdf)
  // An assignment is written `\coloneqq`, the form most writers use
  // (CE-2512 C6). `\coloneq` is still read.
  {
    name: 'Assign',
    latexTrigger: '\\coloneq',
    kind: 'infix',
    associativity: 'right',
    precedence: ASSIGNMENT_PRECEDENCE,
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const id = unhold(operand(expr, 1));

      if (operator(operand(expr, 2)) === 'Function') {
        const op_2 = operand(expr, 2);
        const body = functionLiteralBody(unhold(operand(op_2, 1)));
        const args = operands(op_2).slice(1);

        return joinLatex([
          serializer.serialize(id),
          serializer.wrapString(
            args.map((x) => serializer.serialize(x)).join(', '),
            serializer.options.applyFunctionStyle(expr, serializer.level)
          ),
          '\\coloneqq',
          serializer.serialize(body),
        ]);
      }
      return joinLatex([
        serializer.serialize(id),
        '\\coloneqq',
        serializer.serialize(operand(expr, 2)),
      ]);
    },
    parse: parseAssign,
  },
  // The function spelling `\mathrm{Assign}(k, v)`, which the `Block`
  // serializer writes for an assignment to a variable outside the block. It
  // is read without the engine too (a standalone `LatexSyntax`), so that the
  // `;` list it is in is read as a block.
  { symbolTrigger: 'Assign', kind: 'function', parse: 'Assign' },
  // The function spelling of a declaration the `let` form cannot hold (a
  // symbol type, a type with a character LaTeX gives a meaning to, more
  // operands), read without the engine too.
  { symbolTrigger: 'Declare', kind: 'function', parse: 'Declare' },
  {
    latexTrigger: '\\coloneqq',
    kind: 'infix',
    associativity: 'right',
    precedence: ASSIGNMENT_PRECEDENCE,
    parse: parseAssign,
  },
  // From the colonequals package:
  {
    latexTrigger: '\\colonequals',
    kind: 'infix',
    associativity: 'right',
    precedence: ASSIGNMENT_PRECEDENCE,
    parse: parseAssign,
  },
  {
    latexTrigger: [':', '='],
    kind: 'infix',
    associativity: 'right',
    precedence: ASSIGNMENT_PRECEDENCE,
    parse: parseAssign,
  },

  // General colon operator (type annotation, mapping notation, Desmos piecewise)
  // Precedence below comparisons (245) so `cond : val` (Desmos compact piecewise)
  // parses as `Colon(cond, val)`, and below arrows (270) so
  // `f: A \to B` parses as `Colon(f, To(A, B))`. A colon that annotates the
  // parameter of an anonymous function (`(x: integer) \mapsto 2x`) is read
  // by `parseParameterTypeAnnotation` first.
  {
    name: 'Colon',
    latexTrigger: ':',
    kind: 'infix',
    associativity: 'right',
    precedence: COLON_PRECEDENCE,
    parse: parseColon,
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      joinLatex([
        serializer.serialize(operand(expr, 1)),
        '\\colon',
        serializer.serialize(operand(expr, 2)),
      ]),
  },
  {
    latexTrigger: '\\colon',
    kind: 'infix',
    associativity: 'right',
    precedence: COLON_PRECEDENCE,
    parse: parseColon,
  },

  {
    name: 'BaseForm',
    serialize: (serializer, expr) => {
      const radix = machineValue(operand(expr, 2)) ?? NaN;
      if (isFinite(radix) && radix >= 2 && Number.isInteger(radix)) {
        // Render the (exact) value as the numeral read in `radix`. Extract the
        // value with `BigInt` so numbers outside the machine range stay exact —
        // `machineValue()` would truncate them.
        const value = baseFormBigintValue(operand(expr, 1));
        if (value !== null && value >= 0n) {
          const digits = bigintToBaseDigits(value, radix);
          // A numeral whose digits are all decimal (0–9) round-trips through
          // the base-subscript numeral parser (`digits_{radix}` →
          // `BaseForm(value, radix)`), so emit it as plain digits + subscript.
          if (digits !== null && /^[0-9]+$/.test(digits))
            return `${digits}_{${radix}}`;
          // A numeral with a letter digit (hex `2a`) is written as a string:
          // `\text{2a}_{16}` reads back as the number, while `\mathrm{2a}_{16}`
          // reads back as a symbol. The string serializer writes digits that
          // spell a unit or a keyword with double quotes (`"cd"_{16}`):
          // `\text{cd}` reads back as the candela and `\text{and}` as the
          // conjunction. The parser reads a string numeral only in a base of at
          // most 36; above that the functional form below is used.
          if (digits !== null && radix <= 36)
            return `${serializer.serialize({ str: digits })}_{${radix}}`;
        }
      }
      // Symbolic base: `BaseForm(digit polynomial, b)` → `digits_{b}`, the
      // inverse of the symbol-base numeral parse.
      const baseSym = symbol(operand(expr, 2));
      if (baseSym !== null) {
        const digits = baseFormSymbolicDigits(operand(expr, 1), baseSym);
        if (digits !== null) return `${digits}_{${baseSym}}`;
      }
      return (
        '\\operatorname{BaseForm}(' +
        serializer.serialize(operand(expr, 1)) +
        ', ' +
        serializer.serialize(operand(expr, 2)) +
        ')'
      );
    },
  },
  {
    name: 'Sequence',
    // A `Sequence` has no delimiters, so its operands are juxtaposed with a
    // space. A plain space does NOT keep numeric neighbors apart, however:
    // the number parser skips visual space between digits, so `1 2` would
    // re-parse as the single number `12`. To keep the round-trip
    // value-preserving, insert a comma wherever the boundary would otherwise
    // fuse into one number (a digit followed by a digit or sign). Such a
    // boundary re-parses as a `Tuple` — a different wrapper but the same
    // ordered elements, never a corrupted value.
    serialize: serializeSequence,
  },
  {
    name: 'InvisibleOperator',
    serialize: serializeInvisibleOperator,
  },
  {
    // The first argument is a function expression.
    // The second (optional) argument is a string specifying the
    // delimiters and separator.
    name: 'Delimiter',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const style = serializer.options.groupStyle(expr, serializer.level + 1);

      const arg1 = operand(expr, 1);

      // A fence-less `Delimiter` records real parentheses from the source:
      // `([x,y])` parses to `Delimiter(List(x, y))`. When the operand is a
      // collection that carries its own fences — a `List` or `Set` (brackets,
      // braces) or a `Tuple`/`Pair`/`Triple`/`Single` (parentheses) — fusing
      // the two into ONE pair of fences drops the delimiter, so the output
      // re-parses without it: `f([x,y])` came back as invalid glued LaTeX,
      // and `f((x,y))` — one TUPLE argument — came back as `f(x,y)`, a call
      // with two scalar arguments. Serialize the operand whole and keep the
      // parentheses around it: `(\lbrack x, y\rbrack)` re-parses to
      // `Delimiter(List(x, y))`, and `((x,y))` to a delimited tuple.
      // A `Sequence` operand is deliberately NOT in this set: a sequence IS
      // a bare argument/statement list, so fusing it with the parentheses
      // (`(x, y)`) is its meaning, not a loss.
      if (nops(expr) === 1) {
        const argOp = operator(arg1);
        // A `Block` or an `Apply` writes its own parentheses when it is
        // nested (see their serializers); here the group writes them, so the
        // operand is written as at the root. Otherwise each raw round trip
        // added one more pair: `((\left(z\coloneq1; z\right)))`.
        if (argOp === 'Block' || argOp === 'Apply')
          return serializer.wrapString(
            serializer.serializeAtDepth(arg1, 0),
            style,
            '()'
          );
        if (
          argOp === 'List' ||
          argOp === 'Set' ||
          argOp === 'Tuple' ||
          argOp === 'Pair' ||
          argOp === 'Triple' ||
          argOp === 'Single'
        )
          return serializer.wrapString(serializer.serialize(arg1), style, '()');
      }

      let delims = {
        Set: '{,}',
        List: '[,]',
        Tuple: '(,)',
        Single: '(,)',
        Pair: '(,)',
        Triple: '(,)',
        Sequence: '(,)',
        String: '""',
      }[operator(arg1)];

      const items = delims ? arg1 : (['Sequence', arg1] as MathJsonExpression);

      delims ??= '(,)';

      // Check if there are custom delimiters specified
      let custom = false;
      if (nops(expr) > 1) {
        const op2 = stringValue(operand(expr, 2));
        if (typeof op2 === 'string' && op2.length <= 3) {
          delims = op2;
          custom = true;
        }
      }

      let [open, sep, close] = ['', '', ''];
      if (delims.length === 3) [open, sep, close] = delims;
      else if (delims.length === 2) [open, close] = delims;
      else if (delims.length === 1) sep = delims;

      // A delimiter string with no separator (`')['`, `'()'`, `''`) gives no
      // character to write between two operands. Two operands written with
      // nothing between them touch and read back as one expression: without
      // a separator, `["Delimiter", ["Sequence", 1, 2, 3], "'()'"]` is
      // `(123)`, which reads back as the number `123`, and `x+1` followed by
      // `-2` is `(x+1-2)`. So a comma is written between two operands, as for
      // a group with no delimiter string: `(1,2,3)`.
      if (custom && sep === '') sep = ',';

      // A group in square brackets is written with parentheses. The parser
      // has no reading of square brackets as a group: it reads
      // `\lbrack x\rbrack` as `["List", "x"]` and `\lbrack a, b\rbrack` as
      // `["List", "a", "b"]`. So `["Delimiter", "x", "'[,]'"]` written with
      // its brackets changes from `x` to a list of one element on a round
      // trip through LaTeX. With parentheses, the value round-trips and the
      // bracket spelling is lost. Two kinds of operand are written another way:
      //  - a `List` operand keeps the brackets: its elements inside the
      //    brackets read back as the same list;
      //  - an operand that is a different collection with its own fences (a
      //    `Set`, `Tuple`, `Pair`, `Triple` or `Single`) is written whole
      //    inside the parentheses, as for a group without a delimiter string
      //    above. Its elements inside the parentheses would read back as a
      //    tuple.
      //  - a `Sequence` with a list-valued element is written as a `Tuple`
      //    through `serializeTuple`, which spells it `\operatorname{Tuple}(…)`:
      //    the parenthesized `([1, 2], 0)` would read back as a `PointList`,
      //    not as the tuple that the canonical form of the group is.
      // Other fences (`\{`, `|`, `\langle`) and the mixed fences of an
      // interval (`[a, b)`) are not changed.
      if (open === '[' && close === ']' && operator(arg1) !== 'List') {
        const argOp = operator(arg1);
        if (
          argOp === 'Set' ||
          argOp === 'Tuple' ||
          argOp === 'Pair' ||
          argOp === 'Triple' ||
          argOp === 'Single'
        )
          return serializer.wrapString(serializer.serialize(arg1), style, '()');
        if (argOp === 'Sequence' && nops(arg1) > 1)
          return serializeTuple(serializer, [
            'Tuple',
            ...operands(arg1),
          ] as MathJsonExpression);
        [open, close] = ['(', ')'];
      }

      // Test for ABSENCE, not for falsiness: `Delimiter(0)` has a body, and a
      // truthiness test on the literal `0` emitted an empty pair of fences.
      // `items` is only ever `arg1` or a `Sequence` wrapper, both truthy.
      const body = arg1 === null ? '' : serializeOps(sep)(serializer, items);

      // if (!open || !close) return serializer.wrapString(body, style);
      return serializer.wrapString(body, style, open + close);
    },
  },

  { name: 'Tuple', serialize: serializeTuple },
  // A dictionary has no notation of its own in LaTeX. It is written as a
  // function application, which the parse of a function reads back as the
  // same dictionary:
  // `\operatorname{Dictionary}(\operatorname{KeyValuePair}(\text{a}, 1))`. A
  // `{dict: …}` object is written in the same form (`Serializer.serialize()`).
  {
    name: 'Dictionary',
    serialize: (serializer, expr) =>
      joinLatex(['\\operatorname{Dictionary}', serializer.wrapArguments(expr)]),
  },
  // A string key or value is written as any other string is (see
  // `serializeString()` in `serializer.ts`): `\text{a}`, or `"m"` when the
  // parser would read `\text{m}` as something other than a string (the unit
  // meter).
  {
    name: 'KeyValuePair',
    serialize: (serializer, expr) =>
      joinLatex([
        '\\operatorname{KeyValuePair}',
        serializer.wrapArguments(expr),
      ]),
  },
  { name: 'Pair', serialize: serializeTuple },
  { name: 'Triple', serialize: serializeTuple },
  // `Single` is the MathJSON shorthand for a one-element `Tuple`.
  { name: 'Single', serialize: serializeTuple },

  {
    name: 'Domain',
    serialize: (serializer, expr) => {
      if (operator(expr) === 'Error') return serializer.serialize(expr);
      return `\\mathbf{${serializer.serialize(operand(expr, 1))}}`;
    },
  },
  {
    latexTrigger: ['\\mathtip'],
    parse: (parser: Parser) => {
      const op1 = parser.parseGroup();
      parser.parseGroup();
      return op1;
    },
  },
  {
    latexTrigger: ['\\texttip'],
    parse: (parser: Parser) => {
      const op1 = parser.parseGroup();
      parser.parseGroup();
      return op1;
    },
  },
  {
    latexTrigger: ['\\error'],
    parse: (parser: Parser) =>
      ['Error', parser.parseGroup()] as MathJsonExpression,
  },
  // An arbitrary constant prints inside `\constant{…}`, which shows its
  // argument: `\constant{c_{1}}` is `ArbitraryConstant(1)`, shown as `c_1`,
  // and `\constant{n_{1}}` is `ArbitraryInteger(1)`. Without the command,
  // `c_1` is a symbol.
  { name: 'ArbitraryConstant', serialize: serializeArbitrary('c') },
  { name: 'ArbitraryInteger', serialize: serializeArbitrary('n') },
  {
    latexTrigger: ['\\constant'],
    parse: (parser: Parser) => {
      const start = parser.index;
      parser.skipSpace();
      const tokens: string[] = [];
      if (parser.parseStringGroup(false, tokens) === null)
        return parser.error('expected-argument', start);
      const content = tokens
        .map((t) =>
          t === '<{>' ? '{' : t === '<}>' ? '}' : t === '<space>' ? ' ' : t
        )
        .join('');
      // `c_{k}` or `n_{k}`, `k` a positive integer with no leading zero. A
      // single digit can be written without braces, as in LaTeX.
      const m = /^\s*([cn])\s*_\s*(?:\{\s*([1-9][0-9]*)\s*\}|([1-9]))\s*$/.exec(
        content
      );
      const k = m === null ? undefined : Number(m[2] ?? m[3]);
      if (m === null || !Number.isSafeInteger(k))
        return parser.error(['unexpected-argument', { str: content }], start);
      return [
        m[1] === 'c' ? 'ArbitraryConstant' : 'ArbitraryInteger',
        k,
      ] as MathJsonExpression;
    },
  },
  {
    name: 'Error',
    serialize: (serializer, expr) => {
      const op1 = operand(expr, 1);
      if (stringValue(op1) === 'missing')
        return `\\error{${
          serializer.options.missingSymbol ?? '\\placeholder{}'
        }}`;

      const where = errorContextAsLatex(serializer, expr) || '\\blacksquare';

      const code =
        operator(op1) === 'ErrorCode'
          ? stringValue(operand(op1, 1))
          : stringValue(op1);

      // The point-arithmetic rejections carry their own codes, so the tooltip
      // is selected by code rather than by sniffing an `incompatible-type`
      // payload for the bare spelling `'tuple'`. `pointProductError`
      // (`arithmetic-mul-div.ts`) has already decided whether `Cross` applies
      // — it is declared for 3-vectors and answers `incompatible-dimensions`
      // for a pair of plane points — and states that decision as the payload's
      // first element, so it is read here rather than recovered from the prose
      // of the second (which would break on any rewording).
      if (code === 'no-product-between-points') {
        const marker = stringValue(operand(op1, 2));
        // Three states, all decided by `pointProductError`: both alternatives
        // apply, only `Dot` does, or neither does because the points have
        // different component counts (`Dot` rejects those too).
        const alternatives =
          marker === 'dimension-mismatch'
            ? `\\text{ — they have different dimensions}`
            : marker === 'cross-applies'
              ? `\\text{ — }\\mathrm{Dot}\\text{ is the inner product, }\\mathrm{Cross}\\text{ the cross product}`
              : `\\text{ — use }\\mathrm{Dot}\\text{ for the inner product}`;
        return `\\mathtip{\\error{${where}}}{\\text{points have no implicit product}${alternatives}}`;
      }

      if (code === 'no-division-by-point') {
        return `\\mathtip{\\error{${where}}}{\\text{a point cannot be a divisor}}`;
      }

      if (code === 'incompatible-type') {
        return `\\mathtip{\\error{${where}}}{\\in ${serializer.serialize(
          operand(op1, 3)
        )}\\notin ${serializer.serialize(operand(op1, 2))}}`;
      }

      // if (code === 'missing') {
      //   return `\\mathtip{\\error{${where}}}{${serializer.serialize(
      //     op(op1, 2)
      //   )}\\text{ missing}}`;
      // }

      if (typeof code === 'string') return `\\error{${where}}`;

      return `\\error{${where}}`;
    },
  },
  {
    name: 'ErrorCode',
    serialize: (serializer, expr) => {
      const code = stringValue(operand(expr, 1));

      if (code === 'missing')
        return serializer.options.missingSymbol ?? '\\placeholder{}';

      if (
        code === 'unexpected-command' ||
        code === 'unexpected-operator' ||
        code === 'unexpected-token' ||
        code === 'invalid-symbol' ||
        code === 'unknown-environment' ||
        code === 'unexpected-base' ||
        code === 'incompatible-type' ||
        // The `Error` serializer above renders these as a tooltip on the
        // offending expression, so the bare code must not also print.
        code === 'no-product-between-points' ||
        code === 'no-division-by-point'
      ) {
        return '';
      }

      return `\\texttip{\\error{\\blacksquare}}{\\mathtt{${code}}}`;
    },
  },
  {
    name: 'FromLatex',
    serialize: (_serializer, expr) => {
      return `\\texttt{${sanitizeLatex(stringValue(operand(expr, 1)))}}`;
    },
  },

  {
    name: 'Latex',
    serialize: (serializer, expr) => {
      if (expr === null) return '';
      return joinLatex(
        mapArgs<string>(expr, (x) => stringValue(x) ?? serializer.serialize(x))
      );
    },
  },
  {
    name: 'LatexString',
    serialize: (serializer, expr) => {
      if (expr === null) return '';
      return joinLatex(mapArgs<string>(expr, (x) => serializer.serialize(x)));
    },
  },
  { name: 'LatexTokens', serialize: serializeLatexTokens },

  // Component-access postfix: expr.member  (C3)
  // The '.' trigger is consumed before the parse function is called.
  // Precedence 850 > 810 (At/indexing) so .x chains tightly.
  {
    kind: 'postfix',
    precedence: 850,
    latexTrigger: ['.'],
    parse: parseComponentAccess,
  },

  {
    name: 'At',
    kind: 'postfix',
    precedence: 810,
    latexTrigger: ['['],
    parse: parseAt(']'),
    serialize: (serializer, expr) => {
      // `At(collection, index, ...)`: the first operand is the collection
      // being indexed, the rest are the indices.
      const ops = operands(expr);
      // Parenthesize a compound base whose precedence is below the postfix
      // index operator, so `At(x+1, 2)` serializes with a grouped base
      // (`(x+1)_2` / `(x+1)[2]`) instead of the ambiguous `x+1_2`, where the
      // subscript/bracket would otherwise bind only to the trailing operand.
      // A symbol or function-application base is left unwrapped.
      const base = serializer.wrap(ops[0] ?? 'Nothing', POSTFIX_PRECEDENCE);
      const indices = ops.slice(1).map((i) => serializer.serialize(i));
      if (serializer.indexStyle(expr, serializer.level) === 'bracket') {
        // Programming-style `v[1]` / `M[i,j]` (default). Uses literal
        // brackets (not `\lbrack`), which is what the postfix `[` index
        // parser accepts, so this form always round-trips back to `At`.
        return joinLatex([base, '[', indices.join(', '), ']']);
      }
      // Subscript notation `v_1` / `M_{i,j}`.
      return supsub('_', base, indices.join(','));
    },
  },
  {
    kind: 'postfix',
    precedence: 810,
    latexTrigger: ['\\lbrack'],
    parse: parseAt('\\rbrack'),
  },
  {
    kind: 'postfix',
    precedence: 810,
    latexTrigger: ['\\left', '\\lbrack'],
    parse: parseAt('\\right', '\\rbrack'),
  },
  {
    kind: 'postfix',
    precedence: 810,
    latexTrigger: ['\\left', '['],
    parse: parseAt('\\right', ']'),
  },
  // Restriction: `expr\left\{cond\right\}` → `If(cond, expr)`.
  //
  // The postfix reads the expression just before it (precedence 800), and
  // the parser then moves the condition to the root of the smallest group
  // that holds the restriction: the whole statement, one side of `\to`, the
  // body of `for` or `where`, one comma item, the content of a delimiter or
  // of a LaTeX argument, or the body of a big operator. So `y=x\{c\}` is
  // `If(c, Equal(y, x))`, `-x\{c\}` is `If(c, Negate(x))` and `(a\{c\}, b)`
  // is `Tuple(If(c, a), b)`. Stacked restrictions in one group merge:
  // `a\{c_1\}\{c_2\}` is `If(And(c_1, c_2), a)`. Desmos reads `\{c\}` as a
  // factor whose value is 1 when `c` holds and undefined otherwise, so the
  // value of an arithmetic expression is the same for every grouping; the
  // group decides where a reader of the MathJSON finds the condition.
  // The rule is in `docs/plans/2026-11-02-restriction-binding.md`.
  {
    kind: 'postfix',
    precedence: 800,
    latexTrigger: ['\\left', '\\{'],
    parse: (
      parser: Parser,
      lhs: MathJsonExpression
    ): MathJsonExpression | null =>
      parseRestriction(parser, lhs, ['\\right', '\\}']),
  },
  // Restriction: bare `expr\{cond\}` → `If(cond, expr)` (see above)
  {
    kind: 'postfix',
    precedence: 800,
    latexTrigger: ['\\{'],
    parse: (
      parser: Parser,
      lhs: MathJsonExpression
    ): MathJsonExpression | null => parseRestriction(parser, lhs, ['\\}']),
  },
  {
    kind: 'postfix',
    latexTrigger: ['_'],
    parse: (
      parser: Parser,
      lhs: MathJsonExpression,
      _until?: Readonly<Terminator>
    ) => {
      // Parse either a group or a single symbol
      const scriptStart = parser.index;
      let rhs = parser.parseGroup();
      const lenient = parser.options.strict === false;
      const isDigit = (t: string) => /^[0-9]$/.test(t);
      // In non-strict mode, a run of two or more digits that starts with
      // `0` (`π_01`, `(x)_01`) is not taken as one subscript: the number
      // value drops the zero, and a letter base keeps the text (`x_01` is
      // the symbol `x_01`). The subscript is the one token `0`, as in the
      // strict grammar, and the reading is reported below.
      const leadingZero =
        lenient &&
        parser.peek === '0' &&
        isDigit(parser.latex(parser.index + 1, parser.index + 2));
      if (rhs === null && lenient && isDigit(parser.peek) && !leadingZero) {
        // In non-strict mode, an unbraced subscript of digits is the whole
        // run of digits, as on a letter base: `π_12` is `π_{12}`, as `x_12`
        // is `x_{12}` (it was `π_1·2`). A letter directly after the digits
        // is a factor: `π_1y` is `π_1·y`, and a person can mean `π_{1y}`.
        // A run that a JavaScript number cannot hold exactly keeps its
        // digits as a number string.
        let digits = '';
        while (isDigit(parser.peek)) digits += parser.nextToken();
        const value = Number(digits);
        rhs = Number.isSafeInteger(value) ? value : { num: digits };
        if (/^\p{L}$/u.test(parser.peek))
          parser._emitAmbiguity?.(
            'ambiguous-implicit-subscript',
            scriptStart - 1,
            parser.index + 1,
            symbol(lhs) !== null
              ? { base: symbol(lhs), subscript: rhs }
              : { subscript: rhs }
          );
      }
      if (rhs === null) {
        rhs = parser.parseToken();
        // An unbraced subscript is one token: in non-strict mode, report a
        // run of letters that it splits (`(x)_ab` is `(x)_a·b`).
        if (rhs !== null) parser._emitScriptLetterRunSplit?.(scriptStart, rhs);
        // In non-strict mode, a one-letter subscript directly followed by a
        // digit: `π_a2` is `π_a·2`, and a person can mean `π_{a2}`, as for
        // `x_a2` (see `emitSubscriptEndAmbiguity()` in `parse.ts`). The
        // subscript `0` before more digits is reported too: `π_01` is
        // `π_0·1`, and a person can mean `π_{01}`. On a number base
        // (`1_000`), the digit groups report `ambiguous-number-notation`.
        if (
          lenient &&
          rhs !== null &&
          parser.index === scriptStart + 1 &&
          (/^\p{L}$/u.test(parser.latex(scriptStart, scriptStart + 1)) ||
            (leadingZero && !isNumberExpression(lhs))) &&
          isDigit(parser.peek)
        ) {
          let end = parser.index;
          const at = (i: number) => parser.latex(i, i + 1);
          while (isDigit(at(end))) end += 1;
          if (at(end) === '.' && isDigit(at(end + 1))) {
            end += 1;
            while (isDigit(at(end))) end += 1;
          }
          parser._emitAmbiguity?.(
            'ambiguous-implicit-subscript',
            scriptStart - 1,
            end,
            symbol(lhs) !== null
              ? { base: symbol(lhs), subscript: rhs }
              : { subscript: rhs }
          );
        }
      }
      // In non-strict mode, also accept parenthesized expressions
      if (
        rhs === null &&
        parser.options.strict === false &&
        parser.peek === '('
      )
        rhs = parser.parseEnclosure();
      // If the LHS is a collection (symbol declared as indexed_collection,
      // or a list literal), produce At() directly for indexing. A tuple is
      // not a collection, but `At` reads its components
      // (`docs/plans/2026-11-29-tuple-as-value.md`, item 3).
      const sym = symbol(lhs);
      const baseType = sym
        ? parser.resolveSymbol(sym, 'indexed-base')?.type
        : undefined;
      if (
        rhs !== null &&
        (isIndexedBaseType(baseType) || operator(lhs) === 'List')
      ) {
        // Unwrap Delimiter if present (e.g. from comma-separated subscripts)
        if (operator(rhs) === 'Delimiter') rhs = operand(rhs, 1) ?? 'Nothing';
        // Multi-index: unpack Sequence into separate At arguments
        if (operator(rhs) === 'Sequence') return ['At', lhs, ...operands(rhs)];
        const at: MathJsonExpression = ['At', lhs, rhs];
        // In a binder position, this subscript is the joined name (`n_0`
        // from `n_{0}`), not an element access (see `binderSymbol()`).
        if (sym)
          parser._recordSubscriptAt?.(at, sym, scriptStart - 1, parser.index);
        return at;
      }

      // Base-subscript numeral: `10111_2`, `2748_{16}` → BaseForm(value, base).
      if (rhs !== null) {
        const baseForm = parseBaseFormNumeral(lhs, rhs);
        if (baseForm !== null) return baseForm;
      }

      // An empty braced subscript (`\alpha_{}`) is dropped: return the base.
      // (Single-letter and numeric bases are handled upstream; this covers
      // multi-letter symbol bases that reach the generic parselet.)
      if (rhs !== null && symbol(rhs) === 'Nothing') return lhs;

      const subscript = ['Subscript', lhs, rhs] as MathJsonExpression;
      // A subscript on a function with a definition (`r_0` after `r(V) :=
      // ...`) is also a joined name in a binder position: a parameter
      // `(r_0) \mapsto r_0` is the name `r_0`, not the call `r(0)`.
      if (sym && parser.resolveSymbol(sym)?.definedFunction === true)
        parser._recordSubscriptAt?.(
          subscript,
          sym,
          scriptStart - 1,
          parser.index
        );
      return subscript;
    },
  } as PostfixEntry,
  {
    name: 'List',
    kind: 'matchfix',
    openTrigger: '[',
    closeTrigger: ']',
    parse: numberListHandler(parseBrackets),
    serialize: serializeList,
  },
  {
    kind: 'matchfix',
    openTrigger: '(',
    closeTrigger: ')',
    parse: parseParenDelimiter,
  },
  // Angle brackets `\langle ... \rangle` — inner-product / generated-group /
  // tuple notation. Transcribed to an inert `AngleBracket` head (no evaluation
  // semantics); the comma-separated body is flattened into its arguments. Only
  // the explicit `\langle`/`\rangle` commands trigger this — the `<`/`>`
  // comparison operators are untouched.
  {
    name: 'AngleBracket',
    kind: 'matchfix',
    openTrigger: ['\\langle'],
    closeTrigger: ['\\rangle'],
    parse: (parser: Parser, body: MathJsonExpression) => {
      if (parser._isEmptyMatchfixBody(body))
        return ['AngleBracket'] as MathJsonExpression;
      let inner = body;
      if (operator(inner) === 'Delimiter') inner = operand(inner, 1) ?? inner;
      if (operator(inner) === 'Sequence' || operator(inner) === 'List')
        return ['AngleBracket', ...operands(inner)] as MathJsonExpression;
      return ['AngleBracket', inner] as MathJsonExpression;
    },
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      joinLatex([
        '\\langle ',
        operands(expr)
          .map((x) => serializer.serialize(x))
          .join(', '),
        ' \\rangle',
      ]),
  },
  {
    latexTrigger: [','],
    kind: 'infix',
    precedence: 20,
    // Unlike the matchfix version of List,
    // when the comma operator is used, the lhs and rhs are flattened,
    // i.e. `1,2,3` -> `["Delimiter", ["List", 1, 2, 3],  ","]`,
    // and `1, (2, 3)` -> `["Delimiter",
    // ["Sequence", 1, ["Delimiter", ["List", 2, 3],  "()", ","]]],
    parse: numberListHandler(
      (
        parser: Parser,
        lhs: MathJsonExpression,
        terminator: Readonly<Terminator>
      ): MathJsonExpression | null => {
        // An empty slot (`(3,,4)`) is the parse error `missing`. A trailing
        // comma (`[1, 2,]`, `(3,)`) is dropped: `(3,)` is a singleton tuple.
        // An authored `\mathrm{Nothing}` remains an actual element.
        const spelling = { trailingEmpty: false, emptyIsError: true };
        const seq = parseSequence(parser, terminator, lhs, 20, ',', spelling);
        if (seq === null) return null;
        if (spelling.trailingEmpty && seq.length > 1) seq.pop();
        return ['Delimiter', ['Sequence', ...seq], { str: ',' }];
      }
    ),
  },
  // Entry to handle the case of a single comma
  // with a missing lhs.
  {
    latexTrigger: [','],
    kind: 'prefix',
    precedence: 20,
    parse: (parser, terminator): MathJsonExpression | null => {
      // As in the infix entry: the leading empty slot is the parse error
      // `missing`, and a trailing comma is dropped.
      const spelling = { trailingEmpty: false, emptyIsError: true };
      const seq = parseSequence(parser, terminator, null, 20, ',', spelling);
      if (seq === null) return null;
      if (spelling.trailingEmpty && seq.length > 1) seq.pop();
      return ['Delimiter', ['Sequence', ...seq], { str: ',' }];
    },
  },
  {
    name: 'Range',
    latexTrigger: ['.', '.'],
    kind: 'infix',
    // associativity: 'left',
    precedence: 800,
    // Not `parse: parseRange` directly: infix callbacks are invoked with
    // (parser, lhs, terminator), and the terminator must not land in
    // parseRange's `trailingDots` parameter.
    parse: (parser: Parser, lhs: MathJsonExpression) => {
      // A third dot means this is really the prose ellipsis `...`, which
      // binds looser (see the entries below). Without this guard, in a
      // context whose minPrec is above the ellipsis precedence (e.g. the
      // prefix-minus operand in `[-9...9]`), `..` would poach the first two
      // dots and misread the rest as a decimal (`9..(.9)`).
      if (parser.peek === '.') return null;
      return parseRange(parser, lhs);
    },
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const args = operands(expr);
      if (args.length === 0) return '';
      if (args.length === 1)
        return '1..' + serializer.serialize(operand(expr, 1));
      // Operands must be wrapped at the `..` parse precedence (800):
      // `..` binds tighter than prefix minus or addition, so an unwrapped
      // low-precedence start (`-N..N`, `a+1..b`) would reparse incorrectly
      // (e.g. as `-(N..N)`).
      // 1..2
      if (args.length === 2)
        return (
          serializer.wrap(operand(expr, 1), 800) +
          '..' +
          serializer.wrap(operand(expr, 2), 800)
        );
      // 1..3..7
      // The notation `a..b..c` gives the second element `b`, not the step:
      // the parser reads the step back as `b − a`. So the second element
      // is written only when that difference gives the step again.
      if (args.length === 3) {
        const start = operand(expr, 1)!;
        const step = operand(expr, 3)!;
        // Two decimal literals: the second element is their EXACT decimal
        // sum, and the parser subtracts exactly, so the step is the same
        // literal. A sum in machine floats is rounded: with a start of 0.6
        // and a step of 0.20000000000000007 it is 0.8, which reads back as a
        // step of 0.2.
        const second = exactDecimalSum(start, step);
        if (second !== null) {
          return (
            serializer.wrap(start, 800) +
            '..' +
            serializer.wrap({ num: second }, 800) +
            '..' +
            serializer.wrap(operand(expr, 2), 800)
          );
        }

        // An integer start and any other step: `a..(a+s)..c`. The
        // difference `(a + s) − a` cancels exactly, because integers are
        // folded when the step is read back.
        if (isIntegerLiteral(start)) {
          return (
            serializer.wrap(start, 800) +
            '..(' +
            (serializer.wrap(start, ADDITION_PRECEDENCE) +
              '+' +
              serializer.wrap(step, ADDITION_PRECEDENCE)) +
            ')..' +
            serializer.wrap(operand(expr, 2), 800)
          );
        }

        // Any other start: `(a + s) − a` is not folded back to `s` (the
        // terms of `a` stay in the sum, and a float is not folded), so the
        // range is written as a function call, which keeps each operand.
        return (
          '\\operatorname{Range}(' +
          args.map((x) => serializer.serialize(x)).join(', ') +
          ')'
        );
      }
      return '';
    },
  },
  // Additional triggers for Range: `...`, `\ldots`, and `\dots` are
  // equivalent to `..` when used as infix operators (e.g. `[1...9]`).
  // No `name` field here — names must be unique per the dictionary rules;
  // the first Range entry owns the name. When there is no LHS the symbol
  // entries near the top of the file still fire (ContinuationPlaceholder).
  //
  // Unlike programmatic `..` (800), the prose ellipses bind BELOW implicit
  // multiplication (650, rhs at 651) and the prefix-minus operand (703), so a
  // leading sign or coefficient attaches to the first sample: `[-9...9]` →
  // Range(-9, 9), `[-3N...3N]` → Range(-3N, 3N) — the Desmos comma-less
  // range idiom. Also below the inline `/` rhs (601): `\frac` is a primary, so
  // `[1+\frac{8}{d}...5]` always took the whole anchor, while the SLASH
  // spelling of the same expression bound the ellipsis to the denominator
  // alone — `[1+8/d...5]` parsed as `1 + 8/Range(d, 5)`, and `[1/2, 1/3...0]`
  // as `[1/2, 1/Range(3, 0)]` (Tycho item 134 / D-17, whose witness
  // `[1+4/d_{iskdensity}, 1+8/d_{iskdensity}...5]` is exactly this shape).
  // Division is the ONLY operator that captured it: `+`, `*`, `^` and the
  // implicit product all leave the whole preceding element as the anchor. The
  // constraint this replaces — "must stay above the `/` rhs so `1/(2...5)`
  // broadcast division is unchanged" — was about a PARENTHESIZED operand,
  // which no precedence can reach; that form is pinned below either way.
  // Still above parseRange's rhs floor (270), so the stepped chain
  // `a...b...c` nests.
  {
    latexTrigger: ['.', '.', '.'],
    kind: 'infix',
    precedence: DIVISION_PRECEDENCE,
    parse: (parser: Parser, lhs: MathJsonExpression) => {
      // In non-strict mode, `.5...5` is read as the range from 0.5 to 5 (the
      // ellipsis `...`), and a person who writes decimal numbers can mean
      // `.5..` and `.5`: the range from 0.5 to 0.5. It is reported when the
      // left operand is a number with a fractional part and a digit directly
      // follows the three dots. `1...5` is not reported: an integer before
      // the dots makes the ellipsis the common reading.
      const dots = parser.index - 3;
      const digitAfter = /^[0-9]$/.test(parser.peek);
      const result = parseRange(parser, lhs, true);
      if (
        result !== null &&
        digitAfter &&
        parser.options.strict === false &&
        isFractionalNumber(lhs)
      )
        parser._emitAmbiguity?.('ambiguous-range', dots, parser.index);
      return result;
    },
  },
  {
    latexTrigger: ['\\ldots'],
    kind: 'infix',
    precedence: DIVISION_PRECEDENCE,
    parse: (parser: Parser, lhs: MathJsonExpression) =>
      parseRange(parser, lhs, true),
  },
  {
    latexTrigger: ['\\dots'],
    kind: 'infix',
    precedence: DIVISION_PRECEDENCE,
    parse: (parser: Parser, lhs: MathJsonExpression) =>
      parseRange(parser, lhs, true),
  },
  {
    latexTrigger: [';'],
    kind: 'infix',
    precedence: 19,
    parse: (
      parser: Parser,
      lhs: MathJsonExpression,
      terminator: Readonly<Terminator>
    ) => {
      const spelling = {
        trailingEmpty: false,
        emptyIndices: new Set<number>(),
      };
      const seq = parseSequence(parser, terminator, lhs, 19, ';', spelling);
      if (seq === null) return null;

      // A TRAILING `;` (`(s≔2;)`) closes the statement list: the empty segment
      // it leaves behind is a block MARKER, not a statement. Keeping it would
      // be value-changing — a block's value is its LAST statement's value, so
      // `(s≔2;)` would answer `Nothing` instead of `2`. Only the trailing
      // empty segment is dropped; INTERIOR empties (`(a;;b)`) are left alone.
      // The marker is recognized from the SPELLING (an empty token segment),
      // never from the parsed value being the symbol `Nothing`: an AUTHORED
      // `(a;\mathrm{Nothing})` is a two-statement block whose value is
      // `Nothing`, and must survive.
      let trailingMarker = false;
      if (seq.length > 1 && spelling.trailingEmpty) {
        seq.pop();
        trailingMarker = true;
      }

      // If any element is an Assign or a `let` statement, produce a Block
      if (seq.some((e) => operator(e) === 'Assign' || isLetStatement(e)))
        return buildBlockFromSequence(seq, parser);

      // A lone statement followed by the trailing-`;` marker is the spelling
      // of a SINGLE-STATEMENT block (`(x+1;)`) — the dual of the `Block`
      // serializer, which emits a trailing `;` when it emits exactly one
      // statement. Without this, such a block would re-parse as a 1-tuple.
      // A trailing `;` after SEVERAL `;`-separated elements stays a sequence:
      // `(1;2;)` is still the tuple `(1, 2)`. Its RAW parse did change — it
      // used to be `Delimiter(Sequence(1, 2, Nothing))`, carrying a vestigial
      // trailing `Nothing` that is now dropped — but the two are canonically
      // equivalent, so the value is unchanged.
      if (trailingMarker && seq.length === 1)
        return buildBlockFromSequence(seq, parser);

      // Operand `i + 1` of the `Sequence` is element `i` of `seq`. The
      // dropped trailing marker was the last element, so the other indices
      // do not move.
      const sequence: MathJsonExpression = ['Sequence', ...seq];
      EMPTY_SEGMENTS.set(
        sequence,
        new Set([...spelling.emptyIndices].map((i) => i + 1))
      );
      return ['Delimiter', sequence, "';'"] as MathJsonExpression;
    },
  },
  // Keyword constructs (`if`/`then`/`else`, `for`, `where`, `and`, `or`,
  // quantifiers, …) parsed from `\text{…}`, `\keyword{…}`, and
  // `\operatorname{…}`. Generated from the KEYWORDS table above.
  ...keywordEntries(),
  // Block serializer — used by both `where` and semicolon blocks
  {
    name: 'Block',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const args = operands(expr);
      if (!args || args.length === 0) return '';
      const where = serializeWhereBlock(serializer, args);
      if (where !== null) return where;
      // A `Declare(k)` and the `Assign(k, v)` after it are written
      // `k \coloneq v`, which the parser reads back as both (see
      // `buildBlockFromSequence()`). With a type, they are written
      // `let k \colon T \coloneq v`, and a `Declare` alone is `let k`. A
      // bare `Assign`, which changes a `k` outside the block, is written
      // `\mathrm{Assign}(k, v)`.
      const parts: string[] = [];
      // The statements as they are written, a `let` counting as an `Assign`.
      const stmts: MathJsonExpression[] = [];
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (operator(a) === 'Assign') {
          parts.push(serializer.serializeFunction(a));
          stmts.push(a);
          continue;
        }
        if (operator(a) !== 'Declare') {
          parts.push(serializer.serialize(a));
          stmts.push(a);
          continue;
        }
        const name = symbol(operand(a, 1));
        const type = operand(a, 2);
        // A declaration with its value and no written type,
        // `Declare(k, "unknown", v)`, is written `k \coloneq v`, which the
        // parser reads back as that declaration when it is the first
        // assignment of `k` in the block (see `buildBlockFromSequence()`).
        if (whereBindingName(a) !== null) {
          const assign: MathJsonExpression = [
            'Assign',
            name!,
            whereBindingValue(a)!,
          ];
          parts.push(serializer.serialize(assign));
          stmts.push(assign);
          continue;
        }
        // A type is written with `let` only when it is a string that the
        // `let` parser reads back: a symbol type (`Declare(k, integer)`)
        // would read back as a string, and a type with a character that
        // LaTeX gives a meaning to would not read back at all. Those
        // declarations use the function spelling, which keeps them.
        const typeText = type === null ? null : stringValue(type);
        if (
          name === null ||
          nops(a) > 3 ||
          (nops(a) === 3 && typeText === null) ||
          (type !== null &&
            (typeText === null ||
              !isParameterTypeText(typeText) ||
              /[%#$&~\\{}^]/.test(typeText)))
        ) {
          parts.push(serializer.serializeFunction(a));
          stmts.push(a);
          continue;
        }
        // A typed declaration with its value, `Declare(k, T, v)`, is written
        // `let k \colon T \coloneq v`, which the `let` parser reads back as
        // that declaration (`parseLetStatement()`).
        const value = nops(a) === 3 ? operand(a, 3) : null;
        const next = args[i + 1];
        const assigns =
          value === null &&
          next !== undefined &&
          operator(next) === 'Assign' &&
          symbol(operand(next, 1)) === name;
        const keyword = serializeKeyword(serializer, 'let', { trail: true });
        let latex: string;
        if (typeText && value !== null) {
          latex = joinLatex([
            keyword,
            serializer.serialize(name),
            '\\colon',
            typeText,
            '\\coloneqq',
            serializer.serialize(value),
          ]);
        } else if (typeText) {
          latex = joinLatex([
            keyword,
            serializer.serialize(name),
            '\\colon',
            typeText,
            ...(assigns
              ? ['\\coloneqq', serializer.serialize(operand(next, 2))]
              : []),
          ]);
        } else if (assigns) latex = serializer.serialize(next);
        else latex = joinLatex([keyword, serializer.serialize(name)]);
        if (assigns) i += 1;
        parts.push(latex);
        stmts.push(['Assign', name, 'Nothing']);
      }
      // The `;`-separated spellings below bind more loosely than every
      // operator and than the `,` between arguments, so a block nested in
      // another expression is written in parentheses: `Less(Block(z ≔ Z+1,
      // d), 1)` is `\left(z≔Z+1; d\right)<1`, where the bare `z≔Z+1; d<1`
      // re-parses with the comparison inside the block (Tycho ledger row
      // 389), and `Repeat(Block(s ≔ 2, s+1), 3)` keeps its `, 3` out of the
      // block (Tycho item 172). `depth` is 0 for the expression being
      // serialized, and higher for an operand. The parentheses re-parse as a
      // `Delimiter`, which canonicalizes away. The `cases` and function-call
      // spellings close themselves and need no parentheses.
      const fenced = (latex: string): string =>
        serializer.depth > 0
          ? joinLatex(['\\left(', latex, '\\right)'])
          : latex;
      // A single EMITTED statement (`Block(Declare s, Assign s 2)` is one,
      // `let s≔2`) needs the trailing `;` marker to survive the round trip:
      // without it, `s≔2` re-parses as a bare `Assign`, and the block — with
      // its local scope — is gone.
      if (parts.length === 1) return fenced(`${parts[0]};`);
      // Several statements, none of them an `Assign`: the `;`-separated list
      // is NOT faithful — the `;` parser builds a `Block` only when one of
      // the elements is an `Assign`, so `s+1; s+2` re-parses as
      // `Tuple(s+1, s+2)` and the value changes from the last statement to a
      // tuple. Spell it as a ONE-COLUMN `cases` environment instead: nothing
      // else emits that spelling (`Which` always serializes two columns), and
      // its only previous reading was a degenerate `Which` whose rows after
      // the first were dead branches (2026-08-12 ruling; see
      // `parseCasesEnvironment`).
      if (!stmts.some((a) => operator(a) === 'Assign')) {
        // ...unless EVERY statement is an equation or inequality. That shape
        // collides with the system-of-equations reading: branch 1 of
        // `parseCasesEnvironment` (the load-bearing `Solve` convention) runs
        // FIRST and captures a single-column environment whose every row is a
        // relation, so `Block(x=1, y=2)` would read back as `List(x=1, y=2)`.
        // The Solve convention outranks, so the block diverts to the explicit
        // function-call spelling instead (2026-08-12 ruling). The predicate is
        // the exact dual of that branch's row test (and of `serializeList`'s
        // system test), so ONLY the shapes that would be mis-read divert: a
        // mixed relation/non-relation list falls through the system branch to
        // the `Block` branch and round-trips faithfully as `cases`.
        if (
          stmts.every((a) => {
            const op = operator(a);
            return isEquationOperator(op) || isInequalityOperator(op);
          })
        )
          return joinLatex([BLOCK_CALL_PREFIX, parts.join(', '), ')']);
        return joinLatex([
          '\\begin{cases}',
          parts.join('\\\\'),
          '\\end{cases}',
        ]);
      }
      // With an `Assign`, the `;`-separated list already re-parses as a
      // `Block`.
      return fenced(parts.join('; '));
    },
  },
  // Serializer for If expressions (separate from the parser entry
  // because name-based entries affect kind-based indexing)
  {
    name: 'If',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const args = operands(expr);
      if (!args || args.length < 2) return '';
      // With no else branch, `If(c, e)` is written `e \text{ where } c`,
      // the form the parser reads from a restriction `e\{c\}` and from a
      // `where` condition (see `serializeWhereClause()`). When the condition
      // is not a `where` item, or `e` reads the clause into itself, it is
      // written in the function form `\operatorname{If}(c, e)`, which parses
      // back to `If(c, e)`. The keyword form `if c then x` does not parse
      // back without its `else`.
      if (args.length === 2) {
        const items = whereConditionItems(serializer, args[0]);
        if (items === null || !isWhereBody(args[1]))
          return serializer.serializeFunction(expr);
        return serializeWhereClause(serializer, args[1], items);
      }
      return joinLatex([
        serializeKeyword(serializer, 'if', { trail: true }),
        serializer.serialize(args[0]),
        serializeKeyword(serializer, 'then', { lead: true, trail: true }),
        serializer.serialize(args[1]),
        serializeKeyword(serializer, 'else', { lead: true, trail: true }),
        serializer.serialize(args[2]),
      ]);
    },
  },
  // Serializer for Loop expressions (imperative control flow)
  {
    name: 'Loop',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const args = operands(expr);
      if (!args || args.length === 0) return '';
      const body = args[0];
      const elements = args.slice(1);

      // Single-Element with Range → emit \text{for ... from ... to ... do ...}
      if (elements.length === 1 && operator(elements[0]) === 'Element') {
        const elem = elements[0];
        const index = operand(elem, 1);
        const coll = operand(elem, 2);
        if (operator(coll) === 'Range') {
          const lo = operand(coll, 1);
          const hi = operand(coll, 2);
          return joinLatex([
            serializeKeyword(serializer, 'for', { trail: true }),
            serializer.serialize(index),
            serializeKeyword(serializer, 'from', { lead: true, trail: true }),
            serializer.serialize(lo),
            serializeKeyword(serializer, 'to', { lead: true, trail: true }),
            serializer.serialize(hi),
            serializeKeyword(serializer, 'do', { lead: true, trail: true }),
            // A `Block` body serializes as a bare `;`-separated statement
            // list, which binds LOOSER than the `do` clause: unfenced,
            // `for i from 1 to 3 do s≔2i; s+1` re-parses with only the FIRST
            // statement as the loop body and the rest hoisted out of the loop
            // (and out of the block's scope). The nested block writes itself
            // in parentheses (see the `Block` serializer), so `do` binds to
            // the whole block: `\left(…\right)` re-parses as
            // `Delimiter(Block(…))`, which canonicalizes back to the same
            // `Block` (Tycho item 172). A `cases`-spelled block closes itself
            // and takes none.
            serializer.serialize(body),
          ]);
        }
      }

      // All other Loop shapes → functional fallback \operatorname{Loop}(...).
      // (Comprehension syntax is reserved for the `Comprehension` operator.)
      // Same fence, same reason: a `Block` argument's `;` statement list binds
      // looser than the argument-separating `,`, so an unfenced block body
      // swallows the following operands into its last statement.
      return joinLatex([
        '\\operatorname{Loop}(',
        args.map((a) => serializer.serialize(a)).join(', '),
        ')',
      ]);
    },
  },
  // The parallel loop and comprehension of Epsil (`parallel for`) have no
  // LaTeX notation of their own: they are written in the function form,
  // `\operatorname{ParallelLoop}\left(body, k\in1..n\right)`, which the
  // generic function-call parse reads back. A guarded clause, `Element(x, L,
  // cond)`, is itself written in the function form: its infix spelling would
  // chain the `\in` (`x\in L\in cond`), which re-parses as a nested
  // membership. A `Block` body writes itself in parentheses (see the `Block`
  // serializer), and the parse gives `Delimiter(Block(…))`, which
  // canonicalizes back to the same `Block`.
  ...['ParallelLoop', 'ParallelComprehension'].map((name) => ({
    name,
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      joinLatex([
        `\\operatorname{${name}}\\left(`,
        operands(expr)
          .map((x) =>
            operator(x) === 'Element' &&
            nops(x) >= 3 &&
            symbol(operand(x, 3)) !== 'Nothing'
              ? joinLatex([
                  '\\operatorname{Element}\\left(',
                  operands(x)
                    .map((y) => serializer.serialize(y))
                    .join(', '),
                  '\\right)',
                ])
              : serializer.serialize(x)
          )
          .join(', '),
        '\\right)',
      ]),
  })),
  // Serializer for Comprehension expressions (value-producing)
  {
    name: 'Comprehension',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const args = operands(expr);
      if (!args || args.length < 2) return '';
      const body = args[0];
      const elements = args.slice(1);

      // A GUARDED clause, `Element(x, L, cond)`, has no `for` spelling: the
      // `name = expr` binding grammar carries no guard, and `L\{cond\}` would
      // re-parse as a restriction of the collection (`If`), a different
      // expression. Such a comprehension is written in the function form,
      // which re-parses to the same node. The guarded clause itself is
      // written in function form too: its infix spelling would chain the
      // `\in` (`x\in L\in cond`), which re-parses as a nested membership.
      // A `Block` argument writes itself in parentheses (see the `Block`
      // serializer): its bare `;`-separated statement list binds looser than
      // the argument commas and would absorb the following arguments on
      // re-parse.
      const isGuarded = (elem: MathJsonExpression): boolean =>
        nops(elem) >= 3 && symbol(operand(elem, 3)) !== 'Nothing';
      if (elements.some(isGuarded))
        return joinLatex([
          '\\operatorname{Comprehension}\\left(',
          [
            serializer.serialize(body),
            ...elements.map((elem) =>
              isGuarded(elem)
                ? joinLatex([
                    '\\operatorname{Element}\\left(',
                    operands(elem)
                      .map((x) => serializer.serialize(x))
                      .join(', '),
                    '\\right)',
                  ])
                : serializer.serialize(elem)
            ),
          ].join(', '),
          '\\right)',
        ]);

      // Emit comprehension form: body \operatorname{for} x = L1, y = L2, ...
      const bindings = elements
        .map((elem) => {
          const name = operand(elem, 1);
          const coll = operand(elem, 2);
          return joinLatex([
            serializer.serialize(name),
            ' = ',
            serializer.serialize(coll),
          ]);
        })
        .join(', ');
      // A `Block` body (block-local `Declare`/`Assign` in front of the value
      // expression — what the `body with d = …` dialect produces inside a
      // comprehension) serializes as a bare `;`-separated statement list. In
      // the comprehension slot that is NOT round-trip faithful: `;` (19) binds
      // looser than the `for` clause, so `[d≔[n,2]; \sum d for n=1..3]`
      // re-parses as a one-statement-list `[Block(d≔[n,2], Comprehension(\sum
      // d, …))]` — the local no longer scopes over the body and the VALUE
      // changes. The nested block writes itself in parentheses (see the
      // `Block` serializer), so the `for` binds to the whole body:
      // `\left(…\right)` re-parses as `Delimiter(Block(…))`, which
      // canonicalizes back to the same `Block` (Tycho item 172).
      const bodyLatex = serializer.serialize(body);
      const comprehension = joinLatex([
        bodyLatex,
        ' \\operatorname{for} ',
        bindings,
      ]);
      // In operand position the bare form does not survive re-parse: the
      // `for` binds looser than any surrounding operator and swallows it
      // (`H = body for k=…` re-parses with the assignment as the BODY;
      // `… for k=1..4 + 1` absorbs the `+1` into the range end). Fence with
      // brackets unconditionally — `[body for k=…]` parses back to the same
      // `Comprehension`, so the fence is lossless in every position
      // (Tycho item 72; same fix shape as the big-operator body fence).
      // Note `serializer.level` is a STYLING depth, not operand position —
      // `Add`/`Multiply` serialize children at the parent's level, so a
      // level-gated fence missed arithmetic parents.
      return joinLatex(['\\left[', comprehension, '\\right]']);
    },
  },
  // Serializer for Break
  {
    name: 'Break',
    serialize: (serializer: Serializer): string =>
      serializeKeyword(serializer, 'break'),
  },
  // Serializer for Continue
  {
    name: 'Continue',
    serialize: (serializer: Serializer): string =>
      serializeKeyword(serializer, 'continue'),
  },
  // Serializer for Return
  {
    name: 'Return',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const arg = operand(expr, 1);
      // Test for ABSENCE, not for falsiness: `operand()` answers `null` when
      // there is no returned value, but the literal `0` is its own falsy
      // MathJSON, so a truthiness test turned `return 0` into a bare `return`.
      if (arg === null || symbol(arg) === 'Nothing')
        return serializeKeyword(serializer, 'return');
      return joinLatex([
        serializeKeyword(serializer, 'return', { trail: true }),
        serializer.serialize(arg),
      ]);
    },
  },

  // A character value serializes like the one-character string it denotes —
  // `\text{x}`, with the same escapes (`escapeText()`) — because LaTeX has no
  // notation that distinguishes the two. Serialize-only, with no
  // `latexTrigger`: `\text{x}` parses back as a STRING, and narrowing it to a character is the job of argument
  // validation at a `character`-typed position, not of the parser.
  {
    name: 'CharacterFrom',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      // The operand of a character value is a MathJSON string literal, so its
      // CONTENT goes straight into the `\text{…}` (serializing the operand
      // would wrap it in a `\text{…}` of its own and nest them).
      const s = stringValue(operand(expr, 1));
      if (s === null)
        return `\\operatorname{CharacterFrom}(${serializer.serialize(
          operand(expr, 1)
        )})`;
      return `\\text{${escapeText(s)}}`;
    },
  },

  // Text serializer — reconstructs \text{...} with inline $...$ for math
  {
    name: 'Text',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const args = operands(expr);
      if (args.length === 0) return '';

      // Find extent of string (text) operands
      let firstStr = -1;
      let lastStr = -1;
      for (let i = 0; i < args.length; i++) {
        if (stringValue(args[i]) !== null) {
          if (firstStr < 0) firstStr = i;
          lastStr = i;
        }
      }

      // No strings at all — just serialize math args
      if (firstStr < 0)
        return joinLatex(args.map((a) => serializer.serialize(a)));

      const parts: string[] = [];

      // Math args before the text run
      for (let i = 0; i < firstStr; i++)
        parts.push(serializer.serialize(args[i]));

      // The text run (firstStr..lastStr inclusive)
      let textContent = '';
      for (let i = firstStr; i <= lastStr; i++) {
        const s = stringValue(args[i]);
        if (s !== null) textContent += sanitizeLatex(s);
        else if (
          operator(args[i]) === 'Annotated' ||
          operator(args[i]) === 'Text'
        )
          textContent += serializer.serialize(args[i]);
        else textContent += '$' + serializer.serialize(args[i]) + '$';
      }
      // The parser reads `\text{and}` as the keyword `and`, not as text. An
      // empty group before the text, `\text{{}and}`, prints the same and is
      // read back as text. A nested group, `\text{{iff}}`, is not enough: the
      // `\operatorname` keywords (`iff`, `implies`) still match it.
      if (isKeywordText(textContent)) textContent = '{}' + textContent;
      parts.push('\\text{' + textContent + '}');

      // Math args after the text run. A capitalized word followed by `(`
      // would read back as a call (`\text{Set}(1,2)` is `Set(1, 2)`): a thin
      // space keeps the text reading.
      for (let i = lastStr + 1; i < args.length; i++) {
        const latex = serializer.serialize(args[i]);
        if (
          i === lastStr + 1 &&
          /^[A-Z][a-zA-Z0-9]*$/.test(textContent) &&
          /^(\(|\\left\()/.test(latex)
        )
          parts.push('\\,');
        parts.push(latex);
      }

      return joinLatex(parts);
    },
  },

  {
    name: 'String',
    latexTrigger: ['\\text'],
    // Keyword constructs spelled `\text{if}`, `\text{for}`, etc. are handled
    // by the generated prefix/infix keyword entries (see `keywordEntries()`),
    // which are tried before this `expression`-kind entry. Non-keyword
    // `\text{…}` content falls through to here and parses as a text run.
    //
    // A word that starts with an uppercase letter and is followed by `(` is
    // the name of a function, as with `\operatorname`: `\text{Var}(X)` reads
    // as `\operatorname{Var}(X)` does, because this entry declines and the
    // function path of the parser reads it. A lowercase word is prose
    // (`\text{when}(x>0)`) and stays text.
    // A keyword (`\text{if}(x)`) and a word declared as a value that is not a
    // function stay text. So does a word that a dictionary entry reads in its
    // own way (`\operatorname{sin}(x)` is `Sin(x)`, `\operatorname{var}(X)` is
    // `Variance(X)`): this entry cannot hand the word to that entry, and the
    // bare name would be another function. A word that names a library
    // operator (`\text{If}(x>0)`, `\text{Hold}(x)`) stays text, and so does a
    // word separated from `(` by a written space (`\text{Speed}\ (\mathrm{m/s})`,
    // `\text{Area}~(…)`). A limitation: the non-canonical
    // `InvisibleOperator("'Foo'", Delimiter(x))` is written `\text{Foo}(x)`,
    // which reads back as a call of `Foo`.
    parse: (parser: Parser) => {
      // The trigger is the one token `\text`.
      const textStart = parser.index - 1;
      const run = parseTextRun(parser);
      const word = stringValue(run);
      // A parser with no engine has no library to tell `\text{If}` from a
      // function of the user's: the call reading needs a ComputeEngine.
      if (
        word === null ||
        parser.options.isLibraryFunction === undefined ||
        !/^[A-Z][a-zA-Z0-9]*$/.test(word) ||
        isKeywordText(word) ||
        parser._hasDictionaryName?.(word) !== false ||
        parser.isLibraryFunction(word)
      )
        return run;
      // The tokenizer reads a plain space, `\ ` and `~` as the same
      // `<space>` token, so any space before `(` keeps the text reading
      // (`\text{Speed}\ (\mathrm{m/s})`, and also `\text{Var} (X)`).
      const start = parser.index;
      const applied =
        parser.match('(') || (parser.match('\\left') && parser.match('('));
      parser.index = start;
      if (!applied) return run;
      const type = parser.resolveSymbol(word)?.type;
      if (type !== undefined && !type.isUnknown && !type.matches('function'))
        return run;
      // The symbol scanner must read the same name (`\text{F{oo}}` is not a
      // valid symbol), and the name must not be a MathJSON number
      // (`Infinity`, `NaN`).
      parser.index = textStart;
      const scanned = parser.parseSymbol();
      parser.index = start;
      if (scanned !== word || matchesNumber(word)) return run;
      // Decline: `parseFunction()` reads `\text{Word}` as the symbol `Word`
      // (`\text` is a symbol prefix in `parse-symbol.ts`), as it reads
      // `\operatorname{Word}`.
      return null;
    },
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const args = operands(expr);
      if (args.length === 0) return '\\text{}';
      return joinLatex([
        '\\text{',
        args.map((x) => serializer.serialize(x)).join(''),
        '}',
      ]);
    },
  },
  {
    name: 'Subscript',
    latexTrigger: ['_'],
    kind: 'infix',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      if (nops(expr) === 2) {
        const base = operand(expr, 1);
        // `\overline{3}_{5}` reads as the residue class `ResidueClass(3, 5)`.
        // The conjugate of a number literal is braced, `{\overline{3}}_{5}`,
        // so that a subscript of it reads back as written.
        const braced =
          operator(base) === 'Conjugate' &&
          isNumberExpression(operand(base, 1));
        // A compound base is fenced as the base of a power is: the subscript
        // binds to the last token before it, so `Subscript(x+1, 2)` written
        // `x+1_{2}` reads back as `x + BaseForm(1, 2)`, and
        // `Subscript(x^2, 1)` written `x^2_{1}` reads back as `Power(x_1, 2)`.
        // `(x+1)_{2}` and `(x^2)_{1}` read back as written. A negative number
        // is fenced too: `-2_{k}` reads back as `Negate(BaseForm(2, k))`.
        let lhs = braced
          ? serializer.serialize(base)
          : serializer.wrapPowerBase(base);
        // Two more bases are fenced here, but not as the base of a power:
        //  - A base that ends with a superscript (`\exponentialE^{x}` for
        //    `Exp(x)`): `\exponentialE^{x}_{1}` reads back as
        //    `Power(Subscript(e, 1), x)`.
        //  - A function application written as a name followed by a
        //    parenthesized argument list, when the parser reads the name as a
        //    symbol and not as a function: `g(x+1)_{k}`, `\Gamma(x)_{1}` and
        //    `\mathrm{Overline}(x)_{1}` read back as the product of the name
        //    and `Subscript((x+1), k)`. The name of such a function has no
        //    dictionary entry, or has an entry of kind `symbol`. A function
        //    whose entry parses its own arguments (`\sin(x)_{1}`,
        //    `\max(x, y)_{1}`) reads back as written and is not fenced.
        const h = operator(base);
        const kind = h
          ? (serializer.dictionary.ids.get(h) as { kind?: string } | undefined)
              ?.kind
          : undefined;
        if (
          base !== null &&
          !braced &&
          (endsWithSuperscript(lhs) ||
            (h !== '' &&
              h !== 'Delimiter' &&
              (kind === undefined || kind === 'symbol') &&
              /(\)|\\right\))$/.test(lhs)))
        )
          lhs = serializer.wrapString(
            lhs,
            serializer.options.groupStyle(base, serializer.level + 1)
          );
        if (base !== null && !braced && lhs.startsWith('-'))
          lhs = serializer.wrapString(
            lhs,
            serializer.options.groupStyle(base, serializer.level + 1)
          );
        // A subscript with several indices, `Subscript(A, Sequence(n, m))`,
        // is written with commas, `A_{n, m}`. The `Sequence` serializer
        // juxtaposes its operands with a space, and `A_{n m}` reads back as
        // the symbol `A_nm`. A nested `Sequence` is flattened first:
        // `Sequence(Sequence(a, b), c)` is written `A_{a, b, c}`, not
        // `A_{a b, c}`, which reads back as a product.
        const sub = operand(expr, 2);
        const flatIndices = (
          xs: Iterable<MathJsonExpression>
        ): MathJsonExpression[] =>
          [...xs].flatMap((x) =>
            operator(x) === 'Sequence' ? flatIndices(operands(x)) : [x]
          );
        const indices =
          operator(sub) === 'Sequence' && nops(sub) > 1
            ? flatIndices(operands(sub))
            : null;
        const index = indices
          ? indices.map((x) => serializer.serialize(x)).join(', ')
          : serializer.serialize(sub);
        // An index that is a numeral in another base is braced: inside a
        // subscript, the parser joins a numeral and its own subscript into
        // the name of a symbol, so `x_{101010_{2}}` reads back as the symbol
        // `x_101010_2`, and `x_{{101010_{2}}}` reads back as
        // `Subscript(x, BaseForm(42, 2))`.
        if (operator(sub) === 'BaseForm' && /_\{[^{}]*\}$/.test(index))
          return `${braced ? `{${lhs}}` : lhs}_{{${index}}}`;
        return (
          (braced ? `{${lhs}}` : lhs) +
          '_{' +
          (indexReadsAsCompoundName(sub) ? `(${index})` : index) +
          '}'
        );
      }
      return '_{' + serializer.serialize(operand(expr, 1)) + '}';
    },
  },
  {
    // Indexed sequence `\{a_n\}_{n=1}^{\infty}`. Parse-only via the generic
    // `parseIndexedSequence` post-processing in `parse.ts`; here we only
    // serialize `IndexedSequence(term, index, lower, upper?)` back to LaTeX.
    name: 'IndexedSequence',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const term = lowerIndexedTerm(operand(expr, 1));
      const index = operand(expr, 2);
      const lower = operand(expr, 3);
      const upper = nops(expr) >= 4 ? (operands(expr)?.[3] ?? null) : null;
      const base = `\\left\\{${serializer.serialize(term)}\\right\\}_{${serializer.serialize(
        index
      )}=${serializer.serialize(lower)}}`;
      if (upper === null) return base;
      return `${base}^{${serializer.serialize(upper)}}`;
    },
  },
  {
    name: 'Superplus',
    latexTrigger: ['^', '+'],
    kind: 'postfix',
    parse: (parser: Parser, lhs: MathJsonExpression) =>
      // In non-strict mode, `e^+x` is `e^{+x}`, not `Superplus(e)·x`
      parser._parseLenientSignedExponent?.(lhs, '+') ??
      (['Superplus', lhs] as MathJsonExpression),
  },
  { name: 'Subplus', latexTrigger: ['_', '+'], kind: 'postfix' },
  {
    name: 'Superminus',
    latexTrigger: ['^', '-'],
    kind: 'postfix',
    parse: (parser: Parser, lhs: MathJsonExpression) => {
      // In non-strict mode, ^-digits should be Power(x, -n), not Superminus
      if (parser.options.strict === false && /^[0-9]$/.test(parser.peek))
        return null;
      // In non-strict mode, `e^-x` is `e^{-x}`, not `Superminus(e)·x`
      const power = parser._parseLenientSignedExponent?.(lhs, '-') ?? null;
      if (power !== null) return power;
      // A `-` superscript on a number-set symbol is the negative-signed-set
      // modifier: `\mathbb{Z}^-` (and the Unicode `ℤ^-`) is the same set as
      // the terse `\Z^-`, whose own trigger lives in `definitions-sets.ts`.
      // The `^+` counterpart is in the `PseudoInverse` postfix of
      // `definitions-linear-algebra.ts`.
      if (typeof lhs === 'string' && Object.hasOwn(NEGATIVE_SET_MODIFIER, lhs))
        return NEGATIVE_SET_MODIFIER[lhs] as MathJsonExpression;
      return ['Superminus', lhs] as MathJsonExpression;
    },
  },
  { name: 'Subminus', latexTrigger: ['_', '-'], kind: 'postfix' },
  {
    latexTrigger: ['^', '*'],
    kind: 'postfix',
    parse: (_parser: Parser, lhs: MathJsonExpression) => {
      // A `*` superscript on the non-negative integers is the set of
      // positive integers. `\mathbb{N}^*` and `\N^*` have triggers of their
      // own in `definitions-sets.ts`; this covers the spellings that do not,
      // such as the Unicode `ℕ^*`.
      if (lhs === 'NonNegativeIntegers') return 'PositiveIntegers';
      // On another set, `*` is a modifier of the set (`\mathbb{Z}^*`, the
      // units, `(\mathbb{Z}/n\mathbb{Z})^*`). On any other operand, `A^*` is
      // the conjugate transpose, as `A^\ast` and `A^\star` are; on a scalar
      // it is the conjugate.
      if (isSetOperand(lhs)) return ['Superstar', lhs] as MathJsonExpression;
      return ['ConjugateTranspose', lhs] as MathJsonExpression;
    },
  },
  {
    name: 'Superstar',
    // `^*` reads back as `Superstar` only on a set (see the `^*` postfix
    // above); on any other operand, the function call reads back as itself.
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const arg = operand(expr, 1);
      if (
        nops(expr) === 1 &&
        arg !== null &&
        isSetOperand(arg) &&
        symbol(arg) !== 'NonNegativeIntegers'
      )
        return joinLatex([serializer.wrap(arg, 10000), '^*']);
      return '\\operatorname{Superstar}' + serializer.wrapArguments(expr);
    },
  },
  {
    latexTrigger: ['_', '*'],
    kind: 'postfix',
    parse: (_parser: Parser, lhs: MathJsonExpression) =>
      ['Substar', lhs] as MathJsonExpression,
  },
  { name: 'Substar', latexTrigger: ['_', '\\star'], kind: 'postfix' },
  { name: 'Superdagger', latexTrigger: ['^', '\\dagger'], kind: 'postfix' },
  {
    latexTrigger: ['^', '\\dag'],
    kind: 'postfix',
    parse: (_parser: Parser, lhs: MathJsonExpression) =>
      ['Superdagger', lhs] as MathJsonExpression,
  },
  {
    name: 'Prime',
    latexTrigger: ['^', '\\prime'],
    // Note: we don't need a precedence because the trigger is '^'
    // and '^' (and '_') are treated specially by the parser.
    kind: 'postfix',
    parse: (parser: Parser, lhs: MathJsonExpression) =>
      parsePrime(parser, lhs, 1),
    serialize: (serializer, expr) => {
      const order = operand(expr, 2);
      const n2 = order === null ? 1 : machineValue(order);
      const base = serializePrimeBase(serializer, operand(expr, 1));
      // Note: the prime command must be braced: an undelimited
      // `A^\prime` swallows a following letter into the command name
      // (`A^\primeC`) and no longer round-trips.
      if (n2 === 1) return base + '^{\\prime}';
      if (n2 === 2) return base + '^{\\doubleprime}';
      if (n2 === 3) return base + '^{\\tripleprime}';
      // `f^{(4)}` reads as a power of `f`, since `Prime` is the reading of
      // prime marks on a name that is not declared a function: any other
      // order is written as a function call, which reads back unchanged.
      return `\\operatorname{Prime}(${operands(expr)
        .map((x) => serializer.serialize(x))
        .join(', ')})`;
    },
  },
  {
    latexTrigger: '^{\\prime\\prime}',
    kind: 'postfix',
    parse: (parser: Parser, lhs: MathJsonExpression) =>
      parsePrime(parser, lhs, 2),
  },
  {
    latexTrigger: '^{\\prime\\prime\\prime}',
    kind: 'postfix',
    parse: (parser: Parser, lhs: MathJsonExpression) =>
      parsePrime(parser, lhs, 3),
  },
  {
    latexTrigger: ['^', '\\doubleprime'],
    kind: 'postfix',
    parse: (parser: Parser, lhs: MathJsonExpression) =>
      parsePrime(parser, lhs, 2),
  },
  {
    latexTrigger: ['^', '\\tripleprime'],
    kind: 'postfix',
    parse: (parser: Parser, lhs: MathJsonExpression) =>
      parsePrime(parser, lhs, 3),
  },
  {
    latexTrigger: "'",
    kind: 'postfix',
    precedence: 810,
    parse: (parser: Parser, lhs: MathJsonExpression) =>
      parsePrime(parser, lhs, 1),
  },
  {
    latexTrigger: '\\prime',
    kind: 'postfix',
    precedence: 810,
    parse: (parser: Parser, lhs: MathJsonExpression) =>
      parsePrime(parser, lhs, 1),
  },
  {
    latexTrigger: '\\doubleprime',
    kind: 'postfix',
    precedence: 810,
    parse: (parser: Parser, lhs: MathJsonExpression) =>
      parsePrime(parser, lhs, 2),
  },
  {
    latexTrigger: '\\tripleprime',
    kind: 'postfix',
    precedence: 810,
    parse: (parser: Parser, lhs: MathJsonExpression) =>
      parsePrime(parser, lhs, 3),
  },

  // Lagrange Notation for n-th order derivatives,
  // i.e. f^{(n)} -> Derivative(f, n)
  {
    latexTrigger: ['^', '<{>', '('],
    kind: 'postfix',
    parse: (parser: Parser, lhs, until) => {
      const sym = symbol(lhs);
      if (!sym) return null;
      // A symbol that is not declared, or whose type is unknown, is read as
      // a function only when an argument list follows, as `g'(t)` is
      // (`parsePrime`): `f^{(4)}(x)` is `Apply(Derivative(f, 4), x)`, the
      // text that the serializer writes for it. Without arguments, `f^{(4)}`
      // stays a power of `f`.
      const type = parser.resolveSymbol(sym)?.type;
      const isFunction = type?.matches('function') === true;
      if (!isFunction && type !== undefined && !type.isUnknown) return null;

      parser.addBoundary([')']);
      const expr = parser.parseExpression(until);
      if (!parser.matchBoundary()) {
        parser.removeBoundary();
        return null;
      }

      if (!parser.match('<}>')) return null;

      // A multi-index, `f^{(0,1)}`, lists the orders, one per argument.
      let orders = [expr] as MathJsonExpression[];
      if (
        operator(expr) === 'Delimiter' &&
        operator(operand(expr, 1)) === 'Sequence'
      )
        orders = operands(operand(expr, 1)!) as MathJsonExpression[];
      else if (operator(expr) === 'Tuple')
        orders = operands(expr) as MathJsonExpression[];

      const derivative = ['Derivative', lhs, ...orders] as MathJsonExpression;
      if (isFunction) return derivative;

      parser.skipSpace();
      const args = parser.parseArguments('enclosure');
      if (!args || args.length === 0) return null;
      return ['Apply', derivative, ...args] as MathJsonExpression;
    },
  },

  {
    name: 'InverseFunction',
    latexTrigger: '^{-1', // Note: the closing brace is not included
    kind: 'postfix',
    parse: (parser: Parser, lhs: MathJsonExpression) => {
      // If the lhs is a Matrix expression, return the matrix inverse
      if (operator(lhs) === 'Matrix') {
        parser.match('<}>');
        return ['Inverse', lhs] as MathJsonExpression;
      }

      const sym = symbol(lhs);
      if (!sym) return null;

      const symType = parser.resolveSymbol(sym)?.type;

      // If the lhs is a matrix-typed symbol, return the matrix inverse
      // i.e. A^{-1} -> Inverse(A)
      // A `never`-typed symbol (an empty declared range) matches `matrix`
      // vacuously — the bottom type matches everything — but has no
      // shape; it must not take the inverse rewrite.
      if (
        symType !== undefined &&
        symType.type !== 'never' &&
        symType.matches(new BoxedType('matrix'))
      ) {
        parser.match('<}>');
        return ['Inverse', lhs] as MathJsonExpression;
      }

      // If the lhs is a function, return the inverse function
      // i.e. f^{-1} -> InverseFunction(f)
      if (!symType?.matches('function')) return null;

      // There may be additional postfixes, i.e. \prime, \doubleprime,
      // \tripleprime in the superscript. Account for them.

      let primeCount = 0;
      while (!parser.atEnd && !parser.match('<}>')) {
        if (parser.match("'")) primeCount++;
        else if (parser.match('\\prime')) primeCount++;
        else if (parser.match('\\doubleprime')) primeCount += 2;
        else if (parser.match('\\tripleprime')) primeCount += 3;
        else return null;
      }
      if (primeCount === 1)
        return ['Derivative', ['InverseFunction', lhs]] as MathJsonExpression;
      if (primeCount > 0)
        return [
          'Derivative',
          ['InverseFunction', lhs],
          primeCount,
        ] as MathJsonExpression;

      return ['InverseFunction', lhs] as MathJsonExpression;
    },
    serialize: (serializer, expr) =>
      serializer.serialize(operand(expr, 1)) + '^{-1}',
  },
  // Lagrange notation
  {
    name: 'Derivative',
    serialize: serializeDerivative,
  },

  // Serializer for D (partial derivative) - outputs Leibniz notation
  {
    name: 'D',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      // Only handle D function expressions, not the plain symbol D
      if (operator(expr) !== 'D') return 'D';

      // D has form: ["D", function, variable, ...moreVariables]
      const fn = operand(expr, 1);
      const variable = operand(expr, 2);

      // Unrecognized shape (e.g. arity-1 ["D", w], a user function named `D`).
      // Serialize as a round-trippable function call rather than dropping the
      // operands.
      if (!fn || !variable) {
        const args = (operands(expr) ?? []).map((op) =>
          serializer.serialize(op)
        );
        return `\\operatorname{D}(${args.join(', ')})`;
      }

      // A `D` with several variable operands (`["D", f, s, t]`, and also
      // `["D", f, x, x]`) is written in the partial-derivative spelling. The
      // `\partial` parser reads that spelling back to a FLAT `D` that has the
      // same variable operands in the same order. The ordinary `\mathrm{d}`
      // spelling below is kept for a single variable operand: the parser
      // reads `\frac{\mathrm{d}^2 f}{\mathrm{d}x^2}` back to the NESTED form
      // `["D", ["D", f, x], x]`, so the `\mathrm{d}` spelling is only exact
      // for a chain of one-variable `D`s.
      //
      // The `\partial` and `\mathrm{d}` spellings can only hold a variable
      // that is a symbol. `derivativeVariables()` expands a
      // `["Set", x, n]` order pair into `n` copies of `x`, as the canonical
      // form of `D` does. When a variable operand is anything else (a number,
      // a `Tuple`, a pair past the order cap), the `D` is written as a
      // function call, `\operatorname{D}(…)`, which reads back unchanged.
      const allVars = derivativeVariables((operands(expr) ?? []).slice(1));
      if (allVars === null) {
        const args = (operands(expr) ?? []).map((op) =>
          serializer.serialize(op)
        );
        return `\\operatorname{D}(${args.join(', ')})`;
      }
      if (allVars.length > 1)
        return serializeMultiVariableDerivative(serializer, fn, allVars);
      const dVariable = allVars[0];

      // Count nested D expressions to determine the derivative order
      let order = 1;
      let innerFn = fn;

      // Fold a nested `D` into the order only when it has exactly one
      // variable operand and that variable is the same symbol:
      // `["D", ["D", f, x], x]` is written as a second derivative. An inner
      // `D` with several variables (`["D", ["D", f, x, y], x]`), or with a
      // variable that is not a plain symbol, is not folded: it stays the
      // differentiand and is written in its own spelling in the numerator,
      // so none of its variables is lost.
      while (operator(innerFn) === 'D') {
        const innerVars = (operands(innerFn) ?? []).slice(1);
        if (
          innerVars.length === 1 &&
          symbol(innerVars[0]) !== null &&
          symbol(innerVars[0]) === symbol(dVariable)
        ) {
          order++;
          innerFn = operand(innerFn, 1)!;
        } else {
          break;
        }
      }

      // If the inner function is a Function expression, extract the body
      // e.g., ["Function", ["Sin", "x"], "x"] -> ["Sin", "x"]
      let bodyToSerialize = innerFn;
      if (operator(innerFn) === 'Function') {
        bodyToSerialize = operand(innerFn, 1) ?? innerFn;
        // The canonical body of a function literal is a `Block`. A block of
        // one statement is that statement: written as a block, it is fenced
        // (`\left(f;\right)`) and reads back as a `Block`, not as the
        // function literal that `\frac{\mathrm{d}f}{\mathrm{d}x}` gives.
        bodyToSerialize = functionLiteralBody(bodyToSerialize);
      }

      // `wrapShort` delimits the loose-infix heads (`Add`/`Subtract`/
      // `Negate`/`Multiply`/`Mod`/`Range`), a raw `Complex` sum or scaled
      // unit, and any dictionary `expression`, `infix` or `prefix` entry
      // looser than `^` (`Rational`/`Divide`, `Sum`/`Product`, `Union`),
      // and leaves symbols, numbers, function applications (`\sin(x)`) and
      // already delimited bodies untouched.
      //
      // A single name in a literal body is a coefficient. Parentheses
      // distinguish it from the stored formula read by a bare name.
      const bodySymbol =
        operator(innerFn) === 'Function' ? symbol(bodyToSerialize) : null;
      const symbolBody =
        bodySymbol !== null &&
        (bodySymbol !== symbol(dVariable) ||
          serializer.options.readsAsFunctionSymbol?.(bodySymbol) === true);
      const fnLatex = symbolBody
        ? `\\left(${serializer.serialize(bodyToSerialize)}\\right)`
        : serializer.wrapShort(bodyToSerialize);
      const varLatex = serializer.serialize(dVariable);

      // The differentiand always goes in the NUMERATOR
      // (`\frac{\mathrm{d}x^2}{\mathrm{d}x}`,
      // `\frac{\mathrm{d}(x-d_t)}{\mathrm{d}y}`), never after the fraction
      // (`\frac{\mathrm{d}}{\mathrm{d}x}x^2`).
      //
      // The parser reads a differentiand that trails the fraction at
      // `ADDITION_PRECEDENCE`: it keeps consuming terms to the end of the
      // enclosing sum, past any closing delimiter. So the trailing spelling
      // re-reads correctly only when nothing follows the derivative.
      // `D(x, x) + 1` serialized to `\frac{\mathrm{d}}{\mathrm{d}x}x+1` and
      // re-read as `D(x + 1, x)`; `D(x - d_t, y) + 1` re-read as
      // `D(x - d_t + 1, y)` even with the body in parentheses. This is true
      // for a single symbol as much as for a sum.
      //
      // The serializer cannot tell whether something follows the derivative:
      // a handler receives no parent, and `serializer.level` cannot tell a
      // lone `D` from the first term of a sum because `Add` and `Multiply`
      // lower the level before they serialize their operands. So the
      // spelling does not depend on the context.
      //
      // The numerator group bounds the differentiand, so the folded spelling
      // is self-delimiting, and the parser accepts it at every order
      // (`\frac{\mathrm{d}^n f}{\mathrm{d}x^n}`). The parser still accepts
      // the trailing spelling as input.
      // A first derivative of an expression of several variables (`f(x, y)`,
      // `x^2 y`) is a partial derivative, and is written with `\partial`.
      // The parser reads `\frac{\partial f}{\partial x}` back to the same
      // `D` as `\frac{\mathrm{d}f}{\mathrm{d}x}`. A higher order keeps
      // `\mathrm{d}`: the parser reads `\partial^2` to a flat `D`, not to
      // the nested form.
      // A bare symbol (`\frac{\mathrm{d}y}{\mathrm{d}x}`) is a dependent
      // variable, not an expression of several variables.
      if (
        order === 1 &&
        symbol(bodyToSerialize) === null &&
        hasOtherVariable(bodyToSerialize, dVariable)
      )
        return `\\frac{\\partial ${fnLatex}}{\\partial ${varLatex}}`;
      if (order === 1)
        return `\\frac{\\mathrm{d}${fnLatex}}{\\mathrm{d}${varLatex}}`;
      return `\\frac{\\mathrm{d}^{${order}}${fnLatex}}{\\mathrm{d}${varLatex}^{${order}}}`;
    },
  },

  // Newton notation for time derivatives: \dot{x}, \ddot{x}, etc.
  {
    name: 'NewtonDerivative1',
    latexTrigger: ['\\dot'],
    kind: 'prefix',
    precedence: 740,
    parse: (parser: Parser): MathJsonExpression | null => {
      const body = parser.parseGroup();
      if (body === null) return null;
      const t = parser.options.timeDerivativeVariable;
      return derivativeAt(parser, body, [t]);
    },
  },
  {
    name: 'NewtonDerivative2',
    latexTrigger: ['\\ddot'],
    kind: 'prefix',
    precedence: 740,
    parse: (parser: Parser): MathJsonExpression | null => {
      const body = parser.parseGroup();
      if (body === null) return null;
      const t = parser.options.timeDerivativeVariable;
      return derivativeAt(parser, body, [t, t]);
    },
  },
  {
    name: 'NewtonDerivative3',
    latexTrigger: ['\\dddot'],
    kind: 'prefix',
    precedence: 740,
    parse: (parser: Parser): MathJsonExpression | null => {
      const body = parser.parseGroup();
      if (body === null) return null;
      const t = parser.options.timeDerivativeVariable;
      return derivativeAt(parser, body, [t, t, t]);
    },
  },
  {
    name: 'NewtonDerivative4',
    latexTrigger: ['\\ddddot'],
    kind: 'prefix',
    precedence: 740,
    parse: (parser: Parser): MathJsonExpression | null => {
      const body = parser.parseGroup();
      if (body === null) return null;
      const t = parser.options.timeDerivativeVariable;
      return derivativeAt(parser, body, [t, t, t, t]);
    },
  },

  // Euler notation for derivatives: D_x f, D^2_x f, D_x^2 f
  // Uses latexTrigger to intercept before symbol parsing combines D with subscript
  {
    name: 'EulerDerivative',
    latexTrigger: ['D'],
    kind: 'expression',
    parse: (parser: Parser): MathJsonExpression | null => {
      let degree = 1;
      let variable: MathJsonExpression | null = null;

      // Parse subscript and superscript in either order (D_x^2 or D^2_x)
      let done = false;
      while (!done) {
        if (parser.match('_')) {
          // Parse the subscript (variable)
          variable = parser.parseGroup() ?? parser.parseToken();
          if (!variable) return null;
        } else if (parser.match('^')) {
          // Parse the superscript (degree)
          const degExpr = parser.parseGroup() ?? parser.parseToken();
          degree = machineValue(degExpr) ?? 1;
        } else {
          done = true;
        }
      }

      // Only trigger if we have a subscript (to distinguish from D as a variable)
      if (!variable) return null;

      // The subscript must be a single symbol to be a differentiation variable.
      // A multi-character subscript (e.g. `D_{etectsize}`, common in Desmos
      // identifiers) parses as an InvisibleOperator of letters, not a variable.
      // In that case this is a subscripted identifier, not Euler derivative
      // notation: bail out so the parser falls back to parsing `D_{...}` as a
      // symbol.
      if (symbol(variable) === null) return null;

      // A declaration outranks the notation. Two ways a writer says "`D_x` is
      // a variable of mine, not a derivative":
      //  - the JOINED name `D_x` is declared. Same sibling-name rule
      //    `parseSymbol()` uses for subscripted spellings (see
      //    `parse-symbol.ts`): a declared `D_x` must be spellable.
      //  - `D` itself is shadowed by a non-function declaration. The standard
      //    library declares `D` with a function signature, so this fires only
      //    on a deliberate shadow — gating on mere declaredness would disable
      //    the notation for everyone.
      if (parser.resolveSymbol(`D_${symbol(variable)}`) !== undefined)
        return null;
      const headType = parser.resolveSymbol('D')?.type;
      if (headType && !headType.matches('function')) return null;

      // Parse the function/expression to differentiate
      parser.skipSpace();
      const fn = parser.parseExpression({ minPrec: 740 });
      if (!fn) return null;

      // Build nested D for the degree
      return derivativeAt(parser, fn, Array(degree).fill(variable));
    },
  },

  {
    kind: 'environment',
    name: 'Which',
    symbolTrigger: 'cases',
    parse: parseCasesEnvironment,
    serialize: (serialize: Serializer, expr: MathJsonExpression): string => {
      const rows: string[] = [];
      const args = operands(expr);
      if (args.length > 0) {
        for (let i = 0; i <= args.length - 2; i += 2) {
          const row: string[] = [];
          row.push(serialize.serialize(args[i + 1]));
          row.push(serialize.serialize(args[i]));
          rows.push(row.join('&'));
        }
      }
      return joinLatex(['\\begin{cases}', rows.join('\\\\'), '\\end{cases}']);
    },
  },
  {
    kind: 'environment',
    symbolTrigger: 'dcases',
    parse: parseCasesEnvironment,
  },
  {
    kind: 'environment',
    symbolTrigger: 'rcases',
    parse: parseCasesEnvironment,
  },

  // Alignment/multiline environments (`aligned`, `align`, `gather`, ...) are
  // used in prose to lay out a *system* of equations (or a multi-line
  // derivation), one equation per row. We parse them to the same convention as
  // a single-column `cases`: a `List` of the row expressions (see
  // `parseAlignedEnvironment`). The `&` alignment markers are not columns here,
  // just typesetting hints, so they are stripped/merged within each row.
  {
    kind: 'environment',
    symbolTrigger: 'aligned',
    parse: parseAlignedEnvironment,
  },
  {
    kind: 'environment',
    symbolTrigger: 'aligned*',
    parse: parseAlignedEnvironment,
  },
  {
    kind: 'environment',
    symbolTrigger: 'align',
    parse: parseAlignedEnvironment,
  },
  {
    kind: 'environment',
    symbolTrigger: 'align*',
    parse: parseAlignedEnvironment,
  },
  {
    kind: 'environment',
    symbolTrigger: 'gather',
    parse: parseAlignedEnvironment,
  },
  {
    kind: 'environment',
    symbolTrigger: 'gather*',
    parse: parseAlignedEnvironment,
  },
  {
    kind: 'environment',
    symbolTrigger: 'gathered',
    parse: parseAlignedEnvironment,
  },
  {
    kind: 'environment',
    symbolTrigger: 'split',
    parse: parseAlignedEnvironment,
  },
  {
    kind: 'environment',
    symbolTrigger: 'multline',
    parse: parseAlignedEnvironment,
  },
  {
    kind: 'environment',
    symbolTrigger: 'multline*',
    parse: parseAlignedEnvironment,
  },
  {
    kind: 'environment',
    symbolTrigger: 'eqnarray',
    parse: parseAlignedEnvironment,
  },
];

/**
 * Parse content in text mode.
 * 
 * Text mode can only include a small subset of LaTeX commands:
 * - <{> (groups inside text)
 * - \unicode
 * - \char
 * - ^^
 * - ^^^^
 * - \textbf
 * - \textmd
 * - \textup
 * - \textsl
 * - \textit
 * - \texttt
 * - \textsf
 * - \textcolor{}{}
 * - {\color{}}
//
// greek?
// spacing? \hspace, \! \: \enskip...
// \boxed ?
// \fcolorbox ?
 */

/**
 * Start scanning a text run. The scanner is pointing at a `<{>
 */
export function parseTextRun(
  parser: Parser,
  style?: { [key: string]: string }
): MathJsonExpression {
  if (!parser.match('<{>')) return "''";

  const runs: MathJsonExpression[] = [];
  let text = '';
  let runinStyle: { [key: string]: string } | null = null;

  const flush = () => {
    if (runinStyle !== null && text) {
      runs.push(['Annotated', `'${text}'`, dictionaryFromEntries(runinStyle)]);
    } else if (text) {
      runs.push(`'${text}'`);
    }
    text = '';
    runinStyle = null;
  };

  while (!parser.atEnd && !parser.match('<}>')) {
    if (parser.peek === '<{>') {
      flush();
      runs.push(parseTextRun(parser));
    } else if (parser.match('\\textbf')) {
      flush();
      runs.push(parseTextRun(parser, { fontWeight: 'bold' }));
    } else if (parser.match('\\textmd')) {
      flush();
      runs.push(parseTextRun(parser, { fontStyle: 'normal' }));
    } else if (parser.match('\\textup')) {
      flush();
      runs.push(parseTextRun(parser, { fontStyle: 'normal' }));
    } else if (parser.match('\\textsl')) {
      flush();
      runs.push(parseTextRun(parser, { fontStyle: 'italic' }));
    } else if (parser.match('\\textit')) {
      flush();
      runs.push(parseTextRun(parser, { fontStyle: 'italic' }));
    } else if (parser.match('\\texttt')) {
      flush();
      runs.push(parseTextRun(parser, { fontFamily: 'monospace' }));
    } else if (parser.match('\\textsf')) {
      flush();
      runs.push(parseTextRun(parser, { fontFamily: 'sans-serif' }));
    } else if (parser.match('\\textcolor')) {
      // Run-in style with color
      const pos = parser.index;
      const color = parser.parseStringGroup();
      if (color !== null) {
        flush();
        const body = parseTextRun(parser);
        runs.push(['Annotated', body, dictionaryFromEntries({ color })]);
      } else {
        parser.index = pos;
        text += '\\textcolor';
      }
    } else if (parser.match('\\color')) {
      // Run-in style
      const color = parser.parseStringGroup();
      if (color !== null) {
        flush();
        runinStyle = { color };
      }
    } else if (parser.match('<space>')) {
      text += ' ';
    } else if (parser.match('<$>')) {
      const index = parser.index;
      const expr = parser.parseExpression() ?? 'Nothing';
      parser.skipSpace();
      if (parser.match('<$>')) {
        flush();
        runs.push(expr);
      } else {
        // We had an opening `$` but no closing `$`
        // Restore the index and add a dollar sign
        text += '$';
        parser.index = index;
      }
    } else if (parser.match('<$$>')) {
      const index = parser.index;
      const expr = parser.parseExpression() ?? 'Nothing';
      parser.skipSpace();
      if (parser.match('<$$>')) {
        flush();
        runs.push(expr);
      } else {
        // We had an opening `$$` but no closing `$$`
        text += '$$';
        parser.index = index;
      }
    } else {
      // Note that parseChar() will handle ^^, ^^^^, \unicode, \char
      const c = parser.parseChar() ?? parser.nextToken();
      text +=
        {
          '\\enskip': '\u2002', //  en space
          '\\enspace': '\u2002', //  en space
          '\\quad': '\u2003', //  em space
          '\\qquad': '\u2003\u2003', //  2 em space
          '\\space': '\u2003', //  em space
          '\\ ': '\u2003', //  em space
          '\\;': '\u2004', //  three per em space
          '\\,': '\u2009', //  thin space
          '\\:': '\u205f', //  medium mathematical space
          '\\!': '', //  negative thin space
          '\\{': '{',
          '\\}': '}',
          '\\$': '$',
          '\\&': '&',
          '\\#': '#',
          '\\%': '%',
          '\\_': '_',
          '\\textbackslash': '\\',
          '\\textasciitilde': '~',
          '\\textasciicircum': '^',
          '\\textless': '<',
          '\\textgreater': '>',
          '\\textbar': '|',
          '\\textunderscore': '_',
          '\\textbraceleft': '{',
          '\\textbraceright': '}',
          '\\textasciigrave': '`',
          '\\textquotesingle': "'",
          '\\textquotedblleft': '“',
          '\\textquotedblright': '”',
          '\\textquotedbl': '"',
          '\\textquoteleft': '‘',
          '\\textquoteright': '’',
          '\\textbullet': '•',
          '\\textdagger': '†',
          '\\textdaggerdbl': '‡',
          '\\textsection': '§',
          '\\textparagraph': '¶',
          '\\textperiodcentered': '·',
          '\\textellipsis': '…',
          '\\textemdash': '—',
          '\\textendash': '–',
          '\\textregistered': '®',
          '\\texttrademark': '™',
          '\\textdegree': '°',
        }[c] ?? c;
    }
  }

  // Apply leftovers
  flush();

  let body: MathJsonExpression;
  if (runs.length === 1) body = runs[0];
  else {
    if (runs.every((x) => stringValue(x) !== null))
      body = "'" + runs.map((x) => stringValue(x)).join('') + "'";
    else body = ['Text', ...runs];
  }

  return style ? ['Annotated', body, dictionaryFromEntries(style)] : body;
}

function serializeLatexTokens(
  serializer: Serializer,
  expr: MathJsonExpression | null
): string {
  if (expr === null) return '';
  return joinLatex(
    mapArgs(expr, (x) => {
      const s = stringValue(x);
      if (s === null) return serializer.serialize(x);

      // If not a string, serialize the expression to LaTeX
      if (s === '<{>') return '{';
      if (s === '<}>') return '}';
      if (s === '<$>') return '$';
      if (s === '<$$>') return '$$';
      if (s === '<space>') return ' ';
      return s;
    })
  );
}

/**
 * Given a string of presumed (but possibly invalid) LaTeX, return a
 * LaTeX string with all the special characters escaped.
 */
function sanitizeLatex(s: string | null): string {
  if (s === null) return '';
  // Replace special Latex characters
  return s.replace(
    /[{}[\]\\:\-$%]/g,
    (c) =>
      ({
        '{': '\\lbrace ',
        '}': '\\rbrace ',
        '[': '\\lbrack ',
        ']': '\\rbrack ',
        ':': '\\colon ',
        '\\': '\\backslash ',
      })[c] ?? '\\' + c
  );
}

function errorContextAsLatex(
  serializer: Serializer,
  error: MathJsonExpression
): string {
  const arg = operand(error, 2);
  // The `ErrorTrace` breadcrumb (design §2a) is the LAST operand and may sit
  // in the context slot when the error has no context. It is provenance data,
  // never rendered.
  // `null` is an error with no context operand at all; the literal `0` is a
  // context like any other, and a truthiness test dropped it.
  if (arg === null || operator(arg) === 'ErrorTrace') return '';

  if (operator(arg) === 'LatexString')
    return stringValue(operand(arg, 1)) ?? '';

  if (operator(arg) === 'Hold') return serializer.serialize(operand(arg, 1));

  return serializer.serialize(arg);
}

/**
 * Serialize an applied multi-index partial derivative in Leibniz notation, e.g.
 * `Apply(Derivative(f, 1, 0), x, y)` → `\frac{\partial}{\partial x} f(x,y)`.
 *
 * Returns `null` (so the caller falls back to Lagrange `f^{(1,0)}(…)`) unless
 * the derivative carries a genuine multi-index (two or more orders) and every
 * differentiated slot is applied to a plain symbol — Leibniz notation needs a
 * variable name for each `\partial`, which a compound argument (e.g. `x^2`)
 * cannot supply.
 */
function serializeLeibnizPartial(
  serializer: Serializer,
  expr: MathJsonExpression
): string | null {
  const deriv = operand(expr, 1); // Derivative(f, n₁, …, n_k)
  if (operator(deriv) !== 'Derivative') return null;

  const orders: number[] = [];
  for (const o of operands(deriv).slice(1)) {
    const n = machineValue(o);
    if (n === null || !Number.isInteger(n) || n < 0) return null;
    orders.push(n);
  }
  // A single order is ordinary (univariate) notation → keep Lagrange primes.
  if (orders.length < 2) return null;

  const args = operands(expr).slice(1) as MathJsonExpression[];
  if (args.length !== orders.length) return null;

  const total = orders.reduce((a, b) => a + b, 0);
  if (total === 0) return null;

  const denomParts: string[] = [];
  for (let i = 0; i < orders.length; i++) {
    if (orders[i] === 0) continue;
    if (!symbol(args[i])) return null; // can't write ∂/∂(x²)
    const v = serializer.serialize(args[i]);
    denomParts.push(
      orders[i] === 1 ? `\\partial ${v}` : `\\partial ${v}^{${orders[i]}}`
    );
  }

  const numer = total === 1 ? '\\partial' : `\\partial^{${total}}`;
  const fn = serializer.serialize(operand(deriv, 1));
  const argList = args.map((a) => serializer.serialize(a)).join(', ');
  return `\\frac{${numer}}{${denomParts.join(' ')}} ${fn}(${argList})`;
}

/**
 * Consume a subscript written AFTER the prime marks (`F'_0`, `F^{\prime}_0`)
 * and fold it into the base, so the prime applies to the subscripted symbol
 * `F_0`.
 *
 * The subscript of a primed function name is part of the NAME, not something
 * applied to the derivative: `F'_0(t)` and `F_0'(t)` denote the same thing
 * (the Desmos editor emits the prime-first spelling, `\prime` or `'`). Without
 * this the `_` was left for the generic subscript parselet, which produced
 * `Subscript(Prime(F), 0)` and — the visible symptom — left the following
 * `(t)` to be read as an invisible product instead of an application.
 *
 * Returns `lhs` unchanged (with the parser position untouched) when no
 * subscript follows.
 */
function absorbPrimeSubscript(
  parser: Parser,
  lhs: MathJsonExpression
): MathJsonExpression {
  if (parser.atEnd || parser.peek !== '_') return lhs;

  // A symbol base folds the subscript into the symbol NAME (`F'_0` → `F_0`,
  // `\alpha'_1` → `alpha_1`, `\operatorname{speed}'_0` → `speed_0`), which
  // is exactly what the subscript-first spellings (`F_0'`, `\alpha_1'`,
  // `\operatorname{speed}_0'`) produce through `parseSymbol()` and the
  // dictionary-symbol branch — the two orders must stay in lockstep,
  // whatever the base's spelling. The same guards apply on every route: a
  // `subscriptEvaluate` base owns its subscripts, a name claimed as a
  // FUNCTION trigger owns its call syntax including the subscript
  // (`\operatorname{log}_2` binds the 2 as the log base — see
  // `Parser.isFunctionTriggerName`), and an indexed-collection base folds
  // only a declared joined name.
  const id = symbol(lhs);
  if (id !== null && !parser.isFunctionTriggerName(id)) {
    const info = parser.resolveSymbol(id);
    // A base with `subscriptEvaluate` owns the meaning of its subscripts and
    // never absorbs them; an indexed collection absorbs only a subscript whose
    // joined name is itself declared (both rules live in `absorbSubscripts`).
    if (!info?.subscriptEvaluate) {
      const beforeSubscripts = parser.index;
      const joined = absorbSymbolSubscripts(parser, id);
      if (joined !== id) {
        // The symbol is the joined name: report `x_01` for `x'_{01}`, as
        // the symbol parser does for `x_{01}'`.
        parser._reportJoinedSymbol?.(id, joined, beforeSubscripts);
        return joined;
      }
      // `absorbSubscripts()` can consume input yet return the base name
      // unchanged: an empty braced subscript (`F'_{}`) is meaningless
      // decoration that it swallows and drops. The parser is then no longer
      // positioned on `_`, so the fallback below must not run — it would read
      // the FOLLOWING token as the subscript (turning `F'_{}(t)` into
      // `Subscript(Prime(F), t)` with a stray `)`). Return the base and let
      // the usual prime/application parsing continue, so that `F'_{}(t)`
      // parses like `F_{}'(t)`.
      if (parser.index !== beforeSubscripts) return lhs;
    }
  }

  const index = parser.index;
  parser.nextToken(); // consume '_'
  const sub = parser.parseGroup() ?? parser.parseToken();
  if (sub === null || isEmptySequence(sub)) {
    parser.index = index;
    return lhs;
  }
  return ['Subscript', lhs, sub];
}

/** True if an order of the `Derivative` `expr` is a negative number literal
 * (`-1`, `["Rational", -1, 2]`, `["Rational", 1, -2]`). */
function hasNegativeOrder(expr: MathJsonExpression | null): boolean {
  return operands(expr)
    .slice(1)
    .some((o) => {
      if (operator(o) === 'Rational') {
        const n = machineValue(operand(o, 1));
        const d = machineValue(operand(o, 2));
        return n !== null && d !== null && n * d < 0;
      }
      const v = machineValue(o);
      return v !== null && v < 0;
    });
}

/** The order of the `Derivative` `expr` when it is written with prime marks
 * (`f^{\\prime}` to `f^{\\tripleprime}`): a single literal order of 1 to 3, or
 * no order. Otherwise `null`: the order is written `^{(n)}`. */
function primeOrder(expr: MathJsonExpression): 1 | 2 | 3 | null {
  const orders = operands(expr).slice(1);
  if (orders.length === 0) return 1;
  if (orders.length > 1) return null;
  const n = machineValue(orders[0]);
  return n === 1 || n === 2 || n === 3 ? n : null;
}

/**
 * True if the Lagrange text of the `Derivative` `expr` reads back as the same
 * derivative in every engine, followed by an argument list when `applied` is
 * true, alone otherwise.
 *
 * - A name that the LaTeX dictionary defines with a `symbol` entry (`Pi`,
 *   written `\\pi`) never reads back: the superscript reads as an exponent.
 * - A library constant (`DIFFERENTIAND_CONSTANTS`: `ExponentialE`,
 *   `ImaginaryUnit`, `NaN`, ...) reads back only with prime marks and an
 *   argument list (`\\imaginaryI^{\\prime}(x)`): every engine declares it
 *   with a type that is not a function type, so `\\exponentialE^{(4)}` reads
 *   as a power, also before an argument list, and `\\imaginaryI^{\\prime}`
 *   as `Prime(ImaginaryUnit)`.
 * - Any other name that the LaTeX dictionary defines (`Sin`, written `\\sin`;
 *   `Ln`, written `\\ln`) is taken to be a library function:
 *   `\\sin^{\\prime}` and `\\ln^{(4)}` read back.
 * - Any other name (`f`) reads back when an argument list follows it
 *   (`f^{(4)}(x)`). Alone, it reads back only when the engine declares it a
 *   function, which the serializer cannot see: `f^{\\prime}` reads as
 *   `Prime(f)` and `f^{(4)}` as a power of `f`.
 * - A compound base (`(x\\mapsto x^2)`) reads back with prime marks, but the
 *   Lagrange parselet reads `^{(n)}` only after a name.
 */
function lagrangeReadsBack(
  serializer: Serializer,
  expr: MathJsonExpression,
  applied: boolean
): boolean {
  const name = symbol(operand(expr, 1));
  if (name === null) return primeOrder(expr) !== null;
  if (DIFFERENTIAND_CONSTANTS.has(name))
    return applied && primeOrder(expr) !== null;
  const entry = serializer.dictionary.ids.get(name) as
    { kind?: string } | undefined;
  if (entry?.kind === 'symbol') return false;
  return applied || entry !== undefined;
}

/**
 * The serializer of the `Derivative` entry, for a derivative that is not
 * applied to arguments. An applied derivative, `Apply(Derivative(f, 4), x)`,
 * is written by the `Apply` serializer with `serializeLagrangeDerivative()`
 * while this function is the handler of the entry: the argument list tells
 * the parser that `f` is a function.
 *
 * The parser reads the Lagrange text without arguments as a derivative only
 * when it knows that the base is a function (`parsePrime`, and the Lagrange
 * parselet). For a name that is not declared a function, `f^{\\prime}` reads
 * as `Prime(f)` and `f^{(4)}` as a power of `f`. The serializer cannot see
 * the declarations of the engine, so the derivative of a name that the LaTeX
 * dictionary does not define (`f`), and the `^{(n)}` text of any base that is
 * not such a name (`(x\\mapsto x^2)^{(4)}`), are written as a function call,
 * which reads back unchanged.
 */
function serializeDerivative(
  serializer: Serializer,
  expr: MathJsonExpression
): string {
  if (hasNegativeOrder(expr) || !lagrangeReadsBack(serializer, expr, false))
    return `\\operatorname{Derivative}(${operands(expr)
      .map((x) => serializer.serialize(x))
      .join(', ')})`;
  return serializeLagrangeDerivative(serializer, expr);
}

/** True if the `Derivative` entry of the dictionary of `serializer` is the
 * one of this file, not an entry that a host added with `addEntries()`. */
function isBuiltinDerivativeEntry(serializer: Serializer): boolean {
  const def = serializer.dictionary.ids.get('Derivative') as
    { serialize?: unknown } | undefined;
  return def?.serialize === serializeDerivative;
}

/**
 * Write the `Derivative` `expr` in Lagrange notation: `f^{\\prime}` to
 * `f^{\\tripleprime}` for a literal order of 1 to 3, `f^{(k)}` for any other
 * order, a symbolic one included, and `f^{(1, 0)}` for a multi-index (a mixed
 * partial derivative), with one order for each argument of the function.
 *
 * The text reads back as a derivative when `lagrangeReadsBack()` is true.
 */
function serializeLagrangeDerivative(
  serializer: Serializer,
  expr: MathJsonExpression
): string {
  const base = serializePrimeBase(serializer, operand(expr, 1));
  const degree = primeOrder(expr);
  if (degree === 1) return base + '^{\\prime}';
  if (degree === 2) return base + '^{\\doubleprime}';
  if (degree === 3) return base + '^{\\tripleprime}';
  const orders = operands(expr).slice(1);
  return (
    base + '^{(' + orders.map((o) => serializer.serialize(o)).join(', ') + ')}'
  );
}

/**
 * Write the operand that a prime mark (`^{\\prime}`, `^{(n)}`) is attached
 * to, for the `Prime` and `Derivative` serializers.
 *
 * The prime is written as a superscript, so the operand is a base directly
 * under a `^` and follows the same fencing rules as the base of a `Power`
 * (`wrapPowerBase`): a symbol or a function name stays bare (`f^{\\prime}`,
 * `\\sin^{\\prime}`), while a sum, a product, a lambda or a power is fenced
 * (`(x+2)^{\\prime}`, `(x\\mapsto x^2)^{\\prime}`, `(x^2)^{\\prime}`). Without
 * the fence, `x^2^{\\prime}` is a double superscript, which TeX rejects, and
 * `x+2^{\\prime}` reads back as `x + (2)'`.
 *
 * In addition to what `wrapPowerBase` fences, any other base whose written
 * form ends with a superscript is fenced for the same double-superscript
 * reason: a nested `Prime` or `Derivative` from raw input, `A^T`,
 * `A^\\dagger`, and also a symbol whose spelling ends with a superscript
 * (`PositiveIntegers` is written `\\mathbb{N}^*`, and `x__2` is `x^{2}`).
 */
function serializePrimeBase(
  serializer: Serializer,
  base: MathJsonExpression | null
): string {
  const latex = serializer.wrapPowerBase(base);
  if (base === null || !endsWithSuperscript(latex)) return latex;
  return serializer.wrapString(
    latex,
    serializer.options.groupStyle(base, serializer.level + 1)
  );
}

function parsePrime(
  parser: Parser,
  lhs: MathJsonExpression,
  order: number
): MathJsonExpression | null {
  // Accumulate additional prime marks (e.g., f''' -> order 3)
  while (!parser.atEnd) {
    if (parser.match("'") || parser.match('\\prime')) order++;
    else if (parser.match('\\doubleprime')) order += 2;
    else if (parser.match('\\tripleprime')) order += 3;
    else break;
  }

  // `F'_0(t)` names the derivative of `F_0`: fold a trailing subscript into
  // the base before anything below inspects it.
  lhs = absorbPrimeSubscript(parser, lhs);

  // If the lhs is a Prime/Derivative, increase the derivation order
  const lhsh = operator(lhs);
  if (lhsh === 'Derivative' || lhsh === 'Prime') {
    const n = machineValue(operand(lhs, 2)) ?? 1;
    return [lhsh, missingIfEmpty(operand(lhs, 1)), n + order];
  }

  // If the lhs is a function, return the derivative
  // i.e. f' -> Derivative(f)
  //
  // A subscripted NAME whose subscript could not be folded into the symbol
  // (`\alpha_{i+1}`, `A_{i,j}`) is still a name, and asks the same
  // variable-or-function question as the bare symbol — decided by its base.
  // It is not an expression to differentiate: read as one, `\alpha_{i+1}'`
  // became `Derivative(Subscript(alpha, i+1))`, which canonicalization lifted
  // into a lambda over `alpha`, while `\alpha_1'` was the primed variable
  // `Prime(alpha_1)`. Any other compound base IS such an expression —
  // `(x^2)'`, and a subscript on one (`(x^2)_n'`), since the generic `_`
  // parselet attaches a subscript to whatever was parsed before it.
  const head = operator(lhs);
  const baseSym = head === 'Subscript' ? symbol(operand(lhs, 1)) : symbol(lhs);
  const isName = baseSym !== null && (head === '' || head === 'Subscript');
  const isKnownFunction = isName
    ? parser.resolveSymbol(baseSym)?.type.matches('function') === true
    : head !== '';

  // Check if followed by arguments - if so, treat as function derivative
  // This handles both known functions like sin'(x) and unknown like g'(t)
  parser.skipSpace();
  const args = parser.parseArguments('enclosure');

  if (args && args.length > 0) {
    // Prime on an applied function denotes the derivative *function*
    // evaluated at the arguments: f'(2) = (Df)(2) = 6 when f(x) := x^2+2x+1,
    // and f'(2x) = (Df)(2x) — no chain-rule factor. Represent this as
    // Apply(Derivative(f, order), ...args) so the arguments are substituted
    // into the derivative, not differentiated over. The former D-based parse,
    // ["D", ["f", args], v] with v inferred from the first argument (or an
    // invented "x"), collapsed f'(2) to 0 and gave f'(2x) a spurious ×2.
    return ['Apply', ['Derivative', lhs, order], ...args] as MathJsonExpression;
  }

  // No arguments
  if (isKnownFunction) {
    // Return Derivative for known functions
    if (order === 1) return ['Derivative', lhs];
    return ['Derivative', lhs, order];
  }

  // Otherwise, if it's a number or a symbol, return a generic "Prime"
  if (order === 1) return ['Prime', missingIfEmpty(lhs)];
  return ['Prime', missingIfEmpty(lhs), order];
}

function parseParenDelimiter(
  parser: Parser,
  body: MathJsonExpression
): MathJsonExpression | null {
  // During parsing, we keep a Delimiter expression as it captures the most
  // information (separator and fences).
  // The Delimiter canonicalization will turn it into something else if
  // appropriate (Tuple, etc...).

  // Handle `()` used for example with `f()`. This will be handled in
  // `canonicalInvisibleOperator()`. An authored `\mathrm{Nothing}` is not an
  // empty body: `f(\mathrm{Nothing})` has one argument.
  if (parser._isEmptyMatchfixBody(body)) return ['Delimiter'];

  const h = operator(body);

  // An explicitly parenthesized range opts OUT of the compound-anchor repair:
  // `n+(1..10)` is a broadcast add, not `Range(n+1, 10)`. Drop the
  // continuation provenance so no enclosing anchor chain can claim it (the
  // surviving `Delimiter` wrapper already blocks the shape match; clearing the
  // tag keeps that true for any path that unwraps the group first).
  if (h === 'Range') continuationRanges.delete(body as object);

  // We have a Delimiter inside parens: e.g. `(a, b, c)` with `a, b, c` the
  // Delimiter function.
  if (h === 'Delimiter' && operand(body, 2) !== null) {
    const delims = stringValue(operand(body, 2));
    if (delims?.length === 1) {
      // We have a Delimiter with a single character separator
      return [
        'Delimiter',
        operand(body, 1) ?? 'Nothing',
        { str: `(${delims})` },
      ];
    }
  }

  // @todo: does this codepath ever get hit?
  if (h === 'Matrix') {
    const delims = stringValue(operand(body, 2)) ?? '..';
    if (delims === '..') return ['Matrix', operand(body, 1)!];
  }

  return ['Delimiter', body];
}

/**
 *
 * A list in enclosed in brackets, e.g. `[1, 2, 3]`.
 *
 * It may contain:
 * - a single expression, e.g. `[1]`
 * - an empty sequence, e.g. `[]`
 * - a sequence of expressions, e.g. `[1, 2, 3]` (maybe)
 * - a sequence of expressions separated by a "," delimiter, e.g. `[1, 2, 3]`
 * - a sequence of expressions separated by a ";" delimiter,
 *    which may contain a sequence of expression with a "," delimiter
 *    e.g. `[1; 2; 3; 4]` or `[1, 2; 3, 4]`
 * - a range, e.g. `[1..10]`
 * - a range with a step, e.g. `[1, 3..10]`
 * - a linspace, e.g. `[1..10:50]` (not yet supported)
 * - a list comprehension, e.g. `[x^2 for x in 1..3 if x > 1]` (not yet supported)
 *
 */
export function parseBrackets(
  parser: Parser,
  body: MathJsonExpression | null | undefined
): MathJsonExpression {
  if (body == null || parser._isEmptyMatchfixBody(body)) return ['List'];

  const h = operator(body);
  // A comprehension (`[body for i=…]`) IS the collection: return it directly
  // rather than wrapping it in a one-element `List`. The wrapper would report
  // `count: 1` and index to the comprehension itself, so any consumer indexing
  // or aggregating the bracket would break. Mirrors the `Range`/`Linspace`
  // passthrough — those are lazy collections too.
  if (h === 'Range' || h === 'Linspace' || h === 'Comprehension') {
    // A bracket is an explicit delimiter, so — like a paren group — the range
    // it yields opts OUT of the compound-anchor repair: in
    // `\frac{2}{20}\cdot[0\ldots20]` the coefficient scales the list, it is
    // not the mis-split start of `\frac{2}{20}\cdot0 .. 20`.
    if (h === 'Range') continuationRanges.delete(body as object);
    return body;
  }
  if (h === 'Sequence') {
    const elems = operands(body);
    const inferred = tryInferRangeFromElements(elems, parser);
    if (inferred) return inferred;
    return ['List', ...elems];
  }

  if (h === 'Delimiter') {
    const delim = stringValue(operand(body, 2)) ?? '...';
    if (delim === ';' || delim === '.;.') {
      // A row that is an authored `\mathrm{Nothing}` holds it
      // (`[1; \mathrm{Nothing}]`); an empty row is empty (`[1;;2]`). The
      // recursive call cannot tell them apart: the authored mark of the
      // parser is for the whole bracket body, not for one row.
      const rows = operand(body, 1);
      return [
        'List',
        ...(operands(rows) ?? []).map((x, i) =>
          x === 'Nothing' && !isEmptySegment(rows, i + 1)
            ? (['List', 'Nothing'] as const)
            : parseBrackets(parser, x)
        ),
      ];
    }
    if (delim === ',' || delim === '.,.') {
      body = operand(body, 1);
      if (operator(body) === 'Sequence') {
        const elems = operands(body);
        const inferred = tryInferRangeFromElements(elems, parser);
        if (inferred) return inferred;
        return ['List', ...elems];
      }
      return ['List', body ?? 'Nothing'];
    }
  }

  // A single-element body with a two-anchor continuation range mis-bound into
  // an additive chain: `[m+n...m+n+4]` parses as `Add(m, Range(n, m+n+4))`
  // because the range infix binds tighter than `+` on its LHS. Recover the
  // intended `Range(m+n, m+n+4)`. The `continuationRanges` provenance guard
  // inside `stripEmbeddedContinuationRange` keeps an explicit
  // `\operatorname{Range}(…)` in an additive tail a literal `List` entry.
  if (body !== null && body !== undefined) {
    const stripped = stripEmbeddedContinuationRange(body);
    if (stripped) return ['Range', stripped.sample, stripped.end];
  }

  return ['List', body];
}

/**
 * Like `machineValue`, but also unwraps a raw `["Negate", <numeric>]` node.
 *
 * At parse time the samples are raw MathJSON where a negative literal is
 * `["Negate", 9]` (not the number `-9`), for which `machineValue` returns
 * `null`. Returns the signed number, or `null` if not numeric.
 */
function signedMachineValue(expr: MathJsonExpression): number | null {
  const value = machineValue(expr);
  if (value !== null) return value;
  if (operator(expr) === 'Negate') {
    const inner = machineValue(operand(expr, 1));
    if (inner !== null) return -inner;
  }
  return null;
}

/** True when `expr` is a number literal, or the `Negate` of one, that is not
 * an integer, such as `0.5` or `["Negate", 1.5]`. */
function isFractionalNumber(expr: MathJsonExpression): boolean {
  const value = signedMachineValue(expr);
  return value !== null && Number.isFinite(value) && !Number.isInteger(value);
}

/**
 * Read a raw numeric sample as an exact rational: a plain machine number
 * (`{num: v, den: 1}`), a `Negate` of one, or a `Divide`/`Rational` of two
 * integer literals (`\frac{1}{6}` → `{num: 1, den: 6}`). Returns `null` for
 * any other shape. The float view is `num/den`; `den !== 1` marks a true
 * fraction literal, which requires EXACT step emission — a float step like
 * `0.1666…` drifts and can miss the range's end anchor.
 */
/**
 * Exact difference `a - b` of two decimal-literal values, computed by
 * recovering each value's decimal digits as an exact integer rational
 * (shortest round-trip) and differencing in integer arithmetic. Returns the
 * nearest double of the true difference, or `null` when either value has no
 * small decimal representation (fall back to float subtraction).
 */
function exactDecimalDifference(a: number, b: number): number | null {
  const ra = reducedRationalFromDecimal(a, 1);
  const rb = reducedRationalFromDecimal(b, 1);
  if (ra === null || rb === null) return null;
  const num = ra[0] * rb[1] - rb[0] * ra[1];
  const den = ra[1] * rb[1];
  if (!Number.isSafeInteger(num) || !Number.isSafeInteger(den) || den === 0)
    return null;
  return num / den;
}

function rationalSampleValue(
  expr: MathJsonExpression
): { num: number; den: number } | null {
  const v = machineValue(expr);
  if (v !== null) return { num: v, den: 1 };
  const h = operator(expr);
  if (h === 'Negate') {
    const arg = operand(expr, 1);
    if (arg === null || arg === undefined) return null;
    const inner = rationalSampleValue(arg);
    return inner === null ? null : { num: -inner.num, den: inner.den };
  }
  if (h === 'Divide' || h === 'Rational') {
    if (nops(expr) !== 2) return null;
    const n = signedMachineValue(operand(expr, 1)!);
    const d = signedMachineValue(operand(expr, 2)!);
    if (n === null || d === null) return null;
    if (!Number.isInteger(n) || !Number.isInteger(d) || d === 0) return null;
    return { num: n, den: d };
  }
  return null;
}

/** Raw MathJSON for an exact rational: the integer when `den` divides out. */
function rationalToExpression(num: number, den: number): MathJsonExpression {
  if (den < 0) [num, den] = [-num, -den];
  const g = gcdInt(Math.abs(num), den);
  [num, den] = [num / g, den / g];
  return den === 1 ? num : ['Divide', num, den];
}

function gcdInt(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b];
  return a === 0 ? 1 : a;
}

/**
 * Heads whose LAST operand can swallow a range start that really belonged to
 * the compound first anchor. The range infixes bind above `+` (`..` at 800)
 * and, for `..`, above implicit multiplication and the prefix minus, so a
 * compound anchor is split: `m+n+15...m+n+60` →
 * `Add(m, n, Range(15, Add(m, n, 60)))`, `2n..3n` →
 * `InvisibleOperator(2, Range(n, 3n))`, `-3..9` → `Negate(Range(3, 9))`.
 *
 * `Divide` is deliberately NOT in this set: `1/2...5` is broadcast division
 * (`Divide(1, Range(2, 5))`), a pinned behavior.
 */
const CONTINUATION_ANCHOR_HEADS = new Set([
  'Add',
  'Subtract',
  'Multiply',
  'InvisibleOperator',
  'Negate',
]);

/**
 * Read a tagged 2-operand continuation `Range`, or recover one embedded in an
 * anchor chain (`2n` in `-2n..3n` sits between the `Negate` and the `Range`).
 */
function takeContinuationRangeTail(
  expr: MathJsonExpression
): { start: MathJsonExpression; end: MathJsonExpression } | null {
  if (
    operator(expr) === 'Range' &&
    operands(expr).length === 2 &&
    continuationRanges.has(expr as object)
  )
    return { start: operand(expr, 1)!, end: operand(expr, 2)! };
  const nested = stripEmbeddedContinuationRange(expr);
  return nested === null ? null : { start: nested.sample, end: nested.end };
}

/**
 * Strip a continuation `Range` embedded as the LAST operand of an anchor
 * chain. In `[m+n, m+n+15...m+n+60]` the tail parses as
 * `Add(m, n, Range(15, Add(m, n, 60)))` — the `..`/`...` infix binds its LHS
 * tight (just `15`) while its end absorbs the full additive endpoint — so the
 * actual second sample is `m+n+15` and the end anchor `m+n+60`. The same
 * mis-binding affects multiplicative and negated anchors of the tight `..`
 * spelling (`2n..3n`, `-3..9`) — see `CONTINUATION_ANCHOR_HEADS`.
 *
 * Only fires on a provenance-tagged 2-operand continuation `Range` (the same
 * guard as the bare-`Range` normalization arm), so an explicit
 * `\operatorname{Range}(…)` in tail position is left alone, and so is a
 * parenthesized range (`n+(1..10)`), whose `Delimiter` wrapper both blocks the
 * shape match and clears the tag. Returns the recovered `{ sample, end }`, or
 * `null` when `expr` does not carry an embedded continuation range.
 */
function stripEmbeddedContinuationRange(
  expr: MathJsonExpression
): { sample: MathJsonExpression; end: MathJsonExpression } | null {
  const h = operator(expr);
  if (!CONTINUATION_ANCHOR_HEADS.has(h)) return null;
  const args = operands(expr);
  // `Negate` is unary: the whole operand is the anchor chain.
  if (h === 'Negate') {
    if (args.length !== 1) return null;
    const inner = takeContinuationRangeTail(args[0]);
    if (inner === null) return null;
    return { sample: ['Negate', inner.start], end: inner.end };
  }
  if (args.length < 2) return null;
  const inner = takeContinuationRangeTail(args[args.length - 1]);
  if (inner === null) return null;
  const rest = args.slice(0, -1);
  const sample: MathJsonExpression = [h, ...rest, inner.start];
  return { sample, end: inner.end };
}

/**
 * Rebuild `expr` as the repaired `Range(sample, end)`, preserving the
 * continuation provenance so an enclosing anchor chain can repair in turn.
 */
function repairedContinuationRange(
  sample: MathJsonExpression,
  end: MathJsonExpression
): MathJsonExpression {
  const range: MathJsonExpression = ['Range', sample, end];
  continuationRanges.add(range);
  return range;
}

/**
 * Post-parse normalization: repair every range infix whose compound first
 * anchor was split by the infix precedence (see
 * `stripEmbeddedContinuationRange`).
 *
 * `parseBrackets` / `tryInferRangeFromElements` only see bracket bodies, so
 * the bare (`n+1..n+10`) and relation-embedded (`x = n+1..n+10`) forms need a
 * whole-tree pass. Runs on the raw MathJSON produced by the parser, where a
 * parenthesized range is still wrapped in its `Delimiter` — that is what makes
 * `n+(1..10)` an explicit broadcast add and keeps it unrepaired.
 */
export function normalizeContinuationRanges(
  expr: MathJsonExpression
): MathJsonExpression {
  // The tree is walked bottom-up with an explicit stack instead of by
  // recursion. It is as deep as the input nests, and a left-nested chain is as
  // deep as the input is long: measured 2026-09-22, the recursive form of this
  // walk overflowed the stack on a 5 000-term `1-2-3-…` subtraction chain,
  // which parses and boxes without trouble otherwise. Each node is visited
  // once, its operands first, exactly as the recursion visited them.
  const root = continuationFrame(expr);
  if (root === null) return expr;

  const stack: ContinuationFrame[] = [root];
  for (;;) {
    const frame = stack[stack.length - 1];
    if (frame.index < frame.args.length) {
      const arg = frame.args[frame.index];
      const child = continuationFrame(arg);
      if (child !== null) {
        stack.push(child);
        continue;
      }
      // A leaf normalizes to itself.
      frame.newArgs.push(arg);
      frame.index += 1;
      continue;
    }
    stack.pop();
    const normalized = finishContinuationFrame(frame);
    if (stack.length === 0) return normalized;
    const parent = stack[stack.length - 1];
    parent.newArgs.push(normalized);
    parent.index += 1;
  }
}

/** One node of the {@link normalizeContinuationRanges} walk. */
type ContinuationFrame = {
  /** The node as the parser produced it. */
  readonly source: MathJsonExpression;
  readonly head: string;
  readonly args: ReadonlyArray<MathJsonExpression>;
  /** The normalized operands, filled in as the walk comes back up. */
  readonly newArgs: MathJsonExpression[];
  index: number;
};

/** A frame for `expr` when it is a function node with operands to normalize,
 *  `null` when it normalizes to itself. */
function continuationFrame(expr: MathJsonExpression): ContinuationFrame | null {
  if (numberListData(expr) !== undefined) return null;
  const head = operator(expr);
  if (!head) return null;
  const args = operands(expr);
  if (args.length === 0) return null;
  return { source: expr, head, args, newArgs: [], index: 0 };
}

/** Rebuild one node from its normalized operands and apply the
 *  embedded-range repair to it. */
function finishContinuationFrame(frame: ContinuationFrame): MathJsonExpression {
  const { source, head, args, newArgs } = frame;

  let normalized: MathJsonExpression = source;
  if (newArgs.some((arg, i) => arg !== args[i])) {
    const fn: [string, ...MathJsonExpression[]] = [head, ...newArgs];
    // The enclosing operator still represents the same source expression.
    // Preserve its requested metadata while replacing the normalized children.
    normalized =
      !Array.isArray(source) && typeof source === 'object' && 'fn' in source
        ? { ...source, fn }
        : fn;
    // Rebuilding loses the WeakSet identity: carry the tag over.
    if (continuationRanges.has(source as object))
      continuationRanges.add(normalized as object);
  }

  const stripped = stripEmbeddedContinuationRange(normalized);
  if (stripped !== null)
    return repairedContinuationRange(stripped.sample, stripped.end);

  return normalized;
}

/**
 * Desmos emits stepped/endpoint ellipsis ranges with the comma AFTER the
 * ellipsis elided: `[0,...300]`, `[1,...N]`, `[0,...3N^2-1]`. With no comma to
 * terminate it, the `\dots` parses as a bare `ContinuationPlaceholder` symbol
 * that the following endpoint then absorbs as a leading factor
 * (`InvisibleOperator(ContinuationPlaceholder, 300)`) or, for an additive
 * endpoint, buries at the head of the additive chain
 * (`Subtract(InvisibleOperator(ContinuationPlaceholder, 3, N^2), 1)`).
 *
 * Strip that head-position placeholder and return the recovered endpoint, or
 * `null` when `expr` does not carry a leading `ContinuationPlaceholder`.
 */
function stripLeadingContinuation(
  expr: MathJsonExpression
): MathJsonExpression | null {
  const h = operator(expr);
  if (h === 'InvisibleOperator' || h === 'Multiply') {
    const args = operands(expr);
    if (args.length >= 2 && symbol(args[0]) === 'ContinuationPlaceholder') {
      const rest = args.slice(1);
      return rest.length === 1 ? rest[0] : [h, ...rest];
    }
    return null;
  }
  if (h === 'Negate') {
    const inner = stripLeadingContinuation(operand(expr, 1)!);
    return inner === null ? null : ['Negate', inner];
  }
  if (h === 'Subtract') {
    const inner = stripLeadingContinuation(operand(expr, 1)!);
    return inner === null ? null : ['Subtract', inner, operand(expr, 2)!];
  }
  if (h === 'Add') {
    const args = operands(expr);
    const inner = stripLeadingContinuation(args[0]);
    return inner === null ? null : ['Add', inner, ...args.slice(1)];
  }
  return null;
}

/**
 * Detect the inferred-step list-range form: elements ending with
 * `[..., s0, s1, ..., sk, ContinuationPlaceholder, end]`.
 *
 * If the pattern is found, returns `['Range', start, end, step]`,
 * an Error node for inconsistent/degenerate cases, or `null` to fall through.
 */
export function tryInferRangeFromElements(
  elems: readonly MathJsonExpression[],
  parser: Parser
): MathJsonExpression | null {
  // Normalize the Desmos "elided comma after ellipsis" shapes into the
  // canonical `[..., ContinuationPlaceholder, end]` form so the shared
  // inference below applies. These arise when there is no comma after the
  // `\dots`, so the placeholder was NOT parsed as its own sequence element:
  //  - `[0,15...210]`: the tail parsed as a bare `Range(15, 210)` from the
  //    `...` infix — 15 is another leading sample, 210 the endpoint. The
  //    `continuationRanges` provenance guard restricts this rewrite to
  //    infix-produced ranges (`..`/`...`/`\ldots`/`\dots`), so an explicit
  //    `\operatorname{Range}(1,5)` element stays a literal `List` entry.
  //  - `[0,...300]` / `[0,...3N^2-1]`: the tail absorbed the placeholder as a
  //    leading factor / additive head (see `stripLeadingContinuation`).
  if (elems.length >= 2) {
    const last = elems[elems.length - 1];
    const penult = elems[elems.length - 2];
    if (symbol(penult) !== 'ContinuationPlaceholder') {
      if (
        operator(last) === 'Range' &&
        operands(last).length === 2 &&
        continuationRanges.has(last as object)
      ) {
        elems = [
          ...elems.slice(0, -1),
          operand(last, 1)!,
          'ContinuationPlaceholder',
          operand(last, 2)!,
        ];
      } else {
        // `[m+n, m+n+15...m+n+60]`: the continuation range is EMBEDDED as
        // the last term of the additive tail (the infix bound only `15` as
        // its LHS) — recover the true second sample and end anchor.
        const emb = stripEmbeddedContinuationRange(last);
        if (emb !== null) {
          elems = [
            ...elems.slice(0, -1),
            emb.sample,
            'ContinuationPlaceholder',
            emb.end,
          ];
        } else {
          const end = stripLeadingContinuation(last);
          if (end !== null)
            elems = [...elems.slice(0, -1), 'ContinuationPlaceholder', end];
        }
      }
    }
  }

  // Need at least 3 elements: s0, ContinuationPlaceholder, end
  if (elems.length < 3) return null;

  const penultimate = elems[elems.length - 2];
  // Check that the second-to-last element is ContinuationPlaceholder
  if (symbol(penultimate) !== 'ContinuationPlaceholder') return null;

  // samples = all elements before ContinuationPlaceholder
  // end     = the last element
  const samples = elems.slice(0, -2);
  const endExpr = elems[elems.length - 1];

  // Single-anchor continuation: `[1, ..., 10]` (no second sample to infer a
  // step). Produce the default-step `Range(start, end)`, matching `[1...10]`.
  // The start may be symbolic (`[-N, ..., N]`) — no step inference is needed.
  // The `ContinuationPlaceholder` must never survive as a list element.
  if (samples.length === 1) {
    const start = samples[0];
    if (symbol(start) === 'ContinuationPlaceholder') return null;
    const startNum = machineValue(start);
    return ['Range', startNum ?? start, endExpr];
  }

  // Need at least 2 samples to infer a step
  if (samples.length < 2) return null;

  const tol = parser.options.tolerance;

  // Numeric path: all samples reduce to signed numbers or exact rational
  // literals. At parse time the samples are raw MathJSON, so a negative
  // literal is `["Negate", <numeric>]` rather than a negative number, and a
  // fraction is `["Divide", 1, 6]` — unwrap both so signed and fractional
  // samples are recognized.
  const sampleRats = samples.map(rationalSampleValue);
  if (sampleRats.every((r) => r !== null)) {
    const rats = sampleRats as { num: number; den: number }[];
    const nums = rats.map((r) => r.num / r.den);

    // Step = difference between the last two samples. Difference the
    // samples' decimal digits as exact integer rationals where possible:
    // JS double subtraction of two decimal literals carries representation
    // dust (1.016 - 1.008 = 0.008000000000000007), and a dusty step baked
    // into the Range shifts its count and misses the end anchor.
    const step =
      exactDecimalDifference(nums[nums.length - 1], nums[nums.length - 2]) ??
      nums[nums.length - 1] - nums[nums.length - 2];

    // Degenerate: step is zero (or effectively zero)
    if (Math.abs(step) < tol)
      return parser.error('degenerate-range-step', parser.index);

    // Validate all consecutive sample differences equal `step` within tolerance
    for (let i = 1; i < nums.length; i++) {
      if (Math.abs(nums[i] - nums[i - 1] - step) > tol)
        return parser.error('inconsistent-range-samples', parser.index);
    }

    // A true fraction literal among the samples (`[0, \frac{1}{6}...1]`)
    // requires the start and step to be emitted EXACTLY — a float step
    // (`0.1666…`) accumulates drift and can miss the end anchor.
    if (rats.some((r) => r.den !== 1)) {
      const a = rats[rats.length - 1];
      const b = rats[rats.length - 2];
      return [
        'Range',
        rationalToExpression(rats[0].num, rats[0].den),
        endExpr,
        rationalToExpression(a.num * b.den - b.num * a.den, a.den * b.den),
      ];
    }

    return ['Range', nums[0], endExpr, step];
  }

  // Symbolic path: infer a step ONLY under a narrow structural gate — every
  // leading sample is a numeric multiple of ONE common plain symbol
  // (e.g. `[-3N, -2N, ..., 3N]`). Generic-sequence notation
  // (`[x_1, x_2, ..., x_n]`) is NOT an arithmetic progression and must keep
  // falling through to a `ContinuationPlaceholder` list: the shared-symbol
  // gate rejects it (distinct symbols), as do mixed numeric/symbolic samples
  // and any non `(coefficient · symbol)` shape.
  const pairs = samples.map(extractCoeffAndSymbol);
  if (pairs.some((p) => p === null)) {
    // Not a `(coefficient · symbol)` progression. Try the additive-base class
    // (`[m+n, m+n+15, ..., m+n+60]`): identical non-numeric base, numeric
    // offsets — then the two-sample arithmetic-compound class
    // (`[0, \frac{2}{d}\pi ... end]`). Any other shape stays a placeholder
    // List.
    return (
      tryInferAdditiveBaseRange(samples, endExpr, tol) ??
      tryTwoSampleSymbolicRange(samples, endExpr)
    );
  }
  const coeffs = (pairs as { coeff: number; sym: string }[]).map(
    (p) => p.coeff
  );
  const sym = (pairs as { coeff: number; sym: string }[])[0].sym;
  if ((pairs as { coeff: number; sym: string }[]).some((p) => p.sym !== sym))
    return null;

  // Step = difference between the last two coefficients, times the symbol.
  const stepCoeff = coeffs[coeffs.length - 1] - coeffs[coeffs.length - 2];

  if (Math.abs(stepCoeff) < tol)
    return parser.error('degenerate-range-step', parser.index);

  for (let i = 1; i < coeffs.length; i++) {
    if (Math.abs(coeffs[i] - coeffs[i - 1] - stepCoeff) > tol)
      return parser.error('inconsistent-range-samples', parser.index);
  }

  return [
    'Range',
    coeffTimesSymbol(coeffs[0], sym),
    endExpr,
    coeffTimesSymbol(stepCoeff, sym),
  ];
}

/**
 * Raw parse shapes that denote arithmetic on their operands — the sample
 * shapes eligible for the two-sample symbolic-step fusion. A bare symbol is
 * deliberately NOT eligible: `[x_1, x_2, ..., x_n]` is generic-sequence
 * notation, not an arithmetic progression, and must keep falling through to
 * a placeholder List. Function applications (`[f(1), f(2), ..., f(n)]`) are
 * excluded for the same reason.
 */
const ARITHMETIC_SAMPLE_OPERATORS = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'InvisibleOperator',
  'Divide',
  'Rational',
  'Power',
  'Square',
  'Sqrt',
  'Root',
]);

function isArithmeticSampleShape(expr: MathJsonExpression): boolean {
  if (machineValue(expr) !== null) return true;
  const h = operator(expr);
  if (h === null || !ARITHMETIC_SAMPLE_OPERATORS.has(h)) return false;
  // At the raw parse level, function application is also spelled
  // `InvisibleOperator`: `f(1)` is `InvisibleOperator(f, Delimiter(1))`. A
  // bare symbol directly followed by a `Delimiter` operand is that (possibly
  // ambiguous) application shape — exclude it, so `[f(1), f(2), ..., f(n)]`
  // stays sequence notation. A `Delimiter` after a non-symbol
  // (`(2-\frac{2}{d})\pi`, `2(x+1)`) is unambiguous grouping and stays
  // eligible.
  if (h === 'InvisibleOperator') {
    const args = operands(expr);
    for (let i = 0; i + 1 < args.length; i++) {
      if (symbol(args[i]) !== null && operator(args[i + 1]) === 'Delimiter')
        return false;
    }
  }
  return true;
}

/**
 * Is EVERY node of this raw sample an arithmetic shape — numbers, symbols,
 * `Delimiter` grouping, and the heads of `ARITHMETIC_SAMPLE_OPERATORS`, with
 * no function application anywhere?
 *
 * `isArithmeticSampleShape` judges the ROOT only. That was sufficient while a
 * symbolic anchor had to pass `numericSampleValue`, whose recursion re-applied
 * the root check at every level and so rejected a buried application on the
 * way; once an anchor may be symbolic there is no such walk, and
 * `[1+f(1), 1+f(2), ..., 1+f(n)]` — an `Add` at the root, an application one
 * level down — would read as a progression. This states the depth-wise rule
 * directly instead of inheriting it from a numeric reduction.
 */
function isArithmeticSampleTree(expr: MathJsonExpression): boolean {
  if (machineValue(expr) !== null) return true;
  if (symbol(expr) !== null) return true;
  const h = operator(expr);
  if (h === null) return false;
  // Grouping is transparent: `(2-\frac{2}{d})\pi` is a product, not a call.
  if (h !== 'Delimiter') {
    if (!ARITHMETIC_SAMPLE_OPERATORS.has(h)) return false;
    if (!isArithmeticSampleShape(expr)) return false;
  }
  return operands(expr).every(isArithmeticSampleTree);
}

/** Every symbol occurring anywhere in a raw sample. */
function rawSampleSymbols(expr: MathJsonExpression, into: Set<string>): void {
  const sym = symbol(expr);
  if (sym !== null) {
    into.add(sym);
    return;
  }
  for (const op of operands(expr)) rawSampleSymbols(op, into);
}

/**
 * The value of a raw parse-time sample that is numerically KNOWN: a numeric
 * literal, or a pure arithmetic composition of numeric literals (`2+1`,
 * `1-0.1`, `2\cdot 2`, `1+0.008`). Returns `null` as soon as any leaf is a
 * symbol or the shape is not arithmetic — a first anchor with a free variable
 * is the ambiguous-progression territory the additive-base pass adjudicates
 * (`[m+n, m+k+15, ...]` and `[m+n, m+n+x, ...]` stay placeholder Lists, as
 * pinned by item 47), and `[f(1), f(2), ...]` is sequence notation, not a
 * progression (`isArithmeticSampleShape` rejects the application shape at
 * every level).
 *
 * Only used as a gate and to detect a zero start — the emitted `Range` keeps
 * the raw operands, so exactness is decided by the `Range` canonical handler,
 * not by this float reduction.
 */
function numericSampleValue(expr: MathJsonExpression): number | null {
  const v = machineValue(expr);
  if (v !== null) return v;
  const h = operator(expr);
  if (h === null || !ARITHMETIC_SAMPLE_OPERATORS.has(h)) return null;
  if (!isArithmeticSampleShape(expr)) return null;
  const args = operands(expr).map(numericSampleValue);
  if (args.some((a) => a === null)) return null;
  const n = args as number[];
  let result: number | null = null;
  if (h === 'Add') result = n.reduce((a, b) => a + b, 0);
  else if (h === 'Multiply' || h === 'InvisibleOperator')
    result = n.reduce((a, b) => a * b, 1);
  else if (h === 'Subtract' && n.length === 2) result = n[0] - n[1];
  else if (h === 'Negate' && n.length === 1) result = -n[0];
  else if ((h === 'Divide' || h === 'Rational') && n.length === 2)
    result = n[0] / n[1];
  else if (h === 'Power' && n.length === 2) result = Math.pow(n[0], n[1]);
  else if (h === 'Square' && n.length === 1) result = n[0] * n[0];
  else if (h === 'Sqrt' && n.length === 1) result = Math.sqrt(n[0]);
  else if (h === 'Root' && n.length === 2) result = Math.pow(n[0], 1 / n[1]);
  if (result === null || !Number.isFinite(result)) return null;
  return result;
}

/**
 * Two-sample fusion for exact symbolic anchors: `[0, \frac{2}{d}\pi ... end]`
 * (the item-117 `tpalesypcc` class), `[0, \frac{\pi}{4} ... 2\pi]`,
 * `[0, \frac{1}{1.5} ... 4]`, the compound first anchors of item 134
 * (`[2+1, 2+2...9]`, `[1+0.008, 1+0.016...5]`, `[1-0.1, 1-0.2...0]`), and its
 * residue — a first anchor built from a BOUND document constant
 * (`[1+\frac{4}{d}, 1+\frac{8}{d}...5]` with `d := 500`, the D-17 witness).
 *
 * With exactly two samples there is no spacing to validate; the step is
 * `s1 - s0`, emitted symbolically — the `Range` canonical handler evaluates
 * its step operand, so an exact symbolic step stays exact.
 *
 * **Nothing is pre-substituted, which is what makes a symbolic first anchor
 * safe.** The question CE put to Tycho was who should own resolving a bound
 * symbol before the fusion sees it; the answer is that neither side has to.
 * Both anchors and the step are carried as EXPRESSIONS, so a later
 * reassignment of `d` re-evaluates the range instead of replaying a value
 * baked at parse time — the same discipline the `(coefficient · symbol)` path
 * above already follows for `[2a, 3a...9a]` → `Range(2a, 9a, a)`.
 *
 * A SYMBOLIC first anchor is admitted too, which is what carries Tycho item
 * 134's D-17 witness (`[1+\frac{4}{d}, 1+\frac{8}{d}...5]`, `d` a bound
 * document constant). Nothing about the symbol's VALUE is consulted — the
 * parser could not read one anyway, and a value read here would be baked into
 * the parse. Both anchors and the step are emitted as EXPRESSIONS, so a later
 * re-assignment of `d` re-evaluates the range instead of replaying the
 * spacing it had when the document was parsed.
 *
 * Three gates decide whether two anchors are one progression:
 *
 * 1. **Arithmetic shape at the root**, so `[x_1, x_2, ..., x_n]` — bare
 *    symbols, generic-sequence notation — stays a placeholder List.
 * 2. **No function application at ANY depth** (`isArithmeticSampleTree`).
 *    `[f(1), f(2), ...]` is sequence notation, and so is `[1+f(1), 1+f(2),
 *    ...]`, whose application hides one level below an `Add`. While the first
 *    anchor had to be numerically known this fell out of `numericSampleValue`'s
 *    recursion; with a symbolic anchor there is no such walk, so the rule is
 *    stated directly.
 * 3. **The first anchor introduces no symbol the second one lacks.** A
 *    progression may gain a variable (`[m+n, m+n+x, ..., m+n+60]` steps by
 *    `x`) but may not ABANDON one: `[m+n, m+k+15, ..., m+n+60]` drops `n` and
 *    picks up `k`, so its "step" `k+15-n` is fabricated from two unrelated
 *    families rather than read off one. This is the cheap structural stand-in
 *    for "the shared part cancels", available on raw MathJSON with no
 *    simplifier.
 * 4. **The second anchor does not move through an indexed family of the
 *    first.** A subscripted symbol (`x_1`, `a_n`) names one member of an
 *    indexed family, and an ellipsis whose anchors move through that family —
 *    `x_1` in the first, `x_2` in the second — enumerates the family, the way
 *    `[x_1, x_2, ..., x_n]` does; the arithmetic around the members does not
 *    turn it into a progression. Gate 3 alone does not catch the cumulative
 *    shapes, where the second anchor KEEPS the first member and adds the
 *    next: `\{\frac{x_1}{1+x_1}, \frac{x_2}{1+x_1+x_2}, \dots,
 *    \frac{x_n}{1+x_1+\dots+x_n}\}` abandons no symbol, and its "step"
 *    `\frac{x_2}{1+x_1+x_2} - \frac{x_1}{1+x_1}` was fabricated the same
 *    way. Only a gained member of a family the FIRST anchor already mentions
 *    is rejected — the family is the name before the first `_` — so a gained
 *    symbol of another family is still a step, subscripted or not:
 *    `[2a_1, 2a_1+h, ..., 2a_1+nh]` steps by `h` and
 *    `[2a_1, 2a_1+h_2, ..., 2a_1+10h_2]` by `h_2` (both anchors mention
 *    exactly `a_1`; the leading `2` gives the first anchor the arithmetic root
 *    gate 1 requires). Symbol names also carry font styles after an `_`
 *    (`x_bold` for `\mathbf{x}`); a style variant of a family member gained
 *    by the second anchor is rejected like a member, which is the safe side.
 */
function tryTwoSampleSymbolicRange(
  samples: readonly MathJsonExpression[],
  endExpr: MathJsonExpression
): MathJsonExpression | null {
  if (samples.length !== 2) return null;
  const [s0, s1] = samples;
  if (!isArithmeticSampleShape(s1)) return null;
  const start = numericSampleValue(s0);
  if (start === null) {
    // Gate 1 (root shape) — `numericSampleValue` supplied it for the numeric
    // anchors, so it is only needed on this arm.
    if (!isArithmeticSampleShape(s0)) return null;
    // Gate 2: no application at any depth, in EITHER anchor.
    if (!isArithmeticSampleTree(s0) || !isArithmeticSampleTree(s1)) return null;
    // Gate 3: the first anchor abandons no symbol.
    const before = new Set<string>();
    const after = new Set<string>();
    rawSampleSymbols(s0, before);
    rawSampleSymbols(s1, after);
    for (const name of before) if (!after.has(name)) return null;
    // Gate 4: the second anchor gains no member of a family the first one
    // already mentions.
    const families = new Set<string>();
    for (const name of before) {
      const family = symbolFamily(name);
      if (family !== null) families.add(family);
    }
    for (const name of after) {
      if (before.has(name)) continue;
      const family = symbolFamily(name);
      if (family !== null && families.has(family)) return null;
    }
  }
  // `start === 0` lets the step be `s1` itself rather than `s1 - 0`; it is an
  // exactness-preserving shortcut for the numeric arm and simply does not
  // apply to a symbolic anchor.
  const step: MathJsonExpression =
    start === 0 ? s1 : (addedTerms(s0, s1) ?? ['Subtract', s1, s0]);
  return ['Range', s0, endExpr, step];
}

/**
 * The indexed family a subscripted symbol name belongs to: the part of the
 * name before its first `_` (`x` for `x_1`, `x_n`, `x_{i+1}`). A plain name
 * has no family and answers `null`.
 */
function symbolFamily(name: string): string | null {
  const i = name.indexOf('_');
  return i > 0 ? name.slice(0, i) : null;
}

/**
 * When `s1` is `s0` with terms APPENDED — `m+n` → `m+n+x` — the step is just
 * those terms.
 *
 * `Subtract(s1, s0)` is equally correct but canonicalizes to
 * `m - m + n - n + x`: the shared base does not cancel until `simplify()`, and
 * a `Range` carries its step into every consumer that reads it. This is the
 * two-sample echo of what `tryInferAdditiveBaseRange` already does for numeric
 * offsets, and it fires only on an exact operand-by-operand prefix, so an
 * anchor pair that merely resembles one (`1+\frac{4}{d}` → `1+\frac{8}{d}`,
 * whose second operand differs) falls through to the subtraction.
 */
function addedTerms(
  s0: MathJsonExpression,
  s1: MathJsonExpression
): MathJsonExpression | null {
  if (operator(s0) !== 'Add' || operator(s1) !== 'Add') return null;
  const before = operands(s0);
  const after = operands(s1);
  if (after.length <= before.length) return null;
  for (let i = 0; i < before.length; i++)
    if (JSON.stringify(before[i]) !== JSON.stringify(after[i])) return null;
  const rest = after.slice(before.length);
  return rest.length === 1 ? rest[0] : (['Add', ...rest] as MathJsonExpression);
}

/**
 * Extract a `(coefficient, symbol)` pair from a raw MathJSON sample of the
 * form `k·sym` (a rational multiple of a single plain symbol).
 *
 * Recognizes the raw shapes produced at parse time:
 * - a bare symbol `"N"` → coefficient `1`
 * - `["Negate", <sample>]` → negated coefficient (`-N` → `-1`)
 * - `["InvisibleOperator", <coeff>, "N"]` / `["Multiply", <coeff>, "N"]`
 *   with a numeric coefficient and a single symbol operand
 *
 * Returns `null` for subscripted/compound bases (`x_1`), multi-symbol
 * products (`N·M`), powers (`n^2`), or any other non-matching shape.
 */
function extractCoeffAndSymbol(
  expr: MathJsonExpression
): { coeff: number; sym: string } | null {
  // A bare, non-subscripted symbol → coefficient 1
  const sym = symbol(expr);
  if (sym !== null) {
    if (sym.includes('_')) return null; // subscripted/compound base
    return { coeff: 1, sym };
  }

  const op = operator(expr);

  // Negation flips the coefficient of the inner sample
  if (op === 'Negate') {
    const arg = operand(expr, 1);
    if (!arg) return null;
    const inner = extractCoeffAndSymbol(arg);
    if (inner === null) return null;
    return { coeff: -inner.coeff, sym: inner.sym };
  }

  // A numeric coefficient times a single symbol
  if (op === 'Multiply' || op === 'InvisibleOperator') {
    const args = operands(expr);
    if (args.length !== 2) return null;
    const coeff = signedMachineValue(args[0]);
    const innerSym = symbol(args[1]);
    if (coeff === null || innerSym === null) return null;
    if (innerSym.includes('_')) return null;
    return { coeff, sym: innerSym };
  }

  return null;
}

/**
 * Emit raw MathJSON for `coeff · sym`: coefficient `1` → the bare symbol,
 * `-1` → `["Negate", sym]`, otherwise `["Multiply", coeff, sym]`.
 */
function coeffTimesSymbol(coeff: number, sym: string): MathJsonExpression {
  if (coeff === 1) return sym;
  if (coeff === -1) return ['Negate', sym];
  return ['Multiply', coeff, sym];
}

/**
 * Split a raw additive sample into its non-numeric base and a numeric offset:
 * `m+n+15` → `{ base: ['Add','m','n'], offset: 15 }`, `m+n` →
 * `{ base: ['Add','m','n'], offset: 0 }`, a bare `p` → `{ base: 'p', offset: 0 }`.
 * Numeric terms (recognized by `signedMachineValue`) are summed into the
 * offset; the remaining terms form the base (collapsed to the single term when
 * only one remains). Returns `null` for a pure number (handled by the numeric
 * path) — i.e. when there is no non-numeric term.
 */
function extractBaseAndOffset(
  expr: MathJsonExpression
): { base: MathJsonExpression; offset: number } | null {
  if (operator(expr) === 'Add') {
    const baseTerms: MathJsonExpression[] = [];
    let offset = 0;
    for (const term of operands(expr)) {
      const v = signedMachineValue(term);
      if (v !== null) offset += v;
      else baseTerms.push(term);
    }
    if (baseTerms.length === 0) return null; // pure numeric → numeric path
    const base: MathJsonExpression =
      baseTerms.length === 1 ? baseTerms[0] : ['Add', ...baseTerms];
    return { base, offset };
  }
  // A non-additive, non-numeric sample is its own base (offset 0). A bare
  // number is handled by the numeric path, not here.
  if (signedMachineValue(expr) !== null) return null;
  return { base: expr, offset: 0 };
}

/** Reconstruct `base + offset` as raw MathJSON (the base itself when `offset`
 *  is 0), flattening into an existing leading `Add`. */
function addNumericOffset(
  base: MathJsonExpression,
  offset: number
): MathJsonExpression {
  if (offset === 0) return base;
  if (operator(base) === 'Add') return ['Add', ...operands(base), offset];
  return ['Add', base, offset];
}

/**
 * Infer a stepped range from samples that share a structurally identical
 * non-numeric additive base and differ only by a numeric offset:
 * `[m+n, m+n+15, ..., m+n+60]` → `Range(m+n, m+n+60, 15)` (the first sample may
 * be the bare base, i.e. offset 0). Requires the end anchor to be the same base
 * plus a numeric offset. Returns `null` (→ `List`) for any other shape —
 * differing bases, non-numeric offsets, or a non-arithmetic offset progression
 * — so only this narrow class is recognized (no general symbolic differencing).
 */
function tryInferAdditiveBaseRange(
  samples: readonly MathJsonExpression[],
  endExpr: MathJsonExpression,
  tol: number
): MathJsonExpression | null {
  const parts = samples.map(extractBaseAndOffset);
  if (parts.some((p) => p === null)) return null;
  const ps = parts as { base: MathJsonExpression; offset: number }[];

  // Every sample (and the end anchor) must share a structurally identical base.
  const baseKey = JSON.stringify(ps[0].base);
  if (ps.some((p) => JSON.stringify(p.base) !== baseKey)) return null;

  const endPart = extractBaseAndOffset(endExpr);
  if (endPart === null || JSON.stringify(endPart.base) !== baseKey) return null;

  // Offsets must form an arithmetic progression (step from the last two).
  const offsets = ps.map((p) => p.offset);
  const step = offsets[offsets.length - 1] - offsets[offsets.length - 2];
  if (Math.abs(step) < tol) return null;
  for (let i = 1; i < offsets.length; i++)
    if (Math.abs(offsets[i] - offsets[i - 1] - step) > tol) return null;

  return ['Range', addNumericOffset(ps[0].base, offsets[0]), endExpr, step];
}

/** A "List" expression can represent a collection of arbitrary elements,
 * or a system of equations.
 */
function serializeList(
  serializer: Serializer,
  expr: MathJsonExpression
): string {
  // Is it a system of equations?
  if (
    nops(expr) > 1 &&
    operands(expr).every((x) => {
      const op = operator(x);
      return isEquationOperator(op) || isInequalityOperator(op);
    })
  ) {
    return joinLatex([
      '\\begin{cases}',
      serializeOps('\\\\')(serializer, expr),
      '\\end{cases}',
    ]);
  }

  // Note: Avoid \\[ ... \\] because it is used for display math
  return joinLatex([
    '\\bigl\\lbrack',
    serializeOps(', ')(serializer, expr),
    '\\bigr\\rbrack',
  ]);
}
/**
 * The decimal digits of a number literal, as `[digits, exponent]`, with
 * value `digits × 10^exponent`; `null` if `expr` is not a finite decimal
 * literal. A machine number gives the digits of its shortest decimal
 * spelling, which reads back as the same machine number.
 */
function decimalLiteralDigits(
  expr: MathJsonExpression
): [bigint, number] | null {
  let text: string;
  if (typeof expr === 'number') {
    if (!Number.isFinite(expr)) return null;
    text = String(expr);
  } else if (
    typeof expr === 'object' &&
    expr !== null &&
    'num' in expr &&
    typeof expr.num === 'string'
  ) {
    text = expr.num;
  } else return null;
  const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text.trim());
  if (!m || (m[2] === '' && (m[3] ?? '') === '')) return null;
  const fraction = m[3] ?? '';
  const exponent = Number(m[4] ?? 0) - fraction.length;
  // The callers write out every digit of a sum, so a literal far from 1 is
  // not handled here: another spelling is used.
  if (Math.abs(exponent) > MAX_EXPANDED_EXPONENT) return null;
  const digits = BigInt((m[1] === '-' ? '-' : '') + (m[2] + fraction || '0'));
  return [digits, exponent];
}

/** The largest power of ten that `decimalLiteralDigits()` accepts. */
const MAX_EXPANDED_EXPONENT = 60;

/**
 * The exact sum of two decimal literals, as a decimal string, or `null` if
 * either one is not a decimal literal (see `decimalLiteralDigits()`).
 */
function exactDecimalSum(
  a: MathJsonExpression,
  b: MathJsonExpression
): string | null {
  // A machine number above 2^53 is not an exact integer: the parser reads
  // it as a float, and a step read back as a float difference does not
  // cancel. A machine sum above 2^53 is not exact either.
  const machine = typeof a === 'number' || typeof b === 'number';
  if (
    machine &&
    ((typeof a === 'number' && Math.abs(a) > Number.MAX_SAFE_INTEGER) ||
      (typeof b === 'number' && Math.abs(b) > Number.MAX_SAFE_INTEGER))
  )
    return null;
  const x = decimalLiteralDigits(a);
  const y = decimalLiteralDigits(b);
  if (x === null || y === null) return null;
  // The step is read back as `b − a`, which is a float when `b` or `a` is.
  // A float start with an exact step would give a float step: use another
  // spelling. Otherwise `b` is a float exactly when the step is.
  const floatStart = isFloatLiteral(a);
  const floatStep = isFloatLiteral(b);
  if (floatStart && !floatStep) return null;
  const exponent = Math.min(x[1], y[1]);
  // A sum of two numbers of very different sizes has as many digits as
  // their ratio: use another spelling instead.
  if (Math.max(x[1], y[1]) - exponent > 40) return null;
  const sum =
    x[0] * 10n ** BigInt(x[1] - exponent) +
    y[0] * 10n ** BigInt(y[1] - exponent);
  const negative = sum < 0n;
  let digits = (negative ? -sum : sum).toString();
  let result: string;
  if (exponent >= 0) result = digits + '0'.repeat(exponent);
  else {
    digits = digits.padStart(1 - exponent, '0');
    const point = digits.length + exponent;
    result = (digits.slice(0, point) + '.' + digits.slice(point)).replace(
      /\.?0+$/,
      ''
    );
  }
  if (machine && Math.abs(Number(result)) > Number.MAX_SAFE_INTEGER)
    return null;
  // A float keeps a fraction part, or it would be read back as an integer.
  if (floatStep && !result.includes('.')) result += '.0';
  return (negative ? '-' : '') + result;
}

/**
 * True if `expr` is a float literal, by the rule `serializeNumber()` writes
 * and the parser reads: a machine number that is not a safe integer, or a
 * number string with a fraction part or a negative exponent.
 */
function isFloatLiteral(expr: MathJsonExpression): boolean {
  if (typeof expr === 'number') return !Number.isSafeInteger(expr);
  if (
    typeof expr === 'object' &&
    expr !== null &&
    'num' in expr &&
    typeof expr.num === 'string'
  )
    return /\.|e-/i.test(expr.num);
  return false;
}

/** True if `expr` is an exact integer number literal (not a float with an
 * integer value: a float is not folded exactly when the step is read back,
 * see `exactDecimalSum()`). */
function isIntegerLiteral(expr: MathJsonExpression): boolean {
  return !isFloatLiteral(expr) && decimalLiteralDigits(expr) !== null;
}

/**
 * A range is a sequence of numbers, e.g. `1..10`.
 * Optionally, they may include a step, e.g. `1..3..10`.
 */
function parseRange(
  parser: Parser,
  lhs: MathJsonExpression | null,
  trailingDots = false
): MathJsonExpression | null {
  if (lhs === null) return null;

  const second = parser.parseExpression({ minPrec: 270 });
  if (second === null) {
    // A prose-ellipsis spelling (`\ldots`, `\dots`, `...`) with no right-hand
    // side is a trailing continuation ("the sequence goes on"), not a
    // malformed range: `a_3 \ldots` parses like `a_3, \ldots`. `Sequence`
    // splices into an enclosing comma sequence, so `a_1, a_2, a_3 \ldots`
    // yields the same Tuple as `a_1, a_2, a_3, \ldots`. This path only fires
    // where the parse previously produced an Error, so no valid input
    // changes meaning. The programmatic `..` operator keeps bailing.
    if (trailingDots)
      return ['Sequence', lhs, 'ContinuationPlaceholder'] as MathJsonExpression;
    // This was `1..`. Don't know what to do with it. Bail.
    return null;
  }

  // Since prose ellipses bind below implicit multiplication, the lhs can be
  // a whole juxtaposition chain. If that chain contains a `\text{…}` run
  // (e.g. `k \text{ und } a_1 a_2 \ldots a_n`), the ellipsis is prose — a
  // string can never be a Range endpoint — so keep it as a continuation:
  // the chain, a ContinuationPlaceholder, and the right-hand sample.
  if (
    trailingDots &&
    operator(lhs) === 'InvisibleOperator' &&
    operands(lhs).some((op) => stringValue(op) !== null)
  ) {
    return [
      'InvisibleOperator',
      ...operands(lhs),
      'ContinuationPlaceholder',
      second,
    ] as MathJsonExpression;
  }

  // The right-hand side ends with an ellipsis of its own: in
  // `a_1 a_2 \dots a_k \dots` it parsed to
  // `Sequence(a_k, ContinuationPlaceholder)` (the trailing-continuation
  // recovery above). A `Range` runs from a first term to a LAST term, and the
  // second ellipsis says there is no last term, so this is a sequence that
  // goes on: the left-hand side, a continuation, then the terms of the
  // right-hand side with their continuation. As a `Range` its upper bound was
  // that `Sequence`, a tuple where a number is expected, and the parse
  // carried an `incompatible-type` error.
  if (operator(second) === 'Sequence') {
    const rest = operands(second);
    if (symbol(rest[rest.length - 1]) === 'ContinuationPlaceholder')
      return [
        'Sequence',
        lhs,
        'ContinuationPlaceholder',
        ...rest,
      ] as MathJsonExpression;
  }

  // If we have 1..2..3, we have a range with a step, and second returned
  // ["Range", 2, 3]
  if (operator(second) === 'Range') {
    const step = operand(second, 1);
    const end = operand(second, 2);
    if (step && end) return ['Range', lhs, end, ['Subtract', step, lhs]];
    return null;
  }

  // Record the provenance: this range came from the `..`/ellipsis infix, so as
  // a trailing element of a bracket sample list it denotes a continuation (see
  // `continuationRanges` / `tryInferRangeFromElements`). An explicit
  // `\operatorname{Range}(…)` call never flows through here, so it is never
  // marked and stays a literal `List` element.
  const range: MathJsonExpression = ['Range', lhs, second];
  continuationRanges.add(range);
  return range;
}

export const DELIMITERS_SHORTHAND = {
  '(': '(',
  ')': ')',
  '[': '\\lbrack',
  ']': '\\rbrack',
  '\u27E6': '\\llbrack', // U+27E6 MATHEMATICAL LEFT WHITE SQUARE BRACKET
  '\u27E7': '\\rrbrack', // U+27E7 MATHEMATICAL RIGHT WHITE SQUARE BRACKET
  '{': '\\lbrace',
  '}': '\\rbrace',
  '<': '\\langle',
  '>': '\\rangle',
  // The parser has no reading of the Unicode angle brackets: a fence written
  // with the character itself is an `unexpected-token` error on re-parse.
  '⟨': '\\langle', // U+27E8 MATHEMATICAL LEFT ANGLE BRACKET
  '⟩': '\\rangle', // U+27E9 MATHEMATICAL RIGHT ANGLE BRACKET
  // '|': '\\vert',
  '‖': '\\Vert', // U+2016 DOUBLE VERTICAL LINE
  '\\': '\\backslash',
  '⌈': '\\lceil', // ⌈ U+2308 LEFT CEILING
  '⌉': '\\rceil', // U+2309 RIGHT CEILING
  '⌊': '\\lfloor', // ⌊ U+230A LEFT FLOOR
  '⌋': '\\rfloor', // ⌋ U+230B RIGHT FLOOR
  '⌜': '\\ulcorner', // ⌜ U+231C TOP LEFT CORNER
  '⌝': '\\urcorner', // ⌝ U+231D TOP RIGHT CORNER
  '⌞': '\\llcorner', // ⌞ U+231E BOTTOM LEFT CORNER
  '⌟': '\\lrcorner', // ⌟ U+231F BOTTOM RIGHT CORNER
  '⎰': '\\lmoustache', // U+23B0 UPPER LEFT OR LOWER RIGHT CURLY BRACKET SECTION
  '⎱': '\\rmoustache', // U+23B1 UPPER RIGHT OR LOWER LEFT CURLY BRACKET SECTION
  // '⎹': '', // U+23B9 DIVIDES
  // '⎾': '', // U+23BE RIGHT PARENTHESIS UPPER HOOK
  // '⎿': '', // U+23BF RIGHT PARENTHESIS LOWER HOOK
};

export function latexToDelimiterShorthand(s: string): string | undefined {
  for (const key in DELIMITERS_SHORTHAND)
    if (DELIMITERS_SHORTHAND[key as keyof typeof DELIMITERS_SHORTHAND] === s)
      return key;

  return undefined;
}

/**
 * True when a subscript index is an expression, but its LaTeX reads back as a
 * part of a compound symbol. A product of names and numbers is written with
 * adjacent tokens, so `Subscript(A, Multiply(m, n))` written `A_{mn}` reads back
 * as the symbol `A_mn`. A multiple of the imaginary unit is written with a
 * command, so `A_{\imaginaryI}` reads back as the symbol `A_ImaginaryUnit`. In
 * parentheses, each one reads back as written: `A_{(mn)}`.
 */
function indexReadsAsCompoundName(index: MathJsonExpression | null): boolean {
  const op = operator(index);
  if (op === 'Complex') return machineValue(operand(index, 1)) === 0;
  return (
    op === 'Multiply' &&
    operands(index).every(
      (x) =>
        symbol(x) !== null || isNumberExpression(x) || operator(x) === 'Complex'
    )
  );
}

/** Invert the index-binding call form for serialization: `["a_", sub]` →
 * `["Subscript", "a", sub]`, recursively, so an `IndexedSequence` term
 * serializes back to `a_n` notation. */
function lowerIndexedTerm(expr: MathJsonExpression | null): MathJsonExpression {
  if (expr === null) return 'Nothing';
  const op = operator(expr);
  if (!op) return expr; // atom (number or symbol)
  const args = operands(expr) ?? [];
  if (op.length > 1 && op.endsWith('_') && args.length === 1)
    return ['Subscript', op.slice(0, -1), lowerIndexedTerm(args[0])];
  return [op, ...args.map((a) => lowerIndexedTerm(a))];
}

/**
 * Prune `undeclared-symbol` diagnostics for the symbol names among a function
 * definition's parameters (`args`), collected since `checkpoint`. The
 * parameters are bound throughout the function body, so their references — in
 * the signature and the body — are not undeclared. Diagnostics-only.
 */
function pruneFunctionParams(
  parser: Parser,
  args: readonly MathJsonExpression[] | null,
  checkpoint: number
): void {
  if (!args || args.length === 0) return;
  const names: string[] = [];
  for (const a of args) {
    const s = symbol(a);
    if (s) names.push(s);
  }
  parser._pruneUndeclared(names, checkpoint);
}

/**
 * Parse the RHS of a function definition (`f(x, y) := body`) with the
 * parameters bound, at their DECLARED types, in a parser-local symbol table.
 *
 * The subscript-vs-index decision is made at PARSE time from what the parser
 * knows about the base symbol (see `parseSymbol`'s speculative subscript
 * absorption), so a parameter that `f`'s declared signature types as an indexed
 * collection has to be visible while its body is read. Without this,
 * `h(v) \coloneq v_1 + v_2` — with `h` declared `(list<real>) -> real` —
 * captured `v_1`/`v_2` as compound symbols unrelated to the parameter, and
 * every call silently computed with those free symbols instead of indexing.
 *
 * Only the types a declared signature supplies are bound. A parameter with no
 * known type is deliberately left alone: entering it in the symbol table would
 * make `resolveSymbol` report it as *declared*, which is a separate question
 * with its own (diagnostics and name-precedence) consequences.
 */
function parseFunctionDefinitionBody(
  parser: Parser,
  fn: string,
  args: readonly MathJsonExpression[] | null,
  until?: Readonly<Terminator>
): MathJsonExpression | null {
  // A statement block in parentheses (`f(x) \coloneq \left(j \coloneq x;
  // j\right)`) is the body itself, as for `x \mapsto \left(…\right)`: kept
  // as a `Delimiter`, it became a block inside the body's block.
  const parseBody = () => {
    const body = parser.parseExpression({ ...(until ?? {}), minPrec: 20 });
    if (
      operator(body) === 'Delimiter' &&
      nops(body) === 1 &&
      operator(operand(body, 1)) === 'Block'
    )
      return operand(body, 1);
    return body;
  };

  const sig = parser.resolveSymbol(fn)?.type.type;
  const sigArgs =
    sig !== undefined && typeof sig === 'object' && sig.kind === 'signature'
      ? [...(sig.args ?? []), ...(sig.optArgs ?? [])]
      : undefined;
  if (!args) return parseBody();
  parser.pushSymbolTable();
  try {
    // A definition's parameters and recursive head shadow ambient names even
    // when no parameter type has been inferred yet.
    if (!args.some((arg) => symbol(arg) === fn))
      parser.addSymbol(fn, 'function');
    for (let i = 0; i < args.length; i++) {
      const name = symbol(args[i]);
      if (!name) continue;
      const type = sigArgs?.[i]?.type;
      parser.addSymbol(
        name,
        type === undefined ? 'value' : new BoxedType(type)
      );
    }
    return parseBody();
  } finally {
    parser.popSymbolTable();
  }
}

/**
 * The `Assign`s written with `\coloneq` (or `:=`). In a block, such an
 * assignment also declares its name as a local (see
 * `buildBlockFromSequence()`). The function spelling, `\mathrm{Assign}(k, v)`
 * (or `\operatorname{Assign}(k, v)`), is not marked: it is only the
 * assignment, which changes a `k` outside the block when there is one.
 */
const INFIX_ASSIGNS = new WeakSet<object>();

/**
 * The environments that `parseCasesEnvironment()` reads (the `cases`,
 * `dcases` and `rcases` entries below): two or more single-column rows
 * make a `Block`, so an assignment row gets a second reading as a block
 * local (`parseAssignStatement()`).
 */
const CASES_ENVIRONMENTS = new Set(['cases', 'dcases', 'rcases']);

/**
 * The code of the error for an assignment to a list element that is not a
 * rebinding of a variable: a string index (`d["x"] \coloneq v`), a target
 * whose list is not a symbol, the subscript spelling outside a block
 * (`n_{1} \coloneq v`, `elementTarget()`), and an element target in a `let`
 * statement or in a `where` item, which declare a new name
 * (`parseAssignStatement()`).
 */
const ASSIGNMENT_TO_LIST_ELEMENT = 'assignment-to-list-element';

/**
 * The assignments to a list element that `parseAssignStatement()` reads as a
 * rebinding, `L[k] \coloneq v` as `Assign(L, ReplaceAt(L, k, v))`, each with
 * the error `assignment-to-list-element` over the same tokens. A `let`
 * statement and a `where` item give this error instead of the assignment:
 * they declare a new local `L`, and `ReplaceAt(L, k, v)` would then read
 * that local before it has a value. These assignments are not in
 * `INFIX_ASSIGNS`, so a block does not declare `L` as a new local: the
 * assignment changes the `L` that is in scope.
 */
const ELEMENT_ASSIGNS = new WeakMap<object, MathJsonExpression>();

/**
 * The error that a `let` statement or a `where` item gives for an assignment
 * to a list element (`ELEMENT_ASSIGNS`), or `null` for any other expression.
 */
function elementAssignError(
  expr: MathJsonExpression
): MathJsonExpression | null {
  const node = undecorated(expr);
  if (typeof node !== 'object' || node === null) return null;
  return ELEMENT_ASSIGNS.get(node) ?? null;
}

/**
 * The list and the positions of an element target: `L` and `[k]` for
 * `At(L, k)`, `M` and `[j, i]` for `At(M, j, i)` and for the nested
 * `At(At(M, j), i)`. Gives `null` when the target is not an `At`, when the
 * list is not a symbol, or when a position is a string: the LaTeX syntax
 * writes no entry of a dictionary (the Epsil `d["k"] = v` does).
 *
 * A subscript on a list (`n_{1}`, which reads as `At(n, 1)` when `n` is a
 * list) is the name `n_1` of a local in a block (Tycho row 410,
 * `Parser.binderSymbol()`). So a subscript is never flattened into the
 * positions of its list. When `local` is true (a statement of a block), the
 * subscript is the list `n_1`: `n_{1}[1] \coloneq 9` is
 * `Assign(n_1, ReplaceAt(n_1, 1, 9))`. Otherwise the target is `null`: at the
 * top level, `n_{1}` is not a variable that the program can assign, and the
 * whole target `n_{1} \coloneq v` (or `a_n \coloneq n^2`, the spelling of a
 * sequence definition) must not change the list `n`.
 */
function elementTarget(
  parser: Parser,
  lhs: MathJsonExpression | null,
  local: boolean
): { list: string; positions: MathJsonExpression[] } | null {
  if (operator(lhs) !== 'At' || nops(lhs) < 2) return null;
  if (symbol(lhs) === null && parser.binderSymbol(lhs) !== null) return null;
  const base = operand(lhs, 1);
  const positions = operands(lhs).slice(1);
  if (positions.some((x) => stringValue(x) !== null)) return null;
  const list =
    symbol(base) ?? (local && base !== null ? parser.binderSymbol(base) : null);
  if (list !== null) return { list, positions: [...positions] };
  const inner = elementTarget(parser, base, local);
  if (inner === null) return null;
  return { list: inner.list, positions: [...inner.positions, ...positions] };
}

/**
 * The rebinding `Assign(L, ReplaceAt(L, …positions, rhs))` for the element
 * target `target`, recorded in `ELEMENT_ASSIGNS` with the error over the
 * tokens from `start` to the current position. Lists have value semantics:
 * the assignment gives `L` a new list, and another variable that holds the
 * old list (`A \coloneq L` before) keeps it.
 *
 * The evaluate handler of `Assign` refuses a rebinding that cannot give a
 * list (an out-of-range position, a target that is not a list), and the
 * variable keeps its value (`elementRebindingRefusal()` in
 * `library/core.ts`).
 *
 * A list that is a function of the library (`N[1] \coloneq 5`) gives the error
 * `assignment-to-library-function`: the rebinding would replace the function.
 * A value of the right side that is an assignment (`L[k] \coloneq a \coloneq
 * 5`) is the error `chained-assignment`, as for a symbol target
 * (`parseAssign()`).
 */
function elementAssignment(
  parser: Parser,
  target: { list: string; positions: MathJsonExpression[] },
  rhs: MathJsonExpression,
  start: number
): MathJsonExpression {
  if (parser.isLibraryFunction(target.list))
    return assignmentToLibraryFunction(parser, target.list, start);
  if (operator(rhs) === 'Assign') rhs = ['Error', "'chained-assignment'"];
  const result: MathJsonExpression = [
    'Assign',
    target.list,
    ['ReplaceAt', target.list, ...target.positions, rhs],
  ];
  ELEMENT_ASSIGNS.set(
    result as object,
    assignmentToListElement(parser, target.positions[0] ?? null, start)
  );
  return result;
}

/**
 * The error of an assignment to a list element, over the tokens from `start`
 * to the current position. The detail of the error is the operator to use:
 * `ReplaceAt` gives a new list with the element replaced. A string index has
 * no such detail, because `ReplaceAt` refuses a string index.
 */
function assignmentToListElement(
  parser: Parser,
  index: MathJsonExpression | null,
  start: number
): MathJsonExpression {
  return parser.error(
    stringValue(index) !== null
      ? [ASSIGNMENT_TO_LIST_ELEMENT]
      : [ASSIGNMENT_TO_LIST_ELEMENT, { str: 'ReplaceAt' }],
    start
  );
}

/**
 * Reads the right side of an assignment to the list element `target` (an
 * `At`), and gives the rebinding of the list (`elementAssignment()`). A target
 * that `elementTarget()` does not accept gives the error of an assignment to a
 * list element, over the right side too. With no right side, gives `null`.
 */
function parseAssignmentToListElement(
  parser: Parser,
  target: MathJsonExpression,
  start: number,
  until?: Readonly<Terminator>
): MathJsonExpression | null {
  const rhs = parser.parseExpression({ ...(until ?? {}), minPrec: 20 });
  if (rhs === null) return null;
  // A statement of a block: in a local-binding context (a statement after a
  // `;`, a `where` item), or the first statement of a `;` block, which a `;`
  // follows. A subscript in the target is then the name of a local
  // (`elementTarget()`). A row of a `cases` environment gets both readings,
  // as for the target `n_{0}` (`parseAssignStatement()`).
  const end = parser.index;
  parser.skipSpace();
  const local = (until?.minPrec ?? 0) >= 19 || parser.peek === ';';
  parser.index = end;
  const element = elementTarget(parser, target, local);
  const result =
    element !== null
      ? elementAssignment(parser, element, rhs, start)
      : assignmentToListElement(parser, operand(target, 2), start);
  if (!local && CASES_ENVIRONMENTS.has(parser.environmentName?.() ?? '')) {
    const blockElement = elementTarget(parser, target, true);
    if (blockElement !== null)
      parser._recordBlockRowAlternative?.(
        result,
        elementAssignment(parser, blockElement, rhs, start)
      );
  }
  return result;
}

/**
 * The code of the error for an assignment whose target is a function of the
 * library: `a+b \coloneq v`, `\sin(x) \coloneq v`,
 * `\operatorname{First} \coloneq x \mapsto v` (`parseAssignStatement()`).
 * Such an assignment would replace the library function, so that a later
 * `1+2` calls the new definition. The detail of the error is the name of the
 * function. A program that replaces a library function on purpose declares the
 * name first, with `ce.declare()`.
 */
const ASSIGNMENT_TO_LIBRARY_FUNCTION = 'assignment-to-library-function';

/**
 * The error of an assignment to the library function `fn`, over the tokens from
 * `start` to the current position.
 */
function assignmentToLibraryFunction(
  parser: Parser,
  fn: string,
  start: number
): MathJsonExpression {
  return parser.error([ASSIGNMENT_TO_LIBRARY_FUNCTION, { str: fn }], start);
}

/**
 * Reads the right side of an assignment to a library function, so that it is
 * part of the one error, and gives this error. With no right side, gives `null`.
 */
function parseAssignmentToLibraryFunction(
  parser: Parser,
  fn: string,
  start: number,
  until?: Readonly<Terminator>
): MathJsonExpression | null {
  const rhs = parser.parseExpression({ ...(until ?? {}), minPrec: 20 });
  if (rhs === null) return null;
  return assignmentToLibraryFunction(parser, fn, start);
}

/**
 * The name `f_1` that `Subscript(f, 1)` spells: a symbol base, with a
 * subscript that is a symbol, a string or an integer that is not negative.
 * `null` for any other expression.
 */
function joinedSubscriptName(expr: MathJsonExpression | null): string | null {
  if (operator(expr) !== 'Subscript' || nops(expr) !== 2) return null;
  const base = symbol(operand(expr, 1));
  if (base === null) return null;
  const sub = operand(expr, 2);
  const value = machineValue(sub);
  const part =
    symbol(sub) ??
    stringValue(sub) ??
    (value !== null && Number.isInteger(value) && value >= 0
      ? String(value)
      : null);
  return part === null || part === '' ? null : `${base}_${part}`;
}

/**
 * True when `sub`, the subscript of an assignment target, is the index of one
 * term: an integer literal (`N_0 \coloneq 1`), or a list of integer literals
 * (`N_{0,0} \coloneq 1`). The evaluation of such an assignment defines the
 * name `N_0`, or records a term of a sequence `N` of the scope or of a
 * multi-index sequence (`assignSteps()` in `library/core.ts`). Neither
 * replaces a library function `N`; a recurrence is the assignment that
 * `parseAssignStatement()` refuses.
 *
 * A negative index (`N_{-1}`) is read as `Negate(1)`, which is not a literal.
 */
function isSequenceTermIndex(sub: MathJsonExpression | null): boolean {
  const isInteger = (x: MathJsonExpression | null): boolean => {
    const value = machineValue(x);
    return value !== null && Number.isInteger(value);
  };
  // The indices of `N_{0,0}` are a `Sequence`, in a `Delimiter` or not.
  const indices = operator(sub) === 'Delimiter' ? operand(sub, 1) : sub;
  if (operator(indices) === 'Sequence')
    return nops(indices) > 0 && operands(indices).every(isInteger);
  return isInteger(sub);
}

/**
 * True when the right side of an assignment to a symbol is a function: a
 * literal (`x \mapsto 5`), or a symbol whose type is a function, with or without
 * parentheses. A value that is not a function does not replace a library
 * function of the same name: after `N \coloneq 5`, `N(1/3)` still calls the
 * library function.
 *
 * The parser does not know the value of any other expression, so an expression
 * that gives a function when it is evaluated (`\mathrm{If}(c, x \mapsto 5,
 * x \mapsto 6)`, or a call of a function that returns a function) is not
 * recognized, and the assignment replaces the library function.
 */
function isFunctionValue(
  parser: Parser,
  rhs: MathJsonExpression | null
): boolean {
  if (operator(rhs) === 'Delimiter')
    return isFunctionValue(parser, operand(rhs, 1));
  if (operator(rhs) === 'Function') return true;
  const name = symbol(rhs);
  return (
    name !== null && !!parser.resolveSymbol(name)?.type.matches('function')
  );
}

/**
 * True for the error of an assignment to a list element or to a library
 * function. A `let` statement and an item of a `where` clause keep this error:
 * they decline any other statement that is not a binding, and the operators
 * read after such a decline give an error that names neither the cause nor the
 * remedy.
 */
function isAssignmentTargetError(expr: MathJsonExpression): boolean {
  if (operator(expr) !== 'Error') return false;
  const code = stringValue(operand(operand(expr, 1), 1));
  return (
    code === ASSIGNMENT_TO_LIST_ELEMENT ||
    code === ASSIGNMENT_TO_LIBRARY_FUNCTION
  );
}

function parseAssign(
  parser: Parser,
  lhs: MathJsonExpression,
  until?: Readonly<Terminator>
): MathJsonExpression | null {
  let result = parseAssignStatement(parser, lhs, until);
  // An assignment is a statement, not a value, so a chained assignment
  // `a \coloneq b \coloneq 3` is a syntax error, as in Epsil: write two
  // statements, `b \coloneq 3; a \coloneq b`.
  if (
    operator(result) === 'Assign' &&
    operator(operand(result, 2)) === 'Assign'
  )
    result = [
      'Assign',
      operand(result, 1)!,
      ['Error', "'chained-assignment'"],
    ] as MathJsonExpression;
  if (result !== null && typeof result === 'object') {
    // An assignment to a list element changes the list in scope, and does not
    // declare a local (`ELEMENT_ASSIGNS`).
    if (!ELEMENT_ASSIGNS.has(result)) INFIX_ASSIGNS.add(result);
    // The recorded local reading of a `cases` row is the same `\coloneq`
    // statement: marked too, so that the block declares its local.
    const local = parser.blockRowAlternative?.(result);
    if (
      local !== null &&
      typeof local === 'object' &&
      !ELEMENT_ASSIGNS.has(local)
    )
      INFIX_ASSIGNS.add(local);
  }
  return result;
}

/**
 * The reading of an assignment that is the declaration of a local (`local`)
 * when it is a statement of a block, and an error (`topLevel()`) otherwise.
 * The caller has read the right side, and is not in a local-binding context
 * (a statement after a `;`, a `where` item).
 *
 * When a `;` follows, the assignment is the first statement of a `;` block,
 * which is read before the `;`: the result is `local`. Otherwise the result
 * is the error. A row of a `cases` environment is read before the parser
 * knows that the environment is a block, so the error of such a row records
 * `local` as its second reading (`Parser.blockRowAlternative()`), and
 * `parseCasesEnvironment()` takes that reading when the rows make a block.
 */
function statementOrTopLevel(
  parser: Parser,
  local: MathJsonExpression,
  topLevel: () => MathJsonExpression
): MathJsonExpression {
  const end = parser.index;
  parser.skipSpace();
  const firstOfBlock = parser.peek === ';';
  parser.index = end;
  if (firstOfBlock) return local;
  const error = topLevel();
  if (CASES_ENVIRONMENTS.has(parser.environmentName?.() ?? ''))
    parser._recordBlockRowAlternative?.(error, local);
  return error;
}

function parseAssignStatement(
  parser: Parser,
  lhs: MathJsonExpression,
  until?: Readonly<Terminator>
): MathJsonExpression | null {
  // Diagnostics: for the function-definition forms (`f(x) := …`), the
  // parameters are the (already-parsed) left operand and are bound throughout
  // the body. Capture the operand checkpoint now — before the rhs
  // `parseExpression` calls below re-point it — so the parameter references (in
  // both the LHS signature and the RHS body) can be pruned. See `\mapsto`.
  const paramDiagCp = parser.operandDiagnosticCheckpoint;
  // The token where the target starts, for an error over the whole assignment.
  // The parse of the right side moves `operandStartIndex` too.
  const lhsStart = parser.operandStartIndex;

  // In local-binding contexts (`;` blocks and `where` bindings), keep
  // simple subscripted names as compound symbols (e.g. `r_1`).
  const isLocalBindingContext = (until?.minPrec ?? 0) >= 19;

  // A target spelled as a subscript on an indexed collection (`n_{0}` when
  // `n` is a list, read as `At(n, 0)`) is the joined name `n_0` of a new
  // local when the assignment is a statement of a block: in a local-binding
  // context (a `where` binding, a statement after a `;`), or when a `;`
  // follows the assignment (the first statement of a `;` block, which is
  // read before the `;`). `buildBlockFromSequence()` makes the local `n_0`
  // from the `Subscript(n, 0)` target that step 0 below gives.
  // Otherwise the target is not converted: at the top level,
  // `Assign(Subscript(n, 0), 3)` is a term of a sequence definition on the
  // list `n`, which evaluates to `Nothing` and does not change `n`. A target
  // that is not a symbol is read here only when it is an `At`. A subscript
  // on a function (`f_3`) has a binder name too (`Parser.binderSymbol()`),
  // but it keeps its `Subscript` target: at the top level, the evaluation
  // gives the error `assignment-to-function-value` (`library/core.ts`), and
  // in a block, step 0 below makes the local `f_3`. The top-level reading
  // of an `At` is always the error `assignment-to-list-element`, and the
  // user sees that nothing was assigned: the subscript spelling is the name
  // of a local, and it does not change the list `n` (`elementTarget()`). The
  // bracket spelling `n[1] \coloneq 3` changes it. The local reading has
  // already read the right side.
  //
  // A row of a `cases` environment (`dcases`, `rcases` too) is read before
  // the parser knows whether the environment is a block: two or more
  // single-column rows make a `Block` (`parseCasesEnvironment()`), one row
  // or a row with a condition make a `Which`. So such a row gets BOTH
  // readings: the top-level one is returned, and the local one is recorded
  // beside it (`Parser.blockRowAlternative()`); the block branch swaps the
  // local reading in, for the first row, a middle row and the last row
  // alike, and a `Which` keeps the top-level one.
  const binderTarget =
    operator(lhs) === 'At' ? (parser.binderSymbol(lhs) ?? null) : null;
  if (binderTarget !== null) {
    if (isLocalBindingContext) lhs = binderTarget;
    else {
      const local = parseAssignStatement(parser, binderTarget, until);
      if (local === null) return null;
      return statementOrTopLevel(parser, local, () =>
        assignmentToListElement(parser, operand(lhs, 2), lhsStart)
      );
    }
  }

  //
  // 0/ Compound symbols: "r_1" or "a_n"
  // If the base is a known indexed collection, decompose back to Subscript
  // for sequence definitions. Otherwise keep as a compound symbol for
  // simple variable assignment (e.g. in semicolon blocks).
  //
  const lhsSymbol = symbol(lhs);
  if (lhsSymbol && lhsSymbol.includes('_')) {
    const underscoreIndex = lhsSymbol.indexOf('_');
    const baseName = lhsSymbol.substring(0, underscoreIndex);
    const subscriptStr = lhsSymbol.substring(underscoreIndex + 1);
    const subscriptNum = parseInt(subscriptStr, 10);
    const subscript: MathJsonExpression =
      !isNaN(subscriptNum) && String(subscriptNum) === subscriptStr
        ? subscriptNum
        : subscriptStr;

    const simpleSequenceLikeSubscript =
      subscript !== '' &&
      (typeof subscript === 'number' ||
        (typeof subscript === 'string' && subscript.length === 1));

    if (
      parser
        .resolveSymbol(baseName, 'indexed-base')
        ?.type.matches('indexed_collection<any>') ||
      (!isLocalBindingContext && simpleSequenceLikeSubscript)
    ) {
      // Base is a collection, or this is a top-level sequence-like assignment
      lhs = ['Subscript', baseName, subscript];
    }
    // Otherwise keep lhs as the compound symbol (e.g. "r_1")
  }

  //
  // 1/ f(x,y) := ...
  //
  if (
    operator(lhs) === 'InvisibleOperator' &&
    nops(lhs) === 2 &&
    operator(operand(lhs, 2)) === 'Delimiter'
  ) {
    // We have an assignment of the form `f(x,y) := ...`
    const fn = symbol(operand(lhs, 1));
    if (!fn) return null;

    const delimBody = operand(operand(lhs, 2), 1);
    let args: MathJsonExpression[] = [];
    if (operator(delimBody) === 'Sequence') args = [...operands(delimBody)];
    else if (delimBody) args = [delimBody!];
    // `\operatorname{At} (L, k)`, with a space or a group before the
    // parenthesis, is the same target as the `At` of step 3 below.
    if (fn === 'At')
      return parseAssignmentToListElement(
        parser,
        ['At', ...args],
        lhsStart,
        until
      );
    // `\operatorname{First} (L)` and `N(x)`: a library function, read as a
    // juxtaposition of its name and a parenthesis.
    if (parser.isLibraryFunction(fn))
      return parseAssignmentToLibraryFunction(parser, fn, lhsStart, until);
    // A parameter spelled as a subscript on an indexed collection (`n_{0}`
    // when `n` is a list) is the new name `n_0`: the body is read with it
    // declared.
    args = args.map((arg) =>
      symbol(arg) === null ? (parser.binderSymbol(arg) ?? arg) : arg
    );

    const rhs = parseFunctionDefinitionBody(parser, fn, args, until);
    if (rhs === null) return null;

    pruneFunctionParams(parser, args, paramDiagCp);
    // The `f(x)` LHS was parsed as a neutral juxtaposition (code 2 emitted for
    // the head `f`) and, since `f` had no prior declaration, an
    // `undeclared-symbol` for `f`. This is a definition, not a multiplication or
    // an undeclared reference — the construct declares `f` — so drop both
    // false positives for the head.
    parser._pruneJuxtaposition(fn, paramDiagCp);
    parser._pruneUndeclared([fn], paramDiagCp);
    return ['Assign', fn, ['Function', rhs, ...(args ?? [])]];
  }

  //
  // 2/ f_n := ... (Subscript form — base is a collection or sequence)
  //
  if (operator(lhs) === 'Subscript' && symbol(operand(lhs, 1))) {
    const fn = symbol(operand(lhs, 1))!;

    // In local-binding contexts, if the base is NOT a known collection,
    // treat simple subscripted names as compound symbols for assignment.
    if (
      !parser
        .resolveSymbol(fn, 'indexed-base')
        ?.type.matches('indexed_collection<any>')
    ) {
      const sub = operand(lhs, 2);
      const subStr =
        (sub !== null && typeof sub === 'string' ? sub : undefined) ??
        (sub !== null && typeof sub === 'number' ? String(sub) : undefined);
      if (subStr && isLocalBindingContext) {
        // Convert to simple symbol assignment: r_1 := expr
        const rhs = parser.parseExpression({ ...(until ?? {}), minPrec: 20 });
        if (rhs === null) return null;
        return ['Assign', fn + '_' + subStr, rhs];
      }
    }

    const rhs = parser.parseExpression({ ...(until ?? {}), minPrec: 20 });
    if (rhs === null) return null;

    // The `Subscript` target is kept for every subscript: a string
    // (`f_\mathrm{max}`), a symbol (`f_n`), an integer (`f_0`) or an
    // expression (`f_{n+1}`). The evaluate handler of `Assign` decides from the
    // subscript and from the right side whether the assignment is a function
    // definition, a term of a sequence or the recurrence of a sequence.
    const definition: MathJsonExpression = ['Assign', lhs, rhs];

    // The evaluation of a definition on a library function (`N_n \coloneq
    // n+1`) would replace that function: a symbol subscript defines the
    // function `N` or the recurrence of a sequence `N`, and a complete sequence
    // gives `N` a new definition. Three targets do not replace it. The first
    // is a term of a sequence (`isSequenceTermIndex()`). The second is a
    // subscript that is a string (`N _{\text{max}}`, with a space before the
    // `_`): the evaluation assigns the variable `N_max`. The third is a target
    // whose joined name (`N_n`) is declared: the evaluation then assigns that
    // name, not the base `N`.
    const sub = operand(lhs, 2);
    if (
      !parser.isLibraryFunction(fn) ||
      isSequenceTermIndex(sub) ||
      stringValue(sub) !== null
    )
      return definition;
    const index = symbol(sub);
    const joinedName = index !== null ? `${fn}_${index}` : null;
    if (joinedName === null)
      return assignmentToLibraryFunction(parser, fn, lhsStart);
    if (parser.resolveSymbol(joinedName) !== undefined) return definition;

    // A target that is a name (`N_n`) declares a local of this name when the
    // assignment is a statement of a block. For a statement after a `;` and
    // for a `where` item, the code above already returned the assignment to
    // the joined name. The first statement of a `;` block and a row of a
    // `cases` environment get the two readings (`statementOrTopLevel()`).
    return statementOrTopLevel(parser, ['Assign', joinedName, rhs], () =>
      assignmentToLibraryFunction(parser, fn, lhsStart)
    );
  }

  //
  // 3/ L[k] := ... : the rebinding `L := ReplaceAt(L, k, ...)`
  //
  // A target that is `At` here is `L[k]`, `M[i, j]` or
  // `\operatorname{At}(L, k)`. Read as `head(args) := value` below, it would
  // define a function named `At`, which replaces the library function: `L[2]`
  // would give `[5, 5, 5]`, with no error when the index is a symbol.
  if (operator(lhs) === 'At')
    return parseAssignmentToListElement(parser, lhs, lhsStart, until);

  // A call whose head is a subscripted name that the symbol parser did not
  // join, because its base is a function (`f_1(x) := 3x` after `f(x) :=
  // x^2`, `absorbSymbolSubscripts()`), defines the function of the joined
  // name `f_1`: a definition names a function, and does not call `f`.
  if (operator(lhs) === 'Apply') {
    const name = joinedSubscriptName(operand(lhs, 1));
    if (name !== null) lhs = [name, ...operands(lhs).slice(1)];
  }

  // If this is a previously defined function, the lhs might be a
  // function application, i.e. `f(x) := ...`
  const fn = operator(formulaOfVariable(lhs) ?? lhs);
  if (fn) {
    // A target from an operator notation (`a+b`, `x^2`, `\frac{a}{b}`) or a
    // call of a library function (`\sin(x)`) would define the library function,
    // for every later use of the notation. The head `Error` is a target that
    // did not parse: it keeps its own error.
    if (fn !== 'Error' && parser.isLibraryFunction(fn))
      return parseAssignmentToLibraryFunction(parser, fn, lhsStart, until);
    if (fn === 'Subscript' || fn === 'Superscript') {
      // We have f_n := or f^n := ...
    }
    // A parameter spelled as a subscript on an indexed collection is the
    // joined name, as in the `f(x,y) := ...` form above.
    const args = operands(lhs).map((arg) =>
      symbol(arg) === null ? (parser.binderSymbol(arg) ?? arg) : arg
    );
    const rhs = parseFunctionDefinitionBody(parser, fn, args, until);
    if (rhs === null) return null;

    pruneFunctionParams(parser, args, paramDiagCp);
    // Same as the InvisibleOperator form above: the consumed application-shaped
    // head is a definition target, so drop any spurious code-2 / undeclared
    // diagnostics for it.
    parser._pruneJuxtaposition(fn, paramDiagCp);
    parser._pruneUndeclared([fn], paramDiagCp);
    return ['Assign', fn, ['Function', rhs, ...args]];
  }

  if (!symbol(lhs)) return null;

  const rhs = parser.parseExpression({ ...(until ?? {}), minPrec: 20 });
  if (rhs === null) return null;

  if (isFunctionValue(parser, rhs) && parser.isLibraryFunction(symbol(lhs)!))
    return assignmentToLibraryFunction(parser, symbol(lhs)!, lhsStart);

  return ['Assign', lhs, rhs];
}

/** Parse a \begin{cases}...\end{cases} expression.
 *
 * This could be a "Which" expression, i.e. a sequence of conditions and values
 * or a system of equations (a "List" of equations or inequalities).
 *
 */
function parseCasesEnvironment(parser: Parser): MathJsonExpression | null {
  const rows: MathJsonExpression[][] | null = parser.parseTabular();
  if (!rows) return ['List'];

  //
  // 1/ Is it a system of equations?
  //
  // Single column with an equality or inequality
  //
  if (
    rows.every((row) => {
      if (row.length !== 1) return false;
      const op = operator(row[0]);
      return isInequalityOperator(op) || isEquationOperator(op);
    })
  ) {
    return ['List', ...rows.map((row) => row[0])];
  }

  //
  // 2/ Is it a `Block` (a statement list)?
  //
  // Two or more rows, none of them with a condition column. Read as a
  // `Which`, every row's condition would be `True`, so all rows after the
  // first would be dead branches (`Which` takes the first true condition) —
  // a degenerate reading with no use. It is repurposed (2026-08-12 ruling) as
  // the round-trip spelling of a multi-statement `Block` with no `Assign`,
  // which has no faithful `;`-list spelling (`s+1; s+2` re-parses as a
  // `Tuple`). See the `Block` serializer.
  //
  // Not repurposed: a SINGLE single-column row keeps its `Which(True, e)`
  // reading (value-equivalent, and a plausible authored spelling), and any
  // environment with a `&` in any row stays a `Which` — including the mixed
  // pattern where a bare "otherwise" row sits among two-column rows.
  //
  // The rows are the statements of a block, read as in a `;` list: a
  // `\coloneq` row declares a local and a `let` row is spliced in (see
  // `buildBlockFromSequence()`). A row whose target is a subscript on an
  // indexed collection (`n_{0}\coloneq 3` with `n` a list) was read as a
  // top-level assignment, since the rows are read before the environment is
  // known to be a block; its recorded second reading, the declaration of
  // the local `n_0`, replaces it here (`parseAssignStatement()`).
  if (rows.length >= 2 && rows.every((row) => row.length === 1))
    return buildBlockFromSequence(
      rows.map((row) => parser.blockRowAlternative?.(row[0]) ?? row[0]),
      parser
    );

  //
  // 3/ It's a "Which" expression
  //
  // Each row must have 1 or 2 elements:
  // - 1 element: the default value
  // - 2 elements: the condition and the value

  // Note: return `True` for the condition, because it must be present
  // as the second element of the Tuple. Return an empty sequence for the
  // value, because it is optional
  const result: MathJsonExpression[] = [];
  for (const row of rows) {
    if (row.length === 1) {
      result.push('True');
      result.push(row[0]);
    } else if (row.length === 2) {
      // A row whose two cells are empty (`x & x > 0 \\ &`) is not a clause:
      // the piecewise has no default, as when the row is not written.
      if (row[0] === 'Nothing' && row[1] === 'Nothing') continue;
      const s = stringValue(row[1]);
      // A text cell (`otherwise`, `else`) is the default clause. So is an
      // empty condition cell — a row written `3x^2 & \\` with a trailing
      // `&` — which the tabular parser hands over as `Nothing`. `Nothing` is
      // not a boolean, so a row that keeps it gives `Which` a condition that
      // never holds, and boxing reports an `incompatible-type` error. Map it
      // to `True`, the default clause the notation means.
      const cond = s
        ? null
        : withoutTrailingComma(withoutTextAnnotations(row[1]));
      result.push(cond === null || cond === 'Nothing' ? 'True' : cond);
      result.push(row[0]);
    }
  }
  return ['Which', ...result];
}

/**
 * The condition cell `cond` of a piecewise row without its text annotations.
 * An annotation (`\text{if }`, `\text{ (strict)}`, `x > 0, \text{strict}`)
 * is a string juxtaposed with math, that is a string operand of an
 * `InvisibleOperator`, or a string item of the comma list of the cell, that
 * is of the `Sequence` of a cell `Delimiter` with the separator `,`: it is
 * removed. A string operand of any other operator is a value and is kept,
 * so `m = \text{cubic}` keeps the right operand of its `Equal`, and
 * `f(\text{a}, x) > 0` keeps the first argument of `f`.
 */
function withoutTextAnnotations(cond: MathJsonExpression): MathJsonExpression {
  const body = operand(cond, 1);
  if (
    operator(cond) === 'Delimiter' &&
    operator(body) === 'Sequence' &&
    stringValue(operand(cond, 2)) === ','
  )
    return [
      'Delimiter',
      withoutAnnotationOperands(body!, true),
      ...operands(cond).slice(1),
    ];
  return withoutAnnotationOperands(cond, false);
}

function withoutAnnotationOperands(
  expr: MathJsonExpression,
  commaList: boolean
): MathJsonExpression {
  const h = operator(expr);
  if (!h) return expr;
  const ops = operands(expr);
  return [
    h,
    ...(commaList || h === 'InvisibleOperator'
      ? ops.filter((x) => stringValue(x) === null)
      : ops
    ).map((x) => withoutAnnotationOperands(x, false)),
  ];
}

/**
 * The condition cell `cond` of a piecewise row without a trailing comma: a
 * cell written `x > 0,` parses as a sequence of one element, which is read
 * as that element (`x > 0`). Any other cell is returned as it is.
 */
function withoutTrailingComma(
  cond: MathJsonExpression | null
): MathJsonExpression | null {
  if (cond === null || operator(cond) !== 'Delimiter') return cond;
  const body = operand(cond, 1);
  if (operator(body) !== 'Sequence' || nops(body) !== 1) return cond;
  const delim = operand(cond, 2);
  if (delim !== null && stringValue(delim) !== ',') return cond;
  return operand(body, 1);
}

/**
 * Relational LaTeX tokens that, when they immediately follow an `&` alignment
 * marker (`x &= y`), split a relation from its left-hand side. Mapped to the
 * corresponding MathJSON head so the row can be reassembled into a single
 * relation. Restricted to equation/inequality operators — the ones that make a
 * row of an alignment environment a member of a *system*.
 */
const ALIGNED_RELATION_TOKENS: Record<string, string> = {
  '=': 'Equal',
  '\\ne': 'NotEqual',
  '\\neq': 'NotEqual',
  '<': 'Less',
  '\\lt': 'Less',
  '>': 'Greater',
  '\\gt': 'Greater',
  '\\le': 'LessEqual',
  '\\leq': 'LessEqual',
  '\\ge': 'GreaterEqual',
  '\\geq': 'GreaterEqual',
};

function atAlignedRowEnd(parser: Parser): boolean {
  return parser.atBoundary || parser.peek === '\\\\' || parser.peek === '\\cr';
}

/**
 * Parse a single row of an alignment environment into one expression. `&` is an
 * alignment marker (not a column separator), so it is transparent: `x &= y`
 * becomes the single relation `x = y` by reattaching the accumulated left-hand
 * side `x` when a relational operator follows the `&`. A lone trailing sentence
 * punctuation (`,` `.` `;`, e.g. `... = 0,`) is dropped.
 */
function parseAlignedRow(parser: Parser): MathJsonExpression | null {
  // Stop a segment at `&`, a row break, or trailing sentence punctuation. The
  // condition is only consulted at the top level of the expression, so commas
  // *inside* a group (e.g. `f(x, y)`) are unaffected.
  const rowCondition = (p: Parser) =>
    p.peek === '&' ||
    p.peek === '\\\\' ||
    p.peek === '\\cr' ||
    p.peek === ',' ||
    p.peek === ';';

  let acc: MathJsonExpression | null = null;

  while (!atAlignedRowEnd(parser)) {
    parser.skipSpace();
    if (atAlignedRowEnd(parser)) break;

    // `&` alignment marker: transparent.
    if (parser.match('&')) continue;

    // Trailing sentence punctuation inside a row.
    if (parser.peek === ',' || parser.peek === '.' || parser.peek === ';') {
      parser.nextToken();
      continue;
    }

    // A relation right after an alignment marker (`x &= y`): reattach `acc` as
    // the left-hand side. (`parseExpression` returns null on a leading infix
    // operator, so this is reconstructed by hand.)
    const rel = ALIGNED_RELATION_TOKENS[parser.peek];
    if (rel !== undefined && acc !== null) {
      parser.nextToken();
      const rhs = parser.parseExpression({
        minPrec: 0,
        condition: rowCondition,
      });
      acc = [rel, acc, missingIfEmpty(rhs)] as MathJsonExpression;
      continue;
    }

    const seg = parser.parseExpression({ minPrec: 0, condition: rowCondition });
    if (seg === null) {
      // Unparseable token: make progress to avoid an infinite loop.
      parser.nextToken();
      continue;
    }
    acc =
      acc === null
        ? seg
        : (['InvisibleOperator', acc, seg] as MathJsonExpression);
  }
  return acc;
}

/**
 * Parse an alignment/multiline environment (`\begin{aligned}...\end{aligned}`,
 * `align`, `gather`, `split`, ...) as a *system* of equations: a `List` with
 * one entry per row. This mirrors the single-column `cases` convention (see
 * `parseCasesEnvironment`), which `Solve` accepts as a system. `&` markers are
 * alignment hints, not columns, so each row is merged back into a single
 * expression (see `parseAlignedRow`).
 */
function parseAlignedEnvironment(parser: Parser): MathJsonExpression | null {
  const result: MathJsonExpression[] = [];

  while (!parser.atBoundary) {
    const startIndex = parser.index;

    const row = parseAlignedRow(parser);
    if (row !== null) result.push(row);

    parser.skipSpace();
    if (parser.match('\\\\') || parser.match('\\cr'))
      parser.parseOptionalGroup(); // drop optional line-spacing arg, e.g. `[2pt]`

    // Safety: ensure forward progress even on unparseable input.
    if (parser.index === startIndex) {
      if (parser.atBoundary) break;
      parser.nextToken();
    }
  }

  return ['List', ...result];
}

/**
 * Try to match `{keyword}`, where `keyword` is the content between braces,
 * after the brace-introducing command (`\text` or `\keyword`) has already been
 * consumed. Handles optional surrounding spaces: `{ if }` matches "if".
 * If matched, tokens are consumed. If not, parser index is unchanged.
 */
function matchBracedKeyword(parser: Parser, keyword: string): boolean {
  const start = parser.index;

  // We expect <{> after the trigger (the trigger command was already consumed)
  if (!parser.match('<{>')) {
    parser.index = start;
    return false;
  }

  // Skip leading spaces
  while (parser.match('<space>')) {}

  // Match keyword character by character.
  // Spaces in the keyword require at least one <space> token.
  for (let i = 0; i < keyword.length; i++) {
    if (keyword[i] === ' ') {
      // Require at least one space, skip extras
      if (!parser.match('<space>')) {
        parser.index = start;
        return false;
      }
      while (parser.match('<space>')) {}
    } else {
      if (parser.peek !== keyword[i]) {
        parser.index = start;
        return false;
      }
      parser.nextToken();
    }
  }

  // Skip trailing spaces
  while (parser.match('<space>')) {}

  // Must close with <}>
  if (!parser.match('<}>')) {
    parser.index = start;
    return false;
  }

  return true;
}

/**
 * Match `\text{keyword}`, `\keyword{keyword}`, or `\operatorname{keyword}`
 * (and variants like `\mathrm{keyword}`).
 * Consumes tokens on success, leaves parser unchanged on failure.
 */
function matchKeyword(parser: Parser, keyword: string): boolean {
  const start = parser.index;
  parser.skipVisualSpace();

  // Diagnostics: a keyword probe is not a content parse — the keyword tokens
  // are not a symbol reference. The speculative `parser.parseSymbol()` below
  // would emit an `undeclared-symbol` for a bare/`\operatorname` keyword (e.g.
  // `then`, `else`), which survives on the *success* path (no index rewind to
  // trigger the structural auto-prune). Checkpoint here and roll back on every
  // exit so no keyword probe ever contributes a diagnostic. Diagnostics-only —
  // no parse-output effect.
  const diagCp = parser._diagnosticsCheckpoint();

  // Try \text{keyword} or \keyword{keyword} — consume the brace-introducing
  // command first, then match the braced content.
  if (parser.match('\\text') || parser.match('\\keyword')) {
    if (matchBracedKeyword(parser, keyword)) {
      parser._rollbackDiagnostics(diagCp);
      return true;
    }
    parser.index = start;
  }

  // Try \operatorname{keyword}, \mathrm{keyword}, etc.
  // parseComplexId in parse.ts handles these via parseSymbol
  const saved = parser.index;
  const sym = parser.parseSymbol();
  parser._rollbackDiagnostics(diagCp);
  if (sym !== null && symbol(sym) === keyword) return true;
  parser.index = saved;

  return false;
}

/**
 * Non-consuming check: returns true if the next tokens form `keyword`
 * (via \text{keyword} or \operatorname{keyword}), without advancing.
 */
function peekKeyword(parser: Parser, keyword: string): boolean {
  const start = parser.index;
  const result = matchKeyword(parser, keyword);
  parser.index = start;
  return result;
}

/**
 * True when the keyword is at the index or at a later token, in a spelling
 * that `matchKeyword()` reads. The index does not change.
 *
 * A handler that needs an inner keyword (`then` after `if`) calls it before
 * it parses the operand that ends at that keyword. Without the keyword, that
 * parse reads all the rest of the input and the handler then declines. In a
 * chain such as `x \text{if} y \text{if} z …`, where `if` is text, each level
 * parsed the rest of the input again, in exponential time.
 */
function keywordAhead(parser: Parser, keyword: string): boolean {
  const start = parser.index;
  let found = false;
  while (!parser.atEnd) {
    // Each token is tried: `matchKeyword()` accepts each spelling that
    // `parser.parseSymbol()` reads as the keyword, so the first token of a
    // spelling is not known in advance.
    if (peekKeyword(parser, keyword)) {
      found = true;
      break;
    }
    parser.nextToken();
  }
  parser.index = start;
  return found;
}

/**
 * The conditions that end an operand of `if … then … else` and of
 * `for … from … to … do` at the next keyword. Each one is the same function
 * at each call, so that the parser can recognize a call of a keyword
 * handler that it made before with the same terminator, and keep its
 * result (`keywordCallKey()` in `parse.ts` holds the identity of the
 * condition).
 */
const STOP_AT_THEN = (p: Parser) => peekKeyword(p, 'then');
const STOP_AT_ELSE = (p: Parser) => peekKeyword(p, 'else');
const STOP_AT_FROM = (p: Parser) => peekKeyword(p, 'from');
const STOP_AT_TO = (p: Parser) => peekKeyword(p, 'to');
const STOP_AT_DO = (p: Parser) => peekKeyword(p, 'do');

/**
 * The condition that ends the true branch of an `if`: the `else` keyword, or
 * the condition of the outer terminator when the `if` has no `else`. The
 * combined function for one outer condition is kept, so that it is the same
 * function at each call (see the note on `STOP_AT_THEN` above).
 */
const STOP_AT_ELSE_OR = new WeakMap<
  (p: Parser) => boolean,
  (p: Parser) => boolean
>();
function stopAtElseOr(
  outer: ((p: Parser) => boolean) | undefined
): (p: Parser) => boolean {
  if (!outer) return STOP_AT_ELSE;
  let result = STOP_AT_ELSE_OR.get(outer);
  if (!result) {
    result = (p: Parser) => peekKeyword(p, 'else') || outer(p);
    STOP_AT_ELSE_OR.set(outer, result);
  }
  return result;
}

/**
 * Parse the body of an if expression after the "if" keyword has been consumed.
 * Parses: condition \text{then} trueBranch \text{else} falseBranch
 */
function parseIfExpression(
  parser: Parser,
  until?: Readonly<Terminator>
): MathJsonExpression | null {
  // Ignore visual spacing between if/then/else keywords and branch expressions.
  parser.skipVisualSpace();

  if (!keywordAhead(parser, 'then')) return null;

  // Parse condition — stop at "then" keyword
  const condition = parser.parseExpression({
    minPrec: 0,
    condition: STOP_AT_THEN,
  });
  if (condition === null) return null;

  // Consume "then"
  if (!matchKeyword(parser, 'then')) return null;

  parser.skipVisualSpace();

  // Parse true branch — stop at the "else" keyword, or where the outer
  // terminator stops, because the "else" branch is optional (CE-300).
  const trueStart = parser.index;
  const diagCp = parser._diagnosticsCheckpoint();
  const trueBranch = parser.parseExpression({
    minPrec: 0,
    condition: stopAtElseOr(until?.condition),
  });
  if (trueBranch === null) return null;

  // Consume "else". Without it, the `If` has two operands: it gives
  // `Missing` when the condition is false. The parse above used `minPrec: 0`
  // and read a comma or a semicolon of the outer level into the branch
  // (`[\keyword{if} x>0 \keyword{then} x, 2]`). So the true branch is parsed
  // again with the outer terminator, and it stops where the false branch of
  // the "else" form stops. The diagnostics of the first parse are removed.
  if (!matchKeyword(parser, 'else')) {
    parser.index = trueStart;
    parser._rollbackDiagnostics(diagCp);
    const branch = parser.parseExpression({
      ...until,
      condition: until?.condition,
    });
    if (branch === null) return null;
    return ['If', condition, branch] as MathJsonExpression;
  }

  parser.skipVisualSpace();

  // Parse false branch — use outer terminator
  const falseBranch = parser.parseExpression(until) ?? 'Nothing';

  return ['If', condition, trueBranch, falseBranch] as MathJsonExpression;
}

/**
 * Parse a for expression after the "for" keyword has been consumed.
 * Parses: index \text{from} lower \text{to} upper \text{do} body
 * Returns: ["Loop", body, ["Element", index, ["Range", lower, upper]]]
 */
function parseForExpression(
  parser: Parser,
  until?: Readonly<Terminator>
): MathJsonExpression | null {
  if (!keywordAhead(parser, 'from')) return null;

  // Parse index variable — stop at "from" keyword
  const indexExpr = parser.parseExpression({
    minPrec: 0,
    condition: STOP_AT_FROM,
  });
  // An index spelled as a subscript on an indexed collection (`n_{0}` when
  // `n` is a list) is the new name `n_0`, also in the body.
  const index = indexExpr
    ? (parser.binderSymbol(indexExpr) ?? symbol(indexExpr))
    : null;
  if (!index) return null;

  // Consume "from"
  if (!matchKeyword(parser, 'from')) return null;

  // Parse lower bound — stop at "to" keyword
  const lower = parser.parseExpression({
    minPrec: 0,
    condition: STOP_AT_TO,
  });
  if (lower === null) return null;

  // Consume "to"
  if (!matchKeyword(parser, 'to')) return null;

  // Parse upper bound — stop at "do" keyword
  const upper = parser.parseExpression({
    minPrec: 0,
    condition: STOP_AT_DO,
  });
  if (upper === null) return null;

  // Consume "do"
  if (!matchKeyword(parser, 'do')) return null;

  // Parse body — use outer terminator
  let body = parser.parseExpression(until) ?? 'Nothing';
  body = parser.rebindSubscripts(body, new Set([index])) ?? body;

  return [
    'Loop',
    body,
    ['Element', index, ['Range', lower, upper]],
  ] as MathJsonExpression;
}

/**
 * Parse a for-comprehension after the `\operatorname{for}` keyword has
 * been consumed (lhs is the body):
 *
 *   body \operatorname{for} x = L_1, y = L_2, ...
 *
 * Produces `["Comprehension", body, ["Element", x, L_1], ["Element", y, L_2], ...]`.
 *
 * The bindings are comma-separated `name = expr` pairs. We stop at the
 * outer terminator (e.g. closing `]` of a surrounding list literal).
 *
 * Note: scope hygiene is handled by the `Comprehension` canonical form — this
 * function only produces the raw AST.
 */
function parseForComprehension(
  parser: Parser,
  lhs: MathJsonExpression,
  until?: Readonly<Terminator>
): MathJsonExpression | null {
  // Each binding's RHS must stop at top-level commas (so commas can
  // separate bindings) and at the outer terminator (e.g. `]`).
  const bindingTerminator: Terminator = {
    minPrec: 21, // Above comma (20) and ; (19), so `x = L_1` is captured whole
    condition: (p) => {
      if (until?.condition?.(p)) return true;
      const saved = p.index;
      p.skipVisualSpace();
      const isComma = p.peek === ',';
      p.index = saved;
      if (isComma) return true;
      // Stop at trailing `where`/`with` so they're processed by the
      // outer parser rather than swallowed into the binding RHS.
      // Needed because `minPrec: 21` above *admits* operators at
      // precedence 21, and `\operatorname{where}` is registered at
      // exactly 21 — without this check, `for i = R \operatorname{where}
      // n \coloneq 3` parses `R \operatorname{where} n \coloneq 3` as a
      // single binding RHS (which then fails because the result isn't
      // `Equal`/`Assign`).
      //
      // `with` is NOT a CE built-in (A4 dropped it; Desmos-style `with`
      // is registered by consumers via custom LaTeX dictionary — see
      // the GP team's `docs/COMPUTE_ENGINE.md`). It's recognized here
      // purely so consumer-registered `with` clauses compose with `for`
      // out of the box, matching how built-in `where` composes. If a
      // consumer registers an additional clause keyword that also needs
      // to compose with `for`, this list needs to grow.
      if (peekKeyword(p, 'where')) return true;
      if (peekKeyword(p, 'with')) return true;
      return false;
    },
  };

  const elements: MathJsonExpression[] = [];
  // The variables that are spelled as a subscript on an indexed collection
  // (`n_{0}` when `n` is a list): each is a new name (`n_0`), in its
  // binding, in the bindings after it and in the body.
  const names = new Set<string>();
  do {
    parser.skipVisualSpace();
    let binding = parser.parseExpression(bindingTerminator);
    if (binding === null) break;

    // Binding must be `Equal(name, expr)` or `Assign(name, expr)`.
    const op = operator(binding);
    if (op !== 'Equal' && op !== 'Assign') return null;

    binding = parser.rebindSubscripts(binding, names) ?? binding;
    let name = operand(binding, 1);
    const list = operand(binding, 2);
    if (!name || !list) return null;
    if (symbol(name) === null) {
      const joined = parser.binderSymbol(name) ?? null;
      if (joined !== null) {
        name = joined;
        names.add(joined);
      }
    }

    elements.push(['Element', name, list] as MathJsonExpression);
    parser.skipVisualSpace();
  } while (parser.match(','));

  if (elements.length === 0) return null;
  lhs = parser.rebindSubscripts(lhs, names) ?? lhs;
  return ['Comprehension', lhs, ...elements] as MathJsonExpression;
}

/** Relational / membership predicates recognized as a trailing qualifier
 * condition (`... for n \ge 2`, `... for all n \ge 1`). */
const CONDITION_PREDICATE_OPERATORS = new Set([
  'Less',
  'Greater',
  'LessEqual',
  'GreaterEqual',
  'Equal',
  'NotEqual',
  'ApproxEqual',
  'NotApproxEqual',
  'Element',
]);

/** Return true if `expr` is a relational/membership predicate, or an
 * `And`/`Or` composed of such predicates. */
function isConditionPredicate(expr: MathJsonExpression | null): boolean {
  if (expr === null) return false;
  const op = operator(expr);
  if (!op) return false;
  if (CONDITION_PREDICATE_OPERATORS.has(op)) return true;
  if (op === 'And' || op === 'Or') {
    const args = operands(expr);
    if (args.length === 0) return false;
    return args.every((arg) => isConditionPredicate(arg));
  }
  return false;
}

/**
 * Parse a trailing qualifier condition clause (the part after
 * `\text{for } ` / `\text{for all } ` in a recurrence definition such as
 * `u_n = ... \text{for } n \ge 2`). Returns the parsed predicate if it is a
 * recognizable relational/membership condition, otherwise `null` (leaving it
 * to the caller to rewind and report the clause as unparsed).
 */
function parseTrailingCondition(
  parser: Parser,
  until?: Readonly<Terminator>
): MathJsonExpression | null {
  parser.skipVisualSpace();
  const condition = parser.parseExpression(until);
  if (!isConditionPredicate(condition)) return null;
  return condition;
}

/**
 * Normalize the body captured to the left of a trailing `for`/`for all`
 * qualifier. A comma-separated list of equations parses as a raw
 * `Delimiter(Sequence(...), ',')`, which holds its content un-canonicalized.
 * Unwrap it to a `Tuple` so the equations are canonicalized (the target shape
 * for a recurrence system such as `u_0 = 0, u_1 = 1, u_n = ... for n \ge 2`).
 */
function normalizeQualifierBody(body: MathJsonExpression): MathJsonExpression {
  if (operator(body) !== 'Delimiter') return body;
  const inner = operand(body, 1);
  if (operator(inner) !== 'Sequence') return body;
  // Only unwrap a bare comma-separated list (no bracket fence): the delimiter
  // has exactly two operands and its separator is a comma.
  if (nops(body) !== 2 || stringValue(operand(body, 2)) !== ',') return body;
  return ['Tuple', ...operands(inner)] as MathJsonExpression;
}

/**
 * The name of a binding that `declareWithValue()` builds with no written
 * type: `Declare(name, "unknown", value)`, `Declare(name, "function",
 * value)` with a function literal as the value, or `Declare(name,
 * Dictionary(KeyValuePair("value", value)))` with a dictionary literal as
 * the value. It is written `name \coloneq value` (the value is
 * `whereBindingValue()`), which the parser reads back as the same
 * statement. Otherwise `null`.
 */
function whereBindingName(statement: MathJsonExpression): string | null {
  if (operator(statement) !== 'Declare') return null;
  if (nops(statement) === 2) {
    if (whereBindingValue(statement) === null) return null;
    return symbol(operand(statement, 1));
  }
  if (nops(statement) !== 3) return null;
  const type = stringValue(operand(statement, 2));
  const isFunction = operator(operand(statement, 3)) === 'Function';
  if (type !== (isFunction ? 'function' : 'unknown')) return null;
  return symbol(operand(statement, 1));
}

/**
 * The value of a binding that `whereBindingName()` accepts: the third
 * operand of `Declare(name, type, value)`, or the dictionary literal of
 * `Declare(name, Dictionary(KeyValuePair("value", value)))` when that is the
 * only attribute. The attributes can also be a `{dict: {value: …}}` object,
 * the form of a canonical dictionary. Otherwise `null`.
 */
function whereBindingValue(
  statement: MathJsonExpression
): MathJsonExpression | null {
  if (nops(statement) === 3) return operand(statement, 3);
  const attrs = operand(statement, 2);
  let value: MathJsonExpression | null = null;
  if (isDictionaryObject(attrs)) {
    const keys = Object.keys(attrs.dict);
    if (keys.length !== 1 || keys[0] !== 'value') return null;
    value = attrs.dict.value as MathJsonExpression;
  } else {
    if (operator(attrs) !== 'Dictionary' || nops(attrs) !== 1) return null;
    const entry = operand(attrs, 1);
    if (operator(entry) !== 'KeyValuePair' || nops(entry) !== 2) return null;
    if (stringValue(operand(entry, 1)) !== 'value') return null;
    value = operand(entry, 2);
  }
  return isDictionaryValue(value) ? value : null;
}

/**
 * Can `body` be the body of a `where` clause written after it? An
 * assignment, a declaration and a function literal (`a \coloneq v`,
 * `x \mapsto v`) read a `where` that follows them into their value, so
 * `If(c, Assign(a, 5))` written `a \coloneq 5 \text{ where } c` would read
 * back as `Assign(a, If(c, 5))`.
 */
function isWhereBody(body: MathJsonExpression): boolean {
  const op = operator(body);
  return op !== 'Assign' && op !== 'Declare' && op !== 'Function';
}

/**
 * The LaTeX of the `where` items of the condition `c` of `If(c, e)`: one
 * item per operand of an `And` whose operands are all conditions, otherwise
 * the condition alone. Returns `null` when an item would not read back as a
 * condition: an expression that is not a relation, or an `=` (or
 * `\coloneq`) with a symbol on the left, which a `where` clause reads as a
 * binding (`e \text{ where } a = 3` binds `a`).
 */
function whereConditionItems(
  serializer: Serializer,
  condition: MathJsonExpression
): string[] | null {
  const isItem = (c: MathJsonExpression): boolean => {
    if (!isBraceCondition(c)) return false;
    const op = operator(c);
    if (op !== 'Equal' && op !== 'Assign') return true;
    const lhs = operand(c, 1);
    return (
      nops(c) !== 2 ||
      (symbol(lhs) === null &&
        operator(lhs) !== 'Subscript' &&
        operator(lhs) !== 'At')
    );
  };
  const conditions =
    operator(condition) === 'And' && operands(condition).every(isItem)
      ? operands(condition)
      : [condition];
  if (!conditions.every(isItem)) return null;
  return conditions.map((c) => serializer.serialize(c));
}

/**
 * Write `body \text{ where } item, item, …`. The clause binds more loosely
 * than every operator and than the comma between arguments, so a clause
 * that is not the whole expression being serialized is in parentheses:
 * `2\left(p \text{ where } p \coloneq 3\right)`,
 * `\left(\left(a \text{ where } a \coloneq 1\right), 2\right)`.
 */
function serializeWhereClause(
  serializer: Serializer,
  body: MathJsonExpression,
  items: string[]
): string {
  const latex = joinLatex([
    serializer.serialize(body),
    serializeKeyword(serializer, 'where', { lead: true, trail: true }),
    items.join(', '),
  ]);
  return serializer.depth > 0
    ? joinLatex(['\\left(', latex, '\\right)'])
    : latex;
}

/**
 * The `where` form of a `Block` whose statements are bindings
 * `Declare(a, "unknown", v)` followed by one expression `e`:
 * `e \text{ where } a \coloneq v, …`. When `e` is `If(c, e')` with no else,
 * its condition is the last item: `e' \text{ where } a \coloneq v, c`.
 * Returns `null` for every other `Block`, which keeps the `;` form.
 */
function serializeWhereBlock(
  serializer: Serializer,
  args: ReadonlyArray<MathJsonExpression>
): string | null {
  if (args.length < 2) return null;
  const items: string[] = [];
  for (const statement of args.slice(0, -1)) {
    const name = whereBindingName(statement);
    if (name === null) return null;
    items.push(
      joinLatex([
        serializer.serialize(name),
        '\\coloneqq',
        serializer.serialize(whereBindingValue(statement)),
      ])
    );
  }
  let body = args[args.length - 1];
  if (operator(body) === 'If' && nops(body) === 2) {
    const conditionItems = whereConditionItems(serializer, operand(body, 1)!);
    if (conditionItems !== null && isWhereBody(operand(body, 2)!)) {
      items.push(...conditionItems);
      body = operand(body, 2)!;
    }
  }
  if (!isWhereBody(body)) return null;
  return serializeWhereClause(serializer, body, items);
}

/**
 * Parse the items after "where" has been consumed:
 * `e \text{ where } item, item, …`. An item is a binding (`a \coloneq v`,
 * `a = v` with a symbol on the left, possibly with a subscript, or
 * `\text{let } a \coloneq v`) or a condition (every other relation). The
 * result is one `Block`: a `Declare(a, "unknown", v)` for each binding in
 * written order, then the body. The conditions, joined with `And` in written
 * order, wrap the body in `If(c, e)`, the form of the restriction `e\{c\}`.
 * With no binding, the result is that `If` alone. Every comma starts an
 * item: a comma followed by text that is not an item, and a `let` with no
 * value, are parse errors. The clause binds tighter than `for`, the comma
 * and `;`, so a trailing `for` applies to the whole clause.
 *
 * The rule is in `docs/plans/2026-11-02-where-binding.md`.
 */
function parseWhereExpression(
  parser: Parser,
  lhs: MathJsonExpression,
  until?: Readonly<Terminator>
): MathJsonExpression | null {
  // Stop at commas so each item is parsed separately. An item binds tighter
  // than `where` (21) too: an item that read a second `where` would parse
  // the rest of a chain `x_1 \text{ where } x_2 \text{ where } …` once for
  // each item that declines (an item that is not a binding or a condition
  // declines the clause), which takes a time exponential in the length of
  // the chain. A second `where` after an item applies to the whole clause
  // before it.
  const itemTerminator: Terminator = {
    minPrec: 22, // Above `where` (21), the comma (20) and ; (19)
    condition: (p) => {
      // Check if the outer terminator says to stop
      if (until?.condition?.(p)) return true;
      // Check for comma (skip visual spaces like \; first)
      const saved = p.index;
      p.skipVisualSpace();
      const isComma = p.peek === ',';
      p.index = saved;
      return isComma;
    },
  };

  // A local spelled as a subscript on an indexed collection (`n_{0}` when
  // `n` is a list) is a new name (`n_0`): its occurrences after its
  // declaration, in the items and in the body, are that name, not the
  // element `At(n, 0)`.
  const statements: MathJsonExpression[] = [];
  const conditions: MathJsonExpression[] = [];
  const locals = new Set<string>();
  let first = true;
  do {
    parser.skipVisualSpace();
    const itemStart = parser.index;
    const item = parser.parseExpression(itemTerminator);
    const parsed = item === null ? null : whereItem(parser, item);
    if (parsed === null) {
      // The keyword is not followed by an item: it is not a `where` clause.
      if (first) return null;
      statements.push(parser.error('expected-where-item', itemStart));
      break;
    }
    first = false;
    // The name of a binding is a local before its value is read: a value
    // that reads its own name reads the new local, as in a `;` block
    // (`buildBlockFromSequence()`).
    if (parsed.kind === 'binding') {
      const local = symbol(operand(parsed.expr, 1));
      if (local !== null) locals.add(local);
    }
    const rebound = parser.rebindSubscripts(parsed.expr, locals);
    if (parsed.kind === 'binding' || parsed.kind === 'error')
      statements.push(rebound);
    else conditions.push(rebound);
    parser.skipVisualSpace();
  } while (parser.match(','));

  let body = parser.rebindSubscripts(lhs, locals) ?? lhs;
  if (conditions.length > 0)
    body = [
      'If',
      conditions.length === 1 ? conditions[0] : ['And', ...conditions],
      body,
    ];
  if (statements.length === 0) return body;
  return ['Block', ...statements, body] as MathJsonExpression;
}

/**
 * Classify one item of a `where` clause. A binding gives its
 * `Declare(name, type, value)`, with the type `"unknown"` (the engine infers
 * it) unless a `let` gave one. A relation that is not a binding is a
 * condition. A `let` with no value is an error. Any other expression is not
 * an item: `null`.
 *
 * An item is a group: the restrictions in a binding value stay in the value
 * (`a = v\{c\}` and `a \coloneq v\{c\}` are both `Declare(a, "unknown",
 * If(c, v))`), and a condition item is lifted as a whole. Otherwise the
 * lift of the statement would move `c` outside the `Block`.
 */
function whereItem(
  parser: Parser,
  item: MathJsonExpression
): {
  kind: 'binding' | 'condition' | 'error';
  expr: MathJsonExpression;
} | null {
  if (isAssignmentTargetError(item)) return { kind: 'error', expr: item };
  const elementError = elementAssignError(item);
  if (elementError !== null) return { kind: 'error', expr: elementError };
  if (isLetStatement(item)) {
    // A `let` statement with a value is the block of one statement
    // `Declare(k, T, v)`, or `Declare(k, Dictionary(…))` when the value is a
    // dictionary (`declareWithValue()`). Any other shape has no value.
    const statements = operands(undecorated(item));
    const declare = statements.length === 1 ? statements[0] : null;
    const name = operand(declare, 1);
    let type: MathJsonExpression | null = null;
    let value: MathJsonExpression | null = null;
    if (operator(declare) === 'Declare' && nops(declare) === 3) {
      type = operand(declare, 2);
      value = operand(declare, 3);
    } else if (
      operator(declare) === 'Declare' &&
      nops(declare) === 2 &&
      operator(operand(declare, 2)) === 'Dictionary'
    ) {
      for (const pair of operands(operand(declare, 2))) {
        const key = stringValue(operand(pair, 1));
        if (key === 'value') value = operand(pair, 2);
        else if (key === 'type') type = operand(pair, 2);
      }
    }
    if (name === null || value === null)
      return { kind: 'error', expr: ['Error', "'missing-let-value'"] };
    return {
      kind: 'binding',
      expr: declareWithValue(name, parser._liftRestrictions(value), type),
    };
  }
  const normalized = normalizeLocalAssign(item);
  const op = operator(normalized);
  if (op === 'Assign' || op === 'Equal') {
    const lhs = operand(normalized, 1);
    const value = operand(normalized, 2);
    const name = nops(normalized) === 2 ? parser.binderSymbol(lhs) : null;
    if (name !== null && value !== null)
      return {
        kind: 'binding',
        expr: declareWithValue(name, parser._liftRestrictions(value)),
      };
    if (op === 'Assign') return null;
  }
  if (isBraceCondition(normalized))
    return { kind: 'condition', expr: parser._liftRestrictions(normalized) };
  return null;
}

/**
 * The statement that declares a local with its value: `Declare(name, type,
 * value)`. When no type is written, the type is the string `"function"` for
 * a function literal (`f(u) \coloneq u^2`), so that a later `f(3)` is a
 * call, and `"unknown"` otherwise, which asks the engine to infer it from
 * the value. With `"unknown"`, `f(3)` is read as the product `3f`. The
 * two-operand `Declare(name, type)` reads its second operand as a type, so
 * it cannot hold a value.
 *
 * `Declare` reads a trailing `Dictionary` operand as its attributes (`type`,
 * `value`, ...), so a dictionary literal in the value position would give
 * the content of its `value` key, or no value. A dictionary value is
 * written in the attributes form instead, `Declare(name,
 * Dictionary(KeyValuePair("value", value)))`, with a `type` entry when a
 * type is written; no type asks the engine to infer it, as `"unknown"`
 * does.
 */
function declareWithValue(
  name: MathJsonExpression,
  value: MathJsonExpression,
  type?: MathJsonExpression | null
): MathJsonExpression {
  if (isDictionaryValue(value)) {
    const attrs: MathJsonExpression[] = [
      ['KeyValuePair', "'value'", value] as MathJsonExpression,
    ];
    if (type !== undefined && type !== null)
      attrs.unshift(['KeyValuePair', "'type'", type] as MathJsonExpression);
    return ['Declare', name, ['Dictionary', ...attrs]] as MathJsonExpression;
  }
  type ??= operator(value) === 'Function' ? "'function'" : "'unknown'";
  return ['Declare', name, type, value] as MathJsonExpression;
}

/** True if `expr` is a dictionary literal: `Dictionary(…)` or `{dict: …}`. */
function isDictionaryValue(expr: MathJsonExpression | null): boolean {
  if (expr === null) return false;
  return operator(expr) === 'Dictionary' || isDictionaryObject(expr);
}

/**
 * Convert a sequence of statements to a Block. The first assignment of a
 * name written with `\coloneq` declares it as a local with its value, in one
 * statement: `Declare(k, "unknown", v)` (see `declareWithValue()`); a later
 * one is an `Assign(k, v)`. A `let` statement is its `Declare`, with its
 * value. An assignment written
 * `\mathrm{Assign}(k, v)` is only the `Assign`, so it changes a `k`
 * outside the block when there is one (the `Block` serializer writes a bare
 * `Assign` that way).
 */
function buildBlockFromSequence(
  seq: MathJsonExpression[],
  parser: Parser
): MathJsonExpression {
  const block: MathJsonExpression[] = [];
  // The names this block has declared: a later `\coloneq` of one of them
  // assigns the local (`let s; s \coloneq 2`, `x \coloneq 1; x \coloneq
  // x+1`), it does not declare it a second time. A local spelled as a
  // subscript on an indexed collection (`n_{0}` when `n` is a list) is a
  // new name (`n_0`), also in the statements after it, where it is read
  // first as the element `At(n, 0)`.
  const declared = new Set<string>();
  const rebind = (e: MathJsonExpression) =>
    parser.rebindSubscripts(e, declared) ?? e;
  for (const s of seq) {
    if (isLetStatement(s)) {
      for (const statement of operands(undecorated(s))) {
        const name =
          operator(statement) === 'Declare'
            ? symbol(operand(statement, 1))
            : null;
        if (name !== null) declared.add(name);
        block.push(rebind(statement));
      }
      continue;
    }
    const normalized = normalizeLocalAssign(s);
    const node = undecorated(s);
    const name =
      operator(normalized) === 'Assign' ? symbol(operand(normalized, 1)) : null;
    if (
      name !== null &&
      !declared.has(name) &&
      typeof node === 'object' &&
      node !== null &&
      INFIX_ASSIGNS.has(node)
    ) {
      declared.add(name);
      block.push(rebind(declareWithValue(name, operand(normalized, 2)!)));
      continue;
    }
    block.push(rebind(normalized));
  }
  return ['Block', ...block] as MathJsonExpression;
}

/**
 * The `Block`s that `parseLetStatement()` returns. In a `;` sequence their
 * statements are spliced into the enclosing block; alone, a `let` statement
 * is a block of its own.
 */
const LET_STATEMENTS = new WeakSet<object>();

function isLetStatement(expr: MathJsonExpression): boolean {
  const node = undecorated(expr);
  return typeof node === 'object' && node !== null && LET_STATEMENTS.has(node);
}

/**
 * The expression a `preserveLatex` parse decorated (`{ latex, fn }`), or
 * `expr` itself. The marks of `INFIX_ASSIGNS` and `LET_STATEMENTS` are on
 * the undecorated node.
 */
function undecorated(expr: MathJsonExpression): MathJsonExpression {
  if (
    typeof expr === 'object' &&
    expr !== null &&
    !Array.isArray(expr) &&
    'fn' in expr &&
    Array.isArray(expr.fn)
  )
    return expr.fn as MathJsonExpression;
  return expr;
}

/**
 * The parameters of a function literal with no parameter list,
 * `["Function", body]`, written out for its LaTeX: the numbered wildcards
 * (`_1` to `_9`) that are free in `body`, in index order. Boxing gives such
 * a literal one parameter for each of them (`anonymousParameters`,
 * `function-utils.ts`), and the parser reads `\operatorname{\_1}\mapsto …`
 * back as the literal with the parameter `_1`.
 *
 * The walk reads the slots as `freeAnonymousSlots()`
 * (`boxed-expression/function-literal.ts`) reads them on a boxed expression:
 * a nested literal with no parameter list owns every slot of its body, a
 * nested literal with a parameter list binds the names it declares (a name,
 * a `Typed` name, a rest parameter `Spread(name)`, and the leaf names of a
 * destructuring pattern `Tuple(…)`, as `functionLiteralParameterNames()`
 * reads them), and the stage of a `Pipe` takes its slots from the piped
 * value.
 *
 * Returns `null` when the body uses a bare `_`: boxing renames it, and the
 * literal is then written `()\mapsto …`, which the parser reads the same way.
 */
function freeWildcardParameters(body: MathJsonExpression): string[] | null {
  const slots = new Set<string>();
  const isSlot = (s: string): boolean => s === '_' || /^_[1-9]$/.test(s);
  // The names that one parameter operand binds.
  const bind = (p: MathJsonExpression, names: Set<string>): void => {
    const op = operator(p);
    if (op === 'Tuple') {
      for (const x of operands(p)) {
        // A `_` position in a destructuring pattern binds nothing.
        if (symbol(x) !== '_') bind(x, names);
      }
      return;
    }
    // A parameter with a default value, `["Optional", param, d]`, binds the
    // names of `param`.
    if (op === 'Optional') {
      const param = operand(p, 1);
      if (param !== null) bind(param, names);
      return;
    }
    const name = symbol(op === 'Typed' || op === 'Spread' ? operand(p, 1) : p);
    if (name !== null) names.add(name);
  };
  const visit = (e: MathJsonExpression, bound: ReadonlySet<string>): void => {
    const s = symbol(e);
    if (s !== null) {
      if (isSlot(s) && !bound.has(s)) slots.add(s);
      return;
    }
    const op = operator(e);
    if (!op) return;
    const args = operands(e);
    if (op === 'Function') {
      if (args.length < 2) return;
      const names = new Set(bound);
      for (const p of args.slice(1)) bind(p, names);
      visit(args[0], names);
      return;
    }
    if (isSlot(op) && !bound.has(op)) slots.add(op);
    if (op === 'Pipe' && args.length === 2) {
      visit(args[0], bound);
      return;
    }
    for (const x of args) visit(x, bound);
  };
  visit(body, new Set());
  if (slots.has('_')) return null;
  return [...slots].sort();
}

/**
 * The body of a function literal as it is written. The canonical body is a
 * `Block`; a block of one statement is written as that statement, which
 * reads back as the same literal. Written as a block, it is fenced
 * (`x\mapsto\left(f;\right)`). A `Declare`, an `Assign` or a nested
 * `Block` keeps its block.
 */
function functionLiteralBody<T extends MathJsonExpression | null>(
  body: T
): T | MathJsonExpression {
  const statement = operand(body, 1);
  if (
    operator(body) === 'Block' &&
    nops(body) === 1 &&
    statement !== null &&
    operator(statement) !== 'Declare' &&
    operator(statement) !== 'Assign' &&
    operator(statement) !== 'Block'
  )
    return statement;
  return body;
}

/** The tokens that spell an assignment after the name of a `let`. */
const LET_ASSIGNMENT_TOKENS: string[][] = [
  ['\\coloneq'],
  ['\\coloneqq'],
  ['\\colonequals'],
  [':', '='],
];

/** True if the parser is at one of `LET_ASSIGNMENT_TOKENS`. */
function startsLetAssignment(parser: Parser): boolean {
  const start = parser.index;
  const found = LET_ASSIGNMENT_TOKENS.some((t) => {
    parser.index = start;
    return parser.matchAll(t);
  });
  parser.index = start;
  return found;
}

/**
 * Parse the statement after `let`: `k`, `k \coloneq v`, `k \colon T` or
 * `k \colon T \coloneq v`, into `Block(Declare(k, T, v))`, with the type
 * `"unknown"` when no type is written (see `declareWithValue()` and
 * `LET_STATEMENTS`). Without a value, the `Declare` has no value operand,
 * and the engine refuses it. A function definition, `f(x) \coloneq x^2`, is
 * read as the assignment of a function literal. The type `T` is read as text,
 * as a parameter annotation is (see `parseParameterTypeAnnotation()`), up to
 * the assignment or the end of the statement.
 */
function parseLetStatement(
  parser: Parser,
  until?: Readonly<Terminator>
): MathJsonExpression | null {
  // The statement ends at `;` (19) and `,` (20), and includes `\coloneq`.
  const terminator: Terminator = { ...until, minPrec: 20 };
  parser.skipVisualSpace();
  const start = parser.index;
  const name = symbol(parser.parseSymbol(terminator));
  parser.skipSpace();
  // The `:` of `:=` starts the assignment, not a type.
  if (
    name !== null &&
    !startsLetAssignment(parser) &&
    (parser.match('\\colon') || parser.match(':'))
  ) {
    // A typed declaration: the type text runs to an assignment (`\coloneq`,
    // or `=` as in Epsil) or to the end of the statement (`;`, `,`, the
    // `\\\\` or `&` of an environment, a closing delimiter or a boundary of
    // the caller) at its own depth.
    const typeStart = parser.index;
    let typeEnd = scanTypeAnnotation(
      parser,
      (tok) =>
        tok === ';' ||
        tok === ',' ||
        tok === '\\\\' ||
        tok === '&' ||
        tok === '=' ||
        ANNOTATION_CLOSERS.has(tok) ||
        startsLetAssignment(parser) ||
        parser.atTerminator(until)
    );
    if (typeEnd < 0) typeEnd = parser.index;
    parser.index = typeEnd;
    const text = typeAnnotationText(parser, typeStart, typeEnd);
    // The value, when the statement has one. `let k \colon T` with no value
    // is a `Declare` with no value: in a block it reserves a slot that a
    // later assignment initializes; alone, the engine refuses it
    // (`declaration-without-value`).
    let value: MathJsonExpression | undefined = undefined;
    if (
      LET_ASSIGNMENT_TOKENS.some((t) => parser.matchAll(t)) ||
      parser.match('=')
    )
      value = parser.parseExpression(terminator) ?? ['Error', "'missing'"];
    // A type that is not one (`\mathbb{Z}`) is an `invalid-type` error in
    // the block, which still declares the name: read as an expression, the
    // statement lost its `let` and became unrelated math.
    const statements: MathJsonExpression[] =
      text !== null
        ? [
            value === undefined
              ? ['Declare', name, { str: text }]
              : declareWithValue(name, value, { str: text }),
          ]
        : [
            value === undefined
              ? ['Declare', name]
              : declareWithValue(name, value),
            [
              'Error',
              "'invalid-type'",
              { str: parser.latex(typeStart, typeEnd).trim() },
            ],
          ];
    const result: MathJsonExpression = ['Block', ...statements];
    LET_STATEMENTS.add(result as object);
    return result;
  }
  parser.index = start;
  const statement = parser.parseExpression(terminator);
  if (statement === null) return null;
  if (isAssignmentTargetError(statement)) return statement;
  const elementError = elementAssignError(statement);
  if (elementError !== null) return elementError;
  const normalized = normalizeLocalAssign(statement);
  // After `let`, `=` is the assignment (see below), so a target that is `At`
  // reads as with `\coloneq`, not as a comparison: a subscript on a list
  // (`let n_{0} = 5`) declares the new local `n_0`, and any other element
  // (`let L[k] = 5`) is the error of an assignment to a list element.
  if (
    operator(normalized) === 'Equal' &&
    operator(operand(normalized, 1)) === 'At'
  ) {
    const local = parser.binderSymbol(operand(normalized, 1));
    if (local === null)
      return assignmentToListElement(
        parser,
        operand(operand(normalized, 1), 2),
        start
      );
    const declaration: MathJsonExpression = [
      'Block',
      declareWithValue(local, operand(normalized, 2)!),
    ];
    LET_STATEMENTS.add(declaration as object);
    return declaration;
  }
  let result: MathJsonExpression;
  // `let k \coloneq v`, and `let k = v` as in Epsil (after `let`, `=` is
  // the assignment), declare the local with its value in one statement. A
  // sequence definition (`let a_0 \coloneq 1`) stays an assignment.
  if (
    operator(normalized) === 'Assign' &&
    operator(operand(normalized, 1)) === 'Subscript'
  )
    result = ['Block', normalized];
  else if (operator(normalized) === 'Assign')
    result = [
      'Block',
      declareWithValue(operand(normalized, 1)!, operand(normalized, 2)!),
    ];
  else if (operator(normalized) === 'Equal' && symbol(operand(normalized, 1)))
    result = [
      'Block',
      declareWithValue(operand(normalized, 1)!, operand(normalized, 2)!),
    ];
  else if (symbol(normalized) !== null)
    result = ['Block', ['Declare', normalized]];
  else return null;
  LET_STATEMENTS.add(result as object);
  return result;
}

function normalizeLocalAssign(expr: MathJsonExpression): MathJsonExpression {
  if (operator(expr) !== 'Assign') return expr;

  const lhs = operand(expr, 1);
  if (operator(lhs) !== 'Subscript') return expr;

  const base = symbol(operand(lhs, 1));
  if (!base) return expr;

  const sub = operand(lhs, 2);
  const subStr =
    (typeof sub === 'string' ? sub : undefined) ??
    (typeof sub === 'number' ? String(sub) : undefined);
  if (!subStr) return expr;

  return ['Assign', `${base}_${subStr}`, operand(expr, 2) ?? 'Nothing'];
}

/** A parenthesized group parses to a `Delimiter` with `(` fences. Such a
 * group is a valid indexing target (`(3,4)[1]` → `At(Tuple(3,4), 1)`).
 * A bare comma-delimiter (`a, b`) is a `Delimiter` whose fence string is a
 * lone separator (e.g. `,`) with no opening paren, and is not a group. */
function isParenGroupDelimiter(lhs: MathJsonExpression): boolean {
  if (operator(lhs) !== 'Delimiter') return false;
  // No explicit fence string: the default fences are parentheses `()`.
  if (nops(lhs) < 2) return true;
  const fence = stringValue(operand(lhs, 2));
  // The fence string is `open[+sep]+close`; a length-1 string is a bare
  // separator, not a parenthesized group.
  return typeof fence === 'string' && fence.length >= 2 && fence[0] === '(';
}

/** Compound heads that can reach `parseAt` as an LHS but are NOT function
 * applications, so they must not be indexed here. `Delimiter`, `List` and
 * `At` are accepted through their own gates; the rest are structural: a bare
 * `Sequence`, an `InvisibleOperator` juxtaposition product, or an `Error`. */
const NON_APPLICATION_HEADS = new Set([
  'Delimiter',
  'List',
  'Sequence',
  'InvisibleOperator',
  'Error',
  'At',
]);

/** The LHS is a function application (`f(x)`, `\operatorname{triangle}(u,v)`)
 * when it is a compound expression with a symbol head that is not one of the
 * structural non-application heads. Such a call is a valid indexing target
 * (`f(x)[1]` → `At(f(x), 1)`). An undeclared juxtaposition (`g(x)`) never
 * reaches here as an application: it parses to `InvisibleOperator` and the
 * bracket binds to the inner parenthesized group instead. */
function isFunctionApplication(lhs: MathJsonExpression): boolean {
  const head = operator(lhs);
  if (typeof head !== 'string' || head === '') return false;
  return !NON_APPLICATION_HEADS.has(head);
}

/** True when the raw LHS is a number literal (`4`, `4.5`), a fraction of
 * two number literals (`\frac12`), or the negation of one of these (`-4`:
 * the prefix `-` binds tighter than juxtaposition, so `-4` reaches the
 * parser as `Negate(4)`). A number cannot be indexed, so a bracket after
 * such an LHS is not an index: `parseAt` declines it, and the parser reads a
 * bracketed list after it as a factor of a product (`4[1,2]` →
 * `InvisibleOperator(4, List(1, 2))`). */
export function isNumberLiteralFactor(lhs: MathJsonExpression): boolean {
  if (isNumberExpression(lhs)) return true;
  const head = operator(lhs);
  if (head === 'Negate' && nops(lhs) === 1)
    return isNumberLiteralFactor(operand(lhs, 1) ?? 'Nothing');
  return (
    (head === 'Divide' || head === 'Rational') &&
    nops(lhs) === 2 &&
    isNumberExpression(operand(lhs, 1)) &&
    isNumberExpression(operand(lhs, 2))
  );
}

function parseAt(
  ...close: string[]
): (parser: Parser, lhs: MathJsonExpression) => MathJsonExpression | null {
  // @todo: if there are no `close` symbols, parse as a subscript: either
  // a single symbol, or a group.
  return (
    parser: Parser,
    lhs: MathJsonExpression
  ): MathJsonExpression | null => {
    // The LHS must be indexable: a symbol, a List literal, a parenthesized
    // group, or a function application. A parenthesized group reaches us as a
    // `Delimiter` with `(` fences (e.g. `(3,4)` → `Delimiter(Sequence(3,4),
    // '(,)')`, `(x+1)` → `Delimiter(Add(x,1))`). A function application
    // reaches us as `[head, ...args]` (e.g. `f(x)` → `["f","x"]`,
    // `\operatorname{triangle}(u,v)` → `["Triangle","u","v"]`). Only parentheses
    // and calls can present a compound LHS here: a bare compound such as
    // `x+1[2]` binds the bracket to its last operand via precedence, so
    // `Add(x,1)` never reaches us. The Delimiter is left intact and unwrapped
    // to a `Tuple`/inner expression by canonicalization.
    // An already-built `At` is also indexable: postfix index chains nest,
    // `X[a][b]` → `At(At(X, a), b)`, to any depth.
    // A fraction of number literals (`\frac12`) has a function-application
    // shape, but it is a number and cannot be indexed: decline it, so that a
    // bracketed list after it is read as a factor (`\frac12[1,2]`).
    if (isNumberLiteralFactor(lhs)) return null;
    // A symbol whose type is a function (`Sin`, `Gamma`, a user symbol
    // declared as a function) is not a collection and cannot be indexed.
    // Decline it, so that the bracket is read as the argument of the function:
    // `\sin[a,b]` → `Sin(List(a, b))`, the same reading as
    // `\sin\lbrack a,b\rbrack`.
    // `D` and `N` are library functions (derivative, numeric evaluation), but
    // the parser reads them as variables (see `isFunctionOperator()` in
    // `parse.ts`), so `D[1]` stays an index.
    const lhsSymbol = symbol(lhs);
    if (
      lhsSymbol !== null &&
      lhsSymbol !== 'D' &&
      lhsSymbol !== 'N' &&
      parser.resolveSymbol(lhsSymbol)?.type.matches('function') === true
    )
      return null;
    if (
      !symbol(lhs) &&
      operator(lhs) !== 'List' &&
      operator(lhs) !== 'At' &&
      !isParenGroupDelimiter(lhs) &&
      !parser._isApplicationCandidate?.(lhs) &&
      !isFunctionApplication(lhs)
    )
      return null;

    // In the body of a reversed interval, a bracket followed by an infix
    // operator is not an index: in `\rbrack a, b\lbrack\cup\rbrack a, b\lbrack`,
    // `b\lbrack\cup\rbrack` is the end of one interval and the start of the
    // next. Decline, so that the parser tries that reading. Anywhere else, a
    // malformed index is read as an index with an error in it (`v[\cdot]`).
    if (close.length > 0 && parser._atInfixInReversedInterval?.() === true)
      return null;

    let rhs: MathJsonExpression | null = null;
    if (close.length === 0) {
      rhs = parser.parseGroup() ?? parser.parseExpression({ minPrec: 0 });
      if (rhs === null) return null;
    } else if (close.length > 1 || close[0] === '\\rbrack') {
      // `\left...\right` fenced form (e.g. `A\left[1\right]`, which Desmos
      // always emits). Bound the index expression by the closing fence.
      // Without this, `parseExpression()` over-consumes: unlike a bare `]`
      // (which terminates the expression), a `\right` token parses as an
      // error and the invisible-operator path keeps swallowing the closing
      // tokens, so the delimiter match then fails and the whole index group
      // is silently dropped.
      // A bare `\rbrack` does not terminate the expression either, so the
      // `\lbrack…\rbrack` form (`u\lbrack 1\rbrack`) is bounded the same way.
      parser.addBoundary(close);
      rhs = parser.parseExpression({ minPrec: 0 });
      if (rhs === null || !parser.matchBoundary()) {
        parser.removeBoundary();
        return null;
      }
    } else {
      rhs = parser.parseExpression({ minPrec: 0 });
      if (rhs === null) return null;
      if (!parser.matchAll(close)) return null;
    }

    // A string index is a dictionary key (`data["x"]` → `At(data, "x")`), valid
    // only for the bracketed forms. In the close-less (subscript) mode a string
    // rhs is rejected so it falls back to `Subscript` (regression #201).
    if (close.length === 0 && stringValue(rhs) !== null) return null;

    if (operator(rhs) === 'Delimiter') rhs = operand(rhs, 1) ?? 'Nothing';
    if (operator(rhs) === 'Sequence') return ['At', lhs, ...operands(rhs)];
    return ['At', lhs, rhs];
  };
}

/**
 * The largest order of a `["Set", x, n]` pair that the canonical form of `D`
 * expands into `n` copies of `x`. A larger pair is left as it is by the
 * canonical form, so the serializer must not expand it either. This is the
 * value of `MAX_DERIVATIVE_ORDER` in `library/calculus.ts`.
 */
const MAX_SERIALIZED_DERIVATIVE_ORDER = 1000;

/**
 * The variable operands of `D` for a derivative of order `order` in the
 * variable `v`.
 *
 * An integer order `n` from 1 to 100 gives `n` copies of `v`, one operator
 * around another in the derivative (`derivativeAt()`): more of them can use up
 * the stack. Any other order gives the order pair `["Set", v, order]`, which the canonical form
 * of `D` reads:
 * - a symbolic order (`\partial_x^n f`) and an integer order above
 *   `MAX_SERIALIZED_DERIVATIVE_ORDER` stay inert;
 * - an order of 0 is no differentiation in `v`: the canonical form removes
 *   the pair;
 * - a negative order is an error.
 *
 * The order is never dropped, and no copies are made for a large order: a
 * short input can ask for a large number of them (`\partial_x^{1000000000}
 * f` asks for a billion, `\partial_x^{1e400} f` for an array of infinite
 * length).
 */
export function derivativeOrder(
  v: MathJsonExpression,
  order: MathJsonExpression
): MathJsonExpression[] {
  const n = machineValue(order);
  if (n !== null && Number.isInteger(n) && n >= 1 && n <= 100)
    return Array.from({ length: n }, () => v);
  return [['Set', v, order]];
}

/** The written form of a derivative or an antiderivative of a function, applied
 * to the name of its parameter: `D(x^3, x)` for `Apply(D(Function(x^3, x)), x)`.
 * `null` for another expression. */
export function formulaOfVariable(
  expr: MathJsonExpression | null
): MathJsonExpression | null {
  if (operator(expr) !== 'Apply' || nops(expr) !== 2) return null;
  const v = symbol(operand(expr, 2));
  let f = operand(expr, 1);
  const head = operator(f);
  if (v === null || f === null) return null;
  const vars: MathJsonExpression[] = [];
  if (head === 'Derivative' && machineValue(operand(f, 2)) === null) {
    vars.push(['Set', v, operand(f, 2) ?? 'Nothing']);
    f = operand(f, 1);
  } else
    for (; (head === 'D' || head === 'Integrate') && operator(f) === head;) {
      if (nops(f) !== 1) return null;
      vars.push(v);
      f = operand(f, 1);
    }
  // `D(f)` of the name of a function is `\frac{df}{dx}`
  if (head === 'D' && symbol(f) !== null) return ['D', f!, ...vars];
  if (vars.length === 0 || operator(f) !== 'Function' || nops(f) !== 2)
    return null;
  if (symbol(operand(f, 2)) !== v) return null;
  return head === 'Integrate'
    ? ['Integrate', f!, ...vars]
    : ['D', functionLiteralBody(operand(f, 1)!), ...vars];
}

/** `formulaOfVariable()` for the serializers: derivatives in several variables
 * are one fraction, and a repeated derivative in one variable is nested. */
function writtenFormula(
  expr: MathJsonExpression | null
): MathJsonExpression | null {
  let formula = formulaOfVariable(expr);
  if (operator(formula) !== 'D') return formula;
  // No fraction has an order that is not a literal
  if (operator(operand(formula, 2)) === 'Set') return null;
  for (;;) {
    const [body, ...vars] = operands(formula);
    const inner = formulaOfVariable(body);
    const last =
      operator(inner) === 'D' ? symbol(operands(inner).at(-1)!) : null;
    // A fraction with `x` twice is one function, the second derivative in `x`
    if (last === null || last === symbol(vars[0])) break;
    formula = ['D', ...operands(inner), ...vars] as MathJsonExpression;
  }
  const [body, ...vars] = operands(formula);
  if (vars.length === 1 || new Set(vars.map((v) => symbol(v))).size > 1)
    return formula;
  return vars.reduce<MathJsonExpression>((acc, v) => ['D', acc, v], body);
}

/**
 * The derivative of the formula `body` that a LaTeX notation writes: `\frac{d}{dx}
 * x^3` is `Apply(D(Function(x^3, x)), x)`.
 *
 * `vars` holds the variables, innermost first. A run of the same variable is one
 * function, `D(D(f))`, and the derivative for the next variable is of its value.
 * An order pair (see `derivativeOrder()`) gives `Derivative(f, n)`.
 */
export function derivativeAt(
  parser: Parser,
  body: MathJsonExpression,
  vars: ReadonlyArray<MathJsonExpression>
): MathJsonExpression {
  const names = vars.map((v) =>
    symbol(operator(v) === 'Set' ? operand(v, 1) : v)
  );
  const inner = operator(body) === 'Delimiter' ? operand(body, 1) : null;
  if (operator(inner) === 'Function') body = inner!;
  // No operand (`\partial_x\partial_y`), or a variable that is not a name
  if (body === 'Nothing' || operator(body) === 'D' || names.includes(null))
    return ['D', body, ...vars] as MathJsonExpression;
  // An operand that is a function is the function: `\frac{df}{dx}` is `D(f)(x)`
  const name = symbol(body);
  const distinct = [...new Set(names as string[])];
  let isF = operator(body) === 'Function';
  if (name && parser.resolveSymbol(name)?.type.matches('function')) {
    if (distinct.length === 1) isF = true;
    else body = [name, ...distinct];
  }
  for (let i = 0; i < vars.length; isF = false) {
    const v = names[i]!;
    let f: MathJsonExpression = isF ? body : ['Function', body, v];
    if (operator(vars[i]) === 'Set')
      f = ['Derivative', f, operand(vars[i++], 2)!];
    else for (; symbol(vars[i] ?? null) === v; i++) f = ['D', f];
    body = ['Apply', f, v];
  }
  return body;
}

/**
 * The variable operands of a `D`, as a list of symbols, or `null` when one of
 * them cannot be written in the `\partial` or `\mathrm{d}` spelling.
 *
 * A symbol is kept as it is. A `["Set", x, n]` order pair, where `x` is a
 * symbol and `n` is an integer from 1 to `MAX_SERIALIZED_DERIVATIVE_ORDER`,
 * is expanded into `n` copies of `x`: the canonical form of `D` reads the pair
 * the same way, so the expanded spelling parses back to the same canonical
 * expression. Any other operand (a number, a `Tuple`, another `Set`) gives
 * `null`.
 */
function derivativeVariables(
  vars: ReadonlyArray<MathJsonExpression>
): MathJsonExpression[] | null {
  const result: MathJsonExpression[] = [];
  for (const v of vars) {
    if (symbol(v) !== null) {
      result.push(v);
      continue;
    }
    if (operator(v) === 'Set' && nops(v) === 2) {
      const x = operand(v, 1);
      const n = machineValue(operand(v, 2));
      if (
        x !== null &&
        symbol(x) !== null &&
        n !== null &&
        Number.isInteger(n) &&
        n >= 1 &&
        n <= MAX_SERIALIZED_DERIVATIVE_ORDER
      ) {
        for (let k = 0; k < n; k++) result.push(x);
        continue;
      }
    }
    return null;
  }
  return result;
}

/** Symbols that are constants, not variables, in a differentiand. Every
 * engine declares them with a type that is not a function type, so the
 * Lagrange text of their derivative does not read back
 * (`lagrangeReadsBack()`). */
const DIFFERENTIAND_CONSTANTS = new Set<string>([
  'Pi',
  'ExponentialE',
  'ImaginaryUnit',
  'GoldenRatio',
  'EulerGamma',
  'CatalanConstant',
  'True',
  'False',
  'Nothing',
  'Missing',
  'Undefined',
  'PositiveInfinity',
  'NegativeInfinity',
  'ComplexInfinity',
  'NaN',
]);

/**
 * Does `expr` have a symbol, other than the variable `v` and the constants,
 * in an operand position? An operator name (`f` in `f(x, y)`) and the
 * function of an inner derivative (`f` in `D(f, x)`) are not variables.
 */
function hasOtherVariable(
  expr: MathJsonExpression,
  v: MathJsonExpression
): boolean {
  const name = symbol(v);
  if (name === null) return false;
  const bound = new Set<string>();
  const visit = (x: MathJsonExpression): boolean => {
    const s = symbol(x);
    if (s !== null)
      return s !== name && !bound.has(s) && !DIFFERENTIAND_CONSTANTS.has(s);
    const ops = operands(x) ?? [];
    // The bound variables of a function literal, an integral, a sum or a
    // product are not variables of the differentiand.
    const h = operator(x);
    if (
      h === 'Function' ||
      h === 'Integrate' ||
      h === 'Sum' ||
      h === 'Product'
    ) {
      const names = ops
        .slice(1)
        .map((op) => symbol(op) ?? symbol(operand(op, 1)))
        .filter((n): n is string => n !== null && !bound.has(n));
      for (const n of names) bound.add(n);
      const result = ops[0] !== undefined && visit(ops[0]);
      for (const n of names) bound.delete(n);
      // The bounds of a `Limits` (`n` in `k = 1..n`) are outside the scope
      if (result) return true;
      return ops
        .slice(1)
        .some((op) => (operands(op) ?? []).slice(1).some(visit));
    }
    // In an inner derivative `D(f, x, y)`, a symbol `f` is the function, not
    // a variable: read its variables, and its differentiand when it is not a
    // symbol.
    if (operator(x) === 'D')
      return (
        (symbol(ops[0]) === null && ops[0] !== undefined && visit(ops[0])) ||
        ops.slice(1).some(visit)
      );
    return ops.some(visit);
  };
  return visit(expr);
}

/**
 * Serialize `["D", fn, v1, v2, …]` (two or more variable operands) in the
 * Leibniz partial-derivative spelling, for example
 * `\frac{\partial^{3}f}{\partial x^{2}\,\partial y}` for `["D", f, x, x, y]`.
 *
 * - The numerator holds the total order of the derivative, followed by the
 *   differentiand. The differentiand is always in the numerator (never after
 *   the fraction), because a differentiand that trails the fraction extends
 *   to the end of the enclosing sum when it is parsed again.
 * - The denominator lists the variables in the order of the operands. A run
 *   of CONSECUTIVE equal variables is grouped as a power (`\partial x^{2}`).
 *   Equal variables that are not consecutive are written separately
 *   (`\partial x\,\partial y\,\partial x`), because grouping them would
 *   change the order of the operands when the expression is parsed again.
 * - The differentiand is delimited by the same rule as in the one-variable
 *   spelling (`wrapShort`): a sum or a product is written in parentheses,
 *   `\partial^{2}(xy)`, and a symbol, a power or a function application is
 *   not, `\partial^{3}x^3`. The `\partial^{n}` marker in a numerator does
 *   not capture what follows it, so the differentiand is parsed as an
 *   ordinary expression.
 *
 * The parser (`parseFraction()` and the `\partial` entry in
 * `definitions-other.ts`) reads this spelling back to a flat `D` with the
 * same variable operands.
 */
function serializeMultiVariableDerivative(
  serializer: Serializer,
  fn: MathJsonExpression,
  vars: ReadonlyArray<MathJsonExpression>
): string {
  // Use the body of a `Function` operand, as the one-variable spelling does:
  // `["Function", ["Sin", "x"], "x"]` is written `\sin(x)`.
  const body = operator(fn) === 'Function' ? (operand(fn, 1) ?? fn) : fn;

  const fnLatex = serializer.wrapShort(body);

  // Group consecutive runs of the same variable. Two variables are the same
  // when they serialize to the same LaTeX.
  const groups: { latex: string; count: number }[] = [];
  for (const v of vars) {
    const latex = serializer.serialize(v);
    const last = groups[groups.length - 1];
    if (last && last.latex === latex) last.count += 1;
    else groups.push({ latex, count: 1 });
  }

  const denom = groups
    .map(
      ({ latex, count }) =>
        `\\partial ${latex}` + (count > 1 ? `^{${count}}` : '')
    )
    .join('\\,');

  return `\\frac{\\partial^{${vars.length}}${fnLatex}}{${denom}}`;
}
