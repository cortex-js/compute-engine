import { storeAdmission } from '../compute-engine/boxed-expression/effects-inference.js';
import { symbolicArithmetic, symbolicUnary } from './machine-math.js';
import { expressionService } from './machine-rewrite-service.js';
import { totalDegree } from '../compute-engine/boxed-expression/polynomial-degree.js';
import {
  symbolicService,
  type SymbolicService,
} from '../compute-engine/library/machine-alternatives.js';
import { symbolicStore } from './symbolic-store.js';
import { Complex } from 'complex.js';
import { textualForm } from '../compute-engine/boxed-expression/abstract-boxed-expression.js';
import { LITERAL_CONSTANT_WORDS } from '../compute-engine/boxed-expression/ascii-math.js';
import {
  ComputeEngine,
  isFunction,
  isNumber,
  isSymbol,
  type Expression,
} from '../compute-engine.js';
import { list, plain, thread } from './machine-lists.js';

type Operation = (...args: unknown[]) => unknown;

// The provider keeps the expression private, even across lexical calls.
export class MachineSymbolic {
  constructor(
    readonly bound: number,
    readonly same: (other: unknown) => boolean,
    readonly matchesType: (type: string) => boolean,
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
  coordinates: ReadonlyMap<number, string> = new Map(),
  services: ReadonlyMap<string, SymbolicService> = new Map(),
  syntax = false
) {
  // A quotation can stay unread for the entire run. Keep the result
  // boundary in force even then, but start Core only on first use.
  let instance: ComputeEngine | undefined;
  function engine() {
    if (!instance) {
      instance = new ComputeEngine({ precision: 'machine' });
      instance.jit = 'off';
    }
    return instance;
  }
  // The runtime engine can be linked after the library tables changed.
  for (const [head, mode] of services) {
    const binding = engine().lookupDefinition(head);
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
    variables[id] = handle(engine().symbol(name), 1);
  }

  function box(x: unknown): Expression {
    const ce = engine();
    x = plain(x);
    if (x === undefined) return ce.Missing;
    if (x === null) return ce.Nothing;
    if (typeof x === 'boolean') return x ? ce.True : ce.False;
    if (typeof x === 'string') return ce.string(x);
    if (x === Infinity) return ce.PositiveInfinity;
    if (x === -Infinity) return ce.NegativeInfinity;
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
      (type) => {
        const ce = value.engine;
        return storeAdmission(ce, value, ce.type(type), false) !== 'refuse';
      },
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
      if (!name || (typeof point !== 'number' && !(point instanceof Complex)))
        throw new TypeError('Expected a finite substitution point.');
      rules[name] = box(point);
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
    b?: unknown,
    c?: unknown
  ): unknown {
    const mode = services.get(head);
    if (numeric && (!mode || mode === 'linear') && !formal(a) && !formal(b)) {
      return b === undefined ? numeric(a) : numeric(a, b);
    }
    const ce = engine();
    // Core sees the whole list for library services and reductions.
    // Ordinary broadcast operations keep native arithmetic on native lanes.
    let bound = boundOf(a);
    if (mode === 'linear') {
      const answer = ce.function(head, [box(a), box(b)]).evaluate();
      if (!isFunction(answer, 'List'))
        throw new TypeError('Expected a solution vector.');
      function cell(v: Expression): unknown {
        return isFunction(v, 'List')
          ? v.ops.map(cell)
          : result(v, bounded(totalDegree(v)), true);
      }
      return answer.ops.map(cell);
    }
    if (typeof mode === 'object') {
      if (mode.threadable && (list(a) || list(b)))
        return thread((x, y) => apply(held, head, numeric, x, y), a, b);
      const args = [box(a), box(b)];
      if (mode.orderOptions && c !== undefined) {
        if (
          !c ||
          typeof c !== 'object' ||
          !('order' in c) ||
          typeof c.order !== 'string' ||
          Object.keys(c).length !== 1
        )
          throw new TypeError('Expected a monomial order.');
        args.push(
          ce.box([
            'Dictionary',
            ['KeyValuePair', ce.string('order'), ce.string(c.order)],
          ])
        );
      } else if (c !== undefined) args.push(box(c));
      if (mode.boundedOrder) {
        if (
          typeof a !== 'number' ||
          !Number.isSafeInteger(a) ||
          a < 0 ||
          a > 64
        )
          throw new RangeError('Expected a bounded polynomial order.');
        bound = bounded(a * boundOf(b));
      }
      const answer = ce.function(head, args).evaluate();
      if (mode.result === 'number') return number(answer);
      if (mode.result === 'list') {
        if (!isFunction(answer, 'List'))
          throw new TypeError('Expected a symbolic list.');
        return answer.ops.map((v) => result(v, bounded(totalDegree(v)), true));
      }
      return result(
        answer,
        bounded(Math.max(bound, totalDegree(answer))),
        true
      );
    }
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
      bound = bounded(
        a.reduce<number>(
          (d, x) =>
            head === 'Product' ? d + boundOf(x) : Math.max(d, boundOf(x)),
          0
        )
      );
    } else if (list(a) || list(b)) {
      return thread((x, y) => apply(held, head, numeric, x, y), a, b);
    } else {
      bound = Math.max(boundOf(a), boundOf(b));
      if (head === 'Multiply') bound = bounded(boundOf(a) + boundOf(b));
      if (head === 'Power') {
        if (
          typeof b !== 'number' ||
          !Number.isSafeInteger(b) ||
          Math.abs(b) > 64
        )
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
  // Only a result crosses this boundary. A local can carry an open
  // formula through any number of calls and collections before then.
  function exit(x: unknown) {
    if (x === null || (typeof x !== 'object' && typeof x !== 'function'))
      return x;
    const seen = new Map<object, unknown>();
    function visit(v: unknown): unknown {
      if (syntax && typeof v === 'function')
        throw new TypeError('Open symbolic result.');
      // Native errors keep internal state that property copies lose.
      if (!v || typeof v !== 'object' || v instanceof Error) return v;
      if (seen.has(v)) return seen.get(v);
      if (values.owns(v)) {
        const value = values.unwrap(v);
        const result = isNumber(value) ? value : value.N();
        if (!isNumber(result)) throw new TypeError('Open symbolic result.');
        const out = number(result);
        seen.set(v, out);
        return out;
      }
      // Preserve aliases and cycles. A named tuple stores each value at
      // both an index and an immutable, non-enumerable field.
      const out = Array.isArray(v)
        ? new Array(v.length)
        : Object.create(Object.getPrototypeOf(v));
      seen.set(v, out);
      if (list(v) && Object.isExtensible(v)) {
        v.forEach((item, i) => {
          out[i] = visit(item);
        });
      } else {
        for (const key of Reflect.ownKeys(v)) {
          const field = Object.getOwnPropertyDescriptor(v, key)!;
          if ('value' in field) field.value = visit(field.value);
          Object.defineProperty(out, key, field);
        }
        if (!Object.isExtensible(v)) Object.preventExtensions(out);
      }
      return out;
    }
    return visit(x);
  }
  const expressions = expressionService(
    engine,
    box,
    (v) => handle(v, 1),
    (v) => handle(v, bounded(totalDegree(v)))
  );
  function name(k: string) {
    return handle(engine().symbol(k), 0);
  }
  function inspect(v: Expression, x: unknown, held = false) {
    return syntax || !coordinates.size
      ? expressions.out(v)
      : result(v, boundOf(x), held);
  }
  function Tail(x: unknown) {
    const v = box(x);
    return isFunction(v) ? v.ops.map((y) => inspect(y, x)) : [null];
  }
  function match(x: unknown, p: unknown) {
    const pattern = Array.isArray(p)
      ? engine().box(p as [string, ...string[]], { form: 'raw' })
      : box(p);
    const captures = box(x).match(pattern);
    return captures
      ? Object.fromEntries(
          Object.entries(captures).map(([k, v]) => [k, inspect(v, x, true)])
        )
      : null;
  }

  function Apply(head: unknown, ...args: unknown[]) {
    const fn = box(head);
    if (
      !isSymbol(fn) ||
      (!symbolicArithmetic.has(fn.symbol) &&
        !symbolicUnary.has(fn.symbol) &&
        fn.symbol !== 'Ln')
    )
      throw new TypeError('Expected a symbolic arithmetic head.');
    if (syntax) return expressions.run(fn.symbol, ...args);
    if (fn.symbol !== 'Add' && fn.symbol !== 'Multiply') {
      const binary = ['Power', 'Divide', 'Subtract'].includes(fn.symbol);
      if (args.length !== (binary ? 2 : 1))
        throw new TypeError('Invalid symbolic arity.');
      return apply(false, fn.symbol, null, args[0], args[1]);
    }
    const bound = bounded(
      args.reduce<number>(
        (n, v) =>
          fn.symbol === 'Multiply' ? n + boundOf(v) : Math.max(n, boundOf(v)),
        0
      )
    );
    return result(engine().function(fn.symbol, args.map(box)), bound);
  }

  function native(x: unknown) {
    if (typeof x === 'number' || x instanceof Complex) return x;
    return number(box(x).simplify());
  }
  function solve(input: unknown, variable: number, rhs: number) {
    const ce = engine();
    const eq = ce.function('Equal', [box(input), box(rhs)]);
    const roots = ce
      .function('Solve', [eq, box(variables[variable])])
      .evaluate();
    if (!isFunction(roots, 'List'))
      throw new TypeError('Expected a finite root list.');
    return roots.ops.map((x) => number(x.N()));
  }

  return {
    ...expressions,
    constant: (x: Expression['json']) => expressions.out(engine().box(x)),
    exit,
    variables,
    solve,
    apply,
    substitute,
    name,
    Head: (x: unknown) => name(box(x).operator),
    Tail,
    match,
    Apply,
    native,
  };
}
