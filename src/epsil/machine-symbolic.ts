import { symbolicService, type SymbolicService } from '../compute-engine/library/machine-alternatives.js';
import { symbolicStore } from './symbolic-store.js';
import { Complex } from 'complex.js';
import { textualForm } from '../compute-engine/boxed-expression/abstract-boxed-expression.js';
import { LITERAL_CONSTANT_WORDS } from '../compute-engine/boxed-expression/ascii-math.js';
import {
  ComputeEngine,
  isFunction,
  isNumber,
  type Expression,
} from '../compute-engine.js';
import { list, thread } from './machine-lists.js';

type Operation = (...args: unknown[]) => unknown;

// Handles are observable only through printing and isTrue(a == b).
export class MachineSymbolic {
  constructor(
    readonly bound: number,
    readonly same: (other: unknown) => boolean,
    readonly toString: () => string
  ) {}
}

function formal(x: unknown): boolean {
  return x instanceof MachineSymbolic || (list(x) && x.some(formal));
}

function boundOf(x: unknown) {
  return x instanceof MachineSymbolic ? x.bound : 0;
}

// Only the provider owns Core expressions. Import machine coefficients
// at the operation using them, after lexical evaluation.
export function symbolicProvider(
  coordinates: ReadonlyMap<number, string>,
  services: ReadonlyMap<string, SymbolicService>
) {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  // The runtime engine can be linked after the library tables changed.
  for (const [head, mode] of services) {
    const binding = ce.lookupDefinition(head);
    const definition = binding && 'operator' in binding && binding.operator;
    if (!definition || symbolicService(definition) !== mode)
      throw new TypeError('Missing symbolic service ' + head);
  }
  const values = symbolicStore<MachineSymbolic>();
  // A local binder may have the same spelling as a free variable.
  // Preserve ordinary names for ordering and display. Give only a
  // collision a fresh Core symbol, reserved against every source name.
  const names = new Map<number, string>();
  const reserved = new Set(coordinates.values());
  const symbols = { ...LITERAL_CONSTANT_WORDS };
  const variables: Record<number, MachineSymbolic> = {};
  const used = new Set<string>();
  for (const [id, spelling] of coordinates) {
    let name = spelling;
    if (used.has(name)) {
      name = 'epsilLocal' + id;
      while (reserved.has(name) || used.has(name)) name += '_';
      symbols[name] = spelling;
    }
    used.add(name);
    names.set(id, name);
    variables[id] = handle(ce.symbol(name), 1);
  }

  function box(x: unknown): Expression {
    if (list(x)) return ce.function('List', x.map(box));
    if (values.owns(x)) return values.unwrap(x);
    if (x instanceof Complex && Number.isFinite(x.re) && Number.isFinite(x.im))
      return ce.number(x);
    if (typeof x === 'number' && Number.isFinite(x)) return ce.number(x);
    throw new TypeError('Expected a finite symbolic operand.');
  }

  function handle(value: Expression, bound: number): MachineSymbolic {
    const token = new MachineSymbolic(
      bound,
      (other) => values.owns(other) && value.isSame(values.unwrap(other)),
      () =>
        textualForm(value, {
          symbols,
          bareSymbols: true,
        })
    );
    return values.wrap(token, value);
  }

  function result(value: Expression, bound: number, held = false): unknown {
    if (!held) value = value.evaluate();
    if (isNumber(value)) return number(value);
    if (!value.isValid || isFunction(value, 'List'))
      throw new TypeError('Invalid symbolic result.');
    return handle(value, bound);
  }

  // Rule keys are compiler-selected binding IDs. Import the points once
  // and substitute simultaneously, even for a list of expressions.
  function substitute(value: unknown, ids: number[], ...points: unknown[]) {
    const rules = Object.create(null) as Record<string, Expression>;
    for (const [i, id] of ids.entries()) {
      const name = names.get(id);
      const point = points[i];
      if (!name || typeof point !== 'number' || !Number.isFinite(point))
        throw new TypeError('Expected a finite substitution point.');
      rules[name] = ce.number(point);
    }
    function sample(x: unknown): unknown {
      if (list(x)) return x.map(sample);
      return number(box(x).subs(rules).N());
    }
    return sample(value);
  }

  function number(value: Expression) {
    if (!isNumber(value)) throw new TypeError('Expected a numerical result.');
    return value.im === 0 ? value.re : new Complex(value.re, value.im);
  }

  function bounded(n: number) {
    if (n > 128) throw new RangeError('Symbolic expansion bound exceeds 128.');
    return n;
  }

  function apply(
    held: boolean,
    head: string,
    numeric: Operation | null,
    a: unknown,
    b?: unknown
  ): unknown {
    const mode = services.get(head);
    if (!mode && !formal(a) && !formal(b)) {
      if (!numeric) throw new TypeError('Missing numerical operation.');
      return b === undefined ? numeric(a) : numeric(a, b);
    }
    // Core sees the whole list for library services and reductions.
    // Ordinary broadcast operations keep native arithmetic on native lanes.
    let bound = boundOf(a);
    if (mode === 'construct') {
      if (!list(a) || !a.length || !values.owns(b) || formal(a))
        throw new TypeError('Expected a coefficient list and a variable.');
      bound = bounded(a.length - 1);
    } else if (mode === 'coefficients') {
      const answer = ce.function(head, [box(a), box(b)]).evaluate();
      if (!isFunction(answer, 'List'))
        throw new TypeError('Expected numerical coefficients.');
      return answer.ops.map(number);
    } else if (mode === 'transform' && list(a)) {
      // A transform preserves positions. Only a reduction combines
      // expansion budgets across elements.
      const answer = ce.function(head, [box(a)]).evaluate();
      if (!isFunction(answer, 'List') || answer.nops !== a.length)
        throw new TypeError('Expected a shape-preserving transform.');
      return answer.ops.map((v, i) => result(v, boundOf(a[i]), true));
    } else if (head === 'Sum' || head === 'Product') {
      if (!list(a)) throw new TypeError('Expected a symbolic list.');
      bound = bounded(a.reduce<number>((d, x) =>
        head === 'Product' ? d + boundOf(x) : Math.max(d, boundOf(x)), 0));
    } else if (list(a) || list(b)) {
      return thread((x, y) => apply(held, head, numeric, x, y), a, b);
    } else {
      bound = Math.max(boundOf(a), boundOf(b));
      if (head === 'Multiply') bound = bounded(boundOf(a) + boundOf(b));
      if (head === 'Power') {
        if (typeof b !== 'number' || !Number.isSafeInteger(b) || Math.abs(b) > 64)
          throw new RangeError('Expected a bounded integer exponent.');
        bound = bounded(boundOf(a) * Math.abs(b));
      }
      if (head === 'Divide' && b === 0)
        throw new RangeError('Expected a nonzero denominator.');
    }
    return result(
      ce.function(head, b === undefined ? [box(a)] : [box(a), box(b)]),
      bound,
      held
    );
  }
  return { variables, apply, substitute };
}
