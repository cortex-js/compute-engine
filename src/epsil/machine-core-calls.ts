import { Complex } from 'complex.js';
import { ComputeEngine, isFunction, isNumber } from '../compute-engine.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import { operands, operator, symbol } from '../math-json/utils.js';
import { initializer } from './machine-facts.js';
import {
  finiteLiteral,
  integerLiteral,
  type KernelFacts,
} from './machine-kernels.js';
import { UnsupportedProgram } from './machine-patterns.js';

type Root = number | Complex;
const unknown = 'epsilSolveUnknown';

// The first dynamic contract is x^degree == rhs. The service receives
// machine values only. It cannot inspect the caller's lexical scope.
export type NumericalSolve = (degree: 1 | 2, rhs: number) => readonly Root[];

function solve(
  head: 'Solve' | 'NSolve',
  lhs: Node,
  rhs: Node,
  approximate: boolean
) {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  // Preserve the held equation and the unknown's default domain. In
  // particular, declaring it real here would discard complex solutions.
  const answer = ce.box([head, ['Equal', lhs, rhs], unknown]).evaluate();
  const result = approximate ? answer.N() : answer;
  if (!isFunction(result, 'List'))
    throw new TypeError('Expected a complete solution list.');
  return result.ops.map((x) => {
    if (!isNumber(x) || !Number.isFinite(x.re) || !Number.isFinite(x.im))
      throw new TypeError('Expected a finite numerical solution.');
    return x.im === 0 ? x.re : new Complex(x.re, x.im);
  });
}

export const coreNSolve: NumericalSolve = (degree, rhs) =>
  solve('NSolve', ['Power', unknown, degree], rhs, false);

function copyRoots(roots: readonly Root[]) {
  if (!Array.isArray(roots)) throw new TypeError('Expected a solution list.');
  const copy: Root[] = [];
  for (let i = 0; i < roots.length; i++) {
    const x = roots[i];
    if (typeof x === 'number' && Number.isFinite(x)) copy.push(x);
    else if (
      x instanceof Complex &&
      Number.isFinite(x.re) &&
      Number.isFinite(x.im)
    )
      copy.push(new Complex(x.re, x.im));
    else throw new TypeError('Expected finite machine roots.');
  }
  return copy;
}

export function prepareCoreCalls(
  facts: KernelFacts,
  engine: () => ComputeEngine
) {
  const { bindings, id, op, parents, references } = facts;
  const constants = new Map<Node, number>();
  const sites = new Map<Node, { slot: number; input?: Node }>();
  const bound = new Set<Node>();
  const calls: ((service?: NumericalSolve, value?: number) => Root[])[] = [];
  let dynamic = false;
  for (const n of references.keys()) {
    const head = op(n);
    if (head === 'Integrate' && facts.library(n)) {
      const result = closedIntegral(n, facts);
      if (result) {
        constants.set(n, result.value);
        for (const x of result.locals) bound.add(x);
      }
      continue;
    }
    if (head === 'N' && operands(n).length === 1) {
      const arg = operands(n)[0];
      const name = symbol(arg);
      if (name && bindings[id(arg)]?.kind === 'library') {
        const constant = engine().symbol(name);
        if (constant.isConstant && constant.type.matches('real')) {
          const value = constant.N().re;
          if (Number.isFinite(value)) constants.set(n, value);
        }
      }
    }
    if (head !== 'Solve' && head !== 'NSolve') continue;
    const [eq, variable] = operands(n);
    // Systems and domain specifications have their own contracts.
    if (!eq || !variable || !symbol(variable) || op(eq) !== 'Equal') continue;
    const fail = (site: Node): never => {
      throw new UnsupportedProgram(
        site,
        'Expected a closed univariate equation.'
      );
    };
    // A declared unknown can restrict the solution domain. The
    // unrestricted Core placeholder is valid only without such a scope.
    const name = symbol(variable)!;
    const enclosing = new Set<Node>();
    for (let p = parents.get(n); p; p = parents.get(p)) enclosing.add(p);
    if (
      engine().lookupDefinition(name) ||
      operands(n).length !== 2 ||
      operands(eq).length !== 2 ||
      bindings[id(variable)]?.form !== 'parameter' ||
      bindings.some(
        (b) =>
          b.name === name &&
          (b.kind === 'program' ||
            b.kind === 'external' ||
            (b.kind === 'local' &&
              enclosing.has(b.owner) &&
              (b.form !== 'parameter' || operator(b.owner) === 'Function') &&
              b !== bindings[id(variable)]))
      )
    )
      fail(n);
    bound.add(variable);
    let remaining = 64;
    // Translate syntax only. Core owns differentiation, solving and
    // solution ordering. Limit both source size and polynomial degree.
    function term(x: Node, index: number, limit: number): [Node, number] {
      if (--remaining < 0) return fail(x);
      if (symbol(x) && id(x) === index) {
        bound.add(x);
        return [unknown, 1];
      }
      const value = finiteLiteral(x);
      if (value !== undefined && integerLiteral(x)) return [value, 0];
      const args = operands(x);
      const [a, b] = args;
      const tag = op(x);
      if (tag === 'Negate' && args.length === 1) {
        const [base, degree] = term(a, index, limit);
        return [['Negate', base], degree];
      }
      if (args.length !== 2) return fail(x);
      if (tag === 'Power') {
        const k = finiteLiteral(b);
        if (
          k === undefined ||
          !integerLiteral(b) ||
          k < 1 ||
          k > limit ||
          !symbol(a) ||
          id(a) !== index
        )
          return fail(x);
        bound.add(a);
        return [['Power', unknown, k], k];
      }
      if (tag !== 'Add' && tag !== 'Multiply' && tag !== 'Subtract')
        return fail(x);
      const [left, l] = term(a, index, limit);
      const [right, r] = term(b, index, limit);
      const degree = tag === 'Multiply' ? l + r : Math.max(l, r);
      if (degree > limit) return fail(x);
      return [[tag, left, right], degree];
    }
    function side(x: Node): [Node, number] {
      if (op(x) !== 'D') return term(x, id(variable), 5);
      const [body, formal] = operands(x);
      if (
        operands(x).length !== 2 ||
        symbol(formal) !== name ||
        bindings[id(formal)]?.form !== 'parameter'
      )
        return fail(x);
      bound.add(formal);
      let target = body;
      let index = id(formal);
      // Inline only a unique, immutable unary definition applied to the
      // dummy itself. Its body has no free reads, calls or side effects.
      if (typeof op(body) === 'number') {
        const def = facts.definition(id(body)) ?? fail(body);
        const [arg] = operands(body);
        if (
          operator(def) !== 'DefineFunction' ||
          !facts.immutable(body) ||
          operands(body).length !== 1 ||
          !symbol(arg) ||
          id(arg) !== index
        )
          return fail(body);
        const fn = operands(def)[1];
        const [expr, param] = operands(fn);
        if (
          operands(fn).length !== 2 ||
          !symbol(param) ||
          bindings[id(param)]?.form !== 'parameter'
        )
          return fail(body);
        target = expr;
        index = id(param);
        bound.add(arg);
      }
      const [formula, degree] = term(target, index, 6);
      return [['D', formula, unknown], degree - 1];
    }
    const [a, b] = operands(eq);
    const [lhs, degree] = side(a);
    const slot = calls.length;
    const explicit =
      op(b) === 'Evaluate' && operands(b).length === 1
        ? operands(b)[0]
        : undefined;
    if (head === 'NSolve' && explicit !== undefined && symbol(explicit)) {
      const input = explicit;
      // A monic power of degree one or two has a finite numeric
      // solution list for every finite real right-hand side.
      if (
        !(lhs === unknown || (operator(lhs) === 'Power' && degree <= 2)) ||
        !realInput(input, facts)
      )
        fail(b);
      dynamic = true;
      sites.set(n, { slot, input });
      const power = degree === 1 ? 1 : 2;
      const range =
        typeof n === 'object' && 'sourceOffsets' in n
          ? n.sourceOffsets
          : undefined;
      calls.push((service, value) => {
        try {
          if (!service || value === undefined || !Number.isFinite(value))
            throw new TypeError('Expected a finite coefficient.');
          return copyRoots(service(power, value));
        } catch (cause) {
          throw Object.assign(
            new Error('Numerical solution failed.', { cause }),
            { range: range && [...range] }
          );
        }
      });
      continue;
    }
    const [rhs, other] = side(explicit ?? b);
    if (Math.max(degree, other) < 1) fail(eq);
    const parent = parents.get(n);
    try {
      const roots = solve(head, lhs, rhs, !!parent && op(parent) === 'N');
      sites.set(n, { slot });
      calls.push(() => copyRoots(roots));
    } catch {
      fail(n);
    }
  }
  const dummies = new Set<number>();
  for (const n of bound) {
    const i = id(n);
    if (facts.matched(i).every((x) => bound.has(x))) dummies.add(i);
  }
  return { constants, sites, dummies, calls, dynamic };
}

function realInput(n: Node, facts: KernelFacts) {
  const real = (x: Node) => {
    if (finiteLiteral(x) !== undefined) return true;
    if (!symbol(x) || !facts.immutable(x)) return false;
    const index = facts.id(x);
    if (facts.scalarInput(index)) return true;
    const def = facts.definition(index);
    const value =
      def && operator(def) === 'Declare' ? initializer(def) : undefined;
    return value !== undefined && finiteLiteral(value) !== undefined;
  };
  return real(n) || facts.parameterSources(facts.id(n))?.args.every(real);
}

// The integrand is held. Prove closure on the original occurrences before
// canonicalization can cancel a read or hide a call with effects.
function closedIntegral(n: Node, facts: KernelFacts) {
  const { bindings, id, op, library } = facts;
  const [body, ...limits] = operands(n);
  if (!limits.length || limits.length > 2) return;
  const locals = new Set<Node>();
  const variables = new Set<number>();
  const names = new Set<string>();
  let remaining = 32;
  function closed(x: Node, bound = false): boolean {
    if (--remaining < 0) return false;
    if (integerLiteral(x)) return true;
    if (symbol(x)) {
      if (symbol(x) === 'Pi' && bindings[id(x)]?.kind === 'library')
        return true;
      if (bound || !variables.has(id(x))) return false;
      locals.add(x);
      return true;
    }
    const args = operands(x);
    const head = op(x);
    if (!library(x)) return false;
    if (head === 'Negate') return args.length === 1 && closed(args[0], bound);
    if (
      head === 'Multiply' ||
      (!bound && (head === 'Add' || head === 'Subtract' || head === 'Divide'))
    )
      return args.length === 2 && args.every((a) => closed(a, bound));
    if (bound) return false;
    if (head === 'Power') {
      if (args.length !== 2 || !integerLiteral(args[1])) return false;
      const k = finiteLiteral(args[1])!;
      const base = args[0];
      return (
        k >= 1 &&
        k <= 8 &&
        (!!symbol(base) || op(base) === 'Sin' || op(base) === 'Cos') &&
        closed(base)
      );
    }
    return (
      (head === 'Exp' ||
        head === 'Sin' ||
        head === 'Cos' ||
        head === 'Ln' ||
        head === 'Sqrt') &&
      args.length === 1 &&
      closed(args[0])
    );
  }
  function endpoint(x: Node): boolean {
    if (typeof x === 'object' && 'num' in x && /^[+-]?Infinity$/.test(x.num))
      return true;
    if (op(x) === 'Negate' && library(x) && operands(x).length === 1)
      return endpoint(operands(x)[0]);
    return closed(x, true);
  }
  for (const limit of limits) {
    const [variable, lo, hi] = operands(limit);
    if (op(limit) !== 'Tuple' || operands(limit).length !== 3) return;
    const name = symbol(variable);
    if (
      !name ||
      names.has(name) ||
      bindings[id(variable)]?.form !== 'parameter' ||
      !endpoint(lo) ||
      !endpoint(hi)
    )
      return;
    names.add(name);
    variables.add(id(variable));
    locals.add(variable);
  }
  if (!closed(body)) return;
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  for (const name of names) if (ce.lookupDefinition(name)) return;
  try {
    // Never ask N to estimate a residual integral. That route can read
    // the ambient random frame and belongs at the original call site.
    const result = ce.box(n).evaluate();
    if (result.has('Integrate')) return;
    const value = result.N();
    if (isNumber(value) && value.im === 0 && Number.isFinite(value.re))
      return { value: value.re, locals };
  } catch {
    return;
  }
}
