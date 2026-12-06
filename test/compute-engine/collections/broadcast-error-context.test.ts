import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import {
  broadcastFrames,
  errorFrames,
} from '../../../src/compute-engine/boxed-expression/error-value';

/**
 * A user function with a parameter declared `broadcastable<T>` maps over an
 * indexed collection argument. When that fires
 * unexpectedly the elementwise failures are mystifying — the user sees a bare
 * type error, or an inert list, with no hint a broadcast was in flight.
 *
 * These pin the DISPLAY layer only: the values are unchanged, an error element
 * is still an error element, and a non-broadcast error keeps its historical
 * shape aside from the site operand every `incompatible-type` error now
 * carries.
 */

/** `bump(n: broadcastable<integer>) = n + 1`: only a parameter declared
 * `broadcastable<T>` maps a user function over a list. */
function withBump(ce: ComputeEngine): void {
  ce.assign(
    'bump',
    ce.box([
      'Function',
      ['Add', 'n', 1],
      ['Typed', 'n', { str: 'broadcastable<integer>' }],
    ])
  );
}

/**
 * `Boom(x)` — an operator whose evaluate handler raises a host exception, and
 * `pick(c) = Boom(c)`, a scalar-parameter lambda around it. This is the vehicle
 * for the THROWN-element-failure tests: a broadcast element that throws must
 * abort the whole broadcast with the element-wise context appended to the
 * message, and nothing in the built-in library is guaranteed to keep throwing
 * from an evaluate handler, so the throw is supplied by the test itself.
 *
 * With `only` given, the handler throws for that one argument value and answers
 * `0` for every other, which is how an element INDEX can be pinned: the failure
 * has to be attributed to the slot it came from, not merely reported.
 *
 * A conditional used to serve as this vehicle (`pick(c) = If(c, 1, 2)` over a
 * list of numbers). It no longer throws: an undecidable condition leaves the
 * `If` inert (ruling 2026-08-31), which the companion tests below pin.
 */
function withBoom(ce: ComputeEngine, only?: number): void {
  ce.declare('Boom', {
    signature: '(any) -> number',
    evaluate: ([x]) => {
      if (only === undefined || x.isSame(only))
        throw new Error('boom in element');
      return ce.number(0);
    },
  });
}

/** `pick(c: broadcastable<number>) = Boom(c)`, mapped over a list. */
const PICK: Parameters<ComputeEngine['box']>[0] = [
  'Function',
  ['Boom', 'c'],
  ['Typed', 'c', { str: 'broadcastable<number>' }],
];

describe('BROADCAST ERROR CONTEXT — box route', () => {
  test('an element error carries an `ErrorBroadcast` breadcrumb entry', () => {
    const ce = new ComputeEngine();
    withBump(ce);
    const result = ce.box(['bump', ['List', 1, { str: 'b' }, 3]]).evaluate();

    // The VALUE is unchanged: still a 3-element list with the failure in place.
    expect(result.operator).toBe('List');
    expect(result.nops).toBe(3);
    expect(result.op1.toString()).toBe('2');
    expect(result.ops![2].toString()).toBe('4');

    // The failing element IS the error (an application that refuses its
    // argument answers the error, docs/ERROR-MODEL.md §3 — until 2026-09-03
    // the cell was the inert `Apply(literal, Error(…))` refusal form), with
    // the hop the user wrote (`bump`, argument 1) and the element-wise
    // context in the same `ErrorTrace` breadcrumb (§2a) under a distinct
    // `ErrorBroadcast` head.
    expect(result.ops![1].json).toEqual([
      'Error',
      [
        'ErrorCode',
        "'incompatible-type'",
        "'broadcastable<integer>'",
        "'string'",
      ],
      "'b'",
      [
        'ErrorTrace',
        ['ErrorFrame', "'bump'", 1],
        ['ErrorBroadcast', "'bump'", 2, 3],
      ],
    ]);
  });

  test('the context is rendered, naming the function, length and index', () => {
    const ce = new ComputeEngine();
    withBump(ce);
    expect(
      ce
        .box(['bump', ['List', 1, { str: 'b' }, 3]])
        .evaluate()
        .toString()
    ).toBe(
      `[2,Error(ErrorCode("incompatible-type", "broadcastable<integer>", "string"), "b", "while applying \`bump\` element-wise over 3 elements (element 2)"),4]`
    );
  });

  test('every failing element is self-diagnosing, with its own index', () => {
    const ce = new ComputeEngine();
    withBump(ce);
    const result = ce
      .box(['bump', ['List', { str: 'a' }, { str: 'b' }]])
      .evaluate();
    expect(broadcastFrames(result.op1)).toEqual([
      { operator: 'bump', index: 1, length: 2 },
    ]);
    expect(broadcastFrames(result.ops![1])).toEqual([
      { operator: 'bump', index: 2, length: 2 },
    ]);
  });

  test('a THROWN element failure enriches the message with the context', () => {
    const ce = new ComputeEngine();
    // A host exception out of an element aborts the whole broadcast, so it
    // cannot carry a breadcrumb operand the way an error VALUE does. The
    // context is appended to the exception's message instead.
    withBoom(ce);
    ce.assign('pick', ce.box(PICK));
    expect(() => ce.box(['pick', ['List', 1, 2, 3, 4]]).evaluate()).toThrow(
      /while applying `pick` element-wise over 4 elements \(element 1\)/
    );
  });

  test('an INERT element does not abort the broadcast — it completes', () => {
    // The contrast case for the test above. An undecidable condition is inert,
    // not a throw (ruling 2026-08-31), so a conditional body that cannot decide
    // is not an element FAILURE at all: the broadcast runs to completion and
    // each unresolved element keeps its held `If`.
    const ce = new ComputeEngine();
    ce.assign(
      'pick',
      ce.box([
        'Function',
        ['If', 'c', 1, 2],
        ['Typed', 'c', { str: 'broadcastable<boolean | number>' }],
      ])
    );
    const result = ce.box(['pick', ['List', true, false, 3]]).evaluate();
    expect(result.json).toEqual(['List', 1, 2, ['If', 3, 1, 2]]);
    // No element carries a broadcast breadcrumb: nothing failed.
    expect(JSON.stringify(result.json)).not.toContain('ErrorBroadcast');
  });
});

/**
 * The wildcard `ce.declare('f', 'function')` + assign route registers a VALUE
 * definition, so the application is broadcast by `applyFunctionLiteral` rather
 * than by the operator-definition lambda arms (steps 2b/4b). Same user
 * function, different dispatch — the context must be there too.
 */
function withDeclaredBump(ce: ComputeEngine): void {
  ce.declare('bump', 'function');
  ce.assign(
    'bump',
    ce.box([
      'Function',
      ['Add', 'n', 1],
      ['Typed', 'n', { str: 'broadcastable<integer>' }],
    ])
  );
}

describe('BROADCAST ERROR CONTEXT — value-definition route', () => {
  test('the wildcard declaration really is a value definition', () => {
    const ce = new ComputeEngine();
    withDeclaredBump(ce);
    // Guards the two tests below from silently drifting onto the
    // operator-definition route (which the box-route tests already cover).
    expect(ce.lookupDefinition('bump')).toHaveProperty('value');
  });

  test('an error element carries the `ErrorBroadcast` breadcrumb entry', () => {
    const ce = new ComputeEngine();
    withDeclaredBump(ce);
    const result = ce.box(['bump', ['List', 1, { str: 'b' }, 3]]).evaluate();

    // The VALUE is unchanged: still a 3-element list with the failure in place.
    expect(result.operator).toBe('List');
    expect(result.nops).toBe(3);
    // The failed cell is the error itself, as on the operator-definition
    // route, not the inert `Apply` of the literal with the argument marked.
    expect(broadcastFrames(result.ops![1])).toEqual([
      { operator: 'bump', index: 2, length: 3 },
    ]);
    expect(result.toString()).toBe(
      `[2,Error(ErrorCode("incompatible-type", "broadcastable<integer>", "string"), "b", "while applying \`bump\` element-wise over 3 elements (element 2)"),4]`
    );
  });

  test('a THROWN element failure enriches the message with the context', () => {
    const ce = new ComputeEngine();
    withBoom(ce);
    ce.declare('pick', 'function');
    ce.assign('pick', ce.box(PICK));
    expect(() => ce.box(['pick', ['List', 1, 2, 3, 4]]).evaluate()).toThrow(
      /while applying `pick` element-wise over 4 elements \(element 1\)/
    );
  });
});

describe('BROADCAST ERROR CONTEXT — async route', () => {
  test('a rejection is attributed to its element index', async () => {
    const ce = new ComputeEngine();
    // `Boom` raises only on the argument `3`, so elements 1 and 2 succeed.
    withBoom(ce, 3);
    ce.assign('pick', ce.box(PICK));
    // `Promise.all` cannot attribute a rejection, but each element's promise
    // is created in a known slot: the third element is the one that fails.
    await expect(
      ce.box(['pick', ['List', 1, 2, 3]]).evaluateAsync()
    ).rejects.toThrow(
      /while applying `pick` element-wise over 3 elements \(element 3\)/
    );
  });

  test('the context is appended exactly once', async () => {
    const ce = new ComputeEngine();
    withBoom(ce);
    ce.assign('pick', ce.box(PICK));
    // The per-element wrapper enriches; the outer `Promise.all` handler must
    // not enrich the same error a second time.
    const message = await ce
      .box(['pick', ['List', 1, 2]])
      .evaluateAsync()
      .then(
        () => '',
        (e) => (e as Error).message
      );
    expect(message.match(/element-wise/g)).toHaveLength(1);
  });
});

describe('BROADCAST ERROR CONTEXT — Epsil route', () => {
  test('the final statement value carries the rendered context', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      `function bump(n: broadcastable<integer>) { n + 1 }\nbump([1, "b", 3])`
    );
    expect(value.toString()).toBe(
      `[2,Error(ErrorCode("incompatible-type", "broadcastable<integer>", "string"), "b", "while applying \`bump\` element-wise over 3 elements (element 2)"),4]`
    );
  });

  test('a non-final statement reports the context as a runtime diagnostic', () => {
    const ce = new ComputeEngine();
    const { diagnostics } = executeEpsil(
      ce,
      `function bump(n: broadcastable<integer>) { n + 1 }\nbump([1, "b", 3])\n99`
    );
    const runtime = diagnostics.filter((x) => x.message[0] === 'runtime-error');
    expect(runtime).toHaveLength(1);
    expect(runtime[0].message[2]).toBe(
      'in bump argument 1, while applying bump element-wise over 3 elements (element 2)'
    );
  });

  test('a thrown element failure surfaces as an error VALUE with the context', () => {
    const ce = new ComputeEngine();
    withBoom(ce);
    const { value } = executeEpsil(
      ce,
      `function pick(c: broadcastable<number>) { Boom(c) }\npick([1, 2, 3, 4])`
    );
    expect(value.toString()).toContain(
      `while applying \`pick\` element-wise over 4 elements (element 1)`
    );
  });
});

describe('BROADCAST ERROR CONTEXT — nothing else moves', () => {
  test('a successful broadcast is unchanged', () => {
    const ce = new ComputeEngine();
    withBump(ce);
    const result = ce.box(['bump', ['List', 1, 2, 3]]).evaluate();
    expect(result.json).toEqual(['List', 2, 3, 4]);
    expect(result.toString()).toBe('[2,3,4]');
  });

  test('an ordinary (non-broadcast) error keeps its historical shape aside from the site operand', () => {
    const ce = new ComputeEngine();
    const err = ce.box(['Sin', ['Add', { str: 'a' }, 1]]).evaluate();
    expect(err.json).toEqual([
      'Error',
      ['ErrorCode', "'incompatible-type'", "'number'", "'string'"],
      "'a'",
      ['ErrorTrace', ['ErrorFrame', "'Add'", 1], ['ErrorFrame', "'Sin'", 1]],
    ]);
    expect(err.toString()).toBe(
      'Error(ErrorCode("incompatible-type", "number", "string"), "a")'
    );
    expect(broadcastFrames(err)).toEqual([]);
  });

  test('a BUILTIN broadcast keeps its historical errors', () => {
    const ce = new ComputeEngine();
    // `Sin` is `broadcastable` but not a lambda: step 4b must not annotate it.
    const result = ce.box(['Sin', ['List', 0, { str: 'a' }]]).evaluate();
    expect(JSON.stringify(result.json)).not.toContain('ErrorBroadcast');
  });

  test('a malformed `ErrorBroadcast` entry is skipped, not half-read', () => {
    const ce = new ComputeEngine();
    // Hand-built (a host could hand us any MathJSON): the `length` operand is
    // missing, so the frame cannot be reported as `length: undefined` behind a
    // `number` type ("over undefined elements").
    const err = ce._fn(
      'Error',
      [
        ce._fn('ErrorCode', [ce.string('incompatible-type')], {
          canonical: false,
        }),
        ce._fn(
          'ErrorTrace',
          [
            ce._fn('ErrorBroadcast', [ce.string('f'), ce.number(1)], {
              canonical: false,
            }),
          ],
          { canonical: false }
        ),
      ],
      { canonical: false }
    );
    expect(broadcastFrames(err)).toEqual([]);
    // Serialization still works, and reports no element-wise context.
    expect(err.toString()).toBe('Error(ErrorCode("incompatible-type"))');
  });

  test('`errorFrames()` ignores the broadcast entry', () => {
    const ce = new ComputeEngine();
    withBump(ce);
    const err = ce.box(['bump', ['List', { str: 'a' }]]).evaluate().op1;
    // The refusal hop is an `ErrorFrame`; the broadcast entry is not one.
    expect(errorFrames(err)).toEqual([{ operator: 'bump', index: 1 }]);
    expect(broadcastFrames(err)).toEqual([
      { operator: 'bump', index: 1, length: 1 },
    ]);
  });
});

describe('BROADCAST ERROR CONTEXT — declared `broadcastable<T>` parameter', () => {
  // The element refused by the declared map has the frame of the call
  // (`ErrorFrame`, with the argument position) before the broadcast entry,
  // as the error of a direct call with the same argument has it.
  function withDeclared(ce: ComputeEngine): void {
    ce.assign(
      'bump',
      ce.box([
        'Function',
        ['Add', 'n', 1],
        ['Typed', 'n', { str: 'broadcastable<integer>' }],
      ])
    );
    ce.assign(
      'add2',
      ce.box([
        'Function',
        ['Add', 'a', 'b'],
        ['Typed', 'a', { str: 'real' }],
        ['Typed', 'b', { str: 'broadcastable<integer>' }],
      ])
    );
  }

  test('a refused element of a list names the call and the argument', () => {
    const ce = new ComputeEngine();
    withDeclared(ce);
    const result = ce.box(['bump', ['List', 1, { str: 'b' }, 3]]).evaluate();
    expect(result.json).toEqual([
      'List',
      2,
      [
        'Error',
        [
          'ErrorCode',
          "'incompatible-type'",
          "'broadcastable<integer>'",
          "'string'",
        ],
        "'b'",
        [
          'ErrorTrace',
          ['ErrorFrame', "'bump'", 1],
          ['ErrorBroadcast', "'bump'", 2, 3],
        ],
      ],
      4,
    ]);
    // The same frame as the error of the direct call `bump("b")`.
    const direct = ce.box(['bump', { str: 'b' }]).evaluate();
    expect(errorFrames(direct)).toEqual([{ operator: 'bump', index: 1 }]);
    expect(errorFrames(result.ops![1])).toEqual(errorFrames(direct));
  });

  test('the frame holds the position of the mapped argument', () => {
    const ce = new ComputeEngine();
    withDeclared(ce);
    const result = ce.box(['add2', 5, ['List', 1, { str: 'b' }, 3]]).evaluate();
    expect(errorFrames(result.ops![1])).toEqual([
      { operator: 'add2', index: 2 },
    ]);
    expect(broadcastFrames(result.ops![1])).toEqual([
      { operator: 'add2', index: 2, length: 3 },
    ]);
  });

  test('a refused element of a matrix names the call', () => {
    const ce = new ComputeEngine();
    withDeclared(ce);
    const result = ce
      .box(['bump', ['List', ['List', 1, { str: 'b' }], ['List', 3, 4]]])
      .evaluate();
    const err = result.op1.ops![1];
    expect(errorFrames(err)).toEqual([{ operator: 'bump', index: 1 }]);
    expect(broadcastFrames(err)).toEqual([
      { operator: 'bump', index: 2, length: 2 },
    ]);
  });

  test('the lazy route (more than 100 elements) gives one frame', () => {
    const ce = new ComputeEngine();
    withDeclared(ce);
    const source = Array.from({ length: 101 }, (_, i) =>
      i === 1 ? { str: 'b' } : i
    );
    const cell = ce.box(['At', ['bump', ['List', ...source]], 2]).evaluate();
    expect(errorFrames(cell)).toEqual([{ operator: 'bump', index: 1 }]);
  });

  test('the async route gives the same trace', async () => {
    const ce = new ComputeEngine();
    withDeclared(ce);
    const result = await ce
      .box(['bump', ['List', 1, { str: 'b' }, 3]])
      .evaluateAsync();
    expect(errorFrames(result.ops![1])).toEqual([
      { operator: 'bump', index: 1 },
    ]);
    expect(broadcastFrames(result.ops![1])).toEqual([
      { operator: 'bump', index: 2, length: 3 },
    ]);
  });
});

// A list of more than 100 elements is mapped lazily: the value is a `Map`
// whose cells are computed when they are read. A failed cell has the trace
// of the eager map of a short list (CE-2118): the frame of the call, then
// the broadcast entry with the position of the element.
describe('BROADCAST ERROR CONTEXT — lazy map of a long list', () => {
  type Json = Parameters<ComputeEngine['box']>[0];

  /** A list of `n` elements made by `element`, whose second is `"b"`. */
  function source(n: number, element: (i: number) => Json): Json {
    return [
      'List',
      ...Array.from({ length: n }, (_, i) =>
        i === 1 ? { str: 'b' } : element(i)
      ),
    ] as Json;
  }

  function withFunctions(ce: ComputeEngine): void {
    // `n` maps to the cells: an integer cannot hold a list.
    ce.assign(
      'bump',
      ce.box([
        'Function',
        ['Add', 'n', 1],
        ['Typed', 'n', { str: 'broadcastable<integer>' }],
      ])
    );
    // `v` maps one rank: each element binds whole, and must be a list.
    ce.assign(
      'wh',
      ce.box([
        'Function',
        ['Length', 'v'],
        ['Typed', 'v', { str: 'broadcastable<list<integer>>' }],
      ])
    );
    // The mapped parameter is the second one.
    ce.assign(
      'wh2',
      ce.box([
        'Function',
        ['Add', 'a', ['Length', 'v']],
        ['Typed', 'a', { str: 'real' }],
        ['Typed', 'v', { str: 'broadcastable<list<integer>>' }],
      ])
    );
    // A point parameter: its lazy element function tests for an absent
    // point with an `If`, which is not a frame of the error.
    ce.assign(
      'px',
      ce.box([
        'Function',
        ['First', 'p'],
        ['Typed', 'p', { str: 'broadcastable<tuple<real, real>>' }],
      ])
    );
  }

  const CASES: {
    name: string;
    call: (n: number) => Json;
    argument: number;
  }[] = [
    {
      name: 'bump',
      call: (n) => ['bump', source(n, (i) => i)] as Json,
      argument: 1,
    },
    {
      name: 'wh',
      call: (n) => ['wh', source(n, (i) => ['List', i])] as Json,
      argument: 1,
    },
    {
      name: 'wh2',
      call: (n) => ['wh2', 5, source(n, (i) => ['List', i])] as Json,
      argument: 2,
    },
    {
      name: 'px',
      call: (n) => ['px', source(n, (i) => ['Tuple', i, 1])] as Json,
      argument: 1,
    },
  ];

  test.each(CASES)(
    'the refused element of $name has the error of the short list',
    ({ name, call, argument }) => {
      const ce = new ComputeEngine();
      withFunctions(ce);
      const short = ce.box(['At', call(3), 2] as Json).evaluate();
      const long = ce.box(['At', call(101), 2] as Json).evaluate();
      expect(errorFrames(long)).toEqual([{ operator: name, index: argument }]);
      expect(broadcastFrames(long)).toEqual([
        { operator: name, index: 2, length: 101 },
      ]);
      // The two errors differ only in the number of elements.
      expect(errorFrames(long)).toEqual(errorFrames(short));
      expect(broadcastFrames(short)).toEqual([
        { operator: name, index: 2, length: 3 },
      ]);
      expect(long.json).toEqual(
        JSON.parse(
          JSON.stringify(short.json).replace(
            `["ErrorBroadcast","'${name}'",2,3]`,
            `["ErrorBroadcast","'${name}'",2,101]`
          )
        )
      );
    }
  );

  test.each(CASES)(
    'every read of the cell of $name gives the same error',
    ({ call }) => {
      const ce = new ComputeEngine();
      withFunctions(ce);
      const map = ce.box(call(101)).evaluate();
      expect(map.operator).toBe('Map');
      const expected = ce.box(['At', call(101), 2] as Json).evaluate().json;
      expect(map.at(2)?.json).toEqual(expected);
      // A position counted from the end is recorded from the start.
      expect(map.at(-100)?.json).toEqual(expected);
      expect(ce.box(['At', call(101), -100] as Json).evaluate().json).toEqual(
        expected
      );
      expect([...map.each()][1].json).toEqual(expected);
    }
  );

  test('the context is rendered with the position and the length', () => {
    const ce = new ComputeEngine();
    withFunctions(ce);
    expect(
      ce
        .box(['At', ['wh', source(101, (i) => ['List', i])], 2] as Json)
        .evaluate()
        .toString()
    ).toBe(
      `Error(ErrorCode("incompatible-type", "list<integer>", "string"), "b", "while applying \`wh\` element-wise over 101 elements (element 2)")`
    );
  });

  test('the cells that succeed are not changed', () => {
    const ce = new ComputeEngine();
    withFunctions(ce);
    const map = ce.box(['wh', source(101, (i) => ['List', i, i])]).evaluate();
    expect(map.at(1)?.json).toBe(2);
    expect(map.at(101)?.json).toBe(2);
    const cells = [...map.each()];
    expect(cells).toHaveLength(101);
    expect(cells.filter((x) => !x.isValid)).toHaveLength(1);
  });

  test('a numeric evaluation gives the same trace', () => {
    const ce = new ComputeEngine();
    withFunctions(ce);
    const call = ['wh', source(101, (i) => ['List', i])] as Json;
    const expected = [{ operator: 'wh', index: 2, length: 101 }];
    expect(broadcastFrames(ce.box(call).N().at(2)!)).toEqual(expected);
    expect(broadcastFrames(ce.box(call).evaluate().N().at(2)!)).toEqual(
      expected
    );
  });

  test('the async route gives the same trace', async () => {
    const ce = new ComputeEngine();
    withFunctions(ce);
    const map = await ce
      .box(['wh', source(101, (i) => ['List', i])])
      .evaluateAsync();
    expect(errorFrames(map.at(2)!)).toEqual([{ operator: 'wh', index: 1 }]);
    expect(broadcastFrames(map.at(2)!)).toEqual([
      { operator: 'wh', index: 2, length: 101 },
    ]);
  });

  test.each(CASES)(
    'the lazy map of $name evaluated again keeps the error of its cell',
    async ({ call }) => {
      const ce = new ComputeEngine();
      withFunctions(ce);
      const map = ce.box(call(101)).evaluate();
      const expected = map.at(2)!.json;
      expect(broadcastFrames(map.at(2)!)).toHaveLength(1);
      // The evaluation of a lazy map makes a new `Map` expression.
      expect(map.evaluate().at(2)?.json).toEqual(expected);
      expect(map.evaluate().evaluate().at(2)?.json).toEqual(expected);
      expect((await map.evaluateAsync()).at(2)?.json).toEqual(expected);
      // A symbol that holds the map, and a view of that map.
      ce.assign('held', map);
      expect(ce.box(['At', 'held', 2]).evaluate().json).toEqual(expected);
      expect(ce.box(['First', ['Rest', 'held']]).evaluate().json).toEqual(
        expected
      );
      expect(ce.box(['Take', 'held', 3]).evaluate().at(2)?.json).toEqual(
        expected
      );
    }
  );

  test('a failed cell reads the elements of its sources once', () => {
    const ce = new ComputeEngine();
    withFunctions(ce);
    let reads = 0;
    ce.declare('Reading', {
      signature: '(integer) -> any',
      pure: false,
      evaluate: ([x]) => {
        reads += 1;
        return x.re === 2 ? ce.string('b') : x;
      },
    });
    const list = [
      'List',
      ...Array.from({ length: 101 }, (_, i) => i + 1),
    ] as Json;
    const call = [
      'bump',
      ['Map', ['Function', ['Reading', 'x'], 'x'], list],
    ] as Json;
    const expected = [{ operator: 'bump', index: 2, length: 101 }];
    const map = ce.box(call).evaluate();
    expect(map.operator).toBe('Map');
    reads = 0;
    const cells = [...map.each()];
    expect(reads).toBe(101);
    expect(broadcastFrames(cells[1])).toEqual(expected);
    expect(cells[2].json).toBe(4);
    // An indexed read, on a map that has no cell yet, reads the source as
    // many times for the failed cell as for a cell that succeeds.
    const readsOfCell = (index: number): number => {
      const indexed = ce.box(call).evaluate();
      reads = 0;
      const cell = indexed.at(index)!;
      if (index === 2) expect(broadcastFrames(cell)).toEqual(expected);
      else expect(cell.isValid).toBe(true);
      return reads;
    };
    expect(readsOfCell(2)).toBe(readsOfCell(3));
  });

  test('an operator applied to the lazy map keeps the trace of its cells', () => {
    const ce = new ComputeEngine();
    withFunctions(ce);
    // `bump(L) + 1` and `Sin(bump(L))` are lazy maps over the lazy map of
    // `bump`. A chain of lazy maps is computed in one loop, but the map of
    // `bump` is not a level of that loop: its cells are read through it.
    const long = source(101, (i) => i);
    for (const call of [
      ['Add', ['bump', long], 1],
      ['Sin', ['bump', long]],
      ['bump', ['bump', long]],
    ] as Json[]) {
      const map = ce.box(call).evaluate();
      expect(map.operator).toBe('Map');
      for (const cell of [map.at(2)!, [...map.each()][1]])
        expect(broadcastFrames(cell)).toContainEqual({
          operator: 'bump',
          index: 2,
          length: 101,
        });
    }
    // The cells that succeed have the values of the chain.
    const sum = ce.box(['Add', ['bump', long], 1] as Json).evaluate();
    expect(sum.at(1)?.json).toBe(2);
    expect(sum.at(101)?.json).toBe(102);
  });

  test.each([
    ['Add', (l: Json) => ['Add', ['Sin', l], 1], 2],
    ['Multiply', (l: Json) => ['Multiply', 2, ['Sin', l]], 2],
    ['Power', (l: Json) => ['Power', ['Sin', l], 2], 1],
    ['Sqrt', (l: Json) => ['Sqrt', ['Sin', l]], 1],
    ['Add', (l: Json) => ['Add', ['bump', l], 1], 2],
    ['Multiply', (l: Json) => ['Multiply', 2, ['bump', l]], 2],
    ['Sin', (l: Json) => ['Sin', ['bump', l]], 1],
  ] as [string, (l: Json) => Json, number][])(
    'an operator applied to a failed cell adds its frame, as for a short list (%s)',
    (operator, call, index) => {
      const ce = new ComputeEngine();
      withFunctions(ce);
      const at = (n: number, numeric = false) => {
        const boxed = ce.box(call(source(n, (i) => i + 1)));
        return (numeric ? boxed.N() : boxed.evaluate()).at(2)!;
      };
      const short = at(3);
      expect(errorFrames(short).at(-1)).toEqual({ operator, index });
      const long = ce.box(call(source(101, (i) => i + 1))).evaluate();
      expect(long.operator).toBe('Map');
      for (const cell of [
        long.at(2)!,
        [...long.each()][1],
        at(101, true),
        // The `.N()` of an evaluated lazy map makes a new element function.
        long.N().at(2)!,
      ])
        expect(errorFrames(cell)).toEqual(errorFrames(short));
    }
  );

  test('an error element of a long list has the frame of the operator', () => {
    const ce = new ComputeEngine();
    const list = (n: number): Json =>
      [
        'List',
        ...Array.from({ length: n }, (_, i) =>
          i === 1 ? ['Error', { str: 'boom' }] : i + 1
        ),
      ] as Json;
    const short = ce
      .box(['Add', list(3), 1])
      .evaluate()
      .at(2)!;
    const long = ce.box(['Add', list(101), 1]).evaluate();
    expect(long.operator).toBe('Map');
    expect(errorFrames(short)).toEqual([{ operator: 'Add', index: 1 }]);
    expect(long.at(2)?.json).toEqual(short.json);
  });

  test('a map over a source of infinite length names the call, with no broadcast entry', () => {
    const ce = new ComputeEngine();
    withFunctions(ce);
    // The broadcast entry holds the number of elements, which this map does
    // not have.
    const map = ce
      .box(['wh', ['Cycle', ['List', ['List', 1], { str: 'b' }]]])
      .evaluate();
    expect(map.at(1)?.json).toBe(1);
    expect(errorFrames(map.at(2)!)).toEqual([{ operator: 'wh', index: 1 }]);
    expect(broadcastFrames(map.at(2)!)).toEqual([]);
  });

  test('a function literal applied to a long list gives the trace of the short list', () => {
    const ce = new ComputeEngine();
    const toCells: Json = [
      'Function',
      ['Add', 'n', 1],
      ['Typed', 'n', { str: 'broadcastable<integer>' }],
    ];
    const oneRank: Json = [
      'Function',
      ['Length', 'v'],
      ['Typed', 'v', { str: 'broadcastable<list<integer>>' }],
    ];
    for (const [literal, element] of [
      [toCells, (i: number): Json => i],
      [oneRank, (i: number): Json => ['List', i]],
    ] as const) {
      const cell = (n: number) =>
        ce
          .box(['Apply', literal, source(n, element)] as Json)
          .evaluate()
          .at(2)!;
      expect(broadcastFrames(cell(101))).toEqual([
        { operator: 'Apply', index: 2, length: 101 },
      ]);
      expect(errorFrames(cell(101))).toEqual(errorFrames(cell(3)));
      expect(cell(101).operator).toBe('Error');
    }
  });

  test('a `Map` written by the user has no broadcast entry', () => {
    const ce = new ComputeEngine();
    withFunctions(ce);
    // The lazy map of `bump` has the MathJSON of this `Map`. The broadcast
    // entry belongs to the call of `bump` on the list, not to the `Map`.
    const written = ce.box(['Map', 'bump', source(101, (i) => i)]).evaluate();
    expect(errorFrames(written.at(2)!)).toEqual([
      { operator: 'bump', index: 1 },
    ]);
    expect(broadcastFrames(written.at(2)!)).toEqual([]);
  });
});
