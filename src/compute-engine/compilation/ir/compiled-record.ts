/**
 * The record of compiled code (CE-1988; `docs/COMPILATION-MODEL.md`,
 * "Function values"): the activation values that a function value made by
 * compiled code keeps, over the slots that the code stores and reads.
 *
 * The interpreter reads and writes a local through the record of its
 * activation (`activationRecordOf()` of `ambient-chain.ts`), a map from the
 * definition of each local to its value. This record is such a map whose
 * keys are the definitions of the locals that the code captures, and whose
 * values are the slots of the code: `get` makes the engine's value of a
 * slot when the interpreter reads the local, and `set` keeps the value that
 * the interpreter writes as the code holds it. The code stores a slot
 * (`store()`) before a call of the host and reads one back (`read()`) after
 * it. A store that changes a slot advances what the setter of the
 * definition advances (`boxed-value-definition.ts`): its `_writeVersion`,
 * which the memo of an application of a function value checks, and the
 * `value-write` state event.
 *
 * A record of compiled code is recognized by its class (`instanceof`).
 */

import type {
  BoxedValueDefinition,
  Expression,
  IComputeEngine as ComputeEngine,
} from '../../global-types.js';

/** A value that the interpreter wrote to a slot, which is not of the lane
 *  of the slot: the code's read of the slot throws. */
class Foreign {
  constructor(readonly value: Expression) {}
}

export class CompiledRecord extends Map<object, unknown> {
  /** The value of each local as the code holds it, by slot. */
  private readonly slots: unknown[];

  /**
   * `definitions`: the definition of the local of each slot. `box(k, x)`:
   * the engine's value of the value `x` of the slot `k`. `unbox(k, v)`: the
   * value of the code of the engine's value `v` written to the slot `k`, or
   * `undefined` when `v` is not a value of its lane. `names` and `lanes`
   * name the local and its lane in the error of a read.
   */
  constructor(
    private readonly engine: ComputeEngine,
    private readonly definitions: readonly BoxedValueDefinition[],
    private readonly names: readonly string[],
    private readonly lanes: readonly (string | undefined)[],
    private readonly box: (k: number, x: unknown) => Expression,
    private readonly unbox: (k: number, v: Expression) => unknown
  ) {
    super();
    this.slots = definitions.map(() => undefined);
    // The key of each definition holds the index of its slot.
    definitions.forEach((def, k) => super.set(def, k));
  }

  /** The engine's value of the local of `def`, read by the interpreter. */
  override get(def: object): unknown {
    const k = super.get(def) as number | undefined;
    if (k === undefined) return undefined;
    const x = this.slots[k];
    if (x === undefined) return undefined;
    if (x instanceof Foreign) return x.value;
    return this.box(k, x);
  }

  /** The write of the interpreter to the local of `def` (the setter of the
   *  definition, which advances its version itself). */
  override set(def: object, value: unknown): this {
    const k = super.get(def) as number | undefined;
    if (k === undefined) return this;
    if (value === undefined) {
      this.slots[k] = undefined;
      return this;
    }
    const v = value as Expression;
    const x = this.unbox(k, v);
    this.slots[k] = x === undefined ? new Foreign(v) : x;
    return this;
  }

  /** The store of the value `x` of the code in the slot `k`, before a call
   *  of the host (`_SYS.slots.store`). Its value, NaN, is not read. */
  store(k: number, x: unknown): number {
    // A list or a record of the code: an array or an object, which the code
    // can write in place, so it is taken as a new value.
    if (typeof x !== 'object' && Object.is(this.slots[k], x)) return NaN;
    this.slots[k] = x;
    this.definitions[k]._writeVersion += 1;
    this.engine._noteStateEvent({
      kind: 'value-write',
      ephemeral: false,
      callable: false,
      typeRead: false,
    });
    return NaN;
  }

  /** The value of the slot `k` after a call of the host, which the
   *  interpreter can have written (`_SYS.slots.read`). A value of another
   *  lane throws a `TypeError`, as the read of a variable of the engine
   *  that the code assigns does (`readAssigned()` of `print-js.ts`). */
  read(k: number): unknown {
    const x = this.slots[k];
    if (x instanceof Foreign)
      throw new TypeError(
        `The local \`${this.names[k]}\` that a function value of the compiled ` +
          `code writes holds ${x.value.toString()}, not a value of the lane ` +
          `${this.lanes[k] ?? 'of the local'}.`
      );
    return x;
  }
}
