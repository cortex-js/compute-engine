import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

//
// CE-2896. A view that reads its source by position or from its count
// (`Take`, `Drop`, `Rest`, `Reverse`, `Most`, the rotations, `Insert`,
// `DeleteAt`, `ReplaceAt`) over a `Filter` read the count of the `Filter`
// and then each element by position. Each read walked the `Filter` again, and
// a callback that changes a variable ran again: `take(filter(1..3, keep), 5)`
// called `keep` 15 times, `reverse(filter(1..3, keep))` 54 times.
//

// The program of the witness: a block, whose assignment lists the view.
function run(body: string, predicate: string): string {
  const ce = new ComputeEngine();
  const { value, diagnostics } = executeEpsil(
    ce,
    `do { let calls = 0; function keep(j) scope { calls = calls + 1; ${predicate} }; ${body} }`,
    { parseLatex: (l: string) => ce.parse(l).json }
  );
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return value.toString();
}

describe('CE-2896: a view of a filter applies the callback once per element', () => {
  test.each<[string, string, string]>([
    // The witness of the issue.
    ['take(filter(1..3, keep), 5)', 'j > 0', '([1,2,3], 3)'],
    ['reverse(filter(1..3, keep))', 'j > 0', '([3,2,1], 3)'],
    // `Take` stops its walk after the elements it takes.
    ['take(filter(1..3, keep), 2)', 'j > 0', '([1,2], 2)'],
    ['take(filter(1..5, keep), 2)', 'j > 2', '([3,4], 4)'],
    ['drop(filter(1..3, keep), 1)', 'j > 0', '([2,3], 3)'],
    ['drop(filter(1..3, keep), 5)', 'j > 0', '([], 3)'],
    ['rest(filter(1..3, keep))', 'j > 0', '([2,3], 3)'],
    ['most(filter(1..3, keep))', 'j > 0', '([1,2], 3)'],
    ['rotateLeft(filter(1..3, keep), 1)', 'j > 0', '([2,3,1], 3)'],
    ['rotateRight(filter(1..3, keep), 1)', 'j > 0', '([3,1,2], 3)'],
    ['insert(filter(1..3, keep), 1, 9)', 'j > 0', '([9,1,2,3], 3)'],
    ['deleteAt(filter(1..3, keep), 1)', 'j > 0', '([2,3], 3)'],
    ['replaceAt(filter(1..3, keep), 1, 9)', 'j > 0', '([9,2,3], 3)'],
    // A view over a view, and a `Map` over the `Filter`.
    ['take(drop(filter(1..5, keep), 1), 2)', 'j > 0', '([2,3], 3)'],
    ['reverse(take(filter(1..5, keep), 2))', 'j > 0', '([2,1], 2)'],
    ['reverse(map((x) => 2x, filter(1..3, keep)))', 'j > 0', '([6,4,2], 3)'],
    // More elements than an eager rebuild lists by its count.
    ['count(insert(filter(1..200, keep), 1, 9))', 'j > 0', '(201, 200)'],
    // No element passes.
    ['reverse(filter(1..3, keep))', 'j > 5', '([], 3)'],
  ])('let v = %s with keep(j) = %s', (view, predicate, expected) => {
    expect(run(`let v = ${view}; (v, calls)`, predicate)).toBe(expected);
  });

  // A user function shadows the name of the view: the qualified call is the
  // library view, also over the listed source.
  test('std::Reverse with a user function Reverse', () => {
    expect(
      run(
        'function Reverse(x) { 42 }; let v = std::Reverse(filter(1..3, keep)); (v, calls)',
        'j > 0'
      )
    ).toBe('([3,2,1], 3)');
  });

  // A user function shadows `List`: the listed source is the library `List`
  // (CE-2968). The value of `DeleteAt` and `ReplaceAt` is a call of the user
  // `List`, also over a `Range` (CE-3007): the test reads only their walk.
  test.each<[string, unknown, string[], boolean]>([
    ['Reverse', [], ['5', '4', '3', '2', '1'], true],
    ['Most', [], ['1', '2', '3', '4'], true],
    ['RotateLeft', [2], ['3', '4', '5', '1', '2'], true],
    ['RotateRight', [1], ['5', '1', '2', '3', '4'], true],
    ['DeleteAt', [2], ['1', '3', '4', '5'], false],
    ['ReplaceAt', [2, 9], ['1', '9', '3', '4', '5'], false],
  ])('%s with a user function List', (view, args, expected, readValue) => {
    const ce = new ComputeEngine();
    ce.declare('calls', { type: 'integer', value: 0 });
    ce.declare('keep', '(integer) scope -> boolean');
    ce.assign(
      'keep',
      ce.box([
        'Function',
        [
          'Block',
          ['Assign', 'calls', ['Add', 'calls', 1]],
          ['Greater', 'j', 0],
        ],
        'j',
      ])
    );
    ce.declare('List', 'function');
    ce.assign('List', ce.box(['Function', 42, 'x']));
    const expr = ce.box([
      view,
      ['Filter', ['Range', 1, 5], 'keep'],
      ...(args as number[]),
    ]);
    expect([...expr.each()].map((x) => x.toString())).toEqual(expected);
    expect(ce.box('calls').evaluate().toString()).toBe('5');
    if (readValue)
      expect([...expr.evaluate().each()].map((x) => x.toString())).toEqual(
        expected
      );
  });
});

describe('CE-2896: a view of a pure filter', () => {
  const ce = new ComputeEngine();
  const filter = [
    'Filter',
    ['Range', 1, 6],
    ['Function', ['Greater', 'x', 2], 'x'],
  ];
  // The element memo keeps the walk of a pure `Filter`: the evaluated view
  // stays over the `Filter` (its source is not listed), and its value is
  // the same.
  test.each<[unknown, string]>([
    [['Reverse', filter], '[6,5,4,3]'],
    [['Most', filter], '[3,4,5]'],
    [['RotateLeft', filter, 1], '[4,5,6,3]'],
    [['Take', filter, 2], '[3,4]'],
    [['Drop', filter, 2], '[5,6]'],
    [['Rest', filter], '[4,5,6]'],
  ])('%j', (json, listed) => {
    const expr = ce.box(json as any);
    const value = expr.evaluate();
    expect(value.operator).toBe(expr.operator);
    expect(value.op1.operator).toBe('Filter');
    expect(expr.evaluate({ materialization: true }).toString()).toBe(listed);
  });
});

//
// CE-2938. A write with more than one position read the count of the
// `Filter`, then the row, then wrote over the `Filter`: each read walked it
// again, and `keep` ran 5 times for 2 rows.
//
describe('CE-2938: a write inside a row of a filter applies the callback once per row', () => {
  test.each<[string, string, string]>([
    // The witness of the issue.
    [
      'replaceAt(filter([[1, 2], [3, 4]], keep), 1, 2, 9)',
      'true',
      '([[1,9],[3,4]], 2)',
    ],
    [
      'replaceAt(filter([[1, 2], [3, 4], [5, 6]], keep), -1, 1, 9)',
      'j[1] > 1',
      '([[3,4],[9,6]], 3)',
    ],
    [
      'replaceAt(filter([[[1, 2]], [[3, 4]]], keep), 2, 1, 2, 9)',
      'true',
      '([[[1,2]],[[3,9]]], 2)',
    ],
  ])('let v = %s with keep(j) = %s', (view, predicate, expected) => {
    expect(run(`let v = ${view}; (v, calls)`, predicate)).toBe(expected);
  });
});

//
// CE-2962. A `Filter` of a string evaluates to a string
// (`evaluateStringPreservingCollection()`). That step read the count of the
// node, or of its `Filter` operand, and then walked the node: each read
// walked the `Filter` again, and `filter("abcde", keep)` called `keep` 10
// times.
//
describe('CE-2962: a filter of a string applies the callback once per character', () => {
  test.each<[string, string, string]>([
    // The witness of the issue.
    ['filter("abcde", keep)', 'j != "a"', '("bcde", 5)'],
    ['take(filter("abcde", keep), 3)', 'j != "a"', '("bcd", 4)'],
    ['slice(filter("abcde", keep), 2, 3)', 'j != "a"', '("cd", 4)'],
    ['drop(filter("abcde", keep), 1)', 'j != "a"', '("cde", 5)'],
    ['reverse(filter("abcde", keep))', 'j != "a"', '("edcb", 5)'],
    ['rotateLeft(filter("abcde", keep), 1)', 'j != "a"', '("cdeb", 5)'],
    // No character passes.
    ['filter("abc", keep)', 'false', '("", 3)'],
  ])('let v = %s with keep(j) = %s', (view, predicate, expected) => {
    expect(run(`let v = ${view}; (v, calls)`, predicate)).toBe(expected);
  });

  // A view over an unassigned string is finite and not enumerable: its walk
  // can end at once without noting a missed element, so the filter stays a
  // view, and the callback does not run.
  test('a filter of a view over an unassigned string', () => {
    expect(
      run(
        'let s: string; let v = filter(take(s, 2), keep); (v, calls)',
        'j != "a"'
      )
    ).toMatch(/^\(Filter\(Take\(s, 2\), .*, 0\)$/s);
  });
});

//
// CE-3003. A negative count of `Take` or `Drop` takes or drops the last
// elements, which needs the count of the source. Each facet of the view
// read that count, and the walk read each element by position: each read
// walked the `Filter` again, and `take(filter(characters("abcde"), keep),
// -2)` called `keep` 34 times. The string step of `Join` read the count of
// its `Filter` operand and then walked it: `join("x", filter("abcde", keep))`
// called `keep` 10 times.
//
describe('CE-3003: the last elements of a filter, and a join of a filtered string, apply the callback once per element', () => {
  test.each<[string, string, string]>([
    // The witness of the issue.
    [
      'take(filter(characters("abcde"), keep), -2)',
      'j != "a"',
      '(["d","e"], 5)',
    ],
    ['take(filter("abcde", keep), -2)', 'j != "a"', '("de", 5)'],
    ['join("x", filter("abcde", keep))', 'j != "a"', '("xbcde", 5)'],
    [
      'drop(filter(characters("abcde"), keep), -2)',
      'j != "a"',
      '(["b","c"], 5)',
    ],
    ['drop(filter("abcde", keep), -2)', 'j != "a"', '("bc", 5)'],
    // A count past the length is clamped.
    ['take(filter(1..5, keep), -9)', 'j > 1', '([2,3,4,5], 5)'],
    ['drop(filter(1..5, keep), -9)', 'j > 1', '([], 5)'],
    // No element passes.
    ['take(filter(1..3, keep), -2)', 'false', '([], 3)'],
    // A consumer reads the view once.
    ['sum(take(filter(1..5, keep), -2))', 'j > 1', '(9, 5)'],
    ['length(take(filter(1..5, keep), -2))', 'j > 1', '(2, 5)'],
    // The emptiness stops the walk at the first element that passes.
    ['isEmpty(take(filter(1..5, keep), -2))', 'j > 1', '("False", 2)'],
    [
      'join(filter("abcde", keep), "x", filter("ab", keep))',
      'j != "a"',
      '("bcdexb", 7)',
    ],
  ])('let v = %s with keep(j) = %s', (view, predicate, expected) => {
    expect(run(`let v = ${view}; (v, calls)`, predicate)).toBe(expected);
  });
});

//
// CE-3033. The count of a `Join` reads the count of each of its operands, and
// the count of an `Append` the count of the collection it extends. A list of
// such a view over a `Filter` read that count, which walked the `Filter`, and
// then walked it again for the elements:
// `join(filter(characters("abcde"), keep), ["z"])` called `keep` 10 times.
//
describe('CE-3033: a join or an append of a filter applies the callback once per element', () => {
  test.each<[string, string, string]>([
    // The witness of the issue.
    [
      'join(filter(characters("abcde"), keep), ["z"])',
      'j != "a"',
      '(["b","c","d","e","z"], 5)',
    ],
    [
      'append(filter(characters("abcde"), keep), "z")',
      'j != "a"',
      '(["b","c","d","e","z"], 5)',
    ],
    ['join([0], filter(1..3, keep))', 'j > 1', '([0,2,3], 3)'],
    ['join(filter(1..3, keep), filter(1..2, keep))', 'j > 1', '([2,3,2], 5)'],
    // A view of a filter as an operand, and a view of the join.
    ['join(take(filter(1..5, keep), 2), [9])', 'j > 1', '([2,3,9], 3)'],
    ['reverse(join(filter(1..3, keep), [9]))', 'j > 1', '([9,3,2], 3)'],
    ['map((x) => 2x, append(filter(1..3, keep), 9))', 'j > 1', '([4,6,18], 3)'],
    // A consumer reads the view once.
    ['sum(append(filter(1..3, keep), 9))', 'j > 1', '(14, 3)'],
    // A join of sets.
    [
      'join(filter(set(1, 2, 3), keep), set(3, 4))',
      'j != 2',
      '(Set(1, 3, 4), 3)',
    ],
  ])('let v = %s with keep(j) = %s', (view, predicate, expected) => {
    expect(run(`let v = ${view}; (v, calls)`, predicate)).toBe(expected);
  });
});

//
// CE-2964. A full materialization from JavaScript
// (`evaluate({ materialization: true })`) of a view whose count is read by a
// walk of a `Filter` read the emptiness and the count of the view, and then
// each element by position. Each read walked the `Filter` again:
// `Take(Filter(1..5, keep), 3)` called `keep` 21 times. The view is now
// listed by one walk.
//
describe('CE-2964: a full materialization of a view of a filter applies the callback once per element', () => {
  // The view, materialized in full, and the number of calls of `keep`.
  function materialize(
    view: (filter: unknown) => unknown,
    predicate: unknown = ['Greater', 'j', 0],
    source: unknown = ['Range', 1, 5]
  ): [string, string] {
    const ce = new ComputeEngine();
    ce.declare('calls', { type: 'integer', value: 0 });
    ce.declare('keep', '(integer) scope -> boolean');
    ce.assign(
      'keep',
      ce.box([
        'Function',
        ['Block', ['Assign', 'calls', ['Add', 'calls', 1]], predicate],
        'j',
      ] as any)
    );
    const value = ce
      .box(view(['Filter', source, 'keep']) as any)
      .evaluate({ materialization: true });
    return [value.toString(), ce.box('calls').evaluate().toString()];
  }

  test.each<[string, (f: unknown) => unknown, string, string]>([
    // The witness of the issue.
    ['Take(f, 3)', (f) => ['Take', f, 3], '[1,2,3]', '3'],
    ['Slice(f, 2, 3)', (f) => ['Slice', f, 2, 3], '[2,3]', '3'],
    ['Filter', (f) => f, '[1,2,3,4,5]', '5'],
    ['Take(f, 9)', (f) => ['Take', f, 9], '[1,2,3,4,5]', '5'],
    ['Slice(f, -2, -1)', (f) => ['Slice', f, -2, -1], '[4,5]', '5'],
    // CE-3003: a negative count.
    ['Take(f, -2)', (f) => ['Take', f, -2], '[4,5]', '5'],
    ['Drop(f, -2)', (f) => ['Drop', f, -2], '[1,2,3]', '5'],
    ['Drop(f, 2)', (f) => ['Drop', f, 2], '[3,4,5]', '5'],
    ['Rest(f)', (f) => ['Rest', f], '[2,3,4,5]', '5'],
    ['Reverse(f)', (f) => ['Reverse', f], '[5,4,3,2,1]', '5'],
    // CE-3033: a join and an append.
    ['Join(f, [9])', (f) => ['Join', f, ['List', 9]], '[1,2,3,4,5,9]', '5'],
    ['Append(f, 9)', (f) => ['Append', f, 9], '[1,2,3,4,5,9]', '5'],
  ])('%s', (_, view, value, calls) => {
    expect(materialize(view)).toEqual([value, calls]);
  });

  test('no element passes', () => {
    expect(materialize((f) => ['Take', f, 2], ['Greater', 'j', 10])).toEqual([
      '[]',
      '5',
    ]);
  });

  test('a filter of a set is a set', () => {
    expect(
      materialize((f) => f, ['Greater', 'j', 1], ['Set', 1, 2, 3])
    ).toEqual(['Set(2, 3)', '3']);
  });

  // A walk that gives up at the iteration limit (a long run of rejected
  // elements) gives the result it gave before, and walks the filter once:
  // the lazy form when no element was found, and a list that ends with a
  // placeholder otherwise.
  test('a walk that gives up at the iteration limit', () => {
    const [value, calls] = materialize(
      (f) => ['Take', f, 2],
      ['Greater', 'j', 2999],
      ['Range', 1, 3000]
    );
    expect(value).toMatch(/^Take\(Filter\(/);
    expect(Number(calls)).toBeLessThan(1100);
  });

  test('a walk that finds an element and then gives up at the iteration limit', () => {
    const [value, calls] = materialize(
      (f) => f,
      ['Or', ['Equal', 'j', 1], ['Greater', 'j', 2999]],
      ['Range', 1, 3000]
    );
    expect(value).toBe('[1,...]');
    expect(Number(calls)).toBeLessThan(1100);
  });

  // CE-3003: the last elements are not known when the walk gives up, so the
  // view stays lazy.
  test('the last elements of a walk that gives up at the iteration limit', () => {
    const [value] = materialize(
      (f) => ['Take', f, -2],
      ['Or', ['Equal', 'j', 1], ['Greater', 'j', 2999]],
      ['Range', 1, 3000]
    );
    expect(value).toMatch(/^Take\(Filter\(/);
  });

  // The view, materialized in full on `route` (`evaluate()` or
  // `evaluateAsync()`), the calls of `keep`, and the calls of `double`, a
  // callback for a `Map` or a comprehension over the view.
  async function materializeOn(
    route: 'sync' | 'async',
    view: (filter: unknown) => unknown,
    maxCollectionSize?: number,
    predicate: unknown = ['Greater', 'j', 0]
  ): Promise<[string, string, string]> {
    const ce = new ComputeEngine();
    if (maxCollectionSize !== undefined)
      ce.maxCollectionSize = maxCollectionSize;
    for (const name of ['calls', 'doubled'])
      ce.declare(name, { type: 'integer', value: 0 });
    const counting = (counter: string, body: unknown) =>
      ce.box([
        'Function',
        ['Block', ['Assign', counter, ['Add', counter, 1]], body],
        'j',
      ] as any);
    ce.declare('keep', '(integer) scope -> boolean');
    ce.assign('keep', counting('calls', predicate));
    ce.declare('double', '(integer) scope -> integer');
    ce.assign('double', counting('doubled', ['Multiply', 2, 'j']));
    const boxed = ce.box(view(['Filter', ['Range', 1, 5], 'keep']) as any);
    const value =
      route === 'sync'
        ? boxed.evaluate({ materialization: true })
        : await boxed.evaluateAsync({ materialization: true });
    return [
      value.toString(),
      ce.box('calls').evaluate().toString(),
      ce.box('doubled').evaluate().toString(),
    ];
  }

  test.each(['sync', 'async'] as const)(
    '%s keeps only the second and fourth calls at the size limit',
    async (route) => {
      const result = await materializeOn(route, (f) => ['Take', f, 2], 2, [
        'Equal',
        ['Mod', 'calls', 2],
        0,
      ]);
      expect(result).toEqual(['[2,4]', '4', '0']);
    }
  );

  // `evaluateAsync()` read the emptiness, the count and the elements of the
  // view one at a time, as `evaluate()` did: the `Take` called `keep` 21
  // times.
  test.each<[string, (f: unknown) => unknown, string, string]>([
    ['Take(f, 3)', (f) => ['Take', f, 3], '[1,2,3]', '3'],
    ['Slice(f, 2, 3)', (f) => ['Slice', f, 2, 3], '[2,3]', '3'],
    ['Filter', (f) => f, '[1,2,3,4,5]', '5'],
    ['Drop(f, 2)', (f) => ['Drop', f, 2], '[3,4,5]', '5'],
    ['Reverse(f)', (f) => ['Reverse', f], '[5,4,3,2,1]', '5'],
  ])('evaluateAsync: %s', async (_, view, value, calls) => {
    expect(await materializeOn('async', view)).toEqual([value, calls, '0']);
  });

  // CE-3011. A size check must neither repeat the predicate nor run a
  // body whose result would be discarded.
  describe.each(['sync', 'async'] as const)(
    'a view that applies a callback of its own, %s',
    (route) => {
      const views: [string, (f: unknown) => unknown][] = [
        ['Map', (f) => ['Map', 'double', f]],
        [
          'Comprehension',
          (f) => ['Comprehension', ['double', 'x'], ['Element', 'x', f]],
        ],
      ];

      test.each(views)('%s, within the cap', async (_, view) => {
        expect(await materializeOn(route, view)).toEqual([
          '[2,4,6,8,10]',
          '5',
          '5',
        ]);
      });

      test.each(views)('%s, only the matches fit', async (_, view) => {
        const result = await materializeOn(route, view, 2, ['Greater', 'j', 3]);
        expect(result).toEqual(['[8,10]', '5', '2']);
      });

      test.each([2, 5])(
        'the body reads the same count at cap %i',
        async (cap) => {
          const result = await materializeOn(
            route,
            (f) => ['Map', ['Function', ['Add', 'calls', 'j'], 'j'], f],
            cap,
            ['Greater', 'j', 3]
          );
          expect(result).toEqual(['[9,10]', '5', '0']);
        }
      );

      test('a shorter map input bounds the result', async () => {
        const result = await materializeOn(
          route,
          (f) => [
            'Map',
            ['Function', ['Add', 'a', 'b'], 'a', 'b'],
            ['List', 10, 20],
            f,
          ],
          2
        );
        expect(result).toEqual(['[11,22]', '2', '0']);
      });

      test('Take stops the map at the second accepted element', async () => {
        const result = await materializeOn(
          route,
          (f) => ['Take', ['Map', 'double', f], 2],
          2,
          ['Greater', 'j', 1]
        );
        expect(result).toEqual(['[4,6]', '3', '2']);
      });

      test('Take beyond the cap can exhaust the filter first', async () => {
        const result = await materializeOn(
          route,
          (f) => ['Take', ['Map', 'double', f], 4],
          2,
          ['Greater', 'j', 3]
        );
        expect(result).toEqual(['[8,10]', '5', '2']);
      });

      test('Drop walks the mapped prefix once', async () => {
        const result = await materializeOn(route, (f) => [
          'Drop',
          ['Map', 'double', f],
          1,
        ]);
        expect(result).toEqual(['[4,6,8,10]', '5', '5']);
      });

      test('a guarded comprehension filters before applying its body', async () => {
        const result = await materializeOn(route, (f) => [
          'Comprehension',
          ['double', 'x'],
          ['Element', 'x', f, ['Greater', 'x', 3]],
        ]);
        expect(result).toEqual(['[8,10]', '5', '2']);
      });

      test.each(views)('%s, larger than the cap', async (operator, view) => {
        const [value, calls, doubled] = await materializeOn(route, view, 2);
        expect(value.startsWith(`${operator}(`)).toBe(true);
        expect(calls).toBe('3');
        expect(doubled).toBe('0');
      });
    }
  );
});
