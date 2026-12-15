import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';

// CE-111.4: regressions of the review of the asynchronous walk of lazy
// views (`docs/plans/2026-10-31-ce111-4-async-lazy-iterator.md`).

type Counter = { calls: number };

/** An engine with `AsyncOnly(x)` (only an `evaluateAsync` handler, `x + 5`),
 * and the host collection `S()` of `n` elements `10, 20, …` whose
 * asynchronous iterator records its calls in `log`. */
function hostEngine(
  options: {
    n?: number;
    count?: boolean;
    asyncIterator?: boolean;
    atAsync?: boolean;
    elementMemo?: boolean;
  } = {}
): { ce: ComputeEngine; log: string[]; counter: Counter } {
  const ce = new ComputeEngine();
  const n = options.n ?? 5;
  const log: string[] = [];
  const counter: Counter = { calls: 0 };
  const element = (i: number) => ce.number(10 * i);
  // A turn of the event loop. `setTimeout(…, 1)` waits for the timer
  // resolution, about 15 ms on Windows, which makes a walk of 300 elements
  // take seconds.
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  ce.declare('AsyncOnly', {
    signature: '(number) -> number',
    evaluateAsync: async ([x]) => {
      counter.calls += 1;
      return ce.number(x.re + 5);
    },
  } as never);
  const collection: Record<string, unknown> = {
    ...(options.elementMemo ? { elementMemo: true } : {}),
    isLazy: () => true,
    count: () => (options.count === false ? undefined : n),
    isFinite: () => true,
    iterator: () => {
      log.push('iterator');
      let i = 0;
      return {
        next: () =>
          i < n
            ? { value: element(++i), done: false }
            : { value: undefined, done: true },
      };
    },
    at: (_: Expression, i: number | string) =>
      typeof i === 'number' && i >= 1 && i <= n ? element(i) : undefined,
  };
  if (options.asyncIterator !== false)
    collection.asyncIterator = () => {
      log.push('asyncIterator');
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
  ce.declare('S', { signature: '() -> list<integer>', collection } as never);
  return { ce, log, counter };
}

/** Each asynchronous iterator that was made was closed or ran to its end. */
function expectClosed(log: string[]): void {
  const made = log.filter((x) => x === 'asyncIterator').length;
  const closed = log.filter((x) => x === 'async return').length;
  expect(closed).toBe(made);
}

describe('A WALK CLOSED BEFORE ITS FIRST PULL CLOSES ITS SOURCES', () => {
  for (const elementMemo of [false, true])
    test(`a host collection over the size cap (elementMemo: ${elementMemo})`, async () => {
      const { ce, log } = hostEngine({ elementMemo });
      ce.maxCollectionSize = 2;
      const expr = ce.box(['Map', 'AsyncOnly', ['S']]);
      await expr.evaluateAsync({ materialization: true });
      expect(log).not.toContain('async next');
      expectClosed(log);
    });

  test('the host collection itself over the size cap, with elementMemo', async () => {
    const { ce, log } = hostEngine({ elementMemo: true });
    ce.maxCollectionSize = 2;
    await ce.box(['S']).evaluateAsync({ materialization: true });
    expect(log).toContain('asyncIterator');
    expectClosed(log);
  });

  test('a later operand of a Join that is never read', async () => {
    const { ce, log } = hostEngine();
    const expr = ce.box([
      'Join',
      ['Map', 'AsyncOnly', ['Range', 1, 100]],
      ['S'],
    ]);
    await expr.evaluateAsync({ materialization: 1 });
    expectClosed(log);
  });

  test('a head and a tail of a Map over an asynchronous Filter', async () => {
    const { ce, log } = hostEngine();
    const expr = ce.box([
      'Map',
      ['Function', ['Add', 'y', 1], 'y'],
      [
        'Filter',
        ['S'],
        ['Function', ['Greater', ['AsyncOnly', 'y'], 0], 'y'],
      ],
    ]);
    await expr.evaluateAsync({ materialization: [1, 1] });
    expectClosed(log);
  });
});

describe('THE SOURCES OF A MAP ARE PREPARED IN ORDER', () => {
  // `SetN()` sets `state` to 1; the iterator of `S()` reads `state` when it
  // is made. The literal `[SetN()]` is evaluated before `S()` is opened, as
  // on the synchronous route.
  test('a host iterator sees the state set by an earlier literal', async () => {
    const results: unknown[] = [];
    for (const route of ['sync', 'async']) {
      const ce = new ComputeEngine();
      let state = 0;
      ce.declare('SetN', {
        signature: '() -> integer',
        pure: false,
        evaluate: () => {
          state = 1;
          return ce.number(1);
        },
      } as never);
      const read = () => {
        const base = state;
        let i = 0;
        return { base, next: () => ce.number(100 * base + 10 * ++i) };
      };
      ce.declare('S', {
        signature: '() -> list<integer>',
        collection: {
          isLazy: () => true,
          count: () => 1,
          isFinite: () => true,
          iterator: () => {
            const r = read();
            let done = false;
            return {
              next: () => {
                if (done) return { value: undefined, done: true };
                done = true;
                return { value: r.next(), done: false };
              },
            };
          },
          at: (_: Expression, i: number | string) =>
            i === 1 ? ce.number(100 * state + 10) : undefined,
          asyncIterator: () => {
            const r = read();
            let done = false;
            return {
              next: async () => {
                if (done) return { value: undefined, done: true };
                done = true;
                return { value: r.next(), done: false };
              },
            };
          },
        },
      } as never);
      const expr = ce.box(['Map', 'Add', ['List', ['SetN']], ['S']]);
      results.push(
        route === 'sync'
          ? expr.evaluate({ materialization: true }).json
          : (await expr.evaluateAsync({ materialization: true })).json
      );
    }
    expect(results[1]).toEqual(['List', 111]);
    expect(results[1]).toEqual(results[0]);
  });
});

describe('AN IMPURE LITERAL SOURCE IS EVALUATED WITH evaluateAsync()', () => {
  // `AsyncOnly` is not pure, so the literal is walked by its value.
  function engine(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('AsyncOnly', {
      signature: '(number) -> number',
      pure: false,
      evaluateAsync: async ([x]) => ce.number(x.re + 5),
    } as never);
    return ce;
  }

  test('Map', async () => {
    const ce = engine();
    const expr = ce.box([
      'Map',
      ['Function', 'x', 'x'],
      ['List', ['String', ['AsyncOnly', 1]]],
    ]);
    expect(
      (await expr.evaluateAsync({ materialization: true })).json
    ).toEqual(['List', "'6'"]);
  });

  test('Filter', async () => {
    const ce = engine();
    const expr = ce.box([
      'Filter',
      ['List', ['String', ['AsyncOnly', 1]]],
      ['Function', ['Greater', ['AsyncOnly', 1], 0], 'x'],
    ]);
    expect(
      (await expr.evaluateAsync({ materialization: true })).json
    ).toEqual(['List', "'6'"]);
  });
});

describe('THE COUNT BOUND OF A SET-KIND MAP APPLIES NO CALLBACK', () => {
  test('Map over a Set of 101 elements stays lazy', async () => {
    const ce = new ComputeEngine();
    const counter: Counter = { calls: 0 };
    ce.declare('Counted', {
      signature: '(integer) -> integer',
      evaluate: ([x]) => {
        counter.calls += 1;
        return ce.number(x.re);
      },
    } as never);
    const elements = Array.from({ length: 101 }, (_, i) => i + 1);
    const expr = ce.box(['Map', 'Counted', ['Set', ...elements]]);
    const result = await expr.evaluateAsync();
    expect(result.operator).toBe('Map');
    expect(counter.calls).toBe(0);
  });
});

describe('AN EXTREMUM OVER A WALK THAT MISSED ELEMENTS', () => {
  // `P(1)` is `True`, `P(2)` is undecided (`0 < z`, `z` has no value).
  function engine(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('P', {
      signature: '(integer) -> boolean',
      evaluateAsync: async ([x]) =>
        x.re === 1 ? ce.True : ce.box(['Less', 0, 'z']),
    } as never);
    return ce;
  }

  for (const op of ['ArgMax', 'ArgMin', 'MaxBy', 'MinBy']) {
    test(`${op} stays unevaluated`, async () => {
      const ce = engine();
      const filter = ['Filter', ['List', 1, 2], 'P'];
      const json =
        op === 'ArgMax' || op === 'ArgMin'
          ? [op, filter]
          : [op, filter, ['Function', 'x', 'x']];
      const result = await ce.box(json as never).evaluateAsync();
      expect(result.operator).toBe(op);
    });
  }
});

describe('A HOST COLLECTION PROVES THAT A POSITION IS OUTSIDE IT', () => {
  test('with its asynchronous iterator', async () => {
    const { ce } = hostEngine({ n: 1, count: false });
    expect((await ce.box(['Second', ['S']]).evaluateAsync()).json).toBe(
      ce.box(['Second', ['S']]).evaluate().json
    );
    expect(ce.box(['Second', ['S']]).evaluate().json).toBe('NaN');
  });

  // The position is read from the walk, one element at a time.
  test('a far position, with its asynchronous iterator', async () => {
    const { ce, log } = hostEngine({ n: 300, count: false });
    expect((await ce.box(['At', ['S'], 250]).evaluateAsync()).json).toBe(2500);
    expect((await ce.box(['At', ['S'], 400]).evaluateAsync()).json).toBe('NaN');
    expect(log).not.toContain('iterator');
  });

  test('with its atAsync handler', async () => {
    const { ce, log } = hostEngine({ n: 1, count: false, atAsync: true });
    expect((await ce.box(['Second', ['S']]).evaluateAsync()).json).toBe('NaN');
    expect(log).toContain('atAsync(2)');
  });
});

describe('A HOST COLLECTION IN THE RESULT OF A FLATMAP CALLBACK', () => {
  test('is read with its asynchronous iterator', async () => {
    const { ce, log } = hostEngine();
    const expr = ce.box([
      'First',
      ['FlatMap', ['List', 1], ['Function', ['S'], 'x']],
    ]);
    expect((await expr.evaluateAsync()).json).toBe(10);
    expect(log).toContain('asyncIterator');
    expect(log).not.toContain('iterator');
  });
});
