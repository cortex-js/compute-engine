import { ComputeEngine } from '../../../../src/compute-engine.js';

/**
 * A function defined as a derivative, called with a list at the variable and a list at another parameter, gives one value for
 * each pair of elements, as the function without the derivative does: the
 * call puts the two lists in the closed form together. The derivative of the
 * body with the list already in it was a list, and the call then put the
 * whole list of the variable in each element, which gave a table.
 */

const X = ['List', 1, 2];
const P = ['List', 10, 100];
const x2p = ['Multiply', ['Power', 'x', 2], 'p'];

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.assign('f', ce.box(['Function', x2p, 'x', 'p']));
  return ce;
}

function define(ce: ComputeEngine, name: string, body: unknown): void {
  ce.assign(name, ce.box(['Function', body, 'x', 'p'] as never));
}

function value(ce: ComputeEngine, expr: unknown): string {
  return ce
    .box(expr as never)
    .evaluate()
    .toString();
}

describe('CE-3222: a derivative called with two lists', () => {
  test('the derivative of a call of a function', () => {
    const ce = engine();
    define(ce, 'g', ['D', ['f', 'x', 'p'], 'x']);
    expect(value(ce, ['f', X, P])).toBe('[10,400]');
    expect(value(ce, ['g', X, P])).toBe('[20,400]');
  });

  test('the derivative of the body written in place', () => {
    const ce = engine();
    define(ce, 'h', ['D', x2p, 'x']);
    expect(value(ce, ['h', X, P])).toBe('[20,400]');
    expect(value(ce, ['N', ['h', X, P]])).toBe('[20,400]');
  });

  test('lists of different lengths are an error, as for the function', () => {
    const ce = engine();
    define(ce, 'g', ['D', ['f', 'x', 'p'], 'x']);
    const args = [['List', 1, 2, 3], P];
    expect(value(ce, ['f', ...args])).toBe(
      'Error("incompatible-dimensions", "3 vs 2")'
    );
    expect(value(ce, ['g', ...args])).toBe(
      'Error("incompatible-dimensions", "2 vs 3")'
    );
  });

  test('a list at one parameter only', () => {
    const ce = engine();
    define(ce, 'g', ['D', ['f', 'x', 'p'], 'x']);
    expect(value(ce, ['g', 3, 5])).toBe('30');
    expect(value(ce, ['g', X, 10])).toBe('[20,40]');
    expect(value(ce, ['g', 3, P])).toBe('[60,600]');
    expect(value(ce, ['g', X, 'q'])).toBe('[2q,4q]');
  });

  test('a second derivative, and a derivative in two variables', () => {
    const ce = engine();
    define(ce, 'd2', [
      'D',
      ['D', ['Multiply', ['Power', 'x', 3], 'p'], 'x'],
      'x',
    ]);
    expect(value(ce, ['d2', X, P])).toBe('[60,1200]');
    ce.assign(
      'dd',
      ce.box([
        'Function',
        [
          'D',
          ['Multiply', ['Power', 'x', 2], ['Power', 'y', 2], 'p'],
          'x',
          'y',
        ],
        'x',
        'y',
        'p',
      ] as never)
    );
    expect(value(ce, ['dd', X, ['List', 3, 4], P])).toBe('[120,3200]');
  });

  test('a function of the variable and the parameter', () => {
    const ce = engine();
    define(ce, 'ds', ['D', ['Sin', ['Multiply', 'x', 'p']], 'x']);
    expect(value(ce, ['ds', X, P])).toBe('[10cos(10),100cos(200)]');
  });

  test('a list parameter read by an operator that does not map', () => {
    const ce = engine();
    const x2 = ['Power', 'x', 2];
    define(ce, 'a', ['D', ['Multiply', ['At', 'p', 1], x2], 'x']);
    define(ce, 'l', ['D', ['Multiply', ['Length', 'p'], x2], 'x']);
    define(ce, 'd', ['D', ['Multiply', ['Dot', 'p', 'p'], 'x'], 'x']);
    expect(value(ce, ['a', X, P])).toBe('[20,40]');
    expect(value(ce, ['l', X, P])).toBe('[4,8]');
    expect(value(ce, ['d', X, P])).toBe('10100');
  });

  test('a list parameter whose value varies with a variable', () => {
    const ce = engine();
    define(ce, 'm', ['D', ['Multiply', 'x', ['Evaluate', 'p']], 'x', 'y']);
    expect(value(ce, ['m', X, ['List', 'y', ['Power', 'y', 2]]])).toBe(
      '[1,2y]'
    );
  });

  test('a call at a number, then at a list, of the same function', () => {
    const ce = engine();
    define(ce, 'g', ['D', ['f', 'x', 'p'], 'x']);
    expect(value(ce, ['g', 3, P])).toBe('[60,600]');
    expect(value(ce, ['g', X, P])).toBe('[20,400]');
    expect(value(ce, ['g', 3, P])).toBe('[60,600]');
  });
});
