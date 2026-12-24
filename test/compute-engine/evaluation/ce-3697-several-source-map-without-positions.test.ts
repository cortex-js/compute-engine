/**
 * CE-3697: a `Map` with several sources pairs their elements by position
 * (`Map(f, xs, ys) = [f(x1, y1), f(x2, y2), …]`). A source without
 * positions (a dictionary, a set) was admitted, and the `Map` was typed
 * `indexed_collection<…>`, so a read by position of it found no element:
 * `take(map((k, v) => v, d, d), 1)` gave `[]`, with no error. Such a source
 * is now refused with the `incompatible-type` error, as `Zip` refuses it.
 */
import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil/execute-epsil.js';

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

const D = 'let d = {a: 1, b: 6, e: 8}\n';
const S = 'let s = set(1, 2, 3)\n';

const refused = (type: string, operand: string) =>
  `Error(ErrorCode("incompatible-type", "indexed_collection", "${type}"), ${operand})`;

describe('A MAP WITH SEVERAL SOURCES, ONE WITHOUT POSITIONS', () => {
  test('the witness', () => {
    expect(run(D + 'take(map((k, v) => v, d, d), 1)')).toBe(
      `Take(Map((k, v) => v, ${refused('dictionary<number>', 'd')}, ${refused('dictionary<number>', 'd')}), 1)`
    );
  });

  test('the witness is reported at the dictionary, as by zip', () => {
    const engine = new ComputeEngine();
    const { diagnostics } = executeEpsil(
      engine,
      D + 'take(map((k, v) => v, d, d), 1)'
    );
    const zip = executeEpsil(new ComputeEngine(), D + 'zip(d, [1, 2, 3])');
    const text =
      'expected `indexed_collection`, got `dictionary<number>` at `d`';
    expect(JSON.stringify(diagnostics[0].message)).toContain(text);
    expect(JSON.stringify(zip.diagnostics[0].message)).toContain(text);
  });

  test('a dictionary and a list', () => {
    expect(run(D + 'map((k, v) => v, d, [1, 2, 3])')).toBe(
      refused('dictionary<number>', 'd')
    );
  });

  test('a list and a set', () => {
    expect(run(S + 'map((a, b) => a + b, [1, 2, 3], s)')).toBe(
      refused('set<number>', 's')
    );
  });

  test('a record', () => {
    const ce = new ComputeEngine();
    ce.declare('rec', 'record{a: integer}');
    const m = ce.box(['Map', ['Function', 'b', 'a', 'b'], 'rec', ['List', 1]]);
    expect(m.isValid).toBe(false);
    expect(m.evaluate().toString()).toContain(
      'Error(ErrorCode("incompatible-type", "indexed_collection", "record{a: integer}")'
    );
  });

  test('a set literal', () => {
    const ce = new ComputeEngine();
    const m = ce.box([
      'Map',
      ['Function', 'b', 'a', 'b'],
      ['Set', 1, 2],
      ['List', 3, 4],
    ]);
    expect(m.isValid).toBe(false);
    expect(m.evaluate().toString()).toBe(refused('set<integer>', 'Set(1, 2)'));
  });
});

// CE-3895: the type of the source does not show that it has no positions, so
// the source is refused by its value. The `Map` read the set in the order that
// it stores its elements: the witness was `[2,4,6]`.
describe('A SET HELD BY A VARIABLE OF TYPE COLLECTION', () => {
  const C = 'let c: collection<integer> = set(1, 2, 3)\n';
  const M = 'map((a, b) => a + b, c, [1, 2, 3])';
  const ERROR = refused('set<integer>', 'Set(1, 2, 3)');

  test('the witness', () => {
    expect(run(C + M)).toBe(ERROR);
  });

  test('zip gives the same error', () => {
    expect(run(C + 'zip(c, [1, 2, 3])')).toBe(ERROR);
  });

  test('the first elements of the witness', () => {
    expect(run(C + `take(${M}, 2)`)).toBe(`Take(${ERROR}, 2)`);
  });

  test.each([
    'map((a, b) => a + b, [1, 2, 3], c)',
    'map((a, b, d) => a + b + d, [1, 2], [3, 4], c)',
    `length(${M})`,
    `(${M})[1]`,
    `listFrom(${M})`,
    `[x for x in ${M}]`,
    `1 + ${M}`,
    `function g(x) { map((a, b) => a + b, x, [1, 2, 3]) }\ng(c)`,
  ])('%s', (source) => {
    expect(run(C + source)).toBe(ERROR);
  });

  test('the error names the position of the set', () => {
    const { diagnostics } = executeEpsil(
      new ComputeEngine(),
      C + 'let m = map((a, b) => a + b, [1, 2, 3], c)\nm'
    );
    expect(JSON.stringify(diagnostics[0].message)).toContain(
      'in Map argument 3'
    );
  });

  test('a dictionary held by a variable of type any', () => {
    expect(
      run('let c: any = {a: 1, b: 2}\nmap((a, b) => b, c, [1, 2])')
    ).toContain('Error(ErrorCode("incompatible-type", "indexed_collection"');
  });

  test('a filter of the set', () => {
    expect(
      run(C + 'map((a, b) => a + b, filter(c, (x) => x > 1), [1, 2, 3])')
    ).toContain('Error(ErrorCode("incompatible-type", "indexed_collection"');
  });

  // The sum was 12, and the nested form, whose levels are walked as one
  // loop, was 15.
  test('a reader of the unevaluated map does not pair the elements', () => {
    expect(run(C + `sum(${M})`)).toBe('sum(Map((a, b) => a + b, c, [1,2,3]))');
    expect(run(C + `sum(map((x) => x + 1, ${M}))`)).toBe(
      'sum(Map((x) => x + 1, Map((a, b) => a + b, c, [1,2,3])))'
    );
  });

  test('the properties of the unevaluated map', async () => {
    const ce = new ComputeEngine();
    ce.declare('c', 'collection<integer>');
    ce.assign('c', ce.box(['Set', 1, 2, 3]));
    const add = ['Function', ['Add', 'a', 'b'], 'a', 'b'];
    const m = ce.box(['Map', add, 'c', ['List', 1, 2, 3]] as any);
    expect(m.isValid).toBe(true);
    expect(m.count).toBeUndefined();
    expect(m.isEmptyCollection).toBeUndefined();
    expect(m.isFiniteCollection).toBeUndefined();
    expect(m.isEnumerableCollection).toBe(false);
    expect([...m.each()]).toEqual([]);
    const outer = ce.box(['Map', ['Function', ['Add', 'x', 1], 'x'], m] as any);
    expect([...outer.each()]).toEqual([]);
    expect(m.N().toString()).toBe(ERROR);
    expect((await m.evaluateAsync()).toString()).toBe(ERROR);
    // The same expression has a value when the variable holds a list.
    ce.assign('c', ce.box(['List', 4, 5, 6]));
    expect(m.evaluate().toString()).toBe('[5,7,9]');
    expect([...outer.each()].map(String)).toEqual(['6', '8', '10']);
  });

  test('an asynchronous function', async () => {
    const ce = new ComputeEngine();
    ce.declare('c', 'collection<integer>');
    ce.assign('c', ce.box(['Set', 1, 2, 3]));
    ce.declare('Later', {
      signature: '(number) -> number',
      evaluateAsync: async ([x]) => x,
    });
    const later = ['Function', ['Later', ['Add', 'a', 'b']], 'a', 'b'];
    const m = ['Map', later, 'c', ['List', 1, 2, 3]];
    expect((await ce.box(m as any).evaluateAsync()).toString()).toBe(ERROR);
    expect((await ce.box(['Sum', m] as any).evaluateAsync()).operator).toBe(
      'Sum'
    );
  });

  test('a map over the set alone keeps its value', () => {
    expect(run(C + 'map((e) => e + 1, c)')).toBe('Set(2, 3, 4)');
  });
});

// CE-4281: an `Append` keeps the kind of the collection that it extends, and
// its type (`collection<integer>`) does not show that it has no positions.
describe('A SET WITH ONE MORE ELEMENT', () => {
  const C = 'let c: collection<integer> = set(3, 1, 2)\n';
  const M = 'map((a, b) => a + b, append(c, 4), [10, 20, 30])';
  const ERROR = refused('collection<integer>', 'Append(c, 4)');

  // The value was [11,22,33].
  test('the witness', () => {
    expect(
      run(`let c: collection<integer> = set(3, 1, 2)
map((a, b) => a + b, append(c, 4), [10, 20, 30])`)
    ).toBe(ERROR);
  });

  test('zip and take give the same error', () => {
    expect(run(C + 'zip(append(c, 4), [1, 2])')).toBe(ERROR);
    expect(run(C + 'take(append(c, 4), 2)')).toBe(ERROR);
  });

  // The values were 33 and 66. A sum stays unevaluated, as over `c` alone.
  test('a reader of the map', () => {
    expect(run(C + `max(${M})`)).toBe(ERROR);
    expect(run(C + `sum(${M})`)).toBe(
      'sum(Map((a, b) => a + b, Append(c, 4), [10,20,30]))'
    );
  });

  test.each([
    'append(append(c, 4), 5)',
    'append(filter(c, (x) => x > 1), 4)',
    'filter(append(c, 4), (x) => x > 1)',
    'join(append(c, 4), [7])',
  ])('a source that is the view %s', (view) => {
    const program = `map((a, b) => a + b, ${view}, [10, 20, 30])`;
    expect(run(C + program)).toMatch(
      /^Error\(ErrorCode\("incompatible-type", "indexed_collection"/
    );
    expect(run(C + `(${view})[1]`)).toMatch(
      /^Error\(ErrorCode\("incompatible-type"/
    );
  });

  test('the workaround, and the uses that read no position', () => {
    expect(
      run(C + 'map((a, b) => a + b, append(listFrom(c), 4), [10, 20, 30])')
    ).toBe('[11,22,33]');
    expect(run(C + 'length(append(c, 4))')).toBe('4');
    expect(run(C + 'map((x) => x + 1, append(c, 4))')).toBe('Set(2, 3, 4, 5)');
  });

  test('a list keeps its value, also with a set as the added element', () => {
    const L = 'let c: collection<integer> = [3, 1, 2]\n';
    expect(run(L + M)).toBe('[13,21,32]');
    expect(run(L + `sum(${M})`)).toBe('66');
    expect(run(L + '(append(c, 4))[4]')).toBe('4');
    expect(
      run(
        'let c: collection = [3, 1]\nmap((a, b) => b, append(c, set(1, 2)), [10, 20, 30])'
      )
    ).toBe('[10,20,30]');
  });

  test('the value follows the variable', () => {
    const ce = new ComputeEngine();
    ce.declare('c', 'collection<integer>');
    ce.assign('c', ce.box(['Set', 3, 1, 2]));
    const m = ce.box([
      'Map',
      ['Function', ['Add', 'a', 'b'], 'a', 'b'],
      ['Append', 'c', 4],
      ['List', 10, 20, 30],
    ]);
    expect(m.count).toBeUndefined();
    expect([...m.each()]).toEqual([]);
    expect(m.evaluate().toString()).toBe(ERROR);
    ce.assign('c', ce.box(['List', 3, 1, 2]));
    expect(m.evaluate().toString()).toBe('[13,21,32]');
  });
});

// CE-4083: the source is a call or an element read, so it is known to be a set
// only when it is evaluated. `Sum` walks the unevaluated `Map`, and the walk
// read the set in the order that it stores its elements.
describe('A SET GIVEN BY A CALL OR AN ELEMENT READ', () => {
  const T =
    'let t: list<collection<integer>> = [set(1, 2, 3), [4, 5]]\n' +
    'function g(n) -> collection<integer> { if n > 0 { set(1, 2, 3) } else { [4, 5] } }\n';
  const ERROR = refused('set<integer>', 'Set(1, 2, 3)');

  test('the witness', () => {
    expect(
      run(
        'let t: list<collection<integer>> = [set(1, 2, 3), [4, 5]]\nsum(map((a, b) => a + b, t[1], [1, 2, 3]))'
      )
    ).toBe(ERROR);
  });

  // The values were (6, 6) and 15.
  test('the witness with zip, and with a nested map', () => {
    expect(run(T + 'sum(zip(t[1], [1, 2, 3]))')).toBe(ERROR);
    expect(
      run(T + 'sum(map((x) => x + 1, map((a, b) => a + b, t[1], [1, 2, 3])))')
    ).toBe(ERROR);
  });

  describe.each(['t[1]', 'g(1)'])('%s', (source) => {
    const M = `map((a, b) => a + b, ${source}, [1, 2, 3])`;
    test.each([
      M,
      `sum(${M})`,
      `sum(map((a, b) => a + b, [1, 2, 3], ${source}))`,
      `sum(take(${M}, 2))`,
      `sum(filter(${M}, (x) => x > 2))`,
      `sum(join(${M}, [1]))`,
      `product(${M})`,
      `reduce(${M}, (a, b) => a + b, 0)`,
      `any(${M}, (x) => x > 5)`,
      `max(${M})`,
      `length(${M})`,
      `1 + ${M}`,
    ])('%s', (program) => {
      expect(run(T + program)).toBe(ERROR);
    });

    test('a filter of the set', () => {
      expect(
        run(
          T +
            `sum(map((a, b) => a + b, filter(${source}, (x) => x > 1), [1, 2, 3]))`
        )
      ).toContain('Error(ErrorCode("incompatible-type", "indexed_collection"');
    });
  });

  test.each([
    ['sum(map((a, b) => a + b, X, [1, 2, 3]))', '12'],
    ['sum(zip(X, [1, 2, 3]))', '(9, 3)'],
    ['sum(map((x) => x + 1, map((a, b) => a + b, X, [1, 2, 3])))', '14'],
    ['sum(map((a, b) => a + b, filter(X, (x) => x > 4), [1, 2]))', '6'],
    ['1 + map((a, b) => a + b, X, [1, 2, 3])', '[6,8]'],
  ])('a list has a value: %s', (program, value) => {
    expect(run(T + program.replace('X', 't[2]'))).toBe(value);
    expect(run(T + program.replace('X', 'g(0)'))).toBe(value);
  });

  describe.each([true, false])('a host function, pure: %s', (pure) => {
    const add = ['Function', ['Add', 'a', 'b'], 'a', 'b'];
    const positive = ['Function', ['Greater', 'x', 0], 'x'];
    const views: [string, any][] = [
      ['Map', ['Map', add, ['h', 1], ['List', 1, 2, 3]]],
      ['Zip', ['Zip', ['h', 1], ['List', 1, 2, 3]]],
      [
        'Map of a filter',
        ['Map', add, ['Filter', ['h', 1], positive], ['List', 1, 2, 3]],
      ],
      ['Zip of a filter', ['Zip', ['Filter', ['h', 1], positive], ['List', 1]]],
    ];

    function engine(value: any): { ce: ComputeEngine; calls: () => number } {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('h', {
        signature: '(number) -> collection<integer>',
        pure,
        evaluate: () => {
          calls += 1;
          return ce.box(value);
        },
      });
      return { ce, calls: () => calls };
    }

    test.each(views)(
      'the sum of a %s is an error on both routes, with one call',
      async (_name, view) => {
        const sync = engine(['Set', 1, 2, 3]);
        const s = sync.ce.box(['Sum', view]).evaluate();
        expect(s.toString()).toContain('"incompatible-type"');
        expect(sync.calls()).toBe(1);

        const later = engine(['Set', 1, 2, 3]);
        const a = await later.ce.box(['Sum', view]).evaluateAsync();
        expect(a.toString()).toBe(s.toString());
        expect(later.calls()).toBe(1);
      }
    );

    test.each(views)('a %s gives no element to a walk or a read', (_, view) => {
      const { ce } = engine(['Set', 1, 2, 3]);
      const v = ce.box(view);
      expect([...v.each()]).toEqual([]);
      expect(v.at(1)).toBeUndefined();
      expect(v.evaluate().toString()).toContain('"incompatible-type"');
    });

    test('the properties of the unevaluated map', () => {
      const refusedMap = engine(['Set', 1, 2, 3]).ce.box(views[0][1]);
      expect(refusedMap.count).toBeUndefined();
      expect(refusedMap.isEmptyCollection).toBeUndefined();
      expect(refusedMap.isFiniteCollection).toBeUndefined();
      expect(refusedMap.isEnumerableCollection).toBe(false);

      const map = engine(['List', 4, 5]).ce.box(views[0][1]);
      expect(map.count).toBe(2);
      expect([...map.each()].map(String)).toEqual(['5', '7']);
      expect(map.at(2)?.toString()).toBe('7');
    });
  });

  // The type of such a view is a list, but its walk reads the set. The values
  // over `t[1]` were numbers.
  test.each([
    ['append(X, 4)', '19'],
    ['takeWhile(X, (x) => x < 9)', '12'],
    ['dropWhile(X, (x) => x < 2)', '12'],
    ['scan(X, (a, b) => a + b)', '16'],
    ['reverse(X)', '12'],
    ['join(X, [7])', '22'],
    ['join([7], X)', '22'],
  ])('a source that is the view %s', (view, value) => {
    const sum = (x: string) =>
      run(T + `sum(map((a, b) => a + b, ${view.replace('X', x)}, [1, 2, 3]))`);
    expect(sum('t[1]')).toContain(
      'Error(ErrorCode("incompatible-type", "indexed_collection"'
    );
    expect(sum('t[2]')).toBe(value);
  });

  // A facet stops at the first source that decides, and a walk evaluates the
  // sources in their order: another call of a function with an effect gives
  // another value.
  test('the calls of functions with an effect, and their order', async () => {
    const ce = new ComputeEngine();
    let calls: string[] = [];
    ce.declare('h', {
      signature: '(number) -> collection<integer>',
      pure: false,
      evaluate: () => {
        calls.push('h');
        return ce.box(['List', 1, 2, 3]);
      },
    });
    ce.declare('next', {
      signature: '(number) -> integer',
      pure: false,
      evaluate: () => {
        calls.push('next');
        return ce.One;
      },
    });
    const add = ['Function', ['Add', 'a', 'b'], 'a', 'b'];
    const list = ['List', 1, 2, 3];
    const map = ['Map', add, list, ['h', 1]];

    expect(ce.box(map as any).isFiniteCollection).toBe(true);
    expect(calls).toEqual([]);

    const sum = ce.box(['Sum', ['Join', map, ['List', 1]]] as any);
    expect(sum.evaluate().toString()).toBe('13');
    expect(calls).toEqual(['h']);
    calls = [];
    expect((await sum.evaluateAsync()).toString()).toBe('13');
    expect(calls).toEqual(['h']);

    calls = [];
    const ordered = ce.box([
      'Map',
      add,
      ['List', ['next', 1]],
      ['h', 1],
    ] as any);
    expect([...ordered.each()].map(String)).toEqual(['2']);
    expect(calls[0]).toBe('next');
  });

  test('a source after a refused source is not evaluated for the count', () => {
    const ce = new ComputeEngine();
    const calls: string[] = [];
    for (const [name, value] of [
      ['aSet', ['Set', 1, 2]],
      ['aList', ['List', 1, 2]],
    ] as const)
      ce.declare(name, {
        signature: '(number) -> collection<integer>',
        pure: false,
        evaluate: () => {
          calls.push(name);
          return ce.box(value as any);
        },
      });
    const add = ['Function', ['Add', 'a', 'b'], 'a', 'b'];
    const map = ce.box(['Map', add, ['aSet', 1], ['aList', 1]] as any);
    expect(map.count).toBeUndefined();
    expect(calls).toEqual(['aSet']);
  });

  test('a call that gives the element of a view is not a source', () => {
    const ce = new ComputeEngine();
    ce.declare('h', {
      signature: '(number) -> collection<integer>',
      evaluate: () => ce.box(['Set', 1, 2]),
    });
    const second = ['Function', 'b', 'a', 'b'];
    const list = ['List', 1, 2, 3];
    for (const view of [
      ['Repeat', ['h', 1]],
      ['Iterate', ['Function', 'x', 'x'], ['h', 1]],
    ])
      expect(
        ce
          .box(['Sum', ['Map', second, view, list]] as any)
          .evaluate()
          .toString()
      ).toBe('6');
  });

  test('an asynchronous function', async () => {
    const ce = new ComputeEngine();
    ce.declare('Later', {
      signature: '(number) -> collection<integer>',
      evaluateAsync: async ([x]) =>
        ce.box(x.is(1) ? ['Set', 1, 2] : ['List', 4, 5]),
    });
    const sum = (n: number) =>
      ce
        .box([
          'Sum',
          [
            'Map',
            ['Function', ['Add', 'a', 'b'], 'a', 'b'],
            ['Later', n],
            ['List', 1, 2],
          ],
        ])
        .evaluateAsync();
    expect((await sum(1)).toString()).toBe(
      refused('set<integer>', 'Set(1, 2)')
    );
    expect((await sum(2)).toString()).toBe('12');
  });
});

describe('A MAP THAT KEEPS ITS VALUE', () => {
  test('one dictionary', () => {
    expect(run(D + 'listFrom(map((e) => e, d))')).toBe(
      '[("a", 1),("b", 6),("e", 8)]'
    );
  });

  test('one set', () => {
    expect(run(S + 'map((e) => e, s)')).toBe('Set(1, 2, 3)');
  });

  test('two lists', () => {
    expect(run('take(map((a, b) => a + b, [1, 2, 3], [4, 5, 6]), 2)')).toBe(
      '[5,7]'
    );
  });

  test('a string and a list', () => {
    expect(run('map((a, b) => [a, b], "ab", [1, 2])')).toBe(
      '[["a",1],["b",2]]'
    );
  });

  test('a range and a list', () => {
    expect(run('map((a, b) => a + b, 1..3, [1, 2, 3])')).toBe('[2,4,6]');
  });

  test('a list held by a variable of type collection', () => {
    expect(
      run(
        'let c: collection<integer> = [1, 2, 3]\ntake(map((a, b) => a + b, c, [1, 2, 3]), 2)'
      )
    ).toBe('[2,4]');
  });
});
