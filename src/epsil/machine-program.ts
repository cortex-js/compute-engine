/** Structured closed programs. Names become lexical slots, types become
 * constructor layouts, and numerical operations use the shared target.
 * Only compiler-owned identifiers and quoted data enter generated code. */
import type { ComputeEngine, Expression } from '../compute-engine.js';
import { isDictionary, isFunction } from '../compute-engine/boxed-expression/type-guards.js';
import { isMatrixTyped } from '../compute-engine/boxed-expression/arithmetic-power.js';
import { isCollectionShaped } from '../compute-engine/collection-utils.js';
import { isLibraryOperator } from '../compute-engine/library-shadowing.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operator,
  operands,
  symbol,
  stringValue,
} from '../math-json/utils.js';
import { machineRandom } from './machine-random.js';
import { machineRuntime } from './machine-runtime.js';

import { lowerPattern, UnsupportedProgram } from './machine-patterns.js';
import { getUnitScale } from '../compute-engine/numerics/unit-data.js';
export { UnsupportedProgram };

type Scope = Map<string, string>;
const quote = (s: string) => JSON.stringify(s);
const constants = new Map(
  Object.entries({
    True: 'true',
    False: 'false',
    Pi: 'Math.PI',
    ExponentialE: 'Math.E',
    Nothing: 'null',
    NaN: 'NaN',
    PositiveInfinity: 'Infinity',
    NegativeInfinity: '-Infinity',
    Missing: 'undefined',
  })
);

const relations = new Map([
  ['Less', '<'], ['LessEqual', '<='], ['Greater', '>'], ['GreaterEqual', '>='],
  ['Equal', '==='], ['NotEqual', '!=='],
]);

type Sites = {
  scalar: Set<string>;
  reversed: Map<string, string[]>;
};

// Inspect types before erasure. A scalar short circuit would lose the
// shape of an operand that it skips, and can skip effects of a vector If.
function checkOperation(node: Expression, statement: Node, sites: Sites): void {
  if (isDictionary(node)) {
    for (const value of node.values) checkOperation(value, statement, sites);
    return;
  }
  if (!isFunction(node)) return;
  if (node.isCanonical) {
    const relation = relations.has(node.operator);
    if ((relation || node.operator === 'Add' || node.operator === 'Multiply') &&
        isLibraryOperator(node)) {
      const key = node.sourceOffsets?.join(':');
      if (key && relation && node.nops === 2 &&
          node.ops.every((x) => x.type.matches('real')))
        sites.scalar.add(key);
      // The engine can reorder a sum or product, or turn a > b into b < a.
      // Match moved operands by their original ranges before emitting them.
      const ranges = node.ops.flatMap((x) => x.sourceOffsets ? [x.sourceOffsets] : []);
      if (ranges.some(([start], i) => i && start < ranges[i - 1][0]) && !node.isPure) {
        if (!key || node.nops !== 2)
          throw new UnsupportedProgram(statement, 'Cannot reorder effectful operands.');
        sites.reversed.set(key, ranges.map((r) => r.join(':')));
      }
    }
    switch (node.operator) {
      case 'If':
      case 'And':
      case 'Or': {
        const conditions = node.operator === 'If' ? [node.op1] : node.ops;
        if (!isLibraryOperator(node)) break;
        for (const test of conditions) {
          if (isCollectionShaped(test))
            throw new UnsupportedProgram(statement, 'Cannot select branches with a list condition.');
        }
        break;
      }
      case 'MatrixPower':
      case 'Multiply':
        if (isLibraryOperator(node) && (node.operator === 'MatrixPower' ||
            (node.ops.some(isMatrixTyped) && node.ops.filter(isCollectionShaped).length > 1)))
          throw new UnsupportedProgram(statement, 'Matrix products require a matrix service.');
        break;
    }
  }
  for (const child of node.ops) checkOperation(child, statement, sites);
}

export function lowerMachineProgram(
  ce: ComputeEngine,
  tree: Node,
  names: string[],
  program: Expression,
  order: readonly number[]
) {
  const raw = operands(tree);
  if (!isFunction(program, 'Program') || !program.isValid || order.length !== raw.length)
    throw new UnsupportedProgram(tree);
  const statements = order.map((i) => raw[i]);
  const sites: Sites = { scalar: new Set(), reversed: new Map() };
  const site = (node: Node) =>
    typeof node === 'object' && 'sourceOffsets' in node ? node.sourceOffsets?.join(':') ?? '' : '';
  for (const [i, node] of program.ops.entries()) {
    // A top-level write reports an error in its value even though the
    // statement itself returns Nothing. NumberFrom can fail dynamically.
    let value = node;
    if (isFunction(node, 'Declare')) {
      const attrs = node.ops.at(-1);
      if (isDictionary(attrs)) value = attrs.get('value') ?? node;
    } else if (isFunction(node, 'Assign')) value = node.op2;
    if (value.type.type === 'never' || isLibraryOperator(value, 'NumberFrom'))
      throw new UnsupportedProgram(statements[i], 'Cannot report an unhandled error.');
    checkOperation(node, statements[i], sites);
  }
  const types = statements.filter((s) =>
    ['DeclareType', 'DeclareSumType'].includes(operator(s))
  );

  const runtime = machineRuntime();
  const random = machineRandom();
  const globals: Scope = new Map();
  const layouts = new Map<string, { fields: string[]; kind: string }>();
  let next = 0;
  let logs = false;
  const sequences = new Set<string>();
  const fresh = () => 'v' + next++;
  const fail = (node: Node, reason?: string): never => {
    throw new UnsupportedProgram(node, reason);
  };
  const id = (node: Node) => symbol(node) || fail(node);
  const prelude: string[] = [];
  for (const name of names) {
    const local = fresh();
    globals.set(name, local);
    prelude.push('const ' + local + ' = _[' + quote(name) + '];');
  }
  for (const t of types) {
    const [name, ...cases] = operands(t);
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

  function resolve(node: Node, name: string, env: Scope): string {
    const local = env.get(name) ?? constants.get(name);
    if (local) return local;
    if (
      /^[A-Z_]/.test(name) &&
      (Object.hasOwn(random, name) || Object.hasOwn(runtime, name))
    )
      return 'R[' + quote(name) + ']';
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
    if (!bind) return env.get(name) ?? fail(node);
    const local = fresh();
    env.set(name, local);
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
    const local = new Map(env);
    const args = params.map((p) => pattern(p, local, true));
    if (!params.length && hasPlaceholder(body)) {
      const implicit = fresh();
      local.set('_', implicit);
      args.push(implicit);
    }
    const value = operator(body) === 'Typed' ? operands(body)[0] : body;
    const code =
      operator(value) === 'Block'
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
    if (!env.has(head) && (head === 'And' || head === 'Or' ||
        head === 'IsTrue' || head === 'IsMissing' || head === 'IsError' ||
        (relations.has(head) && sites.scalar.has(site(node))))) return code;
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
        const conditions = lowerPattern(p, v, local, sequences, layouts, (n) =>
          expr(n, env)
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
    const args = operands(node);
    const [a, b, c] = args;
    const read = (n: Node) => expr(n, env);
    const argument = (x: Node) =>
      operator(x) === 'Spread' ? '...' + read(operands(x)[0]) : read(x);
    if (env.has(head) && !layouts.has(head) && head !== 'Function')
      return env.get(head) + '(' + args.map(argument).join(',') + ')';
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
        return '(' + args.map((x) => condition(x, env)).join(head === 'And' ? '&&' : '||') + ')';
      case 'Match':
        return match(node, env);
      case 'List':
        return (
          '[' +
          args
            .map((x) =>
              operator(x) === 'Spread'
                ? '...' + read(operands(x)[0])
                : (sequences.has(env.get(symbol(x) ?? '') ?? '') ? '...' : '') +
                  read(x)
            )
            .join(',') +
          ']'
        );
      case 'Comprehension':
        return iterate(node, env, true);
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
      case 'Mod': {
        const m = machineValue(b);
        const [product, offset] = operands(a);
        if (
          m &&
          m <= 2 ** 32 &&
          Number.isInteger(Math.log2(m)) &&
          operator(a) === 'Add' &&
          !sites.reversed.has(site(a)) &&
          !sites.reversed.has(site(product)) &&
          operands(a).length === 2 &&
          operator(product) === 'Multiply' &&
          operands(product).length === 2
        )
          return (
            'R.residue(' +
            [...operands(product), offset, b].map(read).join(',') +
            ')'
          );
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
          (unit && !env.has(unit) ? quote(unit) : read(b)) +
          ')'
        );
      }
      case 'Apply':
        return '(' + read(a) + ')(' + args.slice(1).map(read).join(',') + ')';
      case 'Pipe': {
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
        const stage = operands(b).some((x) => symbol(x) === '_')
          ? expr(b, local)
          : '(' + read(b) + ')(' + input + ')';
        return '((' + input + ')=>' + stage + ')(' + read(a) + ')';
      }
      case 'WithRandomSeed':
        return 'R.seed(' + read(a) + ',()=>' + read(b) + ')';
      case 'Print':
        logs = true;
        return '(_log(R.line(' + args.map(read).join(',') + ')),null)';
    }
    // A comparison chain can stop before evaluating a later argument.
    const relation = relations.get(head);
    if (relation) {
      if (args.length !== 2 || args.some((x) => operator(x) === 'Spread'))
        return fail(node, 'Cannot lower a comparison chain.');
    }
    const callee = resolve(node, head, env);
    const reverse = sites.reversed.get(site(node));
    if (reverse) {
      if (args.length !== 2 || site(a) !== reverse[1] || site(b) !== reverse[0])
        return fail(node, 'Cannot match reordered operands.');
      // Evaluate right first but preserve argument positions for subtraction
      // and ordered comparisons. Each operand is evaluated exactly once.
      return '((r,l)=>' + callee + '(l,r))(' + read(b) + ',' + read(a) + ')';
    }
    if (relation && sites.scalar.has(site(node)))
      return '(' + read(a) + relation + read(b) + ')';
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
          (constant ? 'const ' : 'let ') + pattern(a, env, false) + value + ';' + done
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
          return '{const ' + rhs + '=' + read(b) + ';' + writes.join('') + '}' + done;
        }
        if (operator(a) === 'At')
          return (
            'R.store(' + operands(a).map(read).join(',') + ',' + read(b) + ');' + done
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
        if (operator(a) === 'At') {
          const [root, ...indices] = operands(a);
          return (
            prefix + pattern(root, env, false) +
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
    const functions = new Map<string, Node>();
    const values: Node[] = [];
    for (const node of nodes) {
      const head = operator(node);
      if (head === 'DeclareType' || head === 'DeclareSumType') {
        if (nodes !== statements) fail(node);
        continue;
      }
      if (head === 'DefineFunction') {
        const [name, definition, attributes] = operands(node);
        if (attributes && operands(attributes).some(
          (pair) => symbol(operands(pair)[0]) !== 'description'
        )) fail(attributes, 'Cannot preserve these function attributes.');
        const key = id(name);
        // Erasure cannot select a clause by argument type or arity.
        if (functions.has(key)) fail(node, 'Cannot select an overload of `' + key + '`.');
        functions.set(key, definition);
        pattern(name, env, true);
      } else {
        if (head === 'Declare') pattern(operands(node)[0], env, true);
        values.push(node);
      }
    }
    const code: string[] = [];
    for (const [name, definition] of functions)
      code.push(fn(definition, env, env.get(name)));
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
  return { code, logs, runtime: () => ({ ...runtime, ...machineRandom() }) };
}
