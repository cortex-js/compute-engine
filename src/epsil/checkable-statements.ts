import type { MathJsonExpression } from '../math-json/types.js';
import {
  operand,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import { definitionSites } from './definition-sites.js';
import type { ParsingDiagnostic } from './diagnostics.js';
import { tokenize } from './lexer.js';
import type { Token } from './tokens.js';

/**
 * The part of a program that the static pass can check when the parse gave
 * an error (CE-2184): the top-level statements that hold no error, as a
 * `Program`, or `null` when no statement is left. Without a parse error,
 * `ast` itself.
 *
 * A statement is left out when the range of an error diagnostic overlaps or
 * touches its range, when it is next to an error that falls between two
 * statements, or when it reads a name that a left-out statement may
 * bind: the type of that name is a guess. A name may be bound when the tree
 * of a left-out statement binds it, or when the tokens outside the kept
 * statements have the form of a binding of it (`let c`, `type alias T`,
 * `c =`, `c(x) :=`): the parser can drop the text of a binding. A name
 * includes a type name in an annotation. The rule repeats until no statement
 * is left out, and it applies to a statement before the binding too, since a
 * function body can read a name declared after it.
 */
export function checkableStatements(
  ast: MathJsonExpression,
  source: string,
  diagnostics: readonly ParsingDiagnostic[]
): MathJsonExpression | null {
  const errors = diagnostics
    .filter((d) => d.severity === 'error')
    .map((d) => d.range);
  if (errors.length === 0) return ast;

  const statements = operator(ast) === 'Program' ? operands(ast) : [ast];
  const ranges = statements.map(sourceRange);
  const kept = ranges.map((range) => range !== null);
  for (const [start, end] of errors) {
    const hit = ranges.flatMap((range, i) =>
      range !== null && start <= range[1] && end >= range[0] ? [i] : []
    );
    // An error between two statements is in text that the parser dropped,
    // which may end the statement before it or start the one after it.
    if (hit.length === 0) {
      let before = -1;
      ranges.forEach((r, i) => {
        if (r !== null && r[1] <= start) before = i;
      });
      const after = ranges.findIndex((r) => r !== null && r[0] >= end);
      if (before >= 0) hit.push(before);
      if (after >= 0) hit.push(after);
    }
    for (const i of hit) kept[i] = false;
  }

  // The names that the left-out statements and the text outside the kept
  // statements may bind.
  const unsure = new Set<string>();
  const keptRanges = ranges.filter(
    (r, i): r is [number, number] => kept[i] && r !== null
  );
  const outside = tokenize(source).filter(
    (token) => !keptRanges.some(([s, e]) => token.start >= s && token.start < e)
  );
  for (const name of tokenBindings(outside)) unsure.add(name);
  statements.forEach((stmt, i) => {
    if (!kept[i]) for (const name of treeBindings(stmt)) unsure.add(name);
  });

  let changed = true;
  while (changed) {
    changed = false;
    statements.forEach((stmt, i) => {
      if (!kept[i] || !mentions(stmt).some((name) => unsure.has(name))) return;
      kept[i] = false;
      changed = true;
      for (const name of treeBindings(stmt)) unsure.add(name);
    });
  }

  const result = statements.filter((_, i) => kept[i]);
  if (result.length === 0) return null;
  return ['Program', ...result] as MathJsonExpression;
}

function sourceRange(node: MathJsonExpression): [number, number] | null {
  if (typeof node !== 'object' || node === null || Array.isArray(node))
    return null;
  const offsets = (node as { sourceOffsets?: [number, number] }).sourceOffsets;
  return offsets ?? null;
}

/** Every symbol in `node`, the head of every call (`f(1)` reads `f`), and
 * every name in a string, which holds the type of an annotation. */
function mentions(node: MathJsonExpression | null): string[] {
  if (node === null) return [];
  const name = symbol(node);
  if (name !== null) return [name];
  const text = stringValue(node);
  if (text !== null) return text.match(/[\p{L}_][\p{L}\p{N}_]*/gu) ?? [];
  const head = operator(node);
  return [...(head === '' ? [] : [head]), ...operands(node).flatMap(mentions)];
}

/** The names that the tree `stmt` binds: its definitions and every name in
 * the target of a declaration or an assignment (`let (a, b) = …`). */
function treeBindings(stmt: MathJsonExpression): string[] {
  const names = [...definitionSites(stmt).keys()];
  const visit = (node: MathJsonExpression): void => {
    const head = operator(node);
    if (
      head === 'Assign' ||
      head.startsWith('Declare') ||
      head.startsWith('Define')
    )
      names.push(...mentions(operand(node, 1)));
    for (const op of operands(node)) visit(op);
  };
  visit(stmt);
  return names;
}

const BINDING_KEYWORDS = new Set([
  'let',
  'var',
  'const',
  'function',
  'type',
  'protocol',
  'struct',
  'enum',
]);
const BINDING_OPERATORS = new Set(['=', ':=', '+=', '-=', '*=', '/=']);

/** The name of a symbol token, or `null`. */
function tokenName(token: Token | undefined): string | null {
  if (token?.type === 'SYMBOL') return token.text;
  if (token?.type === 'VERBATIM_SYMBOL') return token.value ?? null;
  return null;
}

/** The index after the bracket group that starts at `i`, or `i`. */
function skipGroup(tokens: Token[], i: number): number {
  const open = tokens[i]?.type;
  if (open !== 'OPEN_PAREN' && open !== 'OPEN_BRACKET') return i;
  let depth = 0;
  for (let j = i; j < tokens.length; j++) {
    const type = tokens[j].type;
    if (type === 'OPEN_PAREN' || type === 'OPEN_BRACKET') depth += 1;
    if (type === 'CLOSE_PAREN' || type === 'CLOSE_BRACKET') depth -= 1;
    if (depth === 0) return j + 1;
  }
  return tokens.length;
}

/** The names that `tokens` have the form of a binding of: the names after
 * a keyword that binds (`let (a, b)`, `type alias T`), and a name before
 * `=`, `:=` or an operator assignment, with an optional bracket group
 * between them (`xs[1] =`, `f(x) :=`). */
function tokenBindings(tokens: Token[]): string[] {
  const names: string[] = [];
  tokens.forEach((token, i) => {
    const name = tokenName(token);
    if (name === null) return;
    if (token.type === 'SYMBOL' && BINDING_KEYWORDS.has(name)) {
      const end = skipGroup(tokens, i + 1);
      if (end > i + 1)
        for (const t of tokens.slice(i + 1, end)) {
          const n = tokenName(t);
          if (n !== null) names.push(n);
        }
      else
        for (let j = i + 1; tokenName(tokens[j]) !== null; j++)
          names.push(tokenName(tokens[j])!);
      return;
    }
    const next = tokens[skipGroup(tokens, i + 1)];
    if (next?.type === 'OPERATOR' && BINDING_OPERATORS.has(next.text))
      names.push(name);
  });
  return names;
}
