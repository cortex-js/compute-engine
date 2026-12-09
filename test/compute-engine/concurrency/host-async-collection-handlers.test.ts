import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';
import { uncachedHostCallCount } from '../../../src/compute-engine/boxed-expression/host-handler-changes';

// CE-111.4: the asynchronous collection handlers of a host collection
// (`asyncIterator`, `atAsync`, `containsAsync`, section 5 of
// `docs/plans/2026-10-31-ce111-4-async-lazy-iterator.md`). Under
// `evaluateAsync()` the readers read the collection with these handlers;
// `evaluate()` reads it with `iterator` and `at`, as before.

type HostOptions = {
  /** Give an `atAsync` handler. */
  atAsync?: boolean;
  /** Give a `containsAsync` handler. */
  containsAsync?: boolean | 'undecided';
  /** Give no `asyncIterator` handler (`false`), or one that returns
   * `undefined`. */
  asyncIterator?: false | 'undefined';
  /** Declare the operator with `pure: true`. */
  pure?: boolean;
  /** More collection handlers, which replace those of the same name. */
  handlers?: Record<string, unknown>;
};

/** An engine with the host collection `S()`, the list `[10, 20, 30, 40,
 * 50]`, whose asynchronous handlers resolve after a timer. `log` records
 * each call of a handler and of a method of an iterator. */
function hostEngine(options: HostOptions = {}): {
  ce: ComputeEngine;
  log: string[];
} {
  const ce = new ComputeEngine();
  const n = 5;
  const log: string[] = [];
  const element = (i: number) => ce.number(10 * i);
  const tick = () => new Promise((resolve) => setTimeout(resolve, 1));
  const collection: Record<string, unknown> = {
    isLazy: () => true,
    count: () => n,
    isFinite: () => true,
    iterator: () => {
      log.push('iterator');
      let i = 0;
      return {
        next: () => {
          log.push('next');
          return i < n
            ? { value: element(++i), done: false }
            : { value: undefined, done: true };
        },
      };
    },
    at: (_: Expression, i: number | string) => {
      log.push(`at(${i})`);
      return typeof i === 'number' && i >= 1 && i <= n ? element(i) : undefined;
    },
  };
  if (options.asyncIterator !== false)
    collection.asyncIterator = () => {
      log.push('asyncIterator');
      if (options.asyncIterator === 'undefined') return undefined;
      let i = 0;
      return {
        next: async () => {
          await tick();
          log.push('async next');
          return i < n
            ? { value: element(++i), done: false }
            : { value: undefined, done: true };
        },
        return: async () => {
          log.push('async return');
          return { value: undefined, done: true };
        },
      };
    };
  if (options.atAsync)
    collection.atAsync = async (_: Expression, i: number | string) => {
      await tick();
      log.push(`atAsync(${i})`);
      return typeof i === 'number' && i >= 1 && i <= n ? element(i) : undefined;
    };
  if (options.containsAsync)
    collection.containsAsync = async (_: Expression, target: Expression) => {
      await tick();
      log.push('containsAsync');
      if (options.containsAsync === 'undecided') return undefined;
      const v = target.re;
      return Number.isInteger(v / 10) && v >= 10 && v <= 10 * n;
    };
  Object.assign(collection, options.handlers);
  ce.declare('S', {
    signature: '() -> list<integer>',
    ...(options.pure ? { pure: true } : {}),
    collection,
  } as never);
  return { ce, log };
}

const plusOne = ['Function', ['Add', 'x', 1], 'x'];

describe('A host collection with an asyncIterator handler', () => {
  test('Map with materialization reads the asynchronous iterator', async () => {
    const { ce, log } = hostEngine();
    const expr = ce.box(['Map', plusOne, ['S']]);
    const result = await expr.evaluateAsync({ materialization: true });
    expect(result.json).toEqual(['List', 11, 21, 31, 41, 51]);
    expect(log).toEqual(['asyncIterator', ...Array(6).fill('async next')]);
  });

  test('The collection itself with materialization', async () => {
    const { ce, log } = hostEngine();
    const result = await ce.box(['S']).evaluateAsync({ materialization: true });
    expect(result.json).toEqual(['List', 10, 20, 30, 40, 50]);
    expect(log).toEqual(['asyncIterator', ...Array(6).fill('async next')]);
  });

  test('Sum reads the asynchronous iterator', async () => {
    const { ce, log } = hostEngine();
    expect((await ce.box(['Sum', ['S']]).evaluateAsync()).json).toEqual(150);
    expect(log).toEqual(['asyncIterator', ...Array(6).fill('async next')]);
  });

  test('Sum over a Map over the collection', async () => {
    const { ce, log } = hostEngine();
    const expr = ce.box(['Sum', ['Map', plusOne, ['S']]]);
    expect((await expr.evaluateAsync()).json).toEqual(155);
    expect(log[0]).toBe('asyncIterator');
    expect(log).not.toContain('iterator');
  });

  test('First stops after one element and closes the iterator', async () => {
    const { ce, log } = hostEngine();
    expect((await ce.box(['First', ['S']]).evaluateAsync()).json).toEqual(10);
    expect(log).toEqual(['asyncIterator', 'async next', 'async return']);
  });

  test('At without atAsync walks to the position', async () => {
    const { ce, log } = hostEngine();
    expect((await ce.box(['At', ['S'], 3]).evaluateAsync()).json).toEqual(30);
    expect(log).toEqual([
      'asyncIterator',
      'async next',
      'async next',
      'async next',
      'async return',
    ]);
  });

  test('Take with materialization', async () => {
    const { ce, log } = hostEngine();
    const result = await ce
      .box(['Take', ['S'], 2])
      .evaluateAsync({ materialization: true });
    expect(result.json).toEqual(['List', 10, 20]);
    expect(log).not.toContain('iterator');
    expect(log.filter((x) => x.startsWith('at('))).toEqual([]);
  });

  test('Any stops at the first match and closes the iterator', async () => {
    const { ce, log } = hostEngine();
    const expr = ce.box([
      'Any',
      ['S'],
      ['Function', ['Greater', 'x', 15], 'x'],
    ]);
    expect((await expr.evaluateAsync()).json).toEqual('True');
    expect(log).toEqual([
      'asyncIterator',
      'async next',
      'async next',
      'async return',
    ]);
  });

  test('Contains without containsAsync walks to the match', async () => {
    const { ce, log } = hostEngine();
    expect(
      (await ce.box(['Contains', ['S'], 30]).evaluateAsync()).json
    ).toEqual('True');
    expect(log).toEqual([
      'asyncIterator',
      'async next',
      'async next',
      'async next',
      'async return',
    ]);
    log.length = 0;
    expect(
      (await ce.box(['Contains', ['S'], 31]).evaluateAsync()).json
    ).toEqual('False');
    expect(log).toEqual(['asyncIterator', ...Array(6).fill('async next')]);
  });

  test('IndexOf walks to the match', async () => {
    const { ce, log } = hostEngine();
    expect((await ce.box(['IndexOf', ['S'], 40]).evaluateAsync()).json).toEqual(
      4
    );
    expect((await ce.box(['IndexOf', ['S'], 41]).evaluateAsync()).json).toEqual(
      0
    );
    expect(log).not.toContain('iterator');
  });

  test('An asyncIterator that returns undefined: the collection is read with iterator', async () => {
    const { ce, log } = hostEngine({ asyncIterator: 'undefined' });
    expect((await ce.box(['Sum', ['S']]).evaluateAsync()).json).toEqual(150);
    expect(log).toEqual([
      'asyncIterator',
      'iterator',
      ...Array(6).fill('next'),
    ]);
    log.length = 0;
    const listed = await ce
      .box(['Map', plusOne, ['S']])
      .evaluateAsync({ materialization: true });
    expect(listed.json).toEqual(['List', 11, 21, 31, 41, 51]);
    expect(log).toContain('iterator');
  });

  test('A next() that rejects: the error reaches the reader, return() is not called', async () => {
    const ce = new ComputeEngine();
    const log: string[] = [];
    ce.declare('S', {
      signature: '() -> list<integer>',
      collection: {
        count: () => 3,
        isFinite: () => true,
        isLazy: () => true,
        iterator: () => [ce.number(1)][Symbol.iterator](),
        at: () => ce.number(1),
        asyncIterator: () => ({
          next: async () => {
            throw new Error('host failure');
          },
          return: async () => {
            log.push('return');
            return { value: undefined, done: true };
          },
        }),
      },
    } as never);
    await expect(ce.box(['Sum', ['S']]).evaluateAsync()).rejects.toThrow(
      'host failure'
    );
    expect(log).toEqual([]);
  });

  test('A next() that rejects under Any and Find: return() is not called', async () => {
    const ce = new ComputeEngine();
    const log: string[] = [];
    ce.declare('S', {
      signature: '() -> list<integer>',
      collection: {
        count: () => 3,
        isFinite: () => true,
        isLazy: () => true,
        iterator: () => [ce.number(1)][Symbol.iterator](),
        at: () => ce.number(1),
        asyncIterator: () => {
          let i = 0;
          return {
            next: async () => {
              i += 1;
              if (i === 2) throw new Error('host failure');
              return { value: ce.number(i), done: false };
            },
            return: async () => {
              log.push('return');
              return { value: undefined, done: true };
            },
          };
        },
      },
    } as never);
    const isTen = ['Function', ['Equal', 'x', 10], 'x'];
    await expect(ce.box(['Any', ['S'], isTen]).evaluateAsync()).rejects.toThrow(
      'host failure'
    );
    await expect(
      ce.box(['Find', ['S'], isTen]).evaluateAsync()
    ).rejects.toThrow('host failure');
    expect(log).toEqual([]);
  });

  test('An error of the reader closes the host iterator', async () => {
    const { ce, log } = hostEngine();
    ce.declare('Boom', {
      signature: '(integer) -> boolean',
      evaluate: ([x]) => {
        if (x.re === 20) throw new Error('reader failure');
        return ce.False;
      },
    });
    const expr = ce.box(['Any', ['S'], ['Function', ['Boom', 'x'], 'x']]);
    await expect(expr.evaluateAsync()).rejects.toThrow('reader failure');
    expect(log).toEqual([
      'asyncIterator',
      'async next',
      'async next',
      'async return',
    ]);
  });

  test('An abort closes the host iterator', async () => {
    const ce = new ComputeEngine();
    const log: string[] = [];
    let signal: unknown;
    ce.declare('S', {
      signature: '() -> list<integer>',
      collection: {
        count: () => 1000,
        isFinite: () => true,
        isLazy: () => true,
        iterator: () => [ce.number(1)][Symbol.iterator](),
        at: () => ce.number(1),
        asyncIterator: (_: Expression, options: { signal?: AbortSignal }) => {
          signal = options.signal;
          let i = 0;
          return {
            next: async () => {
              await new Promise((resolve) => setTimeout(resolve, 2));
              log.push('next');
              return i < 1000
                ? { value: ce.number(++i), done: false }
                : { value: undefined, done: true };
            },
            return: async () => {
              log.push('return');
              return { value: undefined, done: true };
            },
          };
        },
      },
    } as never);
    const controller = new AbortController();
    const pending = ce
      .box(['Sum', ['S']])
      .evaluateAsync({ signal: controller.signal });
    setTimeout(() => controller.abort(), 15);
    await expect(pending).rejects.toThrow('Operation canceled');
    expect(signal).toBe(controller.signal);
    expect(log[log.length - 1]).toBe('return');
    expect(log.filter((x) => x === 'next').length).toBeLessThan(1000);
    // No call after the abort.
    const calls = log.length;
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(log.length).toBe(calls);
  });

  test('The handler and each next() start in the context of the evaluation', async () => {
    const ce = new ComputeEngine();
    const seen: string[] = [];
    const read = (where: string) =>
      seen.push(`${where}:${ce.box('k').evaluate().toString()}`);
    ce.declare('S', {
      signature: '() -> list<integer>',
      collection: {
        isLazy: () => true,
        count: () => 1,
        isFinite: () => true,
        iterator: () => [ce.number(1)][Symbol.iterator](),
        at: (_: Expression, i: number | string) => ce.number(i as number),
        asyncIterator: () => {
          read('handler');
          let i = 0;
          return {
            next: async () => {
              read('next');
              await new Promise((resolve) => setTimeout(resolve, 1));
              read('after await');
              return i++ < 1
                ? { value: ce.number(1), done: false }
                : { value: undefined, done: true };
            },
          };
        },
      },
    } as never);
    const block = ce.box([
      'Block',
      ['Declare', 'k', "'integer'"],
      ['Assign', 'k', 5],
      ['Sum', ['S']],
    ]);
    expect((await block.evaluateAsync()).json).toEqual(1);
    expect(seen).toEqual([
      'handler:5',
      'next:5',
      'after await:k',
      'next:5',
      'after await:k',
    ]);
  });
});

describe('The atAsync and containsAsync handlers', () => {
  test('First, At and Last read atAsync', async () => {
    const { ce, log } = hostEngine({ atAsync: true });
    expect((await ce.box(['First', ['S']]).evaluateAsync()).json).toEqual(10);
    expect((await ce.box(['At', ['S'], 3]).evaluateAsync()).json).toEqual(30);
    expect((await ce.box(['Last', ['S']]).evaluateAsync()).json).toEqual(50);
    expect(log).toEqual(['atAsync(1)', 'atAsync(3)', 'atAsync(5)']);
  });

  test('A view that reads by position reads atAsync', async () => {
    const { ce, log } = hostEngine({ atAsync: true });
    const reversed = await ce
      .box(['Reverse', ['S']])
      .evaluateAsync({ materialization: true });
    expect(reversed.json).toEqual(['List', 50, 40, 30, 20, 10]);
    expect(log).toEqual([
      'atAsync(5)',
      'atAsync(4)',
      'atAsync(3)',
      'atAsync(2)',
      'atAsync(1)',
    ]);
    log.length = 0;
    const first = await ce
      .box(['First', ['Map', plusOne, ['S']]])
      .evaluateAsync();
    expect(first.json).toEqual(11);
    expect(log).toEqual(['atAsync(1)']);
  });

  test('Without atAsync, a view that reads by position walks to each position', async () => {
    const { ce, log } = hostEngine();
    const reversed = await ce
      .box(['Reverse', ['S']])
      .evaluateAsync({ materialization: true });
    expect(reversed.json).toEqual(['List', 50, 40, 30, 20, 10]);
    // 5 + 4 + 3 + 2 + 1 elements.
    expect(log.filter((x) => x === 'async next').length).toBe(15);
    expect(log).not.toContain('iterator');
  });

  test('Contains reads containsAsync', async () => {
    const { ce, log } = hostEngine({ containsAsync: true });
    expect(
      (await ce.box(['Contains', ['S'], 30]).evaluateAsync()).json
    ).toEqual('True');
    expect(
      (await ce.box(['Contains', ['S'], 31]).evaluateAsync()).json
    ).toEqual('False');
    expect(log).toEqual(['containsAsync', 'containsAsync']);
  });

  test('A containsAsync that cannot decide leaves Contains unevaluated', async () => {
    const { ce } = hostEngine({ containsAsync: 'undecided' });
    const result = await ce.box(['Contains', ['S'], 30]).evaluateAsync();
    expect(result.json).toEqual(['Contains', ['S'], 30]);
  });

  test('Without containsAsync, a host contains or indexOf answers, not the walk', async () => {
    const { ce, log } = hostEngine({
      handlers: {
        contains: () => {
          log.push('contains');
          return undefined;
        },
        indexOf: () => {
          log.push('indexOf');
          return 2;
        },
      },
    });
    const contains = ce.box(['Contains', ['S'], 30]);
    expect(contains.evaluate().json).toEqual(['Contains', ['S'], 30]);
    expect((await contains.evaluateAsync()).json).toEqual([
      'Contains',
      ['S'],
      30,
    ]);
    const indexOf = ce.box(['IndexOf', ['S'], 30]);
    expect((await indexOf.evaluateAsync()).json).toEqual(2);
    expect(log).toEqual(['contains', 'contains', 'indexOf']);
  });

  test('A collection that is not known to be finite is not searched with the walk', async () => {
    for (const count of [Infinity, undefined]) {
      const { ce, log } = hostEngine({
        handlers: { count: () => count, isFinite: undefined },
      });
      for (const search of ['Contains', 'IndexOf']) {
        const expr = ce.box([search, ['S'], 30]);
        expect((await expr.evaluateAsync()).json).toEqual(expr.evaluate().json);
      }
      expect(log).not.toContain('asyncIterator');
    }
  });

  test('An atAsync handler without an at handler is refused', () => {
    const ce = new ComputeEngine();
    expect(() =>
      ce.declare('S', {
        signature: '() -> list<integer>',
        collection: {
          count: () => 1,
          iterator: () => [ce.number(1)][Symbol.iterator](),
          atAsync: async () => ce.number(1),
        },
      } as never)
    ).toThrow(
      'A collection with an `atAsync` handler must also have an `at` handler'
    );
  });
});

describe('The synchronous route', () => {
  test('evaluate() reads iterator and at, never an asynchronous handler', () => {
    const { ce, log } = hostEngine({ atAsync: true, containsAsync: true });
    expect(ce.box(['Sum', ['S']]).evaluate().json).toEqual(150);
    expect(ce.box(['First', ['S']]).evaluate().json).toEqual(10);
    expect(ce.box(['Contains', ['S'], 30]).evaluate().json).toEqual('True');
    expect(
      ce.box(['Map', plusOne, ['S']]).evaluate({ materialization: true }).json
    ).toEqual(['List', 11, 21, 31, 41, 51]);
    expect(log.some((x) => x.startsWith('async') || x.endsWith('Async'))).toBe(
      false
    );
    expect(log).toContain('iterator');
  });

  test('A symbol declared with collection handlers is read with iterator', async () => {
    const ce = new ComputeEngine();
    const log: string[] = [];
    ce.declare('T', {
      type: 'list<integer>',
      collection: {
        count: () => 2,
        isFinite: () => true,
        iterator: () => {
          log.push('iterator');
          return [ce.number(1), ce.number(2)][Symbol.iterator]();
        },
        at: (_: Expression, i: number | string) => ce.number(i as number),
        asyncIterator: () => {
          log.push('asyncIterator');
          return undefined;
        },
      },
    } as never);
    expect((await ce.box(['Sum', 'T']).evaluateAsync()).json).toEqual(3);
    expect(log).toEqual(['iterator']);
  });
});

describe('The memos and the asynchronous handlers', () => {
  test('Each call of a host that does not state its purity is counted', async () => {
    const { ce } = hostEngine({ atAsync: true, containsAsync: true });
    const before = uncachedHostCallCount();
    await ce.box(['First', ['S']]).evaluateAsync();
    const afterAt = uncachedHostCallCount();
    // `atAsync` is counted at its start and when its promise settles.
    expect(afterAt - before).toBeGreaterThanOrEqual(2);
    await ce.box(['Contains', ['S'], 20]).evaluateAsync();
    const afterContains = uncachedHostCallCount();
    expect(afterContains - afterAt).toBeGreaterThanOrEqual(2);
    await ce.box(['Sum', ['S']]).evaluateAsync();
    // The handler, then six calls of `next()`, each at its start and its end.
    expect(uncachedHostCallCount() - afterContains).toBeGreaterThanOrEqual(13);
  });

  test('A pure host that changes no state is not counted', async () => {
    const { ce } = hostEngine({ atAsync: true, pure: true });
    const before = uncachedHostCallCount();
    expect((await ce.box(['Sum', ['S']]).evaluateAsync()).json).toEqual(150);
    expect((await ce.box(['First', ['S']]).evaluateAsync()).json).toEqual(10);
    expect(uncachedHostCallCount()).toBe(before);
  });

  test('A pure host that assigns after an await is counted when its promise settles', async () => {
    const ce = new ComputeEngine();
    ce.assign('x', 0);
    ce.declare('S', {
      signature: '() -> list<integer>',
      pure: true,
      collection: {
        isLazy: () => true,
        count: () => 2,
        isFinite: () => true,
        iterator: () => [ce.number(1), ce.number(2)][Symbol.iterator](),
        at: (_: Expression, i: number | string) => ce.number(i as number),
        atAsync: async () => {
          await null;
          ce.assign('x', (ce.symbol('x').value!.re as number) + 1);
          return ce.number(100);
        },
      },
    } as never);
    const before = uncachedHostCallCount();
    const p = ce.box(['Add', 'x', ['First', ['S']]]);
    expect((await ce.function('List', [p, p]).evaluateAsync()).json).toEqual([
      'List',
      100,
      101,
    ]);
    expect(uncachedHostCallCount() - before).toBeGreaterThanOrEqual(2);
  });

  test('A host value read after a change of state is computed again', async () => {
    const ce = new ComputeEngine();
    let offset = 0;
    ce.declare('S', {
      signature: '() -> list<integer>',
      collection: {
        isLazy: () => true,
        count: () => 2,
        isFinite: () => true,
        iterator: () =>
          [ce.number(1 + offset), ce.number(2 + offset)][Symbol.iterator](),
        at: (_: Expression, i: number | string) =>
          ce.number((i as number) + offset),
        asyncIterator: () => {
          let i = 0;
          return {
            next: async () => {
              await null;
              i += 1;
              return i <= 2
                ? { value: ce.number(i + offset), done: false }
                : { value: undefined, done: true };
            },
          };
        },
      },
    } as never);
    const sum = ce.box(['Sum', ['S']]);
    expect((await sum.evaluateAsync()).json).toEqual(3);
    offset = 100;
    expect((await sum.evaluateAsync()).json).toEqual(203);
    const listed = ce.box(['Map', plusOne, ['S']]);
    expect(
      (await listed.evaluateAsync({ materialization: true })).json
    ).toEqual(['List', 102, 103]);
  });
});
