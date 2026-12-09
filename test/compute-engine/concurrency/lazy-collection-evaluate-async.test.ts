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
