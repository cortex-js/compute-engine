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
  /** Also rewrite a chain of three or more nested calls as a pipeline (needs
   * `ce`, whose library tells which functions read their operand as written):
   * `sum(map(f, integerDigits(n)))` becomes
   * `integerDigits(n) |> map(f, _) |> sum`. Default: `false`. */
  pipes?: boolean;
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
  let refused: [number, number, boolean][] = [];
  // Each rewrite removes one call written in its MathJSON spelling, so the
  // loop ends; the bound is a safety net.
  for (let pass = 0; pass < 10_000; pass++) {
    const tokens = tokenize(text);
    const candidates = [
      ...findCandidates(text, ast, tokens),
      ...(options?.pipes && options.ce
        ? findChains(text, ast, tokens, options.ce)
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
      const rewrite = tryRewrite(text, ast, tokens, candidate, parse);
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
  /** The replacement of a rule of its own (`Range`, a pipeline), or
   * `undefined` for a replacement printed by the serializer. */
  fixed?: string;
  /** A chain of calls rewritten as a pipeline (`pipes`). */
  chain?: boolean;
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
  const definesRange =
    JSON.stringify(ast).includes('"sym":"Range"') || declaresHold(ast);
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

    const shape = callShape(text, node, tokenAt, closing);
    if (shape === undefined || shape.head !== shape.name) return;
    const { name, start, end, operands } = shape;
    const fn = node.fn as unknown[];
    if (off.some(([s, e]) => start < e && end > s)) return;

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
  parse: Parser
): { text: string; ast: MathJsonExpression; replacement: string } | undefined {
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
  if (c.chain === true && c.fixed !== undefined) return attempt(c.fixed);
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
