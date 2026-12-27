import { prepareSystem } from './machine-ode.js';
import { Complex } from 'complex.js';
import { ComputeEngine, isFunction, isNumber } from '../compute-engine.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  symbol,
} from '../math-json/utils.js';
import { initializer } from './machine-facts.js';
import {
  finiteLiteral,
  integerLiteral,
  simpleInitializer,
  type KernelFacts,
} from './machine-kernels.js';
import { UnsupportedProgram } from './machine-patterns.js';

type Root = number | Complex;
const unknown = 'epsilSolveUnknown';

// The first dynamic contract is x^degree == rhs. The service receives
// machine values only. It cannot inspect the caller's lexical scope.
export type NumericalSolve = (degree: 1 | 2, rhs: number) => readonly Root[];

// Coefficients below the leading one, in descending order. The provider
// receives no syntax, callbacks or bindings from the compiled unit.
export type MonicSolve = (
  head: 'Solve' | 'NSolve',
  coefficients: readonly number[]
) => readonly Root[];

export type EquationServices = {
  nSolve?: NumericalSolve;
  monicSolve?: MonicSolve;
};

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

export const coreMonicSolve: MonicSolve = (head, coefficients) => {
  const degree = coefficients.length;
  if (degree < 1 || degree > 5 || !coefficients.every(Number.isFinite))
    throw new TypeError('Expected one to five finite coefficients.');
  const power = (k: number): Node =>
    k === 1 ? unknown : ['Power', unknown, k];
  let lhs = power(degree);
  for (const [i, c] of coefficients.entries()) {
    const k = degree - i - 1;
    lhs = ['Add', lhs, k ? ['Multiply', c, power(k)] : c];
  }
  return solve(head, lhs, 0, true);
};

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
  engine: () => ComputeEngine,
  materialized?: ReadonlySet<Node>,
  outputs?: ReadonlySet<Node>
) {
  const { bindings, id, op, parents, references } = facts;
  const values = new Map<
    Node,
    number | number[] | ReturnType<typeof prepareSystem>
  >();
  const sites = new Map<Node, { slot: number; inputs?: Node[] }>();
  const bound = new Set<Node>();
  const calls: ((services: EquationServices, ...args: number[]) => Root[])[] =
    [];
  const required = new Set<keyof EquationServices>();
  function live(
    n: Node,
    service: keyof EquationServices,
    inputs: Node[],
    invoke: (services: EquationServices, values: number[]) => readonly Root[]
  ) {
    required.add(service);
    sites.set(n, { slot: calls.length, inputs });
    const range =
      typeof n === 'object' && 'sourceOffsets' in n
        ? n.sourceOffsets
        : undefined;
    calls.push((services, ...values) => {
      try {
        if (!values.every(Number.isFinite))
          throw new TypeError('Expected finite coefficients.');
        return copyRoots(invoke(services, values));
      } catch (cause) {
        throw Object.assign(
          new Error('Numerical solution failed.', { cause }),
          { range: range && [...range] }
        );
      }
    });
  }
  // When exact values are observable, prepare only closed calls that
  // deliver a result directly. Never enter a quotation to find calls.
  for (const n of outputs ?? references.keys()) {
    const head = op(n);
    if (head === 'NDSolve' && facts.library(n)) {
      values.set(n, prepareSystem(n, facts));
      continue;
    }
    if (head === 'ContinuedFraction' && facts.library(n)) {
      // Rounding an irrational before expansion can change the length
      // and even the last term of the requested prefix.
      const [x, k] = operands(n);
      if (operands(n).length !== 2 || !integerLiteral(k)) continue;
      const count = machineValue(k)!;
      if (count < 1 || count > 64) continue;
      const name = symbol(x);
      let exact: Node | undefined;
      if (name && bindings[id(x)]?.kind === 'library') {
        if (name === 'Pi') exact = 'Pi';
        if (name === 'ExponentialE' || name === 'e') exact = 'ExponentialE';
      }
      const [arg] = operands(x);
      if (
        op(x) === 'Sqrt' &&
        facts.library(x) &&
        operands(x).length === 1 &&
        integerLiteral(arg) &&
        machineValue(arg)! > 0
      )
        exact = ['Sqrt', machineValue(arg)!];
      if (exact !== undefined) {
        const answer = engine()
          .box(['ContinuedFraction', exact, count])
          .evaluate();
        if (
          isFunction(answer, 'List') &&
          answer.ops.every((v) => isNumber(v) && Number.isSafeInteger(v.re))
        )
          values.set(
            n,
            answer.ops.map((v) => v.re)
          );
      }
      continue;
    }
    if (
      head === 'IntegerDigits' &&
      facts.library(n) &&
      operands(n).length === 1
    ) {
      // Never recover digits from a rounded double. A closed literal or
      // small factorial has an independent exact source before erasure.
      let x = operands(n)[0];
      if (
        symbol(x) &&
        facts.immutable(x) &&
        bindings[id(x)]?.kind === 'program'
      ) {
        const definition = facts.definition(id(x));
        if (definition && operator(definition) === 'Declare')
          x = simpleInitializer(definition) ?? x;
      }
      let value: Node | undefined;
      if (
        typeof x === 'object' &&
        'num' in x &&
        /^-?\d{16,512}$/.test(String(x.num)) &&
        typeof x.num === 'string'
      )
        value = { num: x.num };
      const [k] = operands(x);
      if (
        op(x) === 'Factorial' &&
        facts.library(x) &&
        operands(x).length === 1 &&
        integerLiteral(k) &&
        machineValue(k)! >= 0 &&
        machineValue(k)! <= 170
      )
        value = ['Factorial', machineValue(k)!];
      if (value !== undefined) {
        const answer = engine().box(['IntegerDigits', value]).evaluate();
        if (isFunction(answer, 'List') && answer.ops.every(isNumber))
          values.set(
            n,
            answer.ops.map((v) => v.re)
          );
      }
      continue;
    }
    if (head === 'Integrate' && facts.library(n)) {
      const result = closedIntegral(n, facts);
      if (result) {
        values.set(n, result.value);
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
          if (Number.isFinite(value)) values.set(n, value);
        }
      }
    }
    if (head !== 'Solve' && head !== 'NSolve') continue;
    // Equation services can take live inputs. A real annotation alone
    // does not rule out an exact value in a lexical slot.
    if (outputs || materialized?.has(n)) continue;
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
    if (facts.library(n) && integerLiteral(b) && finiteLiteral(b) === 0) {
      const polynomial = monicInputs(a, id(variable), facts);
      if (polynomial) {
        for (const x of polynomial.locals) bound.add(x);
        const { inputs, signs } = polynomial;
        live(n, 'monicSolve', inputs, ({ monicSolve }, values) =>
          monicSolve!(
            head,
            values.map((v, i) => signs[i] * v)
          )
        );
        continue;
      }
    }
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
      const power = degree === 1 ? 1 : 2;
      live(n, 'nSolve', [input], ({ nSolve }, [value]) =>
        nSolve!(power, value)
      );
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
  return { values, sites, dummies, calls, required };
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

// A dense descending polynomial has a fixed degree even when every
// supplied coefficient vanishes. Leave closed equations on the fold path.
function monicInputs(lhs: Node, variable: number, facts: KernelFacts) {
  const { id, op, library } = facts;
  const locals: Node[] = [];
  const inputs: Node[] = [];
  const signs: number[] = [];
  let dynamic = false;
  let remaining = 32;
  function real(x: Node): boolean {
    if (--remaining < 0) return false;
    if (finiteLiteral(x) !== undefined) return true;
    if (symbol(x)) return id(x) !== variable && !!realInput(x, facts);
    const head = op(x);
    const args = operands(x);
    if (!library(x)) return false;
    if (head === 'Negate') return args.length === 1 && real(args[0]);
    return (
      (head === 'Add' || head === 'Subtract' || head === 'Multiply') &&
      args.length === 2 &&
      args.every(real)
    );
  }
  function power(x: Node, k: number) {
    if (k > 1) {
      const [base, exponent] = operands(x);
      if (
        op(x) !== 'Power' ||
        !library(x) ||
        operands(x).length !== 2 ||
        !integerLiteral(exponent) ||
        finiteLiteral(exponent) !== k
      )
        return false;
      x = base;
    }
    if (!symbol(x) || id(x) !== variable) return false;
    locals.push(x);
    return true;
  }
  let term = lhs;
  while (op(term) === 'Add' || op(term) === 'Subtract') {
    const k = inputs.length;
    if (k >= 5 || operands(term).length !== 2 || !library(term)) return;
    const [left, right] = operands(term);
    let coefficient = right;
    if (k) {
      if (
        op(right) !== 'Multiply' ||
        !library(right) ||
        operands(right).length !== 2 ||
        !power(operands(right)[1], k)
      )
        return;
      coefficient = operands(right)[0];
    }
    if (op(coefficient) === 'Evaluate' && library(coefficient)) {
      if (operands(coefficient).length !== 1) return;
      coefficient = operands(coefficient)[0];
      if (!real(coefficient)) return;
      dynamic ||= finiteLiteral(coefficient) === undefined;
    } else if (!integerLiteral(coefficient)) return;
    inputs.unshift(coefficient);
    signs.unshift(op(term) === 'Add' ? 1 : -1);
    term = left;
  }
  if (dynamic && power(term, inputs.length)) return { inputs, signs, locals };
}
