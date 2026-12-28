import { ComputeEngine } from '../../../src/compute-engine';
import { MachineNumericValue } from '../../../src/compute-engine/numeric-value/machine-numeric-value';

// CE-111.4, stage 1: under `evaluateAsync()`, the cells of a `Map` are
// computed by the walk of its iterator with the callback awaited
// (`docs/plans/2026-10-31-ce111-4-async-lazy-iterator.md`). An operator that
// has only an `evaluateAsync` handler is then evaluated in each cell, also
// when the callback uses its value (`String(AsyncOnly(y))`), which the
// evaluation of a held cell afterwards cannot recover.

type Counter = { calls: number; gate?: Promise<void> };

function engine(counter: Counter = { calls: 0 }): ComputeEngine {
  const ce = new ComputeEngine();
  // `evaluate()` leaves `AsyncOnly(x)` unevaluated, `evaluateAsync()` gives
  // `x + 5`.
  ce.declare('AsyncOnly', {
    signature: '(number) -> number',
    evaluateAsync: async ([x]) => {
      counter.calls += 1;
      if (counter.gate !== undefined) await counter.gate;
      return ce.number(x.re + 5);
    },
  } as never);
  return ce;
}

const asString = ['Function', ['String', ['AsyncOnly', 'y']], 'y'];

async function materialized(
  json: unknown,
  materialization: boolean | number | [number, number] = true,
  counter?: Counter
): Promise<string> {
  const ce = engine(counter);
  return (
    await ce.box(json as never).evaluateAsync({ materialization })
  ).toString();
}

describe('THE CELLS OF A MAP ARE AWAITED', () => {
  test('a symbol callee', async () => {
    const counter: Counter = { calls: 0 };
    expect(
      await materialized(['Map', 'AsyncOnly', ['List', 1, 2]], true, counter)
    ).toBe('[6,7]');
    expect(counter.calls).toBe(2);
  });

  // `Take` reads the `Map` with its read by position on the asynchronous
  // route, so a callback that uses the awaited value gives it too.
  test('the lazy map of an Apply, read through Take', async () => {
    const applied = (body: unknown) => [
      'Take',
      [
        'Apply',
        ['Function', body, ['Typed', 'y', "'broadcastable<real>'"]],
        ['Range', 1, 100000],
      ],
      2,
    ];
    expect(await materialized(applied(['AsyncOnly', 'y']))).toBe('[6,7]');
    expect(await materialized(applied(['String', ['AsyncOnly', 'y']]))).toBe(
      '["6","7"]'
    );
  });

  test('a callback that uses the awaited value', async () => {
    expect(await materialized(['Map', asString, ['List', 1, 2]])).toBe(
      '["6","7"]'
    );
  });

  test('a map over a map', async () => {
    expect(
      await materialized([
        'Map',
        ['Function', ['String', 'y'], 'y'],
        ['Map', 'AsyncOnly', ['List', 1, 2]],
      ])
    ).toBe('["6","7"]');
  });

  test('a head and a tail read by position', async () => {
    const counter: Counter = { calls: 0 };
    expect(
      await materialized(['Map', asString, ['Range', 1, 1000]], [2, 2], counter)
    ).toBe('["6","7",...,"1004","1005"]');
    expect(counter.calls).toBe(4);
  });

  // Read through `Take`, as above: three applications, at the positions
  // that `Take` reads.
  test('a prefix of an infinite map awaits three cells', async () => {
    const counter: Counter = { calls: 0 };
    expect(
      await materialized(
        ['Take', ['Map', 'AsyncOnly', ['Range', 1, 'PositiveInfinity']], 3],
        true,
        counter
      )
    ).toBe('[6,7,8]');
    expect(counter.calls).toBe(3);
  });

  test('a callback that reads a local of the block that made the view', async () => {
    const ce = engine();
    const expr = ce.box([
      'Block',
      ['Declare', 'k', 'integer'],
      ['Assign', 'k', 10],
      [
        'Map',
        ['Function', ['AsyncOnly', ['Add', 'y', 'k']], 'y'],
        ['List', 1, 2],
      ],
    ]);
    expect(
      (await expr.evaluateAsync({ materialization: true })).toString()
    ).toBe('[16,17]');
  });

  test('a view made by a call and read after the call', async () => {
    const ce = engine();
    ce.box([
      'Assign',
      'h',
      [
        'Function',
        [
          'Map',
          ['Function', ['AsyncOnly', ['Add', 'y', 'k']], 'y'],
          ['List', 1, 2],
        ],
        'k',
      ],
    ]).evaluate();
    const view = ce.box(['h', 10]).evaluate();
    expect(
      (await view.evaluateAsync({ materialization: true })).toString()
    ).toBe('[16,17]');
  });

  test('a cell that the literal refuses has the error of the synchronous route', async () => {
    const ce = engine();
    const expr = ce.box([
      'Map',
      ['Function', ['AsyncOnly', 'n'], ['Typed', 'n', 'integer']],
      ['List', 1, 2.5],
    ]);
    const awaited = await expr.evaluateAsync({ materialization: true });
    const sync = expr.evaluate({ materialization: true });
    expect(awaited.ops![0].toString()).toBe('6');
    expect(awaited.ops![1].operator).toBe('Error');
    expect(awaited.ops![1].json).toEqual(sync.ops![1].json);
  });

  test('an abort while a host promise is pending', async () => {
    let open!: () => void;
    const counter: Counter = {
      calls: 0,
      gate: new Promise<void>((resolve) => (open = resolve)),
    };
    const ce = engine(counter);
    const controller = new AbortController();
    const result = ce
      .box(['Map', 'AsyncOnly', ['List', 1, 2, 3]])
      .evaluateAsync({ materialization: true, signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();
    open();
    await expect(result).rejects.toThrow();
    // No element is computed after the abort.
    expect(counter.calls).toBe(1);
  });

  test('the synchronous route is unchanged', () => {
    const ce = engine();
    expect(
      ce
        .box(['Map', 'AsyncOnly', ['List', 1, 2]])
        .evaluate({ materialization: true })
        .toString()
    ).toBe('[AsyncOnly(1),AsyncOnly(2)]');
  });
});

// CE-111.4, stage 2: `Filter` and `Tabulate` give their elements from the
// same walk as `Map`; the emptiness and the count of a view whose callback
// decides them are read from that walk; the final result of
// `evaluateAsync()` with no `materialization` option is materialized when
// it is a small view that applies a callback (choice T1 (b) of the spec).

const above = (n: number) => [
  'Function',
  ['Greater', ['AsyncOnly', 'y'], n],
  'y',
];

// `Counted(x)` is `10x`, with a synchronous handler that counts its calls.
function declareCounted(ce: ComputeEngine, counter: Counter): void {
  ce.declare('Counted', {
    signature: '(number) -> number',
    evaluate: ([x]) => {
      counter.calls += 1;
      return ce.number(x.re * 10);
    },
  } as never);
}

describe('THE PREDICATE OF A FILTER IS AWAITED', () => {
  test('a filter of a list', async () => {
    const counter: Counter = { calls: 0 };
    expect(
      await materialized(['Filter', ['List', 1, 2, 3], above(7)], true, counter)
    ).toBe('[3]');
    expect(counter.calls).toBe(3);
  });

  // The emptiness decision, the count to the cap and the element loop read
  // one walk: each predicate is applied once.
  test('one walk for the checks and the elements', async () => {
    const counter: Counter = { calls: 0 };
    expect(
      await materialized(['Filter', ['List', 1, 2, 3], above(0)], true, counter)
    ).toBe('[1,2,3]');
    expect(counter.calls).toBe(3);
  });

  test('an empty filter', async () => {
    expect(await materialized(['Filter', ['List', 1, 2, 3], above(100)])).toBe(
      '[]'
    );
  });

  // The count is the count of the walk, so the tail is read from it too.
  test('a head and a tail', async () => {
    const counter: Counter = { calls: 0 };
    expect(
      await materialized(
        ['Filter', ['Range', 1, 100], above(7)],
        [2, 2],
        counter
      )
    ).toBe('[3,4,...,99,100]');
    expect(counter.calls).toBe(100);
  });

  // The count of a `Map` over such a `Filter` is not read from the walk of
  // the `Map`, which applies its callback at each position. A head and a
  // tail would be read at positions that the synchronous route does not
  // read: the view is kept, and the callback is not applied.
  test('a map of a filter, with a head and a tail asked', async () => {
    const ce = engine();
    const counter: Counter = { calls: 0 };
    declareCounted(ce, counter);
    const result = await ce
      .box(['Map', 'Counted', ['Filter', ['Range', 1, 100], above(7)]] as never)
      .evaluateAsync({ materialization: [2, 2] });
    expect(result.operator).toBe('Map');
    expect(counter.calls).toBe(0);
  });

  // The emptiness of the view is decided by its first element, also when
  // the view is infinite, as the `isEmpty` facet of `Filter` does.
  test('an infinite filter', async () => {
    expect(
      await materialized(
        ['Filter', ['Range', 1, 'PositiveInfinity'], above(10)],
        3
      )
    ).toBe('[6,7,8,...]');
  });

  test('a filter of a map', async () => {
    expect(
      await materialized([
        'Filter',
        ['Map', 'AsyncOnly', ['List', 1, 2, 3]],
        ['Function', ['Greater', 'y', 7], 'y'],
      ])
    ).toBe('[8]');
  });

  test('a map of a filter', async () => {
    const counter: Counter = { calls: 0 };
    expect(
      await materialized(
        ['Map', asString, ['Filter', ['List', 1, 2, 3], above(7)]],
        true,
        counter
      )
    ).toBe('["8"]');
    expect(counter.calls).toBe(4);
  });

  test('a filter of a dictionary is a dictionary', async () => {
    const ce = engine();
    const value = await ce
      .box([
        'Filter',
        ['Dictionary', ['Tuple', "'a'", 1], ['Tuple', "'b'", 5]],
        ['Function', ['Greater', ['AsyncOnly', ['At', 'e', 2]], 7], 'e'],
      ])
      .evaluateAsync();
    expect(value.operator).toBe('Dictionary');
    expect(value.toString()).toBe('{"b" -> 5}');
  });

  test('the synchronous route is unchanged', () => {
    const ce = engine();
    expect(
      ce
        .box(['Filter', ['List', 1, 2, 3], above(7)])
        .evaluate({ materialization: true })
        .toString()
    ).toBe('Filter([1,2,3], (y) => 7 < AsyncOnly(y))');
  });
});

describe('THE GENERATOR OF A TABULATE IS AWAITED', () => {
  const tabulate = (n: number) => [
    'Tabulate',
    ['Function', ['String', ['AsyncOnly', 'i']], 'i'],
    n,
  ];

  test('a 1-D tabulation', async () => {
    expect(await materialized(tabulate(2))).toBe('["6","7"]');
  });

  test('a head and a tail read by position', async () => {
    const counter: Counter = { calls: 0 };
    expect(await materialized(tabulate(1000), [2, 2], counter)).toBe(
      '["6","7",...,"1004","1005"]'
    );
    expect(counter.calls).toBe(4);
  });

  test('a 2-D tabulation', async () => {
    expect(
      await materialized([
        'Tabulate',
        ['Function', ['String', ['AsyncOnly', ['Add', 'i', 'j']]], 'i', 'j'],
        2,
        2,
      ])
    ).toBe('[["7","8"],["8","9"]]');
  });

  test('the synchronous route is unchanged', () => {
    const ce = engine();
    expect(
      ce
        .box(tabulate(2) as never)
        .evaluate({ materialization: true })
        .toString()
    ).toBe('["AsyncOnly(1)","AsyncOnly(2)"]');
  });
});

describe('THE FINAL RESULT OF evaluateAsync() IS MATERIALIZED (T1)', () => {
  async function value(json: unknown, counter?: Counter) {
    const ce = engine(counter);
    return ce.box(json as never).evaluateAsync();
  }

  test('a map', async () => {
    const result = await value(['Map', 'AsyncOnly', ['List', 1, 2]]);
    expect(result.operator).toBe('List');
    expect(result.toString()).toBe('[6,7]');
  });

  test('a map with no asynchronous callback', async () => {
    const result = await value([
      'Map',
      ['Function', ['Add', 'y', 1], 'y'],
      ['List', 1, 2],
    ]);
    expect(result.operator).toBe('List');
    expect(result.toString()).toBe('[2,3]');
  });

  test('a filter and a tabulation', async () => {
    expect(
      (await value(['Filter', ['List', 1, 2, 3], above(7)])).toString()
    ).toBe('[3]');
    expect(
      (
        await value([
          'Tabulate',
          ['Function', ['String', ['AsyncOnly', 'i']], 'i'],
          2,
        ])
      ).toString()
    ).toBe('["6","7"]');
  });

  test('a view in a container literal', async () => {
    expect(
      (
        await value(['Tuple', ['Map', 'AsyncOnly', ['List', 1, 2]], 3])
      ).toString()
    ).toBe('([6,7], 3)');
  });

  // The operand of `Take` is not materialized: the callback is applied to
  // the one element that `Take` reads.
  test('the result only, not an operand', async () => {
    const ce = engine();
    const counter: Counter = { calls: 0 };
    declareCounted(ce, counter);
    const result = await ce
      .box(['Take', ['Map', 'Counted', ['Range', 1, 100]], 1] as never)
      .evaluateAsync();
    expect(result.toString()).toBe('[10]');
    expect(counter.calls).toBe(1);
  });

  // A `Reverse` of a `Filter` has no asynchronous walk: it would read the
  // count of the `Filter`, which applies the predicate synchronously.
  // Listed, it would hold the synchronous elements.
  test('a view with no asynchronous walk stays a view', async () => {
    const counter: Counter = { calls: 0 };
    const result = await value(
      ['Reverse', ['Filter', ['Range', 1, 5], above(8)]],
      counter
    );
    expect(result.operator).toBe('Reverse');
    expect(counter.calls).toBe(0);
  });

  // The walk of the outer `Map` reads the `Reverse`, which has no walk,
  // with its synchronous iterator.
  test('a view over a view with no asynchronous walk stays a view', async () => {
    const counter: Counter = { calls: 0 };
    const result = await value(
      [
        'Map',
        ['Function', 's', 's'],
        ['Reverse', ['Filter', ['Range', 1, 5], above(8)]],
      ],
      counter
    );
    expect(result.operator).toBe('Map');
    expect(counter.calls).toBe(0);
  });

  // A source that is a symbol whose value is such a view is read with the
  // walk of that view by the walk of the view over it (CE-2622).
  test('a view over a symbol that holds such a view is listed', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    ce.assign('v', ce.box(['Map', asString, ['List', 1, 2, 3]] as never));
    const results: string[] = [];
    for (const json of [
      ['Map', ['Function', 's', 's'], 'v'],
      ['Map', ['Function', 's', 's'], ['Take', 'v', 2]],
      ['Map', ['Function', 's', 's'], ['Join', 'v', ['List', 4]]],
    ])
      results.push((await ce.box(json as never).evaluateAsync()).toString());
    expect(results).toEqual(['["6","7","8"]', '["6","7"]', '["6","7","8",4]']);
    expect(counter.calls).toBe(8);
  });

  // The characters of a view whose value is a string are read from its
  // walk, and joined (`evaluateStringPreservingCollectionAsync()`).
  test('a filter of a string is joined', async () => {
    const result = await value([
      'Filter',
      "'hello'",
      ['Function', ['Greater', ['AsyncOnly', 1], 7], 'y'],
    ]);
    expect(result.toString()).toBe('""');
  });

  test('the value of a symbol', async () => {
    const ce = engine();
    ce.assign('v', ce.box(['Map', 'AsyncOnly', ['List', 1, 2]]));
    const result = await ce.box('v').evaluateAsync();
    expect(result.operator).toBe('List');
    expect(result.toString()).toBe('[6,7]');
  });

  test('a larger or an infinite view stays a view', async () => {
    const counter: Counter = { calls: 0 };
    expect(
      (await value(['Map', 'AsyncOnly', ['Range', 1, 1000]], counter)).operator
    ).toBe('Map');
    expect(
      (
        await value(
          ['Map', 'AsyncOnly', ['Range', 1, 'PositiveInfinity']],
          counter
        )
      ).operator
    ).toBe('Map');
    expect(counter.calls).toBe(0);
  });

  test('materialization: false keeps the view', async () => {
    const ce = engine();
    const result = await ce
      .box(['Map', 'AsyncOnly', ['List', 1, 2]])
      .evaluateAsync({ materialization: false });
    expect(result.operator).toBe('Map');
  });
});

describe('THE RESULT OF A FUNCTION CALL IS MATERIALIZED AS ASKED', () => {
  test('a declared function that returns a map', async () => {
    const ce = engine();
    ce.declare('g', { signature: '(integer) -> list<number>' } as never);
    ce.assign(
      'g',
      ce.box([
        'Function',
        [
          'Map',
          ['Function', ['AsyncOnly', ['Add', 'y', 'k']], 'y'],
          ['List', 1, 2],
        ],
        'k',
      ])
    );
    expect(
      (
        await ce.box(['g', 10]).evaluateAsync({ materialization: true })
      ).toString()
    ).toBe('[16,17]');
  });
});

// CE-111.4, stage 3: `Scan`, `TakeWhile`, `DropWhile`, `FlatMap`, `ChunkBy`
// and `Iterate` give their elements from the same walk as `Map`, with their
// callback awaited. Each callback is applied at the positions that the
// synchronous route reads, and at no other (rule 2 of the spec).

describe('THE REDUCER OF A SCAN IS AWAITED', () => {
  const sum = ['Function', ['Add', 'a', ['AsyncOnly', 'b']], 'a', 'b'];

  test('the final result', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    const result = await ce
      .box(['Scan', ['List', 1, 2, 3], sum] as never)
      .evaluateAsync();
    expect(result.operator).toBe('List');
    expect(result.toString()).toBe('[1,8,16]');
    expect(counter.calls).toBe(2);
  });

  test('a reducer that uses the awaited value', async () => {
    expect(
      await materialized([
        'Scan',
        ['List', 1, 2, 3],
        ['Function', ['String', ['AsyncOnly', 'b']], 'a', 'b'],
      ])
    ).toBe('[1,"7","8"]');
  });

  test('an initial value', async () => {
    expect(await materialized(['Scan', ['List', 1, 2, 3], sum, 0])).toBe(
      '[6,13,21]'
    );
  });

  // The head is read from the walk; each element of the tail folds the
  // source from the start, as `at` does on the synchronous route: 1 call for
  // the head, then 998 and 999.
  test('a head and a tail read by position', async () => {
    const counter: Counter = { calls: 0 };
    expect(
      await materialized(['Scan', ['Range', 1, 1000], sum], [2, 2], counter)
    ).toBe('[1,8,...,504490,505495]');
    expect(counter.calls).toBe(1 + 998 + 999);
  });

  // A `Reverse` of a `Filter` has no asynchronous walk.
  test('a scan of a view with no asynchronous walk stays a view', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    const result = await ce
      .box([
        'Scan',
        ['Reverse', ['Filter', ['Range', 1, 5], above(8)]],
        ['Function', 'b', 'a', 'b'],
      ] as never)
      .evaluateAsync();
    expect(result.operator).toBe('Scan');
    expect(counter.calls).toBe(0);
  });

  test('the synchronous route is unchanged', () => {
    const ce = engine();
    expect(
      ce
        .box(['Scan', ['List', 1, 2, 3], sum] as never)
        .evaluate({ materialization: true })
        .toString()
    ).toBe('[1,1 + AsyncOnly(2),1 + AsyncOnly(2) + AsyncOnly(3)]');
  });
});

describe('THE PREDICATE OF A TAKEWHILE OR A DROPWHILE IS AWAITED', () => {
  const below = (n: number) => [
    'Function',
    ['Less', ['AsyncOnly', 'y'], n],
    'y',
  ];

  test('a takewhile, as the final result', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    const result = await ce
      .box(['TakeWhile', ['List', 1, 2, 3, 1], below(8)] as never)
      .evaluateAsync();
    expect(result.operator).toBe('List');
    expect(result.toString()).toBe('[1,2]');
    expect(counter.calls).toBe(3);
  });

  // The walk stops at the first element for which the predicate is not
  // `True`: the predicate is not applied to the later elements.
  test('a takewhile of an infinite range', async () => {
    const counter: Counter = { calls: 0 };
    expect(
      await materialized(
        ['TakeWhile', ['Range', 1, 'PositiveInfinity'], below(10)],
        true,
        counter
      )
    ).toBe('[1,2,3,4]');
    expect(counter.calls).toBe(5);
  });

  test('a takewhile of a map', async () => {
    expect(
      await materialized([
        'TakeWhile',
        ['Map', 'AsyncOnly', ['List', 1, 2, 3]],
        ['Function', ['Less', 'y', 8], 'y'],
      ])
    ).toBe('[6,7]');
  });

  // The predicate is not applied past the first element for which it is not
  // `True`: 2 calls, not 4.
  test('a dropwhile', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    const result = await ce
      .box(['DropWhile', ['List', 1, 2, 3, 1], below(7)] as never)
      .evaluateAsync();
    expect(result.toString()).toBe('[2,3,1]');
    expect(counter.calls).toBe(2);
  });

  test('a head and a tail of a dropwhile', async () => {
    const counter: Counter = { calls: 0 };
    expect(
      await materialized(
        ['DropWhile', ['Range', 1, 100], below(60)],
        [2, 2],
        counter
      )
    ).toBe('[55,56,...,99,100]');
    expect(counter.calls).toBe(55);
  });

  test('the synchronous route is unchanged', () => {
    const ce = engine();
    expect(
      ce
        .box(['TakeWhile', ['List', 1, 2, 3, 1], below(8)] as never)
        .evaluate({ materialization: true })
        .toString()
    ).toBe('TakeWhile([1,2,3,1], (y) => AsyncOnly(y) < 8)');
    expect(
      ce
        .box(['DropWhile', ['List', 1, 2, 3, 1], below(7)] as never)
        .evaluate({ materialization: true })
        .toString()
    ).toBe('DropWhile([1,2,3,1], (y) => AsyncOnly(y) < 7)');
  });
});

describe('THE CALLBACK OF A FLATMAP IS AWAITED', () => {
  const listOf = (body: unknown) => ['Function', ['List', body], 'y'];

  // The source is infinite: the view is read with its walk. The display
  // head of 3 elements reads a fourth, as on the synchronous route.
  test('a flatmap of an infinite range', async () => {
    const counter: Counter = { calls: 0 };
    expect(
      await materialized(
        [
          'FlatMap',
          ['Range', 1, 'PositiveInfinity'],
          listOf(['String', ['AsyncOnly', 'y']]),
        ],
        3,
        counter
      )
    ).toBe('["6","7","8",...]');
    expect(counter.calls).toBe(4);
  });

  // The listing of the `evaluateAsync` handler reads the source with its
  // walk.
  test('a flatmap of a map', async () => {
    const counter: Counter = { calls: 0 };
    expect(
      await materialized(
        [
          'FlatMap',
          ['Map', 'AsyncOnly', ['List', 1, 2]],
          listOf(['String', 'y']),
        ],
        true,
        counter
      )
    ).toBe('["6","7"]');
    expect(counter.calls).toBe(2);
  });

  test('an inner result that is a map', async () => {
    const counter: Counter = { calls: 0 };
    expect(
      await materialized(
        [
          'FlatMap',
          ['List', 1, 2],
          [
            'Function',
            [
              'Map',
              ['Function', ['String', ['AsyncOnly', 'z']], 'z'],
              ['Range', 1, 'y'],
            ],
            'y',
          ],
        ],
        true,
        counter
      )
    ).toBe('["6","6","7"]');
    expect(counter.calls).toBe(3);
  });

  // `Sum` lists the view with the `evaluateAsync` handler of `FlatMap`:
  // `[6] ++ [6, 7]`.
  test('the sum of a flatmap whose inner result is a map', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    const json = [
      'Sum',
      [
        'FlatMap',
        ['List', 1, 2],
        ['Function', ['Map', 'AsyncOnly', ['Range', 1, 'x']], 'x'],
      ],
    ];
    expect(ce.box(json as never).evaluate().operator).toBe('Sum');
    expect((await ce.box(json as never).evaluateAsync()).toString()).toBe('19');
    expect(counter.calls).toBe(3);
  });

  // A `Take` inner result is read with its walk: one application per
  // element that it gives.
  test('an inner result that is a take', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    const result = await ce
      .box([
        'FlatMap',
        ['List', 1, 2],
        ['Function', ['Take', ['Map', asString, ['Range', 1, 10]], 'y'], 'y'],
      ] as never)
      .evaluateAsync({ materialization: true });
    expect(result.toString()).toBe('["6","6","7"]');
    expect(counter.calls).toBe(3);
  });

  // A `Reverse` of a `Filter` has no asynchronous walk: its elements would
  // be the synchronous ones.
  test('an inner result with no asynchronous walk keeps the view', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    const result = await ce
      .box([
        'FlatMap',
        ['List', 1, 2],
        ['Function', ['Reverse', ['Filter', ['Range', 1, 'y'], above(5)]], 'y'],
      ] as never)
      .evaluateAsync({ materialization: true });
    expect(result.operator).toBe('FlatMap');
    expect(counter.calls).toBe(0);
  });

  // The count of a `Filter` source applies its predicate: the listing does
  // not read it, and each predicate is applied once.
  test('a flatmap of a filter', async () => {
    const ce = engine();
    const counter: Counter = { calls: 0 };
    declareCounted(ce, counter);
    const result = await ce
      .box([
        'FlatMap',
        [
          'Filter',
          ['List', 1, 2, 3],
          ['Function', ['Greater', ['Counted', 'y'], ['AsyncOnly', 'y']], 'y'],
        ],
        ['Function', ['List', 'y', 'y'], 'y'],
      ] as never)
      .evaluateAsync({ materialization: true });
    expect(result.toString()).toBe('[1,1,2,2,3,3]');
    expect(counter.calls).toBe(3);
  });

  test('the synchronous route is unchanged', () => {
    const ce = engine();
    expect(
      ce
        .box([
          'FlatMap',
          ['List', 1, 2],
          listOf(['String', ['AsyncOnly', 'y']]),
        ] as never)
        .evaluate({ materialization: true })
        .toString()
    ).toBe('["AsyncOnly(1)","AsyncOnly(2)"]');
  });
});

describe('THE KEY OF A CHUNKBY VIEW IS AWAITED', () => {
  const key = (n: number) => [
    'Function',
    ['Floor', ['Divide', ['AsyncOnly', 'y'], n]],
    'y',
  ];

  // A source of more than 100 elements: `ChunkBy` stays a view, read with
  // its walk.
  test('a large source', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    const result = await ce
      .box(['ChunkBy', ['Range', 1, 200], key(50)] as never)
      .evaluateAsync({ materialization: true });
    expect(result.nops).toBe(5);
    expect(result.ops![0].nops).toBe(44);
    expect(result.ops![4].toString()).toBe('[195,196,197,198,199,200]');
    expect(counter.calls).toBe(200);
  });

  // The count of the `Filter` is not known without its predicate, so the
  // eager branch of `ChunkBy` keeps the view, and T1 lists it from the walk:
  // 50 predicates and 50 keys, each applied once.
  test('a view over a filter, as the final result', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    const result = await ce
      .box([
        'ChunkBy',
        ['Filter', ['Range', 1, 50], above(0)],
        key(20),
      ] as never)
      .evaluateAsync();
    expect(result.operator).toBe('List');
    expect(result.ops!.map((run) => run.nops)).toEqual([14, 20, 16]);
    expect(counter.calls).toBe(100);
  });

  // The display head of 3 runs reads the fourth run whole, and the first
  // element after it: 13 keys, as on the synchronous route.
  test('an infinite source', async () => {
    const counter: Counter = { calls: 0 };
    expect(
      await materialized(
        ['ChunkBy', ['Range', 1, 'PositiveInfinity'], key(3)],
        3,
        counter
      )
    ).toBe('[[1,2,3],[4,5,6],[7,8,9],...]');
    expect(counter.calls).toBe(13);
  });

  test('the synchronous route is unchanged', () => {
    const ce = engine();
    expect(
      ce
        .box(['ChunkBy', ['Range', 1, 200], key(50)] as never)
        .evaluate({ materialization: 2 })
        .toString()
    ).toBe('[[1],...,[200]]');
  });
});

describe('THE FUNCTION OF AN ITERATE IS AWAITED', () => {
  const iterate = ['Iterate', ['Function', ['AsyncOnly', 'x'], 'x'], 0];

  // The display head of 3 elements reads a fourth, as on the synchronous
  // route. Each element is computed once, from the awaited previous one.
  test('a head', async () => {
    const counter: Counter = { calls: 0 };
    expect(await materialized(iterate, 3, counter)).toBe('[5,10,15,...]');
    expect(counter.calls).toBe(4);
  });

  test('the synchronous route is unchanged', () => {
    const ce = engine();
    expect(
      ce
        .box(iterate as never)
        .evaluate({ materialization: 3 })
        .toString()
    ).toBe(
      '[AsyncOnly(0),AsyncOnly(AsyncOnly(0)),AsyncOnly(AsyncOnly(AsyncOnly(0))),...]'
    );
  });
});

// Rule 6: each walk that `_eachSteps()` gives is recorded until it ends
// or is closed. The walk of a view closes the walk of each source that it
// opened when it is closed, also while a callback is pending.
type Walk = Iterator<unknown, unknown, unknown>;
function recordWalks(expr: unknown): {
  open: Set<Walk>;
  restore: () => void;
} {
  const proto = Object.getPrototypeOf(expr) as {
    _eachSteps: (route: unknown) => Walk | undefined;
  };
  const original = proto._eachSteps;
  const open = new Set<Walk>();
  proto._eachSteps = function (route) {
    const walk = original.call(this, route);
    if (walk === undefined) return walk;
    open.add(walk);
    const [next, close, raise] = [
      walk.next.bind(walk),
      walk.return!.bind(walk),
      walk.throw!.bind(walk),
    ];
    const ended = <T>(fn: () => IteratorResult<T>) => {
      try {
        const r = fn();
        if (r.done) open.delete(walk);
        return r;
      } catch (e) {
        open.delete(walk);
        throw e;
      }
    };
    walk.next = (value?: unknown) => ended(() => next(value));
    walk.throw = (e?: unknown) => ended(() => raise(e));
    walk.return = (value?: unknown) => {
      open.delete(walk);
      return close(value);
    };
    return walk;
  };
  return { open, restore: () => (proto._eachSteps = original) };
}

// CE-111.4, stage 4: the views over one or more sources, with no callback
// of their own (`Take`, `Drop`, `Rest`, `Most`, `Slice`, `Reverse`,
// `RotateLeft`, `RotateRight`, `Join`, `ListJoin`, `Partition`,
// `SlidingWindow`, `Differences`, `Cycle`, `Zip`), read their sources with
// the walk or the read by position of the sources on the asynchronous route.
// Each callback of a source is applied at the positions that the
// synchronous route reads, and at no other (rule 2 of the spec).

describe('A VIEW OVER A SOURCE READS IT ON THE ASYNCHRONOUS ROUTE', () => {
  const M = (src: unknown) => ['Map', asString, src];
  const MA = (src: unknown) => ['Map', 'AsyncOnly', src];
  const R = (a: number, b: number | string) => ['Range', a, b];
  const infinite = R(1, 'PositiveInfinity');

  async function listed(
    json: unknown,
    materialization?: boolean | number | [number, number]
  ): Promise<{ value: string; operator: string; calls: number }> {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    const result = await ce
      .box(json as never)
      .evaluateAsync(materialization === undefined ? {} : { materialization });
    return {
      value: result.toString(),
      operator: result.operator,
      calls: counter.calls,
    };
  }

  test('take, as the final result', async () => {
    expect(await listed(['Take', M(R(1, 100)), 2])).toEqual({
      value: '["6","7"]',
      operator: 'List',
      calls: 2,
    });
  });

  test('take of a negative count', async () => {
    expect(await listed(['Take', M(R(1, 10)), -2])).toEqual({
      value: '["14","15"]',
      operator: 'List',
      calls: 2,
    });
  });

  // The head is read from the walk, the tail by position: four
  // applications, as the synchronous route reads four positions.
  test('a head and a tail of a take', async () => {
    expect(await listed(['Take', M(R(1, 100)), 50], [2, 2])).toEqual({
      value: '["6","7",...,"54","55"]',
      operator: 'List',
      calls: 4,
    });
  });

  // The count of the `Filter` is not read: the source is walked in order,
  // and the predicate is applied until the third element.
  test('take of an infinite filter', async () => {
    expect(await listed(['Take', ['Filter', infinite, above(10)], 3])).toEqual({
      value: '[6,7,8]',
      operator: 'List',
      calls: 8,
    });
  });

  // Section 10 of the spec: one application.
  test('take of a reverse', async () => {
    expect(
      await listed(['Take', ['Reverse', MA(R(1, 100000))], 1], true)
    ).toEqual({ value: '[100005]', operator: 'List', calls: 1 });
  });

  test('drop', async () => {
    expect(await listed(['Drop', M(R(1, 10)), 7])).toEqual({
      value: '["13","14","15"]',
      operator: 'List',
      calls: 3,
    });
    expect(await listed(['Drop', ['Filter', R(1, 10), above(10)], 2])).toEqual({
      value: '[8,9,10]',
      operator: 'List',
      calls: 10,
    });
  });

  test('rest, most and slice', async () => {
    expect(await listed(['Rest', M(R(1, 4))])).toEqual({
      value: '["7","8","9"]',
      operator: 'List',
      calls: 3,
    });
    expect(await listed(['Most', M(R(1, 4))])).toEqual({
      value: '["6","7","8"]',
      operator: 'List',
      calls: 3,
    });
    expect(await listed(['Slice', M(R(1, 10)), 3, 5])).toEqual({
      value: '["8","9","10"]',
      operator: 'List',
      calls: 3,
    });
  });

  test('reverse and the rotations', async () => {
    expect(await listed(['Reverse', M(R(1, 3))])).toEqual({
      value: '["8","7","6"]',
      operator: 'List',
      calls: 3,
    });
    expect(await listed(['Reverse', M(R(1, 100))], [2, 2])).toEqual({
      value: '["105","104",...,"7","6"]',
      operator: 'List',
      calls: 4,
    });
    expect(await listed(['RotateLeft', M(R(1, 4)), 1])).toEqual({
      value: '["7","8","9","6"]',
      operator: 'List',
      calls: 4,
    });
    expect(await listed(['RotateRight', M(R(1, 4)), 1])).toEqual({
      value: '["9","6","7","8"]',
      operator: 'List',
      calls: 4,
    });
  });

  test('join and listjoin', async () => {
    expect(
      await listed(['Join', M(R(1, 2)), ['List', "'x'"], M(R(3, 4))])
    ).toEqual({
      value: '["6","7","x","8","9"]',
      operator: 'List',
      calls: 4,
    });
    expect(await listed(['ListJoin', M(R(1, 2)), M(R(3, 4))])).toEqual({
      value: '["6","7","8","9"]',
      operator: 'List',
      calls: 4,
    });
    expect(await listed(['Join', M(R(1, 100)), M(R(1, 100))], [2, 2])).toEqual({
      value: '["6","7",...,"104","105"]',
      operator: 'List',
      calls: 4,
    });
  });

  test('a map of a join', async () => {
    expect(
      await listed([
        'Map',
        ['Function', 's', 's'],
        ['Join', M(R(1, 2)), M(R(3, 4))],
      ])
    ).toEqual({ value: '["6","7","8","9"]', operator: 'List', calls: 4 });
  });

  // A `Join` of a `Filter` walks the `Filter` in order: its count is not
  // read.
  test('take of a join of an infinite filter', async () => {
    expect(
      await listed([
        'Take',
        ['Join', ['Filter', infinite, above(8)], ['List', 0]],
        2,
      ])
    ).toEqual({ value: '[4,5]', operator: 'List', calls: 5 });
  });

  test('partition and slidingwindow of an infinite source', async () => {
    expect(
      await listed(['Take', ['Partition', MA(infinite), 2], 2], true)
    ).toEqual({ value: '[[6,7],[8,9]]', operator: 'List', calls: 4 });
    expect(
      await listed(['Take', ['Partition', MA(infinite), 2, 3], 2], true)
    ).toEqual({ value: '[[6,7],[9,10]]', operator: 'List', calls: 4 });
    // Each window is read by position, as on the synchronous route: the
    // second window reads the positions 2 to 4 again.
    expect(
      await listed(['Take', ['SlidingWindow', MA(infinite), 3], 2], true)
    ).toEqual({ value: '[[6,7,8],[7,8,9]]', operator: 'List', calls: 6 });
  });

  test('a head and a tail of a partition', async () => {
    expect(await listed(['Partition', M(R(1, 400)), 2], [1, 1])).toEqual({
      value: '[["6","7"],...,["404","405"]]',
      operator: 'List',
      calls: 4,
    });
  });

  test('differences and cycle', async () => {
    expect(await listed(['Differences', MA(['List', 1, 4, 9])])).toEqual({
      value: '[3,5]',
      operator: 'List',
      calls: 3,
    });
    expect(await listed(['Take', ['Cycle', M(['List', 1, 2])], 5])).toEqual({
      value: '["6","7","6","7","6"]',
      operator: 'List',
      calls: 5,
    });
  });

  test('zip', async () => {
    expect(await listed(['Zip', M(R(1, 3)), ['List', 7, 8, 9]])).toEqual({
      value: '[("6", 7),("7", 8),("8", 9)]',
      operator: 'List',
      calls: 3,
    });
    expect(await listed(['Zip', M(R(1, 100)), R(1, 100)], [2, 2])).toEqual({
      value: '[("6", 1),("7", 2),...,("104", 99),("105", 100)]',
      operator: 'List',
      calls: 4,
    });
  });

  // The emptiness, the count and the elements of a view over a `Filter`
  // would apply the predicate synchronously: such a view gives no walk,
  // except a `Take`, a `Drop` or a `Join` (above).
  test('a reverse of a filter stays a view', async () => {
    expect(
      await listed(['Reverse', ['Filter', R(1, 5), above(8)]], true)
    ).toEqual({
      value: 'Reverse(Filter(Range(1, 5), (y) => 8 < AsyncOnly(y)))',
      operator: 'Reverse',
      calls: 0,
    });
  });

  test('an abort closes the walks of the sources', async () => {
    for (const json of [
      ['Take', ['Filter', infinite, above(10)], 3],
      ['Drop', ['Filter', R(1, 50), above(10)], 2],
      ['Take', ['Join', MA(R(1, 3)), MA(R(4, 6))], 5],
      ['Join', MA(R(1, 3)), MA(R(4, 6))],
      ['Partition', MA(infinite), 2],
      ['Differences', MA(infinite)],
      ['Take', ['Cycle', MA(['List', 1, 2])], 5],
    ]) {
      let release!: () => void;
      const counter: Counter = {
        calls: 0,
        gate: new Promise<void>((resolve) => (release = resolve)),
      };
      const ce = engine(counter);
      const expr = ce.box(json as never);
      const { open, restore } = recordWalks(expr);
      try {
        const controller = new AbortController();
        const result = expr.evaluateAsync({
          materialization: true,
          signal: controller.signal,
        });
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect([json, counter.calls]).toEqual([json, 1]);
        controller.abort();
        release();
        await expect(result).rejects.toThrow();
      } finally {
        restore();
      }
      expect([json, open.size]).toEqual([json, 0]);
    }
  });

  // As the synchronous iterator, the walk of a `Join` opens the walk of
  // each operand at its first step, before the first callback runs.
  test('a join opens the walk of each operand at its first step', async () => {
    let release!: () => void;
    const counter: Counter = {
      calls: 0,
      gate: new Promise<void>((resolve) => (release = resolve)),
    };
    const ce = engine(counter);
    const expr = ce.box(['Join', MA(R(1, 3)), MA(R(4, 6))] as never);
    const { open, restore } = recordWalks(expr);
    try {
      const result = expr.evaluateAsync({ materialization: true });
      await new Promise((resolve) => setTimeout(resolve, 10));
      // The walk of the `Join` and the walks of its two operands.
      expect([counter.calls, open.size]).toEqual([1, 3]);
      release();
      expect((await result).toString()).toBe('[6,7,8,9,10,11]');
    } finally {
      restore();
    }
    expect(open.size).toBe(0);
  });

  // A head of two elements reads a third, to know that the view goes on,
  // and then closes the walk.
  test('a head closes the walks of the sources', async () => {
    for (const json of [
      ['Join', MA(R(1, 3)), MA(R(4, 6))],
      ['Partition', MA(infinite), 2],
      ['Differences', MA(infinite)],
      ['Take', ['Join', ['Filter', infinite, above(8)], ['List', 0]], 5],
      ['Zip', MA(infinite), infinite],
    ]) {
      const ce = engine();
      const expr = ce.box(json as never);
      const { open, restore } = recordWalks(expr);
      try {
        await expr.evaluateAsync({ materialization: 2 });
      } finally {
        restore();
      }
      expect([json, open.size]).toEqual([json, 0]);
    }
  });

  test('an abort while a host promise is pending', async () => {
    let open!: () => void;
    const counter: Counter = {
      calls: 0,
      gate: new Promise<void>((resolve) => (open = resolve)),
    };
    const ce = engine(counter);
    const controller = new AbortController();
    const result = ce
      .box(['Take', ['Join', MA(R(1, 3)), MA(R(4, 6))], 5] as never)
      .evaluateAsync({ materialization: true, signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();
    open();
    await expect(result).rejects.toThrow();
    // No element is computed after the abort.
    expect(counter.calls).toBe(1);
  });

  test('the synchronous route is unchanged', () => {
    const ce = engine();
    const sync = (json: unknown) =>
      ce
        .box(json as never)
        .evaluate({ materialization: true })
        .toString();
    expect(sync(['Take', M(R(1, 100)), 2])).toBe(
      '["AsyncOnly(1)","AsyncOnly(2)"]'
    );
    expect(sync(['Reverse', M(R(1, 3))])).toBe(
      '["AsyncOnly(3)","AsyncOnly(2)","AsyncOnly(1)"]'
    );
    expect(sync(['Join', M(R(1, 2)), ['List', "'x'"]])).toBe(
      '["AsyncOnly(1)","AsyncOnly(2)","x"]'
    );
    expect(sync(['Take', ['Partition', MA(infinite), 2], 1])).toBe(
      '[[AsyncOnly(1),AsyncOnly(2)]]'
    );
    expect(sync(['Take', ['Filter', infinite, above(10)], 3])).toBe(
      'Take(Filter(Range(1, +oo), (y) => 10 < AsyncOnly(y)), 3)'
    );
  });
});

// CE-3907: a `Map` or a `Join` that gives a set keeps one copy of each
// awaited value. Two calls that give one value are one element, although the
// unevaluated calls are different expressions.
describe('A VIEW THAT GIVES A SET MERGES THE AWAITED VALUES', () => {
  function setEngine(counter: Counter = { calls: 0 }): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('slowF', {
      signature: '(integer) -> integer',
      evaluateAsync: async (_ops, { engine: e }) => {
        counter.calls += 1;
        return e.Zero;
      },
    });
    // `slowMod(x)` is `x mod 2`, and `slowMod(4)` fails.
    ce.declare('slowMod', {
      signature: '(integer) -> integer',
      evaluateAsync: async ([x], { engine: e }) => {
        counter.calls += 1;
        if (x.re === 4) throw new Error('refused');
        return e.number(x.re % 2);
      },
    });
    return ce;
  }

  async function read(
    json: unknown,
    options?: { materialization: boolean | number | [number, number] }
  ) {
    const counter: Counter = { calls: 0 };
    const value = await setEngine(counter)
      .box(json as never)
      .evaluateAsync(options);
    return [value.json, counter.calls];
  }

  const m = ['Map', 'slowF', ['Set', 1, 2]];
  const mod = ['Map', 'slowMod', ['Set', 1, 2, 3]];

  test('the witness', async () => {
    const ce = setEngine();
    const value = async (json: unknown) =>
      (await ce.box(json as never).evaluateAsync()).json;
    expect(await value(['Count', m])).toBe(1);
    expect(await value(['ListFrom', m])).toEqual(['List', 0]);
    expect(await value(m)).toEqual(['Set', 0]);
  });

  test.each([
    ['Length', ['Length', mod], 2, 3],
    ['Sum', ['Sum', mod], 1, 3],
    ['Unique', ['Unique', mod], ['List', 1, 0], 3],
    ['SetFrom', ['SetFrom', mod], ['Set', 0, 1], 3],
    [
      'Count of the SetFrom of a list',
      ['Count', ['SetFrom', ['Map', 'slowMod', ['List', 1, 2, 3]]]],
      2,
      3,
    ],
    ['Reduce', ['Reduce', mod, 'Add', 0], 1, 3],
    [
      'Count of a Map of the set',
      ['Count', ['Map', ['Function', ['Add', 'x', 1], 'x'], mod]],
      2,
      3,
    ],
    [
      'Count of a Filter of the set',
      ['Count', ['Filter', mod, ['Function', ['Less', 'x', 1], 'x']]],
      1,
      3,
    ],
    ['Count of a Join', ['Count', ['Join', m, ['Set', 0, 3]]], 2, 2],
    ['a Join', ['Join', m, ['Set', 0, 3]], ['Set', 0, 3], 2],
    ['Sum of a Join', ['Sum', ['Join', mod, ['Set', 1, 4]]], 5, 3],
    [
      'ListFrom of a Join with one element',
      ['ListFrom', ['Join', mod, 0, 4]],
      ['List', 1, 0, 4],
      3,
    ],
    ['ListJoin with a list', ['ListJoin', ['List', 7], m], ['List', 7, 0], 2],
    ['SlidingWindow', ['SlidingWindow', mod, 2], ['List', ['List', 1, 0]], 3],
    // The emptiness is the one of the source: no callback is applied.
    ['IsEmpty', ['IsEmpty', m], 'False', 0],
    ['Count of an empty set', ['Count', ['Map', 'slowF', ['Set']]], 0, 0],
  ] as [string, unknown, unknown, number][])(
    '%s',
    async (_, json, expected, calls) => {
      expect(await read(json)).toEqual([expected, calls]);
    }
  );

  test('the materialization option', async () => {
    expect(await read(mod, { materialization: true })).toEqual([
      ['Set', 0, 1],
      3,
    ]);
    expect(await read(mod, { materialization: 1 })).toEqual([
      ['Set', 1, 'ContinuationPlaceholder'],
      2,
    ]);
    expect(await read(mod, { materialization: [1, 1] })).toEqual([
      ['Set', 1, 'ContinuationPlaceholder'],
      2,
    ]);
  });

  test('a symbol whose value is such a view', async () => {
    const ce = setEngine();
    ce.assign('s', ce.box(mod as never));
    expect((await ce.box(['Count', 's']).evaluateAsync()).json).toBe(2);
    expect((await ce.box(['ListFrom', 's']).evaluateAsync()).json).toEqual([
      'List',
      1,
      0,
    ]);
  });

  test('a callback that rejects', async () => {
    const ce = setEngine();
    const json = ['Count', ['Map', 'slowMod', ['Set', 3, 4]]];
    await expect(ce.box(json as never).evaluateAsync()).rejects.toThrow(
      'refused'
    );
  });

  // The count of an infinite source is not known, and no callback is applied.
  test('an infinite source', async () => {
    const json = ['Count', ['Map', 'slowF', 'PositiveIntegers']];
    expect(await read(json)).toEqual([json, 0]);
  });

  const dedup = ['Dedup', ['Map', 'slowF', ['List', 1, 2]]];

  // The calls `slowF(1)` and `slowF(2)` are one value.
  test.each([
    ['Append', ['Append', m, 3], 2],
    ['Dedup', dedup, 1],
    ['Reverse', ['Reverse', dedup], 1],
    ['ListJoin', ['ListJoin', ['List', 7], m], 2],
  ] as [string, unknown, number][])('the count of %s', async (_, view, n) => {
    expect(await read(['Count', view])).toEqual([n, 2]);
  });

  test('a position from the end that needs such a count', async () => {
    const view = ['ListJoin', ['List', 7], m];
    expect(await read(['At', view, -2])).toEqual([7, 2]);
    expect(await read(['At', view, -3])).toEqual(['NaN', 2]);
  });

  // These counts compare no element.
  test.each([
    ['a Join with an infinite set', ['Join', 'Integers', m]],
    ['an infinite Repeat', ['Repeat', m]],
    ['a Cycle', ['Cycle', dedup]],
  ] as [string, unknown][])('the infinite count of %s', async (_, view) => {
    expect(await read(['Count', view])).toEqual(['PositiveInfinity', 0]);
  });

  test('the count of a finite Repeat', async () => {
    expect(await read(['Count', ['Repeat', m, 3]])).toEqual([3, 0]);
  });

  // The size of an operand with no value is not known: no callback is applied.
  test('a Join with a set that has no value stays a view', async () => {
    const counter: Counter = { calls: 0 };
    const ce = setEngine(counter);
    ce.declare('v', 'set<integer>');
    const json = ['Join', m, 'v'];
    expect((await ce.box(json as never).evaluateAsync()).json).toEqual(json);
    expect(counter.calls).toBe(0);
  });

  test('a search stays unevaluated', async () => {
    expect(await read(['Contains', m, 0])).toEqual([['Contains', m, 0], 0]);
  });

  test('the synchronous route is unchanged', () => {
    const ce = setEngine();
    expect(ce.box(['Count', m] as never).evaluate().json).toBe(2);
    expect(ce.box(m as never).evaluate().json).toEqual(m);
  });
});

// CE-4149: `slowF` gives 0 for each argument, so a comparison of the unevaluated
// calls `slowF(1)` and `slowF(2)` gives a wrong answer for each of these.
describe('AN OPERATOR THAT COMPARES ELEMENTS COMPARES THE AWAITED VALUES', () => {
  function compareEngine(counter: Counter = { calls: 0 }): ComputeEngine {
    const ce = new ComputeEngine();
    const declare = (
      name: string,
      signature: string,
      f: (x: number, e: ComputeEngine) => Expression
    ) =>
      ce.declare(name, {
        signature,
        evaluateAsync: async ([x], { engine: e }) => {
          counter.calls += 1;
          return f(x.re, e as ComputeEngine);
        },
      });
    declare('slowF', '(integer) -> integer', (_x, e) => e.Zero);
    // `slowMod(x)` is `x mod 2`, and `slowMod(4)` fails.
    declare('slowMod', '(integer) -> integer', (x, e) => {
      if (x === 4) throw new Error('refused');
      return e.number(x % 2);
    });
    declare('slowThird', '(integer) -> number', (x, e) => e.number([x, 3]));
    declare('slowEven', '(integer) -> boolean', (x, e) =>
      x % 2 === 0 ? e.True : e.False
    );
    declare('slowPair', '(integer) -> list<integer>', (x, e) =>
      e.box(['List', x, x])
    );
    return ce;
  }

  async function read(json: unknown, numericApproximation = false) {
    const counter: Counter = { calls: 0 };
    const value = await compareEngine(counter)
      .box(json as never)
      .evaluateAsync({ numericApproximation });
    return [value.json, counter.calls];
  }

  const l = ['Map', 'slowF', ['List', 1, 2]];
  const m = ['Map', 'slowF', ['Set', 1, 2]];
  const infinite = ['Map', 'slowF', ['Range', 1, 'PositiveInfinity']];
  const append = ['Append', m, 3];
  const zeros = ['List', 0, 0];
  const evens = ['Filter', 'Integers', 'slowEven'];
  const dict = (x: unknown) => ['Dictionary', ['KeyValuePair', "'a'", x]];

  test('the witness', async () => {
    const ce = compareEngine();
    const value = async (json: unknown) =>
      (await ce.box(json as never).evaluateAsync()).json;
    expect(await value(['Element', 0, l])).toEqual('True');
    expect(await value(['Equal', m, ['Set', 0]])).toEqual('True');
    expect(await value(['Intersection', m, ['Set', 0]])).toEqual(['Set', 0]);
    expect(await value(['SetMinus', m, ['Set', 0]])).toEqual('EmptySet');
    expect(await value(['Count', ['Union', l, ['Set', 5]]])).toEqual(2);
  });

  test.each([
    // A search stops at the first match.
    [['Element', 0, l], 'True', 1],
    [['Element', 7, l], 'False', 2],
    [['Element', 1, ['Map', 'slowMod', ['List', 1, 4]]], 'True', 1],
    [['NotElement', 0, m], 'False', 1],
    [['NotElement', 7, m], 'True', 2],
    [['Element', ['List', 0, 0], ['Set', l]], 'True', 2],
    [
      [
        'Element',
        2,
        ['FlatMap', ['List', 1, 2], ['Function', ['slowPair', 'x'], 'x']],
      ],
      'True',
      2,
    ],
    [['Equal', l, ['List', 0, 0]], 'True', 2],
    [['Equal', ['List', 0, 1], l], 'False', 2],
    [['Equal', ['List', l, 3], ['List', ['List', 0, 0], 3]], 'True', 2],
    [['Equal', m, ['Set', 0], ['Set', 0]], 'True', 2],
    [['NotEqual', m, ['Set', 0]], 'False', 2],
    [['ApproxEqual', l, ['List', 0, 0]], 'True', 2],
    [['IdenticallyEqual', m, ['Set', 0]], 'True', 2],
    // The same expression on both sides, and lengths that differ.
    [['Equal', l, l], 'True', 0],
    [['Equal', infinite, ['List', 0]], 'False', 0],
    [['Union', m, ['Set', 5]], ['Set', 0, 5], 2],
    [['SetMinus', ['Set', 0, 5], l], ['Set', 5], 2],
    [['SymmetricDifference', m, ['Set', 0, 5]], ['Set', 5], 2],
    [['Count', ['Complement', m, ['Set', 0]]], 0, 2],
    [['Count', ['CartesianProduct', m, ['Set', 5]]], 1, 2],
    [['Count', ['PowerSet', m]], 2, 2],
    [['Subset', m, ['Set', 0, 5]], 'True', 2],
    [['SubsetEqual', ['Set', 0], m], 'True', 2],
    [['Superset', ['Set', 0, 5], m], 'True', 2],
    [['NotSuperset', ['Set', 0], m], 'True', 2],
    [['StartsWith', l, ['List', 0]], 'True', 2],
    [['EndsWith', l, ['List', 0]], 'True', 2],
    [['ContainsSequence', l, ['List', 0, 0]], 'True', 2],
    [['RangeOf', l, ['List', 0]], ['Range', 1, 1], 2],
    // The operand of a lazy reader.
    [['Sum', ['Union', l, ['Set', 5]]], 5, 2],
    [['Element', 0, append], 'True', 1],
    [['Equal', append, ['Set', 0, 3]], 'True', 2],
    [['Intersection', append, ['Set', 0]], ['Set', 0], 2],
    [['Count', ['Union', append, ['Set', 5]]], 3, 2],
    [['Contains', ['Union', append, ['Set', 5]], 0], 'True', 2],
    [['IsEmpty', ['SetMinus', append, ['Set', 0, 3]]], 'True', 2],
    [['ListFrom', ['Intersection', append, ['Set', 0]]], ['List', 0], 2],
    // An empty operand decides: no element is compared.
    [['Intersection', 'EmptySet', infinite], 'EmptySet', 0],
    [['SetMinus', 'EmptySet', m], 'EmptySet', 0],
    [['Subset', 'EmptySet', infinite], 'True', 0],
    [['Superset', infinite, 'EmptySet'], 'True', 0],
    [['StartsWith', ['Append', l, 3], ['List']], 'True', 0],
    [['SubsetEqual', 'EmptySet', evens], 'True', 0],
    [['SupersetEqual', evens, 'EmptySet'], 'True', 0],
    [['NotSupersetEqual', evens, 'EmptySet'], 'False', 0],
    // The lengths decide.
    [['Equal', l, ['List', 0]], 'False', 0],
    [['NotEqual', ['Map', 'slowMod', ['List', 1, 4]], ['List', 1]], 'True', 0],
    // A view in a tuple or in a dictionary.
    [['Equal', ['Tuple', m, 1], ['Tuple', ['Set', 0], 1]], 'True', 2],
    [['NotEqual', ['Tuple', l, 1], ['Tuple', ['List', 0, 0], 1]], 'False', 2],
    [['Same', ['Tuple', l, 1], ['Tuple', ['List', 0, 0], 1]], 'True', 2],
    [['Equal', dict(l), dict(['List', 0, 0])], 'True', 2],
    [['Element', dict(['List', 0, 0]), ['List', dict(l)]], 'True', 2],
    // The operands are one expression, or one of them has no elements.
    [['Same', ['Tuple', infinite, 1], ['Tuple', infinite, 1]], 'True', 0],
    [['Same', dict(infinite), dict(infinite)], 'True', 0],
    [['Same', ['Tuple', infinite, 1], 5], 'False', 0],
    [['IdenticallyEqual', infinite, infinite], 'True', 0],
    // The number of components, or another component, decides.
    [['Equal', ['Tuple', l, 1], ['Tuple', l, 1, 2]], 'False', 0],
    [['Equal', ['Tuple', infinite, 1], ['Tuple', infinite, 2]], 'False', 0],
    [['NotEqual', ['List', infinite, 1], ['List', infinite, 2]], 'True', 0],
    [['Equal', ['Tuple', l, 1], ['Tuple', m, 2]], 'False', 0],
    [['Equal', ['Tuple', l, 1], ['Tuple', zeros, 2]], 'False', 0],
    [['NotEqual', ['Tuple', l, 1], ['Tuple', zeros, 2]], 'True', 0],
    [
      ['Equal', ['List', l, zeros], ['List', zeros, ['List', 0, 1]]],
      'False',
      0,
    ],
    [['Same', ['Tuple', infinite, 1], ['Tuple', infinite, 2]], 'False', 0],
    // More elements than an operand is listed with by its own evaluation.
    [
      ['Count', ['Union', ['Map', 'slowMod', ['Range', 5, 300]], ['Set', 5]]],
      3,
      296,
    ],
  ] as [unknown, unknown, number][])('%j', async (json, expected, calls) => {
    expect(await read(json)).toEqual([expected, calls]);
  });

  test('a symbol whose value is such a view', async () => {
    const ce = compareEngine();
    ce.assign('s', ce.box(l as never));
    const x = ce.box(['Element', 0, 's']);
    expect((await x.evaluateAsync()).json).toBe('True');
  });

  // A double and the rational it is nearest to are the same expression, not
  // the same value.
  test.each(['Same', 'IdenticallyEqual', 'Equal'])(
    '%s of two views over a double and a rational',
    async (op) => {
      const ce = compareEngine();
      ce.declare('slowZero', {
        signature: '(number) -> integer',
        evaluateAsync: async (_ops, { engine: e }) => e.Zero,
      });
      const tuple = (x: unknown) => [
        'Tuple',
        ['Map', 'slowZero', ['List', x]],
        1,
      ];
      const double = ce.number(new MachineNumericValue(14 / 15));
      const x = ce.box([
        op,
        tuple(double),
        tuple(['Rational', 14, 15]),
      ] as never);
      expect((await x.evaluateAsync()).json).toBe('True');
    }
  );

  test('a failed call after the match does not fail the search', async () => {
    const view = ['Map', 'slowMod', ['List', 1, 4]];
    expect((await read(['Element', 1, view]))[0]).toBe('True');
    await expect(read(['Element', 7, view])).rejects.toThrow('refused');
  });

  // Under `.N()`, a comparison near a tie reads its operands again.
  test('a numeric evaluation', async () => {
    const thirds = ['Map', 'slowThird', ['List', 1, 2]];
    const third = ['Rational', 1, 3];
    // The second call gives the exact element.
    expect(await read(['Element', third, thirds], true)).toEqual(['True', 2]);
    // An exact number that is not 1/3 and has the same float.
    const near = [
      'Divide',
      { num: `1${'0'.repeat(59)}3` },
      { num: `3${'0'.repeat(60)}` },
    ];
    const numeric = async (json: unknown) => (await read(json, true))[0];
    expect(await numeric(['Element', near, thirds])).toBe('False');
    expect(await numeric(['NotElement', near, thirds])).toBe('True');
    expect(
      await read(['Equal', thirds, ['List', third, ['Rational', 2, 3]]], true)
    ).toEqual(['True', 2]);
  });

  // The exact elements up to the limit do not hold the value: a match of the
  // floats is not an answer.
  test('a numeric search of a view longer than the limit', async () => {
    const near = [
      'Divide',
      { num: `1${'0'.repeat(59)}3` },
      { num: `3${'0'.repeat(60)}` },
    ];
    for (const op of ['Element', 'NotElement']) {
      const ce = compareEngine();
      ce.maxCollectionSize = 5;
      const x = ce.box([
        op,
        near,
        ['Map', 'slowThird', ['Range', 1, 20]],
      ] as never);
      expect(
        (await x.evaluateAsync({ numericApproximation: true })).json
      ).toEqual(x.json);
    }
  });

  // The `Reverse` of a `Dedup` has no asynchronous walk, and an infinite view has
  // no end.
  const reversed = ['Reverse', ['Dedup', l]];
  test.each([
    [['Element', 0, reversed]],
    [['Equal', reversed, ['List', 0]]],
    [['Intersection', reversed, ['Set', 0]]],
    [['Count', ['Union', reversed, ['Set', 5]]]],
    [['Contains', ['Union', reversed, ['Set', 5]], 0]],
    [['ListFrom', ['Intersection', reversed, ['Set', 0]]]],
    [['Element', 0, infinite]],
    [['SetMinus', ['Set', 0, 5], infinite]],
    [['Element', 4, evens]],
    [['Subset', 'EmptySet', evens]],
  ] as [unknown][])('%j stays unevaluated', async (json) => {
    expect(await read(json)).toEqual([json, 0]);
  });

  test('a value outside the source of a filter', async () => {
    expect(
      await read(['Element', 0.5, ['Filter', 'Integers', 'slowEven']])
    ).toEqual(['False', 0]);
  });

  test('two evaluations at the same time', async () => {
    const ce = compareEngine();
    const values = await Promise.all([
      ce.box(['Equal', m, ['Set', 0]] as never).evaluateAsync(),
      ce.box(['Union', l, ['Set', 5]] as never).evaluateAsync(),
    ]);
    expect(values.map((x) => x.json)).toEqual(['True', ['Set', 0, 5]]);
  });
});

// CE-111.4, stage 5: the readers of a view (`Sum`, `Mean`, `First`, `At`,
// `Length`, `Any`, `Find`, `Sort`, …) read the awaited elements of a view
// whose callback applies an operator that has only an `evaluateAsync`
// handler, and a symbol whose value is such a view is read with the walk of
// that view (CE-2622).

describe('THE READERS OF A VIEW READ ITS AWAITED ELEMENTS', () => {
  const R = (a: number, b: number | string) => ['Range', a, b];
  const infinite = R(1, 'PositiveInfinity');
  // A `Map` of `f`, and a `Filter` whose predicate applies `f`.
  const MF = (f: string, src: unknown) => ['Map', f, src];
  const FF = (f: string, src: unknown) => [
    'Filter',
    src,
    ['Function', ['Greater', [f, 'y'], 10], 'y'],
  ];
  const p = (n: number) => ['Function', ['Greater', 'x', n], 'x'];

  // `AsyncAt` has only an `evaluateAsync` handler, `SyncAt` only an
  // `evaluate` handler; both give `x + 5` and record `x`. With `fail`, the
  // value at 2 is an error, a string or a dictionary.
  type Fail = 'error' | 'string' | 'dictionary';
  function positionsEngine(positions: number[], fail?: Fail): ComputeEngine {
    const ce = engine();
    const value = (x: number) => {
      positions.push(x);
      if (x === 2 && fail === 'error') return ce.error('bad');
      if (x === 2 && fail === 'string') return ce.string('a');
      if (x === 2 && fail === 'dictionary')
        return ce.box(['Dictionary', ['KeyValuePair', "'a'", 1]] as never);
      return ce.number(x + 5);
    };
    ce.declare('AsyncAt', {
      signature: '(number) -> any',
      evaluateAsync: async ([x]) => value(x.re),
    } as never);
    ce.declare('SyncAt', {
      signature: '(number) -> any',
      evaluate: ([x]) => value(x.re),
    } as never);
    return ce;
  }

  // The value of `make(f)` under `evaluate()` with `f = SyncAt`, and under
  // `evaluateAsync()` with `f = AsyncAt`, and the positions of each route.
  async function bothRoutes(
    make: (f: string) => unknown,
    setup?: (f: string) => unknown,
    fail?: Fail
  ) {
    const syncPositions: number[] = [];
    const asyncPositions: number[] = [];
    const sce = positionsEngine(syncPositions, fail);
    const ace = positionsEngine(asyncPositions, fail);
    if (setup) {
      sce.box(setup('SyncAt') as never).evaluate();
      ace.box(setup('AsyncAt') as never).evaluate();
    }
    syncPositions.length = 0;
    const sync = sce
      .box(make('SyncAt') as never)
      .evaluate()
      .toString();
    const awaited = (
      await ace.box(make('AsyncAt') as never).evaluateAsync()
    ).toString();
    return { sync, awaited, syncPositions, asyncPositions };
  }

  // Rule 2: the asynchronous route applies the callback at positions that
  // the synchronous route reads, and not more often.
  function readsNoOtherPosition(sync: number[], awaited: number[]): boolean {
    const left = [...sync];
    for (const x of awaited) {
      const i = left.indexOf(x);
      if (i < 0) return false;
      left.splice(i, 1);
    }
    return true;
  }

  const readers: [string, (f: string) => unknown, string, number][] = [
    ['Sum', (f) => ['Sum', MF(f, R(1, 10))], '105', 10],
    ['Sum of a Take', (f) => ['Sum', ['Take', MF(f, R(1, 100)), 2]], '13', 2],
    ['Product', (f) => ['Product', ['Take', MF(f, R(1, 100)), 3]], '336', 3],
    ['Mean', (f) => ['Mean', MF(f, R(1, 10))], '21/2', 10],
    ['Median', (f) => ['Median', MF(f, R(1, 4))], '15/2', 4],
    ['Max', (f) => ['Max', MF(f, R(1, 10))], '15', 10],
    ['Unique', (f) => ['Unique', MF(f, R(1, 4))], '[6,7,8,9]', 4],
    ['ListFrom', (f) => ['ListFrom', MF(f, R(1, 4))], '[6,7,8,9]', 4],
    ['Mean of a Filter', (f) => ['Mean', FF(f, R(1, 10))], '8', 10],
    ['First', (f) => ['First', MF(f, R(1, 100))], '6', 1],
    ['Second', (f) => ['Second', MF(f, R(1, 100))], '7', 1],
    ['Third', (f) => ['Third', MF(f, R(1, 100))], '8', 1],
    ['Last', (f) => ['Last', MF(f, R(1, 100))], '105', 1],
    ['At', (f) => ['At', MF(f, R(1, 100)), 3], '8', 1],
    ['At from the end', (f) => ['At', MF(f, R(1, 100)), -2], '104', 1],
    ['First of an infinite map', (f) => ['First', MF(f, infinite)], '6', 1],
    ['First of a Filter', (f) => ['First', FF(f, R(1, 20))], '6', 6],
    ['Last of a Filter', (f) => ['Last', FF(f, R(1, 20))], '20', 20],
    [
      'At of a Map over a Filter',
      (f) => ['At', ['Map', 'Negate', FF(f, R(1, 20))], 2],
      '-7',
      7,
    ],
    ['Length of a Filter', (f) => ['Length', FF(f, R(1, 20))], '15', 20],
    ['Count of a Filter', (f) => ['Count', FF(f, R(1, 20))], '15', 20],
    ['IsEmpty of a Filter', (f) => ['IsEmpty', FF(f, R(1, 20))], 'False', 6],
    [
      'Length of a Take of a Filter',
      (f) => ['Length', ['Take', FF(f, R(1, 20)), 2]],
      '2',
      7,
    ],
    ['Any', (f) => ['Any', MF(f, R(1, 100)), p(7)], 'True', 3],
    [
      'All',
      (f) => ['All', MF(f, R(1, 100)), ['Function', ['Less', 'x', 8], 'x']],
      'False',
      3,
    ],
    ['Find', (f) => ['Find', MF(f, R(1, 100)), p(7)], '8', 3],
    [
      'CountIf',
      (f) => ['CountIf', ['Take', MF(f, R(1, 100)), 5], p(7)],
      '3',
      5,
    ],
    ['IndexWhere', (f) => ['IndexWhere', MF(f, R(1, 100)), p(7)], '3', 3],
    [
      'Reduce',
      (f) => ['Reduce', ['Take', MF(f, R(1, 100)), 3], 'Add'],
      '21',
      3,
    ],
    [
      'Sort',
      (f) => ['Sort', ['Take', MF(f, R(1, 100)), 3], 'Greater'],
      '[8,7,6]',
      3,
    ],
    [
      'Ordering',
      (f) => ['Ordering', ['Take', MF(f, R(1, 100)), 3]],
      '[1,2,3]',
      3,
    ],
    ['ArgMax', (f) => ['ArgMax', ['Take', MF(f, R(1, 100)), 3]], '3', 3],
    [
      'MaxBy',
      (f) => ['MaxBy', ['Take', MF(f, R(1, 100)), 3], 'Negate'],
      '6',
      3,
    ],
    [
      'GroupBy',
      (f) => [
        'GroupBy',
        ['Take', MF(f, R(1, 100)), 4],
        ['Function', ['Mod', 'x', 2], 'x'],
      ],
      '{"0" -> [6,8], "1" -> [7,9]}',
      4,
    ],
    [
      'Position',
      (f) => ['Position', ['Take', MF(f, R(1, 100)), 4], p(7)],
      '[3,4]',
      4,
    ],
    [
      'ChunkBy',
      (f) => ['ChunkBy', ['Take', MF(f, R(1, 100)), 4], p(7)],
      '[[6,7],[8,9]]',
      4,
    ],
    [
      'Partition by a predicate',
      (f) => ['Partition', ['Take', MF(f, R(1, 100)), 4], p(7)],
      '[[8,9],[6,7]]',
      4,
    ],
    [
      'Partition by a size',
      (f) => ['Partition', ['Take', MF(f, R(1, 100)), 4], 2],
      '[[6,7],[8,9]]',
      4,
    ],
    [
      'SlidingWindow',
      (f) => ['SlidingWindow', ['Take', MF(f, R(1, 100)), 3], 2],
      '[[6,7],[7,8]]',
      3,
    ],
  ];

  test.each(readers)(
    '%s: the value of the synchronous route, at its positions',
    async (_name, make, value, calls) => {
      const r = await bothRoutes(make);
      expect(r.awaited).toBe(value);
      expect(r.sync).toBe(value);
      expect(r.asyncPositions.length).toBe(calls);
      expect(readsNoOtherPosition(r.syncPositions, r.asyncPositions)).toBe(
        true
      );
    }
  );

  // A statistic stops at its first failed or non-numeric datum, and so
  // does the list of the awaited elements that it reads: no callback runs
  // after position 2. An extremum stops at a dictionary, and reads every
  // element after an error. `Sum` reads every element.
  test.each([
    ['Mean', 'error', [1, 2]],
    ['Variance', 'string', [1, 2]],
    ['Max', 'dictionary', [1, 2]],
    ['Min', 'dictionary', [1, 2]],
    ['Max', 'error', [1, 2, 3, 4, 5]],
    ['Min', 'error', [1, 2, 3, 4, 5]],
    ['Sum', 'error', [1, 2, 3, 4, 5]],
  ] as const)(
    '%s over a view with a %s at position 2',
    async (reader, fail, positions) => {
      const r = await bothRoutes(
        (f) => [reader, MF(f, R(1, 5))],
        undefined,
        fail
      );
      expect(r.awaited).toBe(r.sync);
      expect(r.syncPositions).toEqual(positions);
      expect(r.asyncPositions).toEqual(positions);
    }
  );

  test('a symbol whose value is such a view (CE-2622)', async () => {
    const setup = (f: string) => ['Assign', 'v', MF(f, R(1, 10))];
    for (const [make, value, calls] of [
      [() => ['Sum', 'v'], '105', 10],
      [() => ['First', 'v'], '6', 1],
      [() => ['At', 'v', 3], '8', 1],
      [() => ['Any', 'v', p(7)], 'True', 3],
    ] as const) {
      const r = await bothRoutes(make, setup);
      expect([value, r.awaited, r.asyncPositions.length]).toEqual([
        r.sync,
        value,
        calls,
      ]);
    }
    const filter = (f: string) => ['Assign', 'v', FF(f, R(1, 20))];
    const r = await bothRoutes(() => ['Length', 'v'], filter);
    expect([r.awaited, r.asyncPositions.length]).toEqual(['15', 20]);
  });

  // The witness of CE-2622: a view over a symbol that holds such a view,
  // with the `materialization` option.
  test('a view over a symbol, with the materialization option (CE-2622)', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    ce.assign('v', ce.box(['Map', asString, ['List', 1, 2, 3]] as never));
    const read = async (json: unknown) =>
      (
        await ce.box(json as never).evaluateAsync({ materialization: true })
      ).toString();
    expect(await read(['Map', ['Function', 's', 's'], 'v'])).toBe(
      '["6","7","8"]'
    );
    expect(await read(['Take', 'v', 2])).toBe('["6","7"]');
    expect(await read(['Join', 'v', ['List', "'x'"]])).toBe(
      '["6","7","8","x"]'
    );
    expect(await read(['Reverse', 'v'])).toBe('["8","7","6"]');
    expect(counter.calls).toBe(11);
    // The synchronous route is unchanged.
    expect(
      ce
        .box(['Take', 'v', 2] as never)
        .evaluate({ materialization: true })
        .toString()
    ).toBe('["AsyncOnly(1)","AsyncOnly(2)"]');
  });

  // A view held in a local: a parameter of a function, and a local of a
  // `Block`. The reader finds it in the context of the evaluation, also
  // after an `await`.
  test('a local whose value is such a view', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    const MS = ['Map', asString, ['List', 1, 2, 3]];
    const MA = ['Map', 'AsyncOnly', ['List', 1, 2, 3]];
    const FA = ['Filter', ['List', 1, 2, 3, 4], above(7)];
    for (const [name, body] of [
      ['sum', ['Sum', 'v']],
      ['product', ['Product', 'v']],
      ['first', ['First', 'v']],
      ['length', ['Length', 'v']],
      ['take', ['Take', 'v', 2]],
      ['map', ['Map', ['Function', 's', 's'], 'v']],
    ])
      ce.box(['Assign', name, ['Function', body, 'v']] as never).evaluate();
    const inBlock = (view: unknown, body: unknown) => [
      'Block',
      ['Declare', 'w', "'any'"],
      ['Assign', 'w', view],
      body,
    ];
    for (const [json, value, calls] of [
      [['sum', MA], '21', 3],
      [['product', MA], '336', 3],
      [['first', MS], '"6"', 1],
      [['length', FA], '2', 4],
      [['take', MS], '["6","7"]', 2],
      [['map', MS], '["6","7","8"]', 3],
      [inBlock(MA, ['Sum', 'w']), '21', 3],
      [inBlock(MA, ['Product', 'w']), '336', 3],
      [inBlock(MS, ['First', 'w']), '"6"', 1],
      [inBlock(FA, ['Length', 'w']), '2', 4],
      [inBlock(MS, ['Take', 'w', 2]), '["6","7"]', 2],
      [inBlock(MS, ['Map', ['Function', 's', 's'], 'w']), '["6","7","8"]', 3],
    ] as const) {
      counter.calls = 0;
      const result = await ce
        .box(json as never)
        .evaluateAsync({ materialization: true });
      expect([json, result.toString(), counter.calls]).toEqual([
        json,
        value,
        calls,
      ]);
    }
  });

  // A facet that applies no callback is read synchronously.
  test('the length of an infinite map applies no callback', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    const result = await ce
      .box(['Length', ['Map', 'AsyncOnly', infinite]] as never)
      .evaluateAsync();
    expect([result.toString(), counter.calls]).toEqual(['+oo', 0]);
  });

  // A walk that ends before the position gives the default of `First` or
  // `Last`, or the absence marker of the handler.
  test.each([
    ['First of an empty view', (f) => ['First', FF(f, R(1, 5))], 'NaN', 5],
    ['First with a default', (f) => ['First', FF(f, R(1, 5)), 42], '42', 5],
    ['Last with a default', (f) => ['Last', FF(f, R(1, 5)), 42], '42', 5],
    ['Third of a short view', (f) => ['Third', FF(f, R(1, 7))], 'NaN', 7],
    ['At of a short view', (f) => ['At', FF(f, R(1, 7)), 3], 'NaN', 7],
    ['At from the end', (f) => ['At', FF(f, R(1, 7)), -3], 'NaN', 7],
  ] as [string, (f: string) => unknown, string, number][])(
    '%s',
    async (_name, make, value, calls) => {
      const r = await bothRoutes(make);
      expect([r.awaited, r.sync]).toEqual([value, value]);
      expect(r.asyncPositions.length).toBe(calls);
      expect(readsNoOtherPosition(r.syncPositions, r.asyncPositions)).toBe(
        true
      );
    }
  );

  // A walk that ends before the position, where the marker of the
  // synchronous route is not the marker of the handler over an empty list:
  // the elements of the view have no known type (the synchronous handler
  // reads them to choose `NaN`), or the operand is a local declared `any`
  // (the type of the application gives `Missing`). The read stays
  // unevaluated.
  test.each([
    [
      'At of a view whose elements have no known type',
      (f) => [
        'At',
        [
          'Filter',
          ['Map', f, R(1, 7)],
          ['Function', ['Greater', 'y', 10], 'y'],
        ],
        5,
      ],
      'At',
    ],
    [
      'Third of a local declared any',
      (f) => [
        'Block',
        ['Declare', 'w', "'any'"],
        ['Assign', 'w', FF(f, R(1, 7))],
        ['Third', 'w'],
      ],
      'Third',
    ],
  ] as [string, (f: string) => unknown, string][])(
    '%s stays unevaluated',
    async (_name, make, operator) => {
      const r = await bothRoutes(make);
      expect(r.sync).toBe('NaN');
      expect(r.awaited.startsWith(`${operator}(`)).toBe(true);
      expect(readsNoOtherPosition(r.syncPositions, r.asyncPositions)).toBe(
        true
      );
    }
  );

  // A read that cannot be completed stays unevaluated: an element that is
  // not found where the handler would read the elements of the view to
  // choose the absence marker, a view larger than `maxCollectionSize`
  // (read by the handler, as before), and a sort of a source whose count
  // applies such an operator and that has more elements than
  // `maxCollectionSize`.
  test('a read that cannot be completed stays unevaluated', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    ce.declare('AsyncAny', {
      signature: '(number) -> any',
      evaluateAsync: async ([x]) => {
        counter.calls += 1;
        return ce.number(x.re + 5);
      },
    } as never);
    const empty = [
      'Filter',
      ['Map', 'AsyncAny', R(1, 5)],
      ['Function', ['Greater', 'y', 100], 'y'],
    ];
    expect(
      (await ce.box(['First', empty] as never).evaluateAsync()).toString()
    ).toBe('First(Filter(Map("AsyncAny", Range(1, 5)), (y) => 100 < y))');
    expect(counter.calls).toBe(5);
    ce.maxCollectionSize = 50;
    counter.calls = 0;
    expect(
      (
        await ce
          .box(['Mean', ['Map', 'AsyncOnly', R(1, 60)]] as never)
          .evaluateAsync()
      ).operator
    ).toBe('Mean');
    expect(counter.calls).toBe(0);
    counter.calls = 0;
    expect(
      (
        await ce
          .box(['Sort', ['Filter', R(1, 60), above(0)]] as never)
          .evaluateAsync()
      ).toString()
    ).toBe('Sort(Filter(Range(1, 60), (y) => 0 < AsyncOnly(y)))');
    expect(counter.calls).toBe(51);
  });

  // A position outside a known count is answered by the handler, with no
  // call. A search of an element (`Contains`, `IndexOf`) compares the
  // elements of the synchronous route, and stays unevaluated.
  test('a position outside the count, and a search', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    const MA = ['Map', 'AsyncOnly', ['List', 1, 2, 3]];
    const read = async (json: unknown) =>
      (await ce.box(json as never).evaluateAsync()).toString();
    expect(await read(['At', MA, 9])).toBe('NaN');
    expect(await read(['At', MA, -9])).toBe('NaN');
    expect(await read(['Contains', MA, 7])).toBe(
      'Contains(Map("AsyncOnly", [1,2,3]), 7)'
    );
    expect(await read(['IndexOf', MA, 7])).toBe(
      'IndexOf(Map("AsyncOnly", [1,2,3]), 7)'
    );
    expect(counter.calls).toBe(0);
  });

  test('an abort closes the walks of a reader', async () => {
    const MA = (src: unknown) => ['Map', 'AsyncOnly', src];
    for (const json of [
      ['First', ['Filter', infinite, above(10)]],
      ['Length', ['Filter', R(1, 50), above(10)]],
      ['Sum', MA(R(1, 5))],
      ['Any', MA(infinite), p(100)],
      ['Find', MA(R(1, 5)), p(100)],
      ['Sort', ['Take', MA(R(1, 5)), 3]],
      ['ArgMax', MA(R(1, 5))],
      ['GroupBy', MA(R(1, 5)), p(100)],
    ]) {
      let release!: () => void;
      const counter: Counter = {
        calls: 0,
        gate: new Promise<void>((resolve) => (release = resolve)),
      };
      const ce = engine(counter);
      const expr = ce.box(json as never);
      const { open, restore } = recordWalks(expr);
      try {
        const controller = new AbortController();
        const result = expr.evaluateAsync({ signal: controller.signal });
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect([json, counter.calls]).toEqual([json, 1]);
        controller.abort();
        release();
        await expect(result).rejects.toThrow();
      } finally {
        restore();
      }
      expect([json, open.size, counter.calls]).toEqual([json, 0, 1]);
    }
  });

  // A reader that stops early closes the walk that it read.
  test('a reader that stops early closes its walk', async () => {
    const MA = (src: unknown) => ['Map', 'AsyncOnly', src];
    for (const json of [
      ['First', ['Filter', infinite, above(10)]],
      ['Any', MA(infinite), p(7)],
      ['Find', ['Take', MA(infinite), 5], p(7)],
      ['IsEmpty', ['Filter', infinite, above(10)]],
    ]) {
      const ce = engine();
      const expr = ce.box(json as never);
      const { open, restore } = recordWalks(expr);
      try {
        await expr.evaluateAsync();
      } finally {
        restore();
      }
      expect([json, open.size]).toEqual([json, 0]);
    }
  });

  test('a view whose value is a string is joined', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    const keep = ['Function', ['Greater', ['AsyncOnly', 1], 5], 'y'];
    const read = async (json: unknown) =>
      (await ce.box(json as never).evaluateAsync()).toString();
    expect(await read(['Filter', "'hello'", keep])).toBe('"hello"');
    expect(counter.calls).toBe(5);
    counter.calls = 0;
    expect(await read(['Take', ['Filter', "'hello'", keep], 2])).toBe('"he"');
    expect(counter.calls).toBe(2);
    counter.calls = 0;
    ce.assign('s', ce.string('abc'));
    expect(await read(['Filter', 's', keep])).toBe('"abc"');
    expect(counter.calls).toBe(3);
    // A reader of every element reads it as the string, as the synchronous
    // route does, not as the list of its characters.
    expect(await read(['Unique', ['Filter', "'hello'", keep]])).toBe('"helo"');
    expect(await read(['Sum', ['Filter', "'hello'", keep]])).toBe(
      'Error(ErrorCode("incompatible-type", "number", "character"))'
    );
    // The synchronous route is unchanged.
    expect(
      ce
        .box(['Filter', "'hello'", keep] as never)
        .evaluate()
        .toString()
    ).toBe('Filter("hello", (y) => 5 < AsyncOnly(1))');
  });

  test('the synchronous route is unchanged', () => {
    const ce = engine();
    const sync = (json: unknown) =>
      ce
        .box(json as never)
        .evaluate()
        .toString();
    const MA = ['Map', 'AsyncOnly', R(1, 3)];
    expect(sync(['Sum', MA])).toBe(
      'AsyncOnly(1) + AsyncOnly(2) + AsyncOnly(3)'
    );
    expect(sync(['First', MA])).toBe('AsyncOnly(1)');
    expect(sync(['At', MA, -1])).toBe('AsyncOnly(3)');
    expect(sync(['Length', MA])).toBe('3');
    expect(sync(['Any', MA, p(7)])).toBe(
      'Any(Map("AsyncOnly", Range(1, 3)), (x) => 7 < x)'
    );
    expect(sync(['Sort', MA])).toBe('Sort(Map("AsyncOnly", Range(1, 3)))');
  });
});

describe('A FLATMAP, AN APPEND AND A DEDUP GIVE THE AWAITED ELEMENTS', () => {
  const identity = ['Function', 'x', 'x'];
  const addOne = ['Function', ['Add', 'x', 1], 'x'];
  const oneAndTwo = ['Function', ['Range', 1, 2], 'x'];
  const isPositive = ['Function', ['Greater', 'x', 0], 'x'];
  // The number of elements depends on the element: the result is not known to
  // be finite.
  const repeated = [
    'Function',
    ['If', ['Greater', 'x', 0], ['List', 'x'], ['List', 'x', 'x']],
    'x',
  ];

  // `slowF(x)` is `x mod 2`, `slowPair(x)` is `[x mod 2, 7]`.
  function setup() {
    const counter = { calls: 0 };
    const ce = new ComputeEngine();
    ce.declare('slowF', {
      signature: '(integer) -> integer',
      evaluateAsync: async ([x]) => {
        counter.calls += 1;
        return ce.number(x.re % 2);
      },
    } as never);
    ce.declare('slowPair', {
      signature: '(integer) -> vector<2>',
      evaluateAsync: async ([x]) => {
        counter.calls += 1;
        return ce.box(['List', x.re % 2, 7]);
      },
    } as never);
    const read = async (json: unknown, options = {}) =>
      (await ce.box(json as never).evaluateAsync(options)).json;
    return { ce, counter, read };
  }
  const overList = ['Map', 'slowF', ['List', 1, 3, 2]];
  const overSet = ['Map', 'slowF', ['Set', 1, 3, 2]];

  test('the witnesses of CE-4151', async () => {
    const ce = new ComputeEngine();
    ce.declare('slowF', {
      signature: '(integer) -> integer',
      evaluateAsync: async (_ops, { engine: e }) => e.Zero,
    });
    const l = ['Map', 'slowF', ['List', 1, 2]];
    const m = ['Map', 'slowF', ['Set', 1, 2]];
    const f = ['Function', ['Range', 1, 2], 'x'];
    const value = async (x: unknown) =>
      (await ce.box(['ListFrom', x] as never).evaluateAsync()).json;
    expect(await value(['FlatMap', m, f])).toEqual(['List', 1, 2]);
    expect(await value(['Append', m, 3])).toEqual(['List', 0, 3]);
    expect(await value(['Dedup', l])).toEqual(['List', 0]);

    const u = ['Union', l, ['Set', 5]];
    const g = ['Function', ['Add', 'x', 1], 'x'];
    expect(
      (
        await ce
          .box(['Count', ['Map', g, u]] as never)
          .evaluateAsync({ numericApproximation: true })
      ).json
    ).toBe(2);
  });

  test('each view, and a view over it', async () => {
    const { read } = setup();
    for (const [json, expected] of [
      [
        ['Append', overList, 4],
        ['List', 1, 1, 0, 4],
      ],
      [
        ['Append', overSet, 1],
        ['List', 1, 0],
      ],
      [
        ['Append', overSet, ['slowF', 5]],
        ['List', 1, 0],
      ],
      [
        ['Dedup', overList],
        ['List', 1, 0],
      ],
      [
        ['Dedup', ['Dedup', overList]],
        ['List', 1, 0],
      ],
      [
        ['Dedup', ['Append', overList, 0]],
        ['List', 1, 0],
      ],
      [
        ['FlatMap', overSet, oneAndTwo],
        ['List', 1, 2, 1, 2],
      ],
      [
        ['FlatMap', overSet, repeated],
        ['List', 1, 0, 0],
      ],
      [
        ['FlatMap', ['List', 1, 2], 'slowPair'],
        ['List', 1, 7, 0, 7],
      ],
      [
        ['FlatMap', ['Dedup', overList], repeated],
        ['List', 1, 0, 0],
      ],
      [
        ['Map', addOne, ['Dedup', overList]],
        ['List', 2, 1],
      ],
      [
        ['Map', addOne, ['Append', overSet, 4]],
        ['List', 2, 1, 5],
      ],
      [
        ['Join', ['Dedup', overList], ['List', 4]],
        ['List', 1, 0, 4],
      ],
      [
        ['Reverse', ['Append', overList, 4]],
        ['List', 4, 0, 1, 1],
      ],
      [
        ['Take', ['Dedup', overList], 1],
        ['List', 1],
      ],
    ] as const)
      expect([json, await read(['ListFrom', json])]).toEqual([json, expected]);
  });

  test('the other readers', async () => {
    const { read } = setup();
    for (const [json, expected] of [
      [['Count', ['Append', overSet, 1]], 2],
      [['Length', ['Dedup', overList]], 2],
      [['Sum', ['Append', overSet, 4]], 5],
      [['Sum', ['Dedup', overList]], 1],
      [['Sum', ['FlatMap', overSet, oneAndTwo]], 6],
      [['Max', ['FlatMap', overSet, repeated]], 1],
      [['Mean', ['Append', overSet, 5]], 2],
      [
        ['SetFrom', ['Dedup', overList]],
        ['Set', 0, 1],
      ],
      [
        ['TupleFrom', ['Dedup', overList]],
        ['Tuple', 1, 0],
      ],
      [['Element', 0, ['Append', overSet, 4]], 'True'],
      [['Equal', ['Dedup', overList], ['List', 1, 0]], 'True'],
      [
        ['Dedup', overList],
        ['List', 1, 0],
      ],
      [
        ['Append', overList, 4],
        ['List', 1, 1, 0, 4],
      ],
    ] as const)
      expect([json, await read(json)]).toEqual([json, expected]);
  });

  test('a conversion with several operands lists each of them', async () => {
    const { read } = setup();
    expect(await read(['ListFrom', overList, 7])).toEqual(['List', 1, 1, 0, 7]);
    expect(await read(['ListFrom', overSet, ['Dedup', overList]])).toEqual([
      'List',
      1,
      0,
      1,
      0,
    ]);
    expect(await read(['SetFrom', overList, overSet])).toEqual(['Set', 0, 1]);
    expect(await read(['TupleFrom', overList, 7])).toEqual([
      'Tuple',
      1,
      1,
      0,
      7,
    ]);
  });

  test('a view over a set operation under `.N()`', async () => {
    const { read } = setup();
    const union = ['Union', overList, ['Set', 5]];
    const N = { numericApproximation: true };
    expect(await read(['Count', ['Map', addOne, union]], N)).toBe(3);
    expect(await read(['Sum', ['Filter', union, isPositive]], N)).toBe(6);
    expect(
      await read(
        ['Count', ['Map', addOne, ['Append', overSet, ['slowF', 1]]]],
        N
      )
    ).toBe(2);
  });

  // Each reader applies the function at the positions that it reads only.
  test('the number of calls', async () => {
    const { counter, read } = setup();
    const infinite = ['Map', 'slowF', ['Range', 1, 'PositiveInfinity']];
    for (const [json, expected, calls] of [
      [['At', ['Append', overList, 4], 3], 0, 1],
      [['At', ['Append', overList, 4], -1], 4, 0],
      [['Length', ['Append', overList, 4]], 4, 0],
      [['First', ['Append', infinite, 4]], 1, 1],
      [['First', ['Dedup', infinite]], 1, 1],
      [['At', ['Dedup', overList], 2], 0, 3],
      [['IsEmpty', ['Dedup', overList]], 'False', 0],
    ] as const) {
      counter.calls = 0;
      expect([json, await read(json), counter.calls]).toEqual([
        json,
        expected,
        calls,
      ]);
    }
  });

  test('a view that a symbol holds, and a view over a `Dedup`', async () => {
    const { ce, read } = setup();
    ce.assign('uu', ce.box(['Union', overList, ['Set', 5]] as never));
    expect(
      await read(['Count', ['Map', addOne, 'uu']], {
        numericApproximation: true,
      })
    ).toBe(3);
    const nested = ['Append', ['Dedup', overList], 4];
    expect(await read(['Last', nested])).toBe(4);
    expect(await read(['At', nested, -2])).toBe(0);
    expect(await read(['Length', nested])).toBe(3);
    expect(
      await read(['Last', ['Join', ['Dedup', overList], ['List', 4]]])
    ).toBe(4);
    expect(await read(['Partition', ['Dedup', overList], 1])).toEqual([
      'List',
      ['List', 1],
      ['List', 0],
    ]);
    expect(
      await read(['Partition', ['FlatMap', overSet, oneAndTwo], 2])
    ).toEqual(['List', ['List', 1, 2], ['List', 1, 2]]);
  });

  // The limit of a window reader is not `maxCollectionSize`.
  test('a window reader with a small `maxCollectionSize`', async () => {
    const { ce, counter, read } = setup();
    ce.maxCollectionSize = 3;
    expect(
      await read(['Partition', ['Map', 'slowF', ['Range', 1, 4]], 2])
    ).toEqual(['List', ['List', 1, 0], ['List', 1, 0]]);
    expect(counter.calls).toBe(4);
  });

  test('a view of a host collection longer than the limit', async () => {
    const { ce, read } = setup();
    const values = [1, 2, 3, 4].map((x) => ce.number(x));
    ce.declare('Host', {
      signature: '() -> list<integer>',
      collection: {
        count: () => 4,
        isFinite: () => true,
        isEmpty: () => false,
        iterator: () => values[Symbol.iterator](),
        asyncIterator: async function* () {
          yield* values;
        },
        at: (_x: unknown, i: number) => values[i - 1],
      },
    } as never);
    ce.maxCollectionSize = 5;
    const twice = ['Function', ['List', 'x', 'x'], 'x'];
    expect(await read(['Sum', ['FlatMap', ['Host'], twice]])).toBe(20);
  });

  // The callback of the first operand assigns `n` before the second one reads
  // it.
  test('the callbacks run in the order of the operands', async () => {
    const { ce, counter, read } = setup();
    ce.declare('n', 'integer');
    ce.assign('n', 0);
    ce.declare('slowN', {
      signature: '(integer) -> integer',
      evaluateAsync: async ([x]) => {
        counter.calls += 1;
        return ce.number(x.re + ce.box('n').value!.re);
      },
    } as never);
    const count = [
      'Function',
      ['Block', ['Assign', 'n', ['Add', 'n', 1]], 'n'],
      'x',
    ];
    const first = ['Map', count, ['List', 1, 2]];
    expect(
      await read(['ListFrom', first, ['Map', 'slowN', ['List', 10]], first])
    ).toEqual(['List', 1, 2, 12, 3, 4]);
    expect(counter.calls).toBe(1);
    // `ListFrom` lists a finite collection of any size.
    ce.maxCollectionSize = 1;
    ce.assign('n', 0);
    expect(
      await read(['ListFrom', first, ['Map', 'slowN', ['List', 10]]])
    ).toEqual(['List', 1, 2, 12]);
    // Count gets the completed operand, even when only its length is needed.
    ce.maxCollectionSize = 100;
    ce.assign('n', 0);
    await read(['Count', ['ListJoin', first, ['Dedup', overList]]]);
    expect(ce.box('n').value!.json).toBe(2);
  });

  test('a pure callback or an empty view beside an awaited view', async () => {
    const { ce, read } = setup();
    const pure = ['Map', addOne, ['List', 1, 2]];
    const dedup = ['Dedup', overList];
    expect(await read(['Length', ['Join', pure, dedup]])).toBe(4);
    expect(await read(['Last', ['Join', pure, dedup, ['List', 4]]])).toBe(4);
    expect(await read(['At', ['Append', ['Join', pure, dedup], 9], -2])).toBe(
      0
    );
    // `Linspace(a, 1, 0)` cannot be enumerated, and has no elements.
    ce.declare('a', 'real');
    const empty = ['Map', addOne, ['Linspace', 'a', 1, 0]];
    expect(await read(['ListFrom', empty, overList])).toEqual([
      'List',
      1,
      1,
      0,
    ]);
  });

  // A `FlatMap` with more elements than an eager window reader takes.
  test('a window reader of a long view', async () => {
    const { counter, read } = setup();
    const long = ['FlatMap', ['Map', 'slowF', ['Range', 1, 80]], oneAndTwo];
    const windows = ['Partition', long, 2];
    expect(await read(['Length', windows])).toBe(80);
    expect(counter.calls).toBe(80);
    expect(await read(['At', windows, 80])).toEqual(['List', 1, 2]);
  });

  // A list that cannot be read with the calls awaited is not made from the
  // calls.
  test('the reader stays unevaluated', async () => {
    const { ce, read } = setup();
    const isHeld = async (json: unknown) =>
      ((await read(json)) as unknown[])[0] === (json as unknown[])[0];
    expect(await isHeld(['ListFrom', ['Reverse', ['Dedup', overList]]])).toBe(
      true
    );
    expect(
      await isHeld([
        'ListFrom',
        ['FlatMap', ['Reverse', ['Dedup', overList]], identity],
      ])
    ).toBe(true);
    expect(
      await isHeld(['Partition', ['Reverse', ['Dedup', overList]], 1])
    ).toBe(true);
    ce.maxCollectionSize = 5;
    expect(
      await read(['ListFrom', ['FlatMap', ['List', 1, 2], 'slowPair']])
    ).toEqual(['List', 1, 7, 0, 7]);
    expect(await isHeld(['ListFrom', ['FlatMap', overList, oneAndTwo]])).toBe(
      true
    );
  });

  test('an abort closes the walks', async () => {
    for (const view of [
      ['Append', ['Map', 'AsyncOnly', ['Range', 1, 5]], 4],
      ['Dedup', ['Map', 'AsyncOnly', ['Range', 1, 5]]],
      ['FlatMap', ['Map', 'AsyncOnly', ['Range', 1, 5]], oneAndTwo],
    ]) {
      const controller = new AbortController();
      const counter: Counter = { calls: 0 };
      const ce = engine(counter);
      const expr = ce.box(['ListFrom', view] as never);
      const { open, restore } = recordWalks(expr);
      try {
        const result = expr.evaluateAsync({ signal: controller.signal });
        controller.abort();
        await expect(result).rejects.toThrow();
      } finally {
        restore();
      }
      expect([view, open.size]).toEqual([view, 0]);
      expect(counter.calls).toBeLessThan(2);
    }
  });
});
