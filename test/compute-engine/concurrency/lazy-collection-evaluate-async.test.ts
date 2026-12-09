import { ComputeEngine } from '../../../src/compute-engine';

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

  // `Take` has no walk of its own until stage 4: it reads the `Map` with its
  // synchronous iterator, and only the held cells are evaluated afterwards.
  // A callback whose result is the call gives the awaited value that way; one
  // that uses the value does not yet.
  test('the lazy map of an Apply, read through Take (still synchronous)', async () => {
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
      '["AsyncOnly(1)","AsyncOnly(2)"]'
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

  // Read through `Take` (synchronous until stage 4), as above. The count is
  // of awaited cells; the count of applications is checked at stage 4.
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

  // `Take` has no asynchronous walk until stage 4: listed, it would hold the
  // synchronous elements (`"AsyncOnly(1)"`).
  test('a view with no asynchronous walk stays a view', async () => {
    const counter: Counter = { calls: 0 };
    const result = await value(
      ['Take', ['Map', asString, ['Range', 1, 100]], 2],
      counter
    );
    expect(result.operator).toBe('Take');
    expect(counter.calls).toBe(0);
  });

  // The walk of the outer `Map` reads the `Take`, which has no walk, with
  // its synchronous iterator.
  test('a view over a view with no asynchronous walk stays a view', async () => {
    const counter: Counter = { calls: 0 };
    const result = await value(
      [
        'Map',
        ['Function', 's', 's'],
        ['Take', ['Map', asString, ['Range', 1, 100]], 2],
      ],
      counter
    );
    expect(result.operator).toBe('Map');
    expect(counter.calls).toBe(0);
  });

  test('a filter of a string stays a view', async () => {
    const result = await value([
      'Filter',
      "'hello'",
      ['Function', ['Greater', ['AsyncOnly', 1], 7], 'y'],
    ]);
    expect(result.operator).toBe('Filter');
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

  // `Take` has no asynchronous walk until stage 4.
  test('a scan of a view with no asynchronous walk stays a view', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    const result = await ce
      .box([
        'Scan',
        ['Take', ['Map', asString, ['Range', 1, 100]], 2],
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

  // `Take` has no asynchronous walk until stage 4: its elements would be
  // the synchronous ones (`"AsyncOnly(1)"`).
  test('an inner result with no asynchronous walk keeps the view', async () => {
    const counter: Counter = { calls: 0 };
    const ce = engine(counter);
    const result = await ce
      .box([
        'FlatMap',
        ['List', 1, 2],
        ['Function', ['Take', ['Map', asString, ['Range', 1, 10]], 'y'], 'y'],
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
