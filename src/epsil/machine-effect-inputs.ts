/** The call and scalar facts needed to check the order of effects. */
import type { Expression } from '../compute-engine.js';
import { isSubtype } from '../common/type/subtype.js';
import type { Type } from '../common/type/types.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  stringValue,
} from '../math-json/utils.js';
import { initializer, type MachineFacts } from './machine-facts.js';
import { listParameters } from './machine-list-parameters.js';
import { mathHeads } from './machine-math.js';
import type { MachinePipes } from './machine-pipes.js';
import type { EpsilSiteBinding } from './program-sites.js';

const LISTS = new Set(
  `Sort Unique ListFrom Insert DeleteAt ReplaceAt Partition Chunk ChunkBy
  SlidingWindow RandomShuffle RandomSample Ordering Keys Values Tally
  Characters StringSplit IntegerDigits Utf8 UnicodeScalars Zeros ZeroMatrix
  IdentityMatrix GroupBy Shape`.split(/\s+/)
);
// Each cell of the result is a new number or a new row.
const TENSORS = new Set([
  ...mathHeads,
  'Transpose',
  'Flatten',
  'MatrixMultiply',
  'Inverse',
]);
const COMPARISONS = new Set(
  `Less LessEqual Greater GreaterEqual Equal NotEqual ApproxEqual
  NotApproxEqual Not And Or`.split(/\s+/)
);
const SCALARS: Type[] = [
  'number',
  'string',
  'character',
  'boolean',
  'color',
  'nothing',
  'missing',
  'quantity',
  'regexp',
];
// These can return an operand as it is.
const TRANSPARENT = new Set(
  `N Simplify Evaluate AssertPresent WithRandomSeed Timing Apply Which When
  MemberCall Conforms`.split(/\s+/)
);

/** Whether no value of this type holds a list. */
function isScalar(type: Type | undefined): boolean {
  if (type === undefined || type === 'unknown' || type === 'any') return false;
  if (type === 'never') return false;
  if (typeof type === 'object') {
    if (type.kind === 'union') return type.types.every(isScalar);
    if (type.kind === 'tuple')
      return type.elements.every((e) => isScalar(e.type));
    if (type.kind === 'expression')
      return type.operator.endsWith('Distribution');
  }
  return SCALARS.some((t) => isSubtype(type, t));
}

type Plan = {
  facts: MachineFacts;
  bindings: readonly (EpsilSiteBinding & { mutable: boolean })[];
  checked: ReadonlyMap<Node, Expression>;
  /** The canonical form of a call when it has another operator, such as the sum
   * of a subtraction. */
  rewritten: ReadonlyMap<Node, Expression>;
  origins: ReadonlyMap<readonly number[], Node>;
  layouts: ReadonlyMap<string, { fields: readonly string[] }>;
  pipes: MachinePipes;
};

export function effectInputs({
  facts,
  bindings,
  checked,
  rewritten,
  origins,
  layouts,
  pipes,
}: Plan) {
  const { parents, references } = facts;

  function recordedForm(n: Node): Expression | undefined {
    const form = checked.get(n) ?? pipes.held.get(n) ?? rewritten.get(n);
    if (form && form.operator !== operator(n) && hasBranch(n)) return;
    return form;
  }

  function boxed(n: Node): Expression | undefined {
    n = pipes.pipedValue(n);
    const own = recordedForm(n);
    if (own) return own;
    const parent = parents.get(n);
    const call = parent && recordedForm(parent);
    if (!call || !('ops' in call)) return;
    return (call.ops as readonly Expression[]).find(
      (x) => x.sourceOffsets && origins.get(x.sourceOffsets) === n
    );
  }

  function isReadByValue(pipe: Node): boolean {
    const route = pipes.routes.get(pipe);
    return route === 'scalar' || route === 'project';
  }

  function engineType(n: Node): Type | undefined {
    n = pipes.pipedValue(n);
    // The type of this pipe takes a value of no known type for one value,
    // and it can be a list.
    if (isReadByValue(n)) return;
    return boxed(n)?.type.type;
  }

  const isLoose = listParameters({
    facts,
    bindings,
    layouts,
    pipes,
    typeOf: engineType,
    isScalar,
    mapsCells,
    received,
  });

  function typeOf(n: Node): Type | undefined {
    const type = engineType(n);
    if (type === undefined || !isLoose(n)) return type;
    return isSubtype(type, 'function') ? type : undefined;
  }

  function binding(n: Node) {
    const index = references.get(n);
    return index === undefined ? undefined : bindings[index];
  }

  function isLibrary(n: Node): boolean {
    return (binding(n)?.kind ?? 'library') === 'library';
  }

  function branchesOf(n: Node): readonly Node[] {
    const args = operands(n);
    switch (operator(n)) {
      case 'If':
        return args.slice(1);
      case 'Match':
        return args.slice(1).map((x) => operands(x).at(-1)!);
      case 'Coalesce':
        return args;
      case 'Block':
        return args.slice(-1);
      case 'Typed':
        return args.slice(0, 1);
    }
    return [];
  }

  function actual(x: Node) {
    return operator(x) === 'NamedArgument' ? operands(x)[1] : x;
  }

  function callsOf(definition: Node): readonly Node[] | undefined {
    const [name] = operands(definition);
    if (operator(definition) !== 'DefineFunction') {
      const index = references.get(name);
      if (operator(definition) !== 'Declare' || index === undefined) return;
      if (bindings[index].mutable) return;
    }
    const calls: Node[] = [];
    for (const use of facts.completeUses(name) ?? [undefined]) {
      const holder = use && !operator(use) && declarationOf(use);
      const found = holder ? callsOf(holder) : use && [use];
      if (!found) return;
      calls.push(...found);
    }
    return calls;
  }

  function declarationOf(n: Node): Node | undefined {
    const attributes = parents.get(parents.get(n) ?? n);
    const declaration = attributes && parents.get(attributes);
    return declaration &&
      operator(declaration) === 'Declare' &&
      initializer(declaration) === n
      ? declaration
      : undefined;
  }

  function received(
    index: number
  ): { node: Node }[] | undefined {
    let param: Node | undefined;
    let fn: Node | undefined;
    for (const name of facts.matched(index)) {
      param = name;
      fn = parents.get(name);
      while (fn && ['Typed', 'Optional'].includes(operator(fn))) {
        param = fn;
        fn = parents.get(fn);
      }
      if (fn && operator(fn) === 'Function' && operands(fn)[0] !== param) break;
      fn = undefined;
    }
    const parent = fn && parents.get(fn);
    if (!fn || !param || !parent) return;
    const definition =
      operator(parent) === 'DefineFunction' ? parent : declarationOf(fn);
    const position = operands(fn).indexOf(param) - 1;
    const uses = definition && callsOf(definition);
    if (position < 0 || !uses) return;
    const initial = operator(param) === 'Optional' && operands(param)[1];
    const result: { node: Node }[] = [];
    for (const call of uses) {
      // A pipe supplies one of the arguments of its stage.
      const pipe = parents.get(call);
      const isStage =
        pipe && operator(pipe) === 'Pipe' && operands(pipe)[0] !== call;
      if (isStage && pipes.hasMixedSlots(pipe)) return;
      const args = isStage ? pipes.stageArguments(pipe) : operands(call);
      if (!args) return;
      if (!operator(call) || args.some((x) => operator(x) === 'Spread')) return;
      const given = args[position] !== undefined;
      const written = given ? actual(args[position]) : initial;
      if (!written) return;
      result.push({ node: pipes.pipedValue(written) });
    }
    return result;
  }

  function mapsCells(n: Node, head: string): boolean {
    if (mathHeads.has(head) || COMPARISONS.has(head) || head === 'String')
      return true;
    if (LISTS.has(head) || TENSORS.has(head) || TRANSPARENT.has(head))
      return false;
    return boxed(n)?.operatorDefinition?._mapsEveryOperand === true;
  }

  function isScalarValue(n: Node): boolean {
    return (
      machineValue(n) !== null || stringValue(n) !== null || isScalar(typeOf(n))
    );
  }

  function isArithmetic(n: Node): boolean {
    return isLibrary(n) && mathHeads.has(operator(n));
  }

  function hasBranch(n: Node): boolean {
    return (
      branchesOf(n).length > 0 ||
      (isArithmetic(n) && operands(n).some(hasBranch))
    );
  }

  return { received, isScalar: isScalarValue };
}
