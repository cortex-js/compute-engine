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
export class MachinePolynomial {
  constructor(
    readonly degree: number,
    readonly same: (other: unknown) => boolean,
    readonly toString: () => string
  ) {}
}

function formal(x: unknown): boolean {
  return x instanceof MachinePolynomial || (list(x) && x.some(formal));
}

function degree(x: unknown) {
  return x instanceof MachinePolynomial ? x.degree : 0;
}

// Only the provider owns Core expressions. Import machine coefficients
// at the operation using them, after lexical evaluation.
export function polynomialProvider(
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
  return Object.fromEntries(
    [...coordinates].map(([id, name]) => [id, coordinateProvider(ce, name, services)])
  );
}

// Share the engine across coordinates in a link. Keep ownership separate
// so even coordinates with identical display names cannot exchange tokens.
function coordinateProvider(
  ce: ComputeEngine,
  name: string,
  services: ReadonlyMap<string, SymbolicService>
) {
  const values = symbolicStore<MachinePolynomial>();
  const coordinate = ce.symbol(name);
  const variable = handle(coordinate, 1);

  function box(x: unknown) {
    if (values.owns(x)) return values.unwrap(x);
    if (x instanceof Complex && Number.isFinite(x.re) && Number.isFinite(x.im))
      return ce.number(x);
    if (typeof x === 'number' && Number.isFinite(x)) return ce.number(x);
    throw new TypeError('Expected a finite polynomial operand.');
  }

  function coefficients(x: unknown) {
    const answer = ce
      .function('CoefficientList', [box(x), coordinate])
      .evaluate();
    if (!isFunction(answer, 'List') || !answer.ops.every((v) => isNumber(v)))
      throw new TypeError('Expected numerical polynomial coefficients.');
    return answer.ops.map((v) => (v.im === 0 ? v.re : new Complex(v.re, v.im)));
  }

  function handle(value: Expression, bound: number): MachinePolynomial {
    const token = new MachinePolynomial(
      bound,
      (other) => other instanceof MachinePolynomial && value.isSame(box(other)),
      () =>
        textualForm(value, {
          symbols: LITERAL_CONSTANT_WORDS,
          bareSymbols: true,
        })
    );
    return values.wrap(token, value);
  }

  function result(value: Expression, bound: number, held = false) {
    if (!held) value = value.evaluate();
    if (isNumber(value))
      return value.im === 0 ? value.re : new Complex(value.re, value.im);
    if (!value.isValid || value.unknowns.some((x) => x !== name))
      throw new TypeError('Invalid polynomial result.');
    return handle(value, bound);
  }

  // Only a proved single-coordinate rule reaches this boundary. Neither
  // the held program tree nor a user-provided rule enters the engine.
  function substitute(value: unknown, point: unknown): unknown {
    if (list(value)) return value.map((item) => substitute(item, point));
    if (typeof point !== 'number' || !Number.isFinite(point))
      throw new TypeError('Expected a finite substitution point.');
    const answer = box(value).subs({ [name]: ce.number(point) }).evaluate();
    if (!isNumber(answer))
      throw new TypeError('Expected a numerical substitution result.');
    return answer.im === 0 ? answer.re : new Complex(answer.re, answer.im);
  }

  function bounded(n: number) {
    if (n > 128) throw new RangeError('Polynomial degree bound exceeds 128.');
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
    if (mode === 'construct') {
      if (!list(a) || !a.length || b !== variable || formal(a))
        throw new TypeError('Expected a coefficient list and a variable.');
      const bound = bounded(a.length - 1);
      return result(
        ce.function(head, [ce.function('List', a.map(box)), coordinate]),
        bound
      );
    }
    if (mode === 'coefficients') {
      if (b !== variable)
        throw new TypeError('Expected a polynomial variable.');
      return coefficients(a);
    }
    if (mode) {
      // Expand stops at the outer list. ExpandAll descends into it.
      if (list(a))
        return mode === 'outer'
          ? a
          : a.map((x) => apply(false, head, numeric, x));
      return result(ce.function(head, [box(a)]), degree(a));
    }
    if (!numeric) throw new TypeError('Missing numerical operation.');
    if (!formal(a) && !formal(b))
      return b === undefined ? numeric(a) : numeric(a, b);
    if (head === 'Sum' || head === 'Product') {
      if (!list(a)) throw new TypeError('Expected a polynomial list.');
      const bound = bounded(
        a.reduce<number>(
          (d, x) => (head === 'Sum' ? Math.max(d, degree(x)) : d + degree(x)),
          0
        )
      );
      return result(
        ce.function(head === 'Sum' ? 'Add' : 'Multiply', a.map(box)),
        bound
      );
    }
    if ((list(a) && a.some(list)) || (list(b) && b.some(list)))
      throw new TypeError('Expected a scalar or vector polynomial operand.');
    if (list(a) || list(b))
      return thread((x, y) => apply(held, head, numeric, x, y), a, b);
    let bound = Math.max(degree(a), degree(b));
    if (head === 'Multiply') bound = bounded(degree(a) + degree(b));
    if (head === 'Power') {
      if (typeof b !== 'number' || !Number.isSafeInteger(b) || b < 0 || b > 64)
        throw new RangeError('Expected a bounded polynomial exponent.');
      bound = bounded(degree(a) * b);
    }
    if (head === 'Divide' && (typeof b !== 'number' || b === 0))
      throw new RangeError('Expected a nonzero scalar denominator.');
    return result(
      ce.function(head, b === undefined ? [box(a)] : [box(a), box(b)]),
      bound,
      held
    );
  }
  return { variable, apply, substitute };
}
