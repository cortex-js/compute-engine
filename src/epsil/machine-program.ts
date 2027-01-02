/** Structured closed programs. Names become lexical slots, types become
 * constructor layouts, and numerical operations use the shared target.
 * Only compiler-owned identifiers and quoted data enter generated code. */
import { machineLogic } from './machine-logic.js';
import { rewriteEmitter } from './machine-rewrite.js';
import { symbolicProvider } from './machine-symbolic.js';
import { boundedReduction, prefixPlans, prefixes } from './machine-prefix.js';
import type { ScalarCatalog } from './machine-catalog.js';
import {
  closedIntegral,
  prepareCoreCalls,
  type EquationServices,
} from './machine-core-calls.js';
import { integerLiteral } from './machine-kernels.js';
import { parameterName, valueOperands } from './machine-errors.js';
import { initializer } from './machine-facts.js';
import { machineTensors } from './machine-tensors.js';
import { ComputeEngine, isFunction, isNumber } from '../compute-engine.js';
import { relations, type verifyMachinePlan } from './machine-plan.js';
import {
  arrayCellType,
  arrayStorageKind,
} from '../common/type/array-storage.js';
import { machineStores } from './machine-stores.js';
import { typeToString } from '../common/type/serialize.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operator,
  operands,
  symbol,
  stringValue,
} from '../math-json/utils.js';
import { machineMath, mathHeads } from './machine-math.js';
import type { Slice } from './machine-formulas.js';
import type { WordPlan } from './machine-words.js';
import type { HostPlan } from './machine-host.js';
import { numericalSlice } from './machine-slices.js';
import { serviceSelection } from './machine-services.js';
import { machineSelection } from './machine-selection.js';
import { machineRandom } from './machine-random.js';
import {
  prepareSolverCall,
  type prepareMachineSolver,
} from './machine-solver.js';
import { plainResult } from './machine-lists.js';
import { machineRuntime } from './machine-runtime.js';

import { lowerPattern, UnsupportedProgram } from './machine-patterns.js';
import { shadowsLibraryName } from '../compute-engine/library-shadowing.js';
import {
  flattenUnitFactors,
  getExpressionDimension,
  getExpressionScale,
  getUnitScale,
  isDimensionless,
  isTemperatureInterval,
  parseUnitDSL,
  type UnitExpression,
} from '../compute-engine/numerics/unit-data.js';
import { isTemperatureReading } from '../compute-engine/library/quantity-arithmetic.js';
export { UnsupportedProgram };

type Scope = Map<string | number, string>;
const quote = (s: string) => JSON.stringify(s);
const constants = new Map(
  Object.entries({
    True: 'true',
    False: 'false',
    Pi: 'Math.PI',
    i: 'R.imaginary()',
    ExponentialE: 'Math.E',
    e: 'Math.E',
    Nothing: 'null',
    NaN: 'NaN',
    infinity: 'Infinity',
    PositiveInfinity: 'Infinity',
    NegativeInfinity: '-Infinity',
    Missing: 'undefined',
    EmptySet: 'R.Set()',
  })
);

export function lowerMachineProgram(
  names: string[],
  plan: ReturnType<typeof verifyMachinePlan>,
  host?: HostPlan,
  words?: WordPlan,
  inspect = false,
  catalog?: ScalarCatalog
) {
  const { statements, sites, key, layouts, symbolic, distinguishCharacters } =
    plan;
  const { canBeError } = plan.errors;
  let scratch: ComputeEngine | undefined;
  const engine = () =>
    (scratch ??=
      catalog?.engine() ?? new ComputeEngine({ precision: 'machine' }));
  const math: ReturnType<typeof machineMath> = Object.create(null);
  const solvers: ReturnType<typeof prepareMachineSolver>[] = [];
  const { tolerance } = plan;
  const runtime = machineRuntime(math, distinguishCharacters, tolerance);
  const selection = inspect ? machineSelection() : undefined;
  const { reference, helper, required, tensorOps, link, scalarSites } =
    serviceSelection(plan.calls, selection);
  const globals: Scope = new Map();
  let next = 0;
  const sequences = new Set<string>();
  const fresh = () => 's' + next++;
  const fail = (node: Node, reason?: string): never => {
    throw new UnsupportedProgram(node, reason);
  };
  const id = (node: Node) => symbol(node) || fail(node);
  // The text of an array shows the type of its cells, which the interpreter
  // reads from the static type of the call of `arrayFrom`.
  const needsRangeText = [...plan.calls.values()].some(({ name }) =>
    ['String', 'Counts', 'GroupBy'].includes(name)
  );
  const writesText = plan.logSites.size > 0 || needsRangeText;
  const unknownCells = (node: Node) => {
    if (plan.errors.storesErrors)
      fail(
        node,
        'Cannot determine whether the array can store an error. Supply its cell type.'
      );
    return (
      writesText &&
      fail(
        node,
        'Cannot tell the type of the cells, which the text of an array shows. ' +
          'Write it as the second argument: `arrayFrom(_, "number")`.'
      )
    );
  };
  const prelude: string[] = [];
  const { formulas, analytic } = plan;
  const materialized = formulas.materialized;
  if (host && materialized) fail(materialized.firstInput);
  const rewrite =
    formulas.rewrite &&
    rewriteEmitter(formulas.rewrite, plan.kernels, relations);
  if (formulas.rewrite && (host || names.length))
    fail(
      formulas.rewrite.required,
      'An exact symbolic result requires a standalone program without external inputs or a host target.'
    );
  const core = host
    ? undefined
    : prepareCoreCalls(
        plan.kernels,
        engine,
        formulas.closedIntegrals,
        materialized?.equations,
        rewrite ? formulas.outputs : undefined
      );
  if (analytic.sites.size) {
    if (host) fail(analytic.sites.keys().next().value!);
    prelude.push('const derivatives=[' + analytic.kernels.join(',') + '];');
  }
  // An input used only as a held binder can have no external read site.
  for (const root of formulas.recurrences.kernels.keys())
    if (
      host ||
      operands(root)
        .slice(1)
        .some((x) => names.includes(id(x)))
    )
      fail(root);
  if (formulas.kernels.length)
    prelude.push('const formula=[' + formulas.kernels.join(',') + '];');
  function formula(slice: Slice, bound = ''): string {
    if (Array.isArray(slice))
      return '[' + slice.map((s) => formula(s, bound)).join(',') + ']';
    return typeof slice === 'number'
      ? String(slice)
      : 'formula[' + slice.kernel + ']' + bound;
  }
  for (const name of names) {
    const local = fresh();
    globals.set(name, local);
    for (const binding of plan.bindings)
      if (binding.kind === 'external' && binding.name === name)
        globals.set(binding.index, local);
    prelude.push('const ' + local + ' = _[' + quote(name) + '];');
  }
  for (const [tag, { kind, fields }] of layouts) {
    const slot = fresh();
    globals.set(tag, slot);
    prelude.push(
      'const ' +
        slot +
        ' = R.construct(' +
        quote(kind) +
        ',' +
        quote(tag) +
        ',' +
        JSON.stringify(fields) +
        ');'
    );
  }

  const dispatch = new Map<string, string>();
  for (const name of plan.methods.keys()) dispatch.set(name, fresh());

  function predicate(node: Node, value: string) {
    const { name, negate, tag, tags, literal } =
      plan.predicates.get(node) ?? fail(node);
    if (literal !== undefined) return '(' + value + '===' + literal + ')';
    const test = 'R.' + name + '(' + value + ')';
    if (tags) return JSON.stringify(tags) + '.includes(' + test + ')';
    return tag
      ? '(' + test + '===' + quote(tag) + ')'
      : (negate ? '!' : '') + test;
  }

  function methodBodies(env: Scope) {
    const code: string[] = [];
    for (const [name, cases] of plan.methods) {
      const arms: string[] = [];
      for (const body of cases.values()) {
        const test = predicate(body, 'x');
        const method = fresh();
        code.push(fn(body, env, method));
        arms.push('if(' + test + ')return ' + method + '(x,...args);');
      }
      code.push(
        'function ' +
          dispatch.get(name) +
          '(x,...args){' +
          arms.join('') +
          'throw TypeError("No matching receiver");}'
      );
    }
    return code;
  }

  function staticUnit(n: Node, env?: Scope): UnitExpression | undefined {
    const name = symbol(n);
    if (name)
      return !env?.has(key(n, name)) && getUnitScale(name) != null
        ? name
        : undefined;
    const head = operator(n);
    if (env && !plan.kernels.library(n)) return;
    const args = operands(n);
    if (args.length !== 2 || !['Divide', 'Multiply', 'Power'].includes(head))
      return;
    const a = staticUnit(args[0], env);
    if (head === 'Power') {
      const power = machineValue(args[1]);
      return a && Number.isSafeInteger(power) ? ['Power', a, power] : undefined;
    }
    const b = staticUnit(args[1], env);
    if (head === 'Divide' && machineValue(args[0]) === 1 && b)
      return ['Power', b, -1];
    return a && b ? [head, a, b] : undefined;
  }

  function resolve(node: Node, name: string, env: Scope): string {
    const binding = key(node, name);
    if (typeof binding === 'number') return env.get(binding) ?? fail(node);
    const local = env.get(binding) ?? dispatch.get(name);
    if (local) return local;
    const constant = constants.get(name);
    if (constant) {
      if (
        host &&
        (['i', 'EmptySet'].includes(name) ||
          ((host.prelude || host.scalar) &&
            (name === 'Nothing' || name === 'Missing')))
      )
        return fail(node, 'Expected a scalar host constant.');
      return constant;
    }
    if (plan.calls.has(node)) {
      if (host && plan.calls.get(node)?.numeric) return fail(node);
      // Host results, observations and snapshots cannot carry live functions.
      if (host && !operator(node))
        return fail(node, 'A runtime function cannot escape the activation.');
      if (name === 'ArrayFrom' && !operator(node)) unknownCells(node);
      return reference(node);
    }
    if (
      symbolic &&
      !operator(node) &&
      plan.propositions.has(plan.references.get(node) ?? -1)
    )
      return 'R.Symbol(' + quote(name) + ')';
    if (
      !host &&
      symbol(node) &&
      plan.bindings[plan.references.get(node) ?? -1]?.kind === 'library'
    ) {
      const def = engine().lookupDefinition(name);
      if (
        def &&
        'value' in def &&
        def.value?.isConstant &&
        !shadowsLibraryName(engine(), name)
      ) {
        const value = engine().symbol(name).evaluate();
        if (
          isFunction(value, 'Quantity') &&
          isNumber(value.op1) &&
          value.op1.im === 0 &&
          Number.isFinite(value.op1.re)
        ) {
          const unit = staticUnit(value.op2.json) ?? fail(node);
          selection?.record(node, 'prepared-core');
          return (
            'R.quantity(' + value.op1.re + ',' + JSON.stringify(unit) + ')'
          );
        }
      }
    }
    return fail(node, 'Unresolved machine binding `' + name + '`.');
  }

  function pattern(node: Node, env: Scope, bind: boolean): string {
    const args = operands(node);
    switch (operator(node)) {
      case 'Typed':
        if (stringValue(args[1])?.includes('broadcastable')) return fail(node);
        return pattern(args[0], env, bind);
      case 'Tuple':
      case 'List': {
        // A discarded position has no binding. Leave a hole in the
        // destructuring pattern without installing a lexical name for it.
        const items = args.map((n) =>
          symbol(n) === '_' && !plan.references.has(n)
            ? ''
            : pattern(n, env, bind)
        );
        return '[' + items.join(',') + ']';
      }
      case 'Spread':
        return '...' + pattern(args[0], env, bind);
      case 'Optional': {
        const value = expr(args[1], env);
        return pattern(args[0], env, bind) + '=' + value;
      }
      case 'Field':
        if (!bind) return field(node, env);
    }
    const name = id(node);
    if (!bind) return env.get(key(node, name)) ?? fail(node);
    const local = fresh();
    env.set(name, local);
    env.set(key(node, name), local);
    return local;
  }

  /** The quoted name of the field that a `Field` node reads or writes. */
  function fieldKey(node: Node): string {
    const name = stringValue(operands(node)[1]);
    if (!name || Object.hasOwn(Object.prototype, name) || name === 'prototype')
      return fail(node);
    return quote(name);
  }

  function field(node: Node, env: Scope): string {
    const key = fieldKey(node);
    return '(' + expr(operands(node)[0], env) + ')[' + key + ']';
  }

  function hasPlaceholder(n: Node): boolean {
    if (symbol(n) === '_') return true;
    return (
      !['Function', 'MatchCase', 'Pipe'].includes(operator(n)) &&
      operands(n).some(hasPlaceholder)
    );
  }

  function fn(node: Node, env: Scope, name = ''): string {
    if (operator(node) !== 'Function') return fail(node);
    const [body, ...params] = operands(node);
    // An explicitly empty parameter list has a synthetic signature.
    if (params.length === 1 && stringValue(params[0]) === '() -> unknown')
      params.pop();
    for (const index of plan.captures.get(node) ?? []) {
      // A closed integral or equation binds its own dummy variable.
      if (formulas.integrals.dummies.has(index) || core?.dummies.has(index))
        continue;
      const binding = plan.bindings[index];
      if (
        rewrite &&
        binding.form === 'parameter' &&
        operator(binding.owner) === 'Program'
      )
        continue;
      if (
        !env.has(index) &&
        !(binding.form === 'type' && env.has(binding.name))
      )
        fail(node, 'Missing capture of `' + binding.name + '`.');
    }
    const local = new Map(env);
    // The parameters that receive a whole argument.
    const received: string[] = [];
    const args = params.map((p) => {
      const formal = plan.erased.get(p) ?? p;
      const value = pattern(formal, local, true);
      const isRest = operator(formal) === 'Spread';
      const target = parameterName(isRest ? operands(formal)[0] : formal);
      if (target) {
        const name = pattern(target, local, false);
        received.push(isRest ? 'R.firstError(' + name + ')' : name);
      }
      const derivative = analytic.parameters.get(
        operator(formal) === 'Typed' ? operands(formal)[0] : formal
      );
      return derivative ? '[' + value + ',' + derivative + ']' : value;
    });
    if (!params.length && hasPlaceholder(body)) {
      const implicit = fresh();
      local.set('_', implicit);
      args.push(implicit);
      received.push(implicit);
    }
    // The call of a callback with an argument that is an error has that value.
    const tests = plan.errors.receivesError(node)
      ? received.map((x) => guard(x, 'return ')).join('')
      : '';
    const value = operator(body) === 'Typed' ? operands(body)[0] : body;
    const slice = operator(value) === 'Block' && numerical(value, local);
    const guarded =
      !host &&
      params.length &&
      operator(value) !== 'Block' &&
      !words?.parents.has(value)
        ? numericalSlice(engine, plan, value, local, host, selection, node)
        : undefined;
    const code = slice
      ? 'return ' + slice + ';'
      : operator(value) === 'Block'
        ? block(operands(value), local, true)
        : (guarded ?? '') + 'return ' + expr(value, local) + ';';
    const bodyCode = host?.calls
      ? 'H.enter(' +
        host.id(node, 'call') +
        ');try{' +
        tests +
        code +
        '}finally{H.leave();}'
      : tests + code;
    const scoped = formulas.rewrite?.scoped.has(node)
      ? 'return R.sym.scope(()=>{' + bodyCode + '});'
      : bodyCode;
    return 'function ' + name + '(' + args.join(',') + '){' + scoped + '}';
  }

  function concreteTruth(x: Node) {
    const op = plan.kernels.op(x);
    return (
      op === 'IsTrue' ||
      op === 'IsMissing' ||
      op === 'IsError' ||
      (formulas.rewrite?.comparison(x) ?? sites.scalar.has(x)) ||
      symbol(x) === 'True' ||
      symbol(x) === 'False'
    );
  }

  function condition(node: Node, env: Scope) {
    const code = expr(node, env);
    // An untyped parameter can receive a list even if the body alone
    // infers boolean for a comparison. Only omit the check for a known
    // scalar operation or a condition already lowered here.
    const head = operator(node);
    if (
      !canBeError(node) &&
      !env.has(key(node, head)) &&
      ((!symbolic && !rewrite && (head === 'And' || head === 'Or')) ||
        concreteTruth(node))
    )
      return code;
    return 'R.condition(' + code + ')';
  }

  function iterate(node: Node, env: Scope, build: boolean): string {
    const [body, ...clauses] = operands(node);
    const local = new Map(env);
    const out = fresh();
    const tick = host?.loops ? 'H.tick(' + host.id(node, 'loop') + ');' : '';
    let code = build ? 'const ' + out + '=[];' : '';
    let closing = '';
    for (const c of clauses) {
      if (operator(c) !== 'Element') return fail(c);
      const [binding, collection, ...conditions] = operands(c);
      if (host) {
        // Evaluate bounds once. A large range must not allocate a list
        // before the first budget check.
        const bounds = operands(collection).map((x) => expr(x, local));
        const start = fresh(),
          end = fresh(),
          step = fresh(),
          count = fresh(),
          i = fresh();
        const site = host.id(node, 'loop');
        const variable = pattern(binding, local, true);
        code +=
          `const ${start}=${bounds[0]},${end}=${bounds[1]},${step}=${bounds[2]},` +
          `${count}=H.count(${site},${start},${end},${step});` +
          `for(let ${i}=0;${i}<${count};${i}++){${tick}` +
          `const ${variable}=${start}+${i}*${step};`;
      } else {
        let source = expr(collection, local);
        if (canBeError(collection)) {
          const domain = fresh();
          code += `{const ${domain}=${source};`;
          code += guard(domain, build ? 'return ' : leave);
          source = domain;
          closing += '}';
        }
        code +=
          'for(const ' +
          pattern(binding, local, true) +
          ' of R.items(' +
          source +
          ')){';
      }
      closing += '}';
      for (const guard of conditions)
        code += 'if(!(' + condition(guard, local) + '))continue;';
    }
    if (build) {
      if (!clauses.length) return fail(node);
      code += out + '.push(' + expr(body, local) + ');' + closing;
      return '(()=>{' + code + 'return ' + out + ';})()';
    }
    if (!clauses.length) {
      // The initial guarded break of a while loop is a test, not a pass.
      if (tick) {
        const [guard, step, ...rest] = operands(body);
        if (
          operator(body) !== 'Block' ||
          operator(guard) !== 'If' ||
          operator(operands(guard)[1]) !== 'Break' ||
          !step ||
          rest.length
        )
          return fail(node);
        return (
          'while(true){' +
          statement(guard, local, false) +
          tick +
          statement(step, local, false) +
          '}'
        );
      }
      code += 'while(true){';
      closing = '}';
    }
    return code + statement(body, local, false) + closing;
  }

  function match(node: Node, env: Scope, asStatement = false): string {
    const [subject, ...cases] = operands(node);
    const v = fresh();
    let code = asStatement
      ? '{const ' + v + '=' + expr(subject, env) + ';'
      : '((' + v + ')=>{';
    const captures =
      rewrite || materialized?.patterns.size ? fresh() : undefined;
    if (captures) code += 'let ' + captures + ';';
    for (const c of cases) {
      if (operator(c) !== 'MatchCase') return fail(c);
      const [pattern, ...parts] = operands(c);
      // Each matching alternative runs its guard in source order.
      const arms =
        operator(pattern) === 'Alternatives' && (parts.length === 2 || rewrite)
          ? operands(pattern)
          : [pattern];
      for (const p of arms) {
        const local = new Map(env);
        let conditions: string[];
        const quoted =
          rewrite &&
          operator(p) &&
          !['List', 'Tuple', 'Pin', 'Range'].includes(operator(p));
        if (captures && (quoted || materialized?.patterns.has(p))) {
          const bind = (part: Node) => {
            const k = symbol(part);
            if (k?.startsWith('_')) {
              const name = k.replace(/^_+/, '');
              const ref = captures + '[' + quote(k) + ']';
              if (name) {
                if (quoted && k.startsWith('__'))
                  fail(part, 'Cannot export a named sequence capture.');
                local.set(key(part, name), ref);
                if (quoted) local.set(name, ref);
              }
            }
            operands(part).forEach(bind);
          };
          bind(p);
          const data = quoted
            ? rewrite.emit(p, (x) => expr(x, env), true)
            : JSON.stringify([operator(p), ...operands(p).map(symbol)]);
          conditions = [
            '(' + captures + '=R.sym.match(' + v + ',' + data + '))!==null',
          ];
        } else
          conditions = lowerPattern(
            p,
            v,
            local,
            sequences,
            layouts,
            (n) => expr(n, env),
            key
          );
        if (parts.length === 2)
          conditions.push('(' + expr(parts[0], local) + ')===true');
        code += 'if(' + (conditions.join('&&') || 'true') + ')';
        const result = parts.at(-1)!;
        code += asStatement
          ? '{' + statement(result, local, false) + '}else '
          : 'return ' + expr(result, local) + ';';
      }
    }
    if (asStatement) return code + '{throw Error("No matching case");}}';
    return (
      code + 'throw Error("No matching case");})(' + expr(subject, env) + ')'
    );
  }

  const streams = prefixPlans(statements, plan.kernels);
  function stream(x: Node, env: Scope): string | undefined {
    const { op } = plan.kernels;
    const head = op(x);
    const args = operands(x);
    const [a, b, step] = args;
    const read = (n: Node) => expr(n, env);
    if (streams.range(x))
      return '()=>R.integers(' + read(a) + ',' + read(step) + ')';
    if (streams.comprehension(x)) {
      streams.closed(x);
      const [binder, domain, ...guards] = operands(b);
      const local = new Map(env);
      const item = pattern(binder, local, true);
      return (
        'function*(){for(const ' +
        item +
        ' of (' +
        stream(domain, env) +
        ')()){' +
        guards
          .map((g) => 'if(!(' + condition(g, local) + '))continue;')
          .join('') +
        'yield ' +
        expr(a, local) +
        ';}}'
      );
    }
    if (head === 'Iterate' && args.length === 2)
      return 'R.successive(' + read(a) + ',' + read(b) + ')';
    if (
      args.length === 2 &&
      (head === 'Filter' || head === 'Map' || head === 'DropWhile')
    ) {
      const source = stream(head === 'Map' ? b : a, env);
      if (source) {
        const fn = head === 'Map' ? a : b;
        streams.closed(fn);
        return (
          '()=>R.transform(' + source + ',' + quote(head) + ',' + read(fn) + ')'
        );
      }
    }
    if (symbol(x) && streams.named.has(plan.kernels.id(x))) return read(x);
    return undefined;
  }

  // The operands that a test already computed, with their variables.
  const computed = new Map<Node, string>();

  // A closed scalar with only direct prints and numerical exits needs
  // two observations. Keep each slot read in place, even in a helper
  // that might run before its declaration.
  const projections = new Map<Node, string>();
  function project(decl: Node, env: Scope) {
    const facts = plan.kernels;
    const exact = formulas.rewrite;
    if (!exact || exact.scoped.size || operands(decl).length !== 2) return;
    const init = initializer(decl);
    if (!init || !exact.integrals.has(init)) return;
    const name = operands(decl)[0];
    const spelling = symbol(name);
    if (!spelling || exact.quoted.has(spelling) || !facts.immutable(name))
      return;
    const uses = facts.completeUses(name);
    if (!uses?.length) return;
    const prints: Node[] = [];
    const numbers: Node[] = [];
    for (const use of uses) {
      if (!symbol(use)) return;
      if (formulas.outputs.has(use)) continue;
      const parent = facts.parents.get(use);
      if (!parent) return;
      if (facts.op(parent) === 'Print') prints.push(use);
      else if (
        facts.op(parent) === 'N' &&
        operands(parent).length === 1 &&
        formulas.outputs.has(parent)
      )
        numbers.push(parent);
      else return;
    }
    if (!prints.length) return;
    let result = exact.integrals.get(init);
    let input: string | undefined;
    if (!result) {
      const operand = operands(init)[0];
      const source = facts.explicit(operand) ?? operand;
      const def = facts.definition(facts.id(source));
      if (!def || exact.quoted.has(symbol(source)!)) return;
      const reads = facts.completeUses(operands(def)[0]);
      if (reads?.length !== 1 || reads[0] !== source) return;
      input = env.get(facts.id(source));
      if (!input) return;
      result = closedIntegral(init, facts, source);
      if (!result) return;
      // This pure declaration has no reader left except the slot check.
      projections.set(initializer(def)!, 'null');
    }
    const text = quote(runtime.line(symbolicProvider().constant(result.exact)));
    const slot = resolve(name, spelling, env);
    selection?.record(init, 'prepared-core');
    const value = Object.is(result.value, -0) ? '-0' : String(result.value);
    projections.set(init, input ? '(' + input + ',' + value + ')' : value);
    for (const x of prints)
      projections.set(x, '(' + slot + ',' + text + ')');
    for (const n of numbers) projections.set(n, slot);
  }

  /** Whether the operand `x` of `n` is an unbounded sequence, which has no
   * value: `n` computes only the elements that it reads. */
  const isUnbounded = (n: Node, x: Node, env: Scope): boolean =>
    ['Take', 'TakeWhile', 'First', 'Pipe'].includes(operator(n)) &&
    (plan.kernels.op(x) === 'Cycle' || stream(x, env) !== undefined);

  /** Whether the test of the operands of `n` computes `x` before the call. */
  function isComputedFirst(n: Node, x: Node, env: Scope): boolean {
    // A count that can fail must not force the held element.
    if (plan.kernels.op(n) === 'Repeat' && operands(n)[0] === x) return false;
    if (operator(x) === 'Function') return false;
    if (symbol(x) === '_') return true;
    const index = plan.references.get(x);
    if (symbol(x))
      return index !== undefined && plan.bindings[index].kind !== 'library';
    return !!operator(x) && !isUnbounded(n, x, env);
  }

  /** The code of a call whose value is the first operand that is an error.
   * The call runs when no operand is one. */
  function testedCall(
    node: Node,
    env: Scope,
    given: readonly Node[],
    tested: readonly Node[],
    call: () => string
  ): string {
    const names: string[] = [];
    const values: string[] = [];
    const tests: string[] = [];
    const own: Node[] = [];
    for (const operand of given) {
      const isSpread = operator(operand) === 'Spread';
      const x = isSpread
        ? operands(operand)[0]
        : operator(operand) === 'NamedArgument'
          ? operands(operand)[1]
          : operand;
      if (computed.has(x)) continue;
      const isTested = tested.includes(operand);
      if (!isTested && !isComputedFirst(node, x, env)) continue;
      const name = fresh();
      names.push(name);
      values.push(expr(x, env));
      own.push(x);
      if (isTested)
        tests.push(
          isSpread
            ? `R.firstError(${name})??`
            : `${name} instanceof Error?${name}:`
        );
    }
    own.forEach((x, i) => computed.set(x, names[i]));
    const code = call();
    for (const x of own) computed.delete(x);
    if (sites.reversedArithmetic.has(node)) {
      names.reverse();
      values.reverse();
    }
    const body = tests.reduceRight((rest, test) => `${test}(${rest})`, code);
    return `((${names.join(',')})=>${body})(${values.join(',')})`;
  }

  /** Whether the pipe `n` adds the piped value to the written arguments of a
   * call of a function of the program. */
  function isCompletedCall(n: Node, env: Scope): boolean {
    const head = operator(operands(n)[1]);
    return (
      plan.pipes.completed.has(n) &&
      env.has(key(operands(n)[1], head)) &&
      !layouts.has(head)
    );
  }

  function expr(node: Node, env: Scope, selector = false): string {
    const known = computed.get(node);
    if (known !== undefined) return known;
    // The test of a selector is in its function. A repeated list and a
    // symbolic operation have a form of their own. A completed call computes
    // its written arguments before the test of the piped value.
    const hasOwnForm =
      (plan.selectors.has(node) && !selector) ||
      plan.cycles.has(node) ||
      isCompletedCall(node, env) ||
      materialized?.operation(node) !== undefined;
    const tested = hasOwnForm
      ? []
      : plan.errors.tested(node).filter((x) => !isUnbounded(node, x, env));
    return tested.length
      ? testedCall(node, env, valueOperands(node), tested, () =>
          value(node, env, selector)
        )
      : value(node, env, selector);
  }

  function numerical(node: Node, env: Scope) {
    if (operator(node) && !words?.parents.has(node))
      return numericalSlice(engine, plan, node, env, host, selection);
  }

  function value(node: Node, env: Scope, selector: boolean): string {
    const observation = projections.get(node);
    if (observation !== undefined) return observation;
    const operation = materialized?.operation(node);
    if (operation) {
      if (operation.kind === 'substitute') {
        const slice = numerical(node, env);
        if (slice) return slice;
      }
      const provider = 'R.sym';
      if (operation.kind === 'variable')
        return provider + '.variables[' + operation.id + ']';
      const head = operator(node);
      selection?.record(node, 'injected-core', { name: head });
      const read = (x: Node) =>
        expr(
          operation.kind === 'apply' &&
            !operation.numeric &&
            operator(x) === 'Evaluate'
            ? operands(x)[0]
            : x,
          env
        );
      if (operation.kind === 'equation')
        return (
          provider +
          '.solve(' +
          read(operation.input) +
          ',' +
          operation.variable +
          ',' +
          read(operation.rhs) +
          ')'
        );
      if (operation.kind === 'structure') {
        const args = operands(node);
        if (head === 'Same') {
          const names = args.map((arg) =>
            symbol(arg) &&
            plan.bindings[plan.kernels.id(arg)]?.kind === 'library'
              ? 'R.sym.name(' + quote(symbol(arg)!) + ')'
              : read(arg)
          );
          return 'R.same(' + names.join(',') + ')';
        }
        return (
          'R.sym.' +
          head +
          '(' +
          args
            .map((arg) =>
              operator(arg) === 'Spread'
                ? '...' + read(operands(arg)[0])
                : read(arg)
            )
            .join(',') +
          ')'
        );
      }
      if (operation.kind === 'substitute')
        return (
          provider +
          '.substitute(' +
          read(operation.args[0]) +
          ',' +
          JSON.stringify(operation.order) +
          ',' +
          operation.args.slice(1).map(read).join(',') +
          ')'
        );
      const numeric = operation.numeric ? reference(node) : 'null';
      const code =
        provider +
        '.apply(' +
        operation.held +
        ',' +
        quote(head) +
        ',' +
        numeric +
        ',' +
        operands(node).map(read).join(',') +
        ')';
      return operation.number ? 'R.sym.native(' + code + ')' : code;
    }
    const prepared = core?.values.get(node);
    if (prepared !== undefined) {
      selection?.record(node, 'prepared-core');
      return typeof prepared === 'number'
        ? String(prepared)
        : JSON.stringify(prepared);
    }
    const projection = formulas.recurrences.projections.get(node);
    if (projection !== undefined) return expr(projection, env);
    const closed = formulas.slices.get(node);
    if (closed !== undefined) {
      selection?.record(node, 'formula');
      return formula(closed);
    }
    const replacement =
      formulas.recurrences.points.get(node) ??
      formulas.replacements?.get(node)?.args;
    if (replacement) {
      selection?.record(node, 'helper', { helper: 'substitute' });
      const args = replacement.map((n) => expr(n, env));
      const indexed = formulas.indexed.get(node);
      if (indexed) {
        const at = reference(indexed.access);
        const point = expr(operands(indexed.access)[0], env);
        for (let i = 1; i <= indexed.size; i++)
          args.push(at + '(' + point + ',' + i + ')');
      }
      return 'R.substitute(' + args.join(',') + ')';
    }
    // In a syntax context try a slice before Core consumes its arithmetic.
    if (rewrite) {
      const local = rewrite.readHeld(node, env) ?? numerical(node, env);
      if (local) return local;
      const code = rewrite.emit(node, (x) => expr(x, env), false, env);
      if (code !== undefined) {
        if (operator(node)) selection?.record(node, 'injected-core');
        return code;
      }
    }
    const equation = core?.sites.get(node);
    if (equation) {
      selection?.record(
        node,
        equation.inputs ? 'injected-core' : 'prepared-core'
      );
      const args = equation.inputs
        ? ['R.services', ...equation.inputs.map((x) => expr(x, env))].join(',')
        : '';
      return 'R.equations[' + equation.slot + '](' + args + ')';
    }
    const word = words?.sites.get(node);
    if (word) {
      selection?.record(node, 'words');
      const inputs = word.inputs.map((x) =>
        typeof x === 'number' ? (env.get(x) ?? fail(node)) : expr(x, env)
      );
      return word.code + (inputs.length ? '(' + inputs.join(',') + ')' : '');
    }
    if (plan.selectors.has(node) && !selector) {
      const param = fresh();
      return (
        '(' + param + ')=>' + expr(node, new Map(env).set('_', param), true)
      );
    }
    if (plan.typeTests.has(node)) return String(plan.typeTests.get(node));
    const derivative = analytic.sites.get(node);
    if (derivative) {
      selection?.record(node, 'formula');
      if (typeof derivative === 'string') return derivative;
      const target = 'derivatives[' + derivative.index + ']';
      return derivative.captures.length
        ? target +
            '.bind(null,' +
            derivative.captures.map((x) => expr(x, env)).join(',') +
            ')'
        : target;
    }
    const table = formulas.integrals.kernels.get(node);
    if (table) return '[' + table.join(',') + ']';
    const site = formulas.integrals.sites.get(node);
    if (site) {
      const callback = env.get(site.callback) ?? fail(node);
      const index = env.get(site.index) ?? fail(node);
      return callback + '[' + site.slot + '](' + index + ')';
    }
    const record = formulas.prepared.get(node);
    if (record) {
      const captures = formulas.captures.get(node);
      const bound = captures
        ? '.bind(null,' + captures.map((n) => expr(n, env)).join(',') + ')'
        : '';
      return (
        '({__proto__:null,' +
        [...record]
          .map(([key, v]) => '[' + quote(key) + ']:' + formula(v, bound))
          .join(',') +
        '})'
      );
    }
    const head = operator(node);
    if (!head) {
      const s = stringValue(node);
      if (s !== null) return quote(s);
      const n = machineValue(node);
      if (n !== null) return String(n);
      const code = resolve(node, id(node), env);
      return plan.calls.has(node) && plan.errors.receivesError(node)
        ? 'R.strict(' + code + ')'
        : code;
    }
    if (!rewrite) {
      const slice = numerical(node, env);
      if (slice) return slice;
    }
    const args = operands(node);
    const [a, b, c] = args;
    const read = (n: Node) => expr(n, env);
    const argument = (x: Node) => {
      const derivative = analytic.pairs.get(x);
      if (derivative)
        return '[' + read(x) + ',derivatives[' + derivative.index + ']]';

      return operator(x) === 'Spread' ? '...' + read(operands(x)[0]) : read(x);
    };
    if (env.has(key(node, head)) && !layouts.has(head) && head !== 'Function') {
      // A label in its declared position leaves the lexical argument
      // order and defaults intact. Other arrangements still decline.
      let actual = args;
      if (args.some((x) => operator(x) === 'NamedArgument')) {
        const def = plan.kernels.definition(plan.kernels.id(node));
        if (
          !def ||
          operator(def) !== 'DefineFunction' ||
          !plan.kernels.immutable(node) ||
          args.some((x) => operator(x) === 'Spread')
        )
          return fail(node);
        const params = operands(operands(def)[1]).slice(1);
        actual = args.map((x, i) => {
          if (operator(x) !== 'NamedArgument') return x;
          let param = params[i] ?? fail(x);
          if (operator(param) === 'Optional') param = operands(param)[0];
          if (operator(param) === 'Typed') param = operands(param)[0];
          const [label, value] = operands(x);
          if (!symbol(param) || symbol(param) !== stringValue(label))
            return fail(x);
          return value;
        });
      }
      const params = formulas.rewrite?.held.get(plan.kernels.id(node));
      if (rewrite && params) {
        const held = actual.map((x, i) => rewrite.argument(params[i], x, read));
        return env.get(key(node, head)) + '(' + held.join(',') + ')';
      }
      const given = actual.map(argument).join(',');
      return env.get(key(node, head))! + '(' + given + ')';
    }
    switch (head) {
      case 'Range':
        // A bounded stream consumer emits its own source. Reaching this
        // branch means we would allocate the entire range before printing.
        if (args.some((x) => Math.abs(machineValue(x) ?? 0) === Infinity))
          return fail(
            node,
            'Expected a finite range. Use take to select a prefix.'
          );
        if (needsRangeText)
          return 'R.rangeOf(' + args.map(read).join(',') + ')';
        break;
      case 'Take':
      case 'TakeWhile':
      case 'First': {
        if (host || args.length !== (head === 'First' ? 1 : 2)) break;
        if (
          head === 'Take' &&
          plan.kernels.op(a) === 'Cycle' &&
          operands(a).length === 1
        )
          return (
            'R.cyclePrefix(' + read(operands(a)[0]) + ',0,' + read(b) + ')'
          );
        const source = stream(a, env);
        if (!source) break;
        return head === 'First'
          ? 'R.prefix(' + source + ',1)[0]'
          : 'R.prefix(' + source + ',' + read(b) + ')';
      }
      case 'Sum':
      case 'Product': {
        if (host || args.length !== 2 || operator(b) !== 'Tuple') break;
        const { k, lo, hi } =
          boundedReduction(node, plan.kernels) ?? fail(node);
        const local = new Map(env);
        const index = pattern(k, local, true);
        return (
          reference(node) +
          '(Array.from({length:' +
          (hi - lo + 1) +
          '},(_v,i)=>{const ' +
          index +
          '=i+' +
          lo +
          ';return ' +
          expr(a, local) +
          '}))'
        );
      }
      case 'FindRoot':
      case 'FindFit': {
        if (host) return fail(node);
        selection?.record(node, 'solver');
        const { solver, starts, captures } = prepareSolverCall(
          engine(),
          node,
          head,
          plan.kernels
        );
        const index = solvers.push(solver) - 1;
        return (
          'R.solvers[' +
          index +
          '](' +
          JSON.stringify(starts) +
          ',' +
          (head === 'FindFit' ? read(a) : 'undefined') +
          ',[' +
          captures.map(read).join(',') +
          '])'
        );
      }
      case 'Typed':
        return read(a);
      case 'Function':
        return '(' + fn(node, env) + ')';
      case 'Block':
        return '(()=>{' + block(args, new Map(env), true) + '})()';
      case 'If': {
        selection?.record(node, 'control');
        const other = args.length > 2 ? read(c) : 'undefined';
        const choose = (test: string) =>
          '(' + test + '?' + read(b) + ':' + other + ')';
        if (!canBeError(a)) return choose(condition(a, env));
        const test = fresh();
        return (
          `((${test})=>${test} instanceof Error?${test}:` +
          `${choose(`R.condition(${test})`)})(${read(a)})`
        );
      }
      case 'And':
      case 'Or': {
        const undecided = (symbolic || rewrite) && !args.every(concreteTruth);
        if (undecided) selection?.record(node, 'helper', { helper: 'logical' });
        else selection?.record(node, 'control');
        if (
          undecided &&
          args.length > 1 &&
          args.some((x) => operator(x) === 'Spread')
        )
          return fail(node);
        if (undecided)
          return (
            'R.logical(' +
            (head === 'And') +
            ',' +
            args
              .map((x) =>
                operator(x) === 'Spread'
                  ? '...(' + read(operands(x)[0]) + ').map(v=>()=>v)'
                  : '()=>(' + read(x) + ')'
              )
              .join(',') +
            ')'
          );
        // An operand that decides the result wins over an error.
        if (canBeError(node))
          return `R.decide(${head === 'And'},${args
            .map((x) => '()=>' + read(x))
            .join(',')})`;
        return (
          '(' +
          args
            .map((x) => condition(x, env))
            .join(head === 'And' ? '&&' : '||') +
          ')'
        );
      }
      case 'Match':
        return match(node, env);
      case 'Choose':
        return reference(node) + '(' + args.map(read).join(',') + ')';
      case 'ForAll':
      case 'Exists':
      case 'NotForAll':
      case 'NotExists':
      case 'ExistsUnique': {
        if (
          operator(a) !== 'Element' ||
          operands(a).length !== 2 ||
          args.length !== 2
        )
          return fail(node);
        const [binding, collection] = operands(a);
        const local = new Map(env);
        const param = pattern(binding, local, true);
        if (head === 'ExistsUnique')
          return (
            'R.uniqueWitness(R.items(' +
            read(collection) +
            '),(' +
            param +
            ')=>' +
            condition(b, local) +
            ')'
          );
        const op = head.endsWith('Exists') ? 'some' : 'every';
        return (
          '(' +
          (head.startsWith('Not') ? '!' : '') +
          'R.items(' +
          read(collection) +
          ').' +
          op +
          '((' +
          param +
          ')=>' +
          condition(b, local) +
          '))'
        );
      }
      case 'Element': {
        const set = symbol(b);
        if (!set || env.has(key(b, set))) break;
        switch (set) {
          case 'Integers':
            return 'Number.isInteger(' + read(a) + ')';
          case 'PositiveIntegers':
            return '((v)=>Number.isInteger(v)&&v>0)(' + read(a) + ')';
          case 'NonNegativeIntegers':
            return '((v)=>Number.isInteger(v)&&v>=0)(' + read(a) + ')';
          case 'RealNumbers':
            return 'Number.isFinite(' + read(a) + ')';
          case 'Primes':
            return 'R.prime(' + read(a) + ')';
        }
        break;
      }
      case 'List':
        if (args.length === 1 && operator(a) === 'Tail') return read(a);
        selection?.record(node, 'literal');
        return (
          '[' +
          args
            .map((x) =>
              operator(x) === 'Spread'
                ? '...' + read(operands(x)[0])
                : (sequences.has(env.get(key(x, symbol(x) ?? '')) ?? '')
                    ? '...'
                    : '') + read(x)
            )
            .join(',') +
          ']'
        );
      // A serial traversal in clause order is a legal parallel schedule.
      case 'ParallelComprehension':
      case 'Comprehension': {
        const [item, set] = operands(a);
        if (
          operator(a) === 'Element' &&
          symbol(set) === 'RationalNumbers' &&
          args.length === 2 &&
          operator(b) === 'Element'
        ) {
          const [binder, source, ...guards] = operands(b);
          const index = plan.references.get(source);
          const flags =
            index === undefined ? undefined : plan.rationals.get(index);
          if (
            !flags ||
            guards.length ||
            !plan.references.has(item) ||
            plan.references.get(item) !== plan.references.get(binder)
          )
            return fail(node, 'Cannot prove rational membership.');
          return (
            '(' +
            read(source) +
            ').map((_,i)=>' +
            JSON.stringify(flags) +
            '[i])'
          );
        }
        if (streams.comprehension(node)) {
          if (host || !streams.sources.has(node)) return fail(node);
          return stream(node, env)!;
        }
        return iterate(node, env, true);
      }
      case 'MemberCall': {
        const method = dispatch.get(stringValue(b) ?? '');
        if (!method) {
          // A function-valued field is a plain procedure. Resolve the
          // receiver once and before evaluating any actual arguments.
          const name = stringValue(b) ?? fail(node);
          return (
            'R.member(' +
            read(a) +
            ',' +
            quote(name) +
            ')(' +
            args.slice(2).map(argument).join(',') +
            ')'
          );
        }
        return (
          method + '(' + [a, ...args.slice(2)].map(argument).join(',') + ')'
        );
      }
      case 'Field': {
        const getter = plan.getters.get(node);
        if (getter)
          return (
            'R.property(' +
            read(a) +
            ',' +
            read(b) +
            ',' +
            dispatch.get(getter) +
            ')'
          );
        return field(node, env);
      }
      case 'Conforms':
        return '(' + read(a) + ',' + plan.conformanceTests.get(node) + ')';
      case 'Dictionary':
        selection?.record(node, 'literal');
        return (
          '({__proto__:null,' +
          args
            .map((kv) => {
              if (operator(kv) === 'Spread') {
                const [x] = operands(kv);
                // The spread of an error in an object adds no key.
                return canBeError(x)
                  ? '...R.noError(' + read(x) + ')'
                  : '...' + read(x);
              }
              if (operator(kv) !== 'KeyValuePair') return fail(kv);
              const [key, value] = operands(kv);
              return '[' + read(key) + ']:' + read(value);
            })
            .join(',') +
          '})'
        );
      case 'BitRotateLeft':
      case 'BitRotateRight':
      case 'Mod': {
        if (
          !host &&
          head === 'Mod' &&
          args.length === 2 &&
          integerLiteral(b) &&
          machineValue(b)! > 0 &&
          plan.calls.get(a)?.modular &&
          operator(a) &&
          !operands(a).some((x) => operator(x) === 'Spread')
        ) {
          selection?.record(node, 'injected-core', { name: 'Mod' });
          return (
            reference(a) +
            '.mod(' +
            [b, ...operands(a)].map(read).join(',') +
            ')'
          );
        }
        const low = plan.calls.get(node)?.residue;
        if (
          !low ||
          computed.has(a) ||
          env.has('Multiply') ||
          (low.offset !== undefined && env.has('Add'))
        )
          break;
        helper(node, 'residue');
        const factors = operands(low.product).map(read);
        const offset = low.offset === undefined ? '0' : read(low.offset);
        const modulus = low.width ? 2 ** low.width : read(b);
        const terms = [...factors, offset, modulus].join(',');

        const reduced = 'R.residue(' + terms + ')';
        if (!low.width) return reduced;
        return (
          resolve(node, head, env) +
          '(' +
          reduced +
          ',' +
          read(b) +
          ',' +
          low.width +
          ')'
        );
      }
      case 'Coalesce': {
        selection?.record(node, 'helper', { helper: 'IsMissing' });
        const value = fresh();
        return (
          '((' +
          value +
          ')=>R.IsMissing(' +
          value +
          ')?' +
          read(b) +
          ':' +
          value +
          ')(' +
          read(a) +
          ')'
        );
      }
      case 'ND': {
        const shape = plan.derivatives.get(node);
        return (
          reference(node) +
          '(' +
          read(a) +
          ',' +
          read(b) +
          (shape ? ',' + quote(shape) : '') +
          ')'
        );
      }
      case 'ArrayFrom': {
        // A copy of an `array` with no cell type takes the type of its source
        // at run time.
        const type = plan.arrayType(node);
        if (type === undefined) unknownCells(node);
        const cells = type && arrayCellType(type);
        const values = cells
          ? [read(a), quote(typeToString(cells))]
          : args.map(argument);
        if (
          cells &&
          plan.errors.storesErrors &&
          arrayStorageKind(cells).storage === 'expression'
        )
          values.push('true');
        return resolve(node, head, env) + '(' + values.join(',') + ')';
      }
      case 'Timing':
        selection?.record(node, 'helper', { helper: 'Timing' });
        return 'R.Timing(()=>' + read(a) + ')';
      case 'Module':
        if (symbol(a) === 'Quantity') return 'R.quantity';
        return fail(node);
      case 'MatchesType': {
        const proof = plan.rationalTests.get(node);
        if (proof === 'finite') return 'Number.isFinite(' + read(a) + ')';
        if (proof !== undefined) return String(proof);
        return predicate(node, read(a));
      }
      case 'Quantity':
      case 'UnitConvert': {
        const fixed = staticUnit(b, env);
        const unit = symbol(b);
        return (
          (head === 'Quantity' ? 'R.quantity(' : 'R.UnitConvert(') +
          read(a) +
          ',' +
          (fixed
            ? JSON.stringify(fixed)
            : unit && !env.has(unit)
              ? quote(unit)
              : operator(b) === 'Evaluate' && symbol(operands(b)[0])
                ? read(operands(b)[0])
                : read(b)) +
          ')'
        );
      }
      case 'Apply':
        if (plan.standard.has(node))
          return (
            reference(node) + '(' + args.slice(1).map(read).join(',') + ')'
          );
        return '(' + read(a) + ')(' + args.slice(1).map(read).join(',') + ')';
      case 'Pipe': {
        const route = sites.pipeRoutes.get(node);
        if (route) {
          // The name of a sequence pattern stands for several values.
          if (
            route !== 'whole' &&
            symbol(a) &&
            sequences.has(env.get(key(a, symbol(a)!)) ?? '')
          )
            return fail(a, 'Write a list, `[…]`, around the matched elements.');
          selection?.record(node, 'helper', { helper: 'pipe', name: route });
          const stage = route === 'Sort' ? operands(b)[0] : b;
          const values = read(a) + ',' + read(stage);
          return 'R.pipe(' + quote(route) + ',' + values + ')';
        }
        const cycle = plan.cycles.get(node);
        if (cycle) return 'R.cyclePrefix(' + cycle.map(read).join(',') + ')';
        if (
          operator(a) === 'Iterate' &&
          operator(b) === 'Take' &&
          operands(a).length === 2 &&
          symbol(operands(b)[0]) === '_' &&
          operands(b).length === 2 &&
          !env.has(key(a, 'Iterate')) &&
          !env.has(key(b, 'Take'))
        )
          return (
            'R.iterate(' +
            [...operands(a), operands(b)[1]].map(read).join(',') +
            ')'
          );
        const local = new Map(env);
        const literal = stringValue(b);
        const unit = literal ?? symbol(b);
        if (unit && (literal || !env.has(unit)) && getUnitScale(unit) != null)
          return 'R.UnitConvert(' + read(a) + ',' + quote(unit) + ')';
        const compound = staticUnit(b, env);
        if (compound)
          return (
            'R.UnitConvert(' + read(a) + ',' + JSON.stringify(compound) + ')'
          );
        const input = fresh();
        local.set('_', input);
        const entries = plan.fanout.get(node);
        if (entries)
          return (
            '((' +
            input +
            ')=>({__proto__:null,' +
            entries
              .map(
                ([k, v]) => '[' + read(k) + ']:(' + read(v) + ')(' + input + ')'
              )
              .join(',') +
            '}))(' +
            read(a) +
            ')'
          );
        if (operator(b) === 'Tuple')
          return (
            '((' +
            input +
            ')=>R.Tuple(' +
            operands(b)
              .map((x) => read(x) + '(' + input + ')')
              .join(',') +
            '))(' +
            read(a) +
            ')'
          );
        if (
          (symbol(b) || operator(b) === 'Function') &&
          !plan.pipes.routes.has(node)
        )
          return fail(
            b,
            'Cannot tell whether the pipe calls this function with the whole ' +
              'value or with each element. Declare the type of the value, or ' +
              'write `f(_)`, `map(f)` or `filter(f)`.'
          );
        if (isCompletedCall(node, env)) {
          const all = plan.pipes.completed.get(node);
          if (!all)
            return fail(
              b,
              'Cannot tell which argument the piped value is, or when it is ' +
                'computed. Write `_` in its place.'
            );
          const callee = env.get(key(b, operator(b)));
          const complete = () =>
            callee! + '(' + all.map(argument).join(',') + ')';
          const tested = all.filter(
            (x) =>
              !computed.has(x) &&
              canBeError(operator(x) === 'NamedArgument' ? operands(x)[1] : x)
          );
          return tested.length
            ? testedCall(node, env, all, tested, complete)
            : complete();
        }
        const stage = operands(b).some(
          (x) =>
            symbol(x) === '_' ||
            (operator(x) === 'Spread' && symbol(operands(x)[0]) === '_')
        )
          ? expr(b, local)
          : '(' + read(b) + ')(' + input + ')';
        return '((' + input + ')=>' + stage + ')(' + read(a) + ')';
      }
      case 'Repeat': {
        if (args.length !== 2 || args.some((x) => operator(x) === 'Spread'))
          return fail(node);
        // Literals can use the ordinary fill. Even a pure read of a name
        // has to wait for the count, which can change the binding.
        if (machineValue(a) !== null || stringValue(a) !== null) break;
        const checked = sites.checked.get(node);
        if (!isFunction(checked, 'Repeat')) return fail(node);
        const pure = checked.op1.isPure;
        return `${reference(node)}(()=>(${read(a)}),${read(b)},${pure})`;
      }
      case 'WithRandomSeed':
        selection?.record(node, 'helper', { helper: 'seed' });
        return 'R.seed(' + read(a) + ',()=>' + read(b) + ')';
      case 'Print':
        selection?.record(node, 'log');
        return (
          (host ? '(H.log(' : '(_log(') +
          (host
            ? host.id(node, 'print')
            : (plan.logSites.get(node) ?? fail(node))) +
          ',R.line(' +
          args.map(read).join(',') +
          ')),null)'
        );
    }
    // A comparison chain can stop before evaluating a later argument.
    const relation = relations.get(head);
    if (relation) {
      const chain = sites.chains.get(node);
      if (chain) {
        const compare = reference(node);
        const result = fresh();
        let left = fresh();
        // A comparison of order throws for an error.
        const test = (term: Node, name: string) =>
          ['Equal', 'NotEqual'].includes(head) && canBeError(term)
            ? guard(name, 'return ')
            : '';
        let code = '(()=>{const ' + left + '=' + read(args[0]) + ';';
        code += test(args[0], left);
        for (let i = 1; i < args.length; i++) {
          const right = fresh();
          code += 'const ' + right + '=' + read(args[i]) + ';';
          code += test(args[i], right);
          const link = compare + '(' + left + ',' + right + ')';
          if (i === 1) code += 'let ' + result + '=' + link + ';';
          else if (chain.broadcast) {
            // After a false scalar link only the shape of a held
            // operand matters. chainAnd short-circuits each cell.
            const next = chain.eager
              ? result + '===false?' + right + ':' + link
              : link;
            code += result + '=R.chainAnd(' + result + ',' + next + ');';
          } else code += result + '=' + link + ';';
          if (!chain.eager && i + 1 < args.length)
            code += 'if(' + result + '===false)return false;';
          left = right;
        }
        return code + 'return ' + result + ';})()';
      }
      if (args.length !== 2 || args.some((x) => operator(x) === 'Spread'))
        return fail(node, 'Cannot lower a comparison chain.');
    }
    if (
      relation &&
      sites.scalar.has(node) &&
      // The native operators give a number or a boolean for an error.
      !args.some((x) => !computed.has(x) && canBeError(x))
    ) {
      selection?.record(node, 'native');
      if (head === 'ApproxEqual' || head === 'NotApproxEqual')
        return (
          (head === 'NotApproxEqual' ? '!' : '') +
          '(Math.abs((' +
          read(a) +
          ')-(' +
          read(b) +
          '))<=' +
          tolerance +
          ')'
        );
      return '(' + read(a) + relation + read(b) + ')';
    }
    const nested = nestedOperands(node, env);
    if (nested) return nested;
    const callee = resolve(node, head, env);
    if (sites.reversedArithmetic.has(node)) {
      // Canonical arithmetic can reorder two terms. Preserve argument
      // positions even when the written operator is subtraction.
      return (
        '((r,l)=>' + callee + '(l,r)' + ')(' + read(b) + ',' + read(a) + ')'
      );
    }
    if (args.some((x) => operator(x) === 'NamedArgument')) {
      const layout = layouts.get(head);
      if (!layout) return fail(node);
      const indices = args.map((x) =>
        layout.fields.indexOf(stringValue(operands(x)[0]) ?? '')
      );
      if (
        indices.includes(-1) ||
        new Set(indices).size !== layout.fields.length
      )
        return fail(node);
      return (
        'R.named(' +
        callee +
        ',' +
        JSON.stringify(indices) +
        ',[' +
        args.map((x) => read(operands(x)[1])).join(',') +
        '])'
      );
    }
    return callee + '(' + args.map(argument).join(',') + ')';
  }

  const holdsTemperature = (unit: UnitExpression) =>
    [...(flattenUnitFactors(unit)?.keys() ?? [])].some(
      (u) => isTemperatureReading(u) || isTemperatureInterval(u)
    );
  const isPlain = (unit: UnitExpression) => {
    const dimension = getExpressionDimension(unit);
    return dimension !== null && isDimensionless(dimension);
  };

  /** True when a quantity of the program can have a unit that satisfies
   * `inUnit`: the program names one, computes the name of a unit, or reads a
   * constant with one (`gasConstant`). */
  const unitsNamed = new Map<(unit: UnitExpression) => boolean, boolean>();
  function namesUnit(inUnit: (unit: UnitExpression) => boolean): boolean {
    const known = unitsNamed.get(inUnit);
    if (known !== undefined) return known;
    const seen = new Set<string>();
    /** `undefined` when `n` is not the text or the name of a unit. */
    const unitHolds = (n: Node): boolean | undefined => {
      const text = stringValue(n);
      const unit = text ? parseUnitDSL(text) : staticUnit(n);
      return unit && getExpressionScale(unit) ? inUnit(unit) : undefined;
    };
    const isQuantityName = (n: Node) =>
      operator(n) === 'Module' && symbol(operands(n)[0]) === 'Quantity';
    const named = (n: Node): boolean => {
      const name = symbol(n);
      if (name) {
        if (seen.has(name)) return false;
        seen.add(name);
        const def = engine().lookupDefinition(name);
        const value = def && 'value' in def ? def.value?.value : undefined;
        return (
          isFunction(value, 'Quantity') && unitHolds(value.op2.json) === true
        );
      }
      const args = operands(n);
      switch (operator(n)) {
        // A call of `quantity` or `unitConvert` that computes its unit can
        // give any unit, and so can `quantity` as a value.
        case 'Quantity':
        case 'UnitConvert':
          return (
            args.length !== 2 || (unitHolds(args[1]) ?? true) || named(args[0])
          );
        case 'Apply':
          if (!isQuantityName(args[0])) break;
          return (
            args.length !== 3 || (unitHolds(args[2]) ?? true) || named(args[1])
          );
        case 'Module':
          return isQuantityName(n);
        case 'Pipe':
          if (args[1] && unitHolds(args[1])) return true;
      }
      return args.some(named);
    };
    const result = statements.some(named);
    unitsNamed.set(inUnit, result);
    return result;
  }

  /** The code of a sum whose terms hold another sum or a negation, in a
   * program that names a temperature, and of a product of a product, in a
   * program that names a dimensionless unit. The interpreter adds the terms,
   * or multiplies the factors, at once. The number of temperatures decides
   * the unit of the result: `20 degC + 5 degC - 3 degC` is a temperature in
   * kelvin. Other operands are computed as written. */
  function nestedOperands(node: Node, env: Scope): string | undefined {
    const isProduct = operator(node) === 'Multiply';
    const arities: Record<string, number> = isProduct
      ? { Multiply: 2 }
      : { Add: 2, Subtract: 2, Negate: 1 };
    const isSum = (n: Node) =>
      Object.hasOwn(arities, operator(n)) &&
      arities[operator(n)] === operands(n).length &&
      plan.kernels.library(n) &&
      !operands(n).some((x) => operator(x) === 'Spread');
    const leaves = (n: Node): Node[] =>
      isSum(n) ? operands(n).flatMap(leaves) : [n];
    // The interpreter evaluates a sum before it negates the result, except in
    // another sum.
    if (operator(node) === 'Negate') return;
    if (!isSum(node) || !operands(node).some(isSum)) return;
    // A sum with a number has no temperature, and a product needs two
    // quantities.
    const numeric = leaves(node).filter(
      (n) =>
        machineValue(n) !== null ||
        sites.checked.get(n)?.type.matches('number') === true
    ).length;
    if (isProduct ? leaves(node).length - numeric < 2 : numeric > 0) return;
    if (!namesUnit(isProduct ? isPlain : holdsTemperature)) return;
    const terms: string[] = [];
    const negated: boolean[] = [];
    const values: string[] = [];
    // Visit the terms in the order of their evaluation.
    function visit(n: Node, negative: boolean): string {
      // `a - (b + c)` has the terms `-b` and `-c`, but `a + -(b + c)` adds the
      // value of `-(b + c)`.
      const [first] = operands(n);
      const whole =
        operator(n) === 'Negate' &&
        !negative &&
        isSum(first) &&
        operator(first) !== 'Negate';
      if (whole || !isSum(n)) {
        const term = fresh();
        terms.push(term);
        negated.push(negative);
        values.push(expr(n, env));
        return term;
      }
      const args = operands(n);
      const signs = args.map(
        (_, i) =>
          negative !==
          (operator(n) === 'Negate' || (operator(n) === 'Subtract' && i === 1))
      );
      const code: string[] = [];
      const order = args.map((_, i) => i);
      if (sites.reversedArithmetic.has(n)) order.reverse();
      for (const i of order) code[i] = visit(args[i], signs[i]);
      return resolve(n, operator(n), env) + '(' + code.join(',') + ')';
    }
    const code = visit(node, false);
    const names = terms.join(',');
    const together = isProduct
      ? `R.factors([${names}])`
      : `R.temperatures([${names}],${JSON.stringify(negated)})`;
    return `((${names})=>${together}??${code})(${values.join(',')})`;
  }

  // An error value ends the body of a function. A statement of the program
  // that has one is not the end of the program, which an entry cannot
  // report: it throws the error.
  let leave: 'return ' | 'throw ' = 'return ';
  function guard(value: string, exit = leave): string {
    return 'if(' + value + ' instanceof Error)' + exit + value + ';';
  }

  /** Whether the expression only reads variables and computes numbers. */
  function isArithmetic(n: Node): boolean {
    const head = operator(n);
    return (
      (!head || head === 'At' || mathHeads.has(head)) &&
      operands(n).every(isArithmetic)
    );
  }

  const stores = machineStores(plan);
  const { canHoldError } = plan.errors;

  function statement(
    node: Node,
    env: Scope,
    tail: boolean,
    outer?: Scope
  ): string {
    const args = operands(node);
    const [a, b, c] = args;
    const read = (n: Node) => expr(n, env);
    const prefix = tail ? 'return ' : '';
    const done = tail ? 'return null;' : '';
    const written = (value: string) =>
      host?.writes
        ? 'H.write(' + host.id(node, 'write') + ',' + value + ')'
        : value;
    switch (operator(node)) {
      case 'Declare': {
        const meta = args.at(-1)!;
        const attrs = operator(meta) === 'Dictionary' ? operands(meta) : [];
        const init = initializer(node);
        const constant = attrs.some(
          (p) => symbol(operands(p)[0]) === 'constant'
        );
        const name = symbol(a);
        const scope = new Map(env);
        if (outer && name && outer.has(name) && operator(init) !== 'Function')
          scope.set(name, outer.get(name)!);
        const value = init !== undefined ? written(expr(init, scope)) : '';
        const keyword =
          constant && !plan.bindings[plan.references.get(a) ?? -1]?.mutable
            ? 'const '
            : 'let ';
        const target = pattern(a, env, false);
        const declare = (x: string) => keyword + target + (x && '=' + x) + ';';
        if (init === undefined) return declare(value) + done;
        if (!canBeError(node) && !canHoldError(init))
          return declare(value) + done;
        const checked = fresh();
        const annotation = stringValue(args[1]);
        const admit =
          annotation && canHoldError(init)
            ? stores.admit(
                init,
                stores.slot(a),
                checked,
                leave,
                stores.declarationValue(sites.checked.get(node))
              )
            : '';
        if (!admit && (!canBeError(node) || name))
          return (
            declare(value) + (canBeError(node) ? guard(target) : '') + done
          );
        return (
          'const ' +
          checked +
          '=' +
          value +
          ';' +
          admit +
          (name
            ? declare(checked) + guard(target)
            : guard(checked) + declare(checked)) +
          done
        );
      }
      case 'Block':
        return '{' + block(args, new Map(env), tail) + '}';
      case 'If': {
        const test = canBeError(a) ? fresh() : undefined;
        const code =
          'if(' +
          (test ? 'R.condition(' + test + ')' : condition(a, env)) +
          '){' +
          statement(b, env, tail) +
          '}' +
          (args.length > 2 ? 'else{' + statement(c, env, tail) + '}' : '');
        return test ? `{const ${test}=${read(a)};${guard(test)}${code}}` : code;
      }
      case 'ParallelLoop':
      case 'Loop':
        return iterate(node, env, false) + done;
      case 'Match':
        if (!tail) return match(node, env, true);
        return 'return ' + read(node) + ';';
      case 'Break':
        return 'break;';
      case 'Continue':
        return 'continue;';
      case 'Assign': {
        const mayFail = canBeError(node);
        if (leave === 'throw ' && operator(a) === 'Tuple' && canHoldError(b))
          return fail(node, 'Cannot report an unhandled error.');
        // Prepare the checks for the whole destructuring before the first
        // store. A failed leaf is a value; a failed tuple has no shape.
        const guards = (rhs: string, target = a, value = b): string => {
          if (!canHoldError(b)) return '';
          if (operator(target) !== 'Tuple')
            return symbol(target)
              ? stores.admit(value, stores.slot(target), rhs, leave)
              : '';
          const parts = operands(target);
          const values = operands(value);
          if (
            operator(value) !== 'Tuple' ||
            parts.length !== values.length ||
            parts.some((x) => ['Optional', 'Spread'].includes(operator(x)))
          )
            return fail(
              target,
              'Cannot validate the shape of this destructuring assignment.'
            );
          return (
            guard(rhs) +
            parts
              .map((part, i) => guards(rhs + '[' + i + ']', part, values[i]))
              .join('')
          );
        };
        const isCell = (x: Node) => operator(x) === 'At';
        const isPlace = (x: Node): boolean =>
          isCell(x) ||
          operator(x) === 'Field' ||
          (operator(x) === 'Tuple' && operands(x).some(isPlace));
        const isFixed = (x: Node) =>
          operator(x) === 'Tuple' &&
          !operands(x).some((y) =>
            ['Spread', 'Optional'].includes(operator(y))
          );
        if (isFixed(a) && isPlace(a)) {
          // The object, the array and the indices of every target are computed
          // before the values. A list that a variable holds is read at the
          // write.
          const constants: string[] = [];
          const constant = (value: string) => {
            const name = fresh();
            constants.push(name + '=' + value);
            return name;
          };
          const resolve = (target: Node): ((value: string) => string) => {
            const [root, ...ix] = operands(target);
            if (symbol(target) === '_' && !plan.references.has(target))
              return () => '';
            if (isFixed(target)) {
              if (target !== a && operands(target).some(isCell))
                return fail(target);
              const parts = operands(target).map(resolve);
              return (value) =>
                parts.map((write, i) => write(`${value}[${i}]`)).join('');
            }
            if (operator(target) === 'Field') {
              const place = `${constant(read(root))}[${fieldKey(target)}]`;
              return (value) => `${place}=${value};`;
            }
            if (operator(target) !== 'At') {
              const name = pattern(target, env, false);
              return (value) => `${name}=${value};`;
            }
            selection?.record(target, 'helper', { helper: 'store' });
            if (!symbol(root)) {
              const operandsCode = operands(target).map(read).join(',');
              const cell = constant(`R.cell(${operandsCode})`);
              return (value) => `R.store(...${cell},${value});`;
            }
            const base = constant(read(root));
            const indices = ix.map((x) => constant(read(x)));
            const cell = constant(`R.cellOf(${[base, ...indices].join(',')})`);
            return (value) =>
              `if(${cell})R.store(...${cell},${value});else ` +
              pattern(root, env, false) +
              '=' +
              'R.store(' +
              [read(root), ...indices, value].join(',') +
              ')' +
              ';';
          };
          // A mixed destructuring validates every target before publishing
          // any of the stores. Leave a possibly failed tuple of updates to
          // the interpreter until the machine can prepare them together.
          if (
            canHoldError(b) &&
            (operator(b) !== 'Tuple' || operands(b).some(canHoldError))
          )
            return fail(
              node,
              'Cannot validate all destinations of a fallible destructuring assignment.'
            );
          const write = resolve(a);
          const rhs = constant(read(b));
          return (
            `{const ${constants.join(',')};` +
            guards(rhs) +
            write(rhs) +
            (host?.writes && !operands(a).some(isCell)
              ? written(rhs) + ';'
              : '') +
            '}' +
            done
          );
        }
        // The operands of a store, computed in order before the check.
        const operandsOf = (nodes: readonly Node[]) => {
          const names = nodes.map(() => fresh());
          const values = nodes.map((x, i) => names[i] + '=' + read(x));
          return { names, code: '{const ' + values.join(',') + ';' };
        };
        // The names are those of the collection, the indices and the value.
        const guardIndices = (
          names: readonly string[],
          indices: readonly Node[]
        ) =>
          indices
            .map((x, i) => (canBeError(x) ? guard(names[i + 1]) : ''))
            .join('');
        if (operator(a) === 'At') {
          // The target does not start with a variable: that assignment has a
          // `ReplaceAt`. The cell is found before the value is computed.
          selection?.record(a, 'helper', { helper: 'store' });
          if (!mayFail)
            return (
              `R.store(...R.cell(${operands(a).map(read).join(',')}),` +
              `${read(b)});${done}`
            );
          const { names, code } = operandsOf(operands(a));
          const [cell, value] = [fresh(), fresh()];
          const write =
            stores.arrayAdmission(b, value, leave, cell) +
            `R.store(...${cell},${value});`;
          return (
            code +
            guardIndices(names, operands(a).slice(1)) +
            `const ${cell}=R.cell(${names.join(',')}),` +
            `${value}=${read(b)};` +
            (leave === 'return ' ? `try{${write}}catch(e){return e;}` : write) +
            guard(value) +
            '}' +
            done
          );
        }
        const store =
          operator(b) === 'ReplaceAt' &&
          symbol(a) &&
          symbol(a) === symbol(operands(b)[0]);
        if (store) selection?.record(b, 'helper', { helper: 'store' });
        const replacement = store ? operands(b).at(-1)! : undefined;
        const checkedStore = sites.checked.get(b);
        const many =
          !!store &&
          operands(b)
            .slice(1, -1)
            .some((i, pos) => {
              if (
                machineValue(i) !== null ||
                stringValue(i) !== null ||
                plan.kernels.integerExpression(i)
              )
                return false;
              if (
                isFunction(checkedStore, 'ReplaceAt') &&
                checkedStore.ops[pos + 1]?.type.matches(
                  'number | string | character'
                )
              )
                return false;
              return true;
            });
        const targetType = store ? stores.slot(a) : undefined;
        const fits = targetType && checkedStore?.type.matches(targetType);
        const cells =
          replacement !== undefined &&
          (many || (!fits && canHoldError(replacement)))
            ? stores.listCell(a, b, many)
            : undefined;
        if (
          store &&
          (mayFail || cells || !operands(b).slice(1).every(isArithmetic))
        ) {
          // The collection and the cell of an array are found before the value
          // is computed: an index or the value can call a function that
          // changes the variable or the path to the cell.
          const { names, code: values } = operandsOf(operands(b).slice(0, -1));
          const [cell, rhs] = [fresh(), fresh()];
          const code =
            values +
            guardIndices(names, operands(b).slice(1, -1)) +
            `const ${cell}=R.cellOf(${names.join(',')}),` +
            `${rhs}=${read(operands(b).at(-1)!)};`;
          const name = pattern(a, env, false);
          const list = [...names, rhs].join(',');
          const changed = cells
            ? `R.replace(${names[0]},[${[...names.slice(1), rhs].join(',')}],${cells})`
            : 'R.store(' + list + ')';
          const value = operands(b).at(-1)!;
          const check = canHoldError(value);
          const candidate = fresh();
          const slotType = stores.slot(a);
          const persistent = !slotType || !arrayCellType(slotType);
          const admit =
            cells === undefined && check && persistent
              ? stores.admit(b, slotType, candidate, leave)
              : '';
          const arrayAdmit =
            check && cells === undefined
              ? stores.arrayAdmission(value, rhs, leave, cell)
              : '';
          const put = `R.store(...${cell},${rhs});`;
          // R.store verifies the positions and replacement shape before a
          // persistent value is published. A failed candidate is discarded.
          const write =
            `if(${cell}){${arrayAdmit}${put}}else{` +
            (admit
              ? `const ${candidate}=${changed};${admit}${name}=${candidate};`
              : `${name}=${changed};`) +
            '}';
          // A persistent list or dictionary stores a failed element in its
          // new value. A failed index was already handled above.
          return (
            code +
            (mayFail && leave === 'return '
              ? `try{${write}}catch(e){return e;}`
              : write) +
            (host?.writes ? written(name) + ';' : '') +
            (mayFail ? `if(${cell}){${guard(rhs)}}` : '') +
            '}' +
            done
          );
        }
        if ((mayFail || canHoldError(b)) && operator(a) === 'Field') {
          // The object is computed before the value.
          const key = fieldKey(a);
          const receiver = fresh();
          const value = fresh();
          const { target, admit } = stores.fieldAdmission(
            a,
            b,
            receiver,
            value,
            leave
          );
          return (
            `{const ${receiver}=${read(operands(a)[0])};` +
            (canBeError(operands(a)[0]) ? guard(receiver) : '') +
            target +
            `const ${value}=${read(b)};` +
            admit +
            `${receiver}[${key}]=${value};` +
            guard(value) +
            '}' +
            done
          );
        }
        const rhs = store
          ? 'R.store(' + operands(b).map(read).join(',') + ')'
          : read(b);
        if (mayFail && symbol(a)) {
          const target = pattern(a, env, false);
          const checked = fresh();
          const assignment = sites.checked.get(node);
          const admit = canHoldError(b)
            ? stores.admit(
                b,
                stores.slot(a),
                checked,
                leave,
                isFunction(assignment, 'Assign') ? assignment.op2 : undefined
              )
            : '';
          if (admit)
            return (
              `{const ${checked}=${rhs};${admit}` +
              written(`(${target}=${checked})`) +
              ';' +
              guard(target) +
              '}' +
              done
            );
          return written(`(${target}=${rhs})`) + ';' + guard(target) + done;
        }
        if (mayFail) {
          const checked = fresh();
          return (
            '{const ' +
            checked +
            '=' +
            rhs +
            ';' +
            guards(checked) +
            pattern(a, env, false) +
            '=' +
            checked +
            ';}' +
            done
          );
        }
        return (
          written('(' + pattern(a, env, false) + '=' + rhs + ')') + ';' + done
        );
      }
      case 'AddTo': {
        if (operator(a) === 'At') {
          if (canHoldError(b) || canHoldError(operands(a)[0]))
            return fail(
              node,
              'Cannot verify the stored result of this compound assignment.'
            );
          helper(node, 'increment');
          const [root, ...indices] = operands(a);
          if (!symbol(root)) {
            const cell = `R.cell(${operands(a).map(read).join(',')})`;
            return `${prefix}R.addToCell(${cell},()=>${read(b)});`;
          }
          const name = pattern(root, env, false);
          const update = (list: string, positions: string, rhs: string) => {
            return `${name}=R.increment(${list},[${positions}],${rhs});`;
          };
          const cells = indices.map(read).join(',');
          const added = `()=>${read(b)}`;
          if (!tail) return update(read(root), cells, added);
          // The value of the statement is the new value of the cell of an array,
          // or the changed list. Only the value of the variable tells which.
          const [base, ix, rhs, cell] = [fresh(), fresh(), fresh(), fresh()];
          return (
            `{const ${base}=${read(root)},${ix}=[${cells}],${rhs}=${added},` +
            `${cell}=R.cellOf(${base},...${ix});` +
            `if(${cell})return R.addToCell(${cell},${rhs});` +
            `return ${update(base, '...' + ix, rhs)}}`
          );
        }
        helper(node, 'Add');
        const name = pattern(a, env, false);
        const callee = 'R.Add(';
        if (canHoldError(b) || canBeError(a)) {
          const old = fresh(),
            added = fresh(),
            result = fresh();
          const admit = stores.admit(node, stores.slot(a), result, leave);
          return (
            `{const ${old}=${name},${added}=${read(b)},${result}=` +
            `${old} instanceof Error?${old}:${added} instanceof Error?${added}:` +
            `R.Add(${old},${added});${admit}` +
            written(`${name}=${result}`) +
            ';' +
            guard(result) +
            (tail ? `return ${result};` : '') +
            '}'
          );
        }
        return (
          prefix +
          written(name + '=' + callee + name + ',' + read(b) + ')') +
          ';'
        );
      }
      default: {
        if (tail || !canBeError(node)) return prefix + read(node) + ';';
        const checked = fresh();
        return (
          '{const ' + checked + '=' + read(node) + ';' + guard(checked) + '}'
        );
      }
    }
  }

  function block(nodes: readonly Node[], env: Scope, result: boolean): string {
    const outer = new Map(env);
    const functions = new Map<string, [Node, Node]>();
    const values: Node[] = [];
    for (const node of nodes) {
      const head = operator(node);
      if (
        head === 'DeclareType' ||
        head === 'DeclareSumType' ||
        head === 'DeclareProtocol' ||
        head === 'DeclareConformance'
      ) {
        if (nodes !== statements) fail(node);
        continue;
      }
      if (head === 'DefineFunction') {
        const [name, definition, attributes] = operands(node);
        if (
          attributes &&
          operands(attributes).some(
            (pair) =>
              symbol(operands(pair)[0]) !== 'description' &&
              !(
                rewrite && ['hold', 'bind'].includes(symbol(operands(pair)[0])!)
              )
          )
        )
          fail(attributes, 'Cannot preserve these function attributes.');
        if (formulas.specialized.has(definition)) continue;
        const key = id(name);
        const first = functions.get(key);
        if (first && plan.overloads.get(first[1])?.includes(definition))
          continue;
        if (functions.has(key))
          fail(node, 'Cannot select an overload of `' + key + '`.');
        functions.set(key, [name, definition]);
        pattern(name, env, true);
      } else {
        if (head === 'Declare') {
          pattern(operands(node)[0], env, true);
          if (nodes === statements && rewrite) project(node, env);
        }
        values.push(node);
      }
    }
    const code: string[] = nodes === statements ? methodBodies(env) : [];
    for (const [name, [binder, definition]] of functions) {
      const local = env.get(key(binder, name))!;
      const layout = nodes === statements && layouts.get(name);
      const clauses = plan.overloads.get(definition);
      if (clauses) {
        const arms = clauses.map((clause) => {
          const target = fresh();
          code.push(fn(clause, env, target));
          const params = operands(clause).slice(1);
          const tests = params.map((p, i) => predicate(p, 'a[' + i + ']'));
          return (
            'if(a.length===' +
            params.length +
            '&&' +
            tests.join('&&') +
            ')return ' +
            target +
            '(...a);'
          );
        });
        code.push(
          'function ' +
            local +
            '(...a){' +
            arms.join('') +
            'throw TypeError("No matching clause");}'
        );
      } else if (layout && layout.kind === 'record') {
        const body = fresh();
        code.push(fn(definition, env, body));
        code.push(
          'function ' +
            local +
            '(...xs){return R.record(' +
            quote(name) +
            ',' +
            JSON.stringify(layout.fields) +
            ',xs,' +
            body +
            ');}'
        );
      } else code.push(fn(definition, env, local));
    }
    if (host && nodes === statements) {
      const last = fresh();
      code.push('let ' + last + '=null;');
      for (const node of statements) {
        const site = host.id(node, 'statement');
        const head = operator(node);
        code.push('H.begin(' + site + ');');
        if (host.oversized.has(node)) code.push('H.oversized();');
        let value = 'null';
        if (head !== 'DefineFunction' && head !== 'DeclareType') {
          if (['Declare', 'Assign', 'Loop', 'AddTo'].includes(head)) {
            code.push(statement(node, env, false, outer));
            if (head === 'AddTo')
              value = pattern(operands(node)[0], env, false);
          } else if (head === 'RuntimeError') {
            value =
              'H.error(' +
              host.id(node, 'diagnostic') +
              ',' +
              expr(node, env) +
              ',' +
              (node === values.at(-1)) +
              ')';
          } else value = expr(node, env);
          code.push(last + '=' + value + ';');
          // The statement observer sees the assigned value even when
          // the language result of the assignment is Nothing.
          value =
            host.statements && (head === 'Declare' || head === 'Assign')
              ? '(' + pattern(operands(node)[0], env, false) + '??null)'
              : last;
        }
        if (host.statements) code.push('H.end(' + site + ',' + value + ');');
      }
      if (host.prelude) {
        for (const node of values) {
          if (operator(node) !== 'Declare') continue;
          const target = operands(node)[0];
          code.push(
            'H.save(' +
              quote(id(target)) +
              ',' +
              pattern(target, env, false) +
              ');'
          );
        }
      }
      code.push('return ' + last + ';');
      return code.join('\n');
    }
    for (const [i, node] of values.entries()) {
      const tail = result && i === values.length - 1;
      const saved = leave;
      if (nodes === statements) leave = tail ? 'return ' : 'throw ';
      else if (result) leave = 'return ';
      code.push(statement(node, env, tail, outer));
      leave = saved;
    }
    if (result && !values.length) code.push('return null;');
    return code.join('\n');
  }

  const body = block(statements, globals, true);
  const code =
    prelude.join('\n') +
    '\n' +
    (rewrite || symbolic || distinguishCharacters
      ? 'return R.exit((()=>{' + body + '})());'
      : body);
  const kernels: ReturnType<typeof machineTensors> = tensorOps.size
    ? machineTensors(engine, tensorOps, plan.listProviders)
    : {};
  // Preparing the matrix kernels takes about half as long as compiling a short
  // program. Most parameters receive numbers, so wait for the first matrix.
  let matrixProduct = kernels.MatrixMultiply;
  let matrixPower = kernels.MatrixPower;
  if (required.size)
    Object.assign(
      math,
      machineMath(
        engine(),
        (a, b) => {
          matrixProduct ??= machineTensors(
            engine,
            new Set(['MatrixMultiply'])
          ).MatrixMultiply;
          return matrixProduct(a, b);
        },
        required,
        (a, b) => {
          matrixPower ??= machineTensors(
            engine,
            new Set(['MatrixPower'])
          ).MatrixPower;
          return matrixPower!(a, b);
        }
      )
    );
  const ops = link(math, runtime, kernels);
  const nativeLogic = machineLogic(undefined, runtime.condition);
  return {
    selection: selection?.finish(required, tensorOps),
    code,
    logs: plan.logs,
    equationServices: [...(core?.required ?? [])],
    scalarSites,
    runtime: (services?: EquationServices, scalars?: readonly unknown[]) => {
      let sym =
        materialized || rewrite
          ? symbolicProvider(
              materialized?.coordinates,
              materialized?.services,
              !!rewrite
            )
          : undefined;
      const logic =
        symbolic || rewrite
          ? machineLogic(() => (sym ??= symbolicProvider()), runtime.condition)
          : nativeLogic;
      return {
        scalars,
        sym,
        exit(x: unknown) {
          const result = sym ? sym.exit(x) : x;
          return distinguishCharacters ? plainResult(result) : result;
        },
        equations: core?.calls,
        services,
        ...runtime,
        ...logic,
        ...prefixes,
        solvers,
        ops,
        ...machineRandom(distinguishCharacters),
      };
    },
  };
}
