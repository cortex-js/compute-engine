import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';

const ce = new ComputeEngine();
ce.declare('n', 'real');
ce.declare('A', 'list<real>');

const sum = (term: unknown, from = 1) => [
  'Sum',
  term,
  ['Limits', 'p', from, 'k'],
];
const column = (range: unknown = ['Range', 1, 'n']) => ['Element', 'k', range];
const rows = ['Element', 'T', ['Range', 1, 2]];

function build(body: unknown, clauses = [column()], options = {}) {
  return compile(ce.expr(['Comprehension', body, ...clauses] as never), {
    to: 'javascript',
    fallback: false,
    ...options,
  });
}

// An iterate stores the same value in the result and in its accumulator.
const carry = / = v\d+\[v\d+\] = /;

describe('CE-2926: cumulative sums in JavaScript comprehensions', () => {
  test.each([true, false])('row reset, constantFold=%s', (constantFold) => {
    const angle = [
      'Sum',
      ['At', 'A', ['Add', ['Multiply', 3, 'T'], 'm']],
      ['Limits', 'm', 1, 'p'],
    ];
    const term = ['If', ['Equal', 'p', 'n'], ['Divide', 0, 0], ['Cos', angle]];
    const r = build(sum(term), [rows, column()], { constantFold });
    expect(r.code).toMatch(carry);
    const A = [0, 0, 0, 0.25, 0.5, 0, 2, -1, 0];
    expect(r.run!({ n: 3, A })).toEqual([
      Math.cos(0.25),
      Math.cos(0.25) + Math.cos(0.75),
      NaN,
      Math.cos(2),
      Math.cos(2) + Math.cos(1),
      NaN,
    ]);
  });

  test('keep the zero seed and the order of floating-point additions', () => {
    const r = build(sum(['At', 'A', 'p']));
    expect(r.code).toMatch(carry);
    const A = [-0, 1e16, 1, -1e16];
    expect(r.run!({ n: 4, A })).toEqual([0, 1e16, 1e16, 0]);
    expect(r.run!({ n: 2, A: [2, 3] })).toEqual([2, 5]);
  });

  test('descending, empty and fractional-ended ranges', () => {
    const r = build(sum('p'), [rows, column()]);
    expect(r.run!({ n: -1 })).toEqual([1, 0, 0, 1, 0, 0]);
    expect(r.run!({ n: 2.5 })).toEqual([1, 3, 1, 3]);
    const up = build(sum('p'), [column(['Range', 1, 'n', 1])]);
    expect(up.run!({ n: -1 })).toEqual([]);
  });

  test('recompute when a branch or nested loop reads the upper bound', () => {
    const terms = [
      ['If', ['Equal', 'p', 1], 'k', 'p'],
      ['Sum', 'k', ['Limits', 'j', 1, 'p']],
    ];
    const expected = [[1, 4, 8], [1, 6, 18]];
    terms.forEach((t, i) => {
      const r = build(sum(t));
      expect(r.code).not.toMatch(carry);
      expect(r.run!({ n: 3 })).toEqual(expected[i]);
    });
  });

  test('respect the starting points, stride, filter and sum budget', () => {
    expect(build(sum('p', 2)).run!({ n: 3 })).toEqual([0, 2, 5]);
    const shifted = build(sum('p'), [column(['Range', 2, 'n'])]);
    expect(shifted.run!({ n: 3 })).toEqual([3, 6]);
    const odd = build(sum('p'), [column(['Range', 1, 'n', 2])]);
    expect(odd.run!({ n: 5 })).toEqual([1, 6, 15]);
    const kept = [...column(), ['NotEqual', 'k', 2]];
    expect(build(sum('p'), [kept]).run!({ n: 3 })).toEqual([1, 6]);
    const limited = build(sum('p'), [column()], { iterationBudget: 2 });
    expect(limited.code).toMatch(carry);
    expect(limited.run!({ n: 4 })).toEqual([1, 3, NaN, NaN]);
  });

  test.each([undefined, 2])(
    'helper prefix sums, budget %s (CE-5510)',
    (iterationBudget) => {
      ce.assign('prefix', ce.box([
        'Function', sum(['Add', 'p', 'row']), 'k', 'row',
      ] as never));
      const options = { iterationBudget };
      const fn = build(['prefix', 'k', 'T'], [rows, column()], options);
      expect(fn.code).toMatch(carry);
      expect(fn.run!({ n: 3 })).toEqual(
        iterationBudget === undefined
          ? [2, 5, 9, 3, 7, 12] : [2, 5, NaN, 3, 7, NaN]
      );
      // Here the same helper reads the upper bound through its other argument.
      const dependent = build(
        ['prefix', 'k', ['Add', 'k', 1]], [column()], options
      );
      expect(dependent.code).not.toMatch(carry);
      expect(dependent.run!({ n: 3 })).toEqual(
        iterationBudget === undefined ? [3, 9, 18] : [3, 9, NaN]
      );
    }
  );

  test('an effect in a comprehension still declines', () => {
    expect(() => build(sum(['Random']))).toThrow(/effect/);
  });
});
