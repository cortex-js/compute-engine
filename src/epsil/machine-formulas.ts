import type { rewritePlan } from './machine-rewrite.js';
import { symbolicRules } from './machine-symbolic-rules.js';
import { symbolicPlan } from './machine-symbolic-plan.js';
import { closedIdentities } from './machine-identities.js';
import { recurrencePlans } from './machine-recurrences.js';
import {
  formulaRecords,
  type FormulaRecord,
} from './machine-formula-records.js';
import { verifyRanks, type PointLayouts } from './machine-point.js';
import { initializer } from './machine-facts.js';
import {
  ComputeEngine,
  type Expression,
  isFunction,
  isNumber,
  isSymbol,
} from '../compute-engine.js';
import {
  getPolynomialCoefficients,
  polynomialDegree,
} from '../compute-engine/boxed-expression/polynomials.js';
import { expand } from '../compute-engine/boxed-expression/expand.js';
import { solveLinearSystem } from '../compute-engine/boxed-expression/solve-linear-system.js';
import { differentiate } from '../compute-engine/symbolic/derivative.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  stringValue,
  operator,
  operands,
  symbol,
} from '../math-json/utils.js';
import {
  simpleInitializer,
  type KernelFacts,
  finiteLiteral,
  integerLiteral,
} from './machine-kernels.js';
import {
  indexedRules,
  variableList,
  type IndexedRules,
} from './machine-rule-lists.js';
import { planIntegrals } from './machine-integrals.js';
import { closedScalarCode } from './machine-math.js';
import { UnsupportedProgram } from './machine-patterns.js';

// A closed polynomial is a tree of scalar IR functions. The symbols are
// binding ids, in rule order. No boxed value survives preparation.
type Formula = Expression | Formula[];
export type Slice = number | { kernel: number } | Slice[];

export function planFormulas(
  candidates: Node[],
  statements: Node[],
  facts: KernelFacts,
  layouts: PointLayouts,
  engine: Expression['engine'],
  rewrite: ReturnType<typeof rewritePlan>
) {
  const slices = new Map<Node, Slice>();
  const replacements = new Map<Node, Node[]>();
  const kernels: string[] = [];
  const specialized = new Set<Node>();
  const integrals = planIntegrals(facts);
  const records = formulaRecords(facts);
  const captures = new Map<Node, Node[]>();
  const prepared = new Map<Node, Map<string, Slice>>();
  const indexed = new Map<Node, IndexedRules>();
  const consumed = new Set<Node>();
  const recurrences = recurrencePlans(statements, facts);
  for (const [node, code] of recurrences.kernels)
    slices.set(node, { kernel: kernels.push(code) - 1 });
  const result = {
    rewrite,
    materialized: undefined as ReturnType<typeof symbolicPlan>,
    recurrences,
    slices,
    replacements,
    kernels,
    specialized,
    integrals,
    indexed,
    prepared,
    captures,
  };
  if (result.rewrite) return result;
  const { parents, references: refs, bindings, id, op, immutable } = facts;
  // A program can contain independent symbolic models. The binding IDs
  // name the union of their variables. Each use has its own rule order.
  const variables: number[] = [];
  const live = symbolicRules(facts);
  const signatures = new Map<Node, number[]>();
  for (const n of candidates) {
    if (op(n) !== 'ReplaceAll' || recurrences.points.has(n)) continue;
    const [target, rules, ...more] = operands(n);
    if (
      (more.length > 0 && op(rules) === 'List') ||
      !target ||
      operands(target).length !== 1 ||
      op(target) !== 'Evaluate' ||
      !rules
    )
      throw new UnsupportedProgram(n);
    // Inline views can still be lazy when Core applies a rule. A stored
    // collection has already evaluated the callback in its lexical scope.
    const subject = op(operands(target)[0]);
    if (subject === 'Map' || subject === 'Comprehension')
      throw new UnsupportedProgram(target);
    if (!more.length && op(rules) === 'Comprehension') {
      const input = operands(target)[0];
      const plan = indexedRules(n, input, rules, facts, records);
      indexed.set(n, plan);
      for (const order of plan.orders.values())
        for (const i of order) if (!variables.includes(i)) variables.push(i);
      for (const list of plan.lists) {
        // Keep positional arguments intact. Only the proven helper reads
        // this parameter, and its indexed rules are replaced below.
        slices.set(list, plan.size);
        consumed.add(list);
      }
      replacements.set(n, [input]);
      continue;
    }
    const pairs = op(rules) === 'List' ? operands(rules) : [rules, ...more];
    if (live.register(n, pairs)) continue;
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
    if (!names.length || new Set(names).size !== names.length)
      throw new UnsupportedProgram(rules, 'Expected distinct rule variables.');
    for (const i of names) if (!variables.includes(i)) variables.push(i);
    signatures.set(n, names);
    replacements.set(n, [
      operands(target)[0],
      ...pairs.map((p) => operands(p)[1]),
    ]);
  }
  live.verify();
  records.verify();
  const ruleVariables = new Set(variables);
  // Definite integrals can close a table without any ReplaceAll.
  // Their dummy argument is a local binder. The formula uses the
  // unresolved symbol of the same spelling.
  for (const n of refs.keys()) {
    if (op(n) !== 'Integrate') continue;
    const bounds = operands(n)[1];
    if (!bounds || op(bounds) !== 'Tuple') continue;
    const name = symbol(operands(bounds)[0]);
    const i = bindings.findIndex(
      (b) => b.kind === 'unresolved' && b.name === name
    );
    if (i >= 0 && !variables.includes(i)) variables.push(i);
  }
  // D binds a local formal even when the other side of an equality
  // uses the same name as a free variable. Only a sibling expression
  // may supply the missing coordinate for this comparison.
  const derivatives = new Map<
    Node,
    { use: Node; other: Node; index: number; name: string }
  >();
  for (const n of refs.keys()) {
    if (op(n) !== 'D') continue;
    let use = n;
    const decl = statements.find(
      (s) => operator(s) === 'Declare' && simpleInitializer(s) === n
    );
    if (decl) {
      const name = operands(decl)[0];
      const uses = facts.completeUses(name);
      if (!immutable(name) || uses?.length !== 1 || !symbol(uses[0])) continue;
      use = uses[0];
    }
    const call = parents.get(use);
    if (!call || (op(call) !== 'Equal' && typeof op(call) !== 'number'))
      continue;
    const [, formal, ...more] = operands(n);
    if (
      !formal ||
      !symbol(formal) ||
      more.some((x) => symbol(x) !== symbol(formal))
    )
      continue;
    const coordinate = (x: Node): number | undefined => {
      if (
        symbol(x) === symbol(formal) &&
        bindings[id(x)]?.kind === 'unresolved'
      )
        return id(x);
      for (const a of operands(x)) {
        const i = coordinate(a);
        if (i !== undefined) return i;
      }
      return undefined;
    };
    for (const arg of operands(call)) {
      if (arg === use) continue;
      const i = coordinate(arg);
      if (i === undefined) continue;
      if (derivatives.has(n)) throw new UnsupportedProgram(n);
      derivatives.set(n, {
        use,
        other: arg,
        index: i,
        name: 'epsilDerivative' + i,
      });
    }
  }
  const equalities = closedIdentities(facts);
  // A materialized value owns only the substitutions reached through
  // its uses. The remaining signatures retain their numerical IR kernels.
  const materialized = symbolicPlan(
    facts,
    engine,
    new Set([...derivatives.values()].map(({ other }) => other)),
    replacements,
    signatures,
    live,
    layouts
  );
  result.materialized = materialized;
  if (materialized) {
    for (const site of materialized.substitutions.keys()) {
      replacements.delete(site);
      signatures.delete(site);
    }
    for (const [call, order] of signatures)
      if (order.some((i) => materialized.coordinates.has(i)))
        throw new UnsupportedProgram(
          call,
          'Cannot separate this rule from a symbolic variable.'
        );
    for (const variable of materialized.coordinates.keys()) {
      ruleVariables.delete(variable);
      const i = variables.indexOf(variable);
      if (i >= 0) variables.splice(i, 1);
    }
  }
  if (!variables.length && !derivatives.size && !equalities.size) return result;
  const modelFunctions = new Set<number>();
  const partialSubstitutions = new Set<Node>();
  // A helper that solves coefficients and returns a partially substituted
  // formula can disappear only when every call becomes a closed slice.
  const solvers = new Set<number>();
  const containsSolve = (n: Node): boolean =>
    op(n) === 'Solve' || operands(n).some(containsSolve);
  for (const n of statements) {
    if (operator(n) !== 'DefineFunction') continue;
    const [name, fn] = operands(n);
    if (containsSolve(fn)) solvers.add(id(name));
  }
  function include(n: Node) {
    if (
      symbol(n) &&
      bindings[id(n)]?.kind === 'unresolved' &&
      !variables.includes(id(n))
    )
      variables.push(id(n));
    else operands(n).forEach(include);
  }
  if (solvers.size) {
    // Include substitution helpers supplying equations to a solver.
    // An unrelated procedure ending in ReplaceAll keeps its runtime call.
    const cohort = new Set(solvers);
    for (const [ref, index] of refs)
      if (operator(ref) && inside(ref, (p) => solvers.has(id(p))))
        cohort.add(index);
    for (const n of statements) {
      if (operator(n) !== 'DefineFunction') continue;
      const [name, fn] = operands(n);
      if (!cohort.has(id(name))) continue;
      const body = operands(fn)[0];
      if (op(body) !== 'Block' || !replacements.has(operands(body).at(-1)!))
        continue;
      // Partial substitution in a symbolic solve needs one static
      // signature. Indexed helpers can have a different order per call.
      if (indexed.has(operands(body).at(-1)!) || !immutable(name))
        throw new UnsupportedProgram(name);
      modelFunctions.add(id(name));
      specialized.add(fn);
      partialSubstitutions.add(operands(body).at(-1)!);
    }
    const touches = (n: Node): boolean =>
      variables.includes(id(n)) ||
      modelFunctions.has(id(n)) ||
      operands(n).some(touches);
    if (modelFunctions.size)
      for (const n of statements)
        if (operator(n) === 'Declare' && touches(n)) include(n);
  }
  // A formal substitution can leave free names until its enclosing
  // Simplify. Only a fully reduced scalar may leave that expression.
  const identities = new Set<Node>();
  for (const [n, [target, rhs]] of replacements) {
    const parent = parents.get(n);
    if (
      !parent ||
      op(parent) !== 'Simplify' ||
      operands(parent).length !== 1 ||
      op(target) !== 'D' ||
      signatures.get(n)?.length !== 1 ||
      operands(target).length !== 2 ||
      symbol(operands(target)[1]) !== bindings[signatures.get(n)![0]].name ||
      !rhs ||
      typeof op(rhs) !== 'number'
    )
      continue;
    include(n);
    identities.add(parent);
    partialSubstitutions.add(n);
  }
  function inside(n: Node, check: (p: Node) => boolean) {
    for (let p: Node | undefined = n; p; p = parents.get(p))
      if (check(p)) return true;
    return false;
  }
  const expandedCalls = new Set<Node>();
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const names = variables.map((i) => 'epsilVar' + i);
  for (const name of names) ce.declare(name, 'real');
  const vars = Object.fromEntries(
    names.map((name, i) => [name, 'epsilInput' + i])
  );
  const intern = new Map<string, number>();
  const values = new Map<number, Formula>();
  const fields = new Map<Node, Formula>();
  const columnNames = new Map<number, readonly Node[]>();
  const functions = new Map<number, Node>();
  const reject = (n: Node): never => {
    throw new UnsupportedProgram(n, 'Cannot close this symbolic expression.');
  };
  const scalar = (v: Formula, n: Node) => (Array.isArray(v) ? reject(n) : v);
  const variable = (n: Node) => names[variables.indexOf(id(n))] ?? reject(n);
  // A tuple can supply coordinates to a scalar kernel. An exposed tuple
  // would lose its tag in the nested list representation of a slice.
  const tuples = new WeakSet<Formula[]>();
  function mapFormula(xs: Formula[], f: (x: Formula, i: number) => Formula) {
    const result = xs.map(f);
    if (tuples.has(xs)) tuples.add(result);
    return result;
  }
  // A proof for a domain-sensitive operation must hold at every
  // substitution, even when two helpers order the coordinates differently.
  const points = [...replacements].filter(
    ([n]) => !partialSubstitutions.has(n)
  );
  function positive(x: Expression): boolean {
    if (isNumber(x)) return x.im === 0 && Number.isFinite(x.re) && x.re > 0;
    if (isSymbol(x)) {
      const i = variables[names.indexOf(x.symbol)];
      if (i === undefined || !points.length) return false;
      return points.every(([n, args]) => {
        const k = signatures.get(n)?.indexOf(i) ?? -1;
        return k >= 0 && (finiteLiteral(args[k + 1]) ?? 0) > 0;
      });
    }
    return (
      isFunction(x) &&
      ['Multiply', 'Divide', 'Sqrt'].includes(x.operator) &&
      x.ops.every(positive)
    );
  }
  // The identity pass has no numeric callers. Core must eliminate
  // every free name before the result can enter a machine program.
  let formal = false;
  let visits = 0;
  function lower(n: Node, env = values, depth = 0): Formula {
    if (depth > 40 || ++visits > 20000) reject(n);
    if (fields.has(n)) return fields.get(n)!;
    const head = op(n);
    const args = operands(n);
    const [a, b] = args;
    const read = (x: Node) => lower(x, env, depth + 1);
    if (!operator(n)) {
      const x = finiteLiteral(n);
      if (x !== undefined) return ce.number(x);
      const value = env.get(id(n));
      if (value !== undefined) return value;
      return ce.symbol(variable(n));
    }
    if ((head === 'Evaluate' && args.length === 1) || head === 'Typed')
      return read(a);
    if (head === 'List' || head === 'Tuple') {
      const items = args.map(read);
      if (head === 'Tuple') tuples.add(items);
      return items;
    }
    if (head === 'Comprehension' && args.length === 2 && op(b) === 'Element') {
      const [binder, domain] = operands(b);
      if (
        operands(b).length !== 2 ||
        !symbol(binder) ||
        bindings[id(binder)]?.form !== 'loop'
      )
        return reject(n);
      let items: Formula;
      if (op(domain) === 'Range') {
        const [lo, hi, step] = operands(domain).map(machineValue);
        if (
          operands(domain).length !== 3 ||
          lo !== 1 ||
          step !== 1 ||
          hi === null ||
          !Number.isSafeInteger(hi) ||
          hi < 1 ||
          hi > 64
        )
          return reject(domain);
        items = Array.from({ length: hi }, (_, k) => ce.number(k + 1));
      } else items = read(domain);
      if (!Array.isArray(items) || !items.length || items.length > 64)
        return reject(domain);
      return items.map((x) =>
        lower(a, new Map(env).set(id(binder), x), depth + 1)
      );
    }
    if (head === 'Integrate' && args.length === 2 && op(b) === 'Tuple') {
      const [formal, start, end] = operands(b);
      if (
        operands(b).length !== 3 ||
        !Number.isSafeInteger(machineValue(start)) ||
        !Number.isSafeInteger(machineValue(end)) ||
        bindings[id(formal)]?.form !== 'parameter' ||
        op(a) !== 'Evaluate'
      )
        return reject(n);
      const name =
        names[variables.findIndex((i) => bindings[i].name === symbol(formal))];
      if (!name) return reject(n);
      const x = scalar(
        lower(a, new Map(env).set(id(formal), ce.symbol(name)), depth + 1),
        a
      );
      if (polynomialDegree(x, name) > 16) return reject(n);
      const coefficients = getPolynomialCoefficients(x, name) ?? reject(n);
      // Integrate each monomial exactly before lowering the coefficient
      // expression. Keep powers in the CE so large integers do not round.
      const integral = coefficients.map((c, i) => {
        const d = ce.number(i + 1);
        const hi = ce.function('Power', [ce.number(machineValue(end)!), d]);
        const lo = ce.function('Power', [ce.number(machineValue(start)!), d]);
        const width = ce.function('Subtract', [hi, lo]);
        return ce.function('Divide', [ce.function('Multiply', [c, width]), d]);
      });
      return ce.function('Add', integral).simplify();
    }
    if (head === 'Expand' && args.length === 1) {
      const each = (x: Formula): Formula =>
        Array.isArray(x) ? mapFormula(x, each) : expand(x);
      return each(read(a));
    }
    if (head === 'Dot' && args.length === 2) {
      // In a held equality, Dot can remain unevaluated. Only materialize
      // the product as an eagerly evaluated argument to a known procedure.
      const parent = parents.get(n) ?? reject(n);
      const call =
        (op(parent) === 'Expand' ? parents.get(parent) : parent) ?? reject(n);
      if (!functions.has(id(call))) return reject(n);
      const rows = read(a),
        v = read(b);
      if (!Array.isArray(rows) || !Array.isArray(v) || !v.length)
        return reject(n);
      return rows.map((row) => {
        if (!Array.isArray(row) || row.length !== v.length) return reject(n);
        return ce.function(
          'Add',
          row.map((x, i) =>
            ce.function('Multiply', [scalar(x, a), scalar(v[i], b)])
          )
        );
      });
    }
    if (head === 'At' && args.length === 2) {
      const xs = read(a);
      let i = machineValue(b);
      if (bindings[id(b)]?.form === 'loop' && symbol(b)) {
        const index = scalar(read(b), b);
        if (!isNumber(index) || index.im !== 0) return reject(n);
        i = index.re;
      }
      if (
        !Array.isArray(xs) ||
        i === null ||
        !Number.isInteger(i) ||
        !xs[i - 1]
      )
        return reject(n);
      return xs[i - 1];
    }
    if (head === 'JacobianMatrix' && args.length === 2) {
      // A bare name in this held position denotes a single variable.
      const columns =
        op(b) === 'List'
          ? operands(b)
          : op(b) === 'Evaluate' && operands(b).length === 1
            ? (columnNames.get(id(operands(b)[0])) ??
              variableList(operands(b)[0], facts))
            : undefined;
      if (!columns) return reject(b);
      // Jacobian rows are quoted. Resolving a stored name inside a row
      // would differentiate its value instead of the symbol as written.
      function heldRow(x: Node): boolean {
        if (op(x) === 'Evaluate') return true;
        if (symbol(x)) return bindings[id(x)]?.kind === 'unresolved';
        return typeof op(x) === 'string' && operands(x).every(heldRow);
      }
      if (op(a) !== 'Evaluate' && (op(a) !== 'List' || !heldRow(a)))
        return reject(a);
      const xs = read(a);
      if (!Array.isArray(xs)) return reject(n);
      return xs.map((x) =>
        columns.map(
          (t) =>
            differentiate(scalar(x, a), variable(t))?.simplify() ?? reject(n)
        )
      );
    }
    // A value binding and an operator can share a spelling. A checked
    // list in value position cannot supply the calculus operator.
    if (head === 'D' || (operator(n) === 'D' && facts.shape(n) === 'list')) {
      // D binds formal parameters. Outer rules use the same spellings
      // in the enclosing scope, including repeated derivatives.
      const [body, ...formals] = args;
      if (!formals.length || formals.length > 4) return reject(n);
      const local = new Map(env);
      const wrt = formals.map((formal) => {
        if (bindings[id(formal)]?.form !== 'parameter') return variable(formal);
        const name =
          derivatives.get(n)?.name ??
          names[
            variables.findIndex((j) => bindings[j].name === symbol(formal))
          ];
        if (!name) return reject(n);
        local.set(id(formal), ce.symbol(name));
        return name;
      });
      let d = scalar(lower(body, local, depth + 1), body);
      for (const name of wrt)
        d = differentiate(d, name)?.simplify() ?? reject(n);
      return d;
    }
    if (
      (head === 'Sin' ||
        head === 'Cos' ||
        head === 'Exp' ||
        head === 'Sqrt' ||
        head === 'Erf' ||
        head === 'Ln') &&
      args.length === 1
    ) {
      if (!facts.library(n)) return reject(n);
      const x = scalar(read(a), a);
      if ((head === 'Ln' || head === 'Sqrt') && !formal && !positive(x))
        return reject(a);
      return ce.function(head, [x]);
    }
    if (
      head === 'Simplify' &&
      args.length === 1 &&
      op(a) === 'Sum' &&
      operands(a).length === 2
    ) {
      const [body, range] = operands(a);
      const [index, lo, hi] = operands(range);
      const [base, degree] = operands(body);
      if (
        op(range) !== 'Tuple' ||
        operands(range).length !== 3 ||
        !symbol(index) ||
        bindings[id(index)]?.kind !== 'local' ||
        !symbol(hi) ||
        bindings[id(hi)]?.kind !== 'unresolved' ||
        !integerLiteral(lo) ||
        ![0, 1].includes(machineValue(lo)!) ||
        op(body) !== 'Power' ||
        operands(body).length !== 2 ||
        !symbol(base) ||
        id(base) !== id(index) ||
        !integerLiteral(degree) ||
        ![1, 2, 3, 4, 5, 6].includes(machineValue(degree)!)
      )
        return reject(n);
      // Core simplifies a sum with a free upper bound before the IR
      // declares the substitution coordinate real. A residual Sum would
      // introduce a runtime loop with a different domain.
      const scratch = new ComputeEngine({ precision: 'machine' });
      scratch.jit = 'off';
      const name = variable(hi);
      const sum = scratch.box([
        'Sum',
        ['Power', 'epsilIndex', machineValue(degree)!],
        ['Tuple', 'epsilIndex', machineValue(lo)!, name],
      ]);
      const answer = sum.evaluate().simplify();
      if (!getPolynomialCoefficients(answer, name)) return reject(n);
      return ce.box(answer.json);
    }
    if (head === 'Simplify' && args.length === 1) {
      const simplify = (x: Formula): Formula =>
        Array.isArray(x) ? mapFormula(x, simplify) : x.evaluate().simplify();
      return simplify(read(a));
    }
    if (head === 'Divide' && args.length === 2) {
      const divisor = machineValue(b);
      if (divisor === null && !modelFunctions.size) {
        const d = scalar(read(b), b);
        if (!formal && !positive(d)) return reject(b);
        return ce.function('Divide', [scalar(read(a), a), d]);
      }
      if (divisor === null && modelFunctions.size) {
        const d = scalar(read(b), b);
        // Keep symbolic denominators independent of runtime substitutions.
        if (
          !d.freeVariables.length ||
          d.freeVariables.some((v) =>
            ruleVariables.has(variables[names.indexOf(v)])
          )
        )
          return reject(b);
        return ce.function('Divide', [scalar(read(a), a), d]);
      }
      if (!divisor || !Number.isFinite(divisor)) return reject(n);
      return ce.function('Divide', [scalar(read(a), a), ce.number(divisor)]);
    }
    if (partialSubstitutions.has(n)) {
      const [body, ...args] = replacements.get(n)!;
      const vars = signatures.get(n)!;
      const rules = Object.fromEntries(
        args.map((arg, i) => [
          names[variables.indexOf(vars[i])],
          scalar(read(arg), arg),
        ])
      );
      return scalar(read(body), body).subs(rules);
    }
    if (
      head === 'Solve' &&
      args.length === 2 &&
      op(b) === 'List' &&
      modelFunctions.size
    ) {
      const projection = parents.get(n) ?? reject(n);
      if (
        op(projection) !== 'At' ||
        operands(projection)[0] !== n ||
        machineValue(operands(projection)[1]) !== 1
      )
        return reject(n);
      const unknowns = operands(b).map(variable);
      const equations = read(a);
      if (
        !Array.isArray(equations) ||
        unknowns.length !== equations.length ||
        unknowns.length < 2 ||
        unknowns.length > 6 ||
        new Set(unknowns).size !== unknowns.length
      )
        return reject(n);
      const result =
        solveLinearSystem(
          equations.map((e) => scalar(e, a)),
          unknowns
        ) ?? reject(n);
      // A parametric family does not supply a unique first tuple.
      return [
        unknowns.map((v) => {
          const solution = result[v] ?? reject(n);
          if (solution.freeVariables.some((w) => unknowns.includes(w)))
            reject(n);
          return solution;
        }),
      ];
    }
    const fn = functions.get(id(n));
    if (fn) {
      if (!immutable(n)) reject(n);
      const [body, ...params] = operands(fn);
      if (
        args.length !== params.length ||
        (op(body) === 'Block' && !modelFunctions.has(id(n)))
      )
        return reject(n);
      const local = new Map(values);
      params.forEach((p, i) => {
        const target = op(p) === 'Typed' ? operands(p)[0] : p;
        if (!immutable(target)) reject(p);
        local.set(id(target), read(args[i]));
      });
      if (modelFunctions.has(id(n))) {
        if (op(parents.get(n)!) === 'Pipe') return reject(n);
        expandedCalls.add(n);
        const steps = operands(body);
        for (const step of steps.slice(0, -1)) {
          if (op(step) !== 'Declare') return reject(step);
          const [name] = operands(step);
          if (!symbol(name) || !immutable(name)) return reject(step);
          const init = simpleInitializer(step) ?? reject(step);
          local.set(id(name), lower(init, local, depth + 1));
        }
        return lower(steps.at(-1)!, local, depth + 1);
      }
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
        if (tuples.has(x) !== tuples.has(y)) return reject(n);
        return mapFormula(x, (v, i) => apply(v, y[i]));
      }
      if (Array.isArray(x)) {
        if (head === 'Power') return reject(n);
        return mapFormula(x, (v) => apply(v, y));
      }
      if (Array.isArray(y)) return mapFormula(y, (v) => apply(x, v));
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
  function emit(
    x: Formula,
    n: Node,
    slots = variables,
    coefficients: string[] = []
  ): Slice {
    if (Array.isArray(x)) {
      if (tuples.has(x)) return reject(n);
      return x.map((v) => emit(v, n, slots, coefficients));
    }
    if (isNumber(x) && x.im === 0 && Number.isFinite(x.re)) return x.re;
    // Keep argument expressions in source order, even when successive
    // substitutions permute the same variables. A missing rule would
    // leave a symbolic answer, which cannot cross this boundary.
    const parameters = [
      ...coefficients,
      ...slots.map((i) => names[variables.indexOf(i)]),
    ];
    const code = closedScalarCode(x, vars, parameters);
    if (!code || code.preambleOnce) return reject(n);
    const inputs = parameters.map((v) => vars[v]);
    const body = '(' + inputs.join(',') + ')=>(' + code.code + ')';
    let kernel = intern.get(body);
    if (kernel === undefined) {
      kernel = kernels.length;
      intern.set(body, kernel);
      kernels.push(body);
    }
    return { kernel };
  }
  function depends(n: Node): boolean {
    if (
      replacements.has(n) ||
      consumers.has(id(n)) ||
      records.inputs.erased.has(n)
    )
      return false;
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
  // Symbolic calls require a unique body. Unrelated numerical overloads
  // can still dispatch through the checked program plan.
  const overloaded = new Set<number>();
  for (const n of statements) {
    if (operator(n) !== 'DefineFunction') continue;
    const [name, fn] = operands(n);
    const index = id(name);
    if (functions.has(index)) {
      overloaded.add(index);
      functions.delete(index);
    } else if (!overloaded.has(index)) functions.set(index, fn);
  }
  // Evaluate identities before introducing any stored values. A held
  // coefficient must not silently acquire the value of a declaration.
  for (const n of identities) {
    formal = true;
    const value = scalar(lower(n), n);
    formal = false;
    if (!isNumber(value) || value.im !== 0 || !Number.isFinite(value.re))
      reject(n);
    slices.set(n, value.re);
  }
  // Prepare both sides before populating values. D holds its body:
  // a bare coefficient need not have its assigned numeric value here.
  // Keep this coordinate out of unrelated substitution signatures.
  const comparisons = new Set<Node>();
  for (const [call, [left, right]] of equalities) {
    // One private identity per proven pair. The use check below
    // rejects an escape, including a print outside the failure arm.
    const token = { kernel: kernels.push('Symbol()') - 1 };
    slices.set(left, token);
    slices.set(right, token);
    comparisons.add(call);
  }
  for (const [n, { use, other, index, name }] of derivatives) {
    if (!vars[name]) {
      ce.declare(name, 'real');
      vars[name] = 'epsilCoordinate' + index;
    }
    const left = scalar(lower(n), n);
    const right = scalar(
      lower(other, new Map([[index, ce.symbol(name)]])),
      other
    );
    if (!left.isSame(right) || !left.freeVariables.includes(name)) reject(n);
    const slice = emit(left, n, [], [name]);
    slices.set(n, slice);
    slices.set(use, slice);
    slices.set(other, slice);
    comparisons.add(parents.get(use)!);
  }
  // A substitution helper consumes a formula but returns an ordinary
  // runtime value. Stop dependency propagation at its calls, including
  // when the result is stored or used in arithmetic.
  const consumers = new Set<number>();
  const inputs = new Map<
    number,
    { fn: Node; calls: Node[]; position: number }
  >();
  for (const [n, [target]] of replacements) {
    if (partialSubstitutions.has(n) || !symbol(target)) continue;
    const index = id(target);
    if (bindings[index]?.form !== 'parameter') continue;
    if (!immutable(target)) reject(target);
    for (const [i, fn] of functions) {
      const position = operands(fn)
        .slice(1)
        .findIndex((p) => id(p) === index);
      if (position < 0) continue;
      const def = facts.definition(i) ?? reject(target);
      const name = operands(def)[0];
      const calls = facts.completeUses(name) ?? reject(target);
      if (!immutable(name)) reject(name);
      for (const use of facts.matched(index))
        if (use !== target && parents.get(use) !== fn) reject(use);
      consumers.add(i);
      inputs.set(index, { fn, calls, position });
    }
  }
  // Use the same preparation boundary whether a formula is named or
  // supplied directly to a substitution helper. A call can contribute
  // only through its unique immutable definition. lower() checks its body
  // and every argument, including ones absent from the simplified result.
  function formulaRoot(n: Node): boolean {
    return (
      modelFunctions.has(id(n)) ||
      (depends(n) &&
        ((!!operator(n) && functions.has(id(n)) && immutable(n)) ||
          [
            'List',
            'JacobianMatrix',
            'At',
            'Comprehension',
            'Integrate',
            'Ln',
            'Sqrt',
            'Erf',
            'Add',
            'Subtract',
            'Multiply',
            'Power',
            'Negate',
            'Divide',
            'D',
          ].includes(operator(n))))
    );
  }
  const scalars = new Set<Node>();
  const resultRanks = new Map<Node, number>();
  const locals = new Map<
    FormulaRecord,
    ReturnType<typeof records.inputs.local>
  >();
  for (const [i, record] of records.roots)
    if (bindings[i].kind === 'local')
      locals.set(record, records.inputs.local(record.input));

  function prepare(record: FormulaRecord) {
    const env = new Map(values);
    const local = locals.get(record);
    const extra: string[] = [];
    if (local) {
      for (const [i, source] of local.aliases)
        env.set(i, values.get(source) ?? reject(record.input));
      for (const [i, n] of local.coefficients) {
        const name = 'epsilCoefficient' + i;
        if (!vars[name]) {
          ce.declare(name, 'real');
          vars[name] = 'epsilCaptured' + i;
        }
        env.set(i, ce.symbol(name));
        extra.push(name);
        scalars.add(n);
      }
      if (extra.length)
        captures.set(record.call, [...local.coefficients.values()]);
    }
    const input = lower(record.input, env);
    const bodyEnv = new Map(values);
    bodyEnv.set(record.inputId, input);
    columnNames.set(record.variablesId, record.variables);
    const order = record.variables.map(id);
    const layout = new Map<string, Slice>();
    const members = new Map<string, Formula>();
    for (const [key, body] of record.fields) {
      const member = lower(body, bodyEnv);
      members.set(key, member);
      layout.set(key, emit(member, body, order, extra));
    }
    columnNames.delete(record.variablesId);
    prepared.set(record.call, layout);
    specialized.add(record.fn);
    for (const [field, model] of records.fields) {
      if (record !== model) continue;
      const key = stringValue(operands(field)[1]) ?? reject(field);
      fields.set(field, members.get(key) ?? reject(field));
    }
  }
  for (const n of statements) {
    const [name] = operands(n);
    if (operator(n) !== 'Declare' || !immutable(name)) continue;
    const init = initializer(n);
    if (init === undefined) continue;
    const record = records.roots.get(id(name));
    if (record) {
      prepare(record);
      continue;
    }
    if (numericData(init)) {
      literal.add(id(name));
      values.set(id(name), lower(init));
    } else if (
      formulaRoot(init) ||
      (op(init) === 'Simplify' &&
        operands(init).length === 1 &&
        op(operands(init)[0]) === 'Sum' &&
        depends(init))
    ) {
      const x = lower(init);
      values.set(id(name), x);
      slices.set(init, emit(x, init));
    }
  }
  for (const record of locals.keys()) prepare(record);
  // All possible records reaching a wrapper must agree on the rank
  // consumed by the loop proof. Kernel identity and slot order may differ.
  const ranks = new Map<number, number>();
  for (const [index, { models, key }] of records.wrappers) {
    for (const model of models) {
      const slice = prepared.get(model.call)?.get(key) ?? reject(model.call);
      if (Array.isArray(slice) && slice.some(Array.isArray)) reject(model.call);
      const rank = Array.isArray(slice) ? 1 : 0;
      if (ranks.has(index) && ranks.get(index) !== rank) reject(model.call);
      ranks.set(index, rank);
    }
  }

  for (const [n, [target]] of replacements) {
    if (partialSubstitutions.has(n)) continue;
    for (const rhs of replacements.get(n)!.slice(1))
      if (!facts.passiveRule(rhs)) reject(rhs);
    consumed.add(target);
    const slots = signatures.get(n);
    // Dynamic indexing selects a scalar or subtable at run time.
    // Verify every possible selection against the same rule order.
    let base = target;
    while (
      op(base) === 'At' &&
      operands(base).length === 2 &&
      symbol(operands(base)[1]) &&
      bindings[id(operands(base)[1])]?.form === 'loop'
    )
      base = operands(base)[0];
    if (base !== target && symbol(base) && values.has(id(base))) {
      const table = values.get(id(base))!;
      if (!slots) return reject(n);
      const slice = emit(table, base, slots);
      // Reuse the declared table when rule order matches its leading
      // parameters. emit() proved no omitted parameter is read.
      if (slots.some((slot, i) => slot !== variables[i]))
        slices.set(base, slice);
      consumed.add(base);
    } else if (op(target) === 'D' || depends(target))
      slices.set(target, emit(lower(target), n, slots ?? reject(n)));
    else {
      const { fn, calls, position } = inputs.get(id(target)) ?? reject(n);
      for (const use of calls) {
        const args = operands(use);
        const arg = args[position];
        if (
          arg === undefined ||
          args.length !== operands(fn).length - 1 ||
          args.some((x) => operator(x) === 'Spread')
        )
          reject(use);
        if (records.projections.has(operands(arg)[0]) && op(arg) === 'Field')
          continue;
        const source = records.inputs.formulas.get(arg);
        const value =
          source !== undefined
            ? values.get(source)
            : formulaRoot(arg) || variables.includes(id(arg))
              ? lower(arg)
              : symbol(arg) && !literal.has(id(arg))
                ? values.get(id(arg))
                : undefined;
        if (value === undefined) return reject(use);
        const order = indexed.get(n)?.orders.get(use) ?? slots ?? reject(use);
        const slice = emit(value, arg, order);
        slices.set(arg, slice);
        if (source !== undefined) {
          if (!Array.isArray(slice)) resultRanks.set(use, 0);
          else if (slice.length && slice.every((v) => !Array.isArray(v)))
            resultRanks.set(use, 1);
          else if (
            slice.length &&
            slice.every(
              (v) =>
                Array.isArray(v) &&
                v.length &&
                v.every((w) => !Array.isArray(w))
            )
          )
            resultRanks.set(use, 2);
        }
        consumed.add(arg);
      }
    }
  }
  records.inputs.verify();
  for (const n of records.inputs.erased) slices.set(n, 0);
  verifyRanks(facts, layouts, {
    points: records.points,
    results: ranks,
    scalars,
    calls: resultRanks,
  });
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
  for (const [n, i] of refs) {
    if (
      !(
        variables.includes(i) ||
        (values.has(i) && !literal.has(i)) ||
        fields.has(parents.get(n)!)
      ) ||
      consumed.has(n)
    )
      continue;
    if (inside(n, (p) => specialized.has(p))) continue;
    // FindRoot prepares its own closed residual. Its unknowns can have
    // the same spelling as the free symbols of a separate model.
    if (
      bindings[i].kind === 'unresolved' &&
      inside(n, (p) => op(p) === 'FindRoot')
    )
      continue;
    let p = parents.get(n);
    if (!p || operator(p) === 'Declare') continue;
    // Only the left side names a substitution variable. A formula on
    // the right would pass a live kernel as a numeric argument.
    if (op(p) === 'Rule' && operands(p)[0] === n) continue;
    let ancestor: Node | undefined = p;
    while (ancestor && !slices.has(ancestor) && !prepared.has(ancestor))
      ancestor = parents.get(ancestor);
    if (ancestor) continue;
    let root = n;
    if (fields.has(p)) {
      root = p;
      p = parents.get(root);
    }
    while (
      p &&
      !slices.has(p) &&
      (modelFunctions.has(id(p)) ||
        (functions.has(id(p)) && inside(p, (q) => op(q) === 'Simplify')) ||
        [
          'List',
          'Divide',
          'Add',
          'Subtract',
          'Multiply',
          'Power',
          'Negate',
          'At',
          'Simplify',
          'Expand',
          'Exp',
          'Ln',
          'Sqrt',
          'Erf',
          'Dot',
          'Integrate',
        ].includes(String(op(p))))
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
    if (
      !immutable(call) ||
      args.length !== params.length ||
      args.some(
        (x) => operator(x) === 'Spread' || operator(x) === 'NamedArgument'
      )
    )
      reject(call);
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
          // A call head can have the same binding ID as a bare read.
          // Equal kernels need not agree at different arguments.
          !operands(comparison).every((x) => symbol(x)) ||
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
  // No indirect references, escaped functions or residual runtime calls.
  for (const [n, i] of refs) {
    if (!modelFunctions.has(i)) continue;
    if (operator(parents.get(n)!) === 'DefineFunction' && !operator(n))
      continue;
    if (!expandedCalls.has(n) || !inside(n, (p) => slices.has(p))) reject(n);
  }
  return result;
}
