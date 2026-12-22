import { ComputeEngine, isNumber, type Expression } from '../compute-engine.js';
import { antiderivative } from '../compute-engine/symbolic/antiderivative.js';
import {
  getPolynomialCoefficients,
  polynomialDegree,
} from '../compute-engine/boxed-expression/polynomials.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operator,
  operands,
  symbol,
} from '../math-json/utils.js';
import type { EpsilSiteBinding } from './program-sites.js';
import { scalarCode } from './machine-math.js';
import { UnsupportedProgram } from './machine-patterns.js';

// Specialize a first-order function parameter used only in definite
// integrals. At each direct call the literal lambda supplies a table of
// scalar kernels, one per integral. The loop and its index stay dynamic.
export function planIntegrals(
  parents: Map<Node, Node>,
  refs: Map<Node, number>,
  bindings: (EpsilSiteBinding & { mutable: boolean })[],
  key: (n: Node, name: string) => number | string
) {
  const sites = new Map<
    Node,
    { callback: number; slot: number; index: number }
  >();
  const kernels = new Map<Node, string[]>();
  const dummies = new Set<number>();
  const id = (n: Node) => refs.get(n) ?? -1;
  const op = (n: Node) => key(n, operator(n));
  const reject = (n: Node): never => {
    throw new UnsupportedProgram(
      n,
      'Expected closed scalar integral coefficients.'
    );
  };
  const ancestor = (n: Node, head: string) => {
    for (let p = parents.get(n); p; p = parents.get(p))
      if (op(p) === head) return p;
    return undefined;
  };
  let scratch: ComputeEngine | undefined;
  let remainingKernels = 64;
  for (const n of refs.keys()) {
    if (op(n) !== 'Integrate') continue;
    const [integrand, bounds] = operands(n);
    if (!integrand || op(integrand) === 'Evaluate') continue;
    const fn = ancestor(n, 'Function');
    const definition = fn && parents.get(fn);
    if (!fn || !definition || op(definition) !== 'DefineFunction') continue;
    const [body, ...params] = operands(fn);
    const [binder] = operands(definition);
    const terms = [...refs.keys()].filter(
      (x) => ancestor(x, 'Integrate') === n
    );
    const uses = terms.filter(
      (x) => operator(x) && params.some((p) => id(p) === id(x))
    );
    if (!uses.length) continue;
    const callback = id(uses[0]);
    const position = params.findIndex((p) => id(p) === callback);
    const param = params[position];
    if (
      !symbol(param) ||
      !bindings[callback] ||
      bindings[callback].mutable ||
      !bindings[id(binder)] ||
      bindings[id(binder)].mutable ||
      operands(n).length !== 2 ||
      op(bounds) !== 'Tuple' ||
      operands(bounds).length !== 3
    )
      reject(n);
    const [x, a, b] = operands(bounds);
    if (
      bindings[id(x)]?.form !== 'parameter' ||
      !Number.isSafeInteger(machineValue(a)) ||
      !Number.isSafeInteger(machineValue(b))
    )
      reject(n);
    const comprehension = ancestor(n, 'Comprehension') ?? reject(n);
    // A direct return can keep a local coefficient unevaluated. Only a
    // table declared in the same block materializes all the coefficients.
    const block = op(body) === 'Typed' ? operands(body)[0] : body;
    const declaration = ancestor(n, 'Declare') ?? reject(n);
    if (
      op(block) !== 'Block' ||
      parents.get(declaration) !== block ||
      bindings[id(operands(declaration)[0])]?.mutable
    )
      reject(n);
    const [, element] = operands(comprehension);
    if (
      !element ||
      op(element) !== 'Element' ||
      operands(comprehension).length !== 2
    )
      reject(n);
    const [index, domain] = operands(element);
    if (
      !symbol(index) ||
      op(domain) !== 'Range' ||
      bindings[id(index)]?.mutable
    )
      reject(n);
    const slot = sites.size;
    sites.set(n, { callback, index: id(index), slot });
    dummies.add(id(x));
    const ce = (scratch ??= new ComputeEngine({ precision: 'machine' }));
    ce.jit = 'off';
    const names = ['epsilIndex', 'epsilDummy'];
    if (slot === 0) for (const name of names) ce.declare(name, 'real');
    for (const [call, i] of refs) {
      if (i !== id(binder) || call === binder) continue;
      if (--remainingKernels < 0) reject(call);
      const args = operands(call);
      if (
        !operator(call) ||
        op(parents.get(call)!) === 'Pipe' ||
        args.length !== params.length ||
        args.some((x) => op(x) === 'Spread')
      )
        reject(call);
      const lambda = args[position];
      if (op(lambda) !== 'Function' || operands(lambda).length !== 2)
        reject(call);
      const [expression, formal] = operands(lambda);
      if (!symbol(formal) || bindings[id(formal)]?.mutable) reject(lambda);
      const values = new Map<number, Expression>();
      values.set(id(index), ce.symbol(names[0]));
      values.set(id(x), ce.symbol(names[1]));
      params.forEach((p, j) => {
        if (position === j) return;
        const actual = machineValue(args[j]);
        const target = op(p) === 'Typed' ? operands(p)[0] : p;
        if (
          actual === null ||
          !Number.isSafeInteger(actual) ||
          !symbol(target) ||
          bindings[id(target)]?.mutable
        )
          return reject(call);
        values.set(id(target), ce.number(actual));
      });
      let budget = 100;
      let trig = false;
      function read(term: Node, input?: Expression): Expression {
        if (--budget < 0) return reject(term);
        const head = op(term);
        const parts = operands(term);
        if (!operator(term)) {
          const literal = machineValue(term);
          if (literal !== null && Number.isSafeInteger(literal))
            return ce.number(literal);
          if (symbol(term) === 'Pi' && bindings[id(term)]?.kind === 'library')
            return ce.Pi;
          if (input) return id(term) === id(formal) ? input : reject(term);
          return values.get(id(term)) ?? reject(term);
        }
        if (head === callback && !input && parts.length === 1)
          return read(expression, read(parts[0]));
        if (typeof head !== 'string') return reject(term);
        const children = parts.map((p) => read(p, input));
        if (
          head === 'Divide' &&
          parts.length === 2 &&
          isNumber(children[1]) &&
          Number.isFinite(children[1].re) &&
          children[1].re !== 0 &&
          children[1].im === 0
        )
          return ce.function(head, children);
        if (
          head === 'Power' &&
          parts.length === 2 &&
          Number.isSafeInteger(machineValue(parts[1])) &&
          machineValue(parts[1])! >= 0 &&
          machineValue(parts[1])! <= 4 &&
          names.every((name) => {
            const degree = polynomialDegree(children[0], name);
            return degree >= 0 && degree <= 4;
          })
        )
          return ce.function(head, children);
        if (
          !trig &&
          (head === 'Sin' || head === 'Cos') &&
          parts.length === 1 &&
          polynomialDegree(children[0], names[1]) === 1 &&
          polynomialDegree(children[0], names[0]) <= 1
        ) {
          // A frequency depending on the loop index could vanish on a
          // pass, introducing a spurious pole in the primitive.
          const slope = getPolynomialCoefficients(children[0], names[1])?.[1];
          if (!slope || slope.freeVariables.length) return reject(term);
          trig = true;
          return ce.function(head, children);
        }
        if (
          (head === 'Negate' && parts.length === 1) ||
          (['Add', 'Subtract', 'Multiply'].includes(head) && parts.length === 2)
        )
          return ce.function(head, children);
        return reject(term);
      }
      // Only immutable scalar coefficients in the same lexical block.
      for (const entry of operands(block)) {
        if (entry === declaration) break;
        if (op(entry) !== 'Declare') continue;
        const [name, options] = operands(entry);
        if (!symbol(name) || bindings[id(name)]?.mutable) continue;
        if (!terms.some((use) => id(use) === id(name))) continue;
        const pairs = operands(options);
        if (pairs.length !== 1 || symbol(operands(pairs[0])[0]) !== 'value')
          reject(entry);
        values.set(id(name), read(operands(pairs[0])[1]));
      }
      const formula = read(integrand);
      if (polynomialDegree(formula, names[1]) > 16) return reject(n);
      const primitive = antiderivative(formula, names[1]);
      const at = (v: Node) =>
        primitive.subs({ [names[1]]: ce.number(machineValue(v)!) });
      const result = at(b).sub(at(a)).simplify();
      if (
        result.freeVariables.some((v) => v !== names[0]) ||
        result.has('Integrate')
      )
        reject(n);
      const code = scalarCode(result, { [names[0]]: 'k' }) ?? reject(n);
      if (code.preambleOnce) reject(n);
      const table = kernels.get(lambda) ?? [];
      table[slot] = '(k)=>(' + code.code + ')';
      kernels.set(lambda, table);
    }
  }
  for (const [n, { callback }] of sites) {
    const owner = ancestor(n, 'Function') ?? reject(n);
    for (const [use, i] of refs) {
      if (i !== callback || operands(owner).slice(1).includes(use)) continue;
      const integral = ancestor(use, 'Integrate');
      if (
        !operator(use) ||
        !integral ||
        sites.get(integral)?.callback !== callback
      )
        reject(use);
    }
  }
  return { sites, kernels, dummies };
}
