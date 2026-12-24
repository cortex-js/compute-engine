/** Private program layer for procedures that update enclosing bindings.
 * Emit one lexical scope per invocation. Only generated identifiers enter
 * the code. Values crossing a call have a known representation. */
import type { ComputeEngine } from '../compute-engine.js';
import { entryOf } from '../compute-engine/compilation/ir/ir.js';
import {
  sliceProgram,
  tables,
  type SliceOptions,
} from '../compute-engine/compilation/ir/index.js';
import { printJavaScript } from '../compute-engine/compilation/ir/print-js.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operand,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import { numericConstant } from './program-constants.js';
import { canonicalLibraryName } from './library-names.js';

type Kind = 'real' | 'string' | 'strings' | 'truth' | 'symbol';
type Value = { kind: Kind; code: string };
type Scope = Map<string, Value>;
type Procedure = {
  body: Node;
  params: Node[];
  console: boolean;
};

export class UnsupportedEffect extends Error {
  constructor(readonly node: Node) {
    super(
      `Unsupported procedure operation \`${operator(node) || symbol(node)}\`.`
    );
  }
}

function requireForm(ok: unknown, node: Node): asserts ok {
  if (!ok) throw new UnsupportedEffect(node);
}

// Scalar expressions between effects use the same target and passes as a
// numerical program. Inputs are lexical reads of compiler-owned locals.
function scalar(ce: ComputeEngine, node: Node, values: Value[]): Value {
  const head = operator(node);
  const arity = head === 'Abs' || head === 'N' ? 1 : 2;
  requireForm(
    values.length === arity && values.every((v) => v.kind === 'real'),
    node
  );
  const args = values.map((_, i) => 'epsilOperand' + i);
  const options: SliceOptions = {
    target: 'javascript',
    constantFold: false,
    vars: Object.fromEntries(args.map((name, i) => [name, values[i].code])),
  };
  const ir = sliceProgram(ce.box([head, ...args]), options);
  const result = entryOf(ir).results[0];
  requireForm(
    result.shape.length === 0 &&
      (result.lane === 'real' || result.lane === 'boolean'),
    node
  );
  const { rows, syntax } = tables(options, ir);
  const { code, preambleOnce } = printJavaScript(
    ir,
    rows,
    undefined,
    syntax,
    undefined,
    undefined,
    true
  );
  requireForm(!preambleOnce, node);
  return { kind: result.lane === 'boolean' ? 'truth' : 'real', code };
}

export function lowerEffects(
  ce: ComputeEngine,
  definitions: Node[],
  body: Node[],
  inputs: string[],
  free: Map<number, string>,
  checkpoints: boolean,
  kernels: ReadonlyMap<
    string,
    (arity: number) => { code: string; preamble?: string; names: string[] }
  >
) {
  const globals: Scope = new Map();
  const procedures = new Map<string, Procedure>();
  const active = new Set<string>();
  const used = new Set<string>();
  const specializations = new Map<string, string>();
  const functions: string[] = [];
  const lines: string[] = [];
  const mutable = new Set<string>();
  const symbols = new Set<string>();
  let logs = false;
  let next = 0;
  const fresh = () => 'epsilLocal' + next++;

  for (const arg of ['epsilOperand0', 'epsilOperand1']) {
    requireForm(!ce.lookupDefinition(arg), body[0]);
    ce.declare(arg, 'real');
  }
  for (const name of inputs) {
    const code = fresh();
    lines.push(`const ${code} = _[${JSON.stringify(name)}];`);
    globals.set(name, { kind: 'real', code });
  }
  for (const def of definitions) {
    const name = symbol(operand(def, 1));
    requireForm(
      name && !canonicalLibraryName(name) && !ce.lookupDefinition(name),
      def
    );
    const literal = operands(def)[1];
    const [result, ...params] = operands(literal);
    requireForm(
      operator(literal) === 'Function' &&
        operands(def).length === 2 &&
        operator(result) === 'Typed',
      def
    );
    const annotation = stringValue(operand(result, 2));
    requireForm(annotation, result);
    const signature = ce.type(annotation).type;
    requireForm(
      typeof signature === 'object' &&
        signature.kind === 'signature' &&
        signature.result === 'unknown' &&
        signature.effects !== undefined &&
        signature.effects !== 'any' &&
        signature.effects.includes('scope') &&
        signature.effects.every(
          (e) => e === 'scope' || e === 'console' || e === 'state'
        ),
      result
    );
    procedures.set(name, {
      body: operands(result)[0],
      params,
      console: signature.effects.includes('console'),
    });
  }

  // Isolate the printer's temporary names. Each numerical body and its
  // constants are constructed once, outside the invocation's local state.
  const preamble: string[] = [];
  const targets = new Map<string, { target: string; names: string[] }>();

  function value(node: Node, scope: Scope): Value {
    const name = symbol(node);
    if (name) {
      const local = scope.get(name);
      if (local) return local;
      // Only a bare, validated free symbol crosses this boundary. Its
      // spelling suffices for printing and an undecided test against a real.
      const start =
        typeof node === 'object' && 'sourceOffsets' in node
          ? node.sourceOffsets?.[0]
          : undefined;
      requireForm(start !== undefined && free.get(start) === name, node);
      symbols.add(name);
      return { kind: 'symbol', code: JSON.stringify(name) };
    }
    const text = stringValue(node);
    if (text !== null) return { kind: 'string', code: JSON.stringify(text) };
    const number = machineValue(node);
    if (number !== null && Number.isFinite(number))
      return {
        kind: 'real',
        code: Object.is(number, -0) ? '-0' : String(number),
      };

    const head = operator(node);
    const args = operands(node);
    if (head === 'List') {
      const parts = args.map((item) => {
        const spread = operator(item) === 'Spread';
        const part = value(spread ? operands(item)[0] : item, scope);
        requireForm(part.kind === (spread ? 'strings' : 'string'), item);
        return (spread ? '...' : '') + part.code;
      });
      return { kind: 'strings', code: '[' + parts.join(', ') + ']' };
    }
    const parts = args.map((a) => value(a, scope));
    const prepare = kernels.get(head);
    if (prepare) {
      requireForm(
        !scope.has(head) && parts.every((p) => p.kind === 'real'),
        node
      );
      // Only supplied arguments cross the boundary. The engine fills
      // omitted parameters inside the specialization for this arity.
      const key = JSON.stringify([head, parts.length]);
      let kernel = targets.get(key);
      if (!kernel) {
        const plan = prepare(parts.length);
        kernel = { target: fresh(), names: plan.names };
        targets.set(key, kernel);
        preamble.push(
          `const ${kernel.target} = (() => {
${plan.preamble ?? ''}
return _ => ${plan.code};
})();`
        );
      }
      const fields = kernel.names.map((key, i) => key + ': ' + parts[i].code);
      return {
        kind: 'real',
        code: `${kernel.target}({${fields.join(', ')}})`,
      };
    }
    const [a, b] = parts;
    if (head === 'Length' && parts.length === 1 && a.kind === 'strings')
      return { kind: 'real', code: a.code + '.length' };
    if (head === 'String')
      return { kind: 'string', code: format(parts, '', node) };
    if (
      head === 'Equal' &&
      parts.length === 2 &&
      ((a.kind === 'symbol' && b.kind === 'real') ||
        (a.kind === 'real' && b.kind === 'symbol'))
    )
      // A numerical call may poll the host even when the comparison is
      // undecided. Keep its evaluation at the original site.
      return {
        kind: 'truth',
        code: `void (${a.kind === 'real' ? a.code : b.code})`,
      };
    if (head === 'IsTrue' && parts.length === 1 && a.kind === 'truth')
      return { kind: 'truth', code: `(${a.code} === true)` };
    if (
      [
        'Add',
        'Subtract',
        'Equal',
        'NotEqual',
        'ApproxEqual',
        'NotApproxEqual',
        'Less',
        'LessEqual',
        'Greater',
        'GreaterEqual',
        'Abs',
        'N',
      ].includes(head)
    )
      return scalar(ce, node, parts);
    throw new UnsupportedEffect(node);
  }

  function format(parts: Value[], separator: string, node: Node) {
    requireForm(
      parts.every((v) => ['string', 'real', 'symbol'].includes(v.kind)),
      node
    );
    // Format the actual machine result, including the target's spelling
    // of infinities. Recovering a rational here would change its value.
    const texts = parts.map((v) =>
      v.kind === 'real' ? `_SYS.tnum(${v.code})` : v.code
    );
    return `_SYS.tjoinl([${texts.join(', ')}], "${separator}")`;
  }

  function statement(node: Node, scope: Scope, canLog: boolean): string {
    const head = operator(node);
    const args = operands(node);
    if (head === 'Assign') {
      const name = symbol(args[0]);
      requireForm(
        name && mutable.has(name) && scope.get(name) === globals.get(name),
        node
      );
      const rhs = value(args[1], scope);
      const slot = globals.get(name)!;
      requireForm(slot.kind === rhs.kind && args.length === 2, node);
      return `${slot.code} = ${rhs.code};`;
    }
    if (head === 'If') {
      requireForm(args.length === 3 && operator(args[0]) === 'IsTrue', node);
      const test = value(args[0], scope);
      return `if (${test.code}) ${block(args[1], scope, canLog)} else ${block(args[2], scope, canLog)}`;
    }
    const parts = args.map((a) => value(a, scope));
    if (head === 'Print') {
      requireForm(canLog, node);
      logs = true;
      return `_log(${format(parts, ' ', node)});`;
    }
    const definition = procedures.get(head);
    requireForm(definition && !scope.has(head) && !active.has(head), node);
    requireForm(canLog || !definition.console, node);
    // Procedure calls bypass boxing. Complete trailing literal defaults
    // before choosing a specialization, never in the caller's scope.
    for (const param of definition.params.slice(parts.length)) {
      requireForm(operator(param) === 'Optional', node);
      const fallback = operands(param)[1];
      requireForm(!symbol(fallback), param);
      parts.push(value(fallback, globals));
    }
    const key = JSON.stringify([head, ...parts.map((p) => p.kind)]);
    let target = specializations.get(key);
    if (!target) {
      target = fresh();
      active.add(head);
      used.add(head);
      const { params } = definition;
      requireForm(params.length === parts.length, node);
      const locals = new Map(globals);
      const formals = params.map((param, index) => {
        if (operator(param) === 'Optional') param = operands(param)[0];
        const typed = operator(param) === 'Typed';
        const name = symbol(typed ? operand(param, 1) : param);
        const kind = parts[index].kind;
        requireForm(
          name &&
            !locals.has(name) &&
            !procedures.has(name) &&
            (!typed || stringValue(operand(param, 2)) === kind),
          param
        );
        const code = fresh();
        locals.set(name, { kind, code });
        return code;
      });
      const code = block(definition.body, locals, definition.console);
      functions.push(`function ${target}(${formals.join(', ')}) ${code}`);
      specializations.set(key, target);
      active.delete(head);
    }
    return `${target}(${parts.map((p) => p.code).join(', ')});`;
  }

  function block(node: Node, scope: Scope, canLog: boolean) {
    requireForm(operator(node) === 'Block', node);
    return (
      '{\n' +
      operands(node)
        .map((s) => statement(s, scope, canLog))
        .join('\n') +
      '\n}'
    );
  }

  // All state is initialized before a call can capture it. Reads inside
  // a procedure resolve against the defining scope, never the caller.
  for (const [index, node] of body.entries()) {
    if (checkpoints) lines.push('_check();');
    if (index === body.length - 1) {
      const result = value(node, globals);
      requireForm(['real', 'string', 'strings'].includes(result.kind), node);
      lines.push(`return ${result.code};`);
    } else if (operator(node) === 'Declare') {
      const [target, options] = operands(node);
      const name = symbol(target);
      requireForm(name && !globals.has(name) && !procedures.has(name), node);
      const literal = numericConstant(node);
      if (literal !== undefined) {
        globals.set(name, value(literal, globals));
        continue;
      }
      const [pair] = operands(options);
      requireForm(
        operands(node).length === 2 &&
          operator(options) === 'Dictionary' &&
          operands(options).length === 1 &&
          symbol(operand(pair, 1)) === 'value',
        node
      );
      const init = value(operands(pair)[1], globals);
      requireForm(['real', 'string', 'strings'].includes(init.kind), node);
      const code = fresh();
      lines.push(`let ${code} = ${init.code};`);
      globals.set(name, { kind: init.kind, code });
      mutable.add(name);
    } else lines.push(statement(node, globals, true));
  }
  for (const [name, def] of procedures) requireForm(used.has(name), def.body);
  return {
    code: `(() => {\n${[...functions, ...lines].join('\n')}\n})()`,
    preamble: preamble.join('\n'),
    logs,
    symbols: [...symbols],
  };
}
