import { ComputeEngine } from '../../../src/compute-engine';
import { checkEpsil } from '../../../src/epsil/check-epsil';

//
// CE-1915. A sum of lists whose types prove that their shapes differ is the
// `incompatible-dimensions` error when the sum is built, not only when it is
// evaluated. The shape is proven for a `List` literal, a symbol whose type is
// declared, and the negation or a scalar multiple of such an operand.
//

const error = (where: string) => [
  'Error',
  "'incompatible-dimensions'",
  `'${where}'`,
];

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('p', 'list<real^2>');
  ce.declare('q', 'list<real^3>');
  ce.declare('m', 'matrix<real^(2x3)>');
  ce.declare('n', 'matrix<real^(2x2)>');
  ce.declare('x', 'real');
  return ce;
}

describe('A SUM OF LISTS OF PROVEN DIFFERENT SHAPES IS AN ERROR WHEN BUILT', () => {
  const ce = engine();
  test.each([
    ['two declared symbols', ['Add', 'p', 'q'], '2 vs 3'],
    ['two list literals', ['Add', ['List', 1, 2], ['List', 1, 2, 3]], '2 vs 3'],
    ['a difference', ['Subtract', 'p', 'q'], '2 vs 3'],
    ['a scalar multiple', ['Subtract', 'p', ['Multiply', 2, 'q']], '2 vs 3'],
    [
      'a multiple by a declared scalar',
      ['Add', 'q', ['Multiply', 'x', 'p']],
      '2 vs 3',
    ],
    ['two matrices', ['Add', 'm', 'n'], '2x3 vs 2x2'],
    [
      'a vector and a matrix whose rows do not match it',
      ['Add', ['List', 1, 2, 3], 'n'],
      '2x2 vs 3',
    ],
    ['three terms', ['Add', 'p', ['List', 1, 2], 'q'], '2 vs 3'],
  ] as const)('%s', (_, json, where) => {
    const sum = ce.box(json as any);
    expect(sum.isValid).toBe(false);
    expect(sum.type.toString()).toBe('error');
    expect(sum.json).toEqual(error(where));
  });

  test('matrices whose numbers of columns are not stated', () => {
    // The numbers of rows differ, whatever the numbers of columns are.
    const ce = engine();
    ce.declare('a', 'matrix<real^(2x?)>');
    ce.declare('b', 'matrix<real^(3x?)>');
    expect(ce.box(['Add', 'a', 'b']).json).toEqual(error('2x? vs 3x?'));
    ce.declare('c', 'matrix<real^(2x?)>');
    expect(ce.box(['Add', 'a', 'c']).isValid).toBe(true);
  });

  test('the empty list', () => {
    const sum = ce.box(['Add', ['List'], 'p']);
    expect(sum.json).toEqual(error('2 vs 0'));
    expect(ce.box(['Add', ['List'], ['List', 1, 2]]).json).toEqual(
      error('0 vs 2')
    );
    expect(ce.box(['Add', ['List'], ['List']]).isValid).toBe(true);
  });

  test('the message names the shapes in the order of the sorted terms', () => {
    // The evaluation compares the sorted terms, so the message does not
    // depend on the order in which the terms are written.
    const a = ['List', ['List', 1, 2], ['List', 3, 4]];
    const b = ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]];
    expect(ce.box(['Add', a, b] as any).json).toEqual(error('2x2 vs 2x3'));
    expect(ce.box(['Add', b, a] as any).json).toEqual(error('2x2 vs 2x3'));
  });
});

describe('A SUM WHOSE SHAPES ARE NOT PROVEN DIFFERENT IS UNCHANGED', () => {
  test('equal lengths', () => {
    const ce = engine();
    const sum = ce.box(['Add', 'p', ['List', 1, 2]]);
    expect(sum.isValid).toBe(true);
    expect(sum.type.toString()).toBe('vector<real^2>');
  });

  test('a vector and a matrix whose rows it matches', () => {
    // Element `i` of the vector is added to row `i` of the matrix.
    const ce = engine();
    const sum = ce.box(['Add', 'p', 'm']);
    expect(sum.isValid).toBe(true);
    expect(
      ce
        .box([
          'Add',
          ['List', 1, 2],
          ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]],
        ])
        .evaluate()
        .toString()
    ).toBe('[[2,3,4],[6,7,8]]');
  });

  test('a list with no stated length', () => {
    const ce = engine();
    ce.declare('r', 'list<real>');
    expect(ce.box(['Add', 'p', 'r']).isValid).toBe(true);
  });

  test('a symbol whose type is inferred', () => {
    // The next assignment can change an inferred type.
    const ce = new ComputeEngine();
    ce.assign('v', ce.box(['List', 1, 2]));
    expect(ce.box(['Add', 'v', ['List', 1, 2, 3]]).isValid).toBe(true);
  });

  test('a union type', () => {
    // The value can be a number, which is added to each element of `q`.
    const ce = engine();
    ce.declare('a', 'real | list<real^2>');
    expect(ce.box(['Add', 'a', 'q']).isValid).toBe(true);
  });

  test('a user function named Negate', () => {
    // A user function need not keep the shape of its operand: here it is a
    // number, which is added to each element of `q`.
    const ce = engine();
    ce.declare('Negate', '(list<real>) -> integer');
    expect(ce.box(['Add', ['Negate', 'p'], 'q']).isValid).toBe(true);
  });

  test('a product of two lists', () => {
    // A product of two matrices is a matrix product, so its shape is not
    // read as the shape of one operand.
    const ce = engine();
    expect(ce.box(['Add', ['Multiply', 'n', 'n'], 'p']).isValid).toBe(true);
  });
});

describe('THE EPSIL STATIC CHECK', () => {
  test('a sum of two parameters of declared different lengths', () => {
    const source = 'function f(p: list<real^2>, q: list<real^3>) { p + q }\n';
    const diagnostics = checkEpsil(new ComputeEngine(), source).diagnostics;
    expect(
      diagnostics.map((d) => [d.code, source.slice(d.range[0], d.range[1])])
    ).toEqual([['incompatible-dimensions', 'p + q']]);
  });

  test('parameters of the same length', () => {
    const source = 'function f(p: list<real^2>, q: list<real^2>) { p + q }\n';
    expect(checkEpsil(new ComputeEngine(), source).diagnostics).toEqual([]);
  });
});
