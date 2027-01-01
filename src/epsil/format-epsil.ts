//
// The Epsil source formatter (`epsil format`, `formatEpsil()`).
//
// The formatter works on the token stream, not on the MathJSON of the
// program: it changes only the space between tokens, the line breaks, the
// trailing commas of a list laid out one element per line, and the `;`
// between the statements of a body it expands. Names, numbers, strings,
// operator spellings and comments are written as they are in the source.
//
// Three steps:
//
// 1. The lexer gives the tokens. The comments are the trivia between two
//    tokens; each is attached to a token, as a comment on the lines before
//    it or as a comment at the end of the line after it.
// 2. A small parser groups the tokens into bracket groups and statements,
//    and splits an expression at its operators of lowest precedence, with
//    the precedence of the shared operator table (`operators.ts`).
// 3. The layout is a document of groups, indentation and line breaks,
//    printed in the manner of Wadler's "A prettier printer": a group is on
//    one line when it fits in the margin, and broken otherwise.
//
// Before it returns, `formatEpsil` parses its own output and compares it
// with the input: the MathJSON (without source offsets) and the comments
// must be the same. Otherwise it returns an error and no text, so a defect
// of the formatter cannot change the meaning of a program.
//
// The style is fixed; only the margin is an option. The rules are in
// `src/epsil/docs/cli.md`, "Formatting a Program".
//

import type { MathJsonExpression } from '../math-json/types.js';
import { unitSpelling } from '../compute-engine/numerics/unit-aliases.js';
import {
  getUnitDimension,
  parseUnitDSL,
} from '../compute-engine/numerics/unit-data.js';

import type { ParsingDiagnostic } from './diagnostics.js';
import { isInfixThenPrefix, tokenize } from './lexer.js';
import {
  infixOperatorForSymbol,
  postfixOperatorForSymbol,
} from './operators.js';
import { parseEpsil } from './parse-epsil.js';
import {
  isUnitDot,
  unitEnd,
  unitFactorsEnd,
  unitName,
} from './unit-literal.js';
import type { Token } from './tokens.js';

/** Options of {@link formatEpsil}. */
export type FormatEpsilOptions = {
  /** The column that a line should not pass. Default: 80. */
  margin?: number;
  /** An offset in the source, such as the position of the cursor in an
   * editor. The result gives the matching offset in the formatted text. */
  cursor?: number;
  /** The LaTeX parser used for the `$…$` islands when the program is
   * parsed to check the result. By default an island is kept as its text,
   * which is enough to compare the two parses. */
  parseLatex?: (latex: string) => MathJsonExpression;
  /** The type names that the host declares, which an annotation may name
   * (`let t: Timer = …`), as the option of the same name of `parseEpsil`.
   * Without them, an annotation that names such a type is the error
   * `type-annotation-error`, and the program is not formatted. */
  typeNames?: readonly string[];
};

/** The result of {@link formatEpsil}. */
export type FormatEpsilResult =
  | {
      ok: true;
      /** The formatted source. It ends with one line break. */
      text: string;
      /** `true` when `text` differs from the source. */
      changed: boolean;
      /** The offset in `text` that matches `options.cursor`, when given. */
      cursor?: number;
      /** A `// epsil-format:` comment that changed nothing (a value other
       * than `off` or `on`, or not on a line of its own between
       * statements), with a `format-directive-ignored` warning. Absent when
       * there is none. */
      warnings?: ParsingDiagnostic[];
    }
  | {
      ok: false;
      /** Why the source was not formatted: its syntax errors, or
       * `format-failed` when the formatter could not keep the meaning of
       * the program (a defect of the formatter). */
      diagnostics: ParsingDiagnostic[];
    };

/**
 * Format an Epsil program in the fixed Epsil style, within `margin`
 * columns (80 by default).
 *
 * A program with a syntax error is not formatted: the result is `ok: false`
 * with the parser's diagnostics. Formatting is idempotent: formatting the
 * result again gives the same text.
 */
export function formatEpsil(
  source: string,
  options?: FormatEpsilOptions
): FormatEpsilResult {
  const margin = options?.margin ?? 80;
  const parseLatex =
    options?.parseLatex ??
    ((latex: string): MathJsonExpression => ({ str: latex }));
  // The two parses are compared (`sameProgram`): a `#line` that the
  // formatting moves, or a `#time` read one second later, is the same pragma
  // in both.
  const parseOptions = {
    parseLatex,
    typeNames: options?.typeNames,
    pragmasAsWritten: true,
  };

  let ast: MathJsonExpression;
  let diagnostics: ParsingDiagnostic[];
  try {
    [ast, diagnostics] = parseEpsil(source, undefined, parseOptions);
  } catch (error) {
    // A `#error` directive throws.
    return {
      ok: false,
      diagnostics: [
        {
          severity: 'error',
          message: [
            'error-directive',
            error instanceof Error ? error.message : String(error),
          ],
          range: [0, 0],
        },
      ],
    };
  }
  const errors = diagnostics.filter((d) => d.severity === 'error');
  if (errors.length > 0) return { ok: false, diagnostics: errors };

  const tokens = tokenize(source);
  let text: string;
  let ast2: MathJsonExpression;
  let diagnostics2: ParsingDiagnostic[];
  let formatter: Formatter;
  try {
    formatter = new Formatter(source, tokens, asymmetricOperators(diagnostics));
    text = formatter.format(margin);
    [ast2, diagnostics2] = parseEpsil(text, undefined, parseOptions);
  } catch (error) {
    return formatFailed(
      `the formatter threw: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  // The guard: the output must mean what the source means.
  const sameAst =
    diagnostics2.every((d) => d.severity !== 'error') &&
    sameProgram(ast, source, ast2, text);
  const sameComments =
    commentTexts(source, tokens).join('\n') ===
    commentTexts(text, tokenize(text)).join('\n');
  if (!sameAst || !sameComments) {
    return formatFailed(
      sameAst
        ? 'the formatted text does not have the same comments'
        : 'the formatted text does not parse to the same program'
    );
  }

  // A directive that changed nothing is reported: it is misspelled, or not
  // on a line of its own between statements.
  const warnings: ParsingDiagnostic[] = formatter.directives
    .filter((d) => !formatter.usedDirectives.has(d.start))
    .map((d) => ({
      severity: 'warning',
      message: ['format-directive-ignored', d.text],
      range: [d.start, d.start + d.text.length],
    }));
  const result: FormatEpsilResult = {
    ok: true,
    text,
    changed: text !== source,
  };
  if (warnings.length > 0) result.warnings = warnings;
  if (options?.cursor !== undefined)
    result.cursor = mapCursor(tokens, text, options.cursor);
  return result;
}

/** The offsets of the infix operators that the parser read with space on
 * one side only (`a* b`): it reports each one with a warning. */
function asymmetricOperators(
  diagnostics: readonly ParsingDiagnostic[]
): ReadonlySet<number> {
  return new Set(
    diagnostics
      .filter((d) => d.message[0] === 'asymmetric-operator-whitespace')
      .map((d) => d.range[0])
  );
}

/** `text` with its later lines moved by `to - from` columns, except the
 * lines that `fixed` marks, when every other line that is not blank has the
 * spaces to remove. */
function shiftLines(
  text: string,
  from: number | undefined,
  to: number,
  fixed: readonly boolean[]
): string {
  if (from === undefined || from === to) return text;
  const lines = text.split('\n');
  const delta = to - from;
  if (
    delta < 0 &&
    lines.some(
      (l, i) =>
        i > 0 &&
        !fixed[i] &&
        l.trim() !== '' &&
        !l.startsWith(' '.repeat(-delta))
    )
  )
    return text;
  return lines
    .map((l, i) => {
      if (i === 0 || fixed[i] || l.trim() === '') return l;
      return delta > 0 ? ' '.repeat(delta) + l : l.slice(-delta);
    })
    .join('\n');
}

/** A comment that turns formatting off or on: `// epsil-format: off`. */
const DIRECTIVE = /^\/\/\s*epsil-format:/;

/** `off` or `on` for a directive, `undefined` for any other comment
 * (a directive with another value included). */
function directiveValue(text: string): 'off' | 'on' | undefined {
  const m = /^\/\/\s*epsil-format:\s*(off|on)\s*$/.exec(text);
  return m ? (m[1] as 'off' | 'on') : undefined;
}

/** The result for a defect of the formatter: the source stays as it is. */
function formatFailed(what: string): FormatEpsilResult {
  return {
    ok: false,
    diagnostics: [
      { severity: 'error', message: ['format-failed', what], range: [0, 0] },
    ],
  };
}

/** @internal The ranges of `source` that `// epsil-format: off` keeps as
 * written, as the formatter finds them. `source` must parse without error. */
export function _formatOffRegions(source: string): [number, number][] {
  if (!source.includes('epsil-format')) return [];
  const formatter = new Formatter(source, tokenize(source));
  formatter.format(80);
  return formatter.regions;
}

/** @internal The formatted text without the guard, for tests and
 * debugging. `source` must parse without error. */
export function _formatEpsilUnchecked(source: string, margin = 80): string {
  const [, diagnostics] = parseEpsil(source);
  return new Formatter(
    source,
    tokenize(source),
    asymmetricOperators(diagnostics)
  ).format(margin);
}

//
// ─── Comments ────────────────────────────────────────────────────────────────
//

type Comment = {
  /** The text of the comment, delimiters included. */
  text: string;
  /** A blank line comes before the comment. */
  blankBefore: boolean;
  /** A `/* … *\/` comment with code after it on the same line. */
  inline: boolean;
  /** The offset of the comment in the source. */
  start: number;
};

/** The comments in the trivia `gap`, with the line breaks around them. */
function scanGap(gap: string): {
  comments: {
    text: string;
    newlinesBefore: number;
    newlineAfter: boolean;
    start: number;
  }[];
  newlinesAtEnd: number;
} {
  const comments: {
    text: string;
    newlinesBefore: number;
    newlineAfter: boolean;
    start: number;
  }[] = [];
  let newlines = 0;
  let i = 0;
  while (i < gap.length) {
    const c = gap[i];
    if (c === '\n') {
      newlines += 1;
      if (comments.length > 0 && newlines === 1)
        comments[comments.length - 1].newlineAfter = true;
      i += 1;
    } else if (c === '/' && gap[i + 1] === '/') {
      let end = gap.indexOf('\n', i);
      if (end < 0) end = gap.length;
      comments.push({
        text: gap.slice(i, end).trimEnd(),
        newlinesBefore: newlines,
        newlineAfter: false,
        start: i,
      });
      newlines = 0;
      i = end;
    } else if (c === '/' && gap[i + 1] === '*') {
      // Block comments nest, as in the lexer.
      let depth = 0;
      let j = i;
      while (j < gap.length) {
        if (gap[j] === '/' && gap[j + 1] === '*') {
          depth += 1;
          j += 2;
        } else if (gap[j] === '*' && gap[j + 1] === '/') {
          depth -= 1;
          j += 2;
          if (depth === 0) break;
        } else j += 1;
      }
      comments.push({
        text: gap.slice(i, j),
        newlinesBefore: newlines,
        newlineAfter: false,
        start: i,
      });
      newlines = 0;
      i = j;
    } else i += 1;
  }
  return { comments, newlinesAtEnd: newlines };
}

/** The texts of the comments of a source, in order (for the guard). */
function commentTexts(source: string, tokens: Token[]): string[] {
  const result: string[] = [];
  let prev = 0;
  for (const tok of tokens) {
    for (const c of scanGap(source.slice(prev, tok.start)).comments)
      result.push(c.text);
    prev = tok.end;
  }
  return result;
}

//
// ─── The tree of tokens ──────────────────────────────────────────────────────
//

type TokNode = {
  kind: 'tok';
  tok: Token;
  text: string;
  /** Comments on the lines before the token. */
  lead: Comment[];
  /** Comments after the token on its line. */
  trail: Comment[];
  /** A blank line between the last leading comment (or the previous token)
   * and the token. Kept only before a statement. */
  blankBefore: boolean;
};

type GroupNode = {
  kind: 'group';
  open: TokNode;
  close: TokNode;
  /** The elements, split at the commas (or at the statement separators of a
   * body). */
  items: Elem[][];
  /** The items are statements: a body, a `match`, a `protocol`. */
  isBlock: boolean;
  /** The last item is followed by a comma. */
  trailingComma: boolean;
  /** A comment is attached to a token inside the group. */
  hasComments: boolean;
  /** A comprehension, `[x^2 for x in xs if x > 0]`: one item, whose commas
   * separate its clauses. */
  comprehension: boolean;
  /** The arguments of a call: `f(x)`. */
  isCall: boolean;
  /** The body of a `match`: its items are cases. */
  matchCases: boolean;
};

type Elem = TokNode | GroupNode;

const OPEN: Record<string, string> = {
  OPEN_PAREN: 'CLOSE_PAREN',
  OPEN_BRACKET: 'CLOSE_BRACKET',
  OPEN_BRACE: 'CLOSE_BRACE',
};

/** Keywords after which a line break does not end the statement. */
const CONTINUING_WORDS = new Set([
  'if',
  'else',
  'in',
  'and',
  'or',
  'not',
  'for',
  'while',
  'match',
  'let',
  'const',
  'function',
  'do',
  'is',
  'type',
  'alias',
  'hold',
  'protocol',
  'parallel',
]);

/** Keywords that head a statement with a body. */
const CONSTRUCT_WORDS = new Set([
  'for',
  'while',
  'match',
  'function',
  'protocol',
  'hold',
]);

function isWord(e: Elem | undefined, word: string): boolean {
  return (
    e !== undefined &&
    e.kind === 'tok' &&
    e.tok.type === 'SYMBOL' &&
    e.text === word
  );
}

function isOperator(e: Elem | undefined, text?: string): boolean {
  return (
    e !== undefined &&
    e.kind === 'tok' &&
    e.tok.type === 'OPERATOR' &&
    (text === undefined || e.text === text)
  );
}

/** Whether the element can end an operand: a value, a name, a group, a
 * postfix operator. */
function endsOperand(e: Elem | undefined): boolean {
  if (e === undefined) return false;
  if (e.kind === 'group') return true;
  switch (e.tok.type) {
    case 'NUMBER':
    case 'STRING':
    case 'VERBATIM_SYMBOL':
    case 'LATEX_ISLAND':
    case 'PRAGMA':
    case 'SUPERSCRIPT':
    case 'SUBSCRIPT':
      return true;
    case 'SYMBOL':
      return !CONTINUING_WORDS.has(e.text);
    case 'OPERATOR':
      return postfixOperatorForSymbol(e.text) !== undefined;
    default:
      return false;
  }
}

function firstTok(elems: Elem[]): TokNode | undefined {
  const e = elems[0];
  if (e === undefined) return undefined;
  return e.kind === 'tok' ? e : e.open;
}

function lastTok(elems: Elem[]): TokNode | undefined {
  const e = elems[elems.length - 1];
  if (e === undefined) return undefined;
  return e.kind === 'tok' ? e : e.close;
}

function precededByWhitespace(e: Elem): boolean {
  return (e.kind === 'tok' ? e.tok : e.open.tok).precededByWhitespace;
}

//
// ─── The document ────────────────────────────────────────────────────────────
//

type Doc =
  | string
  | Doc[]
  /** `chain`, for the group of an operator chain: its first operand and
   * the rest (`c` is `first`, then `rest` indented), so that the right side
   * of `=` can lay out the chain without the indentation of `rest`. */
  | {
      k: 'group';
      c: Doc;
      brk: boolean;
      id?: symbol;
      chain?: { first: Doc; rest: Doc };
    }
  | { k: 'indent'; n: number; c: Doc }
  | { k: 'line'; hard: boolean; soft: boolean }
  | { k: 'fill'; parts: Doc[]; reserve: number }
  | { k: 'ifBreak'; b: Doc; f: Doc; id?: symbol }
  | { k: 'suffix'; text: string }
  | { k: 'breakParent' }
  | { k: 'rhs'; head: Doc; rhs: Doc }
  /** A call whose last argument can open on the line of the call: `expanded`
   * when it fits on one line; otherwise `head` (the call up to its last
   * argument, flat) then `last`, when `head` and the first line of `last`
   * fit; otherwise `expanded`, broken. */
  /** Text copied from the source. When `column` (the column of its first
   * line in the source) is given, its later lines move by as many columns as
   * its first line moves. */
  | { k: 'verbatim'; text: string; column?: number; fixed: boolean[] }
  | { k: 'choice'; expanded: Doc; head: Doc; last: Doc; lastMode: Mode };

const line: Doc = { k: 'line', hard: false, soft: false };
const softline: Doc = { k: 'line', hard: false, soft: true };
const hardline: Doc = { k: 'line', hard: true, soft: false };
const breakParent: Doc = { k: 'breakParent' };
const group = (c: Doc, brk = false, id?: symbol): Doc => ({
  k: 'group',
  c,
  brk,
  id,
});
const indent = (c: Doc, n = 2): Doc => ({ k: 'indent', n, c });
/** `b` when the group `id` (by default, the enclosing group) breaks, `f`
 * otherwise. */
const ifBreak = (b: Doc, f: Doc = '', id?: symbol): Doc => ({
  k: 'ifBreak',
  b,
  f,
  id,
});

function join(sep: Doc, docs: Doc[]): Doc[] {
  const result: Doc[] = [];
  docs.forEach((d, i) => {
    if (i > 0) result.push(sep);
    result.push(d);
  });
  return result;
}

/** Marks a comment at the end of a line, for the alignment pass. */
const TRAILING_MARK = '\u0001';

//
// ─── Building the document ───────────────────────────────────────────────────
//

type Context = {
  /** The indentation of the continuation lines of an operator chain. */
  chainIndent: number;
  /** Keep the space of the source between tokens (a type, a header). */
  verbatim: boolean;
  dictionary?: boolean;
  /** Write every bracket group on one line, except a group with a comment
   * that ends its line: a type does not break where it does not fit. */
  noBreak?: boolean;
  /** Write no comma after the last item of a group that breaks: the style of
   * a type and of a protocol member. */
  noTrailingComma?: boolean;
  /** Break a chain of operators after each operator, not before it: in a
   * case of a `match`, outside brackets, the parser ends the case at a line
   * that starts with an operator, because a pattern can start with one
   * (`== lim => …`). */
  breakAfterOperators?: boolean;
};

const DEFAULT_CONTEXT: Context = { chainIndent: 2, verbatim: false };
const CASE_CONTEXT: Context = { ...DEFAULT_CONTEXT, breakAfterOperators: true };

class Formatter {
  private pos = 0;
  private nodes: TokNode[] = [];
  /** The items being parsed are in the brackets of a type declaration. */
  private inType = false;
  /** The `// epsil-format: …` comments of the source. */
  readonly directives: { text: string; start: number }[] = [];
  /** The offsets of the directives that took effect, or that are in a place
   * where they need none (before the end of a body). */
  readonly usedDirectives = new Set<number>();
  /** The ranges of the source copied as written, between
   * `// epsil-format: off` and `// epsil-format: on`. */
  readonly regions: [number, number][] = [];

  constructor(
    private readonly source: string,
    tokens: Token[],
    /** The offsets of the infix operators written with space on one side. */
    private readonly asymmetric: ReadonlySet<number> = new Set()
  ) {
    let prevEnd = 0;
    let prev: TokNode | undefined;
    for (const tok of mergeTokens(source, tokens)) {
      const { comments, newlinesAtEnd } = scanGap(
        source.slice(prevEnd, tok.start)
      );
      const node: TokNode = {
        kind: 'tok',
        tok,
        text: source.slice(tok.start, tok.end),
        lead: [],
        trail: [],
        blankBefore: false,
      };
      for (const [i, c] of comments.entries()) {
        const start = prevEnd + c.start;
        if (DIRECTIVE.test(c.text))
          this.directives.push({ text: c.text, start });
        if (i === 0 && c.newlinesBefore === 0 && prev !== undefined) {
          // On the line of the previous token.
          prev.trail.push({
            text: c.text,
            blankBefore: false,
            inline: false,
            start,
          });
        } else if (
          !c.newlineAfter &&
          i === comments.length - 1 &&
          newlinesAtEnd === 0 &&
          c.text.startsWith('/*')
        ) {
          node.lead.push({
            text: c.text,
            blankBefore: c.newlinesBefore >= 2,
            inline: true,
            start,
          });
        } else {
          node.lead.push({
            text: c.text,
            blankBefore: c.newlinesBefore >= 2,
            inline: false,
            start,
          });
        }
      }
      node.blankBefore = newlinesAtEnd >= 2;
      this.nodes.push(node);
      prevEnd = tok.end;
      prev = node;
    }
  }

  format(margin: number): string {
    this.pos = 0;
    const program = this.parseItems(undefined);
    const eof = this.nodes[this.nodes.length - 1];

    const docs: Doc[] = this.statements(program.items);
    this.useDirectives(eof.lead);
    // Comments after the last statement.
    eof.lead.forEach((c, i) => {
      if (docs.length > 0 || i > 0) {
        docs.push(hardline);
        if (c.blankBefore) docs.push(hardline);
      }
      docs.push(c.text);
    });

    const out = printDoc(docs, margin);
    return alignTrailingComments(out, margin).replace(/\n*$/, '\n');
  }

  //
  // Parsing the tokens into groups and statements.
  //

  /** Parse the items up to the token that closes `open` (the end of the
   * source when `open` is undefined). */
  private parseItems(
    open: TokNode | undefined,
    matchCases = false
  ): {
    items: Elem[][];
    trailingComma: boolean;
    close: TokNode;
    statements: boolean;
    comprehension: boolean;
  } {
    if (open === undefined) return this.parseItemsAs(open, true);
    if (open.tok.type !== 'OPEN_BRACE') return this.parseItemsAs(open, false);
    // A brace holds statements (a body) or entries (a dictionary, a record
    // type). In a body a comma is a token of a statement (`tuple<a, b>`);
    // one item with commas at its top level, outside the `<…>` of a type,
    // is a dictionary.
    const start = this.pos;
    const asStatements = this.parseItemsAs(open, true, matchCases);
    if (
      asStatements.items.length === 1 &&
      hasCommaOutsideTypeArguments(asStatements.items[0])
    ) {
      this.pos = start;
      return this.parseItemsAs(open, false);
    }
    return asStatements;
  }

  /** Parse the items up to the token that closes `open`: statements,
   * separated by `;` and line breaks, or entries, separated by commas. */
  private parseItemsAs(
    open: TokNode | undefined,
    statements: boolean,
    matchCases = false
  ): {
    items: Elem[][];
    trailingComma: boolean;
    close: TokNode;
    statements: boolean;
    comprehension: boolean;
  } {
    const closeType = open ? OPEN[open.tok.type] : 'EOF';
    const items: Elem[][] = [];
    let cur: Elem[] = [];
    let trailingComma = false;
    let comprehension = false;
    let prevTok: TokNode | undefined = open;
    for (;;) {
      const node = this.nodes[this.pos];
      if (node === undefined) throw new Error('unexpected end of tokens');
      const type = node.tok.type;
      if (type === closeType || type === 'EOF') {
        this.pos += 1;
        if (cur.length > 0) items.push(cur);
        return { items, trailingComma, close: node, statements, comprehension };
      }
      if (
        !statements &&
        type === 'SYMBOL' &&
        node.text === 'for' &&
        cur.length > 0
      )
        comprehension = true;
      if (
        (type === 'COMMA' &&
          !statements &&
          !comprehension &&
          // A comma inside the `<…>` of a type (`x: tuple<real, real>`)
          // separates the arguments of the type, not the items. A `<` that
          // no `>` closes is a comparison (`x: a<b, y: 2`).
          (typeArgumentDepth(cur, this.inType) === 0 ||
            !this.closingAngleAhead())) ||
        type === 'SEMICOLON'
      ) {
        this.pos += 1;
        // The comments of a separator go to the item before it.
        const last = lastTok(cur) ?? lastTok(items[items.length - 1] ?? []);
        last?.trail.push(...node.lead, ...node.trail);
        node.lead = [];
        node.trail = [];
        if (cur.length > 0) items.push(cur);
        cur = [];
        trailingComma = type === 'COMMA';
        prevTok = node;
        continue;
      }
      if (
        statements &&
        cur.length > 0 &&
        node.tok.precededByLinebreak &&
        // At case depth a leading pin or type begins the next pattern.
        // Inside brackets the ordinary continuation rules still apply.
        ((matchCases &&
          [':', '=', '=='].includes(node.text) &&
          cur.some(
            (e) =>
              isOperator(e, '=>') || isOperator(e, '⇒') || isOperator(e, '↦')
          )) ||
          this.startsStatement(prevTok, node, this.nodes[this.pos + 1], cur))
      ) {
        items.push(cur);
        cur = [];
      }
      trailingComma = false;
      this.pos += 1;
      if (OPEN[type] !== undefined) {
        // The cases follow the subject of the last `match`: in
        // `if match x { … } {`, the second brace is a body.
        let matchAt = cur.length - 1;
        while (matchAt >= 0 && !isWord(cur[matchAt], 'match')) matchAt -= 1;
        const matchCases =
          type === 'OPEN_BRACE' &&
          matchAt >= 0 &&
          !cur.slice(matchAt + 1).some((e) => isBlock(e));
        const outerInType = this.inType;
        // The braces after a conformance (`is P { … }`) are not a type.
        this.inType =
          (outerInType ||
            isTypeDeclaration(cur) ||
            (type === 'OPEN_PAREN' &&
              cur.some((e) => isOperator(e, ':')) &&
              this.arrowAfterGroup())) &&
          !cur.some((e) => isWord(e, 'is'));
        const isRecord =
          this.inType &&
          type === 'OPEN_BRACE' &&
          isRecordWord(cur[cur.length - 1]);
        const inner = isRecord
          ? this.parseItemsAs(node, false)
          : this.parseItems(node, matchCases);
        this.inType = outerInType;
        const g: GroupNode = {
          kind: 'group',
          open: node,
          close: inner.close,
          items: inner.items,
          isBlock: false,
          trailingComma: inner.trailingComma,
          hasComments: false,
          comprehension: inner.comprehension,
          isCall: false,
          matchCases: matchCases && inner.statements,
        };
        g.isBlock =
          type === 'OPEN_BRACE' &&
          inner.statements &&
          (inner.items.length > 1 ||
            ['=>', '⇒', '↦'].includes(prevTok?.text ?? '') ||
            (node.tok.precededByWhitespace &&
              (endsOperandOrWord(cur[cur.length - 1]) ||
                endsTypeOfHeader(cur))) ||
            // `function f(){ x }`, `else{ x }`: a body written against
            // its header.
            opensBodyWithoutSpace(cur));
        g.isCall =
          type === 'OPEN_PAREN' &&
          !node.tok.precededByWhitespace &&
          endsOperand(cur[cur.length - 1]);
        g.hasComments = groupHasComments(g);
        cur.push(g);
        prevTok = inner.close;
      } else {
        cur.push(node);
        prevTok = node;
      }
    }
  }

  /** Whether a `>` that can close a type argument follows the current
   * token, in the same bracket group and before its close. */
  private closingAngleAhead(): boolean {
    let depth = 0;
    for (let i = this.pos + 1; i < this.nodes.length; i += 1) {
      const tok = this.nodes[i].tok;
      if (OPEN[tok.type] !== undefined) depth += 1;
      else if (/^CLOSE_|^EOF$/.test(tok.type)) {
        if (depth === 0) return false;
        depth -= 1;
      } else if (
        depth === 0 &&
        tok.type === 'OPERATOR' &&
        closingAngles(this.nodes[i].text) > 0
      )
        return true;
    }
    return false;
  }

  /** Whether `->` follows the group whose first token is the current one: in
   * an annotation, the group is the parameters of a function type. */
  private arrowAfterGroup(): boolean {
    let depth = 0;
    for (let i = this.pos; i < this.nodes.length; i += 1) {
      const type = this.nodes[i].tok.type;
      if (OPEN[type] !== undefined) depth += 1;
      else if (/^CLOSE_/.test(type)) {
        if (depth === 0) return this.nodes[i + 1]?.text === '->';
        depth -= 1;
      }
    }
    return false;
  }

  /** Whether the token after a line break starts a new statement. */
  private startsStatement(
    prev: TokNode | undefined,
    next: TokNode,
    afterNext: TokNode | undefined,
    item: Elem[]
  ): boolean {
    if (prev === undefined) return true;
    const p = prev.tok;
    if (p.type === 'OPEN_PAREN' || p.type === 'OPEN_BRACKET') return false;
    if (p.type === 'OPEN_BRACE' || p.type === 'SEMICOLON') return true;
    if (p.type === 'COMMA') return false;
    // A comma or the `>` of a type at the start of a line, or any token
    // inside the `<…>` of a type declaration.
    if (next.tok.type === 'COMMA' || closingAngles(next.text) > 0) return false;
    if (isTypeDeclaration(item) && typeArgumentDepth(item) > 0) return false;
    // The next variant of a sum type: `| square(s: real)`, also after a
    // variant that ends with `>` or `?`.
    if (
      next.tok.type === 'OPERATOR' &&
      next.tok.text === '|' &&
      isTypeDeclaration(item)
    )
      return false;
    if (p.type === 'OPERATOR') {
      // `>` that closes the `<` of a type (`tuple<number, number>`), and
      // the `?` of an optional type, end a statement.
      // The body of a `function` whose return type ends with `>` can start
      // on the next line.
      if (next.tok.type === 'OPEN_BRACE' && endsTypeOfHeader(item))
        return false;
      if (/^>+\??$/.test(p.text) && closesTypeArgument(item)) return true;
      if (p.text === '?') return true;
      if (postfixOperatorForSymbol(p.text) === undefined) return false;
    }
    if (p.type === 'SYMBOL' && CONTINUING_WORDS.has(p.text)) return false;
    const n = next.tok;
    if (n.type === 'OPERATOR') {
      if (n.text === '.' || n.text === '..' || n.text === ':') return false;
      if (n.text === '!' || n.text === '...') return true;
      if (infixOperatorForSymbol(n.text) === undefined) return true;
      // The whitespace rule holds across the line break: `- 2` continues
      // the expression, `-2` starts a statement.
      return afterNext === undefined || !afterNext.tok.precededByWhitespace;
    }
    if (n.type === 'SYMBOL' && ['else', 'and', 'or'].includes(n.text))
      return false;
    return true;
  }

  //
  // Statements and expressions.
  //

  /** The statements of a program or of a body, one per line. The statements
   * between `// epsil-format: off` and `// epsil-format: on` (or the end of
   * the body) are copied from the source. */
  private statements(items: Elem[][], matchCases = false): Doc[] {
    const docs: Doc[] = [];
    let on = true;
    let i = 0;
    while (i < items.length) {
      if (i > 0) docs.push(hardline);
      on = this.directiveState(items[i], on);
      if (on) {
        docs.push(this.statement(items[i], i === 0, matchCases));
        i += 1;
        continue;
      }
      let j = i + 1;
      while (j < items.length && !this.directiveState(items[j], false)) j += 1;
      docs.push(this.verbatim(items.slice(i, j), i === 0));
      i = j;
    }
    return docs;
  }

  /** Whether formatting is on for `item`, after the directives in the
   * comments on the lines before it, given `on` before them. */
  private directiveState(item: Elem[], on: boolean): boolean {
    const head = firstTok(item);
    if (head === undefined) return on;
    for (const c of head.lead) {
      const value = directiveValue(c.text);
      if (value === undefined || c.inline) continue;
      this.usedDirectives.add(c.start);
      on = value === 'on';
    }
    return on;
  }

  /** Directives before the end of a body or of the program have nothing
   * left to change. */
  private useDirectives(comments: Comment[]): void {
    for (const c of comments)
      if (directiveValue(c.text) !== undefined)
        this.usedDirectives.add(c.start);
  }

  /** Statements copied from the source, from the start of the first to the
   * end of the last (and of the comment at the end of its line), after the
   * comments on the lines before them. */
  private verbatim(items: Elem[][], first: boolean): Doc {
    const before = this.leadingComments(items[0], first);
    const head = firstTok(items[0])!;
    const last = lastTok(items[items.length - 1])!;
    const inline = head.lead.map((c) => [c.text, ' ']);
    // The copy runs to the end of the comment at the end of the last line.
    const trail = last.trail.splice(0);
    const end =
      trail.length > 0
        ? trail[trail.length - 1].start + trail[trail.length - 1].text.length
        : last.tok.end;
    // The tokens and the comments of the region that span lines: their text
    // does not change.
    const headIndex = this.nodes.indexOf(head);
    const lastIndex = this.nodes.indexOf(last);
    const kept: [number, number][] = [];
    for (const n of this.nodes.slice(headIndex, lastIndex + 1)) {
      if (/[\r\n]/.test(n.text)) kept.push([n.tok.start, n.tok.end]);
      for (const c of [...n.lead, ...n.trail])
        if (/[\r\n]/.test(c.text))
          kept.push([c.start, c.start + c.text.length]);
    }
    for (const c of trail)
      if (/[\r\n]/.test(c.text)) kept.push([c.start, c.start + c.text.length]);
    // The other line breaks of the output are `\n`.
    const start = head.tok.start;
    this.regions.push([start, end]);
    const text = this.source
      .slice(start, end)
      .replace(/\r\n?/g, (m, at: number) =>
        kept.some(([s, e]) => start + at >= s && start + at < e) ? m : '\n'
      );
    // A valid directive inside the copied text changes nothing more; a
    // misspelled one (a mistyped `on`) is reported.
    for (const d of this.directives)
      if (
        d.start >= head.tok.start &&
        d.start < end &&
        directiveValue(d.text) !== undefined
      )
        this.usedDirectives.add(d.start);
    // The later lines move with the first, to keep their alignment, except
    // a line that starts inside a token or a comment that spans lines (moving
    // it would change that text). Nothing moves when a tab indents a line
    // (its width is not known).
    const inKept = (at: number): boolean =>
      kept.some(([s, e]) => at >= s && at < e);
    const fixed: boolean[] = [false];
    for (const m of this.source.slice(start, end).matchAll(/\r\n?|\n/g)) {
      const at = start + m.index;
      // A `\r` kept as it is does not start a line of the output.
      if (inKept(at) && m[0] === '\r') continue;
      fixed.push(inKept(at));
    }
    const lineStart = this.source.lastIndexOf('\n', start - 1) + 1;
    const indents = [
      this.source.slice(lineStart, start),
      ...text.split('\n').slice(1),
    ];
    const column = indents.some((l) => /^ *\t/.test(l))
      ? undefined
      : start - lineStart;
    return [
      ...before,
      ...inline,
      { k: 'verbatim', text, column, fixed },
      breakParent,
    ];
  }

  /** The comments on the lines before a statement, and a blank line: they
   * are printed before it, out of its groups (a group measures its first
   * line only, which would end at such a comment). The inline comments stay
   * with the first token. */
  private leadingComments(item: Elem[], first: boolean): Doc[] {
    const before: Doc[] = [];
    const head = firstTok(item);
    if (head) {
      head.lead.forEach((c, i) => {
        if (c.inline) return;
        if (c.blankBefore && !(first && i === 0)) before.push(hardline);
        before.push(c.text, hardline);
      });
      if (head.blankBefore && !(first && head.lead.length === 0))
        before.push(hardline);
      head.lead = head.lead.filter((c) => c.inline);
      head.blankBefore = false;
    }
    return before;
  }

  private statement(item: Elem[], first: boolean, matchCase = false): Doc {
    const before = this.leadingComments(item, first);
    // A comment at the end of the statement's last line stays there, out of
    // the groups of the statement.
    const last = lastTok(item);
    const trail = last ? last.trail.splice(0) : [];
    const doc =
      this.moduleStatement(item) ??
      this.expr(item, matchCase ? CASE_CONTEXT : DEFAULT_CONTEXT);
    return [...before, doc, ...trail.map(trailingComment)];
  }

  /** An `import` or `export` statement, or `undefined` for another
   * statement. A list is `import a, b as c`, with one space after each comma
   * and a break after a comma when it does not fit, or `import (…)`, laid
   * out as any parenthesized list. `export` before a declaration is followed
   * by the declaration, laid out as a statement. */
  private moduleStatement(item: Elem[]): Doc | undefined {
    let at: number;
    if (isWord(item[0], 'import')) at = 1;
    else if (isWord(item[0], 'export')) at = 1;
    else if (
      isWord(item[0], 'from') &&
      item[1]?.kind === 'tok' &&
      item[1].tok.type === 'STRING' &&
      isWord(item[2], 'import')
    )
      at = 3;
    else return undefined;
    const head = join(
      ' ',
      item.slice(0, at).map((e) => this.tok(e as TokNode))
    );
    const rest = item.slice(at);
    if (rest.length === 0) return undefined;
    if (
      isWord(item[at - 1], 'import') &&
      rest.length === 1 &&
      rest[0].kind === 'group' &&
      rest[0].open.tok.type === 'OPEN_PAREN'
    )
      return [head, ' ', this.group(rest[0], DEFAULT_CONTEXT)];
    const isListToken = (e: Elem) =>
      e.kind === 'tok' &&
      (e.tok.type === 'SYMBOL' ||
        e.tok.type === 'VERBATIM_SYMBOL' ||
        e.tok.type === 'COMMA');
    if (!rest.every(isListToken)) {
      if (!isWord(item[0], 'export')) return undefined;
      // `export const k = 5`, `export function f(x) { … }`.
      return [head, ' ', this.expr(rest, DEFAULT_CONTEXT)];
    }
    // The items between the commas, each `name` or `name as local`.
    const items: Doc[][] = [[]];
    for (const e of rest as TokNode[]) {
      if (e.tok.type === 'COMMA') {
        items[items.length - 1].push(this.tok(e));
        items.push([]);
      } else {
        const current = items[items.length - 1];
        if (current.length > 0) current.push(' ');
        current.push(this.tok(e));
      }
    }
    const [first, ...others] = items;
    return group([
      head,
      ' ',
      first,
      indent(others.map((other) => [line, other])),
    ]);
  }

  private expr(elems: Elem[], ctx: Context): Doc {
    if (elems.length === 0) return '';
    const first = elems[0];

    // An anonymous type pattern has no binding before the colon.
    if (isOperator(first, ':'))
      return this.run(elems, { ...ctx, verbatim: true, noBreak: true });

    if (isWord(first, 'if') && elems.some((e) => isBlock(e)))
      return this.ifChain(elems, ctx);
    if (
      first.kind === 'tok' &&
      first.tok.type === 'SYMBOL' &&
      CONSTRUCT_WORDS.has(first.text) &&
      elems.some((e) => isBlock(e))
    )
      return this.construct(elems, ctx);

    if (isTypeDeclaration(elems)) return this.typeDeclaration(elems, ctx);

    // A member of a protocol (`function f(self: Self) -> list<real>`) has no
    // body: its result type is not an expression.
    if (isWord(first, 'function') && !elems.some(isAssignment))
      return group(this.header(elems, { ...ctx, noTrailingComma: true }));

    // A type annotation (`let x: list<real> = …`) or a named argument
    // (`f(x: 1)`): the space of the source is kept up to the assignment, and
    // a type can hold `<` and `>`, which are not comparisons there.
    const colon = elems.findIndex((e, i) => i > 0 && isOperator(e, ':'));
    if (colon > 0 && ctx.dictionary && !ctx.verbatim)
      return [
        this.expr(elems.slice(0, colon), DEFAULT_CONTEXT),
        this.tok(elems[colon] as TokNode),
        ' ',
        this.expr(elems.slice(colon + 1), DEFAULT_CONTEXT),
      ];
    if (colon > 0) {
      const eq = elems.findIndex((e, i) => i > colon && isAssignment(e));
      if (eq < 0) {
        // The value of a named argument that is a list or a call
        // (`data: [1, 2]`, `style: rgb(1, 0, 0)`) is laid out as any value:
        // no type is written so.
        const value = elems.slice(colon + 1);
        if (isListOrCall(value)) {
          const name = elems.slice(0, colon + 1);
          return [
            this.run(name, { ...ctx, verbatim: true, noBreak: true }),
            precededByWhitespace(value[0]) ? ' ' : '',
            this.expr(value, { ...ctx, verbatim: false, noBreak: false }),
          ];
        }
        return this.run(elems, { ...ctx, verbatim: true, noBreak: true });
      }
      return this.split(elems, { kind: 'rhs', positions: [eq] }, ctx);
    }

    const split = ctx.verbatim ? undefined : findSplit(elems, this.asymmetric);
    if (split !== undefined) return this.split(elems, split, ctx);

    if (elems.some((e) => isBlock(e))) return this.construct(elems, ctx);
    return this.run(elems, ctx);
  }

  /**
   * A type declaration (`type point = record{x: real, y: real}`): the space
   * of the source between tokens. When it does not fit, the variants of a
   * sum type start a line each, after `|`, and the fields of a record type
   * a line each, as the items of a dictionary, with no comma after the last
   * one. With a `|` before the first variant, the variants always start a
   * line each. A declaration with a conformance does not break at a `|`.
   */
  private typeDeclaration(elems: Elem[], ctx: Context): Doc {
    const typeCtx: Context = {
      ...ctx,
      verbatim: true,
      noBreak: false,
      noTrailingComma: true,
    };
    const variants: Elem[][] = [[]];
    const bars: TokNode[] = [];
    for (const [i, e] of elems.entries()) {
      // A `|` inside `<…>` is a union in a type argument (`list<a | b>`).
      if (isOperator(e, '|') && typeArgumentDepth(elems.slice(0, i)) === 0) {
        bars.push(e as TokNode);
        variants.push([]);
      } else variants[variants.length - 1].push(e);
    }
    // The `is` of a conformance (`type id = integer | string is Comparable`)
    // is on the line of the `type` word, so no line can break at a `|`. An
    // `is` at the start of a member is the name of a variant.
    if (
      bars.length === 0 ||
      variants.some((v) => v.length === 0) ||
      variants[variants.length - 1].slice(1).some((e) => isWord(e, 'is'))
    )
      return group(this.run(elems, typeCtx));
    // A comment at the end of a variant's line follows the variant, out of
    // its parentheses: it breaks the line after the variant, not the
    // parentheses of `circle(r: real) // round`.
    const variant = (elems: Elem[]): Doc => {
      const last = lastTok(elems);
      const trail = last ? last.trail.splice(0) : [];
      return [this.run(elems, typeCtx), ...trail.map(trailingComment)];
    };
    // A `|` right after the `=` is written to give each variant a line.
    const leadingBar = isOperator(variants[0].at(-1), '=');
    return group([
      variant(variants[0]),
      indent(
        bars.map((bar, i) => {
          const next = variants[i + 1];
          // On one line, `a|b` stays tight; any other `|` has a space on
          // each side.
          const space =
            precededByWhitespace(bar) || precededByWhitespace(next[0])
              ? ' '
              : '';
          return [
            // On the line of `type`, a variant `is` reads as a conformance.
            (leadingBar && i === 0) || isWord(next[0], 'is')
              ? hardline
              : ifBreak(line, space),
            this.tok(bar),
            ifBreak(' ', space),
            variant(next),
          ];
        })
      ),
    ]);
  }

  /** `if … { … } else if … { … } else { … }`, one group. */
  private ifChain(elems: Elem[], ctx: Context): Doc {
    const parts: Doc[] = [];
    let i = 0;
    while (i < elems.length) {
      const blockAt = elems.findIndex((e, j) => j >= i && isBlock(e));
      if (blockAt < 0) {
        parts.push(' ', this.run(elems.slice(i), ctx));
        break;
      }
      const header = elems.slice(i, blockAt);
      // `if` / `else if` / `else`, then the condition.
      let k = 0;
      const words: Doc[] = [];
      while (
        k < header.length &&
        (isWord(header[k], 'if') || isWord(header[k], 'else'))
      ) {
        words.push(this.tok(header[k] as TokNode));
        k += 1;
      }
      // No word after a body that ends the condition: `if match x { … } {`.
      if (parts.length > 0 && words.length > 0) parts.push(' ');
      parts.push(join(' ', words));
      const cond = header.slice(k);
      if (cond.length > 0)
        parts.push(
          ' ',
          this.expr(cond, {
            chainIndent: 4,
            verbatim: false,
            breakAfterOperators: ctx.breakAfterOperators,
          })
        );
      const body = elems[blockAt] as GroupNode;
      i = blockAt + 1;
      if (isWord(elems[i], 'else'))
        keepCommentsInBranches(body, elems.slice(i));
      parts.push(' ', this.block(body));
    }
    return group(parts);
  }

  /** A header followed by a body: `for`, `while`, `function`, `match`,
   * `do`, `protocol`. */
  private construct(elems: Elem[], ctx: Context): Doc {
    const blockAt = elems.findIndex((e) => isBlock(e));
    const header = elems.slice(0, blockAt);
    const rest = elems.slice(blockAt + 1);
    const first = header[0];
    let headerDoc: Doc;
    if (isWord(first, 'for') || isWord(first, 'while')) {
      headerDoc = [
        this.tok(first as TokNode),
        ' ',
        this.expr(header.slice(1), { chainIndent: 4, verbatim: false }),
      ];
    } else if (isWord(first, 'match')) {
      headerDoc = [
        this.tok(first as TokNode),
        ' ',
        this.expr(header.slice(1), ctx),
      ];
    } else {
      headerDoc = this.header(header, ctx);
    }
    const doc: Doc[] = [
      headerDoc,
      header.length > 0 ? ' ' : '',
      this.block(elems[blockAt] as GroupNode),
    ];
    if (rest.length > 0) doc.push(this.joinRun(elems[blockAt], rest, ctx));
    return group(doc);
  }

  /** A `function` or `protocol` header, `do`: the space of the source. The
   * parameters can break; the return type, after `->`, cannot. */
  private header(header: Elem[], ctx: Context): Doc {
    const arrow = header.findIndex((e) => isOperator(e, '->'));
    if (arrow < 0) return this.run(header, { ...ctx, verbatim: true });
    return [
      this.run(header.slice(0, arrow), { ...ctx, verbatim: true }),
      ' ',
      this.run(header.slice(arrow), { ...ctx, verbatim: true, noBreak: true }),
    ];
  }

  /** The body of a construct: one line when it has one statement and fits,
   * a line per statement otherwise. */
  private block(g: GroupNode): Doc {
    const open = this.tok(g.open);
    const closeLead = g.close.lead.splice(0);
    const closeDoc = this.tok(g.close);
    if (g.items.length === 0 && closeLead.length === 0 && !g.hasComments)
      return [open, closeDoc];

    const stmts: Doc[] = this.statements(g.items, g.matchCases);
    this.useDirectives(closeLead);
    for (const c of closeLead) {
      if (stmts.length > 0) stmts.push(hardline);
      stmts.push(c.text);
    }

    if (g.items.length === 1 && !g.hasComments && closeLead.length === 0)
      return [open, indent([line, stmts]), line, closeDoc];
    return [open, indent([hardline, stmts]), hardline, closeDoc];
  }

  /** Split an expression at its operators of lowest precedence. */
  private split(elems: Elem[], split: Split, ctx: Context): Doc {
    const at = split.positions;
    const child: Context = {
      chainIndent: 2,
      verbatim: false,
      breakAfterOperators: ctx.breakAfterOperators,
    };

    if (split.kind === 'rhs') {
      const p = at[0];
      const op = elems[p] as TokNode;
      const lhs = elems.slice(0, p);
      // The pattern and the guard of a case, before its `=>`, continue on a
      // line that starts with an operator, as any expression.
      const head: Doc = [
        isAssignment(op)
          ? this.target(lhs, ctx)
          : this.expr(lhs, { ...child, breakAfterOperators: false }),
        ' ',
        this.tok(op),
      ];
      return { k: 'rhs', head, rhs: this.expr(elems.slice(p + 1), child) };
    }

    if (split.kind === 'ternary') {
      const p = at[0];
      const elseAt = elems.findIndex((e, j) => j > p && isWord(e, 'else'));
      const then = this.expr(elems.slice(0, p), child);
      if (elseAt < 0) {
        return [
          then,
          ' ',
          this.tok(elems[p] as TokNode),
          ' ',
          this.expr(elems.slice(p + 1), child),
        ];
      }
      // The break before `else` depends on the line that holds `else` only:
      // a body that the `else` branch expands (`else do { … }`) does not
      // move `else` to the next line.
      const id = Symbol('ternary');
      const elseDoc: Doc = [
        this.tok(elems[elseAt] as TokNode),
        ' ',
        this.expr(elems.slice(elseAt + 1), child),
      ];
      return [
        group(
          [
            then,
            ' ',
            this.tok(elems[p] as TokNode),
            ' ',
            this.expr(elems.slice(p + 1, elseAt), child),
            indent(line),
          ],
          false,
          id
        ),
        ifBreak(indent(elseDoc), elseDoc, id),
      ];
    }

    // A chain of operators of the same precedence.
    const operands: Elem[][] = [];
    let start = 0;
    for (const p of at) {
      operands.push(elems.slice(start, p));
      start = p + 1;
    }
    operands.push(elems.slice(start));
    const parts: Doc[] = [];
    const rest: Doc[] = [];
    operands.forEach((operand, i) => {
      const verbatimOperand = i > 0 && isWord(elems[at[i - 1]], 'is');
      const doc = this.expr(
        operand,
        verbatimOperand ? { ...child, verbatim: true } : child
      );
      if (i === 0) {
        parts.push(doc);
        return;
      }
      const op = elems[at[i - 1]] as TokNode;
      const opDoc = this.tok(op);
      if (split.kind === 'tight') rest.push(opDoc, doc);
      else if (split.kind === 'unbreakable') rest.push(' ', opDoc, ' ', doc);
      else if (ctx.breakAfterOperators) rest.push(' ', opDoc, line, doc);
      else rest.push(line, opDoc, ' ', doc);
    });
    if (split.kind !== 'breakable') return [...parts, ...rest];
    return {
      k: 'group',
      c: [...parts, indent(rest, ctx.chainIndent)],
      brk: false,
      chain: { first: parts, rest },
    };
  }

  /** The target of an assignment, with the space of the source, except in
   * an index (`L[2*k] = …`), which is laid out as any expression:
   * `L[2 * k] = …`, and a chain of operators too long for the line breaks
   * as on the right side. A target with a type annotation
   * (`let x: list<real> = …`) keeps the space of the source. */
  private target(elems: Elem[], ctx: Context): Doc {
    const verbatim: Context = { ...ctx, verbatim: true, noBreak: true };
    if (elems.some((e) => isOperator(e, ':') || isBlock(e)))
      return this.expr(elems, verbatim);
    const index: Context = { ...ctx, verbatim: false, noBreak: true };
    const docs: Doc[] = [];
    elems.forEach((e, i) => {
      if (i > 0) docs.push(this.space(elems[i - 1], e, verbatim));
      const isIndex =
        i > 0 &&
        e.kind === 'group' &&
        e.open.tok.type === 'OPEN_BRACKET' &&
        !e.open.tok.precededByWhitespace;
      docs.push(this.elem(e, isIndex ? index : verbatim));
    });
    return docs;
  }

  /** Elements written side by side: a name and its call, a keyword and its
   * operand, a prefix or postfix operator. */
  private run(elems: Elem[], ctx: Context): Doc {
    const result: Doc[] = [];
    let docs = result;
    // The elements that follow a `<`, and the `>`, of a type written on
    // several lines: no space replaces the line break before them.
    const tight = new Set<Elem>();
    let afterLineComment = false;
    for (let i = 0; i < elems.length; i += 1) {
      const e = elems[i];
      const next = elems[i + 1];
      if (isTypeTrailingComma(elems[i - 1], e, next)) continue;
      if (i > 0) {
        // In a type, the line break after or before a comment stays: two
        // `//` comments cannot be on one line.
        const breaks =
          ctx.noTrailingComma === true &&
          (afterLineComment || firstTok([e])!.lead.some((c) => !c.inline));
        if (breaks) {
          // The lines after the first are indented.
          if (docs === result) {
            docs = [];
            result.push(indent(docs));
          }
          docs.push(hardline);
        } else if (!tight.has(e)) docs.push(this.space(elems[i - 1], e, ctx));
      }
      afterLineComment = lastTok([e])!.trail.some(endsLine);

      const end = ctx.verbatim ? typeArgumentsEnd(elems, i) : -1;
      if (end > i) {
        const span = elems.slice(i, end + 1);
        if (hasLineCommentInside(span)) {
          afterLineComment = lastTok(span)!.trail.some(endsLine);
          docs.push(this.typeArguments(span, ctx));
          i = end;
          continue;
        }
        for (let j = i + 1; j <= end; j += 1) {
          const [prev, cur] = [elems[j - 1], elems[j]];
          const first = firstTok([cur])!;
          // A comment keeps its space, and an operator other than `>` could
          // join the `<` or the `>` into one token.
          const isTight =
            first.tok.precededByLinebreak &&
            first.lead.length === 0 &&
            lastTok([prev])!.trail.length === 0 &&
            (j === i + 1
              ? !isOperator(cur)
              : first.tok.type === 'COMMA' ||
                (j === end &&
                  (!isOperator(prev) ||
                    closingAngles((prev as TokNode).text) > 0)));
          if (isTight) tight.add(cur);
        }
      }
      // The parameters of a function type (`(real,) -> real`) are not a tuple
      // of one element, whose comma stays. The braces of a record type are a
      // type also in an annotation.
      const isType =
        isOperator(next, '->') ||
        (ctx.verbatim && isRecordWord(elems[i - 1]) && isBrace(e));
      const elemCtx = isType ? { ...ctx, noTrailingComma: true } : ctx;
      docs.push(this.elem(e, elemCtx));
    }
    return result;
  }

  /** The `<…>` of a type that holds a comment at the end of a line or on a
   * line of its own, from its `<` to its `>`: an argument on each line, as
   * the fields of a record type. A single argument whose comments are all
   * inside its own brackets stays against the `<` and the `>`:
   * `list<record{` … `}>`. */
  private typeArguments(span: Elem[], ctx: Context): Doc {
    // Each `>` of a `>>` closes the `<…>` of its own level.
    const elems = span.flatMap(splitClosingAngles);
    const open = elems[0] as TokNode;
    const close = elems[elems.length - 1] as TokNode;
    const items: Elem[][] = [];
    let cur: Elem[] = [];
    let depth = 0;
    for (const e of elems.slice(1, -1)) {
      if (depth === 0 && e.kind === 'tok' && e.tok.type === 'COMMA') {
        // The comments of a separator go to the item before it.
        lastTok(cur)?.trail.push(...e.lead, ...e.trail);
        items.push(cur);
        cur = [];
        continue;
      }
      if (isTypeAngle(e)) depth += 1;
      else if (isOperator(e)) depth -= closingAngles((e as TokNode).text);
      cur.push(e);
    }
    if (cur.length > 0) items.push(cur);

    const itemCtx: Context = { ...ctx, noTrailingComma: true };
    if (
      items.length === 1 &&
      open.trail.length === 0 &&
      close.lead.length === 0 &&
      firstTok(items[0])!.lead.length === 0 &&
      lastTok(items[0])!.trail.length === 0
    )
      return [this.tok(open), this.run(items[0], itemCtx), this.tok(close)];

    const closeLead = close.lead.splice(0);
    const lines = items.map((item, i): Doc => {
      const [before, after] = trailingComments(lastTok(item)!.trail.splice(0));
      const comma = i < items.length - 1 ? ',' : '';
      return [hardline, this.run(item, itemCtx), before, comma, after];
    });
    return [
      this.tok(open),
      indent([...lines, ...closeLead.flatMap((c) => [hardline, c.text])]),
      hardline,
      this.tok(close),
    ];
  }

  /** Continue a run after an element (the rest of a statement after a
   * body). */
  private joinRun(before: Elem, elems: Elem[], ctx: Context): Doc {
    const docs: Doc[] = [];
    elems.forEach((e, i) => {
      docs.push(this.space(i === 0 ? before : elems[i - 1], e, ctx));
      docs.push(this.elem(e, ctx));
    });
    return docs;
  }

  private space(prev: Elem, cur: Elem, ctx: Context): Doc {
    const original = precededByWhitespace(cur) ? ' ' : '';
    if (!ctx.verbatim && isOperator(prev, ':')) return ' ';
    if (cur.kind === 'group') return original;
    if (isOperator(cur, '.')) return '';
    if (ctx.verbatim) return original;
    if (isOperator(cur, ':')) return '';
    return original;
  }

  private elem(e: Elem, ctx: Context): Doc {
    return e.kind === 'tok' ? this.tok(e) : this.group(e, ctx);
  }

  /** A bracket group: a list, a tuple, the arguments of a call, an index, a
   * dictionary, a parenthesized expression, a body. */
  private group(g: GroupNode, ctx: Context): Doc {
    if (g.isBlock) return group(this.block(g));
    // On one line, there is no place for a comment that ends its line.
    const noBreak =
      ctx.noBreak &&
      !hasLineCommentInside([g.open, ...g.items.flat(), g.close]);
    const open = this.tok(g.open);
    const closeLead = g.close.lead.splice(0);
    const close = this.tok(g.close);
    const child: Context = {
      chainIndent: 2,
      verbatim: ctx.verbatim,
      dictionary: g.open.tok.type === 'OPEN_BRACE',
      // In a type, the arguments of a variant (`data(record{…}, integer)`)
      // and the parameters of a protocol member are on one line each: the
      // tree holds the text of each, or a `tuple<…>` of their texts, which
      // is not in the source.
      noBreak:
        ctx.noBreak ||
        (ctx.noTrailingComma === true && g.open.tok.type === 'OPEN_PAREN'),
      // In a type, a group inside a group has no trailing comma either.
      noTrailingComma: ctx.noTrailingComma,
    };

    if (g.items.length === 0 && closeLead.length === 0) return [open, close];
    if (g.comprehension && g.items.length === 1)
      return this.comprehension(g.items[0], open, close, closeLead, child);

    // A comment before the last argument keeps it off the line of the call.
    const lastLead =
      (firstTok(g.items[g.items.length - 1] ?? [])?.lead.length ?? 0) > 0;
    const items = g.items.map((item) => {
      const last = lastTok(item);
      const trail = last ? last.trail.splice(0) : [];
      return { doc: this.expr(item, child), trail };
    });
    const comprehension = g.items.some((item) =>
      item.some((e, i) => i > 0 && isWord(e, 'for'))
    );
    // `(a,)` is a tuple of one element: its comma stays. In a type, it is the
    // parameter list of a function type.
    const keepComma =
      g.open.tok.type === 'OPEN_PAREN' &&
      !ctx.noTrailingComma &&
      !g.isCall &&
      g.items.length === 1 &&
      g.trailingComma;
    if (noBreak) {
      return [
        open,
        join(
          [',', ' '],
          items.map(({ doc, trail }) => [doc, ...trailingComments(trail)])
        ),
        keepComma ? ',' : '',
        close,
      ];
    }
    const trailingComma: Doc = keepComma
      ? ','
      : !comprehension &&
          !ctx.noTrailingComma &&
          !ctx.noBreak &&
          (g.items.length > 1 || g.trailingComma)
        ? ifBreak(',')
        : '';

    // The separators carry the comment at the end of an item's line. The
    // trailing comma follows the last item, outside a fill, so that it
    // depends on whether the group breaks, not on the line of the item.
    const parts: Doc[] = [];
    let lastComments: Doc = '';
    items.forEach(({ doc, trail }, i) => {
      const [before, after] = trailingComments(trail);
      if (i === items.length - 1) {
        parts.push([doc, before]);
        lastComments = after;
      } else {
        parts.push([doc, before, ',', after]);
        parts.push(line);
      }
    });
    const closing: Doc[] = closeLead.flatMap((c) => [hardline, c.text]);
    const force = g.hasComments || closeLead.length > 0 ? breakParent : '';

    const fillable =
      !comprehension &&
      g.items.length > 1 &&
      !g.hasComments &&
      g.items.every((item) => isLiteralItem(item));
    const body: Doc = fillable ? { k: 'fill', parts, reserve: 1 } : parts;
    const expanded = group([
      open,
      force,
      indent([softline, body, trailingComma, lastComments, ...closing]),
      softline,
      close,
    ]);

    // The last argument of a call, when it is a list or a function with a
    // body, opens on the line of the call: `map(xs, [` … `])`.
    const leading = items.slice(0, -1);
    if (
      g.isCall &&
      // Comments at the level of the call (a comment inside the last
      // argument is printed with it).
      !hasHard(open) &&
      !lastLead &&
      items.every(({ trail }) => trail.length === 0) &&
      closeLead.length === 0 &&
      !comprehension &&
      isHuggable(g.items[g.items.length - 1]) &&
      !g.items.slice(0, -1).some(isHuggable) &&
      !leading.some(({ doc }) => hasHard(doc))
    ) {
      return {
        k: 'choice',
        expanded,
        head: [open, ...leading.map(({ doc }) => [doc, ', '])],
        last: [items[items.length - 1].doc, close],
        // A list opens on the line of the call; a function opens there with
        // its parameters on one line, up to its body.
        lastMode: isList(g.items[g.items.length - 1]) ? 'break' : 'flat',
      };
    }
    return expanded;
  }

  /**
   * `[expr for x in xs, y in ys if cond]`: on one line when it fits;
   * otherwise the expression, the `for` clauses and each `if` filter start
   * a line of their own, as in Python's black.
   */
  private comprehension(
    item: Elem[],
    open: Doc,
    close: Doc,
    closeLead: Comment[],
    ctx: Context
  ): Doc {
    const last = lastTok(item);
    const trail = last ? last.trail.splice(0) : [];
    let forAt = item.findIndex((e, i) => i > 0 && isWord(e, 'for'));
    if (isWord(item[forAt - 1], 'parallel')) forAt -= 1;

    // The clauses, split before each `if`.
    const segments: Elem[][] = [];
    let cur: Elem[] = [];
    for (const e of item.slice(forAt)) {
      if (isWord(e, 'if') && cur.length > 0) {
        segments.push(cur);
        cur = [];
      }
      cur.push(e);
    }
    segments.push(cur);

    const segmentDocs = segments.map((segment) => {
      const docs: Doc[] = [];
      let k = 0;
      while (
        k < segment.length &&
        (isWord(segment[k], 'for') ||
          isWord(segment[k], 'parallel') ||
          isWord(segment[k], 'if'))
      ) {
        docs.push(this.tok(segment[k] as TokNode), ' ');
        k += 1;
      }
      // The parts between the commas: `x in xs, y in ys`.
      let part: Elem[] = [];
      for (const e of segment.slice(k)) {
        if (e.kind === 'tok' && e.tok.type === 'COMMA') {
          docs.push(this.expr(part, ctx), this.tok(e), ' ');
          part = [];
        } else part.push(e);
      }
      docs.push(this.expr(part, ctx));
      return docs;
    });

    const closing: Doc[] = closeLead.flatMap((c) => [hardline, c.text]);
    return group([
      open,
      indent([
        softline,
        this.expr(item.slice(0, forAt), ctx),
        ...segmentDocs.map((s) => [line, s]),
        ...trail.map(trailingComment),
        ...closing,
      ]),
      softline,
      close,
    ]);
  }

  /** A token with its comments. */
  private tok(node: TokNode): Doc {
    const docs: Doc[] = [];
    for (const c of node.lead) {
      if (c.inline) docs.push(c.text, ' ');
      else docs.push(c.text, hardline);
    }
    docs.push(node.text);
    for (const c of node.trail) docs.push(trailingComment(c));
    node.lead = [];
    node.trail = [];
    return docs.length === 1 ? docs[0] : docs;
  }
}

/** `true` for the name of a unit, as a pipe reads its stage. */
function namesUnit(name: string): boolean {
  if (!unitName(name)) return false;
  const unit = parseUnitDSL(unitSpelling(name, false));
  return typeof unit === 'string'
    ? getUnitDimension(unit) !== null
    : unit !== null;
}

/** The last token of a compound unit written tight after the pipe
 * `tokens[i]` (`v |> m/s`), or `i` when the stage is not one. */
function pipedUnitEnd(tokens: Token[], i: number): number {
  const first = tokens[i + 1];
  if (first?.type !== 'SYMBOL' || !unitName(first.text)) return i;
  const last = unitFactorsEnd(tokens, i + 1);
  return last > i + 1 &&
    tokens
      .slice(i + 1, last + 1)
      .every((t) => t.type !== 'SYMBOL' || namesUnit(t.text))
    ? last
    : i;
}

/** Keep a quantity literal, a compound unit after a pipe or with a `⋅`, or a
 * tight `!in` together when spacing operators. */
function mergeTokens(source: string, tokens: Token[]): Token[] {
  const result: Token[] = [];
  // The last token of a run of tight factors with no `⋅` (`a*b*c`), so that
  // each run is read once.
  let noDotEnd = -1;
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t.type === 'OPERATOR' && (t.text === '|>' || t.text === '~>')) {
      const last = pipedUnitEnd(tokens, i);
      if (last > i) {
        result.push(t, { ...tokens[i + 1], end: tokens[last].end });
        i = last;
        continue;
      }
    }
    // The lexer joins a colon and a following prefix, as in `{x:-1}`.
    if (t.type === 'OPERATOR' && /^:[^:=]/.test(t.text)) {
      result.push(
        { ...t, text: ':', end: t.start + 1 },
        {
          ...t,
          text: t.text.slice(1),
          start: t.start + 1,
          precededByWhitespace: false,
          precededByLinebreak: false,
        }
      );
      continue;
    }
    if (t.type === 'NUMBER') {
      const last = unitEnd(source, tokens, i);
      if (last > i) {
        result.push({ ...t, end: tokens[last].end });
        i = last;
        continue;
      }
    }
    // A `⋅` in a unit operand touches its factors, so the other operators of
    // the unit do too: `N⋅m/K`, not `N⋅m / K`.
    if (t.type === 'SYMBOL' && i > noDotEnd) {
      const last = unitFactorsEnd(tokens, i);
      if (tokens.slice(i, last).some((_, k) => isUnitDot(tokens, i + k))) {
        result.push({ ...t, end: tokens[last].end });
        i = last;
        continue;
      }
      noDotEnd = last;
    }
    const next = tokens[i + 1];
    if (
      t.type === 'OPERATOR' &&
      t.text === '!' &&
      next?.type === 'SYMBOL' &&
      next.text === 'in' &&
      !next.precededByWhitespace
    ) {
      result.push({ ...t, text: '!in', end: next.end });
      i += 1;
    } else result.push(t);
  }
  return result;
}

/** Whether no code can follow the comment `c` on its line. */
function endsLine(c: Comment): boolean {
  return !c.text.startsWith('/*') || c.text.includes('\n');
}

/** Whether a comment that ends its line, or that is on a line of its own, is
 * between the first and the last token of `elems`. */
function hasLineCommentInside(elems: Elem[]): boolean {
  const first = firstTok(elems);
  const last = lastTok(elems);
  return elems.some((e) =>
    e.kind === 'tok'
      ? (e !== first && e.lead.some((c) => !c.inline)) ||
        (e !== last && e.trail.some(endsLine))
      : hasLineCommentInside([e.open, ...e.items.flat(), e.close]) ||
        (e.open !== first && e.open.lead.some((c) => !c.inline)) ||
        (e.close !== last && e.close.trail.some(endsLine))
  );
}

/** A comment at the end of a line. */
function trailingComment(c: Comment): Doc {
  if (!endsLine(c)) return [' ', c.text];
  return [{ k: 'suffix', text: ` ${TRAILING_MARK}${c.text}` }, breakParent];
}

/** The comments after an item, before and after its comma. The block
 * comments before a comment that ends the line go before the comma: a comment
 * that follows another one on its line would go to the next item when the text
 * is read again. After a comment that ends the line, each one is on a line of
 * its own. */
function trailingComments(comments: Comment[]): [before: Doc, after: Doc] {
  const first = comments.findIndex(endsLine);
  if (first < 0) return ['', comments.map(trailingComment)];
  return [
    comments.slice(0, first).map(trailingComment),
    comments
      .slice(first)
      .map((c, i) => (i > 0 ? [hardline, c.text] : trailingComment(c))),
  ];
}

/** The statement `elems` without an `export` before its declaration. The
 * whole statement is laid out as the declaration alone, so a test of the
 * first word of a statement reads it here. */
function withoutExport(elems: Elem[]): Elem[] {
  return isWord(elems[0], 'export') ? elems.slice(1) : elems;
}

/** The first word of the declaration or construct `elems`, after `export`
 * and `hold`. */
function headWord(elems: Elem[]): Elem | undefined {
  const [first, second] = withoutExport(elems);
  return isWord(first, 'hold') ? second : first;
}

/** Whether `elems` is a type declaration: `type point = …`, or
 * `export type point = …`. */
function isTypeDeclaration(elems: Elem[]): boolean {
  const [first, name] = withoutExport(elems);
  return (
    isWord(first, 'type') && name?.kind === 'tok' && name.tok.type === 'SYMBOL'
  );
}

/** Whether `e` is the word before the braces of a record type. */
function isRecordWord(e: Elem | undefined): boolean {
  return isWord(e, 'record') || isWord(e, 'object');
}

function isBrace(e: Elem): boolean {
  return e.kind === 'group' && e.open.tok.type === 'OPEN_BRACE';
}

function isBlock(e: Elem | undefined): boolean {
  return e !== undefined && e.kind === 'group' && e.isBlock;
}

/** Whether `elems` is one list (`[…]`) or one call (`f(…)`). */
function isListOrCall(elems: Elem[]): boolean {
  const [a, b] = elems;
  if (elems.length === 1)
    return a.kind === 'group' && a.open.tok.type === 'OPEN_BRACKET';
  return (
    elems.length === 2 &&
    a.kind === 'tok' &&
    a.tok.type === 'SYMBOL' &&
    b.kind === 'group' &&
    b.isCall
  );
}

/** Whether an argument can open on the line of its call: a list
 * (`[…]`), or a function whose body is a block (`x => do { … }`). */
function isHuggable(item: Elem[]): boolean {
  if (isList(item)) return true;
  let arrow = item.length - 1;
  while (arrow >= 0 && !isOperator(item[arrow], '=>')) arrow -= 1;
  if (arrow < 0) return false;
  const body = item.slice(arrow + 1);
  if (body.length === 2 && isWord(body[0], 'do')) return isBlock(body[1]);
  return body.length === 1 && isBlock(body[0]);
}

/** Whether `item` is one list that is not empty. */
function isList(item: Elem[]): boolean {
  const [e] = item;
  return (
    item.length === 1 &&
    e.kind === 'group' &&
    e.open.tok.type === 'OPEN_BRACKET' &&
    e.items.length > 0
  );
}

/** Whether the `>` (or `>>`) that ends `item` closes a type argument:
 * every `>` of `item` matches a `<` written against the name before it
 * (`list<`). */
function closesTypeArgument(item: Elem[]): boolean {
  let open = 0;
  let close = 0;
  for (const e of item) {
    if (e.kind !== 'tok' || e.tok.type !== 'OPERATOR') continue;
    if (e.text === '<' && !e.tok.precededByWhitespace) open += 1;
    else close += closingAngles(e.text);
  }
  return close > 0 && open >= close;
}

/** The number of `>` of a token that closes type arguments: the lexer
 * reads `>>`, `>?` (`list<real>?`) and the `>+` and `>*` of a variadic
 * parameter as one token. */
function closingAngles(text: string): number {
  return /^(>+)[?+*]?$/.exec(text)?.[1].length ?? 0;
}

/** Whether `e` is a `<` written against the element before it, as the `<`
 * of a type is. */
function isTypeAngle(e: Elem): boolean {
  return isOperator(e, '<') && !precededByWhitespace(e);
}

/** The index in `elems`, the elements of a type or of a header, of the
 * token that closes the `<` of a type at `open` (`list<`), or `-1` when
 * `elems[open]` is not one. A `>` before an operand is a comparison, except
 * before the parameters of a generic function (`function f<T>(x: T)`). */
function typeArgumentsEnd(elems: Elem[], open: number): number {
  const name = elems[open - 1];
  if (
    !isTypeAngle(elems[open]) ||
    name?.kind !== 'tok' ||
    name.tok.type !== 'SYMBOL'
  )
    return -1;
  let depth = 0;
  for (let i = open; i < elems.length; i += 1) {
    const e = elems[i];
    if (e.kind !== 'tok' || e.tok.type !== 'OPERATOR') continue;
    if (isTypeAngle(e)) depth += 1;
    else depth -= closingAngles(e.text);
    if (depth > 0) continue;
    const next = elems[i + 1];
    const isComparison =
      next?.kind === 'group'
        ? !isBrace(next) && !isWord(elems[open - 2], 'function')
        : endsOperand(next) ||
          // At the end, `+` is the mark of a variadic parameter.
          (elems[i + 2] !== undefined &&
            ['-', '+', '!'].some((prefix) => isOperator(next, prefix)));
    return isComparison ? -1 : i;
  }
  return -1;
}

/** The elements for `e`: one for each `>` when it is a `>>` (or `>>?`), and
 * `e` otherwise. */
function splitClosingAngles(e: Elem): Elem[] {
  if (e.kind !== 'tok') return [e];
  const tokens = separateAngles([e.tok]);
  if (tokens.length === 1) return [e];
  return tokens.map((tok, i) => ({
    ...e,
    tok,
    text: tok.text,
    lead: i === 0 ? e.lead : [],
    trail: i === tokens.length - 1 ? e.trail : [],
  }));
}

/** The tokens, with a token for each `>` of a `>>` that the lexer reads as
 * one: `>>` and a `>` on each of two lines close the same types. */
function separateAngles(tokens: Token[]): Token[] {
  return tokens.flatMap((t) => {
    const count = t.type === 'OPERATOR' ? closingAngles(t.text) : 0;
    if (count < 2) return [t];
    return Array.from({ length: count }, (_, i) => {
      const start = t.start + i;
      const end = i === count - 1 ? t.end : start + 1;
      const text = t.text.slice(i, end - t.start);
      return i === 0
        ? { ...t, text, end }
        : {
            ...t,
            text,
            start,
            end,
            precededByWhitespace: false,
            precededByLinebreak: false,
          };
    });
  });
}

/** Whether `e` is the trailing comma of the `<…>` of a type
 * (`tuple<real, real,>`), with no comment attached: it is not written. The
 * comma between two `>` on one line (`tuple<list<real>,>`) is written. */
function isTypeTrailingComma(
  prev: Elem | undefined,
  e: Elem,
  next: Elem | undefined
): boolean {
  if (isOperator(prev) && closingAngles((prev as TokNode).text) > 0)
    return false;
  return (
    e.kind === 'tok' &&
    e.tok.type === 'COMMA' &&
    e.lead.length === 0 &&
    e.trail.length === 0 &&
    isOperator(next) &&
    closingAngles((next as TokNode).text) > 0
  );
}

/** The number of `<` of a type (`tuple<`, written against its name) that
 * are open at the end of `elems`. A `<` counts only in a type: after `:`
 * or `->` or `is`, in a `type` or `function` statement, or when `inType`;
 * elsewhere `a<b` is a comparison. */
function typeArgumentDepth(elems: Elem[], inType = false): number {
  const [first] = withoutExport(elems);
  inType ||=
    isWord(first, 'type') ||
    isWord(first, 'function') ||
    isWord(first, 'hold') ||
    isWord(first, 'protocol');
  let depth = 0;
  for (const e of elems) {
    if (isWord(e, 'is')) inType = true;
    if (e.kind !== 'tok' || e.tok.type !== 'OPERATOR') continue;
    if (e.text === ':' || e.text === '->') inType = true;
    else if (!inType) continue;
    else if (e.text === '<' && !e.tok.precededByWhitespace) depth += 1;
    else depth = Math.max(0, depth - closingAngles(e.text));
  }
  return depth;
}

/** Whether `item` has a comma at its top level outside the `<…>` of a
 * type. */
function hasCommaOutsideTypeArguments(item: Elem[]): boolean {
  return item.some(
    (e, i) =>
      e.kind === 'tok' &&
      e.tok.type === 'COMMA' &&
      (typeArgumentDepth(item.slice(0, i)) === 0 ||
        !item
          .slice(i + 1)
          .some((x) => isOperator(x) && closingAngles((x as TokNode).text) > 0))
  );
}

/** Whether a `{` written right after `elems` opens a body: `elems` is
 * the header of a construct up to its `)` (`function f()`, `while (c)`),
 * or ends with `else` or `do`. */
function opensBodyWithoutSpace(elems: Elem[]): boolean {
  const last = elems[elems.length - 1];
  if (isWord(last, 'else') || isWord(last, 'do')) return true;
  if (last?.kind !== 'group' || last.open.tok.type !== 'OPEN_PAREN')
    return false;
  const head = headWord(elems);
  return (
    head?.kind === 'tok' &&
    head.tok.type === 'SYMBOL' &&
    (CONSTRUCT_WORDS.has(head.text) || head.text === 'if')
  );
}

/** Whether `elems`, the start of a `function` or `protocol` statement,
 * ends with a type that ends with `>` or `?` (`-> list<T>`): the brace
 * after it opens the body. */
function endsTypeOfHeader(elems: Elem[]): boolean {
  const head = headWord(elems);
  if (!isWord(head, 'function') && !isWord(head, 'protocol')) return false;
  const last = elems[elems.length - 1];
  return (
    isOperator(last, '?') ||
    (isOperator(last) && closingAngles((last as TokNode).text) > 0)
  );
}

function endsOperandOrWord(e: Elem | undefined): boolean {
  if (e === undefined) return false;
  if (isWord(e, 'do') || isWord(e, 'else')) return true;
  if (e.kind === 'tok' && e.tok.type === 'SYMBOL') return true;
  return endsOperand(e);
}

/** Whether a comment is attached to a token of `elems`. */
function haveComments(elems: Elem[]): boolean {
  return elems.some((e) =>
    e.kind === 'tok'
      ? e.lead.length > 0 || e.trail.length > 0
      : e.hasComments ||
        e.open.trail.length > 0 ||
        e.close.lead.length > 0 ||
        e.open.lead.length > 0 ||
        e.close.trail.length > 0
  );
}

/**
 * Move the comments between the branch `body` and the `else` that starts
 * `rest` into the branch that each describes. The `}` and the `else` are
 * written on one line, which has no place for a comment that ends its line.
 *
 * A comment on the line of the `}` goes to the end of `body`. A comment on a
 * line before the `else` goes to the start of the next branch, or to the end
 * of `body` when it would pass another comment on the way.
 */
function keepCommentsInBranches(body: GroupNode, rest: Elem[]): void {
  const elseTok = rest[0] as TokNode;
  const toEnd = body.close.trail.some(endsLine)
    ? body.close.trail.splice(0)
    : [];
  const beforeElse = elseTok.lead.filter((c) => !c.inline);
  elseTok.lead = elseTok.lead.filter((c) => c.inline);

  if (toEnd.length > 0) {
    const last = lastTok(body.items[0] ?? []);
    // On the line of the statement, when the branch is one statement with
    // no body of its own.
    if (
      last !== undefined &&
      last.tok.type !== 'CLOSE_BRACE' &&
      body.items.length === 1 &&
      body.close.lead.length === 0 &&
      !last.trail.some(endsLine)
    )
      last.trail.push(...toEnd);
    else body.close.lead.push(...toEnd);
    body.hasComments = true;
  }

  if (beforeElse.length > 0) {
    const nextAt = rest.findIndex((e) => isBlock(e));
    const next = rest[nextAt] as GroupNode | undefined;
    if (
      next !== undefined &&
      !haveComments(rest.slice(0, nextAt)) &&
      next.open.lead.length === 0 &&
      next.open.trail.length === 0
    ) {
      const first = firstTok(next.items[0] ?? []) ?? next.close;
      first.lead.unshift(...beforeElse);
      next.hasComments = true;
    } else {
      body.close.lead.push(...beforeElse);
      body.hasComments = true;
    }
  }
}

function groupHasComments(g: GroupNode): boolean {
  return (
    g.open.trail.length > 0 ||
    g.close.lead.length > 0 ||
    g.items.some((item) => haveComments(item))
  );
}

const ASSIGNMENT_OPERATORS = new Set(['=', ':=', '+=', '-=', '*=', '/=']);

function isAssignment(e: Elem): boolean {
  return (
    e.kind === 'tok' &&
    e.tok.type === 'OPERATOR' &&
    ASSIGNMENT_OPERATORS.has(e.text)
  );
}

/** A literal element of a data table: a number, a string, a name, a
 * negative number, `key -> value`, or a list or tuple of these. */
function isLiteralItem(item: Elem[]): boolean {
  const atom = (e: Elem | undefined): boolean => {
    if (e === undefined) return false;
    if (e.kind === 'group')
      return (
        !e.isBlock &&
        e.open.tok.type !== 'OPEN_BRACE' &&
        e.items.length > 0 &&
        e.items.every((it) => isLiteralItem(it))
      );
    return (
      e.tok.type === 'NUMBER' ||
      e.tok.type === 'STRING' ||
      (e.tok.type === 'SYMBOL' && !CONTINUING_WORDS.has(e.text))
    );
  };
  if (item.length === 1) return atom(item[0]);
  if (item.length === 2)
    return (
      isOperator(item[0], '-') &&
      item[1].kind === 'tok' &&
      item[1].tok.type === 'NUMBER'
    );
  if (item.length === 3)
    return isOperator(item[1], '->') && atom(item[0]) && atom(item[2]);
  return false;
}

type Split = {
  kind: 'rhs' | 'ternary' | 'tight' | 'unbreakable' | 'breakable';
  positions: number[];
};

/** Operators written without spaces: `x^2`, `1..10`. */
const TIGHT = new Set(['^', '**', '..']);

/** Whether the tight operator `op` can touch `elems[j]`, its right operand:
 * a prefix `-` or `!` only when the lexer reads the run as two tokens, and
 * no other operator follows it (`x^-!b` would lex `^-!` as one token). */
function touchesRight(op: string, elems: Elem[], j: number): boolean {
  const first = firstTok([elems[j]]);
  if (!isOperator(first)) return true;
  return isInfixThenPrefix(op + first!.text) && !isOperator(elems[j + 1]);
}
/** Operators after which the right side is laid out as for `=`. */
const RHS = new Set([...ASSIGNMENT_OPERATORS, '=>', '->']);

/** The positions of the operators of lowest precedence in `elems`. */
function findSplit(
  elems: Elem[],
  asymmetric: ReadonlySet<number>
): Split | undefined {
  let best = Infinity;
  let positions: number[] = [];
  let bestKind: Split['kind'] = 'breakable';
  for (let i = 1; i < elems.length - 1; i += 1) {
    const e = elems[i];
    if (e.kind !== 'tok') continue;
    if (!endsOperand(elems[i - 1])) continue;
    let prec: number | undefined;
    let kind: Split['kind'] = 'breakable';
    if (e.tok.type === 'OPERATOR') {
      const def = infixOperatorForSymbol(e.text);
      if (def === undefined) continue;
      // The whitespace rule: an infix operator has space on both sides or on
      // neither. The parser also reads an assignment (`x= 1`), and with a
      // warning another operator (`a* b`), that has space on one side.
      if (
        e.tok.precededByWhitespace !== precededByWhitespace(elems[i + 1]) &&
        !ASSIGNMENT_OPERATORS.has(e.text) &&
        !asymmetric.has(e.tok.start)
      )
        continue;
      prec = def.precedence;
      const left = elems[i - 1];
      if (RHS.has(e.text)) kind = 'rhs';
      else if (
        (e.text === '^' || e.text === '**') &&
        left.kind === 'tok' &&
        left.tok.type === 'NUMBER' &&
        left.text !== left.tok.text
      )
        // Closing up `2 m ^ 2` would square only the unit.
        kind = 'unbreakable';
      else if (
        TIGHT.has(e.text) &&
        !isOperator(lastTok([elems[i - 1]])) &&
        touchesRight(e.text, elems, i + 1)
      )
        // Written against an operator, `^` would join it into one token
        // (`x! ^ 2` is not `x!^2`): the spaces stay. A prefix `-` or `!`
        // that the lexer splits off may touch it (`x^-1`).
        kind = 'tight';
    } else if (e.tok.type === 'SYMBOL') {
      if (e.text === 'and' || e.text === 'or') {
        prec = e.text === 'and' ? 50 : 40;
      } else if (e.text === 'in' || e.text === 'is') {
        prec = 60;
        kind = 'unbreakable';
      } else if (e.text === 'if') {
        prec = 35;
        kind = 'ternary';
      } else if (e.text === 'for') {
        prec = 1;
        kind = 'unbreakable';
      }
    }
    if (prec === undefined) continue;
    if (prec < best) {
      best = prec;
      positions = [i];
      bestKind = kind;
    } else if (prec === best && kind === bestKind) positions.push(i);
  }
  if (positions.length === 0) return undefined;
  // A right-associative layout splits at the first operator only.
  if (bestKind === 'rhs' || bestKind === 'ternary')
    positions = positions.slice(0, 1);
  // `else` is not a split of its own: it belongs to its `if`.
  return { kind: bestKind, positions };
}

//
// ─── Printing ────────────────────────────────────────────────────────────────
//

type Mode = 'flat' | 'break';
type Cmd = [indent: number, mode: Mode, doc: Doc];

const hardCache = new WeakMap<object, boolean>();

/** Whether the document holds a forced line break. */
function hasHard(doc: Doc): boolean {
  if (typeof doc === 'string') return doc.includes('\n');
  const cached = hardCache.get(doc);
  if (cached !== undefined) return cached;
  let result: boolean;
  if (Array.isArray(doc)) result = doc.some(hasHard);
  else {
    switch (doc.k) {
      case 'line':
        result = doc.hard;
        break;
      case 'breakParent':
        result = true;
        break;
      case 'group':
      case 'indent':
        result = hasHard(doc.c);
        break;
      case 'fill':
        result = doc.parts.some(hasHard);
        break;
      case 'ifBreak':
        result = hasHard(doc.b);
        break;
      case 'rhs':
        result = hasHard(doc.head) || hasHard(doc.rhs);
        break;
      case 'choice':
        result = hasHard(doc.expanded);
        break;
      case 'verbatim':
        result = doc.text.includes('\n');
        break;
      default:
        result = false;
    }
  }
  hardCache.set(doc, result);
  return result;
}

/** Whether the document has a place where a line can break. */
function hasLine(doc: Doc): boolean {
  if (typeof doc === 'string') return false;
  if (Array.isArray(doc)) return doc.some(hasLine);
  switch (doc.k) {
    case 'line':
      return true;
    case 'group':
    case 'indent':
      return hasLine(doc.c);
    case 'fill':
      return doc.parts.some(hasLine);
    case 'ifBreak':
      return hasLine(doc.b);
    case 'rhs':
    case 'choice':
      return true;
    default:
      return false;
  }
}

function isBroken(g: { c: Doc; brk: boolean }): boolean {
  return g.brk || hasHard(g.c);
}

/** Whether `next`, then the rest of the commands up to the first line
 * break, fit in `width` columns. */
function fits(
  next: Cmd,
  rest: Cmd[],
  width: number,
  mustBeFlat: boolean
): boolean {
  const cmds: Cmd[] = [next];
  let restIndex = rest.length;
  while (width >= 0) {
    const cmd = cmds.pop();
    if (cmd === undefined) {
      if (restIndex === 0) return true;
      cmds.push(rest[--restIndex]);
      continue;
    }
    const [ind, mode, doc] = cmd;
    if (typeof doc === 'string') {
      const nl = doc.indexOf('\n');
      if (nl >= 0) return width - nl >= 0;
      width -= doc.length;
      continue;
    }
    if (Array.isArray(doc)) {
      for (let i = doc.length - 1; i >= 0; i -= 1)
        cmds.push([ind, mode, doc[i]]);
      continue;
    }
    switch (doc.k) {
      case 'indent':
        cmds.push([ind + doc.n, mode, doc.c]);
        break;
      case 'group': {
        if (mustBeFlat && isBroken(doc)) return false;
        cmds.push([ind, isBroken(doc) ? 'break' : mode, doc.c]);
        break;
      }
      case 'fill':
        for (let i = doc.parts.length - 1; i >= 0; i -= 1)
          cmds.push([ind, mode, doc.parts[i]]);
        break;
      case 'ifBreak': {
        const m = doc.id ? (groupModes.get(doc.id) ?? 'flat') : mode;
        cmds.push([ind, mode, m === 'break' ? doc.b : doc.f]);
        break;
      }
      case 'line':
        if (mode === 'break' || doc.hard) return true;
        if (!doc.soft) width -= 1;
        break;
      case 'rhs':
        cmds.push([ind, mode, [doc.head, ' ', doc.rhs]]);
        break;
      case 'choice':
        cmds.push([ind, mode, doc.expanded]);
        break;
      case 'verbatim':
        cmds.push([ind, mode, doc.text]);
        break;
      default:
        break;
    }
  }
  return false;
}

/** The mode chosen for each group with an id, during one printing. */
const groupModes = new Map<symbol, Mode>();

function printDoc(doc: Doc, width: number): string {
  groupModes.clear();
  const out: string[] = [];
  let pos = 0;
  let suffixes: string[] = [];
  const cmds: Cmd[] = [[0, 'break', doc]];

  const trim = (): void => {
    while (out.length > 0) {
      const last = out[out.length - 1];
      const trimmed = last.replace(/[ \t]+$/, '');
      if (trimmed.length > 0 || last.length === 0) {
        out[out.length - 1] = trimmed;
        if (trimmed.length > 0) break;
      }
      if (trimmed.length === 0) out.pop();
      else break;
    }
  };

  while (cmds.length > 0) {
    const [ind, mode, d] = cmds.pop()!;
    if (typeof d === 'string') {
      out.push(d);
      const nl = d.lastIndexOf('\n');
      pos = nl >= 0 ? d.length - nl - 1 : pos + d.length;
      continue;
    }
    if (Array.isArray(d)) {
      for (let i = d.length - 1; i >= 0; i -= 1) cmds.push([ind, mode, d[i]]);
      continue;
    }
    switch (d.k) {
      case 'indent':
        cmds.push([ind + d.n, mode, d.c]);
        break;
      case 'group': {
        let m: Mode;
        if (mode === 'flat' && !isBroken(d)) m = 'flat';
        else if (
          !isBroken(d) &&
          fits([ind, 'flat', d.c], cmds, width - pos, false)
        )
          m = 'flat';
        else m = 'break';
        if (d.id) groupModes.set(d.id, m);
        cmds.push([ind, m, d.c]);
        break;
      }
      case 'fill': {
        const rem = width - pos;
        const parts = d.parts;
        if (parts.length === 0) break;
        if (mode === 'flat') {
          cmds.push([ind, 'flat', parts]);
          break;
        }
        const [content, whitespace] = parts;
        const reserve = parts.length <= 2 ? d.reserve : 0;
        const contentFlat: Cmd = [ind, 'flat', content];
        const contentBreak: Cmd = [ind, 'break', content];
        const contentFits = fits(contentFlat, [], rem - reserve, true);
        if (parts.length === 1) {
          cmds.push(contentFits ? contentFlat : contentBreak);
          break;
        }
        const wsFlat: Cmd = [ind, 'flat', whitespace];
        const wsBreak: Cmd = [ind, 'break', whitespace];
        if (parts.length === 2) {
          if (contentFits) cmds.push(wsFlat, contentFlat);
          else cmds.push(wsBreak, contentBreak);
          break;
        }
        const remaining: Cmd = [
          ind,
          mode,
          { k: 'fill', parts: parts.slice(2), reserve: d.reserve },
        ];
        const second = parts[2];
        const bothReserve = parts.length === 3 ? d.reserve : 0;
        const bothFit = fits(
          [ind, 'flat', [content, whitespace, second]],
          [],
          rem - bothReserve,
          true
        );
        if (bothFit) cmds.push(remaining, wsFlat, contentFlat);
        else if (contentFits) cmds.push(remaining, wsBreak, contentFlat);
        else cmds.push(remaining, wsBreak, contentBreak);
        break;
      }
      case 'ifBreak': {
        const m = d.id ? (groupModes.get(d.id) ?? 'flat') : mode;
        cmds.push([ind, mode, m === 'break' ? d.b : d.f]);
        break;
      }
      case 'suffix':
        suffixes.push(d.text);
        break;
      case 'breakParent':
        break;
      case 'line': {
        if (mode === 'flat' && !d.hard) {
          if (!d.soft) {
            out.push(' ');
            pos += 1;
          }
          break;
        }
        if (suffixes.length > 0) {
          cmds.push([ind, mode, d]);
          for (let i = suffixes.length - 1; i >= 0; i -= 1)
            cmds.push([ind, mode, suffixes[i]]);
          suffixes = [];
          break;
        }
        trim();
        out.push('\n' + ' '.repeat(ind));
        pos = ind;
        break;
      }
      case 'verbatim': {
        cmds.push([ind, mode, shiftLines(d.text, d.column, pos, d.fixed)]);
        break;
      }
      case 'choice': {
        if (
          mode === 'flat' ||
          (!hasHard(d.expanded) &&
            fits([ind, 'flat', d.expanded], cmds, width - pos, false))
        ) {
          cmds.push([ind, 'flat', d.expanded]);
          break;
        }
        // The head flat, then the last argument up to its first line break.
        if (
          fits(
            [ind, 'flat', d.head],
            [...cmds, [ind, d.lastMode, d.last]],
            width - pos,
            false
          )
        ) {
          cmds.push([ind, 'break', d.last], [ind, 'flat', d.head]);
          break;
        }
        cmds.push([ind, 'break', d.expanded]);
        break;
      }
      case 'rhs': {
        const all: Doc = [d.head, ' ', d.rhs];
        if (mode === 'flat') {
          cmds.push([ind, 'flat', all]);
          break;
        }
        // The right side follows the last line of a left side on several
        // lines: its place is chosen after the left side is printed.
        if (hasHard(d.head)) {
          cmds.push([ind, mode, { k: 'rhs', head: '', rhs: d.rhs }]);
          cmds.push([ind, 'break', d.head]);
          break;
        }
        if (
          !hasHard(d.rhs) &&
          fits([ind, 'flat', all], cmds, width - pos, true)
        ) {
          cmds.push([ind, 'flat', all]);
          break;
        }
        // The right side on the next line, when it fits there whole (or when
        // it cannot break at all).
        const nextLine =
          !hasHard(d.rhs) &&
          (fits([ind + 2, 'flat', d.rhs], cmds, width - ind - 2, true) ||
            !hasLine(d.rhs));
        if (nextLine) {
          cmds.push([ind + 2, 'flat', d.rhs]);
          cmds.push([ind + 2, 'break', hardline]);
          cmds.push([ind, 'break', d.head]);
          break;
        }
        // A chain of operators whose first operand does not fit on the line
        // of `=` but fits on the next line: a break after `=`, then one
        // operand per line, each one level in.
        const chain =
          typeof d.rhs === 'object' &&
          !Array.isArray(d.rhs) &&
          d.rhs.k === 'group'
            ? d.rhs.chain
            : undefined;
        if (
          chain !== undefined &&
          !fits(
            [ind, 'flat', [d.head, ' ', chain.first]],
            [],
            width - pos,
            true
          ) &&
          fits([ind + 2, 'flat', chain.first], [], width - ind - 2, true)
        ) {
          cmds.push([ind + 2, 'break', [chain.first, chain.rest]]);
          cmds.push([ind + 2, 'break', hardline]);
          cmds.push([ind, 'break', d.head]);
          break;
        }
        cmds.push([ind, 'break', all]);
        break;
      }
    }
  }
  for (const s of suffixes) out.push(s);
  trim();
  return out.join('');
}

/**
 * Align the comments at the end of consecutive lines one space after the
 * longest line of the run, and remove the marks. A run whose alignment
 * would pass the margin keeps one space before each comment.
 */
function alignTrailingComments(text: string, margin: number): string {
  const lines = text.split('\n');
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].includes(TRAILING_MARK)) {
      i += 1;
      continue;
    }
    let j = i;
    while (j < lines.length && lines[j].includes(TRAILING_MARK)) j += 1;
    const run = lines.slice(i, j).map((l) => {
      const at = l.indexOf(TRAILING_MARK);
      return { code: l.slice(0, at).trimEnd(), comment: l.slice(at + 1) };
    });
    const column = Math.max(...run.map((r) => r.code.length)) + 1;
    const aligned =
      run.length > 1 &&
      run.every(
        (r) =>
          column + r.comment.length <= margin ||
          r.code.length + 1 + r.comment.length > margin
      );
    run.forEach((r, k) => {
      lines[i + k] = aligned
        ? r.code.padEnd(column) + r.comment
        : `${r.code} ${r.comment}`;
    });
    i = j;
  }
  return lines.join('\n');
}

//
// ─── The guard and the cursor ────────────────────────────────────────────────
//

/**
 * Whether `a`, the parse of `source`, and `b`, the parse of `text`, are the
 * same program: the same MathJSON without the source offsets.
 *
 * The tree holds a type as its source text (`record{x: real, y: real}`),
 * with its spaces and line breaks, which the formatter changes. So two
 * strings that differ match when each is the text of its source at its
 * offsets (a type, not a string literal, whose text has quotes) and both
 * have the same tokens, not counting a trailing comma.
 */
function sameProgram(
  a: unknown,
  source: string,
  b: unknown,
  text: string
): boolean {
  if (Array.isArray(a)) {
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((x, i) => sameProgram(x, source, b[i], text))
    );
  }
  if (a === null || typeof a !== 'object') return a === b;
  if (b === null || typeof b !== 'object' || Array.isArray(b)) return false;
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  // The value of a position or clock pragma (the parser option
  // `pragmasAsWritten`) depends on the line and on the time of the parse.
  if ('pragma' in ra || 'pragma' in rb) return ra.pragma === rb.pragma;
  const keys = (r: Record<string, unknown>): string[] =>
    Object.keys(r).filter((k) => k !== 'sourceOffsets' && k !== 'sourceUrl');
  const ka = keys(ra);
  const kb = keys(rb);
  if (ka.length !== kb.length || ka.some((k) => !(k in rb))) return false;
  return ka.every((k) => {
    if (
      k === 'str' &&
      typeof ra.str === 'string' &&
      typeof rb.str === 'string' &&
      ra.str !== rb.str
    ) {
      try {
        const ta = tokenTexts(ra.str);
        return (
          sameTexts(ta, tokenTexts(rb.str)) &&
          isSourceText(ta, ra, source) &&
          isSourceText(ta, rb, text)
        );
      } catch {
        return false;
      }
    }
    return sameProgram(ra[k], source, rb[k], text);
  });
}

/** Whether `tokens`, the tokens of the string of `node`, are tokens of
 * `source` at the offsets of the node, one after the other: the string is
 * a type written in the source. The offsets of the type of a variant
 * (`data(record{…})`) are those of the whole declaration. The text of a
 * string literal is inside one token, so it does not match. */
function isSourceText(
  tokens: string[],
  node: Record<string, unknown>,
  source: string
): boolean {
  const offsets = node.sourceOffsets;
  if (!Array.isArray(offsets) || offsets.length !== 2) return false;
  const [start, end] = offsets as [number, number];
  const all = tokenTexts(source.slice(start, end));
  const isRun = (run: string[]): boolean => {
    for (let i = 0; i + run.length <= all.length; i += 1)
      if (sameTexts(run, all.slice(i, i + run.length))) return true;
    return false;
  };
  if (isRun(tokens)) return true;
  // The parser adds `: Self` to the first parameter of a protocol member
  // (`function f(self, x: real) -> real`) when it has no type.
  if (
    tokens[0] === 'OPEN_PAREN (' &&
    tokens[2] === 'OPERATOR :' &&
    tokens[3] === 'SYMBOL Self' &&
    isRun([...tokens.slice(0, 2), ...tokens.slice(4)])
  )
    return true;
  // The arguments of a variant (`data(a, b)`) are the type `tuple<a, b>`:
  // the tokens between `tuple<` and its `>` are in the source.
  return (
    tokens[0] === 'SYMBOL tuple' &&
    tokens[1] === 'OPERATOR <' &&
    tokens[tokens.length - 1] === 'OPERATOR >' &&
    isRun(tokens.slice(2, -1))
  );
}

/** The type and the text of each token of `s`, the text of a type, without
 * the space, the line breaks and the comments between them, and without a
 * trailing comma before a `}`, a `)` or a `>`. The formatter removes that
 * comma, and a type is the same with and without it. */
function tokenTexts(s: string): string[] {
  const tokens = separateAngles(tokenize(s)).filter((t) => t.type !== 'EOF');
  return tokens
    .filter((t, i) => {
      const next = tokens[i + 1];
      return !(
        t.type === 'COMMA' &&
        next !== undefined &&
        (next.type === 'CLOSE_BRACE' ||
          next.type === 'CLOSE_PAREN' ||
          (next.type === 'OPERATOR' && closingAngles(next.text) > 0))
      );
    })
    .map((t) => `${t.type} ${t.text}`);
}

function sameTexts(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((t, i) => t === b[i]);
}

/** The offset in `text` of the position `cursor` of `source`: the same
 * place in the same token (commas and semicolons, which the formatter adds
 * and removes, are not counted). */
function mapCursor(tokens: Token[], text: string, cursor: number): number {
  const significant = (ts: Token[]): Token[] =>
    separateAngles(ts).filter(
      (t) => t.type !== 'COMMA' && t.type !== 'SEMICOLON'
    );
  const before = significant(tokens);
  const after = significant(tokenize(text));
  let index = -1;
  for (let i = 0; i < before.length; i += 1) {
    if (before[i].start <= cursor) index = i;
    else break;
  }
  if (index < 0) return 0;
  const tok = before[index];
  const target = after[index];
  if (target === undefined || target.type === 'EOF') return text.length;
  if (cursor <= tok.end) return target.start + (cursor - tok.start);
  return target.end;
}
