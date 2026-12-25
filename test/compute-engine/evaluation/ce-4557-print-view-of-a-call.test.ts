/**
 * Printing an unevaluated lazy view calls no function that supplies one of its
 * sources, whatever the declared type of the function. With `h` declared
 * `() -> any`, `Join(h(), [4])` is not known to be indexed before `h()` is
 * evaluated, and its preview was a set, with the order lost.
 *
 * The rule is `hasUnsettledPreviewSource()` in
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

  // The evaluation can keep the call in the value: the value prints its
  // elements, not the view as written.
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
