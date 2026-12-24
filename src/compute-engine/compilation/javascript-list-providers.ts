import {
  denseLength,
  numericSort,
  type MachineAlternative,
} from '../library/machine-alternatives.js';
import { JS } from './ir/print-js.js';
import { createSysRuntime, twoStageRunner } from './javascript-runtime.js';

type Kernel<T> = (...lists: (readonly unknown[])[]) => T;
type Provider =
  | { contract: MachineAlternative<'real'>; create: () => Kernel<number> }
  | {
      contract: MachineAlternative<'fresh-real-list'>;
      create: () => Kernel<number[]>;
    };

// A private target configuration. A name alone cannot authorize a kernel.
// The installed library and provider must share the same immutable contract.
export class ListProviders {
  readonly #entries: Map<string, Provider>;

  constructor(providers: readonly Provider[], base?: ListProviders) {
    this.#entries = new Map(base ? base.#entries : undefined);
    for (const provider of providers) {
      const entry = { ...provider };
      const { contract, create } = entry;
      const { id, abi, args, result } = contract;
      // A qualified ID cannot collide with a legacy operator or helper.
      if (
        !/^[A-Za-z][A-Za-z0-9]*\.[A-Za-z][A-Za-z0-9]*$/.test(id) ||
        !Object.isFrozen(contract) ||
        !Array.isArray(args) ||
        !Object.isFrozen(args) ||
        abi !== 1 ||
        !args.length ||
        ![...args].every((arg) => arg === 'dense-real-list') ||
        (result !== 'fresh-real-list' && result !== 'real') ||
        typeof create !== 'function'
      )
        throw new TypeError('Invalid list provider ' + id);
      if (this.#entries.has(id))
        throw new TypeError('Duplicate list provider ' + id);
      this.#entries.set(id, entry);
    }
    Object.freeze(this);
  }

  supports(contract: MachineAlternative) {
    return this.#entries.get(contract.id)?.contract === contract;
  }

  create(id: string) {
    return this.#entries.get(id)?.create();
  }
}

// Construct only retained implementations. Both providers consume the
// existing unboxed arrays and need no scratch engine.
export const standardListProviders = new ListProviders([
  {
    contract: numericSort,
    create: () =>
      twoStageRunner(
        createSysRuntime(),
        JS.helpers._sort,
        ['xs'],
        'return _sort(xs);'
      ) as Kernel<number[]>,
  },
  { contract: denseLength, create: () => (xs) => xs.length },
]);
