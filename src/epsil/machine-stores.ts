/** The type a successful value has to fit at a write. A failed value can
 * occupy a slot of any type. Use the checked program before erasure; when
 * the successful parts of a container cannot be verified, decline. */
import {
  isDictionary,
  isFunction,
  type Expression,
} from '../compute-engine.js';
import { widenLocalType } from '../compute-engine/boxed-expression/boxed-value-definition.js';
import { arrayCellType } from '../common/type/array-storage.js';
import { isSubtype } from '../common/type/subtype.js';
import { typeToString } from '../common/type/serialize.js';
import { indexElementType, resolveTypeAlias } from '../common/type/utils.js';
import type { Type } from '../common/type/types.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  stringValue,
} from '../math-json/utils.js';
import { machinePredicate, type verifyMachinePlan } from './machine-plan.js';
import { UnsupportedProgram } from './machine-patterns.js';

export function machineStores(plan: ReturnType<typeof verifyMachinePlan>) {
  const { checked } = plan.sites;
  const fail = (n: Node, reason: string): never => {
    throw new UnsupportedProgram(n, reason);
  };
  function slot(target: Node) {
    const binding = plan.references.get(target);
    if (binding !== undefined && plan.bindings[binding].form === 'parameter') {
      for (const formal of operands(plan.bindings[binding].owner).slice(1)) {
        const typed =
          operator(formal) === 'Optional' ? operands(formal)[0] : formal;
        if (operator(typed) !== 'Typed') continue;
        const [name, annotation] = operands(typed);
        if (plan.references.get(name) === binding) {
          const text = stringValue(annotation);
          return text ? plan.writtenType(text) : undefined;
        }
      }
    }
    const source =
      binding === undefined ? undefined : plan.facts.definition(binding);
    if (!source || operator(source) !== 'Declare') return undefined;
    const declaration = checked.get(source);
    if (!isFunction(declaration, 'Declare')) return undefined;
    const annotation = stringValue(operands(source)[1]);
    if (annotation) return declaration.engine.type(annotation).type;
    const initial = declarationValue(declaration);
    return initial && widenLocalType(declaration.engine, initial.type.type);
  }

  function declarationValue(declaration: Expression | undefined) {
    if (!isFunction(declaration, 'Declare')) return undefined;
    return declaration.ops.find(isDictionary)?.get('value');
  }

  // Not every written expression survives canonicalization. A list with
  // spreads, for example, can be a Join in the checked program. Each
  // unwritten spread still has the list type of its lexical binding.
  function proven(n: Node, t: Type): boolean {
    if (t === 'any' || t === 'unknown') return true;
    const type =
      checked.get(n)?.type.type ??
      slot(n) ??
      (plan.layouts.has(operator(n))
        ? plan.writtenType(operator(n))
        : undefined);
    if (type && isSubtype(type, t)) return true;
    if (
      typeof t === 'object' &&
      t.kind === 'list' &&
      t.dimensions === undefined &&
      operator(n) === 'List'
    )
      return operands(n).every((x) =>
        operator(x) === 'Spread'
          ? proven(operands(x)[0], t)
          : proven(x, t.elements)
      );
    const num = machineValue(n);
    if (num !== null)
      return isSubtype(Number.isInteger(num) ? 'integer' : 'real', t);
    if (stringValue(n) !== null) return isSubtype('string', t);
    return false;
  }

  /** A runtime test for a value whose type the checked program did not
   * settle. Every failed part is admissible. */
  function predicate(source: Node, expected: Type, v: string): string {
    const native = machineTest(source, expected, v);
    return plan.symbolic || plan.formulas.rewrite
      ? `(R.symbolicType(${v},${JSON.stringify(typeToString(expected))})??(${native}))`
      : native;
  }
  function machineTest(source: Node, expected: Type, v: string): string {
    const t = resolveTypeAlias(expected);
    if (t === 'unknown' || t === 'any') return 'true';
    if (t === 'real') return `Number.isFinite(${v})`;
    if (t === 'boolean') return `typeof ${v}==="boolean"`;
    if (t === 'value') return `R.isDataValue(${v})`;
    if (typeof t === 'string')
      return `R.${machinePredicate(t, source).name}(${v})`;
    if (t.kind === 'union')
      return t.types.map((arm) => `(${predicate(source, arm, v)})`).join('||');
    if (t.kind === 'numeric') {
      const checks = [predicate(source, t.type, v)];
      if (t.lower !== undefined)
        checks.push(v + (t.lowerOpen ? '>' : '>=') + t.lower);
      if (t.upper !== undefined)
        checks.push(v + (t.upperOpen ? '<' : '<=') + t.upper);
      return checks.join('&&');
    }
    if (
      (t.kind === 'list' && t.dimensions === undefined) ||
      t.kind === 'dictionary'
    ) {
      const list = t.kind === 'list';
      const cell = list ? t.elements : t.values;
      const items = list ? v : `Object.values(${v})`;
      const shape = list ? 'isList' : 'isRecord';
      if (cell === 'unknown' || cell === 'any') return `R.${shape}(${v})`;
      return `R.${shape}(${v})&&${items}.every(x=>x instanceof Error||(${predicate(source, cell, 'x')}))`;
    }
    if (t.kind === 'reference' && plan.variants.has(t.name))
      return `${JSON.stringify(plan.variants.get(t.name))}.includes(R.tag(${v}))`;
    if (t.kind === 'reference' && plan.layouts.has(t.name))
      return `R.tag(${v})===${JSON.stringify(t.name)}`;
    return fail(
      source,
      'Cannot verify the successful parts against the destination type.'
    );
  }

  /** The check on the value already computed in `rhs`, before publication. */
  function admit(
    source: Node,
    expected: Type | undefined,
    rhs: string,
    leave: string,
    actual = checked.get(source)
  ) {
    if (
      !expected ||
      expected === 'any' ||
      expected === 'unknown' ||
      actual?.type.matches(expected) ||
      proven(source, expected)
    )
      return '';
    const test = predicate(source, expected, rhs);
    return (
      `if(!(${rhs} instanceof Error)&&!(${test}))` +
      leave +
      'new TypeError("incompatible-type");'
    );
  }

  /** The check for a value written to a single destination of a list.
   * The runtime selection pairs a list of replacements with its indices
   * and broadcasts any other value. Both cases write the same cell type. */
  function listCell(
    target: Node,
    store: Node,
    many: boolean
  ): string | undefined {
    let type = slot(target);
    if (!type || typeof resolveTypeAlias(type) !== 'object') return undefined;
    const args = operands(store);
    const indices = args.slice(1, -1);
    const value = args.at(-1)!;
    for (let depth = 0; depth < indices.length; depth++) {
      const t = resolveTypeAlias(type);
      if (typeof t !== 'object' || t.kind !== 'list') return undefined;
      const element = indexElementType(t);
      if (!element) return undefined;
      type = element;
    }
    // A selection pairs a replacement list with its destinations. Its whole
    // type says nothing about the type of each value written in that case.
    if (type === 'any' || type === 'unknown' || (!many && proven(value, type)))
      return '';
    return `x=>x instanceof Error||(${predicate(value, type, 'x')})`;
  }

  /** All possible constructors of a physical array in this closed program.
   * Copies preserve their original cell type. The runtime tag selects the
   * check for the actual receiver when its static type has been erased. */
  let arrayTypes: Map<string, Type> | undefined;
  function arrayAdmission(
    value: Node,
    rhs: string,
    leave: string,
    cell: string
  ) {
    if (!arrayTypes) {
      arrayTypes = new Map();
      for (const [call, service] of plan.calls) {
        if (service.name !== 'ArrayFrom') continue;
        const type = plan.arrayType(call);
        const cells = type && arrayCellType(type);
        if (cells) arrayTypes.set(typeToString(cells), cells);
      }
    }
    let result = '';
    for (const [key, type] of arrayTypes) {
      const test = admit(value, type, rhs, leave);
      if (test)
        result += `if(${cell}[0]._cellType===${JSON.stringify(key)}){${test}}`;
    }
    return result && `R.cellPosition(${cell});` + result;
  }

  /** Physical fields carry the invariant type of their object constructor. */
  function fieldAdmission(
    field: Node,
    value: Node,
    receiver: string,
    rhs: string,
    leave: string
  ) {
    const base = operands(field)[0];
    const known = slot(base) ?? checked.get(base)?.type.type;
    const tagType = known && resolveTypeAlias(known);
    const key = stringValue(operands(field)[1]);
    const checks = new Map<string, string>();
    const tags: string[] = [];
    for (const [name, { kind, storage }] of plan.layouts) {
      if (
        kind !== 'object' ||
        !key ||
        (typeof tagType === 'object' &&
          tagType.kind === 'reference' &&
          tagType.name !== name)
      )
        continue;
      if (storage && Object.hasOwn(storage, key)) {
        tags.push(JSON.stringify(name));
        checks.set(name, admit(value, storage[key], rhs, leave));
      }
    }
    if (checks.size === 0)
      return fail(field, 'Cannot verify the type of this field write.');
    const tag = `R.tag(${receiver})`;
    const valid =
      tags.length === 1 ? tag + '===' + tags[0] : `[${tags}].includes(${tag})`;
    return {
      target: `if(!(${valid}))${leave}new TypeError("invalid-assignment-target");`,
      admit: [...checks]
        .map(
          ([name, check]) =>
            check &&
            (checks.size === 1
              ? check
              : `if(${tag}===${JSON.stringify(name)}){${check}}`)
        )
        .join(''),
    };
  }

  return {
    admit,
    slot,
    declarationValue,
    arrayAdmission,
    listCell,
    fieldAdmission,
  };
}
