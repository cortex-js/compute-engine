import { ComputeEngine } from '../../../src/compute-engine';

//
// CE-1820: a `Sum` or a `Product` over the elements of a call whose value is
// a finite collection (`Sort(L)`, `Reverse(L)`, `Take(L, n)`) stayed
// unevaluated: only a written `List`, `Set`, `Range` or `Interval` was read.
// The collection is now evaluated and its elements are the values of the
// index. A computed list of two integers is a list, not a range.
//

const ce = new ComputeEngine();
const value = (e: unknown) => ce.expr(e as any).evaluate().json;
const L = ['List', 3, 2, 1];

describe('CE-1820 BIG OPERATOR OVER A COMPUTED COLLECTION', () => {
  test.each([
    ['Sort', ['Sort', L], 14, 36],
    ['Reverse', ['Reverse', L], 14, 36],
    ['Take', ['Take', L, 2], 13, 36],
  ])('%s', (_, xs, sum, product) => {
    expect(value(['Sum', ['Power', 'k', 2], ['Element', 'k', xs]])).toBe(sum);
    expect(value(['Product', ['Power', 'k', 2], ['Element', 'k', xs]])).toBe(
      product
    );
  });

  test('A computed list of two integers is not a range', () => {
    // A written `[1, 5]` is the range 1..5; `Take([1, 5, 7], 2)` is [1, 5].
    expect(
      value(['Sum', 'k', ['Element', 'k', ['Take', ['List', 1, 5, 7], 2]]])
    ).toBe(6);
  });

  test('A condition filters the elements', () => {
    expect(
      value(['Sum', 'k', ['Element', 'k', ['Sort', L], ['Greater', 'k', 1]]])
    ).toBe(5);
  });

  test('A collection that names an outer index', () => {
    // i = 1: 1·1, i = 2: 2·(1 + 2), i = 3: 3·(1 + 2 + 3)
    expect(
      value([
        'Sum',
        ['Multiply', 'i', 'j'],
        ['Limits', 'i', 1, 3],
        ['Element', 'j', ['Take', ['List', 1, 2, 3], 'i']],
      ])
    ).toBe(25);
  });

  test('A collection that does not evaluate stays unevaluated', () => {
    const e = ['Sum', 'k', ['Element', 'k', ['Sort', ['List', 'x', 1]]]];
    expect(value(e)).toEqual(e);
  });

  test('A view of a declared collection with no value stays unevaluated', () => {
    // `Take(L, 2)` has a count of 2 and no elements: the sum is not 0.
    const ce = new ComputeEngine();
    ce.declare('L', 'vector<3>');
    const e = ['Sum', 'k', ['Element', 'k', ['Take', 'L', 2]]];
    expect(ce.expr(e as any).evaluate().json).toEqual(e);
  });

  test('A pure call domain is evaluated once', () => {
    // A counter is enough to see the evaluations; `Gen` is declared pure.
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('Gen', {
      signature: '() -> list<integer>',
      pure: true,
      evaluate: () => {
        calls += 1;
        return ce.expr(['List', 1, 2, 3]);
      },
    });
    const once = (e: unknown, expected: unknown) => {
      calls = 0;
      expect(ce.expr(e as any).evaluate().json).toEqual(expected);
      expect(calls).toBe(1);
    };
    once(['Sum', 'k', ['Element', 'k', ['Gen']]], 6);
    once(['Sum', 'k', ['Element', 'k', ['Gen'], ['Greater', 'k', 1]]], 5);
    once(['ForAll', ['Element', 'k', ['Gen']], ['Greater', 'k', 0]], 'True');
  });

  test('An impure call domain is not evaluated', () => {
    // A quantifier that is not decided returns the call as written: an
    // evaluation of the call here would run its effects once more at the
    // next evaluation.
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('Gen', {
      signature: '() -> list<integer>',
      pure: false,
      evaluate: () => {
        calls += 1;
        return ce.expr(['List', 1, 2, 3]);
      },
    });
    const sum = ['Sum', 'k', ['Element', 'k', ['Gen']]];
    expect(ce.expr(sum as any).evaluate().json).toEqual(sum);
    const forAll = ce.expr([
      'ForAll',
      ['Element', 'k', ['Gen']],
      ['Greater', 'k', 't'],
    ]);
    expect(forAll.evaluate().json).toEqual(forAll.json);
    expect(calls).toBe(0);
  });

  test('The quantifiers read the computed collection too', () => {
    expect(
      value(['ForAll', ['Element', 'x', ['Sort', L]], ['Greater', 'x', 0]])
    ).toBe('True');
    expect(
      value(['Exists', ['Element', 'x', ['Reverse', L]], ['Equal', 'x', 5]])
    ).toBe('False');
  });
});

// A finite collection held by a variable is read by its elements too, as the
// value of a call is.
describe('CE-3480 BIG OPERATOR OVER A COLLECTION HELD BY A VARIABLE', () => {
  const SUM = ['Sum', 'k', ['Element', 'k', 'L']];
  const held = (collection: unknown) => {
    const ce = new ComputeEngine();
    ce.assign('L', ce.box(collection as any));
    return (e: unknown) => ce.box(e as any).evaluate().json;
  };

  test('The witness of the issue', () => {
    const ce = new ComputeEngine();
    ce.assign('L', ce.box(['List', 1, 2, 3]));
    expect(ce.box(['Sum', 'k', ['Element', 'k', 'L']]).evaluate().json).toBe(6);
    expect(ce.box(['Sum', 'k', ['Element', 'k', 'L']]).N().json).toBe(6);
  });

  test.each([
    ['a list', ['List', 1, 2, 3], 6, 6],
    ['a set', ['Set', 1, 5], 6, 5],
    ['a range', ['Range', 1, 3], 6, 6],
    ['a view', ['Take', ['List', 1, 5, 6], 2], 6, 5],
    ['an empty list', ['List'], 0, 1],
    // A held list of two integers is not the range 1..5.
    ['a list of two integers', ['List', 1, 5], 6, 5],
  ])('%s', (_, collection, sum, product) => {
    const value = held(collection);
    expect(value(SUM)).toBe(sum);
    expect(value(['Product', 'k', ['Element', 'k', 'L']])).toBe(product);
    expect(value(['ForAll', ['Element', 'k', 'L'], ['Greater', 'k', 0]])).toBe(
      'True'
    );
  });

  test('A written list of two integers is a range', () => {
    expect(value(['Sum', 'k', ['Element', 'k', ['List', 1, 5]]])).toBe(15);
  });

  test('The other quantifiers, a condition and a second index', () => {
    const value = held(['List', 1, 2, 3]);
    const inL = ['Element', 'k', 'L'];
    expect(value(['Exists', inL, ['Greater', 'k', 3]])).toBe('False');
    expect(value(['ExistsUnique', inL, ['Greater', 'k', 2]])).toBe('True');
    expect(value(['Sum', 'k', [...inL, ['Greater', 'k', 1]]])).toBe(5);
    expect(
      value(['Sum', ['Multiply', 'j', 'k'], inL, ['Limits', 'j', 1, 2]])
    ).toBe(18);
  });

  test('The value is read at each evaluation', () => {
    const ce = new ComputeEngine();
    ce.declare('L', 'list<integer>');
    const sum = ce.box(SUM as any);
    expect(sum.evaluate().json).toEqual(SUM);
    ce.assign('L', ce.box(['List', 1, 2]));
    expect(sum.evaluate().json).toBe(3);
    ce.assign('L', ce.box(['List', 7, 2]));
    expect(sum.evaluate().json).toBe(9);
  });

  test('evaluateAsync() gives the same value', async () => {
    const ce = new ComputeEngine();
    ce.assign('L', ce.box(['List', 1, 2, 3]));
    expect((await ce.box(SUM as any).evaluateAsync()).json).toBe(6);
  });

  test('The parameter of a function', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'f',
      ce.box(['Function', ['Sum', 'k', ['Element', 'k', 'xs']], 'xs'])
    );
    expect(ce.box(['f', ['List', 1, 5]]).evaluate().json).toBe(6);
  });

  // The row [1, 5] is the value of the variable `r`, not a written list of two
  // integers: it holds 1 and 5, not the integers from 1 to 5.
  describe.each([
    ['held', 'M'],
    ['written', ['List', ['List', 1, 5], ['List', 2, 9]]],
  ])('An inner index over the rows of a %s matrix', (_, M) => {
    const inM = ['Element', 'r', M];
    const inRow = ['Element', 'x', 'r'];
    const is3 = ['Equal', 'x', 3];
    const rowSum = ['Sum', 'x', inRow];
    const engine = () => {
      const ce = new ComputeEngine();
      ce.assign('M', ce.box(['List', ['List', 1, 5], ['List', 2, 9]]));
      return ce;
    };
    const value = (e: unknown) =>
      engine()
        .box(e as any)
        .evaluate().json;

    test('quantifiers', () => {
      expect(value(['Exists', inM, ['Exists', inRow, is3]])).toBe('False');
      expect(value(['ForAll', inM, ['ForAll', inRow, ['Not', is3]]])).toBe(
        'True'
      );
      expect(value(['ExistsUnique', inM, ['Equal', rowSum, 6]])).toBe('True');
    });

    test('a sum, a condition and a set comprehension', async () => {
      expect(value(['Sum', rowSum, inM])).toBe(17);
      expect(value(['Sum', 1, [...inM, ['Exists', inRow, is3]]])).toBe(0);
      const set = ['Set', rowSum, inM];
      expect(value(set)).toEqual(['Set', 6, 11]);
      expect(
        (
          await engine()
            .box(set as any)
            .evaluateAsync()
        ).json
      ).toEqual(['Set', 6, 11]);
    });

    test('a term that is decided later', () => {
      const ce = engine();
      const sum = ce
        .box([
          'Sum',
          ['Sum', 'x', [...inRow, ['Greater', 'x', 't']]],
          inM,
        ] as any)
        .evaluate();
      ce.assign('t', 0);
      expect(sum.evaluate().json).toBe(17);
    });

    test('a clause of a comprehension holds the row as it is', () => {
      // A comprehension never reads a list as a range.
      const inner = ['Comprehension', 'x', inRow];
      const first = ['At', ['Comprehension', inner, inM], 1];
      expect(JSON.stringify(value(first))).not.toContain('Evaluate');
      expect(value(['ListFrom', first])).toEqual(['List', 1, 5]);
    });
  });

  test('A use of the row outside a clause gets the list', () => {
    const ce = new ComputeEngine();
    const set = [
      'Set',
      ['List', ['Head', 'r'], ['Sum', 'x', ['Element', 'x', 'r']]],
      ['Element', 'r', ['Set', ['List', 1, 5]]],
    ];
    expect(ce.box(set as any).evaluate().json).toEqual([
      'Set',
      ['List', 'List', 6],
    ]);
  });

  test.each([
    ['more than 1000 elements', ['Range', 1, 1001]],
    ['an infinite range', ['Range', 1, 'PositiveInfinity']],
    ['a string', { str: 'abc' }],
    ['a number', 7],
    [
      'random elements',
      ['Map', ['Function', ['Add', 'x', ['Random']], 'x'], ['Range', 1, 3]],
    ],
  ])('Stays unevaluated: %s', (_, value) => {
    expect(held(value)(SUM)).toEqual(SUM);
  });
});

// The undecided result of a call gets the arguments in place of the
// parameters, and the value of a block local in place of the local. A list of
// two integers put in the clause of a `Sum` in this way is read by its
// elements, not as a written range.
describe('CE-3493 UNDECIDED CALL OVER ITS LIST PARAMETER', () => {
  test('The witness of the issue', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'f',
      ce.box([
        'Function',
        ['Sum', 'x', ['Element', 'x', 'r', ['Greater', 'x', 't']]],
        'r',
      ])
    );
    const u = ce.box(['f', ['List', 1, 5]]).evaluate();
    ce.assign('t', 0);
    expect(u.evaluate().json).toBe(6);
    expect(ce.box(['f', ['List', 1, 5]]).evaluate().json).toBe(6);
  });

  const later = (body: unknown, arg: unknown) => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.box(['Function', body, 'r'] as any));
    const u = ce.box(['f', arg] as any).evaluate();
    ce.assign('t', 0);
    return u.evaluate().json;
  };
  const inR = ['Element', 'x', 'r', ['Greater', 'x', 't']];

  test.each([
    ['a product', ['Product', 'x', inR], ['List', 2, 5], 10],
    [
      'a sum beside another use of the list',
      ['Add', ['Length', 'r'], ['Sum', 'x', inR]],
      ['List', 1, 5],
      8,
    ],
    // Over the range 1..5, x + t = 3 has a solution.
    [
      'a quantifier',
      ['Exists', ['Element', 'x', 'r'], ['Equal', ['Add', 'x', 't'], 3]],
      ['List', 1, 5],
      'False',
    ],
    ['a list of three elements', ['Sum', 'x', inR], ['List', 1, 5, 7], 13],
    // A list written in the body is a range, also when an element is the
    // parameter.
    [
      'a list written in the clause',
      ['Sum', 'x', ['Element', 'x', ['List', 1, 'r'], ['Greater', 'x', 't']]],
      5,
      15,
    ],
  ])('%s', (_, body, arg, expected) => {
    expect(later(body, arg)).toBe(expected);
  });

  test('a block local that holds the list', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'f',
      ce.box([
        'Function',
        [
          'Block',
          ['Declare', 'q', "'list'"],
          ['Assign', 'q', 'r'],
          ['Sum', 'x', ['Element', 'x', 'q', ['Greater', 'x', 't']]],
        ],
        'r',
      ] as any)
    );
    const u = ce.box(['f', ['List', 1, 5]]).evaluate();
    ce.assign('t', 0);
    expect(u.evaluate().json).toBe(6);
  });
});

// The operands of a set-builder are its body and its specification, not its
// elements: the elements are the values of the body over the domain.
describe('CE-5081 BIG OPERATOR OVER A SET-BUILDER', () => {
  const squares = (n: unknown, ...condition: unknown[]) => [
    'Set',
    ['Power', 'x', 2],
    ['Element', 'x', ['Range', 1, n], ...condition],
  ];
  const sum = (domain: unknown, body: unknown = 'k') => [
    'Sum',
    body,
    ['Element', 'k', domain],
  ];

  test('The witness of the issue', () => {
    const ce = new ComputeEngine();
    const SET = '\\{x^2 \\mid x \\in \\{1,2,3\\}\\}';
    const value = (latex: string) => ce.parse(latex).evaluate().json;
    expect(value(`\\sum_{k\\in ${SET}} 1`)).toBe(3);
    expect(value(`\\sum_{k\\in ${SET}} k`)).toBe(14);
    expect(value(`\\prod_{k\\in ${SET}} k`)).toBe(36);
    expect(ce.box(sum(squares(3)) as any).evaluate().json).toBe(14);
  });

  test.each([
    ['a condition in the set', squares(5, ['Greater', 'x', 2]), 50],
    [
      'equal elements count once',
      ['Set', ['Power', 'x', 2], ['Element', 'x', ['Range', -3, 3]]],
      14,
    ],
    [
      'a membership as the body',
      [
        'Set',
        ['Element', 'x', ['Range', 1, 5]],
        ['Condition', ['Greater', 'x', 2]],
      ],
      12,
    ],
    ['no element', squares(3, ['Greater', 'x', 9]), 0],
    [
      'a set-builder over a set-builder',
      ['Set', ['Add', 'y', 1], ['Element', 'y', squares(3)]],
      17,
    ],
  ])('%s', async (_, domain, expected) => {
    expect(value(sum(domain))).toBe(expected);
    expect((await ce.box(sum(domain) as any).evaluateAsync()).json).toBe(
      expected
    );
  });

  test('A condition on the index, and a second index', () => {
    const inS = ['Element', 'k', squares(3)];
    expect(value(['Sum', 'k', [...inS, ['Greater', 'k', 1]]])).toBe(13);
    expect(
      value(['Sum', ['Multiply', 'j', 'k'], inS, ['Limits', 'j', 1, 2]])
    ).toBe(42);
  });

  test('The set reads an outer index', () => {
    const set = [
      'Set',
      ['Multiply', 'x', 'i'],
      ['Element', 'x', ['Set', 1, 2]],
    ];
    expect(value(['Sum', sum(set), ['Limits', 'i', 1, 3]])).toBe(18);
  });

  test('The quantifiers read the elements', () => {
    const inS = ['Element', 'k', squares(3)];
    expect(value(['ForAll', inS, ['Greater', 'k', 0]])).toBe('True');
    expect(value(['ForAll', inS, ['Less', 'k', 9]])).toBe('False');
    expect(value(['Exists', inS, ['Equal', 'k', 9]])).toBe('True');
    expect(value(['ExistsUnique', inS, ['Equal', 'k', 4]])).toBe('True');
  });

  test('A set-builder held by a variable', () => {
    const ce = new ComputeEngine();
    ce.assign('S', ce.box(squares(3) as any));
    expect(ce.box(sum('S') as any).evaluate().json).toBe(14);
  });

  test('At most 1000 elements are read', () => {
    expect(value(sum(squares(1000), 1))).toBe(1000);
    expect(value(sum(squares(1001), 1))).toEqual(sum(squares(1001), 1));
    const shifted = (n: number) => [
      'Set',
      ['Add', 'y', 1],
      ['Element', 'y', squares(n)],
    ];
    expect(value(sum(shifted(300), 1))).toBe(300);
  });

  test('A set-builder with no finite enumeration stays unevaluated', () => {
    const ce = new ComputeEngine();
    const positive = ce.box(
      sum(['Set', 'x', ['Condition', ['Greater', 'x', 0]]], 1) as any
    );
    expect(positive.evaluate().json).toEqual(positive.json);
    const random = ce.box(
      sum([
        'Set',
        ['Add', 'x', ['Random']],
        ['Element', 'x', ['Range', 1, 3]],
      ]) as any
    );
    expect(random.evaluate().json).toEqual(random.json);
    const upToN = ce.box(sum(squares('n')) as any);
    expect(upToN.evaluate().json).toEqual(upToN.json);
    ce.assign('n', 3);
    expect(upToN.evaluate().json).toBe(14);
  });

  test('A quantifier does not read the integers of an interval', () => {
    const ce = new ComputeEngine();
    const interval = ['Interval', 1, 2];
    const over = (domain: unknown) => [
      'Set',
      ['Power', 'x', 2],
      ['Element', 'x', domain],
    ];
    ce.assign('J', ce.box(interval as any));
    ce.assign('S', ce.box(over(interval) as any));
    const domains = [
      over(interval),
      over('J'),
      over(over(interval)),
      'S',
      over('S'),
      ['Union', over(interval), ['Set', 9]],
      ['Union', 'S', ['Set', 9]],
      ['If', 'True', over(interval), ['Set', 1, 2]],
      ['If', 'False', ['Set', 1, 2], over(interval)],
      ['Set', ['Element', 'x', interval], ['Condition', ['Greater', 'x', 0]]],
    ];
    // 1.5 is in the interval, so 2.25 is in the set of the squares.
    for (const domain of domains)
      for (const [quantifier, relation] of [
        ['Exists', 'Equal'],
        ['ForAll', 'NotEqual'],
        ['ExistsUnique', 'Equal'],
      ]) {
        const e = ce.box([
          quantifier,
          ['Element', 'k', domain],
          [relation, 'k', 2.25],
        ] as any);
        expect(e.evaluate().operator).toBe(quantifier);
      }
    // A call that reads the interval as a set of real numbers is decided, and
    // so is a branch that is not an interval.
    const finite = ['Intersection', ['Interval', 1, 5], ['Set', 1, 2, 3]];
    for (const domain of [
      finite,
      over(finite),
      over(['If', 'True', ['Set', 1, 2], interval]),
      ['If', 'True', ['Set', 1, 2], over(interval)],
      ['If', 'False', over(interval), ['Set', 1, 2]],
    ])
      expect(
        ce
          .box(['Exists', ['Element', 'k', domain], ['Equal', 'k', 1]] as any)
          .evaluate().json
      ).toBe('True');
    // The index of a sum over an interval takes the integers.
    expect(ce.box(sum(over(interval)) as any).evaluate().json).toBe(5);
  });

  test('A body with only an asynchronous handler is not read', async () => {
    // `One(1)` and `One(2)` are one element, which the synchronous
    // enumeration cannot see.
    const ce = new ComputeEngine();
    ce.declare('One', {
      signature: '(number) -> number',
      evaluateAsync: async () => ce.One,
    } as any);
    const e = ce.box(
      sum(['Set', ['One', 'x'], ['Element', 'x', ['Range', 1, 3]]], 1) as any
    );
    expect(e.evaluate().operator).toBe('Sum');
    expect((await e.evaluateAsync()).operator).toBe('Sum');
  });

  test('The effects of a nested set-builder run once for each value', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('Draw', {
      signature: '(number) -> number',
      pure: false,
      evaluate: ([x]) => {
        calls += 1;
        return x;
      },
    });
    const nested = (n: number) =>
      ce.box([
        'Set',
        ['Add', 'y', 1],
        [
          'Element',
          'y',
          ['Set', ['Draw', 'x'], ['Element', 'x', ['Range', 1, n]]],
        ],
      ] as any);
    expect(nested(3).evaluate().json).toEqual(['Set', 2, 3, 4]);
    expect(calls).toBe(3);
    // The ordinary value rule also applies beyond the pure-view threshold.
    calls = 0;
    const result = nested(101).evaluate();
    expect(result.count).toBe(101);
    expect(calls).toBe(101);
  });

  test('A literal set whose second element is a membership', () => {
    // The body `1` does not read `q`, so this is a set of two elements.
    expect(value(sum(['Set', 1, ['Element', 'q', ['Range', 1, 3]]], 1))).toBe(
      2
    );
  });
});
