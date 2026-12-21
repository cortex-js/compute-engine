import { splitGraphemeClusters } from '../common/grapheme-splitter.js';
import { createSysRuntime } from '../compute-engine/compilation/javascript-runtime.js';

function elements(domain: unknown): unknown[] {
  if (typeof domain === 'string') return splitGraphemeClusters(domain);
  if (Array.isArray(domain)) return domain;
  throw new TypeError('Expected a finite collection.');
}

/** One dynamic seed stack per invocation. The JavaScript target owns the
 * draw order, count limits and restoration of the previous frame on exit. */
export function machineRandom() {
  const sys = createSysRuntime();

  function domain(value: unknown) {
    const items = elements(value);
    if (!items.length) throw new RangeError('Expected a non-empty collection.');
    return {
      continuous: false as const,
      n: items.length,
      at: (i: number) => items[i],
    };
  }

  return {
    seed: sys.withRandomSeed,
    Random(...args: unknown[]) {
      if (!args.length) return sys.drawNextRandomNumber();
      if (args.length !== 1) throw new TypeError('Expected one random domain.');
      return sys.randomChoice(domain(args[0]), 1)[0];
    },
    RandomChoice(value: unknown, count: number) {
      const draws = sys.randomChoice(domain(value), count);
      return typeof value === 'string' ? draws.join('') : draws;
    },
    RandomShuffle(value: unknown) {
      const draws = sys.shuffle(elements(value));
      return typeof value === 'string' ? draws.join('') : draws;
    },
  };
}
