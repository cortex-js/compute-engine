import type {
  LatexDictionary,
  Parser,
  Serializer,
  Terminator,
} from '../types.js';
import { COMPARISON_PRECEDENCE, MULTIPLICATION_PRECEDENCE } from '../types.js';

import {
  operand,
  operands,
  operator,
  getSequence,
  dictionaryFromExpression,
  machineValue,
  isEmptySequence,
  stringValue,
  symbol,
} from '../../../math-json/utils.js';
import {
  MathJsonExpression,
  MathJsonSymbol,
} from '../../../math-json/types.js';
import { joinLatex } from '../tokenizer.js';
import {
  contentCommand,
  decoration,
  spacingCommand,
} from '../decoration-handlers.js';
import {
  derivativeOperandCondition,
  parseDerivativeOperand,
} from './definitions-arithmetic.js';
import {
  PIPE_TOPIC_MARKER,
  derivativeAt,
  derivativeOrder,
  parseTextRun,
} from './definitions-core.js';

// TeX dimension units (each letter is a separate token from the tokenizer)
const TEX_UNITS = [
  'pt',
  'em',
  'mu',
  'ex',
  'mm',
  'cm',
  'in',
  'bp',
  'sp',
  'dd',
  'cc',
  'pc',
  'nc',
  'nd',
];

/** Skip an inline TeX dimension (e.g., `3mu`, `-5pt`, `0.5em`).
 *  Used to consume arguments of `\hskip` and `\kern`.
 *  Each character is a separate token from the tokenizer. */
function skipTexDimension(parser: Parser): void {
  parser.skipSpace();
  // Skip optional sign
  if (parser.peek === '-' || parser.peek === '+') parser.nextToken();
  // Skip digits and decimal point
  while (/^[\d.]$/.test(parser.peek)) parser.nextToken();
  // Try to match a known two-letter TeX unit
  // Peek at the next two tokens to see if they form a known unit
  for (const unit of TEX_UNITS) {
    if (parser.matchAll([...unit])) return;
  }
}

function parseSingleArg(cmd: string): (parser: Parser) => MathJsonExpression {
  return (parser) => {
    const arg = parser.parseGroup();
    return arg === null ? [cmd] : [cmd, arg];
  };
}

/** Build a dictionary entry for a LaTeX command that takes a single braced
 *  argument and maps to a MathJSON decoration operator (accents, over/under
 *  arrows and braces), e.g. `\hat{x}` ↔ `["OverHat", x]`. Defining parse and
 *  serialize together keeps the two directions symmetric: without an explicit
 *  serializer these fall back to function-call notation (`\hat(x)`), which does
 *  not round-trip. */
function singleArgCommand(
  name: MathJsonSymbol,
  cmd: string
): LatexDictionary[number] {
  return {
    name,
    latexTrigger: [cmd],
    parse: parseSingleArg(name),
    serialize: singleArgSerializer(cmd),
  };
}

/** The serializer of a LaTeX command that takes a single braced argument:
 * `cmd{arg}`, or the bare command when the operator has no operand. Shared
 * by the decorations above and by every operator that prints as such a
 * command under another name (`Conjugate`, `definitions-complex.ts`). */
export function singleArgSerializer(
  cmd: string
): (serializer: Serializer, expr: MathJsonExpression) => string {
  return (serializer, expr) => {
    const arg = operand(expr, 1);
    if (arg === null) return cmd;
    return `${cmd}{${serializer.serialize(arg)}}`;
  };
}

// ---------------------------------------------------------------------------
// Geometry notation as inert heads.
//
// Euclidean-geometry notation (`\angle`, `\triangle`, `\square`, `\perp`,
// `\parallel`, `\widehat`, `\overparen`) is transcribed faithfully into inert
// "shell" heads — parsed and serialized, but never evaluated (the library
// declarations in `library/core.ts` have no `evaluate` handler). CE takes no
// position on geometry semantics; the structural parse is for consumers that
// render figures. This vocabulary came from the MathNet parser corpus.
// ---------------------------------------------------------------------------

/** Parse a geometry *mark* — a prefix command (`\angle`, `\triangle`,
 *  `\square`) followed by a run of point labels, e.g. `\angle ABC`,
 *  `\triangle A B C`, `\angle A_1C_1B_1`. The immediately-following
 *  juxtaposition is captured and spread into separate operands so consumers
 *  get `["Angle", "A", "B", "C"]` (source order preserved). Capture stops at
 *  relational/arithmetic operators, so `\angle ABC = 90` yields
 *  `Equal(Angle(A,B,C), 90)` and `\angle A + \angle B` splits at `+`. When no
 *  label run follows (e.g. `\angle(\alpha,\beta)`), the single following
 *  expression is wrapped instead: `["Angle", expr]`. With nothing following,
 *  the `bare` fallback (or a zero-argument head) is returned. */
function parseGeometryMark(
  name: MathJsonSymbol,
  bare?: MathJsonExpression
): (parser: Parser, until?: Readonly<Terminator>) => MathJsonExpression | null {
  return (parser, until) => {
    // Capture the following juxtaposition (InvisibleOperator precedence 650)
    // but stop before additive/relational operators (< 390).
    const arg = parser.parseExpression({
      ...(until ?? {}),
      minPrec: MULTIPLICATION_PRECEDENCE,
    });
    if (arg === null || isEmptySequence(arg)) return bare ?? [name];
    const op = operator(arg);
    if (op === 'InvisibleOperator' || op === 'Multiply')
      return [name, ...operands(arg)];
    return [name, arg];
  };
}

/** Serialize a geometry mark head back to its prefix command, e.g.
 *  `Angle(A,B,C)` → `\angle ABC`. Point labels are concatenated (matching the
 *  parse), so the result round-trips through `parseGeometryMark`. */
function serializeGeometryMark(
  cmd: string
): (serializer: Serializer, expr: MathJsonExpression) => string {
  return (serializer, expr) => {
    const args = operands(expr);
    if (args.length === 0) return cmd;
    return cmd + ' ' + args.map((x) => serializer.serialize(x)).join('');
  };
}

/** Parse a geometry *accent* — a command taking a single braced argument
 *  (`\widehat{ABC}`, `\overparen{BC}`). Like the marks, a multi-letter argument
 *  is spread into separate operands: `\widehat{ABC}` → `["Arc","A","B","C"]`,
 *  while `\widehat{a}` → `["Arc","a"]`. */
function parseGeometryAccent(
  name: MathJsonSymbol
): (parser: Parser) => MathJsonExpression {
  return (parser) => {
    const arg = parser.parseGroup() ?? parser.parseToken();
    if (arg === null || isEmptySequence(arg)) return [name];
    const op = operator(arg);
    if (op === 'InvisibleOperator' || op === 'Multiply')
      return [name, ...operands(arg)];
    return [name, arg];
  };
}

/** Serialize a geometry accent head, e.g. `Arc(A,B,C)` → `\widehat{ABC}`. */
function serializeGeometryAccent(
  cmd: string
): (serializer: Serializer, expr: MathJsonExpression) => string {
  return (serializer, expr) => {
    const args = operands(expr);
    return cmd + '{' + args.map((x) => serializer.serialize(x)).join('') + '}';
  };
}

/** A dictionary entry for an arrow accent over a run of point labels,
 *  `\vec{AB}` ↔ `["OverVector", "A", "B"]`. As for the geometry accents, a
 *  juxtaposition of symbols in the argument is spread into the operands;
 *  only symbols spread, so `\vec{2x}` stays `["OverVector", 2x]` and
 *  `\vec{x}` is `["OverVector", "x"]`. A single operand that is a product of
 *  symbols is written in parentheses, `\vec{(ab)}`, so that it reads back as
 *  one operand. */
function pointRunCommand(
  name: MathJsonSymbol,
  cmd: string
): LatexDictionary[number] {
  return {
    name,
    latexTrigger: [cmd],
    parse: (parser: Parser): MathJsonExpression => {
      const arg = parser.parseGroup();
      if (arg === null) return [name];
      if (isSymbolRun(arg, 'InvisibleOperator'))
        return [name, ...operands(arg)];
      return [name, arg];
    },
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const args = operands(expr);
      if (args.length === 0) return cmd;
      if (args.length === 1) {
        const arg = args[0];
        const body = serializer.serialize(arg);
        return isSymbolRun(arg, 'InvisibleOperator') ||
          isSymbolRun(arg, 'Multiply')
          ? `${cmd}{(${body})}`
          : `${cmd}{${body}}`;
      }
      return `${cmd}{${joinLatex(args.map((x) => serializer.serialize(x)))}}`;
    },
  };
}

/** True if `expr` is a call of `op` with two or more operands, each a
 *  symbol. */
function isSymbolRun(expr: MathJsonExpression, op: string): boolean {
  if (operator(expr) !== op) return false;
  const args = operands(expr);
  return args.length > 1 && args.every((x) => symbol(x) !== null);
}

/** Serialize `Prescript(base, sub, sup)` as `{{}_{sub}^{sup}base}`, with no
 *  script for a `Nothing` operand. The outer braces make it one operand
 *  wherever it is written: after an operand, `{}_{p}` is a subscript of that
 *  operand (`a{}_{p}x` is `a_p·x`), and a superscript after the base would
 *  belong to the base. */
function serializePrescript(
  serializer: Serializer,
  expr: MathJsonExpression
): string {
  const base = operand(expr, 1);
  const script = (x: MathJsonExpression | null, mark: string): string =>
    x === null || symbol(x) === 'Nothing'
      ? ''
      : `${mark}{${serializer.serialize(x)}}`;
  const sub = script(operand(expr, 2), '_');
  const sup = script(operand(expr, 3), '^');
  return `{{}${sub}${sup}${serializer.wrapShort(base)}}`;
}

/** Parse a LaTeX "switch" command that sets a math style for everything
 *  following it in the current group (e.g. `{\displaystyle x+y}`). */
function parseMathStyleSwitch(
  mathStyle: string
): (parser: Parser, until?: Readonly<Terminator>) => MathJsonExpression {
  return (parser, until) => {
    // The body ends where the expression that holds the switch ends: in
    // `x \displaystyle y + 1` it is `y`, not `y + 1`.
    const body = parser.parseExpression(until);
    if (body !== null && !isEmptySequence(body))
      return ['Annotated', body, { dict: { mathStyle } }];
    return 'Nothing';
  };
}

/** Parse a LaTeX "switch" command that sets a font size for everything
 *  following it in the current group (e.g. `{\large x+y}`). */
function parseSizeSwitch(
  size: number
): (parser: Parser, until?: Readonly<Terminator>) => MathJsonExpression {
  return (parser, until) => {
    // The body ends where the expression that holds the switch ends, as for
    // a math style switch.
    const body = parser.parseExpression(until);
    if (body !== null && !isEmptySequence(body))
      return ['Annotated', body, { dict: { size } }];
    return 'Nothing';
  };
}

export const DEFINITIONS_OTHERS: LatexDictionary = [
  {
    name: 'Overscript',
    latexTrigger: ['\\overset'],
    kind: 'infix',
    precedence: 700, // @todo: not in MathML
  },
  {
    name: 'Underscript',
    latexTrigger: ['\\underset'],
    kind: 'infix',
    precedence: 700, // @todo: not in MathML
  },
  // Note: the C-style `++`/`--` increment/decrement operators (`Increment`,
  // `Decrement`, `PreIncrement`, `PreDecrement`) used to be parsed here, but in
  // a mathematical context `--` and `++` are far more naturally read as double
  // negation / repeated unary plus. Parsing `x--y` as `Decrement` also broke
  // serializer round-trips: `Subtract(x, Negate(y))` serializes to `x--y`,
  // which used to re-parse as `Multiply(y, Decrement(x))`. With these entries
  // removed, `--` falls through to the arithmetic `-` operators, so `x--y`
  // parses as `x-(-y)` = `x+y` and `--x` as `-(-x)` = `x`. (The `PreIncrement`
  // / `PreDecrement` operator definitions remain in the arithmetic library for
  // programmatic use; they simply no longer have a `++`/`--` LaTeX trigger.)
  {
    name: 'Ring', // Aka 'Composition', i.e. function composition
    latexTrigger: ['\\circ'],
    kind: 'infix',
    precedence: 265, // @todo: MathML is 950
    // @todo: check lhs and rhs are functions
  },
  {
    name: 'StringJoin', // @todo From Mathematica...?
    latexTrigger: ['\\lt', '\\gt'],
    kind: 'infix',
    precedence: 780,
  },
  {
    name: 'Starstar',

    latexTrigger: ['\\star', '\\star'],
    kind: 'infix',
    precedence: 780,
  },
  {
    // Partial-derivative notation using the ∂ symbol. Both the Euler form
    // `∂_x f(x)` and the Leibniz form `∂f/∂x` (assembled by `parseFraction`)
    // canonicalize to the `D` operator. `PartialDerivative` is retained only as
    // a transient parse marker for the Leibniz pieces — `['PartialDerivative',
    // fnOrVar, degree]` — and is never emitted as a result.
    name: 'PartialDerivative',
    latexTrigger: ['\\partial'],
    kind: 'prefix',
    parse: (parser: Parser, until?: Readonly<Terminator>) => {
      let done = false;
      let sup: MathJsonExpression | null = 'Nothing';
      let sub: MathJsonExpression | null = 'Nothing';
      while (!done) {
        parser.skipSpace();
        if (parser.match('_')) {
          sub = parser.parseGroup() ?? parser.parseToken();
        } else if (parser.match('^')) {
          sup = parser.parseGroup() ?? parser.parseToken();
        } else {
          done = true;
        }
      }
      if (sub === null || sup === null) return null;

      // A variable spelled as a subscript on an indexed collection (`n_{0}`
      // when `n` is a list) in a subscript (`∂_{n_{0}}`) is the new name
      // `n_0`, not the element `At(n, 0)`, also in the operand.
      const binderName = (v: MathJsonExpression) => parser.binderSymbol(v) ?? v;
      // The term after a bare `∂`. With `n` a list, the symbol parser reads
      // only the `n` of `∂n_{0}`: the subscript is then read as an index, as
      // elsewhere, and the marker keeps the element access `At(n, 0)`. A
      // marker in a numerator gives the differentiand, which is that element.
      // `parseFraction()` reads a marker in a denominator as a variable, and
      // gives it the joined name `n_0` (see `Parser.binderSymbol()`).
      //
      // With `first`, the term right after the `\partial` that started the
      // marker: a call that an entry of the dictionary reads
      // (`\operatorname{Li}_{n}(z)`, `\operatorname{erf}(z)`, see
      // `Parser._atFunctionCall()`) is not a variable, because the symbol
      // parser would read its name as a symbol (`Li_n`) before the entry is
      // tried. The term is then left to the group parser, which reads it as
      // an ordinary expression after the marker (`PolyLog(n, z)`), as the
      // differentiand of a `\mathrm{d}` numerator is read. A name with no
      // call (`\mathrm{tr}`, `\mathrm{e}`) stays a variable, as does every
      // later term of a chain (`\partial x\,\partial \mathrm{max}`): a chain
      // is a denominator, whose terms are variables.
      const parseVariable = (first: boolean): MathJsonExpression | null => {
        const group = parser.parseGroup();
        if (group !== null) return group;
        if (first && parser._atFunctionCall?.() === true) return null;
        const id = parser.parseSymbol();
        if (typeof id !== 'string') return id;
        const start = parser.index;
        if ((parser._takeDeclinedSubscriptJoin?.(id) ?? null) === null)
          return id;
        parser.index = start;
        const at = parser.parsePostfixOperator(id);
        if (at !== null) return at;
        parser.index = start;
        return id;
      };

      // Euler notation with an explicit subscript variable, e.g. `∂_x f(x)`,
      // `∂_{x,y} f`, or `∂_x^2 f` — a complete derivative → `D`.
      if (sub !== 'Nothing') {
        const seq = getSequence(sub);
        const vars = (seq ?? [sub]).map(binderName);
        parser.skipSpace();
        // A braced operand is the operand (`∂_x {x^2}`, `∂_x {f}(x)`). Any
        // other operand has the extent of the operand of a Leibniz
        // derivative (see `parseDerivativeOperand()`): `∂_x \sin(x)` is
        // `D(sin(x), x)` and `∂_x x^2` is `D(x^2, x)`. Before, only a name
        // was read, so `∂_x \sin(x)` was `D(Nothing, x)·sin(x)`.
        let rhs: MathJsonExpression | null = parser.parseGroup();
        if (rhs !== null) {
          if (!isEmptySequence(rhs)) {
            const args = parser.parseArguments();
            if (args) rhs = [rhs as MathJsonSymbol, ...args];
          }
        } else if (
          parser.atTerminator({
            minPrec: 0,
            condition: derivativeOperandCondition(until),
          })
        )
          rhs = 'Nothing';
        else rhs = parseDerivativeOperand(parser, until);
        const names = new Set(
          vars.filter((v): v is string => typeof v === 'string')
        );
        rhs = parser.rebindSubscripts(rhs, names) ?? rhs;
        // A superscript is the order of a single variable: ∂_x^2 f is
        // D(f, x, x), and ∂_x^n f is D(f, {x, n}) (see `derivativeOrder()`).
        const expanded: MathJsonExpression[] =
          vars.length === 1 && sup !== 'Nothing'
            ? derivativeOrder(vars[0], sup)
            : [...vars];
        return derivativeAt(parser, rhs, expanded);
      }

      // Bare ∂ (a Leibniz numerator or denominator piece). Greedily absorb a
      // chain of ∂-terms in the same group, so a denominator like `∂x ∂y` or
      // `∂x²` is captured by this single marker rather than tripping the group
      // parser on the following prefix `∂`. Each term contributes a variable
      // (a `∂xⁿ` exponent is its order, see `derivativeOrder()`). The
      // numerator forms `∂f` and bare `∂` yield a single item, left for
      // `parseFraction` to interpret.
      //
      // A single term keeps its exponent as written (`∂f^3` is the marker of
      // `f^3`): in a numerator, the exponent is part of the differentiand,
      // and `parseFraction` reads the exponent of a single denominator term
      // as its order (`∂x^2` is `x, x`).
      const items: MathJsonExpression[] = [];
      const terms: {
        v: MathJsonExpression;
        order: MathJsonExpression | null;
        written: MathJsonExpression;
      }[] = [];
      const grabItem = (first: boolean) => {
        parser.skipSpace();
        // A term of a chain can put its order on the `\partial`
        // (`\partial x\,\partial^2 y`) instead of on the variable
        // (`\partial y^2`). Both spellings are the order of the variable.
        let order: MathJsonExpression | null = null;
        if (parser.match('^')) {
          order = parser.parseGroup() ?? parser.parseToken();
          parser.skipSpace();
        }
        let v: MathJsonExpression = parseVariable(first) ?? 'Nothing';
        let written = v;
        if (order === null) {
          if (operator(v) === 'Power') {
            order = operand(v, 2);
            v = operand(v, 1) ?? v;
          } else if (parser.match('^')) {
            order = parser.parseGroup() ?? parser.parseToken();
            if (order !== null) written = ['Power', v, order];
          }
        }
        terms.push({ v, order, written });
      };
      const termVariables = () =>
        terms.flatMap(({ v, order }) =>
          order === null ? [v] : derivativeOrder(v, order)
        );
      // Skip the space between two terms of a chain and consume the
      // `\partial` of the next term. When no `\partial` follows, the index is
      // restored, so a space after the last term stays in the input.
      // `skipVisualSpace()` does nothing when the `skipSpace` option is off,
      // so `skipSpace()` is called first: it always skips `{}`.
      const matchNextTerm = (): boolean => {
        const start = parser.index;
        parser.skipSpace();
        parser.skipVisualSpace();
        if (parser.match('\\partial')) return true;
        parser.index = start;
        return false;
      };

      // `∂^n` with a degree and no subscript is either the numerator of a
      // Leibniz derivative (`\frac{\partial^2 f}{\partial x\,\partial y}`),
      // or a denominator term that repeats its variable `n` times
      // (`\frac{\partial^3 f}{\partial^2 x\,\partial y}`).
      //
      // When another `\partial` follows the first term, this is a
      // denominator chain: the degree is the order of the first variable
      // (see `derivativeOrder()`), and the rest of the chain is absorbed
      // below.
      //
      // Otherwise the term after `∂^n` is NOT captured here: the group
      // parser reads it as an ordinary expression after the marker. In a
      // numerator, `parseFraction` takes the factors that follow the marker
      // as the differentiand; in a denominator (`\partial^2 x` alone), it
      // takes the factor that follows the marker as the variable, repeated
      // `n` times. Capturing a numerator term with the denominator rules
      // would read a superscript as a repeat count, so `\partial^2 x^3`
      // would lose the exponent `3`.
      if (sup !== 'Nothing') {
        const start = parser.index;
        parser.skipSpace();
        const first = parseVariable(true);
        if (first === null || !matchNextTerm()) {
          parser.index = start;
          return ['PartialDerivative', 'Nothing', sup] as MathJsonExpression;
        }
        items.push(...derivativeOrder(first, sup));
        // `matchNextTerm()` has consumed the `\partial` of the second term.
        do grabItem(false);
        while (matchNextTerm());
        items.push(...termVariables());
      } else {
        grabItem(true);
        while (matchNextTerm()) grabItem(false);
        if (terms.length === 1) items.push(terms[0].written);
        else items.push(...termVariables());
      }
      // A marker with no degree (`\partial f`) has no degree operand, and
      // a marker with no variable (`2\partial`) has no variable operand: a
      // `Nothing` there would be kept as an operand.
      const degree = sup === 'Nothing' ? [] : [sup];
      const variables = items.filter((x) => x !== 'Nothing');
      if (variables.length === 0)
        return ['PartialDerivative', ...degree] as MathJsonExpression;
      if (variables.length === 1)
        return [
          'PartialDerivative',
          variables[0],
          ...degree,
        ] as MathJsonExpression;
      return [
        'PartialDerivative',
        ['List', ...variables],
        ...degree,
      ] as MathJsonExpression;
    },
    precedence: 740,
  },
  // `\overline{…}` parses as the complex conjugate (`Conjugate`,
  // `definitions-complex.ts`). `OverBar` stays a serializable decoration for
  // an expression built as MathJSON.
  { name: 'OverBar', serialize: singleArgSerializer('\\overline') },
  singleArgCommand('UnderBar', '\\underline'),
  pointRunCommand('OverVector', '\\vec'),
  singleArgCommand('OverTilde', '\\tilde'),
  singleArgCommand('OverHat', '\\hat'),
  pointRunCommand('OverRightArrow', '\\overrightarrow'),
  pointRunCommand('OverLeftArrow', '\\overleftarrow'),
  singleArgCommand('OverRightDoubleArrow', '\\Overrightarrow'),
  singleArgCommand('OverLeftHarpoon', '\\overleftharpoon'),
  singleArgCommand('OverRightHarpoon', '\\overrightharpoon'),
  pointRunCommand('OverLeftRightArrow', '\\overleftrightarrow'),
  singleArgCommand('OverBrace', '\\overbrace'),
  singleArgCommand('UnderBrace', '\\underbrace'),
  singleArgCommand('OverLineSegment', '\\overlinesegment'),
  singleArgCommand('OverGroup', '\\overgroup'),

  {
    latexTrigger: ['\\textcolor'],
    parse: (parser: Parser): MathJsonExpression => {
      const pos = parser.index;
      const color = parser.parseStringGroup();
      const body = parser.parseGroup();
      if (color !== null) {
        if (body !== null) return ['Annotated', body, { dict: { color } }];
        return 'Nothing';
      }
      // We had an opening `\textcolor` but no closing `}`
      // We return the `\textcolor` command as a string
      parser.index = pos;
      return 'Nothing';
    },
  },
  {
    latexTrigger: ['\\colorbox'],
    parse: (parser: Parser): MathJsonExpression => {
      const pos = parser.index;
      const backgroundColor = parser.parseStringGroup();
      const body = parser.parseGroup();
      if (backgroundColor !== null) {
        if (body !== null)
          return ['Annotated', body, { dict: { backgroundColor } }];
        return 'Nothing';
      }
      parser.index = pos;
      return 'Nothing';
    },
  },
  {
    latexTrigger: ['\\boxed'],
    parse: (parser: Parser): MathJsonExpression => {
      const body = parser.parseGroup();
      if (body !== null) return ['Annotated', body, { dict: { border: true } }];
      return 'Nothing';
    },
  },
  //
  // `\cancel{x}` / `\bcancel{x}` / `\xcancel{x}` (cancel.sty): strike-through
  // decorations used to show a term being cancelled. There is no semantic
  // content to preserve, so unwrap to the body: `\cancel{72}` → `72`,
  // `\frac{4 \cdot \cancel{3}}{\cancel{3} \cdot 2}` reads as `\frac{4·3}{3·2}`.
  //
  ...['\\cancel', '\\bcancel', '\\xcancel'].map((trigger) => ({
    latexTrigger: [trigger],
    parse: (parser: Parser): MathJsonExpression => {
      const body = parser.parseGroup();
      return body ?? 'Nothing';
    },
  })),
  //
  // `\cancelto{target}{expr}` (cancel.sty): shows `expr` being replaced by
  // `target` (e.g. borrow/carry arithmetic `\cancelto{4}{8}` means the 8
  // became a 4). Parse to the *target* value — the corpus uses the target as
  // the resulting term: `\frac{\cancelto{4}{8}x}{\cancelto{3}{6}}` → `4x/3`.
  //
  {
    latexTrigger: ['\\cancelto'],
    parse: (parser: Parser): MathJsonExpression => {
      const target = parser.parseGroup();
      // Consume (and discard) the cancelled expression, the second argument.
      parser.parseGroup();
      return target ?? 'Nothing';
    },
  },
  //
  // Text-styling commands: parse the argument as a text run (like `\text`)
  // and wrap it in an `Annotated` expression carrying the style dictionary.
  // The `Annotated` serializer (below) re-emits these from the dict keys.
  // Note: the same commands are also handled *inside* a text run by
  // `parseTextRun`; these entries handle them at the top level (math mode).
  //
  {
    latexTrigger: ['\\textbf'],
    parse: (parser: Parser) => parseTextRun(parser, { fontWeight: 'bold' }),
  },
  {
    latexTrigger: ['\\textit'],
    parse: (parser: Parser) => parseTextRun(parser, { fontStyle: 'italic' }),
  },
  {
    latexTrigger: ['\\emph'],
    parse: (parser: Parser) => parseTextRun(parser, { fontStyle: 'italic' }),
  },
  {
    latexTrigger: ['\\textup'],
    parse: (parser: Parser) => parseTextRun(parser, { fontStyle: 'normal' }),
  },
  {
    latexTrigger: ['\\texttt'],
    parse: (parser: Parser) =>
      parseTextRun(parser, { fontFamily: 'monospace' }),
  },
  {
    latexTrigger: ['\\textsf'],
    parse: (parser: Parser) =>
      parseTextRun(parser, { fontFamily: 'sans-serif' }),
  },
  {
    // Plain text run, no styling annotation (same result as `\text{…}`)
    latexTrigger: ['\\textrm'],
    parse: (parser: Parser) => parseTextRun(parser),
  },
  {
    latexTrigger: ['\\mbox'],
    parse: (parser: Parser) => parseTextRun(parser),
  },
  {
    latexTrigger: ['\\displaystyle'],
    parse: decoration(contentCommand(parseMathStyleSwitch('normal'))),
  },
  {
    latexTrigger: ['\\textstyle'],
    parse: decoration(contentCommand(parseMathStyleSwitch('compact'))),
  },
  {
    latexTrigger: ['\\scriptstyle'],
    parse: decoration(contentCommand(parseMathStyleSwitch('script'))),
  },
  {
    latexTrigger: ['\\scriptscriptstyle'],
    parse: decoration(contentCommand(parseMathStyleSwitch('scriptscript'))),
  },
  {
    latexTrigger: ['\\color'],
    parse: decoration(
      contentCommand(
        (parser: Parser, until?: Readonly<Terminator>): MathJsonExpression => {
          const color = parser.parseStringGroup();
          if (color !== null) {
            const body = parser.parseExpression(until);
            if (body !== null && !isEmptySequence(body))
              return ['Annotated', body, { dict: { color } }];
          }
          return 'Nothing';
        }
      )
    ),
  },

  {
    latexTrigger: ['\\tiny'],
    parse: decoration(contentCommand(parseSizeSwitch(1))),
  },
  {
    latexTrigger: ['\\scriptsize'],
    parse: decoration(contentCommand(parseSizeSwitch(2))),
  },
  {
    latexTrigger: ['\\footnotesize'],
    parse: decoration(contentCommand(parseSizeSwitch(3))),
  },
  {
    latexTrigger: ['\\small'],
    parse: decoration(contentCommand(parseSizeSwitch(4))),
  },
  {
    latexTrigger: ['\\normalsize'],
    parse: decoration(contentCommand(parseSizeSwitch(5))),
  },
  {
    latexTrigger: ['\\large'],
    parse: decoration(contentCommand(parseSizeSwitch(6))),
  },
  {
    latexTrigger: ['\\Large'],
    parse: decoration(contentCommand(parseSizeSwitch(7))),
  },
  {
    latexTrigger: ['\\LARGE'],
    parse: decoration(contentCommand(parseSizeSwitch(8))),
  },
  {
    latexTrigger: ['\\huge'],
    parse: decoration(contentCommand(parseSizeSwitch(9))),
  },
  {
    latexTrigger: ['\\Huge'],
    parse: decoration(contentCommand(parseSizeSwitch(10))),
  },

  {
    name: 'Annotated',
    serialize: (serializer, expr): string => {
      let result = serializer.serialize(operand(expr, 1));

      const dict = dictionaryFromExpression(operand(expr, 2));
      if (dict === null || dict === undefined) return result;

      // A value of the operator form `["Dictionary", ["KeyValuePair", …]]`,
      // which a held `Annotated` keeps, is a MathJSON string with its quotes
      // (`'blue'`); a value of the `{dict: …}` form is the bare JS string.
      const style = (key: string): string | undefined => {
        const v = dict.dict[key];
        if (typeof v !== 'string') return undefined;
        return stringValue(v) ?? v;
      };
      const mathStyle = style('mathStyle');
      const fontFamily = style('fontFamily');
      const fontWeight = style('fontWeight');
      const fontStyle = style('fontStyle');
      const color = style('color');
      const backgroundColor = style('backgroundColor');

      // Text-family styling commands (`\textbf`, `\textit`, `\texttt`, …) are
      // themselves text-mode wrappers, so a plain-string body should be
      // emitted as raw text, not re-wrapped in `\text{…}` — otherwise
      // `\textbf{abc}` would serialize to `\textbf{\text{abc}}` (which does not
      // round-trip through `parseTextRun`).
      const rawText = stringValue(operand(expr, 1));
      if (
        rawText !== null &&
        (fontFamily === 'monospace' ||
          fontFamily === 'sans-serif' ||
          fontWeight === 'bold' ||
          fontStyle === 'italic' ||
          fontStyle === 'normal')
      )
        result = rawText;

      //
      // Display: "math style"
      //
      if (mathStyle === 'normal')
        result = joinLatex(['{\\displaystyle', result, '}']);
      else if (mathStyle === 'compact')
        result = joinLatex(['{\\textstyle', result, '}']);
      else if (mathStyle === 'script')
        result = joinLatex(['{\\scriptstyle', result, '}']);
      else if (mathStyle === 'scriptscript')
        result = joinLatex(['{\\scriptscriptstyle', result, '}']);

      //
      // Font Size
      //
      const v = dict.dict.size as number;
      if (v !== null && v >= 1 && v <= 10) {
        result = joinLatex([
          '{',
          {
            1: '\\tiny',
            2: '\\scriptsize',
            3: '\\footnotesize',
            4: '\\small',
            5: '\\normalsize',
            6: '\\large',
            7: '\\Large',
            8: '\\LARGE',
            9: '\\huge',
            10: '\\Huge',
          }[v]!,
          result,
          '}',
        ]);
      }

      //
      // Font family
      //
      if (fontFamily === 'monospace')
        result = joinLatex(['\\texttt{', result, '}']);
      else if (fontFamily === 'sans-serif')
        result = joinLatex(['\\textsf{', result, '}']);

      if (fontWeight === 'bold') result = joinLatex(['\\textbf{', result, '}']);

      if (fontStyle === 'italic')
        result = joinLatex(['\\textit{', result, '}']);
      else if (fontStyle === 'normal')
        result = joinLatex(['\\textup{', result, '}']);

      //
      // Color
      //
      if (color) result = joinLatex(['\\textcolor{', color, '}{', result, '}']);

      //
      // Background Color
      //
      if (backgroundColor)
        result = joinLatex(['\\colorbox{', backgroundColor, '}{', result, '}']);

      //
      // Border
      //
      // The flag is read in either encoding: the LaTeX parser and a
      // canonicalized `Dictionary` both yield the JS boolean, but a host may
      // write the `True` symbol, which `dictionaryFromExpression` flattens to
      // the string `'True'`.
      if (dict.dict.border === true || dict.dict.border === 'True')
        result = joinLatex(['\\boxed{', result, '}']);

      //
      // Annotation
      //

      return result;
    },
  },
  {
    latexTrigger: ['\\!'],
    parse: () => ['HorizontalSpacing', -3] as MathJsonExpression,
  },
  {
    latexTrigger: ['\\ '],
    parse: () => ['HorizontalSpacing', 6] as MathJsonExpression,
  },
  {
    latexTrigger: ['\\:'],
    parse: () => ['HorizontalSpacing', 4] as MathJsonExpression,
  },
  {
    latexTrigger: ['\\enskip'],
    parse: () => ['HorizontalSpacing', 9] as MathJsonExpression,
  },
  {
    latexTrigger: ['\\quad'],
    parse: () => ['HorizontalSpacing', 18] as MathJsonExpression,
  },
  {
    latexTrigger: ['\\qquad'],
    parse: () => ['HorizontalSpacing', 36] as MathJsonExpression,
  },
  {
    latexTrigger: ['\\,'],
    parse: () => ['HorizontalSpacing', 3] as MathJsonExpression,
  },
  {
    latexTrigger: ['\\;'],
    parse: () => ['HorizontalSpacing', 5] as MathJsonExpression,
  },
  {
    latexTrigger: ['\\enspace'],
    parse: () => ['HorizontalSpacing', 9] as MathJsonExpression,
  },
  {
    latexTrigger: ['\\hspace'],
    parse: (parser: Parser): MathJsonExpression => {
      if (parser.peek === '*') parser.nextToken();
      parser.parseStringGroup(); // consume the braced dimension argument
      return ['HorizontalSpacing', 0];
    },
  },
  {
    // `\rule[raise]{width}{height}` draws a filled rectangle, or a strut
    // when the width is zero. It is typesetting, as `\hspace`: each argument
    // is a TeX length (`0.4pt`, `\linewidth`), read as text and dropped.
    // `skipVisualSpace()` skips the command the same way while this handler
    // is its active entry.
    latexTrigger: ['\\rule'],
    parse: spacingCommand((parser: Parser): MathJsonExpression => {
      parser.parseStringGroup(true); // the optional raise
      parser.parseStringGroup(); // the width
      parser.parseStringGroup(); // the height
      return ['HorizontalSpacing', 0];
    }),
  },
  {
    latexTrigger: ['\\hskip'],
    parse: (parser: Parser): MathJsonExpression => {
      skipTexDimension(parser);
      return ['HorizontalSpacing', 0];
    },
  },
  {
    latexTrigger: ['\\kern'],
    parse: (parser: Parser): MathJsonExpression => {
      skipTexDimension(parser);
      return ['HorizontalSpacing', 0];
    },
  },
  {
    latexTrigger: ['\\phantom'],
    parse: decoration((parser: Parser) => {
      parser.parseGroup();
      return 'Nothing';
    }),
  },
  {
    latexTrigger: ['\\vphantom'],
    parse: decoration((parser: Parser) => {
      parser.parseGroup();
      return 'Nothing';
    }),
  },
  {
    latexTrigger: ['\\hphantom'],
    parse: decoration((parser: Parser) => {
      parser.parseGroup();
      return 'Nothing';
    }),
  },
  {
    latexTrigger: ['\\placeholder'],
    parse: contentCommand((parser: Parser) => {
      // The option (`[b]`, `[t]`, an identifier) is text, not math: reading
      // it as math reported an undeclared symbol `b`.
      parser.parseStringGroup(true);
      return parser.parseGroup() ?? 'Nothing';
    }),
  },
  {
    // `\smash{x}` shows `x` with a height and a depth of zero: the content is
    // part of the math, unlike the content of `\phantom`.
    latexTrigger: ['\\smash'],
    parse: contentCommand((parser: Parser) => {
      // The option (`[b]`, `[t]`, an identifier) is text, not math: reading
      // it as math reported an undeclared symbol `b`.
      parser.parseStringGroup(true);
      return parser.parseGroup() ?? 'Nothing';
    }),
  },
  {
    latexTrigger: ['\\strut'],
    parse: decoration((_parser: Parser) => 'Nothing'),
  },
  {
    latexTrigger: ['\\mathstrut'],
    parse: decoration((_parser: Parser) => 'Nothing'),
  },
  {
    name: 'HorizontalSpacing',
    // The `HorizontalSpacing` function has two forms
    // `["HorizontalSpacing", number]` -> indicate a space of mu units
    // `["HorizontalSpacing", expr, 'op'|'bin'|rel]` -> indicate a spacing around and expression, i.e. `\mathbin{x}`, etc...
    serialize: (serializer, expr): string => {
      if (operand(expr, 2) !== null) {
        const cls = stringValue(operand(expr, 2));
        const inner = serializer.serialize(operand(expr, 1));
        if (cls === 'bin') return `\\mathbin{${inner}}`;
        if (cls === 'op') return `\\mathop{${inner}}`;
        if (cls === 'rel') return `\\mathrel{${inner}}`;
        if (cls === 'ord') return `\\mathord{${inner}}`;
        if (cls === 'open') return `\\mathopen{${inner}}`;
        if (cls === 'close') return `\\mathclose{${inner}}`;
        if (cls === 'punct') return `\\mathpunct{${inner}}`;
        if (cls === 'inner') return `\\mathinner{${inner}}`;
        return inner;
      }

      const v = machineValue(operand(expr, 1));
      if (v === null) return '';
      return (
        {
          '-3': '\\!',
          6: '\\ ',
          3: '\\,',
          4: '\\:',
          5: '\\;',
          9: '\\enspace',
          18: '\\quad',
          36: '\\qquad',
        }[v] ?? ''
      );
    },
  },
  // if (
  //   [
  //     '\\!',
  //     '\\:',
  //     '\\enskip',
  //     '\\quad',
  //     '\\,',
  //     '\\;',
  //     '\\enspace',
  //     '\\qquad',
  //     '\\selectfont',
  //   ].includes(token)
  // ) {
  //   return 'skip';
  // }

  // {
  //     name: '',
  //     trigger: '\\mathring',
  // },
  // {
  //     name: '',
  //     trigger: '\\check',
  // },

  // ---------------------------------------------------------------------------
  // Function-style aliases for collection / random operators that some
  // notations write in lowercase (e.g. `\operatorname{shuffle}(L)`).
  // The capitalized library entries already exist; these are pure parse
  // aliases so the lowercase names don't land in `unsupported-operator`.
  // ---------------------------------------------------------------------------
  { latexTrigger: '\\operatorname{count}', kind: 'function', parse: 'Length' },
  { latexTrigger: '\\operatorname{length}', kind: 'function', parse: 'Length' },
  // `nCr(n, r)` = binomial coefficient (Desmos/spreadsheet notation).
  { latexTrigger: '\\operatorname{nCr}', kind: 'function', parse: 'Choose' },
  // `nPr(n, r)` = number of r-permutations of n = n!/(n−r)!. CE's
  // `Permutations` enumerates arrangements of a collection, so there is no
  // counting operator to alias to; lower to the equivalent `Choose(n,r)·r!`
  // (Desmos ships both `nCr` and `nPr`).
  {
    latexTrigger: '\\operatorname{nPr}',
    parse: (parser: Parser) => {
      const args = parser.parseArguments('enclosure');
      if (!args || args.length !== 2) return null;
      return [
        'Multiply',
        ['Choose', args[0], args[1]],
        ['Factorial', args[1]],
      ] as MathJsonExpression;
    },
  },
  { latexTrigger: '\\operatorname{random}', kind: 'function', parse: 'Random' },
  {
    latexTrigger: '\\operatorname{shuffle}',
    kind: 'function',
    parse: 'RandomShuffle',
  },
  { latexTrigger: '\\operatorname{repeat}', kind: 'function', parse: 'Repeat' },
  { latexTrigger: '\\operatorname{join}', kind: 'function', parse: 'Join' },
  { latexTrigger: '\\operatorname{range}', kind: 'function', parse: 'Range' },
  { latexTrigger: '\\operatorname{unique}', kind: 'function', parse: 'Unique' },
  { latexTrigger: '\\operatorname{sort}', kind: 'function', parse: 'Sort' },
  {
    latexTrigger: '\\operatorname{reverse}',
    kind: 'function',
    parse: 'Reverse',
  },
  // `total(C)` is the SUM of a collection. There is no `Total` operator to
  // alias to — the name exists only in the notations that spell it this way —
  // so it lowers to `Sum`, which already folds a collection operand
  // (`Sum([1,2,3])` is 6). This is the same lowering a consumer's importer
  // performs when it rewrites `total` to `\sum` before the engine sees it.
  { latexTrigger: '\\operatorname{total}', kind: 'function', parse: 'Sum' },
  {
    latexTrigger: '\\operatorname{histogram}',
    kind: 'function',
    parse: 'Histogram',
  },
  { latexTrigger: '\\operatorname{pdf}', kind: 'function', parse: 'PDF' },
  { latexTrigger: '\\operatorname{cdf}', kind: 'function', parse: 'CDF' },

  // Note: `\operatorname{with}` (Desmos's local-binding clause) is intentionally
  // NOT registered here. Use the math-notation equivalent `\operatorname{where}`
  // (with `\coloneq` for bindings), or register `with` as a custom dictionary
  // entry at the integration layer — see the "Desmos-Specific Syntax — Prefer
  // Custom LaTeX Dictionary" section in COMPUTE_ENGINE.md for a worked example.

  // ---------------------------------------------------------------------------
  // Geometric primitive head. Registered as a known typed head so consumers
  // can branch on the operator name; CE itself doesn't render it. The
  // library entry (with no evaluator) lives in `library/core.ts`. A host
  // declares its own drawing operators and their LaTeX entries.
  // ---------------------------------------------------------------------------
  {
    name: 'Triangle',
    latexTrigger: ['\\operatorname{triangle}'],
    kind: 'function',
    serialize: (serializer, expr) =>
      '\\operatorname{Triangle}' + serializer.wrapArguments(expr),
  },
  // Desmos point-list surface form: `PointList(...)` zips collection components
  // into a list of point-tuples. Importers emit `\operatorname{PointList}(...)`;
  // this entry round-trips it (parse at the non-canonical stage too). A
  // point in a function body that parses back as this `PointList` (a
  // coordinate reads a parameter that may receive a list: the
  // `readsBackAsPointList` option) is spelled as it was written, `(t, t^2)`.
  {
    name: 'PointList',
    latexTrigger: ['\\operatorname{PointList}'],
    kind: 'function',
    serialize: (serializer, expr) =>
      serializer.options.readsBackAsPointList?.(operands(expr)) === true
        ? serializer.wrapArguments(expr)
        : '\\operatorname{PointList}' + serializer.wrapArguments(expr),
  },

  // --- Euclidean-geometry notation (inert; see the block comment above the
  // parseGeometryMark helper). ---

  // Angle mark: `\angle ABC`, `\varangle X Y Z`, `∠ABC` → `Angle(A,B,C)`.
  {
    name: 'Angle',
    latexTrigger: ['\\angle'],
    kind: 'prefix',
    precedence: COMPARISON_PRECEDENCE,
    parse: parseGeometryMark('Angle'),
    serialize: serializeGeometryMark('\\angle'),
  },
  // `\varangle` is a variant angle glyph; folded onto the same `Angle` head
  // (serialization uses `\angle`).
  {
    latexTrigger: ['\\varangle'],
    kind: 'prefix',
    precedence: COMPARISON_PRECEDENCE,
    parse: parseGeometryMark('Angle'),
  },
  // `\measuredangle` (AMS) and `\Varangle` (marvosym/European sources) are
  // further variant angle glyphs; also folded onto `Angle`.
  {
    latexTrigger: ['\\measuredangle'],
    kind: 'prefix',
    precedence: COMPARISON_PRECEDENCE,
    parse: parseGeometryMark('Angle'),
  },
  {
    latexTrigger: ['\\Varangle'],
    kind: 'prefix',
    precedence: COMPARISON_PRECEDENCE,
    parse: parseGeometryMark('Angle'),
  },
  // Unicode `∠` (U+2220) and `∡` (U+2221 MEASURED ANGLE) — same as `\angle`.
  {
    latexTrigger: ['∠'],
    kind: 'prefix',
    precedence: COMPARISON_PRECEDENCE,
    parse: parseGeometryMark('Angle'),
  },
  {
    latexTrigger: ['∡'],
    kind: 'prefix',
    precedence: COMPARISON_PRECEDENCE,
    parse: parseGeometryMark('Angle'),
  },

  // Triangle mark: `\triangle ABC` → `Triangle(A,B,C)`. Parse-only: the
  // `Triangle` head already has a serializer (`\operatorname{triangle}(...)`)
  // above, and the infix `\triangle` (SymmetricDifference) remains available
  // for set expressions — a leading `\triangle` (no left operand) is the mark.
  {
    latexTrigger: ['\\triangle'],
    kind: 'prefix',
    precedence: COMPARISON_PRECEDENCE,
    parse: parseGeometryMark('Triangle'),
  },

  // Quadrilateral mark: `\square ABCD` → `Quadrilateral(A,B,C,D)`. A bare
  // `\square` (placeholder / QED / pipeline topic marker) falls back to the
  // topic-marker symbol, which has its own `\square` serializer in
  // definitions-core.ts. (`Square` is taken by the `x^2` head, hence
  // `Quadrilateral`.)
  {
    name: 'Quadrilateral',
    latexTrigger: ['\\square'],
    kind: 'prefix',
    precedence: COMPARISON_PRECEDENCE,
    parse: parseGeometryMark('Quadrilateral', PIPE_TOPIC_MARKER),
    serialize: serializeGeometryMark('\\square'),
  },

  // Perpendicular / parallel relations: `FG \perp AO` → `Perpendicular(FG, AO)`,
  // `AB \parallel CD` → `Parallel(AB, CD)`. Operands arrive as juxtaposition
  // runs (e.g. `Multiply(F, G)`); that is acceptable for inert transcription.
  {
    name: 'Perpendicular',
    latexTrigger: ['\\perp'],
    kind: 'infix',
    precedence: COMPARISON_PRECEDENCE,
  },
  {
    name: 'Parallel',
    latexTrigger: ['\\parallel'],
    kind: 'infix',
    precedence: COMPARISON_PRECEDENCE,
  },

  // Arc / over-paren accents: `\widehat{ABC}` → `Arc(A,B,C)`,
  // `\overparen{BC}` → `OverParen(B,C)`.
  {
    name: 'Arc',
    latexTrigger: ['\\widehat'],
    parse: parseGeometryAccent('Arc'),
    serialize: serializeGeometryAccent('\\widehat'),
  },
  {
    name: 'OverParen',
    latexTrigger: ['\\overparen'],
    parse: parseGeometryAccent('OverParen'),
    serialize: serializeGeometryAccent('\\overparen'),
  },

  // Scripts on the left of a base, `_p^qx` → `Prescript(x, p, q)`. The
  // parser reads them at the start of a primary (`parsePrescript()` in
  // `parse.ts`).
  { name: 'Prescript', serialize: serializePrescript },
];

// https://reference.wolfram.com/language/tutorial/TextualInputAndOutput.html
