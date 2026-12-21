/**
 * How a pipe gives the piped value to a stage that is a function literal or
 * the name of a function (`pipeRoute()` in `library/core.ts`;
 * `src/epsil/docs/operators.md`, "Pipe"):
 *
 * 1. a parameter that takes the piped value as one value receives it whole;
 * 2. otherwise the stage is applied to each element of a list or a range
 *    whose elements fit the parameter: a predicate filters, any other
 *    function maps;
 * 3. otherwise the stage is called with the piped value.
 *
 * A stage written as a call (`map(f)`, `filter(f)`, `f(_)`) is that call.
 */

import { compile } from '../../../src/compile';
import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

/** The value of the Epsil program `source`, as text. */
function value(source: string): string {
  const result = executeEpsil(new ComputeEngine(), source);
  expect(result.diagnostics).toEqual([]);
  return result.value.toString();
}

describe('a predicate of one element filters', () => {
  test.each([
    ['[1, 2, 3, 4] |> x => x > 2', '[3,4]'],
    ['[1, 2, 3, 4] |> _ > 2', '[3,4]'],
    ['[1, 2, 3, 4] |> (x: integer) => x > 2', '[3,4]'],
    ['[1, 2, 3, 4] |> (x: broadcastable<integer>) => x > 2', '[3,4]'],
    ['1..10 |> (x: integer) => x % 2 == 0', '[2,4,6,8,10]'],
    ['["a", "bb", "ccc"] |> (s: string) => length(s) > 1', '["bb","ccc"]'],
    ['[(1, 2), (4, 3)] |> ((p, q)) => p < q', '[(1, 2)]'],
    ['[] |> x => x > 2', '[]'],
  ])('%s', (source, expected) => expect(value(source)).toBe(expected));

  test('the name of a library predicate', () => {
    expect(value('1..20 |> isPrime')).toBe('[2,3,5,7,11,13,17,19]');
    expect(value('[1, 2, 3, 4] |> isEven')).toBe('[2,4]');
  });

  test('the name of a user function', () => {
    expect(
      value('function big(n: integer) { n > 2 }\n[1, 2, 3, 4] |> big')
    ).toBe('[3,4]');
    expect(value('let p = x => x > 2\n[1, 2, 3, 4] |> p')).toBe('[3,4]');
  });

  test('a name that holds the name of a function', () => {
    expect(value('let q = isPrime\n1..10 |> q')).toBe('[2,3,5,7]');
    expect(
      value('function keep(p, xs) { xs |> p }\nkeep(isPrime, 1..10)')
    ).toBe('[2,3,5,7]');
    expect(
      value('function keep(p, xs) { xs |> p }\nkeep(n => n > 2, [1, 2, 3, 4])')
    ).toBe('[3,4]');
  });

  test('an infinite range stays lazy', () => {
    expect(value('1..oo |> isPrime |> take(5)')).toBe('[2,3,5,7,11]');
  });

  test('a list of booleans is filtered by a function of a boolean', () => {
    expect(value('[true, false] |> (b: boolean) => !b')).toBe('["False"]');
    // The result for one element is typed with the function that a name
    // holds, as with the function written in the pipe.
    expect(value('[true, false] |> b => b')).toBe('["True"]');
    expect(value('function pass(f) { [true, false] |> f }\npass(b => b)')).toBe(
      '["True"]'
    );
  });
});

describe('any other function of one element maps', () => {
  test.each([
    ['[1, 2, 3, 4] |> x => x^2', '[1,4,9,16]'],
    ['[1, 2, 3, 4] |> _^2', '[1,4,9,16]'],
    ['[1, 2, 3, 4] |> (x: integer) => x^2', '[1,4,9,16]'],
    ['[1, 2, 3, 4] |> x => (x, x)', '[(1, 1),(2, 2),(3, 3),(4, 4)]'],
    ['[1, 2, 3, 4] |> x => 5', '[5,5,5,5]'],
    ['["a", "bb", "ccc"] |> (s: string) => length(s)', '[1,2,3]'],
    ['[(1, 2), (3, 4)] |> ((p, q)) => p + q', '[3,7]'],
    // One rank: each row is an element, and `x^2` squares its numbers.
    ['[[1, 2], [3, 4]] |> x => x^2', '[[1,4],[9,16]]'],
    // The result for one row is a list of booleans, not a boolean.
    ['[[1, 2], [3]] |> x => x > 1', '[["False","True"],["True"]]'],
    // A list of lists of integers is not a `list<integer>`; each row is.
    ['[[1, 2], [3]] |> (l: list<integer>) => length(l)', '[2,1]'],
  ])('%s', (source, expected) => expect(value(source)).toBe(expected));

  test('the name of a function', () => {
    expect(value('[1, 4, 9] |> sqrt')).toBe('[1,2,3]');
    expect(value('function sq(n: integer) { n * n }\n[1, 2, 3, 4] |> sq')).toBe(
      '[1,4,9,16]'
    );
    expect(value('function sq(n) { n * n }\n[1, 2, 3, 4] |> sq')).toBe(
      '[1,4,9,16]'
    );
  });

  test('a chain: filter, map, then the whole list', () => {
    expect(value('1..10 |> n => n % 2 == 0 |> n => n^2 |> sum')).toBe('220');
  });
});

describe('a function that takes the piped value as one value is called with it', () => {
  test.each([
    ['[1, 2, 3, 4] |> sum', '10'],
    ['[3, 1, 2] |> sort', '[1,2,3]'],
    ['[1, 2, 3, 4] |> l => length(l)', '4'],
    ['[1, 2, 3, 4] |> (l: list<integer>) => length(l)', '4'],
    ['[1, 2, 3, 4] |> x => sum(x) > 3', '"True"'],
    ['[3, 1, 2] |> (l: list) => (l, l)', '([3,1,2], [3,1,2])'],
    ['[[1, 2], []] |> isEmpty', '"False"'],
    ['[[1, 2], [3, 4]] |> (m: matrix) => m^2', '[[7,10],[15,22]]'],
    // Not a list: a number, a string and a tuple are one value.
    ['4 |> x => x > 2', '"True"'],
    ['"abc" |> x => x == "abc"', '"True"'],
    ['(3, 4) |> p => p[1] + p[2]', '7'],
  ])('%s', (source, expected) => expect(value(source)).toBe(expected));

  test('elements that cannot fit the parameter leave the error of the call', () => {
    const ce = new ComputeEngine();
    const integerStage = [
      'Function',
      ['Greater', 'x', 1],
      ['Typed', 'x', { str: 'integer' }],
    ];
    for (const pipe of [
      ['Pipe', ['Tuple', 1, 2, 3], integerStage],
      ['Pipe', ['List', { str: 'a' }, { str: 'b' }], 'IsPrime'],
    ])
      expect(
        ce
          .box(pipe as never)
          .evaluate()
          .toString()
      ).toContain('incompatible-type');
    // The static check of an Epsil program reports the call.
    for (const source of [
      '(1, 2, 3) |> (x: integer) => x > 1',
      '["a", "b"] |> isPrime',
    ])
      expect(
        executeEpsil(new ComputeEngine(), source).diagnostics.map((d) => d.code)
      ).toEqual(['incompatible-type']);
  });
});

describe('a stage written as a call is that call', () => {
  test.each([
    ['1..5 |> map(isPrime)', '["False","True","True","False","True"]'],
    ['1..5 |> filter(isPrime)', '[2,3,5]'],
    ['1..5 |> isPrime(_)', '["False","True","True","False","True"]'],
    ['[3, 1, 2] |> (l => (l, l))(_)', '([3,1,2], [3,1,2])'],
    ['[1, 2, 3, 4] |> map(x => x > 2)', '["False","False","True","True"]'],
  ])('%s', (source, expected) => expect(value(source)).toBe(expected));
});

describe('the value decides when the static types do not', () => {
  test('a parameter with no declared type', () => {
    const f = 'function f(xs) { xs |> x => x > 2 }\n';
    expect(value(`${f}f([1, 2, 3, 4])`)).toBe('[3,4]');
    expect(value(`${f}f(5)`)).toBe('"True"');
  });

  test('the piped value is evaluated once', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('Source', {
      signature: '() -> unknown',
      evaluate: (_ops, { engine }) => {
        calls += 1;
        return engine.box(['List', 1, 2, 3, 4]);
      },
    });
    const pipe = ce.box([
      'Pipe',
      ['Source'],
      ['Function', ['Greater', 'x', 2], 'x'],
    ]);
    // A call of no known type can give a list: the pipe is not typed as
    // the call of the stage with one value (a `boolean`).
    expect(pipe.type.toString()).toBe('unknown');
    expect(pipe.evaluate().toString()).toBe('[3,4]');
    expect(calls).toBe(1);
  });

  test('elements that can fit the parameter are given to the stage', () => {
    // A real can be an integer, and an integer can be positive: an element
    // is accepted unless its type is proved not to fit, as the argument of
    // a call is, and the stage reports one that does not fit in its place.
    const ce = new ComputeEngine();
    ce.declare('R', 'list<real>');
    const pipe = ce.box([
      'Pipe',
      'R',
      ['Function', ['Greater', 'n', 1], ['Typed', 'n', { str: 'integer' }]],
    ]);
    expect(pipe.type.toString()).toBe('list<real>');
    ce.assign('R', ce.box(['List', 1, 2, 3]));
    expect(pipe.evaluate().toString()).toBe('[2,3]');
    ce.assign('R', ce.box(['List', 1.5, 2]));
    expect(pipe.evaluate().toString()).toBe(
      '[Error(ErrorCode("incompatible-type", "integer", "1.5"), 1.5),2]'
    );
    expect(value('[1, 2, 3] |> (n: integer<0..>) => n + 1')).toBe('[2,3,4]');
    expect(value('[1, "a"] |> (x: integer) => x + 1')).toBe(
      '[2,Error(ErrorCode("incompatible-type", "integer", "string"), "a")]'
    );
  });

  test('a broadcastable predicate and elements that can fit', () => {
    const ce = new ComputeEngine();
    ce.declare('R', 'list<real>');
    ce.declare('g', {
      signature: '(broadcastable<integer>) -> boolean',
      evaluate: ([n], { engine }) => (n.re > 1 ? engine.True : engine.False),
    });
    const pipe = ce.box(['Pipe', 'R', 'g']);
    expect(pipe.type.toString()).toBe('list<real>');
    ce.assign('R', ce.box(['List', 1, 2, 3]));
    expect(pipe.evaluate().toString()).toBe('[2,3]');
    // The predicate reports the element that does not fit.
    ce.assign('R', ce.box(['List', 1.5, 2]));
    expect(pipe.evaluate().toString()).toMatch(
      /^\[Error\(ErrorCode\("incompatible-type", "broadcastable<integer>", .*,2\]$/
    );
  });

  test('a name read outside the scope of its binding keeps its route', async () => {
    // The pipe keeps the `f` of the popped scope, and the `Filter` that it
    // evaluates reads that `f`: the value is the value in that scope.
    const ce = new ComputeEngine();
    ce.declare('f', {
      signature: '(real) -> real',
      evaluate: ([x]) => x.mul(10),
    });
    ce.pushScope();
    ce.declare('f', {
      signature: '(real) -> boolean',
      evaluate: ([x], { engine }) => (x.re > 0 ? engine.True : engine.False),
    });
    const pipe = ce.box(['Pipe', ['List', -1, 2], 'f']);
    expect(pipe.evaluate().toString()).toBe('[2]');
    ce.popScope();
    expect(pipe.evaluate().toString()).toBe('[2]');
    expect((await pipe.evaluateAsync()).toString()).toBe('[2]');
    // The borrowed scope is popped: `f` reads the definition of this scope.
    expect(ce.box(['f', 3]).evaluate().toString()).toBe('30');
    // A pipe boxed here reads the `f` of this scope.
    expect(
      ce
        .box(['Pipe', ['List', -1, 2], 'f'])
        .evaluate()
        .toString()
    ).toBe('[-10,20]');
  });

  test('a user function named Map or Filter maps or filters', async () => {
    // The pipe builds the call of the library `Map` or `Filter`: a name
    // read in the current scope would be the user function.
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('Map', {
      signature: '(real) -> real',
      evaluate: ([x]) => x.mul(10),
    });
    ce.declare('Filter', {
      signature: '(real) -> boolean',
      evaluate: ([x], { engine }) => (x.re > 0 ? engine.True : engine.False),
    });
    const map = ce.box(['Pipe', ['List', -1, 2], 'Map']);
    const filter = ce.box(['Pipe', ['List', -1, 2], 'Filter']);
    expect(map.evaluate().toString()).toBe('[-10,20]');
    expect(filter.evaluate().toString()).toBe('[2]');
    // The user function is still called by its name.
    expect(ce.box(['Map', 3]).evaluate().toString()).toBe('30');
    ce.popScope();
    // Out of its scope, the pipe lends the name its binding.
    expect(map.evaluate().toString()).toBe('[-10,20]');
    expect((await map.evaluateAsync()).toString()).toBe('[-10,20]');
    expect(filter.evaluate().toString()).toBe('[2]');
    // The library `Map` is not changed.
    expect(
      ce
        .box(['Map', ['Function', ['Multiply', 'x', 2], 'x'], ['List', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('[2,4]');
  });

  test('a name read outside the scope of its binding awaits the piped value', async () => {
    // `evaluateAsync` awaits the piped value before it lends `f` its
    // binding: `FetchRows` has only an `evaluateAsync` handler.
    const ce = new ComputeEngine();
    ce.declare('FetchRows', {
      signature: '() -> list<real>',
      evaluateAsync: async (_ops, { engine }) => engine.box(['List', -1, 2]),
    });
    ce.declare('f', {
      signature: '(real) -> real',
      evaluate: ([x]) => x.mul(10),
    });
    ce.pushScope();
    ce.declare('f', {
      signature: '(real) -> boolean',
      evaluate: ([x], { engine }) => (x.re > 0 ? engine.True : engine.False),
    });
    const pipe = ce.box(['Pipe', ['FetchRows'], 'f']);
    ce.popScope();
    expect(
      (await pipe.evaluateAsync({ materialization: false })).toString()
    ).toBe('[2]');
  });

  test('a name read outside the scope of its binding reads exact elements under N', async () => {
    // The awaited piped value is exact: `1 - 10^-400` is less than 1, and
    // a value rounded before the predicate reads it would be 1.
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('f', {
      signature: '(real) -> boolean',
      evaluate: ([x], { engine }) => (x.isLess(1) ? engine.True : engine.False),
    });
    const pipe = ce.box([
      'Pipe',
      ['List', ['Subtract', 1, ['Power', 10, -400]], 2],
      'f',
    ]);
    const inScope = (
      await pipe.evaluateAsync({ numericApproximation: true })
    ).toString();
    ce.popScope();
    const value = await pipe.evaluateAsync({ numericApproximation: true });
    expect(value.nops).toBe(1);
    expect(value.toString()).toBe(inScope);
  });

  test('a stage named Filter, read outside its scope, does not take the head of the call', () => {
    // The `Filter` that the pipe builds is the library operator, also where
    // the stage, lent its binding, is a user function named `Filter`.
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('Filter', {
      signature: '(real) -> boolean',
      evaluate: ([x], { engine }) => (x.re > 0 ? engine.True : engine.False),
    });
    const pipe = ce.box(['Pipe', ['List', -1, 2], 'Filter']);
    ce.popScope();
    expect(pipe.evaluate().toString()).toBe('[2]');
  });

  test('a name read outside the scope of its binding maps', () => {
    const ce = new ComputeEngine();
    ce.declare('g', {
      signature: '(real) -> boolean',
      evaluate: ([x], { engine }) => (x.re > 0 ? engine.True : engine.False),
    });
    ce.pushScope();
    ce.declare('g', {
      signature: '(real) -> real',
      evaluate: ([x]) => x.mul(10),
    });
    const pipe = ce.box(['Pipe', ['List', -1, 2], 'g']);
    ce.popScope();
    expect(pipe.evaluate().toString()).toBe('[-10,20]');
    expect(pipe.N().toString()).toBe('[-10,20]');
  });

  test('a free symbol is one value', () => {
    const ce = new ComputeEngine();
    const pipe = ce.box(['Pipe', 'a', ['Function', ['Power', 'x', 2], 'x']]);
    expect(pipe.evaluate().toString()).toBe('a^2');
  });

  test('evaluateAsync gives the value of evaluate', async () => {
    const ce = new ComputeEngine();
    for (const stage of [
      ['Function', ['Greater', 'x', 2], 'x'],
      ['Function', ['Power', 'x', 2], 'x'],
      'IsPrime',
      'Sum',
    ]) {
      const pipe = ce.box(['Pipe', ['List', 1, 2, 3, 4], stage] as never);
      const value = await pipe.evaluateAsync();
      expect(value.toString()).toBe(pipe.evaluate().toString());
    }
  });
});

describe('the static type of the pipe holds its value', () => {
  const ce = new ComputeEngine();
  ce.declare('I', 'list<integer>');
  ce.declare('XS', 'list<list<integer>>');
  ce.declare('U', 'list<any>');
  ce.assign('I', ce.box(['List', 1, 2, 3, 4]));
  ce.assign('XS', ce.box(['List', ['List', 1, 2], ['List', 3]]));
  ce.assign('U', ce.box(['List', 1, 2, 3]));
  const typed = (name: string, type: string) => ['Typed', name, { str: type }];

  test.each([
    [
      'filter',
      ['Pipe', 'I', ['Function', ['Greater', 'x', 2], 'x']],
      'list<integer>',
    ],
    ['filter, a library name', ['Pipe', 'I', 'IsPrime'], 'list<integer>'],
    [
      'map',
      ['Pipe', 'I', ['Function', ['Tuple', 'x', 'x'], 'x']],
      'list<tuple<integer, integer>>',
    ],
    [
      'map of rows',
      [
        'Pipe',
        'XS',
        ['Function', ['Length', 'l'], typed('l', 'list<integer>')],
      ],
      'list<integer | signed_infinity>',
    ],
    [
      'whole',
      ['Pipe', 'I', ['Function', ['Length', 'l'], 'l']],
      'integer | signed_infinity',
    ],
    ['whole, a library name', ['Pipe', 'I', 'Sum'], 'integer'],
    ['broadcast', ['Pipe', 'I', 'Negate'], 'list<integer>'],
    // The elements of a `list<any>` can be numbers or lists: `x > 2` is a
    // boolean or a list of booleans, so the types do not decide.
    [
      'undecided',
      ['Pipe', 'U', ['Function', ['Greater', 'x', 2], 'x']],
      'unknown',
    ],
  ])('%s', (_name, json, expected) => {
    const pipe = ce.box(json as never);
    expect(pipe.type.toString()).toBe(expected);
    expect(pipe.evaluate().type.matches(pipe.type)).toBe(true);
  });

  test('a piped value of unknown type is read as one value', () => {
    const engine = new ComputeEngine();
    expect(engine.box(['Pipe', 'x', 'Sin']).type.toString()).toBe('number');
  });
});

describe('compiled code takes the route of the interpreter', () => {
  const ce = new ComputeEngine();
  ce.declare('I', 'list<integer>');
  ce.declare('U', 'list<any>');
  const IR = { profile: 'ir', fallback: false } as const;
  const run = (json: unknown, point: object): unknown =>
    (
      compile(ce.box(json as never), IR as never) as unknown as {
        run: (point: object) => unknown;
      }
    ).run(point);

  test.each([
    ['filter', ['Pipe', 'I', ['Function', ['Greater', 'k', 2], 'k']], [3, 4]],
    ['filter, a library name', ['Pipe', 'I', 'IsPrime'], [2, 3]],
    ['map', ['Pipe', 'I', ['Function', ['Power', 'k', 2], 'k']], [1, 4, 9, 16]],
    ['whole', ['Pipe', 'I', 'Sum'], 10],
    [
      'a chain',
      [
        'Pipe',
        ['Pipe', 'I', ['Function', ['Equal', ['Mod', 'k', 2], 0], 'k']],
        ['Function', ['Power', 'k', 2], 'k'],
      ],
      [4, 16],
    ],
  ])('%s', (_name, json, expected) => {
    expect(run(json, { I: [1, 2, 3, 4] })).toEqual(expected);
  });

  test('declines when the static types do not decide', () => {
    expect(() =>
      compile(
        ce.box(['Pipe', 'U', ['Function', ['Greater', 'k', 2], 'k']]),
        IR as never
      )
    ).toThrow(/the static types do not decide/);
  });

  test('a union of list types: the route that each member selects', () => {
    // The type of the digits of an integer of unknown type.
    ce.declare('W', 'list<integer> | list<list<any>>');
    const type = (body: unknown) =>
      ce
        .box(['Pipe', 'W', ['Function', body, 'k']] as never)
        .type.toString();
    // A map of the integers and of the lists.
    expect(type(['Power', 'k', 2])).toMatch(/^list</);
    // A filter of the integers, and a map of the lists.
    expect(type(['Greater', 'k', 2])).toBe('unknown');
  });

  test('elements that can fit the parameter are filtered', () => {
    ce.declare('R', 'list<real>');
    const pipe = [
      'Pipe',
      'R',
      ['Function', ['Greater', 'k', 2], ['Typed', 'k', { str: 'integer' }]],
    ];
    expect(run(pipe, { R: [1, 3, 4] })).toEqual([3, 4]);
  });
});
