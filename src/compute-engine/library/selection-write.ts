import { assertAssignable } from '../engine-declarations.js';
import {
  isTypeCompatibilityError,
  typeCompatibilityErrorValue,
} from '../boxed-expression/type-compatibility-error.js';
import {
  callbackArityError,
  type CallbackSupply,
} from '../boxed-expression/callback-arity.js';
import { functionResult } from '../../common/type/utils.js';
import { parseType } from '../../common/type/parse.js';
import { provablyDisjoint } from '../../common/type/subtype.js';
import { selectionUnchanged } from '../boxed-expression/selection-versions.js';
import type {
  IComputeEngine as ComputeEngine,
  Expression,
} from '../global-types.js';
import { isValueDef } from '../boxed-expression/definition-guards.js';
import { listedStoredValues } from '../boxed-expression/listed-element.js';
import {
  isAbsentValue,
  isFunction,
  isNumber,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import { isWalkableFiniteCollection } from '../collection-utils.js';
import { spanPositions } from './index-span.js';
import type { OperandSteps } from './operand-steps.js';

/** A per-ELEMENT callback: `Filter`, `Any`, `Map` over one source, … */
export const PER_ELEMENT_SUPPLY: CallbackSupply = {
  count: 1,
  describes: 'each element of the collection',
  destructurable: true,
};

export const BOOLEAN_PREDICATE = parseType('(any) any -> boolean');

/** A bad predicate is an error even when there are no elements to test. */
export function selectorError(op: Expression): Expression | undefined {
  if (!op.type.matches('function')) return undefined;
  const arity = callbackArityError(op, 'Filter', PER_ELEMENT_SUPPLY);
  if (arity) return arity;
  const result = functionResult(op.type.type);
  if (result && provablyDisjoint(result, 'boolean'))
    return op.engine.typeError(BOOLEAN_PREDICATE, op.type, op);
  return undefined;
}

/** A scalar edge consumes one index but no dimension of the replacement. */
type Contribution = { path: number[]; value: Expression; sum: Expression };

type Selection = {
  original: Expression;
  retained: boolean;
  children?: Map<number, Selection>;
};

export function isMultiPosition(p: Expression): boolean {
  if (isNumber(p)) return false;
  if (
    isFunction(p, 'List') ||
    isFunction(p, 'Range') ||
    isFunction(p, '_IndexSpan')
  )
    return true;
  return (
    p.type.matches('function | set | list') ||
    (p.isIndexedCollection && !p.type.matches('string | character'))
  );
}

/** As in At, an empty index or one containing only absences is a gather. */
export function isBooleanMask(entries: readonly Expression[]): boolean {
  const boolean = (m: Expression) =>
    isSymbol(m, 'True') || isSymbol(m, 'False');
  return (
    entries.some(boolean) &&
    entries.every((m) => boolean(m) || isAbsentValue(m))
  );
}

function finiteEntries(x: Expression): Expression[] | undefined {
  if (!isWalkableFiniteCollection(x)) return undefined;
  const items: Expression[] = [];
  for (const v of x.each()) {
    if (items.length >= x.engine.maxCollectionSize) return undefined;
    items.push(v);
  }
  return items;
}

function refusal(ce: ComputeEngine, reason: string): Expression {
  return ce.error(['selection-write', reason]);
}

/** Resolve the shape before evaluating the RHS. Each row owns its own
 * relative positions and set of visited destinations, including ragged rows. */
function* capture(
  source: Expression,
  positions: readonly Expression[],
  depth: number,
  gathers: Map<number, Expression[]>
): OperandSteps<Selection | Expression> {
  const ce = source.engine;
  if (depth === positions.length) return { original: source, retained: false };
  if (!isFunction(source, 'List'))
    return refusal(ce, 'A selection write requires a list or matrix');
  const n = source.nops;
  const selector = positions[depth];
  if (selector.type.matches('expression<By>'))
    return refusal(ce, 'An ordering is read-only');
  let keys: number[] = [];
  if (isNumber(selector)) keys.push(selector.re);
  else if (isFunction(selector, '_IndexSpan')) {
    const span = spanPositions(selector, n);
    if (!Array.isArray(span))
      return span ?? refusal(ce, 'The span must have integer bounds');
    keys = span;
  } else if (selector.type.matches('function | set')) {
    const membership = selector.type.matches('set');
    for (let i = 0; i < n; i++) {
      const item = source.ops[i];
      const keep = yield membership
        ? ce.function('Element', [item, selector])
        : ce.function('Apply', [selector, item]);
      if (!keep.isValid) return keep;
      if (isSymbol(keep, 'True')) keys.push(i + 1);
      else if (!isSymbol(keep, 'False'))
        return ce.typeError('boolean', keep.type, keep);
    }
  } else {
    const entries = gathers.get(depth) ?? finiteEntries(selector);
    if (!entries)
      return refusal(
        ce,
        'Use a finite list of integer positions or a boolean mask'
      );
    gathers.set(depth, entries);
    if (isBooleanMask(entries)) {
      for (let i = 0; i < Math.min(entries.length, n); i++)
        if (isSymbol(entries[i], 'True')) keys.push(i + 1);
    } else {
      for (const entry of entries) {
        if (!isNumber(entry)) return ce.typeError('integer', entry.type, entry);
        keys.push(entry.re);
      }
    }
  }
  const children = new Map<number, Selection>();
  for (const key of keys) {
    const index = key < 0 ? n + key : key - 1;
    if (!Number.isSafeInteger(index) || index < 0 || index >= n)
      return refusal(
        ce,
        'Position ' + key + ' is outside a list of length ' + n
      );
    if (children.has(index))
      return refusal(ce, 'Position ' + (index + 1) + ' was selected twice');
    const child = yield* capture(
      source.ops[index],
      positions,
      depth + 1,
      gathers
    );
    if (!('original' in child)) return child;
    children.set(index, child);
  }
  return { original: source, retained: !isNumber(selector), children };
}

/** Build private copies only. No selected cell becomes visible until the
 * ordinary assignment commits the single result. */
function* replace(
  selection: Selection,
  value: Expression,
  broadcast: boolean,
  add: boolean,
  contributions?: Contribution[],
  path: number[] = []
): OperandSteps<{ written: Expression } | Expression> {
  const { original, children, retained } = selection;
  const ce = original.engine;
  if (
    !children &&
    !broadcast &&
    value.isIndexedCollection &&
    !value.type.matches('string') &&
    !original.isIndexedCollection
  )
    return refusal(ce, 'The replacement has too many dimensions');
  if (!children && contributions) {
    // Check the scalar operation as well as the shape before emitting
    // even the first contribution. AddTo performs the actual addition.
    const sum = ce.function('Add', [original, value]);
    if (original.isValid && value.isValid && !sum.isValid) return sum;
    contributions.push({ path: [...path], value, sum });
    return { written: sum };
  }
  if (!children) {
    if (!add) return { written: value };
    const sum = yield ce.function('Add', [original, value]);
    // A known, incompatible increment invalidates the selection as a whole.
    // A failed operand is a cell value, including when the sum reads it.
    if (original.isValid && value.isValid && !sum.isValid) return sum;
    return { written: sum };
  }
  if (!isFunction(original, 'List')) return refusal(ce, 'Expected a list');
  let entries: Expression[] | undefined;
  if (retained && !broadcast) {
    entries =
      value.isIndexedCollection && !value.type.matches('string')
        ? finiteEntries(value)
        : undefined;
    if (entries?.length !== children.size)
      return refusal(
        ce,
        'The replacement must have ' + children.size + ' elements at this level'
      );
  }
  const result = [...original.ops];
  let i = 0;
  for (const [key, child] of children) {
    path.push(key + 1);
    const v = yield* replace(
      child,
      entries ? entries[i++] : value,
      broadcast,
      add,
      contributions,
      path
    );
    path.pop();
    if (!('written' in v)) return v;
    result[key] = v.written;
  }
  return { written: ce._fn('List', result) };
}

/**
 * The result `written` of `replace()`, with each stored cell that is a finite
 * lazy collection listed (`listedStoredValues()`): an element of the view
 * `Map(k ↦ Reverse(1..k), 1..2)` is a view. The cells are listed together, so
 * that they share one budget, and after `replace()` accepted the shape of the
 * replacement, so that a refused write computes no element of a cell.
 */
function withListedCells(
  selection: Selection,
  written: Expression,
  numericApproximation: boolean
): Expression {
  const ce = written.engine;
  const cells: Expression[] = [];
  const collect = ({ children }: Selection, x: Expression): void => {
    if (!children) cells.push(x);
    else if (isFunction(x, 'List'))
      for (const [key, child] of children) collect(child, x.ops[key]);
  };
  collect(selection, written);
  const listed = listedStoredValues(ce, cells, numericApproximation);
  if (listed === cells) return written;
  let i = 0;
  const rebuild = ({ children }: Selection, x: Expression): Expression => {
    if (!children) return listed[i++];
    if (!isFunction(x, 'List')) return x;
    const ops = [...x.ops];
    for (const [key, child] of children) ops[key] = rebuild(child, ops[key]);
    return ce._fn('List', ops);
  };
  return rebuild(selection, written);
}

export function* selectionWrite(
  source: Expression,
  positions: readonly Expression[],
  value: Expression,
  add = false,
  root?: Expression,
  parallel = false,
  numericApproximation = false
): OperandSteps<Expression> {
  const ce = source.engine;
  const binding =
    root && isSymbol(root) ? ce.lookupDefinition(root.symbol) : undefined;
  const def = isValueDef(binding) ? binding.value : undefined;
  const unchanged =
    def && !parallel
      ? selectionUnchanged(def, ce.context.lexicalScope)
      : undefined;
  const indices: Expression[] = [];
  for (const p of positions) {
    const index = root ? yield p : p;
    if (!index.isValid) return index;
    if (isFunction(index, 'By')) return refusal(ce, 'An ordering is read-only');
    if (parallel && index.type.matches('function | set'))
      return ce.error(['parallel-accumulator-read', root!.toString()]);
    const error = selectorError(index);
    if (error) return error;
    indices.push(index);
  }
  const selected = yield* capture(source, indices, 0, new Map());
  if (!('original' in selected)) return selected;
  const replacement = root ? yield value : value;
  const broadcast =
    !replacement.isCollection || replacement.type.matches('string | character');
  const contributions: Contribution[] | undefined = parallel ? [] : undefined;
  const update = yield* replace(
    selected,
    replacement,
    broadcast,
    add,
    contributions
  );
  if (!('written' in update)) return update;
  const { written } = update;
  const result = add
    ? written
    : withListedCells(selected, written, numericApproximation);
  if (contributions && root && isSymbol(root)) {
    // A valid addition may still violate the accumulator's declared type.
    // Validate the candidate list, but never store it over the accumulator.
    try {
      assertAssignable(ce, root.symbol, result);
    } catch (e) {
      if (isTypeCompatibilityError(e))
        return typeCompatibilityErrorValue(ce, e);
      throw e;
    }
    // Position and shape validation is complete. Delegate each contribution
    // to scalar AddTo, which owns the reduction, never rebind the snapshot.
    for (const entry of contributions) {
      const target = ce._fn('At', [
        root,
        ...entry.path.map((k) => ce.number(k)),
      ]);
      const update = yield ce._fn('AddTo', [target, entry.value]);
      if (isFunction(update, 'Error')) return update;
    }
    // A failed contribution is part of a selection, just as in the serial
    // write. Report the selected sums without making an unrelated cell or
    // a single failed element an error of the whole loop body.
    return contributions.some((entry) => !entry.sum.isValid)
      ? ce._fn(
          'List',
          contributions.map((entry) => entry.sum)
        )
      : ce.Nothing;
  }
  if (unchanged && !unchanged())
    return refusal(ce, 'The target changed during the selection write');
  return result;
}
