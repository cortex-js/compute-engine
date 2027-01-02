import { prepareSystem } from './machine-ode.js';
import { Complex } from 'complex.js';
import { ComputeEngine, isFunction, isNumber } from '../compute-engine.js';
import { polynomialDegree } from '../compute-engine/boxed-expression/polynomials.js';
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
  integrals: ReadonlyMap<Node, ReturnType<typeof closedIntegral>>,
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
  // Obtain the whole list before rounding any of its operands.
  function integerList(site: Node, call: Node) {
    const answer = engine().box(call).evaluate();
    if (
      isFunction(answer, 'List') &&
      answer.ops.every((v) => isNumber(v) && Number.isSafeInteger(v.re))
    )
      values.set(
        site,
        answer.ops.map((v) => v.re)
      );
  }
  // Exact integer lists are lossless even inside the program. Other
  // prepared numbers may approximate only at the numerical boundary.
  for (const n of references.keys()) {
    const head = op(n);
    if (
      outputs &&
      !outputs.has(n) &&
      head !== 'ContinuedFraction' &&
      head !== 'IntegerDigits'
    )
      continue;
    if (!facts.library(n)) continue;
    if (head === 'NDSolve') {
      values.set(n, prepareSystem(n, facts));
      continue;
    }
    if (head === 'ContinuedFraction') {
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
      if (exact !== undefined) integerList(n, [head, exact, count]);
      continue;
    }
    if (head === 'IntegerDigits' && operands(n).length === 1) {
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
      const [k] = operands(x);
      if (
        (typeof x === 'object' &&
          'num' in x &&
          typeof x.num === 'string' &&
          /^-?\d{16,512}$/.test(x.num)) ||
        (op(x) === 'Factorial' &&
          facts.library(x) &&
          operands(x).length === 1 &&
          integerLiteral(k) &&
          machineValue(k)! >= 0 &&
          machineValue(k)! <= 170)
      )
        integerList(n, [head, x]);
      continue;
    }
    if (head === 'Integrate') {
      const result = integrals.get(n);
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
    // Rewrite owns exact Solve results. It can return a closed NSolve,
    // but live inputs in its lexical slots may still be exact Core values.
    if ((outputs && head === 'Solve') || materialized?.has(n)) continue;
    const [eq, variable] = operands(n);
    // Systems and domain specifications have their own contracts.
    if (!eq || !variable || !symbol(variable) || op(eq) === 'List') continue;
    const sides = facts.equationSides(eq);
    const fail = (site: Node): never => {
      throw new UnsupportedProgram(
        site,
        'Expected a closed univariate equation.'
      );
    };
    // A declaration or a runtime assumption can restrict the domain. The
    // unrestricted Core placeholder is valid only without such a scope.
    const name = symbol(variable)!;
    const enclosing = new Set<Node>();
    for (let p = parents.get(n); p; p = parents.get(p)) enclosing.add(p);
    if (
      engine().lookupDefinition(name) ||
      operands(n).length !== 2 ||
      sides.length !== 2 ||
      bindings[id(variable)]?.form !== 'parameter' ||
      bindings.some(
        (b) =>
          (b.kind === 'library' && b.name === 'Assume') ||
          (b.name === name &&
            (b.kind === 'program' ||
              b.kind === 'external' ||
              (b.kind === 'local' &&
                enclosing.has(b.owner) &&
                (b.form !== 'parameter' || operator(b.owner) === 'Function') &&
                b !== bindings[id(variable)])))
      )
    )
      fail(n);
    bound.add(variable);
    let remaining = 64;
    function term(x: Node, index: number): Node {
      if (--remaining < 0) return fail(x);
      if (integerLiteral(x)) return machineValue(x)!;
      const power = variablePower(x, index, facts);
      if (power) {
        bound.add(power.base);
        return power.degree === 1 ? unknown : ['Power', unknown, power.degree];
      }
      const args = operands(x);
      const [a, b] = args;
      const tag = op(x);
      if (tag === 'Negate' && args.length === 1)
        return ['Negate', term(a, index)];
      if (args.length !== 2) return fail(x);
      if (tag !== 'Add' && tag !== 'Multiply' && tag !== 'Subtract')
        return fail(x);
      return [tag, term(a, index), term(b, index)];
    }
    function polynomial(x: Node, index: number, limit: number): [Node, number] {
      const formula = term(x, index);
      // Bound the work before cancellation can reduce the degree.
      const degree = polynomialDegree(
        engine().box(formula, { form: 'raw' }),
        unknown
      );
      if (degree < 0 || degree > limit) return fail(x);
      return [formula, degree];
    }
    function side(x: Node): [Node, number] {
      if (op(x) !== 'D') return polynomial(x, id(variable), 5);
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
      // D(f,x) applies the same unary definition as D(f(x),x).
      // Its body must have no free reads, calls or side effects.
      if (bindings[id(body)]?.form === 'function') {
        const def = facts.definition(id(body)) ?? fail(body);
        const args = symbol(body) ? [formal] : operands(body);
        const [arg] = args;
        if (
          operator(def) !== 'DefineFunction' ||
          !facts.immutable(body) ||
          args.length !== 1 ||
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
      const [formula, degree] = polynomial(target, index, 6);
      return [['D', formula, unknown], degree - 1];
    }
    const [a, b] = sides;
    if (!outputs && integerLiteral(b) && finiteLiteral(b) === 0) {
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
    const input = facts.explicit(b) ?? b;
    if (
      !outputs &&
      head === 'NSolve' &&
      symbol(input) &&
      id(input) !== id(variable)
    ) {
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
    const [rhs, other] = side(input);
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

// Rounding an exact integer before subtraction can change root multiplicity.
type Bounds = readonly [lo: number, hi: number, integers: boolean];

function literalBounds(x: Node): Bounds | undefined {
  const value = finiteLiteral(x);
  if (value !== undefined && Math.abs(value) <= Number.MAX_SAFE_INTEGER)
    return [value, value, Number.isSafeInteger(value)];
}

function realInput(n: Node, facts: KernelFacts): Bounds | undefined {
  const real = (x: Node): Bounds | undefined => {
    if (!symbol(x)) return literalBounds(x);
    if (!facts.immutable(x)) return;
    const index = facts.id(x);
    const def = facts.definition(index);
    const value =
      def && operator(def) === 'Declare' ? initializer(def) : undefined;
    if (value !== undefined) return literalBounds(value);
    if (facts.scalarInput(index)) return [-Infinity, Infinity, false];
  };
  const sources = facts.parameterSources(facts.id(n));
  if (!sources) return real(n);
  let lo = Infinity;
  let hi = -Infinity;
  let integers = true;
  for (const arg of sources.args) {
    const bounds = real(arg);
    if (!bounds) return;
    lo = Math.min(lo, bounds[0]);
    hi = Math.max(hi, bounds[1]);
    integers &&= bounds[2];
  }
  return [lo, hi, integers];
}

// The integrand is held. Prove closure on the original occurrences before
// canonicalization can cancel a read or hide a call with effects.
export function closedIntegral(n: Node, facts: KernelFacts, stored?: Node) {
  const { bindings, id, op, library } = facts;
  const [operand, ...limits] = operands(n);
  let body = operand;
  if (stored !== undefined) {
    const i = id(stored);
    if (bindings[i].kind !== 'program' || facts.writeCount(i)) return;
    const def = facts.definition(i);
    if (!def || op(def) !== 'Declare' || operands(def).length !== 2) return;
    const init = initializer(def);
    if (init === undefined) return;
    body = init;
  }
  if (!limits.length || limits.length > 2) return;
  const locals = new Set<Node>();
  const variables = new Set<number>();
  const names = new Set<string>();
  let remaining = 32;
  function closed(x: Node, bound = false): boolean {
    if (--remaining < 0) return false;
    if (integerLiteral(x)) return true;
    const name = symbol(x);
    if (name) {
      if (name === 'Pi' && bindings[id(x)]?.kind === 'library') return true;
      if (bound) return false;
      // Only free names of the caller's formula can become integration
      // variables. A lexical read of the same spelling keeps its value.
      if (stored !== undefined)
        return bindings[id(x)]?.kind === 'unresolved' && names.has(name);
      if (!variables.has(id(x))) return false;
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
    const integral =
      stored === undefined
        ? ce.box(n)
        : ce.function('Integrate', [
            ce.box(body).evaluate(),
            ...limits.map((limit) => ce.box(limit)),
          ]);
    const result = integral.evaluate();
    if (result.has('Integrate')) return;
    const value = result.N();
    if (isNumber(value) && value.im === 0 && Number.isFinite(value.re))
      return { value: value.re, exact: result.json, locals };
  } catch {
    return;
  }
}

// Closed equations and live coefficients use the same lexical unknown.
function variablePower(x: Node, index: number, facts: KernelFacts) {
  let degree = 1;
  if (facts.op(x) === 'Power' && facts.library(x) && operands(x).length === 2) {
    const [base, k] = operands(x);
    if (!integerLiteral(k) || machineValue(k)! < 1) return;
    degree = machineValue(k)!;
    x = base;
  }
  if (symbol(x) && facts.id(x) === index) return { base: x, degree };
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
  function real(x: Node, coefficient = false): Bounds | undefined {
    if (--remaining < 0) return;
    const literal = literalBounds(x);
    if (literal) return literal;
    if (symbol(x)) {
      dynamic = true;
      if (id(x) !== variable) return realInput(x, facts);
      return;
    }
    const head = op(x);
    const args = operands(x);
    if (!library(x)) return;
    if (head === 'Negate' && args.length === 1) {
      const a = real(args[0]);
      if (a) return [-a[1], -a[0], a[2]];
      return;
    }
    if (args.length !== 2) return;
    const a = real(args[0]);
    const b = real(args[1]);
    if (!a || !b) return;
    const integers = a[2] && b[2];
    // A coefficient that multiplies two machine values has one
    // rounding. Longer floating expressions can reassociate in Core.
    if (
      !integers &&
      !(
        coefficient &&
        head === 'Multiply' &&
        args.every((arg) => symbol(arg) || finiteLiteral(arg) !== undefined) &&
        [a, b].some(([lo, hi]) => lo === hi && !Number.isInteger(lo))
      )
    )
      return;
    let bounds: [number, number];
    if (head === 'Add') bounds = [a[0] + b[0], a[1] + b[1]];
    else if (head === 'Subtract') bounds = [a[0] - b[1], a[1] - b[0]];
    else if (head === 'Multiply') {
      const products = [a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]];
      bounds = [Math.min(...products), Math.max(...products)];
    } else return;
    // A rounded intermediate may change the number of roots even when
    // the final coefficient is a small integer.
    if (
      bounds[0] >= -Number.MAX_SAFE_INTEGER &&
      bounds[1] <= Number.MAX_SAFE_INTEGER
    )
      return [...bounds, integers];
  }
  function power(x: Node, k: number) {
    const term = variablePower(x, variable, facts);
    if (term?.degree !== k) return false;
    locals.push(term.base);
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
    const input = facts.explicit(coefficient) ?? coefficient;
    const bounds = real(input, true);
    if (!bounds) return;
    // A product of decimal literals also lies outside the closed integer
    // grammar, whether or not the coefficient was wrapped in Evaluate.
    dynamic ||= (input !== coefficient || !bounds[2]) && finiteLiteral(input) === undefined;
    inputs.unshift(input);
    signs.unshift(op(term) === 'Add' ? 1 : -1);
    term = left;
  }
  if (dynamic && power(term, inputs.length)) return { inputs, signs, locals };
}
