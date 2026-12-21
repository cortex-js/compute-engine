/** Structured closed programs. Names become lexical slots, types become
 * constructor layouts, and numerical operations use the shared target.
 * Only compiler-owned identifiers and quoted data enter generated code. */
import { machineTensors, tensors } from './machine-tensors.js';
import { ComputeEngine } from '../compute-engine.js';
import { relations, type verifyMachinePlan } from './machine-plan.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operator,
  operands,
  symbol,
  stringValue,
} from '../math-json/utils.js';
import { machineMath, mathHeads } from './machine-math.js';
import { numericalSlice } from './machine-slices.js';
import { machineRandom } from './machine-random.js';
import { machineRuntime } from './machine-runtime.js';

import { lowerPattern, UnsupportedProgram } from './machine-patterns.js';
import { getUnitScale } from '../compute-engine/numerics/unit-data.js';
export { UnsupportedProgram };

type Scope = Map<string | number, string>;
const quote = (s: string) => JSON.stringify(s);
const constants = new Map(
  Object.entries({
    True: 'true',
    False: 'false',
    Pi: 'Math.PI',
    i: 'R.imaginary',
    StandardGravity: 'R.quantity(9.80665,"m/s^2")',
    ExponentialE: 'Math.E',
    Nothing: 'null',
    NaN: 'NaN',
    PositiveInfinity: 'Infinity',
    NegativeInfinity: '-Infinity',
    Missing: 'undefined',
    EmptySet: 'R.Set()',
  })
);

export function lowerMachineProgram(
  ce: ComputeEngine,
  names: string[],
  plan: ReturnType<typeof verifyMachinePlan>
) {
  const { statements, sites, key } = plan;
  const types = statements.filter((s) =>
    ['DeclareType', 'DeclareSumType'].includes(operator(s))
  );

  let scratch: ComputeEngine | undefined;
  const engine = () =>
    (scratch ??= new ComputeEngine({ precision: 'machine' }));
  const required = new Set<string>();
  const math: ReturnType<typeof machineMath> = Object.create(null);
  const runtime = machineRuntime(math);
  const random = machineRandom();
  const { symbolic } = plan;
  const globals: Scope = new Map();
  const layouts = new Map<string, { fields: string[]; kind: string }>();
  let next = 0;
  const sequences = new Set<string>();
  const fresh = () => 's' + next++;
  const fail = (node: Node, reason?: string): never => {
    throw new UnsupportedProgram(node, reason);
  };
  const id = (node: Node) => symbol(node) || fail(node);
  const prelude: string[] = [];
  for (const name of names) {
    const local = fresh();
    globals.set(name, local);
    for (const binding of plan.bindings)
      if (binding.kind === 'external' && binding.name === name)
        globals.set(binding.index, local);
    prelude.push('const ' + local + ' = _[' + quote(name) + '];');
  }
  for (const t of types) {
    const [name, ...metadata] = operands(t);
    const cases = metadata.filter((c) => operator(c) !== 'Dictionary');
    const variant = operator(t) === 'DeclareSumType';
    const tags = variant
      ? cases.map((c) => stringValue(operands(c)[0]) || fail(c))
      : [id(name)];
    for (const tag of tags) {
      const type = ce._typeResolver.resolve(tag);
      if (type?.alias && !variant) continue;
      const def = type?.def;
      let fields: string[] = [];
      if (typeof def === 'object' && def.kind === 'tuple')
        fields = def.elements.map((e) => e.name || fail(t));
      else if (
        typeof def === 'object' &&
        (def.kind === 'record' || def.kind === 'object')
      )
        fields = Object.keys(def.elements);
      else if (
        !variant ||
        stringValue(operands(cases[tags.indexOf(tag)])[1]) !== 'nothing'
      )
        fail(t, 'Cannot resolve layout of ' + tag);
      const kind = variant
        ? 'variant'
        : typeof def === 'object'
          ? def.kind
          : fail(t);
      layouts.set(tag, { fields, kind });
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
  }

  const dispatch = new Map<string, string>();
  for (const name of plan.methods.keys()) dispatch.set(name, fresh());

  function methodBodies(env: Scope) {
    const code: string[] = [];
    for (const [name, cases] of plan.methods) {
      const arms: string[] = [];
      if (cases.has('number') && cases.has('integer')) fail(statements[0]);
      for (const [receiver, body] of cases) {
        const layout = layouts.get(receiver);
        let test = 'R.tag(x)===' + quote(receiver);
        if (receiver === 'integer') test = 'Number.isInteger(x)';
        else if (receiver === 'number' || receiver === 'string')
          test = 'typeof x===' + quote(receiver);
        else if (!layout) fail(body, 'Unknown protocol receiver.');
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

  function resolve(node: Node, name: string, env: Scope): string {
    const binding = key(node, name);
    if (typeof binding === 'number') return env.get(binding) ?? fail(node);
    const local = env.get(binding) ?? dispatch.get(name) ?? constants.get(name);
    if (local) return local;
    if (
      /^[A-Z_]/.test(name) &&
      (tensors.has(name) ||
        mathHeads.has(name) ||
        Object.hasOwn(random, name) ||
        Object.hasOwn(runtime, name))
    ) {
      // Draws close over the invocation's seed stack.
      return Object.hasOwn(random, name)
        ? 'R.' + name
        : plan.service(node, name);
    }
    if (
      symbolic &&
      !operator(node) &&
      plan.propositions.has(plan.references.get(node) ?? -1)
    )
      return 'R.Symbol(' + quote(name) + ')';
    return fail(node, 'Unresolved machine binding `' + name + '`.');
  }

  function pattern(node: Node, env: Scope, bind: boolean): string {
    const args = operands(node);
    switch (operator(node)) {
      case 'Typed':
        if (stringValue(args[1])?.includes('broadcastable')) return fail(node);
        return pattern(args[0], env, bind);
      case 'Tuple':
      case 'List':
        return '[' + args.map((n) => pattern(n, env, bind)).join(',') + ']';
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

  function field(node: Node, env: Scope): string {
    const [object, key] = operands(node);
    const name = stringValue(key);
    if (!name || Object.hasOwn(Object.prototype, name) || name === 'prototype')
      return fail(node);
    return '(' + expr(object, env) + ')[' + quote(name) + ']';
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
      const binding = plan.bindings[index];
      if (
        !env.has(index) &&
        !(binding.form === 'type' && env.has(binding.name))
      )
        fail(node, 'Missing capture of `' + binding.name + '`.');
    }
    const local = new Map(env);
    // A composition of unary/scalar pointwise operations already
    // threads through lists. Exclude effects, reductions and products
    // where two list operands might select matrix multiplication.
    let usesArgument = false;
    function pointwise(x: Node, param: Node): boolean {
      if (!operator(x)) {
        if (machineValue(x) !== null) return true;
        if (
          !plan.references.has(param) ||
          plan.references.get(param) !== plan.references.get(x)
        )
          return false;
        usesArgument = true;
        return true;
      }
      const op = operator(x);
      if (op === 'Block' && operands(x).length === 1)
        return pointwise(operands(x)[0], param);
      return (
        mathHeads.has(op) &&
        !env.has(key(x, op)) &&
        op !== 'Multiply' &&
        op !== 'Power' &&
        operands(x).every((child) => pointwise(child, param))
      );
    }
    const args = params.map((p) => {
      if (params.length === 1 && operator(p) === 'Typed') {
        const [target, type] = operands(p);
        if (
          stringValue(type) === 'broadcastable<real>' &&
          pointwise(body, target) &&
          usesArgument
        )
          return pattern(target, local, true);
      }
      return pattern(p, local, true);
    });
    if (!params.length && hasPlaceholder(body)) {
      const implicit = fresh();
      local.set('_', implicit);
      args.push(implicit);
    }
    const value = operator(body) === 'Typed' ? operands(body)[0] : body;
    const slice =
      operator(value) === 'Block' && numericalSlice(engine, plan, value, local);
    const code = slice
      ? 'return ' + slice + ';'
      : operator(value) === 'Block'
        ? block(operands(value), local, true)
        : 'return ' + expr(value, local) + ';';
    return 'function ' + name + '(' + args.join(',') + '){' + code + '}';
  }

  function condition(node: Node, env: Scope) {
    const code = expr(node, env);
    // An untyped parameter can receive a list even if the body alone
    // infers boolean for a comparison. Only omit the check for a known
    // scalar operation or a condition already lowered here.
    const head = operator(node);
    if (
      !env.has(key(node, head)) &&
      (head === 'And' ||
        head === 'Or' ||
        head === 'IsTrue' ||
        head === 'IsMissing' ||
        head === 'IsError' ||
        (relations.has(head) && sites.scalar.has(node)))
    )
      return code;
    return 'R.condition(' + code + ')';
  }

  function iterate(node: Node, env: Scope, build: boolean): string {
    const [body, ...clauses] = operands(node);
    const local = new Map(env);
    const out = fresh();
    let code = build ? 'const ' + out + '=[];' : '';
    for (const c of clauses) {
      if (operator(c) !== 'Element') return fail(c);
      const [binding, collection, ...conditions] = operands(c);
      const source = expr(collection, local);
      code +=
        'for(const ' +
        pattern(binding, local, true) +
        ' of R.items(' +
        source +
        ')){';
      for (const guard of conditions)
        code += 'if(!(' + condition(guard, local) + '))continue;';
    }
    if (build) {
      if (!clauses.length) return fail(node);
      code +=
        out + '.push(' + expr(body, local) + ');' + '}'.repeat(clauses.length);
      return '(()=>{' + code + 'return ' + out + ';})()';
    }
    if (!clauses.length) code += 'while(true){';
    return (
      code + statement(body, local, false) + '}'.repeat(clauses.length || 1)
    );
  }

  function match(node: Node, env: Scope, asStatement = false): string {
    const [subject, ...cases] = operands(node);
    const v = fresh();
    let code = asStatement
      ? '{const ' + v + '=' + expr(subject, env) + ';'
      : '((' + v + ')=>{';
    for (const c of cases) {
      if (operator(c) !== 'MatchCase') return fail(c);
      const [pattern, ...parts] = operands(c);
      // Each matching alternative runs its guard in source order.
      const arms =
        operator(pattern) === 'Alternatives' && parts.length === 2
          ? operands(pattern)
          : [pattern];
      for (const p of arms) {
        const local = new Map(env);
        const conditions = lowerPattern(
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

  function expr(node: Node, env: Scope): string {
    const head = operator(node);
    if (!head) {
      const s = stringValue(node);
      if (s !== null) return quote(s);
      const n = machineValue(node);
      if (n !== null) return String(n);
      return resolve(node, id(node), env);
    }
    const slice = numericalSlice(engine, plan, node, env);
    if (slice) return slice;
    const args = operands(node);
    const [a, b, c] = args;
    const read = (n: Node) => expr(n, env);
    const argument = (x: Node) =>
      operator(x) === 'Spread' ? '...' + read(operands(x)[0]) : read(x);
    if (env.has(key(node, head)) && !layouts.has(head) && head !== 'Function')
      return (
        env.get(key(node, head)) + '(' + args.map(argument).join(',') + ')'
      );
    switch (head) {
      case 'Typed':
        return read(a);
      case 'Function':
        return '(' + fn(node, env) + ')';
      case 'Block':
        return '(()=>{' + block(args, new Map(env), true) + '})()';
      case 'If':
        return (
          '(' +
          condition(a, env) +
          '?' +
          read(b) +
          ':' +
          (args.length > 2 ? read(c) : 'undefined') +
          ')'
        );
      case 'And':
      case 'Or':
        if (
          symbolic &&
          args.length > 1 &&
          args.some((x) => operator(x) === 'Spread')
        )
          return fail(node);
        if (symbolic)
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
        return (
          '(' +
          args
            .map((x) => condition(x, env))
            .join(head === 'And' ? '&&' : '||') +
          ')'
        );
      case 'Match':
        return match(node, env);
      case 'Choose':
        return (
          plan.service(node, 'Binomial') + '(' + args.map(read).join(',') + ')'
        );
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
      case 'Field':
        return field(node, env);
      case 'Dictionary':
        return (
          '({__proto__:null,' +
          args
            .map((kv) => {
              if (operator(kv) === 'Spread')
                return '...' + read(operands(kv)[0]);
              if (operator(kv) !== 'KeyValuePair') return fail(kv);
              const [key, value] = operands(kv);
              return '[' + read(key) + ']:' + read(value);
            })
            .join(',') +
          '})'
        );
      case 'BitRotateLeft':
      case 'BitRotateRight': {
        const width = machineValue(c);
        if (
          width &&
          width > 0 &&
          width <= 32 &&
          Number.isInteger(width) &&
          operator(a) === 'Multiply' &&
          operands(a).length === 2 &&
          !sites.reversed.has(a) &&
          !env.has(key(a, 'Multiply'))
        ) {
          required.add('Multiply').add('Add').add('Mod');
          return (
            resolve(node, head, env) +
            '(R.residue(' +
            operands(a).map(read).join(',') +
            ',0,' +
            2 ** width +
            '),' +
            read(b) +
            ',' +
            width +
            ')'
          );
        }
        break;
      }
      case 'Mod': {
        // A word product can overflow the significand before the low
        // bits are read. Keep the reduction at the consuming operation.
        const [product, offset] = operands(a);
        if (
          operator(a) === 'Multiply' &&
          operands(a).length === 2 &&
          !sites.reversed.has(a) &&
          !env.has(key(a, 'Multiply'))
        ) {
          required.add('Multiply').add('Add').add('Mod');
          return (
            'R.residue(' +
            operands(a).map(read).join(',') +
            ',0,' +
            read(b) +
            ')'
          );
        }
        if (
          operator(a) === 'Add' &&
          !env.has(key(a, 'Add')) &&
          !env.has(key(product, 'Multiply')) &&
          !sites.reversed.has(a) &&
          !sites.reversed.has(product) &&
          operands(a).length === 2 &&
          operator(product) === 'Multiply' &&
          operands(product).length === 2
        ) {
          required.add('Multiply').add('Add').add('Mod');
          return (
            'R.residue(' +
            [...operands(product), offset, b].map(read).join(',') +
            ')'
          );
        }
        break;
      }
      case 'Coalesce': {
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
      case 'Timing':
        return 'R.Timing(()=>' + read(a) + ')';
      case 'Module':
        if (symbol(a) === 'Quantity') return 'R.quantity';
        return fail(node);
      case 'MatchesType': {
        if (operator(b) !== 'TypeFrom') return fail(node);
        const type = stringValue(operands(b)[0]) ?? fail(b);
        const value = read(a);
        if (layouts.has(type))
          return '(R.tag(' + value + ')===' + quote(type) + ')';
        switch (type) {
          case 'integer':
            return 'Number.isInteger(' + value + ')';
          case 'string':
          case 'number':
            return '(typeof ' + value + '===' + quote(type) + ')';
          case 'record':
            return 'R.isRecord(' + value + ')';
          case '!missing':
            return '(!R.IsMissing(' + value + '))';
          case 'error':
            return 'R.IsError(' + value + ')';
          case '!error':
            return '(!R.IsError(' + value + '))';
          default:
            return fail(node);
        }
      }
      case 'Quantity':
      case 'UnitConvert': {
        const unit = symbol(b);
        return (
          (head === 'Quantity' ? 'R.quantity(' : 'R.UnitConvert(') +
          read(a) +
          ',' +
          (unit && !env.has(unit)
            ? quote(unit)
            : operator(b) === 'Evaluate' && symbol(operands(b)[0])
              ? read(operands(b)[0])
              : read(b)) +
          ')'
        );
      }
      case 'Apply':
        return '(' + read(a) + ')(' + args.slice(1).map(read).join(',') + ')';
      case 'Pipe': {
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
        const input = fresh();
        local.set('_', input);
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
        const stage = operands(b).some(
          (x) =>
            symbol(x) === '_' ||
            (operator(x) === 'Spread' && symbol(operands(x)[0]) === '_')
        )
          ? expr(b, local)
          : '(' + read(b) + ')(' + input + ')';
        return '((' + input + ')=>' + stage + ')(' + read(a) + ')';
      }
      case 'WithRandomSeed':
        return 'R.seed(' + read(a) + ',()=>' + read(b) + ')';
      case 'Print':
        return (
          '(_log(' +
          plan.registerLog(node) +
          ',R.line(' +
          args.map(read).join(',') +
          ')),null)'
        );
    }
    // A comparison chain can stop before evaluating a later argument.
    const relation = relations.get(head);
    if (relation) {
      if (
        head === 'LessEqual' &&
        args.length === 3 &&
        (operator(b) || symbol(b)) &&
        !args.some((x) => operator(x) === 'Spread')
      ) {
        const middle = fresh();
        const left = fresh();
        return (
          '((' +
          left +
          ',' +
          middle +
          ')=>R.condition(R.LessEqual(' +
          left +
          ',' +
          middle +
          '))&&R.condition(R.LessEqual(' +
          middle +
          ',' +
          read(c) +
          ')))(' +
          read(a) +
          ',' +
          read(b) +
          ')'
        );
      }
      if (args.length !== 2 || args.some((x) => operator(x) === 'Spread'))
        return fail(node, 'Cannot lower a comparison chain.');
    }
    if (relation && sites.scalar.has(node) && !sites.reversed.has(node))
      return '(' + read(a) + relation + read(b) + ')';
    const callee = resolve(node, head, env);
    if (sites.reversed.has(node)) {
      // Evaluate right first but preserve argument positions for subtraction
      // and ordered comparisons. Each operand is evaluated exactly once.
      return '((r,l)=>' + callee + '(l,r))(' + read(b) + ',' + read(a) + ')';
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
    switch (operator(node)) {
      case 'Declare': {
        const meta = args.at(-1)!;
        const attrs = operator(meta) === 'Dictionary' ? operands(meta) : [];
        const init = attrs.find((p) => symbol(operands(p)[0]) === 'value');
        const constant = attrs.some(
          (p) => symbol(operands(p)[0]) === 'constant'
        );
        const name = symbol(a);
        const initializer = init && operands(init)[1];
        const scope = new Map(env);
        if (
          outer &&
          name &&
          outer.has(name) &&
          operator(initializer) !== 'Function'
        )
          scope.set(name, outer.get(name)!);
        const value = init ? '=' + expr(operands(init)[1], scope) : '';
        return (
          (constant && !plan.bindings[plan.references.get(a) ?? -1]?.mutable
            ? 'const '
            : 'let ') +
          pattern(a, env, false) +
          value +
          ';' +
          done
        );
      }
      case 'Block':
        return '{' + block(args, new Map(env), tail) + '}';
      case 'If':
        return (
          'if(' +
          condition(a, env) +
          '){' +
          statement(b, env, tail) +
          '}' +
          (args.length > 2 ? 'else{' + statement(c, env, tail) + '}' : '')
        );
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
        if (
          operator(a) === 'Tuple' &&
          operands(a).some((x) => operator(x) === 'At')
        ) {
          const rhs = fresh();
          const writes = operands(a).map((target, i) => {
            if (operator(target) !== 'At')
              return pattern(target, env, false) + '=' + rhs + '[' + i + '];';
            const [root, ...ix] = operands(target);
            const call =
              'R.store(' +
              read(root) +
              ',' +
              ix.map(read).join(',') +
              ',' +
              rhs +
              '[' +
              i +
              ']);';
            return symbol(root) ? pattern(root, env, false) + '=' + call : call;
          });
          return (
            '{const ' + rhs + '=' + read(b) + ';' + writes.join('') + '}' + done
          );
        }
        if (operator(a) === 'At')
          return (
            'R.store(' +
            operands(a).map(read).join(',') +
            ',' +
            read(b) +
            ');' +
            done
          );
        const rhs =
          operator(b) === 'ReplaceAt' &&
          symbol(a) &&
          symbol(a) === symbol(operands(b)[0])
            ? 'R.store(' + operands(b).map(read).join(',') + ')'
            : read(b);
        return '(' + pattern(a, env, false) + '=' + rhs + ');' + done;
      }
      case 'AddTo': {
        required.add('Add');
        if (operator(a) === 'At') {
          const [root, ...indices] = operands(a);
          return (
            prefix +
            pattern(root, env, false) +
            '=R.increment(' +
            read(root) +
            ',[' +
            indices.map(read).join(',') +
            '],()=>' +
            read(b) +
            ');'
          );
        }
        const name = pattern(a, env, false);
        return prefix + name + '=R.Add(' + name + ',' + read(b) + ');';
      }
      default:
        return prefix + read(node) + ';';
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
            (pair) => symbol(operands(pair)[0]) !== 'description'
          )
        )
          fail(attributes, 'Cannot preserve these function attributes.');
        const key = id(name);
        // Erasure cannot select a clause by argument type or arity.
        if (functions.has(key))
          fail(node, 'Cannot select an overload of `' + key + '`.');
        functions.set(key, [name, definition]);
        pattern(name, env, true);
      } else {
        if (head === 'Declare') pattern(operands(node)[0], env, true);
        values.push(node);
      }
    }
    const code: string[] = nodes === statements ? methodBodies(env) : [];
    for (const [name, [binder, definition]] of functions) {
      const local = env.get(key(binder, name))!;
      const layout = nodes === statements && layouts.get(name);
      if (layout && layout.kind === 'record') {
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
    for (const [i, node] of values.entries()) {
      const tail = result && i === values.length - 1;
      if (operator(node) === 'RuntimeError' && (!tail || nodes === statements))
        fail(node, 'Cannot report an unhandled error.');
      code.push(statement(node, env, tail, outer));
    }
    if (result && !values.length) code.push('return null;');
    return code.join('\n');
  }

  const code = prelude.join('\n') + '\n' + block(statements, globals, true);
  for (const [site, { name, arity }] of plan.calls) {
    if (
      [
        'Subset',
        'SubsetEqual',
        'Intersection',
        'Complement',
        'SetMinus',
        'SymmetricDifference',
        'Combinations',
        'KroneckerDelta',
        'Implies',
        'Equivalent',
      ].includes(name) &&
      arity !== 2
    )
      fail(site, 'Expected two operands for ' + name + '.');
    if (
      [
        'Round',
        'Real',
        'Conjugate',
        'Sinc',
        'Simplify',
        'Zeros',
        'Log2',
      ].includes(name) &&
      arity !== 1
    )
      fail(site, 'Expected one operand for ' + name + '.');
    if (name === 'BesselI' && arity !== 2) fail(site);
    if ((name === 'Kernel' || name === 'RowReduce') && arity !== 2)
      fail(site, 'Expected a modular matrix operation.');
    if (
      tensors.has(name) &&
      arity !==
        (['MatrixMultiply', 'Dot', 'Cross', 'LinearSolve'].includes(name)
          ? 2
          : 1)
    )
      fail(site, 'Unsupported tensor signature.');
    // A first-class Log or a spread needs both numerical signatures.
    if (mathHeads.has(name))
      required.add(
        name === 'Log' && arity !== 'dynamic' ? name + '/' + arity : name
      );
    if (name === 'Sum') required.add('Add');
    if (name === 'Product') required.add('Multiply');
  }

  const tensorOps = new Set(
    [...plan.calls.values()]
      .map((x) => x.name)
      .filter((name) => tensors.has(name))
  );
  if (sites.products.size) tensorOps.add('MatrixMultiply');
  const kernels: ReturnType<typeof machineTensors> = tensorOps.size
    ? machineTensors(engine(), tensorOps)
    : {};
  if (required.size)
    Object.assign(
      math,
      machineMath(engine(), kernels.MatrixMultiply, required)
    );
  const ops = plan.link({ ...math, ...runtime, ...kernels });
  return {
    code,
    logs: plan.logs,
    runtime: () => ({ ...runtime, ops, ...machineRandom() }),
  };
}
