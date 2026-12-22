import type { MathJsonExpression } from '../math-json/types.js';
import {
  operand,
  operands,
  operator as treeOperator,
  symbol as treeSymbol,
} from '../math-json/utils.js';
import { writtenName } from '../common/program-names.js';
import type { ParsingDiagnostic } from './diagnostics.js';
import type { BindingGroup, Occurrence } from './occurrences.js';

// The tree can hold engine names (`programName()`). The bindings and the source
// have the written names.
const symbol = (node: MathJsonExpression | null | undefined): string | null => {
  const name = treeSymbol(node);
  return name === null ? null : writtenName(name);
};
const operator: typeof treeOperator = (node) => {
  const head = treeOperator(node);
  return typeof head === 'string' ? writtenName(head) : head;
};

/**
 * The warnings about the value of a local variable that nothing reads:
 *
 * - `unused-variable`: a `let` or `const` of a block or of a function body
 *   whose name is never read (`let t = i * i` as the last statement of a loop
 *   body). An assignment to the name is not a read.
 * - `overwritten-before-read`: a value given to such a variable by its `let`
 *   or by an assignment statement, when the next statement of the same block
 *   that uses the name is an assignment that replaces the value
 *   (`let s = 0; s = n * n`).
 *
 * - `pattern-shadows-constant`: an unused capture with the name of a
 *   visible constant. Repeated captures and constraints use the value.
 *
 * All are warnings: the program is valid, but it computes a value that it
 * does not use, which is often a sign of a wrong name on a later line.
 *
 * The check reads the scope-aware walk of the program (`documentBindings()`)
 * and is sound: it gives no warning where some path of the program can read
 * the value. So it leaves out:
 *
 * - a binding at the top level of the program: in a notebook, another cell
 *   or the host reads it;
 * - a name that starts with `_`, which says that the value is not read;
 * - a name that its scope also uses for another binding: before its
 *   declaration (`let u = t; let t = 1`, the error
 *   `read-before-declaration`), as the variable of a binder call
 *   (`limit(sum(L), 1)` after `let L = g()`, which the engine can read as
 *   the local), or in a
 *   nested block that shadows it;
 * - a name that a LaTeX island of its scope spells (`$s^2$`, `$s$`): the
 *   symbols of an island have no source offsets of their own, so the walk
 *   does not see them. A symbol whose source span does not spell its name
 *   counts the same way;
 * - for `overwritten-before-read`, a variable that a function literal, a
 *   comprehension or a held expression of its scope reads (a call, a read of
 *   an element or an evaluation between the two writes can read the first
 *   value), and
 *   a `const`, whose second write is the error `constant-assignment`, and
 *   two writes with a `break` or a `continue` between them (the loop can read
 *   the first value in its next pass, or after it ends). The second write is
 *   an assignment statement of the same block, so it runs whenever the first
 *   one does.
 */
export function unusedBindingDiagnostics(
  ast: MathJsonExpression,
  source: string,
  bindings: readonly BindingGroup[],
  shadowed?: ReadonlySet<BindingGroup>
): ParsingDiagnostic[] {
  const topLevel = new Set<MathJsonExpression>(
    operator(ast) === 'Program' ? operands(ast) : [ast]
  );
  // The statements that write a local, by the source offset of the name they
  // write: a `let` or `const` statement of a block (each name of a
  // destructuring pattern), and an assignment statement of a block whose
  // target is a name.
  const writes = new Map<number, LocalWrite>();
  // The ranges of the constructs whose body can run after a later statement
  // (`DEFERRED_HEADS`).
  const deferredSpans: [number, number][] = [];
  // For each name that a node with no source offsets spells, the start of the
  // nearest enclosing node that has them.
  const untracked = new Map<string, number[]>();
  // The implicit guard reads its capture at the definition's own offset.
  // The editor merges those occurrences, so remember the constraint here.
  const constrained = new Set<number>();

  const visit = (node: MathJsonExpression | null, enclosing: number): void => {
    if (node === null || typeof node !== 'object') {
      const name = node === null ? null : symbol(node);
      if (name !== null) addUntracked(untracked, name, enclosing);
      return;
    }
    if (!Array.isArray(node) && 'dict' in node) {
      for (const value of Object.values(node.dict as Record<string, unknown>))
        visit(value as MathJsonExpression, enclosing);
      return;
    }
    const range = rangeOf(node);
    const name = symbol(node);
    if (name !== null) {
      // The root symbol of an island (`$s$`) has the range of the whole
      // island, which does not spell the name.
      const text = range && source.slice(range[0], range[1]);
      if (text !== name && text !== `\`${name}\``)
        addUntracked(untracked, name, range?.[0] ?? enclosing);
      return;
    }
    const start = range?.[0] ?? enclosing;
    const head = operator(node);
    if (head === 'MatchesType' || head === 'Element') {
      const at = rangeOf(operand(node, 1))?.[0];
      if (at !== undefined) constrained.add(at);
    }
    if (DEFERRED_HEADS.has(head) && range !== undefined)
      deferredSpans.push(range);
    // The head of a call is a string with no source offsets. The walk finds
    // the callee of an Epsil call from the range of the call, but not the
    // callee of a call in a LaTeX island (`$f(2)$`), whose range is that of
    // the island, or of a node inside it, which has no range.
    if (
      typeof head === 'string' &&
      (range === undefined || source.startsWith('$', range[0]))
    )
      addUntracked(untracked, head, start);
    // The key of an attribute of a declaration (`value`, `constant`) is
    // made by the parser at the range of the statement, which does not
    // spell it: it is not a read.
    const key = head === 'KeyValuePair' ? operand(node, 1) : null;
    const keyName = symbol(key);
    const keyRange = rangeOf(key);
    if (
      keyName !== null &&
      keyRange !== undefined &&
      range !== undefined &&
      keyRange[0] === range[0] &&
      keyRange[1] === range[1]
    ) {
      visit(operand(node, 2), start);
      return;
    }
    if (head === 'Block') {
      const statements = operands(node);
      statements.forEach((statement, index) => {
        const write = { block: node, index, statement };
        if (operator(statement) === 'Declare' && !topLevel.has(statement)) {
          const target = operand(statement, 1);
          const plain = symbol(target) !== null;
          for (const leaf of namesOf(target)) {
            const at = rangeOf(leaf)?.[0];
            if (at !== undefined)
              writes.set(at, {
                ...write,
                declaration: true,
                constant: hasAttribute(statement, 'constant'),
                gives: plain && hasAttribute(statement, 'value'),
              });
          }
        } else if (operator(statement) === 'Assign') {
          const at = rangeOf(operand(statement, 1))?.[0];
          if (at !== undefined && symbol(operand(statement, 1)) !== null)
            writes.set(at, {
              ...write,
              declaration: false,
              constant: false,
              gives: true,
            });
        }
      });
    }
    if (typeof head !== 'string') visit(head, start);
    for (const op of operands(node)) visit(op, start);
  };
  visit(ast, 0);

  const diagnostics: ParsingDiagnostic[] = [];
  for (const group of bindings) {
    if (shadowed?.has(group)) {
      const [site] = group.occurrences;
      if (
        group.occurrences.length === 1 &&
        site.role === 'definition' &&
        !constrained.has(site.start) &&
        !untracked
          .get(group.name)
          ?.some((at) => at >= group.scope[0] && at < group.scope[1])
      )
        diagnostics.push({
          severity: 'warning',
          message: [
            'pattern-shadows-constant',
            source.slice(site.start, site.end),
          ],
          range: [site.start, site.end],
        });
      continue;
    }
    if (group.kind !== 'variable' || group.name.startsWith('_')) continue;
    const definition = group.occurrences.find(
      (occurrence) =>
        occurrence.role === 'definition' &&
        writes.get(occurrence.start)?.declaration === true
    );
    if (definition === undefined) continue;
    // When the scope holds an occurrence of the name that the walk gives to
    // another binding, the walk and the engine can disagree about which
    // binding a read names: a read before the declaration
    // (`let u = t; let t = 1`, the error `read-before-declaration`), the
    // variable of a binder call that the engine reads as the local
    // (`let L = [1, 2]; limit(sum(L), 1)`), a shadowing local.
    if (
      bindings.some(
        (other) =>
          other !== group &&
          other.name === group.name &&
          other.occurrences.some(
            (occurrence) =>
              occurrence.start >= group.scope[0] &&
              occurrence.start < group.scope[1]
          )
      )
    )
      continue;
    if (
      (untracked.get(group.name) ?? []).some(
        (at) => at >= group.scope[0] && at < group.scope[1]
      )
    )
      continue;
    const reads = group.occurrences.filter(
      (occurrence) => occurrence.role === 'read'
    );
    if (reads.length === 0) {
      diagnostics.push({
        severity: 'warning',
        message: ['unused-variable', group.name],
        range: [definition.start, definition.end],
      });
      continue;
    }
    if (
      reads.some((read) =>
        deferredSpans.some(
          ([start, end]) =>
            start >= group.scope[0] &&
            end <= group.scope[1] &&
            read.start >= start &&
            read.start < end
        )
      )
    )
      continue;
    if (writes.get(definition.start)?.constant === true) continue;
    for (const occurrence of overwrittenValues(group.occurrences, writes))
      diagnostics.push({
        severity: 'warning',
        message: ['overwritten-before-read', group.name],
        range: [occurrence.start, occurrence.end],
      });
  }
  return diagnostics.sort((a, b) => a.range[0] - b.range[0]);
}

/**
 * The constructs that can read a variable after the statement that holds
 * them: a function literal (a later call), a comprehension (its elements are
 * computed when they are read, also by a later statement) and a held
 * expression (a later evaluation).
 */
const DEFERRED_HEADS: ReadonlySet<string> = new Set([
  'Function',
  'Comprehension',
  'Hold',
]);

/** A statement of a block that writes a local variable. */
type LocalWrite = {
  block: MathJsonExpression;
  /** The position of the statement in its block. */
  index: number;
  statement: MathJsonExpression;
  /** The statement is a `let` or a `const`, not an assignment. */
  declaration: boolean;
  /** The statement is a `const`: an assignment to the name is an error of
   * its own (`constant-assignment`). */
  constant: boolean;
  /** The statement gives the name a value: an assignment, or a `let` of a
   * single name with an initializer. */
  gives: boolean;
};

/**
 * The occurrences of `occurrences` that give the variable a value that the
 * next statement of the same block that uses the name replaces with an
 * assignment, before anything reads it.
 */
function overwrittenValues(
  occurrences: readonly Occurrence[],
  writes: ReadonlyMap<number, LocalWrite>
): Occurrence[] {
  const sorted = [...occurrences].sort((a, b) => a.start - b.start);
  const result: Occurrence[] = [];
  sorted.forEach((occurrence, i) => {
    if (occurrence.role === 'read') return;
    const first = writes.get(occurrence.start);
    if (first === undefined || !first.gives) return;
    const end = rangeOf(first.statement)?.[1];
    if (end === undefined) return;
    const next = sorted.slice(i + 1).find((later) => later.start >= end);
    if (next === undefined || next.role === 'read') return;
    const second = writes.get(next.start);
    if (
      second === undefined ||
      second.declaration ||
      second.block !== first.block ||
      second.index <= first.index
    )
      return;
    // The value of the second assignment must not read the name (`s = s + 1`)
    const secondEnd = rangeOf(second.statement)?.[1];
    if (
      secondEnd === undefined ||
      sorted.some(
        (later) =>
          later !== next && later.start > next.start && later.start < secondEnd
      )
    )
      return;
    const between = operands(first.block).slice(first.index + 1, second.index);
    if (between.some((statement) => holdsLoopExit(statement))) return;
    result.push(occurrence);
  });
  return result;
}

/** A `break` or a `continue` anywhere in `node`. */
function holdsLoopExit(node: MathJsonExpression | null): boolean {
  if (node === null || typeof node !== 'object') return false;
  const head = operator(node);
  if (head === 'Break' || head === 'Continue') return true;
  return operands(node).some(holdsLoopExit);
}

/** The names that a binding target holds: the name itself, or each name of a
 * destructuring pattern. */
function namesOf(target: MathJsonExpression | null): MathJsonExpression[] {
  if (target === null) return [];
  if (symbol(target) !== null) return [target];
  return operands(target).flatMap(namesOf);
}

/** A `let` or `const` statement whose attributes dictionary has the key
 * `key`: `value` for a statement with an initializer, `constant` for a
 * `const`. */
function hasAttribute(statement: MathJsonExpression, key: string): boolean {
  return operands(statement).some(
    (op) =>
      operator(op) === 'Dictionary' &&
      operands(op).some(
        (entry) =>
          operator(entry) === 'KeyValuePair' &&
          symbol(operand(entry, 1)) === key
      )
  );
}

function addUntracked(
  untracked: Map<string, number[]>,
  name: string,
  at: number
): void {
  const list = untracked.get(name);
  if (list === undefined) untracked.set(name, [at]);
  else list.push(at);
}

/** The `[start, end)` source offsets the parser stamped on a node, if any. */
function rangeOf(
  node: MathJsonExpression | null
): [number, number] | undefined {
  if (node === null || typeof node !== 'object' || Array.isArray(node))
    return undefined;
  const offsets = (node as { sourceOffsets?: unknown }).sourceOffsets;
  if (
    Array.isArray(offsets) &&
    offsets.length === 2 &&
    typeof offsets[0] === 'number' &&
    typeof offsets[1] === 'number'
  )
    return [offsets[0], offsets[1]];
  return undefined;
}
