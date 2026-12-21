/**
 * CE-3118: in a chained `At(x, I, j, …)`, a collection index `I` (a gather
 * or a mask) that is not the last index selects a list, and the indices
 * after it read EACH selected element, as in numpy (`U[1:3, 0]`), Julia and
 * Mathematica. `U[2..3, 1]` is a column of `U`, not the first selected row.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();

const U: MathJsonExpression = [
  'List',
  ['List', 1, 2],
  ['List', 3, 4],
  ['List', 5, 6],
];

const evaluate = (json: MathJsonExpression) =>
  ce.box(json).evaluate().toString();

describe('An index after a collection index reads each selected element', () => {
  test.each([
    ['a range of rows, then a column', ['At', U, ['Range', 2, 3], 1], '[3,5]'],
    ['a list of rows, then a column', ['At', U, ['List', 1, 3], 2], '[2,6]'],
    [
      'a mask of rows, then a column',
      ['At', U, ['List', 'True', 'False', 'True'], 2],
      '[2,6]',
    ],
    ['a negative column', ['At', U, ['List', 2, 3], -1], '[4,6]'],
    [
      'two gathers: a submatrix',
      ['At', U, ['List', 1, 2], ['List', 2, 1]],
      '[[2,1],[4,3]]',
    ],
    ['an empty gather', ['At', U, ['List'], 1], '[]'],
    [
      'a scalar index, then a gather (unchanged)',
      ['At', U, 2, ['List', 2, 1]],
      '[4,3]',
    ],
    [
      'three levels: a gather in the middle',
      ['At', ['List', U, U], 1, ['List', 1, 3], 2],
      '[2,6]',
    ],
    [
      'three levels: a gather first',
      ['At', ['List', U, U], ['List', 1, 2], 2, 1],
      '[3,3]',
    ],
  ] as [string, MathJsonExpression, string][])('%s', (_label, json, value) => {
    expect(evaluate(json)).toBe(value);
  });

  test('the type is a list of the element read', () => {
    expect(ce.box(['At', U, ['Range', 2, 3], 1]).type.toString()).toBe(
      'list<integer>'
    );
    const ce2 = new ComputeEngine();
    ce2.declare('T', 'list<tuple<integer, string>>');
    expect(ce2.box(['At', 'T', ['List', 1, 2], 2]).type.toString()).toBe(
      'list<string>'
    );
    ce2.declare('M', 'list<list<real>>');
    expect(
      ce2.box(['At', 'M', ['List', 1, 2], ['List', 1, 2]]).type.toString()
    ).toBe('list<list<real>>');
  });

  test('a position outside a selected element is its marker, in place', () => {
    expect(evaluate(['At', U, ['List', 1, 2], 5])).toBe('[NaN,NaN]');
    expect(evaluate(['At', U, ['List', 1, 5], 1])).toBe('[1,NaN]');
    expect(
      evaluate([
        'At',
        ['List', ['List', "'a'", "'b'"], ['List', "'c'", "'d'"]],
        ['List', 1, 3],
        2,
      ])
    ).toBe('["b","Missing"]');
  });

  test('an index deeper than the selected elements is an error', () => {
    expect(evaluate(['At', ['List', 1, 2, 3], ['List', 1, 2], 1])).toBe(
      'Error("incompatible-dimensions", "2 indices vs 1-dimensional collection")'
    );
    expect(
      ce.box(['At', ['List', 1, 2, 3], ['List', 1, 2], 1]).type.toString()
    ).toBe('error');
  });

  test('a read of an element that stays unevaluated leaves the read unevaluated', () => {
    expect(evaluate(['At', U, ['List', 1, 2], 'x'])).toBe(
      'At([[1,2],[3,4],[5,6]], [1,2], x)'
    );
  });

  test('Epsil: the witness of the issue', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'let U = [[1, 2], [3, 4], [5, 6]]\n(U[2..3, 1], U[[1, 3], 2])'
    );
    expect(value?.toString()).toBe('([3,5], [2,6])');
  });

  test('a declared list of lists, and a string key typed as a symbol', () => {
    const ce3 = new ComputeEngine();
    ce3.declare('M', 'list<list<real>>');
    expect(ce3.box(['At', 'M', ['List', 1, 2], 1]).type.toString()).toBe(
      'list<real>'
    );
    // A key of a dictionary is not a gather, even though a string is an
    // indexed collection of characters.
    ce3.declare('d', 'dictionary<list<real>>');
    ce3.declare('k', 'string');
    expect(ce3.box(['At', 'd', 'k', 1]).type.toString()).toBe(
      ce3.box(['At', ['At', 'd', 'k'], 1]).type.toString()
    );
  });

  test('Epsil: an array reads each selected cell, as a list does', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'let a = arrayFrom([[1, 2], [3, 4], [5, 6]])\n(a[2..3, 1], a[[true, false, true], 2], a[2, 1])'
    );
    expect(value?.toString()).toBe('([3,5], [2,6], 3)');
  });

  test('Epsil: a gather, then an index, in two brackets reads one row', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'let U = [[1, 2], [3, 4], [5, 6]]\nU[2..3][1]'
    );
    expect(value?.toString()).toBe('[3,4]');
  });
});
