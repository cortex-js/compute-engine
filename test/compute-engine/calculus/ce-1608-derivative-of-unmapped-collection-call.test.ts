/**
 * The chain rule `F′(g)·g′` multiplies each element of `g′`. For an argument
 * that can be a collection, that is correct only when the call is the list
 * of the calls of `F` on the elements. Any other call declines: the
 * derivative stays a `D`, with the type of the call, not a list or a matrix
 * of the wrong shape.
 *
 * CE-1602 declined a call whose type is a number. This file holds the other
 * calls: a call whose type is a union or `expression` inside `D`, a tuple,
 * a list that is not the list of the element calls, and an argument whose
 * type is a union with a collection member.
 */

import { ComputeEngine } from '../../../src/compute-engine';

const x2 = ['Power', 'x', 2];
const shifted = ['Power', ['Add', 'x', -1], 2];
const list = ['List', x2, shifted];

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('x', 'real');
  ce.declare('U', 'number | list<number>');
  ce.declare('V', 'list<number>');
  return ce;
}

function derivative(ce: ComputeEngine, f: unknown) {
  return ce.expr(['D', f, 'x'] as never).evaluate();
}

describe('CE-1608: the derivative of a call that does not map over a collection', () => {
  test('MatrixMultiply of two lists stays a D', () => {
    const ce = engine();
    const result = derivative(ce, ['MatrixMultiply', list, list]);
    expect(result.operator).toBe('D');
  });

  test('Min of a union with a list stays a D, and a number', () => {
    const ce = engine();
    const result = derivative(ce, ['Min', ['Multiply', 'x', 'U']]);
    expect(result.operator).toBe('D');
    expect(result.type.matches('number')).toBe(true);
  });

  test('Quartiles of a list stays a D, and a tuple', () => {
    const ce = engine();
    const result = derivative(ce, ['Quartiles', list]);
    expect(result.operator).toBe('D');
    expect(result.type.matches('tuple')).toBe(true);
  });

  test('CharacteristicPolynomial of a matrix stays a D, and a number', () => {
    const ce = engine();
    const matrix = ['List', ['List', 'x', 1], ['List', 1, x2]];
    const result = derivative(ce, ['CharacteristicPolynomial', matrix]);
    expect(result.operator).toBe('D');
    expect(result.type.matches('number')).toBe(true);
  });

  test('a call that gives a list but does not map stays a D', () => {
    const ce = engine();
    ce.declare('g', '(list<number>) -> list<number>');
    expect(derivative(ce, ['Sort', ['Multiply', 'x', 'V']]).operator).toBe('D');
    expect(derivative(ce, ['g', ['Multiply', 'x', 'V']]).operator).toBe('D');
  });

  test('an alias of a union with a list is read as its union', () => {
    const ce = engine();
    ce.declareType('mix', 'number | list<number>', { alias: true });
    ce.declare('W', 'mix');
    const result = derivative(ce, ['Min', ['Multiply', 'x', 'W']]);
    expect(result.operator).toBe('D');
  });

  test('a derivative key that declines does not fall back to the body', () => {
    const ce = engine();
    ce.declare('K', {
      signature: '(list<number>) -> list<number>',
      evaluate: ce.expr(['Function', ['Power', 'z', 3], 'z']),
      derivative: [['Function', 42, 'z']],
    });
    const result = derivative(ce, ['K', ['Multiply', 'x', 'V']]);
    expect(result.operator).toBe('D');
  });

  test('a function of unknown type of a union with a list stays a D', () => {
    const ce = engine();
    const result = derivative(ce, ['h', ['Multiply', 'x', 'U']]);
    expect(result.operator).toBe('D');
  });

  test('a call that maps over a list keeps the chain rule', () => {
    const ce = engine();
    ce.declare('k', '(broadcastable<number>) -> number');
    expect(derivative(ce, ['k', ['Multiply', 'x', 'V']]).json).toEqual([
      'Multiply',
      'V',
      ['Apply', ['Derivative', 'k', 1], ['Multiply', 'V', 'x']],
    ]);
    expect(derivative(ce, ['Sin', ['Multiply', 'x', 'V']]).json).toEqual([
      'Multiply',
      ['Cos', ['Multiply', 'V', 'x']],
      'V',
    ]);
  });

  test('a function that is not declared does not map: its call over a list stays a D', () => {
    const ce = engine();
    // The call is one value of type `unknown` (P1 of
    // `docs/plans/2026-11-28-parameter-binding-model.md`).
    expect(derivative(ce, ['h', ['Multiply', 'x', 'V']]).operator).toBe('D');
    expect(derivative(ce, ['h', 'x', ['Multiply', 'x', 'V']]).operator).toBe(
      'D'
    );
  });

  test('a scalar argument of a call over a list keeps the chain rule', () => {
    const ce = engine();
    ce.declare('h', '(broadcastable<number>, broadcastable<number>) -> number');
    const result = derivative(ce, ['h', 'x', ['Multiply', 'x', 'V']]);
    expect(result.operator).toBe('Add');
    expect(result.type.matches('list<number>')).toBe(true);
  });
});
