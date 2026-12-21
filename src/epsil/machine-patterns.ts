import type { MathJsonExpression as Node } from '../math-json/types.js';
import { operator, operands, symbol } from '../math-json/utils.js';

export class UnsupportedProgram extends Error {
  constructor(
    readonly node: Node,
    reason?: string
  ) {
    super(
      reason ??
        'Unsupported program operation `' +
          (operator(node) || symbol(node)) +
          '`.'
    );
  }
}

/**
 * Return short-circuit tests in traversal order, so a shape test always
 * precedes any reads of its fields. The caller evaluates the subject once.
 * Captures are visible to the guard and body, while pins read the outer scope.
 */
export function lowerPattern(
  p: Node,
  v: string,
  local: Map<string | number, string>,
  sequences: Set<string>,
  layouts: ReadonlyMap<string, unknown>,
  read: (node: Node) => string,
  key: (node: Node, name: string) => string | number
): string[] {
  const conditions: string[] = [];
  const captures = new Map<string, string>();

  function bind(node: Node, name: string, value: string) {
    if (!name) return;
    const prior = captures.get(name);
    if (prior !== undefined)
      conditions.push('R.same(' + prior + ',' + value + ')');
    else {
      captures.set(name, value);
      local.set(name, value);
      local.set(key(node, name), value);
    }
  }

  function test(node: Node, value: string) {
    const head = operator(node);
    const items = operands(node);
    const name = symbol(node);
    if (name?.startsWith('_')) {
      if (name.startsWith('___')) throw new UnsupportedProgram(node);
      bind(node, name.slice(1), value);
    } else if (head === 'Pin') {
      conditions.push('R.same(' + value + ',' + read(items[0]) + ')');
    } else if (head === 'Range' && items.length === 2) {
      conditions.push(
        'typeof ' + value + '==="number"',
        value + '>=' + read(items[0]),
        value + '<=' + read(items[1])
      );
    } else if (head === 'Tuple' || head === 'List') {
      conditions.push(
        'Array.isArray(' + value + ')',
        head === 'Tuple'
          ? value + '._tuple===true&&R.tag(' + value + ')===undefined'
          : '!' + value + '._tuple&&!' + value + '._array&&!' + value + '._set'
      );
      const rest = items.findIndex((x) => symbol(x)?.startsWith('___'));
      const fixed = items.length - (rest < 0 ? 0 : 1);
      conditions.push(value + '.length' + (rest < 0 ? '===' : '>=') + fixed);
      items.forEach((part, i) => {
        if (i === rest) {
          const suffix = items.length - i - 1;
          const slice =
            value + '.slice(' + i + (suffix ? ',-' + suffix : '') + ')';
          bind(part, symbol(part)!.slice(3), slice);
          sequences.add(slice);
        } else if (rest >= 0 && i > rest) {
          test(part, value + '.at(-' + (items.length - i) + ')');
        } else test(part, value + '[' + i + ']');
      });
    } else if (layouts.has(head)) {
      const layout = layouts.get(head);
      if (
        !layout ||
        typeof layout !== 'object' ||
        !('fields' in layout) ||
        !Array.isArray(layout.fields) ||
        layout.fields.length !== items.length
      )
        throw new UnsupportedProgram(node);
      const fields = layout.fields;
      conditions.push('R.tag(' + value + ')===' + JSON.stringify(head));
      items.forEach((part, i) =>
        test(part, value + '[' + JSON.stringify(fields[i]) + ']')
      );
    } else if (!head) {
      conditions.push(
        name === 'NaN'
          ? 'Number.isNaN(' + value + ')'
          : 'R.same(' + value + ',' + read(node) + ')'
      );
    } else throw new UnsupportedProgram(node);
  }

  if (operator(p) === 'Alternatives') {
    // Alternatives must be binding-free. Group the disjunction so the case
    // guard applies to every arm.
    const arms = operands(p).map((arm) => {
      test(arm, v);
      if (captures.size) throw new UnsupportedProgram(arm);
      return conditions.splice(0).join('&&') || 'true';
    });
    return ['(' + arms.join('||') + ')'];
  }
  test(p, v);
  return conditions;
}
