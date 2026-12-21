import type { MathJsonExpression } from '../math-json/types.js';

/** The compiler creates one identity per declaration and reuses it on replay. */
export type Binding =
  | {
      readonly kind: 'real';
      readonly name: string;
      readonly constant?: boolean;
    }
  | {
      readonly kind: 'type' | 'function';
      readonly name: string;
      readonly node: MathJsonExpression;
      readonly dependencies: readonly Binding[];
      /** Source offsets of lexical reads within the original function. */
      readonly captures?: ReadonlyMap<number, Binding>;
    };

export class ProgramFrame {
  private revision = 0;

  get version(): number {
    return this.revision;
  }

  private readonly visible = new Map<string, Binding>();
  // A captured slot survives shadowing for as long as its defining binding
  // is reachable, even if later cells use its name for another declaration.
  private readonly values = new WeakMap<Binding, number>();

  lookup(name: string): Binding | undefined {
    return this.visible.get(name);
  }

  bindings(): Iterable<Binding> {
    return this.visible.values();
  }

  validate(required: readonly Binding[]): void {
    for (const binding of required)
      if (this.lookup(binding.name) !== binding)
        throw new Error(`The program link for \`${binding.name}\` is stale.`);
  }

  read(slot: Binding): number {
    const value = this.values.get(slot);
    if (value === undefined)
      throw new Error(`The slot \`${slot.name}\` is uninitialized.`);
    return value;
  }

  /** A replay cannot expose a previous invocation's uninitialized local. */
  reset(slot: Binding): void {
    this.revision++;
    this.values.delete(slot);
    if (this.lookup(slot.name) === slot) this.visible.delete(slot.name);
  }

  publish(binding: Binding): void {
    if (binding.kind === 'real')
      throw new TypeError('A real binding requires an initial value.');
    this.revision++;
    this.visible.set(binding.name, binding);
  }

  write(slot: Binding, value: number, expose = true): void {
    if (slot.kind !== 'real')
      throw new TypeError('Only real bindings can receive a number.');
    this.revision++;
    this.values.set(slot, value);
    if (expose) this.visible.set(slot.name, slot);
  }

  /** Copy mutable state, including slots reachable only through captures. */
  fork(): ProgramFrame {
    const copy = new ProgramFrame();
    const reachable = new Set<Binding>();
    for (const [name, binding] of this.visible) {
      copy.visible.set(name, binding);
      reachable.add(binding);
    }
    // Set iteration visits newly added dependencies and skips cycles.
    for (const binding of reachable) {
      if (binding.kind === 'real') {
        const value = this.values.get(binding);
        if (value !== undefined) copy.values.set(binding, value);
      } else {
        for (const dependency of binding.dependencies)
          reachable.add(dependency);
      }
    }
    return copy;
  }
}
