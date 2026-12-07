/**
 * CE-2177: a function defined by clauses, whose name is declared with one
 * `broadcastable<T>` parameter beside another parameter, takes a list whole
 * (`docs/BROADCAST-MODEL.md`: a clause set maps only when every parameter of
 * its one signature is `broadcastable<T>`). The type and the derivative of a
 * call follow the same rule as its value.
 */
import { ComputeEngine } from '../../../src/compute-engine';

function clauseSet(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('f', '(broadcastable<number>, number) -> number');
  const clause = (fn: unknown) =>
    ce.box(['DefineFunction', 'f', fn] as never).evaluate();
  clause(['Function', 'n', ['Typed', 'z', { str: '0' }], 'n']);
  clause(['Function', ['Multiply', 'n', ['Length', 'x']], 'x', 'n']);
  return ce;
}

describe('CE-2177: a clause set with one broadcastable parameter', () => {
  test('the call takes the list whole, and its type is not a list', () => {
    const ce = clauseSet();
    const call = ce.box(['f', ['List', 0, 2], 3]);
    expect(call.evaluate().json).toEqual(6);
    expect(call.type.matches('list')).toBe(false);
  });

  test('the derivative is not the list of the element derivatives', () => {
    const ce = clauseSet();
    const d = ce
      .box(['D', ['f', ['List', 'x', ['Square', 'x']], 3], 'x'])
      .evaluate();
    expect(d.operator).not.toBe('List');
  });

  test('a lone clause on the declared name takes the list whole too', () => {
    const ce = new ComputeEngine();
    ce.declare('g', '(broadcastable<number>, number) -> number');
    ce.box([
      'DefineFunction',
      'g',
      ['Function', ['Add', 'n', ['Length', 'x']], 'x', 'n'],
    ]).evaluate();
    const call = ce.box(['g', ['List', 0, 2], 3]);
    expect(call.evaluate().json).toEqual(5);
    expect(call.type.matches('list')).toBe(false);
  });

  test('a clause set whose every parameter is broadcastable maps', () => {
    const ce = new ComputeEngine();
    ce.declare('h', '(broadcastable<integer>) -> integer');
    ce.box([
      'DefineFunction',
      'h',
      ['Function', 1, ['Typed', 'z', { str: '0' }]],
    ]).evaluate();
    ce.box([
      'DefineFunction',
      'h',
      ['Function', ['Multiply', 2, 'k'], 'k'],
    ]).evaluate();
    const call = ce.box(['h', ['List', 0, 2]]);
    expect(call.evaluate().json).toEqual(['List', 1, 4]);
    expect(String(call.type)).toBe('vector<integer^2>');
  });

  test('a function literal with the same annotations maps its first parameter', () => {
    const ce = new ComputeEngine();
    ce.box([
      'DefineFunction',
      'g',
      [
        'Function',
        ['Multiply', 'n', 'x'],
        ['Typed', 'x', { str: 'broadcastable<number>' }],
        ['Typed', 'n', { str: 'number' }],
      ],
    ]).evaluate();
    const call = ce.box(['g', ['List', 1, 2], 3]);
    expect(call.evaluate().json).toEqual(['List', 3, 6]);
    expect(call.type.matches('list')).toBe(true);
  });
});
