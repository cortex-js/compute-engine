/**
 * CE-5552: the declared result of a function constrains each value that the
 * function returns. The type of a captured variable with no declaration is
 * inferred, so a body that fits the declared result when it is assigned can
 * return a value outside it later.
 */

import { ComputeEngine } from '../../../../src/compute-engine';

/** `f(4)` for `f` declared with `signature`, after the captured `a`, which
 * held 1 when `f` was assigned, gets `later`. */
function callAfter(signature: string, body: unknown, later: unknown) {
  const ce = new ComputeEngine();
  ce.assign('a', 1);
  ce.declare('f', signature);
  ce.assign('f', ce.box(['Function', body, 'k'] as any));
  expect(ce.box(['f', 4]).evaluate().isValid).toBe(true);
  ce.assign('a', ce.box(later as any));
  return ce.box(['f', 4]).evaluate();
}

const HALF = ['Rational', 3, 2];

describe('CE-5552: a declared result after a captured variable widens', () => {
  test.each([
    ['(number) -> integer', 'a'],
    ['(number) -> tuple<integer, number>', ['Tuple', 'a', 'k']],
    ['(number) -> tuple<integer, unknown>', ['Tuple', 'a', 'k']],
    ['(unknown) -> tuple<integer, unknown>', ['Tuple', 'a', 'k']],
    ['(number) -> tuple<unknown, integer>', ['Tuple', 'k', 'a']],
    ['(number) -> tuple<integer, integer>', ['Tuple', 'a', 2]],
    ['(number) -> list<integer>', ['List', 'a', 2]],
  ])('%s refuses a value outside it', (signature, body) => {
    const value = callAfter(signature, body, HALF);
    expect(value.isValid).toBe(false);
    expect(value.toString()).toContain('incompatible-type');
  });

  test.each([
    // The coordinate that holds 3/2 is the one left to inference.
    ['(number) -> tuple<unknown, integer>', ['Tuple', 'a', 2], '(3/2, 2)'],
    ['(number) -> unknown', ['Tuple', 'a', 'k'], '(3/2, 4)'],
    ['(number) -> list<number>', ['List', 'a', 2], '[3/2,2]'],
  ])('control: %s admits the new value', (signature, body, expected) => {
    expect(callAfter(signature, body, HALF).toString()).toBe(expected);
  });

  test.each(['(number) -> number', '(real) -> real'])(
    'control: the derivative of a function declared %s',
    (signature) => {
      const ce = new ComputeEngine();
      ce.declare('g', signature);
      ce.assign('g', ce.parse('x \\mapsto x^2 + 1'));
      expect(ce.parse("g'(x)").evaluate().toString()).toBe('2x');
    }
  );

  test('control: a derivative with no closed form has its numeric value', () => {
    const ce = new ComputeEngine();
    ce.declare('q', '(real) -> real');
    ce.assign(
      'q',
      ce.box(['Function', ['Clamp', ['Power', 't', 2], -1000, 100], 't'])
    );
    expect(ce.parse("q'(3)").N().re).toBeCloseTo(6, 6);
  });

  test('control: a body that always fits keeps its written form', () => {
    const ce = new ComputeEngine();
    const literal = ['Function', ['Add', ['Square', 'k'], 1], 'k'];
    ce.declare('g', '(number) -> number');
    ce.assign('g', ce.box(literal as any));
    expect(
      ce
        .box(['Equal', 'g', literal] as any)
        .evaluate()
        .toString()
    ).toBe('True');
  });

  test('control: a new integer is admitted', () => {
    const value = callAfter(
      '(number) -> tuple<integer, unknown>',
      ['Tuple', 'a', 'k'],
      7
    );
    expect(value.toString()).toBe('(7, 4)');
  });
});
