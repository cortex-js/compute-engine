/**
 * Printing an unevaluated lazy view calls no function that supplies one of its
 * sources, whatever the declared type of the function. With `h` declared
 * `() -> any`, `Join(h(), [4])` is not known to be indexed before `h()` is
 * evaluated, and its preview was a set, with the order lost.
 *
 * The rule is `settlesHeldSource()` in
 * `src/compute-engine/boxed-expression/boxed-function.ts`.
 */

import { ComputeEngine } from '../../../src/compute-engine.js';

function engine(type: string): { ce: ComputeEngine; calls: () => number } {
  const ce = new ComputeEngine();
  let calls = 0;
  ce.declare('h', {
    signature: `() -> ${type}`,
    evaluate: () => {
      calls += 1;
      return ce.box(['List', 3, 1, 2]);
    },
  });
  return { ce, calls: () => calls };
}

const TYPES = ['any', 'unknown', 'list', 'integer | list<integer>'];
const INC = ['Function', ['Add', 'x', 1], 'x'];
const GT1 = ['Function', ['Greater', 'x', 1], 'x'];
const LT2 = ['Function', ['Less', 'x', 2], 'x'];

test('the witness of the issue', () => {
  const ce = new ComputeEngine();
  ce.declare('h', {
    signature: '() -> any',
    evaluate: () => ce.box(['List', 3, 1, 2]),
  });
  expect(ce.box(['Join', ['h'], ['List', 4]]).toString()).toBe(
    'Join(h(), [4])'
  );
  expect(
    ce
      .box(['Join', ['h'], ['List', 4]])
      .evaluate()
      .toString()
  ).toBe('[3,1,2,4]');
});

describe.each(TYPES)('PRINTING A VIEW OF A CALL TYPED %s', (type) => {
  // The view, its text, and the text of its value.
  test.each([
    [['Join', ['h'], ['List', 4]], 'Join(h(), [4])', '[3,1,2,4]'],
    [['Join', ['List', 4], ['h']], 'Join([4], h())', '[4,3,1,2]'],
    [['ListJoin', ['h'], ['List', 4]], 'ListJoin(h(), [4])', '[3,1,2,4]'],
    [['Append', ['h'], 4], 'Append(h(), 4)', '[3,1,2,4]'],
    [['Insert', ['h'], 1, 4], 'Insert(h(), 1, 4)', '[4,3,1,2]'],
    [
      ['Insert', ['If', 'True', ['h'], ['List', 4, 5]], 1, 9],
      'Insert(If(True, h(), [4,5]), 1, 9)',
      '[9,3,1,2]',
    ],
    [['Reverse', ['h']], 'Reverse(h())', '[2,1,3]'],
    [['Reverse', ['Rest', ['h']]], 'Reverse(Rest(h()))', '[2,1]'],
    [
      ['Reverse', ['Join', ['h'], ['List', 4]]],
      'Reverse(Join(h(), [4]))',
      '[4,2,1,3]',
    ],
    [['Filter', ['h'], GT1], 'Filter(h(), (x) => 1 < x)', '[3,2]'],
    [
      ['Comprehension', ['Add', 'i', 1], ['Element', 'i', ['h']]],
      'Comprehension(i + 1, Element(i, h()))',
      '[4,2,3]',
    ],
  ])('%j', (input, text, value) => {
    const { ce, calls } = engine(type);
    const view = ce.box(input as never);
    expect(view.toString()).toBe(text);
    void view.latex;
    view.toLatex();
    expect(calls()).toBe(0);
    expect(view.evaluate().toString()).toBe(value);
  });

  // The value prints its elements, not the view as written, also when the
  // evaluation keeps the call in the value (the initial value of `Scan`, a
  // later clause, the body).
  test.each([
    [['DropWhile', ['Rest', ['h']], GT1], '[1,2]'],
    [['Dedup', ['Rest', ['h']]], '[1,2]'],
    [['Map', INC, ['Rest', ['h']]], '[2,3]'],
    [
      [
        'Scan',
        ['List', 1, 2],
        ['Function', ['Join', 'a', ['List', 'b']], 'a', 'b'],
        ['h'],
      ],
      '[[3,1,2,1],[3,1,2,1,2]]',
    ],
    [
      ['Comprehension', ['Add', 'i', 1], ['Element', 'i', ['Rest', ['h']]]],
      '[2,3]',
    ],
    [
      [
        'Comprehension',
        'j',
        ['Element', 'i', ['Range', 1, 2]],
        ['Element', 'j', ['h']],
      ],
      '[3,1,2,3,1,2]',
    ],
    [
      ['Comprehension', ['h'], ['Element', 'i', ['Range', 1, 2]]],
      '[[3,1,2],[3,1,2]]',
    ],
  ])('the value of %j prints its elements', (input, value) => {
    const { ce } = engine(type);
    expect(
      ce
        .box(input as never)
        .evaluate()
        .toString()
    ).toBe(value);
  });
});

// The value of an operator over a view of a call holds the value of the call, so
// a print of the value does not call the function again. (CE-5029)
describe('THE VALUE OF AN OPERATOR OVER A VIEW OF A CALL', () => {
  test('the witness of the issue', () => {
    const { ce, calls } = engine('list');
    const v = ce.box(['Dedup', ['Rest', ['h']]]).evaluate();
    expect(v.json).toEqual(['Dedup', ['Rest', ['List', 3, 1, 2]]]);
    expect(calls()).toBe(1);
    expect(v.toString()).toBe('[1,2]');
    expect(v.toString()).toBe('[1,2]');
    expect(calls()).toBe(1);

    const c = ce
      .box([
        'Comprehension',
        ['Add', 'i', 1],
        ['Element', 'i', ['Rest', ['h']]],
      ])
      .evaluate();
    expect(c.toString()).toBe('[2,3]');
    expect(c.toString()).toBe('[2,3]');
    expect(calls()).toBe(2);
  });

  const ADD = ['Function', ['Add', 'a', 'b'], 'a', 'b'];
  const REST = ['Rest', ['h']];
  const over = (source: unknown) => [
    'Comprehension',
    ['Add', 'i', 1],
    ['Element', 'i', source],
  ];
  const VIEWS: [unknown, string][] = [
    [['Dedup', REST], '[1,2]'],
    [['Map', INC, REST], '[2,3]'],
    [['Map', INC, ['Take', ['h'], 2]], '[4,2]'],
    [['Map', INC, ['Map', INC, ['h']]], '[5,3,4]'],
    [['Map', ADD, REST, ['List', 10, 20]], '[11,22]'],
    [['Filter', REST, GT1], '[2]'],
    [['Scan', REST, ADD], '[1,3]'],
    [['DropWhile', REST, GT1], '[1,2]'],
    [['TakeWhile', REST, LT2], '[1]'],
    [over(REST), '[2,3]'],
    [over(['If', 'True', ['h'], ['List', 4, 5]]), '[4,2,3]'],
    [['Map', INC, ['Rest', ['If', 'True', ['h'], ['List', 4, 5]]]], '[2,3]'],
    [['Dedup', over(['h'])], '[4,2,3]'],
    // A view with no end stays lazy.
    [['Map', INC, ['Cycle', ['h']]], '[4,2,3,4,2,...]'],
    [over(['Cycle', ['h']]), '[4,2,3,4,2,...]'],
    [['Map', INC, ['Append', ['Cycle', ['h']], 9]], '[4,2,3,4,2,...]'],
  ];

  describe.each([...TYPES, 'list<integer>'])('typed %s', (type) => {
    test.each(VIEWS)('%j calls the function once', (input, value) => {
      const { ce, calls } = engine(type);
      const view = ce.box(input as never);
      void view.toString();
      void view.latex;
      expect(calls()).toBe(0);
      const v = view.evaluate();
      expect(calls()).toBe(1);
      expect(v.toString()).toBe(value);
      expect(v.toString()).toBe(value);
      expect(calls()).toBe(1);
    });

    test('a map over an endless join prints with no call', () => {
      const { ce, calls } = engine(type);
      const v = ce
        .box([
          'Map',
          INC,
          ['Join', ['h'], ['Range', 1, 'PositiveInfinity']],
        ] as never)
        .evaluate();
      const before = calls();
      expect(v.toString()).toBe('[4,2,3,2,3,...]');
      expect(calls()).toBe(before);
    });

    test('the asynchronous evaluation gives the same elements', async () => {
      for (const [input, value] of VIEWS) {
        const { ce } = engine(type);
        const v = await ce.box(input as never).evaluateAsync();
        expect(v.toString()).toBe(value);
      }
    });
  });

  // Arithmetic on more than 100 elements gives a view, which holds the value of
  // the call.
  test.each([
    [['Multiply', 2, REST], '[4,6,8,10,12,...,212,214,216,218,220]'],
    [
      ['Greater', REST, 3],
      '[False,False,True,True,True,...,True,True,True,True,True]',
    ],
    [['Abs', ['Map', INC, ['h']]], '[2,3,4,5,6,...,107,108,109,110,111]'],
    [['Add', over(['h']), 1], '[3,4,5,6,7,...,108,109,110,111,112]'],
    [
      ['Divide', ['Append', ['Multiply', 2, ['h']], 1], 2],
      `[${Array.from({ length: 110 }, (_, i) => i + 1).join(',')},1/2]`,
    ],
  ])('%j over a long list calls the function once', async (input, value) => {
    for (const type of ['any', 'list', 'list<integer>']) {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('h', {
        signature: `() -> ${type}`,
        evaluate: () => {
          calls += 1;
          return ce.box(['Range', 1, 110]).evaluate({ materialization: true });
        },
      });
      const v = ce.box(input as never).evaluate();
      expect(calls).toBe(1);
      expect(v.toString()).toBe(value);
      expect(calls).toBe(1);
      const later = await ce.box(input as never).evaluateAsync();
      expect(later.toString()).toBe(value);
    }
  });

  // The initial value of a `Scan` stays in the value, so it does not make a view
  // over the `Scan` print as written.
  test.each([
    [['Dedup', ['Scan', ['List', 1, 2], ADD, ['h']]], '[[4,2,3],[6,4,5]]'],
    [['Map', INC, ['Scan', ['List', 1, 2], ADD, ['h']]], '[[5,3,4],[7,5,6]]'],
    [
      [
        'Comprehension',
        ['Length', 'i'],
        ['Element', 'i', ['Scan', ['List', 1, 2], ADD, ['h']]],
      ],
      '[3,3]',
    ],
  ])('the value of %j prints its elements', (input, value) => {
    const { ce } = engine('list');
    const v = ce.box(input as never).evaluate();
    expect(v.toString()).toBe(value);
  });

  test('a call under ten nested views is called once', () => {
    let view: unknown = ['h'];
    for (let i = 0; i < 10; i++) view = ['Map', INC, view];
    for (const input of [view, over(view)]) {
      const { ce, calls } = engine('list');
      const v = ce.box(input as never).evaluate();
      expect(v.toString()).toBe(input === view ? '[13,11,12]' : '[14,12,13]');
      expect(v.toString()).toBe(input === view ? '[13,11,12]' : '[14,12,13]');
      expect(calls()).toBe(1);
    }
  });

  test('a source that has no value stays as written', () => {
    const ce = new ComputeEngine();
    ce.declare('q', { signature: '() -> list' });
    const view = ['Dedup', ['Rest', ['q']]];
    expect(ce.box(view as never).evaluate().json).toEqual(view);
    expect(ce.box(over(['Rest', ['q']]) as never).evaluate().json).toEqual(
      over(['Rest', ['q']])
    );
    expect(
      ce
        .box(['Add', ['Rest', ['q']], 1])
        .evaluate()
        .toString()
    ).toBe('Map((_) => _ + 1, Rest(q()))');
  });
});

test('a call at a slot that is not a source is evaluated by the preview', () => {
  const ce = new ComputeEngine();
  ce.declare('f', { signature: '(any) -> any', evaluate: () => ce.box(3) });
  expect(ce.box(['Range', 1, ['f', 2]]).toString()).toBe('[1,2,3]');
  expect(ce.box(['Reverse', ['Range', 1, ['f', 2]]]).toString()).toBe(
    '[3,2,1]'
  );
});

describe('A LAZY OPERATOR OVER A JOIN OF A CALL TYPED any', () => {
  test.each([
    [['Map', INC, ['Join', ['h'], ['List', 9]]], '[4,2,3,10]'],
    [['Filter', ['Join', ['h'], ['List', 9]], GT1], '[3,2,9]'],
    [['Dedup', ['Join', ['h'], ['List', 9]]], '[3,1,2,9]'],
  ])('%j keeps the order', (input, value) => {
    const { ce, calls } = engine('any');
    const view = ce.box(input as never);
    expect(view.evaluate().toString()).toBe(value);
    expect(calls()).toBe(1);
  });

  test('a reducer reads the elements', () => {
    const { ce } = engine('integer | list<integer>');
    const sum = ce.box(['Sum', ['Join', ['h'], ['List', 9]]]);
    expect(sum.evaluate().json).toBe(15);
  });
});
