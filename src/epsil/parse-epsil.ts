import { MathJsonExpression } from '../math-json/types.js';
import { Origin } from '../common/debug.js';
import type { DeadlineFrame } from '../common/interruptible.js';

import { ParsingDiagnostic } from './diagnostics.js';
import type { Island, IslandNames, IslandParser } from './latex-islands.js';
import { tokenize } from './lexer.js';
import { Parser } from './parser.js';
import type { Token } from './tokens.js';
import {
  CONTEXTUAL_STATEMENT_WORDS,
  RESERVED_WORDS,
} from './reserved-words.js';

/**
 * `7 // 2` is `7` followed by a line comment — the Python floor-division
 * reflex, which silently truncates the statement. Warn when code precedes
 * `//` on the same line and the comment text is pure arithmetic (digits,
 * operators, and parentheses only, with at least one digit). Prose comments
 * (`// the 2nd item`) and expected-output annotations (`// ➔ 21`) contain
 * other characters and never match. A comment that holds `..` (`// 0..25`)
 * gives the range of a value: no divisor is a range, so it does not match.
 * A comment after a statement that is one whole call of the command `print`
 * (`print(f(3)) // 9`) gives the expected output: the statement has no value
 * to divide, so it does not match ({@link printStatementEnds}).
 */
function lintFloorDivisionComments(
  source: string,
  diagnostics: ParsingDiagnostic[],
  deadline?: DeadlineFrame
): void {
  const suspicious =
    /^(.*?[^\s/])[ \t]*\/\/(?!\/)(?!.*\.\.)[ \t]*[\d+\-*/(). \t]*\d[\d+\-*/(). \t]*\r?$/;
  let offset = 0;
  // The ends of the `print` statements, found when a line needs them.
  let printEnds: Set<number> | undefined;
  for (const line of source.split('\n')) {
    const m = suspicious.exec(line);
    if (
      m !== null &&
      !(
        m[1].includes(')') &&
        (printEnds ??= printStatementEnds(source, deadline)).has(
          offset + m[1].length
        )
      )
    ) {
      const commentStart = line.indexOf('//', m[1].length);
      diagnostics.push({
        severity: 'warning',
        message: ['floor-division-comment'],
        range: [offset + commentStart, offset + line.trimEnd().length],
      });
    }
    offset += line.length + 1;
  }
}

/**
 * The offset of the end of each statement of `source` that is one whole
 * call of the command `print`: the name starts a statement, and the
 * parenthesis that opens after it closes at the end of the statement, with
 * or without a `;`. The tokens are the lexer's, so a parenthesis in a string
 * or in a comment is not a delimiter.
 *
 * The set is empty when the source could bind the name `print`, since a
 * call of such a `print` can have a value: every `print` of the source must
 * be such a statement. A `print` anywhere else (a declaration, a parameter,
 * a pattern, a loop variable, an import, a variant of a `type`, a
 * definition `print(x) = …`, an operand), a name written between backticks
 * and the import of every name of a module all empty the set. The test
 * reads this source only: a `print` that a host or another cell of a
 * document defines is not seen.
 */
function printStatementEnds(
  source: string,
  deadline?: DeadlineFrame
): Set<number> {
  const none = new Set<number>();
  const ends = new Set<number>();
  const tokens = tokenize(source, deadline);

  // The index of the `)` that closes each `(`, in one pass.
  const closing = new Map<number, number>();
  const open: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type === 'OPEN_PAREN') open.push(i);
    else if (tokens[i].type === 'CLOSE_PAREN' && open.length > 0)
      closing.set(open.pop()!, i);
  }

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type === 'VERBATIM_SYMBOL' && token.text === '`print`')
      return none;
    if (token.type !== 'SYMBOL') continue;
    if (token.text === 'all' && tokens[i - 1]?.text === 'import') return none;
    if (token.text !== 'print') continue;

    if (!startsStatement(tokens, i)) return none;
    const close = closing.get(i + 1);
    if (close === undefined) return none;
    let after = tokens[close + 1];
    let end = tokens[close].end;
    if (after?.type === 'SEMICOLON') {
      end = after.end;
      after = tokens[close + 2];
    }
    if (
      after !== undefined &&
      after.type !== 'EOF' &&
      after.type !== 'CLOSE_BRACE' &&
      after.type !== 'SYMBOL' &&
      !after.precededByLinebreak
    )
      return none;
    if (after?.type === 'SYMBOL' && !after.precededByLinebreak) {
      // `print(1); print(2)`: the next statement on the line.
      if (tokens[close + 1].type !== 'SEMICOLON') return none;
      continue;
    }
    ends.add(end);
  }
  return ends;
}

/**
 * Whether the token `i` can start a statement: it is the first token, it
 * follows `;` or `{`, or it is the first token of a line whose previous
 * token ends an expression (a closing bracket, a literal, or a name that is
 * not a word of the language such as `function` or `let`).
 */
function startsStatement(tokens: readonly Token[], i: number): boolean {
  const before = tokens[i - 1];
  if (before === undefined) return true;
  if (before.type === 'SEMICOLON' || before.type === 'OPEN_BRACE') return true;
  if (!tokens[i].precededByLinebreak) return false;
  if (before.type === 'SYMBOL')
    return (
      !RESERVED_WORDS.has(before.text) &&
      !CONTEXTUAL_STATEMENT_WORDS.has(before.text)
    );
  return [
    'CLOSE_PAREN',
    'CLOSE_BRACKET',
    'CLOSE_BRACE',
    'NUMBER',
    'STRING',
    'VERBATIM_SYMBOL',
  ].includes(before.type);
}

/** Analyze the reported errors and combine them when possible */
export function analyzeErrors(
  errors: ParsingDiagnostic[]
): ParsingDiagnostic[] {
  const result: ParsingDiagnostic[] = [...errors];
  // @todo: could combine a 'string-literal-closing-delimiter-expected'
  // followed by a 'string-literal-opening-delimiter-expected'
  return result;
}

/**
 * Parse an Epsil source string into a MathJSON expression and a list of
 * diagnostics.
 *
 * The parser never throws (it accumulates diagnostics and recovers) with a
 * single exception: a `#error` pragma throws a `FatalParsingError`. It is
 * propagated to the caller (`executeEpsil` catches it and turns it into a
 * diagnostic, so a notebook cell never throws to the host — plan §5).
 * An explicitly supplied evaluation `deadline` is also allowed to throw its
 * cancellation so an execution host can stop parsing immediately.
 *
 * `options.parseLatex` reads the `$…$` islands. `islandParser(ce)` reads them
 * as `executeEpsil(ce, source)` does, with the names of the program. Without
 * the option, an island is the diagnostic `latex-parsing-unavailable`.
 *
 * `options.allowHostPragmas` (default `false`) gates the host-state pragmas
 * `#env`/`#navigator`: when off they emit a `host-pragma-disabled` diagnostic
 * instead of reading the host environment.
 *
 * `options.pragmasAsWritten` (default `false`) adds the key `pragma`, with
 * the name of the pragma, to the value of `#line`, `#column`, `#date` and
 * `#time`. The formatter uses it to compare two parses of one program: two
 * values with the same key are the same pragma, whatever the line or the
 * time of each parse. The result is for comparison, not for evaluation.
 *
 * `options.typeNames` seeds the type names an annotation may refer to (the
 * host's already-declared types — `executeEpsil` passes the engine's). A
 * `type` statement in the program extends the set. A name in neither is still a
 * parse-time `type-annotation-error`, so typos are caught early.
 *
 * `options.protocolNames` seeds the PROTOCOL names the engine knows. They are
 * deliberately NOT type names (ruling P8): the set is consulted only on the
 * unknown-type path, where a name it holds is reported as
 * `protocol-in-type-position` — with the constrained-variable spelling that was
 * meant — instead of a generic `Unknown type`.
 *
 * `options.sumVariants` maps each already-declared sum VARIANT name to the sum
 * that declared it. It is what keeps the sum-sugar trigger stable across
 * re-runs: `type X = red | green` is the sugar the first time (no arm names a
 * type), and the second time only because `red` and `green` are recognized as
 * X's own variants rather than as two unrelated known types.
 *
 * `options.typeParameters` gives the type parameters, with the text of each
 * bound, of a generic type that the host already declared. A conformance
 * with no `where` clause (`type box<T> is Sized`) gives its members the same
 * names and bounds. A `type` statement of the program takes precedence.
 *
 * `options.isLibraryFunction` says whether a name is a function of a library
 * of the engine. A definition in math style with such a name (`Sin(x) := 5`)
 * is then the error `assignment-to-library-function`: a program cannot
 * change a definition of the library.
 * `executeEpsil` passes the test of the engine. Without it, no name is a
 * library function.
 */
export function parseEpsil(
  source: string,
  url?: string,
  options?: {
    parseLatex?: (latex: string) => MathJsonExpression;
    allowHostPragmas?: boolean;
    pragmasAsWritten?: boolean;
    typeNames?: readonly string[];
    protocolNames?: readonly string[];
    sumVariants?: Readonly<Record<string, string>>;
    typeParameters?: (
      name: string
    ) => readonly { name: string; bound: string | null }[] | undefined;
    deadline?: DeadlineFrame;
    isLibraryFunction?: (name: string) => boolean;
  }
): [MathJsonExpression, ParsingDiagnostic[]] {
  return parseEpsilSource(source, url, options);
}

/** Internal consumers can retain the islands of the final parse only. */
export function parseEpsilSource(
  source: string,
  url: string | undefined,
  options: Parameters<typeof parseEpsil>[2],
  retained?: Island[]
): [MathJsonExpression, ParsingDiagnostic[]] {
  const parse = (
    parseLatex:
      ((latex: string, offset: number) => MathJsonExpression) | undefined
  ): { parser: Parser; value: MathJsonExpression } => {
    const parser = new Parser(source, {
      url,
      parseLatex,
      allowHostPragmas: options?.allowHostPragmas,
      pragmasAsWritten: options?.pragmasAsWritten,
      typeNames: options?.typeNames,
      protocolNames: options?.protocolNames,
      sumVariants: options?.sumVariants,
      typeParameters: options?.typeParameters,
      deadline: options?.deadline,
      isLibraryFunction: options?.isLibraryFunction,
    });
    const value = parser.parseProgram({ program: true }) ?? {
      fn: ['Program'],
      sourceOffsets: [0, source.length],
    };
    return { parser, value };
  };

  // The bindings around an island are known only when the whole program is
  // parsed: a `for` clause of a comprehension follows the body that reads its
  // variable. So a parse records the islands, and when an island calls a name
  // that the program binds as a variable that can only be a factor (`$A(3)$`
  // after `let A = 2`), has a subscript on a list or a function (`$x_1$` after
  // `let x = [5, 6]`), or has a command whose word is a name that the program
  // binds (`$\varepsilon$` after `let varepsilon = 0.8`), the program is
  // parsed again with the name known to the island. The program is
  // parsed again, rather than the island replaced in the tree, because the
  // parser can take the node of an island apart. The new reading of an island
  // can show that another name is a factor, or that the value of a name is a
  // list: each round adds a name to an island, or gives a name of type `any`
  // another type, or is the last one.
  const parseLatex: IslandParser | undefined = options?.parseLatex;
  const withVariables = parseLatex?.withVariables;
  const knownNames = new Map<number, IslandNames>();
  let islands: Island[] = [];
  const read =
    parseLatex &&
    ((latex: string, offset: number): MathJsonExpression => {
      const names = knownNames.get(offset);
      const expr =
        names === undefined || withVariables === undefined
          ? parseLatex(latex)
          : withVariables.parse(latex, names);
      islands.push({ offset, latex, expr });
      return expr;
    });
  let { parser, value } = parse(read);
  while (withVariables && islands.length > 0) {
    let added = false;
    for (const [offset, names] of withVariables.find(value, source, islands)) {
      const known = new Map(knownNames.get(offset));
      for (const [name, value] of names) {
        const type = known.get(name)?.type;
        if (type !== undefined && (type !== 'any' || value.type === 'any'))
          continue;
        known.set(name, value);
        knownNames.set(offset, known);
        added = true;
      }
    }
    if (!added) break;
    islands = [];
    ({ parser, value } = parse(read));
  }

  if (retained) for (const island of islands) retained.push(island);
  lintFloorDivisionComments(source, parser.diagnostics, options?.deadline);

  const diagnostics = analyzeErrors(parser.diagnostics);
  if (diagnostics.length === 0) return [value, []];

  // Convert the offset-based ranges to line/column origins (as before).
  const origin = new Origin(source, url);
  return [
    value,
    diagnostics.map((x) => ({
      ...x,
      origin: origin.signalOrigin(x.range[2] ?? x.range[1]),
    })),
  ];
}
