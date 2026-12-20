/**
 * CE-3533: the static type of a product of a collection of points and
 * collections of numbers.
 *
 * - A range beside a list of rows of points is a list of integers: each
 *   integer scales the points of one row.
 * - Two or more collections of numbers beside a point: the product is the
 *   product of the collections, times the point.
 * - A collection of numbers with more levels than the collection of points
 *   has above its points: the broadcast pairs the elements, and each element
 *   of the product is the product of the paired elements.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

describe('CE-3533: a list of rows of points times a range', () => {
  test('the witness of the issue gives the list of rows of points', () => {
    const result = executeEpsil(
      ce,
      `let Q = [[(1, 2)], [(3, 4)]]
let z = Q * (1..2)
z = Q
z`
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.value?.toString()).toBe('[[(1, 2)],[(3, 4)]]');
  });

  test('the product is typed as with a list of integers', () => {
    const Q = ['List', ['List', ['Tuple', 1, 2]], ['List', ['Tuple', 3, 4]]];
    const withRange = ce.box(['Multiply', Q, ['Range', 1, 2]] as never);
    const withList = ce.box(['Multiply', Q, ['List', 1, 2]] as never);
    expect(withRange.type.toString()).toBe(
      'matrix<tuple<integer, integer>^(2x1)>'
    );
    expect(withRange.type.toString()).toBe(withList.type.toString());
    const value = withRange.evaluate();
    expect(value.toString()).toBe('[[(1, 2)],[(6, 8)]]');
    expect(value.type.matches(withRange.type)).toBe(true);
  });
});

describe('CE-3533: the products of points of the other branches', () => {
  function engine(): ComputeEngine {
    ce.declare('L', 'list<list<number>>');
    ce.declare('v', 'list<number>');
    ce.declare('M', 'matrix<number^(2x2)>');
    ce.declare('A', 'list<matrix<number>>');
    ce.declare('Q', 'list<list<tuple<number, number>>>');
    ce.declare('P', 'list<tuple<number, number>>');
    ce.declare('B', 'list<list<number>>');
    return ce;
  }

  const values: Record<string, unknown> = {
    L: ['List', ['List', 1, 2], ['List', 3, 4]],
    v: ['List', 0.5, 1],
    M: ['List', ['List', 1, 2], ['List', 3, 4]],
    A: [
      'List',
      ['List', ['List', 1, 0], ['List', 0, 1]],
      ['List', ['List', 2, 0], ['List', 0, 2]],
    ],
    Q: [
      'List',
      ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]],
      ['List', ['Tuple', 5, 6], ['Tuple', 7, 8]],
    ],
    P: ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]],
    B: ['List', ['List', 1, 2], ['List', 3]],
  };

  test.each([
    [
      ['Multiply', 'L', 'v', ['Tuple', 1, 2]],
      'list<list<tuple<number, number>>> | list<tuple<number, number>>',
      '[(2.5, 5),(5.5, 11)]',
    ],
    [
      ['Multiply', 'M', 'v', ['Tuple', 1, 2]],
      'list<tuple<number, number>^2>',
      '[(2.5, 5),(5.5, 11)]',
    ],
    [
      ['Multiply', 'L', 'L', ['Tuple', 1, 2]],
      'list<list<tuple<number, number>>>',
      '[[(7, 14),(10, 20)],[(15, 30),(22, 44)]]',
    ],
    [
      ['Multiply', 'A', 'Q'],
      'list<matrix<tuple<number, number>>>',
      '[[[(1, 2),(0, 0)],[(0, 0),(3, 4)]],[[(10, 12),(0, 0)],[(0, 0),(14, 16)]]]',
    ],
    [
      ['Multiply', 'Q', 'A'],
      'list<matrix<tuple<number, number>>>',
      '[[[(1, 2),(0, 0)],[(0, 0),(3, 4)]],[[(10, 12),(0, 0)],[(0, 0),(14, 16)]]]',
    ],
    [
      [
        'Multiply',
        'A',
        [
          'List',
          ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]],
          ['List', ['Tuple', 5, 6], ['Tuple', 7, 8]],
        ],
      ],
      'list<matrix<tuple<number, number>>>',
      '[[[(1, 2),(0, 0)],[(0, 0),(3, 4)]],[[(10, 12),(0, 0)],[(0, 0),(14, 16)]]]',
    ],
    [
      ['Multiply', 'A', 'Q', 2],
      'list<matrix<tuple<number, number>>>',
      '[[[(2, 4),(0, 0)],[(0, 0),(6, 8)]],[[(20, 24),(0, 0)],[(0, 0),(28, 32)]]]',
    ],
    [
      ['Multiply', 'Q', ['Range', 1, 2]],
      'list<list<tuple<number, number>>>',
      '[[(1, 2),(3, 4)],[(10, 12),(14, 16)]]',
    ],
    [
      ['Multiply', 'P', 'B'],
      'list<list<tuple<number, number>>>',
      '[[(1, 2),(2, 4)],[(9, 12)]]',
    ],
  ])('%j is typed %s and its value has that type', (json, type, value) => {
    const ce = engine();
    const expr = ce.box(json as never);
    expect(expr.type.toString()).toBe(type);
    for (const [name, v] of Object.entries(values)) ce.assign(name, v as never);
    const result = expr.evaluate();
    expect(result.toString()).toBe(value);
    expect(result.type.matches(expr.type)).toBe(true);
  });
});
