import { ComputeEngine } from '../../../src/compute-engine';
import { isFunction } from '../../../src/compute-engine/boxed-expression/type-guards';
import type { MathJsonExpression } from '../../../src/math-json/types';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

//
// A list literal is a value. When it is evaluated, each element that
// evaluates to a FINITE lazy collection (a `Map`, a comprehension, a
// `Take`) is replaced by the list of its elements, or by the set of its
// elements when the element is typed as a set. A `Range` element is the
// exception: it stays a range, because a range is a value that reads no
// variable again, and its static type is `range`. Before, such an element
// stayed a live view inside the literal: with `xs = [1, 2]`,
// `[map(x => x + 1, xs)]` printed as `[Map((x) => x + 1, "xs")]` and read
// `xs` again at each later read. A spread of the same element
// (`[...[map(…)]]`) was already listed by `snapshotListJoin`; the two now
// agree. An element that is not known to be finite stays lazy, and so does
// an element whose elements would use more than `ce.maxCollectionSize`
// elements. A tuple literal follows the same rule. The implementation is
// `listedLiteralElements` in
// `src/compute-engine/boxed-expression/listed-element.ts`.
//

function run(source: string, ce = new ComputeEngine()): string {
  const parseLatex = (latex: string): MathJsonExpression =>
    ce.parse(latex).json;
  const result = executeEpsil(ce, source, { parseLatex });
  expect(result.diagnostics).toEqual([]);
  return result.value.toString();
}

describe('a list literal lists each finite lazy element', () => {
  test('a `map` element is listed', () => {
    expect(run('let xs = [1, 2]\n[map(x => x + 1, xs)]')).toBe('[[2,3]]');
  });

  test('the listed element does not read the variable again', () => {
    const ce = new ComputeEngine();
    ce.assign('xs', ce.box(['List', 1, 2]));
    const value = ce
      .box(['List', ['Map', ['Function', ['Add', 'x', 1], 'x'], 'xs']])
      .evaluate();
    ce.assign('xs', ce.box(['List', 7]));
    expect(value.json).toEqual(['List', ['List', 2, 3]]);
  });

  test('a range element stays a range', () => {
    expect(run('[1..3, 4]')).toBe('[1..3,4]');
    const ce = new ComputeEngine();
    expect(ce.parse('[1..3, 4]').evaluate().json).toEqual([
      'List',
      ['Range', 1, 3],
      4,
    ]);
    // A `take` of a range is a view, not a range: it is listed.
    expect(run('[take(1..10, 3), 4]')).toBe('[[1,2,3],4]');
  });

  test('a comprehension element is listed', () => {
    expect(run('[[q + 1 for q in [1, 2]]]')).toBe('[[2,3]]');
  });

  test('a function body that returns a literal with a comprehension', () => {
    expect(run('f(s) = [[q + s for q in [1, 2]], s]\nf(10)')).toBe(
      '[[11,12],10]'
    );
  });

  test('a lazy element inside a lazy element is listed too', () => {
    const ce = new ComputeEngine();
    ce.assign('xs', ce.box(['List', 1, 2]));
    expect(
      ce
        .box([
          'List',
          ['Map', ['Function', ['Take', ['Range', 1, 10], 'x'], 'x'], 'xs'],
        ])
        .evaluate().json
    ).toEqual(['List', ['List', ['List', 1], ['List', 1, 2]]]);
    // The outer `Map` is listed, but an inner range stays a range.
    expect(
      ce
        .box(['List', ['Map', ['Function', ['Range', 1, 'x'], 'x'], 'xs']])
        .evaluate().json
    ).toEqual(['List', ['List', ['Range', 1, 1], ['Range', 1, 2]]]);
  });

  test('a spread and an element of a one-element literal print the same', () => {
    const element = run('let xs = [1, 2]\n[map(x => x + 1, xs)]');
    const spread = run('let xs = [1, 2]\n[...[map(x => x + 1, xs)]]');
    expect(element).toBe('[[2,3]]');
    expect(spread).toBe(element);
  });

  test('an element that is not known to be finite stays lazy', () => {
    expect(run('[filter(1..oo, x => x > 2)]')).toBe(
      '[Filter(1..oo, (x) => 2 < x)]'
    );
    expect(run('[1..oo, 4]')).toBe('[1..oo,4]');
  });

  test('an element typed as a set becomes a `Set`', () => {
    const ce = new ComputeEngine();
    const value = ce
      .box([
        'List',
        ['Map', ['Function', ['Multiply', 'x', 0], 'x'], ['Set', 1, 2]],
      ])
      .evaluate();
    expect(value.json).toEqual(['List', ['Set', 0]]);
  });

  test('a lazy dictionary view stays as it is', () => {
    const ce = new ComputeEngine();
    const value = ce
      .box([
        'List',
        [
          'Filter',
          ['Dictionary', ['Tuple', "'a'", 1], ['Tuple', "'b'", 2]],
          ['Function', ['Greater', 'v', 1], 'v'],
        ],
      ])
      .evaluate();
    expect(value.op1.operator).toBe('Filter');
  });

  test('the listing is bounded by `ce.maxCollectionSize`', () => {
    const ce = new ComputeEngine();
    ce.maxCollectionSize = 5;
    const take = (n: number): MathJsonExpression => [
      'Take',
      ['Range', 1, 10],
      n,
    ];
    // Above the budget by itself: the element stays lazy.
    expect(
      ce
        .box(['List', take(6), 4])
        .evaluate()
        .toString()
    ).toBe('[Take(Range(1, 10), 6),4]');
    // The budget is shared by the elements of the literal: the first element
    // uses 3 of 5, and the second one, 3 more, stays lazy.
    expect(
      ce
        .box(['List', take(3), take(3)])
        .evaluate()
        .toString()
    ).toBe('[[1,2,3],Take(Range(1, 10), 3)]');
    // A range element is not listed, so it uses none of the budget.
    expect(
      ce
        .box(['List', ['Range', 1, 3], take(3)])
        .evaluate()
        .toString()
    ).toBe('[Range(1, 3),[1,2,3]]');
  });

  test('a slice of a long source uses the budget of its own elements (CE-3356)', () => {
    // The source has 9999 of the 10000 cells of the budget: the rows of the
    // slice are listed only if the source is not counted.
    expect(run('[slice(map(k => map(j => j * k, 1..3), 1..9999), 1, 2)]')).toBe(
      '[[[1,2,3],[2,4,6]]]'
    );
    expect(
      run(
        '[rotateLeft(filter(map(k => map(j => j * k, 1..3), 1..9999), r => r[1] < 3))]'
      )
    ).toBe('[[[2,4,6],[1,2,3]]]');
  });

  test('an element whose count is not cheap is bounded during the walk', () => {
    const ce = new ComputeEngine();
    ce.maxCollectionSize = 3;
    // The count of a `Filter` is not read before the walk: the walk stops
    // at the budget, and the element stays lazy.
    const value = ce
      .box([
        'List',
        ['Filter', ['Range', 1, 10], ['Function', ['Greater', 'x', 0], 'x']],
      ])
      .evaluate();
    expect(value.op1.operator).toBe('Filter');
  });

  test('a numeric approximation approximates the listed elements', () => {
    const ce = new ComputeEngine();
    ce.assign('xs', ce.box(['List', 1, 2]));
    const value = ce
      .box(['List', ['Map', ['Function', ['Divide', 'x', 4], 'x'], 'xs']])
      .N();
    expect(value.json).toEqual(['List', ['List', 0.25, 0.5]]);
  });

  test('the materialization option gives the same list', () => {
    const ce = new ComputeEngine();
    ce.assign('xs', ce.box(['List', 1, 2]));
    const literal = ce.box([
      'List',
      ['Map', ['Function', ['Add', 'x', 1], 'x'], 'xs'],
      ['Take', ['Range', 1, 10], 3],
    ]);
    expect(literal.evaluate({ materialization: true }).json).toEqual(
      literal.evaluate().json
    );
  });
});

describe('the asynchronous route lists each finite lazy element', () => {
  test('`evaluateAsync` of a list literal', async () => {
    const ce = new ComputeEngine();
    ce.assign('xs', ce.box(['List', 1, 2]));
    const value = await ce
      .box([
        'List',
        ['Map', ['Function', ['Add', 'x', 1], 'x'], 'xs'],
        ['Take', ['Range', 1, 10], 3],
        ['Range', 1, 3],
      ])
      .evaluateAsync();
    expect(value.json).toEqual([
      'List',
      ['List', 2, 3],
      ['List', 1, 2, 3],
      ['Range', 1, 3],
    ]);
  });

  test('`evaluateAsync` of a tuple literal', async () => {
    const ce = new ComputeEngine();
    const value = await ce
      .box(['Tuple', ['Take', ['Range', 1, 10], 3], ['Range', 1, 3], 4])
      .evaluateAsync();
    expect(value.json).toEqual([
      'Tuple',
      ['List', 1, 2, 3],
      ['Range', 1, 3],
      4,
    ]);
  });

  // The final result of `evaluateAsync()` lists the view with its elements
  // awaited (CE-111.4, T1).
  test('an element that holds an asynchronous-only operator is listed when awaited', async () => {
    const ce = new ComputeEngine();
    ce.declare('AsyncOnly', {
      signature: '(number) -> number',
      evaluateAsync: async ([x]) => ce.number((x.re ?? 0) + 5),
    } as never);
    ce.assign('xs', ce.box(['List', 1, 2]));
    const value = await ce
      .box(['List', ['Map', ['Function', ['AsyncOnly', 'x'], 'x'], 'xs']])
      .evaluateAsync();
    expect(value.toString()).toBe('[[6,7]]');
  });

  // The callback of the view is the NAME of an asynchronous-only operator,
  // or the name of a function whose body applies one. The synchronous
  // iterator of the view gives `AsyncOnly(1)`, `AsyncOnly(2)` unevaluated,
  // so a listing would hold these applications unevaluated. Before, the
  // check found the applications in the view only, not the names, and the
  // literal was `[[AsyncOnly(1), AsyncOnly(2)]]` on both routes. The final
  // result of `evaluateAsync()` lists the view with its elements awaited
  // (CE-111.4, T1).
  test('a view whose callback names an asynchronous-only operator stays lazy on the synchronous route', async () => {
    const ce = new ComputeEngine();
    ce.declare('AsyncOnly', {
      signature: '(number) -> number',
      evaluateAsync: async ([x]) => ce.number((x.re ?? 0) + 5),
    } as never);
    ce.assign('g', ce.box(['Function', ['AsyncOnly', 'x'], 'x']));
    for (const callback of ['AsyncOnly', 'g']) {
      const literal = ce.box(['List', ['Map', callback, ['List', 1, 2]]]);
      expect(literal.evaluate().op1.operator).toBe('Map');
      const value = await literal.evaluateAsync();
      expect(value.toString()).toBe('[[6,7]]');
    }
  });
});

//
// On the asynchronous route, the listing runs after an `await`. The engine
// keeps the capability registry and the context stack of an evaluation in
// place only until its first `await`, so the listing must put them in place
// again: the callbacks of a listed element evaluate synchronously. Two
// evaluations that run at the same time with different `entropy` handlers
// show the registry that the listing reads. Before, the evaluation that
// started first listed its elements with the handler of the second one.
//
describe('the asynchronous listing uses the context of its evaluation', () => {
  /** An engine with `Delay(n)`, an asynchronous-only operator that waits
   * for a timer and returns `n`. */
  function withDelay(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('Delay', {
      signature: '(integer) -> integer',
      evaluateAsync: async ([x]) => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        return x;
      },
    } as never);
    return ce;
  }

  /** Evaluate `expr` twice at the same time, the first time with an
   * `entropy` handler that always gives 0.25, the second time with one that
   * always gives 0.75. */
  async function withTwoEntropies(
    ce: ComputeEngine,
    expr: MathJsonExpression
  ): Promise<[string, string]> {
    const run = (u: number) =>
      ce.withEffects({ entropy: { random: () => u } } as never, () =>
        ce.box(expr).evaluateAsync()
      );
    const [a, b] = await Promise.all([run(0.25), run(0.75)]);
    return [a.toString(), b.toString()];
  }

  test('a list literal', async () => {
    const ce = withDelay();
    expect(
      await withTwoEntropies(ce, [
        'List',
        ['Map', ['Function', ['Random'], 'x'], ['List', 1, 2]],
        ['Delay', 1],
      ])
    ).toEqual(['[[0.25,0.25],1]', '[[0.75,0.75],1]']);
  });

  test('a broadcast', async () => {
    const ce = withDelay();
    ce.assign(
      'rr',
      ce.box([
        'Function',
        ['Map', ['Function', ['Random'], 'y'], ['Range', 1, 'x']],
        ['Typed', 'x', "'broadcastable<integer>'"],
      ])
    );
    expect(await withTwoEntropies(ce, ['rr', ['List', 1, 2]])).toEqual([
      '[[0.25],[0.25,0.25]]',
      '[[0.75],[0.75,0.75]]',
    ]);
  });

  // The term of the `Sum` holds an asynchronous-only application, so the
  // `Sum` evaluates each term with `evaluateAsync`, and the listing of each
  // term runs after an `await`. The synchronous route gives the same value.
  test('a list literal in the term of a sum', async () => {
    const ce = withDelay();
    const term = (last: MathJsonExpression): MathJsonExpression => [
      'List',
      ['Map', ['Function', ['Add', 'x', 'k'], 'x'], ['List', 1, 2]],
      last,
    ];
    const sum = (last: MathJsonExpression): MathJsonExpression => [
      'Sum',
      term(last),
      ['Limits', 'k', 1, 3],
    ];
    const sync = ce.box(sum('k')).evaluate();
    expect(sync.json).toEqual(['List', ['List', 9, 12], 6]);
    expect((await ce.box(sum(['Delay', 'k'])).evaluateAsync()).json).toEqual(
      sync.json
    );
  });

  // `r(x: broadcastable<integer>) = take(x..x+10, 2)` maps over the list
  // `[k, 2k]`: each cell is a
  // `Take` view, listed after the `await` of the broadcast. (A range cell is
  // not listed, so the cell is a `Take`, not a range.)
  test('a broadcast in the term of a sum', async () => {
    const ce = withDelay();
    ce.assign(
      'r',
      ce.box([
        'Function',
        ['Take', ['Range', 'x', ['Add', 'x', 10]], 2],
        ['Typed', 'x', "'broadcastable<integer>'"],
      ])
    );
    const sum = (last: MathJsonExpression): MathJsonExpression => [
      'Sum',
      ['List', ['r', ['List', 'k', ['Multiply', 2, 'k']]], last],
      ['Limits', 'k', 1, 3],
    ];
    const sync = ce.box(sum('k')).evaluate();
    expect(sync.json).toEqual([
      'List',
      ['List', ['List', 6, 9], ['List', 12, 15]],
      6,
    ]);
    expect((await ce.box(sum(['Delay', 'k'])).evaluateAsync()).json).toEqual(
      sync.json
    );
  });
});

describe('a tuple literal lists each finite lazy element', () => {
  test('a range element of a tuple stays a range', () => {
    expect(run('(1..3, 4)')).toBe('(1..3, 4)');
    const ce = new ComputeEngine();
    expect(ce.box(['Tuple', ['Range', 1, 3], 4]).evaluate().json).toEqual([
      'Tuple',
      ['Range', 1, 3],
      4,
    ]);
    // A `Take` element of a tuple is listed.
    expect(
      ce.box(['Tuple', ['Take', ['Range', 1, 10], 3], 4]).evaluate().json
    ).toEqual(['Tuple', ['List', 1, 2, 3], 4]);
  });

  test('an infinite element of a tuple stays lazy', () => {
    const ce = new ComputeEngine();
    expect(
      ce.box(['Tuple', ['Range', 1, 'PositiveInfinity'], 4]).evaluate().json
    ).toEqual(['Tuple', ['Range', 1, 'PositiveInfinity'], 4]);
  });
});

// The elements of `Repeat(v, n)` are those of the list literal of `n` copies
// of `v` (CE-3471).
describe('a repeat lists a finite lazy value', () => {
  test.each([
    ['repeat(map(x => x + 1, [1, 6]), 2)', '[[2,7],[2,7]]'],
    ['repeat([q + 1 for q in [1, 6]], 2)', '[[2,7],[2,7]]'],
    ['repeat(map(x => map(y => x * y, 1..2), 1..2), 1)', '[[[1,2],[2,4]]]'],
    ['repeat(1..3, 2)', '[1..3,1..3]'],
    ['setFrom(repeat(map(x => x + 1, [1, 6]), 2))', 'Set([2,7])'],
    [
      'arrayFrom(repeat(map(x => x + 1, [1, 6]), 2))',
      'arrayFrom([[2,7], [2,7]], "list<number>")',
    ],
    // A long or an infinite `Repeat` stays lazy, and its value is listed.
    ['repeat(map(x => x + 1, [1, 6]), 20000)', 'Repeat([2,7], 20000)'],
    [
      'let k = 1\nlet r = repeat(map(x => x + k, [1, 6]), 20000)\nk = 5\nr[1]',
      '[2,7]',
    ],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('under a numeric approximation', () => {
    const value = new ComputeEngine()
      .box(['Repeat', ['Map', 'Sqrt', ['List', 4, 9]], 2])
      .N();
    expect(value.json).toEqual(['List', ['List', 2, 3], ['List', 2, 3]]);
  });

  test('a value with no last element stays lazy', () => {
    const value = new ComputeEngine()
      .box(['Repeat', ['Map', 'Sqrt', ['Range', 1, 'PositiveInfinity']], 2])
      .evaluate();
    expect(isFunction(value) && value.ops.map((x) => x.operator)).toEqual([
      'Map',
      'Map',
    ]);
  });

  test('the copies of a value use the budget once', () => {
    // Two copies have more than the 10000 cells of the budget.
    const value = new ComputeEngine()
      .box(['Repeat', ['Map', 'Sqrt', ['Range', 1, 6000]], 2])
      .evaluate();
    expect(isFunction(value) && value.ops.map((x) => x.operator)).toEqual([
      'List',
      'List',
    ]);
  });

  test('an element that a filter cannot decide is left out', () => {
    const ce = new ComputeEngine();
    ce.declare('q', 'integer');
    const predicate: MathJsonExpression = [
      'Function',
      ['Greater', 'x', 'q'],
      'x',
    ];
    const filter: MathJsonExpression = ['Filter', ['List', 1, 2, 3], predicate];
    const literal = ce.box(['List', filter, filter]);
    const repeat = ce.box(['Repeat', filter, 2]);
    expect(repeat.evaluate().json).toEqual(['List', ['List'], ['List']]);
    expect(literal.evaluate().json).toEqual(['List', ['List'], ['List']]);
    ce.assign('q', 1);
    expect(repeat.evaluate().json).toEqual([
      'List',
      ['List', 2, 3],
      ['List', 2, 3],
    ]);
  });

  test('a symbol that holds a view with an effect is listed for each copy', () => {
    const evaluated = (json: MathJsonExpression): string => {
      const ce = new ComputeEngine();
      run(
        'let c = 0\nfunction bump(x: integer) scope -> integer { c = c + x; c }\n0',
        ce
      );
      ce.declare('m', { value: ce.box(['Map', 'bump', ['List', 1, 6]]) });
      return ce.box(json).evaluate().toString();
    };
    expect(evaluated(['List', 'm', 'm'])).toBe('[[1,7],[8,14]]');
    expect(evaluated(['Repeat', 'm', 2])).toBe('[[1,7],[8,14]]');
    expect(evaluated(['ArrayFrom', ['Repeat', 'm', 2]])).toBe(
      'arrayFrom([[1,7], [8,14]], "list<number>")'
    );
  });

  test('a value whose walk misses elements stays a view', () => {
    const ce = new ComputeEngine();
    ce.declare('v', 'list<integer>');
    const value = ce
      .box([
        'Repeat',
        [
          'FlatMap',
          ['List', 1, 2],
          ['Function', ['Join', ['List', 'x'], 'v'], 'x'],
        ],
        2,
      ])
      .evaluate();
    expect(value.operator).toBe('List');
    expect(isFunction(value) && value.op1.operator).toBe('FlatMap');
  });
});

// A value that `Insert`, `ReplaceAt` or `Append` stores is an element of the
// new list, as in a list literal (CE-4547).
describe('a value stored in a copy of a list or a dictionary is listed', () => {
  test.each([
    ['insert([[1],[2]], 2, reverse(1..3))', '[[1],[3,2,1],[2]]'],
    ['replaceAt([[1],[2]], 2, reverse(1..3))', '[[1],[3,2,1]]'],
    ['replaceAt([[[1]],[[2]]], 2, 1, reverse(1..3))', '[[[1]],[[3,2,1]]]'],
    ['let xs = [[1],[2]]\nappend(xs, reverse(1..3))', '[[1],[2],[3,2,1]]'],
    [
      'let xs = [[1]]\nappend(xs, reverse(1..2), 5, map(x => x + 1, 1..2))',
      '[[1],[2,1],5,[2,3]]',
    ],
    ['replaceAt({a: 1}, "b", reverse(1..3))', '{"a" -> 1, "b" -> [3,2,1]}'],
    ['replaceAt({a: 1}, "a", reverse(1..3))', '{"a" -> [3,2,1]}'],
    // A source that is a view can hold views, which are listed too.
    ['insert(map(k => reverse(1..k), 1..2), 1, [0])', '[[0],[1],[2,1]]'],
    ['replaceAt(map(k => reverse(1..k), 1..2), 1, [0])', '[[0],[2,1]]'],
    ['deleteAt(map(k => reverse(1..k), 1..3), 1)', '[[2,1],[3,2,1]]'],
    [
      'replaceAt([[1],[2]], [1, 2], map(k => reverse(1..k), 1..2))',
      '[[1],[2,1]]',
    ],
    // A range stays a range, and an endless view stays a view.
    ['insert([[1]], 1, 1..3)', '[1..3,[1]]'],
    ['let xs = [[1]]\nappend(xs, 1..3)', '[[1],1..3]'],
    [
      'insert([[1]], 1, map(x => x + 1, 1..oo))',
      '[Map((x) => x + 1, 1..oo),[1]]',
    ],
    // The stored value does not read a variable again.
    [
      'let k = 1\nlet xs = [[0]]\nlet r = [append(xs, map(x => x + k, 1..2))]\nk = 5\nr',
      '[[[0],[2,3]]]',
    ],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  const quarters: MathJsonExpression = [
    'Map',
    ['Function', ['Divide', 'x', 4], 'x'],
    ['List', 1, 2],
  ];
  const calls: MathJsonExpression[] = [
    ['Insert', 'xs', 2, quarters],
    ['ReplaceAt', 'xs', 2, quarters],
    ['Append', ['Take', 'xs', 1], quarters],
    ['Append', 'xs', quarters],
  ];

  test('under a numeric approximation, and on the asynchronous route', async () => {
    const ce = new ComputeEngine();
    ce.assign('xs', ce.box(['List', ['List', 1], ['List', 2]]));
    const read = (x: { toString(): string }) => x.toString();
    expect(calls.map((x) => read(ce.box(x).N()))).toEqual([
      '[[1],[0.25,0.5],[2]]',
      '[[1],[0.25,0.5]]',
      '[[1],[0.25,0.5]]',
      '[[1],[2],[0.25,0.5]]',
    ]);
    const values: string[] = [];
    for (const x of calls) values.push(read(await ce.box(x).evaluateAsync()));
    expect(values).toEqual([
      '[[1],[1/4,1/2],[2]]',
      '[[1],[1/4,1/2]]',
      '[[1],[1/4,1/2]]',
      '[[1],[2],[1/4,1/2]]',
    ]);
  });

  test('the rows of a write at several positions', () => {
    const ce = new ComputeEngine();
    const write = (count: number): MathJsonExpression => [
      'ReplaceAt',
      ['List', ['List', 1], ['List', 2]],
      ['List', 1, 2],
      [
        'Map',
        [
          'Function',
          ['Map', ['Function', ['Divide', 'x', 'k'], 'x'], ['Range', 1, count]],
          'k',
        ],
        ['List', 2, 4],
      ],
    ];
    expect(ce.box(write(2)).evaluate().toString()).toBe('[[1/2,1],[1/4,1/2]]');
    expect(ce.box(write(2)).N().toString()).toBe('[[0.5,1],[0.25,0.5]]');
    // The rows share one budget of 10000 elements, as in a list literal.
    const long = ce.box(write(6000)).evaluate();
    expect(isFunction(long) && long.ops.map((x) => x.operator)).toEqual([
      'List',
      'Map',
    ]);
  });

  test('the rows of a view that is too long to list are listed', () => {
    // The bound of the filter is over the budget, so the outer `map`, which has
    // an effect, stays a view. It has two rows.
    const source = `let n = 0
function row(k) scope { n = n + 1; reverse(1..k) }
replaceAt([[1],[2]], [1, 2], map(row, filter(1..10001, k => k <= 2)))`;
    expect(run(source)).toBe('[[1],[2,1]]');
  });

  test.each([
    ['a position outside the list', '[1, 7]', '[1, 2]'],
    ['a replacement of another length', '[1]', '[1, 2]'],
  ])('a refused write computes no cell: %s', (_name, positions, rows) => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      `let n = 0
function t(k) scope { n = n + 1; n }
replaceAt([[1],[2]], ${positions}, map(k => map(t, [k]), ${rows}))`,
      { parseLatex: (latex: string) => ce.parse(latex).json }
    );
    expect(value.operator).toBe('Error');
    expect(run('n', ce)).toBe('0');
  });

  test('a call that does not write its value does not compute it', () => {
    const ce = new ComputeEngine();
    const source = `let n = 0
function t(k) scope { n = n + 1; n }
insert([[0]], 7, map(t, [1, 2]))
n`;
    expect(run(source, ce)).toBe('0');
  });

  test('a user definition of `Append` keeps its operands', () => {
    const ce = new ComputeEngine();
    ce.declare('Append', { signature: '(any, any) -> any' });
    const value = ce
      .box(['Append', ['List', 1], ['Reverse', ['Range', 1, 3]]])
      .evaluate();
    expect(value.json).toEqual([
      'Append',
      ['List', 1],
      ['Reverse', ['Range', 1, 3]],
    ]);
  });
});

//
// The result of an eager broadcast is a value too: each cell that a user
// function with a `broadcastable<T>` parameter answers with a finite lazy collection is listed, within one
// budget of `ce.maxCollectionSize` elements for the whole result
// (`listedBroadcastCells` in
// `src/compute-engine/boxed-expression/listed-element.ts`).
//
describe('a broadcast lists each finite lazy cell', () => {
  /** `k(x: broadcastable<integer>) = Take(Range(1, 10), x)`, a function
   * that maps over a list and answers a lazy
   * collection that is listed. */
  function withTakeFunction(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.assign(
      'k',
      ce.box([
        'Function',
        ['Take', ['Range', 1, 10], 'x'],
        ['Typed', 'x', "'broadcastable<integer>'"],
      ])
    );
    return ce;
  }

  /** `k(x: broadcastable<integer>) = Range(1, x)`, a function that answers
   * a range. A range cell is
   * not listed. */
  function withRangeFunction(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.assign(
      'k',
      ce.box([
        'Function',
        ['Range', 1, 'x'],
        ['Typed', 'x', "'broadcastable<integer>'"],
      ])
    );
    return ce;
  }

  test('a user function that answers a comprehension', () => {
    expect(
      run('f(s: broadcastable<integer>) = [q + 1 for q in [1, 2]]\nf([0, 1])')
    ).toBe('[[2,3],[2,3]]');
  });

  test('a user function that answers a range: each cell stays a range', () => {
    expect(run('g(s: broadcastable<integer>) = 1..s\ng([2, 3])')).toBe(
      '[1..2,1..3]'
    );
    const ce = withRangeFunction();
    expect(ce.box(['k', ['List', 2, 3]]).evaluate().json).toEqual([
      'List',
      ['Range', 1, 2],
      ['Range', 1, 3],
    ]);
  });

  test('a user function that answers a `take`: each cell is listed', () => {
    expect(
      run('g(s: broadcastable<integer>) = take(1..10, s)\ng([2, 3])')
    ).toBe('[[1,2],[1,2,3]]');
    const ce = withTakeFunction();
    expect(ce.box(['k', ['List', 2, 3]]).evaluate().json).toEqual([
      'List',
      ['List', 1, 2],
      ['List', 1, 2, 3],
    ]);
  });

  test('`Apply` of a function literal over a list', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box([
          'Apply',
          [
            'Function',
            ['Take', ['Range', 1, 10], 'x'],
            ['Typed', 'x', "'broadcastable<integer>'"],
          ],
          ['List', 2, 3],
        ])
        .evaluate().json
    ).toEqual(['List', ['List', 1, 2], ['List', 1, 2, 3]]);
    // A range cell stays a range.
    expect(
      ce
        .box([
          'Apply',
          [
            'Function',
            ['Range', 1, 'x'],
            ['Typed', 'x', "'broadcastable<integer>'"],
          ],
          ['List', 2, 3],
        ])
        .evaluate().json
    ).toEqual(['List', ['Range', 1, 2], ['Range', 1, 3]]);
  });

  test('a numeric approximation approximates the listed cells', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'h',
      ce.box([
        'Function',
        ['Map', ['Function', ['Divide', 'y', 4], 'y'], ['Range', 1, 'x']],
        ['Typed', 'x', "'broadcastable<integer>'"],
      ])
    );
    expect(ce.box(['h', ['List', 1, 2]]).N().json).toEqual([
      'List',
      ['List', 0.25],
      ['List', 0.25, 0.5],
    ]);
  });

  test('`evaluateAsync` of a broadcast', async () => {
    const ce = withTakeFunction();
    const value = await ce.box(['k', ['List', 2, 3]]).evaluateAsync();
    expect(value.json).toEqual(['List', ['List', 1, 2], ['List', 1, 2, 3]]);
    // A range cell stays a range on the asynchronous route too.
    const ranges = await withRangeFunction()
      .box(['k', ['List', 2, 3]])
      .evaluateAsync();
    expect(ranges.json).toEqual(['List', ['Range', 1, 2], ['Range', 1, 3]]);
  });

  test('a cell above the budget stays lazy', () => {
    const ce = withTakeFunction();
    ce.maxCollectionSize = 3;
    // The first cell uses 2 of 3 elements; the second one, 3 more, stays a
    // `Take` view.
    expect(
      ce
        .box(['k', ['List', 2, 3]])
        .evaluate()
        .toString()
    ).toBe('[[1,2],Take(Range(1, 10), 3)]');
  });
});

//
// A function with a parameter declared `broadcastable<integer>` maps over
// the cells of a list argument, and the result is a list of cells. A list
// literal lists its finite lazy elements, so the list of cells does too. A
// range cell is not listed: it stays a range. No function maps over a
// tuple, so a tuple argument is refused.
//
describe('a map over the cells of a list lists each finite lazy cell', () => {
  /** Define `g` through Epsil, with `source` as the definition. */
  function withMappedFunction(source: string): ComputeEngine {
    const ce = new ComputeEngine();
    const parseLatex = (latex: string): MathJsonExpression =>
      ce.parse(latex).json;
    const result = executeEpsil(ce, source, { parseLatex });
    expect(result.diagnostics).toEqual([]);
    return ce;
  }

  test('a function that answers a range, over a list: each cell stays a range', () => {
    expect(run('g(u: broadcastable<integer>) = 1..u\ng([2, 3])')).toBe(
      '[1..2,1..3]'
    );
    const ce = withMappedFunction('g(u: broadcastable<integer>) = 1..u');
    expect(ce.box(['g', ['List', 2, 3]]).evaluate().json).toEqual([
      'List',
      ['Range', 1, 2, 1],
      ['Range', 1, 3, 1],
    ]);
  });

  test('a function that answers a `take`, over a list: each cell is listed', () => {
    expect(
      run('g(u: broadcastable<integer>) = take(1..10, u)\ng([2, 3])')
    ).toBe('[[1,2],[1,2,3]]');
    const ce = withMappedFunction(
      'g(u: broadcastable<integer>) = take(1..10, u)'
    );
    expect(ce.box(['g', ['List', 2, 3]]).evaluate().json).toEqual([
      'List',
      ['List', 1, 2],
      ['List', 1, 2, 3],
    ]);
  });

  test('`evaluateAsync` of a function that answers a `take`, over a list', async () => {
    const ce = withMappedFunction(
      'g(u: broadcastable<integer>) = take(1..10, u)'
    );
    const value = await ce.box(['g', ['List', 2, 3]]).evaluateAsync();
    expect(value.json).toEqual(['List', ['List', 1, 2], ['List', 1, 2, 3]]);
    // A range cell stays a range on the asynchronous route too.
    const ranges = await withMappedFunction(
      'g(u: broadcastable<integer>) = 1..u'
    )
      .box(['g', ['List', 2, 3]])
      .evaluateAsync();
    expect(ranges.json).toEqual([
      'List',
      ['Range', 1, 2, 1],
      ['Range', 1, 3, 1],
    ]);
  });

  test('a tuple argument is refused: no function maps over a tuple', () => {
    const ce = withMappedFunction('g(u: broadcastable<integer>) = 1..u');
    const call = ce.box(['g', ['Tuple', 2, 3]]);
    expect(call.isValid).toBe(false);
    expect(call.type.toString()).toBe('error');
    const value = call.evaluate();
    expect(value.operator).toBe('Error');
    expect(value.toString()).toMatch(/incompatible-type/);
  });
});

describe('a spread of a view with an asynchronous-only callback keeps the view', () => {
  // The spread snapshot walks its operand synchronously, as the listing of
  // an element does, so a view whose callback applies an operator that has
  // only an `evaluateAsync` handler would store the applications
  // unevaluated. The literal keeps the view instead.
  test('by name and by lambda', () => {
    const ce = new ComputeEngine();
    ce.declare('AsyncOnly', {
      signature: '(number) -> number',
      evaluateAsync: async ([x]) => ce.number(x.re * 10),
    });
    const byName = ce
      .box(['List', ['Spread', ['Map', 'AsyncOnly', ['List', 1, 2]]]])
      .evaluate();
    expect(byName.operator).not.toBe('List');
    const byLambda = ce
      .box([
        'List',
        [
          'Spread',
          ['Map', ['Function', ['AsyncOnly', 'x'], 'x'], ['List', 1, 2]],
        ],
      ])
      .evaluate();
    expect(byLambda.operator).not.toBe('List');
  });
});
