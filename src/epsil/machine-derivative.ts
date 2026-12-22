import { ComputeEngine, type Expression } from '../compute-engine.js';
import { differentiate } from '../compute-engine/symbolic/derivative.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import { operands, operator, stringValue, symbol } from '../math-json/utils.js';
import { initializer } from './machine-facts.js';
import { finiteLiteral, type KernelFacts } from './machine-kernels.js';
import { closedScalarCode } from './machine-math.js';
import { UnsupportedProgram } from './machine-patterns.js';
import { verifyRanks, type PointLayouts } from './machine-point.js';

type Kernel = { index: number; captures: Node[] };

// Differentiate a closed unary function once. At a higher-order call, pair
// the ordinary function with its own kernel. Only direct calls can have
// this private calling convention.
export function planDerivatives(facts: KernelFacts, layouts: PointLayouts) {
  const { id, op, bindings, parents, immutable } = facts;
  const sites = new Map<Node, Kernel | string>();
  const parameters = new Map<Node, string>();
  const pairs = new Map<Node, Kernel>();
  const kernels: string[] = [];
  const cache = new Map<Node, Kernel>();
  const scalars = new Set<Node>();
  const calls = new Map<Node, number>();
  let scratch: ComputeEngine | undefined;
  function fail(n: Node): never {
    throw new UnsupportedProgram(
      n,
      'Expected a closed unary real function and scalar derivative calls.'
    );
  }
  function declared(n: Node) {
    const def = facts.definition(id(n));
    return def && immutable(n) && operator(def) === 'Declare'
      ? initializer(def)
      : undefined;
  }
  // A field access may dispatch a getter. Require an own numeric field
  // in a fixed record at every call before treating it as a passive read.
  function field(n: Node) {
    const [base, key] = operands(n);
    const name = stringValue(key);
    const param = facts.parameterSources(id(base));
    if (!symbol(base) || !name || !param) return fail(n);
    for (const arg of param.args) {
      const record = declared(arg);
      if (!symbol(arg) || !record || op(record) !== 'Dictionary') fail(arg);
      let found = false;
      for (const item of operands(record)) {
        if (op(item) !== 'KeyValuePair') fail(item);
        const [k, v] = operands(item);
        if (stringValue(k) !== name) continue;
        if (found || finiteLiteral(v) === undefined) fail(v);
        found = true;
      }
      if (!found) fail(arg);
    }
  }
  function kernel(arg: Node): Kernel {
    let fn = arg;
    if (symbol(arg)) {
      const def = facts.definition(id(arg)) ?? fail(arg);
      if (!immutable(arg)) fail(arg);
      fn =
        operator(def) === 'DefineFunction'
          ? operands(def)[1]
          : (declared(arg) ?? fail(arg));
    }
    const known = cache.get(fn);
    if (known) return known;
    if (op(fn) !== 'Function' || operands(fn).length !== 2) fail(fn);
    const [body, param] = operands(fn);
    const x = op(param) === 'Typed' ? operands(param)[0] : param;
    if (!symbol(x) || !immutable(x) || bindings[id(x)]?.form !== 'parameter')
      fail(x);
    if (!scratch) {
      scratch = new ComputeEngine({ precision: 'machine' });
      scratch.jit = 'off';
    }
    const ce = scratch;
    ce.pushScope();
    try {
      let next = 0;
      const vars: Record<string, string> = {};
      function slot() {
        const name = 'epsilDiff' + next++;
        ce.declare(name, 'real');
        vars[name] = name;
        return ce.symbol(name);
      }
      const variable = slot();
      const captures: Node[] = [];
      const slots = new Map<string, Expression>();
      function read(n: Node): Expression {
        const literal = finiteLiteral(n);
        if (literal !== undefined) return ce.number(literal);
        const h = op(n),
          args = operands(n);
        if (symbol(n) || h === 'Field') {
          if (symbol(n) && id(n) === id(x)) return variable;
          if (symbol(n) === 'Pi' && facts.library(n)) return ce.number(Math.PI);
          const key =
            h === 'Field'
              ? id(args[0]) + '.' + stringValue(args[1])
              : String(id(n));
          const previous = slots.get(key);
          if (previous) return previous;
          if (h === 'Field') field(n);
          else {
            if (!immutable(n)) fail(n);
            const init = declared(n);
            if (init !== undefined && finiteLiteral(init) !== undefined)
              return ce.number(finiteLiteral(init)!);
            if (!facts.parameterSources(id(n))) fail(n);
            scalars.add(n);
          }
          const input = slot();
          slots.set(key, input);
          captures.push(n);
          return input;
        }
        if (
          (h === 'Typed' || h === 'Block') &&
          args.length &&
          (h === 'Typed' || args.length === 1)
        )
          return read(args[0]);
        if (h === 'Power') {
          const degree = finiteLiteral(args[1]) ?? fail(n);
          if (!Number.isInteger(degree) || degree < 1 || degree > 64) fail(n);
        }
        if (
          typeof h !== 'string' ||
          !(
            (['Sin', 'Cos', 'Negate', 'Exp'].includes(h) &&
              args.length === 1) ||
            (['Divide', 'Subtract', 'Power'].includes(h) &&
              args.length === 2) ||
            (['Add', 'Multiply'].includes(h) && args.length >= 2)
          )
        )
          fail(n);
        return ce.function(h, args.map(read));
      }
      const expr = read(body);
      const names = Object.keys(vars);
      const d = differentiate(expr, names[0]) ?? fail(body);
      const code = closedScalarCode(d, vars) ?? fail(body);
      if (code.preambleOnce) fail(body);
      const params = [...names.slice(1), names[0]];
      const index =
        kernels.push('(' + params.join(',') + ')=>(' + code.code + ')') - 1;
      const result = { index, captures };
      cache.set(fn, result);
      return result;
    } finally {
      ce.popScope();
    }
  }
  function invocation(call: Node, args: readonly Node[]) {
    if (args.length !== 1 || operator(args[0]) === 'Spread') fail(call);
    scalars.add(args[0]);
    calls.set(call, 0);
  }
  for (const n of parents.keys()) {
    if (operator(n) !== 'Derivative' || op(n) !== 'Derivative') continue;
    const [target] = operands(n);
    if (operands(n).length !== 1) fail(n);
    const parent = parents.get(n) ?? fail(n);
    if (op(parent) === 'Apply' && operands(parent)[0] === n)
      invocation(parent, operands(parent).slice(1));
    else {
      const dict = parents.get(parent);
      const def = dict && parents.get(dict);
      if (!def || operator(def) !== 'Declare' || initializer(def) !== n)
        fail(n);
      const name = operands(def)[0];
      const uses = facts.completeUses(name);
      if (!immutable(name) || !uses?.length) fail(name);
      for (const use of uses) {
        if (operator(use) !== symbol(name)) fail(use);
        invocation(use, operands(use));
      }
    }
    const param = facts.parameterSources(id(target));
    if (!param) {
      sites.set(n, kernel(target));
      if (symbol(target)) {
        for (const call of facts.matched(id(target))) {
          if (operator(call) === symbol(target) && operands(call).length === 1)
            invocation(call, operands(call));
        }
      }
      continue;
    }
    if (!symbol(target)) fail(n);
    const key = 'diff' + id(target);
    sites.set(n, key);
    parameters.set(param.name, key);
    for (const arg of param.args) {
      const k = kernel(arg);
      if (k.captures.length) fail(arg);
      pairs.set(arg, k);
    }
    for (const use of facts.completeUses(param.name) ?? fail(n)) {
      const p = parents.get(use);
      if (p && op(p) === 'Derivative') continue;
      if (operator(use) !== symbol(param.name)) fail(use);
      invocation(use, operands(use));
    }
  }
  if (sites.size) verifyRanks(facts, layouts, { scalars, calls });
  return { sites, parameters, pairs, kernels };
}
