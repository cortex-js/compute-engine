//
// `epsil fix`: rewrite the calls written in their MathJSON spelling
// (`And(p, Not(q))`, `Mod(a, b)`, `Length(xs)`) to the Epsil spelling that
// the serializer prints (`p && !q`, `a % b`, `length(xs)`), then format the
// program.
//
// A rewrite replaces the head and the punctuation of the call and keeps the
// source text of each operand as written (its comments, its number spelling,
// its LaTeX islands). It is kept only when the program, parsed again, has the
// same MathJSON as before: a rewrite that fails this guard leaves the call as
// written. Design: `docs/plans/2026-11-30-epsil-fix.md`.
//

import type { ComputeEngine } from '../compute-engine.js';
import type { MathJsonExpression } from '../math-json/types.js';

import type { ParsingDiagnostic } from './diagnostics.js';
import { _formatOffRegions, formatEpsil } from './format-epsil.js';
import { tokenize } from './lexer.js';
import { parseEpsil } from './parse-epsil.js';
import { resolveLibraryNames } from './resolve-library-names.js';
import { serializeEpsil } from './serialize-epsil.js';
import type { Token } from './tokens.js';

/** Options of {@link fixEpsil} and {@link epsilIdioms}. */
export type FixEpsilOptions = {
  /** The column that a line should not pass when the result is formatted.
   * Default: 80. */
  margin?: number;
  /** The LaTeX parser used for the `$…$` islands when the program is
   * parsed to check a rewrite. By default an island is kept as its text,
   * which is enough to compare the two parses. */
  parseLatex?: (latex: string) => MathJsonExpression;
  /** The engine whose library resolves the names of the program, as when
   * it runs: `length(xs)` is `Length(xs)` unless the program or the engine
   * defines `length`. Without it, a call is not rewritten to a lowercase
   * library name (`Length(xs)` stays). */
  ce?: ComputeEngine;
};

/** The result of {@link fixEpsil}. */
export type FixEpsilResult =
  | {
      ok: true;
      /** The fixed and formatted source. It ends with one line break. */
      text: string;
      /** `true` when `text` differs from the source. */
      changed: boolean;
      /** The number of calls rewritten. */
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

  let text = source;
  let ast = first.ast;
  let fixes = 0;
  // The rewrites made, in order, in the offsets of the text they changed.
  const edits: { start: number; removed: number; inserted: number }[] = [];
  // The calls whose rewrite the guard refused, by their range in `text`.
  let refused: [number, number][] = [];
  // Each rewrite removes one call written in its MathJSON spelling, so the
  // loop ends; the bound is a safety net.
  for (let pass = 0; pass < 10_000; pass++) {
    const tokens = tokenize(text);
    const candidates = findCandidates(text, ast, tokens).filter(
      (c) => !refused.some(([s, e]) => s === c.start && e === c.end)
    );
    let applied = false;
    for (const candidate of candidates) {
      const rewrite = tryRewrite(text, ast, tokens, candidate, parse);
      if (rewrite === undefined) {
        refused.push([candidate.start, candidate.end]);
        continue;
      }
      // The refused calls after the rewrite move with it; a refused call
      // that holds it is tried again, since its text changed.
      const delta =
        rewrite.replacement.length - (candidate.end - candidate.start);
      refused = refused.flatMap(([s, e]): [number, number][] => {
        if (e <= candidate.start) return [[s, e]];
        if (s >= candidate.end) return [[s + delta, e + delta]];
        return [];
      });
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
  const tokens = tokenize(source);
  const result: EpsilIdiom[] = [];
  const range = options?.range;
  for (const candidate of findCandidates(source, parsed.ast, tokens)) {
    if (
      range !== undefined &&
      (candidate.end < range[0] || candidate.start > range[1])
    )
      continue;
    const rewrite = tryRewrite(source, parsed.ast, tokens, candidate, parse);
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
  /** The replacement of a rule of its own (`Range`), or `undefined` for a
   * replacement printed by the serializer. */
  fixed?: string;
};

function findCandidates(
  text: string,
  ast: MathJsonExpression,
  tokens: Token[]
): Candidate[] {
  const closing = matchingBrackets(tokens);
  const tokenAt = new Map(tokens.map((t) => [t.start, t] as const));
  const off = offRegions(text);
  // A definition of `Range` names it as a symbol; a call names it as a head.
  // A `hold function` receives its arguments as written, like `Hold`; a
  // program that declares one keeps its `Range` calls.
  const json = JSON.stringify(ast);
  const definesRange =
    json.includes('"sym":"Range"') || json.includes('{"sym":"hold"');
  const result: Candidate[] = [];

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

    const fn = node.fn;
    const offsets = node.sourceOffsets;
    if (!Array.isArray(fn) || typeof fn[0] !== 'string' || !offsets) return;
    const name = fn[0];
    const [start, end] = offsets;
    // `Name(` … `)`, the parenthesis closing at the end of the call.
    const head = tokenAt.get(start);
    const open = tokenAt.get(start + name.length);
    if (
      head?.type !== 'SYMBOL' ||
      head.text !== name ||
      open?.type !== 'OPEN_PAREN' ||
      closing.get(open.start) !== end - 1
    )
      return;
    if (off.some(([s, e]) => start < e && end > s)) return;

    // Each operand has its offsets, in order, and only spaces and commas
    // lie between them: a comment there would be lost.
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

    const candidate: Candidate = { start, end, path, name, operands };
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
  return result.sort(
    (a, b) => a.end - a.start - (b.end - b.start) || a.start - b.start
  );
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
  parse: Parser
): { text: string; ast: MathJsonExpression; replacement: string } | undefined {
  const expected = JSON.stringify(
    c.expected === undefined
      ? withoutOffsets(ast)
      : replaceAt(withoutOffsets(ast), c.path, c.expected)
  );
  const attempt = (replacement: string) => {
    const next = text.slice(0, c.start) + replacement + text.slice(c.end);
    const parsed = parse(next);
    return parsed.ok && JSON.stringify(withoutOffsets(parsed.ast)) === expected
      ? { text: next, ast: parsed.ast, replacement }
      : undefined;
  };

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
      [ast, diagnostics] = parseEpsil(text, undefined, { parseLatex });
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

function withoutOffsets(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(withoutOffsets);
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
