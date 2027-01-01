import { MathJsonExpression } from '../../../math-json/types.js';
import { numberListHandler } from '../number-list-handlers.js';
import {
  machineValue,
  rationalValue,
  operand,
  nops,
  operator,
  operands,
  symbol,
  stringValue,
  isEmptySequence,
  missingIfEmpty,
  isNumberExpression,
  MISSING,
  getSequence,
  isOffsetReadingJson,
} from '../../../math-json/utils.js';
import { reducedRationalFromDecimal } from '../../numerics/rationals.js';
import { isFloatSpelling } from '../../numerics/expression.js';
import {
  Serializer,
  Parser,
  Terminator,
  LatexDictionary,
  MULTIPLICATION_PRECEDENCE,
  ADDITION_PRECEDENCE,
  ARROW_PRECEDENCE,
  DIVISION_PRECEDENCE,
  POSTFIX_PRECEDENCE,
  COMPARISON_PRECEDENCE,
  EXPONENTIATION_PRECEDENCE,
} from '../types.js';
import { latexTemplate } from '../serializer-style.js';
import { complexPartShape } from '../serialize-number.js';
import {
  ALWAYS_DECLARED_CONSTANTS,
  PIPE_TOPIC_MARKER,
  derivativeOrder,
} from './definitions-core.js';
import {
  parseQuotientRingFraction,
  serializeListDomain,
} from './definitions-sets.js';
import { withoutFunctionArgumentStop } from './definitions-trigonometry.js';
import { parseBigOperatorBody } from './definitions-calculus.js';
import { parseSymbol } from '../parse-symbol.js';
import {
  endsTabularCell,
  endsWithSuperscript,
  joinLatex,
  supsub,
} from '../tokenizer.js';
import {
  DELIMITER_SHORTHAND,
  OPEN_DELIMITER_PREFIX,
  OPENING_PARENTHESIS,
} from '../delimiter-tables.js';
import {
  getSymbolToUnicode,
  isLetterToken,
  isOperandStartToken,
  matchingBracket,
  operandEnd,
} from '../lenient-ambiguity.js';

import { normalizeAngle, formatDMS } from '../serialize-dms.js';
import { roundMeasurementForDisplay } from '../../numerics/strings.js';

/** A serialized term that opens with an index bracket, the triggers of the
 * postfix `At` operator: `[`, `\lbrack`, `\left[` or `\left\lbrack`. */
const INDEX_BRACKET = /^(\\left\s*)?(\[|\\lbrack(?![a-zA-Z]))/;

/**
 * True when the serialized body of an absolute value carries a plain vertical
 * bar of its own — a nested absolute value, written `\vert` or `|`.
 *
 * `\lvert`, `\rvert` and `\Vert` are not plain bars: each says which side of
 * a pair it is on, so none of them can be taken for the close of the
 * enclosing absolute value.
 */
function bodyContainsBar(latex: string): boolean {
  // A LaTeX command name is a maximal run of letters, so the backslash has to
  // sit right before `vert`: `\lvert` and `\rvert` do not contain `\vert`.
  return latex.includes('\\vert') || latex.includes('|');
}

/** True when `latex` has a bare bar `|`: one that is not `\|` and does not
 * follow `\left`, `\right` or `\middle`. */
function bodyContainsBareBar(latex: string): boolean {
  // Remove the bars that are not bare, then look for one that is left.
  return latex.replace(/\\(?:left|right|middle)?\|/g, '').includes('|');
}

/**
 * Serialize `Abs`.
 *
 * The bars are those of the `absoluteValueStyle` option: `\left|x\right|`
 * (the default, CE-2512 C4), `\lvert x\rvert`, or bare bars `|x|`. A plain
 * `\vert` is an ordinary symbol in TeX: `\vert-x\vert` is spaced as a
 * subtraction, and the bars do not scale.
 *
 * With bare bars, a body that carries a bar of its own is fenced with
 * `\left|…\right|` instead: without `\left`/`\right` nothing says which
 * bar of a run opens and which closes, so `||x|-1|` has to be guessed at,
 * both when the expression is read back and when a reader looks at it. A
 * body with a bare bar (written by an inner absolute value with bare bars)
 * is put in braces, `\left|{|x||y|}\right|`, with any of the styles: the
 * braces keep that bar next to `\left|` or to another bar from reading as a
 * norm, as `\left||x||y|\right|` reads `||`.
 *
 * The `groupStyle` option `'big'` writes `\Bigl\vert x\Bigr\vert`.
 */
function serializeAbs(
  serializer: Serializer,
  expr: MathJsonExpression
): string {
  const style = serializer.groupStyle(expr, serializer.level + 1);
  const inner = serializer.serialize(operand(expr, 1));
  if (style === 'big')
    return joinLatex(['\\Bigl\\vert', inner, '\\Bigr\\vert']);
  const bars = serializer.options.absoluteValueStyle(expr, serializer.level);
  if (bars === 'lvert') return joinLatex(['\\lvert', inner, '\\rvert']);
  if (bars === 'bar' && style !== 'scaled' && !bodyContainsBar(inner))
    return joinLatex(['|', inner, '|']);
  const body = bodyContainsBareBar(inner) ? `{${inner}}` : inner;
  return joinLatex(['\\left|', body, '\\right|']);
}

/**
 * True when `\#` at the current position of `parser` (just after the `\#`
 * token) can be the number of elements of the operand that follows it.
 *
 * It cannot when the symbol `hash` (which `\#` spells) has a definition of
 * its own: a declared type, a value, or a function type (declared, or
 * inferred from an application `hash(x)`). A declaration that the engine
 * inferred from an earlier use of `\#` as a symbol (`\#+1` makes `hash` a
 * number) does not count: it has no value, and the user did not write it.
 *
 * It cannot either when the next token starts an operator that applies to
 * `\#` as a symbol: `+`, `-`, a subscript, a superscript, a prime or `!`
 * (`\#+1`, `\#_1`, `\#^2`). An operator that the operand cannot start with,
 * such as `\le` or `\cdot`, gives an operand that holds an `Error`, which
 * the caller rejects.
 */
function hashIsCount(parser: Parser): boolean {
  const hash = parser.resolveSymbol('hash');
  if (
    hash !== undefined &&
    (hash.inferred !== true ||
      (!hash.type.isUnknown && hash.type.matches('function')))
  )
    return false;
  const start = parser.index;
  parser.skipSpace();
  const next = parser.peek;
  parser.index = start;
  return !HASH_SYMBOL_FOLLOWERS.has(next);
}

/** The tokens after which `\#` is the symbol `hash` (see `hashIsCount()`). */
const HASH_SYMBOL_FOLLOWERS: ReadonlySet<string> = new Set([
  '+',
  '-',
  '_',
  '^',
  "'",
  '!',
  '\\prime',
]);

/** True when `expr` is an `Error` or has an `Error` in it. */
function containsError(expr: MathJsonExpression): boolean {
  if (operator(expr) === 'Error') return true;
  return operands(expr).some(containsError);
}

/**
 * `Count(S)` of a set or a string `S` is spelled `|S|`, as `Abs` is: the
 * parser reads `|S|` as `Abs(S)`, and the compute engine writes `Abs` of a
 * set or a string as `Count` (`isCardinalityOperand`), so the spelling
 * parses back to the same expression.
 *
 * Every other `Count` is spelled `\mathrm{Count}(…)`: `|L|` of a list `L` is
 * the absolute value of each element, not the number of elements.
 *
 * The compute engine supplies the `readsAsCardinality` option, which reads
 * the type of the operand. Without it (the `LatexSyntax` class used alone,
 * with no types), only a `Set` literal, `EmptySet` and a string literal get
 * the `|S|` spelling.
 */
function serializeCount(
  serializer: Serializer,
  expr: MathJsonExpression
): string {
  if (nops(expr) === 1) {
    const arg = operand(expr, 1)!;
    const isCardinality =
      serializer.options.readsAsCardinality?.(arg) ??
      (operator(arg) === 'Set' ||
        symbol(arg) === 'EmptySet' ||
        stringValue(arg) !== null);
    if (isCardinality) return serializeAbs(serializer, expr);
  }
  return serializer.serializeFunction(expr);
}

/**
 * The subscript that carries the order of a norm: `‖v‖_1`, `‖v‖_\infty`,
 * `‖v‖_F`, `‖v‖_{3/2}`.
 *
 * `Norm(v)` is written without a subscript and `Norm(v, 2)` as `‖v‖_2`, so
 * that each reads back as itself. The `Norm` operator spells the maximum
 * norm as the symbol `PositiveInfinity` or the string `"Infinity"`, and the
 * Frobenius norm as the string `"Frobenius"`. Every other order — a p-norm's
 * `p`, or an expression the operator has no value for — is written as a
 * general subscript, which is what the parser reads back. A number of large
 * magnitude goes down that generic path too: `1e400` is a finite order, and
 * projecting it to a machine infinity would write the maximum norm instead.
 *
 * @param order The second operand of `Norm`, or `null` when there is none.
 */
function serializeNormOrder(
  serializer: Serializer,
  order: MathJsonExpression | null
): string {
  if (order === null) return '';
  if (symbol(order) === 'PositiveInfinity' || stringValue(order) === 'Infinity')
    return '_\\infty';
  if (stringValue(order) === 'Frobenius') return '_F';
  const s = serializer.serialize(order);
  // A single token needs no braces, and `‖v‖_1` is how an order of 1 is
  // conventionally written.
  return s.length === 1 ? `_${s}` : `_{${s}}`;
}

/**
 * If expression is a product, collect all the terms with a
 * negative exponents in the denominator, and all the terms
 * with a positive exponent (or no exponent) in the numerator.
 *
 * A number to a negative integer power other than -1 (`10^{-30}`) goes in
 * neither: it is returned in the third list, and is written as a factor
 * after the fraction. In a `\frac`, the parser computes it with the other
 * exact numbers: `\frac{3}{10^{30}}` and `\frac{3\times10^{-30}}{7}` parse
 * back as rationals, not as products with the power `10^{-30}`. A power
 * alone is written as a power for the same reason (`serializePower()`).
 */
function numeratorDenominator(
  expr: MathJsonExpression,
  serializer?: Serializer
): [MathJsonExpression[], MathJsonExpression[], MathJsonExpression[]] {
  if (operator(expr) !== 'Multiply') return [[], [], []];
  const numerator: MathJsonExpression[] = [];
  const denominator: MathJsonExpression[] = [];
  const powers: MathJsonExpression[] = [];
  const factors = operands(expr);
  for (const arg of factors) {
    // A negative integer power of a base that can be a matrix stays a
    // factor of the numerator (see `keepsMatrixPower()`)
    if (serializer !== undefined && keepsMatrixPower(serializer, arg)) {
      numerator.push(arg);
      continue;
    }
    // So does a quotient by a matrix, beside another factor that can be one
    if (
      serializer !== undefined &&
      keepsMatrixQuotient(serializer, arg, factors)
    ) {
      numerator.push(arg);
      continue;
    }
    if (operator(arg) === 'Power') {
      const op1 = operand(arg, 1);
      const op2 = operand(arg, 2);
      if (operator(op2) === 'Negate') {
        const b = operand(op2, 1);
        if (op1 && b) denominator.push(['Power', op1, b]);
      } else {
        const exponentVal = machineValue(op2) ?? NaN;
        if (exponentVal === -1) {
          if (op1) denominator.push(op1);
        } else if (
          exponentVal < 0 &&
          Number.isInteger(exponentVal) &&
          isNumberExpression(op1)
        ) {
          powers.push(arg);
        } else if (exponentVal < 0) {
          if (op1) denominator.push(['Power', op1, -exponentVal]);
        } else {
          numerator.push(arg);
        }
      }
    } else if (
      (operator(arg) === 'Rational' && nops(arg) === 2) ||
      operator(arg) === 'Divide'
    ) {
      const op1 = operand(arg, 1)!;
      const op2 = operand(arg, 2)!;
      if (machineValue(op1) !== 1) numerator.push(op1);
      if (machineValue(op2) !== 1) denominator.push(op2);
    } else {
      const r = rationalValue(arg);
      if (r !== null) {
        if (r[0] !== 1) numerator.push(r[0]);
        denominator.push(r[1]);
      } else numerator.push(arg);
    }
  }
  return [numerator, denominator, powers];
}

/**
 * True when `numeratorDenominator()` would put a part of the factor `expr`
 * of a product in the denominator, or in the list of powers of numbers
 * with a negative exponent that are written after the fraction.
 */
function hasDenominator(
  expr: MathJsonExpression,
  serializer: Serializer
): boolean {
  const [, denom, powers] = numeratorDenominator(
    ['Multiply', expr],
    serializer
  );
  return denom.length > 0 || powers.length > 0;
}

/**
 * True when `expr` is a power with a negative integer exponent whose base
 * can be a matrix (the call `g(x)` of a function that was not declared, see
 * the `readsAsMatrixPowerBase` option). Such a power is the matrix inverse
 * (or a power of it) when the base is a matrix. It is written `g(x)^{-1}`,
 * not as a fraction: `\frac{1}{g(x)}` reads back as a quotient, which is
 * element-wise.
 */
function keepsMatrixPower(
  serializer: Serializer,
  expr: MathJsonExpression
): boolean {
  if (operator(expr) !== 'Power' || nops(expr) !== 2) return false;
  const exp = operand(expr, 2);
  if (exp === null || isFloatSpelling(exp)) return false;
  const n = machineValue(exp);
  if (n === null || n >= 0 || !Number.isInteger(n)) return false;
  return (
    serializer.options.readsAsMatrixPowerBase?.(
      missingIfEmpty(operand(expr, 1))
    ) === true
  );
}

/**
 * True when the factor `expr` of the product of `factors` is a quotient, and
 * the product of its divisor and another factor can be a product with a
 * matrix. The quotient is element-wise and the product is the matrix product,
 * so `B \cdot \frac{1}{A}` is not `\frac{B}{A}`.
 */
function keepsMatrixQuotient(
  serializer: Serializer,
  expr: MathJsonExpression,
  factors: ReadonlyArray<MathJsonExpression>
): boolean {
  if (operator(expr) !== 'Divide' || factors.length < 2) return false;
  const { readsAsMatrixProduct } = serializer.options;
  if (readsAsMatrixProduct === undefined) return false;
  const divisor = missingIfEmpty(operand(expr, 2));
  return factors.some(
    (x) => x !== expr && readsAsMatrixProduct(divisor, x) === true
  );
}

function parseRoot(parser: Parser): MathJsonExpression | null {
  const degree = parser.parseOptionalGroup();
  const group = parser.parseGroup();
  const base = group ?? parser.parseToken();
  if (isEmptySequence(base)) {
    // A bare `\sqrt` with nothing following is a function symbol
    // (`12 |> \sqrt` → `Sqrt`), matching `\ln`, `\lg` and `\cos`. But an
    // explicit empty radical (`\sqrt{}`) or a degree with no radicand
    // (`\sqrt[3]`) is a genuine missing-argument error.
    if (degree === null && group === null) return 'Sqrt' as MathJsonExpression;
    const missing = parser.error('missing', parser.index);
    if (degree !== null) return ['Root', missing, missingIfEmpty(degree)];
    return ['Sqrt', missing];
  }
  if (degree !== null) return ['Root', base, degree];
  return ['Sqrt', base];
}

/**
 * Parse the square root glyph `√` (U+221A). In non-strict mode, a
 * parenthesized radicand is the argument of the root, as in plain-text input:
 * `√(x+1)` is `Sqrt(x+1)`, the same as `sqrt(x+1)`. In strict mode, and for
 * any other radicand, this is the same as `\sqrt`.
 */
function parseRootGlyph(parser: Parser): MathJsonExpression | null {
  // The trigger is the one token `√`, already read
  const glyph = parser.index - 1;
  if (parser.options.strict === false) {
    const start = parser.index;
    parser.skipSpace();
    if (parser.peek === '(' || parser.matchAll(['\\left', '('])) {
      parser.index = start;
      parser.skipSpace();
      const args = parser.parseArguments('enclosure');
      if (args !== null && args.length === 1) return ['Sqrt', args[0]];
    }
    parser.index = start;
    const radicand = parseRadicandNumber(parser, glyph);
    if (radicand !== null) {
      const result: MathJsonExpression = ['Sqrt', radicand];
      emitRadicalAmbiguity(parser, glyph, true);
      return result;
    }
    parser.index = start;
  }
  const result = parseRoot(parser);
  if (parser.options.strict === false && result !== null)
    emitRadicalAmbiguity(parser, glyph);
  return result;
}

/**
 * True when the token `t`, written directly after an unbraced radicand, has
 * the second reading of a factor inside the radical: an operand start
 * (`√2x`, `√2π`) or an infinity (`√2∞` is `√2·∞`, and a person can mean
 * `√(2∞)`). A radical glyph directly after a radicand (`√2√3`) is not one:
 * that spelling is reported by the digit-before-the-glyph rule of
 * `emitRadicalAmbiguity()` (`2√3` can be the cube root of 3), and a second
 * report with a wider span would say the same thing twice.
 */
function isRadicalFollowerToken(t: string | undefined): boolean {
  return isOperandStartToken(t) || t === '∞' || t === '\\infty';
}

/**
 * True when the token `t`, written after an unbraced radicand and white
 * space, has the second reading of a factor inside the radical: everything
 * `isRadicalFollowerToken()` admits, and a radical glyph (`√2 √3` is
 * `√2·√3`, and a person can mean `√(2√3)`; `√x √y` likewise). After white
 * space there is no digit before the glyph, so no other rule reports the
 * spelling.
 */
function isSpacedRadicalFollowerToken(t: string | undefined): boolean {
  return isRadicalFollowerToken(t) || t === '√' || t === '\\sqrt';
}

/**
 * The index after the operand that starts at token `i` and follows a
 * radicand (`isSpacedRadicalFollowerToken()`). A radical glyph extends over
 * its own extent, read as the root parser reads it: white space, an optional
 * degree in brackets (`\\sqrt[3]{8}`), then the radicand — a number with its
 * decimal part (`√2.5`, as `parseRadicandNumber()` reads one), a nested
 * radical (`√√3`), or an operand as `operandEnd()` reads one (a letter, a
 * braced or parenthesized group). Any other operand ends where
 * `operandEnd()` says.
 */
function radicalFollowerEnd(
  at: (k: number) => string | undefined,
  i: number
): number {
  const t = at(i);
  if (t !== '√' && t !== '\\sqrt') return operandEnd(at, i);
  const isDigit = (k: number) => /^[0-9]$/.test(at(k) ?? '');
  let k = i + 1;
  while (at(k) === ' ') k += 1;
  if (at(k) === '[') {
    const close = matchingBracket(at, k);
    if (close < 0) return k + 1;
    k = close + 1;
    while (at(k) === ' ') k += 1;
  }
  if (at(k) === undefined) return k;
  if (at(k) === '√' || at(k) === '\\sqrt') return radicalFollowerEnd(at, k);
  if (isDigit(k) || (at(k) === '.' && isDigit(k + 1))) {
    while (isDigit(k)) k += 1;
    if (at(k) === '.' && isDigit(k + 1)) {
      k += 1;
      while (isDigit(k)) k += 1;
    }
    return k;
  }
  return operandEnd(at, k);
}

/**
 * In non-strict mode, read a number directly after the square root glyph
 * `√` at token `glyph` as the whole radicand: `√12` is `Sqrt(12)` and
 * `√2.5` is `Sqrt(2.5)`, as `sqrt12` and `sqrt2.5` are. The number is a run
 * of digits with an optional decimal part (`12`, `2.5`, `.5`), after
 * optional white space. The number ends the radicand: `√12x` is `√12·x`.
 *
 * In TeX a radicand without braces is one token: `\sqrt12` is `\sqrt{1}2`,
 * and the strict grammar keeps that reading. So a number of more than one
 * token reports `ambiguous-radical`: a person who writes LaTeX without
 * braces can mean `√1·2`. The span is the glyph and the number. A number
 * after white space is reported too: `√1 000` is `√1·0`, and a person can
 * mean `√1000`.
 *
 * Return `null`, with the index unchanged, when no number follows.
 */
function parseRadicandNumber(
  parser: Parser,
  glyph: number
): MathJsonExpression | null {
  const start = parser.index;
  const token = (i: number) => parser.latex(i, i + 1);
  const isDigit = (i: number) => /^[0-9]$/.test(token(i));
  parser.skipSpace();
  const first = parser.index;
  let end = first;
  while (isDigit(end)) end += 1;
  if (token(end) === '.' && isDigit(end + 1)) {
    end += 1;
    while (isDigit(end)) end += 1;
  }
  if (end === first || (end === first + 1 && token(first) === '.')) {
    parser.index = start;
    return null;
  }
  // The number reader is not used: it also reads digit groups (`1 000`)
  // and exponents (`1e3`), which are not part of the radicand here.
  const text = parser.latex(first, end);
  parser.index = end;
  // An operand or a `^` after the number is reported by
  // `emitRadicalAmbiguity()`, with a span that holds it (`√12x`).
  const next = token(end);
  // White space then a digit: `√1 000` is `√1·0`, and a person can mean
  // `√1000`, a number with digit groups. This span holds the number, so a
  // number of more than one token before the white space (`√12 000`) is
  // reported once, with this span.
  let j = end;
  while (token(j) === ' ') j += 1;
  // White space then an operand of one letter, a constant, a radical or an
  // infinity (`√12 x`, `√2 π`, `√12 √3`, `√12 ∞`) is reported by
  // `emitRadicalAmbiguity()` too, with a span that holds the operand; a
  // number of more than one token is then reported once, with that wider
  // span. A word of two or more letters (`√12 sin x`) is not an operand
  // there, so the number is reported here.
  const isLatin = (i: number) => /^[a-zA-Z]$/.test(token(i));
  const spacedOperand =
    j > end &&
    isSpacedRadicalFollowerToken(token(j)) &&
    !(isLatin(j) && isLatin(j + 1));
  if (j > end && isDigit(j)) {
    let k = j;
    while (isDigit(k)) k += 1;
    parser._emitAmbiguity?.('ambiguous-radical', glyph, k);
  } else if (
    end - first > 1 &&
    next !== '^' &&
    !isRadicalFollowerToken(next) &&
    !spacedOperand
  )
    parser._emitAmbiguity?.('ambiguous-radical', glyph, end);
  return { num: text.startsWith('.') ? '0' + text : text };
}

/**
 * In non-strict mode, report an `ambiguous-radical` diagnostic when the
 * extent of the square root glyph `√` at token `glyph`, just read, has a
 * second common reading:
 *
 * - an unbraced radicand directly followed by an operand: `√2π` is `√2·π`,
 *   and a person can mean `√(2π)` (also `√2x`, `√xy`, and an infinity:
 *   `√2∞`);
 * - an unbraced radicand directly followed by `^`: `√x²` is `(√x)²`, and a
 *   person can mean `√(x²)`;
 * - a digit directly before the glyph: `3√8` is `3·√8`, and a person can
 *   mean the cube root of 8. Also a Latin letter: `t√y` is `t·√y`, and a
 *   person can mean the root of index `t`;
 * - a radicand that is one letter or a number, then white space and an
 *   operand: `√a b` is `√a·b` and `√2 x` is `√2·x`, and a person can mean
 *   `√(ab)` or `√(2x)`. A radical or an infinity is such an operand: `√2 √3`
 *   is `√2·√3` and `√2 ∞` is `√2·∞`, and a person can mean `√(2√3)` or
 *   `√(2∞)`.
 *
 * The span starts at the glyph and ends after the operand that has the
 * second reading (`√2π`, `√x²`, `√xy`, `√a b`, `√2 x`, `√2 √3`). The reading
 * does not change.
 */
function emitRadicalAmbiguity(
  parser: Parser,
  glyph: number,
  // True when the radicand is the number read by `parseRadicandNumber()`,
  // which skips white space and an empty group `{}` before the number: the
  // radicand of `√{}12` is not braced.
  numberRadicand = false
): void {
  if (!parser._emitAmbiguity) return;
  const token = (i: number) => (i < 0 ? '' : parser.latex(i, i + 1));
  // The token at index `i`, or `undefined` after the end of the input
  const at = (i: number) => token(i) || undefined;
  // The span of `3√8` starts at the glyph, not at the digit: the parser
  // removes a diagnostic of a branch it abandons only when the span starts
  // inside that branch, and the branch that reads the root starts at the
  // glyph.
  // A Latin letter directly before the glyph (`t√y`, `n√x`) is reported as
  // a digit is: a person can mean the root of index `t`. A Greek letter or a
  // constant (`π√2`) is not an index. The letter must be an operand of one
  // letter: it is not reported when the token before it is a letter (the
  // end of a word or a function name, `sin√x`, `ln√x`) or a `√` (the letter
  // is the previous radicand, `√x√y`).
  const before = token(glyph - 1);
  const isLetter = (t: string) => /^[a-zA-Z]$/.test(t);
  const beforeLetter = token(glyph - 2);
  if (
    /^[0-9]$/.test(before) ||
    (isLetter(before) && !isLetter(beforeLetter) && beforeLetter !== '√')
  )
    parser._emitAmbiguity('ambiguous-radical', glyph, parser.index);
  // A braced radicand (`√{2π}`) has a clear end
  const radicand = token(glyph + 1);
  if (
    !numberRadicand &&
    (radicand === '{' || radicand === '(' || radicand === '\\left')
  )
    return;
  const next = token(parser.index);
  if (next === '^' || isRadicalFollowerToken(next)) {
    parser._emitAmbiguity(
      'ambiguous-radical',
      glyph,
      operandEnd(at, parser.index)
    );
    return;
  }
  // A radicand that is one letter or a number, then white space and an
  // operand: `√a b` is `√a·b` and `√2 x` is `√2·x`, and a person can mean
  // `√(ab)` or `√(2x)`, as for `√2π`. A word of two or more letters after
  // the white space is not reported: a function name (`√x sin x`,
  // `√2 sin x`), a differential (`√x dx`) or the word `in`. A letter with
  // an unbraced subscript of digits or letters is one name, as one letter
  // is: `√a_1 b` is `√a_1·b`. A digit after a number radicand and white
  // space (`√1 000`) is a digit group, reported by `parseRadicandNumber()`.
  if (next !== ' ') return;
  const subscripted =
    token(glyph + 2) === '_' &&
    parser.index > glyph + 3 &&
    Array.from({ length: parser.index - glyph - 3 }, (_, k) =>
      token(glyph + 3 + k)
    ).every((t) => /^[a-zA-Z0-9]$/.test(t));
  if (!numberRadicand) {
    if (parser.index !== glyph + 2 && !subscripted) return;
    if (!isLetterToken(radicand) && !isLetterToken(letterOf(radicand))) return;
  }
  let j = parser.index;
  while (token(j) === ' ') j += 1;
  const operand = token(j);
  if (!isSpacedRadicalFollowerToken(operand)) return;
  if (numberRadicand && /^[0-9]$/.test(operand)) return;
  if (/^[a-zA-Z]$/.test(operand) && /^[a-zA-Z]$/.test(token(j + 1))) return;
  parser._emitAmbiguity('ambiguous-radical', glyph, radicalFollowerEnd(at, j));
}

/** The letter of a LaTeX command for a letter (`\alpha` is `α`), or `''`. */
function letterOf(command: string): string {
  return getSymbolToUnicode().get(command) ?? '';
}

function negateNumberLiteral(
  expr: number | string | { num: string }
): MathJsonExpression {
  if (typeof expr === 'number') return -expr;

  if (typeof expr === 'string') {
    if (expr.startsWith('-')) return expr.slice(1);
    if (expr.startsWith('+')) return '-' + expr.slice(1);
    return '-' + expr;
  }

  const num = expr.num;
  if (num.startsWith('-')) return { num: num.slice(1) };
  if (num.startsWith('+')) return { num: '-' + num.slice(1) };
  return { num: '-' + num };
}

/**
 * Raw-MathJSON predicate mirroring `isContinuationOperand` (its
 * Expression counterpart in `boxed-expression/type-guards.ts`): true when
 * `expr` carries a `ContinuationPlaceholder` reachable through additive
 * structure (`Add`/`Subtract`/`Negate`). Used at parse time, where operands are
 * still raw MathJSON, to detect an ellipsis buried in the bottom-up `Subtract`
 * groupings the parser emits.
 */
function rawHasContinuation(
  parser: Parser,
  expr: MathJsonExpression | null | undefined
): boolean {
  if (expr === null || expr === undefined) return false;
  if (symbol(expr) === 'ContinuationPlaceholder') return true;
  const h = operator(expr);
  if (h === 'Add' || h === 'Subtract' || h === 'Negate') {
    // The parser's owned `Add` chain never carries a continuation: the `Add`
    // infix parser below is the only producer of owned `Add` chains, and it
    // keeps a chain as the owned array only when this very check found no
    // continuation in it (a chain that has one is replaced by the expanded
    // copy from `expandContinuationAdd`, which is not owned). Answering from
    // that fact instead of re-walking the accumulated operands is what keeps a
    // long flat `a+b+c+…` chain linear: without it the ellipsis check was
    // O(k) per `+`, ~80% of the raw-parse time of a 12 000-term sum.
    if (h === 'Add' && expr === parser.ownedChain) return false;
    return operands(expr).some((op) => rawHasContinuation(parser, op));
  }
  return false;
}

/**
 * Expand a top-level additive operand into signed `Add` terms, rewriting a
 * `Subtract` grouping (including a left-nested run like `a - b - c`) into its
 * minuend followed by an explicit `['Negate', subtrahend]`. Non-`Subtract`
 * operands pass through unchanged.
 *
 * Applied by the `Add` infix parser only when the additive chain carries an
 * ellipsis, so the visible signed samples survive canonicalization instead of
 * pair-folding (`Subtract(2,3)` → `-1`) before the `Interpret` recognizer runs.
 */
function expandAdditiveTerm(expr: MathJsonExpression): MathJsonExpression[] {
  if (operator(expr) === 'Subtract') {
    const lhs = operand(expr, 1)!;
    const rhs = operand(expr, 2)!;
    return [...expandAdditiveTerm(lhs), ['Negate', rhs] as MathJsonExpression];
  }
  return [expr];
}

/**
 * When an additive chain carries a `ContinuationPlaceholder` (`\dots` in a
 * sum), rewrite its top-level `Subtract` groupings into explicit `Negate`
 * terms so the notational samples reach the `Interpret` recognizer intact.
 * Returns `result` unchanged when there is no ellipsis (regression-critical:
 * ordinary sums/differences must parse byte-identically).
 */
function expandContinuationAdd(
  parser: Parser,
  result: MathJsonExpression,
  lhs: MathJsonExpression,
  rhs: MathJsonExpression
): MathJsonExpression {
  if (operator(result) !== 'Add') return result;
  // `result` is `lhs` with `rhs` folded in (possibly `lhs`'s own array,
  // extended in place by `parser._appendAssociativeOperand`), so it carries a
  // continuation exactly when `lhs` or `rhs` does. Asking about `lhs` and
  // `rhs` rather than walking `result`'s operands is what keeps a long flat
  // chain linear: `lhs` is the previous step's `Add` — the parser's owned
  // chain when it was built here, answered in O(1) by `rawHasContinuation`.
  // (When `lhs` was extended in place it is `result` itself, and the owned
  // chain: the O(1) answer describes it as built WITHOUT `rhs`, which is
  // exactly what the `||` needs.)
  const has =
    rawHasContinuation(parser, lhs) || rawHasContinuation(parser, rhs);
  if (!has) return result;
  // Not the owned chain: an owned `Add` chain must carry no continuation.
  const terms: MathJsonExpression[] = [];
  for (const op of operands(result)) terms.push(...expandAdditiveTerm(op));
  return ['Add', ...terms] as MathJsonExpression;
}

/**
 * Serialize `Measurement(value, error)` → `value \pm error`.
 *
 * When both operands are plain (machine) numbers, the physics significant-
 * figures convention is applied: round the error to 1 significant figure, then
 * round the nominal to the error's decimal place. Exact/symbolic operands (e.g.
 * a radical error from `evaluate()`) are serialized losslessly.
 */
function serializeMeasurement(
  serializer: Serializer,
  expr: MathJsonExpression | null
): string {
  if (!expr) return '\\pm';
  const op1 = operand(expr, 1);
  const op2 = operand(expr, 2);
  if (op1 === null) return '\\pm';
  if (op2 === null) return serializer.serialize(op1);

  const v = machineValue(op1);
  const e = machineValue(op2);
  if (
    v !== null &&
    e !== null &&
    Number.isFinite(v) &&
    Number.isFinite(e) &&
    e > 0
  ) {
    const { value, error } = roundMeasurementForDisplay(
      v,
      e,
      serializer.options.digits
    );
    return joinLatex([value, '\\pm', error]);
  }
  return joinLatex([
    serializer.serialize(op1),
    '\\pm',
    serializer.serialize(op2),
  ]);
}

// A leading minus binds less tightly than the exponent, including when the
// base is a negative number literal rather than a Negate expression.
function serializePowerBase(
  serializer: Serializer,
  base: MathJsonExpression | null | undefined
): string {
  const latex = serializer.wrapPowerBase(base);
  return latex.startsWith('-') ? serializer.wrapString(latex, 'normal') : latex;
}

function serializeRoot(
  serializer: Serializer,
  style: 'radical' | 'quotient' | 'solidus',
  base: MathJsonExpression | null | undefined,
  degree: MathJsonExpression | null | undefined
): string {
  if (base === null || base === undefined) return '\\sqrt{}';
  degree = degree ?? 2;
  // The exponent form of a root is a `Power`-style base: `wrapPowerBase`
  // fences a nested power or a factorial (same rule as the generic Power
  // path, see `serializePower` below).
  if (style === 'solidus') {
    return supsub(
      '^',
      serializePowerBase(serializer, base),
      '1/' + serializer.serialize(degree)
    );
  } else if (style === 'quotient') {
    return supsub(
      '^',
      serializePowerBase(serializer, base),
      '\\frac{1}{' + serializer.serialize(degree) + '}'
    );
  }

  // A float degree is written out, also when its value is 2: `\\sqrt{2}` is
  // read back as the exact square root, and `Root(2, 2.0)` is a float.
  const degreeValue = machineValue(degree);
  if (degreeValue === 2 && !isFloatSpelling(degree))
    return '\\sqrt{' + serializer.serialize(base) + '}';

  // It's the n-th root
  return (
    '\\sqrt[' +
    serializer.serialize(degree) +
    ']{' +
    serializer.serialize(base) +
    '}'
  );
}

// ─────────────────────────────────────────────────────────────────────────
//  Series display order: sort `Add` operands so a `BigO` remainder term
//  (from `Series()`, see `symbolic/series.ts`) prints in textbook order.
//
//  This is purely a SERIALIZATION concern: canonical `Add` order (see
//  `boxed-expression/order.ts`, which is untouched and not reimplemented
//  here) is highest-degree-first for a stable internal representation, but
//  that reads as `x^5/120 - x^3/6 + x + O(x^7)` instead of the textbook
//  `x - x^3/6 + x^5/120 + O(x^7)`, and can place the `BigO` term mid-sum.
//  All of this is a no-op — same array, same order — for any `Add` that has
//  no `BigO` operand.
// ─────────────────────────────────────────────────────────────────────────

/** Named mathematical constants, excluded when inferring the series variable
 * from a `BigO` argument (e.g. `BigO((x - \pi)^7)` when expanding at
 * `x0 = \pi`: the series variable is `x`, not `Pi`). */
const NAMED_CONSTANTS = new Set([
  'Pi',
  'ExponentialE',
  'ImaginaryUnit',
  'GoldenRatio',
  'EulerGamma',
  'CatalanConstant',
  'MachineEpsilon',
]);

/** Does `expr` (raw MathJSON) mention `variable` anywhere? */
function jsonHasSymbol(expr: MathJsonExpression, variable: string): boolean {
  const s = symbol(expr);
  if (s !== null) return s === variable;
  for (const op of operands(expr)) if (jsonHasSymbol(op, variable)) return true;
  return false;
}

/** First non-constant symbol found in `expr` (pre-order), or `null`. */
function findSeriesVariable(expr: MathJsonExpression): string | null {
  const s = symbol(expr);
  if (s !== null) return NAMED_CONSTANTS.has(s) ? null : s;
  for (const op of operands(expr)) {
    const found = findSeriesVariable(op);
    if (found !== null) return found;
  }
  return null;
}

/**
 * The degree of `expr` as a (possibly Laurent, i.e. negative-exponent) power
 * of `variable` — e.g. `1/x` and `x^{-1}` are both degree `-1`. Returns
 * `undefined` when `expr` is not expressible as a single power of `variable`
 * (e.g. it mentions the variable inside a transcendental function): callers
 * should treat that as degree `0` (see module doc).
 *
 * Deliberately NOT a reuse of `boxed-expression/polynomials.ts`'s
 * `polynomialDegree`: that helper is scoped to genuine (non-negative-integer
 * exponent) polynomials, and operates on `Expression`, not raw
 * MathJSON — neither fits the Laurent-degree, serialization-time need here.
 */
function seriesTermDegree(
  expr: MathJsonExpression,
  variable: string
): number | undefined {
  if (isNumberExpression(expr)) return 0;

  const s = symbol(expr);
  if (s !== null) return s === variable ? 1 : 0;

  const op = operator(expr);
  if (!op) return 0;

  if (op === 'Negate') return seriesTermDegree(operand(expr, 1)!, variable);

  if (op === 'Multiply') {
    let total = 0;
    for (const factor of operands(expr)) {
      const d = seriesTermDegree(factor, variable);
      if (d === undefined) return undefined;
      total += d;
    }
    return total;
  }

  if (op === 'Divide') {
    const num = seriesTermDegree(operand(expr, 1)!, variable);
    const denom = seriesTermDegree(operand(expr, 2)!, variable);
    if (num === undefined || denom === undefined) return undefined;
    return num - denom;
  }

  if (op === 'Power') {
    const base = operand(expr, 1)!;
    const exp = operand(expr, 2)!;
    const baseDeg = seriesTermDegree(base, variable);
    if (baseDeg === undefined) return undefined;
    if (baseDeg === 0) return jsonHasSymbol(exp, variable) ? undefined : 0;
    const expVal = machineValue(exp);
    if (expVal === null || !Number.isInteger(expVal)) return undefined;
    return baseDeg * expVal;
  }

  // `Power(_, 2)` is rewritten to `Square(_)` by the JSON "pretty" pass that
  // runs ahead of LaTeX serialization (see `boxed-expression/serialize.ts`),
  // so `x^2` arrives here as `["Square", "x"]`, not `["Power", "x", 2]`.
  if (op === 'Square') {
    const baseDeg = seriesTermDegree(operand(expr, 1)!, variable);
    return baseDeg === undefined ? undefined : baseDeg * 2;
  }

  // `(x - x0)` — the "shifted variable" building block of a Taylor series
  // expanded at a non-zero `x0` — is degree 1, same as bare `x`: take the
  // highest degree among the (defined-degree) terms, ignoring any constant
  // offset such as `x0`.
  if (op === 'Add' || op === 'Subtract') {
    let maxDeg: number | undefined;
    for (const term of operands(expr)) {
      const d = seriesTermDegree(term, variable);
      if (d !== undefined && (maxDeg === undefined || d > maxDeg)) maxDeg = d;
    }
    return maxDeg;
  }

  // Any other operator (Sin, Cos, Ln, Rational, Sqrt, BigO, ...): a constant
  // if it doesn't mention `variable`, otherwise not a simple power term
  // (falls back to degree 0 in the caller — see module doc).
  return jsonHasSymbol(expr, variable) ? undefined : 0;
}

/** If `expr` is a `BigO` term or its negation (`Negate(BigO(...))`), return
 * the `BigO` argument; otherwise `null`. */
function bigOArgument(expr: MathJsonExpression): MathJsonExpression | null {
  let e = expr;
  if (operator(e) === 'Negate') e = operand(e, 1)!;
  if (operator(e) === 'BigO') return operand(e, 1);
  return null;
}

/**
 * Reorder the operands of a top-level `Add` into textbook series order when
 * (and only when) they include a `BigO` remainder term:
 *
 *   - ascending degree in the series variable when the `BigO` argument's
 *     degree is non-negative (Taylor expansion at a finite point), or
 *   - descending degree when it is negative (asymptotic/Laurent expansion,
 *     e.g. `\pi/2 - 1/x + 1/(3x^3) + O(x^{-7})`),
 *
 * with the `BigO` term(s) always last.
 *
 * Returns the SAME array reference, untouched, when there is no `BigO`
 * operand or no series variable can be inferred — ordinary sums are
 * byte-identical to before this function existed.
 */
function reorderSeriesTerms(
  ops: ReadonlyArray<MathJsonExpression>
): ReadonlyArray<MathJsonExpression> {
  const bigOArgs = ops.map(bigOArgument);
  if (!bigOArgs.some((a) => a !== null)) return ops;

  let variable: string | null = null;
  for (const arg of bigOArgs) {
    if (arg === null) continue;
    variable = findSeriesVariable(arg);
    if (variable !== null) break;
  }
  if (variable === null) return ops;

  const firstBigOArg = bigOArgs.find((a) => a !== null)!;
  const ascending = (seriesTermDegree(firstBigOArg, variable) ?? 0) >= 0;

  const terms: MathJsonExpression[] = [];
  const bigOTerms: MathJsonExpression[] = [];
  for (let i = 0; i < ops.length; i++) {
    if (bigOArgs[i] !== null) bigOTerms.push(ops[i]);
    else terms.push(ops[i]);
  }

  const degreeOf = (t: MathJsonExpression) =>
    seriesTermDegree(t, variable!) ?? 0;
  terms.sort((a, b) =>
    ascending ? degreeOf(a) - degreeOf(b) : degreeOf(b) - degreeOf(a)
  );

  return [...terms, ...bigOTerms];
}

function serializeAdd(
  serializer: Serializer,
  expr: MathJsonExpression
): string {
  // "add" doesn't increase the "level" for styling purposes
  // so, preventively decrease it now.
  serializer.level -= 1;

  const name = operator(expr);
  let result = '';
  let arg = operand(expr, 1);
  // Note: This Negate case is not expected to be hit because Negate has its
  // own serialize handler (defined in definitions.ts via makeSerializeHandler).
  // This function is only registered as the serializer for 'Add', so `name`
  // should always be 'Add' or 'Subtract'. Kept for defensive purposes.
  if (name === 'Negate') {
    result = '-' + serializer.wrap(arg, ADDITION_PRECEDENCE + 1);
  } else if (name === 'Subtract') {
    result = serializer.wrap(arg, ADDITION_PRECEDENCE);
    const arg2 = operand(expr, 2);
    if (arg2 !== null) {
      const term = serializer.wrap(arg2, ADDITION_PRECEDENCE);
      if (term[0] === '-') result += '+' + term.slice(1);
      else if (term[0] === '+') result += '-' + term.slice(1);
      else result = result + '-' + term;
    }
  } else if (name === 'Add') {
    // Textbook series order: if this sum has a `BigO` remainder term (from
    // `Series()`), display it by ascending/descending degree in the series
    // variable with `BigO` last, instead of the canonical (highest-degree
    // first) operand order. A no-op — `ops` is the same array, in the same
    // order — for any `Add` without a `BigO` operand. See
    // `reorderSeriesTerms` above.
    const ops = reorderSeriesTerms(operands(expr));

    // A mixed number (`2\frac{1}{2}`): see `mixedNumberLatex()`.
    const mixed = mixedNumberLatex(serializer, ops);
    if (mixed !== null) {
      serializer.level += 1;
      return mixed;
    }

    // If we have (-a)+b, we want to render it as b-a
    if (serializer.options.prettify && ops.length === 2) {
      const [first, firstSign] = unsign(ops[0]);
      const [second, secondSign] = unsign(ops[1]);
      if (firstSign < 0 && secondSign > 0) {
        result =
          wrapAddTerm(serializer, second) +
          '-' +
          wrapSubtractedTerm(serializer, first);
        serializer.level += 1;
        return result;
      }
    }

    // The leading term normally needs no wrap (nothing precedes it that
    // could capture it), but a `Range` absorbs TRAILING material into its
    // end operand on re-parse (`0..(L-1)+3` → `Range(0, L+2)` — its end
    // parses at minPrec 270, below Add), so it must be parenthesized even
    // in first position (Tycho item 48; same class as the `Mod` handling
    // in `serializeMultiply`).
    result =
      operator(ops[0]) === 'Range'
        ? serializer.wrap(ops[0], ADDITION_PRECEDENCE)
        : serializer.serialize(ops[0]);
    for (let i = 1; i < ops.length; i++) {
      arg = ops[i];
      if (serializer.options.prettify) {
        const [newArg, sign] = unsign(arg);
        const term =
          sign > 0
            ? wrapAddTerm(serializer, newArg)
            : wrapSubtractedTerm(serializer, newArg);
        if (sign > 0) {
          if (term.startsWith('+') || term.startsWith('-')) result += term;
          else result += '+' + term;
        } else {
          if (term.startsWith('+')) result += '-' + term.slice(1);
          else if (term.startsWith('-')) result += '+' + term.slice(1);
          else result += '-' + term;
        }
      } else {
        const term = wrapAddTerm(serializer, arg);
        if (term[0] === '-' || term[0] === '+') result += term;
        else result += '+' + term;
      }
    }
  }

  // Restore the level
  serializer.level += 1;

  return result;
}

/**
 * Serialize a term that follows a minus sign in a sum. A sum or a difference
 * after a minus sign must be in parentheses: `y-(a+b)`, `y-(-1-x)`. Without
 * them, the minus sign applies to the first term only, and `y-a+b` is a
 * different value. Any other term is serialized as by `wrapAddTerm()`.
 */
function wrapSubtractedTerm(
  serializer: Serializer,
  term: MathJsonExpression
): string {
  const h = operator(term);
  if (h === 'Add' || h === 'Subtract')
    return serializer.wrap(term, ADDITION_PRECEDENCE + 3);
  return wrapAddTerm(serializer, term);
}

/**
 * Serialize a term of a sum or a difference, in parentheses when its
 * precedence is lower than `prec` (the precedence of `Add` by default). A pure imaginary number
 * `['Complex', 0, im]` has no parentheses: it serializes as a product
 * (`2\imaginaryI`, `-\frac{\sqrt{3}}{2}\imaginaryI`), which binds more
 * tightly than `+`. The `Complex` precedence (one less than `Add`) is for a
 * number with a real part, `a + b\imaginaryI`. Without this exception,
 * `x + 2i` serialized as `x+(2\imaginaryI)`, and `1/2 − (√3/2)·i` as
 * `\frac{1}{2}+(-\frac{\sqrt{3}}{2}\imaginaryI)`.
 */
function wrapAddTerm(
  serializer: Serializer,
  term: MathJsonExpression,
  prec: number = ADDITION_PRECEDENCE
): string {
  if (
    operator(term) === 'Complex' &&
    complexPartShape(operand(term, 1))?.isZero
  )
    return serializer.serialize(term);
  // A temperature reading below zero keeps its sign in parentheses:
  // `20\,\mathrm{degC}-5\,\mathrm{degC}` is a difference of readings, and
  // `20\,\mathrm{degC}+(-5\,\mathrm{degC})` the sum with the reading.
  if (isOffsetReadingJson(term)) {
    const reading = serializer.serialize(term);
    return reading.startsWith('-')
      ? serializer.wrapString(reading, 'normal')
      : reading;
  }
  return serializer.wrap(term, prec);
}

/**
 * True when a product has a direct `ContinuationPlaceholder` (`…`) factor,
 * possibly under a `Negate`. Such a product is notational: the ellipsis stands
 * for the elided factors, and the serialization must not regroup factors
 * across it (see `serializeMultiply`).
 */
function hasContinuationFactor(expr: MathJsonExpression): boolean {
  return operands(expr).some((op) =>
    operator(op) === 'Negate'
      ? symbol(operand(op, 1)) === 'ContinuationPlaceholder'
      : symbol(op) === 'ContinuationPlaceholder'
  );
}

/**
 * True for a `Multiply` operand that is itself an ellipsis fold barrier: it
 * carries a `ContinuationPlaceholder` somewhere below, through `Multiply`/
 * `Sequence` nesting. A canonical product holds such an operand back nested
 * (`2·(4·(2·…·n))`), and the nesting is load-bearing: serialized as a flat
 * `\times` chain it re-parses flat, so the elided pattern is lost. The parent
 * must parenthesize it and join with an explicit separator.
 */
function isFoldBarrierFactor(
  expr: MathJsonExpression | null | undefined
): boolean {
  if (expr === null || expr === undefined) return false;
  if (operator(expr) !== 'Multiply') return false;
  const contains = (x: MathJsonExpression): boolean => {
    if (symbol(x) === 'ContinuationPlaceholder') return true;
    const h = operator(x);
    if (h === 'Negate')
      return symbol(operand(x, 1)) === 'ContinuationPlaceholder';
    if (h === 'Multiply' || h === 'Sequence') return operands(x).some(contains);
    return false;
  };
  return operands(expr).some(contains);
}

/**
 * Fold an explicit multiplication (`\cdot`, `*`) operand into a `Multiply`
 * chain. Like `parser._appendAssociativeOperand`, plus one repair: an UNDELIMITED
 * juxtaposition (`InvisibleOperator`) operand that carries a direct
 * `ContinuationPlaceholder` — `(px_1+1)\cdots(px_n+1) \cdot p^m` — is spliced
 * into the chain rather than kept as a nested operand. That grouping is a
 * parser artifact: the source spells ONE flat notational product, and keeping
 * the artifact nested lets the canonicalizer's ellipsis barrier freeze the
 * nesting (and the serializer re-order it), so the row no longer round-trips.
 * A `Delimiter`-wrapped (parenthesized) product is the user's own grouping and
 * is NOT spliced — the nested-barrier pins in `multiply-flatten.test.ts` stay
 * authoritative for that shape.
 */
function foldMultiplyChain(
  parser: Parser,
  lhs: MathJsonExpression,
  rhs: MathJsonExpression
): MathJsonExpression {
  // `operands()` already returns a fresh array; no further copy needed.
  const splice = (
    x: MathJsonExpression
  ): ReadonlyArray<MathJsonExpression> | null =>
    operator(x) === 'InvisibleOperator' && hasContinuationFactor(x)
      ? operands(x)
      : null;
  const l = splice(lhs);
  const r = splice(rhs);
  if (l !== null || r !== null)
    return ['Multiply', ...(l ?? [lhs]), ...(r ?? [rhs])];
  return parser._appendAssociativeOperand('Multiply', lhs, rhs);
}

/**
 * The operators whose body runs to the end of the product they stand in:
 * their parser reads the body at multiplication precedence (`parseBigOp`, the
 * `\lim` entry). An `Integrate` is not one: its differential closes it.
 */
const BODY_ABSORBING_OPERATORS = new Set(['Sum', 'Product', 'Limit']);

/**
 * Whether the body of `expr` runs to the end of the product it stands in: a
 * `BODY_ABSORBING_OPERATORS` operator, or an extremum over a set
 * (`\max_{x\in S} f`, read as the body of `\sum`).
 */
function absorbsBody(expr: MathJsonExpression | null): boolean {
  return (
    BODY_ABSORBING_OPERATORS.has(operator(expr)) ||
    extremumOverSet(expr) !== null
  );
}

/**
 * Serialize `power`, a number raised to a power, as a factor of a product
 * after the text `before`.
 *
 * After a text that ends with a digit, a power of ten with a negative
 * exponent is written in parentheses: `3\times10^{-30}` is read as the
 * decimal number `3e-30` (scientific notation), which is not exact, while
 * `3\times(10^{-30})` is the product of `3` and the power `10^{-30}`.
 */
function serializeNumberPowerFactor(
  serializer: Serializer,
  before: string,
  power: MathJsonExpression
): string {
  const term = serializer.serialize(power);
  if (
    /\d$/.test(before) &&
    /^(10|\{10\})\^/.test(term) &&
    (machineValue(operand(power, 2)) ?? 0) < 0
  )
    return serializer.wrapString(
      term,
      serializer.options.groupStyle(power, serializer.level + 1)
    );
  return term;
}

function serializeMultiply(
  serializer: Serializer,
  expr: MathJsonExpression | null
): string {
  if (expr === null) return '';

  // "Multiply" doesn't increase the "level" for styling purposes
  // so, preventively decrease it now.
  serializer.level -= 1;

  let result = '';

  // A `ContinuationPlaceholder` (`…`) factor makes this product notational.
  // Two serialization rules follow, both required for the product to re-parse
  // to the same expression:
  //  - no numerator/denominator aggregation: it would move factors ACROSS the
  //    ellipsis into a single `\frac` (`3/2·6/5·…·X` →
  //    `\frac{3\times6\times\dots\times X}{2\times5}`), which re-parses with
  //    `3·6/(2·5)` folded to `9/5`;
  //  - a uniform EXPLICIT separator between every factor: mixing juxtaposition
  //    with `\times` (`ab\times\dots\times z`) lets the juxtaposed run bind
  //    tighter and re-parse as a nested `Multiply`.
  //  - a nested barrier operand (`2·(4·(2·…·n))`) makes the parent notational
  //    too: it must not aggregate across the nested ellipsis either, and its
  //    factors are joined explicitly for the same regrouping reason.
  const isContinuationProduct =
    hasContinuationFactor(expr) || operands(expr).some(isFoldBarrierFactor);

  //
  // Is it a fraction?
  // (i.e. does it have a denominator, i.e. some factors with a negative power)
  //
  // A product whose only denominators are those of its `Divide` factors
  // with a numerator other than 1 (`Multiply(90, Divide(x, Sin(k)))`) is
  // written factor by factor, `90\times\frac{x}{\sin(k)}`. One fraction for
  // the whole product, `\frac{90x}{\sin(k)}`, reads back as
  // `Divide(Multiply(90, x), Sin(k))`, which is another tree, while
  // `90\times\frac{x}{\sin(k)}` reads back as the product. A `Divide` with the
  // numerator 1 is the canonical form of a reciprocal, and it still goes
  // into one fraction: `Multiply(2, Divide(1, a))` is `\frac{2}{a}`
  // (ROADMAP CE-787).
  // Only the exact integer 1 makes a reciprocal: a float numerator `1.0` is
  // kept in the quotient, as `isNonReciprocalDivide()` in `serialize.ts`
  // does.
  const isNonReciprocalDivide = (x: MathJsonExpression): boolean => {
    if (operator(x) !== 'Divide') return false;
    const numer = operand(x, 1);
    return numer === null || !isExactOne(numer);
  };
  const onlyDivideDenominators =
    operands(expr).some(isNonReciprocalDivide) &&
    operands(expr).every(
      (x) => isNonReciprocalDivide(x) || !hasDenominator(x, serializer)
    );

  if (
    serializer.options.prettify === true &&
    !isContinuationProduct &&
    !onlyDivideDenominators
  ) {
    const [numer, denom, powers] = numeratorDenominator(expr, serializer);
    if (denom.length === 1 && denom[0] === 1) numer.push(...powers);
    if (denom.length > 0) {
      if (denom.length === 1 && denom[0] === 1) {
        if (numer.length === 0) result = '1';
        else if (numer.length === 1) result = serializer.serialize(numer[0]);
        else result = serializeMultiply(serializer, ['Multiply', ...numer]);
      } else {
        // A product whose factors are all in the denominator has the
        // numerator 1: `\frac{1}{ab}`, not `\frac{}{ab}`
        result = serializer.serialize([
          'Divide',
          numer.length === 0
            ? 1
            : numer.length === 1
              ? numer[0]
              : ['Multiply', ...numer],
          denom.length === 1 ? denom[0] : ['Multiply', ...denom],
        ]);
        // The powers of numbers are factors after the fraction
        // (`\frac{3}{7}\times10^{-30}`), not in it
        for (const power of powers)
          result = latexTemplate(
            serializer.options.multiply,
            result,
            serializeNumberPowerFactor(serializer, result, power)
          );
      }
    }
  }

  if (result) {
    // Restore the level
    serializer.level += 1;
    return result;
  }

  let isNegative = false;
  let arg: MathJsonExpression | null | undefined = null;
  const count = nops(expr) + 1;
  let xs = operands(expr);

  if (serializer.options.prettify === true) {
    if (xs.length === 2) {
      if (isNumberExpression(xs[1]) && !isNumberExpression(xs[0])) {
        xs = [xs[1], xs[0]];
      }
    }
  }
  let prevWasNumber = false;
  // What the text of the previous factor ends with, when that end changes
  // how a following parenthesized group parses (see `factorEnd()` and the
  // join logic): a symbol name (`v(x+1)` reads as a CALL) or a decimal
  // number (`1.5(2)` reads as a repeating decimal).
  let prevEnd: 'name' | 'decimal' | null = null;
  for (let i = 1; i < count; i++) {
    arg = xs[i - 1];
    if (arg === null) continue;
    let term: string;
    //
    // 1. Should the terms be separated by an explicit 'Multiply'?
    //
    if (isNumberExpression(arg)) {
      term = serializer.serialize(arg);
      if (term === '-1' && !result) {
        result = '';
        isNegative = !isNegative;
      } else {
        if (term[0] === '-') {
          term = term.slice(1);
          isNegative = !isNegative;
        }
        if (!result) result = term;
        else result = latexTemplate(serializer.options.multiply, result, term);
      }
      prevWasNumber = true;
      prevEnd = /\.\d+$/.test(term) ? 'decimal' : null;
      continue;
    }

    if (operator(arg) === 'Power') {
      // It's a power with a fractional exponent,
      // it's a nth-root
      const r = rationalValue(operand(arg, 2));
      if (r !== undefined && r !== null) {
        const [n, d] = r;
        if (n === 1 && d !== null) {
          const root = serializeRoot(
            serializer,
            serializer.rootStyle(arg, serializer.level),
            operand(arg, 1),
            d
          );
          if (result && isContinuationProduct)
            result = latexTemplate(serializer.options.multiply, result, root);
          else result += root;
          prevWasNumber = false;
          prevEnd = null;
          continue;
        }
      }
    }

    if (
      operator(arg) === 'Power' &&
      !isNaN(machineValue(operand(arg, 1)) ?? NaN)
    ) {
      // It's a power and the base is a number...
      // add a multiply...
      term = serializeNumberPowerFactor(serializer, result, arg);
      if (!result) result = term;
      else result = latexTemplate(serializer.options.multiply, result, term);

      prevWasNumber = true;
      prevEnd = null;
      continue;
    }

    if (operator(arg) === 'Negate') {
      arg = operand(arg, 1);
      isNegative = !isNegative;
    }
    // 2.1 Wrap the term if necessary
    // (if it's an operator of precedence less than MULTIPLICATION_PRECEDENCE)
    //
    // A 2-operand `Mod` serializes as open infix (`a\bmod b`, at
    // DIVISION_PRECEDENCE), but the factors of this product are joined by
    // juxtaposition, which re-parses at INVISIBLE_OP_PRECEDENCE — *tighter*
    // than `\bmod`. Unparenthesized, an adjacent factor would be absorbed
    // into the `Mod` on either side (`x·Mod(A,2)` → `xA\bmod2` re-parses as
    // `Mod(xA,2)`), so wrap `Mod` factors above their own precedence to
    // force parens.
    // A nested fold-barrier product must keep its parentheses (see
    // `isFoldBarrierFactor`): wrap above multiplication precedence to force
    // them, so the nesting survives the round-trip.
    // A big operator (`\sum`, `\prod`, `\lim`) parses its body at
    // multiplication precedence, so a factor written after it is read into
    // the body: `Product(P_1(i), i=1..10)·P_0(r)` written
    // `\prod_{i=1}^{10}P_1(i)P_0(r)` re-parses with `P_0(r)` inside the
    // product (Tycho ledger row 388). Unless it is the last factor, it is
    // written in parentheses.
    const absorbsNextFactor = i < count - 1 && absorbsBody(arg);
    // The wrap is forced: `wrap()` compares dictionary precedences, and the
    // `\lim` entry has none (it defaults to the highest), so a precedence
    // test would never fence a `Limit`.
    term = absorbsNextFactor
      ? serializer.wrapString(
          serializer.serialize(arg),
          serializer.options.applyFunctionStyle(expr, serializer.level)
        )
      : operator(arg) === 'Mod' && nops(arg) === 2
        ? serializer.wrap(arg, DIVISION_PRECEDENCE + 1)
        : isFoldBarrierFactor(arg)
          ? serializer.wrap(arg, MULTIPLICATION_PRECEDENCE + 1)
          : serializer.wrap(arg, MULTIPLICATION_PRECEDENCE);

    // A quotient factor that is not written as one `\frac`, `\dfrac` or
    // `\tfrac` group is written in parentheses. These are the solidus styles
    // (the inline style of a deep level, `inline-solidus`, `nice-solidus`),
    // the `reciprocal` style (`xy^{-1}`) and the `factor` style
    // (`\frac{1}{y}x`). Juxtaposed, the next factor is read into the
    // quotient: `Multiply(Divide(u, v), Divide(x, y))` written `u/vx/y`
    // reads back as `u/(vxy)`, `Multiply(Divide(u+1, v), Sin(k))` written
    // `(u+1)/v\sin(k)` reads back with `\sin(k)` in the denominator, and
    // `\frac{1}{y}x(a+b)` reads as a call of `x`. The style is the one that
    // the `Divide` serializer chooses: `serialize()` calls it one level
    // deeper, and it uses `quotient` without prettify.
    if (
      arg !== null &&
      (operator(arg) === 'Divide' || operator(arg) === 'Rational') &&
      count > 2 &&
      !['quotient', 'block-quotient', 'inline-quotient'].includes(
        serializer.options.prettify
          ? serializer.fractionStyle(arg, serializer.level + 1)
          : 'quotient'
      )
    )
      term = serializer.wrapString(
        term,
        serializer.options.groupStyle(arg, serializer.level + 1)
      );

    // A factor that serializes with a leading sign (a fraction such as
    // `Divide(x, -4)`, written `-\frac{x}{4}`) gives its sign to the whole
    // product. Juxtaposed as is, the sign would read as a subtraction:
    // `y-\frac{x}{4}`. A factor that was not wrapped and starts with `-`
    // binds at least as tightly as a product, so the `-` applies to the
    // whole factor.
    if (term.startsWith('-')) {
      term = term.slice(1);
      isNegative = !isNegative;
    }

    // 2.2. The terms can be separated by an invisible multiply.
    const isContinuation = symbol(arg) === 'ContinuationPlaceholder';
    if (!result) {
      // First term
      result = term;
    } else {
      const h = operator(arg);
      // In a notational product (one carrying a `…` factor), every factor is
      // joined by the same explicit separator, so no run of factors can
      // re-group across the ellipsis when re-parsed.
      if (isContinuationProduct) {
        result = latexTemplate(serializer.options.multiply, result, term);
      } else if (prevWasNumber && (h === 'Divide' || h === 'Rational')) {
        // Can't use an invisible multiply if a number
        // multiplied by a fraction
        result = latexTemplate(serializer.options.multiply, result, term);
      }
      // Can't use an invisible multiply if the term serializes starting
      // with a digit: juxtaposing it would merge it with a preceding
      // number into a single, different number. This happens with a
      // prettified power of a numeric base, e.g. `Square(2)` -> `2^2`,
      // where `Multiply(3, Square(2))` would otherwise serialize as
      // `32^2` instead of `3\times2^2`. (A `Power` with a numeric base is
      // already handled explicitly above, but prettify rewrites
      // `Power(n, 2)` to `Square(n)`, which bypasses that branch.)
      else if (/^\d/.test(term)) {
        result = latexTemplate(serializer.options.multiply, result, term);
      }
      // A conjugate of a number after a number reads as a repeating
      // decimal when juxtaposed: `Multiply(0.5, Conjugate(3))` written
      // `0.5\overline{3}` is the rational `8/15`.
      else if (prevWasNumber && /^\\overline\{\d/.test(term)) {
        result = latexTemplate(serializer.options.multiply, result, term);
      }
      // A symbol juxtaposed with a parenthesized group re-parses as a
      // function CALL, not as a product: `s(x+1)` reads as `s` applied to
      // `x+1` when `s` has no type information (`canonicalInvisibleOperator`),
      // `s(1,2,3)` reads as a call whatever `s` is (Tycho item 50), and a
      // single uppercase letter reads as a predicate application whatever it
      // resolves to (Tycho item 71). The serialized form must re-parse as the
      // product in ANY engine, including one where `s` is not declared, so
      // when the text of the previous factor ends with a symbol name, a
      // parenthesized group gets an explicit multiplication separator. This
      // includes a nested product whose text ends with a symbol: `2v(x+1)`
      // reads as `2` times a call of `v`, so it is written `2v\times(x+1)`.
      // The group may open with a sized parenthesis (`\left(`, `\Bigl(`, … —
      // `OPEN_DELIMITER_PREFIX`). A library constant (`\pi(x+1)`) is declared
      // in every engine and always multiplies, so it keeps the juxtaposition.
      else if (prevEnd === 'name' && OPENING_PARENTHESIS.test(term)) {
        result = latexTemplate(serializer.options.multiply, result, term);
      }
      // A decimal number juxtaposed with a parenthesized group that starts
      // with a digit re-parses as a repeating decimal: `1.5(2)` is
      // `1.5222…`, not `1.5·2`.
      else if (prevEnd === 'decimal' && OPENING_PARENTHESIS_DIGIT.test(term)) {
        result = latexTemplate(serializer.options.multiply, result, term);
      }
      // A factor that serializes as an index bracket (`\left[…\right]`, the
      // spelling of a `Comprehension`) re-parses as an INDEX of the factor
      // before it when juxtaposed: `x\left[u+1 \operatorname{for} u=L\right]`
      // reads as `At(x, Comprehension(…))`. Only a number before the bracket
      // makes a product (a number cannot be indexed), so after any other
      // factor use an explicit multiplication separator. A list serializes
      // as `\bigl\lbrack…\bigr\rbrack`, which is not an index bracket, and
      // does not need this.
      else if (!prevWasNumber && INDEX_BRACKET.test(term)) {
        result = latexTemplate(serializer.options.multiply, result, term);
      }
      // Not first term, use invisible multiply
      else if (!serializer.options.invisibleMultiply) {
        // Replace, joining the terms correctly
        // i.e. inserting a space between '\pi' and 'x'
        result = joinLatex([result, term]);
      } else {
        result = latexTemplate(
          serializer.options.invisibleMultiply,
          result,
          term
        );
      }
    }
    prevWasNumber = false;
    prevEnd =
      arg !== null && !isContinuation ? factorEnd(serializer, arg, term) : null;
  }

  // Restore the level
  serializer.level += 1;

  return isNegative ? '-' + result : result;
}

/** Whether `expr` is a bold symbol (`\mathbf{u}`) declared with a vector
 * type. */
function isBoldVector(parser: Parser, expr: MathJsonExpression): boolean {
  const sym = symbol(expr);
  return (
    isBoldSymbol(expr) &&
    parser.resolveSymbol(sym!)?.type.matches('vector') === true
  );
}

/** Whether `expr` is a bold symbol (`\mathbf{u}`, the symbol `u_bold`). */
function isBoldSymbol(expr: MathJsonExpression | null | undefined): boolean {
  return symbol(expr ?? null)?.endsWith('_bold') === true;
}

/** A parenthesized group, plain or sized, that starts with a digit. */
const OPENING_PARENTHESIS_DIGIT = /^(\\(left|bigl|Bigl|biggl|Biggl))?\(\d/;

/**
 * What the LaTeX `text` of the product factor `factor` ends with, when that
 * end changes how a parenthesized group written right after it parses:
 *  - `'name'`: the name of a symbol. A symbol before a group parses as a
 *    function call: `v(x+1)` is `v` applied to `x+1`. A library constant
 *    (`\pi`) is declared in every engine and always multiplies, so it does
 *    not count.
 *  - `'decimal'`: a decimal number. A decimal number before a group of
 *    digits parses as a repeating decimal: `1.5(2)` is `1.5222…`.
 *
 * The factor can be a nested product (`2v`, `-2v`, `0.03v_{einO}`) whose text
 * ends with its last factor. The search goes through `Multiply`,
 * `InvisibleOperator` and `Negate`, which write their operands one after the
 * other. Their operands can be reordered when written (`Multiply(v, 2)` is
 * `2v`), so a candidate counts only when `text` ends with its own
 * serialization.
 */
function factorEnd(
  serializer: Serializer,
  factor: MathJsonExpression,
  text: string
): 'name' | 'decimal' | null {
  const candidates: MathJsonExpression[] = [];
  const collect = (x: MathJsonExpression) => {
    const h = operator(x);
    if (h === 'Multiply' || h === 'InvisibleOperator' || h === 'Negate')
      for (const op of operands(x)) collect(op);
    // A `Complex` with an imaginary part of 0 is written as its real part
    // alone (see `Serializer.wrap()`): `Complex(f, 0)` is `f`.
    else if (h === 'Complex' && complexPartShape(operand(x, 2))?.isZero)
      collect(operand(x, 1)!);
    else candidates.push(x);
  };
  collect(factor);
  for (const candidate of candidates) {
    const name = symbol(candidate);
    if (name !== null) {
      if (
        name === 'ContinuationPlaceholder' ||
        ALWAYS_DECLARED_CONSTANTS.has(name)
      )
        continue;
      if (text.endsWith(serializer.serialize(candidate))) return 'name';
    } else if (isNumberExpression(candidate)) {
      const latex = serializer.serialize(candidate);
      if (/\.\d+$/.test(latex) && text.endsWith(latex)) return 'decimal';
    }
  }
  return null;
}

/** Parse a single `\frac`/`\binom` argument. In TeX, each argument is
 *  independently a group (`{…}`) or a single token, so mixed forms like
 *  `\frac1{-1}` or `\frac{900}7` are valid. An empty group (`{}`) is reported
 *  as a missing-operand error positioned right after the group is consumed, so
 *  the editor can flag it; a missing token becomes `missingIfEmpty`. */
function parseFractionArgument(parser: Parser): MathJsonExpression {
  const group = parser.parseGroup();
  if (group === null) return missingIfEmpty(parser.parseToken());
  return isEmptySequence(group) ? parser.error('missing', parser.index) : group;
}

/**
 * The extent of the operand that follows a Leibniz derivative fraction
 * (`\frac{d}{dx} f`, `\frac{\partial}{\partial x} f`).
 *
 * The operand is a *term*: it takes the sum that follows it (matching the
 * integrand convention of `\int … dx`), but stops before a relational,
 * assignment or arrow operator, so `\frac{d}{dx}x^2 > 0` is a comparison of the
 * derivative against 0 — not the derivative of a comparison.
 */
const DERIVATIVE_OPERAND_PRECEDENCE = ADDITION_PRECEDENCE;

/**
 * The largest order of `\frac{d^n}{dx^n} f` that is written as `n` nested
 * `D` expressions (`D(D(f, x), x)` for `n = 2`). A larger order is written
 * with the order pair `D(f, {x, n})`. Measured: a nesting of 400 levels
 * canonicalizes, 600 overflowed the call stack in canonicalization, and at
 * 1000 the `.json` of the raw parse threw a `RangeError`.
 */
const MAX_NESTED_DERIVATIVE_ORDER = 100;

/**
 * Parse the operand that follows a Leibniz derivative fraction.
 *
 * An operand that starts with a parenthesis, plain or sized
 * (`\frac{d}{dx}(x^2+1)`, `\frac{d}{dx}\left(x\right)`, `\bigl(`,
 * `\lparen`, `\mathopen{(}`…), is
 * delimited by that parenthesis: the derivative is `D(x^2+1, x)`, and a sum,
 * product or quotient written after the closing parenthesis applies to the
 * derivative, not to its operand (`\frac{d}{dx}(x)+1` is `D(x, x) + 1`,
 * `\frac{d}{dx}(x)\cdot 2` is `2·D(x, x)`). A superscript, prime or
 * factorial attached to the parenthesis stays inside the operand
 * (`\frac{d}{dx}(x+1)^2` is `D((x+1)^2, x)`), so the parenthesized operand is
 * read at `POSTFIX_PRECEDENCE`: a primary with its scripts and postfix
 * operators, and no infix operator.
 *
 * Only a parenthesis is a fence. Another enclosure — `|x|`, `\lfloor x\rfloor`,
 * `[x]`, `\{x\}` — is not a grouping of the operand but a notation of its
 * own, so it keeps the term extent below, like `\sin(x)` does:
 * `\frac{d}{dx}|x|+1` is `D(|x|+1, x)`.
 *
 * Without a parenthesis the operand keeps the term extent described at
 * `DERIVATIVE_OPERAND_PRECEDENCE`: `\frac{d}{dx}x^2+1` is `D(x^2+1, x)`.
 *
 * The parenthesis is detected on the tokens, not by a speculative enclosure
 * parse: a speculation would parse the operand twice, and an operand that is
 * itself a parenthesized derivative would double that at every level. An
 * unclosed parenthesis (`\frac{d}{dx}(x`) fails to parse as a primary and
 * reports the same missing-operand and unexpected-delimiter errors as before.
 *
 * The operand also stops at the differential of an enclosing integral (see
 * `derivativeOperandCondition()`), so in `\int_0^1 \frac{d}{dx}x^3\,dx` the
 * operand is `x^3` and the closing `dx` stays the variable of the integral.
 */
export function parseDerivativeOperand(
  parser: Parser,
  until?: Readonly<Terminator>
): MathJsonExpression {
  parser.skipSpace();
  const start = parser.index;
  // The opening parenthesis can be written `(` or `\lparen`, after a sizing
  // prefix (`\left`, `\big`, `\mleft`, `\mathopen`, …), and in braces
  // (`\mathopen{(}`): the spellings that the enclosure parser accepts.
  const token = (k: number) => parser.latex(k, k + 1);
  let opening = start;
  if (OPEN_DELIMITER_PREFIX[token(opening)] !== undefined) opening += 1;
  if (token(opening) === '{') opening += 1;
  const fenced = DELIMITER_SHORTHAND['('].includes(token(opening));
  return unwrapSingleItemList(
    missingIfEmpty(
      parser.parseExpression({
        minPrec: fenced ? POSTFIX_PRECEDENCE : DERIVATIVE_OPERAND_PRECEDENCE,
        condition: derivativeOperandCondition(until),
      })
    )
  );
}

/**
 * The stop condition of the operand of a Leibniz derivative, from the
 * terminator `until` of the expression that contains the derivative.
 *
 * The operand stops where the enclosing expression stops. In an integrand
 * that is the differential, so in `\int_0^1 \frac{d}{dx}x^3\,dx` the operand
 * is `x^3` and the closing `dx` stays the variable of the integral. Without
 * it, the operand would read `x^3\,dx` as the product `x^3·d·x`, and the
 * integral would have no variable. In `\text{if} x>0 \text{then}
 * \frac{d}{dx}x^2 \text{else} 0` it is the `else` keyword.
 *
 * One stop does not apply: the argument of a function name written without
 * parentheses stops before another function name (`\cos a \sin b` is a
 * product), but a derivative in that argument keeps its operand: in
 * `\sin \frac{d}{dx}\cos x`, and in `sin \frac{d}{dx} cos x` with
 * `strict: false`, the operand is the cosine. The condition is evaluated with
 * that stop turned off (`withoutFunctionArgumentStop()`); the stops that the
 * argument condition forwards from its own enclosing expression still
 * apply.
 */
export function derivativeOperandCondition(
  until: Readonly<Terminator> | undefined
): ((parser: Parser) => boolean) | undefined {
  const condition = until?.condition;
  if (condition === undefined) return undefined;
  return (parser) => withoutFunctionArgumentStop(() => condition(parser));
}

function parseFraction(
  parser: Parser,
  until?: Readonly<Terminator>
): MathJsonExpression | null {
  const numer = parseFractionArgument(parser);
  let denom = parseFractionArgument(parser);
  // A denominator in Euler notation with no operand (`\partial_{x,y}`,
  // `\partial_x^2`) parses as `D(Nothing, x, y)`, and a chain of such terms
  // (`\partial_x\partial_y`) as `D(D(Nothing, y), x)`. Under a numerator
  // that is a ∂ marker (`\frac{\partial^2}{\partial_{x,y}} f`,
  // `\frac{\partial^2 f}{\partial_x\partial_y}`), it is the denominator of a
  // Leibniz derivative: its variables, in the order written, are the
  // variables of the derivative.
  if (
    operator(numer) === 'PartialDerivative' ||
    (['InvisibleOperator', 'Multiply', 'Sequence'].includes(operator(numer)) &&
      operator(operand(numer, 1)) === 'PartialDerivative')
  ) {
    const eulerVars: MathJsonExpression[] = [];
    let term: MathJsonExpression | null = denom;
    while (operator(term) === 'D' && nops(term) > 1) {
      eulerVars.push(...operands(term).slice(1));
      term = operand(term, 1);
    }
    if (term === 'Nothing' && eulerVars.length > 0)
      denom = ['PartialDerivative', ['List', ...eulerVars]];
  }
  // Leibniz partial-derivative notation, assembled from the ∂ markers emitted
  // by the `\partial` parser: `∂f/∂x`, `∂/∂x f(x)`, `∂²f/∂x∂y`, `∂²f/∂x²`.
  // Each `PartialDerivative(fnOrVar, degree)` marker carries the numerator
  // function of a first-order numerator (`∂f`) or a denominator variable; a
  // numerator marker with a degree (`∂²`) carries `Nothing` and the
  // differentiand follows it. The result canonicalizes to `D`.
  const denomPartials: MathJsonExpression[] =
    operator(denom) === 'PartialDerivative'
      ? [denom!]
      : operator(denom) === 'Multiply' ||
          operator(denom) === 'Sequence' ||
          operator(denom) === 'InvisibleOperator'
        ? operands(denom).filter((t) => operator(t) === 'PartialDerivative')
        : [];

  if (denomPartials.length > 0) {
    // The function being differentiated: the numerator's captured operand for
    // `∂f/∂x`, or — for the bare-numerator form `∂/∂x f(x)` — the expression
    // that follows the fraction.
    //
    // The numerator can also be a juxtaposition that starts with the marker:
    // `\partial^{2}f` or `\partial^{2}(s^2t^2)` parse as
    // `["InvisibleOperator", ["PartialDerivative", "Nothing", 2], …]`, because
    // a marker with a degree does not capture its differentiand. The factors
    // after the marker are then the differentiand. This is the spelling the
    // `D` serializer writes for several variables.
    let numerMarker: MathJsonExpression | null = null;
    let fn: MathJsonExpression | null = null;
    if (operator(numer) === 'PartialDerivative') {
      numerMarker = numer;
      fn = operand(numer, 1);
    } else if (
      operator(numer) === 'InvisibleOperator' ||
      operator(numer) === 'Multiply' ||
      operator(numer) === 'Sequence'
    ) {
      const factors = operands(numer);
      if (factors.length > 1 && operator(factors[0]) === 'PartialDerivative') {
        numerMarker = factors[0];
        // A first-order marker captures a symbol (`\partial f(x,y)` gives
        // the marker `f` followed by `(x,y)`): that symbol is the first
        // factor of the differentiand.
        const captured = operand(factors[0], 1);
        const rest = [
          ...(captured && captured !== 'Nothing' ? [captured] : []),
          ...factors.slice(1),
        ];
        fn =
          rest.length === 1
            ? rest[0]
            : ([operator(numer), ...rest] as MathJsonExpression);
      }
    }
    if (fn === null || fn === undefined || fn === 'Nothing')
      fn = parseDerivativeOperand(parser, until);

    // Differentiation variables from the denominator's ∂ markers. Each marker
    // carries either a single variable or a `List` of them (a `∂x ∂y` chain).
    //
    // A marker with a degree and no variable, `PartialDerivative(Nothing, n)`,
    // comes from a denominator that starts with `\partial^n x`: the `\partial`
    // parser does not capture what follows a `\partial^n`. The factor that
    // follows such a marker is its variable, with the order `n` (see
    // `derivativeOrder()`), so `\frac{\partial^2 f}{\partial^2 x}` reads as
    // `D(f, x, x)`. A single term keeps its exponent as written (`∂x^2` is
    // the marker of `x^2`): the exponent is the order of the variable.
    const denomTerms: ReadonlyArray<MathJsonExpression> =
      operator(denom) === 'PartialDerivative' ? [denom!] : operands(denom);
    //
    // A marker keeps a term spelled as a subscript on an indexed collection
    // as the element access (`At(n, 0)` from `∂n_{0}` when `n` is a list),
    // because a marker in the numerator gives the differentiand. In the
    // denominator, the term is a variable: the new name `n_0` (see
    // `Parser.binderSymbol()`), in an order pair (`["List", v, n]`, see
    // `derivativeOrder()`) too.
    const variable = (v: MathJsonExpression): MathJsonExpression => {
      if (operator(v) !== 'List') return parser.binderSymbol(v) ?? v;
      const name = parser.binderSymbol(operand(v, 1)) ?? null;
      return name === null || name === symbol(operand(v, 1))
        ? v
        : (['List', name, ...operands(v).slice(1)] as MathJsonExpression);
    };
    const vars: MathJsonExpression[] = [];
    for (let i = 0; i < denomTerms.length; i++) {
      const p = denomTerms[i];
      if (operator(p) !== 'PartialDerivative') continue;
      const arg = operand(p, 1);
      if (arg === 'Nothing') {
        const next = denomTerms[i + 1];
        const order = operand(p, 2);
        if (
          next !== undefined &&
          operator(next) !== 'PartialDerivative' &&
          order !== null &&
          order !== 'Nothing'
        ) {
          vars.push(...derivativeOrder(variable(next), order));
          i += 1;
        }
        continue;
      }
      if (operator(arg) === 'Power') {
        vars.push(
          ...derivativeOrder(variable(operand(arg, 1)!), operand(arg, 2)!)
        );
        continue;
      }
      const list = operator(arg) === 'List' ? operands(arg) : [arg];
      for (const v of list) if (v && v !== 'Nothing') vars.push(variable(v));
    }

    // The denominator decides which variables are differentiated and how many
    // times. The degree written in the numerator (the `2` of `∂²f`) is used
    // only when the denominator has a single variable and no count of its
    // own (`∂²f/∂x` reads as `∂²f/∂x²`). When the denominator has several
    // variables, a numerator degree that does not match their number
    // (`∂⁵f/∂x∂y`) is ignored, and the result is `D(f, x, y)`.
    // A variable that is an order pair (`["List", x, n]`, see
    // `derivativeOrder()`) has a count of its own. A symbolic numerator
    // degree is the order of the variable: `∂ⁿf/∂x` is `D(f, {x, n})`.
    const markerOrder = operand(numerMarker, 2);
    if (
      vars.length === 1 &&
      operator(vars[0]) !== 'List' &&
      markerOrder !== null &&
      markerOrder !== 'Nothing'
    )
      vars.splice(0, 1, ...derivativeOrder(vars[0], markerOrder));

    if (vars.length > 0) {
      // A variable spelled as a subscript on an indexed collection (`∂n_{0}`
      // when `n` is a list) is the new name `n_0` (see `variable()` above),
      // also in the operand
      const names = new Set<string>();
      for (const v of vars) {
        const name = symbol(operator(v) === 'List' ? operand(v, 1) : v);
        if (name !== null) names.add(name);
      }
      fn = parser.rebindSubscripts(fn, names) ?? fn;
      return ['D', fn, ...vars] as MathJsonExpression;
    }
  }

  // Handle ordinary (Leibniz) derivative notation:
  // - `\frac{d}{dx} f`, `\frac{\mathrm{d}}{dx} f`      (first order)
  // - `\frac{d^n}{dx^n} f`, `\frac{\mathrm{d}^n}{\mathrm{d}x^n} f` (n-th order,
  //   the form the serializer emits for `f''(x)` etc.)
  // - `\frac{d^n f}{dx^n}`                              (single-fraction form)
  const isDiffSym = (s: string | null): boolean =>
    s === 'd' || s === 'd_upright' || s === 'differentialD';

  // Extract the differential degree from the numerator, and — for the
  // single-fraction form — the function folded into it. The numerator is one
  // of: `d` (degree 1), `d^n` (degree n), or a juxtaposition `d^n f` /
  // `d f`. The degree `n` can be a symbol (`d^n`), but not a number that is
  // 0 or less.
  //
  // A differential is juxtaposed with what follows it. An explicit product
  // (`\mathrm{d}\cdot f`, `\mathrm{d}\times f`, parsed as `Multiply`) is a
  // product of a variable named `d`, and the fraction is a division: this is
  // how the serializer writes a quotient of products of such a variable,
  // which would otherwise read back as a derivative.
  let isDerivative = false;
  // The degree when it is not 1
  let numerOrder: MathJsonExpression | null = null;
  let numerFn: MathJsonExpression | null = null;
  {
    const numerHead = operator(numer);
    const factors =
      numerHead === 'InvisibleOperator' || numerHead === 'Sequence'
        ? [...operands(numer!)]
        : numerHead === 'Multiply'
          ? []
          : [numer!];
    const head = factors[0];
    if (isDiffSym(symbol(head))) {
      isDerivative = true;
    } else if (
      operator(head) === 'Power' &&
      isDiffSym(symbol(operand(head, 1)))
    ) {
      const order = operand(head, 2)!;
      const deg = machineValue(order);
      if (deg === null || deg > 0) {
        isDerivative = true;
        if (deg !== 1) numerOrder = order;
      }
    }
    // The factors after the differential are still a juxtaposition: `f(x)`
    // in `\mathrm{d}^2f(x)` is the application of `f`, which the
    // canonical form of an `InvisibleOperator` recognizes. As a `Multiply`
    // it was the product of `f` and `x`.
    if (isDerivative && factors.length > 1) {
      const rest = factors.slice(1);
      numerFn =
        rest.length === 1
          ? rest[0]
          : (['InvisibleOperator', ...rest] as MathJsonExpression);
    }
  }

  if (isDerivative) {
    // Extract variable(s) from the denominator. Typical forms:
    // - 'dx' (single symbol)
    // - ['Sequence', 'd', 'x'] / ['InvisibleOperator', 'd', 'x']
    // - ['InvisibleOperator', 'd', ['Power', 'x', n]]  (n-th order
    //   denominator `dx^n`)
    const vars: MathJsonExpression[] = [];
    let sawDiff = false;

    const collectVars = (expr: MathJsonExpression | null) => {
      if (!expr) return;
      const s = symbol(expr);
      if (s && isDiffSym(s)) {
        sawDiff = true;
        return;
      }
      // If it's a symbol that's not a differential operator, it's a variable
      if (s) {
        vars.push(expr);
        return;
      }
      // A variable spelled as a subscript on an indexed collection (`n_{0}`
      // when `n` is a list, read as `At(n, 0)`) is the new name `n_0`
      const name = parser.binderSymbol(expr) ?? null;
      if (name !== null) {
        vars.push(name);
        return;
      }
      // If it's a sequence or a juxtaposition, inspect the operands. An
      // explicit product (`\mathrm{d}\cdot x`, `Multiply`) is not a
      // differential (see the numerator above).
      const h = operator(expr);
      if (h === 'Sequence' || h === 'InvisibleOperator') {
        for (const op of operands(expr)) collectVars(op);
      } else if (h === 'Power') {
        // `dx^n`: the differentiation variable is the base of the power; the
        // exponent restates the degree already carried by the numerator.
        const base = operand(expr, 1);
        if (base && !isDiffSym(symbol(base)))
          vars.push(
            symbol(base) === null ? (parser.binderSymbol(base) ?? base) : base
          );
      }
    };

    collectVars(denom);

    // Leibniz notation requires an actual differential marker in the
    // denominator (`dx`, `\mathrm{d}x`, `dx^n`…). Without one, a bare-`d`
    // numerator is an ordinary variable: `\frac{d}{L}` is a division.
    if (!sawDiff) vars.length = 0;

    // If no vars found, try parsing denom as 'dx' -> 'x' (a symbol written
    // `\mathrm{dx}`). Only `d` followed by one letter is split (see
    // `isDifferentialName()`): `\frac{dy}{\delta}` is a division, not a
    // derivative with respect to `elta`, and `\frac{dy}{\mathrm{d}}` is a
    // division too.
    if (vars.length === 0) {
      const denomSym = symbol(denom);
      if (denomSym && isDifferentialName(denomSym))
        vars.push(denomSym.slice(1));
    }

    // A single variable with an integer numerator degree from 2 to
    // `MAX_NESTED_DERIVATIVE_ORDER` (`d²/dx²`) repeats that variable, and
    // gives the nested form `D(D(f, x), x)`: the form of the Lagrange
    // (`f''(x)`) parse, which the `D` serializer writes back in this
    // spelling. Any other degree (`dⁿ/dxⁿ`, a larger order) is the order
    // pair, `D(f, {x, n})`, as the `\partial` spelling writes a symbolic or
    // large order (see `derivativeOrder()`). A nesting as deep as the order
    // overflowed the call stack at an order near 1000.
    if (vars.length === 1 && numerOrder !== null) {
      const n = machineValue(numerOrder);
      if (
        n !== null &&
        Number.isInteger(n) &&
        n >= 2 &&
        n <= MAX_NESTED_DERIVATIVE_ORDER
      )
        for (let i = 1; i < n; i++) vars.push(vars[0]);
      else vars[0] = ['List', vars[0], numerOrder];
    }

    if (vars.length > 0) {
      // The function being differentiated is either folded into the numerator
      // (`\frac{d^n f}{dx^n}`) or follows the fraction (`\frac{d^n}{dx^n} f`).
      let fn = numerFn ?? parseDerivativeOperand(parser, until);
      // The occurrences of a variable spelled as a subscript on an indexed
      // collection are that variable (see `collectVars()` above)
      const names = new Set<string>();
      for (const v of vars) {
        const name = symbol(operator(v) === 'List' ? operand(v, 1) : v);
        if (name !== null) names.add(name);
      }
      fn = parser.rebindSubscripts(fn, names) ?? fn;
      // Build the nested `D` form, e.g. `D(D(f, x), x)` for a second
      // derivative. This matches the Lagrange (`f''(x)`) parse and the `D`
      // serializer, which recovers the order by counting nested `D`s (a flat
      // `['D', f, x, x]` would otherwise re-serialize as a first derivative).
      let result: MathJsonExpression = fn;
      for (const v of vars) result = ['D', result, v] as MathJsonExpression;
      return result;
    }
  }

  // `\frac{\Z}{n\Z}` — the quotient ring in fraction notation. Narrowly gated
  // (see `parseQuotientRingFraction`); returns `null` for every other
  // fraction, which then stays an ordinary division.
  const quotientRing = parseQuotientRingFraction(parser, numer, denom);
  if (quotientRing !== null) return quotientRing;

  return ['Divide', numer, denom];
}

/**
 * Parse a function written with an index subscript, e.g.
 * `\operatorname{W}_{-1}(x)` or `\operatorname{J}_{n}(x)`. The subscript is
 * carried as a regular argument: Bessel-style heads take it FIRST (the
 * order), `LambertW` takes it LAST (the branch — SymPy/Fungrim convention).
 * Without a subscript, mirror the default function-kind parse: enclosure
 * arguments, bare trigger → the function symbol.
 */
function parseSubscriptedFunction(
  parser: Parser,
  head: string,
  subscriptPosition: 'first' | 'last',
  until?: Readonly<Terminator>
): MathJsonExpression | null {
  if (parser.match('_')) {
    const sub = parser.parseGroup() ?? parser.parseToken();
    if (sub === null) return null;
    const args = parser.parseArguments('implicit', until);
    if (args === null || args.length === 0) return null;
    return subscriptPosition === 'first'
      ? [head, sub, ...args]
      : [head, ...args, sub];
  }
  const args = parser.parseArguments('enclosure');
  if (args === null) return head;
  return [head, ...args];
}

function unwrapSingleItemList(expr: MathJsonExpression): MathJsonExpression {
  if (operator(expr) === 'List' && nops(expr) === 1) return operand(expr, 1)!;
  return expr;
}

/** True when the next token, after any space, is `\over` or `\choose`.
 * The index does not change. */
function atGeneralizedFraction(parser: Parser): boolean {
  const start = parser.index;
  parser.skipSpace();
  const result = parser.peek === '\\over' || parser.peek === '\\choose';
  parser.index = start;
  return result;
}

/**
 * Parse the right operand of the TeX primitives `\over` and `\choose`.
 *
 * These operators are not associative: TeX accepts one of them in a group
 * and reports "Ambiguous; you need another { and }" for a second one. A
 * chain such as `1\over 2\over 3` therefore gives a
 * `non-associative-operator` error for the right operand, which holds the
 * text of the chain from the first right operand to its end, instead of a
 * silent right-associative reading (CE-305.2). A braced group, as in
 * `{1\over 2}\over 3`, is one operand and stays valid.
 */
function parseGeneralizedFraction(
  h: 'Divide' | 'Binomial'
): (
  parser: Parser,
  lhs: MathJsonExpression,
  until: Readonly<Terminator>
) => MathJsonExpression | null {
  return (parser, lhs, until) => {
    if (lhs === null) return null;
    const condition = (p: Parser) =>
      atGeneralizedFraction(p) || (until.condition?.(p) ?? false);
    parser.skipSpace();
    const rhsStart = parser.index;
    const rhs = missingIfEmpty(
      parser.parseExpression({
        ...until,
        minPrec: DIVISION_PRECEDENCE,
        condition,
      })
    );
    if (!atGeneralizedFraction(parser)) return [h, lhs, rhs];

    // Read the rest of the chain, so that the error holds all of it.
    while (atGeneralizedFraction(parser)) {
      parser.skipSpace();
      parser.nextToken();
      parser.parseExpression({
        ...until,
        minPrec: DIVISION_PRECEDENCE,
        condition,
      });
    }
    return [h, lhs, parser.error('non-associative-operator', rhsStart)];
  };
}

function parseSlashDivide(
  parser: Parser,
  lhs: MathJsonExpression,
  terminator: Readonly<Terminator>
): MathJsonExpression | null {
  parser.skipSpace();
  const denomStart = parser.index;
  const rhs = parser.parseExpression({
    ...terminator,
    minPrec: DIVISION_PRECEDENCE + 1,
  });
  if (rhs === null) return ['Divide', lhs, MISSING];

  const derivative = parseCompactDerivative(lhs, rhs);
  if (derivative) return derivative;

  // An implicit product binds tighter than `/`, so `1/2x` is `1/(2x)`, not
  // `(1/2)x`. Readers disagree on this convention, so in non-strict mode,
  // report it when diagnostics are enabled. A differential denominator
  // (`dy/dx`) is not reported: that reading is the intended one. A symbol
  // followed by one parenthesized group (`1/f(x)`) is not reported either:
  // it is a function application, not a product.
  if (
    parser.options.strict === false &&
    operator(rhs) === 'InvisibleOperator' &&
    !isDifferentialSymbol(operand(rhs, 1)) &&
    !isSymbolApplication(rhs)
  )
    parser._emitAmbiguity?.('ambiguous-denominator', denomStart, parser.index);

  return ['Divide', lhs, rhs];
}

/** True when `expr` is the raw juxtaposition of a symbol and exactly one
 * parenthesized group (`f(x)`, `g(x+1)`), which canonicalization reads as a
 * function application. */
function isSymbolApplication(expr: MathJsonExpression): boolean {
  return (
    nops(expr) === 2 &&
    symbol(operand(expr, 1)) !== null &&
    operator(operand(expr, 2)) === 'Delimiter'
  );
}

function isDifferentialSymbol(expr: MathJsonExpression | null): boolean {
  const s = symbol(expr);
  return s === 'd' || s === 'd_upright' || s === 'differentialD';
}

function parseCompactDerivative(
  numer: MathJsonExpression,
  denom: MathJsonExpression
): MathJsonExpression | null {
  const numerSym = symbol(numer);
  if (
    numerSym !== 'd' &&
    numerSym !== 'd_upright' &&
    numerSym !== 'differentialD'
  )
    return null;

  const h = operator(denom);
  if (h !== 'InvisibleOperator' && h !== 'Multiply') return null;

  const terms = operands(denom);
  if (terms.length < 3) return null;
  const differential = symbol(terms[0]);
  if (
    differential !== 'd' &&
    differential !== 'd_upright' &&
    differential !== 'differentialD'
  )
    return null;

  const variable = terms[1];
  if (!symbol(variable)) return null;

  const body: MathJsonExpression =
    terms.length === 3
      ? terms[2]
      : (['InvisibleOperator', ...terms.slice(2)] as MathJsonExpression);
  return ['D', normalizeCompactDerivativeBody(body), variable];
}

function normalizeCompactDerivativeBody(
  expr: MathJsonExpression
): MathJsonExpression {
  if (operator(expr) === 'Delimiter')
    return normalizeCompactDerivativeBody(operand(expr, 1)!);

  if (operator(expr) === 'InvisibleOperator') {
    const ops = operands(expr);
    if (ops.length === 2 && symbol(ops[0]) && operator(ops[1]) === 'Delimiter')
      return [symbol(ops[0])!, normalizeCompactDerivativeBody(ops[1])];

    return [
      'InvisibleOperator',
      ...ops.map((op) => normalizeCompactDerivativeBody(op)),
    ];
  }

  if (Array.isArray(expr)) {
    const head = expr[0];
    if (typeof head !== 'string') return expr;
    const result: [string, ...MathJsonExpression[]] = [head];
    for (let i = 1; i < expr.length; i++)
      result.push(
        normalizeCompactDerivativeBody(expr[i] as MathJsonExpression)
      );
    return result;
  }

  return expr;
}

/**
 * If `expr` is a `Delimiter` with plain parentheses around a single
 * expression, as in raw `1/(1+x^2)`, return that expression. Otherwise return
 * `expr` unchanged.
 *
 * Use it where the LaTeX output already groups the operand (a `\frac`
 * argument, a braced superscript), so the parentheses would be written twice
 * (`((1+x^2))^{-1}`) or would be redundant (`\frac{1}{(1+x^2)}`).
 *
 * A `Delimiter` around a `Sequence` (`(a, b)`) or around a collection that
 * has its own fences (`([1, 2])`) is kept: there the parentheses change the
 * meaning.
 */
function stripGroupingParentheses(
  expr: MathJsonExpression
): MathJsonExpression {
  if (operator(expr) !== 'Delimiter') return expr;
  const n = nops(expr);
  if (n !== 1 && n !== 2) return expr;
  if (n === 2 && stringValue(operand(expr, 2)) !== '(,)') return expr;
  const body = operand(expr, 1);
  if (body === null) return expr;
  const bodyOp = operator(body);
  if (
    bodyOp === 'Sequence' ||
    bodyOp === 'List' ||
    bodyOp === 'Set' ||
    bodyOp === 'Tuple' ||
    bodyOp === 'Pair' ||
    bodyOp === 'Triple' ||
    bodyOp === 'Single'
  )
    return expr;
  return body;
}

/**
 * Write the numerator of a fraction in the `reciprocal` style, followed by
 * `reciprocal`, the inverse power of the denominator (`(y^2+z^2)^{-1}`,
 * `b^{-1}`).
 *
 * The numerator gets parentheses only when it needs them: a sum and a
 * negative value (`(x+1)(y^2+z^2)^{-1}`, `(-y)(y^2+z^2)^{-1}`). An integer, a
 * library constant or a numerator in parentheses is juxtaposed with the
 * inverse power (`2(y^2+z^2)^{-1}`, `\pi(y^2+z^2)^{-1}`, `2b^{-1}`), unless
 * the inverse power starts with a digit (`2\times3^{-1}`). Any other
 * numerator gets an explicit multiplication sign (`x\times(y^2+z^2)^{-1}`,
 * `x\times b^{-1}`). Before an inverse power that starts with a parenthesis,
 * the sign is necessary:
 *  - a symbol before a parenthesized group parses back as a function call:
 *    `x(y^2+z^2)^{-1}` reads as the inverse of `x` applied to `y^2+z^2`;
 *  - a decimal number before a parenthesized group parses back as a
 *    repeating decimal: `1.5(2)^{-1}` reads as `(1.5222…)^{-1}`.
 */
function serializeReciprocalProduct(
  serializer: Serializer,
  numer: MathJsonExpression,
  reciprocal: string
): string {
  const value = machineValue(numer);
  const isNegative =
    operator(numer) === 'Negate' || (value !== null && value < 0);
  // A big operator (`\sum`, `\prod`, `\lim`) always gets parentheses: its
  // body runs to the right, so the body would take the inverse power.
  // `\prod_{i=1}^{n}i\times b^{-1}` reads back as the product of `i/b`. The
  // parentheses are forced, as in `serializeMultiply()`: the `\lim` entry
  // has no precedence, so a precedence test would never fence a `Limit`.
  const numerLatex = absorbsBody(numer)
    ? serializer.wrapString(
        serializer.serialize(numer),
        serializer.options.applyFunctionStyle(numer, serializer.level)
      )
    : isNegative
      ? serializer.wrap(numer)
      : serializer.wrap(numer, MULTIPLICATION_PRECEDENCE);
  const name = symbol(numer);
  const juxtapose =
    !/^\d/.test(reciprocal) &&
    (isNegative ||
      operator(numer) === 'Add' ||
      operator(numer) === 'Subtract' ||
      /^\d+$/.test(numerLatex) ||
      (name !== null && ALWAYS_DECLARED_CONSTANTS.has(name)));
  if (juxtapose) return joinLatex([numerLatex, reciprocal]);
  return latexTemplate(serializer.options.multiply, numerLatex, reciprocal);
}

/**
 * Write the numerator of a fraction in the `factor` style, after `factor`,
 * the fraction with numerator 1 (`\frac{1}{b}`).
 *
 * The numerator gets parentheses where a factor of a product gets them (see
 * `serializeMultiply()`): around a sum, a negative value, an open infix
 * `Mod` and a product that holds an ellipsis (`\frac{1}{b}(a+c)`,
 * `\frac{1}{b}(-a)`). A symbol, a function, a power or a product is
 * juxtaposed (`\frac{1}{b}a`, `\frac{1}{b}xy`); the parser reads the
 * juxtaposition as a product. A numerator that starts with a digit gets an
 * explicit multiplication sign, as a number after another factor does in a
 * product: `\frac{1}{3}\times2`, not `\frac{1}{3}2`.
 */
function serializeFactorProduct(
  serializer: Serializer,
  numer: MathJsonExpression,
  factor: string
): string {
  let numerLatex =
    operator(numer) === 'Mod' && nops(numer) === 2
      ? serializer.wrap(numer, DIVISION_PRECEDENCE + 1)
      : isFoldBarrierFactor(numer)
        ? serializer.wrap(numer, MULTIPLICATION_PRECEDENCE + 1)
        : serializer.wrap(numer, MULTIPLICATION_PRECEDENCE);
  // A numerator that is not wrapped can start with a sign (a product with a
  // negative coefficient, `-2x`). After the fraction, the sign would read as
  // a subtraction: `\frac{1}{b}-2x`.
  if (numerLatex.startsWith('-')) numerLatex = serializer.wrap(numer);
  if (/^\d/.test(numerLatex))
    return latexTemplate(serializer.options.multiply, factor, numerLatex);
  return joinLatex([factor, numerLatex]);
}

function serializeFraction(
  serializer: Serializer,
  expr: MathJsonExpression | null
): string {
  // console.assert(getFunctionName(expr) === 'Divide');
  if (expr === null) return '';

  // `\frac{}{}` groups its numerator and denominator: parentheses around
  // either one are redundant (`\frac{1}{1+x^2}`, not `\frac{1}{(1+x^2)}`).
  let numer = stripGroupingParentheses(missingIfEmpty(operand(expr, 1)));
  let denom = stripGroupingParentheses(missingIfEmpty(operand(expr, 2)));

  // The sign of a numeric fraction goes in front of it, not inside the
  // numerator or the denominator: `-\frac{1}{2}`, `-\frac{x}{2}`, not
  // `\frac{-1}{2}` or `\frac{x}{-2}`. `unsign()` recognizes a negative sign
  // from either operand's shape (a literal negative number, `Negate`, or a
  // leading negative `Multiply` coefficient) and returns the un-signed
  // operand.
  //
  // The sign moves only for a `Rational`, or when the denominator is a number
  // literal. There, `-\frac{x}{2}` parses back to the same canonical
  // expression, because the canonical `Negate` folds its sign into the
  // numeric coefficient of the product `x/2`. With a symbolic denominator it
  // does not: `-\frac{1}{x}` parses to `Negate(Divide(1, x))`, not to
  // `Divide(-1, x)`, so the sign stays in the numerator, `\frac{-1}{x}`.
  let sign = '';
  const [unsignedNumer, numerSign] = unsign(numer);
  const [unsignedDenom, denomSign] = unsign(denom);
  if (operator(expr) === 'Rational' || isNumberExpression(unsignedDenom)) {
    numer = unsignedNumer;
    denom = unsignedDenom;
    if (numerSign * denomSign < 0) sign = '-';
  }

  const style = serializer.options.prettify
    ? serializer.fractionStyle(expr, serializer.level)
    : 'quotient';
  if (style === 'inline-solidus' || style === 'nice-solidus') {
    const numerStr = serializer.wrapShort(numer);
    const denomStr = serializer.wrapShort(denom);

    if (style === 'inline-solidus') return `${sign}${numerStr}/${denomStr}`;
    return `${sign}{}^{${numerStr}}\\!\\!/\\!{}_{${denomStr}}`;
  } else if (style === 'reciprocal') {
    // The denominator is the base of a power: it gets parentheses where the
    // `Power` serializer puts them around a base (a sum, a product, a
    // negative value, a power), and not around a symbol, a number or a
    // function (`b^{-1}`, `(2b)^{-1}`, `\sin(b)^{-1}`).
    // A big operator (`\sum`, `\prod`, `\lim`) always gets parentheses: its
    // body runs to the right, so the body would take the `^{-1}`.
    // `\lim_{x\to1}2x^{-1}` reads back as the limit of `2/x`.
    const reciprocal = supsub(
      '^',
      absorbsBody(denom)
        ? serializer.wrapString(
            serializer.serialize(denom),
            serializer.options.applyFunctionStyle(denom, serializer.level)
          )
        : serializePowerBase(serializer, denom),
      '-1'
    );
    // Only an exact numerator 1 is left out. A float `1.0` stays, so that
    // the value read back is a float too.
    if (isExactOne(numer)) return sign + reciprocal;
    return sign + serializeReciprocalProduct(serializer, numer, reciprocal);
  } else if (style === 'factor') {
    if (isExactOne(denom)) return sign + serializer.wrap(numer);
    const factor = '\\frac{1}{' + serializer.serialize(denom) + '}';
    if (isExactOne(numer)) return sign + factor;
    return sign + serializeFactorProduct(serializer, numer, factor);
  }

  // Quotient (default)
  let cmd = '\\frac';
  if (style === 'block-quotient') cmd = '\\dfrac';
  else if (style === 'inline-quotient') cmd = '\\tfrac';

  const numerLatex = serializer.serialize(numer);
  // A quotient whose numerator starts with a variable named `d` and whose
  // denominator is a product with such a variable (`(d·y)/(d·x)`) would be
  // written `\frac{\mathrm{d}y}{\mathrm{d}x}`, which reads back as a
  // derivative. The denominator is then written as an explicit product
  // (`\mathrm{d}\cdot x`), which `parseFraction` reads as a division.
  //
  // A denominator symbol that `parseFraction` splits into a differential
  // (`dx`, see `isDifferentialName()`) is written in parentheses.
  let denomLatex: string;
  const denomSymbol = symbol(denom);
  if (
    startsWithDifferential(numer) &&
    operator(denom) === 'Multiply' &&
    operands(denom).some((x) => isDifferentialSymbol(x))
  ) {
    const factors = operands(denom);
    denomLatex = factors
      .map((x, i) =>
        // A big operator before another factor would read that factor
        // into its body: it is fenced, as in a product.
        i < factors.length - 1 && absorbsBody(x)
          ? serializer.wrapString(
              serializer.serialize(x),
              serializer.options.applyFunctionStyle(denom, serializer.level)
            )
          : // A nested product that canonicalization keeps (an ellipsis
            // pattern) keeps its parentheses, as in a product.
            isFoldBarrierFactor(x)
            ? serializer.wrap(x, MULTIPLICATION_PRECEDENCE + 1)
            : serializer.wrap(x, MULTIPLICATION_PRECEDENCE)
      )
      .join('\\cdot ');
  } else if (
    startsWithDifferential(numer) &&
    denomSymbol !== null &&
    isDifferentialName(denomSymbol)
  )
    denomLatex = `\\left(${serializer.serialize(denom)}\\right)`;
  else denomLatex = serializer.serialize(denom);
  return `${sign}${cmd}{${numerLatex}}{${denomLatex}}`;
}

/**
 * True if `name` is a symbol name that `parseFraction` reads as a
 * differential followed by its variable, when it is the denominator of a
 * Leibniz derivative: `d` and one letter (`dx`, from `\mathrm{dx}`).
 */
function isDifferentialName(name: string): boolean {
  return /^d[a-zA-Z]$/.test(name);
}

/**
 * True if `latex` has a `/` outside of any `{}`, `()` or `[]`: an inline
 * fraction, whose denominator a factor written after it would join.
 */
function hasTopLevelSolidus(latex: string): boolean {
  let depth = 0;
  for (const c of latex) {
    if (c === '{' || c === '(' || c === '[') depth += 1;
    else if (c === '}' || c === ')' || c === ']') depth -= 1;
    else if (c === '/' && depth === 0) return true;
  }
  return false;
}

/**
 * True if `latex` has a `\times` or a `\cdot` outside of any group or
 * delimiter: an infix product that an operator binding more tightly, such as
 * `\bmod`, would split.
 */
function hasTopLevelExplicitProduct(latex: string): boolean {
  let depth = 0;
  for (let i = 0; i < latex.length; i++) {
    const c = latex[i];
    if (c === '{' || c === '(' || c === '[') depth += 1;
    else if (c === '}' || c === ')' || c === ']') depth -= 1;
    else if (
      c === '\\' &&
      depth === 0 &&
      /^\\(times|cdot)(?![a-zA-Z])/.test(latex.slice(i))
    )
      return true;
  }
  return false;
}

/**
 * The LaTeX of the sum `ops` as a mixed number (`2\frac{1}{2}`), or `null`.
 *
 * A mixed number has the canonical form `Add(2, 1/2)`: the canonical form of
 * the juxtaposition keeps the two parts (see `canonicalInvisibleOperator()`),
 * where `2+\frac{1}{2}` folds to `5/2`. Such a sum is written as a mixed
 * number exactly when the parser builds the same sum from it: an integer
 * literal and a `Rational` of the same sign (a positive one after 0), with a
 * numerator from 1 to 1000 and a denominator from 2 to 1000
 * (`-2\frac{1}{2}` is `Add(-2, -1/2)`). With `prettify`, a sum of an integer
 * from 0 to 1000 and a positive fraction with a numerator and a denominator
 * up to 100 is written this way too, in either order.
 *
 * The fraction is always written `\frac{…}{…}`: an inline fraction
 * (`fractionStyle`, or the inline style of a deep level) would join the
 * whole part to its numerator (`-21/2`). A template for `invisiblePlus` with
 * a `+` writes a sum, not a mixed number, so it is not used here.
 */
function mixedNumberLatex(
  serializer: Serializer,
  ops: ReadonlyArray<MathJsonExpression>
): string | null {
  if (ops.length !== 2) return null;
  const template = serializer.options.invisiblePlus ?? '';
  if (template.includes('+')) return null;

  const write = (
    whole: MathJsonExpression,
    numerator: number,
    denominator: number
  ): string =>
    latexTemplate(
      template,
      serializer.serialize(whole),
      `\\frac{${serializer.serialize(Math.abs(numerator))}}{${serializer.serialize(denominator)}}`
    );

  // The sum the parser builds.
  const [whole, fraction] = ops;
  const w = machineValue(whole);
  const f = operator(fraction) === 'Rational' ? rationalValue(fraction) : null;
  if (
    w !== null &&
    // The parser reads a whole part past the range of a double as a product.
    Number.isFinite(w) &&
    f !== null &&
    isIntegerLiteralJson(whole) &&
    Number.isInteger(f[0]) &&
    Number.isInteger(f[1]) &&
    f[0] !== 0 &&
    Math.abs(f[0]) <= 1000 &&
    f[1] >= 2 &&
    f[1] <= 1000 &&
    (w < 0 ? f[0] < 0 : f[0] > 0)
  )
    return write(whole, f[0], f[1]);

  if (!serializer.options.prettify) return null;
  for (const [lhs, rhs] of [
    [ops[0], ops[1]],
    [ops[1], ops[0]],
  ]) {
    const lhsValue = machineValue(lhs);
    const rhsValue = rationalValue(rhs);
    if (
      lhsValue !== null &&
      rhsValue !== null &&
      // A float with an integer value (`2.0`) is not a whole part: the
      // parser reads `2.0\frac{1}{3}` as a product, not as a sum.
      isIntegerLiteralJson(lhs) &&
      Number.isInteger(lhsValue) &&
      lhsValue >= 0 &&
      lhsValue <= 1000 &&
      Number.isInteger(rhsValue[0]) &&
      Number.isInteger(rhsValue[1]) &&
      rhsValue[0] > 0 &&
      rhsValue[0] <= 100 &&
      rhsValue[1] >= 2 &&
      rhsValue[1] <= 100
    )
      return write(lhs, rhsValue[0], rhsValue[1]);
  }
  return null;
}

/** True if `expr` is an integer number literal: a JSON integer, or a
 * number string of digits only (an integer past 2^53). */
/**
 * True if `expr` is the exact integer 1: the number `1` or the digit string
 * `{num: "1"}`. A float spelling (`{num: "1.0"}`) and a decimal that rounds
 * to 1 as a double (`{num: "1.0000000000000001"}`) are not.
 */
function isExactOne(expr: MathJsonExpression): boolean {
  return isIntegerLiteralJson(expr) && machineValue(expr) === 1;
}

function isIntegerLiteralJson(expr: MathJsonExpression): boolean {
  if (typeof expr === 'number') return Number.isInteger(expr);
  return (
    typeof expr === 'object' &&
    expr !== null &&
    'num' in expr &&
    typeof expr.num === 'string' &&
    /^[-+]?[0-9]+$/.test(expr.num)
  );
}

/** True if `expr` is a differential `d`, a power of it, or a product whose
 * first factor is one of these: the numerator of a Leibniz derivative. */
function startsWithDifferential(expr: MathJsonExpression | null): boolean {
  if (expr === null) return false;
  if (operator(expr) === 'Multiply')
    return startsWithDifferential(operand(expr, 1));
  // `Square` is the prettified spelling of `Power(_, 2)`.
  if (operator(expr) === 'Power' || operator(expr) === 'Square')
    return isDifferentialSymbol(operand(expr, 1));
  return isDifferentialSymbol(expr);
}

/** Parse `\binom{n}{k}` (and the `\dbinom`/`\tbinom` display/text variants)
 *  as `Binomial(n, k)`. Mirrors `parseFraction`'s two-group reading. */
function parseBinomial(parser: Parser): MathJsonExpression | null {
  const top = parseFractionArgument(parser);
  const bottom = parseFractionArgument(parser);
  return ['Binomial', top, missingIfEmpty(bottom)];
}

function serializeBinomial(
  serializer: Serializer,
  expr: MathJsonExpression | null
): string {
  if (expr === null) return '';
  const top = serializer.serialize(missingIfEmpty(operand(expr, 1)));
  const bottom = serializer.serialize(missingIfEmpty(operand(expr, 2)));
  return `\\binom{${top}}{${bottom}}`;
}

function serializePower(
  serializer: Serializer,
  expr: MathJsonExpression | null
): string {
  if (!expr) return '';

  const name = operator(expr);
  const base = missingIfEmpty(operand(expr, 1));

  if (name === 'Sqrt') {
    return serializeRoot(
      serializer,
      serializer.rootStyle(expr, serializer.level - 1),
      base,
      2
    );
  }

  const exp = missingIfEmpty(operand(expr, 2));
  if (name === 'Root')
    return serializeRoot(
      serializer,
      serializer.rootStyle(expr, serializer.level - 1),
      base,
      exp
    );

  if (serializer.options.prettify && !keepsMatrixPower(serializer, expr)) {
    // A float exponent (`x^{-1.0}`, `x^{-0.5}`) is written as it is: the
    // rewrites below write an exact exponent, which reads back exact
    const val2 = isFloatSpelling(exp) ? 1 : (machineValue(exp) ?? 1);
    if (val2 === -1) {
      return serializer.serialize(['Divide', '1', base]);
    } else if (
      val2 < 0 &&
      !(Number.isInteger(val2) && isNumberExpression(base))
    ) {
      // A number raised to a negative integer is written as a power
      // (`10^{-30}`): `\frac{1}{10^{30}}` parses back as a rational, not as
      // the power. A negative exponent that is not an integer is written as
      // a fraction for a number too: `2^{-3/2}` is `\frac{1}{\sqrt{2}^3}`.
      return serializer.serialize(['Divide', '1', ['Power', base, -val2]]);
    } else if (operator(exp) === 'Divide' || operator(exp) === 'Rational') {
      const num = machineValue(operand(exp, 1));
      const denom = machineValue(operand(exp, 2));
      if (num === 1) {
        // It's x^{1/n} -> it's a root
        const style = serializer.rootStyle(expr, serializer.level);
        return serializeRoot(serializer, style, base, operand(exp, 2));
      }
      if (num === -1) {
        // It's x^{-1/n} -> it's 1/root(x, n)
        if (denom === 2) {
          // x^{-1/2} -> 1/sqrt(x)
          return serializer.serialize(['Divide', '1', ['Sqrt', base]]);
        }
        // x^{-1/n} -> 1/root(x, n)
        return serializer.serialize([
          'Divide',
          '1',
          ['Root', base, operand(exp, 2) ?? MISSING],
        ]);
      }
      if (denom === 2) {
        // It's x^(n/2) -> it's √x^n. This form is used only when the root is
        // written as a radical. Deep inside an expression the root style is
        // an exponent (`2^{1/2}`), and a second exponent written after it
        // (`2^{1/2}^{n}`) is a double superscript, which TeX rejects. The
        // generic form below writes one exponent, `2^{n/2}`, in that case.
        const root = serializer.serialize(['Sqrt', base]);
        if (root.startsWith('\\sqrt'))
          return `${root}^{${serializer.serialize(operand(exp, 1))}}`;
      }
    } else if (operator(exp) === 'Power') {
      if (machineValue(operand(exp, 2)) === -1) {
        // It's x^{n^-1} -> it's a root
        const style = serializer.rootStyle(expr, serializer.level);
        return serializeRoot(serializer, style, base, operand(exp, 1));
      }
    }
  }

  // A Power base means (a^b)^c. It must serialize as (a^b)^c — NOT a^{b^c},
  // which reads as a^(b^c), a different expression (e.g. (x^3)^{2/5} would
  // become x^{3^{2/5}} and fail to round-trip). `wrapPowerBase` fences a
  // base that is itself a power (or a factorial, same ambiguity); `supsub`
  // only braces a base that still contains a bare '^' after that (e.g. a
  // transposed matrix, `A^T`), which the fence already ruled out here.

  // The superscript braces group the exponent: parentheses around it are
  // redundant (`x^{\frac{1}{2}}`, not `x^{(\frac{1}{2})}`).
  return supsub(
    '^',
    serializePowerBase(serializer, base),
    serializer.serialize(stripGroupingParentheses(exp))
  );
}

/**
 * Consume an arc-minute marker at the parser's position: `'`, `\prime`,
 * `^{\prime}`, `^\prime`, `\arcminute`. Tried only AFTER
 * {@link matchArcSecondMarker} has declined, because the two-glyph second
 * markers (`''`, `\prime\prime`) begin with a minute marker.
 */
function matchArcMinuteMarker(parser: Parser): boolean {
  return (
    parser.match("'") ||
    parser.match('\\prime') ||
    matchSuperscriptMarker(parser, ['\\prime']) ||
    parser.match('\\arcminute')
  );
}

/**
 * Consume `^` and a superscript made of the tokens of `marker`: braced
 * (`^{\prime\prime}`) or, for a marker of one token, without braces
 * (`^\prime`). White space after the `^`, inside the braces and between the
 * tokens is skipped, as TeX does in math mode: `^{ \prime}` and `^ \prime`
 * are markers. When there is no such superscript, the index does not change.
 */
function matchSuperscriptMarker(
  parser: Parser,
  marker: readonly string[]
): boolean {
  const start = parser.index;
  if (parser.match('^')) {
    parser.skipSpace();
    if (parser.match('<{>')) {
      let found = true;
      for (const token of marker) {
        parser.skipSpace();
        if (!parser.match(token)) {
          found = false;
          break;
        }
      }
      parser.skipSpace();
      if (found && parser.match('<}>')) return true;
    } else if (marker.length === 1 && parser.match(marker[0])) return true;
  }
  parser.index = start;
  return false;
}

/**
 * Consume an arc-second marker at the parser's position: `"`, `''`,
 * `\prime\prime`, `\doubleprime`, `^{\doubleprime}`, `^{\prime\prime}`,
 * `^\doubleprime`, `\arcsecond`.
 */
function matchArcSecondMarker(parser: Parser): boolean {
  return (
    parser.match('"') ||
    parser.matchAll(["'", "'"]) ||
    parser.matchAll(['\\prime', '\\prime']) ||
    parser.match('\\doubleprime') ||
    matchSuperscriptMarker(parser, ['\\doubleprime']) ||
    matchSuperscriptMarker(parser, ['\\prime', '\\prime']) ||
    parser.match('\\arcsecond')
  );
}

/**
 * Parse degrees-minutes-seconds (DMS) angle notation.
 *
 * Degree markers: °, \degree, ^{\circ}, ^\circ
 * Minute markers: ', \prime, ^{\prime}, ^\prime, \arcminute
 * Second markers: ", '', \prime\prime, \doubleprime,
 *                 ^{\doubleprime}, ^{\prime\prime}, ^\doubleprime, \arcsecond
 *
 * `\arcminute` and `\arcsecond` are the angle units of the `siunitx` package.
 * They are accepted so that LaTeX source written for that package parses. The
 * `siunitx` commands `\minute` and `\second` are NOT markers: in that package
 * they are the TIME units (min, s).
 *
 * A minute or second marker is recognized only after a degree marker, and a
 * second marker also after a recognized minute component. This context avoids
 * confusing arc markers with Prime (derivative) notation. The minutes may be
 * omitted: `9°30"` is 9 degrees and 30 seconds.
 *
 * When all components are numeric, returns exact rational degrees
 * (3600·d + 60·m + s) / 3600 so downstream exact arithmetic works
 * (e.g. 5°37'30" → π/32).
 */
function parseDMS(parser: Parser, lhs: MathJsonExpression): MathJsonExpression {
  parser.skipSpace();

  // The number after the degree marker is minutes or seconds, depending on
  // the marker that follows it.
  const savepoint = parser.index;
  const first = parser.parseNumber();
  if (first === null) {
    parser.index = savepoint;
    return ['Degrees', lhs];
  }

  let minExpr: MathJsonExpression | null = null;
  let secExpr: MathJsonExpression | null = null;

  // Seconds are tested BEFORE minutes: `''` and `\prime\prime` begin with a
  // minute marker, so testing minutes first read `9°30''` as 30 minutes
  // followed by a stray prime, which turned the whole angle into a
  // derivative.
  if (matchArcSecondMarker(parser)) {
    // `9°30"`: the minutes are omitted.
    secExpr = first;
  } else if (matchArcMinuteMarker(parser)) {
    minExpr = first;
    parser.skipSpace();

    // Check for arc-seconds: 15"
    const secSavepoint = parser.index;
    const next = parser.parseNumber();
    if (next !== null && matchArcSecondMarker(parser)) secExpr = next;
    else parser.index = secSavepoint;
  } else {
    // Neither marker: the number is not part of the angle.
    parser.index = savepoint;
    return ['Degrees', lhs];
  }

  // Compute exact rational degrees when every component is numeric.
  // This avoids Negate(Add(Quantity...)) which fails canonicalization.
  const degNum = machineValue(lhs);
  const minNum = minExpr === null ? 0 : machineValue(minExpr);
  const secNum = secExpr === null ? 0 : machineValue(secExpr);
  if (degNum !== null && minNum !== null && secNum !== null) {
    const totalSec = 3600 * degNum + 60 * minNum + secNum;
    // Decimal components (9°30.5', 9°30'15.5") make totalSec non-integer:
    // recover the exact decimal as a scaled rational, or fall back to
    // decimal degrees as a float.
    const rational = reducedRationalFromDecimal(totalSec, 3600);
    if (rational === null) return ['Degrees', totalSec / 3600];
    const [numer, denom] = rational;
    if (denom === 1) return ['Degrees', numer];
    return ['Degrees', ['Rational', numer, denom]];
  }

  // Fallback for symbolic values: return structured Add form
  const parts: MathJsonExpression[] = [['Quantity', lhs, 'deg']];
  if (minExpr !== null) parts.push(['Quantity', minExpr, 'arcmin']);
  if (secExpr !== null) parts.push(['Quantity', secExpr, 'arcsec']);
  return ['Add', ...parts];
}

/**
 * In the lenient grammar, report an `ambiguous-sign` diagnostic when the sign
 * that ends at the current position (a `+` or a `-` read as an infix or a
 * prefix operator, which starts at token `signStart`) is followed, after
 * optional white space, by a second `+` or `-`. Two signs in a row (`--x`,
 * `x - -y`, `a + -b`) are often a typing error: a person can mean one sign.
 * The parse is not changed. The span covers the two signs.
 *
 * Two signs with no white space between them are not reported here when they
 * are read as one operator: `+-` is read as `±`, and `-+` as `∓` (see the
 * entries for `+` and `-`).
 */
function reportSignAfterSign(parser: Parser, signStart: number): void {
  if (parser.options.strict !== false) return;
  const start = parser.index;
  parser.skipSpace();
  const next = parser.atEnd ? '' : parser.peek;
  const end = parser.index + 1;
  parser.index = start;
  if (next === '+' || next === '-')
    parser._emitAmbiguity?.('ambiguous-sign', signStart, end, {
      signs: `${parser.latex(signStart, signStart + 1)}${next}`,
    });
}

/**
 * In the lenient grammar, report an `ambiguous-sign` diagnostic for a prefix
 * `±` (spelled `±`, `\pm`, `\plusmn` or `+-`) or a prefix `∓` (spelled `∓`,
 * `\mp` or `-+`), which has no left operand: `x = ±1` is read as
 * `Measurement(0, 1)` and `x = ∓1` as `MinusPlus(0, 1)`, and a person often
 * means the two values `1` and `-1`. The span is from token `signStart` to
 * the current position.
 */
function reportPrefixPlusMinus(parser: Parser, signStart: number): void {
  if (parser.options.strict !== false) return;
  // With the parse option `plusMinus: 'branches'` the sign is read as the
  // two values: there is no other reading to report.
  if (readsPlusMinusAsBranches(parser)) return;
  parser._emitAmbiguity?.('ambiguous-sign', signStart, parser.index, {
    signs: parser.latex(signStart, parser.index),
  });
}

/**
 * Read the operand of a prefix `∓` (spelled `∓`, `\mp`, or `-+` in the
 * lenient grammar), whose sign ends at the current position and starts at
 * token `signStart` (the token before the current position by default):
 * `∓1` is `MinusPlus(0, 1)` (`-PlusMinus(0, 1)` with the parse option
 * `plusMinus: 'branches'`). The operand binds as the operand of a prefix
 * `±` does (`parsePrefixSign()`).
 */
function parsePrefixMinusPlus(
  parser: Parser,
  terminator: Readonly<Terminator> | undefined,
  signStart = parser.index - 1
): MathJsonExpression {
  return parsePrefixSign(parser, terminator, 'MinusPlus', signStart);
}

/**
 * True when the parse option `plusMinus` is `'branches'`: `p \pm q` and
 * `p \mp q` are then `PlusMinus(p, q)`, the two values `p - q` and `p + q`.
 */
function readsPlusMinusAsBranches(parser: Parser): boolean {
  return parser.options.plusMinus === 'branches';
}

/**
 * Read the operand of a prefix `±` or `∓` (in every spelling) whose sign
 * ends at the current position and starts at token `signStart`: `±1` is
 * `Measurement(0, 1)` and `∓1` is `MinusPlus(0, 1)` (`head`). With the
 * parse option `plusMinus: 'branches'`, they are the two values
 * (`branchesOf()`). In the lenient grammar, report an `ambiguous-sign`
 * diagnostic for the first two readings.
 */
function parsePrefixSign(
  parser: Parser,
  terminator: Readonly<Terminator> | undefined,
  head: 'Measurement' | 'MinusPlus',
  signStart = parser.index - 1
): MathJsonExpression {
  reportPrefixPlusMinus(parser, signStart);
  const rhs = missingIfEmpty(
    parser.parseExpression({ ...terminator, minPrec: 400 })
  );
  if (readsPlusMinusAsBranches(parser))
    return branchesOf(head === 'Measurement' ? '±' : '∓', 0, rhs);
  return [head, 0, rhs] as MathJsonExpression;
}

/**
 * The two values `p ± q` or `p ∓ q`, read with the parse option
 * `plusMinus: 'branches'`. `p ± q` is `PlusMinus(p, q)`, which evaluates to
 * the list `[p - q, p + q]`. `p ∓ q` is `-PlusMinus(-p, q)`, the list
 * `[p + q, p - q]`: the same values in the other order. The order matters
 * when both signs are in one formula, because an operation on two lists
 * pairs their elements, and the upper sign of `±` goes with the upper sign
 * of `∓`: `\cos(a \pm b) = \cos a \cos b \mp \sin a \sin b`.
 */
function branchesOf(
  sign: '±' | '∓',
  p: MathJsonExpression,
  q: MathJsonExpression
): MathJsonExpression {
  if (sign === '±') return ['PlusMinus', p, q] as MathJsonExpression;
  return [
    'Negate',
    ['PlusMinus', p === 0 ? 0 : ['Negate', p], q],
  ] as MathJsonExpression;
}

/**
 * With the parse option `plusMinus: 'branches'`, read the right operand of
 * an infix `±` or `∓` (`sign`, in every spelling), whose sign ends at the
 * current position: `a \pm b` is `PlusMinus(a, b)` (`branchesOf()`). The
 * right operand ends where the right operand of `-` ends:
 * `a \pm b \cdot c + d` is `Add(PlusMinus(a, b·c), d)`, which has the values
 * of `a ± b·c + d`. Otherwise return `null`, and the entry that reads a
 * measurement (`±`) or `MinusPlus` (`∓`) reads the sign.
 */
function parseInfixBranches(
  parser: Parser,
  lhs: MathJsonExpression,
  terminator: Readonly<Terminator>,
  sign: '±' | '∓' = '±'
): MathJsonExpression | null {
  if (!readsPlusMinusAsBranches(parser)) return null;
  const rhs = parser.parseExpression({
    ...terminator,
    minPrec: ADDITION_PRECEDENCE + 3,
  });
  return branchesOf(sign, lhs, missingIfEmpty(rhs));
}

/**
 * Serialize `PlusMinus(p, q)` as `p\pm q`, which the parse option
 * `plusMinus: 'branches'` reads back. The right operand is wrapped as the
 * right operand of `-` is: `PlusMinus(a, b + c)` is `a\pm(b+c)`.
 */
function serializePlusMinus(
  serializer: Serializer,
  expr: MathJsonExpression | null
): string {
  if (!expr) return '\\pm';
  if (nops(expr) !== 2) return serializer.serializeFunction(expr);
  return joinLatex([
    serializer.wrap(operand(expr, 1), ARROW_PRECEDENCE),
    '\\pm',
    serializer.wrap(operand(expr, 2), ADDITION_PRECEDENCE + 3),
  ]);
}

/** The parse handler of the prefix `-`. */
const parseNegate = numberListHandler(
  (
    parser: Parser,
    terminator?: Readonly<Terminator>
  ): MathJsonExpression | null => {
    // In the lenient grammar, a prefix `-+` with no white space between
    // the two signs is a prefix `∓`: `-+x` is `MinusPlus(0, x)`, as `∓x`
    // is. It is reported as `ambiguous-sign`, as a prefix `∓` is.
    if (parser.options.strict === false && parser.peek === '+') {
      const signStart = parser.index - 1;
      parser.nextToken();
      return parsePrefixMinusPlus(parser, terminator, signStart);
    }
    reportSignAfterSign(parser, parser.index - 1);
    // Visual space between the sign and its operand is skipped: `-\,b` is
    // `Negate(b)`. The operand is parsed above the precedence of a
    // juxtaposition, so the parser would read the spacing command alone
    // as the operand, `Negate(HorizontalSpacing(3))`, whose canonical
    // form is an error, and juxtapose `b` to it.
    parser.skipVisualSpace();
    // The minus sign applies after an exponentiation, also one written with
    // up-arrows: `-2\uparrow 3` is `-(2\uparrow 3)`, as `-2^3` is `-(2^3)`.
    const rhs = parser.parseExpression({
      ...terminator,
      minPrec: EXPONENTIATION_PRECEDENCE - 1,
    });

    // If we did not see a valid rhs, this may not be a negate, for example
    // "->" is not a negate, so return null
    if (rhs === null) return null;

    return ['Negate', rhs];
  }
);

/** Whether `body` reads a name other than `variable` that can hold a formula. The
 * operator of a call is not one: a function runs with its own variables. */
function readsAnotherName(
  body: MathJsonExpression | null,
  variable: string | null
): boolean {
  if (body === null) return false;
  const name = symbol(body);
  if (name !== null)
    return name !== variable && !ALWAYS_DECLARED_CONSTANTS.has(name);
  return operands(body).some((x) => readsAnotherName(x, variable));
}

/** The LaTeX of the limit of `body` as `variable` tends to `point`. A direction
 * (1 or -1) is a `^{+}` or `^{-}` marker on the point. */
function serializeLimit(
  serializer: Serializer,
  body: MathJsonExpression | null,
  variable: MathJsonExpression | null,
  point: MathJsonExpression | null,
  direction: MathJsonExpression | null
): string {
  const dir = machineValue(direction);
  const marker = dir === 1 ? '^{+}' : dir === -1 ? '^{-}' : '';
  return joinLatex([
    '\\lim_{',
    serializer.serialize(variable),
    '\\to',
    serializer.serialize(point) + marker,
    '}',
    // The body of the notation stops at a sum.
    serializer.wrap(body, MULTIPLICATION_PRECEDENCE),
  ]);
}

export const DEFINITIONS_ARITHMETIC: LatexDictionary = [
  // Constants
  // Catalan's constant is conventionally written `G`, but a bare `G` is far
  // more often a variable (gravitational constant, a graph, a group, a gain).
  // As with `e` and `i`, the constant is reachable only through explicit
  // upright markup, leaving the bare letter to the writer.
  {
    name: 'CatalanConstant',
    standaloneSymbol: true,
    latexTrigger: '\\operatorname{G}',
    serialize: '\\operatorname{G}',
  },
  { latexTrigger: '\\mathrm{G}', parse: 'CatalanConstant' },
  // `\varphi` keeps the bare trigger: the golden ratio is the dominant reading
  // of that spelling when `varphi` is not declared.
  {
    name: 'GoldenRatio',
    standaloneSymbol: true,
    latexTrigger: '\\varphi',
    _yieldsTo: { word: 'varphi', bare: 'any' },
  },
  // `\gamma` is also very often a variable (Lorentz factor, damping ratio,
  // adiabatic index), so the bare spelling yields to a declaration the way
  // Euler `D_x` does. It cannot get the upright-markup treatment `G` gets —
  // `\operatorname{\gamma}` already means the plain symbol `gamma` (the Greek
  // `\operatorname{}` convention) — so the constant SERIALIZES to its MathJSON
  // name instead. That spelling reaches `EulerGamma` through the generic
  // symbol path, independent of any declaration, so an expression carrying the
  // constant still round-trips in an engine where `gamma` is a variable.
  {
    name: 'EulerGamma',
    standaloneSymbol: true,
    latexTrigger: '\\gamma',
    serialize: '\\operatorname{EulerGamma}',
    _yieldsTo: { word: 'gamma', bare: 'any' },
    // Decline (`null`) rather than returning the symbol when `gamma` is
    // declared: this parselet runs ahead of `parseFunction()`, so returning
    // `'gamma'` here would strand a declared FUNCTION `\gamma(2, 1)` as an
    // `InvisibleOperator` on the raw route. Declining falls through to the
    // ordinary symbol/application paths, which handle both spellings.
    parse: (parser: Parser): MathJsonExpression | null =>
      parser.resolveSymbol('gamma') === undefined ? 'EulerGamma' : null,
  },
  {
    name: 'Degrees',
    latexTrigger: ['\\degree'],
    kind: 'postfix',
    precedence: 880,
    parse: parseDMS,
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const options = serializer.options;
      const arg = operand(expr, 1);

      // Check if DMS format or normalization is requested
      if (
        options.dmsFormat ||
        (options.angleNormalization && options.angleNormalization !== 'none')
      ) {
        // The parser produces exact rational degrees (9°30' → 19/2°), so
        // accept rationals as well as number literals.
        let argValue = machineValue(arg);
        if (argValue === null) {
          const r = rationalValue(arg);
          if (r !== null && r[1] !== 0) argValue = r[0] / r[1];
        }
        if (argValue !== null) {
          let degrees = argValue;
          if (
            options.angleNormalization &&
            options.angleNormalization !== 'none'
          )
            degrees = normalizeAngle(degrees, options.angleNormalization);

          if (options.dmsFormat)
            return formatDMS(degrees, options.angleNormalization);
          return `${degrees}°`;
        }
      }

      // Fall back to default serialization
      // A compound operand needs parens: `x^2^{\circ}` does not parse and
      // `x+1^{\circ}` reads back as `x+(1^{\circ})`.
      const base =
        symbol(arg) || machineValue(arg) !== null
          ? serializer.serialize(arg)
          : `(${serializer.serialize(arg)})`;
      return joinLatex([base, '^{\\circ}']);
    },
  },
  // No `precedence` on the superscript entries: the dictionary validator
  // (`definitions.ts`) fixes the precedence of a `^`/`_` trigger at 720 and
  // asserts (`console.assert`, "'precedence' is fixed and cannot be modified
  // with ^ and _ triggers") that the entry does not set one, since LaTeX
  // grouping rules, not operator precedence, govern how such a trigger binds.
  {
    latexTrigger: ['^', '<{>', '\\circ', '<}>'],
    kind: 'postfix',
    parse: parseDMS,
  },
  {
    latexTrigger: ['^', '\\circ'],
    kind: 'postfix',
    parse: parseDMS,
  },
  {
    latexTrigger: ['°'],
    kind: 'postfix',
    precedence: 880,
    parse: parseDMS,
  },

  {
    latexTrigger: ['\\ang'],
    parse: (parser: Parser): MathJsonExpression => {
      const arg = parser.parseGroup();
      return (
        arg === null ? ['Degrees'] : ['Degrees', arg]
      ) as MathJsonExpression;
    },
  },
  {
    name: 'DMS',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const deg = machineValue(operand(expr, 1));
      const min = machineValue(operand(expr, 2));
      const sec = machineValue(operand(expr, 3));

      // For numeric args, format as DMS notation
      if (deg !== null) {
        const m = min ?? 0;
        const s = sec ?? 0;
        let result = `${deg}°`;
        if (m !== 0 || s !== 0) result += `${m}'`;
        if (s !== 0) result += `${s}"`;
        return result;
      }

      // Fallback for symbolic args
      const args: string[] = [];
      for (const i of [1, 2, 3] as const) {
        const op = operand(expr, i);
        if (op !== null) args.push(serializer.serialize(op));
      }
      return `\\operatorname{DMS}(${args.join(', ')})`;
    },
  },
  {
    latexTrigger: ['\\infty'],
    parse: 'PositiveInfinity',
  },
  {
    latexTrigger: ['\\infin'],
    parse: 'PositiveInfinity',
  },
  {
    latexTrigger: ['∞'], // ∞ U+221E INFINITY
    parse: 'PositiveInfinity',
  },
  {
    name: 'PositiveInfinity',
    serialize: (serializer) => serializer.options.positiveInfinity,
  },
  {
    name: 'NegativeInfinity',
    serialize: (serializer) => serializer.options.negativeInfinity,
  },
  {
    name: 'ComplexInfinity',
    standaloneSymbol: true,
    latexTrigger: ['\\tilde', '\\infty'],
    serialize: '\\tilde\\infty',
  },
  {
    latexTrigger: ['\\tilde', '<{>', '\\infty', '<}>'],
    parse: 'ComplexInfinity',
  },
  // `Indeterminate` is an input spelling of `NaN`: it parses to the symbol
  // `Indeterminate`, which boxes to the `NaN` literal. It is never written:
  // `NaN` is spelled by the `notANumber` serializer option.
  {
    latexTrigger: '\\operatorname{Indeterminate}',
    parse: 'Indeterminate',
  },
  {
    latexTrigger: '\\mathrm{Indeterminate}',
    parse: 'Indeterminate',
  },
  {
    name: 'Pi',
    standaloneSymbol: true,
    kind: 'symbol',
    latexTrigger: ['\\pi'],
    _yieldsTo: { word: 'pi', bare: 'none' },
  },
  // `π` is a symbol entry, as `\pi` is, so that a subscript on it has the
  // same reading as on `\pi`: `π_{01}` is the symbol `Pi_01`, as `\pi_{01}`
  // is, and not `Pi_1`. It does not yield to a declaration of `pi_1`: the
  // character is not the command `\pi`.
  { kind: 'symbol', latexTrigger: ['π'], parse: 'Pi' },
  {
    name: 'ExponentialE',
    standaloneSymbol: true,
    latexTrigger: ['\\exponentialE'],
    parse: 'ExponentialE',
    serialize: (serializer) => serializer.options.exponentialE,
  },
  {
    latexTrigger: '\\operatorname{e}',
    parse: 'ExponentialE',
  },
  {
    latexTrigger: '\\mathrm{e}',
    parse: 'ExponentialE',
  },
  {
    kind: 'function',
    symbolTrigger: 'exp',
    parse: (parser: Parser, until?: Readonly<Terminator>) =>
      parseExp(parser, until),
  },
  {
    latexTrigger: '\\exp',
    parse: (parser: Parser, until?: Readonly<Terminator>) =>
      parseExp(parser, until),
  },
  {
    name: 'ImaginaryUnit',
    latexTrigger: ['\\imaginaryI'],
    serialize: (serializer) => serializer.options.imaginaryUnit,
  },
  {
    // The serializer writes `\imaginaryJ` with the option
    // `imaginaryUnit: '\imaginaryJ'`; read it back whatever the parse option.
    latexTrigger: '\\imaginaryJ',
    parse: 'ImaginaryUnit',
  },
  {
    latexTrigger: '\\operatorname{i}',
    parse: 'ImaginaryUnit',
  },
  {
    latexTrigger: '\\mathrm{i}',
    parse: 'ImaginaryUnit',
  },

  // Operations
  {
    /** Could be the determinant if the argument is a matrix */
    /** @todo: domain check */
    /** If a literal matrix, the `serialize` should be custom, the parens are
     * replaced with bars */
    name: 'Abs',
    kind: 'matchfix',
    openTrigger: '|',
    closeTrigger: '|',
    parse: (parser: Parser, body: MathJsonExpression) =>
      parser._isEmptyMatchfixBody(body)
        ? null
        : (['Abs', body] as MathJsonExpression),
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      serializeAbs(serializer, expr),
  },
  {
    kind: 'matchfix',
    openTrigger: ['\\vert'],
    closeTrigger: ['\\vert'],
    parse: (parser: Parser, body: MathJsonExpression) =>
      parser._isEmptyMatchfixBody(body)
        ? null
        : (['Abs', body] as MathJsonExpression),
  },
  {
    symbolTrigger: 'abs',
    kind: 'function',
    parse: 'Abs',
  },
  // Bare-command spelling `\abs(x)` (Desmos and informal math shorthand)
  {
    latexTrigger: ['\\abs'],
    kind: 'function',
    parse: 'Abs',
  },
  // `\norm{x}` (the `\DeclarePairedDelimiter` macro of the physics and
  // mathtools habits) is `Norm(x)`, as `\|x\|` is.
  {
    latexTrigger: ['\\norm'],
    kind: 'function',
    parse: 'Norm',
  },
  // The number of elements of a set. `|S|` parses as `Abs(S)`, which the
  // compute engine writes as `Count(S)` for a set or a string, and `Count` of
  // a set or a string is spelled `|S|`.
  {
    name: 'Count',
    serialize: serializeCount,
  },
  // `\#S` is another notation for the number of elements of `S`. The
  // operand ends before a product, a sum or a set operator: `\#S+1` is
  // `Count(S) + 1`, `2\#S` is `2 Count(S)`, and the number of elements of a
  // union is written `\#(A\cup B)`.
  //
  // In all other cases `\#` is the symbol `hash` (see `hashIsCount()`):
  // `\#` alone, `x_{\#}`, `\#+1`, `\#_1`, `\#\le 3`, and every use of `\#`
  // when `hash` has a definition of its own. For a function `hash`, `\#(x)`
  // is the application `hash(x)`, which is how that application is
  // serialized.
  {
    latexTrigger: ['\\#'],
    kind: 'expression',
    parse: (parser: Parser, until?: Readonly<Terminator>) => {
      if (!hashIsCount(parser)) return null;
      const rhs = parser.parseExpression({
        ...until,
        minPrec: MULTIPLICATION_PRECEDENCE + 1,
      });
      if (rhs === null || isEmptySequence(rhs) || containsError(rhs))
        return null;
      return ['Count', rhs] as MathJsonExpression;
    },
  },
  // `\operatorname{card}(S)` is a third notation for the number of
  // elements.
  {
    symbolTrigger: 'card',
    kind: 'function',
    parse: 'Count',
  },
  {
    symbolTrigger: 'Card',
    kind: 'function',
    parse: 'Count',
  },
  {
    name: 'Add',
    latexTrigger: ['+'],
    kind: 'infix',
    associativity: 'any',
    precedence: ADDITION_PRECEDENCE,
    parse: (parser, lhs, until) => {
      // In the lenient grammar, `+-` with no white space between the two
      // signs is the plus-minus sign: `2 +- 0.1` is `Measurement(2, 0.1)`, as
      // `2 ± 0.1` and `2 \pm 0.1` are. It binds as `±` does
      // (`ARROW_PRECEDENCE`), so where `±` cannot bind, `+-` ends the
      // operand and an outer level reads it.
      if (parser.options.strict === false && parser.peek === '-') {
        if (until.minPrec > ARROW_PRECEDENCE) return null;
        parser.nextToken();
        const branches = parseInfixBranches(parser, lhs, until);
        if (branches !== null) return branches;
        const rhs = parser.parseExpression({ ...until, minPrec: 400 });
        return ['Measurement', lhs, missingIfEmpty(rhs)] as MathJsonExpression;
      }
      reportSignAfterSign(parser, parser.index - 1);

      // Parse the right operand at `ADDITION_PRECEDENCE + 1` so a following
      // `+` continuation is left for the caller's infix loop instead of being
      // consumed by a nested `parseExpression`. This makes a flat `a+b+c+…`
      // chain iterative (bounded stack) rather than right-recursive;
      // `expandContinuationAdd`/`_appendAssociativeOperand` below still flatten
      // the result, so the parsed expression is unchanged.
      const rhs = parser.parseExpression({
        ...until,
        minPrec: ADDITION_PRECEDENCE + 1,
      });
      // If we did not see a valid rhs, it is important to return null
      // to give a chance to something else to continue the parsing
      // This is the case for |a+|b||.
      if (rhs === null) return null;

      // Preserve explicit `+ -n` as a negative numeric literal in raw form
      // (while subtraction `a-b` still keeps a `Negate` term).
      if (operator(rhs) === 'Negate') {
        const value = operand(rhs, 1);
        if (isNumberExpression(value))
          return expandContinuationAdd(
            parser,
            parser._appendAssociativeOperand(
              'Add',
              lhs,
              negateNumberLiteral(value)
            ),
            lhs,
            rhs
          );
      }

      return expandContinuationAdd(
        parser,
        parser._appendAssociativeOperand('Add', lhs, rhs),
        lhs,
        rhs
      );
    },
    serialize: serializeAdd,
  },
  {
    kind: 'prefix',
    latexTrigger: ['+'],
    precedence: ADDITION_PRECEDENCE,
    parse: (parser, until) => {
      // In the lenient grammar, a prefix `+-` with no white space between the
      // two signs is a prefix `±`: `+-\sqrt{x}` is `Measurement(0, √x)`, as
      // `±\sqrt{x}` is. It is reported as `ambiguous-sign`, as a prefix `±`
      // is.
      if (parser.options.strict === false && parser.peek === '-') {
        const signStart = parser.index - 1;
        parser.nextToken();
        return parsePrefixSign(parser, until, 'Measurement', signStart);
      }
      reportSignAfterSign(parser, parser.index - 1);
      return parser.parseExpression({ ...until, minPrec: 400 });
    },
  },
  {
    name: 'KnuthUpArrow',
    kind: 'infix',
    latexTrigger: '\\uparrow',
    precedence: EXPONENTIATION_PRECEDENCE - 1,
    associativity: 'right',
    parse: (parser, lhs, until) => {
      let count: MathJsonExpression = 1;
      if (parser.match('^'))
        count = missingIfEmpty(parser.parseGroup() ?? parser.parseToken());
      else {
        while (parser.match('\\uparrow')) count++;
      }
      const rhs = parser.parseExpression({
        ...until,
        minPrec: EXPONENTIATION_PRECEDENCE - 1,
      });
      return ['KnuthUpArrow', lhs, count, missingIfEmpty(rhs)];
    },
    serialize: (serializer, expr) => {
      if (nops(expr) !== 3)
        return `\\operatorname{KnuthUpArrow}${serializer.wrapArguments(expr)}`;
      const count = operand(expr, 2);
      const arrows =
        count === 1 || count === 2 || count === 3
          ? '\\uparrow'.repeat(count)
          : `\\uparrow^{${serializer.serialize(count)}}`;
      return joinLatex([
        // Above the precedence of a prefix minus: `(-x)\uparrow 3`.
        serializer.wrap(operand(expr, 1), EXPONENTIATION_PRECEDENCE + 2),
        arrows,
        serializer.wrap(operand(expr, 3), EXPONENTIATION_PRECEDENCE),
      ]);
    },
  },
  {
    name: 'Ceil',
    kind: 'matchfix',
    openTrigger: '\\lceil',
    closeTrigger: '\\rceil',
    parse: (parser: Parser, body: MathJsonExpression) =>
      parser._isEmptyMatchfixBody(body)
        ? null
        : (['Ceil', body] as MathJsonExpression),
    // The step form `Ceil(x, step)` has no bracket notation: it is written
    // as a function, `\operatorname{ceil}(x, step)`, which parses back to it.
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      nops(expr) === 2
        ? `\\operatorname{ceil}${serializer.wrapArguments(expr)}`
        : joinLatex([
            '\\lceil',
            serializer.serialize(operand(expr, 1)),
            '\\rceil',
          ]),
  },
  {
    kind: 'matchfix',
    openTrigger: ['\u2308'], // ⌈ U+2308 LEFT CEILING
    closeTrigger: ['\u2309'], // ⌉ U+2309 RIGHT CEILING
    parse: (parser: Parser, body: MathJsonExpression) =>
      parser._isEmptyMatchfixBody(body)
        ? null
        : (['Ceil', body] as MathJsonExpression),
  },
  {
    symbolTrigger: 'ceil',
    kind: 'function',
    parse: 'Ceil',
  },
  {
    name: 'Chop',
    symbolTrigger: 'chop',
    kind: 'function',
    parse: 'Chop',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      '\\mathrm{Chop}' + serializer.wrapArguments(expr),
  },
  {
    name: 'Complex',
    precedence: ADDITION_PRECEDENCE - 1, // One less than precedence of `Add`: used for correct wrapping
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const IU = serializer.options.imaginaryUnit;
      const rePart = serializer.serialize(operand(expr, 1));

      const im = complexPartShape(operand(expr, 2));
      if (im?.isZero) return rePart;

      // An exact imaginary part is a symbolic expression (`√2` is
      // `['Sqrt', 2]`), for which `machineValue` is `null`. Its sign comes
      // from its shape: `['Negate', x]` and a product with a negative
      // leading factor (`['Multiply', -2, ['Sqrt', 3]]`) are negative. The
      // part is then written as a subtraction of its magnitude:
      // `\sqrt{2}-\sqrt{2}\imaginaryI`, not `\sqrt{2}+-\sqrt{2}\imaginaryI`.
      const negImMagnitude =
        im === null ? negatedMagnitude(operand(expr, 2)) : null;

      // A float imaginary part `±1.0` with no real part keeps its
      // coefficient: `1.0\imaginaryI`, not `\imaginaryI`, which is read
      // back as the exact `i`. With a real part, the real part makes the
      // value a float.
      const reIsZero = complexPartShape(operand(expr, 1))?.isZero === true;
      const imOperand = operand(expr, 2);
      const unitCoefficient = !(
        reIsZero &&
        imOperand !== null &&
        isFloatSpelling(imOperand)
      );

      // A coefficient written as an inline fraction (`1/10`, the style of a
      // deep level or of `fractionStyle`) is wrapped: the unit after it
      // would join the denominator, `1/10\imaginaryI` read as `1/(10i)`.
      const coefficient = (x: MathJsonExpression): string => {
        const latex = serializer.serialize(x);
        return hasTopLevelSolidus(latex)
          ? serializer.wrapString(latex, 'normal')
          : latex;
      };
      const imPart =
        negImMagnitude !== null
          ? joinLatex([
              '-',
              machineValue(negImMagnitude) === 1
                ? IU
                : joinLatex([coefficient(negImMagnitude), IU]),
            ])
          : im?.isOne && unitCoefficient
            ? IU
            : im?.isNegativeOne && unitCoefficient
              ? `-${IU}`
              : joinLatex([coefficient(operand(expr, 2)!), IU]);

      if (reIsZero) return imPart;

      if (im?.isNegative || negImMagnitude !== null)
        return joinLatex([rePart, imPart]);

      return joinLatex([rePart, '+', imPart]);
    },
  },
  {
    name: 'Divide',
    latexTrigger: '\\frac',
    precedence: DIVISION_PRECEDENCE,
    // For \frac specifically, not for \div, etc..
    // handles Leibnitz notation for partial derivatives
    parse: parseFraction,
    serialize: serializeFraction,
  },
  {
    latexTrigger: '\\dfrac',
    precedence: DIVISION_PRECEDENCE,
    parse: parseFraction,
  },
  {
    latexTrigger: '\\tfrac',
    precedence: DIVISION_PRECEDENCE,
    parse: parseFraction,
  },
  {
    latexTrigger: '\\cfrac',
    precedence: DIVISION_PRECEDENCE,
    parse: parseFraction,
  },
  {
    name: 'Binomial',
    latexTrigger: '\\binom',
    parse: parseBinomial,
    serialize: serializeBinomial,
  },
  {
    latexTrigger: '\\dbinom',
    parse: parseBinomial,
  },
  {
    latexTrigger: '\\tbinom',
    parse: parseBinomial,
  },
  {
    kind: 'infix',
    latexTrigger: '\\over',
    associativity: 'none', // In LaTeX, the \over command is not associative
    precedence: DIVISION_PRECEDENCE,
    parse: parseGeneralizedFraction('Divide'),
  },
  {
    // TeX primitive `{n \choose k}`, same grammar as `\over`. Serializes as
    // `\binom` (handled by the `Binomial` serializer above).
    kind: 'infix',
    latexTrigger: '\\choose',
    associativity: 'none',
    precedence: DIVISION_PRECEDENCE,
    parse: parseGeneralizedFraction('Binomial'),
  },
  {
    // The \/ command is recognized by MathLive, but not by KaTeX, so we
    // try to avoid generating it.
    latexTrigger: ['\\/'],
    kind: 'infix',
    associativity: 'left',
    precedence: DIVISION_PRECEDENCE, // ??? MathML has 265, but it's wrong.
    // It has to be at least higher than multiply
    // e.g. `1/2+3*x` -> `1/2 + 3*x` , not `1/(2+3*x)`
    parse: 'Divide',
  },
  {
    latexTrigger: ['/'],
    kind: 'infix',
    associativity: 'left',
    precedence: DIVISION_PRECEDENCE,
    parse: parseSlashDivide,
  },
  {
    latexTrigger: ['\\div'],
    kind: 'infix',
    associativity: 'left',
    precedence: DIVISION_PRECEDENCE, // ??? according to MathML
    parse: 'Divide',
  },
  {
    // Non-strict mode: the division sign glyph `÷` (U+00F7), from paste or
    // keyboard input, parses the same as `\div`.
    latexTrigger: ['÷'],
    kind: 'infix',
    associativity: 'left',
    precedence: DIVISION_PRECEDENCE,
    parse: (parser, lhs, until) => {
      if (parser.options.strict !== false) return null;
      parser.skipSpace();
      const denomStart = parser.index;
      const rhs = parser.parseExpression({
        ...until,
        minPrec: DIVISION_PRECEDENCE + 1,
      });
      // `13÷2x` is read as `13/(2x)`, as `13/2x` is, and a person can mean
      // `(13/2)·x`. It is reported with the same rule as the `/` spelling
      // (see `parseSlashDivide()`).
      if (
        rhs !== null &&
        operator(rhs) === 'InvisibleOperator' &&
        !isDifferentialSymbol(operand(rhs, 1)) &&
        !isSymbolApplication(rhs)
      )
        parser._emitAmbiguity?.(
          'ambiguous-denominator',
          denomStart,
          parser.index
        );
      return ['Divide', lhs, missingIfEmpty(rhs)];
    },
  },
  {
    name: 'Exp',
    // `e^{…}` for every exponent: `\exp(…)` is read too, but few writers use
    // it (CE-2512 C1).
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      joinLatex([
        serializer.options.exponentialE,
        '^{',
        serializer.serialize(missingIfEmpty(operand(expr, 1))),
        '}',
      ]),
  },
  {
    name: 'Factorial',
    latexTrigger: ['!'],
    kind: 'postfix',
    precedence: POSTFIX_PRECEDENCE,
    parse: (
      parser: Parser,
      lhs: MathJsonExpression
    ): MathJsonExpression | null => {
      // Disambiguate `!` (factorial) from `!=` (not-equal): when a `!` is
      // *immediately* followed by `=` (no intervening space), read it as the
      // `!=` inequality operator, not `Factorial(lhs) = …`. `3!=2` is
      // not-equal; `3! = 2` (with a space) stays factorial. Returning null
      // lets the infix `!=` (`Unequal`) definition match instead.
      if (parser.peek === '=') return null;
      return ['Factorial', lhs];
    },
  },
  {
    name: 'Factorial2',
    latexTrigger: ['!', '!'],
    kind: 'postfix',
    precedence: POSTFIX_PRECEDENCE,
  },
  {
    name: 'Floor',
    kind: 'matchfix',
    openTrigger: '\\lfloor',
    closeTrigger: '\\rfloor',
    parse: (parser: Parser, body: MathJsonExpression) =>
      parser._isEmptyMatchfixBody(body)
        ? null
        : (['Floor', body] as MathJsonExpression),
    // The step form `Floor(x, step)` has no bracket notation: it is written
    // as a function, `\operatorname{floor}(x, step)`, which parses back to it.
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      nops(expr) === 2
        ? `\\operatorname{floor}${serializer.wrapArguments(expr)}`
        : joinLatex([
            '\\lfloor',
            serializer.serialize(operand(expr, 1)),
            '\\rfloor',
          ]),
  },
  {
    kind: 'matchfix',
    openTrigger: ['\u230a'], // ⌊ U+230A LEFT FLOOR
    closeTrigger: ['\u230b'], // ⌋ U+230B RIGHT FLOOR
    parse: (parser: Parser, body: MathJsonExpression) =>
      parser._isEmptyMatchfixBody(body)
        ? null
        : (['Floor', body] as MathJsonExpression),
  },
  {
    symbolTrigger: 'floor',
    kind: 'function',
    parse: 'Floor',
  },
  // Bare-command spelling `\floor(x)` (Desmos and informal math shorthand)
  {
    latexTrigger: ['\\floor'],
    kind: 'function',
    parse: 'Floor',
  },
  {
    latexTrigger: ['\\Gamma'],
    parse: 'Gamma',
  },
  // Riemann zeta function. `\zeta` is `Zeta`, with or without arguments, when
  // `zeta` is not declared.
  // The serializer for a *called* `Zeta` (writing the conventional `\zeta(3)`
  // instead of the capital-letter, non-standard `\Zeta(3)`) is on the shared
  // `name: 'Zeta'` entry in `definitions-symbols.ts`, since a dictionary name
  // must be unique and that entry already claims it for the bare letter.
  {
    latexTrigger: ['\\zeta'],
    kind: 'function',
    parse: 'Zeta',
    _yieldsTo: { word: 'zeta', bare: 'any' },
  },
  // Polygamma function: `\psi^{(m)}(z)` is `PolyGamma(m, z)`. Only the
  // parenthesized superscript followed by one argument in parentheses makes
  // the call. `\psi`, `\psi(z)` and `\psi^2(x)` keep the generic reading,
  // because `\psi` is also a common variable or function (a wave function).
  // The entry declines when `psi` is declared, so a declared function `\psi`
  // keeps the Lagrange derivative reading of `\psi^{(m)}(z)` and a declared
  // variable keeps its own reading. For the same reason `PolyGamma`
  // serializes as `\mathrm{PolyGamma}(m, z)`: `\psi^{(m)}(z)` would read
  // back as another expression in an engine where `psi` is declared.
  {
    latexTrigger: ['\\psi'],
    kind: 'function',
    parse: (parser: Parser): MathJsonExpression | null => {
      if (parser.resolveSymbol('psi') !== undefined) return null;
      parser.skipSpace();
      if (!parser.match('^')) return null;
      const sup = parser.parseGroup();
      // `^{(m)}` is a `Delimiter` with one operand and the default `()`
      // fences; a `Delimiter` with a second operand has other fences or
      // separators (`^{[m]}`, `^{(m, n)}`).
      if (operator(sup) !== 'Delimiter' || nops(sup) !== 1) return null;
      const order = operand(sup, 1);
      if (order === null || operator(order) === 'Sequence') return null;
      parser.skipSpace();
      const args = parser.parseArguments('enclosure');
      if (args === null || args.length !== 1) return null;
      return ['PolyGamma', order, args[0]] as MathJsonExpression;
    },
  },
  // Lerch transcendent: `\Phi(z, s, a)` with three arguments is
  // `LerchPhi(z, s, a)`. With another number of arguments, `\Phi` keeps the
  // generic reading (`\Phi(x)` is often the normal distribution function),
  // and the entry declines when `Phi` is declared. `LerchPhi` serializes as
  // `\mathrm{LerchPhi}(z, s, a)`, for the reason given for `PolyGamma`.
  {
    latexTrigger: ['\\Phi'],
    kind: 'function',
    parse: (parser: Parser): MathJsonExpression | null => {
      if (parser.resolveSymbol('Phi') !== undefined) return null;
      const args = parser.parseArguments('enclosure');
      if (args === null || args.length !== 3) return null;
      return ['LerchPhi', ...args] as MathJsonExpression;
    },
  },
  // Beta function - \Beta parses to Beta function when followed by arguments
  // Note: \Beta without arguments is handled by definitions-symbols.ts as Greek letter.
  // `\Beta` is not a real LaTeX command (capital beta is roman, not a
  // separate glyph); the serializer that writes the conventional
  // `\mathrm{B}(...)` instead lives on the shared `name: 'Beta'` entry in
  // `definitions-symbols.ts` (see the `Zeta` comment above). The old
  // `\Beta(...)` spelling still parses, for inputs that used it.
  {
    latexTrigger: ['\\Beta'],
    kind: 'function',
    parse: 'Beta',
  },
  // `\mathrm{B}(2, 3)`: the conventional spelling this now serializes to.
  // Only a parenthesized list of two to four arguments (`B(a, b)`, the
  // incomplete `B(z, a, b)` and the generalized `B(z0, z1, a, b)`) makes it
  // `Beta`. Otherwise this returns `null`, and the unit entry of `\mathrm`
  // reads the symbol `B` (the unit byte): a bare `\mathrm{B}` or
  // `\mathrm{B}x` is the symbol, and `\mathrm{B}(x+1)` is that symbol
  // applied to `x+1`.
  {
    latexTrigger: ['\\mathrm', '<{>', 'B', '<}>'],
    // An expression entry, as the unit entry of `\mathrm` is: a longer
    // trigger is tried first among the entries of one kind, and the unit
    // `B` (byte) would otherwise read `\mathrm{B}(2, 3)` as `B(2, 3)`.
    kind: 'expression',
    parse: (parser: Parser) => {
      const args = parser.parseArguments('enclosure');
      if (args === null || args.length < 2 || args.length > 4) return null;
      return ['Beta', ...args] as MathJsonExpression;
    },
  },
  // Lambert W function (product logarithm)
  {
    name: 'LambertW',
    latexTrigger: ['\\operatorname{W}'],
    kind: 'function',
    // Two-argument form W(x, k) carries the branch index k as a subscript
    // (BesselJ-style), e.g. W₋₁(x) → `\operatorname{W}_{-1}(x)`. The branch is
    // the SECOND argument (the value is first); one-argument W(x) prints
    // without a subscript.
    parse: (parser: Parser, until) =>
      parseSubscriptedFunction(parser, 'LambertW', 'last', until),
    serialize: (serializer, expr) => {
      const x = operand(expr, 1);
      const k = operand(expr, 2);
      if (x !== null && k !== null) {
        return (
          '\\operatorname{W}_{' +
          serializer.serialize(k) +
          '}' +
          serializer.wrapArguments(['LambertW', x])
        );
      }
      return '\\operatorname{W}' + serializer.wrapArguments(expr);
    },
  },
  // Bessel functions - order is first argument, value is second
  // BesselJ(n, x) represents J_n(x)
  {
    name: 'BesselJ',
    latexTrigger: ['\\operatorname{J}'],
    kind: 'function',
    parse: (parser: Parser, until) =>
      parseSubscriptedFunction(parser, 'BesselJ', 'first', until),
    serialize: (serializer, expr) => {
      const order = operand(expr, 1);
      const x = operand(expr, 2);
      if (order !== null && x !== null) {
        return (
          '\\operatorname{J}_{' +
          serializer.serialize(order) +
          '}' +
          serializer.wrapArguments(['BesselJ', x])
        );
      }
      return '\\operatorname{J}' + serializer.wrapArguments(expr);
    },
  },
  {
    name: 'BesselY',
    latexTrigger: ['\\operatorname{Y}'],
    kind: 'function',
    parse: (parser: Parser, until) =>
      parseSubscriptedFunction(parser, 'BesselY', 'first', until),
    serialize: (serializer, expr) => {
      const order = operand(expr, 1);
      const x = operand(expr, 2);
      if (order !== null && x !== null) {
        return (
          '\\operatorname{Y}_{' +
          serializer.serialize(order) +
          '}' +
          serializer.wrapArguments(['BesselY', x])
        );
      }
      return '\\operatorname{Y}' + serializer.wrapArguments(expr);
    },
  },
  {
    name: 'BesselI',
    latexTrigger: ['\\operatorname{I}'],
    kind: 'function',
    parse: (parser: Parser, until) =>
      parseSubscriptedFunction(parser, 'BesselI', 'first', until),
    serialize: (serializer, expr) => {
      const order = operand(expr, 1);
      const x = operand(expr, 2);
      if (order !== null && x !== null) {
        return (
          '\\operatorname{I}_{' +
          serializer.serialize(order) +
          '}' +
          serializer.wrapArguments(['BesselI', x])
        );
      }
      return '\\operatorname{I}' + serializer.wrapArguments(expr);
    },
  },
  {
    name: 'BesselK',
    latexTrigger: ['\\operatorname{K}'],
    kind: 'function',
    parse: (parser: Parser, until) =>
      parseSubscriptedFunction(parser, 'BesselK', 'first', until),
    serialize: (serializer, expr) => {
      const order = operand(expr, 1);
      const x = operand(expr, 2);
      if (order !== null && x !== null) {
        return (
          '\\operatorname{K}_{' +
          serializer.serialize(order) +
          '}' +
          serializer.wrapArguments(['BesselK', x])
        );
      }
      return '\\operatorname{K}' + serializer.wrapArguments(expr);
    },
  },
  // Polylogarithm — the subscript is the order: `\operatorname{Li}_2(x)` is
  // the dilogarithm PolyLog(2, x). A bare `\operatorname{Li}` (no subscript)
  // is NOT claimed: by convention it denotes the *offset* logarithmic
  // integral Li(x) = li(x) − li(2), which CE does not define (CE's
  // `LogIntegral` is the principal-value li, `\operatorname{li}` below).
  {
    name: 'PolyLog',
    latexTrigger: ['\\operatorname{Li}'],
    kind: 'function',
    parse: (parser: Parser, until) => {
      if (!parser.match('_')) return null;
      const order = parser.parseGroup() ?? parser.parseToken();
      if (order === null) return null;
      const args = parser.parseArguments('implicit', until);
      if (args === null) return ['PolyLog', order];
      return ['PolyLog', order, ...args];
    },
    serialize: (serializer, expr) => {
      const order = operand(expr, 1);
      const x = operand(expr, 2);
      if (order !== null && x !== null) {
        return (
          '\\operatorname{Li}_{' +
          serializer.serialize(order) +
          '}' +
          serializer.wrapArguments(['PolyLog', x])
        );
      }
      return '\\operatorname{Li}' + serializer.wrapArguments(expr);
    },
  },
  // Logarithmic integral li(x) (principal value; Ei(ln x))
  {
    name: 'LogIntegral',
    latexTrigger: ['\\operatorname{li}'],
    kind: 'function',
    serialize: (serializer, expr) =>
      '\\operatorname{li}' + serializer.wrapArguments(expr),
  },
  // Airy functions
  {
    name: 'AiryAi',
    latexTrigger: ['\\operatorname{Ai}'],
    kind: 'function',
    serialize: (serializer, expr) =>
      '\\operatorname{Ai}' + serializer.wrapArguments(expr),
  },
  {
    name: 'AiryBi',
    latexTrigger: ['\\operatorname{Bi}'],
    kind: 'function',
    serialize: (serializer, expr) =>
      '\\operatorname{Bi}' + serializer.wrapArguments(expr),
  },
  // Airy-function derivatives. Parsing `\operatorname{Ai}'(x)` is handled by
  // the generic prime notation (→ `Apply(Derivative(AiryAi, 1), x)`, which
  // evaluates to `AiryAiPrime(x)`); these entries provide the matching
  // serialization.
  {
    name: 'AiryAiPrime',
    kind: 'function',
    serialize: (serializer, expr) =>
      "\\operatorname{Ai}'" + serializer.wrapArguments(expr),
  },
  {
    name: 'AiryBiPrime',
    kind: 'function',
    serialize: (serializer, expr) =>
      "\\operatorname{Bi}'" + serializer.wrapArguments(expr),
  },
  {
    name: 'GCD',
    latexTrigger: ['\\gcd'], // command from amsmath package
    kind: 'function',
  },
  {
    symbolTrigger: 'gcd',
    kind: 'function',
    parse: 'GCD',
  },
  {
    symbolTrigger: 'GCD',
    kind: 'function',
    parse: 'GCD',
  },
  {
    name: 'Half',
    serialize: '\\frac12',
  },
  {
    name: 'Lg',
    standaloneSymbol: true,
    latexTrigger: ['\\lg'],
    serialize: (serializer, expr) =>
      symbol(expr) !== null
        ? '\\lg'
        : '\\log_{10}' + serializer.wrapArguments(expr),
    parse: (parser: Parser, until?: Readonly<Terminator>) =>
      parseLg(parser, until),
  },
  // Function-style alias: `\operatorname{lg}(x)`. Reuses the native `\lg`
  // parser so call-binding is identical (prefix minus binds after the call,
  // postfix power applies to the call result).
  {
    kind: 'function',
    symbolTrigger: 'lg',
    parse: (parser: Parser, until?: Readonly<Terminator>) =>
      parseLg(parser, until),
  },
  {
    name: 'Lb',
    standaloneSymbol: true,
    latexTrigger: '\\lb',
    parse: (parser: Parser, until?: Readonly<Terminator>) =>
      parseLb(parser, until),
    // `\lb` is not a standard LaTeX command, so an *applied* `Lb` writes the
    // conventional `\log_2(x)` (which already parses back to `Lb`, see
    // `parseLog`'s `sub === 2` case). The bare function symbol still
    // serializes as `\lb`: it has no base to subscript, and the old spelling
    // continues to parse as input either way.
    serialize: (serializer, expr) =>
      symbol(expr) !== null
        ? '\\lb'
        : joinLatex(['\\log_{2}', serializer.wrap(operand(expr, 1))]),
  },
  // Function-style alias: `\operatorname{lb}(x)` (binary log).
  {
    kind: 'function',
    symbolTrigger: 'lb',
    parse: (parser: Parser, until?: Readonly<Terminator>) =>
      parseLb(parser, until),
  },
  // `Log2` and `Log10` are not standard LaTeX either; both are written as a
  // subscripted `\log` and read back as `Log(x, 2)` and `Log(x)`.
  {
    name: 'Log2',
    kind: 'function',
    serialize: (serializer, expr) =>
      nops(expr) === 1
        ? joinLatex(['\\log_{2}', serializer.wrap(operand(expr, 1))])
        : serializer.serializeFunction(expr),
  },
  {
    name: 'Log10',
    kind: 'function',
    serialize: (serializer, expr) =>
      nops(expr) === 1
        ? joinLatex(['\\log_{10}', serializer.wrap(operand(expr, 1))])
        : serializer.serializeFunction(expr),
  },
  {
    name: 'Ln',
    standaloneSymbol: true,
    latexTrigger: ['\\ln'],
    parse: (parser: Parser, until?: Readonly<Terminator>) =>
      parseLog('Ln', parser, until),
    serialize: (serializer, expr) =>
      symbol(expr) !== null ? '\\ln' : '\\ln' + serializer.wrapArguments(expr),
  },
  // Function-style alias: `\operatorname{ln}(x)`. Reuses the native `\ln`
  // parser (base subscript, `^{-1}` inverse and postfix power all identical).
  {
    kind: 'function',
    symbolTrigger: 'ln',
    parse: (parser: Parser, until?: Readonly<Terminator>) =>
      parseLog('Ln', parser, until),
  },
  {
    name: 'Log',
    standaloneSymbol: true,
    latexTrigger: ['\\log'],
    parse: (parser: Parser, until?: Readonly<Terminator>) =>
      parseLog('Log', parser, until),
    serialize: (serializer, expr) => {
      // With `bareLogBase: 'e'`, a bare `\log` reads as `Ln`: the common
      // logarithm is written with its base, and the function itself by its
      // name (CE-2532).
      const bareIsLn = serializer.options.bareLogBase === 'e';
      if (symbol(expr) !== null)
        return bareIsLn ? '\\operatorname{Log}' : '\\log';
      const [body, base] = operands(expr)!;
      // `undefined` is a one-operand `Log`, which has no base to subscript.
      // The literal `0` is a base like any other as far as notation goes, and
      // a truthiness test here sent `Log(x, 0)` down the argument-list path.
      if (base === undefined) {
        if (bareIsLn)
          return joinLatex(['\\log_{10}', serializer.wrapArguments(expr)]);
        return '\\log' + serializer.wrapArguments(expr);
      }

      return joinLatex([
        '\\log_{',
        serializer.serialize(base),
        '}',
        serializer.wrap(body),
      ]);
    },
  },
  // Function-style alias: `\operatorname{log}(x)`, `\operatorname{log}_b(x)`.
  // Reuses the native `\log` parser so the base subscript, `^{-1}` inverse and
  // call-binding are identical.
  {
    kind: 'function',
    symbolTrigger: 'log',
    parse: (parser: Parser, until?: Readonly<Terminator>) =>
      parseLog('Log', parser, until),
  },

  {
    name: 'LCM',
    kind: 'function',
    // `\lcm` is not a standard LaTeX command (unlike amsmath's `\gcd`): it is
    // still read, but `LCM` is written with `\operatorname`.
    serialize: (serializer, expr) =>
      '\\operatorname{lcm}' + serializer.wrapArguments(expr),
  },
  { latexTrigger: ['\\lcm'], kind: 'function', parse: 'LCM' },
  {
    symbolTrigger: 'lcm',
    kind: 'function',
    parse: 'LCM',
  },
  {
    symbolTrigger: 'LCM',
    kind: 'function',
    parse: 'LCM',
  },
  {
    symbolTrigger: 'max',
    kind: 'function',
    parse: 'Max',
    arguments: 'implicit',
  },
  {
    symbolTrigger: 'min',
    kind: 'function',
    parse: 'Min',
    arguments: 'implicit',
  },
  {
    name: 'Max',
    latexTrigger: '\\max',
    kind: 'function',
    arguments: 'implicit',
    serialize: serializeExtremum('\\max'),
  },
  {
    name: 'Min',
    latexTrigger: '\\min',
    kind: 'function',
    arguments: 'implicit',
    serialize: serializeExtremum('\\min'),
  },
  {
    name: 'Supremum',
    latexTrigger: '\\sup',
    kind: 'function',
    arguments: 'implicit',
    serialize: serializeExtremum('\\sup'),
  },
  {
    name: 'Infimum',
    latexTrigger: '\\inf',
    kind: 'function',
    arguments: 'implicit',
    serialize: serializeExtremum('\\inf'),
  },
  // `\max_{x \in S} f`, the extremum of `f` over the elements of `S`, and
  // the same for `\min`, `\sup` and `\inf`. These entries come after the
  // entries of the names, so the parser tries them first (a later entry of a
  // trigger is tried first, `prependIndexedEntry()`). They decline when there
  // is no subscript, and the plain function reading follows (`\max(a, b)`,
  // `\max\{1, 2\}`).
  {
    latexTrigger: '\\max',
    kind: 'function',
    parse: parseExtremumOverSet('Max'),
  },
  {
    latexTrigger: '\\min',
    kind: 'function',
    parse: parseExtremumOverSet('Min'),
  },
  {
    latexTrigger: '\\sup',
    kind: 'function',
    parse: parseExtremumOverSet('Supremum'),
  },
  {
    latexTrigger: '\\inf',
    kind: 'function',
    parse: parseExtremumOverSet('Infimum'),
  },
  {
    symbolTrigger: 'max',
    kind: 'function',
    parse: parseExtremumOverSet('Max', 'max'),
  },
  {
    symbolTrigger: 'min',
    kind: 'function',
    parse: parseExtremumOverSet('Min', 'min'),
  },

  {
    name: 'Limit',
    latexTrigger: '\\lim',
    kind: 'expression',
    parse: (parser: Parser) => {
      // Diagnostics: checkpoint before `_{x \to 0}` so the limit variable — in
      // the `\to` clause and in the body — is not flagged as undeclared.
      const diagCp = parser._diagnosticsCheckpoint();
      // The command `\lim` is the token before the index
      const operatorStart = parser.index - 1;
      if (!parser.match('_')) return null;
      const declStartToken = parser.index;
      const base = parser.parseGroup();
      const bodyStartToken = parser.index;
      if (operator(base) !== 'To') return null;
      // Use parseExpression instead of parseArguments('implicit') so that
      // postfix operators like ^x are included in the limit body.
      // e.g. \lim_{x\to 0}\left(x\right)^x  →  Limit(x^x) not Limit(x)^x
      // The body stops at the end of a `cases` or matrix cell, and before
      // the differential of an integral, as for a big operator
      // (`endsTabularCell`, `parseBigOperatorBody()`).
      let expr = parseBigOperatorBody(parser, operatorStart, (atDifferential) =>
        parser.parseExpression({
          minPrec: MULTIPLICATION_PRECEDENCE,
          condition: (p) => endsTabularCell(p.peek) || atDifferential(p),
        })
      );
      if (!expr) return null;
      // A variable spelled as a subscript on an indexed collection (`n_{0}`
      // when `n` is a list) is the new name `n_0`, also in the body.
      const limitVar =
        parser.binderSymbol(operand(base, 1)) ?? symbol(operand(base, 1));
      // Prune the limit variable in the `_{x \to …}` clause (its declaration)
      // and the body; a same-named free reference elsewhere would stay flagged.
      if (limitVar)
        parser._pruneUndeclared([limitVar], diagCp, bodyStartToken, [
          [declStartToken, bodyStartToken],
        ]);
      // One-sided limits: a `^+`/`^-` on the limit point (`x \to 0^+`) is
      // grabbed by the generic superscript postfix entries as
      // `PseudoInverse(0)` / `Superminus(0)` before this parser sees it. In
      // the limit-point position those shapes are direction markers, not
      // matrix/sign operations: unwrap them into `Limit`'s direction operand
      // (1 = from above, -1 = from below).
      //
      // The postfix binds tighter than any infix operator, so in
      // `x \to a + 1^+` it applies to the last term only:
      // `Add(a, PseudoInverse(1))`. A one-sided limit point has one direction
      // marker, at its end, and it applies to the whole point:
      // `x \to a + 1^+` is `x \to (a + 1)^+`. `liftDirectionMarker` moves
      // the marker of the last term onto the whole point. Only the limit point
      // is read this way: elsewhere, `1^+` keeps its meaning.
      const [point, direction] = liftDirectionMarker(operand(base, 2));
      if (limitVar !== null && symbol(operand(base, 1)) === null)
        expr = parser.rebindSubscripts(expr, new Set([limitVar])) ?? expr;
      // The notation names the variable, as `Limit(e, x, a)` does. A constant in
      // the second operand of `Limit` is a point.
      const name = symbol(expr);
      // A bare `N` or `D` in a formula is a letter: the value of the function
      // `x => N`.
      const isLetter = name === 'N' || name === 'D';
      if (
        point !== null &&
        limitVar !== null &&
        !['Pi', 'ExponentialE', 'ImaginaryUnit'].includes(limitVar) &&
        operator(expr) !== 'Function' &&
        (!isLetter || name === limitVar)
      )
        return direction === undefined
          ? ['Limit', expr, limitVar, point]
          : ['Limit', expr, limitVar, point, direction];
      const fn: MathJsonExpression = [
        'Function',
        expr,
        limitVar ?? operand(base, 1)!,
      ];
      if (direction === undefined)
        return ['Limit', fn, point] as MathJsonExpression;
      return ['Limit', fn, point, direction] as MathJsonExpression;
    },
    serialize: (serializer, expr) => {
      const fn = operand(expr, 1);
      // Only a `Function` literal has a body and a variable for the
      // `\lim_{x\to a}` notation. Another operand (a symbol, which names a
      // function or holds a formula, `InverseFunction(Sin)`, the body of a
      // `Limit` that is not canonical) is written as a call of `Limit`, which
      // reads back as the same operand: `\mathrm{Limit}(\sin, 0)`.
      const isNamed =
        nops(expr) >= 3 &&
        operator(fn) !== 'Function' &&
        symbol(operand(expr, 2)) !== null &&
        (symbol(fn) === null || symbol(fn) === symbol(operand(expr, 2)));
      if (isNamed)
        return serializeLimit(
          serializer,
          fn,
          operand(expr, 2),
          operand(expr, 3),
          operands(expr)[3] ?? null
        );
      if (operator(fn) !== 'Function')
        return serializer.serializeFunction(expr);
      const fnVar = operand(fn, 2);
      // The parameter of the literal is a variable of its own. The notation names its
      // variable, which is also the `x` of a formula that another name holds.
      if (readsAnotherName(operand(fn, 1), symbol(fnVar)))
        return serializer.serializeFunction(expr);
      return serializeLimit(
        serializer,
        operand(fn, 1),
        fnVar,
        operand(expr, 2),
        operand(expr, 3)
      );
    },
  },

  {
    name: 'MinusPlus',
    latexTrigger: ['\\mp'],
    kind: 'infix',
    associativity: 'any',
    precedence: ARROW_PRECEDENCE,
  },
  // Unicode minus-plus spelling (paste/keyboard input), parsed the same as
  // `\mp`.
  {
    latexTrigger: ['∓'], // ∓ U+2213 MINUS-OR-PLUS SIGN
    kind: 'infix',
    associativity: 'any',
    precedence: ARROW_PRECEDENCE,
    parse: 'MinusPlus',
  },
  // With the parse option `plusMinus: 'branches'`, `a \mp b` is
  // `-PlusMinus(-a, b)`, the two values of `a \pm b` in the other order
  // (`branchesOf()`). Otherwise these entries decline and the two entries
  // above read `MinusPlus`.
  {
    latexTrigger: ['\\mp'],
    kind: 'infix',
    associativity: 'none',
    precedence: ARROW_PRECEDENCE,
    parse: (parser, lhs, terminator) =>
      parseInfixBranches(parser, lhs, terminator, '∓'),
  },
  {
    latexTrigger: ['∓'],
    kind: 'infix',
    associativity: 'none',
    precedence: ARROW_PRECEDENCE,
    parse: (parser, lhs, terminator) =>
      parseInfixBranches(parser, lhs, terminator, '∓'),
  },
  // A prefix `∓` has no left operand: `∓1` is `MinusPlus(0, 1)`, as a prefix
  // `±` is `Measurement(0, 1)`. In the lenient grammar it is reported as
  // `ambiguous-sign`: a person often means the two values `-1` and `1`.
  {
    latexTrigger: ['\\mp'],
    kind: 'prefix',
    precedence: ARROW_PRECEDENCE,
    parse: (parser, terminator) => parsePrefixMinusPlus(parser, terminator),
  },
  {
    latexTrigger: ['∓'],
    kind: 'prefix',
    precedence: ARROW_PRECEDENCE,
    parse: (parser, terminator) => parsePrefixMinusPlus(parser, terminator),
  },
  {
    name: 'Multiply',
    latexTrigger: ['\\times'],
    kind: 'infix',
    associativity: 'any',
    precedence: MULTIPLICATION_PRECEDENCE,
    serialize: serializeMultiply,
  },
  {
    latexTrigger: ['\\cdot'],
    kind: 'infix',
    associativity: 'any',
    precedence: MULTIPLICATION_PRECEDENCE,
    parse: (parser, lhs, terminator) => {
      const rhs = parser.parseExpression({
        ...terminator,
        minPrec: MULTIPLICATION_PRECEDENCE + 2,
      });
      // Because \cdot can be used in other contexts, we do a soft failure
      // (for example, it's used as a separator in \int)
      if (rhs === null) return null;

      // The product of two bold symbols declared as vectors is their inner
      // product: `\mathbf{u}\cdot\mathbf{v}` is `Dot(u_bold, v_bold)` after
      // `ce.declare('u_bold', 'vector')` and the same for `v_bold`. Otherwise
      // `\cdot` is a product, which maps over the elements of two lists
      // (`V\cdot W` for two declared lists `V` and `W`).
      if (isBoldVector(parser, lhs) && isBoldVector(parser, rhs))
        return ['Dot', lhs, rhs] as MathJsonExpression;

      return foldMultiplyChain(parser, lhs, rhs);
    },
  },
  // Unicode multiplication-sign spellings (paste/keyboard input), parsed the
  // same as `\times`/`\cdot`.
  {
    latexTrigger: ['×'], // × U+00D7 MULTIPLICATION SIGN
    kind: 'infix',
    associativity: 'any',
    precedence: MULTIPLICATION_PRECEDENCE,
    parse: 'Multiply',
  },
  {
    latexTrigger: ['·'], // · U+00B7 MIDDLE DOT
    kind: 'infix',
    associativity: 'any',
    precedence: MULTIPLICATION_PRECEDENCE,
    parse: 'Multiply',
  },
  // --- Decorated binary operators (inert heads) ---
  // `\oplus`, `\otimes`, `\star`, `\circledast`, ... conventionally denote a
  // *custom* binary operation (group/ring constructions, convolutions,
  // competition-defined operators). They parse to inert structural heads
  // (CirclePlus, CircleTimes, Star, ... — MathML/Mathematica naming) that are
  // not evaluated; consumers or `ce.assign` give them meaning.
  {
    name: 'CirclePlus',
    latexTrigger: ['\\oplus'],
    kind: 'infix',
    associativity: 'any',
    precedence: ADDITION_PRECEDENCE,
  },
  {
    latexTrigger: ['⊕'], // U+2295 CIRCLED PLUS
    kind: 'infix',
    associativity: 'any',
    precedence: ADDITION_PRECEDENCE,
    parse: 'CirclePlus',
  },
  {
    name: 'CircleMinus',
    latexTrigger: ['\\ominus'],
    kind: 'infix',
    precedence: ADDITION_PRECEDENCE,
  },
  {
    latexTrigger: ['⊖'], // U+2296 CIRCLED MINUS
    kind: 'infix',
    precedence: ADDITION_PRECEDENCE,
    parse: 'CircleMinus',
  },
  {
    name: 'CircleTimes',
    latexTrigger: ['\\otimes'],
    kind: 'infix',
    associativity: 'any',
    precedence: MULTIPLICATION_PRECEDENCE,
  },
  {
    latexTrigger: ['⊗'], // U+2297 CIRCLED TIMES
    kind: 'infix',
    associativity: 'any',
    precedence: MULTIPLICATION_PRECEDENCE,
    parse: 'CircleTimes',
  },
  {
    name: 'CircleDot',
    latexTrigger: ['\\odot'],
    kind: 'infix',
    associativity: 'any',
    precedence: MULTIPLICATION_PRECEDENCE,
  },
  {
    latexTrigger: ['⊙'], // U+2299 CIRCLED DOT OPERATOR
    kind: 'infix',
    associativity: 'any',
    precedence: MULTIPLICATION_PRECEDENCE,
    parse: 'CircleDot',
  },
  {
    name: 'CircledAst',
    latexTrigger: ['\\circledast'],
    kind: 'infix',
    associativity: 'any',
    precedence: MULTIPLICATION_PRECEDENCE,
  },
  {
    latexTrigger: ['⊛'], // U+229B CIRCLED ASTERISK OPERATOR
    kind: 'infix',
    associativity: 'any',
    precedence: MULTIPLICATION_PRECEDENCE,
    parse: 'CircledAst',
  },
  {
    name: 'Star',
    latexTrigger: ['\\star'],
    kind: 'infix',
    associativity: 'any',
    precedence: MULTIPLICATION_PRECEDENCE,
  },
  {
    latexTrigger: ['⋆'], // U+22C6 STAR OPERATOR
    kind: 'infix',
    associativity: 'any',
    precedence: MULTIPLICATION_PRECEDENCE,
    parse: 'Star',
  },

  {
    latexTrigger: ['⋅'], // ⋅ U+22C5 DOT OPERATOR
    kind: 'infix',
    associativity: 'any',
    precedence: MULTIPLICATION_PRECEDENCE,
    parse: 'Multiply',
  },
  {
    latexTrigger: ['*'],
    kind: 'infix',
    associativity: 'any',
    precedence: MULTIPLICATION_PRECEDENCE,
    parse: (parser, lhs, terminator) => {
      const rhs = parser.parseExpression({
        ...terminator,
        minPrec: MULTIPLICATION_PRECEDENCE + 2,
      });
      if (rhs === null) return ['Multiply', lhs, MISSING];

      return foldMultiplyChain(parser, lhs, rhs);
    },
  },
  // Infix modulo, as in `26 \bmod 5`
  {
    name: 'Mod',
    latexTrigger: '\\bmod',
    kind: 'infix',
    precedence: DIVISION_PRECEDENCE,
    serialize: (serializer, expr) => {
      if (nops(expr) !== 2) return serializer.serializeFunction(expr);
      // Infix `\bmod` binds tighter than `+`/`-` on re-parse, so a compound
      // operand at addition precedence (e.g. `x+5`) must be parenthesized or
      // the round trip changes the expression (`(x+5)\bmod2` would otherwise
      // serialize to `x+5\bmod2` = `x+(5\bmod2)`). Wrapping at
      // MULTIPLICATION_PRECEDENCE parenthesizes Add/Subtract operands while
      // leaving juxtaposition products (`3k`, `2\pi`), fractions, and powers —
      // which already re-parse as tight units — unwrapped. This mirrors the
      // `Multiply` serializer's own operand wrapping just above.
      // ...unless `invisibleMultiply` is set to an explicit token (`\cdot`,
      // `\times`): a product then serializes with that infix operator, which
      // re-parses at MULTIPLICATION_PRECEDENCE — *looser* than `\bmod` — so a
      // `Multiply` operand must be parenthesized too.
      // The same holds when the product itself is written with an explicit
      // `\times` or `\cdot` between two factors: a structural product with
      // a number after its first factor is written `a\times2`, and
      // `a\times2\bmod1` parses as `a·(2 mod 1)`.
      const explicitMultiply = !!serializer.options.invisibleMultiply;
      const wrapOperand = (op: MathJsonExpression | null) => {
        if (operator(op) !== 'Multiply')
          return serializer.wrap(op, MULTIPLICATION_PRECEDENCE);
        // A product is serialized once: a nested `Mod` in it would otherwise
        // be serialized again at each level.
        const latex = serializer.serialize(op);
        const fenced = () =>
          serializer.wrapString(
            latex,
            serializer.options.applyFunctionStyle(op!, serializer.level)
          );
        if (hasTopLevelExplicitProduct(latex)) return fenced();
        if (explicitMultiply) {
          // ...but a product with a denominator serializes as a `\frac`,
          // which is a tight unit either way.
          const [, denom] = numeratorDenominator(op!, serializer);
          const isFraction =
            serializer.options.prettify === true &&
            denom.length > 0 &&
            !(denom.length === 1 && denom[0] === 1);
          if (!isFraction) return fenced();
        }
        // A juxtaposed product binds more tightly than `\bmod`.
        return latex;
      };

      const op1 = operand(expr, 1);
      // `\bmod` re-parses right-associatively (`a\bmod b\bmod c` →
      // `Mod(a, Mod(b, c))`), so a *left*-nested `Mod` must be parenthesized to
      // preserve `Mod(Mod(a, b), c)`. Its DIVISION_PRECEDENCE is above the
      // multiplication threshold, so wrap it explicitly. (A right-nested `Mod`
      // needs no parens — right associativity already recovers it.)
      const lhs =
        operator(op1) === 'Mod'
          ? serializer.wrap(op1, DIVISION_PRECEDENCE + 1)
          : wrapOperand(op1);
      const rhs = wrapOperand(operand(expr, 2));
      return joinLatex([lhs, '\\bmod', rhs]);
    },
  },
  // Synonym to \\bmod
  {
    latexTrigger: '\\mod',
    kind: 'infix',
    precedence: DIVISION_PRECEDENCE,
    parse: 'Mod',
  },
  // Function-style alias: `\operatorname{mod}(a, b)`
  { latexTrigger: '\\operatorname{mod}', kind: 'function', parse: 'Mod' },
  // Bare-command function call `\mod(a, b)` (Desmos shorthand). The infix
  // form `a \mod b` above still applies in operator position.
  {
    latexTrigger: ['\\mod'],
    kind: 'function',
    parse: 'Mod',
  },
  {
    latexTrigger: '\\pmod',
    kind: 'prefix',
    precedence: COMPARISON_PRECEDENCE,
    parse: (parser) => {
      const rhs = parser.parseGroup() ?? parser.parseToken();
      return [
        'Mod',
        parser.error('missing', parser.index),
        missingIfEmpty(rhs),
      ];
    },
  },
  {
    name: 'Congruent',
    serialize: (serializer, expr) => {
      const lhs = serializer.serialize(operand(expr, 1));
      const rhs = serializer.serialize(operand(expr, 2));
      if (operand(expr, 3) === null) return joinLatex([lhs, '\\equiv', rhs]);
      const modulus = serializer.serialize(operand(expr, 3));
      return joinLatex([lhs, '\\equiv', rhs, '\\pmod{', modulus, '}']);
    },
  },

  {
    name: 'Negate',
    latexTrigger: ['-'],
    kind: 'prefix',
    precedence: EXPONENTIATION_PRECEDENCE + 1,
    parse: parseNegate,
    // The default prefix serializer parenthesizes any operand whose
    // dictionary precedence is looser than `-`'s, which includes
    // `Divide`/`Rational` (fraction precedence): `-(\frac{3}{4})`. A
    // `\frac{}{}` (or `Rational`'s own fraction rendering) is already
    // self-delimiting, so the parentheses are redundant; write the sign
    // directly in front instead: `-\frac{3}{4}`.
    serialize: (serializer, expr) => {
      const rhs = operand(expr, 1);
      if (rhs === null) return '';
      if (operator(rhs) === 'Divide' || operator(rhs) === 'Rational') {
        // A fraction that already writes its own sign keeps the
        // parentheses: `-(-\frac{3}{4})`, not `--\frac{3}{4}`.
        const fraction = serializer.serialize(rhs);
        return fraction.startsWith('-')
          ? '-' + serializer.wrapString(fraction, 'normal')
          : '-' + fraction;
      }
      // The negation of a temperature reading on a scale with an offset is
      // not the reading below zero: `-5\,\mathrm{degC}` parses as the
      // reading, so the negation keeps its parentheses.
      if (isOffsetReadingJson(rhs))
        return '-' + serializer.wrapString(serializer.serialize(rhs), 'normal');
      return '-' + serializer.wrap(rhs, EXPONENTIATION_PRECEDENCE + 1);
    },
  },

  // {
  //   /** If the argument is a vector */
  //   /** @todo: domain check */
  //   name: 'Norm',
  //   kind: 'matchfix',
  //   openDelimiter: '|',
  //   closeDelimiter: '|',
  // },
  // {
  //   /** If the argument is a set */
  //   /** @todo: domain check */
  //   name: 'Cardinality',
  //   kind: 'matchfix',
  //   openDelimiter: '|',
  //   closeDelimiter: '|',
  // },
  {
    //   /** If the argument is a vector */
    /** @todo: domain check */
    kind: 'matchfix',
    openTrigger: '||',
    closeTrigger: '||',
    parse: (parser: Parser, expr: MathJsonExpression) =>
      parser._isEmptyMatchfixBody(expr)
        ? null
        : (['Norm', expr] as MathJsonExpression),
  },
  {
    //   /** If the argument is a vector */
    /** @todo: domain check */
    name: 'Norm',
    kind: 'matchfix',
    openTrigger: ['\\left', '\\Vert'],
    closeTrigger: ['\\right', '\\Vert'],
    parse: (parser: Parser, expr: MathJsonExpression) =>
      parser._isEmptyMatchfixBody(expr)
        ? null
        : (['Norm', expr] as MathJsonExpression),
    serialize: (serializer, expr) => {
      const arg = operand(expr, 1);
      const order = serializeNormOrder(serializer, operand(expr, 2));
      if (operator(arg) === 'Matrix') {
        // Re-inject ‖‖ delimiters so the Matrix serializer outputs Vmatrix
        const data = operand(arg, 1);
        const colSpec = operand(arg, 2);
        const matrixWithDelims: MathJsonExpression = colSpec
          ? (['Matrix', data, { str: '‖‖' }, colSpec] as MathJsonExpression)
          : (['Matrix', data, { str: '‖‖' }] as MathJsonExpression);
        return serializer.serialize(matrixWithDelims) + order;
      }
      return `\\left\\Vert ${serializer.serialize(arg)}\\right\\Vert${order}`;
    },
  },
  {
    // `a \pm b` is a measurement: a nominal value carrying a 1σ absolute error.
    // (The former branch-tuple `PlusMinus` role migrated to an explicit `List`
    // of the two branch values on the engine-output side.) With the parse
    // option `plusMinus: 'branches'`, the `PlusMinus` entry below reads it.
    name: 'Measurement',
    latexTrigger: ['\\pm'],
    kind: 'infix',
    associativity: 'any',
    precedence: ARROW_PRECEDENCE,
    serialize: serializeMeasurement,
  },
  {
    // `a \pm b` is the two values `a - b` and `a + b` with the parse option
    // `plusMinus: 'branches'`. Otherwise this entry declines and the
    // `Measurement` entry reads the sign: a later entry is tried first.
    name: 'PlusMinus',
    latexTrigger: ['\\pm'],
    kind: 'infix',
    associativity: 'none',
    precedence: ARROW_PRECEDENCE,
    parse: parseInfixBranches,
    serialize: serializePlusMinus,
  },
  {
    latexTrigger: ['\\pm'],
    kind: 'prefix',
    precedence: ARROW_PRECEDENCE,
    parse: (parser, terminator) =>
      parsePrefixSign(parser, terminator, 'Measurement'),
  },
  {
    latexTrigger: ['\\plusmn'],
    kind: 'infix',
    associativity: 'any',
    precedence: ARROW_PRECEDENCE,
    parse: (parser, lhs, terminator) => {
      const branches = parseInfixBranches(parser, lhs, terminator);
      if (branches !== null) return branches;
      const rhs = parser.parseExpression({ ...terminator, minPrec: 400 });
      return ['Measurement', lhs, missingIfEmpty(rhs)] as MathJsonExpression;
    },
  },
  {
    latexTrigger: ['\\plusmn'],
    kind: 'prefix',
    precedence: ARROW_PRECEDENCE,
    parse: (parser, terminator) =>
      parsePrefixSign(parser, terminator, 'Measurement'),
  },
  // Unicode plus-minus spelling (paste/keyboard input), parsed the same as
  // `\pm`/`\plusmn`.
  {
    latexTrigger: ['±'], // ± U+00B1 PLUS-MINUS SIGN
    kind: 'infix',
    associativity: 'any',
    precedence: ARROW_PRECEDENCE,
    parse: (parser, lhs, terminator) => {
      const branches = parseInfixBranches(parser, lhs, terminator);
      if (branches !== null) return branches;
      const rhs = parser.parseExpression({ ...terminator, minPrec: 400 });
      return ['Measurement', lhs, missingIfEmpty(rhs)] as MathJsonExpression;
    },
  },
  {
    latexTrigger: ['±'],
    kind: 'prefix',
    precedence: ARROW_PRECEDENCE,
    parse: (parser, terminator) =>
      parsePrefixSign(parser, terminator, 'Measurement'),
  },
  {
    name: 'Power',
    latexTrigger: ['^'],
    kind: 'infix',
    serialize: serializePower,
    // Parsing is done as a special case in `parseSupsub`
  },
  {
    latexTrigger: '\\prod',
    precedence: MULTIPLICATION_PRECEDENCE,
    name: 'Product',
    parse: parseBigOp('Product', MULTIPLICATION_PRECEDENCE),
    serialize: serializeBigOp('\\prod'),
  },

  {
    // Non-strict mode: ** for exponentiation (Python-style)
    latexTrigger: ['*', '*'],
    kind: 'infix',
    associativity: 'right',
    precedence: EXPONENTIATION_PRECEDENCE,
    parse: (parser, lhs, terminator) => {
      if (parser.options.strict !== false) return null;
      const rhs = parser.parseExpression({
        ...terminator,
        minPrec: EXPONENTIATION_PRECEDENCE,
      });
      if (rhs === null) return null;
      return ['Power', lhs, rhs];
    },
  },
  {
    name: 'Rational',
    precedence: DIVISION_PRECEDENCE,
    serialize: (
      serializer: Serializer,
      expr: MathJsonExpression | null
    ): string => {
      if (expr && nops(expr) === 1)
        return '\\operatorname{Rational}' + serializer.wrapArguments(expr);
      return serializeFraction(serializer, expr);
    },
  },
  {
    name: 'Reduce',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const collection = operand(expr, 1);
      if (!collection) return '';

      const f = operand(expr, 2);
      const seed = operand(expr, 3);
      // The `\sum` and `\prod` shorthands have no place for a seed, so they
      // apply only to a reduction without one.
      if (seed === null && symbol(f) === 'Add') {
        // This is a reduce over a collection -> \sum
        return `\\sum ${serializer.serialize(collection)}`;
      } else if (seed === null && symbol(f) === 'Multiply') {
        // This is a reduce over a collection -> \prod
        return `\\prod ${serializer.serialize(collection)}`;
      }

      // This is a reduce over a collection -> \operatorname{Reduce}
      return `\\operatorname{Reduce}\\left(${serializer.serialize(
        collection
      )}, ${serializer.serialize(operand(expr, 2))}${
        seed !== null ? ', ' + serializer.serialize(seed) : ''
      }\\right)`;
    },
  },
  {
    name: 'Root',
    serialize: serializePower,
  },
  {
    name: 'Round',
    symbolTrigger: 'round',
    kind: 'function',
  },
  {
    name: 'Square',
    precedence: 720,
    serialize: (serializer, expr) => {
      const wrapped = serializePowerBase(serializer, operand(expr, 1));
      // A base that ends with a superscript (`A^T`, `z^\star`) is braced:
      // `A^T^2` is a double-superscript error in TeX.
      if (endsWithSuperscript(wrapped)) return `{${wrapped}}^2`;
      return wrapped + '^2';
    },
  },
  {
    latexTrigger: ['\\sum'],
    precedence: ADDITION_PRECEDENCE,
    name: 'Sum',
    parse: parseBigOp('Sum', MULTIPLICATION_PRECEDENCE),
    serialize: serializeBigOp('\\sum'),
  },
  {
    name: 'Heaviside',
    symbolTrigger: 'Heaviside',
    kind: 'function',
  },
  {
    name: 'Sign',
    // As per ISO 80000-2, "signum" is 'sgn'
    symbolTrigger: 'sgn',
    kind: 'function',
  },
  // `\operatorname{sign}(x)`: common alias for `sgn` (without it, `sign`
  // parses as a free symbol silently multiplied by the argument)
  {
    symbolTrigger: 'sign',
    kind: 'function',
    parse: 'Sign',
  },
  // Bare-command spelling `\sign(x)` (Desmos and informal math shorthand)
  {
    latexTrigger: ['\\sign'],
    kind: 'function',
    parse: 'Sign',
  },
  {
    name: 'Sqrt',
    latexTrigger: ['\\sqrt'],
    parse: parseRoot,
    serialize: serializePower,
  },
  {
    latexTrigger: ['√'], // √ U+221A SQUARE ROOT (`√4`, `√{x+1}`)
    parse: parseRootGlyph,
  },
  {
    latexTrigger: ['½'], // ½ U+00BD VULGAR FRACTION ONE HALF
    parse: (): MathJsonExpression => ['Rational', 1, 2],
  },
  {
    latexTrigger: ['⅓'], // ⅓ U+2153 VULGAR FRACTION ONE THIRD
    parse: (): MathJsonExpression => ['Rational', 1, 3],
  },
  {
    latexTrigger: ['¼'], // ¼ U+00BC VULGAR FRACTION ONE QUARTER
    parse: (): MathJsonExpression => ['Rational', 1, 4],
  },
  {
    latexTrigger: ['¾'], // ¾ U+00BE VULGAR FRACTION THREE QUARTERS
    parse: (): MathJsonExpression => ['Rational', 3, 4],
  },
  {
    latexTrigger: ['⅔'], // ⅔ U+2154 VULGAR FRACTION TWO THIRDS
    parse: (): MathJsonExpression => ['Rational', 2, 3],
  },
  {
    name: 'Subtract',
    latexTrigger: ['-'],
    kind: 'infix',
    associativity: 'left',
    precedence: ADDITION_PRECEDENCE + 2,
    parse: (parser, lhs, terminator) => {
      // In the lenient grammar, `-+` with no white space between the two
      // signs is the minus-plus sign: `a -+ b` is `MinusPlus(a, b)`, as
      // `a \mp b` is. It binds as `\mp` does (`ARROW_PRECEDENCE`). It is
      // also reported as `ambiguous-sign`: the two signs are often a typing
      // error.
      if (parser.options.strict === false && parser.peek === '+') {
        if (terminator.minPrec > ARROW_PRECEDENCE) return null;
        const signStart = parser.index - 1;
        parser.nextToken();
        parser._emitAmbiguity?.('ambiguous-sign', signStart, parser.index, {
          signs: '-+',
        });
        const branches = readsPlusMinusAsBranches(parser);
        const rhs = parser.parseExpression({
          ...terminator,
          minPrec: branches ? ADDITION_PRECEDENCE + 3 : ARROW_PRECEDENCE + 1,
        });
        if (rhs === null) return null;
        if (!branches) return ['MinusPlus', lhs, rhs] as MathJsonExpression;
        return branchesOf('∓', lhs, rhs);
      }
      reportSignAfterSign(parser, parser.index - 1);
      const rhs = parser.parseExpression({
        ...terminator,
        minPrec: ADDITION_PRECEDENCE + 3,
      });
      if (rhs === null) return null;
      return ['Subtract', lhs, rhs] as MathJsonExpression;
    },
    serialize: (serializer, expr) => {
      // A negative number at the start of a difference needs no
      // parentheses: `-1-x`, not `(-1)-x`. A parent that writes the
      // difference after other material puts the whole difference in
      // parentheses (a product `2(-1-x)`, a power base `(-1-x)^2`, a term
      // after a minus sign `y-(-1-x)`). A sum adds it after a plus sign
      // without them, `y-1-x`, which has the same value.
      const first = operand(expr, 1)!;
      const firstValue = machineValue(first);
      const lhs =
        isNumberExpression(first) && firstValue !== null && firstValue < 0
          ? serializer.serialize(first)
          : wrapAddTerm(serializer, first, ADDITION_PRECEDENCE + 2);
      let rhs = wrapAddTerm(
        serializer,
        operand(expr, 2)!,
        ADDITION_PRECEDENCE + 3
      );
      // If the right operand serializes with a leading `-` (a `Negate` or a
      // negative literal), wrap it in parentheses so we emit `x-(-y)` rather
      // than `x--y`, which would otherwise re-parse as double negation of a
      // different structure (and reads as a C-style decrement to a human).
      if (rhs.startsWith('-')) rhs = serializer.wrapString(rhs, 'normal');
      return joinLatex([lhs, '-', rhs]);
    },
  },
  // Euclidean distance between two points (tuples of numbers).
  {
    name: 'Distance',
    latexTrigger: ['\\operatorname{distance}'],
    kind: 'function',
    serialize: (serializer, expr) =>
      '\\operatorname{Distance}' + serializer.wrapArguments(expr),
  },
];

/**
 * Expect an expression of the form ['Equal', index, lower] or
 * ['Equal', index, ['Range', lower, upper]]
 *
 * The result has an `upper` only when the subscript item itself gives one
 * (`i=1..10`, `1\le i\le 10`, `i\le 10`). `getIndexes()` gives an upper bound
 * from the superscript to a range that has none.
 *
 * `binderName` gives the name of the index from the expression read in the
 * index position (see `Parser.binderSymbol()`).
 */
function getIndexAssignment(
  expr: MathJsonExpression | null,
  binderName: (expr: MathJsonExpression | null | undefined) => string | null
):
  | {
      index: string;
      lower?: MathJsonExpression;
      upper?: MathJsonExpression;
      element?: MathJsonExpression;
    }
  | undefined {
  if (expr === null) return undefined;
  // A name in parentheses, `(a)`, is a lower bound with no index
  const bound = parenthesizedBoundName(expr, binderName);
  if (bound !== null) return { index: 'Nothing', lower: bound };

  // We only have a symbol, e.g. `i`
  if (binderName(expr)) return { index: binderName(expr) ?? 'Nothing' };

  // We have `i>=1` in the subscript
  if (operator(expr) === 'GreaterEqual') {
    const index = binderName(operand(expr, 1)) ?? 'Nothing';
    const lower = operand(expr, 2) ?? 1;
    return { index, lower };
  }

  // We have a `\le` range in the subscript. The chained form
  // `lower \le i \le upper` parses to a three-operand `LessEqual`; the
  // one-sided forms `lower \le i` and `i \le upper` to a two-operand one.
  // (Strict `<` chains and `Greater`/`Less` are intentionally not treated as
  // index sets — mirroring the existing non-strict-only `GreaterEqual` case;
  // their inclusive/exclusive bounds are a separate notation decision.)
  if (operator(expr) === 'LessEqual') {
    const ops = operands(expr) ?? [];
    if (ops.length === 3) {
      // lower \le index \le upper
      const index = binderName(ops[1]) ?? 'Nothing';
      return { index, lower: ops[0], upper: ops[2] };
    }
    if (ops.length === 2) {
      // `index \le upper` (symbol on the left) or `lower \le index`
      // `i \le upper` implies a lower bound of 1.
      if (binderName(ops[0]))
        return { index: binderName(ops[0])!, lower: 1, upper: ops[1] };
      if (binderName(ops[1]))
        return { index: binderName(ops[1])!, lower: ops[0] };
    }
  }

  // We have `i=1` or `i=1..10` in the subscript
  if (operator(expr) === 'Equal') {
    const index = binderName(operand(expr, 1)) ?? 'Nothing';
    // We have i=1..10
    const rhs = operand(expr, 2);
    if (operator(rhs) === 'Range') {
      const lower = operand(rhs, 1) ?? 1;
      const upper = operand(rhs, 2) ?? undefined;
      // Note: Element form (i \in S) is handled below. Step-range form
      // (i=1..3..10) intentionally deferred — uncommon LaTeX notation.
      return { index, lower, upper };
    }
    // We have i=1
    const lower = rhs ?? 1;
    return { index, lower };
  }

  // Handle Element expressions: ["Element", "n", "N"]
  // e.g., `n \in N` in the subscript
  if (operator(expr) === 'Element') {
    const index = binderName(operand(expr, 1)) ?? 'Nothing';
    return { index, element: expr };
  }

  // A number (`\sum_1^9`) or an arithmetic expression (`\sum_{a+1}^5`) is a
  // lower bound with no index: `Limits(Nothing, a+1, 5)`. It is kept, not
  // dropped with its superscript.
  if (isIndexlessLowerBound(expr)) return { index: 'Nothing', lower: expr };

  return undefined;
}

/**
 * The name in the subscript item `(a)`, or `null` when `expr` is not a name
 * in plain parentheses. A name alone in the subscript, `\sum_{a}`, reads as
 * the index `a`, so the serializer writes a lower bound with no index that
 * is a name in parentheses: `Limits(Nothing, a, 5)` is `\sum_{(a)}^{5}`.
 */
function parenthesizedBoundName(
  expr: MathJsonExpression | null,
  binderName: (expr: MathJsonExpression | null | undefined) => string | null
): MathJsonExpression | null {
  // A `Delimiter` with a second operand has other fences than `()`
  if (operator(expr) !== 'Delimiter' || nops(expr) !== 1) return null;
  const inner = operand(expr, 1);
  return binderName(inner) !== null ? inner : null;
}

/**
 * Whether the lower bound `expr` of a clause with no index is written in
 * parentheses (`parenthesizedBoundName()`): a symbol, or a `Subscript` of a
 * symbol by a symbol or a number, such as `a_k`, which the parser reads as
 * the name `a_k`. Any other `Subscript`, such as `a_{k+1}`, does not read
 * back as a name.
 */
function isBoundName(expr: MathJsonExpression): boolean {
  if (symbol(expr) !== null) return true;
  if (operator(expr) !== 'Subscript' || nops(expr) !== 2) return false;
  const sub = operand(expr, 2);
  return (
    symbol(operand(expr, 1)) !== null &&
    sub !== null &&
    (symbol(sub) !== null || isNumberExpression(sub))
  );
}

/**
 * Whether `expr` is a number, or the negation of a number: the parser reads
 * `-1` in a subscript as `Negate(1)`, and its canonical form is the number
 * `-1`.
 */
function isSignedNumber(expr: MathJsonExpression): boolean {
  if (isNumberExpression(expr)) return true;
  const arg = operand(expr, 1);
  return operator(expr) === 'Negate' && arg !== null && isNumberExpression(arg);
}

const ARITHMETIC_BOUND_OPERATORS = new Set([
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
  'Exp',
  'Delimiter',
]);

/**
 * Whether the subscript item `expr`, which names no index, reads as a lower
 * bound with no index: a number, or an arithmetic expression of numbers and
 * symbols that holds at least one number, such as `a+1` or `2a`.
 *
 * Any other item is not a bound: a relation or a predicate such as `d\mid n`
 * or `i\notin S` is a condition, the text of `p\text{ prime}` is a
 * description, and a product of names such as `ij` in `\sum_{ij} a_{ij}`
 * names two indexes. `getIndexes()` drops such an item.
 *
 * The serializer tests the lower bound of a clause with this function too,
 * so it also accepts the forms that the serializer writes for a power
 * (`Square`, `Sqrt`, `Exp`).
 */
function isIndexlessLowerBound(expr: MathJsonExpression): boolean {
  let hasNumber = false;
  const isArithmetic = (x: MathJsonExpression): boolean => {
    if (isNumberExpression(x)) {
      hasNumber = true;
      return true;
    }
    if (symbol(x) !== null) return true;
    const op = operator(x);
    if (!ARITHMETIC_BOUND_OPERATORS.has(op)) return false;
    // `Square(a)` is written `a^2`, which holds the number `2`; `Sqrt(a)`
    // is the form of `a^{1/2}`, which holds numbers.
    if (op === 'Square' || op === 'Sqrt') hasNumber = true;
    return operands(x).every(isArithmetic);
  };
  if (symbol(expr) !== null) return false;
  return isArithmetic(expr) && hasNumber;
}

/**
 * Check if an expression is likely a condition (predicate) rather than
 * an indexing set assignment or Element expression.
 * Conditions are typically relational expressions like `n > 0`, `x < 10`, etc.
 */
function isConditionExpression(expr: MathJsonExpression): boolean {
  const op = operator(expr);
  if (!op) return false;
  // Common relational operators that indicate conditions
  const conditionOperators = new Set([
    'Less',
    'LessEqual',
    'Greater',
    'GreaterEqual',
    'NotEqual',
    'ApproxEqual',
    'NotApproxEqual',
    'And',
    'Or',
    'Not',
    // Also allow function applications as conditions (e.g., IsPrime(n))
  ]);
  return conditionOperators.has(op);
}

/**
 * Whether the subscript item `expr` that follows the clause `index \in S` is
 * the condition of that clause, as in `\sum_{k\in S, k>1}`, rather than a
 * new indexing set, as in `\sum_{k\in S, j\in T}`.
 *
 * It is a condition when it is a relation or a logical operation
 * (`isConditionExpression()`), or when it is not a new indexing set:
 * - an item that `getIndexAssignment()` does not read as an indexing set,
 *   for example a predicate `\mathrm{IsPrime}(k)`;
 * - an item that names no index and is not a number, for example
 *   `k\bmod 2=0`, which reads as an assignment to the expression `k\bmod 2`;
 * - an item that binds `index` again, for example `k=3`, `k\le 3` or
 *   `k\in T`: the clause already binds `index`, so the item restricts it.
 *
 * The serializer of `Sum` and `Product` (`serializeIndexingSet()`) writes the
 * condition of an `Element` clause in this position, so this test decides
 * whether that LaTeX parsed again gives the same sum.
 */
function isElementCondition(
  expr: MathJsonExpression,
  index: string,
  binderName: (expr: MathJsonExpression | null | undefined) => string | null
): boolean {
  if (isConditionExpression(expr)) return true;
  // A bare number is a bound with no index (`\sum_{k\in S, 1}^{n}` keeps
  // `Limits(Nothing, 1, n)`), not a condition.
  if (isSignedNumber(expr)) return false;
  const assignment = getIndexAssignment(expr, binderName);
  return (
    assignment === undefined ||
    assignment.index === 'Nothing' ||
    assignment.index === index
  );
}

/**
 * Whether the condition `condition` of the clause `index \in S` can be
 * written without parentheses after the clause, because `getIndexes()`
 * surely reads it back as the condition of that clause.
 *
 * The serializer tests the condition with `isElementCondition()` and the
 * plain symbol name of each binder position. The parser uses
 * `Parser.binderSymbol()`, which also reads a subscript form such as `a_k`
 * (an `At`) as an index name. So a condition with an `At` or a `Subscript`
 * at the top or as an operand is not written bare: `a_k=1` could read back
 * as a new index `a_k`.
 */
function isBareElementCondition(
  condition: MathJsonExpression,
  index: string
): boolean {
  if (isConditionExpression(condition)) return true;
  const subscripted = (x: MathJsonExpression | null) =>
    operator(x) === 'At' || operator(x) === 'Subscript';
  if (subscripted(condition) || operands(condition).some(subscripted))
    return false;
  return isElementCondition(condition, index, symbol);
}

/**
 * Extract operands from a sequence-like expression.
 * Handles Sequence, Tuple, and single expressions.
 */
function getSequenceOrTuple(
  expr: MathJsonExpression | null
): MathJsonExpression[] {
  if (expr === null) return [];

  // First try getSequence (handles Sequence and Delimiter)
  const seq = getSequence(expr);
  if (seq) return [...seq];

  // Also handle Tuple (which is what commas in subscripts often parse to)
  if (operator(expr) === 'Tuple') {
    const ops = operands(expr);
    return ops ? [...ops] : [expr];
  }

  // Single expression
  return [expr];
}

function getIndexes(
  sub: MathJsonExpression | null,
  sup: MathJsonExpression | null,
  binderName: (
    expr: MathJsonExpression | null | undefined
  ) => string | null = symbol
): {
  index: string;
  lower?: MathJsonExpression;
  upper?: MathJsonExpression;
  element?: MathJsonExpression;
}[] {
  if (isEmptySequence(sub)) sub = null;
  if (isEmptySequence(sup)) sup = null;

  // `getSequenceOrTuple()` removes the parentheses of `\sum_{(a)}`, which
  // are the spelling of a lower bound with no index
  const subs =
    parenthesizedBoundName(sub, binderName) !== null
      ? [sub!]
      : getSequenceOrTuple(sub);
  const sups = getSequenceOrTuple(sup);

  // If we have a superscript, we expect to have a subscript of the form
  // `i=1, j=1` with a superscript of the form `10, 20`
  // If we don't have a superscript, we may have a subscript of the form
  // `i=1..10, j=1..20`... or just `i=1, j=1` with an implied
  // infinite upper bound

  // The superscript items are the upper bounds, in order, of the ranges
  // whose subscript item gives no upper bound. A superscript item is not
  // paired with the subscript item at the same position, because some
  // subscript items take no upper bound: a clause `k\in S`, each condition
  // of that clause, and a range that gives its own upper bound
  // (`1\le i\le 10`). So in `\sum_{k\in S, k>1, j=1}^{3}` the `3` is the
  // upper bound of `j`. The serializer of `Sum` and `Product`
  // (`serializeBigOp()`) writes one superscript item for each clause that
  // has an upper bound, and none for an `Element` clause, so this rule reads
  // the LaTeX of `Element` clauses and of ranges with both bounds back as
  // the same sum. Where this rule would give an upper bound to the wrong
  // range (a range with no upper bound before a range with one), the
  // serializer writes nested operators (`groupIndexingSets()`). A
  // superscript item that is left after the last range with no upper bound
  // is not used.
  let nextSup = 0;

  // EL-3: Process subscripts, attaching conditions to preceding Element expressions
  const results: {
    index: string;
    lower?: MathJsonExpression;
    upper?: MathJsonExpression;
    element?: MathJsonExpression;
  }[] = [];

  let i = 0;
  while (i < subs.length) {
    const subExpr = subs[i];
    const assignment = getIndexAssignment(subExpr, binderName);

    if (assignment) {
      if (
        !assignment.element &&
        assignment.upper === undefined &&
        nextSup < sups.length
      )
        assignment.upper = sups[nextSup++];

      // The items that follow an `Element` clause are its conditions, not
      // new indexing sets, while `isElementCondition()` says so. For
      // example, `n\ge 2` after `n\in S` is a condition, while a standalone
      // `n\ge 2` is an index assignment. Every such item is taken, not only
      // the first: `\sum_{k\in S, k>1, k<3}` has two conditions, and the
      // clause keeps both, joined with `And`, so that the sum is not over
      // every `k>1`. The first item that is not a condition (`j\in T`, a
      // bare number) starts the next clause.
      if (assignment.element) {
        const conditions: MathJsonExpression[] = [];
        while (
          i + 1 < subs.length &&
          isElementCondition(subs[i + 1], assignment.index, binderName)
        ) {
          conditions.push(subs[i + 1]);
          i++;
        }
        const elementExpr = assignment.element;
        if (
          conditions.length > 0 &&
          Array.isArray(elementExpr) &&
          elementExpr.length >= 3
        ) {
          // `["Element", var, domain]` becomes
          // `["Element", var, domain, condition]`.
          const condition =
            conditions.length === 1 ? conditions[0] : ['And', ...conditions];
          assignment.element = [
            elementExpr[0] as string,
            ...elementExpr.slice(1),
            condition,
          ] as MathJsonExpression;
        }
      }
      results.push(assignment);
    }
    i++;
  }

  return results;
}

/**
 * The names bound by an indexing-set list (the output of {@link getIndexes}):
 * the index variable of each range (`i` in `i=1..n`) and the element variable
 * of each membership (`n` in `n \in S`). Used to prune `undeclared-symbol`
 * diagnostics for bound indices.
 */
function boundVariableNames(
  indexes: ReturnType<typeof getIndexes>
): Set<string> {
  const names = new Set<string>();
  for (const idx of indexes) {
    if (idx.index && idx.index !== 'Nothing') names.add(idx.index);
    if (idx.element) {
      const v = symbol(operand(idx.element, 1));
      if (v) names.add(v);
    }
  }
  return names;
}

function parseBigOp(name: string, minPrec: number) {
  return (parser: Parser): MathJsonExpression | null => {
    // The body stops at the `&` or `\\` that ends a `cases` or matrix cell
    // (`endsTabularCell`): `0<\prod_{i=1}^{10}T(i)\\100&\top` read the row
    // separator and the next row into the product. Only those tokens: a
    // caller's own condition (the next trig command, for the argument of
    // `\sin`) must not end the body, or `\sin\sum_{k=1}^{n}\cos k` loses
    // its `\cos k`.
    //
    // At the top level of the body of an integral, the body also stops
    // before the differential of the integral
    // (`\int_0^1 \sum_{k=1}^{3} k x \, dx`, see `parseBigOperatorBody()`).
    // The command (`\sum`, `\prod`) is the token before the index.
    const operatorStart = parser.index - 1;
    const parseBody = () =>
      parseBigOperatorBody(parser, operatorStart, (atDifferential) =>
        parser.parseExpression({
          minPrec,
          condition: (p) => endsTabularCell(p.peek) || atDifferential(p),
        })
      );
    parser.skipSpace();
    // `\limits` and `\nolimits` change only where TeX draws the bounds
    if (parser.match('\\limits') || parser.match('\\nolimits'))
      parser.skipSpace();

    // Diagnostics: checkpoint before the sub/superscripts so that references to
    // the bound index variable — in the subscript (`i=1`) and in the body —
    // can be retroactively un-flagged as `undeclared-symbol` once the index
    // names are known. Free variables (e.g. `n` in the upper bound) survive.
    const diagCp = parser._diagnosticsCheckpoint();

    // Push a symbol table early to isolate subscript/superscript parsing
    // This prevents index symbols (like 'n' in 'n \in S, n > 0') from
    // polluting the outer scope
    parser.pushSymbolTable();

    //
    // Capture the subscripts and superscripts
    // e.g. \sum_{i=1}^{10} i -> sup = `10`, sub = `i=1`
    //
    let sup: MathJsonExpression | null = null;
    let sub: MathJsonExpression | null = null;
    // Token span of the subscript (`_{i=1}`), where the index variable is
    // declared. Used to un-flag the declaration occurrence while leaving a
    // same-named free reference in the *superscript* (upper bound) alone.
    let subStartToken = -1;
    let subEndToken = -1;
    while (!(sub && sup) && (parser.peek === '_' || parser.peek === '^')) {
      if (parser.match('_')) {
        subStartToken = parser.index;
        sub = parser.parseGroup() ?? parser.parseToken();
        subEndToken = parser.index;
      } else if (parser.match('^'))
        sup = parser.parseGroup() ?? parser.parseToken();
      parser.skipSpace();
    }

    // If there are no sup/sub, this could be a bigop over a collection, i.e.
    // \sum \{ 1, 2, 3 \}
    // Keep the bigop head (canonicalization rewrites a collection body to
    // `Reduce` when appropriate): `["Sum", body]` serializes to a bounds-less
    // `\sum ⟨body⟩`, so parsing back to `Reduce(body, op)` made the
    // round-trip lossy.
    if (!sup && !sub) {
      let collection = parseBody();
      if (collection !== null)
        collection = parser._liftRestrictions(collection);
      parser.popSymbolTable();
      if (collection) return [name, collection];
      return null;
    }

    // An index is a new name, also when it is spelled as a subscript on an
    // indexed collection: with `n` a list, `\sum_{n_{0}=1}^{3}n_{0}` is a
    // sum over the index `n_0`, and the `n_{0}` of the body is that index,
    // not the element `At(n, 0)`.
    const indexes = getIndexes(
      sub,
      sup,
      (expr) => parser.binderSymbol(expr) ?? symbol(expr)
    );
    const indexNames = boundVariableNames(indexes);
    for (const indexingSet of indexes)
      if (indexingSet.element) {
        indexingSet.element =
          parser.rebindSubscripts(
            indexingSet.element,
            new Set([indexingSet.index])
          ) ?? indexingSet.element;
        // The condition of the clause (`a_k > 0` in `k \in S, a_k > 0`) is
        // read in the scope of the indexes, as the body is: a name that the
        // symbol parser joined with an index as its subscript is the base
        // indexed by the index. Without this, `\sum_{k\in S, a_k>0} a_k`
        // read `a_k` as one name in the condition and as `a` indexed by `k`
        // in the body. The collection is outside that scope and stays as it
        // is.
        const element = indexingSet.element;
        if (Array.isArray(element) && element.length === 4)
          indexingSet.element = [
            element[0],
            element[1],
            element[2],
            parser._subscriptBoundIndexes(element[3], indexNames),
          ] as MathJsonExpression;
      }

    //
    // Parse the body of the function
    // The index symbols are already in scope from parsing the subscripts
    //

    const bodyStartToken = parser.index;
    let fn = parseBody();
    // The body is a group: a restriction in it (`\sum_{n=1}^{N} a_n\{c\}`)
    // covers the body, and its condition can read the index.
    if (fn !== null) fn = parser._liftRestrictions(fn);
    if (fn !== null) fn = parser.rebindSubscripts(fn, indexNames) ?? fn;
    // A symbol that the symbol parser joined with an index as its subscript
    // (`a_k` in `\sum_{k=1}^{3} a_k`) is the base indexed by the index.
    if (fn !== null) fn = parser._subscriptBoundIndexes(fn, indexNames);

    parser.popSymbolTable();

    // Retroactively un-flag references to the bound index variables in the
    // body and at their declaration (the subscript). A same-named occurrence in
    // the upper bound (e.g. `n` differs, but were it to collide) stays flagged.
    parser._pruneUndeclared(
      boundVariableNames(indexes),
      diagCp,
      bodyStartToken,
      subStartToken >= 0 ? [[subStartToken, subEndToken]] : undefined
    );

    if (fn === null) return [name];

    //
    // Turn the indexing sets into a sequence of tuples or Element expressions
    //
    const indexingSetArguments: MathJsonExpression[] = [];
    for (const indexingSet of indexes) {
      // Handle Element expressions: preserve them directly
      if (indexingSet.element) {
        indexingSetArguments.push(indexingSet.element);
        continue;
      }
      // Handle traditional range-based indexing sets
      const lower = indexingSet.lower;
      const upper = indexingSet.upper;
      const index = indexingSet.index ?? 'Nothing';
      // A missing bound is written `Nothing`, never given a default: a sum
      // or product with only one bound stays unevaluated. `\sum_{k}^{10}`
      // is `Limits(k, Nothing, 10)` (not 1 to 10), and `\sum_{k=1}` is
      // `Limits(k, 1, Nothing)`. A two-operand `Tuple(k, 1)` would read as
      // an UPPER bound at canonicalization, as `Limits(k, 1)` does.
      if (upper !== null && upper !== undefined)
        indexingSetArguments.push(['Tuple', index, lower ?? 'Nothing', upper]);
      else if (lower !== null && lower !== undefined)
        indexingSetArguments.push(['Tuple', index, lower, 'Nothing']);
      else indexingSetArguments.push(['Tuple', index]);
    }
    // A superscript with no subscript (`\sum^{10} k`): an upper bound with
    // no index and no lower bound. The bound is kept, with no index, as for
    // a subscript with no index (`\sum_1^9 k` is `Limits(Nothing, 1, 9)`),
    // so that it serializes back to `\sum^{10}k`.
    if (indexes.length === 0 && sub === null && sup !== null)
      for (const bound of getSequenceOrTuple(sup))
        indexingSetArguments.push(['Tuple', 'Nothing', 'Nothing', bound]);
    return [name, fn, ...indexingSetArguments];
  };
}

const INDEXING_SET_HEADS = new Set([
  'Tuple',
  'Triple',
  'Pair',
  'Single',
  'Limits',
  'Element',
]);

function sanitizeLimitOperand(
  expr: MathJsonExpression | null | undefined
): MathJsonExpression | null {
  if (expr === null || expr === undefined) return null;
  if (symbol(expr) === 'Nothing') return null;
  return expr;
}

function collectIndexingSets(expr: MathJsonExpression): MathJsonExpression[] {
  const result: MathJsonExpression[] = [];
  const args = operands(expr);
  if (args.length <= 1) return result;
  for (const candidate of args.slice(1)) {
    const head = operator(candidate);
    if (head && INDEXING_SET_HEADS.has(head)) {
      result.push(candidate);
      continue;
    }
    break;
  }
  return result;
}

/**
 * The LaTeX of one indexing set, as `serializeIndexingSet()` gives it.
 * - `takesSup`: `getIndexes()` reads `sub` as a range, and gives it a
 *   superscript item when it has no upper bound of its own.
 * - `element`: `sub` is an `Element` clause.
 * - `condition`: `sub` is read as a condition of an `Element` clause that
 *   is just before it (`isElementCondition()`).
 */
type IndexingSetLatex = {
  sub?: string;
  sup?: string;
  takesSup?: true;
  element?: true;
  condition?: true;
};

function serializeIndexingSet(
  serializer: Serializer,
  indexingSet: MathJsonExpression
): IndexingSetLatex {
  // Handle Element expressions: ["Element", "n", "N"] serializes as
  // `n\in N`, and ["Element", "n", "N", condition] as `n\in N, condition`.
  // The condition must be written: without it, the LaTeX parsed again sums
  // over every element of the collection. `getIndexes()` reads the item
  // after an `Element` clause back as its condition.
  if (operator(indexingSet) === 'Element') {
    const indexLatex = serializer.serialize(operand(indexingSet, 1));
    const collection = operand(indexingSet, 2);
    // A two-element list domain has no bracket spelling here: `n\in[1, 2]`
    // reads back as an interval (see `serializeListDomain()`).
    const collectionLatex =
      serializeListDomain(serializer, collection) ??
      serializer.serialize(collection);
    const condition = operand(indexingSet, 3);
    if (condition === null)
      return { sub: `${indexLatex}\\in ${collectionLatex}`, element: true };
    // A condition that the parser could read as a new indexing set is
    // written in parentheses: `x=1` alone reads back as the range `x=1..∞`,
    // and a boolean symbol `p` alone as a new index `p`. The parser reads a
    // parenthesized item as a condition, and the canonical form removes the
    // parentheses.
    const index = symbol(operand(indexingSet, 1)) ?? 'Nothing';
    const conditionLatex = serializer.serialize(condition);
    const bare = isBareElementCondition(condition, index);
    return {
      sub: `${indexLatex}\\in ${collectionLatex}, ${bare ? conditionLatex : `(${conditionLatex})`}`,
      element: true,
    };
  }

  let indexExpr = operand(indexingSet, 1);
  if (indexExpr !== null && operator(indexExpr) === 'Hold')
    indexExpr = operand(indexExpr, 1);

  // A stepped clause, `Limits(i, 1, 10, 2)` or `Tuple(i, 1, 10, 2)`, has no
  // `_{i=1}^{10}` spelling. It is written as the `Element(i, Range(1, 10,
  // 2))` clause that its canonical form is, `i\in 1..3..10`, which reads
  // back as that clause.
  const step = operands(indexingSet)[3] ?? null;
  if (step !== null && indexExpr !== null && symbol(indexExpr) !== null)
    return serializeIndexingSet(serializer, [
      'Element',
      indexExpr,
      [
        'Range',
        operand(indexingSet, 2) ?? 'Nothing',
        operand(indexingSet, 3) ?? 'Nothing',
        step,
      ],
    ]);

  const lowerExpr = sanitizeLimitOperand(operand(indexingSet, 2));
  const upperExpr = sanitizeLimitOperand(operand(indexingSet, 3));

  const result: IndexingSetLatex = {};
  const indexName = indexExpr ? symbol(indexExpr) : null;
  const hasIndex = indexName !== null && indexName !== 'Nothing';
  const indexLatex =
    hasIndex && indexExpr ? serializer.serialize(indexExpr) : undefined;

  if (hasIndex && lowerExpr !== null && indexLatex)
    result.sub = `${indexLatex}=${serializer.serialize(lowerExpr)}`;
  else if (hasIndex && indexLatex) result.sub = indexLatex;
  else if (lowerExpr !== null && isBoundName(lowerExpr))
    result.sub = `(${serializer.serialize(lowerExpr)})`;
  else if (lowerExpr !== null) result.sub = serializer.serialize(lowerExpr);

  if (
    hasIndex ||
    (lowerExpr !== null &&
      (isIndexlessLowerBound(lowerExpr) || isBoundName(lowerExpr)))
  )
    result.takesSup = true;
  // `isElementCondition()` reads a lower bound with no index that is not a
  // number as a condition when it follows an `Element` clause.
  if (!hasIndex && lowerExpr !== null && !isSignedNumber(lowerExpr))
    result.condition = true;

  if (upperExpr !== null) result.sup = serializer.serialize(upperExpr);

  return result;
}

/**
 * The indexing sets of a big operator, in groups that can each be written
 * as the subscript and superscript of one operator. `getIndexes()` gives the
 * superscript items, in order, to the subscript items that are ranges with
 * no upper bound, so a group is correct when its clauses with an upper bound
 * are exactly the first of its range clauses. A range with no upper bound
 * before a clause with one, `Limits(i, 1, Nothing), Limits(j, 1, 3)`, or an
 * upper bound with no subscript item before a range, `Limits(Nothing,
 * Nothing, 5), Limits(j, 1, 3)`, starts a new group: the operator is written
 * once for each group, `\sum_{i=1}\sum_{j=1}^{3}`, and that LaTeX parses as
 * nested operators with the same value.
 */
function groupIndexingSets(
  serializer: Serializer,
  indexingSets: MathJsonExpression[]
): { sub?: string; sup?: string }[][] {
  // The clauses with a `sup` must be the first of the range clauses with a
  // `sub`, in the same order. A clause that reads as a condition after an
  // `Element` clause must not follow one, directly or after other such
  // clauses: `Element(k, S), Limits(Nothing, a+1, 5)` is written
  // `\sum_{k\in S}\sum_{a+1}^{5}`, as `\sum_{k\in S, a+1}^{5}` reads `a+1`
  // as the condition of `k\in S`.
  const isCorrect = (group: IndexingSetLatex[]): boolean => {
    const ranges = group.filter((p) => p.takesSup);
    const bounded = group.filter((p) => p.sup !== undefined);
    if (!bounded.every((p, i) => ranges[i] === p)) return false;
    let afterElement = false;
    for (const p of group) {
      if (p.condition) {
        if (afterElement) return false;
      } else afterElement = p.element === true;
    }
    return true;
  };
  const groups: IndexingSetLatex[][] = [];
  for (const set of indexingSets) {
    const part = serializeIndexingSet(serializer, set);
    const last = groups.at(-1);
    if (last && isCorrect([...last, part])) last.push(part);
    else groups.push([part]);
  }
  return groups;
}

/**
 * A subscript or superscript of a big operator: `_{…}` or `^{…}`, with no
 * braces around a single digit, as `supsub()` writes it.
 */
function scriptGroup(c: '_' | '^', items: string[]): string {
  const x = items.join(', ');
  return /^[0-9]$/.test(x) ? `${c}${x}` : `${c}{${x}}`;
}

function serializeBigOp(command: string) {
  return (serializer: Serializer, expr: MathJsonExpression): string => {
    const body = operand(expr, 1);
    // Test for ABSENCE, not for falsiness: `operand()` answers `null` when the
    // operand is missing, but the literal `0` is its own falsy MathJSON, so a
    // truthiness test drops the body AND its indexing sets — `\sum_{i=1}^{n}0`
    // serialized to a bare `\sum`.
    if (body === null) return command;

    const groups = groupIndexingSets(serializer, collectIndexingSets(expr));
    const commands = groups.map((group) => {
      let decoratedCommand = command;
      const subs = group.flatMap((p) => (p.sub ? [p.sub] : []));
      const sups = group.flatMap((p) => (p.sup ? [p.sup] : []));
      // The subscript and the superscript are each one group after the
      // command, so they are appended directly: `supsub()` would brace a
      // base whose subscript holds a `^`, and `{\sum_{k=a^2}}^5` does not
      // read back as a sum.
      if (subs.length > 0) decoratedCommand += scriptGroup('_', subs);
      if (sups.length > 0) decoratedCommand += scriptGroup('^', sups);
      return decoratedCommand;
    });
    const decoratedCommand = commands.length > 0 ? commands.join('') : command;

    // The body is parsed back at `MULTIPLICATION_PRECEDENCE` (see
    // `parseBigOp`), so a body that binds looser — `Add`/`Subtract`/
    // `Negate`, relations — must be fenced or its trailing terms escape the
    // operator on re-parse: `\sum_{i=1}^{3}i+1` re-parses as
    // `(\sum_{i=1}^{3}i)+1`, and a body-bound index in the escaped terms
    // degenerates to a free symbol (Tycho item 55; same serialize→re-parse
    // class as the `Mod` handling in `serializeMultiply`).
    return joinLatex([
      decoratedCommand,
      serializer.wrap(body, MULTIPLICATION_PRECEDENCE),
    ]);
  };
}

/**
 * Consume an optional power superscript following a function name, e.g. the
 * `^2` in `\ln^2 x` or the `^{-1}` in `\ln^{-1} x`. Mirrors the handling in
 * `parseTrig` (`definitions-trigonometry.ts`): the superscript binds to the
 * *applied* function, so `\ln^2 x` reads as `(\ln x)^2`, not `\ln(x^2)`.
 * Returns the parsed exponent, or `null` if there is no superscript.
 */
function parseFunctionSup(parser: Parser): MathJsonExpression | null {
  parser.skipSpace();
  if (!parser.match('^')) return null;
  return parser.parseGroup() ?? parser.parseToken();
}

/** Whether a parsed superscript represents `-1` — either the literal `-1` or
 *  the `\ln^{-1}`-style `["Negate", 1]` that `parseGroup` produces for `{-1}`. */
function isMinusOneSup(sup: MathJsonExpression): boolean {
  if (machineValue(sup) === -1) return true;
  return operator(sup) === 'Negate' && machineValue(operand(sup, 1)) === 1;
}

/** Wrap an applied-function expression in a power, unless the exponent is
 *  `-1` (an inverse function), in which case `makeInverse` supplies the
 *  inverse form (e.g. `\ln^{-1} x` → `exp(x)`). */
function applyFunctionSup(
  applied: MathJsonExpression,
  sup: MathJsonExpression | null,
  makeInverse: () => MathJsonExpression
): MathJsonExpression {
  if (sup === null) return applied;
  if (isMinusOneSup(sup)) return makeInverse();
  return ['Power', applied, sup] as MathJsonExpression;
}

function parseExp(
  parser: Parser,
  until?: Readonly<Terminator>
): MathJsonExpression {
  const sup = parseFunctionSup(parser);
  const args = parser.parseArguments('implicit', until);
  if (args === null)
    return sup === null
      ? ('Exp' as MathJsonExpression)
      : (['Power', 'Exp', sup] as MathJsonExpression);
  // `\exp^{-1} x` → `\ln x` (inverse of the exponential).
  return applyFunctionSup(
    ['Exp', ...args] as MathJsonExpression,
    sup,
    () => ['Ln', args[0]] as MathJsonExpression
  );
}

/**
 * Parse `\max_{x \in S} f` (or `\min`, `\sup`, `\inf`) as the extremum of
 * `f` over the elements of `S`: `["Max", ["Map", ["Function", f, "x"], S]]`.
 * The `Function` binds `x`. The body is read as the body of `\sum`: it stops
 * before a `+` (`\max_{x \in S} x^2 + 1` is `\max_{x \in S}(x^2) + 1`).
 *
 * The subscript is read as the indexing set of `\sum` (`getIndexes()`), and
 * holds one clause:
 * - an integer range, `i=1` with the superscript `n`, or `i=1..n`: the set
 *   is `["Range", 1, "n", 1]`;
 * - an inequality `1 \le i \le n` whose index is named `i`, `j`, `k`, `m` or
 *   `n`: the same integer range;
 * - `x \in S`, with conditions after it, `x \in S, x > 1`: the set is `S`,
 *   or `["Filter", S, ["Function", condition, "x"]]` with the conditions.
 *
 * Without a subscript, return `null`: the next entry reads `\max(a, b)`.
 * Another subscript or superscript (a variable alone `\max_x`, an
 * inequality with another index name `0 \le x \le 1` or written with `\ge`
 * (`3 \ge i \ge 1`), a range with one bound
 * or a step, two variables, a range with a condition, a superscript after
 * `x \in S` or after an inequality) is an `expected-set-membership` error
 * (`extremumDomain()`).
 */
function parseExtremumOverSet(
  name: 'Max' | 'Min' | 'Supremum' | 'Infimum',
  trigger?: string
) {
  return (parser: Parser): MathJsonExpression | null => {
    const triggerEnd = parser.index;
    parser.skipSpace();
    if (parser.peek !== '_') return null;
    // The token index where the trigger starts: the token before the
    // trigger end for a command (`\max`), the start of the spelling of the
    // name `trigger` for a symbol trigger (`\operatorname{max}`)
    const operatorStart =
      trigger === undefined
        ? triggerEnd - 1
        : symbolTriggerStart(parser, trigger, triggerEnd);
    const diagCp = parser._diagnosticsCheckpoint();
    // The variable is local to the subscript and the body, as the index of
    // `\sum` is (`parseBigOp`).
    parser.pushSymbolTable();
    const subStart = parser.index;
    parser.match('_');
    const sub = parser.parseGroup() ?? parser.parseToken();
    const subEnd = parser.index;
    const binderName = (expr: MathJsonExpression | null | undefined) =>
      parser.binderSymbol(expr) ?? symbol(expr);
    // The superscript is the upper bound of a range that has none in the
    // subscript, `\max_{i=1}^{n}`. After another subscript it is an error
    // (`extremumDomain()`), not the power of an extremum with no body.
    let sup: MathJsonExpression | null = null;
    parser.skipSpace();
    if (parser.match('^')) sup = parser.parseGroup() ?? parser.parseToken();
    const domain = extremumDomain(sub, sup, binderName);
    const variable = domain?.variable ?? null;
    const names = new Set<string>(variable === null ? [] : [variable]);
    // The condition is read in the scope of the variable, as the body is.
    let condition = domain?.condition ?? null;
    if (condition !== null) {
      condition = parser.rebindSubscripts(condition, names) ?? condition;
      condition = parser._subscriptBoundIndexes(condition, names);
      condition = indexByValue(condition, variable!);
    }
    const bodyStart = parser.index;
    // The body stops before the differential of an integral, as the body of
    // `\sum` does (`parseBigOperatorBody()`)
    let body = parseBigOperatorBody(parser, operatorStart, (atDifferential) =>
      parser.parseExpression({
        minPrec: MULTIPLICATION_PRECEDENCE,
        condition: (p) => endsTabularCell(p.peek) || atDifferential(p),
      })
    );
    if (body !== null) {
      // A restriction in the body covers the body, as in `\sum`.
      body = parser._liftRestrictions(body);
      body = parser.rebindSubscripts(body, names) ?? body;
      body = parser._subscriptBoundIndexes(body, names);
    }
    parser.popSymbolTable();
    parser._pruneUndeclared(names, diagCp, bodyStart, [[subStart, subEnd]]);
    if (domain === null || variable === null)
      return [name, parser.error('expected-set-membership', subStart)];
    // The index `n` of `a_n` is read by value, `a_{(n)}`: the parameter of a
    // `Function` has no integer type, so the canonical `Subscript(a, n)` would
    // be the name `a_n`, and `\max_{n \in \{1, 2\}} a_n` the maximum of
    // `a_n` instead of `a_1` and `a_2` (as `\sum` reads it).
    if (body !== null) body = indexByValue(body, variable);
    const set: MathJsonExpression =
      condition === null
        ? domain.set
        : ['Filter', domain.set, ['Function', condition, variable]];
    return [
      name,
      [
        'Map',
        ['Function', body ?? parser.error('missing', parser.index), variable],
        set,
      ],
    ];
  };
}

/**
 * The token index where the spelling of the name `trigger`
 * (`\operatorname{max}`, `\mathrm{max}`) starts, when it ends at the token
 * index `end`, or -1.
 *
 * The parser gives an entry with a symbol trigger the index after the
 * spelling, not the start of the spelling. The search goes back from `end`
 * one token at a time and stops at the first start that reads the name.
 * The parser read the name from the start of the spelling to `end` to
 * choose the entry, so the search stops at that start or after it. Each
 * read is a lookahead (`_readAt()`), which does not remove the diagnostics
 * of the tokens before it, and the diagnostics of the reads are discarded.
 */
function symbolTriggerStart(
  parser: Parser,
  trigger: string,
  end: number
): number {
  const checkpoint = parser._diagnosticsCheckpoint();
  let result = -1;
  for (let start = end - 1; start >= 0 && result < 0; start--) {
    const reads = parser._readAt(
      start,
      () => parseSymbol(parser)?.trim() === trigger && parser.index === end
    );
    if (reads) result = start;
  }
  parser._rollbackDiagnostics(checkpoint);
  return result;
}

/**
 * The index names that are integers by convention. In the subscript of an
 * extremum, an inequality `a \le i \le b` with one of these names is the
 * integer range from `a` to `b` (`extremumDomain()`); with another name it
 * is an error.
 */
const INTEGER_INDEX_NAMES = new Set(['i', 'j', 'k', 'm', 'n']);

/**
 * The variable, the set and the condition of the subscript of an extremum
 * (`parseExtremumOverSet()`), or `null` when the subscript and the
 * superscript `sup` are not one integer range with both bounds or one clause
 * `x \in S` followed only by its conditions.
 *
 * `getIndexes()` drops a subscript item that it does not read, so the items
 * are counted here: a condition after a range (`1 \le i \le 3, i \ne 2`)
 * would otherwise be dropped, and the extremum taken over the whole range.
 */
function extremumDomain(
  sub: MathJsonExpression | null,
  sup: MathJsonExpression | null,
  binderName: (expr: MathJsonExpression | null | undefined) => string | null
): {
  variable: string;
  set: MathJsonExpression;
  condition: MathJsonExpression | null;
} | null {
  const items = getSequenceOrTuple(isEmptySequence(sub) ? null : sub);
  const clauses = getIndexes(sub, sup, binderName);
  if (items.length === 0 || clauses.length !== 1) return null;
  const [clause] = clauses;
  const variable = clause.index;
  if (variable === 'Nothing') return null;
  if (clause.element !== undefined) {
    // The first item is the clause, and each item after it is a condition
    // of the clause (`getIndexes()` joins them in its fourth operand).
    if (
      sup !== null ||
      operator(items[0]) !== 'Element' ||
      !items
        .slice(1)
        .every((item) => isElementCondition(item, variable, binderName))
    )
      return null;
    const set = operand(clause.element, 2);
    if (set === null) return null;
    return { variable, set, condition: operand(clause.element, 3) };
  }
  const item = items[0];
  // An inequality `a \le i \le b` is an integer range only when the index
  // has a name of an integer by convention (`INTEGER_INDEX_NAMES`):
  // `\sup_{0 \le x \le 1}` is usually over the real interval, and the
  // integers 0 and 1 would give a wrong value. `i \le b` is not a range: it
  // gets the lower bound 1 from `getIndexAssignment()`, which the text does
  // not give. A superscript after the inequality is not used by
  // `getIndexes()`, so it is an error.
  if (operator(item) === 'LessEqual') {
    if (
      items.length !== 1 ||
      nops(item) !== 3 ||
      sup !== null ||
      !INTEGER_INDEX_NAMES.has(variable) ||
      clause.lower === undefined ||
      clause.upper === undefined
    )
      return null;
    return {
      variable,
      set: ['Range', clause.lower, clause.upper, 1],
      condition: null,
    };
  }
  // The other forms of a range are `i=a` with the superscript `b`, and
  // `i=a..b`, whose index is an integer by the notation. A stepped range
  // `i=1..3..9` would lose its step. The upper bound comes from one place:
  // `getIndexes()` drops a superscript that it does not use
  // (`\max_{i=1..3}^{5}`, `\max_{i=1}^{3, 4}`).
  const rhs = operand(item, 2);
  const ownUpper = operator(rhs) === 'Range';
  if (
    items.length !== 1 ||
    operator(item) !== 'Equal' ||
    nops(item) !== 2 ||
    (ownUpper && nops(rhs) !== 2) ||
    ownUpper === (sup !== null) ||
    (sup !== null && getSequenceOrTuple(sup).length !== 1) ||
    clause.lower === undefined ||
    clause.upper === undefined
  )
    return null;
  // The step 1 makes `Range(1, 0, 1)` empty, as the sum of `i=1` to `0` is.
  // `Range(1, 0)` counts down, and holds 1 and 0.
  return {
    variable,
    set: ['Range', clause.lower, clause.upper, 1],
    condition: null,
  };
}

/**
 * `expr` with each `["Subscript", a, variable]` replaced by
 * `["Subscript", a, ["Delimiter", variable]]`, the subscript whose index is
 * read by value. A node with no such subscript is returned as it is.
 */
function indexByValue(
  expr: MathJsonExpression,
  variable: string
): MathJsonExpression {
  const head = operator(expr);
  if (head === '') return expr;
  const ops = operands(expr);
  if (head === 'Subscript' && ops.length === 2 && symbol(ops[1]) === variable)
    return ['Subscript', ops[0], ['Delimiter', ops[1]]];
  const visited = ops.map((x) => indexByValue(x, variable));
  if (visited.every((x, i) => x === ops[i])) return expr;
  return [head, ...visited] as MathJsonExpression;
}

const EXTREMUM_OPERATORS = new Set(['Max', 'Min', 'Supremum', 'Infimum']);

/**
 * The parts of an extremum over a set,
 * `["Max", ["Map", ["Function", body, variable], set]]` (or `Min`,
 * `Supremum`, `Infimum`), which is written `\max_{x\in S} f`. `null` for
 * another expression.
 */
export function extremumOverSet(expr: MathJsonExpression | null): {
  variable: string;
  set: MathJsonExpression;
  body: MathJsonExpression;
} | null {
  if (!EXTREMUM_OPERATORS.has(operator(expr)) || nops(expr) !== 1) return null;
  const map = operand(expr, 1);
  if (operator(map) !== 'Map' || nops(map) !== 2) return null;
  const fn = functionParts(operand(map, 1));
  if (fn === null) return null;
  return { variable: fn.variable, set: operand(map, 2)!, body: fn.body };
}

/**
 * Serialize `Max`, `Min`, `Supremum` or `Infimum`. The extremum over a set
 * is written `\max_{x\in S} f`, which `parseExtremumOverSet()` reads back.
 * Other forms are written as a function call, `\max(a, b)`.
 */
function serializeExtremum(command: string) {
  return (serializer: Serializer, expr: MathJsonExpression): string => {
    const parts = extremumOverSet(expr);
    if (parts === null) return command + serializer.wrapArguments(expr);
    return joinLatex([
      extremumSubscript(serializer, command, parts.variable, parts.set),
      serializer.wrap(parts.body, MULTIPLICATION_PRECEDENCE),
    ]);
  };
}

/**
 * `command` with the subscript (and the superscript) of an extremum over
 * `set`, which `parseExtremumOverSet()` reads back as `variable` and `set`:
 * - `["Range", a, b, 1]` is `\max_{i=a}^{b}`;
 * - `["Filter", S, ["Function", condition, variable]]` is
 *   `\max_{x\in S, condition}`, written as the condition of an `Element`
 *   clause of `\sum` (`serializeIndexingSet()`);
 * - another set is `\max_{x\in S}`.
 */
function extremumSubscript(
  serializer: Serializer,
  command: string,
  variable: string,
  set: MathJsonExpression
): string {
  // Only the step 1, which the parser gives: `Range(1, 0)` with no step
  // counts down, and is not the set of `\max_{i=1}^{0}`.
  if (operator(set) === 'Range' && nops(set) === 3 && operand(set, 3) === 1) {
    // Not `supsub()` for the `^`: it fences a body that holds a `^`, such as
    // the lower bound `2^k`.
    const lower = serializer.serialize(['Equal', variable, operand(set, 1)!]);
    const upper = serializer.serialize(operand(set, 2)!);
    return `${command}_{${lower}}^{${upper}}`;
  }
  if (operator(set) === 'Filter' && nops(set) === 2) {
    const predicate = functionParts(operand(set, 2));
    if (predicate !== null && predicate.variable === variable) {
      const { sub } = serializeIndexingSet(serializer, [
        'Element',
        variable,
        operand(set, 1)!,
        predicate.body,
      ]);
      return supsub('_', command, sub!);
    }
  }
  return supsub('_', command, serializer.serialize(['Element', variable, set]));
}

/**
 * The body and the one parameter of `["Function", body, variable]`, also
 * when the canonical form holds the body in a `Block`. `null` for another
 * expression.
 */
function functionParts(
  fn: MathJsonExpression | null
): { body: MathJsonExpression; variable: string } | null {
  if (operator(fn) !== 'Function' || nops(fn) !== 2) return null;
  const variable = symbol(operand(fn, 2));
  let body = operand(fn, 1);
  if (operator(body) === 'Block' && nops(body) === 1) body = operand(body, 1);
  if (variable === null || body === null || operator(body) === 'Block')
    return null;
  return { body, variable };
}

/**
 * Read a derivative of the logarithm `fn` that follows the command, written
 * with prime marks or in Lagrange notation: `\ln^{\prime}(x)`, `\ln'(x)`,
 * `\log^{(4)}(x)`, `\lg^{\doubleprime}`. An argument after the derivative
 * applies it, as after `\sin^{(4)}` (`parseTrig`): `\ln^{(4)} x` is
 * `Apply(Derivative(Ln, 4), x)`.
 *
 * Returns `null` when no derivative of `fn` follows, with the parser and its
 * diagnostics at their state on entry: the superscript is then an exponent
 * (`\ln^2 x`) or an inverse (`\ln^{-1} x`), and another postfix (`\ln!`) is
 * read by the caller.
 */
function parseLogDerivative(
  parser: Parser,
  fn: string,
  until?: Readonly<Terminator>
): MathJsonExpression | null {
  const start = parser.index;
  const checkpoint = parser._diagnosticsCheckpoint();
  const pf = parser.parsePostfixOperator(fn, until);
  const applied = operator(pf) === 'Apply';
  const derivative = applied ? operand(pf, 1) : pf;
  if (
    pf === null ||
    operator(derivative) !== 'Derivative' ||
    symbol(operand(derivative, 1)) !== fn
  ) {
    parser._rollbackDiagnostics(checkpoint);
    parser.index = start;
    return null;
  }
  if (applied) return pf;
  const args = parser.parseArguments('implicit', until);
  return args === null ? pf : (['Apply', pf, ...args] as MathJsonExpression);
}

function parseLog(
  command: string,
  parser: Parser,
  until?: Readonly<Terminator>
): MathJsonExpression | null {
  let sub: MathJsonExpression | null = null;

  // An empty base (`\log_{}(x)`, also with spaces: `\log_{ }(x)`,
  // `\log_ {}(x)`) is no base: it is `\log(x)`. The parser reads an empty
  // group as `Nothing`, which is not a number, so a base that parses to
  // `Nothing` and whose source does not spell `Nothing` is dropped.
  if (parser.match('_')) {
    const start = parser.index;
    sub = parser.parseGroup() ?? parser.parseToken();
    if (
      sub === 'Nothing' &&
      !parser.latex(start, parser.index).includes('Nothing')
    )
      sub = null;
  }

  // With the parse option `bareLogBase: 'e'`, a `\log` with no base is the
  // natural logarithm, read as `\ln` is.
  if (command === 'Log' && sub === null && parser.options.bareLogBase === 'e')
    command = 'Ln';

  // A derivative of a logarithm with no base: `\ln^{(4)}(x)`,
  // `\log^{\prime}(x)`. With a base, the superscript is an exponent.
  if (sub === null) {
    const derivative = parseLogDerivative(parser, command, until);
    if (derivative !== null) return derivative;
  }

  // Optional power/inverse superscript, e.g. `\log_2^2 x` → `(\log_2 x)^2`,
  // `\ln^2 x` → `(\ln x)^2`, `\ln^{-1} x` → the inverse (`exp`).
  const sup = parseFunctionSup(parser);

  // The terminator of the enclosing expression ends the argument: inside an
  // integral it is the differential, so `\int_0^1 t\ln t\,dt` reads
  // `\ln t`, not `\ln(t\,dt)` (which made `d` a second integration
  // variable). `\sin` forwards it the same way (`parseTrig`).
  let args = parser.parseArguments('implicit', until);

  // No argument, base or superscript: a bare function symbol
  // (`12 |> \ln` → `Ln`), matching the behavior of `\cos`, `\lg` and `\lb`.
  if (args === null && sub === null && sup === null)
    return command as MathJsonExpression;

  // A base or superscript but no argument (`\log_2`, `\ln^{-1}`): the topic
  // marker `\square` stands in for the argument, so a pipeline can fill it
  // (`12 |> \log_2` → log₂ 12, `12 |> \ln^{-1}` → e¹²); standalone it
  // displays with a hole (`\log_2(\square)`).
  if (args === null) args = [PIPE_TOPIC_MARKER];

  // The natural log and the base-`b` log have well-defined inverses:
  // `\ln^{-1} x` → `exp(x)`, `\log_b^{-1} x` → `b^x` (with `b` defaulting to
  // 10, the base of a bare `\log`). A base on `\ln` replaces `e`:
  // `\ln_3^{-1} x` → `3^x`, as `\ln_3 x` is `\log_3 x`.
  //
  // Arguments after the first are kept, so that the canonical form reports
  // them as unexpected arguments: `\ln_3(x, y)` is `Log(x, 3, y)`. They were
  // dropped with no error.
  const extra = args.slice(1);
  const inverse = (): MathJsonExpression =>
    command === 'Ln' && sub === null
      ? (['Exp', ...args] as MathJsonExpression)
      : (['Power', sub ?? 10, ...args] as MathJsonExpression);

  let applied: MathJsonExpression;
  if (sub === null) applied = [command, ...args] as MathJsonExpression;
  else if (extra.length > 0)
    applied = ['Log', args[0], sub, ...extra] as MathJsonExpression;
  else if (sub === 10) applied = ['Log', args[0]] as MathJsonExpression;
  else if (sub === 2) applied = ['Lb', ...args] as MathJsonExpression;
  else applied = ['Log', args[0], sub] as MathJsonExpression;

  return applyFunctionSup(applied, sup, inverse);
}

function parseLg(
  parser: Parser,
  until?: Readonly<Terminator>
): MathJsonExpression {
  const derivative = parseLogDerivative(parser, 'Lg', until);
  if (derivative !== null) return derivative;
  const sup = parseFunctionSup(parser);
  let args = parser.parseArguments('implicit', until);
  if (args === null && sup === null) return 'Lg' as MathJsonExpression;
  // A superscript but no argument (`\lg^{-1}`): the topic marker stands
  // in for the argument so a pipeline can fill it.
  if (args === null) args = [PIPE_TOPIC_MARKER];
  // `\lg^{-1} x` → `10^x` (inverse of base-10 log).
  return applyFunctionSup(
    ['Log', ...args, 10] as MathJsonExpression,
    sup,
    () => ['Power', 10, args[0]] as MathJsonExpression
  );
}

function parseLb(
  parser: Parser,
  until?: Readonly<Terminator>
): MathJsonExpression {
  const derivative = parseLogDerivative(parser, 'Lb', until);
  if (derivative !== null) return derivative;
  const args = parser.parseArguments('implicit', until);
  // Bare `\lb` is the binary-log function symbol (`12 |> \lb` → log₂ 12),
  // not `Log` (base 10).
  if (args === null) return 'Lb' as MathJsonExpression;
  return ['Log', args[0], 2] as MathJsonExpression;
}

/**
 * Attempt to recognize expressions that could be represented with a
 * leading negative sign.
 * For example, `-2`, `\frac{-2}{x}`, `-2x`, etc...
 * Also take care of (--2) -> 2, `-\frac{-2}{x}` -> \frac{2}{x}, etc...
 * This will be used when serialization additions to insert the negative
 * sign in the correct place.
 */
function unsign(expr: MathJsonExpression): [MathJsonExpression, -1 | 1] {
  let sign: -1 | 1 = 1;
  let newExpr = expr;
  do {
    expr = newExpr;
    const fnName = operator(expr);
    if (fnName === 'Negate') {
      sign *= -1;
      newExpr = operand(expr, 1)!;
    } else if (fnName === 'Multiply') {
      const [first, firstSign] = unsign(operand(expr, 1)!);
      if (firstSign < 0) {
        sign *= -1;
        const rest = operands(expr).slice(1);
        // A single remaining factor is returned bare: a one-operand
        // `Multiply` would serialize with parentheses around a sum,
        // `\frac{(a+b)}{2}`.
        if (first !== 1) newExpr = ['Multiply', first, ...rest];
        else if (rest.length === 1) newExpr = rest[0];
        else newExpr = ['Multiply', ...rest];
      }
    } else if (fnName === 'Divide' || fnName === 'Rational') {
      const [numer, numerSign] = unsign(operand(expr, 1)!);
      if (numerSign < 0) {
        sign *= -1;
        newExpr = [fnName, numer, operand(expr, 2)!];
      }
    } else {
      // Remove the sign from the digit string (`{num: "-123…"}` →
      // `{num: "123…"}`), never through a JavaScript double: a double
      // would round a big integer or a long decimal.
      const magnitude = negatedNumber(expr);
      if (magnitude !== null) {
        sign *= -1;
        newExpr = magnitude;
      }
    }
  } while (newExpr !== expr);
  return [expr, sign as -1 | 1];
}

/**
 * The magnitude `x` of a negative symbolic number expression `-x`, or `null`
 * when the expression is not recognized as negative. This reads the sign
 * from the shape of the MathJSON that an exact number serializes to:
 * `['Negate', x]`, `['Rational', n, d]` with `n < 0`, and
 * `['Multiply', c, …]` with a negative number or rational `c`. The
 * `Complex` serializer uses it to write a negative exact imaginary part as
 * a subtraction.
 */
function negatedMagnitude(
  expr: MathJsonExpression | null | undefined
): MathJsonExpression | null {
  if (expr === null || expr === undefined) return null;
  const head = operator(expr);
  if (head === 'Negate') return operand(expr, 1) ?? null;
  if (head === 'Rational') {
    const n = negatedNumber(operand(expr, 1));
    if (n === null) return null;
    return ['Rational', n, operand(expr, 2)!];
  }
  if (head === 'Multiply') {
    const [first, ...rest] = operands(expr);
    if (first === undefined || rest.length === 0) return null;
    const c = negatedMagnitude(first) ?? negatedNumber(first);
    if (c === null) return null;
    if (machineValue(c) === 1)
      return rest.length === 1 ? rest[0] : ['Multiply', ...rest];
    return ['Multiply', c, ...rest];
  }
  return null;
}

/** `-x` of a negative MathJSON number `x`, `null` for any other value. */
function negatedNumber(
  expr: MathJsonExpression | null | undefined
): MathJsonExpression | null {
  const v = machineValue(expr);
  if (v === null || !(v < 0)) return null;
  if (typeof expr === 'number') return -expr;
  const text =
    typeof expr === 'string'
      ? expr
      : typeof expr === 'object' && expr !== null && 'num' in expr
        ? String(expr.num)
        : null;
  if (text === null || !text.startsWith('-')) return null;
  return { num: text.slice(1) };
}

/**
 * The operators whose LAST operand ends the limit point when it is written
 * without parentheses: `a + 1^+`, `a - 1^-`, `-1^+`, `2\pi^+`, `2 \cdot
 * \pi^-` and `a/2^+`.
 */
const LIMIT_POINT_TAIL_OPERATORS = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'InvisibleOperator',
  'Divide',
]);

/**
 * Split the limit point of `\lim_{x \to …}` into the point and the
 * direction of a one-sided limit (1 = from above, -1 = from below).
 *
 * The generic superscript postfix entries read `0^+` as `PseudoInverse(0)`
 * and `0^-` as `Superminus(0)`. At the end of a limit point, these shapes are
 * a direction marker instead. The marker can be on the whole point
 * (`(a + 1)^+`, `0^+`) or, when the point is written without parentheses, on
 * its last term (`a + 1^+` is `Add(a, PseudoInverse(1))`): in both cases it
 * applies to the whole point, and the point is returned without it. A marker
 * on a term that is not the last one (`a^+ + 1`) is not a direction marker,
 * and the point is returned unchanged.
 */
function liftDirectionMarker(
  point: MathJsonExpression | null
): [MathJsonExpression | null, 1 | -1 | undefined] {
  if (point === null) return [point, undefined];
  const head = operator(point);
  if (head === 'PseudoInverse' && nops(point) === 1)
    return [operand(point, 1), 1];
  if (head === 'Superminus' && nops(point) === 1)
    return [operand(point, 1), -1];
  if (!LIMIT_POINT_TAIL_OPERATORS.has(head)) return [point, undefined];
  const ops = operands(point);
  if (ops.length === 0) return [point, undefined];
  const [last, direction] = liftDirectionMarker(ops[ops.length - 1]);
  if (direction === undefined || last === null) return [point, undefined];
  return [[head, ...ops.slice(0, -1), last] as MathJsonExpression, direction];
}
