/**
 * A call that maps over a list written out as a `List` literal is the list
 * of the calls on its elements, so its derivative is the list of their
 * derivatives: `f′` is applied at each element, not at the whole list.
 * Before this rule, `D(f([x², (x − 1)²]), x)` gave `f′([x², (x − 1)²])` in
 * each element.
 *
 * Only a parameter declared `broadcastable<T>` maps (P1 to P3 of
 * `docs/plans/2026-11-28-parameter-binding-model.md`): a list at a parameter
 * declared `number` is an error, and a call of a function that is not
 * declared is one value.
 */

import { ComputeEngine } from '../../../src/compute-engine';

const ce = new ComputeEngine();
ce.declare('f', '(broadcastable<number>) -> number');
ce.declare('g', '(broadcastable<number>, broadcastable<number>) -> number');
ce.declare('h', '(list<number>, broadcastable<number>) -> number');
ce.declare('u', '(number) -> number');
ce.declare('L', 'list<number>');

const x2 = ['Power', 'x', 2];
const x3 = ['Power', 'x', 3];

function d(json: unknown): string {
  return ce
    .box(['D', json, 'x'] as never)
    .evaluate()
    .toString();
}

/** The derivative of each element call, in a list. */
function each(...calls: unknown[]): string {
  return ce
    .box(['List', ...calls.map((c) => ['D', c, 'x'])] as never)
    .evaluate()
    .toString();
}

describe('CE-2005: the derivative of a call that maps over a list', () => {
  test('a declared broadcastable parameter', () => {
    const y = ['Power', ['Subtract', 'x', 1], 2];
    expect(d(['f', ['List', x2, y]])).toBe(
      '[2x * Apply(Derivative(f, 1), x^2),' +
        '2x * Apply(Derivative(f, 1), (x - 1)^2) - 2Apply(Derivative(f, 1), (x - 1)^2)]'
    );
  });

  test('a list of lists maps at each depth', () => {
    expect(d(['f', ['List', ['List', 'x', x2], 'x']])).toBe(
      '[[Apply(Derivative(f, 1), x),2x * Apply(Derivative(f, 1), x^2)],' +
        'Apply(Derivative(f, 1), x)]'
    );
  });

  test('a second broadcastable parameter maps too, and a list one binds whole', () => {
    expect(d(['g', ['List', 'x', x2], ['List', 'x', 'y']])).toBe(
      each(['g', 'x', 'x'], ['g', x2, 'y'])
    );
    expect(d(['g', 'x', ['List', 'x', x3]])).toBe(
      each(['g', 'x', 'x'], ['g', 'x', x3])
    );
    // The derivative of each call stays unevaluated (CE-2120 is the
    // derivative of a call with a list at a parameter that binds it whole).
    expect(d(['h', ['List', 'x', 'x'], ['List', 'x', x2]])).toBe(
      '[D(h([x,x], x), x),D(h([x,x], x^2), x)]'
    );
    expect(d(['h', ['List', 'y', 'y'], ['List', 'x', x2]])).toBe(
      each(['h', ['List', 'y', 'y'], 'x'], ['h', ['List', 'y', 'y'], x2])
    );
  });

  test('a list at a parameter declared number is an error', () => {
    expect(d(['u', ['List', 'x', x2]])).toBe(
      'Error(ErrorCode("incompatible-type", "number", "vector<2>"), [x,x^2])'
    );
  });

  test('a function that is not declared: the derivative stays unevaluated', () => {
    // The call is one value of type `unknown`, whatever its argument is.
    expect(d(['F', ['List', 'x', x2]])).toBe('D(F([x,x^2]), x)');
  });

  test('lists of different lengths: the derivative stays unevaluated', () => {
    expect(d(['g', ['List', 'x', 'y', 'z'], ['List', 'x', 'y']])).toBe(
      'D(g([x,y,z], [x,y]), x)'
    );
  });

  test('another mapped argument that can be a list: unevaluated', () => {
    expect(d(['g', 'L', ['List', 'x', x2]])).toBe('D(g(L, [x,x^2]), x)');
  });

  test('a list at a slot whose elements are lists: unevaluated', () => {
    ce.declare('fl', '(broadcastable<list<number>>) -> number');
    expect(d(['fl', ['List', ['List', 'x', 'x'], ['List', 'x', 'x']]])).toBe(
      'D(fl([[x,x],[x,x]]), x)'
    );
    // `unknown` can hold a list: the evaluation maps one rank only.
    ce.declare('fu', '(broadcastable<unknown>) -> number');
    expect(d(['fu', ['List', ['List', 'x', x2]]])).toBe('D(fu([[x,x^2]]), x)');
  });

  test('a string or a function argument stays whole', () => {
    ce.declare('s', '(string, broadcastable<number>) -> number');
    expect(d(['s', "'tag'", ['List', 'x', x2]])).toBe(
      each(['s', "'tag'", 'x'], ['s', "'tag'", x2])
    );
    ce.declare('fa', '((number) -> number, broadcastable<number>) -> number');
    ce.assign('fa', ce.box(['Function', ['Apply', 'h', 't'], 'h', 't']));
    expect(d(['fa', 'Sin', ['List', 'x', x2]])).toBe('[cos(x),2x * cos(x^2)]');
  });

  test('a scalar argument is unchanged', () => {
    expect(d(['f', x2])).toBe('2x * Apply(Derivative(f, 1), x^2)');
  });
});
