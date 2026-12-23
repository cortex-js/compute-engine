import type { Type } from '../common/type/types.js';
import type { ComputeEngine, Expression } from '../compute-engine.js';
import {
  isFunction,
  isString,
} from '../compute-engine/boxed-expression/type-guards.js';
import { MACHINE_PRECISION } from '../compute-engine/numerics/numeric.js';
import { list } from './machine-lists.js';
import { boxMachineReal, readMachineScalar } from './machine-scalar-boundary.js';

type Atom = 'real' | 'boolean' | 'string';
export type ValueCodec = Atom | `list<${Atom}>`;
export type MachineValue =
  | number
  | boolean
  | string
  | number[]
  | boolean[]
  | string[];

// Match the declared type exactly. A vector, refinement or union carries
// information this interface cannot transport.
export function valueCodec(type: Type): ValueCodec | undefined {
  if (type === 'real' || type === 'boolean' || type === 'string') return type;
  if (
    typeof type !== 'string' &&
    type.kind === 'list' &&
    type.dimensions === undefined &&
    (type.elements === 'real' ||
      type.elements === 'boolean' ||
      type.elements === 'string')
  )
    return `list<${type.elements}>`;
  return undefined;
}

function atom(ce: ComputeEngine, type: Atom, x: unknown): Expression {
  if (type === 'real' && typeof x === 'number') return boxMachineReal(ce, x);
  if (type === 'boolean' && typeof x === 'boolean') return x ? ce.True : ce.False;
  if (type === 'string' && typeof x === 'string') {
    // Core applies NFC and repairs unpaired surrogates. A machine value
    // must survive that conversion unchanged.
    const text = ce.string(x);
    if (isString(text) && text.string === x) return text;
  }
  throw new TypeError(`Expected a lossless ${type} input.`);
}

export const cells = Object.freeze({
  'list<real>': 'real',
  'list<boolean>': 'boolean',
  'list<string>': 'string',
} as const);

export function boxValue(
  ce: ComputeEngine,
  codec: ValueCodec,
  value: unknown
): Expression {
  if (ce.precision !== MACHINE_PRECISION)
    throw new TypeError('Expected machine precision.');
  if (codec === 'real' || codec === 'boolean' || codec === 'string')
    return atom(ce, codec, value);
  if (!list(value)) throw new TypeError('Expected a plain list.');
  const items: Expression[] = [];
  const length = value.length;
  for (let i = 0; i < length; i++) {
    if (!Object.hasOwn(value, i)) throw new TypeError('Expected a dense list.');
    items.push(atom(ce, cells[codec], value[i]));
  }
  return ce._fn('List', items);
}

function readAtom(ce: ComputeEngine, type: Atom, value: Expression) {
  if (value.engine !== ce) throw new TypeError('Unexpected Core engine.');
  if (type !== 'string') return readMachineScalar(value, type);
  if (isString(value)) return value.string;
  throw new TypeError('Expected a string result from Core.');
}

export function readValue(
  ce: ComputeEngine,
  codec: ValueCodec,
  value: Expression
): MachineValue {
  if (ce.precision !== MACHINE_PRECISION)
    throw new TypeError('Expected machine precision.');
  if (codec === 'real' || codec === 'boolean' || codec === 'string')
    return readAtom(ce, codec, value);
  if (value.engine !== ce || !isFunction(value, 'List'))
    throw new TypeError('Expected a list result from Core.');
  const items = [];
  const ops = value.ops;
  for (let i = 0; i < ops.length; i++) {
    if (!Object.hasOwn(ops, i)) throw new TypeError('Expected a dense list.');
    items.push(readAtom(ce, cells[codec], ops[i]));
  }
  // One codec checked every element. The fresh array never aliases Core.
  return items as MachineValue;
}
