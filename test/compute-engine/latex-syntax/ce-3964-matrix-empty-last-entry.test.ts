/**
 * CE-3964: a matrix row that ends with an empty entry keeps it, as
 * `Nothing`. A `&` after the last column that holds an entry in some row adds
 * no column, in a matrix and in a `cases` environment.
 */
import { ComputeEngine } from '../../../src/compute-engine';

const ce = new ComputeEngine();
const env = (name: string, body: string) =>
  ce.parse(`\\begin{${name}}${body}\\end{${name}}`);
const rows = (body: string, name = 'bmatrix') =>
  (env(name, body).json as any)[1].slice(1).map((row: any) => row.slice(1));

const _ = 'Nothing';

describe('EMPTY ENTRIES OF A MATRIX', () => {
  test.each([
    [
      'last entry of a row',
      '1&\\\\3&4',
      [
        [1, _],
        [3, 4],
      ],
    ],
    [
      'last entry of the matrix',
      '1&2\\\\3&',
      [
        [1, 2],
        [3, _],
      ],
    ],
    [
      'first entry',
      '&2\\\\3&4',
      [
        [_, 2],
        [3, 4],
      ],
    ],
    [
      'several entries of a row',
      '&-1&\\\\1&&\\\\&&-1',
      [
        [_, -1, _],
        [1, _, _],
        [_, _, -1],
      ],
    ],
    [
      'all the entries of a row',
      '&\\\\3&4',
      [
        [_, _],
        [3, 4],
      ],
    ],
    [
      'all the entries of the last row',
      '1&2\\\\&',
      [
        [1, 2],
        [_, _],
      ],
    ],
    [
      'a row ended by \\cr',
      '1&\\cr3&4',
      [
        [1, _],
        [3, 4],
      ],
    ],
    [
      'an invisible last entry',
      '1&2\\\\3&\\phantom{0}',
      [
        [1, 2],
        [3, _],
      ],
    ],
  ])('%s', (_label, body, expected) => {
    expect(rows(body)).toEqual(expected);
  });

  test('the other matrix environments', () => {
    for (const name of ['matrix', 'pmatrix', 'smallmatrix'])
      expect(rows('1&\\\\3&4', name)).toEqual([
        [1, _],
        [3, 4],
      ]);
  });

  test.each([
    ['in every row', '1&2&\\\\3&4&'],
    ['in one row', '1&2&\\\\3&4'],
    ['twice', '1&2&&\\\\3&4&'],
  ])('a `&` after the last column adds no column: %s', (_label, body) => {
    expect(rows(body)).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  test('a last column of written `Nothing` is kept', () => {
    const m = ce.box(['Matrix', ['List', ['List', 1, _], ['List', 3, _]]]);
    expect((ce.parse(m.latex).json as any)[1]).toEqual((m.json as any)[1]);
  });

  test('a row separator at the end adds no row', () => {
    expect(rows('1&2\\\\3&4\\\\')).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  test('a row with no `&` and no entry is an empty row', () => {
    expect(rows('1&2\\\\\\\\3&4')).toEqual([[1, 2], [], [3, 4]]);
  });

  test('the matrix is written with its empty entries', () => {
    const m = env('bmatrix', '1&\\\\3&4');
    expect(ce.parse(m.latex).json).toEqual(m.json);
  });
});

describe('A TRAILING `&` IN A CASES ENVIRONMENT', () => {
  test.each([
    [
      'a default clause',
      'x&x>0\\\\3&',
      ['Which', ['Less', 0, 'x'], 'x', 'True', 3],
    ],
    [
      'an empty row is not a clause',
      'x&x>0\\\\&',
      ['Which', ['Less', 0, 'x'], 'x'],
    ],
    [
      'after the condition',
      'x&x>0&\\\\y&x<0&',
      ['Which', ['Less', 0, 'x'], 'x', ['Less', 'x', 0], 'y'],
    ],
    [
      'a system of equations',
      'x=1&\\\\y=2&',
      ['List', ['Equal', 'x', 1], ['Equal', 'y', 2]],
    ],
    ['a block', 'x&\\\\y&', ['Block', 'x', 'y']],
  ])('%s', (_label, body, expected) => {
    expect(env('cases', body).json).toEqual(expected);
  });
});
