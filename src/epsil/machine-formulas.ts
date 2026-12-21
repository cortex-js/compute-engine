import { ComputeEngine, type Expression, isNumber } from '../compute-engine.js';
import { differentiate } from '../compute-engine/symbolic/derivative.js';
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

// A closed polynomial is a tree of scalar IR functions. The symbols are
// binding ids, in rule order. No boxed value survives preparation.
type Formula = Expression | Formula[];
export type Slice = number | { kernel: number } | Slice[];

export function planFormulas(
  candidates: Node[],
  statements: Node[],
  parents: Map<Node, Node>,
  refs: Map<Node, number>,
  bindings: (EpsilSiteBinding & { mutable: boolean })[],
  key: (n: Node, name: string) => number | string,
  listValues: Set<number>
) {
  const slices = new Map<Node, Slice>();
  const replacements = new Map<Node, Node[]>();
  const kernels: string[] = [];
  const result = { slices, replacements, kernels };
  const id = (n: Node) => refs.get(n) ?? -1;
  const op = (n: Node) => key(n, operator(n));
  const variables: number[] = [];
  for (const n of candidates) {
    if (op(n) !== 'ReplaceAll') continue;
    const [target, rules, ...more] = operands(n);
    if (
      more.length ||
      !target ||
      operands(target).length !== 1 ||
      op(target) !== 'Evaluate' ||
      !rules
    )
      throw new UnsupportedProgram(n);
    const pairs = op(rules) === 'List' ? operands(rules) : [rules];
    const names = pairs.map((pair) => {
      const [name] = operands(pair);
      if (
        op(pair) !== 'Rule' ||
        operands(pair).length !== 2 ||
        !symbol(name) ||
        bindings[id(name)]?.kind !== 'unresolved'
      )
        throw new UnsupportedProgram(pair);
      return id(name);
    });
    if (!variables.length) variables.push(...names);
    if (
      !names.length ||
      new Set(names).size !== names.length ||
      names.length !== variables.length ||
      names.some((x, i) => x !== variables[i])
    )
      throw new UnsupportedProgram(
        rules,
        'Expected one ordered set of substitution variables.'
      );
    replacements.set(n, [
      operands(target)[0],
      ...pairs.map((p) => operands(p)[1]),
    ]);
  }
  if (!variables.length) return result;
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const names = variables.map((i) => 'epsilVar' + i);
  for (const name of names) ce.declare(name, 'real');
  const vars = Object.fromEntries(
    names.map((name, i) => [name, 'epsilInput' + i])
  );
  const intern = new Map<string, number>();
  const values = new Map<number, Formula>();
  const functions = new Map<number, Node>();
  const reject = (n: Node): never => {
    throw new UnsupportedProgram(n, 'Cannot close this symbolic expression.');
  };
  const scalar = (v: Formula, n: Node) => (Array.isArray(v) ? reject(n) : v);
  const variable = (n: Node) => names[variables.indexOf(id(n))] ?? reject(n);
  let visits = 0;
  function lower(n: Node, env = values, depth = 0): Formula {
    if (depth > 40 || ++visits > 20000) reject(n);
    const head = op(n);
    const args = operands(n);
    const [a, b] = args;
    const read = (x: Node) => lower(x, env, depth + 1);
    if (!operator(n)) {
      const x = machineValue(n);
      if (x !== null && Number.isFinite(x)) return ce.number(x);
      const value = env.get(id(n));
      if (value !== undefined) return value;
      return ce.symbol(variable(n));
    }
    if ((head === 'Evaluate' && args.length === 1) || head === 'Typed')
      return read(a);
    if (head === 'List' || head === 'Tuple') return args.map(read);
    if (head === 'At' && args.length === 2) {
      const xs = read(a),
        i = machineValue(b);
      if (
        !Array.isArray(xs) ||
        i === null ||
        !Number.isInteger(i) ||
        !xs[i - 1]
      )
        return reject(n);
      return xs[i - 1];
    }
    if (head === 'JacobianMatrix' && args.length === 2 && op(b) === 'List') {
      const xs = read(a);
      if (!Array.isArray(xs)) return reject(n);
      return xs.map((x) =>
        operands(b).map(
          (t) =>
            differentiate(scalar(x, a), variable(t))?.simplify() ?? reject(n)
        )
      );
    }
    // A value binding and an operator can share a spelling. A checked
    // list in value position cannot supply the calculus operator.
    if (
      (head === 'D' || (operator(n) === 'D' && listValues.has(id(n)))) &&
      args.length === 2
    )
      return (
        differentiate(scalar(read(a), a), variable(b))?.simplify() ?? reject(n)
      );
    if (head === 'Simplify' && args.length === 1) {
      const simplify = (x: Formula): Formula =>
        Array.isArray(x) ? x.map(simplify) : x.simplify();
      return simplify(read(a));
    }
    const fn = functions.get(id(n));
    if (fn) {
      const [body, ...params] = operands(fn);
      if (args.length !== params.length || op(body) === 'Block')
        return reject(n);
      const local = new Map(values);
      params.forEach((p, i) => {
        const index = id(op(p) === 'Typed' ? operands(p)[0] : p);
        if (index < 0) reject(p);
        local.set(index, read(args[i]));
      });
      return lower(body, local, depth + 1);
    }
    if (
      typeof head !== 'string' ||
      !['Add', 'Subtract', 'Multiply', 'Power', 'Negate'].includes(head)
    )
      return reject(n);
    function apply(x: Formula, y?: Formula): Formula {
      if (Array.isArray(x) && Array.isArray(y)) {
        if (
          x.length !== y.length ||
          !['Add', 'Subtract'].includes(String(head))
        )
          return reject(n);
        return x.map((v, i) => apply(v, y[i]));
      }
      if (Array.isArray(x)) return x.map((v) => apply(v, y));
      if (Array.isArray(y)) return y.map((v) => apply(x, v));
      return ce.function(String(head), y ? [x, y] : [x]);
    }
    if (args.length !== (head === 'Negate' ? 1 : 2)) return reject(n);
    if (
      head === 'Power' &&
      (!Number.isSafeInteger(machineValue(b)) ||
        machineValue(b)! < 0 ||
        machineValue(b)! > 64)
    )
      reject(n);
    return apply(read(a), b ? read(b) : undefined);
  }
  function emit(x: Formula, n: Node): Slice {
    if (Array.isArray(x)) return x.map((v) => emit(v, n));
    if (isNumber(x) && x.im === 0 && Number.isFinite(x.re)) return x.re;
    const code = scalarCode(x, vars);
    if (!code || code.preambleOnce) return reject(n);
    let kernel = intern.get(code.code);
    if (kernel === undefined) {
      kernel = kernels.length;
      intern.set(code.code, kernel);
      kernels.push(
        '(' + Object.values(vars).join(',') + ')=>(' + code.code + ')'
      );
    }
    return { kernel };
  }
  function depends(n: Node): boolean {
    return (
      variables.includes(id(n)) ||
      (values.has(id(n)) && !literal.has(id(n))) ||
      operands(n).some(depends)
    );
  }
  const literal = new Set<number>();
  function numericData(n: Node): boolean {
    if (op(n) === 'List' || op(n) === 'Tuple')
      return operands(n).every(numericData);
    return machineValue(n) !== null;
  }
  for (const n of statements) {
    const [name, fn] = operands(n);
    if (operator(n) === 'DefineFunction') {
      if (functions.has(id(name))) reject(n);
      functions.set(id(name), fn);
    }
    if (operator(n) !== 'Declare' || id(name) < 0 || bindings[id(name)].mutable)
      continue;
    const pair = operands(operands(n).at(-1)!).find(
      (p) => symbol(operands(p)[0]) === 'value'
    );
    if (!pair) continue;
    const init = operands(pair)[1];
    if (numericData(init)) {
      literal.add(id(name));
      values.set(id(name), lower(init));
    } else if (
      depends(init) &&
      ['List', 'JacobianMatrix'].includes(operator(init))
    ) {
      const x = lower(init);
      values.set(id(name), x);
      slices.set(init, emit(x, init));
    }
  }
  const consumed = new Set<Node>();
  for (const [n, [target]] of replacements) {
    consumed.add(target);
    if (op(target) === 'D') {
      // D binds a formal parameter. Its result exposes the corresponding
      // indeterminate to a rule outside that scope.
      const [body, formal] = operands(target);
      if (
        variables.length !== 1 ||
        operands(target).length !== 2 ||
        !symbol(formal) ||
        symbol(formal) !== bindings[variables[0]].name ||
        bindings[id(formal)]?.form !== 'parameter'
      )
        reject(n);
      const local = new Map(values).set(id(formal), ce.symbol(names[0]));
      const d = differentiate(scalar(lower(body, local), body), names[0]);
      slices.set(target, emit(d?.simplify() ?? reject(n), n));
    } else if (depends(target)) slices.set(target, emit(lower(target), n));
    else {
      if (!symbol(target) || bindings[id(target)]?.form !== 'parameter')
        reject(n);
      // A parameter can carry a formula only from known direct calls.
      let owner: Node | undefined;
      let position = -1;
      for (const [i, fn] of functions) {
        const k = operands(fn)
          .slice(1)
          .findIndex((p) => id(p) === id(target));
        if (k < 0) continue;
        owner = fn;
        position = k;
        for (const [use, binding] of refs) {
          if (
            binding !== i ||
            (operator(parents.get(use)!) === 'DefineFunction' && !operator(use))
          )
            continue;
          const arg = operands(use)[position];
          if (
            !arg ||
            !symbol(arg) ||
            !values.has(id(arg)) ||
            literal.has(id(arg))
          )
            reject(use);
          consumed.add(arg);
        }
      }
      if (!owner || position < 0 || bindings[id(target)].mutable)
        reject(target);
      for (const [use, i] of refs)
        if (i === id(target) && use !== target && parents.get(use) !== owner)
          reject(use);
    }
  }
  // Keep symbolic handles private. Besides substitutions, allow closed
  // equalities, including through direct comparison procedures. The
  // operands must have identical normalized scalar kernels. An unequal
  // pair of functions need not denote unequal mathematical values.
  function symbolic(x: Slice): boolean {
    return Array.isArray(x) ? x.some(symbolic) : typeof x === 'object';
  }
  function same(x: Slice | undefined, y: Slice | undefined): boolean {
    if (x === undefined || y === undefined) return false;
    if (Array.isArray(x) || Array.isArray(y))
      return (
        Array.isArray(x) &&
        Array.isArray(y) &&
        x.length === y.length &&
        x.every((v, i) => same(v, y[i]))
      );
    return typeof x === 'number' || typeof y === 'number'
      ? x === y
      : x.kernel === y.kernel;
  }
  const comparisons = new Set<Node>();
  for (const [n, i] of refs) {
    if (
      !(variables.includes(i) || (values.has(i) && !literal.has(i))) ||
      consumed.has(n)
    )
      continue;
    let p = parents.get(n);
    if (!p || operator(p) === 'Declare' || operator(p) === 'Rule') continue;
    let ancestor: Node | undefined = p;
    while (ancestor && !slices.has(ancestor)) ancestor = parents.get(ancestor);
    if (ancestor) continue;
    let root = n;
    while (
      p &&
      !slices.has(p) &&
      [
        'List',
        'Add',
        'Subtract',
        'Multiply',
        'Power',
        'Negate',
        'At',
        'Simplify',
      ].includes(String(op(p)))
    ) {
      root = p;
      p = parents.get(root);
    }
    if (!p || slices.has(p) || slices.has(root) || consumed.has(root)) continue;
    const slice = emit(lower(root), root);
    slices.set(root, slice);
    if (symbolic(slice)) comparisons.add(p);
  }
  for (const call of comparisons) {
    const args = operands(call);
    if (op(call) === 'Equal') {
      if (args.length !== 2 || !same(slices.get(args[0]), slices.get(args[1])))
        reject(call);
      continue;
    }
    const fn = functions.get(id(call)) ?? reject(call);
    const params = operands(fn).slice(1);
    for (const [k, arg] of args.entries()) {
      const slice = slices.get(arg);
      if (slice === undefined || !symbolic(slice)) continue;
      const param = params[k];
      if (!param || !symbol(param)) reject(call);
      let compared = false;
      for (const [use, index] of refs) {
        if (index !== id(param) || use === param) continue;
        const parent = parents.get(use) ?? reject(use);
        let comparison = parent;
        if (op(parent) === 'Print') {
          // No display representation for kernels. A log may mention
          // them only on the unreachable false branch of this equality.
          let branch = parent;
          while (parents.has(branch) && op(parents.get(branch)!) !== 'If')
            branch = parents.get(branch)!;
          const guard = parents.get(branch) ?? reject(parent);
          if (operands(guard)[2] !== branch) reject(parent);
          comparison = operands(guard)[0];
          if (op(comparison) === 'IsTrue') comparison = operands(comparison)[0];
        }
        if (
          op(comparison) !== 'Equal' ||
          operands(comparison).length !== 2 ||
          !operands(comparison).some((x) => id(x) === index)
        )
          reject(use);
        const other =
          operands(comparison).find((x) => id(x) !== index) ?? reject(use);
        const j = params.findIndex((x) => id(x) === id(other));
        if (j < 0 || !same(slices.get(args[j]), slice)) reject(call);
        compared = true;
      }
      if (!compared) reject(call);
    }
  }
  return result;
}
