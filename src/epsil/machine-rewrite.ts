import { recurrencePlans } from './machine-recurrences.js';
import type { Expression } from '../compute-engine.js';
import { mathHeads, symbolicArithmetic } from './machine-math.js';
import { symbolicOperation } from './machine-symbolic-plan.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  operands,
  operator,
  symbol,
  stringValue,
  machineValue,
} from '../math-json/utils.js';
import type { KernelFacts, Point } from './machine-kernels.js';
import { UnsupportedProgram } from './machine-patterns.js';
import type { MachineEffects } from './machine-effects.js';
import { closedIntegral } from './machine-core-calls.js';
import { initializer } from './machine-facts.js';

function view(n: Node) {
  return ['Map', 'Comprehension'].includes(operator(n));
}

// A whole name supplies its value. Compound syntax stays held, including
// the special treatment of an evaluated collection view.
function valueTarget(n: Node, facts: KernelFacts) {
  if (symbol(n)) return n;
  const input = facts.explicit(n);
  if (input !== undefined && !view(input)) return input;
}

// A stored formula is read in the caller. A bare integration variable
// belongs to the binding clause and has no caller value to read.
function storedIntegrand(args: readonly Node[], facts: KernelFacts) {
  const [body, bounds] = args;
  if (args.length !== 2 || facts.op(bounds) !== 'Tuple') return;
  const input = valueTarget(body, facts);
  if (input === undefined || !symbol(input)) return;
  const i = facts.id(input);
  const binding = facts.bindings[i];
  if (
    (binding?.kind === 'program' || binding?.kind === 'local') &&
    binding.form !== 'function' &&
    i !== facts.id(operands(bounds)[0])
  ) return input;
}

function attribute(n: Node, key: string) {
  const attrs = operands(n)[2];
  if (!attrs || operator(attrs) !== 'Dictionary') return;
  const pair = operands(attrs).find((p) => symbol(operands(p)[0]) === key);
  return pair && operands(pair)[1];
}

// A solver and the helpers supplying its equations may return partially
// substituted formulas. The model checks that all calls close before
// emitting code. Until then these substitutions are still symbolic.
function solverHelpers(
  statements: Node[],
  facts: KernelFacts,
  points: ReadonlyMap<Node, Point>
) {
  const helpers = new Map<Node, Node>();
  if (!points.size) return helpers;
  const { op, id, parents } = facts;
  const solvers = new Set<number>();
  const containsSolve = (n: Node): boolean =>
    op(n) === 'Solve' || operands(n).some(containsSolve);
  for (const n of statements) {
    if (operator(n) !== 'DefineFunction') continue;
    const [name, fn] = operands(n);
    if (containsSolve(fn)) solvers.add(id(name));
  }
  if (!solvers.size) return helpers;
  function suppliesSolver(call: Node) {
    if (!operator(call)) return false;
    for (let p: Node | undefined = call; p; p = parents.get(p))
      if (solvers.has(id(p))) return true;
    return false;
  }
  for (const def of statements) {
    if (operator(def) !== 'DefineFunction') continue;
    const [name, fn] = operands(def);
    const body = operands(fn)[0];
    if (op(body) !== 'Block') continue;
    const call = operands(body).at(-1);
    if (!call || !points.has(call)) continue;
    if (solvers.has(id(name)) || facts.matched(id(name)).some(suppliesSolver))
      helpers.set(call, def);
  }
  return helpers;
}

// An inspection of syntax requires a representation before the first
// substitution. Ordinary numerical models keep their point kernels.
export function rewritePlan(
  sites: ReadonlyMap<Node, Node>,
  statements: Node[],
  facts: KernelFacts,
  scalar: ReadonlySet<Node>,
  engine: Expression['engine'],
  functionsIn: MachineEffects['functionsIn']
) {
  const quoted = new Set<string>();
  const held = new Map<number, Node[]>();
  const syntax = new Set<number>();
  const inert = new Set<number>();
  const scoped = new Set<Node>();
  const { id, op } = facts;
  let required: Node | undefined;
  let fixedPoint: Node | undefined;
  const points = new Map<Node, Point>();
  // A stored rule, a computed key or a symbolic right hand side is
  // ordinary expression data. Only direct points need a slot order.
  const free = (x: Node): boolean =>
    symbol(x)
      ? facts.bindings[id(x)]?.kind === 'unresolved'
      : operands(x).some(free);
  function direct(pair: Node) {
    const [key, value] = operands(pair);
    return (
      op(pair) === 'Rule' &&
      operands(pair).length === 2 &&
      symbol(key) &&
      facts.bindings[id(key)]?.kind === 'unresolved' &&
      !(symbol(value) && facts.writeCount(id(value))) &&
      (typeof op(value) === 'number' || !free(value))
    );
  }
  const last = statements.at(-1)!;
  // A formula can emit a whole result or individual returned cells.
  // A comprehension source, guard or binding can still have exact uses.
  const outputs = new Set<Node>();
  function output(n: Node) {
    outputs.add(n);
    const head = facts.op(n);
    if (head === 'List' || head === 'Tuple') operands(n).forEach(output);
    else if (head === 'Comprehension') output(operands(n)[0]);
  }
  output(last);

  const machineOperand = (x: Node) =>
    machineValue(x) !== null || op(x) === 'Length';
  // Existing numerical models can still expose a value to a direct
  // inspection. Follow local values until a numerical consumer. This is
  // only a veto on erasure, never permission to erase a new expression.
  type Source = 'model' | 'point' | 'integral';
  function inspected(
    x: Node,
    source: Source,
    visited = new Map<Node, boolean>()
  ): boolean {
    if (outputs.has(x)) return false;
    if (visited.has(x)) return visited.get(x)!;
    // A cycle proves nothing. A second read through the same path,
    // however, must see the completed result of the first read.
    visited.set(x, false);
    const result = observe(x, source, visited);
    visited.set(x, result);
    return result;
  }
  function observe(
    x: Node,
    source: Source,
    visited: Map<Node, boolean>
  ): boolean {
    const p = facts.parents.get(x);
    if (!p) return false;
    const head = op(p);
    const next = (n: Node) => inspected(n, source, visited);
    if (typeof head === 'number') {
      const def = facts.definition(head);
      if (!def || op(def) !== 'DefineFunction') return true;
      const param = operands(operands(def)[1])[1 + operands(p).indexOf(x)];
      if (!param) return false;
      const name = op(param) === 'Typed' ? operands(param)[0] : param;
      const uses = facts.completeUses(name);
      // Other reads of this binding and native arguments require no
      // coordination with another model. Otherwise retain its use test.
      if (
        source === 'model' ||
        (source === 'integral' &&
          !facts.parameterSources(id(name))?.args.every(
            (a) => a === x || machineOperand(a) || (symbol(a) && id(a) === id(x))
          ))
      )
        return (
          !!uses?.length && uses.every((n) => inspected(n, 'model', visited))
        );
      if (!uses) return true;
      // Passing a callback does not pass the result of calling it.
      if (symbol(x) && facts.bindings[id(x)]?.form === 'function')
        return uses.some((n) => inspected(n, 'model', visited));
      return uses.some(next);
    }
    switch (head) {
      case 'Print':
      case 'Same':
      case 'Head':
      case 'Tail':
      case 'ReplaceAll':
        return true;
      case 'Element':
      case 'Declare':
      case 'Assign':
      case 'DefineFunction':
        return facts.matched(id(operands(p)[0])).some(next);
      case 'Block':
        return operands(p).at(-1) === x && next(p);
      case 'Program':
      case 'N':
      case 'Length':
        return false;
      case 'List':
      case 'Tuple':
      case 'Dictionary':
      case 'KeyValuePair':
      case 'Function':
      case 'Typed':
      case 'Re':
      case 'Im':
        return next(p);
      default:
        // A comparison, rounding operation or other consumer may observe
        // a lost fraction. Only follow transport to a numerical exit.
        if (source === 'point') return true;
        if (head === 'Simplify' || symbolicArithmetic.has(head)) return next(p);
        return source === 'integral' || (mathHeads.has(head) && next(p));
    }
  }
  // One preparation per eligible call. An entry without a constant reads
  // the formula at run time, so mutations and parameter values stay local.
  const integrals = new Map<Node, ReturnType<typeof closedIntegral>>();
  const open = new Set<Node>();
  for (const [n, owner] of sites) {
    const args = operands(n);
    const h = op(n);
    if (h === 'Integrate' && facts.library(n)) {
      const input = storedIntegrand(args, facts);
      const result = input ? undefined : closedIntegral(n, facts);
      if (result || input) {
        if (inspected(n, 'integral')) required ??= n;
        // A held parameter needs its caller's syntax. A closure cannot
        // cross the Core value boundary. A bound using the dummy's name
        // would read the dummy instead of the outer value.
        if (
          result ||
          (input &&
            !syntax.has(id(input)) &&
            functionsIn(input)?.length === 0 &&
            facts.matched(id(operands(args[1])[0])).length === 1)
        )
          integrals.set(n, result);
      }
    }
    if (h === 'FixedPoint') fixedPoint ??= n;
    if (h === 'ReplaceAll') {
      const [target, rules, ...more] = args;
      if (!target || !rules || (op(rules) === 'List' && more.length))
        throw new UnsupportedProgram(n);
      const pairs = op(rules) === 'List' ? operands(rules) : [rules, ...more];
      const input = valueTarget(target, facts);
      if (
        input !== undefined &&
        facts.bindings[id(input)]?.form === 'parameter' &&
        !more.length &&
        op(rules) === 'Comprehension'
      )
        points.set(n, { args: [input], order: [] });
      else if (input !== undefined && pairs.length && pairs.every(direct)) {
        const order = pairs.map((p) => id(operands(p)[0]));
        // Repeated keys need Core's ordered matching.
        if (new Set(order).size !== order.length) required ??= n;
        else
          points.set(n, {
            args: [input, ...pairs.map((p) => operands(p)[1])],
            order,
          });
        // A mutable name supplies its current value. It cannot be
        // replaced by a kernel built from its initializer.
        if (symbol(input) && facts.writeCount(id(input))) required ??= n;
      } else required ??= n;
    }
    if ((h === 'Hold' || h === 'ReplaceAll') && args.length) {
      function collect(x: Node) {
        const k = symbol(x);
        if (k) quoted.add(k);
        if (h === 'Hold' && facts.bindings[id(x)]?.kind === 'unresolved')
          open.add(n);
        operands(x).forEach(collect);
      }
      collect(args[0]);
    }
    if (h === 'DefineFunction') {
      if (attribute(n, 'hold')) {
        const params = operands(args[1]).slice(1);
        held.set(id(args[0]), params);
        const uses = facts.completeUses(args[0]);
        if (
          !uses ||
          uses.some(
            (x) =>
              operator(x) !== symbol(args[0]) ||
              operands(x).length !== params.length ||
              operands(x).some((y) => operator(y) === 'Spread')
          )
        )
          throw new UnsupportedProgram(n, 'Expected direct held calls.');
        const bind = attribute(n, 'bind');
        for (const key of bind ? operands(bind) : []) {
          const i = params.findIndex((p) => symbol(p) === stringValue(key));
          for (const use of uses) {
            const actual = operands(use)[i];
            if (
              !actual ||
              !symbol(actual) ||
              (!syntax.has(id(actual)) &&
                facts.bindings[id(actual)]?.kind !== 'unresolved' &&
                !params.some((p) => id(p) === id(actual)))
            )
              throw new UnsupportedProgram(
                n,
                'Expected a formal variable for bind.'
              );
          }
        }
        for (const param of params) {
          if (!symbol(param) || id(param) < 0)
            throw new UnsupportedProgram(n, 'Expected simple held parameters.');
          syntax.add(id(param));
        }
        required ??= n;
      }
    }
    if (
      h === 'Declare' &&
      !initializer(n) &&
      stringValue(args[1])?.includes('->')
    )
      inert.add(id(args[0]));
    if (h === 'Assume' && owner) scoped.add(owner);
    if (h === 'Hold' || h === 'IsSame') required ??= n;
    if (h === 'Rule') {
      // A point owns its direct rules, including a list or comprehension.
      // Other rules are values even when no substitution reads them.
      let parent = facts.parents.get(n);
      if (parent && (op(parent) === 'List' || op(parent) === 'Comprehension'))
        parent = facts.parents.get(parent);
      if (!parent || !points.has(parent) || args.length === 3) required ??= n;
    }
  }
  const recurrences = recurrencePlans(statements, facts, points, outputs);
  const modelHelpers = solverHelpers(statements, facts, points);
  for (const [call, { args, order }] of points) {
    if (recurrences.points.has(call) || modelHelpers.has(call)) continue;
    const target = args[0];
    const stored = !!symbol(target);
    // A replacement call on a stored formula is not a passive read.
    // The rule emitter checks its body and arguments before emitting it.
    const computed =
      stored && args.some((x, i) => i > 0 && typeof op(x) === 'number');
    if (!computed && outputs.has(call)) continue;
    const def = stored && facts.definition(id(target));
    const init = def && initializer(def);
    // Indexed samples and closed sums have dedicated model checks.
    const sum =
      init && op(init) === 'Simplify' && op(operands(init)[0]) === 'Sum';
    const model = !stored || !order.length || sum;
    if (!computed && !inspected(call, model ? 'model' : 'point')) continue;
    points.delete(call);
    required ??= call;
  }
  // A real annotation alone also admits an exact Core value. Use the
  // same boundary for a comparison and a numerical slice. Only direct
  // callers can establish the representation of a parameter.
  const inputs = new Map<number, boolean>();
  function native(x: Node) {
    if (machineOperand(x)) return true;
    const i = id(x);
    if (!symbol(x) || syntax.has(i)) return false;
    if (facts.bindings[i]?.form === 'loop') return facts.integerExpression(x);
    if (!facts.scalarInput(i)) return false;
    if (!inputs.has(i))
      inputs.set(
        i,
        facts.parameterSources(i)?.args.every(machineOperand) ?? false
      );
    return inputs.get(i)!;
  }
  if (points.size) required ??= fixedPoint;
  if (!required)
    return { points, native, outputs, recurrences, modelHelpers, integrals };
  for (const n of modelHelpers.keys()) points.delete(n);
  const comparison = (x: Node) => scalar.has(x) && operands(x).every(native);
  // Decline a directly returned quotation or an open release. Other
  // results cross the same checked boundary as propositions. An unrelated
  // open quotation says nothing about the value being released.
  const release = op(last) === 'ReleaseHold';
  const target = release ? operands(last)[0] : last;
  const def = symbol(target) && facts.definition(id(target));
  const result = (def && initializer(def)) || target;
  // A returned function could reveal a private value on a later call.
  // Decline visible escapes before any earlier effects run.
  function exportsFunction(n: Node): boolean {
    if (symbol(n)) return facts.bindings[id(n)]?.form === 'function';
    return (
      ['List', 'Tuple', 'Dictionary', 'KeyValuePair'].includes(operator(n)) &&
      operands(n).some(exportsFunction)
    );
  }
  if (
    release
      ? open.has(result)
      : op(result) === 'Hold' || exportsFunction(result)
  )
    throw new UnsupportedProgram(
      last,
      'Expected an observation of the symbolic value.'
    );
  const math = new Set([
    ...mathHeads,
    ...'Cot Csc Sec Factor Together Cancel PartialFraction Numerator Denominator TrigExpand TrigReduce D NIntegrate N Sum Product'.split(
      ' '
    ),
  ]);
  for (const { kind, name } of facts.bindings)
    if (kind === 'library' && symbolicOperation(engine, name)) math.add(name);
  return {
    points,
    integrals,
    modelHelpers,
    native,
    outputs,
    recurrences,
    rewrite: {
      held,
      syntax,
      inert,
      scoped,
      quoted,
      comparison,
      math,
      integrals,
      required,
    },
  };
}

const predicate = new Set(
  'Less Greater LessEqual GreaterEqual Equal And Or Not MatchesType TypeFrom'.split(
    ' '
  )
);
const names = new Set(
  'Symbol Integer Rational Real Add Multiply Power Divide Hold ExponentialE Pi'.split(
    ' '
  )
);
const quote = JSON.stringify;
export function rewriteEmitter(
  plan: NonNullable<ReturnType<typeof rewritePlan>['rewrite']>,
  facts: KernelFacts,
  relations: ReadonlyMap<string, string>
) {
  const { id, op, bindings } = facts;
  const { math } = plan;
  const fail = (n: Node): never => {
    throw new UnsupportedProgram(n, 'Unsupported quoted expression.');
  };
  const call = (name: string, ...args: string[]) =>
    'R.sym.' + name + '(' + args.join(',') + ')';
  const raw = (head: string, args: string[]) =>
    call('raw', quote(head), ...args);
  function inert(n: Node) {
    return plan.inert.has(id(n)) || bindings[id(n)]?.kind === 'unresolved';
  }
  // These are reads of lexical thunks, not injected Core calls.
  function readHeld(n: Node, env: ReadonlyMap<string | number, string>) {
    if (!plan.syntax.size) return;
    if (symbol(n) && plan.syntax.has(id(n))) return env.get(id(n)) + '.read()';
    const args = operands(n);
    const [a] = args;
    if (op(n) === 'Head' && plan.syntax.has(id(a)))
      return env.get(id(a)) + '.head()';
    if (op(n) === 'List' && args.length === 1 && op(a) === 'Tail') {
      const [target] = operands(a);
      if (plan.syntax.has(id(target))) return env.get(id(target)) + '.tail()';
    }
  }
  function emit(
    n: Node,
    read: (x: Node) => string,
    pattern = false,
    env?: ReadonlyMap<string | number, string>
  ): string | undefined {
    const h = op(n),
      args = operands(n),
      [a, b] = args;
    const name = symbol(n);
    if (pattern) return data(n, 'pattern');
    if (plan.comparison(n)) return;
    function resolve(head: string, target: string, ...args: string[]) {
      const entries: string[] = [];
      for (const [k, v] of env ?? []) {
        if (typeof k !== 'string' || !plan.quoted.has(k)) continue;
        const held = Array.from(plan.syntax).some((i) => env?.get(i) === v);
        entries.push('[' + quote(k) + ']:()=>' + v + (held ? '.read()' : ''));
      }
      return call(
        'resolve',
        quote(head),
        '{' + entries.join(',') + '}',
        target,
        ...args
      );
    }
    if (name) {
      if (
        bindings[id(n)]?.form === 'parameter' &&
        operator(bindings[id(n)].owner) === 'Program'
      )
        return call('name', quote(name));
      if (
        inert(n) ||
        ((names.has(name) || math.has(name)) &&
          bindings[id(n)]?.kind === 'library')
      )
        return call('name', quote(name));
      return;
    }
    if (!operator(n)) return;
    if (typeof h === 'number' && !inert(n)) return;
    // Only data constructors, mathematical heads and closed guard
    // predicates enter quotations. Lexical escapes run in generated code.
    function data(
      x: Node,
      mode:
        'syntax' | 'rule' | 'guard' | 'pattern' | 'nested' | 'view' = 'syntax',
      bound: readonly Node[] = []
    ): string {
      const head = operator(x),
        v = symbol(x),
        xs = operands(x);
      if (!head) {
        if (v) {
          if (
            (mode === 'rule' || mode === 'guard') &&
            !v.startsWith('_') &&
            !bound.some((y) => symbol(y) === v) &&
            bindings[id(x)] &&
            ['program', 'local'].includes(bindings[id(x)].kind)
          ) {
            if (mode === 'guard' && facts.writeCount(id(x))) return fail(x);
            return read(x);
          }
          return call('name', quote(v));
        }
        if (machineValue(x) !== null || stringValue(x) !== null) return read(x);
        return fail(x);
      }
      if (typeof op(x) === 'number' && !inert(x)) return fail(x);
      // A named source of a quoted map must be a collection. A scalar
      // formula can also carry an unevaluated Core expression.
      if (
        mode === 'view' &&
        head === 'Map' &&
        symbol(xs[1]) &&
        !facts.collection(xs[1])
      )
        return fail(x);
      if (head === 'Hold')
        return raw(
          head,
          xs.map((y) => data(y, 'nested'))
        );
      if (head === 'Function' && mode === 'guard') bound = xs.slice(1);
      if (head === 'ReleaseHold' && mode === 'syntax')
        return raw(head, [read(xs[0])]);
      if (
        head === 'Evaluate' &&
        mode !== 'guard' &&
        mode !== 'nested' &&
        xs.length === 1
      ) {
        if (view(xs[0])) return raw(head, [data(xs[0], 'view')]);
        return read(xs[0]);
      }
      if (head === 'Pin' && mode === 'pattern') return read(xs[0]);
      if (
        !math.has(head) &&
        !predicate.has(head) &&
        !inert(x) &&
        !['List', 'Hold', 'ReleaseHold', 'Tuple', 'Element'].includes(head) &&
        !(mode === 'nested' && head === 'Evaluate') &&
        !(
          (mode === 'guard' || mode === 'view') &&
          [
            'Function',
            'Rule',
            'ReplaceAll',
            'Evaluate',
            'Map',
            'Comprehension',
          ].includes(head)
        )
      )
        return fail(x);
      return raw(
        head,
        xs.map((y) => data(y, mode, bound))
      );
    }
    const run = (head: string, ...values: string[]) =>
      call('run', quote(head), ...values);
    if (inert(n)) return raw(operator(n), args.map(read));
    if (typeof h !== 'string') return;
    if (h === 'Head' && operator(a)) return call('name', quote(operator(a)));
    if (h === 'Head') return call('Head', read(a));
    if (h === 'List' && args.length === 1 && op(a) === 'Tail')
      return call('Tail', read(operands(a)[0]));
    // Only the enclosing singleton list above consumes a sequence.
    // The ordinary machine Tail service accepts propositional forms.
    if (h === 'Tail') return fail(n);
    if (h === 'Apply')
      return call(
        'Apply',
        ...args.map((x) =>
          op(x) === 'Spread' ? '...' + read(operands(x)[0]) : read(x)
        )
      );
    if (h === 'Rule') {
      if (args.length < 2 || args.length > 3) return fail(n);
      // A lexical call in a replacement may be evaluated once only
      // when its arguments and the entire body are pure.
      let rhs: string;
      if (operator(b) && typeof op(b) === 'number' && !inert(b)) {
        const def = facts.definition(id(b));
        const fn =
          def &&
          (operator(def) === 'DefineFunction'
            ? operands(def)[1]
            : initializer(def));
        function pure(x: Node): boolean {
          return (
            !operator(x) ||
            ((math.has(operator(x)) || op(x) === 'If') &&
              typeof op(x) === 'string' &&
              operands(x).every(pure))
          );
        }
        if (
          !fn ||
          operator(fn) !== 'Function' ||
          facts.writeCount(id(b)) ||
          !pure(operands(fn)[0]) ||
          !operands(b).every(pure)
        )
          return fail(b);
        rhs = read(b);
      } else rhs = op(b) === 'At' ? read(b) : data(b, 'rule');
      return run(
        h,
        data(a),
        rhs,
        ...args.slice(2).map((x) => data(x, 'guard'))
      );
    }
    if (h === 'ReplaceAll') {
      const rules = args.slice(1).map(read);
      const target = valueTarget(a, facts);
      return target === undefined
        ? resolve(h, data(a), ...rules)
        : run(h, read(target), ...rules);
    }
    if (h === 'IsSame' || h === 'Hold')
      return run(h, ...args.map((x) => data(x)));
    if (h === 'FixedPoint')
      return run(h, data(a, 'guard'), ...args.slice(1).map(read));
    if (h === 'Assume') return run(h, data(a));
    if (h === 'Simplify' && args.length === 2)
      return run(h, data(a, 'rule'), data(b));
    if (h === 'Solve') return run(h, data(a, 'rule'), read(b));
    // The tuple in a definite integral is a binding clause.
    // Keep the variable as syntax and read the bounds in the caller.
    if (
      (h === 'NIntegrate' && args.length === 2 && op(b) === 'Tuple') ||
      plan.integrals.has(n)
    ) {
      const integral = plan.integrals.get(n);
      if (integral) return call('constant', quote(integral.exact));
      const [variable, ...bounds] = operands(b);
      if (bounds.length !== 2) return fail(b);
      if (h === 'Integrate' && !plan.scoped.size) {
        // The live entry proves a stored operand. Keep the read even
        // for a constant: a helper can run before its declaration.
        const input = valueTarget(a, facts)!;
        const prepared = closedIntegral(n, facts, input);
        if (prepared) {
          const value = call('constant', quote(prepared.exact));
          return '(' + read(input) + ',' + value + ')';
        }
      }
      return run(
        h,
        read(a),
        raw('Tuple', [data(variable), ...bounds.map(read)])
      );
    }
    if (h === 'Evaluate') return read(a);
    if (h === 'MatchesType' && op(b) === 'TypeFrom')
      return call('type', read(a), quote(stringValue(operands(b)[0])!));
    if ((h === 'Same' || h === 'Equal') && args.length === 2)
      return call('compare', quote(h), ...args.map(read));
    if (h === 'Same' || relations.has(h)) return run(h, ...args.map(read));
    if (h === 'ReleaseHold') return resolve(h, read(a));
    if (math.has(h)) return run(h, ...args.map(read));
    return;
  }
  // Compile a second, non-evaluating read only where the function
  // inspects a held argument. Ordinary reads still evaluate on demand.
  function argument(param: Node, x: Node, read: (n: Node) => string) {
    const code = read(x);
    const uses = facts
      .matched(id(param))
      .map((y) => op(facts.parents.get(y) ?? ''));
    const tail = uses.includes('Tail');
    let inspection = '';
    if (tail || uses.includes('Head')) {
      if (operator(x) && !math.has(operator(x)) && !inert(x)) {
        if (tail) return fail(x);
        inspection = ',head:()=>' + call('name', quote(operator(x)));
      } else {
        const data = operator(x)
          ? call('canonical', emit(x, read, true)!)
          : code;
        inspection = ',head:()=>' + call('Head', data);
        if (tail) inspection += ',tail:()=>' + call('Tail', data);
      }
    }
    return '{read:()=>' + code + inspection + '}';
  }
  return { readHeld, emit, argument };
}
