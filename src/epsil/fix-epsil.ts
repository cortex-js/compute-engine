//
// `epsil fix`: rewrite the calls written in their MathJSON spelling
// (`And(p, Not(q))`, `Mod(a, b)`, `Length(xs)`) to the Epsil spelling that
// the serializer prints (`p and not q`, `a % b`, `length(xs)`), then format the
// program.
//
// A rewrite replaces the head and the punctuation of the call and keeps the
// source text of each operand as written (its comments, its number spelling,
// its LaTeX islands). It is kept only when the program, parsed again, has the
// same MathJSON as before: a rewrite that fails this guard leaves the call as
// written. Design: `docs/plans/2026-11-30-epsil-fix.md`.
//

import type { ComputeEngine } from '../compute-engine.js';
import type { ImportResolver } from '../compute-engine/global-types.js';
import type { MathJsonExpression } from '../math-json/types.js';
import { operand, operands, operator, symbol } from '../math-json/utils.js';
import { isQuotedOperand } from '../compute-engine/boxed-expression/quotation.js';
import { shadowsLibraryName } from '../compute-engine/library-shadowing.js';
import { isLibraryDefinition } from '../compute-engine/boxed-expression/implicit-variable-rule.js';
import { parseUnitDSL } from '../compute-engine/numerics/unit-data.js';

import type { ParsingDiagnostic } from './diagnostics.js';
import { _formatOffRegions, formatEpsil } from './format-epsil.js';
import { tokenize } from './lexer.js';
import { checkEpsil } from './check-epsil.js';
import { parseEpsil } from './parse-epsil.js';
import { canonicalLibraryName } from './library-names.js';
import type { EpsilModuleExports } from './modules.js';
import { programInterfaceOf } from './program-interface.js';
import {
  documentBindings,
  protocolFunctionMembers,
  type BindingGroup,
} from './occurrences.js';
import {
  binderSitesOf,
  definedOutsideProgram,
  resolveLibraryNames,
} from './resolve-library-names.js';
import { LITERAL_WORDS } from './reserved-words.js';
import { serializeEpsil } from './serialize-epsil.js';
import type { Token } from './tokens.js';
import { unitName } from './unit-literal.js';

/** Options of {@link fixEpsil} and {@link epsilIdioms}. */
export type FixEpsilOptions = {
  /** The column that a line should not pass when the result is formatted.
   * Default: 80. */
  margin?: number;
  /** The LaTeX parser used for the `$…$` islands when the program is
   * parsed to check a rewrite. By default an island is kept as its text,
   * which is enough to compare the two parses. */
  parseLatex?: (latex: string) => MathJsonExpression;
  /** The type names that the host declares, which an annotation may name
   * (`let t: Timer = …`), as the option of the same name of `parseEpsil`.
   * Without them, an annotation that names such a type is the error
   * `type-annotation-error`, and the program is not fixed. */
  typeNames?: readonly string[];
  /** The engine whose library resolves the names of the program, as when
   * it runs: `length(xs)` is `Length(xs)` unless the program or the engine
   * defines `length`. Without it, a call is not rewritten to a lowercase
   * library name (`Length(xs)` stays). */
  ce?: ComputeEngine;
  /** Also shorten selection expressions and write nested calls as a pipeline (needs
   * `ce`, whose library tells which functions read their operand as written):
   * `sum(map(f, integerDigits(n)))` becomes
   * `integerDigits(n) |> map(f, _) |> sum`. Default: `false`. */
  pipes?: boolean;
  /** Also rewrite a loop that builds a list or counts into the expression it
   * stands for (needs `ce`): `let out = []` followed by
   * `for x in xs { out = append(out, e) }` becomes
   * `let out = [e for x in xs]`. Default: `false`. */
  loops?: boolean;
  /** The names that a module exports, and whether it declares or imports a
   * `hold function`, by the specifier that the program writes
   * (`epsilModuleExports()`), or `undefined` when the module cannot be
   * read. A program with `from "m" import all` binds these names: with
   * them, the rules treat them as names of the program. Without them, or
   * when a module cannot be read, the rules whose rewrite an imported name
   * could change (a unit conversion, a quantity call, `Range`, the loops
   * and the pipes) leave such a program as written. A program that imports
   * a module (by name, with `import all` or as a namespace) that declares
   * or imports a `hold function` is left so too, as a program that
   * declares one. */
  moduleExports?: (specifier: string) => EpsilModuleExports | undefined;
  /** The resolver of the imports of the program, as `checkEpsil()` takes it
   * (`EpsilModuleChecker.check()`): the static check of a rewrite then
   * reads the types of the imported names. Without it, an imported name
   * has no type there: a conversion of an imported number (`d: real`)
   * becomes a pipe, which is the error `unitless-pipe`. Needs `ce`. */
  resolveImport?: ImportResolver;
};

/** The result of {@link fixEpsil}. */
export type FixEpsilResult =
  | {
      ok: true;
      /** The fixed and formatted source. It ends with one line break. */
      text: string;
      /** `true` when `text` differs from the source. */
      changed: boolean;
      /** The number of rewrites, including changes of spelling. */
      fixes: number;
      /** The warnings of {@link formatEpsil} (a `// epsil-format:` comment
       * that changed nothing). Absent when there is none. */
      warnings?: ParsingDiagnostic[];
    }
  | {
      ok: false;
      /** The syntax errors of the source, or `format-failed`. */
      diagnostics: ParsingDiagnostic[];
    };

/** Options of {@link epsilIdioms}. */
export type EpsilIdiomsOptions = FixEpsilOptions & {
  /** Only the calls that overlap these source offsets (an editor's
   * selection): each call costs a parse of the whole program. */
  range?: [number, number];
};

/** A call that has a shorter Epsil spelling, found by {@link epsilIdioms}. */
export type EpsilIdiom = {
  /** The offsets of the call in the source. */
  start: number;
  end: number;
  /** The call as written. */
  text: string;
  /** The text that replaces it. */
  replacement: string;
};

/**
 * Rewrite each call of `source` written in its MathJSON spelling to its
 * Epsil spelling, when the program keeps the same MathJSON, then format the
 * result with {@link formatEpsil}.
 *
 * The statements between `// epsil-format: off` and `// epsil-format: on`
 * are left as written. A program with a syntax error is not fixed: the
 * result is `ok: false` with the parser's diagnostics.
 */
export function fixEpsil(
  source: string,
  options?: FixEpsilOptions
): FixEpsilResult {
  const parse = parser(options);
  const first = parse(source);
  if (!first.ok) return { ok: false, diagnostics: first.diagnostics };
  const imported = importedNames(first.ast, options);
  return withImportedNames(options, imported, (declared) =>
    fixParsed(
      source,
      declared ? parse(source) : first,
      parse,
      imported,
      options
    )
  );
}

/** {@link fixEpsil} for the source `source`, whose parse is `first`. */
function fixParsed(
  source: string,
  first: ReturnType<Parser>,
  parse: Parser,
  imported: ImportedNames,
  options: FixEpsilOptions | undefined
): FixEpsilResult {
  if (!first.ok) return { ok: false, diagnostics: first.diagnostics };
  let text = source;
  let ast = first.ast;
  let fixes = 0;
  // The rewrites made, in order, in the offsets of the text they changed.
  const edits: { start: number; removed: number; inserted: number }[] = [];
  // The calls whose rewrite the guard refused, by their range in `text`.
  let refused: [number, number, boolean][] = [];
  // Each rewrite removes a call or an alternative spelling, so the
  // loop ends; the bound is a safety net.
  for (let pass = 0; pass < 10_000; pass++) {
    const tokens = tokenize(text);
    const candidates = [
      ...findCandidates(text, ast, tokens, imported.keepRange),
      ...(options?.ce && !imported.unread
        ? [
            ...findUnitConversions(text, ast, tokens, options.ce),
            ...findQuantityLiterals(text, ast, tokens, options.ce),
          ]
        : []),
      ...(options?.pipes && options.ce && !imported.library
        ? [
            ...findSelections(text, ast, tokens, options.ce),
            ...findChains(text, ast, tokens, options.ce),
          ]
        : []),
      ...(options?.loops && options.ce && !imported.library
        ? findLoops(text, ast, tokens, options.ce)
        : []),
    ]
      .sort(innermostFirst)
      .filter(
        (c) =>
          !refused.some(
            ([s, e, chain]) =>
              s === c.start && e === c.end && chain === (c.chain === true)
          )
      );
    let applied = false;
    for (const candidate of candidates) {
      const rewrite = tryRewrite(
        text,
        ast,
        tokens,
        candidate,
        parse,
        options?.ce
      );
      if (rewrite === undefined) {
        refused.push([
          candidate.start,
          candidate.end,
          candidate.chain === true,
        ]);
        continue;
      }
      // The refused calls after the rewrite move with it; a refused call
      // that holds it is tried again, since its text changed.
      const delta =
        rewrite.replacement.length - (candidate.end - candidate.start);
      refused = refused.flatMap(
        ([s, e, chain]): [number, number, boolean][] => {
          if (e <= candidate.start) return [[s, e, chain]];
          if (s >= candidate.end) return [[s + delta, e + delta, chain]];
          return [];
        }
      );
      edits.push({
        start: candidate.start,
        removed: candidate.end - candidate.start,
        inserted: rewrite.replacement.length,
      });
      text = rewrite.text;
      ast = rewrite.ast;
      fixes += 1;
      applied = true;
      break;
    }
    if (!applied) break;
  }

  const formatted = formatEpsil(text, {
    margin: options?.margin,
    parseLatex: options?.parseLatex,
    typeNames: options?.typeNames,
  });
  if (!formatted.ok) return formatted;
  // The warnings of the formatter, with offsets in the source: a rewrite
  // changes no directive comment, so the source has the same ones.
  // A directive comment is never inside a rewrite, so each offset maps
  // back through the rewrites, the last one first.
  const toSource = (offset: number): number => {
    for (let i = edits.length - 1; i >= 0; i--) {
      const { start, removed, inserted } = edits[i];
      if (offset >= start + inserted) offset -= inserted - removed;
      else if (offset > start) offset = start;
    }
    return offset;
  };
  const warnings = formatted.warnings?.map((w): ParsingDiagnostic => ({
    ...w,
    range: [toSource(w.range[0]), toSource(w.range[1])],
  }));
  const result: FixEpsilResult = {
    ok: true,
    text: formatted.text,
    changed: formatted.text !== source,
    fixes,
  };
  if (warnings) result.warnings = warnings;
  return result;
}

/**
 * The calls of `source` that {@link fixEpsil} would rewrite, each checked
 * alone against the source: the editor offers each one as a quick fix. A
 * call that holds another candidate is listed with the inner call as
 * written. Empty for a program with a syntax error.
 */
export function epsilIdioms(
  source: string,
  options?: EpsilIdiomsOptions
): EpsilIdiom[] {
  const parse = parser(options);
  const parsed = parse(source);
  if (!parsed.ok) return [];
  const imported = importedNames(parsed.ast, options);
  return withImportedNames(options, imported, (declared) => {
    const again = declared ? parse(source) : parsed;
    return again.ok
      ? idiomsOf(source, again.ast, parse, imported, options)
      : [];
  });
}

/** {@link epsilIdioms} for the source `source`, whose parse is `ast`. */
function idiomsOf(
  source: string,
  ast: MathJsonExpression,
  parse: Parser,
  imported: ImportedNames,
  options: EpsilIdiomsOptions | undefined
): EpsilIdiom[] {
  const tokens = tokenize(source);
  const result: EpsilIdiom[] = [];
  const range = options?.range;
  const ce = options?.ce;
  const units = ce !== undefined && !imported.unread;
  const restructures = ce !== undefined && !imported.library;
  for (const candidate of [
    ...findCandidates(source, ast, tokens, imported.keepRange),
    ...(units ? findUnitConversions(source, ast, tokens, ce) : []),
    ...(units ? findQuantityLiterals(source, ast, tokens, ce) : []),
    ...(restructures ? findSelections(source, ast, tokens, ce) : []),
    ...(restructures ? findLoops(source, ast, tokens, ce) : []),
  ]) {
    if (
      range !== undefined &&
      (candidate.end < range[0] || candidate.start > range[1])
    )
      continue;
    const rewrite = tryRewrite(source, ast, tokens, candidate, parse, ce);
    if (rewrite !== undefined)
      result.push({
        start: candidate.start,
        end: candidate.end,
        text: source.slice(candidate.start, candidate.end),
        replacement: rewrite.replacement,
      });
  }
  return result.sort((a, b) => a.start - b.start);
}

//
// ─── Imported names ──────────────────────────────────────────────────────────
//

/**
 * What the `import all` statements of a program (`from "m" import all`)
 * bind, for the rules whose rewrite an imported name could change.
 */
type ImportedNames = {
  /** The names that they import, when every module can be read
   * (`moduleExports`). Empty for a program with no `import all`. */
  names: readonly string[];
  /** A module of `import all` cannot be read: the names are not known. A
   * name could be a unit, which a pipe would apply, or `quantity`. Also
   * when a module that the program imports declares or imports a `hold
   * function`, which receives a pipe or a literal as written, not the call
   * that it replaces. */
  unread: boolean;
  /** An imported name may be a name of the library (or the names are not
   * known), which a loop or a pipe rewrite reads as the library one
   * (`append`, `Comprehension`, `At`). */
  library: boolean;
  /** An imported name may be `Range`, whose call takes two operands where
   * `a..b` gives three. */
  keepRange: boolean;
};

/** The names that the `import all` statements of the program `ast` bind,
 * read with `options.moduleExports`, and whether a module that the program
 * imports (by name, with `import all` or as a namespace) declares or
 * imports a `hold function`. A named import from a module that cannot be
 * read is taken to bring no `hold function`. */
function importedNames(
  ast: MathJsonExpression,
  options: FixEpsilOptions | undefined
): ImportedNames {
  const names: string[] = [];
  let unread = false;
  let holds = false;
  for (const item of programInterfaceOf(ast, []).imports) {
    if (item.specifier === undefined) continue;
    const all = item.name === '*';
    const exported = options?.moduleExports?.(item.specifier);
    if (exported === undefined) {
      if (all) unread = true;
      continue;
    }
    if (all) names.push(...exported.names);
    holds ||= exported.hasHoldFunction;
  }
  if (unread || holds)
    return {
      names: unread ? [] : names,
      unread: true,
      library: true,
      keepRange: true,
    };
  const ce = options?.ce;
  return {
    names,
    unread: false,
    library: names.some(
      (name) =>
        canonicalLibraryName(name) !== undefined ||
        ce?.lookupDefinition(name) !== undefined
    ),
    keepRange: names.includes('Range'),
  };
}

/**
 * Call `f` with each name of `imported` declared in a scope of `ce` of its
 * own, as a name of the host is: a parse then keeps the name as written
 * (`length` is not the library `Length`), and the rules that read the
 * engine see it bound (a unit `km` after a pipe, a `UnitConvert` or a
 * `Quantity` that the program defines). `declared` is `true` when a name
 * was declared: a parse made before `f` must be made again.
 */
function withImportedNames<T>(
  options: FixEpsilOptions | undefined,
  imported: ImportedNames,
  f: (declared: boolean) => T
): T {
  const ce = options?.ce;
  if (ce === undefined) return f(false);
  // The static check of a rewrite (`checkEpsil()`) reads the types of the
  // imported names with the resolver of the engine.
  const enclosingResolver = ce.importResolver;
  if (options?.resolveImport !== undefined)
    ce.importResolver = options.resolveImport;
  try {
    if (imported.names.length === 0) return f(false);
    ce.pushScope();
    try {
      for (const name of new Set(imported.names)) ce.declare(name, 'any');
      return f(true);
    } finally {
      ce.popScope();
    }
  } finally {
    ce.importResolver = enclosingResolver;
  }
}

//
// ─── Candidates ──────────────────────────────────────────────────────────────
//

type Node = Record<string, unknown> & { sourceOffsets?: [number, number] };

/** A call written in its MathJSON spelling: `Name(operand, …)`. */
type Candidate = {
  start: number;
  end: number;
  /** The keys from the root of the parse to the node of the call. */
  path: (string | number)[];
  name: string;
  /** The source offsets of each operand. */
  operands: [number, number][];
  /** The MathJSON that the rewritten call must parse to, when it is not
   * the node as it is (a `Range` written `a..b` gains the step 1). */
  expected?: unknown;
  /** The replacement of a rule of its own (`Range`, a pipeline), or
   * `undefined` for a replacement printed by the serializer. */
  fixed?: string;
  /** A structural rewrite under `pipes`. Do not add outer parentheses. */
  chain?: boolean;
  /** A loop rewritten as the expression it stands for (`loops`). */
  loop?: LoopRewrite;
  /** A `unitConvert` call rewritten as a pipe to its unit. */
  unit?: UnitRewrite;
  /** A `quantity` call of a number rewritten as a quantity literal. */
  quantity?: QuantityRewrite;
};

/** The innermost candidates first; on the same range, a call written in its
 * MathJSON spelling before a chain, so that the chain is written with the
 * Epsil names. */
function innermostFirst(a: Candidate, b: Candidate): number {
  return (
    a.end - a.start - (b.end - b.start) ||
    a.start - b.start ||
    Number(a.chain === true) - Number(b.chain === true)
  );
}

const LOGICAL_WORDS = new Map([
  ['&&', 'and'],
  ['∧', 'and'],
  ['⋀', 'and'],
  ['||', 'or'],
  ['∨', 'or'],
  ['⋁', 'or'],
  ['∉', 'not in'],
]);

function findCandidates(
  text: string,
  ast: MathJsonExpression,
  tokens: Token[],
  keepRange: boolean
): Candidate[] {
  const closing = matchingBrackets(tokens);
  const tokenAt = new Map(tokens.map((t) => [t.start, t] as const));
  const off = offRegions(text);
  // A definition of `Range` names it as a symbol; a call names it as a head.
  // A `hold function` receives its arguments as written, like `Hold`; a
  // program that declares one keeps its `Range` calls, and so does a
  // program that may import a `Range` with `import all`.
  const definesRange =
    keepRange ||
    JSON.stringify(ast).includes('"sym":"Range"') ||
    declaresHold(ast);
  const result: Candidate[] = [];

  // A token edit goes through the same whole-program reparse as a call.
  const spelling = (start: number, end: number, fixed: string) => {
    if (off.some(([s, e]) => start < e && end > s)) return;
    result.push({ start, end, fixed, name: '', path: [], operands: [] });
  };
  const scan = (stream: Token[], base: number) => {
    const brackets: string[] = [];
    for (const [i, t] of stream.entries()) {
      const prev = stream[i - 1];
      const start = base + t.start;
      const end = base + t.end;
      if (t.type.startsWith('OPEN_')) brackets.push(t.type);
      if (t.type.startsWith('CLOSE_')) brackets.pop();
      if (t.type === 'STRING') {
        // Only a hole contains code. Its tokens carry offsets relative to
        // the hole, even in a string inside another interpolation.
        for (const part of t.parts ?? []) {
          if (typeof part === 'string') continue;
          const from = base + part.start;
          const to = base + part.end;
          const body = text.slice(from, to);
          scan(tokenize(body), from);
        }
      } else if (t.text === 'do' && ['=>', '⇒', '↦'].includes(prev?.text)) {
        spelling(start, end, '');
      } else if (
        brackets.at(-1) === 'OPEN_BRACE' &&
        t.text === ':' &&
        prev?.type === 'SYMBOL' &&
        !LITERAL_WORDS.has(prev.text) &&
        ['OPEN_BRACE', 'COMMA'].includes(stream[i - 2]?.type) &&
        prev.text === stream[i + 1]?.text &&
        ['COMMA', 'CLOSE_BRACE'].includes(stream[i + 2]?.type) &&
        /^\s*:\s*$/.test(
          text.slice(base + prev.end, base + stream[i + 1].start)
        )
      ) {
        // Only shorten a repeated name. The guard excludes patterns,
        // declarations and any change in how the reference resolves.
        spelling(base + prev.start, base + stream[i + 1].end, prev.text);
      } else if (
        t.text === 'in' &&
        prev?.text === '!' &&
        prev.end === t.start
      ) {
        spelling(base + prev.start, end, ' not in ');
      } else if (LOGICAL_WORDS.has(t.text)) {
        const before = t.precededByWhitespace ? '' : ' ';
        const after = stream[i + 1]?.precededByWhitespace ? '' : ' ';
        spelling(start, end, before + LOGICAL_WORDS.get(t.text) + after);
      }
    }
  };
  scan(tokens, 0);

  const visit = (
    x: unknown,
    path: (string | number)[],
    held: boolean
  ): void => {
    if (Array.isArray(x)) {
      x.forEach((y, i) => visit(y, [...path, i], held));
      return;
    }
    if (x === null || typeof x !== 'object') return;
    const node = x as Node;
    const holds = Array.isArray(node.fn) && node.fn[0] === 'Hold';
    for (const [k, v] of Object.entries(node))
      if (k !== 'sourceOffsets') visit(v, [...path, k], held || holds);

    // Keyword negation binds below comparisons. Try the whole node so
    // the guard can add parentheses around it in `!a == b`.
    if (Array.isArray(node.fn) && node.fn[0] === 'Not' && node.sourceOffsets) {
      const [start, end] = node.sourceOffsets;
      if (text[start] === '!' || text[start] === '¬')
        spelling(start, end, 'not ' + text.slice(start + 1, end).trimStart());
    }
    const shape = callShape(text, node, tokenAt, closing);
    if (shape === undefined || shape.head !== shape.name) return;
    const { name, start, end, operands } = shape;
    const fn = node.fn as unknown[];
    if (off.some(([s, e]) => start < e && end > s)) return;

    const candidate: Candidate = { start, end, path, name, operands };
    // The inner KeyValuePair calls have become standalone pairs. Only
    // change their separators, keeping nested pairs and comments intact.
    if (name === 'Dictionary' && operands.length > 0) {
      const entries: string[] = [];
      for (const [i, [s, e]] of operands.entries()) {
        const pair = (fn[i + 1] as Node).fn;
        if (!Array.isArray(pair) || pair[0] !== 'KeyValuePair') return;
        const key = (pair[1] as Node | undefined)?.sourceOffsets;
        const value = (pair[2] as Node | undefined)?.sourceOffsets;
        if (!key || !value) return;
        const gap = text.slice(key[1], value[0]);
        if (!/^\s*(?:->|→)\s*$/.test(gap)) return;
        entries.push(text.slice(s, key[1]) + ': ' + text.slice(value[0], e));
      }
      candidate.fixed = `{${entries.join(', ')}}`;
    }
    // `Range(a, b)` with integer literals, `a ≤ b`: `a..b` (the step 1 is
    // written out in its parse). With no step, `Range(5, 1)` counts down,
    // and `5..1` is empty. The rule changes the MathJSON, so it applies
    // only to the library `Range`: not when the program defines its own.
    // Nor under `Hold`, which keeps the MathJSON as written.
    if (name === 'Range' && operands.length === 2) {
      if (definesRange || held) return;
      const [a, b] = operands.map(([s, e]) => text.slice(s, e));
      if (!/^-?\d+$/.test(a) || !/^-?\d+$/.test(b) || BigInt(a) > BigInt(b))
        return;
      candidate.fixed = `${a}..${b}`;
      candidate.expected = {
        fn: [...fn.map(withoutOffsets), { num: '1' }],
      };
    }
    result.push(candidate);
  };
  visit(ast, [], false);

  // The innermost calls first: an outer call is tried with its inner calls
  // already rewritten.
  return result.sort(innermostFirst);
}

/** A call written `head(operand, …)`: its head as written, the name of its
 * MathJSON head, its offsets and the offsets of each operand. `undefined`
 * when the node is not written so, or when something other than spaces and
 * commas lies between its operands (a comment there would be lost). */
function callShape(
  text: string,
  node: Node,
  tokenAt: Map<number, Token>,
  closing: Map<number, number>
):
  | {
      head: string;
      name: string;
      start: number;
      end: number;
      operands: [number, number][];
    }
  | undefined {
  const fn = node.fn;
  const offsets = node.sourceOffsets;
  if (!Array.isArray(fn) || typeof fn[0] !== 'string' || !offsets) return;
  const [start, end] = offsets;
  // `head(` … `)`, the parenthesis closing at the end of the call.
  const head = tokenAt.get(start);
  if (head?.type !== 'SYMBOL') return;
  const open = tokenAt.get(head.end);
  if (open?.type !== 'OPEN_PAREN' || closing.get(open.start) !== end - 1)
    return;
  const operands: [number, number][] = [];
  for (const op of fn.slice(1)) {
    const o = (op as Node | null)?.sourceOffsets;
    if (!o) return;
    operands.push(o);
  }
  let at = open.end;
  for (const [i, [s, e]] of operands.entries()) {
    if (s < at) return;
    const gap = text.slice(at, s);
    if (!(i === 0 ? /^\s*$/ : /^\s*,\s*$/).test(gap)) return;
    at = e;
  }
  if (!/^\s*,?\s*$/.test(text.slice(at, end - 1))) return;
  return { head: head.text, name: fn[0], start, end, operands };
}

/** `true` when the program declares a `hold function`, which receives its
 * arguments as written. */
function declaresHold(ast: MathJsonExpression): boolean {
  return JSON.stringify(ast).includes('{"sym":"hold"');
}

//
// ─── Unit conversions ────────────────────────────────────────────────────────
//

/**
 * A call `unitConvert(q, unit)` written as the pipe `q |> unit`.
 *
 * The two forms parse to different MathJSON, so the guard of the other
 * rules cannot check the rewrite. {@link tryUnitRewrite} checks instead that
 * the engine reads the stage of the pipe as the unit of the call. For a
 * quantity the two forms then give the same value, and the same error for
 * a unit of another dimension. They differ for a plain number: the call
 * stays unevaluated and the pipe is the error `unitless-pipe`. The call
 * stays when the static check knows that its operand is a number. For an
 * operand of unknown type (an untyped parameter) that is a number when the
 * program runs, the rewrite changes the unevaluated call into that error.
 */
type UnitRewrite = {
  /** The first operand of the call, without offsets. */
  quantity: unknown;
  /** The unit operand of the call, with the library names resolved. */
  unit: unknown;
  /** The names that the program binds in a scope that holds the call. A
   * stage that names one is not a unit: `q |> m` applies the variable `m`. */
  bound: ReadonlySet<string>;
};

/**
 * The calls of the library `unitConvert` with two operands, as pipes:
 * `unitConvert(d, km)` is `d |> km` and `unitConvert(v, "m/s")` is
 * `v |> m/s`. A unit written as a string is written as an expression.
 *
 * Not in an operand that its call reads as written (`Hold(e)`,
 * `isSame(a, b)`, the formula of `D`), nor in a program that declares a
 * `hold function`: there the pipe is not the call. A program that imports
 * every name of a module (`from "m" import all`) binds the names that the
 * module exports (`moduleExports`), as its own: a call whose unit has such
 * a name stays, since the pipe would apply it, and every call stays when
 * the module exports `unitConvert` or `UnitConvert`. When a module cannot
 * be read, the names are not known, and the calls of the program stay
 * ({@link fixEpsil} does not call this rule). A unit whose name is also a name of
 * the library is written as a string, which the pipe always reads as a
 * unit: `unitConvert(t, min)` is `t |> "min"`, as `t |> min` is the minimum
 * of `t`. The call with one operand, a unit that is computed and a unit
 * written with a library name and operators (`unitConvert(f, N*m)`) stay as
 * written.
 */
function findUnitConversions(
  text: string,
  ast: MathJsonExpression,
  tokens: Token[],
  ce: ComputeEngine
): Candidate[] {
  if (!text.includes('nitConvert')) return [];
  if (declaresHold(ast) || shadowsLibraryName(ce, 'UnitConvert')) return [];
  const closing = matchingBrackets(tokens);
  const tokenAt = new Map(tokens.map((t) => [t.start, t] as const));
  const off = offRegions(text);
  let bindings: BindingGroup[] | undefined;
  const result: Candidate[] = [];

  evaluatedNodes(ast, (node, path) => {
    const shape = callShape(text, node, tokenAt, closing);
    if (shape?.name !== 'UnitConvert' || shape.operands.length !== 2) return;
    const { start, end } = shape;
    if (off.some(([s, e]) => start < e && end > s)) return;
    const [quantity, unit] = (node.fn as unknown[]).slice(1);
    if (
      [quantity, unit].some((op) => operator(op as never) === 'NamedArgument')
    )
      return;
    // A placeholder belongs to the stage or the selector around the call:
    // `x |> unitConvert(_, m)` is not `x |> _ |> m`.
    if (
      tokens.some(
        (tk) =>
          tk.start >= start &&
          tk.end <= end &&
          tk.type === 'SYMBOL' &&
          /^_\d?$/.test(tk.text)
      )
    )
      return;
    const [q, u] = shape.operands.map(([s, e]) => text.slice(s, e));
    const isString = unit !== null && typeof unit === 'object' && 'str' in unit;
    let stage = isString ? unitStringAsExpression(u) : u;
    if (stage === undefined) return;
    // A unit whose name is also a name of the library (`min`, `N`) is a
    // string after the pipe: `t |> min` calls the function, `t |> "min"`
    // converts.
    if (
      unitNamesOfText(stage)?.some(
        (n) =>
          canonicalLibraryName(n) !== undefined ||
          isLibraryDefinition(ce, n, ce.lookupDefinition(n))
      )
    ) {
      if (isString) stage = u;
      else if (/^\p{L}[\p{L}\p{N}_]*$/u.test(u)) stage = `"${u}"`;
      else return;
    }
    bindings ??= programBindings(text, ast, ce);
    if (bindings.some((g) => g.name === 'UnitConvert')) return;
    // The span of a scope tells where its names are visible. It names more
    // places than the scope rules do (a `let` below the call), which only
    // keeps more calls as written.
    const bound = new Set(
      bindings
        .filter((g) => start >= g.scope[0] && start < g.scope[1])
        .map((g) => g.name)
    );
    result.push({
      start,
      end,
      path,
      name: shape.name,
      operands: shape.operands,
      fixed: `${q} |> ${stage}`,
      unit: {
        quantity: withoutOffsets(quantity),
        unit: withoutOffsets(unit),
        bound,
      },
    });
  });
  return result;
}

/**
 * Call `visit` with each node of `ast` that is evaluated, the inner nodes
 * first, with the keys from the root to the node. A node in an operand that
 * its call reads as written ({@link quotedOperands}) is not visited.
 */
function evaluatedNodes(
  ast: MathJsonExpression,
  visit: (node: Node, path: (string | number)[]) => void
): void {
  const walk = (x: unknown, path: (string | number)[], held: boolean): void => {
    if (Array.isArray(x)) {
      x.forEach((y, i) => walk(y, [...path, i], held));
      return;
    }
    if (x === null || typeof x !== 'object') return;
    const node = x as Node;
    const quoted = quotedOperands(node);
    for (const [k, v] of Object.entries(node)) {
      if (k === 'sourceOffsets') continue;
      if (k === 'fn' && Array.isArray(v))
        v.forEach((y, i) => walk(y, [...path, k, i], held || quoted(i)));
      else walk(v, [...path, k], held);
    }
    if (!held) visit(node, path);
  };
  walk(ast, [], false);
}

/**
 * For the call `node`, a function that tells whether the element `i` of its
 * `fn` array is an operand that the call reads as written: a quotation
 * (`Hold(e)`, `IsSame(a, b)`, the formula of `D` or of `ReplaceAll`), as the
 * engine says (`isQuotedOperand`), or the operand of `Head` or `Tail`, which
 * give its operator and its operands. Under it, a pipe or a literal is not
 * the call it replaces.
 */
function quotedOperands(node: Node): (i: number) => boolean {
  const fn = node.fn;
  if (!Array.isArray(fn)) return () => false;
  let head = fn[0];
  let first = 1;
  // A call by a qualified name: `Apply(Module(IsSame), a, b)`.
  const callee = (fn[1] as Node | undefined)?.fn;
  if (head === 'Apply' && Array.isArray(callee) && callee[0] === 'Module') {
    head = (callee[1] as Node | undefined)?.sym;
    first = 2;
  }
  return (i) =>
    typeof head === 'string' &&
    i >= first &&
    (head === 'Head' || head === 'Tail' || isQuotedOperand(head, i - first));
}

/** The bindings of the program: its statements, parameters, patterns, types
 * and imports. */
function programBindings(
  text: string,
  ast: MathJsonExpression,
  ce: ComputeEngine
): BindingGroup[] {
  const members = protocolFunctionMembers(ast);
  const groups = documentBindings(ast, text, {
    binderSites: (node, isBound, declarationOf) =>
      binderSitesOf(ce, node, text, members, isBound, declarationOf),
    engineRules: { defined: definedOutsideProgram(ce) },
  });
  return groups.filter((g) => g.kind !== 'free');
}

/**
 * The unit of a string literal as written in the source (`"kg*m/s^2"`), as
 * an Epsil expression. In a string, `/` binds more loosely than `*` and
 * everything after it is the denominator, so the expression gets the
 * parentheses that keep the same unit: `"J/mol*K"` is `J/(mol*K)`.
 * `undefined` for a string that is not a unit written with names and
 * positive integer powers: `"1/s"` stays a string.
 */
function unitStringAsExpression(literal: string): string | undefined {
  const written = /^"([\p{L}\p{N}_ */^()+-]+)"$/u.exec(literal)?.[1];
  if (written === undefined) return undefined;
  const print = (u: unknown): string | undefined => {
    if (typeof u === 'string') return unitName(u) ? u : undefined;
    if (!Array.isArray(u)) return undefined;
    const [head, ...parts] = u as unknown[];
    const group = (part: unknown, heads: string[]): string | undefined => {
      const printed = print(part);
      return printed !== undefined &&
        Array.isArray(part) &&
        heads.includes(part[0])
        ? `(${printed})`
        : printed;
    };
    let texts: (string | undefined)[];
    let separator: string;
    if (
      head === 'Power' &&
      Number.isInteger(parts[1]) &&
      Number(parts[1]) > 0
    ) {
      texts = [group(parts[0], ['Multiply', 'Divide', 'Power'])];
      separator = `^${parts[1]}`;
    } else if (head === 'Multiply' && parts.length >= 2) {
      texts = parts.map((part) => group(part, ['Divide']));
      separator = '*';
    } else if (head === 'Divide' && parts.length === 2) {
      texts = [print(parts[0]), group(parts[1], ['Multiply', 'Divide'])];
      separator = '/';
    } else return undefined;
    if (texts.some((t) => t === undefined)) return undefined;
    return head === 'Power' ? texts[0] + separator : texts.join(separator);
  };
  return print(parseUnitDSL(written));
}

/** The names in a unit written with products, quotients and integer
 * powers, or `undefined` when `x` is not written so. */
function unitNames(x: unknown): string[] | undefined {
  if (x === null || typeof x !== 'object' || Array.isArray(x)) return undefined;
  const node = x as Node;
  if (typeof node.sym === 'string') return [node.sym];
  const fn = node.fn;
  if (!Array.isArray(fn) || fn.length < 3) return undefined;
  if (fn[0] === 'Power')
    return fn.length === 3 && typeof (fn[2] as Node)?.num === 'string'
      ? unitNames(fn[1])
      : undefined;
  if (fn[0] !== 'Multiply' && fn[0] !== 'Divide') return undefined;
  const names = fn.slice(1).map(unitNames);
  return names.every((n) => n !== undefined)
    ? (names as string[][]).flat()
    : undefined;
}

/** The names in the unit expression `text` (`gal/min`), or `undefined`
 * when it is not written with names, products, quotients and powers. */
function unitNamesOfText(text: string): string[] | undefined {
  const names = text.match(/[\p{L}_][\p{L}\p{N}_]*/gu) ?? [];
  return /^[\p{L}\p{N}_ */^()+-]+$/u.test(text) ? names : undefined;
}

/** `true` for a string literal node (`{str: "min"}`). */
function isStringNode(x: unknown): boolean {
  return x !== null && typeof x === 'object' && 'str' in x;
}

/** The value at `path` in `x`. */
function valueAt(x: unknown, path: (string | number)[]): unknown {
  for (const key of path) {
    if (x === null || typeof x !== 'object') return undefined;
    x = (x as Record<string | number, unknown>)[key];
  }
  return x;
}

/**
 * Write the call of the candidate `c` as a pipe. A pipe that needs
 * parentheses around it (`(d |> km) + 1 km`) reads worse than the call: it
 * is not written. The rewrite is kept when, in the program parsed again:
 *
 * - the call is a pipe of the same quantity, and nothing else changed;
 * - no name of the stage is a name that the program, the engine or the
 *   library binds, which the pipe would apply;
 * - the engine reads the pipe of a quantity to the stage as the call with
 *   the unit operand of the source;
 * - the static check reports no error that the source did not have.
 */
function tryUnitRewrite(
  text: string,
  ast: MathJsonExpression,
  c: Candidate,
  rewrite: UnitRewrite,
  parse: Parser,
  ce: ComputeEngine
): { text: string; ast: MathJsonExpression; replacement: string } | undefined {
  const hole = { sym: 'fixUnitConversion' };
  const json = (x: unknown) => JSON.stringify(x);
  const expected = json(replaceAt(withoutOffsets(ast), c.path, hole));
  const replacement = c.fixed!;
  const next = text.slice(0, c.start) + replacement + text.slice(c.end);
  const parsed = parse(next);
  if (!parsed.ok) return undefined;
  const after = withoutOffsets(parsed.ast);
  const pipe = (valueAt(after, c.path) as Node | undefined)?.fn;
  if (
    !Array.isArray(pipe) ||
    pipe[0] !== 'Pipe' ||
    pipe.length !== 3 ||
    json(pipe[1]) !== json(rewrite.quantity) ||
    json(replaceAt(after, c.path, hole)) !== expected ||
    !sameConversion(ce, rewrite, pipe[2])
  )
    return undefined;
  // The pipe of a value that the static check knows to be a number
  // (`2 |> cm`, a variable declared `real`) is the error `unitless-pipe`,
  // where the call is left unevaluated: the call stays.
  // The errors are counted: the same error of another statement
  // (`2 |> cm`) does not stand for the one of this pipe.
  if (addsStaticError(ce, text, next)) return undefined;
  return { text: next, ast: parsed.ast, replacement };
}

/** `true` when the static check reports an error for `next` that it does
 * not report for `text`. */
function addsStaticError(
  ce: ComputeEngine,
  text: string,
  next: string
): boolean {
  const errors = staticErrors(ce, next);
  if (errors.length === 0) return false;
  const before = staticErrors(ce, text);
  const count = (list: string[], m: string) =>
    list.filter((x) => x === m).length;
  return errors.some((m) => count(errors, m) > count(before, m));
}

/** `true` when the engine reads `q |> stage` as the conversion of `q` to
 * the unit operand of the call, for a quantity `q`. */
function sameConversion(
  ce: ComputeEngine,
  { unit, bound }: UnitRewrite,
  stage: unknown
): boolean {
  // A string stage is a unit whatever the program binds (`pipeUnit`).
  const names = isStringNode(stage) ? [] : unitNames(stage);
  if (
    names === undefined ||
    names.some(
      (name) =>
        bound.has(name) ||
        ce.lookupDefinition(name) !== undefined ||
        canonicalLibraryName(name) !== undefined
    )
  )
    return false;
  const quantity: MathJsonExpression = ['Quantity', 1, 'm'];
  const boxed = (head: string, operand: unknown) =>
    ce.box([head, quantity, operand as MathJsonExpression]);
  // A scope of its own: boxing must not declare a name in the engine of
  // the host.
  ce.pushScope();
  try {
    const call = boxed('UnitConvert', unit);
    const pipe = boxed('Pipe', stage);
    return call.operator === 'UnitConvert' && call.isValid && pipe.isSame(call);
  } catch {
    return false;
  } finally {
    ce.popScope();
  }
}

//
// ─── Quantity literals ───────────────────────────────────────────────────────
//

/**
 * A call `quantity(number, unit)` written as the literal `number unit`.
 *
 * The call parses to `Quantity` and the literal to the library's `Quantity`
 * by its qualified name, with the unit as a string, so the guard of the
 * other rules cannot check the rewrite. {@link tryQuantityRewrite} checks
 * instead that the literal has the number of the call and that the engine
 * reads its unit as the unit operand of the call. The two forms then have
 * the same value. A library call that stays unevaluated or is an error
 * shows its operand as written (`apart(quantity(2, m), x)`): there the
 * result shows the literal in place of the call.
 */
type QuantityRewrite = {
  /** The number operand of the call, without offsets. */
  magnitude: unknown;
  /** The unit operand of the call, with the library names resolved. */
  unit: unknown;
  /** The literals to try, the unit as the source spells it first. */
  literals: string[];
};

/**
 * The calls of the library `quantity` with a number literal and a unit, as
 * quantity literals: `quantity(0.25, "L/(mol*s)")` is `0.25 L/(mol*s)` and
 * `quantity(12e-6, "1/K")` is `12e-6 K^-1`. The number keeps its spelling.
 *
 * Not in an operand that its call reads as written, nor in a program that
 * declares a `hold function`: there the literal is not the call. A program
 * that imports every name of a module (`from "m" import all`) binds the
 * names that the module exports (`moduleExports`), as its own: when one is
 * `quantity` or `Quantity`, every call stays, since the literal would not
 * call it. When a module cannot be read, the names are not known, and the
 * calls of the program stay ({@link fixEpsil} does not call this rule). The call
 * with a computed magnitude (`quantity(k, min)`, `quantity(205 / 9, degC)`)
 * or a computed unit stays as written, and so does a unit written as an
 * expression with a comment in it, which the literal would lose.
 */
function findQuantityLiterals(
  text: string,
  ast: MathJsonExpression,
  tokens: Token[],
  ce: ComputeEngine
): Candidate[] {
  if (!/[Qq]uantity/.test(text)) return [];
  if (declaresHold(ast) || shadowsLibraryName(ce, 'Quantity')) return [];
  const closing = matchingBrackets(tokens);
  const tokenAt = new Map(tokens.map((t) => [t.start, t] as const));
  const off = offRegions(text);
  let bindings: BindingGroup[] | undefined;
  const result: Candidate[] = [];

  evaluatedNodes(ast, (node, path) => {
    const shape = callShape(text, node, tokenAt, closing);
    if (shape?.name !== 'Quantity' || shape.operands.length !== 2) return;
    const { start, end } = shape;
    if (off.some(([s, e]) => start < e && end > s)) return;
    const [magnitude, unit] = (node.fn as Node[]).slice(1);
    // The value of `#line` is not a number that a literal can hold.
    if (typeof magnitude?.num !== 'string' || 'pragma' in magnitude) return;
    const [number, written] = shape.operands.map(([s, e]) => text.slice(s, e));
    const units = unitLiterals(unit, written);
    if (units.length === 0) return;
    bindings ??= programBindings(text, ast, ce);
    if (bindings.some((g) => g.name === 'Quantity')) return;
    result.push({
      start,
      end,
      path,
      name: shape.name,
      operands: shape.operands,
      quantity: {
        magnitude: withoutOffsets(magnitude),
        unit: withoutOffsets(unit),
        literals: units.map((u) => `${number} ${u}`),
      },
    });
  });
  return result;
}

/**
 * The spellings to try for the unit of a quantity literal, for the unit
 * operand `unit` of a call, written `written` in the source: the content of
 * a string as it is (`"L/(mol*s)"`), then the unit printed from its factors
 * (`"1/K"` is `K^-1`, `kg * m / s^2` is `kg*m/s^2`). Empty for an operand
 * that is not a unit written with names and integer powers.
 */
function unitLiterals(unit: Node | undefined, written: string): string[] {
  let structure: unknown;
  const result: string[] = [];
  if (typeof unit?.str === 'string') {
    const content = /^"([\p{L}\p{N}_ */^()+-]+)"$/u.exec(written)?.[1];
    if (content === undefined) return [];
    if (!/\s/.test(content)) result.push(content);
    try {
      structure = parseUnitDSL(content);
    } catch {
      return result;
    }
  } else if (written.includes('//') || written.includes('/*')) return [];
  else structure = unitStructure(unit);
  const printed = unitAsLiteral(structure);
  if (printed !== undefined && !result.includes(printed)) result.push(printed);
  return result;
}

/** A unit expression of the parse (`m / s^2`) in the form that
 * `parseUnitDSL` gives for a unit string: a name, or an array for a
 * product, a quotient or an integer power. `undefined` for another node. */
function unitStructure(x: unknown): unknown {
  if (x === null || typeof x !== 'object' || Array.isArray(x)) return undefined;
  const node = x as Node;
  if (typeof node.sym === 'string') return node.sym;
  if (typeof node.num === 'string') return Number(node.num);
  const fn = node.fn;
  if (!Array.isArray(fn) || typeof fn[0] !== 'string') return undefined;
  const parts = fn.slice(1).map(unitStructure);
  return parts.includes(undefined) ? undefined : [fn[0], ...parts];
}

/**
 * The unit `u` (a name, or an array for a product, a quotient or an integer
 * power, as `parseUnitDSL` gives) in the syntax of a quantity literal: the
 * factors of the numerator joined with `*`, then the denominator after one
 * `/`, in parentheses when it has several factors (`J/(mol*K)`). A unit
 * with no numerator is written with negative powers (`m^-1*s^-1`).
 * `undefined` when `u` is not such a unit.
 */
function unitAsLiteral(u: unknown): string | undefined {
  const factors: [name: string, power: number][] = [];
  const collect = (x: unknown, power: number): boolean => {
    if (x === 1) return true;
    if (typeof x === 'string') {
      if (!unitName(x)) return false;
      factors.push([x, power]);
      return true;
    }
    if (!Array.isArray(x)) return false;
    const [head, ...parts] = x as unknown[];
    if (head === 'Multiply' && parts.length >= 2)
      return parts.every((part) => collect(part, power));
    if (head === 'Divide' && parts.length === 2)
      return collect(parts[0], power) && collect(parts[1], -power);
    const exponent = parts[1];
    if (
      head === 'Power' &&
      parts.length === 2 &&
      typeof exponent === 'number' &&
      Number.isInteger(exponent) &&
      exponent !== 0
    )
      return collect(parts[0], power * exponent);
    return false;
  };
  if (!collect(u, 1) || factors.length === 0) return undefined;
  const factor = ([name, power]: [string, number]) =>
    power === 1 ? name : `${name}^${power}`;
  const over = factors.filter(([, power]) => power > 0);
  const under = factors.filter(([, power]) => power < 0);
  if (over.length === 0) return under.map(factor).join('*');
  const top = over.map(factor).join('*');
  if (under.length === 0) return top;
  const bottom = under.map(([name, power]) => factor([name, -power]));
  return `${top}/${bottom.length === 1 ? bottom[0] : `(${bottom.join('*')})`}`;
}

/**
 * Write the call of the candidate `c` as a quantity literal, in
 * parentheses when the literal alone reads otherwise: `quantity(2, m)^2` is
 * `(2 m)^2`, since `2 m^2` is two square metres. The rewrite is kept when,
 * in the program parsed again:
 *
 * - the call is a quantity literal with the same number, and nothing else
 *   changed;
 * - the engine reads the unit of the literal as the unit operand of the
 *   call;
 * - the static check reports no error that the source did not have.
 */
function tryQuantityRewrite(
  text: string,
  ast: MathJsonExpression,
  c: Candidate,
  rewrite: QuantityRewrite,
  parse: Parser,
  ce: ComputeEngine
): { text: string; ast: MathJsonExpression; replacement: string } | undefined {
  const hole = { sym: 'fixQuantityLiteral' };
  const json = (x: unknown) => JSON.stringify(x);
  const expected = json(replaceAt(withoutOffsets(ast), c.path, hole));
  for (const parentheses of [false, true])
    for (const literal of rewrite.literals) {
      const replacement = parentheses ? `(${literal})` : literal;
      const next = text.slice(0, c.start) + replacement + text.slice(c.end);
      const parsed = parse(next);
      if (!parsed.ok) continue;
      const after = withoutOffsets(parsed.ast);
      const unit = literalUnit(valueAt(after, c.path), rewrite.magnitude);
      if (
        unit === undefined ||
        json(replaceAt(after, c.path, hole)) !== expected ||
        !sameUnit(ce, rewrite.unit, unit) ||
        addsStaticError(ce, text, next)
      )
        continue;
      return { text: next, ast: parsed.ast, replacement };
    }
  return undefined;
}

/** The unit of the quantity literal `x` of the parse, when its number is
 * `magnitude`; `undefined` when `x` is not such a literal. A literal is the
 * call of the library `Quantity` by its qualified name, with a number and
 * the unit as a string. */
function literalUnit(x: unknown, magnitude: unknown): string | undefined {
  const fn = (x as Node | undefined)?.fn;
  if (!Array.isArray(fn) || fn.length !== 4 || fn[0] !== 'Apply')
    return undefined;
  const [callee, number, unit] = fn.slice(1) as Node[];
  const name = callee?.fn;
  return Array.isArray(name) &&
    name.length === 2 &&
    name[0] === 'Module' &&
    (name[1] as Node | undefined)?.sym === 'Quantity' &&
    JSON.stringify(number) === JSON.stringify(magnitude) &&
    typeof unit?.str === 'string'
    ? unit.str
    : undefined;
}

/** `true` when the engine reads a quantity with the unit `literal`, the
 * unit of a quantity literal, as the same quantity with the unit operand
 * `unit` of a call. */
function sameUnit(ce: ComputeEngine, unit: unknown, literal: string): boolean {
  // A scope of its own: boxing must not declare a name in the engine of
  // the host.
  ce.pushScope();
  try {
    const call = ce.box(['Quantity', 1, unit as MathJsonExpression]);
    return (
      call.operator === 'Quantity' &&
      call.isValid &&
      ce.box(['Quantity', 1, { str: literal }]).isSame(call)
    );
  } catch {
    return false;
  } finally {
    ce.popScope();
  }
}

//
// ─── Loops ───────────────────────────────────────────────────────────────────
//

/**
 * A declaration followed by the loop that fills it:
 *
 * - `let v = []` and `for x in xs { v = append(v, e) }` (or `v = [...v, e]`),
 *   with or without `if p { … }` around the statement: `[e for x in xs if p]`;
 * - `let v = 0` and `for x in xs { if p { v += 1 } }`:
 *   `length([x for x in xs if p])`. Not `count(xs, x => p)`, which stays
 *   unevaluated when `p` cannot be decided for an element, where the loop and
 *   the comprehension skip it.
 *
 * The two forms parse to different MathJSON, so the guard of the other rules
 * cannot check the rewrite; the conditions of {@link findLoops} are its proof
 * (`docs/plans/2026-11-30-epsil-fix-restructure.md`, section 3.3).
 */
type LoopRewrite = {
  rule: 'list' | 'count';
  /** The keys from the root to the `fn` array that holds the statements. */
  list: (string | number)[];
  /** The index in that array of the declaration; the loop follows it. */
  index: number;
  /** The nodes, without offsets, that the rewrite must keep. */
  element: unknown;
  condition: unknown;
  collection: unknown;
  variable: string;
  /** The source text of each part. */
  texts: { element?: string; condition?: string; collection: string };
};

/** The heads that write a variable. */
const WRITES = new Set([
  'Assign',
  'AddTo',
  'SubtractFrom',
  'MultiplyBy',
  'DivideBy',
  'Declare',
]);

/** The library functions that read, compare or store an operand of the type
 * `any` without calling it: the accessors, the comparisons, the logical
 * operators and the constructors. */
const ACCESSORS = new Set([
  'Equal',
  'NotEqual',
  'ApproxEqual',
  'NotApproxEqual',
  'Less',
  'LessEqual',
  'Greater',
  'GreaterEqual',
  'And',
  'Or',
  'Not',
  'String',
  'At',
  'Length',
  'Element',
  'Field',
  'Tuple',
  'Pair',
  'List',
  'Set',
  'Dictionary',
  'KeyValuePair',
]);

function findLoops(
  text: string,
  ast: MathJsonExpression,
  tokens: Token[],
  ce: ComputeEngine
): Candidate[] {
  if (declaresHold(ast)) return [];
  const off = offRegions(text);
  const json = JSON.stringify(withoutOffsets(ast));
  const result: Candidate[] = [];

  const visit = (x: unknown, path: (string | number)[]): void => {
    if (Array.isArray(x)) {
      x.forEach((y, i) => visit(y, [...path, i]));
      return;
    }
    if (x === null || typeof x !== 'object') return;
    const node = x as Node;
    for (const [k, v] of Object.entries(node))
      if (k !== 'sourceOffsets') visit(v, [...path, k]);
    const fn = node.fn;
    if (!Array.isArray(fn) || (fn[0] !== 'Program' && fn[0] !== 'Block'))
      return;
    for (let i = 1; i + 1 < fn.length; i++) {
      const c = loopCandidate(text, json, fn[i], fn[i + 1], ce);
      if (c === undefined) continue;
      if (off.some(([s, e]) => c.start < e && c.end > s)) continue;
      c.loop!.list = [...path, 'fn'];
      c.loop!.index = i;
      result.push(c);
    }
  };
  visit(ast, []);
  void tokens;
  return result;
}

function loopCandidate(
  text: string,
  json: string,
  declaration: unknown,
  loop: unknown,
  ce: ComputeEngine
): Candidate | undefined {
  const fnOf = (x: unknown): unknown[] | undefined =>
    x !== null && typeof x === 'object' && Array.isArray((x as Node).fn)
      ? ((x as Node).fn as unknown[])
      : undefined;
  const symOf = (x: unknown): string | undefined =>
    x !== null && typeof x === 'object' && typeof (x as Node).sym === 'string'
      ? ((x as Node).sym as string)
      : undefined;
  const offsetsOf = (x: unknown) => (x as Node | null)?.sourceOffsets;

  // `let v = <init>`, with no type.
  const d = fnOf(declaration);
  if (d?.[0] !== 'Declare' || d.length !== 3) return;
  const variable = symOf(d[1]);
  const dict = fnOf(d[2]);
  if (variable === undefined || dict?.[0] !== 'Dictionary' || dict.length !== 2)
    return;
  const kv = fnOf(dict[1]);
  if (kv?.[0] !== 'KeyValuePair' || symOf(kv[1]) !== 'value') return;
  const init = withoutOffsets(kv[2]);

  // `for x in xs { S }`, or `{ if p { S } }`.
  const l = fnOf(loop);
  if (l?.[0] !== 'Loop' || l.length !== 3) return;
  const element = fnOf(l[2]);
  if (element?.[0] !== 'Element' || element.length !== 3) return;
  const x = symOf(element[1]);
  if (x === undefined || x === variable) return;
  const body = fnOf(l[1]);
  if (body?.[0] !== 'Block' || body.length !== 2) return;
  let statement = body[1];
  let condition: unknown;
  const guard = fnOf(statement);
  if (guard?.[0] === 'If') {
    if (guard.length !== 3) return;
    const then = fnOf(guard[2]);
    if (then?.[0] !== 'Block' || then.length !== 2) return;
    condition = guard[1];
    statement = then[1];
  }

  const s = fnOf(statement);
  if (s === undefined || symOf(s[1]) !== variable) return;
  let rule: 'list' | 'count';
  let value: unknown;
  const one = (y: unknown) =>
    JSON.stringify(withoutOffsets(y)) === '{"num":"1"}';
  const isV = (y: unknown) => symOf(y) === variable;
  if (JSON.stringify(init) === '{"fn":["List"]}') {
    rule = 'list';
    if (s[0] !== 'Assign' || s.length !== 3) return;
    const a = fnOf(s[2]);
    // `v = append(v, e)` or `v = [...v, e]`.
    if (
      (a?.[0] === 'Append' || a?.[0] === 'append') &&
      a.length === 3 &&
      isV(a[1])
    )
      value = a[2];
    else if (
      a?.[0] === 'List' &&
      a.length === 3 &&
      fnOf(a[1])?.[0] === 'Spread' &&
      isV(fnOf(a[1])![1])
    )
      value = a[2];
    else return;
    // A program that defines `append` has its own meaning for it.
    if (a[0] === 'append' && json.includes('"sym":"append"')) return;
  } else if (JSON.stringify(init) === '{"num":"0"}') {
    rule = 'count';
    if (condition === undefined) return;
    const a = fnOf(s[2]);
    const counts =
      (s[0] === 'AddTo' && s.length === 3 && one(s[2])) ||
      (s[0] === 'Assign' &&
        s.length === 3 &&
        a?.[0] === 'Add' &&
        a.length === 3 &&
        ((isV(a[1]) && one(a[2])) || (one(a[1]) && isV(a[2]))));
    if (!counts) return;
    if (json.includes('"sym":"length"')) return;
  } else return;

  const collection = element[2];
  // The parts mention neither the variable nor a write, and have no effect:
  // a comprehension may be evaluated later than the loop, or once per read.
  for (const part of [value, condition]) {
    if (part === undefined) continue;
    const j = JSON.stringify(withoutOffsets(part));
    if (j.includes(`{"sym":${JSON.stringify(variable)}}`)) return;
    if (!isPure(part, ce)) return;
  }
  const cj = JSON.stringify(withoutOffsets(collection));
  if (cj.includes(`{"sym":${JSON.stringify(variable)}}`)) return;
  // A comprehension reads its collection when it is read, maybe more than
  // once: the collection has no effect either.
  if (!isPure(collection, ce)) return;
  // A loop over an infinite range does not end; a comprehension is lazy.
  if (
    /"sym":"(PositiveInfinity|NegativeInfinity|ComplexInfinity)"|"num":"[+-]?Infinity"/.test(
      cj
    )
  )
    return;
  // The variable is written nowhere else.
  let writes = 0;
  const countWrites = (y: unknown): void => {
    if (Array.isArray(y)) return y.forEach(countWrites);
    if (y === null || typeof y !== 'object') return;
    const f = (y as Node).fn;
    if (Array.isArray(f) && WRITES.has(f[0] as string)) {
      const target = JSON.stringify(withoutOffsets(f[1]));
      if (target.includes(`{"sym":${JSON.stringify(variable)}}`)) writes++;
    }
    Object.values(y).forEach(countWrites);
  };
  countWrites(JSON.parse(json));
  if (writes !== 2) return;

  // The offsets, and no comment outside the parts that keep their text.
  const range = [offsetsOf(declaration), offsetsOf(loop)];
  const parts = [value, condition, collection].map(offsetsOf);
  if (range.some((r) => r === undefined)) return;
  if (
    parts.some(
      (r, i) =>
        r === undefined && [value, condition, collection][i] !== undefined
    )
  )
    return;
  const [start] = range[0]!;
  const end = range[1]![1];
  if (!/^\s*$/.test(text.slice(range[0]![1], range[1]![0]))) return;
  let rest = text.slice(start, end);
  for (const r of parts
    .filter((r): r is [number, number] => r !== undefined)
    .sort((a, b) => b[0] - a[0]))
    rest = rest.slice(0, r[0] - start) + rest.slice(r[1] - start);
  if (rest.includes('//') || rest.includes('/*')) return;

  const slice = (r?: [number, number]) =>
    r ? text.slice(r[0], r[1]) : undefined;
  return {
    start,
    end,
    path: [],
    name: 'Loop',
    operands: [],
    loop: {
      rule,
      list: [],
      index: 0,
      element: value === undefined ? undefined : withoutOffsets(value),
      condition:
        condition === undefined ? undefined : withoutOffsets(condition),
      collection: withoutOffsets(collection),
      variable,
      texts: {
        element: slice(parts[0]),
        condition: slice(parts[1]),
        collection: slice(parts[2])!,
      },
    },
  };
}

/**
 * `true` when evaluating `x` has no effect, whenever and however often it is
 * evaluated: each call is of a library function that is pure, and no name of
 * the program is given to a library function where it could be called (a
 * name may hold a function with an effect). The simple, sound version: a
 * call of a function of the program is refused.
 */
function isPure(x: unknown, ce: ComputeEngine): boolean {
  if (Array.isArray(x)) return x.every((y) => isPure(y, ce));
  if (x === null || typeof x !== 'object') return true;
  const fn = (x as Node).fn;
  if (!Array.isArray(fn)) return true;
  const head = fn[0];
  if (typeof head !== 'string') return false;
  if (head === 'Function') return isPure(fn[1], ce);
  if (WRITES.has(head)) return false;
  const def = ce.lookupDefinition(head);
  if (def === undefined || !('operator' in def) || def.operator.pure !== true)
    return false;
  const callable = ACCESSORS.has(head)
    ? () => false
    : callableParameters(String(def.operator.signature));
  for (const [i, operand] of fn.slice(1).entries()) {
    // Where the function could call its operand, only a function of the
    // library or a function literal: a name of the program, or an
    // expression (`[g][1]`), may hold a function with an effect.
    if (callable(i) && !isLibraryFunctionOrLiteral(operand, ce)) return false;
    if (!isPure(operand, ce)) return false;
  }
  return true;
}

function isLibraryFunctionOrLiteral(x: unknown, ce: ComputeEngine): boolean {
  if (x === null || typeof x !== 'object') return true;
  const node = x as Node;
  if ('num' in node || 'str' in node) return true;
  if (typeof node.sym === 'string') {
    const d = ce.lookupDefinition(node.sym);
    return d !== undefined && 'operator' in d;
  }
  return Array.isArray(node.fn) && node.fn[0] === 'Function';
}

/** Which operands of a function with this signature may be called: a
 * parameter whose type has a function type in it, or is `any` or `unknown`. An overloaded signature: an operand that any overload may call.
 * A signature that does not read as expected: every operand. */
function callableParameters(signature: string): (i: number) => boolean {
  const s = signature.replace(/->/g, '→');
  // The overloads, `(…) → R & (…) → R`, each in parentheses.
  const overloads = s.startsWith('((')
    ? splitTopLevel(s.slice(1, closingParen(s, 0)), '&')
    : [s];
  const parts = overloads.map((o) => {
    const t = o.trim();
    const close = closingParen(t, 0);
    if (!t.startsWith('(') || close < 0) return undefined;
    const params = splitTopLevel(t.slice(1, close), ',').filter(
      (p) => p.trim() !== ''
    );
    return params.map((p) => {
      const type = p.replace(/^\s*\w+\s*:/, '').trim();
      return (
        /→|\bfunction\b/.test(type) || /^(any|unknown)\b[?*+]?$/.test(type)
      );
    });
  });
  if (parts.some((p) => p === undefined)) return () => true;
  return (i) =>
    (parts as boolean[][]).some((callable) =>
      callable.length === 0
        ? false
        : i < callable.length
          ? callable[i]
          : callable[callable.length - 1]
    );
}

/** The offset of the parenthesis that closes the one at `open`, or -1. */
function closingParen(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** `s` split at each `separator` outside parentheses and angle brackets. */
function splitTopLevel(s: string, separator: string): string[] {
  const result: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of s) {
    if ('(<'.includes(ch)) depth++;
    else if (')>'.includes(ch)) depth--;
    if (ch === separator && depth === 0) {
      result.push(current);
      current = '';
    } else current += ch;
  }
  result.push(current);
  return result;
}

function tryLoopRewrite(
  text: string,
  ast: MathJsonExpression,
  c: Candidate,
  loop: LoopRewrite,
  parse: Parser,
  ce: ComputeEngine
): { text: string; ast: MathJsonExpression; replacement: string } | undefined {
  const { variable: v, texts } = loop;
  const x = loopVariableOf(ast, loop);
  if (x === undefined) return undefined;
  const writes: string[] = [];
  const e = texts.element;
  const p = texts.condition;
  const xs = texts.collection;
  for (const [ep, pp] of [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ]) {
    const E = ep ? `(${e})` : e;
    const P = pp ? `(${p})` : p;
    writes.push(
      loop.rule === 'list'
        ? `let ${v} = [${E} for ${x} in ${xs}${p === undefined ? '' : ` if ${P}`}]`
        : `let ${v} = length([${x} for ${x} in ${xs} if ${P}])`
    );
  }
  const before = staticErrors(ce, text);
  // The check reads the type names of `ce`, not those of the `typeNames`
  // option: an annotation that names a host type is an error there, and
  // the check skips each statement that reads a name it binds, so it could
  // miss a new error. The loop is kept as written.
  if (before.some((m) => m.startsWith('["type-annotation-error"')))
    return undefined;
  for (const replacement of new Set(writes)) {
    const next = text.slice(0, c.start) + replacement + text.slice(c.end);
    const parsed = parse(next);
    if (!parsed.ok) continue;
    if (!sameRewrite(ast, parsed.ast, loop, x)) continue;
    // The new declaration has another inferred type: a later use must not
    // become a static error.
    const after = staticErrors(ce, next);
    if (after.some((m) => !before.includes(m))) continue;
    return { text: next, ast: parsed.ast, replacement };
  }
  return undefined;
}

function loopVariableOf(
  ast: MathJsonExpression,
  loop: LoopRewrite
): string | undefined {
  const list = loop.list.reduce<unknown>(
    (x, k) => (x as Record<string | number, unknown>)?.[k],
    ast
  ) as unknown[];
  const l = (list?.[loop.index + 1] as Node)?.fn as unknown[];
  const element = (l?.[2] as Node)?.fn as unknown[];
  const sym = (element?.[1] as Node)?.sym;
  return typeof sym === 'string' ? sym : undefined;
}

/** `true` when `after` is `before` with the declaration and the loop
 * replaced by the declaration of the expression the loop stands for, with
 * the same element, condition and collection. */
function sameRewrite(
  before: MathJsonExpression,
  after: MathJsonExpression,
  loop: LoopRewrite,
  x: string
): boolean {
  const get = (root: unknown) =>
    loop.list.reduce<unknown>(
      (y, k) => (y as Record<string | number, unknown>)?.[k],
      withoutOffsets(root)
    ) as unknown[] | undefined;
  const list = get(after);
  const declaration = (list?.[loop.index] as Node | undefined)?.fn as
    unknown[] | undefined;
  if (declaration?.[0] !== 'Declare') return false;
  const value = (
    ((declaration[2] as Node)?.fn as unknown[])?.[1] as Node | undefined
  )?.fn as unknown[] | undefined;
  const init = value?.[2];
  const json = JSON.stringify;
  const X = { sym: x };
  const expected =
    loop.rule === 'list'
      ? {
          fn: [
            'Comprehension',
            loop.element,
            {
              fn: [
                'Element',
                X,
                loop.collection,
                ...(loop.condition === undefined ? [] : [loop.condition]),
              ],
            },
          ],
        }
      : {
          fn: [
            'Length',
            {
              fn: [
                'Comprehension',
                X,
                { fn: ['Element', X, loop.collection, loop.condition] },
              ],
            },
          ],
        };
  if (json(init) !== json(expected)) return false;
  const old = get(before)!;
  const rebuilt = [
    ...old.slice(0, loop.index),
    list![loop.index],
    ...old.slice(loop.index + 2),
  ];
  return (
    json(replaceAt(withoutOffsets(before), loop.list, rebuilt)) ===
    json(withoutOffsets(after))
  );
}

/** The messages of the static errors of a program, `[]` when the check
 * throws. */
function staticErrors(ce: ComputeEngine, text: string): string[] {
  try {
    return checkEpsil(ce, text)
      .diagnostics.filter((d) => d.severity === 'error')
      .map((d) => JSON.stringify(d.message));
  } catch {
    return [];
  }
}

//
// ─── Selection idioms ───────────────────────────────────────────────────────

/** Use a slot only for a simple expression with one occurrence of its
 * parameter. Keep the text of the body, including comments. Reparse against
 * the intended implicit Function so that a slot captured by another binder
 * (or a lone index slot) cannot slip through. */
function selectionSlot(text: string, lambda: MathJsonExpression) {
  if (operator(lambda) !== 'Function' || operands(lambda).length !== 2) return;
  const body = operand(lambda, 1);
  const parameter = operand(lambda, 2);
  const name = symbol(parameter);
  const range = (lambda as Node).sourceOffsets;
  const from = (body as Node)?.sourceOffsets?.[0];
  const binding = (parameter as Node)?.sourceOffsets;
  if (
    !name ||
    name.startsWith('_') ||
    !range ||
    !binding ||
    from === undefined ||
    range[0] !== binding[0] ||
    !/^\s*(=>|⇒|↦)\s*$/.test(text.slice(binding[1], from))
  )
    return;
  let use: [number, number] | undefined;
  let expectedBody = withoutOffsets(body);
  const simple = (
    x: MathJsonExpression | null,
    path: Candidate['path']
  ): boolean => {
    if (symbol(x) === name) {
      if (use) return false;
      use = (x as Node).sourceOffsets;
      expectedBody = replaceAt(expectedBody, path, { sym: '_' });
      return !!use;
    }
    if (!operator(x)) return !symbol(x)?.startsWith('_');
    if (
      ![
        'Field',
        'At',
        'Negate',
        'Add',
        'Subtract',
        'Multiply',
        'Divide',
        'Power',
        'Mod',
        'Equal',
        'NotEqual',
        'ApproxEqual',
        'NotApproxEqual',
        'Greater',
        'GreaterEqual',
        'Less',
        'LessEqual',
        'Not',
      ].includes(operator(x))
    )
      return false;
    return operands(x).every((arg, i) => simple(arg, [...path, 'fn', i + 1]));
  };
  if (!simple(body, []) || !use || symbol(body) === name) return;
  const fixed = text.slice(from, use[0]) + '_' + text.slice(use[1], range[1]);
  const expected = { fn: ['Function', expectedBody] };
  return { fixed, expected };
}

/** Only visit value positions, never a held expression, a pattern or a
 * call with a pipe slot. Filter admits more sources than At. Require a known list
 * or range and a literal predicate or a library function. No user code is
 * run to decide a rewrite. */
function findSelections(
  text: string,
  ast: MathJsonExpression,
  tokens: Token[],
  ce: ComputeEngine
): Candidate[] {
  if (declaresHold(ast)) return [];
  const closing = matchingBrackets(tokens);
  const tokenAt = new Map(tokens.map((t) => [t.start, t] as const));
  const off = offRegions(text);
  const result: Candidate[] = [];
  // A declaration with the exact MathJSON spelling (e.g. Filter) can
  // resolve to the same head as the built-in. Leave these calls alone.
  const bound = new Set(
    operands(ast)
      .filter((x) =>
        ['Declare', 'DefineFunction', 'Assign'].includes(operator(x))
      )
      .map((x) => symbol(operand(x, 1)))
  );
  const library = (name: string | null) =>
    !!name && !bound.has(name) && ce._isLibraryFunction(name);
  type Path = Candidate['path'];
  const offer = (
    x: MathJsonExpression,
    path: Path,
    fixed: string,
    expected?: unknown
  ) => {
    const range = (x as Node).sourceOffsets;
    if (!range) return;
    const [start, end] = range;
    if (off.some(([s, e]) => start < e && end > s)) return;
    result.push({
      start,
      end,
      path,
      name: operator(x),
      operands: [],
      chain: true,
      fixed,
      expected,
    });
  };
  const sequence = (x: MathJsonExpression, names: Set<string>) =>
    ['List', 'Range'].includes(operator(x)) || names.has(symbol(x) ?? '');
  const visit = (
    x: MathJsonExpression,
    path: Path,
    names: Set<string>
  ): void => {
    const head = operator(x);
    const args = operands(x);
    const child = (i: number) => [...path, 'fn', i + 1];
    // Stay in the program scope whose bindings were collected above.
    if (head === 'Program') {
      const local = new Set<string>();
      args.forEach((statement, i) => {
        visit(statement, child(i), local);
        if (operator(statement) === 'Assign') {
          local.delete(symbol(operand(statement, 1)) ?? '');
          return;
        }
        if (operator(statement) !== 'Declare') return;
        const name = symbol(operand(statement, 1));
        if (!name) return;
        local.delete(name);
        const decl = operands(statement);
        const value = operands(decl.at(-1)!).find(
          (p) => symbol(operand(p, 1)) === 'value'
        );
        const init = value && operand(value, 2);
        if (
          init &&
          sequence(init, local) &&
          (decl.length === 2 ||
            /^list(?:<|$)/.test(String((decl[1] as Node).str)))
        )
          local.add(name);
      });
      return;
    }
    if (head === 'Declare' && args.length) {
      operands(args.at(-1)!).forEach((pair, i) => {
        if (symbol(operand(pair, 1)) === 'value')
          visit(
            operand(pair, 2)!,
            [...child(args.length - 1), 'fn', i + 1, 'fn', 2],
            names
          );
      });
      return;
    }
    if (
      head === 'Assign' &&
      args.length === 2 &&
      symbol(args[0]) &&
      library('ReplaceAt') &&
      operator(args[1]) === 'ReplaceAt' &&
      symbol(args[0]) === symbol(operand(args[1], 1))
    ) {
      const call = callShape(text, args[1] as Node, tokenAt, closing);
      const lhs = (args[0] as Node).sourceOffsets;
      if (
        !call ||
        !lhs ||
        call.operands.length < 3 ||
        !/^\s*=\s*$/.test(text.slice(lhs[1], call.start))
      )
        return;
      const parts = call.operands.map(([a, b]) => text.slice(a, b));
      const positions = parts.slice(1, -1).join(', ');
      offer(
        x,
        path,
        text.slice(...lhs) + '[' + positions + '] = ' + parts.at(-1),
        withoutOffsets(x)
      );
      return;
    }
    if (head === 'Pipe' && args.length === 2) {
      // A rule can inspect the topic as written. Only change the topic
      // when the stage is known to consume its value.
      if (library(symbol(args[1])) || operator(args[1]) === 'By')
        visit(args[0], child(0), names);
      // A By key has its own slot, even in a stage.
      if (operator(args[1]) === 'By') visit(args[1], child(1), names);
    }
    if (
      args.length === 1 &&
      library(head) &&
      ['Sum', 'Mean', 'First', 'Last', 'Length', 'Reverse'].includes(head)
    )
      visit(args[0], child(0), names);
    if (head === 'By' || head === 'At') {
      if (!library(head)) return;
      args.forEach((arg, i) => {
        if (head === 'At' && i === 0) return;
        const slot = selectionSlot(text, arg);
        if (slot) offer(arg, child(i), slot.fixed, slot.expected);
        if (operator(arg) === 'By') visit(arg, child(i), names);
      });
      return;
    }
    if (
      (head !== 'Filter' && head !== 'Sort') ||
      args.length !== 2 ||
      !sequence(args[0], names)
    )
      return;
    const shape = callShape(text, x as Node, tokenAt, closing);
    if (!shape || !library(head) || !library('At')) return;
    const [base, selector] = shape.operands.map(([s, e]) => text.slice(s, e));
    const arg = args[1];
    if (head === 'Sort') {
      if (operator(arg) !== 'By' || !library('By')) return;
    } else if (operator(arg) !== 'Function' && !library(symbol(arg))) return;
    const slot = selectionSlot(text, arg);
    const receiver = operator(args[0]) === 'Range' ? '(' + base + ')' : base;
    offer(x, path, receiver + '[' + (slot?.fixed ?? selector) + ']', {
      fn: [
        'At',
        withoutOffsets(args[0]),
        slot?.expected ?? withoutOffsets(arg),
      ],
    });
  };
  visit(ast, [], new Set());
  return result;
}

// ─── Pipelines ───────────────────────────────────────────────────────────────
//

/** The lazy functions that evaluate their collection operand before they
 * read it: a pipeline that hands them the value gives the same result. */
const EVALUATES_ITS_COLLECTION = new Set([
  'Map',
  'Filter',
  'Reduce',
  'Fold',
  'Scan',
  'TakeWhile',
  'DropWhile',
  'FlatMap',
  'Sum',
  'Product',
  'Any',
  'All',
]);

/** A literal, a name or a function literal: its evaluation has no effect. */
function isInert(x: unknown): boolean {
  if (x === null || typeof x !== 'object') return true;
  const node = x as Node;
  if ('sym' in node || 'num' in node || 'str' in node) return true;
  return Array.isArray(node.fn) && node.fn[0] === 'Function';
}

/** The heads that are not a stage of a pipeline: binders, definitions and
 * the forms that keep their operands as written. */
const NOT_A_STAGE = new Set([
  'Function',
  'Block',
  'Hold',
  'Declare',
  'Assign',
  'DefineFunction',
  'Dictionary',
  'KeyValuePair',
  'Program',
  'Pipe',
  'Typed',
]);

const printedAsCall = new Map<string, boolean>();

/** A head that the serializer prints as a call `name(…)`: a function, not an
 * operator, a literal or a statement. */
function isStageHead(name: string): boolean {
  if (NOT_A_STAGE.has(name)) return false;
  let result = printedAsCall.get(name);
  if (result === undefined) {
    try {
      result = /^[A-Za-z_]\w*\(/.test(
        serializeEpsil([name, 'fixHoleA', 'fixHoleB'] as MathJsonExpression)
      );
    } catch {
      result = false;
    }
    printedAsCall.set(name, result);
  }
  return result;
}

/**
 * The chains of three or more nested calls, each the only call among the
 * operands of the one around it, as pipelines:
 * `sum(filter(map(f, xs), p))` is `map(f, xs) |> filter(_, p) |> sum`. The
 * innermost call starts the pipeline; each call around it is a stage with
 * `_` in the place of the inner call, or its bare name when the inner call
 * is its only operand. Not under `Hold` or in a program that declares a
 * `hold function`, where a pipeline is not the call it stands for.
 */
function findChains(
  text: string,
  ast: MathJsonExpression,
  tokens: Token[],
  ce: ComputeEngine
): Candidate[] {
  if (declaresHold(ast)) return [];
  const closing = matchingBrackets(tokens);
  const tokenAt = new Map(tokens.map((t) => [t.start, t] as const));
  const off = offRegions(text);
  const result: Candidate[] = [];

  type Link = {
    node: Node;
    shape: NonNullable<ReturnType<typeof callShape>>;
  };
  const stage = (x: unknown): Link | undefined => {
    if (x === null || typeof x !== 'object' || Array.isArray(x)) return;
    const node = x as Node;
    const shape = callShape(text, node, tokenAt, closing);
    if (shape === undefined || !isStageHead(shape.name)) return;
    return { node, shape };
  };
  /** The one operand of `link` that is a stage, with its index. */
  const inner = (link: Link): [Link, number] | undefined => {
    const found = (link.node.fn as unknown[])
      .slice(1)
      .map((op, i) => [stage(op), i] as const)
      .filter(([s]) => s !== undefined);
    return found.length === 1 ? (found[0] as [Link, number]) : undefined;
  };

  const visit = (x: unknown, isLink: boolean, held: boolean): void => {
    if (Array.isArray(x)) {
      x.forEach((y) => visit(y, false, held));
      return;
    }
    if (x === null || typeof x !== 'object') return;
    const node = x as Node;
    const top = stage(node);
    const next = top ? inner(top) : undefined;
    const holds = Array.isArray(node.fn) && node.fn[0] === 'Hold';
    // The inner call of a chain is a link of it, not the top of another.
    for (const [k, v] of Object.entries(node)) {
      if (k === 'sourceOffsets') continue;
      if (k === 'fn' && Array.isArray(v))
        for (const y of v)
          visit(y, next !== undefined && y === next[0].node, held || holds);
      else visit(v, false, held || holds);
    }
    if (top === undefined || isLink || held) return;

    // The chain from `top` inward.
    const links: [Link, number][] = [];
    let cur: [Link, number] | undefined = [top, -1];
    while (cur !== undefined) {
      links.push(cur);
      cur = inner(cur[0]);
    }
    if (links.length < 3) return;
    const { start, end } = top.shape;
    if (off.some(([s, e]) => start < e && end > s)) return;
    // A placeholder (`_`, `_1`) in the chain: a stage binds every `_` it
    // holds, so `map(first(sort(_)), xss)` is not `sort(_) |> first |> …`.
    if (
      tokens.some(
        (tk) =>
          tk.start >= start &&
          tk.end <= end &&
          tk.type === 'SYMBOL' &&
          /^_\d?$/.test(tk.text)
      )
    )
      return;
    for (let i = 0; i + 1 < links.length; i++) {
      const [{ node, shape }] = links[i];
      // A pipeline evaluates the inner call before the stage; a lazy
      // function that reads its operand as written (`head`, `type`,
      // `expand`) would see its value.
      const def = ce.lookupDefinition(shape.name);
      if (
        def !== undefined &&
        'operator' in def &&
        def.operator.lazy &&
        !EVALUATES_ITS_COLLECTION.has(shape.name)
      )
        return;
      // The operands before the slot are evaluated before the inner call in
      // the call, after it in the pipeline: only a literal, a name or a
      // function literal, whose evaluation has no effect.
      const slot = links[i + 1][1];
      const before = (node.fn as unknown[]).slice(1, slot + 1);
      if (!before.every(isInert)) return;
    }

    const [innermost] = links[links.length - 1];
    const stages: string[] = [];
    for (let i = links.length - 2; i >= 0; i--) {
      const [{ shape }] = links[i];
      const slot = links[i + 1][1];
      const args = shape.operands.map(([s, e], j) =>
        j === slot ? '_' : text.slice(s, e)
      );
      // A bare name only for a function of the library: `e` alone is
      // Euler's number, not the function `e` of the program.
      const bare =
        args.length === 1 &&
        (() => {
          const def = ce.lookupDefinition(shape.name);
          return def !== undefined && 'operator' in def;
        })();
      stages.push(bare ? shape.head : `${shape.head}(${args.join(', ')})`);
    }
    result.push({
      start,
      end,
      path: [],
      name: top.shape.name,
      operands: [],
      fixed: [
        text.slice(innermost.shape.start, innermost.shape.end),
        ...stages,
      ].join(' |> '),
      chain: true,
    });
  };
  visit(ast, false, false);
  return result;
}

/**
 * `x` with each pipeline whose stage says where the piped value goes
 * written as the call it stands for: `v |> f(a, _)` is `f(a, v)` and
 * `v |> f` is `f(v)`. A stage with no `_` or with several, or a lambda
 * stage, stays a pipeline. The guard compares the programs in this form, so
 * that a pipeline written by `pipes` is the chain of calls it replaces.
 */
function expandPipes(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(expandPipes);
  if (x === null || typeof x !== 'object') return x;
  const record = x as Record<string, unknown>;
  const fn = record.fn;
  if (Array.isArray(fn) && fn[0] === 'Pipe' && fn.length === 3) {
    const value = expandPipes(fn[1]);
    const stage = expandPipes(fn[2]) as Record<string, unknown>;
    const isHole = (a: unknown) =>
      JSON.stringify(a) === JSON.stringify({ sym: '_' });
    if (Array.isArray(stage?.fn)) {
      const args = stage.fn.slice(1);
      if (
        typeof stage.fn[0] === 'string' &&
        stage.fn[0] !== 'Function' &&
        args.filter(isHole).length === 1
      )
        return {
          fn: [stage.fn[0], ...args.map((a) => (isHole(a) ? value : a))],
        };
    } else if (typeof stage?.sym === 'string' && stage.sym !== '_')
      return { fn: [stage.sym, value] };
    return { fn: ['Pipe', value, stage] };
  }
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) result[k] = expandPipes(v);
  return result;
}

/** The ranges of `text` that `// epsil-format: off` keeps as written, as
 * the formatter finds them. A formatter that throws leaves the whole text
 * as written. */
function offRegions(text: string): [number, number][] {
  try {
    return _formatOffRegions(text);
  } catch {
    return [[0, text.length]];
  }
}

/** The offset of the closing bracket of each opening bracket, by the offset
 * of the opening one. */
function matchingBrackets(tokens: Token[]): Map<number, number> {
  const result = new Map<number, number>();
  const stack: number[] = [];
  for (const t of tokens) {
    if (t.type.startsWith('OPEN_')) stack.push(t.start);
    else if (t.type.startsWith('CLOSE_')) {
      const open = stack.pop();
      if (open !== undefined) result.set(open, t.start);
    }
  }
  return result;
}

//
// ─── A rewrite and its guard ─────────────────────────────────────────────────
//

function tryRewrite(
  text: string,
  ast: MathJsonExpression,
  tokens: Token[],
  c: Candidate,
  parse: Parser,
  ce?: ComputeEngine
): { text: string; ast: MathJsonExpression; replacement: string } | undefined {
  if (c.loop !== undefined)
    return ce === undefined
      ? undefined
      : tryLoopRewrite(text, ast, c, c.loop, parse, ce);
  if (c.unit !== undefined)
    return ce === undefined
      ? undefined
      : tryUnitRewrite(text, ast, c, c.unit, parse, ce);
  if (c.quantity !== undefined)
    return ce === undefined
      ? undefined
      : tryQuantityRewrite(text, ast, c, c.quantity, parse, ce);
  const expected = JSON.stringify(
    expandPipes(
      c.expected === undefined
        ? withoutOffsets(ast)
        : replaceAt(withoutOffsets(ast), c.path, c.expected)
    )
  );
  const attempt = (replacement: string) => {
    const next = text.slice(0, c.start) + replacement + text.slice(c.end);
    const parsed = parse(next);
    return parsed.ok &&
      JSON.stringify(expandPipes(withoutOffsets(parsed.ast))) === expected
      ? { text: next, ast: parsed.ast, replacement }
      : undefined;
  };

  // A pipeline that needs parentheses around it (`(xs |> f) == y`) reads
  // worse than the calls: it is not written.
  if (c.chain === true && c.fixed !== undefined) {
    const result = attempt(c.fixed);
    // A selection introduces At or an implicit Function. Check that the
    // new spelling passes the static checks, including predicate types.
    if (result && c.expected !== undefined && ce) {
      const after = staticErrors(ce, result.text);
      if (after.length) {
        const before = staticErrors(ce, text);
        if (after.some((m) => !before.includes(m))) return undefined;
      }
    }
    return result;
  }
  if (c.fixed !== undefined) return attempt(c.fixed) ?? attempt(`(${c.fixed})`);

  const operands = c.operands.map(([s, e]) => text.slice(s, e));
  const template = serializedTemplate(text, c.name, operands.length);
  if (template === undefined) return undefined;
  const fill = (texts: string[]) =>
    template.replace(/\uE000(\d+)\uE000/g, (_, i) => texts[Number(i)]);
  const closing = matchingBrackets(tokens);
  const atoms = c.operands.map((o) => isAtom(tokens, closing, o));

  // The operands as written; else the operands that are not atoms in
  // parentheses, then without the parentheses that the guard does not need,
  // one operand at a time. Each of these is tried again in parentheses, for
  // a call under an operator that binds tighter.
  for (const outer of [false, true]) {
    const write = (texts: string[]) =>
      outer ? `(${fill(texts)})` : fill(texts);
    const bare = attempt(write(operands));
    if (bare !== undefined || atoms.every((a) => a)) {
      if (bare !== undefined) return bare;
      continue;
    }
    const texts = operands.map((o, i) => (atoms[i] ? o : `(${o})`));
    let result = attempt(write(texts));
    if (result === undefined) continue;
    for (const i of texts.keys()) {
      if (atoms[i]) continue;
      const fewer = texts.map((t, j) => (j === i ? operands[i] : t));
      const lighter = attempt(write(fewer));
      if (lighter !== undefined) {
        texts[i] = operands[i];
        result = lighter;
      }
    }
    return result;
  }
  return undefined;
}

const HOLE = 'fixHole';

/** What the serializer prints for `[name, hole0, hole1, …]`, with each hole
 * marked `\uE000<i>\uE000`, or `undefined` when it prints a call `Name(…)`
 * or does not print each operand once (`Typed` drops its type). */
function serializedTemplate(
  text: string,
  name: string,
  arity: number
): string | undefined {
  // A hole is a symbol that the program does not use.
  let hole = HOLE;
  while (text.includes(hole)) hole += '_';
  const holes = Array.from({ length: arity }, (_, i) => `${hole}${i}`);
  let printed: string;
  try {
    printed = serializeEpsil([name, ...holes] as MathJsonExpression);
  } catch {
    return undefined;
  }
  if (printed.startsWith(`${name}(`) || printed.includes('\n'))
    return undefined;
  let template = printed;
  for (const [i, h] of holes.entries()) {
    const pattern = new RegExp(`\\b${h}\\b`, 'g');
    if ((printed.match(pattern) ?? []).length !== 1) return undefined;
    template = template.replace(pattern, `\uE000${i}\uE000`);
  }
  return template;
}

/** An operand that needs no parentheses under any operator: a single token,
 * or a bracketed form or a call whose closing bracket ends it. */
function isAtom(
  tokens: Token[],
  closing: Map<number, number>,
  [start, end]: [number, number]
): boolean {
  const inside = tokens.filter((t) => t.start >= start && t.end <= end);
  if (inside.length === 1) return true;
  const [t0, t1] = inside;
  const last = inside[inside.length - 1];
  if (t0.type.startsWith('OPEN_')) return closing.get(t0.start) === last.start;
  return (
    t0.type === 'SYMBOL' &&
    t1?.type === 'OPEN_PAREN' &&
    closing.get(t1.start) === last.start
  );
}

//
// ─── Parsing ─────────────────────────────────────────────────────────────────
//

type Parser = (
  text: string
) =>
  | { ok: true; ast: MathJsonExpression }
  | { ok: false; diagnostics: ParsingDiagnostic[] };

/** Parse a program as it runs: with the library names resolved by `ce`,
 * when given. */
function parser(options?: FixEpsilOptions): Parser {
  const parseLatex =
    options?.parseLatex ??
    ((latex: string): MathJsonExpression => ({ str: latex }));
  const ce = options?.ce;
  return (text) => {
    let ast: MathJsonExpression;
    let diagnostics: ParsingDiagnostic[];
    try {
      [ast, diagnostics] = parseEpsil(text, undefined, {
        parseLatex,
        typeNames: options?.typeNames,
        // A position or clock pragma is compared as written: its value
        // depends on the line and on the time of the parse
        // (`withoutOffsets()`).
        pragmasAsWritten: true,
      });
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
    if (ce !== undefined)
      ast = resolveLibraryNames(structuredClone(ast), text, ce);
    return { ok: true, ast };
  };
}

/** `x` without its source offsets, for a comparison of two parses. The
 * value of `#line`, `#column`, `#date` and `#time` (and of a string that
 * holds one) is its key `pragma` alone, as `formatEpsil()` compares it: two
 * parses at another line or in another second give the same pragma. */
function withoutOffsets(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(withoutOffsets);
  if (x !== null && typeof x === 'object' && 'pragma' in x)
    return { pragma: (x as { pragma: unknown }).pragma };
  if (x !== null && typeof x === 'object') {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) {
      if (k === 'sourceOffsets' || k === 'sourceUrl') continue;
      result[k] = withoutOffsets(v);
    }
    return result;
  }
  return x;
}

/** `x` with the value at `path` replaced by `value`. */
function replaceAt(
  x: unknown,
  path: (string | number)[],
  value: unknown
): unknown {
  if (path.length === 0) return value;
  const [key, ...rest] = path;
  if (Array.isArray(x)) {
    const copy = [...x];
    copy[key as number] = replaceAt(copy[key as number], rest, value);
    return copy;
  }
  const record = x as Record<string, unknown>;
  return { ...record, [key]: replaceAt(record[key], rest, value) };
}
