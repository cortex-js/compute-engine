import type { symbolicProvider } from './machine-symbolic.js';

export const analyzers = new Set(
  'IsTautology IsSatisfiable TruthTable ToCNF ToDNF MinimalDNF MinimalCNF PrimeImplicants PrimeImplicates'.split(
    ' '
  )
);
export const binaryLogic = 'Implies Equivalent';
export const variadicLogic = 'Xor Nand Nor';
export const connectives = new Set([
  'And',
  'Or',
  'Not',
  ...binaryLogic.split(' '),
  ...variadicLogic.split(' '),
  ...analyzers,
]);

// Short-circuit in the caller. Only the undecided operands need Core.
export function machineLogic(
  provider: (() => ReturnType<typeof symbolicProvider>) | undefined,
  condition: (x: unknown) => boolean
) {
  function sym() {
    // Without a provider the program has no symbolic value.
    if (!provider) throw new TypeError('Expected a proposition.');
    return provider();
  }
  function Not(x: unknown): unknown {
    return Array.isArray(x)
      ? x.map(Not)
      : typeof x === 'boolean' || x === undefined || x === null
        ? !condition(x)
        : sym().run('Not', x);
  }
  return {
    ...Object.fromEntries(
      Array.from(analyzers, (h) => [h, (x: unknown) => sym().run(h, x)])
    ),
    Symbol: (name: string, ...parts: (string | number)[]) =>
      sym().name(name + parts.join('')),
    Tail: (x: unknown) => sym().Tail(x),
    Not,
    uniqueWitness(xs: unknown[], predicate: (x: unknown) => boolean) {
      let seen = false;
      for (const x of xs)
        if (predicate(x)) {
          if (seen) return false;
          seen = true;
        }
      return seen;
    },
    logical(and: boolean, ...terms: (() => unknown)[]) {
      const args: unknown[] = [];
      for (const term of terms) {
        const x = term();
        const value = x === undefined ? false : x;
        if (value === !and) return value;
        if (value !== and) args.push(value);
      }
      return args.length ? sym().run(and ? 'And' : 'Or', ...args) : and;
    },
    Implies: (a: unknown, b: unknown) =>
      typeof a === 'boolean' && typeof b === 'boolean'
        ? !a || b
        : sym().run('Implies', a, b),
    Equivalent: (a: unknown, b: unknown) =>
      typeof a === 'boolean' && typeof b === 'boolean'
        ? a === b
        : sym().run('Equivalent', a, b),
    Xor: (...xs: unknown[]) =>
      xs.every((x) => typeof x === 'boolean')
        ? xs.reduce((a, b) => a !== b, false)
        : sym().run('Xor', ...xs),
    Nand: (...xs: unknown[]) =>
      xs.every((x) => typeof x === 'boolean')
        ? !xs.every(Boolean)
        : sym().run('Nand', ...xs),
    Nor: (...xs: unknown[]) =>
      xs.every((x) => typeof x === 'boolean')
        ? !xs.some(Boolean)
        : sym().run('Nor', ...xs),
    Boole: function boole(x: unknown): unknown {
      if (Array.isArray(x)) return x.map(boole);
      if (typeof x !== 'boolean') throw new TypeError('Expected a boolean.');
      return Number(x);
    },
  };
}
