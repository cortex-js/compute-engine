import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';
import { _setAsyncElementMemoCapForTest } from '../../../src/compute-engine/boxed-expression/collection-element-memo';
import { executeEpsilAsync } from '../../../src/epsil/execute-epsil';

// CE-111.4, the element memo of the asynchronous walk
// (`docs/plans/2026-10-31-ce111-4-async-lazy-iterator.md`, section 6). A
// view whose callback applies an operator that has only an `evaluateAsync`
// handler keeps its last complete asynchronous walk, and serves the next
// asynchronous walk of the same instance from it: two readers of one view
// that draws see the same draws. The memo of the synchronous walk is never
// served to the asynchronous walk, nor this memo to a synchronous read.

type Counter = { calls: number; gate?: Promise<void> };

function engine(counter: Counter = { calls: 0 }): ComputeEngine {
  const ce = new ComputeEngine();
  // `AsyncPure(x)` is `x + 5`, with only an `evaluateAsync` handler, and
  // states its purity: a memo can keep a result that it computed.
  ce.declare('AsyncPure', {
    signature: '(number) -> number',
    pure: true,
    evaluateAsync: async ([x]) => {
      counter.calls += 1;
      if (counter.gate !== undefined) await counter.gate;
      return ce.number(x.re + 5);
    },
  } as never);
  // The same, with no stated purity: host code that no memo keeps a result
  // across (`host-handler-changes.ts`).
  ce.declare('AsyncHost', {
    signature: '(number) -> number',
    evaluateAsync: async ([x]) => {
      counter.calls += 1;
      return ce.number(x.re + 5);
    },
  } as never);
  return ce;
}

const fn = (body: unknown) => ['Function', body, 'u'];
const drawing = (source: unknown = ['List', 1, 2], op = 'AsyncPure') => [
  'Map',
  fn(['Add', ['Random'], [op, 'u']]),
  source,
];

async function read(ce: ComputeEngine, json: unknown): Promise<string> {
  return (await ce.box(json as never).evaluateAsync()).toString();
}

describe('THE ELEMENT MEMO OF THE ASYNCHRONOUS WALK', () => {
  test('two asynchronous readers of one view see the same draws', async () => {
    const ce = engine();
    ce.assign('v', ce.box(drawing() as never));
    const first = await read(ce, ['Sum', 'v']);
    expect(await read(ce, ['Sum', 'v'])).toBe(first);
    // Two readers in one evaluation.
    expect(await read(ce, ['List', ['Sum', 'v'], ['Sum', 'v']])).toBe(
      `[${first},${first}]`
    );
    // A read by position is read from the same walk.
    const [a, b] = [
      Number(await read(ce, ['At', 'v', 1])),
      Number(await read(ce, ['At', 'v', 2])),
    ];
    expect(a + b).toBeCloseTo(Number(first), 10);
    expect(Number(await read(ce, ['Max', 'v']))).toBe(Math.max(a, b));
  });

  // The views of these tests draw, so that the memo of the applications of
  // a pure function literal does not keep an element, and the count of the
  // calls of `AsyncPure` counts the elements that a walk computes.
  test('a complete walk is not computed again', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    ce.assign('p', ce.box(drawing(['Range', 1, 5]) as never));
    const first = await read(ce, ['Sum', 'p']);
    expect(counter.calls).toBe(5);
    expect(await read(ce, ['Sum', 'p'])).toBe(first);
    expect(
      await read(ce, ['Any', 'p', ['Function', ['Less', 'x', 0], 'x']])
    ).toBe(ce.False.toString());
    expect(counter.calls).toBe(5);
    // A write of a dependency makes the next walk compute the elements.
    ce.assign(
      'q',
      ce.box([
        'Map',
        fn(['Add', ['Random'], ['AsyncPure', ['Add', 'u', 'k']]]),
        ['Range', 1, 2],
      ])
    );
    ce.assign('k', 1);
    counter.calls = 0;
    const before = Number(await read(ce, ['Sum', 'q']));
    expect(before > 15 && before < 17).toBe(true);
    ce.assign('k', 2);
    const after = Number(await read(ce, ['Sum', 'q']));
    expect(after > 17 && after < 19).toBe(true);
    expect(counter.calls).toBe(4);
  });

  test('a write by another evaluation during an await prevents the store', async () => {
    let release!: () => void;
    const counter: Counter = {
      calls: 0,
      gate: new Promise<void>((resolve) => (release = resolve)),
    };
    const ce = engine(counter);
    ce.declare('a', { type: 'integer', value: 1 });
    ce.assign(
      'v',
      ce.box(['Map', fn(['AsyncPure', ['Add', 'u', 'a']]), ['List', 1, 2]])
    );
    const walking = read(ce, ['Sum', 'v']);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(counter.calls).toBe(1);
    // The callback of the first element is suspended: another evaluation
    // writes `a`.
    expect(await read(ce, ['Assign', 'a', 10])).toBe('10');
    counter.gate = undefined;
    release();
    // The first element was computed with `a = 1`, the second with
    // `a = 10`.
    expect(await walking).toBe('24');
    // That walk is not kept: the next walk gives the elements for the new
    // value of `a`, and is kept.
    expect(await read(ce, ['Sum', 'v'])).toBe('33');
    const calls = counter.calls;
    expect(await read(ce, ['Sum', 'v'])).toBe('33');
    expect(counter.calls).toBe(calls);
  });

  test('an aborted or partial walk keeps nothing', async () => {
    let release!: () => void;
    const counter: Counter = {
      calls: 0,
      gate: new Promise<void>((resolve) => (release = resolve)),
    };
    const ce = engine(counter);
    ce.assign('p', ce.box(drawing(['Range', 1, 3]) as never));
    const controller = new AbortController();
    const aborted = ce
      .box(['Sum', 'p'] as never)
      .evaluateAsync({ signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();
    counter.gate = undefined;
    release();
    await expect(aborted).rejects.toThrow();
    expect(counter.calls).toBe(1);
    // A reader that stops at the first element.
    counter.calls = 0;
    expect(
      await read(ce, ['Any', 'p', ['Function', ['Greater', 'x', 0], 'x']])
    ).toBe(ce.True.toString());
    expect(counter.calls).toBe(1);
    // The next complete walk computes every element, and is kept.
    const sum = await read(ce, ['Sum', 'p']);
    expect(counter.calls).toBe(4);
    expect(await read(ce, ['Sum', 'p'])).toBe(sum);
    expect(counter.calls).toBe(4);
  });

  test('host code with no stated purity prevents the store', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    ce.assign('h', ce.box(drawing(undefined, 'AsyncHost') as never));
    await read(ce, ['Sum', 'h']);
    await read(ce, ['Sum', 'h']);
    expect(counter.calls).toBe(4);
  });

  // Section 6 of the plan, "Consequence for an impure view": one instance
  // gives one draw set on each route, not across the routes.
  test('the two routes do not share their memos', async () => {
    const ce = engine();
    ce.assign('v', ce.box(drawing() as never));
    // The synchronous walk keeps its elements, the held calls
    // `r + AsyncPure(u)`.
    const sync = ce.box(['Sum', 'v']).evaluate().toString();
    expect(ce.box(['Sum', 'v']).evaluate().toString()).toBe(sync);
    const syncDraws = Number(sync.split(' + ')[0]);
    const asyncSum = Number(await read(ce, ['Sum', 'v']));
    expect(Math.abs(asyncSum - 13 - syncDraws)).toBeGreaterThan(1e-12);
    // And the synchronous memo still gives its own draws.
    expect(ce.box(['Sum', 'v']).evaluate().toString()).toBe(sync);
    expect(Number(await read(ce, ['Sum', 'v']))).toBe(asyncSum);
  });

  test('a walk of more elements than the cap is not kept', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    _setAsyncElementMemoCapForTest(100);
    try {
      const none = ['Function', ['Less', 'x', 0], 'x'];
      ce.assign('p', ce.box(drawing(['Range', 1, 101]) as never));
      expect(await read(ce, ['Any', 'p', none])).toBe(ce.False.toString());
      expect(await read(ce, ['Any', 'p', none])).toBe(ce.False.toString());
      expect(counter.calls).toBe(2 * 101);
      // At the cap, the walk is kept.
      counter.calls = 0;
      ce.assign('q', ce.box(drawing(['Range', 1, 100]) as never));
      expect(await read(ce, ['Any', 'q', none])).toBe(ce.False.toString());
      expect(await read(ce, ['Any', 'q', none])).toBe(ce.False.toString());
      expect(counter.calls).toBe(100);
    } finally {
      _setAsyncElementMemoCapForTest(undefined);
    }
  });

  // The suspended part of a callback can read a field of an object that the
  // dependencies of the view do not reach: an engine that has made an
  // object keeps no asynchronous walk.
  test('a field read after an await is not served after a store', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    ce.declareType('Person', 'object{name: string, age: integer}');
    const p = (
      ce as unknown as {
        _object(t: string, slots: Record<string, Expression>): Expression;
      }
    )._object('Person', {
      name: ce.string('Alan'),
      age: ce.number(40),
    }) as Expression & { _store(name: string, value: Expression): void };
    // `Who(u)` is the object `p`, returned by host code that states its
    // purity.
    ce.declare('Who', {
      signature: '(number) -> Person',
      pure: true,
      evaluate: () => p,
    } as never);
    const age = ['Field', ['Who', 'u'], { str: 'age' }];
    ce.assign(
      'v',
      ce.box([
        'Map',
        fn(['AsyncPure', ['Add', 'u', age]]),
        ['List', 1, 2],
      ] as never)
    );
    ce.assign(
      'w',
      ce.box([
        'Map',
        ['Function', ['Add', 'x', ['AsyncPure', 'x']], 'x'],
        'v',
      ] as never)
    );
    // The elements of `v` are `u + 45`, those of `w` `2(u + 45) + 5`.
    expect(await read(ce, ['Sum', 'v'])).toBe('93');
    expect(await read(ce, ['Sum', 'w'])).toBe('196');
    expect(await read(ce, ['Sum', 'w'])).toBe('196');
    p._store('age', ce.number(50));
    expect(await read(ce, ['Sum', 'w'])).toBe('236');
    expect(await read(ce, ['Sum', 'v'])).toBe('113');
  });

  // A served walk makes no walk of its sources: the walk of a collection of
  // the host would call its `asyncIterator` handler, and the iterator it
  // returns would never be closed (rule 6 of the plan).
  test('a served walk opens no iterator of a host collection', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    const log: string[] = [];
    const n = 3;
    ce.declare('S', {
      signature: '() -> list<integer>',
      pure: true,
      collection: {
        isLazy: () => true,
        count: () => n,
        isFinite: () => true,
        at: (_: Expression, i: number) => ce.number(i),
        iterator: () => {
          let i = 0;
          return {
            next: () =>
              i < n
                ? { value: ce.number(++i), done: false }
                : { value: undefined, done: true },
          };
        },
        asyncIterator: () => {
          log.push('asyncIterator');
          let i = 0;
          return {
            next: async () =>
              i < n
                ? { value: ce.number(++i), done: false }
                : { value: undefined, done: true },
            return: async () => {
              log.push('return');
              return { value: undefined, done: true };
            },
          };
        },
      },
    } as never);
    ce.assign('v', ce.box(['Map', fn(['AsyncPure', 'u']), ['S']]));
    expect(await read(ce, ['Sum', 'v'])).toBe('21');
    expect(log).toEqual(['asyncIterator']);
    expect(counter.calls).toBe(3);
    expect(await read(ce, ['Sum', 'v'])).toBe('21');
    expect(log).toEqual(['asyncIterator']);
    expect(counter.calls).toBe(3);
  });

  // Two walks that run at the same time: the first one to complete is the
  // draw set of the view, and the later reads agree with it.
  test('two overlapping walks of one impure view keep the first complete walk', async () => {
    let release!: () => void;
    const counter: Counter = {
      calls: 0,
      gate: new Promise<void>((resolve) => (release = resolve)),
    };
    const ce = engine(counter);
    ce.assign('v', ce.box(drawing() as never));
    const a = read(ce, ['Sum', 'v']);
    const b = read(ce, ['Sum', 'v']);
    await new Promise((resolve) => setTimeout(resolve, 10));
    counter.gate = undefined;
    release();
    const [first, second] = await Promise.all([a, b]);
    const later = await read(ce, ['Sum', 'v']);
    expect([first, second]).toContain(later);
    expect(await read(ce, ['Sum', 'v'])).toBe(later);
  });

  // One view instance in the body of a function reads the parameter of
  // each call: the walk of one call is not served to a call with another
  // value.
  test('a view in a function body is not served across calls', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    ce.assign(
      'g',
      ce.box([
        'Function',
        ['Sum', ['Map', fn(['AsyncPure', ['Add', 'u', 'n']]), ['List', 1, 2]]],
        'n',
      ] as never)
    );
    // `AsyncPure(u + n)` is `u + n + 5`.
    expect(await read(ce, ['g', 1])).toBe('15');
    expect(await read(ce, ['g', 10])).toBe('33');
    expect(await read(ce, ['g', 1])).toBe('15');
  });

  // CE-2626: a read by position with no kept walk makes one complete walk,
  // which the memo keeps, as on the synchronous route.
  test('reads by position before a walk give one draw set', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    ce.assign('v', ce.box(drawing() as never));
    const a = await read(ce, ['At', 'v', 1]);
    expect(counter.calls).toBe(2);
    expect(await read(ce, ['At', 'v', 1])).toBe(a);
    const b = await read(ce, ['At', 'v', 2]);
    const sum = Number(await read(ce, ['Sum', 'v']));
    expect(Number(a) + Number(b)).toBeCloseTo(sum, 10);
    expect(counter.calls).toBe(2);
    // Past the end of the kept walk: no element, as on the synchronous route.
    const past = ce.box(['At', 'v', 3] as never);
    expect((await past.evaluateAsync()).toString()).toBe(
      past.evaluate().toString()
    );
  });

  // The memo refuses the walk of a view that runs host code with no stated
  // purity: the refusal is recorded, and the next read by position computes
  // its one element, so a loop over the positions does not walk the view at
  // each position.
  test('a refused walk is not made again at each read by position', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    ce.assign('v', ce.box(drawing(['List', 1, 2], 'AsyncHost') as never));
    await read(ce, ['At', 'v', 1]);
    expect(counter.calls).toBe(2);
    await read(ce, ['At', 'v', 1]);
    expect(counter.calls).toBe(3);
    await read(ce, ['At', 'v', 2]);
    expect(counter.calls).toBe(4);
  });

  // A read of the type of the parameter `u` after the `await`, to test for a
  // list with no value, does not stop the store.
  test.each([
    ['AsyncPure(u + a)', ['AsyncPure', ['Add', 'u', 'a']]],
    ['Sin(AsyncPure(u + a))', ['Sin', ['AsyncPure', ['Add', 'u', 'a']]]],
    ['u * AsyncPure(u)', ['Multiply', 'u', ['AsyncPure', 'u']]],
    // One element is infinite.
    ['1 / (AsyncPure(u) - 7)', ['Divide', 1, ['Add', ['AsyncPure', 'u'], -7]]],
  ])('the draws of a callback with %s are kept', async (_, term) => {
    const ce = engine();
    ce.assign('a', 1);
    ce.assign(
      'v',
      ce.box(['Map', fn(['Add', ['Random'], term]), ['List', 1, 2]] as never)
    );
    const first = await read(ce, ['At', 'v', 1]);
    expect(await read(ce, ['At', 'v', 1])).toBe(first);
  });

  // A write to a dependency while the first read by position waits for an
  // operator prevents the store, but records no refusal: the next read by
  // position walks again, and its walk is kept.
  test('a write during the first read by position records no refusal', async () => {
    let release!: () => void;
    const counter: Counter = {
      calls: 0,
      gate: new Promise<void>((resolve) => (release = resolve)),
    };
    const ce = engine(counter);
    ce.assign('a', 1);
    ce.assign(
      'v',
      ce.box([
        'Map',
        fn(['Add', ['Random'], ['AsyncPure', ['Add', 'u', 'a']]]),
        ['List', 1, 2],
      ] as never)
    );
    const first = read(ce, ['At', 'v', 1]);
    await new Promise((resolve) => setTimeout(resolve, 10));
    ce.assign('a', 2);
    counter.gate = undefined;
    release();
    await first;
    const a = await read(ce, ['At', 'v', 1]);
    expect(await read(ce, ['At', 'v', 1])).toBe(a);
  });

  // A stopped read of a sequence term (`H_500`, too deep before the lower
  // terms are read) prevents the store, but records no refusal: once the
  // term can be read, a walk is kept, and the reads by position agree.
  test('a stopped sequence read during a read by position records no refusal', async () => {
    const ce = engine();
    ce.declare('bump', {
      signature: '(integer) -> integer',
      pure: false,
      evaluate: (ops) => (ops[0].isNumberLiteral ? ce.number(1) : undefined),
    });
    ce.declareSequence('H', {
      base: { 0: 0 },
      recurrence: 'H_{n-1} + \\operatorname{bump}(n)',
    });
    ce.assign(
      'v',
      ce.box([
        'Map',
        fn(['Add', ['Random'], ['AsyncPure', ['Subscript', 'H', 'u']]]),
        ['List', 3, 500],
      ] as never)
    );
    await read(ce, ['At', 'v', 2]);
    for (let n = 90; n <= 450; n += 90) ce.parse(`H_{${n}}`).evaluate();
    // The first walk after the lower terms are read fills the terms up to
    // `H_500`: it can be refused, and the next walk is kept.
    await read(ce, ['At', 'v', 2]);
    const b = await read(ce, ['At', 'v', 2]);
    expect(Number(b)).toBeGreaterThan(505);
    expect(await read(ce, ['At', 'v', 2])).toBe(b);
  });

  // A `Filter` whose count applies such an operator is read by position
  // from its walk: that walk is complete and kept too.
  test('reads by position of a filter give one draw set', async () => {
    const ce = engine();
    ce.assign(
      'a',
      ce.box(['Filter', drawing(), ['Function', 'True', 'x']] as never)
    );
    const a = await read(ce, ['At', 'a', 1]);
    expect(await read(ce, ['At', 'a', 1])).toBe(a);
    ce.assign(
      'b',
      ce.box([
        'Filter',
        ['List', 1, 2, 3, 4],
        [
          'Function',
          [
            'Greater',
            ['Add', ['Multiply', 4, ['Random']], ['AsyncPure', 'x']],
            8,
          ],
          'x',
        ],
      ] as never)
    );
    const b = await read(ce, ['At', 'b', 1]);
    expect(await read(ce, ['At', 'b', 1])).toBe(b);
    expect(await read(ce, ['At', 'b', 1])).toBe(b);
  });

  // A view whose count is above the cap of the memo makes no complete walk
  // for a read by position: it computes its one element.
  test('a read by position of a view longer than the cap makes no walk', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    ce.assign('v', ce.box(drawing(['Range', 1, 100_001]) as never));
    await read(ce, ['At', 'v', 1]);
    expect(counter.calls).toBe(1);
  });

  test('a read by position past the end of the memo', async () => {
    const ce = engine();
    ce.assign('v', ce.box(drawing() as never));
    const sum = Number(await read(ce, ['Sum', 'v']));
    const a = Number(await read(ce, ['At', 'v', 1]));
    const b = Number(await read(ce, ['At', 'v', 2]));
    expect(a + b).toBeCloseTo(sum, 10);
    // Past the end, the read is made by the view: no element.
    const past = ce.box(['At', 'v', 3] as never);
    expect((await past.evaluateAsync()).toString()).toBe(
      past.evaluate().toString()
    );
  });

  // A view made in the activation of a call and read after the call
  // returned: the entry is read in the activation of the view, where the
  // local `k` resolves, not in the context of the reader.
  test('a read by position of a view that left the call that made it', async () => {
    const ce = engine();
    const r = await executeEpsilAsync(
      ce,
      'let f = (n) => do { let k = n; Map(x => Random() + AsyncPure(x + k), [1, 2]) }; let v = f(1); let s = Sum(v); [s, At(v, 1) + At(v, 2)]'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value!.operator).toBe('List');
    const [s, ats] = r.value!.ops!.map((x) => x.re);
    expect(ats).toBeCloseTo(s, 10);
  });
});
