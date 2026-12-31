import { MathJsonExpression as Expression } from '../../../src/math-json/types';
import { ComputeEngine, compile } from '../../../src/compute-engine';
import { engine as ce } from '../../utils';
import { isTensor } from '../../../src/compute-engine/boxed-expression/type-guards';
import { packTensor } from '../../../src/compute-engine/boxed-expression/tensor-view';
import { makeTensor } from '../../../src/compute-engine/tensor/tensors';
import { getSupertype } from '../../../src/compute-engine/tensor/tensor-fields';
import { isSubtype } from '../../../src/common/type/subtype';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import { withoutUnreadLocals } from '../../utils';

describe('linear algebra with a failed cell (CE-5491)', () => {
  const bad: Expression = ['Error', "'first'"];
  const matrix: Expression = ['List', ['List', 1, bad], ['List', 2, 3]];
  const vector: Expression = ['List', 3, bad];
  const cases: Expression[] = [
    ['Norm', vector],
    ['Dot', vector, ['List', 1, 1]],
    ['Dot', ['List', 1, 1], vector],
    ['Determinant', matrix],
    ['Trace', matrix],
    ['Inverse', matrix],
    ['MatrixRank', matrix],
    ['Kernel', matrix],
    ['RowReduce', matrix],
    ['Cross', ['List', 1, 2, bad], ['List', 1, 1, 1]],
  ];

  test.each(cases.map((expr) => [expr]))('%j returns the original error', (expr) => {
    expect(ce.expr(expr).evaluate().json).toEqual(bad);
  });

  test('a product by cells and a norm by points keep the good results', () => {
    expect(ce.expr(['HadamardProduct', vector, ['List', 2, 5]]).evaluate().json)
      .toEqual(['List', 6, bad]);
    const points: Expression = ['List', ['Tuple', 3, 4], ['Tuple', bad, 2]];
    expect(ce.expr(['Norm', points]).evaluate().json).toEqual(['List', 5, bad]);
    expect(ce.expr(['Dot', points, ['Tuple', 1, 1]]).evaluate().json)
      .toEqual(['List', 7, bad]);
  });

  test('an absent or failed point preserves the results for other points', () => {
    const points: Expression = ['List', 'Missing', bad, ['Tuple', bad, 2], ['Tuple', 3, 4]];
    expect(ce.expr(['Norm', points]).evaluate().json)
      .toEqual(['List', 'Missing', bad, bad, 5]);
    expect(ce.expr(['Dot', points, ['Tuple', 1, 1]]).evaluate().json)
      .toEqual(['List', 'Missing', bad, bad, 7]);
    const reversed: Expression = ['Reverse', points];
    expect(ce.expr(['Norm', reversed]).evaluate().json)
      .toEqual(['List', 5, bad, bad, 'Missing']);
    expect(ce.expr(['Dot', reversed, ['Tuple', 1, 1]]).evaluate().json)
      .toEqual(['List', 7, bad, bad, 'Missing']);
    expect(ce.expr(['Norm', ['List', bad, ['Tuple', 3, 4]]]).evaluate().json)
      .toEqual(['List', bad, 5]);
  });

  test('a failed point pairs with every listed point in either operand order', () => {
    const points: Expression = ['Reverse', ['List', ['Tuple', 3, 4], ['Tuple', 5, 6]]];
    const failed: Expression = ['Tuple', bad, 1];
    for (const operands of [[failed, points], [points, failed]]) {
      expect(ce.expr(['Dot', ...operands]).evaluate().json)
        .toEqual(['List', bad, bad]);
    }
  });

  test('a conditional coordinate can still succeed', () => {
    const engine = new ComputeEngine();
    const norm = engine.expr(['Norm', ['List',
      ['If', ['Greater', 'u', 0], bad, 3], 4,
    ]]).evaluate();
    engine.assign('u', -1);
    expect(norm.evaluate().json).toEqual(5);
  });

  test('transpose moves the failed cell to its new position', () => {
    expect(ce.expr(['Transpose', matrix]).evaluate().json).toEqual([
      'List', ['List', 1, 2], ['List', bad, 3],
    ]);
  });
});

const v2_n: Expression = ['List', 7, 11];

const v7_n: Expression = ['List', 7, -2, 11, -5, 13, -7, 17];
const v9_x: Expression = [
  'List',
  'a',
  'b',
  'c',
  'd',
  'e_1',
  'f_1',
  'g',
  'h',
  'i_1',
];

const sq2_n: Expression = ['List', ['List', 1, 2], ['List', 3, 4]];

// Square matrix with some complex values
const sq4_c: Expression = [
  'List',
  ['List', ['Complex', 2, 3], 2],
  ['List', 0, ['Complex', 0, -1]],
];

// Square matrix with unknowns
const sq2_x: Expression = ['List', ['List', 'a', 'b'], ['List', 'c', 'd']];

const sq2_n2: Expression = ['List', ['List', 5, 6], ['List', 7, 8]];

const m23_n: Expression = ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]];

// Tensor of rank 3, shape [2, 3, 4]
const t234_n: Expression = [
  'List',
  ['List', ['List', 1, 2, 3, 4], ['List', 5, 6, 7, 8], ['List', 9, 10, 11, 12]],
  [
    'List',
    ['List', 13, 14, 15, 16],
    ['List', 17, 18, 19, 20],
    ['List', 21, 22, 23, 24],
  ],
];

// Tensor of shape [3, 4, 2] with unknowns
// Note: 'f' is avoided as it may be interpreted as a built-in function
const t234_x: Expression = [
  'List',
  [
    'List',
    ['List', 'a', 'b'],
    ['List', 'c', 'd'],
    ['List', 'e_1', 'f_1'],
    ['List', 'g', 'h'],
  ],
  [
    'List',
    ['List', 'i_1', 'j'],
    ['List', 'k', 'l'],
    ['List', 'm', 'n_1'],
    ['List', 'o', 'p'],
  ],
  [
    'List',
    ['List', 'q', 'r'],
    ['List', 's', 't'],
    ['List', 'u', 'v'],
    ['List', 'w', 'x_1'],
  ],
];

// Tensor of shape [2, 2, 2] - two 2×2 matrices (for batch trace testing)
// First matrix: [[1, 2], [3, 4]], Second matrix: [[5, 6], [7, 8]]
const t222_n: Expression = [
  'List',
  ['List', ['List', 1, 2], ['List', 3, 4]],
  ['List', ['List', 5, 6], ['List', 7, 8]],
];

// Tensor of shape [3, 2, 2] - three 2×2 matrices
// Matrices: [[1, 2], [3, 4]], [[5, 6], [7, 8]], [[9, 10], [11, 12]]
const t322_n: Expression = [
  'List',
  ['List', ['List', 1, 2], ['List', 3, 4]],
  ['List', ['List', 5, 6], ['List', 7, 8]],
  ['List', ['List', 9, 10], ['List', 11, 12]],
];

// Tensor of shape [2, 3, 3] - two 3×3 matrices (for testing trace over different axes)
const t233_n: Expression = [
  'List',
  ['List', ['List', 1, 2, 3], ['List', 4, 5, 6], ['List', 7, 8, 9]],
  ['List', ['List', 10, 11, 12], ['List', 13, 14, 15], ['List', 16, 17, 18]],
];

// Tensor of shape [2, 2, 2] with complex values for conjugate transpose
const t222_c: Expression = [
  'List',
  [
    'List',
    ['List', ['Complex', 1, 2], ['Complex', 3, 4]],
    ['List', ['Complex', 5, 6], ['Complex', 7, 8]],
  ],
  [
    'List',
    ['List', ['Complex', 9, 10], ['Complex', 11, 12]],
    ['List', ['Complex', 13, 14], ['Complex', 15, 16]],
  ],
];
describe('Creating matrix', () => {
  it('should create a unit pmatrix', () => {
    const result = ce.expr(['Diagonal', ['List', 1, 1, 1]]);
    // Without evaluate(), returns unevaluated expression
    expect(result.toString()).toMatchInlineSnapshot(`Diagonal([1,1,1])`);
  });

  it('should create a diagonal pmatrix', () => {
    const result = ce.expr(['Diagonal', ['List', 1, 2, 3]]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[[1,0,0],[0,2,0],[0,0,3]]`
    );
  });
});

describe('Tensor Properties', () => {
  it('should get the rank of a matrix', () => {
    const result = ce.expr(['Rank', sq2_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`2`);
  });

  it('should get the rank of a vector', () => {
    const result = ce.expr(['Rank', v2_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`1`);
  });

  it('should get the rank of a scalar', () => {
    const result = ce.expr(['Rank', 5]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`0`);
  });

  it('should get the shape of a matrix', () => {
    const result = ce.expr(['Shape', sq2_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`(2, 2)`);
  });

  it('should get the shape of a vector', () => {
    const result = ce.expr(['Shape', v2_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`(2)`);
  });

  it('should get the shape of a scalar', () => {
    const result = ce.expr(['Shape', 5]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`()`);
  });

  // The cells are unevaluated applications of an unknown function, whose
  // type may be a list, so the list type carries no dimensions.
  const unknownCells: [string, Expression, string][] = [
    ['one row', ['List', ['List', ['a', 1], ['a', 2]]], '(1, 2)'],
    [
      'two rows',
      ['List', ['List', ['a', 1], ['a', 2]], ['List', ['a', 3], ['a', 4]]],
      '(2, 2)',
    ],
    ['a vector', ['List', ['a', 1], ['a', 2], ['a', 3]], '(3)'],
    [
      'three levels',
      ['List', ['List', ['List', ['a', 1], ['a', 2]]]],
      '(1, 1, 2)',
    ],
  ];
  for (const [name, x, expected] of unknownCells)
    it(`should get the shape of a list of unknown applications: ${name} is ${expected}`, () => {
      expect(ce.expr(['Shape', x]).evaluate().toString()).toBe(expected);
    });

  it('should give a ragged list of unknown applications its outer axis', () => {
    const ragged = ['List', ['List', ['a', 1]], ['List', ['a', 2], ['a', 3]]];
    expect(
      ce
        .expr(['Shape', ragged as Expression])
        .evaluate()
        .toString()
    ).toBe('(2)');
  });

  // CE-1390: a ragged list has the axes that its items have in common, as
  // `Dimensions` in Wolfram, not the shape `()` of a scalar.
  const ragged: [string, Expression, string][] = [
    [
      'rows of different lengths',
      ['List', ['List', 5, 2, 10, 18], ['List', 1, 2, 3]],
      '(2)',
    ],
    ['a number and a row', ['List', 1, ['List', 2, 3]], '(2)'],
    ['an empty row and a row', ['List', ['List'], ['List', 1]], '(2)'],
    [
      'ragged at the third axis',
      [
        'List',
        ['List', ['List', 1, 2], ['List', 3]],
        ['List', ['List', 4, 5], ['List', 6]],
      ],
      '(2, 2)',
    ],
    [
      'ragged at the second axis, deeper rows',
      [
        'List',
        ['List', ['List', 1, 2], ['List', 3, 4]],
        ['List', ['List', 5, 6]],
      ],
      '(2)',
    ],
    [
      'Range rows of different counts',
      ['List', ['Range', 1, 3], ['Range', 1, 2]],
      '(2)',
    ],
    ['a set and a row', ['List', ['Set', 1, 2], ['List', 3, 4]], '(2)'],
    [
      'lazy rows of different counts',
      ['Map', ['Function', ['Range', 1, 'k'], 'k'], ['Range', 1, 3]],
      '(3)',
    ],
    [
      'ragged above an infinite Range cell',
      ['List', ['List', 1, 2], ['List', 3], ['Range', 1, 'PositiveInfinity']],
      '(3)',
    ],
  ];
  for (const [name, x, expected] of ragged)
    it(`should give a ragged list its common axes: ${name} is ${expected}`, () => {
      expect(ce.expr(['Shape', x]).evaluate().toString()).toBe(expected);
      expect(ce.expr(['Rank', x]).evaluate().toString()).toBe(
        `${expected.split(',').length}`
      );
    });

  it('should keep the shape of a list with a valueless list cell unknown', () => {
    const ce = new ComputeEngine();
    ce.declare('L', 'list<number>');
    const x: Expression = ['List', ['List', 1, 2], 'L'];
    const shape = ce.expr(['Shape', x]);
    // `Shape` stays unevaluated, so it does not claim to enumerate.
    expect(shape.isEnumerableCollection).not.toBe(true);
    expect(shape.evaluate().toString()).toBe('Shape([[1,2],L])');
    expect(ce.expr(['Rank', x]).evaluate().toString()).toBe('Rank([[1,2],L])');
    // Rows of different lengths are ragged whatever `L` holds.
    const y: Expression = ['List', ['List', 1, 2], ['List', 3], 'L'];
    expect(ce.expr(['Shape', y]).evaluate().toString()).toBe('(3)');
  });
});

describe('Kernel/Dimension/Degree/Hom', () => {
  it('should compute a kernel basis for a rank-deficient matrix', () => {
    const matrix: Expression = ['List', ['List', 1, 0], ['List', 0, 0]];
    const result = ce.expr(['Kernel', matrix]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[0,1]]`);
  });

  it('should return an empty kernel basis for a full-rank matrix', () => {
    const result = ce.expr(['Kernel', sq2_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[]`);
  });

  it('should compute dimensions of finite vectors and matrices', () => {
    expect(
      ce
        .expr(['Dimension', ['List', 1, 2, 3]])
        .evaluate()
        .toString()
    ).toBe('3');
    expect(ce.expr(['Dimension', m23_n]).evaluate().toString()).toBe('6');
  });

  it('should compute dim(Hom(V, W)) when dimensions are finite', () => {
    const homDim = ce
      .expr(['Dimension', ['Hom', ['List', 1, 2], ['List', 3, 4, 5]]])
      .evaluate();

    expect(homDim.toString()).toBe('6');
  });

  it('should compute degree of polynomial expressions', () => {
    const result = ce
      .expr(['Degree', ['Add', ['Power', 'x', 3], ['Multiply', 2, 'x'], 1]])
      .evaluate();
    expect(result.toString()).toBe('3');
  });

  it('should keep degree of an ambiguous symbol unevaluated', () => {
    const result = ce.expr(['Degree', 'p_1']).evaluate();
    expect(result.toString()).toBe('Degree("p_1")');
  });

  it('should evaluate Hom arguments and preserve symbolic Hom form', () => {
    const result = ce
      .expr(['Hom', ['Add', 1, 2], ['Multiply', 2, 3]])
      .evaluate();
    expect(result.toString()).toBe('Hom(3, 6)');
  });

  it('should compute kernel basis for a rectangular matrix', () => {
    // 1×3 matrix [1, 0, 0] has a 2-dimensional null space
    const matrix: Expression = ['List', ['List', 1, 0, 0]];
    const result = ce.expr(['Kernel', matrix]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[0,1,0],[0,0,1]]`);
  });

  it('should compute degree of Negate and Subtract expressions', () => {
    // deg(-x^2) = 2
    const negResult = ce
      .expr(['Degree', ['Negate', ['Power', 'x', 2]]])
      .evaluate();
    expect(negResult.toString()).toBe('2');

    // deg(x^3 - x) = 3
    const subResult = ce
      .expr(['Degree', ['Subtract', ['Power', 'x', 3], 'x']])
      .evaluate();
    expect(subResult.toString()).toBe('3');
  });

  it('should return dimension 0 for kernel of a full-rank matrix', () => {
    const result = ce.expr(['Dimension', ['Kernel', sq2_n]]).evaluate();
    expect(result.toString()).toBe('0');
  });

  // CE-1849: the operand was evaluated first, so `Dimension` counted the
  // cells of the basis (2 for the one basis vector `[-2, 1]`).
  describe('the dimension of a kernel is the number of its basis vectors', () => {
    const singular: Expression = ['List', ['List', 1, 2], ['List', 2, 4]];
    const dim = (json: Expression) => ce.expr(json).evaluate().toString();

    it('counts the basis vectors, not their cells', () => {
      expect(dim(['Kernel', singular])).toBe('[[-2,1]]');
      expect(dim(['Dimension', ['Kernel', singular]])).toBe('1');
      // A 1×3 matrix of rank 1: two basis vectors of three cells.
      expect(dim(['Dimension', ['Kernel', ['List', ['List', 1, 0, 0]]]])).toBe(
        '2'
      );
      // A matrix of floats, a `Range` row, and a scalar that is zero.
      expect(
        dim([
          'Dimension',
          ['Kernel', ['List', ['List', 1.5, 3], ['List', 3, 6]]],
        ])
      ).toBe('1');
      expect(
        dim([
          'Dimension',
          ['Kernel', ['List', ['Range', 1, 2], ['List', 2, 4]]],
        ])
      ).toBe('1');
      expect(dim(['Dimension', ['Kernel', ['Add', 1, -1]]])).toBe('1');
      expect(dim(['Dimension', ['Kernel', 5]])).toBe('0');
    });

    it('gives the same value on each route and under N()', async () => {
      const json: Expression = ['Dimension', ['Kernel', singular]];
      expect(ce.box(json).evaluate().toString()).toBe('1');
      expect(ce.expr(json).N().toString()).toBe('1');
      expect((await ce.expr(json).evaluateAsync()).toString()).toBe('1');
      expect(
        ce
          .function('Dimension', [ce.function('Kernel', [ce.box(singular)])])
          .evaluate()
          .toString()
      ).toBe('1');
      expect(
        ce
          .parse('\\dim(\\ker(\\begin{pmatrix}1&2\\\\2&4\\end{pmatrix}))')
          .evaluate()
          .toString()
      ).toBe('1');
      expect(dim(['Add', 1, json])).toBe('2');
    });

    it('reads a matrix that a variable holds', () => {
      const engine = new ComputeEngine();
      engine.declare('m', 'matrix');
      engine.assign('m', engine.box(singular));
      expect(
        engine
          .box(['Dimension', ['Kernel', 'm']])
          .evaluate()
          .toString()
      ).toBe('1');
    });

    it('stays unevaluated, with its operand evaluated, when the kernel does', () => {
      expect(dim(['Dimension', ['Kernel', 'x']])).toBe('Dimension(Kernel(x))');
      expect(
        dim([
          'Dimension',
          ['Kernel', ['List', ['List', ['Add', 'x', 'x'], 2], ['List', 2, 4]]],
        ])
      ).toBe('Dimension(Kernel([[2x,2],[2,4]]))');
    });

    it('gives the error of the kernel', () => {
      expect(
        dim([
          'Dimension',
          [
            'Kernel',
            ['List', ['List', ['List', 1, 2]], ['List', ['List', 3, 4]]],
          ],
        ])
      ).toBe('Error("expected-matrix", "[[[1,2]],[[3,4]]]")');
    });

    it('counts the elements of a kernel basis that a variable holds', () => {
      // The value of the variable is a list of rows: a 1×2 matrix.
      const engine = new ComputeEngine();
      engine.declare('k', 'list');
      engine.assign('k', engine.box(['Kernel', singular]).evaluate());
      expect(engine.box(['Dimension', 'k']).evaluate().toString()).toBe('2');
    });
  });
});

describe('Matrix addition', () => {
  it('should add a scalar to a matrix', () => {
    // Scalar + Matrix: broadcast scalar to all elements
    // [[1, 2], [3, 4]] + 10 = [[11, 12], [13, 14]]
    const result = ce.expr(['Add', sq2_n, 10]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[11,12],[13,14]]`);
  });

  it('should add two matrices', () => {
    // [[1, 2], [3, 4]] + [[5, 6], [7, 8]] = [[6, 8], [10, 12]]
    const result = ce.expr(['Add', sq2_n, sq2_n2]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[6,8],[10,12]]`);
  });

  it('should handle adding two matrices of different dimension', () => {
    // 2×3 + 2×2 → incompatible dimensions error
    const result = ce.expr(['Add', m23_n, sq2_n2]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `Error("incompatible-dimensions", "2x2 vs 2x3")`
    );
  });

  it('should add two matrices and a scalar', () => {
    // [[1, 2], [3, 4]] + 10 + [[5, 6], [7, 8]] = [[16, 18], [20, 22]]
    const result = ce.expr(['Add', sq2_n, 10, sq2_n2]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[16,18],[20,22]]`);
  });

  it('should add vectors element-wise', () => {
    // [7, 11] + [5, 6] = [12, 17]
    const result = ce.expr(['Add', v2_n, ['List', 5, 6]]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[12,17]`);
  });

  it('should add scalar to vector', () => {
    // [7, 11] + 3 = [10, 14]
    const result = ce.expr(['Add', v2_n, 3]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[10,14]`);
  });

  it('should handle symbolic matrix addition', () => {
    // [[a, b], [c, d]] + [[1, 2], [3, 4]]
    const result = ce.expr(['Add', sq2_x, sq2_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[[a + 1,b + 2],[c + 3,d + 4]]`
    );
  });

  it('should handle multiple matrix addition', () => {
    // [[1, 2], [3, 4]] + [[1, 2], [3, 4]] + [[1, 2], [3, 4]] = [[3, 6], [9, 12]]
    const result = ce.expr(['Add', sq2_n, sq2_n, sq2_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[3,6],[9,12]]`);
  });
});

describe('Multiply over matrices is presentation-independent (contracts)', () => {
  // Regression: `Multiply` of two matrices must contract (matrix product) no
  // matter how the operand is presented. Previously a matrix-valued SYMBOL
  // Hadamard'd — `skipBroadcastForVectorOps` routed to the element-wise
  // broadcast because `isTensor` keys on the node kind and misses a symbol whose
  // *value* is a matrix — diverging from the matrix-literal and
  // matrix-returning-application paths, which contract. Vectors stay Hadamard.
  const M1: Expression = ['List', ['List', 1, 2], ['List', 3, 4]];
  const M2: Expression = ['List', ['List', 5, 6], ['List', 7, 8]];
  const PRODUCT = '[[19,22],[43,50]]';

  it('contracts two matrix literals', () => {
    expect(ce.box(['Multiply', M1, M2]).evaluate().toString()).toBe(PRODUCT);
  });

  it('contracts two matrix-valued symbols (was Hadamard)', () => {
    const engine = new ComputeEngine();
    engine.assign('p', engine.box(M1));
    engine.assign('q', engine.box(M2));
    expect(engine.box(['Multiply', 'p', 'q']).evaluate().toString()).toBe(
      PRODUCT
    );
  });

  it('contracts two matrix-returning applications', () => {
    const engine = new ComputeEngine();
    engine.declare('w', '(number) -> unknown');
    engine.assign('w', engine.parse('n \\mapsto [[n, n + 1],[n + 2, n + 3]]'));
    expect(
      engine
        .box(['Multiply', ['w', 1], ['w', 5]])
        .evaluate()
        .toString()
    ).toBe(PRODUCT);
  });

  it('still Hadamards two vectors (Issue #29, unchanged)', () => {
    const engine = new ComputeEngine();
    engine.assign('u', engine.box(['List', 1, 2, 3]));
    engine.assign('v', engine.box(['List', 4, 5, 6]));
    expect(engine.box(['Multiply', 'u', 'v']).evaluate().toString()).toBe(
      '[4,10,18]'
    );
  });

  it('adds matrix-valued symbols element-wise (unchanged)', () => {
    const engine = new ComputeEngine();
    engine.assign('p', engine.box(M1));
    engine.assign('q', engine.box(M2));
    expect(engine.box(['Add', 'p', 'q']).evaluate().toString()).toBe(
      '[[6,8],[10,12]]'
    );
  });
});

describe('MatrixMultiply', () => {
  // Matrix × Matrix
  it('should multiply two square numeric matrices', () => {
    // [[1, 2], [3, 4]] × [[5, 6], [7, 8]] = [[19, 22], [43, 50]]
    const result = ce.expr(['MatrixMultiply', sq2_n, sq2_n2]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[19,22],[43,50]]`);
  });

  it('should multiply two square matrices with unknowns', () => {
    // [[a, b], [c, d]] × [[5, 6], [7, 8]]
    const result = ce.expr(['MatrixMultiply', sq2_x, sq2_n2]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[[5a + 7b,6a + 8b],[5c + 7d,6c + 8d]]`
    );
  });

  it('should multiply 2x3 matrix by 3x2 matrix', () => {
    // [[1, 2, 3], [4, 5, 6]] × [[7, 8], [9, 10], [11, 12]] = [[58, 64], [139, 154]]
    const m32: Expression = [
      'List',
      ['List', 7, 8],
      ['List', 9, 10],
      ['List', 11, 12],
    ];
    const result = ce.expr(['MatrixMultiply', m23_n, m32]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[58,64],[139,154]]`);
  });

  it('should return error for incompatible matrix dimensions', () => {
    // [[1, 2], [3, 4]] × [[1, 2, 3], [4, 5, 6]] - dimensions incompatible (2 vs 2 is OK)
    // Let's try sq2_n (2×2) × m23_n (2×3) - should work!
    const result = ce.expr(['MatrixMultiply', sq2_n, m23_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[9,12,15],[19,26,33]]`);
  });

  it('should return error for truly incompatible dimensions', () => {
    // m23_n (2×3) × sq2_n (2×2) - 3 ≠ 2, should fail
    const result = ce.expr(['MatrixMultiply', m23_n, sq2_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `Error("incompatible-dimensions", "3 vs 2")`
    );
  });

  // Matrix × Vector
  it('should multiply matrix by vector', () => {
    // [[1, 2], [3, 4]] × [7, 11] = [1*7+2*11, 3*7+4*11] = [29, 65]
    const result = ce.expr(['MatrixMultiply', sq2_n, v2_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[29,65]`);
  });

  it('should multiply 2x3 matrix by 3-vector', () => {
    // [[1, 2, 3], [4, 5, 6]] × [1, 2, 3] = [14, 32]
    const v3: Expression = ['List', 1, 2, 3];
    const result = ce.expr(['MatrixMultiply', m23_n, v3]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[14,32]`);
  });

  it('should return error for matrix × incompatible vector', () => {
    // sq2_n (2×2) × v7_n (7) - 2 ≠ 7, should fail
    const result = ce.expr(['MatrixMultiply', sq2_n, v7_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `Error("incompatible-dimensions", "2 vs 7")`
    );
  });

  // Vector × Matrix
  it('should multiply vector by matrix', () => {
    // [7, 11] × [[1, 2], [3, 4]] = [7*1+11*3, 7*2+11*4] = [40, 58]
    const result = ce.expr(['MatrixMultiply', v2_n, sq2_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[40,58]`);
  });

  it('should multiply 2-vector by 2x3 matrix', () => {
    // [1, 2] × [[1, 2, 3], [4, 5, 6]] = [9, 12, 15]
    const v2: Expression = ['List', 1, 2];
    const result = ce.expr(['MatrixMultiply', v2, m23_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[9,12,15]`);
  });

  // Vector × Vector (dot product)
  it('should compute dot product of two vectors', () => {
    // [7, 11] · [7, 11] = 49 + 121 = 170
    const result = ce.expr(['MatrixMultiply', v2_n, v2_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`170`);
  });

  it('should compute dot product of two longer vectors', () => {
    // Using first 3 elements of v7_n for simplicity
    const v3a: Expression = ['List', 1, 2, 3];
    const v3b: Expression = ['List', 4, 5, 6];
    // 1*4 + 2*5 + 3*6 = 4 + 10 + 18 = 32
    const result = ce.expr(['MatrixMultiply', v3a, v3b]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`32`);
  });

  it('should return error for incompatible vector lengths in dot product', () => {
    const v3: Expression = ['List', 1, 2, 3];
    const result = ce.expr(['MatrixMultiply', v2_n, v3]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `Error("incompatible-dimensions", "2 vs 3")`
    );
  });

  // Symbolic operations
  it('should handle symbolic matrix multiplication', () => {
    // [[a, b], [c, d]] × [[a, b], [c, d]]
    const result = ce.expr(['MatrixMultiply', sq2_x, sq2_x]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[[a^2 + b * c,a * b + b * d],[a * c + c * d,d^2 + b * c]]`
    );
  });

  // Identity matrix property
  it('should preserve matrix when multiplied by identity', () => {
    const identity: Expression = ['List', ['List', 1, 0], ['List', 0, 1]];
    const result = ce.expr(['MatrixMultiply', sq2_n, identity]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[1,2],[3,4]]`);
  });
});

describe('Multiply with tensors (matrix-product semantics)', () => {
  const ev = (expr: Expression) => ce.expr(expr).evaluate().toString();

  // Scalar × tensor: element-wise scaling (broadcast)
  it('scales a vector by a scalar', () => {
    expect(ev(['Multiply', 2, ['List', 1, 2, 3]])).toMatchInlineSnapshot(
      `[2,4,6]`
    );
  });

  it('scales a matrix by a scalar', () => {
    expect(ev(['Multiply', 2, sq2_n])).toMatchInlineSnapshot(`[[2,4],[6,8]]`);
  });

  it('keeps scalar scaling exact (rational)', () => {
    expect(
      ev(['Multiply', ['Rational', 1, 2], ['List', 2, 4, 6]])
    ).toMatchInlineSnapshot(`[1,2,3]`);
  });

  it('scales a vector of symbols', () => {
    expect(ev(['Multiply', 2, ['List', 'a', 'b', 'c']])).toMatchInlineSnapshot(
      `[2a,2b,2c]`
    );
  });

  // Two matrices: matrix product (not Hadamard)
  it('multiplies two matrices (matrix product)', () => {
    expect(ev(['Multiply', sq2_n, sq2_n2])).toMatchInlineSnapshot(
      `[[19,22],[43,50]]`
    );
  });

  // Matrix product is not commutative — order must be preserved
  it('preserves operand order (A·B ≠ B·A)', () => {
    expect(ev(['Multiply', sq2_n, sq2_n2])).toMatchInlineSnapshot(
      `[[19,22],[43,50]]`
    );
    expect(ev(['Multiply', sq2_n2, sq2_n])).toMatchInlineSnapshot(
      `[[23,34],[31,46]]`
    );
  });

  // Matrix × vector vs vector × matrix (different ranks, must not be reordered)
  it('distinguishes matrix·vector from vector·matrix', () => {
    expect(ev(['Multiply', sq2_n, ['List', 1, 1]])).toMatchInlineSnapshot(
      `[3,7]`
    );
    expect(ev(['Multiply', ['List', 1, 1], sq2_n])).toMatchInlineSnapshot(
      `[4,6]`
    );
  });

  // Vector × vector is the element-wise (Hadamard) product, mirroring Add
  // (Issue #29). Use the explicit MatrixMultiply/Dot operator for the dot
  // product.
  it('computes the element-wise product of two vectors', () => {
    expect(
      ev(['Multiply', ['List', 1, 2, 3], ['List', 4, 5, 6]])
    ).toMatchInlineSnapshot(`[4,10,18]`);
  });

  // Scalar factor applied to a matrix product
  it('applies a scalar factor to a matrix product', () => {
    expect(ev(['Multiply', 2, sq2_n, sq2_n2])).toMatchInlineSnapshot(
      `[[38,44],[86,100]]`
    );
  });

  // Three matrices fold left-to-right, in order
  it('folds three matrices in order', () => {
    const identity: Expression = ['List', ['List', 1, 0], ['List', 0, 1]];
    expect(ev(['Multiply', sq2_n, sq2_n2, identity])).toMatchInlineSnapshot(
      `[[19,22],[43,50]]`
    );
  });

  // Incompatible dimensions: the product with a matrix is the matrix
  // product, so it is the error `MatrixMultiply` gives for the same operands
  // (user decision 2026-10-22; it was an unevaluated product before).
  it('is the incompatible-dimensions error on incompatible dimensions', () => {
    expect(ev(['Multiply', ['List', 1, 2, 3], sq2_n])).toMatchInlineSnapshot(
      `Error("incompatible-dimensions", "3 vs 2")`
    );
  });

  // Pure scalar multiplication is unaffected
  it('does not affect scalar multiplication', () => {
    expect(ev(['Multiply', 2, 3, 'x'])).toMatchInlineSnapshot(`6x`);
  });
});

// Issue #29: `Multiply` over two list/vector operands must be consistent and
// element-wise, regardless of whether an operand is a plain list, an assigned
// list-valued symbol, or a non-collection-typed head over a list (e.g.
// `Sqrt(k)`). It must NOT contract to a dot product (that is `MatrixMultiply`).
describe('Multiply list consistency (Issue #29)', () => {
  const ce29 = new ComputeEngine();
  ce29.assign('k', ce29.box(['List', 1, 3, 10]));
  const ev = (expr: Expression) => ce29.box(expr).evaluate().toString();

  it('k · k is element-wise', () => {
    expect(ev(['Multiply', 'k', 'k'])).toMatchInlineSnapshot(`[1,9,100]`);
  });

  it('√k · k is element-wise and stays exact', () => {
    // The `Sqrt(k)` operand is not collection-typed, so it exercises the
    // literal-tensor path — which used to contract to a scalar dot product.
    expect(ev(['Multiply', ['Sqrt', 'k'], 'k'])).toMatchInlineSnapshot(
      `[1,3sqrt(3),10sqrt(10)]`
    );
  });

  it('k · [1,3,10] is element-wise (was 110 dot)', () => {
    expect(ev(['Multiply', 'k', ['List', 1, 3, 10]])).toMatchInlineSnapshot(
      `[1,9,100]`
    );
  });

  it('[1,2,3] · [4,5,6] is element-wise (was 32 dot)', () => {
    expect(
      ev(['Multiply', ['List', 1, 2, 3], ['List', 4, 5, 6]])
    ).toMatchInlineSnapshot(`[4,10,18]`);
  });

  it('mismatched lengths report incompatible-dimensions (was inert)', () => {
    // `Multiply` is LIFTED over these operands, so the broadcast length ruling
    // applies (docs/BROADCAST-MODEL.md) — the same error `Add` reports here.
    expect(
      ev(['Multiply', ['List', 1, 2], ['List', 1, 2, 3]])
    ).toMatchInlineSnapshot(`Error("incompatible-dimensions", "2 vs 3")`);
  });

  it('Multiply(matrix, vector) is unchanged (matrix product)', () => {
    expect(
      ev(['Multiply', ['List', ['List', 1, 2], ['List', 3, 4]], ['List', 1, 1]])
    ).toMatchInlineSnapshot(`[3,7]`);
  });

  it('explicit MatrixMultiply(v, v) still contracts to the dot product', () => {
    expect(
      ev(['MatrixMultiply', ['List', 1, 2, 3], ['List', 4, 5, 6]])
    ).toMatchInlineSnapshot(`32`);
  });

  // The rank test is PER FOLD STEP, on the accumulated product: a contraction
  // that reduces to a vector then combines element-wise with a following
  // vector. `M·u·v` = `(M·u) ⊙ v`, NOT the scalar `(M·u)·v` — a step's
  // semantics never depend on operands elsewhere in the chain.
  it('matrix·vector·vector chain: contract, then element-wise', () => {
    const identity: Expression = ['List', ['List', 1, 0], ['List', 0, 1]];
    expect(
      ev(['Multiply', identity, ['List', 2, 3], ['List', 5, 7]])
    ).toMatchInlineSnapshot(`[10,21]`);
    expect(
      ev(['Multiply', ['List', 2, 3], ['List', 5, 7], identity])
    ).toMatchInlineSnapshot(`[10,21]`);
  });
});

describe('Hadamard product (\\odot)', () => {
  const ev = (expr: Expression) => ce.expr(expr).evaluate().toString();

  it('parses `\\odot` to HadamardProduct', () => {
    expect(ce.parse('[1,2,3] \\odot [4,5,6]').json).toMatchInlineSnapshot(`
      [
        HadamardProduct,
        [
          List,
          1,
          2,
          3,
        ],
        [
          List,
          4,
          5,
          6,
        ],
      ]
    `);
  });

  it('multiplies vectors element-wise', () => {
    expect(
      ev(['HadamardProduct', ['List', 1, 2, 3], ['List', 4, 5, 6]])
    ).toMatchInlineSnapshot(`[4,10,18]`);
  });

  it('multiplies matrices element-wise', () => {
    expect(ev(['HadamardProduct', sq2_n, sq2_n2])).toMatchInlineSnapshot(
      `[[5,12],[21,32]]`
    );
  });

  it('multiplies symbolic entries element-wise', () => {
    expect(
      ev(['HadamardProduct', ['List', 'a', 'b'], ['List', 'c', 'd']])
    ).toMatchInlineSnapshot(`[a * c,b * d]`);
  });

  it('errors on incompatible shapes', () => {
    expect(
      ev(['HadamardProduct', ['List', 1, 2, 3], ['List', 1, 2]])
    ).toMatchInlineSnapshot(`Error("incompatible-dimensions", "3 vs 2")`);
  });

  it('differs from the matrix product', () => {
    // Hadamard is element-wise; `*` is the matrix product.
    expect(ev(['HadamardProduct', sq2_n, sq2_n2])).toMatchInlineSnapshot(
      `[[5,12],[21,32]]`
    );
    expect(ev(['Multiply', sq2_n, sq2_n2])).toMatchInlineSnapshot(
      `[[19,22],[43,50]]`
    );
  });

  it('round-trips through LaTeX', () => {
    expect(ce.parse('[1,2,3] \\odot [4,5,6]').latex).toContain('\\odot');
  });
});

describe('Matrix juxtaposition and subtraction', () => {
  const M = String.raw`\begin{pmatrix}1&2\\3&4\end{pmatrix}`;
  const N = String.raw`\begin{pmatrix}5&6\\7&8\end{pmatrix}`;
  const evL = (latex: string) => ce.parse(latex).evaluate().toString();

  // Juxtaposed matrices form the matrix product (not a Tuple). The
  // `Matrix(…)` wrapper reports `isIndexedCollection === false`, so
  // `InvisibleOperator` used to fall through to `Tuple`.
  it('parses juxtaposed matrices as a product', () => {
    expect(ce.parse(M + N).json[0]).toBe('Multiply');
  });

  it('evaluates juxtaposed matrices to the matrix product', () => {
    expect(evL(M + N)).toMatchInlineSnapshot(`[[19,22],[43,50]]`);
  });

  it('scales a juxtaposed scalar·matrix', () => {
    expect(evL('2' + M)).toMatchInlineSnapshot(`[[2,4],[6,8]]`);
  });

  // Matrix subtraction (regression: `Negate` of a matrix-valued product was
  // left undistributed, so `Add`/`Subtract` broadcast it into a bogus
  // rank-4 result).
  it('subtracts two matrix products to zero', () => {
    expect(evL(M + N + '-' + M + String.raw`\cdot ` + N)).toMatchInlineSnapshot(
      `[[0,0],[0,0]]`
    );
  });

  it('computes the commutator AB - BA', () => {
    expect(evL(M + N + '-' + N + M)).toMatchInlineSnapshot(`[[-4,-12],[12,4]]`);
  });

  it('negates a matrix product element-wise', () => {
    expect(
      ce
        .box(['Negate', ['Multiply', sq2_n, sq2_n2]])
        .evaluate()
        .toString()
    ).toMatchInlineSnapshot(`[[-19,-22],[-43,-50]]`);
  });
});

describe('Element-wise functions over matrix-valued sub-expressions', () => {
  // A unary broadcastable function applied to an operand that only becomes a
  // collection *after* evaluation (e.g. a matrix product) must still
  // distribute element-wise. `Multiply(M, I)` evaluates to `M` but reaches the
  // function as an unevaluated `Multiply`, exercising the post-evaluation
  // broadcast path.
  const I: Expression = ['List', ['List', 1, 0], ['List', 0, 1]];
  const prod = (m: Expression): Expression => ['Multiply', m, I];
  const ev = (expr: Expression) => ce.box(expr).evaluate().toString();

  it('Sqrt distributes over a matrix product', () => {
    expect(
      ev(['Sqrt', prod(['List', ['List', 4, 9], ['List', 16, 25]])])
    ).toMatchInlineSnapshot(`[[2,3],[4,5]]`);
  });

  it('Sin distributes over a matrix product', () => {
    expect(ev(['Sin', ['Multiply', sq2_n, sq2_n2]])).toMatchInlineSnapshot(
      `[[sin(19),sin(22)],[sin(43),sin(50)]]`
    );
  });

  it('Abs distributes over a matrix product', () => {
    expect(
      ev(['Abs', prod(['List', ['List', -1, 2], ['List', -3, 4]])])
    ).toMatchInlineSnapshot(`[[1,2],[3,4]]`);
  });

  it('does not affect scalar function calls', () => {
    expect(ev(['Sqrt', 9])).toMatchInlineSnapshot(`3`);
    expect(ev(['Sin', 'x'])).toMatchInlineSnapshot(`sin(x)`);
    expect(ev(['Abs', -3])).toMatchInlineSnapshot(`3`);
  });
});

describe('Flatten', () => {
  it('should flatten a scalar', () => {
    const result = ce.expr(['Flatten', 42]).evaluate();
    // Scalar flattens to single-element list
    expect(result.toString()).toMatchInlineSnapshot(`[42]`);
  });

  it('should flatten a numeric vector', () => {
    const result = ce.expr(['Flatten', v7_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[7,-2,11,-5,13,-7,17]`);
  });

  it('should flatten a numeric matrix', () => {
    const result = ce.expr(['Flatten', sq2_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[1,2,3,4]`);
  });

  it('should flatten a matrix with unknowns', () => {
    const result = ce.expr(['Flatten', sq2_x]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[a,b,c,d]`);
  });

  it('should flatten a numeric tensor', () => {
    const result = ce.expr(['Flatten', t234_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24]`
    );
  });

  it('should flatten a tensor with unknowns', () => {
    const result = ce.expr(['Flatten', t234_x]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[a,b,c,d,"e_1","f_1",g,h,"i_1",j,k,l,m,"n_1",o,p,q,r,s,t,u,v,w,"x_1"]`
    );
  });

  it('should flatten one level with an explicit depth', () => {
    const result = ce
      .expr(['Flatten', ['List', ['List', 1, ['List', 2]], ['List', 3]], 1])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[1,[2],3]`);
  });

  it('should flatten multiple levels with an explicit depth', () => {
    const result = ce
      .expr(['Flatten', ['List', ['List', 1, ['List', 2]], ['List', 3]], 2])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[1,2,3]`);
  });

  it('should leave nesting untouched at depth 0', () => {
    const result = ce
      .expr(['Flatten', ['List', ['List', 1, 2], ['List', 3, 4]], 0])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[1,2],[3,4]]`);
  });

  it('should keep the full-flatten behavior when no depth is given (regression)', () => {
    const result = ce
      .expr(['Flatten', ['List', ['List', 1, 2], ['List', 3, 4]]])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[1,2,3,4]`);
  });

  it('should fully flatten a RAGGED nested list with no depth (finding 5)', () => {
    // Non-uniform rows: not a tensor, so the fast `tensor.flatten()` path does
    // not apply. The no-depth default is "flatten completely" (Wolfram), which
    // must match `Flatten(list, ∞)` — previously this was a no-op that returned
    // the input unchanged.
    const result = ce
      .expr(['Flatten', ['List', ['List', 1, 'x'], ['List', 2]]])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[1,x,2]`);
  });

  it('should fully flatten a deeply-nested ragged list with no depth (finding 5)', () => {
    const result = ce
      .expr([
        'Flatten',
        ['List', ['List', ['List', 1, 2]], ['List', ['List', 3], 'y']],
      ])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[1,2,3,y]`);
  });

  it('no-depth ragged flatten equals depth-∞ flatten (finding 5)', () => {
    const ragged = ['List', ['List', 1, 'x'], ['List', 2]];
    const noDepth = ce.expr(['Flatten', ragged]).evaluate().toString();
    const bigDepth = ce.expr(['Flatten', ragged, 1000]).evaluate().toString();
    expect(noDepth).toEqual(bigDepth);
  });
});

describe('Transpose', () => {
  it('should transpose a scalar', () => {
    const result = ce.expr(['Transpose', 42]).evaluate();
    // Scalar transpose returns the scalar itself
    expect(result.toString()).toMatchInlineSnapshot(`42`);
  });

  it('should transpose a numeric vector', () => {
    const result = ce.expr(['Transpose', v7_n]).evaluate();
    // Vector (rank 1) transpose returns the vector itself
    expect(result.toString()).toMatchInlineSnapshot(`[7,-2,11,-5,13,-7,17]`);
  });

  it('should transpose a numeric matrix', () => {
    const result = ce.expr(['Transpose', sq2_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[1,3],[2,4]]`);
  });

  it('preserves Boolean cells when transposing a rectangular matrix', () => {
    const expr = ce.expr(['Transpose', ['List', ['List', 'True', 'False']]]);
    expect(expr.evaluate().json).toEqual([
      'List',
      ['List', 'True'],
      ['List', 'False'],
    ]);
  });

  it.each(['Transpose', 'ConjugateTranspose'])(
    '%s waits for an assigned axis and declines out-of-range axes',
    (operator) => {
      const engine = new ComputeEngine();
      engine.declare('axis', 'integer');
      const matrix = engine.expr([
        'List',
        ['List', 1, 2, 3],
        ['List', 4, 5, 6],
      ]);
      const expr = engine.expr([operator, matrix, 'axis', 2]);
      expect(expr.evaluate().json).toEqual(expr.json);

      engine.assign('axis', 1);
      expect(expr.evaluate().json).toEqual([
        'List',
        ['List', 1, 4],
        ['List', 2, 5],
        ['List', 3, 6],
      ]);

      for (const [a, b] of [
        [0, 2],
        [3, 3],
      ]) {
        const invalid = engine.expr([operator, matrix, a, b]);
        expect(invalid.evaluate().json).toEqual(invalid.json);
      }
    }
  );

  it('should transpose a matrix with unknowns', () => {
    const result = ce.expr(['Transpose', sq2_x]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[a,c],[b,d]]`);
  });

  it('should transpose a numeric tensor', () => {
    const result = ce.expr(['Transpose', t234_n]).evaluate();
    // For rank-3 tensor [2, 3, 4], swaps last two axes -> [2, 4, 3]
    expect(result.toString()).toMatchInlineSnapshot(
      `[[[1,5,9],[2,6,10],[3,7,11],[4,8,12]],[[13,17,21],[14,18,22],[15,19,23],[16,20,24]]]`
    );
  });

  it('should transpose a tensor with unknowns', () => {
    const result = ce.expr(['Transpose', t234_x]).evaluate();
    // For rank-3 tensor [3, 4, 2], swaps last two axes -> [3, 2, 4]
    expect(result.toString()).toMatchInlineSnapshot(
      `[[[a,c,"e_1",g],[b,d,"f_1",h]],[["i_1",k,m,o],[j,l,"n_1",p]],[[q,s,u,w],[r,t,v,"x_1"]]]`
    );
  });

  // Regression: with no type handler, `Transpose` reported the signature's
  // generic `value`, so an unevaluated `Transpose(m)` was rejected as an
  // operand of matrix arithmetic (`incompatible-type` inside `Multiply`).
  it('reports the transposed static type (element type kept, axes swapped)', () => {
    const m23 = ce.expr(['List', ['List', 1, 2, 3], ['List', 4, 5, 6]]);
    expect(ce.expr(['Transpose', m23]).type.toString()).toBe(
      'matrix<integer^(3x2)>'
    );
    expect(ce.expr(['ConjugateTranspose', m23]).type.toString()).toBe(
      'matrix<integer^(3x2)>'
    );
    // Vector: transpose is the identity, type included.
    expect(ce.expr(['Transpose', ['List', 1, 2, 3]]).type.toString()).toBe(
      'vector<integer^3>'
    );
  });
});

describe('ConjugateTranspose', () => {
  it('should conjugate transpose a scalar', () => {
    const result = ce.expr(['ConjugateTranspose', 42]).evaluate();
    // Scalar conjugate transpose returns the conjugate (42 for real)
    expect(result.toString()).toMatchInlineSnapshot(`42`);
  });

  it('should conjugate transpose a numeric vector', () => {
    const result = ce.expr(['ConjugateTranspose', v7_n]).evaluate();
    // Vector (rank 1) conjugate transpose returns the conjugated vector
    expect(result.toString()).toMatchInlineSnapshot(`[7,-2,11,-5,13,-7,17]`);
  });

  it('should conjugate transpose a numeric matrix', () => {
    const result = ce.expr(['ConjugateTranspose', sq2_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[1,3],[2,4]]`);
  });

  it('should conjugate transpose a complex matrix', () => {
    const result = ce.expr(['ConjugateTranspose', sq4_c]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[(2 - 3i),0],[2,i]]`);
  });

  it('conjugates a rectangular matrix without permuting equal axes', () => {
    const row = ce.expr(['List', ['List', ['Complex', 1, 2], 3]]);
    expect(ce.expr(['ConjugateTranspose', row, 1, 1]).evaluate().json).toEqual([
      'List',
      ['List', ['Complex', 1, -2], 3],
    ]);
    expect(ce.expr(['Transpose', row, 1, 1]).evaluate().json).toEqual(row.json);
  });

  it('conjugates machine-complex cells of a tensor without permuting equal axes', () => {
    const tensor = ce.expr([
      'List',
      ['List', ['List', ['Complex', 1, 2.5], 3]],
    ]);
    expect(
      ce.expr(['ConjugateTranspose', tensor, 3, 3]).evaluate().json
    ).toEqual([
      'List',
      ['List', ['List', ['Complex', 1, -2.5], { num: '3.0' }]],
    ]);
  });

  it('should conjugate transpose a matrix with unknowns', () => {
    const result = ce.expr(['ConjugateTranspose', sq2_x]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[[Conjugate(a),Conjugate(c)],[Conjugate(b),Conjugate(d)]]`
    );
  });

  it('should conjugate transpose a numeric tensor', () => {
    const result = ce.expr(['ConjugateTranspose', t234_n]).evaluate();
    // For rank-3 tensor [2, 3, 4], swaps last two axes -> [2, 4, 3]
    expect(result.toString()).toMatchInlineSnapshot(
      `[[[1,5,9],[2,6,10],[3,7,11],[4,8,12]],[[13,17,21],[14,18,22],[15,19,23],[16,20,24]]]`
    );
  });

  it('should conjugate transpose a tensor with unknowns', () => {
    const result = ce.expr(['ConjugateTranspose', t234_x]).evaluate();
    // For rank-3 tensor [3, 4, 2], swaps last two axes and conjugates -> [3, 2, 4]
    expect(result.toString()).toMatchInlineSnapshot(
      `[[[Conjugate(a),Conjugate(c),Conjugate("e_1"),Conjugate(g)],[Conjugate(b),Conjugate(d),Conjugate("f_1"),Conjugate(h)]],[[Conjugate("i_1"),Conjugate(k),Conjugate(m),Conjugate(o)],[Conjugate(j),Conjugate(l),Conjugate("n_1"),Conjugate(p)]],[[Conjugate(q),Conjugate(s),Conjugate(u),Conjugate(w)],[Conjugate(r),Conjugate(t),Conjugate(v),Conjugate("x_1")]]]`
    );
  });
});

describe('Determinant', () => {
  it('should calculate the determinant of a scalar', () => {
    const result = ce.expr(['Determinant', 42]).evaluate();
    // Type checking rejects scalar before evaluation can return the scalar
    expect(result.toString()).toMatchInlineSnapshot(
      `Error(ErrorCode("incompatible-type", "matrix", "42"), 42)`
    );
  });

  it('should calculate the determinant of a numeric vector', () => {
    const result = ce.expr(['Determinant', v7_n]).evaluate();
    // Type checking rejects vector (not a matrix).
    // Phase C representation unification: literal lists type honestly
    // (list<finite_…^dims>).
    expect(result.toString()).toMatchInlineSnapshot(
      `Error(ErrorCode("incompatible-type", "matrix", "vector<integer^7>"), [7,-2,11,-5,13,-7,17])`
    );
  });

  it('should calculate the determinant of a numeric matrix', () => {
    const result = ce.expr(['Determinant', sq2_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`-2`);
  });

  it('should calculate the determinant of a matrix with unknowns', () => {
    const result = ce.expr(['Determinant', sq2_x]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`-b * c + a * d`);
  });

  it('should calculate the determinant of a numeric tensor', () => {
    const result = ce.expr(['Determinant', t234_n]).evaluate();
    // Type checking rejects tensor (not a 2D matrix)
    expect(result.toString()).toMatchInlineSnapshot(
      `Error(ErrorCode("incompatible-type", "matrix", "tensor<integer^(2x3x4)>"), [[[1,2,3,4],[5,6,7,8],[9,10,11,12]],[[13,14,15,16],[17,18,19,20],[21,22,23,24]]])`
    );
  });

  it('should calculate the determinant of a tensor with unknowns', () => {
    const result = ce.expr(['Determinant', t234_x]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `Error(ErrorCode("incompatible-type", "matrix", "tensor<number^(3x4x2)>"), [[[a,b],[c,d],["e_1","f_1"],[g,h]],[["i_1",j],[k,l],[m,"n_1"],[o,p]],[[q,r],[s,t],[u,v],[w,"x_1"]]])`
    );
  });
});

describe('Trace', () => {
  it('should calculate the trace of a scalar', () => {
    const result = ce.expr(['Trace', 42]).evaluate();
    // Trace of scalar is the scalar itself
    expect(result.toString()).toMatchInlineSnapshot(`42`);
  });

  it('should calculate the trace of a numeric vector', () => {
    const result = ce.expr(['Trace', v7_n]).evaluate();
    // Vector (rank 1) - trace not defined
    expect(result.toString()).toMatchInlineSnapshot(
      `Error("expected-matrix-or-tensor", "[7,-2,11,-5,13,-7,17]")`
    );
  });

  it('should calculate the trace of a numeric matrix', () => {
    const result = ce.expr(['Trace', sq2_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`5`);
  });

  it('should calculate the trace of a matrix with unknowns', () => {
    const result = ce.expr(['Trace', sq2_x]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`a + d`);
  });

  it('should reject trace for non-square last two axes', () => {
    // Tensor with shape [2, 3, 4] - last two axes (3 and 4) are not equal
    const result = ce.expr(['Trace', t234_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `Error("expected-square-matrix", "[[[1,2,3,4],[5,6,7,8],[9,10,11,12]],[[13,14,15,16],[17,18,19,20],[21,22,23,24]]]")`
    );
  });

  it('should reject trace for non-square tensor slices', () => {
    // Tensor with shape [3, 4, 2] - last two axes (4 and 2) are not equal
    const result = ce.expr(['Trace', t234_x]).evaluate();
    expect(result.toString()).toContain('expected-square-matrix');
  });
});

describe('Reshape', () => {
  it('should reshape a scalar', () => {
    const result = ce.expr(['Reshape', 42, ['Tuple', 2, 2]]).evaluate();
    // Scalar is replicated to fill target shape
    expect(result.toString()).toMatchInlineSnapshot(`[[42,42],[42,42]]`);
  });

  it('should reshape a scalar', () => {
    const result = ce.expr(['Reshape', 42, ['Tuple']]).evaluate();
    // Empty shape returns scalar
    expect(result.toString()).toMatchInlineSnapshot(`42`);
  });

  it('should reshape a numeric vector, extending it', () => {
    const result = ce.expr(['Reshape', v7_n, ['Tuple', 3, 3]]).evaluate();
    // APL-style cycling: elements repeat to fill target shape
    expect(result.toString()).toMatchInlineSnapshot(
      `[[7,-2,11],[-5,13,-7],[17,7,-2]]`
    );
  });

  it('should reshape a numeric vector, contracting it', () => {
    const result = ce.expr(['Reshape', v7_n, ['Tuple', 2, 2]]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[7,-2],[11,-5]]`);
  });

  it('should reshape a numeric vector, expanding it', () => {
    const result = ce.expr(['Reshape', v7_n, ['Tuple', 3, 3]]).evaluate();
    // APL-style cycling: elements repeat to fill target shape
    expect(result.toString()).toMatchInlineSnapshot(
      `[[7,-2,11],[-5,13,-7],[17,7,-2]]`
    );
  });

  it('should reshape a general vector', () => {
    const result = ce.expr(['Reshape', v9_x, ['Tuple', 3, 3]]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[[a,b,c],[d,"e_1","f_1"],[g,h,"i_1"]]`
    );
  });

  it('should reshape a general vector, extending it', () => {
    const result = ce.expr(['Reshape', v9_x, ['Tuple', 3, 4]]).evaluate();
    // Cycling fills remaining slots with elements from the beginning
    expect(result.toString()).toMatchInlineSnapshot(
      `[[a,b,c,d],["e_1","f_1",g,h],["i_1",a,b,c]]`
    );
  });

  it('should reshape a general vector, contracting it', () => {
    const result = ce.expr(['Reshape', v9_x, ['Tuple', 2, 3]]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[[a,b,c],[d,"e_1","f_1"]]`
    );
  });

  it('should reshape a general vector to a tensor', () => {
    const result = ce.expr(['Reshape', v9_x, ['Tuple', 2, 3, 2]]).evaluate();
    // Cycling fills the 3D tensor from the 1D vector
    expect(result.toString()).toMatchInlineSnapshot(
      `[[[a,b],[c,d],["e_1","f_1"]],[[g,h],["i_1",a],[b,c]]]`
    );
  });

  it('should reshape a numeric matrix', () => {
    const result = ce.expr(['Reshape', sq2_n, ['Tuple', 2, 2]]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[1,2],[3,4]]`);
  });

  it('should reshape a matrix with unknowns', () => {
    const result = ce.expr(['Reshape', sq2_x, ['Tuple', 2, 2]]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[a,b],[c,d]]`);
  });

  it('should reshape a numeric tensor', () => {
    const result = ce.expr(['Reshape', t234_n, ['Tuple', 2, 2, 3]]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[[[1,2,3],[4,5,6]],[[7,8,9],[10,11,12]]]`
    );
  });

  it('should reshape a tensor with unknowns', () => {
    const result = ce.expr(['Reshape', t234_x, ['Tuple', 2, 2, 3]]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[[[a,b,c],[d,"e_1","f_1"]],[[g,h,"i_1"],[j,k,l]]]`
    );
  });

  it('has a static type with the target shape', () => {
    // Each cell of the result is a cell of the operand, so the result has
    // the cell type of the operand (`integer` here).
    const six = ['List', 1, 2, 3, 4, 5, 6];
    expect(ce.expr(['Reshape', six, ['Tuple', 2, 3]]).type.toString()).toBe(
      'matrix<integer^(2x3)>'
    );
    expect(ce.expr(['Reshape', six, ['Tuple', 3, 1, 2]]).type.toString()).toBe(
      'tensor<integer^(3x1x2)>'
    );
    expect(ce.expr(['Reshape', six, ['Tuple', 6]]).type.toString()).toBe(
      'vector<integer^6>'
    );
    expect(ce.expr(['Reshape', 42, ['Tuple', 2, 2]]).type.toString()).toBe(
      'matrix<integer^(2x2)>'
    );

    // Each static type must hold the evaluated value. The type handler reads
    // number literals only, so an extent that is a symbol makes the shape
    // unreadable: the static type is then a tensor of unknown rank
    // (`tensor<integer>`), which holds the 2×2 matrix the evaluation gives
    // when `n` is 2. The empty shape `()` evaluates to a scalar (the first
    // cell), so its static type is the cell type, `integer`, not a list. A fresh engine keeps the
    // assignment of `n` out of the shared engine.
    const ce2 = new ComputeEngine();
    ce2.assign('n', 2);
    ce2.declare('m', 'integer');
    const cases: [Expression, string][] = [
      [['Reshape', six, ['Tuple', 'n', 2]], 'tensor<integer>'],
      [['Reshape', six, ['Tuple', 'm', 2]], 'tensor<integer>'],
      [['Reshape', 42, ['Tuple', 'n', 2]], 'tensor<integer>'],
      [['Reshape', six, ['Tuple']], 'integer'],
      [['Reshape', 42, ['Tuple']], 'integer'],
      [['Reshape', six, ['Tuple', 6]], 'vector<integer^6>'],
      [['Reshape', six, ['Tuple', 2, 3]], 'matrix<integer^(2x3)>'],
    ];
    for (const [json, staticType] of cases) {
      const expr = ce2.box(json);
      expect(expr.type.toString()).toBe(staticType);
      expect(expr.evaluate().type.matches(expr.type)).toBe(true);
    }
    expect(
      ce2
        .box(['Reshape', six, ['Tuple', 'n', 2]])
        .evaluate()
        .toString()
    ).toBe('[[1,2],[3,4]]');
    expect(
      ce2
        .box(['Reshape', six, ['Tuple']])
        .evaluate()
        .toString()
    ).toBe('1');

    // An extent with no value keeps the call unevaluated (it built an empty
    // list), and the static type `tensor` holds the value that a later
    // assignment gives.
    const pending = ce2.box(['Reshape', six, ['Tuple', 'm', 2]]);
    expect(pending.evaluate().toString()).toBe(
      'Reshape([1,2,3,4,5,6], (m, 2))'
    );
    ce2.assign('m', 3);
    const reshaped = pending.evaluate();
    expect(reshaped.toString()).toBe('[[1,2],[3,4],[5,6]]');
    expect(reshaped.type.matches(pending.type)).toBe(true);
    // An extent that is not a non-negative integer keeps the call
    // unevaluated too: these built a ragged or an empty list.
    for (const extent of [2.5, -1]) {
      const bad = ce2.box(['Reshape', six, ['Tuple', extent, 2]]);
      expect(bad.evaluate().operator).toBe('Reshape');
    }
  });
});

describe('Inverse', () => {
  it('should calculate the inverse of a scalar', () => {
    const result = ce.expr(['Inverse', 42]).evaluate();
    // Type checking rejects scalar before evaluation can return 1/scalar
    expect(result.toString()).toMatchInlineSnapshot(
      `Error(ErrorCode("incompatible-type", "matrix", "42"), 42)`
    );
  });

  it('rejects a scalar operand on the parse route', () => {
    // The signature is `(matrix) -> matrix`, so a number operand is an
    // `incompatible-type` error on every route: the evaluate handler has no
    // scalar branch.
    expect(ce.parse('\\operatorname{Inverse}(5)').evaluate().toString()).toBe(
      'Error(ErrorCode("incompatible-type", "matrix", "5"), 5)'
    );
  });

  it('should calculate the inverse of a numeric vector', () => {
    const result = ce.expr(['Inverse', v7_n]).evaluate();
    // Type checking rejects vector (not a matrix).
    // Phase C representation unification: literal lists type honestly
    // (list<finite_…^dims>).
    expect(result.toString()).toMatchInlineSnapshot(
      `Error(ErrorCode("incompatible-type", "matrix", "vector<integer^7>"), [7,-2,11,-5,13,-7,17])`
    );
  });

  it('should calculate the inverse of a numeric matrix', () => {
    const result = ce.expr(['Inverse', sq2_n]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[-2,1],[3/2,-1/2]]`);
  });

  it('should calculate the inverse of a matrix with unknowns', () => {
    const result = ce.expr(['Inverse', sq2_x]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[[d / (-b * c + a * d),-b / (-b * c + a * d)],[-c / (-b * c + a * d),a / (-b * c + a * d)]]`
    );
  });

  it('should calculate the inverse of a numeric tensor', () => {
    const result = ce.expr(['Inverse', t234_n]).evaluate();
    // Type checking rejects tensor (not a 2D matrix)
    expect(result.toString()).toMatchInlineSnapshot(
      `Error(ErrorCode("incompatible-type", "matrix", "tensor<integer^(2x3x4)>"), [[[1,2,3,4],[5,6,7,8],[9,10,11,12]],[[13,14,15,16],[17,18,19,20],[21,22,23,24]]])`
    );
  });

  it('should calculate the inverse of a numeric tensor', () => {
    const result = ce.expr(['Inverse', t234_x]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `Error(ErrorCode("incompatible-type", "matrix", "tensor<number^(3x4x2)>"), [[[a,b],[c,d],["e_1","f_1"],[g,h]],[["i_1",j],[k,l],[m,"n_1"],[o,p]],[[q,r],[s,t],[u,v],[w,"x_1"]]])`
    );
  });

  // Exactness contract: an exact integer/rational matrix inverts to an exact
  // rational matrix under `evaluate()`; only `.N()` floats.
  it('inverts an exact integer matrix exactly (not to floats)', () => {
    const A: Expression = ['List', ['List', 2, 1], ['List', 1, 3]];
    const result = ce.expr(['Inverse', A]).evaluate();
    expect(result.toString()).toEqual('[[3/5,-1/5],[-1/5,2/5]]');
    // The result carries a matrix type (not `list<list<…>>`). Since honest
    // List typing (tensor-unification Phase A) the element type is precise
    // (e.g. `matrix<rational^(2x2)>`) — assert matrix-ness via matches.
    expect(result.type.matches('matrix<2x2>')).toBe(true);
  });

  it('inverts an exact-radical 2x2 matrix exactly', () => {
    const A: Expression = [
      'List',
      ['List', ['Sqrt', 2], 1],
      ['List', 1, ['Sqrt', 2]],
    ];
    const result = ce.expr(['Inverse', A]).evaluate();
    expect(result.json).toEqual([
      'List',
      ['List', ['Sqrt', 2], -1],
      ['List', -1, ['Sqrt', 2]],
    ]);
    expect(result.type.matches('matrix<2x2>')).toBe(true);
  });

  it('inverts an exact-radical 3x3 matrix exactly', () => {
    const A: Expression = [
      'List',
      ['List', ['Sqrt', 2], 0, 0],
      ['List', 0, ['Sqrt', 3], 0],
      ['List', 0, 0, 2],
    ];
    const result = ce.expr(['Inverse', A]).evaluate();
    expect(result.json).toEqual([
      'List',
      ['List', ['Divide', ['Sqrt', 2], 2], 0, 0],
      ['List', 0, ['Divide', ['Sqrt', 3], 3], 0],
      ['List', 0, 0, ['Rational', 1, 2]],
    ]);
    expect(result.type.matches('matrix<3x3>')).toBe(true);
  });

  it('floats the exact inverse under .N()', () => {
    const A: Expression = ['List', ['List', 2, 1], ['List', 1, 3]];
    expect(ce.expr(['Inverse', A]).N().toString()).toEqual(
      '[[0.6,-0.2],[-0.2,0.4]]'
    );
  });

  it('inverts a genuinely inexact (float) matrix numerically', () => {
    // 0.5 is inexact, so the exact path does not fire.
    const A: Expression = ['List', ['List', 0.5, 1], ['List', 1, 3]];
    expect(ce.expr(['Inverse', A]).evaluate().toString()).toEqual(
      '[[6,-2],[-2,1]]'
    );
  });

  // The static type of `Inverse` is the type of the power with exponent -1:
  // an integer matrix has an inverse with real entries (not `rational`: a
  // cell typed `integer` can be a float such as `2.0`), and a non-square
  // matrix (which has no inverse) keeps the declared `matrix`.
  it('is typed with the entries and shape of the inverse', () => {
    const A: Expression = ['List', ['List', 2, 1], ['List', 1, 3]];
    expect(ce.expr(['Inverse', A]).type.toString()).toBe('matrix<real^(2x2)>');
    expect(ce.expr(['Inverse', A]).type.toString()).toBe(
      ce.expr(['MatrixPower', A, -1]).type.toString()
    );
    // A real cell can be subnormal, and its reciprocal overflows to an
    // infinity: no cell tier is claimed.
    const F: Expression = ['List', ['List', 0.5, 1], ['List', 1, 3]];
    expect(ce.expr(['Inverse', F]).type.toString()).toBe('matrix<2x2>');
    const N: Expression = ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]];
    expect(ce.expr(['Inverse', N]).type.toString()).toBe('matrix');
    expect(ce.expr(['Inverse', N]).evaluate().toString()).toBe(
      'Error("expected-square-matrix", "[[1,2,3],[4,5,6]]")'
    );
  });

  it('returns a matrix-typed result that Dot accepts', () => {
    const A: Expression = ['List', ['List', 2, 1], ['List', 1, 3]];
    const b: Expression = ['List', 1, 1];
    // Dot(A⁻¹, b) solves A·x = b: x = [2/5, 1/5].
    expect(
      ce
        .expr(['Dot', ['Inverse', A], b])
        .evaluate()
        .toString()
    ).toEqual('[2/5,1/5]');
  });
});

describe('LinearSolve', () => {
  it('solves an exact 2x2 system exactly', () => {
    const A: Expression = ['List', ['List', 2, 1], ['List', 1, 3]];
    const b: Expression = ['List', 1, 1];
    expect(ce.expr(['LinearSolve', A, b]).evaluate().toString()).toEqual(
      '[2/5,1/5]'
    );
  });

  it('solves an exact 3x3 system exactly', () => {
    const A: Expression = [
      'List',
      ['List', 2, 1, 1],
      ['List', 1, 3, 2],
      ['List', 1, 0, 0],
    ];
    const b: Expression = ['List', 4, 5, 6];
    expect(ce.expr(['LinearSolve', A, b]).evaluate().toString()).toEqual(
      '[6,15,-23]'
    );
  });

  it('floats the solution under .N()', () => {
    const A: Expression = ['List', ['List', 2, 1], ['List', 1, 3]];
    const b: Expression = ['List', 1, 1];
    expect(ce.expr(['LinearSolve', A, b]).N().toString()).toEqual('[0.4,0.2]');
  });

  // CE-3553: a singular matrix of real numbers gives an error, with
  // `evaluate()` and with `N()`, for a vector and for a matrix right side.
  it('errors on a singular system', () => {
    const A: Expression = ['List', ['List', 1, 2], ['List', 2, 4]];
    const b: Expression = ['List', 1, 1];
    const B: Expression = ['List', ['List', 1, 0], ['List', 0, 1]];
    const error = 'Error("singular-matrix", "[[1,2],[2,4]]")';
    expect(ce.expr(['LinearSolve', A, b]).evaluate().toString()).toEqual(error);
    expect(ce.expr(['LinearSolve', A, b]).N().toString()).toEqual(error);
    expect(ce.expr(['LinearSolve', A, B]).evaluate().toString()).toEqual(error);
  });

  it('Inverse and a negative power of a singular matrix are an error', () => {
    const A: Expression = ['List', ['List', 1, 2], ['List', 2, 4]];
    const error = 'Error("singular-matrix", "[[1,2],[2,4]]")';
    for (const e of [
      ['Inverse', A],
      ['Power', A, -1],
      ['MatrixPower', A, -2],
    ] as Expression[]) {
      expect(ce.expr(e).evaluate().toString()).toEqual(error);
      expect(ce.expr(e).N().toString()).toEqual(error);
    }
    // A matrix of floats that is singular as written.
    expect(
      ce
        .expr(['Inverse', ['List', ['List', 1.5, 3], ['List', 1, 2]]])
        .evaluate()
        .toString()
    ).toEqual('Error("singular-matrix", "[[1.5,3],[1,2]]")');
    // A negative half-integer power names the operand, not its square root.
    const D: Expression = ['List', ['List', 4, 0], ['List', 0, 0]];
    for (const e of [
      ce.expr(['MatrixPower', D, ['Rational', -1, 2]]).evaluate(),
      ce.expr(['MatrixPower', D, ['Rational', -1, 2]]).N(),
    ])
      expect(e.toString()).toEqual('Error("singular-matrix", "[[4,0],[0,0]]")');
    // Under `N()` the error names the exact matrix that was tested, not the
    // rounded operand, which is regular as written.
    const T: Expression = [
      'List',
      ['List', ['Rational', 1, 3], ['Rational', 2, 3]],
      ['List', 1, 2],
    ];
    expect(ce.expr(['Inverse', T]).N().toString()).toEqual(
      'Error("singular-matrix", "[[1/3,2/3],[1,2]]")'
    );
  });

  // A singular matrix with a radical cell is not decided: the call stays
  // unevaluated.
  it('stays inert for a singular system with a radical cell', () => {
    const A: Expression = [
      'List',
      ['List', 1, ['Sqrt', 2]],
      ['List', ['Sqrt', 2], 2],
    ];
    expect(
      ce.expr(['LinearSolve', A, ['List', 1, 1]]).evaluate().operator
    ).toEqual('LinearSolve');
  });

  // Under `N()` the operand is rounded before the handler sees it: a regular
  // matrix that rounds to a singular one is not reported as singular.
  it('a regular matrix that rounds to a singular one is not an error', () => {
    const A: Expression = [
      'List',
      ['List', 1, 1],
      ['List', 1, ['Add', 1, ['Power', 10, -30]]],
    ];
    const b: Expression = ['List', 1, 1];
    for (const op of ['LinearSolve', 'Inverse'] as const) {
      const e = ce.expr(op === 'Inverse' ? [op, A] : [op, A, b]).N();
      expect(JSON.stringify(e.json)).not.toContain('singular-matrix');
    }
    expect(
      JSON.stringify(ce.expr(['MatrixPower', A, -2]).N().json)
    ).not.toContain('singular-matrix');
  });

  it('errors on a non-square coefficient matrix', () => {
    const A: Expression = ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]];
    const b: Expression = ['List', 1, 2];
    expect(ce.expr(['LinearSolve', A, b]).evaluate().isValid).toBe(false);
  });
});

describe('PseudoInverse', () => {
  it('should calculate the pseudo inverse of a scalar', () => {
    const result = ce.expr(['PseudoInverse', 42]).evaluate();
    // Type checking rejects scalar before evaluation can return 1/scalar
    expect(result.toString()).toMatchInlineSnapshot(
      `Error(ErrorCode("incompatible-type", "matrix", "42"), 42)`
    );
  });

  it('rejects a scalar operand on the parse route', () => {
    // The signature is `(matrix) -> matrix`, so a number operand is an
    // `incompatible-type` error on every route: the evaluate handler has no
    // scalar branch.
    expect(
      ce.parse('\\operatorname{PseudoInverse}(5)').evaluate().toString()
    ).toBe('Error(ErrorCode("incompatible-type", "matrix", "5"), 5)');
  });

  it('should calculate the pseudo inverse of a numeric vector', () => {
    const result = ce.expr(['PseudoInverse', v7_n]).evaluate();
    // Type checking rejects vector (not a matrix).
    // Phase C representation unification: literal lists type honestly
    // (list<finite_…^dims>).
    expect(result.toString()).toMatchInlineSnapshot(
      `Error(ErrorCode("incompatible-type", "matrix", "vector<integer^7>"), [7,-2,11,-5,13,-7,17])`
    );
  });

  it('should calculate the pseudo inverse of a numeric matrix', () => {
    const result = ce.expr(['PseudoInverse', sq2_n]).evaluate();
    // An invertible square matrix: the pseudoinverse is the inverse.
    expect(result.toString()).toMatchInlineSnapshot(`[[-2,1],[3/2,-1/2]]`);
  });

  it('should calculate the pseudo inverse of a matrix with unknowns', () => {
    const result = ce.expr(['PseudoInverse', sq2_x]).evaluate();
    // A generic symbolic matrix is invertible: its inverse.
    expect(result.toString()).toMatchInlineSnapshot(
      `[[d / (-b * c + a * d),-b / (-b * c + a * d)],[-c / (-b * c + a * d),a / (-b * c + a * d)]]`
    );
  });

  it('should calculate the pseudo inverse of a numeric tensor', () => {
    const result = ce.expr(['PseudoInverse', t234_n]).evaluate();
    // Type checking rejects tensor (not a 2D matrix)
    expect(result.toString()).toMatchInlineSnapshot(
      `Error(ErrorCode("incompatible-type", "matrix", "tensor<integer^(2x3x4)>"), [[[1,2,3,4],[5,6,7,8],[9,10,11,12]],[[13,14,15,16],[17,18,19,20],[21,22,23,24]]])`
    );
  });

  it('should calculate the pseudo inverse of a numeric tensor', () => {
    const result = ce.expr(['PseudoInverse', t234_x]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `Error(ErrorCode("incompatible-type", "matrix", "tensor<number^(3x4x2)>"), [[[a,b],[c,d],["e_1","f_1"],[g,h]],[["i_1",j],[k,l],[m,"n_1"],[o,p]],[[q,r],[s,t],[u,v],[w,"x_1"]]])`
    );
  });
});

describe('Diagonal', () => {
  it('should create a diagonal matrix', () => {
    const result = ce.expr(['Diagonal', 5]).evaluate();
    // Scalar returns as-is (no matrix created)
    expect(result.toString()).toMatchInlineSnapshot(`5`);
  });

  it('should create a diagonal matrix from a vector', () => {
    const result = ce.expr(['Diagonal', v7_n]).evaluate();
    // Vector creates NxN diagonal matrix
    expect(result.toString()).toMatchInlineSnapshot(
      `[[7,0,0,0,0,0,0],[0,-2,0,0,0,0,0],[0,0,11,0,0,0,0],[0,0,0,-5,0,0,0],[0,0,0,0,13,0,0],[0,0,0,0,0,-7,0],[0,0,0,0,0,0,17]]`
    );
  });

  it('should calculate the diagonal of a numeric square matrix', () => {
    const result = ce.expr(['Diagonal', sq2_n]).evaluate();
    // Matrix extracts diagonal as vector
    expect(result.toString()).toMatchInlineSnapshot(`[1,4]`);
  });

  it('should calculate the diagonal of a matrix with unknowns', () => {
    const result = ce.expr(['Diagonal', sq2_x]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[a,d]`);
  });

  it('should calculate the diagonal of a numeric tensor', () => {
    const result = ce.expr(['Diagonal', t234_n]).evaluate();
    // Tensors (rank > 2) not supported for Diagonal
    expect(result.toString()).toMatchInlineSnapshot(
      `Error("expected-square-matrix", "[[[1,2,3,4],[5,6,7,8],[9,10,11,12]],[[13,14,15,16],[17,18,19,20],[21,22,23,24]]]")`
    );
  });
});

describe('IdentityMatrix', () => {
  it('should create a 2×2 identity matrix', () => {
    const result = ce.expr(['IdentityMatrix', 2]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[1,0],[0,1]]`);
  });

  it('should create a 3×3 identity matrix', () => {
    const result = ce.expr(['IdentityMatrix', 3]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[[1,0,0],[0,1,0],[0,0,1]]`
    );
  });

  it('should create a 4×4 identity matrix', () => {
    const result = ce.expr(['IdentityMatrix', 4]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]`
    );
  });

  it('should create a 1×1 identity matrix', () => {
    const result = ce.expr(['IdentityMatrix', 1]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[1]]`);
  });

  it('should return error for non-positive integer', () => {
    const result = ce.expr(['IdentityMatrix', 0]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `Error("expected-positive-integer", "0")`
    );
  });

  it('should return error for negative integer', () => {
    const result = ce.expr(['IdentityMatrix', -2]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `Error("expected-positive-integer", "-2")`
    );
  });

  it('should return error for non-integer', () => {
    const result = ce.expr(['IdentityMatrix', 2.5]).evaluate();
    // Type signature validation catches this before evaluate runs
    expect(result.toString()).toMatchInlineSnapshot(
      `Error(ErrorCode("incompatible-type", "integer", "2.5"), 2.5)`
    );
  });
});

describe('ZeroMatrix', () => {
  it('should create a 2×2 zero matrix', () => {
    const result = ce.expr(['ZeroMatrix', 2]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[0,0],[0,0]]`);
  });

  it('should create a 3×3 zero matrix', () => {
    const result = ce.expr(['ZeroMatrix', 3]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[[0,0,0],[0,0,0],[0,0,0]]`
    );
  });

  it('should create a 2×3 zero matrix', () => {
    const result = ce.expr(['ZeroMatrix', 2, 3]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[0,0,0],[0,0,0]]`);
  });

  it('should create a 3×2 zero matrix', () => {
    const result = ce.expr(['ZeroMatrix', 3, 2]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[0,0],[0,0],[0,0]]`);
  });

  it('should return error for non-positive integer', () => {
    const result = ce.expr(['ZeroMatrix', 0]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `Error("expected-positive-integer", "0")`
    );
  });
});

describe('Fill', () => {
  it('creates a list, a matrix and a tensor of rank 3', () => {
    expect(ce.expr(['Fill', 7, 3]).evaluate().toString()).toBe('[7,7,7]');
    expect(ce.expr(['Fill', 7, 2, 3]).evaluate().toString()).toBe(
      '[[7,7,7],[7,7,7]]'
    );
    expect(ce.expr(['Fill', 'x', 2, 1, 2]).evaluate().toString()).toBe(
      '[[[x,x]],[[x,x]]]'
    );
  });

  it('fills with a list, a string or a boolean', () => {
    const lists = ce.expr(['Fill', ['List', 1, 2], 2]);
    expect(lists.evaluate().toString()).toBe('[[1,2],[1,2]]');
    const strings = ce.expr(['Fill', { str: 'a' }, 2]);
    expect(strings.evaluate().toString()).toBe('["a","a"]');
    expect(ce.expr(['Fill', 'True', 2]).evaluate().toString()).toBe(
      '[True,True]'
    );
  });

  it('holds a function value as a cell and does not call it', () => {
    // `Tabulate(f, n)` calls `f`; `Fill(f, n)` repeats it.
    const f = ['Function', ['Multiply', 2, 'k'], 'k'];
    const result = ce.expr(['Fill', f, 2]).evaluate();
    expect(result.nops).toBe(2);
    expect(result.op1.operator).toBe('Function');
  });

  it('evaluates the value once', () => {
    const result = ce.expr(['Fill', ['Random'], 3]).evaluate();
    expect(result.op1.isSame(result.op2)).toBe(true);
    expect(result.op2.isSame(result.op3)).toBe(true);
  });

  it('gives an empty axis for an extent of 0 or less', () => {
    expect(ce.expr(['Fill', 7, 0]).evaluate().toString()).toBe('[]');
    expect(ce.expr(['Fill', 7, -2]).evaluate().toString()).toBe('[]');
    expect(ce.expr(['Fill', 7, 0, 3]).evaluate().toString()).toBe('[]');
    expect(ce.expr(['Fill', 7, 2, 0]).evaluate().toString()).toBe('[[],[]]');
    // The axes after an empty axis are not reached.
    expect(ce.expr(['Fill', 7, 2, 0, 3]).evaluate().toString()).toBe('[[],[]]');
    // A negative extent below -2^53 is an empty axis too, not a lazy one.
    const negative = { num: '-100000000000000000000' };
    expect(ce.expr(['Fill', 7, 2, negative]).evaluate().toString()).toBe(
      '[[],[]]'
    );
    expect(ce.expr(['Zeros', 0, 1000000000]).evaluate().toString()).toBe('[]');
  });

  it('is lazy for a large extent before an empty axis', () => {
    // 10^9 empty rows: an eager list would allocate them all.
    const rows = ce.expr(['Zeros', 1000000000, 0]).evaluate();
    expect(rows.operator).toBe('Repeat');
    expect(ce.box(['Length', rows]).evaluate().re).toBe(1000000000);
    expect(ce.box(['At', rows, 5]).evaluate().toString()).toBe('[]');
    // An extent above 2^53 is not read as 0.
    const huge = ce
      .expr(['Fill', 7, { num: '100000000000000000000' }, 0])
      .evaluate();
    expect(huge.operator).toBe('Repeat');
    expect(huge.count).toBe(100000000000000000000n);
  });

  it('stays unevaluated for a symbolic extent', () => {
    const e = ce.expr(['Fill', 7, 2, 'n']);
    expect(e.evaluate().isSame(e)).toBe(true);
    // Also after an extent large enough for the lazy form.
    const large = ce.expr(['Fill', 7, 20000, 'n']);
    expect(large.evaluate().isSame(large)).toBe(true);
  });

  it('does not take the effects of a function value', () => {
    // The function is a cell and is never called, so its `Random()` is not
    // an effect of `Fill`.
    const f = ['Function', ['Random'], 'k'];
    expect(ce.box(['Fill', f, 2]).isPure).toBe(ce.box(['List', f, f]).isPure);
  });

  it('refuses the old form Fill(f, (m, n))', () => {
    // The old form is `Tabulate(f, m, n)`. A tuple is not an integer extent.
    const f = ['Function', ['Add', ['Multiply', 10, 'i'], 'j'], 'i', 'j'];
    const result = ce.expr(['Fill', f, ['Tuple', 2, 3]]).evaluate();
    expect(result.operator).toBe('Error');
    expect(result.toString()).toContain('incompatible-type');
  });

  it('builds a large tensor lazily, without capturing a free symbol', () => {
    const t = ce.expr(['Fill', 'k', 1000, 1000, 1000]).evaluate();
    expect(t.operator).toBe('Repeat');
    expect(ce.box(['Length', t]).evaluate().re).toBe(1000);
    expect(ce.box(['At', t, 9, 8, 7]).evaluate().toString()).toBe('k');
  });
});

describe('Zeros', () => {
  it('creates a list from one extent', () => {
    // One extent gives a list, not the square matrix of `ZeroMatrix(n)`.
    expect(ce.expr(['Zeros', 3]).evaluate().toString()).toBe('[0,0,0]');
  });

  it('creates a matrix from two extents', () => {
    expect(ce.expr(['Zeros', 2, 3]).evaluate().toString()).toBe(
      '[[0,0,0],[0,0,0]]'
    );
  });

  it('creates a tensor of rank 3', () => {
    const result = ce.expr(['Zeros', 2, 1, 3]).evaluate();
    expect(result.toString()).toBe('[[[0,0,0]],[[0,0,0]]]');
    expect(ce.box(['Shape', result]).evaluate().toString()).toBe('(2, 1, 3)');
  });

  it('adds to a matrix of the same shape', () => {
    const sum = ce.box(['Add', ['Zeros', 2, 2], ['IdentityMatrix', 2]]);
    expect(sum.evaluate().toString()).toBe('[[1,0],[0,1]]');
  });

  it('gives an empty axis for an extent of 0 or less', () => {
    expect(ce.expr(['Zeros', 0]).evaluate().toString()).toBe('[]');
    expect(ce.expr(['Zeros', 2, -1]).evaluate().toString()).toBe('[[],[]]');
  });

  it('stays unevaluated for a symbolic extent', () => {
    const e = ce.expr(['Zeros', 2, 'n']);
    expect(e.evaluate().isSame(e)).toBe(true);
  });

  it('builds a large tensor lazily', () => {
    const v = ce.expr(['Zeros', 100000]).evaluate();
    expect(v.operator).toBe('Repeat');
    expect(ce.box(['Length', v]).evaluate().re).toBe(100000);
    expect(ce.box(['At', v, 99999]).evaluate().re).toBe(0);

    const t = ce.expr(['Zeros', 1000, 1000, 1000]).evaluate();
    expect(ce.box(['Length', t]).evaluate().re).toBe(1000);
    expect(ce.box(['At', t, 5, 6, 7]).evaluate().re).toBe(0);
  });
});

describe('Ones', () => {
  it('creates a list, a matrix and a tensor of rank 3', () => {
    expect(ce.expr(['Ones', 3]).evaluate().toString()).toBe('[1,1,1]');
    expect(ce.expr(['Ones', 2, 3]).evaluate().toString()).toBe(
      '[[1,1,1],[1,1,1]]'
    );
    expect(ce.expr(['Ones', 2, 1, 2]).evaluate().toString()).toBe(
      '[[[1,1]],[[1,1]]]'
    );
  });

  it('gives an empty axis for an extent of 0', () => {
    expect(ce.expr(['Ones', 0]).evaluate().toString()).toBe('[]');
  });

  it('stays unevaluated for a symbolic extent', () => {
    const e = ce.expr(['Ones', 'n', 2]);
    expect(e.evaluate().isSame(e)).toBe(true);
  });

  it('builds a large tensor lazily', () => {
    const t = ce.expr(['Ones', 1000, 1000]).evaluate();
    expect(t.operator).toBe('Repeat');
    expect(ce.box(['At', t, 999, 2]).evaluate().re).toBe(1);
  });
});

describe('OnesMatrix', () => {
  it('should create a 2×2 ones matrix', () => {
    const result = ce.expr(['OnesMatrix', 2]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[1,1],[1,1]]`);
  });

  it('should create a 3×3 ones matrix', () => {
    const result = ce.expr(['OnesMatrix', 3]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[[1,1,1],[1,1,1],[1,1,1]]`
    );
  });

  it('should create a 2×4 ones matrix', () => {
    const result = ce.expr(['OnesMatrix', 2, 4]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[[1,1,1,1],[1,1,1,1]]`);
  });

  it('should create a 4×2 ones matrix', () => {
    const result = ce.expr(['OnesMatrix', 4, 2]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[[1,1],[1,1],[1,1],[1,1]]`
    );
  });

  it('should return error for non-positive integer', () => {
    const result = ce.expr(['OnesMatrix', -1]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `Error("expected-positive-integer", "-1")`
    );
  });
});

describe('Constant matrices: hybrid laziness for huge dimensions', () => {
  // Constant-matrix constructors materialize a full nested `List` only for
  // small matrices (m·n ≤ MAX_SIZE_EAGER_TENSOR = 10000). Above that they
  // return a fully-lazy nested `Tabulate`, so a million-square identity is O(1)
  // to build and to index instead of allocating 10^12 entries.

  it('keeps small IdentityMatrix eager (byte-identical nested List)', () => {
    const result = ce.expr(['IdentityMatrix', 3]).evaluate();
    expect(JSON.stringify(result.json)).toBe(
      '["List",["List",1,0,0],["List",0,1,0],["List",0,0,1]]'
    );
  });

  it('builds IdentityMatrix(1000000) lazily without OOM', () => {
    const result = ce.expr(['IdentityMatrix', 1000000]).evaluate();
    // Outer length is the row count, computed without enumeration.
    expect(ce.box(['Length', result]).evaluate().re).toBe(1000000);
    // Diagonal element is 1, off-diagonal is 0.
    expect(ce.box(['At', result, 5, 5]).evaluate().re).toBe(1);
    expect(ce.box(['At', result, 5, 6]).evaluate().re).toBe(0);
    // Lazy result is an indexed collection (serializes as a list, not a set).
    // The element type is the exact `integer`, as in the eager form: the index
    // parameters of the nested `Tabulate` generators are annotated `integer`
    // (`lazyConstantMatrix`), so the lambda-body widening has no `unknown`
    // parameter slot to widen the cell's finite claim against. The extents
    // are literals, so the lazy matrix keeps the shape of the eager one.
    expect(result.type.toString()).toBe('matrix<integer^(1000000x1000000)>');
  });

  it('the lazy IdentityMatrix is a GENUINE identity, not an all-zero matrix', () => {
    // The lazy generators are `["Typed", "i", "'integer'"]` / `["Typed", "j",
    // "'integer'"]` lambdas, and the row index is named after the
    // imaginary-unit constant. If the annotated parameter loses its shield, the
    // cell `KroneckerDelta(i, j)` reads `i` as the imaginary unit — it is then
    // never equal to a row number, and every entry of the matrix is 0.
    const result = ce.expr(['IdentityMatrix', 1000000]).evaluate();
    const row = ce.box(['At', result, 7]).evaluate();
    for (let j = 1; j <= 10; j++)
      expect(ce.box(['At', row, j]).evaluate().re).toBe(j === 7 ? 1 : 0);
    // The row index really is substituted: the row is a closed collection with
    // no free `i` left in it.
    expect(row.unknowns).toEqual([]);
  });

  it('builds ZeroMatrix(100000, 100000) lazily without OOM', () => {
    const result = ce.expr(['ZeroMatrix', 100000, 100000]).evaluate();
    expect(ce.box(['Length', result]).evaluate().re).toBe(100000);
    expect(ce.box(['At', result, 5, 5]).evaluate().re).toBe(0);
  });

  it('builds OnesMatrix(100000) lazily without OOM', () => {
    const result = ce.expr(['OnesMatrix', 100000]).evaluate();
    expect(ce.box(['Length', result]).evaluate().re).toBe(100000);
    expect(ce.box(['At', result, 9, 9]).evaluate().re).toBe(1);
  });

  it('preserves validation on the lazy path (n < 1 / symbolic n)', () => {
    expect(ce.expr(['IdentityMatrix', 0]).evaluate().toString()).toBe(
      'Error("expected-positive-integer", "0")'
    );
    expect(ce.expr(['ZeroMatrix', 100000, -1]).evaluate().toString()).toBe(
      'Error("expected-positive-integer", "-1")'
    );
  });

  it('rejects unsafe-integer dimensions instead of building an unusable lazy matrix', () => {
    // An exact integer beyond the safe range (a string of digits) stores as a
    // bigint and prints in the compact exponent form (the item-178(b)
    // residual storage normalization).
    expect(
      ce
        .expr(['IdentityMatrix', { num: '1e16' }])
        .evaluate()
        .toString()
    ).toBe('Error("expected-positive-integer", "1e+16")');
    // The JavaScript number `1e16` is past the safe integers, so it boxes as
    // a float, which prints in full.
    expect(ce.expr(['IdentityMatrix', 1e16]).evaluate().toString()).toBe(
      'Error("expected-positive-integer", "10000000000000000")'
    );
  });

  it('builds a huge Diagonal matrix from a vector lazily', () => {
    const vec = ce.box([
      'List',
      ...Array.from({ length: 150 }, (_, k) => k + 1),
    ]);
    const result = ce.box(['Diagonal', vec]).evaluate();
    expect(ce.box(['Length', result]).evaluate().re).toBe(150);
    // Entry (7,7) is the 7th vector element; off-diagonal is 0.
    expect(ce.box(['At', result, 7, 7]).evaluate().re).toBe(7);
    expect(ce.box(['At', result, 7, 8]).evaluate().re).toBe(0);
  });

  it('keeps a small Diagonal eager (byte-identical nested List)', () => {
    const result = ce.box(['Diagonal', ['List', 10, 20, 30]]).evaluate();
    expect(JSON.stringify(result.json)).toBe(
      '["List",["List",10,0,0],["List",0,20,0],["List",0,0,30]]'
    );
  });
});

// A norm is `√(Σ|xᵢ|²)` — real whatever the components are, since `|z|²` is
// real for a complex `z`. Typing it the wide `number` (which admits complex)
// made it unusable in every `real`-declared slot: `Hypot(‖p‖, 1)` reported
// `incompatible-type('real', 'number')` on a value real by construction.
describe('Norm — result type is real', () => {
  it('a fixed numeric point norms to a finite real', () => {
    const eng = new ComputeEngine();
    expect(eng.expr(['Norm', ['Tuple', 3, 4]]).type.toString()).toBe('real');
    expect(eng.expr(['Abs', ['Tuple', 3, 4]]).type.toString()).toBe('real');
    expect(eng.expr(['Norm', ['List', 3, 4]]).type.toString()).toBe('real');
  });

  it('a COMPLEX component still norms to a real', () => {
    const eng = new ComputeEngine();
    eng.declare('z', 'complex');
    // Since the finite-by-default flip a bare `complex` component IS finite,
    // so the norm of one is `real` — real either way, which is the
    // point. A component that admitted an infinity would norm to `number`
    // (see the finiteness test below).
    expect(eng.expr(['Norm', ['Tuple', 'z', 1]]).type.toString()).toBe('real');
    expect(
      eng
        .expr(['Norm', ['Tuple', 'z', 1]])
        .evaluate()
        .toString()
    ).toBe('sqrt(|z|^2 + 1)');
  });

  it('an unproven-finite component demotes the claim', () => {
    // `real` is a finiteness promise, so every component must be PROVEN
    // finite for it. A `number`-declared symbol admits `±∞`, and the norm
    // of such a point is `+∞`, which is not `real`.
    //
    // How far the claim demotes depends on what the component can be. A
    // `number`-declared symbol can also be NaN or `~∞`, so the norm can be
    // NaN and only the top type covers it. A component on the EXTENDED real
    // line cannot: a norm is non-negative, so the only infinite value it can
    // take is `+∞`. The claim for that set is `real | +oo`, which prints
    // `real | signed_infinity` once the handler result is stored (a lone
    // signed infinity widens to the pair — `widenValueTypes`).
    //
    // Where the components prove nothing at all the handler DECLINES, and
    // the answer is `Norm`'s own declared result `real | +oo | nan` rather
    // than the top type: a norm is a non-negative real, `+∞` or NaN, never
    // a complex value or `-∞`.
    const eng = new ComputeEngine();
    eng.declare('u', 'number');
    eng.declare('r', 'real');
    expect(eng.expr(['Norm', ['Tuple', 'u', 1]]).type.toString()).toBe(
      '+oo | nan | real'
    );
    expect(eng.expr(['Norm', ['Tuple', 'r', 1]]).type.toString()).toBe('real');
    expect(
      eng.expr(['Norm', ['Tuple', 'PositiveInfinity', 1]]).type.toString()
    ).toBe('real | signed_infinity');
    // And the value is the `+∞` the claim admits.
    expect(
      eng
        .expr(['Norm', ['Tuple', 'PositiveInfinity', 1]])
        .evaluate()
        .toString()
    ).toBe('+oo');
    // A component that may be NaN keeps the `nan` arm: `‖(NaN, 1)‖` is NaN,
    // which `real | +oo` excludes.
    expect(eng.expr(['Norm', ['Tuple', 'NaN', 1]]).type.toString()).toBe(
      '+oo | nan | real'
    );
  });

  it('composes into a `real`-declared slot', () => {
    const eng = new ComputeEngine();
    const e = eng.expr(['Hypot', ['Norm', ['Tuple', 3, 4]], 1]);
    expect(e.isValid).toBe(true);
    expect(e.evaluate().toString()).toBe('sqrt(26)');
  });

  it('the broadcast and unreadable-operand cases are unchanged', () => {
    const eng = new ComputeEngine();
    eng.declare('p', 'tuple<number, number>');
    // A collection component zips into one norm per element (Tycho item 74).
    expect(
      eng.expr(['Norm', ['Tuple', ['List', 1, 2], 3]]).type.toString()
    ).toBe('list<number>');
    // No components to read: the handler declines and the declared result
    // stands.
    expect(eng.expr(['Norm', 'p']).type.toString()).toBe('+oo | nan | real');
    // A matrix's elements are ROWS, not scalars — nothing to read either.
    expect(
      eng
        .expr(['Norm', ['List', ['List', 1, 2], ['List', 3, 4]]])
        .type.toString()
    ).toBe('+oo | nan | real');
  });
});

describe('Norm', () => {
  // Scalar norm (absolute value)
  it('should compute the norm of a scalar', () => {
    const result = ce.expr(['Norm', 5]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`5`);
  });

  it('should compute the norm of a negative scalar', () => {
    const result = ce.expr(['Norm', -7]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`7`);
  });

  // Vector L2 norm (default)
  it('should compute the L2 norm of a vector (3-4-5 triangle)', () => {
    // √(3² + 4²) = √(9 + 16) = √25 = 5
    const result = ce.expr(['Norm', ['List', 3, 4]]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`5`);
  });

  it('should compute the L2 norm of a vector with negatives', () => {
    // √(3² + (-4)²) = 5
    const result = ce.expr(['Norm', ['List', 3, -4]]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`5`);
  });

  it('should compute the L2 norm of a 3D vector', () => {
    // √(1² + 2² + 2²) = √(1 + 4 + 4) = √9 = 3
    const result = ce.expr(['Norm', ['List', 1, 2, 2]]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`3`);
  });

  // Vector L1 norm
  it('should compute the L1 norm of a vector', () => {
    // |3| + |-4| = 3 + 4 = 7
    const result = ce.expr(['Norm', ['List', 3, -4], 1]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`7`);
  });

  it('should compute the L1 norm of a longer vector', () => {
    // |1| + |-2| + |3| + |-4| = 1 + 2 + 3 + 4 = 10
    const result = ce.expr(['Norm', ['List', 1, -2, 3, -4], 1]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`10`);
  });

  // Vector L∞ norm (max absolute value)
  it('should compute the L-infinity norm of a vector', () => {
    // max(|3|, |-4|) = 4
    const result = ce.expr(['Norm', ['List', 3, -4], 'Infinity']).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`4`);
  });

  it('should compute the L-infinity norm with string', () => {
    // max(|1|, |-5|, |3|) = 5
    const result = ce
      .expr(['Norm', ['List', 1, -5, 3], { str: 'Infinity' }])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`5`);
  });

  // Vector Lp norm (general)
  it('should compute the L3 norm of a vector', () => {
    // (|3|³ + |4|³)^(1/3) = (27 + 64)^(1/3) = 91^(1/3) ≈ 4.498
    const result = ce.expr(['Norm', ['List', 3, 4], 3]).evaluate();
    expect(result.re).toBeCloseTo(4.4979, 3);
  });

  it('should compute the L4 norm of a vector', () => {
    // (|2|⁴ + |2|⁴)^(1/4) = (16 + 16)^(1/4) = 32^(1/4) ≈ 2.378
    const result = ce.expr(['Norm', ['List', 2, 2], 4]).evaluate();
    expect(result.re).toBeCloseTo(2.3784, 3);
  });

  // Matrix Frobenius norm (default)
  it('should compute the Frobenius norm of a matrix', () => {
    // √(1² + 2² + 3² + 4²) = √(1 + 4 + 9 + 16) = √30 ≈ 5.477
    const result = ce.expr(['Norm', sq2_n]).evaluate();
    expect(result.re).toBeCloseTo(5.4772, 3);
  });

  it('should compute the Frobenius norm of a non-square matrix', () => {
    // √(1² + 2² + 3² + 4² + 5² + 6²) = √(1+4+9+16+25+36) = √91 ≈ 9.539
    const result = ce.expr(['Norm', m23_n]).evaluate();
    expect(result.re).toBeCloseTo(9.5394, 3);
  });

  it('should compute the Frobenius norm with explicit type', () => {
    const result = ce.expr(['Norm', sq2_n, { str: 'Frobenius' }]).evaluate();
    expect(result.re).toBeCloseTo(5.4772, 3);
  });

  // The order 2 of a matrix is the SPECTRAL norm, the largest singular value
  // √(λ_max(Aᴴ A)). The expected values below were checked against
  // `np.linalg.norm(A, 2)` and against the square root of the largest
  // `Eigenvalues(Aᴴ A)`.
  describe('order 2 of a matrix is the spectral norm', () => {
    const A: Expression = ['List', ['List', 1, 2], ['List', 3, 2]];

    it('a 2×2 matrix has an exact closed form', () => {
      // Aᵀ A = [[10, 8], [8, 8]], eigenvalues 9 ± √65.
      const e = ce.expr(['Norm', A, 2]);
      expect(e.evaluate().toString()).toMatchInlineSnapshot(
        `sqrt(9 + sqrt(65))`
      );
      expect(e.N().re).toBeCloseTo(4.130648586880582, 12);
      // The default and "Frobenius" stay the Frobenius norm, √18.
      expect(ce.expr(['Norm', A]).evaluate().toString()).toBe('3sqrt(2)');
      expect(
        ce
          .expr(['Norm', A, { str: 'Frobenius' }])
          .evaluate()
          .toString()
      ).toBe('3sqrt(2)');
    });

    it('a non-square matrix with two rows has an exact closed form', () => {
      // A Aᵀ = [[14, 32], [32, 77]]: t = 91, det = 54.
      const e = ce.expr(['Norm', m23_n, 2]);
      expect(e.evaluate().toString()).toMatchInlineSnapshot(
        `sqrt(1/2 * (91 + sqrt(8065)))`
      );
      expect(e.N().re).toBeCloseTo(9.508032000695724, 12);
      // The transpose has the same singular values.
      const t: Expression = [
        'List',
        ['List', 1, 4],
        ['List', 2, 5],
        ['List', 3, 6],
      ];
      expect(ce.expr(['Norm', t, 2]).N().re).toBeCloseTo(9.508032000695724, 12);
    });

    it('a rank-deficient matrix', () => {
      // [[1, 2], [2, 4]] has rank 1: its only nonzero singular value is 5.
      expect(
        ce
          .expr(['Norm', ['List', ['List', 1, 2], ['List', 2, 4]], 2])
          .evaluate()
          .toString()
      ).toBe('5');
    });

    it('a diagonal matrix is its largest modulus, and a row or column is a vector', () => {
      expect(
        ce
          .expr(['Norm', ['List', ['List', 3, 0], ['List', 0, -4]], 2])
          .evaluate()
          .toString()
      ).toBe('4');
      expect(
        ce
          .expr(['Norm', ['List', ['List', 1, 2, 3]], 2])
          .evaluate()
          .toString()
      ).toBe('sqrt(14)');
      expect(
        ce
          .expr(['Norm', ['List', ['List', 1], ['List', 2], ['List', 2]], 2])
          .evaluate()
          .toString()
      ).toBe('3');
    });

    it('a complex matrix uses the conjugate transpose', () => {
      // [[1, i], [0, 1]]: Aᴴ A = [[1, i], [-i, 2]], eigenvalues (3 ± √5)/2,
      // so the norm is the golden ratio.
      const e = ce.expr([
        'Norm',
        ['List', ['List', 1, ['Complex', 0, 1]], ['List', 0, 1]],
        2,
      ]);
      expect(e.N().re).toBeCloseTo((1 + Math.sqrt(5)) / 2, 12);
      // A 3×3 complex matrix takes the numeric solver.
      const c = ce.expr([
        'Norm',
        [
          'List',
          ['List', ['Complex', 1, 2], 1, 0],
          ['List', 0, 1, ['Complex', 0, -1]],
          ['List', 2, 0, 1],
        ],
        2,
      ]);
      expect(c.N().re).toBeCloseTo(3.1645278402341166, 12);
    });

    it('a 3×3 exact matrix stays symbolic under evaluate() and is numeric under N()', () => {
      const B: Expression = [
        'List',
        ['List', 1, 2, 3],
        ['List', 4, 5, 6],
        ['List', 7, 8, 10],
      ];
      expect(ce.expr(['Norm', B, 2]).evaluate().operator).toBe('Norm');
      expect(ce.expr(['Norm', B, 2]).N().re).toBeCloseTo(
        17.412505166808597,
        12
      );
      // An inexact entry makes evaluate() numeric too.
      const Bf: Expression = [
        'List',
        ['List', 1.5, 2, 3],
        ['List', 4, 5, 6],
        ['List', 7, 8, 10],
      ];
      expect(ce.expr(['Norm', Bf, 2]).evaluate().re).toBeCloseTo(
        17.462840961033514,
        12
      );
    });

    it('a symbolic entry of a 3 × 3 matrix stays unevaluated; infinity and NaN entries', () => {
      // A 2 × 2 matrix with a symbolic entry has the closed form instead
      // (`linear-algebra-numeric-fixes.test.ts`).
      expect(
        ce
          .expr([
            'Norm',
            [
              'List',
              ['List', 'xSpectral', 2, 0],
              ['List', 3, 2, 1],
              ['List', 0, 1, 1],
            ],
            2,
          ])
          .evaluate().operator
      ).toBe('Norm');
      expect(
        ce
          .expr([
            'Norm',
            ['List', ['List', 'PositiveInfinity', 2], ['List', 3, 2]],
            2,
          ])
          .evaluate()
          .toString()
      ).toBe('+oo');
      expect(
        ce
          .expr(['Norm', ['List', ['List', 'NaN', 2], ['List', 3, 2]], 2])
          .evaluate()
          .toString()
      ).toBe('NaN');
    });

    it('entries far from 1 do not overflow or underflow under N()', () => {
      // The expected values were checked against `np.linalg.norm(A, 2)`.
      const cases: [Expression, number][] = [
        [['List', ['List', 1e200, 1], ['List', 1, 1e200]], 1e200],
        [['List', ['List', 1e-200, 0], ['List', 0, 1e-200]], 1e-200],
        [
          ['List', ['List', 1e-170, 2e-170], ['List', 3e-170, 4e-170]],
          5.464985704219043e-170,
        ],
      ];
      for (const [matrix, expected] of cases)
        expect(ce.expr(['Norm', matrix, 2]).N().re / expected).toBeCloseTo(
          1,
          12
        );
    });

    it('an exact entry below the machine range is not zero', () => {
      // The machine value of 10^-400 is 0. The entry must still count as
      // nonzero, and the largest entry must be found by an exact comparison.
      const small = (k: number): Expression => ['Power', 10, k];
      // Two nonzero entries in one row: not a diagonal matrix. The norm is
      // √2 · 10^-400, not 10^-400.
      const row = ce
        .expr([
          'Norm',
          ['List', ['List', small(-400), small(-400)], ['List', 0, 0]],
          2,
        ])
        .evaluate();
      expect(
        ce
          .function('Power', [row, ce.number(2)])
          .evaluate()
          .isSame(ce.expr(['Multiply', 2, small(-800)]).evaluate())
      ).toBe(true);
      // A diagonal matrix: the largest entry wins in either position.
      for (const diagonal of [
        ['List', ['List', small(-401), 0], ['List', 0, small(-400)]],
        ['List', ['List', small(-400), 0], ['List', 0, small(-401)]],
      ] as Expression[])
        expect(
          ce
            .expr(['Norm', diagonal, 2])
            .evaluate()
            .isSame(ce.expr(small(-400)).evaluate())
        ).toBe(true);
      // An exact radical below the machine range is compared exactly too:
      // √2 · 10^-400 > 10^-400 wins in either position.
      const radical: Expression = ['Multiply', ['Sqrt', 2], small(-400)];
      for (const diagonal of [
        ['List', ['List', radical, 0], ['List', 0, small(-400)]],
        ['List', ['List', small(-400), 0], ['List', 0, radical]],
      ] as Expression[])
        expect(
          ce
            .expr(['Norm', diagonal, 2])
            .evaluate()
            .isSame(ce.expr(radical).evaluate())
        ).toBe(true);
    });

    it('the order 2 of a vector is still the Euclidean norm', () => {
      expect(
        ce
          .expr(['Norm', ['List', 3, 4], 2])
          .evaluate()
          .toString()
      ).toBe('5');
    });
  });

  // Matrix L1 norm (max column sum)
  it('should compute the L1 norm of a matrix', () => {
    // [[1, 2], [3, 4]]
    // Column sums: |1| + |3| = 4, |2| + |4| = 6
    // max = 6
    const result = ce.expr(['Norm', sq2_n, 1]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`6`);
  });

  it('should compute the L1 norm of a matrix with negatives', () => {
    // [[1, -2], [-3, 4]]
    // Column sums: |1| + |-3| = 4, |-2| + |4| = 6
    // max = 6
    const result = ce
      .expr(['Norm', ['List', ['List', 1, -2], ['List', -3, 4]], 1])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`6`);
  });

  // Matrix L∞ norm (max row sum)
  it('should compute the L-infinity norm of a matrix', () => {
    // [[1, 2], [3, 4]]
    // Row sums: |1| + |2| = 3, |3| + |4| = 7
    // max = 7
    const result = ce.expr(['Norm', sq2_n, { str: 'Infinity' }]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`7`);
  });

  it('should compute the L-infinity norm of a non-square matrix', () => {
    // [[1, 2, 3], [4, 5, 6]]
    // Row sums: 1 + 2 + 3 = 6, 4 + 5 + 6 = 15
    // max = 15
    const result = ce.expr(['Norm', m23_n, { str: 'Infinity' }]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`15`);
  });

  // Zero vector
  it('should compute the norm of a zero vector', () => {
    const result = ce.expr(['Norm', ['List', 0, 0, 0]]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`0`);
  });

  // Single element vector
  it('should compute the norm of a single element vector', () => {
    const result = ce.expr(['Norm', ['List', -5]]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`5`);
  });

  // A point-like Tuple is treated as a rank-1 vector (only inside Norm).
  it('should compute the L2 norm of a Tuple (3-4-5 triangle)', () => {
    // √((-3)² + 4²) = √25 = 5
    const result = ce.parse('\\|(-3,4)\\|').evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`5`);
  });

  it('should compute the L1 norm of a Tuple', () => {
    // |-3| + |4| = 7
    const result = ce.expr(['Norm', ['Tuple', -3, 4], 1]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`7`);
  });

  it('should compute the L-infinity norm of a Tuple', () => {
    // max(|-3|, |4|) = 4
    const result = ce.expr(['Norm', ['Tuple', -3, 4], 'Infinity']).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`4`);
  });

  it('should compute the L2 norm of a 3-element Tuple', () => {
    // √(1² + 2² + 2²) = √9 = 3
    const result = ce.expr(['Norm', ['Tuple', 1, 2, 2]]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`3`);
  });

  // Regression: List-valued vectors still evaluate.
  it('should still compute the L2 norm of a List (regression)', () => {
    const result = ce.expr(['Norm', ['List', 3, 4]]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`5`);
  });
});

describe('Higher-Rank Tensor Operations (LA-4)', () => {
  describe('Transpose for rank > 2', () => {
    it('should transpose last two axes of a rank-3 tensor by default', () => {
      // Shape [2, 2, 2] -> [2, 2, 2] (swapping last two axes)
      // First matrix [[1, 2], [3, 4]] -> [[1, 3], [2, 4]]
      // Second matrix [[5, 6], [7, 8]] -> [[5, 7], [6, 8]]
      const result = ce.expr(['Transpose', t222_n]).evaluate();
      expect(result.toString()).toMatchInlineSnapshot(
        `[[[1,3],[2,4]],[[5,7],[6,8]]]`
      );
    });

    it('should transpose axes 1 and 2 of a rank-3 tensor', () => {
      // Shape [2, 2, 2] with axes 1 and 2 swapped -> shape [2, 2, 2]
      const result = ce.expr(['Transpose', t222_n, 1, 2]).evaluate();
      expect(result.toString()).toMatchInlineSnapshot(
        `[[[1,2],[5,6]],[[3,4],[7,8]]]`
      );
    });

    it('should transpose axes 1 and 3 of a rank-3 tensor', () => {
      // Shape [2, 2, 2] with axes 1 and 3 swapped -> shape [2, 2, 2]
      const result = ce.expr(['Transpose', t222_n, 1, 3]).evaluate();
      expect(result.toString()).toMatchInlineSnapshot(
        `[[[1,5],[3,7]],[[2,6],[4,8]]]`
      );
    });

    it('should transpose a non-square rank-3 tensor', () => {
      // Shape [2, 3, 4] with default (swap last two) -> [2, 4, 3]
      const result = ce.expr(['Transpose', t234_n]).evaluate();
      expect(result.toString()).toMatchInlineSnapshot(
        `[[[1,5,9],[2,6,10],[3,7,11],[4,8,12]],[[13,17,21],[14,18,22],[15,19,23],[16,20,24]]]`
      );
    });

    it('should transpose axes 1 and 2 of shape [3, 2, 2]', () => {
      // Swap first two axes: [3, 2, 2] -> [2, 3, 2]
      const result = ce.expr(['Transpose', t322_n, 1, 2]).evaluate();
      expect(result.toString()).toMatchInlineSnapshot(
        `[[[1,2],[5,6],[9,10]],[[3,4],[7,8],[11,12]]]`
      );
    });
  });

  describe('ConjugateTranspose for rank > 2', () => {
    it('should conjugate transpose last two axes of a rank-3 complex tensor', () => {
      // Shape [2, 2, 2], conjugate and swap last two axes
      const result = ce.expr(['ConjugateTranspose', t222_c]).evaluate();
      // First slice: [[1-2i, 5-6i], [3-4i, 7-8i]]
      // Second slice: [[9-10i, 13-14i], [11-12i, 15-16i]]
      expect(result.toString()).toMatchInlineSnapshot(
        `[[[(1 - 2i),(5 - 6i)],[(3 - 4i),(7 - 8i)]],[[(9 - 10i),(13 - 14i)],[(11 - 12i),(15 - 16i)]]]`
      );
    });

    it('should conjugate transpose specified axes of a rank-3 complex tensor', () => {
      const result = ce.expr(['ConjugateTranspose', t222_c, 1, 3]).evaluate();
      expect(result.toString()).toMatchInlineSnapshot(
        `[[[(1 - 2i),(9 - 10i)],[(5 - 6i),(13 - 14i)]],[[(3 - 4i),(11 - 12i)],[(7 - 8i),(15 - 16i)]]]`
      );
    });

    it('should conjugate transpose a real rank-3 tensor (same as transpose)', () => {
      // For real tensors, conjugate transpose is just transpose
      const result = ce.expr(['ConjugateTranspose', t222_n]).evaluate();
      expect(result.toString()).toMatchInlineSnapshot(
        `[[[1,3],[2,4]],[[5,7],[6,8]]]`
      );
    });
  });

  describe('Trace for rank > 2 (batch trace)', () => {
    it('should compute batch trace of a [2, 2, 2] tensor', () => {
      // First matrix [[1, 2], [3, 4]]: trace = 1 + 4 = 5
      // Second matrix [[5, 6], [7, 8]]: trace = 5 + 8 = 13
      // Result: [5, 13]
      const result = ce.expr(['Trace', t222_n]).evaluate();
      expect(result.toString()).toMatchInlineSnapshot(`[5,13]`);
    });

    it('should compute batch trace of a [3, 2, 2] tensor', () => {
      // First matrix [[1, 2], [3, 4]]: trace = 1 + 4 = 5
      // Second matrix [[5, 6], [7, 8]]: trace = 5 + 8 = 13
      // Third matrix [[9, 10], [11, 12]]: trace = 9 + 12 = 21
      // Result: [5, 13, 21]
      const result = ce.expr(['Trace', t322_n]).evaluate();
      expect(result.toString()).toMatchInlineSnapshot(`[5,13,21]`);
    });

    it('should compute batch trace of a [2, 3, 3] tensor', () => {
      // First matrix: trace = 1 + 5 + 9 = 15
      // Second matrix: trace = 10 + 14 + 18 = 42
      // Result: [15, 42]
      const result = ce.expr(['Trace', t233_n]).evaluate();
      expect(result.toString()).toMatchInlineSnapshot(`[15,42]`);
    });

    it('should return error for non-square last two axes', () => {
      // Shape [2, 3, 4] - last two axes (3 and 4) are not equal
      const result = ce.expr(['Trace', t234_n]).evaluate();
      expect(result.toString()).toMatchInlineSnapshot(
        `Error("expected-square-matrix", "[[[1,2,3,4],[5,6,7,8],[9,10,11,12]],[[13,14,15,16],[17,18,19,20],[21,22,23,24]]]")`
      );
    });

    it('should compute trace over specified axes', () => {
      // t222_n has shape [2, 2, 2]
      // Trace over axes 1 and 2 (first and second axes):
      // For each value of axis 3 (2 values), sum diagonals over axes 1 and 2
      // At axis3=1: (1,1,1) + (2,2,1) = 1 + 7 = 8?
      // Actually this is tricky - let's compute carefully
      // Shape [2, 2, 2], tracing over axes 1 and 2:
      // Result shape: [2] (remaining axis 3)
      // result[0] = sum of elements where axis1 == axis2 and axis3 == 0
      //           = data[0,0,0] + data[1,1,0] = 1 + 7 = 8
      // result[1] = data[0,0,1] + data[1,1,1] = 2 + 8 = 10
      const result = ce.expr(['Trace', t222_n, 1, 2]).evaluate();
      expect(result.toString()).toMatchInlineSnapshot(`[8,10]`);
    });

    it('should compute trace over axes 1 and 3', () => {
      // t222_n has shape [2, 2, 2]
      // Trace over axes 1 and 3:
      // Result shape: [2] (remaining axis 2)
      // result[0] = data[0,0,0] + data[1,0,1] = 1 + 6 = 7
      // result[1] = data[0,1,0] + data[1,1,1] = 3 + 8 = 11
      const result = ce.expr(['Trace', t222_n, 1, 3]).evaluate();
      expect(result.toString()).toMatchInlineSnapshot(`[7,11]`);
    });

    it('should still work for rank-2 matrices (backwards compatibility)', () => {
      const result = ce.expr(['Trace', sq2_n]).evaluate();
      expect(result.toString()).toMatchInlineSnapshot(`5`);
    });
  });
});

describe('Eigenvalues and Eigenvectors (LA-5)', () => {
  describe('Eigenvalues', () => {
    it('should compute eigenvalues of a 1×1 matrix', () => {
      const result = ce.expr(['Eigenvalues', ['List', ['List', 5]]]).evaluate();
      expect(result.toString()).toMatchInlineSnapshot(`[5]`);
    });

    it('should compute eigenvalues of a 2×2 diagonal matrix', () => {
      // Diagonal matrix: eigenvalues are diagonal elements
      const result = ce
        .expr(['Eigenvalues', ['List', ['List', 3, 0], ['List', 0, 7]]])
        .evaluate();
      expect(result.toString()).toMatchInlineSnapshot(`[3,7]`);
    });

    it('should compute eigenvalues of a 2×2 triangular matrix', () => {
      // Upper triangular: eigenvalues are diagonal elements
      const result = ce
        .expr(['Eigenvalues', ['List', ['List', 2, 5], ['List', 0, 4]]])
        .evaluate();
      expect(result.toString()).toMatchInlineSnapshot(`[2,4]`);
    });

    it('should compute eigenvalues of a 2×2 matrix', () => {
      // [[4, 2], [1, 3]] has eigenvalues 5 and 2
      // trace = 7, det = 12 - 2 = 10
      // λ = (7 ± √(49-40))/2 = (7 ± 3)/2 = 5, 2
      const result = ce
        .expr(['Eigenvalues', ['List', ['List', 4, 2], ['List', 1, 3]]])
        .evaluate();
      expect(result.toString()).toMatchInlineSnapshot(`[5,2]`);
    });

    it('should compute eigenvalues of a 2×2 identity matrix', () => {
      const result = ce
        .expr(['Eigenvalues', ['List', ['List', 1, 0], ['List', 0, 1]]])
        .evaluate();
      expect(result.toString()).toMatchInlineSnapshot(`[1,1]`);
    });

    it('should compute eigenvalues of a 2×2 matrix with repeated eigenvalue', () => {
      // [[2, 1], [0, 2]] has eigenvalue 2 with multiplicity 2
      const result = ce
        .expr(['Eigenvalues', ['List', ['List', 2, 1], ['List', 0, 2]]])
        .evaluate();
      expect(result.toString()).toMatchInlineSnapshot(`[2,2]`);
    });

    it('should compute eigenvalues of a 3×3 diagonal matrix', () => {
      const result = ce
        .expr([
          'Eigenvalues',
          ['List', ['List', 1, 0, 0], ['List', 0, 2, 0], ['List', 0, 0, 3]],
        ])
        .evaluate();
      expect(result.toString()).toMatchInlineSnapshot(`[1,2,3]`);
    });

    it('should compute eigenvalues of a 3×3 matrix numerically', () => {
      // [[6, -1, 0], [-1, 5, -1], [0, -1, 4]]
      // This symmetric matrix has eigenvalues approximately 7, 5, 3
      const result = ce
        .expr([
          'Eigenvalues',
          ['List', ['List', 6, -1, 0], ['List', -1, 5, -1], ['List', 0, -1, 4]],
        ])
        .evaluate();
      // The eigenvalues are exact (5 and 5 ± √3); compare their values.
      const eigenvalues = result.ops?.map((e) => e.N().re ?? 0) ?? [];
      expect(eigenvalues.length).toBe(3);
      // Check eigenvalues are approximately correct (order may vary)
      eigenvalues.sort((a, b) => b - a);
      expect(eigenvalues[0]).toBeCloseTo(7, 0);
      expect(eigenvalues[1]).toBeCloseTo(5, 0);
      expect(eigenvalues[2]).toBeCloseTo(3, 0);
    });

    it('should compute eigenvalues of a symmetric matrix with a repeated eigenvalue', () => {
      // 3I + J (J = all-ones 4×4) has spectrum {7, 3, 3, 3}. The triple
      // eigenvalue 3 exercises the shifted-QR deflation path (n ≥ 4, so this
      // routes through the numeric QR solver rather than the cubic fast path).
      const result = ce
        .expr([
          'Eigenvalues',
          [
            'List',
            ['List', 4, 1, 1, 1],
            ['List', 1, 4, 1, 1],
            ['List', 1, 1, 4, 1],
            ['List', 1, 1, 1, 4],
          ],
        ])
        .evaluate();
      const vals = (result.ops ?? [])
        .map((o) => o.re ?? NaN)
        .sort((a, b) => a - b);
      expect(vals).toHaveLength(4);
      [3, 3, 3, 7].forEach((e, i) => expect(vals[i]).toBeCloseTo(e, 8));
    });

    it('should compute eigenvalues of the 8×8 Rosser matrix', () => {
      // Classic numeric-eigensolver stress test. Exact spectrum:
      // {-10√10405, 0, 510-100√26, 1000, 1000, 510+100√26, 1020, 10√10405}.
      const rosser = [
        'List',
        ['List', 611, 196, -192, 407, -8, -52, -49, 29],
        ['List', 196, 899, 113, -192, -71, -43, -8, -44],
        ['List', -192, 113, 899, 196, 61, 49, 8, 52],
        ['List', 407, -192, 196, 611, 8, 44, 59, -23],
        ['List', -8, -71, 61, 8, 411, -599, 208, 208],
        ['List', -52, -43, 49, 44, -599, 411, 208, 208],
        ['List', -49, -8, 8, 59, 208, 208, 99, -911],
        ['List', 29, -44, 52, -23, 208, 208, -911, 99],
      ];
      const result = ce.expr(['Eigenvalues', rosser]).evaluate();
      const vals = (result.ops ?? [])
        .map((o) => o.re ?? NaN)
        .sort((a, b) => a - b);
      const expected = [
        -10 * Math.sqrt(10405),
        0,
        510 - 100 * Math.sqrt(26),
        1000,
        1000,
        510 + 100 * Math.sqrt(26),
        1020,
        10 * Math.sqrt(10405),
      ];
      expect(vals).toHaveLength(8);
      expected.forEach((e, i) => expect(vals[i]).toBeCloseTo(e, 5));
    });

    it('keeps two close eigenvalues distinct when only one is the rational', () => {
      // With ε = 1/20000000 the first block has the eigenvalues 1 and
      // 1 + 2ε, both within the tolerance of the rational candidate 1, and
      // A − I is singular: both were made the exact 1. The algebraic
      // multiplicity of 1 is 1, so they stay floats.
      const e = ['Rational', 1, 20000000];
      const m = [
        'List',
        ['List', ['Add', 1, e], e, 0, 0],
        ['List', e, ['Add', 1, e], 0, 0],
        ['List', 0, 0, 3, 1],
        ['List', 0, 0, 1, 3],
      ];
      const result = ce.expr(['Eigenvalues', m as Expression]).evaluate();
      const ones = (result.ops ?? []).filter((o) => o.isSame(1));
      expect(ones).toHaveLength(0);
      const vals = (result.ops ?? []).map((o) => o.re).sort((a, b) => a - b);
      expect(vals[0]).toBeCloseTo(1, 12);
      expect(vals[1]).toBeCloseTo(1 + 1e-7, 12);
      // A Jordan block of size 2: the eigenvalue 2 is confirmed twice, and
      // its algebraic multiplicity is 2 (its geometric one is 1), so both
      // stay exact.
      expect(
        ce
          .expr([
            'Eigenvalues',
            [
              'List',
              ['List', 2, 1, 0, 0],
              ['List', 0, 2, 0, 0],
              ['List', 0, 0, 3, 0],
              ['List', 0, 0, 0, 5],
            ],
          ])
          .evaluate()
          .toString()
      ).toBe('[2,2,3,5]');
    });

    it('should return error for non-square matrix', () => {
      const result = ce.expr(['Eigenvalues', m23_n]).evaluate();
      expect(result.toString()).toContain('expected-square-matrix');
    });

    it('should return error for vector', () => {
      const result = ce.expr(['Eigenvalues', v7_n]).evaluate();
      // Type checking rejects vectors (not a matrix)
      expect(result.toString()).toContain('incompatible-type');
    });
  });

  describe('Eigenvectors', () => {
    it('should compute eigenvectors of a 2×2 diagonal matrix', () => {
      // Diagonal matrix: eigenvectors are standard basis vectors
      const result = ce
        .expr(['Eigenvectors', ['List', ['List', 3, 0], ['List', 0, 7]]])
        .evaluate();
      // Should return [[1, 0], [0, 1]] or normalized versions
      expect(result.operator).toBe('List');
      expect(result.ops?.length).toBe(2);
    });

    it('should compute eigenvectors of a 2×2 matrix', () => {
      // [[4, 2], [1, 3]] has eigenvalues 5 and 2
      // For λ=5: (A - 5I)v = 0 → [[-1, 2], [1, -2]]v = 0 → v = [2, 1]
      // For λ=2: (A - 2I)v = 0 → [[2, 2], [1, 1]]v = 0 → v = [1, -1]
      const result = ce
        .expr(['Eigenvectors', ['List', ['List', 4, 2], ['List', 1, 3]]])
        .evaluate();
      expect(result.operator).toBe('List');
      expect(result.ops?.length).toBe(2);
    });

    it('should return error for non-square matrix', () => {
      const result = ce.expr(['Eigenvectors', m23_n]).evaluate();
      expect(result.toString()).toContain('expected-square-matrix');
    });
  });

  describe('Eigen (combined)', () => {
    it('should return both eigenvalues and eigenvectors', () => {
      const result = ce
        .expr(['Eigen', ['List', ['List', 4, 2], ['List', 1, 3]]])
        .evaluate();
      expect(result.operator).toBe('Tuple');
      expect(result.ops?.length).toBe(2);

      const eigenvalues = result.ops?.[0];
      const eigenvectors = result.ops?.[1];

      expect(eigenvalues?.operator).toBe('List');
      expect(eigenvectors?.operator).toBe('List');
    });

    it('should return error for non-square matrix', () => {
      const result = ce.expr(['Eigen', m23_n]).evaluate();
      expect(result.toString()).toContain('expected-square-matrix');
    });
  });
});

describe('Matrix Decompositions (LA-7)', () => {
  describe('LUDecomposition', () => {
    it('should decompose a 2x2 matrix', () => {
      const result = ce
        .expr(['LUDecomposition', ['List', ['List', 4, 3], ['List', 6, 3]]])
        .evaluate();
      expect(result.operator).toBe('Tuple');
      expect(result.ops?.length).toBe(3);

      const [P, L, U] = result.ops!;
      expect(P.operator).toBe('List');
      expect(L.operator).toBe('List');
      expect(U.operator).toBe('List');

      // Verify PA = LU by computing L*U and comparing to P*A
      // For this simple case, just check structure
      expect(L.ops?.length).toBe(2);
      expect(U.ops?.length).toBe(2);
    });

    it('should decompose a 3x3 matrix', () => {
      const result = ce
        .expr([
          'LUDecomposition',
          ['List', ['List', 2, 1, 1], ['List', 4, 3, 3], ['List', 8, 7, 9]],
        ])
        .evaluate();
      expect(result.operator).toBe('Tuple');
      expect(result.ops?.length).toBe(3);
    });

    it('should return error for non-square matrix', () => {
      const result = ce.expr(['LUDecomposition', m23_n]).evaluate();
      expect(result.toString()).toContain('expected-square-matrix');
    });

    it('should handle identity matrix', () => {
      const result = ce
        .expr(['LUDecomposition', ['List', ['List', 1, 0], ['List', 0, 1]]])
        .evaluate();
      expect(result.operator).toBe('Tuple');

      const L = result.ops?.[1];
      const U = result.ops?.[2];

      // For identity, L and U should both be identity
      expect(L?.ops?.[0]?.ops?.[0]?.re).toBe(1);
      expect(U?.ops?.[0]?.ops?.[0]?.re).toBe(1);
    });
  });

  describe('QRDecomposition', () => {
    it('should decompose a 2x2 matrix', () => {
      const result = ce
        .expr(['QRDecomposition', ['List', ['List', 1, 2], ['List', 3, 4]]])
        .evaluate();
      expect(result.operator).toBe('Tuple');
      expect(result.ops?.length).toBe(2);

      const [Q, R] = result.ops!;
      expect(Q.operator).toBe('List');
      expect(R.operator).toBe('List');

      // Q should be 2x2 orthogonal
      expect(Q.ops?.length).toBe(2);
      // R should be 2x2 upper triangular
      expect(R.ops?.length).toBe(2);
    });

    it('should decompose a 3x3 matrix', () => {
      const result = ce
        .expr([
          'QRDecomposition',
          [
            'List',
            ['List', 12, -51, 4],
            ['List', 6, 167, -68],
            ['List', -4, 24, -41],
          ],
        ])
        .evaluate();
      expect(result.operator).toBe('Tuple');
      expect(result.ops?.length).toBe(2);

      const [Q, R] = result.ops!;
      // Q should be 3x3
      expect(Q.ops?.length).toBe(3);
      // R should be 3x3 upper triangular
      expect(R.ops?.length).toBe(3);

      // R should be upper triangular (elements below diagonal near 0)
      const R21 = R.ops?.[1]?.ops?.[0]?.re ?? 999;
      const R31 = R.ops?.[2]?.ops?.[0]?.re ?? 999;
      const R32 = R.ops?.[2]?.ops?.[1]?.re ?? 999;
      expect(Math.abs(R21)).toBeLessThan(1e-9);
      expect(Math.abs(R31)).toBeLessThan(1e-9);
      expect(Math.abs(R32)).toBeLessThan(1e-9);
    });

    it('should handle rectangular matrix (m > n)', () => {
      const result = ce
        .expr([
          'QRDecomposition',
          ['List', ['List', 1, 2], ['List', 3, 4], ['List', 5, 6]],
        ])
        .evaluate();
      expect(result.operator).toBe('Tuple');
      expect(result.ops?.length).toBe(2);

      const [Q, R] = result.ops!;
      // Q should be 3x3
      expect(Q.ops?.length).toBe(3);
      // R should be 3x2
      expect(R.ops?.length).toBe(3);
      expect(R.ops?.[0]?.ops?.length).toBe(2);
    });
  });

  describe('CholeskyDecomposition', () => {
    it('should decompose a positive definite 2x2 matrix', () => {
      // Matrix [[4, 2], [2, 2]] is positive definite
      const result = ce
        .expr([
          'CholeskyDecomposition',
          ['List', ['List', 4, 2], ['List', 2, 2]],
        ])
        .evaluate();
      expect(result.operator).toBe('List');
      expect(result.ops?.length).toBe(2);

      // L should be lower triangular
      const L11 = result.ops?.[0]?.ops?.[0]?.re ?? 0;
      const L12 = result.ops?.[0]?.ops?.[1]?.re ?? 999;
      const L21 = result.ops?.[1]?.ops?.[0]?.re ?? 0;
      const L22 = result.ops?.[1]?.ops?.[1]?.re ?? 0;

      expect(L12).toBe(0); // Upper triangle should be 0
      expect(L11).toBeCloseTo(2, 5); // sqrt(4) = 2
      expect(L21).toBeCloseTo(1, 5); // 2/2 = 1
      expect(L22).toBeCloseTo(1, 5); // sqrt(2-1) = 1
    });

    it('should decompose identity matrix', () => {
      const result = ce
        .expr([
          'CholeskyDecomposition',
          ['List', ['List', 1, 0], ['List', 0, 1]],
        ])
        .evaluate();
      expect(result.operator).toBe('List');

      // Cholesky of identity is identity
      expect(result.ops?.[0]?.ops?.[0]?.re).toBe(1);
      expect(result.ops?.[0]?.ops?.[1]?.re).toBe(0);
      expect(result.ops?.[1]?.ops?.[0]?.re).toBe(0);
      expect(result.ops?.[1]?.ops?.[1]?.re).toBe(1);
    });

    it('should return error for non-positive-definite matrix', () => {
      // Matrix [[1, 2], [2, 1]] is not positive definite (det = -3 < 0)
      const result = ce
        .expr([
          'CholeskyDecomposition',
          ['List', ['List', 1, 2], ['List', 2, 1]],
        ])
        .evaluate();
      expect(result.toString()).toContain('expected-positive-definite-matrix');
    });

    it('should return error for non-square matrix', () => {
      const result = ce.expr(['CholeskyDecomposition', m23_n]).evaluate();
      expect(result.toString()).toContain('expected-square-matrix');
    });
  });

  describe('exact decompositions of exact matrices', () => {
    // `evaluate()` of a matrix of exact rational entries gives exact cells;
    // `.N()` and a float entry give floats (the exactness contract).
    const mul = (a: unknown, b: unknown) =>
      ce.box(['MatrixMultiply', a, b] as Expression).evaluate();
    const tr = (a: unknown) =>
      ce.box(['Transpose', a] as Expression).evaluate();
    const cells = (x: unknown): number[] => {
      const e = x as {
        operator: string;
        ops: unknown[];
        N(): { re: number };
      };
      return e.operator === 'List' || e.operator === 'Tuple'
        ? e.ops.flatMap(cells)
        : [e.N().re];
    };
    const closeTo = (a: unknown, b: unknown) => {
      const p = cells(a);
      const q = cells(b);
      expect(p.length).toBe(q.length);
      p.forEach((x, i) => expect(x).toBeCloseTo(q[i], 9));
    };
    const isExactCell = (x: unknown): boolean => {
      const e = x as { operator: string; ops: unknown[]; isExact?: boolean };
      if (e.operator === 'List' || e.operator === 'Tuple')
        return e.ops.every(isExactCell);
      // A cell that is a number literal is exact; a radical cell (`√2`,
      // `3/5·√5`) is a function application of exact numbers
      return e.isExact !== false;
    };

    it('LU: rational cells, PA = LU, same P as .N()', () => {
      const A: Expression = ['List', ['List', 4, 3], ['List', 6, 3]];
      const e = ce.box(['LUDecomposition', A]);
      const r = e.evaluate();
      expect(r.toString()).toBe(
        '([[0,1],[1,0]], [[1,0],[2/3,1]], [[6,3],[0,1]])'
      );
      const [P, L, U] = r.ops!;
      expect(mul(P, ce.box(A)).isSame(mul(L, U))).toBe(true);
      const n = e.N();
      expect(n.ops![0].isSame(P)).toBe(true);
      expect(n.ops![1].ops![1].ops![0].isExact).toBe(false);
      closeTo(r, n);
    });

    it('LU of a 3×3 matrix with a row exchange', () => {
      const A: Expression = [
        'List',
        ['List', 2, 1, 1],
        ['List', 4, 3, 3],
        ['List', 8, 7, 9],
      ];
      const e = ce.box(['LUDecomposition', A]);
      const r = e.evaluate();
      const [P, L, U] = r.ops!;
      expect(isExactCell(r)).toBe(true);
      expect(mul(P, ce.box(A)).isSame(mul(L, U))).toBe(true);
      expect(e.N().ops![0].isSame(P)).toBe(true);
      closeTo(r, e.N());
    });

    it('QR: positive diagonal of R on both routes', () => {
      const A: Expression = ['List', ['List', 3, 4], ['List', 4, 3]];
      const e = ce.box(['QRDecomposition', A]);
      const r = e.evaluate();
      expect(r.toString()).toBe('([[3/5,4/5],[4/5,-3/5]], [[5,24/5],[0,7/5]])');
      const [Q, R] = r.ops!;
      expect(mul(Q, R).isSame(ce.box(A))).toBe(true);
      const n = e.N();
      expect(n.ops![1].ops![0].ops![0].re).toBeCloseTo(5, 12);
      expect(n.ops![1].ops![1].ops![1].re).toBeGreaterThan(0);
      closeTo(r, n);
      // A float entry uses machine precision, with the same signs
      const f = ce
        .box(['QRDecomposition', ['List', ['List', 3.5, 4], ['List', 4, 3]]])
        .evaluate();
      expect(f.ops![1].ops![0].ops![0].re).toBeGreaterThan(0);
      expect(f.ops![1].ops![1].ops![1].re).toBeGreaterThan(0);
    });

    it('QR of a 3×3 matrix: exact radicals, QR = A, QᵀQ = I', () => {
      const A: Expression = [
        'List',
        ['List', 2, 1, 1],
        ['List', 4, 3, 3],
        ['List', 8, 7, 9],
      ];
      const e = ce.box(['QRDecomposition', A]);
      const r = e.evaluate();
      expect(isExactCell(r)).toBe(true);
      const [Q, R] = r.ops!;
      expect(R.ops![0].ops![0].toString()).toBe('2sqrt(21)');
      expect(mul(Q, R).isSame(ce.box(A))).toBe(true);
      expect(
        mul(tr(Q), Q).isSame(ce.box(['IdentityMatrix', 3]).evaluate())
      ).toBe(true);
      closeTo(r, e.N());
    });

    it('QR of a 3×2 matrix completes Q to an orthogonal 3×3 matrix', () => {
      const A: Expression = [
        'List',
        ['List', 1, 2],
        ['List', 3, 4],
        ['List', 5, 6],
      ];
      const r = ce.box(['QRDecomposition', A]).evaluate();
      const [Q, R] = r.ops!;
      expect(mul(Q, R).isSame(ce.box(A))).toBe(true);
      expect(
        mul(tr(Q), Q).isSame(ce.box(['IdentityMatrix', 3]).evaluate())
      ).toBe(true);
      expect(R.toString()).toBe(
        '[[sqrt(35),44sqrt(35)/35],[0,2sqrt(210)/35],[0,0]]'
      );
    });

    it('QR of a matrix of rank 1 has a zero diagonal entry in R', () => {
      const A: Expression = ['List', ['List', 1, 2], ['List', 2, 4]];
      const r = ce.box(['QRDecomposition', A]).evaluate();
      const [Q, R] = r.ops!;
      expect(R.toString()).toBe('[[sqrt(5),2sqrt(5)],[0,0]]');
      expect(mul(Q, R).isSame(ce.box(A))).toBe(true);
      expect(
        mul(tr(Q), Q).isSame(ce.box(['IdentityMatrix', 2]).evaluate())
      ).toBe(true);
    });

    it('Cholesky: exact radicals, L·Lᵀ = A', () => {
      const A: Expression = ['List', ['List', 4, 2], ['List', 2, 3]];
      const e = ce.box(['CholeskyDecomposition', A]);
      const r = e.evaluate();
      expect(r.toString()).toBe('[[2,0],[1,sqrt(2)]]');
      expect(mul(r, tr(r)).isSame(ce.box(A))).toBe(true);
      const n = e.N();
      expect(n.ops![0].ops![0].isExact).toBe(false);
      closeTo(r, n);

      const B: Expression = [
        'List',
        ['List', ['Rational', 1, 2], 1],
        ['List', 1, 3],
      ];
      const b = ce.box(['CholeskyDecomposition', B]).evaluate();
      expect(b.toString()).toBe('[[sqrt(2)/2,0],[sqrt(2),1]]');
      expect(mul(b, tr(b)).isSame(ce.box(B))).toBe(true);
    });

    it('Cholesky: a matrix that is not positive definite is an error on both routes', () => {
      const A: Expression = ['List', ['List', 1, 2], ['List', 2, 1]];
      const e = ce.box(['CholeskyDecomposition', A]);
      expect(e.evaluate().toString()).toContain(
        'expected-positive-definite-matrix'
      );
      expect(e.N().toString()).toContain('expected-positive-definite-matrix');
      // A zero pivot before the last one is an error, as on the float route
      const Z: Expression = ['List', ['List', 0, 0], ['List', 0, 1]];
      expect(
        ce.box(['CholeskyDecomposition', Z]).evaluate().toString()
      ).toContain('expected-positive-definite-matrix');
    });

    it('Cholesky: a matrix that is not symmetric is an error on both routes', () => {
      // Only the lower triangle is read, so without the check the result of
      // [[4, 0], [2, 3]] was an L with L·Lᵀ = [[4, 2], [2, 3]].
      for (const A of [
        ['List', ['List', 4, 0], ['List', 2, 3]],
        ['List', ['List', 4, 2], ['List', 0, 3]],
        ['List', ['List', { num: '4.0' }, 2], ['List', 0, 3]],
      ] as Expression[]) {
        const e = ce.box(['CholeskyDecomposition', A]);
        expect(e.evaluate().toString()).toContain('expected-symmetric-matrix');
        expect(e.N().toString()).toContain('expected-symmetric-matrix');
      }
      // A float matrix that is symmetric within rounding is accepted.
      const F: Expression = ['List', ['List', 4, 0.1 + 0.2], ['List', 0.3, 5]];
      expect(ce.box(['CholeskyDecomposition', F]).N().toString()).not.toContain(
        'Error'
      );
    });

    it('an exact entry that is not rational stays unevaluated under evaluate()', () => {
      const A: Expression = ['List', ['List', ['Sqrt', 2], 1], ['List', 1, 3]];
      for (const op of [
        'LUDecomposition',
        'QRDecomposition',
        'CholeskyDecomposition',
      ]) {
        const e = ce.box([op, A]);
        expect(e.evaluate().operator).toBe(op);
        expect(e.N().operator).not.toBe(op);
      }
    });

    it('the parse route gives the same exact result', () => {
      expect(
        ce
          .parse(
            '\\operatorname{CholeskyDecomposition}(\\begin{pmatrix}4&2\\\\2&3\\end{pmatrix})'
          )
          .evaluate()
          .toString()
      ).toBe('[[2,0],[1,sqrt(2)]]');
      const qr = ce.parse(
        '\\operatorname{QRDecomposition}(\\begin{pmatrix}3&4\\\\4&3\\end{pmatrix})'
      );
      expect(qr.type.toString()).toBe(
        'tuple<matrix<real^(2x2)>, matrix<real^(2x2)>>'
      );
      expect(qr.evaluate().toString()).toBe(
        '([[3/5,4/5],[4/5,-3/5]], [[5,24/5],[0,7/5]])'
      );
    });
  });

  describe('SVD (Singular Value Decomposition)', () => {
    // The decomposition is computed in machine precision, so a matrix of
    // exact entries is decomposed only under `.N()`; `evaluate()` keeps it
    // unevaluated. A float entry makes `evaluate()` decompose it too.
    it('keeps a matrix of exact entries unevaluated under evaluate()', () => {
      const svd = ce.expr(['SVD', ['List', ['List', 1, 2], ['List', 3, 4]]]);
      expect(svd.evaluate().json).toEqual([
        'SVD',
        ['List', ['List', 1, 2], ['List', 3, 4]],
      ]);
      expect(
        ce.parse('\\operatorname{SVD}([[1,2],[3,4]])').evaluate().operator
      ).toBe('SVD');
      const n = svd.N();
      expect(n.operator).toBe('Tuple');
      expect(n.ops![1].ops![0].ops![0].re).toBeCloseTo(5.464985704219043, 12);
    });

    it('decomposes a matrix with a float entry under evaluate()', () => {
      const result = ce
        .expr(['SVD', ['List', ['List', { num: '1.0' }, 2], ['List', 3, 4]]])
        .evaluate();
      expect(result.operator).toBe('Tuple');
      expect(result.ops![1].ops![0].ops![0].re).toBeCloseTo(
        5.464985704219043,
        12
      );
    });

    it('should decompose a 2x2 matrix', () => {
      const result = ce
        .expr(['SVD', ['List', ['List', 4, 0], ['List', 3, -5]]])
        .N();
      expect(result.operator).toBe('Tuple');
      expect(result.ops?.length).toBe(3);

      const [U, S, V] = result.ops!;
      expect(U.operator).toBe('List');
      expect(S.operator).toBe('List');
      expect(V.operator).toBe('List');

      // S should be diagonal (non-negative singular values)
      const S11 = S.ops?.[0]?.ops?.[0]?.re ?? -1;
      const S12 = S.ops?.[0]?.ops?.[1]?.re ?? 999;
      const S21 = S.ops?.[1]?.ops?.[0]?.re ?? 999;
      const S22 = S.ops?.[1]?.ops?.[1]?.re ?? -1;

      expect(S11).toBeGreaterThanOrEqual(0);
      expect(S22).toBeGreaterThanOrEqual(0);
      expect(Math.abs(S12)).toBeLessThan(1e-9);
      expect(Math.abs(S21)).toBeLessThan(1e-9);
    });

    it('should decompose identity matrix', () => {
      const result = ce
        .expr(['SVD', ['List', ['List', 1, 0], ['List', 0, 1]]])
        .N();
      expect(result.operator).toBe('Tuple');

      const S = result.ops?.[1];
      // Singular values of identity are all 1
      expect(S?.ops?.[0]?.ops?.[0]?.re).toBeCloseTo(1, 5);
      expect(S?.ops?.[1]?.ops?.[1]?.re).toBeCloseTo(1, 5);
    });

    it('should handle rectangular matrix', () => {
      const result = ce
        .expr(['SVD', ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]]])
        .N();
      expect(result.operator).toBe('Tuple');
      expect(result.ops?.length).toBe(3);

      const [U, S, V] = result.ops!;
      // U should be 2x2
      expect(U.ops?.length).toBe(2);
      // S should be 2x3
      expect(S.ops?.length).toBe(2);
      expect(S.ops?.[0]?.ops?.length).toBe(3);
      // V should be 3x3
      expect(V.ops?.length).toBe(3);
    });

    it('should decompose a 3x3 matrix', () => {
      const result = ce
        .expr([
          'SVD',
          ['List', ['List', 1, 0, 0], ['List', 0, 2, 0], ['List', 0, 0, 3]],
        ])
        .N();
      expect(result.operator).toBe('Tuple');

      const S = result.ops?.[1];
      // For diagonal matrix, singular values are diagonal elements (sorted or not)
      const singularValues = [
        S?.ops?.[0]?.ops?.[0]?.re ?? 0,
        S?.ops?.[1]?.ops?.[1]?.re ?? 0,
        S?.ops?.[2]?.ops?.[2]?.re ?? 0,
      ].sort((a, b) => b - a);

      expect(singularValues[0]).toBeCloseTo(3, 5);
      expect(singularValues[1]).toBeCloseTo(2, 5);
      expect(singularValues[2]).toBeCloseTo(1, 5);
    });
  });

  describe('SingularValues', () => {
    it('is exact for a rank-deficient 3x2 rational matrix', () => {
      // A^T·A = [[14,14],[14,14]] has eigenvalues {28, 0}, so the singular
      // values are {√28 = 2√7, 0}.
      expect(
        ce
          .expr([
            'SingularValues',
            ['List', ['List', 1, 1], ['List', 2, 2], ['List', 3, 3]],
          ])
          .evaluate().json
      ).toEqual(['List', ['Multiply', 2, ['Sqrt', 7]], 0]);
    });

    it('is exact for a diagonal matrix (sorted descending)', () => {
      expect(
        ce
          .expr(['SingularValues', ['List', ['List', 3, 0], ['List', 0, 4]]])
          .evaluate().json
      ).toEqual(['List', 4, 3]);
    });

    it('is exact for a rank-deficient 2x2 rational matrix', () => {
      // A^T·A = [[5,10],[10,20]] has eigenvalues {25, 0}.
      expect(
        ce
          .expr(['SingularValues', ['List', ['List', 1, 2], ['List', 2, 4]]])
          .evaluate().json
      ).toEqual(['List', 5, 0]);
    });

    it('keeps a matrix of exact entries with no closed form unevaluated', () => {
      // A 3×3 Gram matrix has no closed form here: the singular values are
      // computed in machine precision, so only under `.N()`.
      const sv = ce.expr([
        'SingularValues',
        ['List', ['List', 1, 2, 3], ['List', 4, 5, 6], ['List', 7, 8, 10]],
      ]);
      expect(sv.evaluate().operator).toBe('SingularValues');
      const n = sv.N();
      expect(n.operator).toBe('List');
      expect(n.ops![0].re).toBeCloseTo(17.412505166808597, 12);
    });

    it('falls back to a numeric result for inexact (float) input', () => {
      const vals = ce
        .expr(['SingularValues', ['List', ['List', 4.5, 0], ['List', 3, -5]]])
        .evaluate();
      expect(vals.operator).toBe('List');
      const s = vals.ops!.map((o) => o.re ?? NaN);
      // Descending, non-negative singular values of [[4.5,0],[3,-5]].
      expect(s[0]).toBeGreaterThanOrEqual(s[1]);
      expect(s[0]).toBeCloseTo(6.5019, 3);
      expect(s[1]).toBeCloseTo(3.4605, 3);
    });
  });
});

// Regressions for the tensor linear-algebra bugs reported in REVIEW.md (F1–F4).
describe('Tensor linear algebra regressions (REVIEW.md F1–F4)', () => {
  const M = (rows: number[][]): Expression => [
    'List',
    ...rows.map((r) => ['List', ...r] as Expression),
  ];
  const tensorOf = (m: Expression) => {
    // Phase C representation unification: the `.tensor` accessor is removed;
    // a kernel tensor is obtained operation-locally via `packTensor`.
    const e = ce.expr(m).evaluate();
    return isTensor(e) ? (packTensor(ce, e) ?? null) : null;
  };

  // F1: determinant() threw for n >= 4 (flat array indexed as 2D, rowIndices[-1]
  // on the first iteration); the 3x3 branch passed an array to a variadic
  // `addn`, string-concatenating instead of summing.
  describe('F1: Determinant (n >= 3)', () => {
    test('3x3', () =>
      expect(
        ce
          .expr([
            'Determinant',
            M([
              [1, 2, 3],
              [0, 1, 4],
              [5, 6, 0],
            ]),
          ])
          .evaluate()
          .toString()
      ).toEqual('1'));
    test('4x4 block-diagonal stays exact (Bareiss, no float drift)', () =>
      expect(
        ce
          .expr([
            'Determinant',
            M([
              [1, 2, 0, 0],
              [3, 4, 0, 0],
              [0, 0, 5, 6],
              [0, 0, 7, 8],
            ]),
          ])
          .evaluate()
          .toString()
      ).toEqual('4'));
    test('4x4 general', () =>
      expect(
        ce
          .expr([
            'Determinant',
            M([
              [3, 1, 1, 2],
              [5, 1, 3, 4],
              [2, 0, 1, 0],
              [1, 3, 2, 1],
            ]),
          ])
          .evaluate()
          .toString()
      ).toEqual('-22'));
    test('5x5 identity', () =>
      expect(
        ce
          .expr([
            'Determinant',
            M([
              [1, 0, 0, 0, 0],
              [0, 1, 0, 0, 0],
              [0, 0, 1, 0, 0],
              [0, 0, 0, 1, 0],
              [0, 0, 0, 0, 1],
            ]),
          ])
          .evaluate()
          .toString()
      ).toEqual('1'));
    test('singular 4x4 -> 0', () =>
      expect(
        ce
          .expr([
            'Determinant',
            M([
              [1, 2, 3, 4],
              [2, 4, 6, 8],
              [1, 0, 0, 0],
              [0, 1, 0, 0],
            ]),
          ])
          .evaluate()
          .toString()
      ).toEqual('0'));
  });

  // F2: inverse() threw for n >= 3 (same index-base bugs plus a comma-operator
  // bug `augmented[(rowIndices[k], k)]`).
  describe('F2: Inverse (n >= 3)', () => {
    test('3x3', () =>
      expect(
        ce
          .expr([
            'Inverse',
            M([
              [1, 2, 3],
              [0, 1, 4],
              [5, 6, 0],
            ]),
          ])
          .evaluate()
          .toString()
      ).toMatchInlineSnapshot(`[[-24,18,5],[20,-15,-4],[-5,4,1]]`));
    test('4x4 diagonal', () =>
      expect(
        ce
          .expr([
            'Inverse',
            M([
              [2, 0, 0, 0],
              [0, 4, 0, 0],
              [0, 0, 5, 0],
              [0, 0, 0, 10],
            ]),
          ])
          .evaluate()
          .toString()
      ).toMatchInlineSnapshot(
        `[[1/2,0,0,0],[0,1/4,0,0],[0,0,1/5,0],[0,0,0,1/10]]`
      ));
  });

  // F3: slice() was off-by-one (0-based) for rank >= 2 while the rank-1 path
  // was 1-based.
  test('F3: matrix row slices are 1-based', () => {
    const t = tensorOf(
      M([
        [1, 2, 3],
        [4, 5, 6],
      ])
    );
    expect(t?.slice(1).expression.toString()).toEqual('[1,2,3]');
    expect(t?.slice(2).expression.toString()).toEqual('[4,5,6]');
    expect(t?.slice(-1).expression.toString()).toEqual('[4,5,6]');
  });

  // F4: isUpperTriangular was inverted, isDiagonal tested for the zero matrix,
  // and isTriangular tested diagonality.
  test('F4: triangular and diagonal predicates', () => {
    const upper = tensorOf(
      M([
        [1, 2],
        [0, 3],
      ])
    );
    const lower = tensorOf(
      M([
        [1, 0],
        [2, 3],
      ])
    );
    const diag = tensorOf(
      M([
        [5, 0],
        [0, 7],
      ])
    );
    const full = tensorOf(
      M([
        [1, 2],
        [3, 4],
      ])
    );
    expect(upper?.isUpperTriangular).toBe(true);
    expect(upper?.isLowerTriangular).toBe(false);
    expect(upper?.isTriangular).toBe(true);
    expect(upper?.isDiagonal).toBe(false);
    expect(lower?.isLowerTriangular).toBe(true);
    expect(lower?.isTriangular).toBe(true);
    expect(diag?.isDiagonal).toBe(true);
    expect(diag?.isTriangular).toBe(true);
    expect(full?.isTriangular).toBe(false);
    expect(full?.isDiagonal).toBe(false);
  });
});

// Tensor-helper correctness fixes from REVIEW.md (F9, F15, F16). These guard
// the low-level helpers directly: the engine's Add/Diagonal handlers already
// reject incompatible shapes / rank > 2 upstream, so the bugs were latent.
describe('Tensor helpers (REVIEW.md F9, F15, F16)', () => {
  // F16: the dtype join of a 64-bit real with a 32-bit complex must be
  // complex128 (64-bit components), not complex64 (precision loss).
  it('F16: getSupertype(float64, complex64) is complex128', () => {
    expect(getSupertype('float64', 'complex64')).toBe('complex128');
    expect(getSupertype('complex64', 'float64')).toBe('complex128');
    // A 32-bit real stays in complex64.
    expect(getSupertype('float32', 'complex64')).toBe('complex64');
  });

  // F9: element-wise broadcast over incompatible shapes produced silent
  // garbage (`[…, null]`); it now throws.
  it('F9: broadcasting incompatible shapes throws (was silent garbage)', () => {
    const m = makeTensor(ce, {
      dtype: 'float64',
      shape: [2, 2],
      data: [1, 2, 3, 4],
    });
    const v = makeTensor(ce, {
      dtype: 'float64',
      shape: [3],
      data: [10, 20, 30],
    });
    expect(() => (m as any).add(v)).toThrow(/incompatible shapes/);
    // Equal shapes still work.
    const m2 = makeTensor(ce, {
      dtype: 'float64',
      shape: [2, 2],
      data: [10, 20, 30, 40],
    });
    expect((m as any).add(m2).data).toEqual([11, 22, 33, 44]);
  });

  // F15: diagonal() ignored its axis arguments (always `data[i*n+i]`); it now
  // steps along the strides of the two requested axes.
  it('F15: diagonal respects the requested axes', () => {
    const m = makeTensor(ce, {
      dtype: 'float64',
      shape: [2, 2],
      data: [1, 2, 3, 4],
    });
    expect((m as any).diagonal()).toEqual([1, 4]); // rank-2 unchanged

    const r3 = makeTensor(ce, {
      dtype: 'float64',
      shape: [2, 2, 2],
      data: [1, 2, 3, 4, 5, 6, 7, 8],
    });
    // Different axis pairs now give different diagonals (were both [1,4]).
    expect((r3 as any).diagonal(1, 2)).toEqual([1, 7]);
    expect((r3 as any).diagonal(2, 3)).toEqual([1, 4]);
    // Out-of-range / non-square axes return undefined.
    expect((r3 as any).diagonal(1, 4)).toBeUndefined();
  });
});

describe('Dot / Cross', () => {
  const m: Expression = ['List', ['List', 1, 2], ['List', 3, 4]];

  it('computes the dot (inner) product of two vectors', () => {
    expect(
      ce
        .expr(['Dot', ['List', 1, 2, 3], ['List', 4, 5, 6]])
        .evaluate()
        .toString()
    ).toBe('32');
  });

  it('reduces to the matrix product for two matrices', () => {
    expect(ce.expr(['Dot', m, m]).evaluate().toString()).toBe(
      '[[7,10],[15,22]]'
    );
  });

  // CE-1451: an operand that is a lazy view (`Reverse`, `Rest`, `Take`,
  // `Range`, `Map`) is listed before the product, as a `Sort` operand is.
  describe('a lazy view operand is listed (CE-1451)', () => {
    const L: Expression = ['List', 1, 3, 4];
    const table: Expression = [
      'Map',
      [
        'Function',
        ['Map', ['Function', ['Add', 'i', 'j'], 'j'], ['Range', 1, 3]],
        'i',
      ],
      ['Range', 1, 2],
    ];
    const square: Expression = [
      'Map',
      [
        'Function',
        [
          'Map',
          ['Function', ['Add', 'i', ['Power', 'j', 2]], 'j'],
          ['Range', 1, 2],
        ],
        'i',
      ],
      ['Range', 1, 2],
    ];
    test.each([
      ['Reverse', ['Dot', ['Reverse', L], L], '17'],
      ['Rest', ['Dot', ['Rest', L], ['List', 1, 2]], '11'],
      ['Take', ['Dot', ['Take', L, 2], ['List', 1, 2]], '7'],
      ['Range', ['Dot', ['Range', 1, 3], L], '19'],
      [
        'Map',
        ['Dot', ['Map', ['Function', ['Multiply', 2, 'x'], 'x'], L], L],
        '52',
      ],
      ['Sort', ['Dot', ['Sort', L], L], '26'],
      [
        'two views',
        ['Dot', ['Reverse', L], ['Rest', ['List', 0, 1, 3, 4]]],
        '17',
      ],
      [
        'a Map table',
        ['Dot', table, ['Transpose', table]],
        '[[29,38],[38,50]]',
      ],
      [
        'MatrixMultiply of a Map table',
        ['MatrixMultiply', table, ['Transpose', table]],
        '[[29,38],[38,50]]',
      ],
      [
        'Trace of a product of Map tables',
        ['Trace', ['MatrixMultiply', table, ['Transpose', table]]],
        '79',
      ],
      ['Determinant of a Map table', ['Determinant', square], '-3'],
      ['Norm of a view', ['Norm', ['Reverse', ['List', 3, 4]]], '5'],
      [
        'a view of points',
        [
          'Dot',
          ['Reverse', ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]],
          ['Tuple', 1, 1],
        ],
        '[7,3]',
      ],
    ] as [string, Expression, string][])('%s', (_, json, value) => {
      expect(ce.expr(json).evaluate().toString()).toBe(value);
    });

    it('checks the lengths of a listed view', () => {
      expect(
        ce
          .expr(['Dot', ['Reverse', ['List', 1, 2]], ['List', 1, 2, 3]])
          .evaluate()
          .toString()
      ).toBe('Error("incompatible-dimensions", "2 vs 3")');
    });

    it('gives the error of a Map table that is not square', () => {
      expect(ce.expr(['Trace', table]).evaluate().toString()).toBe(
        'Error("expected-square-matrix", "[[2,3,4],[3,4,5]]")'
      );
    });

    it('leaves an infinite or a very large view unevaluated', () => {
      expect(
        ce
          .expr(['Dot', ['Range', 1, 'PositiveInfinity'], ['List', 1, 2]])
          .evaluate()
          .toString()
      ).toBe('MatrixMultiply(Range(1, +oo), [1,2])');
      expect(
        ce
          .expr(['Dot', ['Range', 1, 200000], ['Range', 1, 200000]])
          .evaluate()
          .toString()
      ).toBe('MatrixMultiply(Range(1, 200000), Range(1, 200000))');
    });

    it('keeps the written operand in an unevaluated application', () => {
      const engine = new ComputeEngine();
      engine.declare('v', 'vector<3>');
      const e = engine.box(['Dot', ['Reverse', L], 'v']);
      expect(e.evaluate().toString()).toBe(
        'MatrixMultiply(Reverse([1,3,4]), v)'
      );
    });
  });

  it('computes the cross product of two 3-vectors', () => {
    expect(
      ce
        .expr(['Cross', ['List', 1, 0, 0], ['List', 0, 1, 0]])
        .evaluate()
        .toString()
    ).toBe('[0,0,1]');
    expect(
      ce
        .expr(['Cross', ['List', 1, 2, 3], ['List', 4, 5, 6]])
        .evaluate()
        .toString()
    ).toBe('[-3,6,-3]');
  });

  it('errors when a cross product operand is not a 3-vector', () => {
    expect(
      ce.expr(['Cross', ['List', 1, 2], ['List', 3, 4]]).evaluate().isValid
    ).toBe(false);
  });

  // Tycho item 158: `Dot` is the sanctioned spelling for point inner
  // products (`tuple · tuple` is rejected at canonicalization), so it must
  // accept fixed numeric `Tuple`/`PointList` operands, typed numerically.
  //
  // The claim is the type of the inner product WRITTEN OUT — `Dot((1,2),(3,4))`
  // is `integer` exactly as `1·3 + 2·4` is. It was a flat `number`
  // until the follow-up: `number` includes complex, so no `real`-declared
  // operator (`Hypot`, `Haversine`, `Degrees`) accepted a point inner product.
  describe('numeric tuple / PointList operands (Tycho item 158)', () => {
    it('accepts two numeric tuples, typed as the written-out sum', () => {
      const e = ce.expr(['Dot', ['Tuple', 1, 2], ['Tuple', 3, 4]]);
      expect(e.isValid).toBe(true);
      // This used to be written as a parity check against the type of the
      // written-out sum `1·3 + 2·4`. That form was retired because a number
      // literal's public type is now its own value type (`11`), while `Dot`'s
      // stored handler result stays the widened tier — so the two sides no
      // longer spell the same string even though the claim holds. (Ruling O9,
      // 2026-08-23.)
      expect(e.type.toString()).toBe('integer');
      expect(e.evaluate().toString()).toBe('11');
    });

    it('accepts two PointLists with scalar components', () => {
      const e = ce.expr(['Dot', ['PointList', 1, 2], ['PointList', 3, 4]]);
      expect(e.isValid).toBe(true);
      expect(e.type.toString()).toBe('integer');
      expect(e.evaluate().toString()).toBe('11');
    });

    it('the element types carry through to the result type', () => {
      const eng = new ComputeEngine();
      eng.declare('r1', 'real');
      eng.declare('r2', 'real');
      eng.declare('z', 'complex');
      expect(
        eng
          .expr(['Dot', ['Tuple', 'r1', 'r2'], ['Tuple', 1, 2]])
          .type.toString()
      ).toBe('real');
      // A complex component takes the sum off the real chain, and the answer
      // is `complex`: every component is finite — `complex` denotes the FINITE
      // complex numbers — so `Multiply`'s finite-complex branch fires and the
      // sum of finite complex products is itself one. It reported the coarser
      // `number` while the retired `finite_complex` spelling existed: that
      // branch's gate named the twin, and a `complex`-declared symbol was not
      // a subtype of it. See `dot-type-read-purity.test.ts` for the full
      // component-type table (user-ruled 2026-08-22).
      expect(
        eng.expr(['Dot', ['Tuple', 'z', 'r2'], ['Tuple', 1, 2]]).type.toString()
      ).toBe('complex');
    });

    it('a real point inner product composes into a `real` slot', () => {
      // `Hypot` is declared `(real, real) -> real`; the flat `number` claim
      // made this `incompatible-type` on an expression real by construction.
      const d = ['Dot', ['Tuple', 3, 4], ['Tuple', 3, 4]];
      const e = ce.expr(['Hypot', d, d]);
      expect(e.isValid).toBe(true);
      expect(e.evaluate().toString()).toBe('25sqrt(2)');
      // …and a complex one is still refused, loudly — since the R1 overlap
      // admission (§4.4 of `docs/plans/2026-08-22-type-handlers-on-types.md`)
      // at EVALUATION rather than boxing: the operand's `complex`
      // type OVERLAPS `real` (a complex-typed application can evaluate to a
      // real value), so boxing admits provisionally, and the runtime
      // conformance check refuses the concrete non-real inner product.
      const complexCall = ce.expr([
        'Hypot',
        ['Dot', ['Tuple', 'i', 2], ['Tuple', 3, 4]],
        1,
      ]);
      expect(complexCall.isValid).toBe(true);
      const v = complexCall.evaluate();
      expect(v.isValid).toBe(false);
      expect(v.toString()).toContain('incompatible-type');
    });

    it('an operand with no readable components keeps the wide `number`', () => {
      const eng = new ComputeEngine();
      eng.declare('p', 'tuple<number, number>');
      eng.declare('q', 'tuple<number, number>');
      expect(eng.expr(['Dot', 'p', 'q']).type.toString()).toBe('number');
    });

    it('accepts a mixed tuple · list product', () => {
      expect(
        ce
          .expr(['Dot', ['Tuple', 1, 2], ['List', 3, 4]])
          .evaluate()
          .toString()
      ).toBe('11');
    });

    it('errors on unequal tuple lengths', () => {
      const r = ce
        .expr(['Dot', ['Tuple', 1, 2], ['Tuple', 3, 4, 5]])
        .evaluate();
      expect(r.operator).toBe('Error');
    });

    it('a symbolic tuple operand stays symbolic, then evaluates', () => {
      const eng = new ComputeEngine();
      eng.pushScope();
      eng.declare('u', { type: 'broadcastable<number>' });
      eng.declare('v', { type: 'broadcastable<number>' });
      // A `PointList` of `broadcastable<number>` symbols may be a list of
      // points, and is typed `any`: the symbolic tuple is a `Tuple`.
      const d = eng.function('Dot', [
        eng.box(['Tuple', 1, 2]),
        eng.box(['Tuple', 'u', 'v']),
      ]);
      expect(d.isValid).toBe(true);
      expect(d.evaluate().operator).toBe('Dot');
      eng.assign('u', 3);
      eng.assign('v', 4);
      expect(d.evaluate().toString()).toBe('11');
      eng.popScope();
    });

    it('types the matrix product as a matrix (not number)', () => {
      const e = ce.expr(['Dot', m, m]);
      expect(e.type.toString()).toBe('matrix<integer^(2x2)>');
    });
  });
});

describe('MatrixRank', () => {
  it('returns the rank of a full-rank matrix', () => {
    expect(
      ce
        .expr(['MatrixRank', ['List', ['List', 1, 2], ['List', 3, 4]]])
        .evaluate()
        .toString()
    ).toBe('2');
  });

  it('returns the rank of a rank-deficient matrix', () => {
    expect(
      ce
        .expr(['MatrixRank', ['List', ['List', 1, 2], ['List', 2, 4]]])
        .evaluate()
        .toString()
    ).toBe('1');
  });

  it('returns 0 for the zero matrix', () => {
    expect(
      ce
        .expr(['MatrixRank', ['List', ['List', 0, 0], ['List', 0, 0]]])
        .evaluate()
        .toString()
    ).toBe('0');
  });

  it('handles non-square matrices', () => {
    expect(
      ce
        .expr(['MatrixRank', ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]]])
        .evaluate()
        .toString()
    ).toBe('2');
  });
});

describe('Matrix predicates', () => {
  const m: Expression = ['List', ['List', 1, 2], ['List', 3, 4]];
  const sym: Expression = ['List', ['List', 1, 2], ['List', 2, 1]];
  const diag: Expression = ['List', ['List', 5, 0], ['List', 0, 3]];
  const nonsquare: Expression = ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]];

  it('IsSquareMatrix', () => {
    expect(ce.expr(['IsSquareMatrix', m]).evaluate().symbol).toBe('True');
    expect(ce.expr(['IsSquareMatrix', nonsquare]).evaluate().symbol).toBe(
      'False'
    );
    expect(
      ce.expr(['IsSquareMatrix', ['List', 1, 2, 3]]).evaluate().symbol
    ).toBe('False');
  });

  it('IsSymmetric', () => {
    expect(ce.expr(['IsSymmetric', sym]).evaluate().symbol).toBe('True');
    expect(ce.expr(['IsSymmetric', m]).evaluate().symbol).toBe('False');
  });

  it('IsDiagonal', () => {
    expect(ce.expr(['IsDiagonal', diag]).evaluate().symbol).toBe('True');
    expect(ce.expr(['IsDiagonal', sym]).evaluate().symbol).toBe('False');
  });
});

// The operators whose matrix parameter is typed `value` list a lazy matrix (a
// comprehension, `reverse(…)`) as `determinant` and `rowReduce` do.
describe('A lazy matrix at a parameter typed `value` (CE-3930)', () => {
  const run = (source: string): string => {
    const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
    expect(diagnostics.map((d) => d.message)).toEqual([]);
    return value.toString();
  };
  const P = '[[i * j for j in 1..3] for i in 1..3]';
  const R = 'reverse([[1, 2], [2, 4]])';

  it('gives the rank of a matrix written as a comprehension', () => {
    const lines: string[] = [];
    const engine = new ComputeEngine();
    engine.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    executeEpsil(
      engine,
      `let P = [[i * j for j in 1..3] for i in 1..3]
print(matrixRank(P))
print(determinant(P), " ", trace(P), " ", transpose(P))
print(matrixRank(listFrom(P)))`
    );
    expect(lines).toEqual(['1', '0   14   [[1,2,3],[2,4,6],[3,6,9]]', '1']);
  });

  it('gives the rank and the kernel of a reversed matrix', () => {
    expect(
      run(
        '[matrixRank(reverse([[1, 2], [3, 4]])), rowReduce(reverse([[1, 2], [3, 4]])), kernel(reverse([[1, 2], [2, 4]]))]'
      )
    ).toBe('[2,[[1,0],[0,1]],[[-2,1]]]');
  });

  test.each([
    [`kernel(${P})`, '[[-2,1,0],[-3,0,1]]'],
    [`matrixRank(${R}, {modulus: 5})`, '1'],
    [`kernel(${R}, {modulus: 5})`, '[[3,1]]'],
    [`N(matrixRank(${P}, {modulus: 5}))`, '1'],
    // A lazy vector is a matrix of one row, as a list of numbers is.
    ['matrixRank(1..5)', '1'],
    ['kernel(1..3)', '[[-2,1,0],[-3,0,1]]'],
    // The rows of the view are ranges.
    ['kernel(reverse([1..3, 4..6]))', '[[1,-2,1]]'],
    [`dimension(${P})`, '9'],
    [`dimension(kernel(${P}))`, '2'],
    [`dimension(hom(${P}, [1, 2]))`, '18'],
    ['dimension(hom([1..3, 4..6], [1, 2]))', '12'],
    [`isSquareMatrix(${P})`, 'True'],
    [`isSquareMatrix(take(${P}, 2))`, 'False'],
    [`isSymmetric(${P})`, 'True'],
    [`isSymmetric(${R})`, 'False'],
    ['isDiagonal([[(i - j) * 0 for j in 1..2] for i in 1..2])', 'True'],
    [`isDiagonal(${P})`, 'False'],
    [`reshape(${P}, (1, 9))`, '[[1,2,3,2,4,6,3,6,9]]'],
  ])('%s', (source, value) => {
    expect(run(source)).toBe(value);
  });

  test.each([
    // A ragged matrix has no rank, as the list `[[1], [1, 1]]` has none.
    ['matrixRank([[1 for j in 1..i] for i in 1..3])', 'MatrixRank'],
    ['matrixRank(1..∞)', 'MatrixRank'],
    // More than 100,000 rows and lazy cells in all: the matrix is not listed.
    [
      'isSquareMatrix([[i * j for j in 1..1000] for i in 1..1000])',
      'IsSquareMatrix',
    ],
    ['dimension([[i, 1] for i in 1..200000])', 'Dimension'],
    ['isSquareMatrix([[i, 1] for i in 1..200000])', 'IsSquareMatrix'],
  ])('%s stays unevaluated', (source, operator) => {
    expect(executeEpsil(new ComputeEngine(), source).value.operator).toBe(
      operator
    );
  });

  it('counts the elements of a vector that is too large to list', () => {
    expect(run('dimension(1..200000)')).toBe('200000');
  });
});

describe('MatrixPower', () => {
  const m: Expression = ['List', ['List', 1, 2], ['List', 3, 4]];

  it('to the 0th power is the identity', () => {
    expect(ce.expr(['MatrixPower', m, 0]).evaluate().toString()).toBe(
      '[[1,0],[0,1]]'
    );
  });

  it('to the 1st power is the matrix itself', () => {
    expect(ce.expr(['MatrixPower', m, 1]).evaluate().toString()).toBe(
      '[[1,2],[3,4]]'
    );
  });

  it('to the 2nd/3rd power is the repeated matrix product', () => {
    expect(ce.expr(['MatrixPower', m, 2]).evaluate().toString()).toBe(
      '[[7,10],[15,22]]'
    );
    expect(ce.expr(['MatrixPower', m, 3]).evaluate().toString()).toBe(
      '[[37,54],[81,118]]'
    );
  });

  it('to a negative power equals the inverse', () => {
    const inverse = ce.expr(['Inverse', m]).evaluate().toString();
    expect(ce.expr(['MatrixPower', m, -1]).evaluate().toString()).toBe(inverse);
  });

  it('to a negative power below -1 is (A^|n|)^{-1}', () => {
    // Regression: the negative branch bailed early on a non-BoxedTensor
    // inverse, collapsing A^{-2} to A^{-1}.
    expect(ce.expr(['MatrixPower', m, -2]).evaluate().toString()).toBe(
      '[[11/2,-5/2],[-15/4,7/4]]'
    );
  });

  it('errors on a non-square matrix', () => {
    expect(
      ce
        .expr([
          'MatrixPower',
          ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]],
          2,
        ])
        .evaluate().isValid
    ).toBe(false);
  });

  it('computes the principal square root at exponent 1/2', () => {
    // √[[10,7],[7,17]] = [[3,1],[1,4]] (the positive-definite branch).
    expect(
      ce
        .expr([
          'MatrixPower',
          ['List', ['List', 10, 7], ['List', 7, 17]],
          ['Rational', 1, 2],
        ])
        .evaluate().json
    ).toEqual(['List', ['List', 3, 1], ['List', 1, 4]]);
  });

  it('produces a square root that reconstructs the matrix exactly', () => {
    const root = ce
      .expr([
        'MatrixPower',
        ['List', ['List', 10, 7], ['List', 7, 17]],
        ['Rational', 1, 2],
      ])
      .evaluate();
    expect(ce.function('MatrixMultiply', [root, root]).evaluate().json).toEqual(
      ['List', ['List', 10, 7], ['List', 7, 17]]
    );
  });

  it('supports a half-integer exponent (3/2 = √A cubed)', () => {
    // [[3,1],[1,4]]^3 = [[37,38],[38,75]].
    expect(
      ce
        .expr([
          'MatrixPower',
          ['List', ['List', 10, 7], ['List', 7, 17]],
          ['Rational', 3, 2],
        ])
        .evaluate().json
    ).toEqual(['List', ['List', 37, 38], ['List', 38, 75]]);
  });

  describe('the type keeps the shape and the element type', () => {
    // [declared type of `A`, exponent, type of `MatrixPower(A, k)`].
    const cases: [string, Expression, string][] = [
      ['matrix<integer^(2x2)>', 2, 'matrix<integer^(2x2)>'],
      // The identity matrix has integer entries.
      ['matrix<integer^(2x2)>', 0, 'matrix<integer^(2x2)>'],
      // A negative power is an inverse: real entries. The type `rational` is
      // not claimed: a cell typed `integer` can be a float (`2.0`).
      ['matrix<integer^(2x2)>', -2, 'matrix<real^(2x2)>'],
      // An integer exponent of unknown sign can be negative.
      ['matrix<integer^(2x2)>', 'n', 'matrix<real^(2x2)>'],
      // A half-integer power is a matrix square root: no element tier.
      ['matrix<integer^(2x2)>', ['Rational', 1, 2], 'matrix<2x2>'],
      ['matrix<real^(3x3)>', 3, 'matrix<real^(3x3)>'],
      // The reciprocal of a subnormal real cell overflows to an infinity.
      ['matrix<real^(3x3)>', -1, 'matrix<3x3>'],
      ['matrix<rational^(2x2)>', -3, 'matrix<real^(2x2)>'],
      ['matrix<rational^(2x2)>', 2, 'matrix<real^(2x2)>'],
      // A product of complex floats can overflow.
      ['matrix<complex^(2x2)>', 2, 'matrix<2x2>'],
      // The `tensor` spelling of a 2×2 matrix types as the `matrix` one.
      ['tensor<integer^(2x2)>', 2, 'matrix<integer^(2x2)>'],
      // The shape is unknown: the element type is kept.
      ['matrix<integer>', 2, 'matrix<integer>'],
      // A non-square matrix has no power: the declared `matrix` is kept.
      ['matrix<integer^(2x3)>', 2, 'matrix'],
      ['matrix', 2, 'matrix'],
    ];
    it.each(cases)('MatrixPower(%s, %j) is %s', (type, k, expected) => {
      const engine = new ComputeEngine();
      engine.declare('A', type);
      engine.declare('n', 'integer');
      expect(engine.box(['MatrixPower', 'A', k]).type.toString()).toBe(
        expected
      );
    });

    it('holds the type of the evaluated power', () => {
      const engine = new ComputeEngine();
      for (const k of [2, 0, -2]) {
        const e = engine.box(['MatrixPower', m, k]);
        expect(isSubtype(e.evaluate().type.type, e.type.type)).toBe(true);
      }
      // The value: [[7,10],[15,22]], [[1,0],[0,1]], [[11/2,-5/2],[-15/4,7/4]].
      expect(engine.box(['MatrixPower', m, -2]).type.toString()).toBe(
        'matrix<real^(2x2)>'
      );
    });

    it('is the type of `m^2` on the parse and box routes', () => {
      const engine = new ComputeEngine();
      engine.declare('m', 'matrix<integer^(2x2)>');
      expect(engine.parse('m^2').type.toString()).toBe('matrix<integer^(2x2)>');
      expect(engine.box(['Power', 'm', 2]).type.toString()).toBe(
        'matrix<integer^(2x2)>'
      );
      expect(engine.box(['Power', m, 3]).type.toString()).toBe(
        'matrix<integer^(2x2)>'
      );
    });
  });

  // A `Power` that is built before its base has a value stays a scalar
  // `Power`: canonicalization writes `A^n` as `MatrixPower(A, n)` only when
  // the type of `A` is already a matrix. When the base later holds a square
  // matrix of numbers and the exponent is an integer, the evaluation gives
  // the matrix power, the same value as `B^2` parsed after the assignment.
  // Other shapes keep the element-wise power.
  describe('a `Power` whose base gets a matrix value later', () => {
    const before = (latex: string, value: Expression) => {
      const engine = new ComputeEngine();
      const e = engine.parse(latex);
      engine.assign('B', engine.box(value));
      return e;
    };

    it.each([
      [2, '[[7,10],[15,22]]'],
      [3, '[[37,54],[81,118]]'],
      [0, '[[1,0],[0,1]]'],
      [1, '[[1,2],[3,4]]'],
      [-2, '[[11/2,-5/2],[-15/4,7/4]]'],
      [-3, '[[-59/4,27/4],[81/8,-37/8]]'],
    ])('B^%j is MatrixPower(B, %j)', (k, expected) => {
      const e = before(`B^{${k}}`, m);
      expect(e.evaluate().toString()).toBe(expected);
      expect(ce.expr(['MatrixPower', m, k]).evaluate().toString()).toBe(
        expected
      );
    });

    it('takes the matrix power under `.N()` and a numeric approximation', () => {
      const e = before('B^2', m);
      expect(e.N().toString()).toBe('[[7,10],[15,22]]');
      expect(e.evaluate({ numericApproximation: true }).toString()).toBe(
        '[[7,10],[15,22]]'
      );
      // A negative power is a numeric approximation of the inverse too.
      expect(before('B^{-2}', m).N().toString()).toBe(
        '[[5.5,-2.5],[-3.75,1.75]]'
      );
    });

    it('takes the matrix power on the asynchronous route', async () => {
      const e = before('B^2', m);
      expect((await e.evaluateAsync()).toString()).toBe('[[7,10],[15,22]]');
    });

    it('takes the matrix power of a 3×3 matrix', () => {
      const m3: Expression = [
        'List',
        ['List', 2, 0, 1],
        ['List', 1, 3, 2],
        ['List', 1, 1, 2],
      ];
      expect(before('B^2', m3).evaluate().toString()).toBe(
        '[[5,1,4],[7,11,11],[5,5,7]]'
      );
      expect(before('B^2', m3).evaluate().toString()).toBe(
        ce.expr(['MatrixPower', m3, 2]).evaluate().toString()
      );
    });

    it('takes the matrix power when the exponent is a symbol', () => {
      const engine = new ComputeEngine();
      const e = engine.parse('B^k');
      engine.assign('B', engine.box(m));
      engine.assign('k', 2);
      expect(e.evaluate().toString()).toBe('[[7,10],[15,22]]');
    });

    it('takes the matrix power of a base that becomes a matrix at evaluation', () => {
      // `(B + B)^2` = `(2B)^2` = `4·B^2`.
      expect(before('(B+B)^2', m).evaluate().toString()).toBe(
        '[[28,40],[60,88]]'
      );
    });

    it('takes the matrix power on the structural form', () => {
      const engine = new ComputeEngine();
      const literal = engine.function(
        'Power',
        [engine.box(m), engine.number(2)],
        {
          form: 'structural',
        }
      );
      expect(literal.evaluate().toString()).toBe('[[7,10],[15,22]]');
      const symbolic = engine.function(
        'Power',
        [engine.symbol('B'), engine.number(2)],
        { form: 'structural' }
      );
      engine.assign('B', engine.box(m));
      expect(symbolic.evaluate().toString()).toBe('[[7,10],[15,22]]');
    });

    it('keeps the element-wise power for a non-integer exponent', () => {
      expect(before('B^{1/2}', m).evaluate().toString()).toBe(
        '[[1,sqrt(2)],[sqrt(3),2]]'
      );
      expect(before('B^{2.5}', m).evaluate().toString()).toBe(
        '[[1,5.65685424949238019521],[15.5884572681198956417,32]]'
      );
    });

    // A float exponent is not an integer, even when its value is one, so
    // `B^{2.0}` is the square of each entry, as `B^{2.5}` is the power of
    // each entry, and only `B^2` is the matrix power (user decision).
    it('keeps the element-wise power for a float exponent with an integer value', () => {
      const squares = '[[1,4],[9,16]]';
      const e = before('B^{2.0}', m);
      expect(e.evaluate().toString()).toBe(squares);
      // The entries are floats.
      expect(e.evaluate().json).toEqual([
        'List',
        ['List', { num: '1.0' }, { num: '4.0' }],
        ['List', { num: '9.0' }, { num: '16.0' }],
      ]);
      expect(e.N().toString()).toBe(squares);
      expect(e.evaluate({ numericApproximation: true }).toString()).toBe(
        squares
      );
      expect(before('B^{3.0}', m).evaluate().toString()).toBe(
        '[[1,8],[27,64]]'
      );
    });

    it('keeps the element-wise power for a float exponent on the asynchronous route', async () => {
      const e = before('B^{2.0}', m);
      expect((await e.evaluateAsync()).toString()).toBe('[[1,4],[9,16]]');
    });

    it('keeps the element-wise power for a float exponent on the structural form', () => {
      const engine = new ComputeEngine();
      const literal = engine.function(
        'Power',
        [engine.box(m), engine.parse('2.0')],
        { form: 'structural' }
      );
      expect(literal.evaluate().toString()).toBe('[[1,4],[9,16]]');
    });

    it('keeps the element-wise power for a float exponent parsed after the assignment', () => {
      const engine = new ComputeEngine();
      engine.assign('B', engine.box(m));
      const e = engine.parse('B^{2.0}');
      expect(e.operator).toBe('Power');
      expect(e.evaluate().toString()).toBe('[[1,4],[9,16]]');
      // The exact exponent is the matrix power.
      expect(engine.parse('B^2').evaluate().toString()).toBe(
        '[[7,10],[15,22]]'
      );
      // A matrix literal reads the same rule.
      const direct = engine.box(['Power', m, { num: '2.0' }]);
      expect(direct.operator).toBe('Power');
      expect(direct.evaluate().toString()).toBe('[[1,4],[9,16]]');
      // The square of the element-wise squares is a matrix power.
      expect(
        engine
          .box(['Power', ['Power', m, { num: '2.0' }], 2])
          .evaluate()
          .toString()
      ).toBe('[[37,68],[153,292]]');
    });

    // The written exponent decides, not its value (`integerExponentOf`):
    // an exponent typed `integer` is a matrix power on every route, even
    // when `.N()` makes its value a float.
    it('reads an exponent typed integer as a matrix power on every route', async () => {
      const power = '[[7,10],[15,22]]';
      const engine = new ComputeEngine();
      const e = engine.box(['Power', 'B', ['Floor', ['Divide', 5, 2]]]);
      engine.assign('B', engine.box(m));
      expect(e.evaluate().toString()).toBe(power);
      expect(e.N().toString()).toBe(power);
      expect((await e.evaluateAsync()).toString()).toBe(power);
      // `n + 1.0` with `n: integer` is typed `integer`.
      const withN = new ComputeEngine();
      withN.declare('n', 'integer');
      withN.assign('n', 1);
      const sum = withN.box(['Power', m, ['Add', 'n', { num: '1.0' }]]);
      expect(sum.evaluate().toString()).toBe(power);
      expect(sum.N().toString()).toBe(power);
      // `n: integer` holding the float `2.0`.
      const held = new ComputeEngine();
      held.declare('n', 'integer');
      held.assign('n', held.parse('2.0'));
      const byN = held.box(['Power', m, 'n']);
      expect(byN.evaluate().toString()).toBe(power);
      expect(byN.N().toString()).toBe(power);
    });

    it('reads the exact value of an exponent typed real under `.N()`', () => {
      // `k: real` holding 2: only the value decides, and `.N()` reads it
      // without the numeric approximation, so it agrees with `evaluate()`.
      const engine = new ComputeEngine();
      engine.declare('k', 'real');
      engine.assign('k', 2);
      const e = engine.box(['Power', 'B', 'k']);
      engine.assign('B', engine.box(m));
      expect(e.evaluate().toString()).toBe('[[7,10],[15,22]]');
      expect(e.N().toString()).toBe('[[7,10],[15,22]]');
    });

    it('evaluates an exponent typed real once on every route', async () => {
      // `next()` declares a `real` result, so only its value decides between
      // the matrix power and the element-wise power. Under `.N()` the
      // exponent is evaluated exactly, once, and then approximated; it was
      // evaluated a second time to read its exact value.
      const run = async (
        base: Expression,
        route: 'evaluate' | 'N' | 'async' | 'async-N'
      ) => {
        const engine = new ComputeEngine();
        let count = 0;
        engine.declare('next', {
          signature: '() -> real',
          evaluate: () => {
            count += 1;
            return engine.number(2);
          },
        });
        const e = engine.box(['Power', base, ['next']]);
        const value =
          route === 'evaluate'
            ? e.evaluate()
            : route === 'N'
              ? e.N()
              : route === 'async'
                ? await e.evaluateAsync()
                : await e.evaluateAsync({ numericApproximation: true });
        return [value.toString(), count];
      };
      for (const route of ['evaluate', 'N', 'async', 'async-N'] as const) {
        expect(await run(m, route)).toEqual(['[[7,10],[15,22]]', 1]);
        expect(await run(['List', 2, 3], route)).toEqual(['[4,9]', 1]);
      }
    });

    it('keeps the matrix power for MatrixPower called with a float exponent', () => {
      // `MatrixPower` is the matrix power by name: its signature,
      // `(matrix, real) -> matrix`, admits the float `2.0`.
      expect(
        ce
          .box(['MatrixPower', m, { num: '2.0' }])
          .evaluate()
          .toString()
      ).toBe('[[7,10],[15,22]]');
    });

    it('keeps the element-wise power for a shape that is not a square matrix', () => {
      // A vector.
      expect(before('B^2', ['List', 1, 2, 3]).evaluate().toString()).toBe(
        '[1,4,9]'
      );
      // A ragged list.
      expect(
        before('B^2', ['List', ['List', 1, 2], ['List', 3]])
          .evaluate()
          .toString()
      ).toBe('[[1,4],[9]]');
    });

    it('gives the square-matrix error for a matrix that is not square', () => {
      // Written directly, or parsed after `B` holds the value,
      // `[[1,2,3],[4,5,6]]^2` is a `MatrixPower`, which is an
      // `expected-square-matrix` error. The `Power` built before the
      // assignment gives the same error.
      const after = new ComputeEngine();
      after.assign('B', after.box(m23_n));
      const expected = after.parse('B^2').evaluate().toString();
      expect(expected).toMatch(/expected-square-matrix/);
      expect(before('B^2', m23_n).evaluate().toString()).toBe(expected);
      expect(before('B^0', m23_n).evaluate().toString()).toMatch(
        /expected-square-matrix/
      );
      expect(before('B^3', m23_n).evaluate().toString()).toMatch(
        /expected-square-matrix/
      );
      // A row matrix is a matrix that is not square too.
      expect(
        before('B^2', ['List', ['List', 1, 2, 3]])
          .evaluate()
          .toString()
      ).toMatch(/expected-square-matrix/);
      // The exponent 1 gives the matrix, as `B^1` canonicalizes to `B`. The
      // structural form keeps the `Power`.
      const engine = new ComputeEngine();
      const one = engine.function(
        'Power',
        [engine.symbol('B'), engine.number(1)],
        { form: 'structural' }
      );
      engine.assign('B', engine.box(m23_n));
      expect(one.evaluate().toString()).toBe('[[1,2,3],[4,5,6]]');
    });

    it('keeps the element-wise power for entries that are not numbers', () => {
      const e = before('B^2', [
        'List',
        ['List', "'a'", "'b'"],
        ['List', "'c'", "'d'"],
      ]);
      const value = e.evaluate();
      // Each cell is a `Power` of a string, which is a type error.
      expect(value.operator).toBe('List');
      expect(value.nops).toBe(2);
      expect(value.isValid).toBe(false);
    });
  });
});

describe('Power of a matrix (^)', () => {
  // `A^n` for an integer n is the matrix power (consistent with `*` being the
  // matrix product), routed to MatrixPower at canonicalization so it does not
  // broadcast element-wise.
  const m: Expression = ['List', ['List', 1, 2], ['List', 3, 4]];
  const ev = (expr: Expression) => ce.box(expr).evaluate().toString();

  it('A^2 is the matrix product A·A', () => {
    expect(ev(['Power', m, 2])).toMatchInlineSnapshot(`[[7,10],[15,22]]`);
  });

  it('A^0 is the identity matrix', () => {
    expect(ev(['Power', m, 0])).toMatchInlineSnapshot(`[[1,0],[0,1]]`);
  });

  it('A^1 is A', () => {
    expect(ev(['Power', m, 1])).toMatchInlineSnapshot(`[[1,2],[3,4]]`);
  });

  it('A^{-1} is the inverse', () => {
    expect(ev(['Power', m, -1])).toMatchInlineSnapshot(`[[-2,1],[3/2,-1/2]]`);
    expect(ce.box(['Power', m, -1]).canonical.json[0]).toBe('Inverse');
  });

  it('A^{-2} is the inverse squared', () => {
    expect(ev(['Power', m, -2])).toMatchInlineSnapshot(
      `[[11/2,-5/2],[-15/4,7/4]]`
    );
  });

  it('parses and evaluates from LaTeX', () => {
    expect(
      ce
        .parse(String.raw`\begin{pmatrix}1&2\\3&4\end{pmatrix}^2`)
        .evaluate()
        .toString()
    ).toBe('[[7,10],[15,22]]');
  });

  it('errors on a non-square base', () => {
    expect(
      ce.box(['Power', ['List', ['List', 1, 2, 3]], 2]).evaluate().isValid
    ).toBe(false);
  });

  it('does not change scalar or vector powers', () => {
    expect(ev(['Power', 2, 3])).toMatchInlineSnapshot(`8`);
    expect(ev(['Power', 'x', 2])).toMatchInlineSnapshot(`x^2`);
    expect(ev(['Power', ['List', 1, 2, 3], 2])).toMatchInlineSnapshot(
      `[1,4,9]`
    );
  });
});

describe('CharacteristicPolynomial', () => {
  const m: Expression = ['List', ['List', 1, 2], ['List', 3, 4]];

  it('computes the monic characteristic polynomial', () => {
    expect(
      ce
        .expr(['CharacteristicPolynomial', m])
        .evaluate()
        .isSame(ce.parse('x^2-5x-2'))
    ).toBe(true);
  });

  it('is monic for a 3×3 diagonal matrix (roots are the diagonal)', () => {
    const diag3: Expression = [
      'List',
      ['List', 1, 0, 0],
      ['List', 0, 2, 0],
      ['List', 0, 0, 3],
    ];
    expect(
      ce
        .expr(['CharacteristicPolynomial', diag3])
        .evaluate()
        .isSame(ce.parse('x^3-6x^2+11x-6'))
    ).toBe(true);
  });

  it('accepts a custom variable', () => {
    expect(
      ce.expr(['CharacteristicPolynomial', m, 't']).evaluate().toString()
    ).toBe('t^2 - 5t - 2');
  });

  it('errors on a non-square matrix', () => {
    expect(
      ce
        .expr([
          'CharacteristicPolynomial',
          ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]],
        ])
        .evaluate().isValid
    ).toBe(false);
  });
});

describe('RowReduce', () => {
  it('reduces a full-rank matrix to the identity', () => {
    expect(
      ce
        .expr(['RowReduce', ['List', ['List', 1, 2], ['List', 3, 4]]])
        .evaluate()
        .toString()
    ).toBe('[[1,0],[0,1]]');
  });

  it('reduces a rank-deficient matrix', () => {
    expect(
      ce
        .expr(['RowReduce', ['List', ['List', 1, 2], ['List', 2, 4]]])
        .evaluate()
        .toString()
    ).toBe('[[1,2],[0,0]]');
  });

  it('reduces a non-square matrix', () => {
    expect(
      ce
        .expr(['RowReduce', ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]]])
        .evaluate()
        .toString()
    ).toBe('[[1,0,-1],[0,1,2]]');
  });

  it('errors on a vector', () => {
    expect(ce.expr(['RowReduce', ['List', 1, 2, 3]]).evaluate().isValid).toBe(
      false
    );
  });

  it('reduces the 4x5 Cullen matrix exactly (no float artifacts)', () => {
    // Wester B13 (Cullen, p. 43). Exact integer entries must produce the
    // exact RREF, free of the …2.999… / …-0.9999… float artifacts the numeric
    // path introduces.
    expect(
      ce
        .expr([
          'RowReduce',
          [
            'List',
            ['List', 1, 2, 3, 1, 3],
            ['List', 3, 2, 1, 1, 7],
            ['List', 0, 2, 4, 1, 1],
            ['List', 1, 1, 1, 1, 4],
          ],
        ])
        .evaluate().json
    ).toEqual([
      'List',
      ['List', 1, 0, -1, 0, 2],
      ['List', 0, 1, 2, 0, -1],
      ['List', 0, 0, 0, 1, 3],
      ['List', 0, 0, 0, 0, 0],
    ]);
  });

  it('reduces a rational-entry matrix exactly', () => {
    // [[1/2, 1/3], [2, 3/4]] is invertible, so its RREF is the identity.
    expect(
      ce
        .expr([
          'RowReduce',
          [
            'List',
            ['List', ['Rational', 1, 2], ['Rational', 1, 3]],
            ['List', 2, ['Rational', 3, 4]],
          ],
        ])
        .evaluate().json
    ).toEqual(['List', ['List', 1, 0], ['List', 0, 1]]);
  });

  it('preserves exact rational pivots in the reduced rows', () => {
    // A rank-deficient rational RREF whose reduced entries are non-integer
    // rationals — checks the exact fraction arithmetic end to end.
    expect(
      ce
        .expr(['RowReduce', ['List', ['List', 2, 3], ['List', 4, 6]]])
        .evaluate().json
    ).toEqual(['List', ['List', 1, ['Rational', 3, 2]], ['List', 0, 0]]);
  });

  it('leaves the float path unchanged for inexact input', () => {
    // Fractional floats route through the numeric Gaussian elimination path.
    expect(
      ce
        .expr(['RowReduce', ['List', ['List', 1.5, 2.7], ['List', 3.1, 2.2]]])
        .evaluate()
        .toString()
    ).toBe('[[1,0],[0,1]]');
  });
});

describe('Exact linear algebra (rational null space / rank / eigenvectors)', () => {
  it('computes an exact rational kernel basis (no floats)', () => {
    // [[1/2, 1, 3/2], [1, 2, 3]] has rank 1 (row 2 = 2·row 1), so a
    // 2-dimensional null space. Free-variable = 1 convention.
    expect(
      ce
        .expr([
          'Kernel',
          [
            'List',
            ['List', ['Rational', 1, 2], 1, ['Rational', 3, 2]],
            ['List', 1, 2, 3],
          ],
        ])
        .evaluate().json
    ).toEqual(['List', ['List', -2, 1, 0], ['List', -3, 0, 1]]);
  });

  it('kernel basis vectors satisfy A·v = 0 exactly', () => {
    const A: Expression = [
      'List',
      ['List', ['Rational', 1, 2], 1, ['Rational', 3, 2]],
      ['List', 1, 2, 3],
    ];
    const basis = ce.expr(['Kernel', A]).evaluate();
    for (const v of basis.ops!) {
      const product = ce.expr(['MatrixMultiply', A, v]).evaluate();
      expect(product.json).toEqual(['List', 0, 0]);
    }
  });

  it('keeps integer kernel bases exact', () => {
    // Rank 2, nullity 1.
    expect(
      ce
        .expr([
          'Kernel',
          ['List', ['List', 1, 2, 3], ['List', 2, 4, 6], ['List', 1, 1, 1]],
        ])
        .evaluate().json
    ).toEqual(['List', ['List', 1, -2, 1]]);
  });

  it('returns the full standard basis for the zero matrix kernel', () => {
    expect(
      ce.expr(['Kernel', ['List', ['List', 0, 0], ['List', 0, 0]]]).evaluate()
        .json
    ).toEqual(['List', ['List', 1, 0], ['List', 0, 1]]);
  });

  it('returns an empty kernel for an injective n×1 map', () => {
    expect(
      ce.expr(['Kernel', ['List', ['List', 2], ['List', 4]]]).evaluate().json
    ).toEqual(['List']);
  });

  it('leaves the float kernel path unchanged for inexact input', () => {
    // Genuinely inexact entries (1.5, 2.5) route through the numeric
    // Gaussian-elimination path; row 2 = (5/3)·row 1, so nullity 1.
    const result = ce
      .expr(['Kernel', ['List', ['List', 1.5, 3.0], ['List', 2.5, 5.0]]])
      .evaluate();
    expect(result.toString()).toBe('[[-2,1]]');
  });

  it('computes exact rank via the exact RREF pivot count', () => {
    expect(
      ce
        .expr([
          'MatrixRank',
          ['List', ['List', 1, 2, 3], ['List', 2, 4, 6], ['List', 1, 1, 1]],
        ])
        .evaluate().json
    ).toBe(2);
    // rank + nullity = number of columns (3 = 2 + 1)
    const nullity = ce
      .expr([
        'Kernel',
        ['List', ['List', 1, 2, 3], ['List', 2, 4, 6], ['List', 1, 1, 1]],
      ])
      .evaluate().ops!.length;
    expect(2 + nullity).toBe(3);
  });

  it('computes rank of a rational matrix exactly', () => {
    expect(
      ce
        .expr([
          'MatrixRank',
          [
            'List',
            ['List', ['Rational', 1, 2], ['Rational', 1, 3]],
            ['List', 1, ['Rational', 2, 3]],
          ],
        ])
        .evaluate().json
    ).toBe(1);
  });

  it('computes exact eigenvectors of a diagonal integer matrix', () => {
    expect(
      ce
        .expr(['Eigenvectors', ['List', ['List', 2, 0], ['List', 0, 3]]])
        .evaluate().json
    ).toEqual(['List', ['List', 1, 0], ['List', 0, 1]]);
  });

  it('computes exact eigenvectors of an integer matrix with integer eigenvalues', () => {
    // [[4, 1], [2, 3]] has eigenvalues 5 and 2; eigenvectors come out exact.
    expect(
      ce
        .expr(['Eigenvectors', ['List', ['List', 4, 1], ['List', 2, 3]]])
        .evaluate().json
    ).toEqual(['List', ['List', 1, 1], ['List', ['Rational', -1, 2], 1]]);
  });

  it('exact eigenvectors satisfy A·v = λ·v', () => {
    const A: Expression = ['List', ['List', 4, 1], ['List', 2, 3]];
    const eigenvalues = ce.expr(['Eigenvalues', A]).evaluate().ops!;
    const eigenvectors = ce.expr(['Eigenvectors', A]).evaluate().ops!;
    for (let i = 0; i < eigenvectors.length; i++) {
      const v = eigenvectors[i];
      const lambda = eigenvalues[i];
      const Av = ce.expr(['MatrixMultiply', A, v]).evaluate();
      const lambdaV = ce.expr(['Multiply', lambda, v]).evaluate();
      expect(Av.json).toEqual(lambdaV.json);
    }
  });
});

describe('Determinant — the empty element type claims no numeric tier', () => {
  it('a `matrix<never>` does not claim `integer`', () => {
    const eng = new ComputeEngine();
    eng.declare('Mnever', 'matrix<never>');
    // `never` is a subtype of EVERY type, so a tier claim keyed on a subtype
    // test alone let the empty element type claim the narrowest tier.
    expect(eng.expr(['Determinant', 'Mnever']).type.toString()).toBe('number');
    // The tiers a matrix with inhabited cells does claim are unchanged.
    eng.declare('Mint', 'matrix<integer>');
    expect(eng.expr(['Determinant', 'Mint']).type.toString()).toBe('integer');
  });
});

describe('MatrixPower — half-integer exponents', () => {
  it('an EXACT exponent that only ROUNDS to 1/2 stays inert', () => {
    const eng = new ComputeEngine();
    // (2^54 + 1)/2^55 is not 1/2, but the nearest double to it IS 0.5, so a
    // half-integer test made on the rounded value would accept it.
    const exponent = eng
      .expr([
        'Divide',
        { num: '18014398509481985' },
        { num: '36028797018963968' },
      ])
      .evaluate();
    expect(exponent.re).toBe(0.5);
    const result = eng
      .expr(['MatrixPower', ['List', ['List', 4, 0], ['List', 0, 9]], exponent])
      .evaluate();
    expect(result.operator).toBe('MatrixPower');
  });

  it('the exact 1/2 power of a rational matrix survives `.N()`', () => {
    const eng = new ComputeEngine();
    const A: Expression = [
      'List',
      ['List', ['Rational', 1, 4], 0],
      ['List', 0, 9],
    ];
    // `evaluate()` computes the principal square root exactly.
    expect(
      eng.expr(['MatrixPower', A, ['Divide', 1, 2]]).evaluate().json
    ).toEqual(['List', ['List', ['Rational', 1, 2], 0], ['List', 0, 3]]);
    // Under `.N()` the driver numericizes the matrix before the handler sees
    // it, so the exact root has to be computed from the un-numericized node.
    expect(eng.expr(['MatrixPower', A, ['Divide', 1, 2]]).N().json).toEqual([
      'List',
      ['List', 0.5, 0],
      ['List', 0, 3],
    ]);
  });
});

describe('Norm — an explicit order is honored before every shortcut', () => {
  it('a scalar operand keeps an unreadable order inert', () => {
    const eng = new ComputeEngine();
    // `‖5‖_p` answered 5 whatever `p` was, so an order the operator has no
    // value for was discarded by the scalar shortcut.
    const inert = eng.expr(['Norm', 5, 'pNorm']).evaluate();
    expect(inert.operator).toBe('Norm');
    expect(inert.nops).toBe(2);
  });

  it('a scalar operand answers once the order resolves', () => {
    const eng = new ComputeEngine();
    eng.assign('pNorm', 2);
    expect(eng.expr(['Norm', 5, 'pNorm']).evaluate().json).toBe(5);
  });

  it('a scalar operand reports the precondition for a non-positive order', () => {
    const eng = new ComputeEngine();
    eng.assign('pNorm', -1);
    const result = eng.expr(['Norm', 5, 'pNorm']).evaluate();
    expect(result.operator).toBe('Error');
    expect(result.toString()).toContain('evaluation-error');
  });

  it('an empty vector keeps an unreadable order inert', () => {
    const eng = new ComputeEngine();
    const inert = eng.expr(['Norm', ['List'], 'pNorm']).evaluate();
    expect(inert.operator).toBe('Norm');
    // With a readable order the empty vector still norms to 0.
    expect(eng.expr(['Norm', ['List'], 1]).evaluate().json).toBe(0);
  });
});

describe('Norm — a non-numeric component is refused in every order', () => {
  it('a string component is an incompatible-type error, L2 and L∞ alike', () => {
    const eng = new ComputeEngine();
    // The L∞ branch used to DROP such a component: `Abs("a")` has `re = NaN`
    // and every comparison with NaN is false, so `‖("a", 3)‖_∞` answered 3.
    for (const e of [
      eng.expr(['Norm', ['Tuple', { str: 'a' }, 3]]).evaluate(),
      eng
        .expr(['Norm', ['Tuple', { str: 'a' }, 3], { str: 'Infinity' }])
        .evaluate(),
    ]) {
      expect(e.operator).toBe('Error');
      expect(e.toString()).toContain('incompatible-type');
    }
  });

  it('an unresolved component leaves the L∞ norm inert', () => {
    const eng = new ComputeEngine();
    const inert = eng
      .expr(['Norm', ['Tuple', 'xNorm', 3], { str: 'Infinity' }])
      .evaluate();
    expect(inert.operator).toBe('Norm');
  });

  it('an unresolved matrix ENTRY leaves the L1 and L∞ norms inert', () => {
    const eng = new ComputeEngine();
    const M: Expression = ['List', ['List', 'xNorm', 1], ['List', 2, 3]];
    // The column and row sums are numeric folds, and `|x|` for an unassigned
    // `x` reads `re = NaN` exactly as a NaN literal does, so folding it in
    // reported NaN for a question these branches cannot decide.
    expect(eng.expr(['Norm', M, 1]).evaluate().operator).toBe('Norm');
    expect(eng.expr(['Norm', M, { str: 'Infinity' }]).evaluate().operator).toBe(
      'Norm'
    );
    // A genuine NaN entry is still the norm.
    const N: Expression = ['List', ['List', 'NaN', 1], ['List', 2, 3]];
    expect(eng.expr(['Norm', N, 1]).evaluate().toString()).toBe('NaN');
  });
});

describe('Norm — a point with an EMPTY broadcasting component is zero points', () => {
  // `‖([1, 2], 3)‖` is one norm per element of the list component. With an
  // empty component there are no points, so the norm is the empty list —
  // what an empty LIST of points answers too. `Abs([])` evaluates to
  // `Nothing`, the erasure marker, and the sum and product folds erased it,
  // so the norm was `√(1 + 9)`: the empty product for the erased component
  // plus the other one, the norm of a different point. `Hypot` builds its
  // hypotenuse from the point's norm and answered the malformed
  // `√(16 + []²)`.
  const ce = new ComputeEngine();
  const P: Expression = ['Tuple', ['List'], 3];

  test('Norm and Abs answer the empty list, at every order', () => {
    expect(ce.box(['Norm', P]).evaluate().json).toEqual(['List']);
    expect(ce.box(['Abs', P]).evaluate().json).toEqual(['List']);
    expect(ce.box(['Norm', P, 1]).evaluate().json).toEqual(['List']);
    expect(ce.box(['Norm', P, 3]).evaluate().json).toEqual(['List']);
    expect(
      ce.box(['Norm', ['Tuple', ['List'], ['List']]]).evaluate().json
    ).toEqual(['List']);
  });

  test('an empty component beside a NON-EMPTY list component is a length mismatch', () => {
    // The list components zip element by element and need one length, as
    // the operands of `Add` and `Hypot` do: 3 vs 0 is the same error as
    // 3 vs 2, at every order. The answer was the empty list, as if the
    // empty component made the other list not count.
    const eng = new ComputeEngine();
    eng.assign('L', eng.box(['List', 1, 2, 3]));
    eng.assign('M', eng.box(['List']));
    eng.assign('K', eng.box(['List', 1, 2]));
    const error = (a: string) => [
      'Error',
      "'incompatible-dimensions'",
      `'${a}'`,
    ];
    for (const order of [[], [1], [3], [{ str: 'Infinity' }]]) {
      expect(
        eng.box(['Norm', ['Tuple', 'L', 'M'], ...order]).evaluate().json
      ).toEqual(error('3 vs 0'));
      expect(
        eng.box(['Norm', ['Tuple', 'M', 'L'], ...order]).evaluate().json
      ).toEqual(error('0 vs 3'));
      // The L∞ order did not zip its components and left this inert.
      expect(
        eng.box(['Norm', ['Tuple', 'L', 'K'], ...order]).evaluate().json
      ).toEqual(error('3 vs 2'));
    }
    expect(eng.box(['Abs', ['Tuple', 'L', 'M']]).evaluate().json).toEqual(
      error('3 vs 0')
    );
    expect(
      eng.box(['Norm', ['Tuple', ['List'], ['List', 1, 2]]]).evaluate().json
    ).toEqual(error('0 vs 2'));
    // The same error as the element-wise operators give.
    expect(eng.box(['Hypot', 'L', 'M']).evaluate().json).toEqual(
      error('3 vs 0')
    );
    expect(eng.box(['Add', 'L', 'M']).evaluate().json).toEqual(error('3 vs 0'));
    expect(eng.box(['Norm', ['Tuple', 'L', 'M']]).N().json).toEqual(
      error('3 vs 0')
    );
    expect(eng.box(['Norm', ['Tuple', 'L', 'M']]).type.toString()).toBe(
      'list<number>'
    );
  });

  test('a PointList with an empty component is zero points, and its norm is []', () => {
    // A `PointList` zips its components to the SHORTEST one, so
    // `PointList(L, M)` with an empty `M` is a list of zero points and
    // evaluates to `[]`. Its norm is one norm per point: the empty list,
    // as the type `list<number>` says, not the scalar 0 of an empty
    // vector.
    const eng = new ComputeEngine();
    eng.assign('L', eng.box(['List', 1, 2, 3]));
    eng.assign('M', eng.box(['List']));
    eng.assign('K', eng.box(['List', 1, 2]));
    for (const order of [[], [1], [3], [{ str: 'Infinity' }]]) {
      for (const pl of [
        ['PointList', 'L', 'M'],
        ['PointList', 'M', 'L'],
        ['PointList', 'M', 3],
      ]) {
        const e = eng.box(['Norm', pl, ...order]);
        expect(e.type.toString()).toBe('list<number>');
        expect(e.evaluate().json).toEqual(['List']);
        expect(e.N().json).toEqual(['List']);
      }
    }
    expect(eng.box(['Abs', ['PointList', 'L', 'M']]).evaluate().json).toEqual([
      'List',
    ]);
    // A symbol that holds the empty point list reads the same.
    eng.assign('P', eng.box(['PointList', 'L', 'M']));
    expect(eng.box(['Norm', 'P']).evaluate().json).toEqual(['List']);
    expect(eng.box(['Norm', 'P']).type.toString()).toBe('list<number>');
    // Unequal non-empty components zip to the shorter: two points, two norms.
    expect(
      eng
        .box(['Norm', ['PointList', 'L', 'K']])
        .evaluate()
        .toString()
    ).toBe('[sqrt(2),2sqrt(2)]');
    expect(
      eng
        .box(['Norm', ['PointList', 'L', 'K'], 1])
        .evaluate()
        .toString()
    ).toBe('[2,4]');
    // The empty VECTOR keeps the norm 0.
    expect(eng.box(['Norm', ['List']]).evaluate().json).toBe(0);
    expect(eng.box(['Norm', ['List'], 1]).evaluate().json).toBe(0);
  });

  test('zero points have no infinite or NaN norm either', () => {
    // The empty component is decided before the infinite-component
    // dominance and the NaN answer: there is no point for them to dominate.
    expect(
      ce.box(['Norm', ['Tuple', ['List'], 'PositiveInfinity']]).evaluate().json
    ).toEqual(['List']);
    expect(
      ce.box(['Norm', ['Tuple', ['List'], 'NaN']]).evaluate().json
    ).toEqual(['List']);
  });

  test('an empty nested TUPLE component is an atomic point of norm 0', () => {
    // A tuple component is never a broadcast source, so `(( ), 3)` is one
    // point whose inner point has norm 0.
    expect(ce.box(['Norm', ['Tuple', ['Tuple'], 3]]).evaluate().re).toBe(3);
  });

  test('Hypot with such a point leg answers the empty list', () => {
    expect(ce.box(['Hypot', P, 4]).evaluate().json).toEqual(['List']);
    expect(ce.box(['Hypot', 4, P]).N().json).toEqual(['List']);
    // Decided before the infinite-leg and NaN-leg dominance, as `Norm` is.
    expect(
      ce.box(['Hypot', ['Tuple', ['List'], 'PositiveInfinity'], 3]).evaluate()
        .json
    ).toEqual(['List']);
    expect(ce.box(['Hypot', P, 'PositiveInfinity']).evaluate().json).toEqual([
      'List',
    ]);
    expect(
      ce.box(['Hypot', ['Tuple', ['List'], 'NaN'], 4]).evaluate().json
    ).toEqual(['List']);
  });

  test('the non-empty broadcast and the plain point are unchanged', () => {
    expect(
      ce
        .box(['Norm', ['Tuple', ['List', 1, 2], 3]])
        .N()
        .ops!.map((x) => x.re)
    ).toEqual([
      expect.closeTo(Math.sqrt(10), 12),
      expect.closeTo(Math.sqrt(13), 12),
    ]);
    expect(
      ce
        .box(['Hypot', ['Tuple', ['List', 1, 2], 3], 4])
        .N()
        .ops!.map((x) => x.re)
    ).toEqual([
      expect.closeTo(Math.sqrt(26), 12),
      expect.closeTo(Math.sqrt(29), 12),
    ]);
    expect(
      ce.box(['Norm', ['Tuple', ['List', 1, 2], 'PositiveInfinity']]).evaluate()
        .json
    ).toBe('PositiveInfinity');
    expect(ce.box(['Norm', ['Tuple', 3, 4]]).evaluate().re).toBe(5);
    expect(ce.box(['Hypot', ['Tuple', 3, 4], 12]).evaluate().re).toBe(13);
    expect(ce.box(['Hypot', ['Tuple', 1, 1], 1]).evaluate().json).toEqual([
      'Sqrt',
      3,
    ]);
  });
});

describe('Norm — the L∞ norm of a point with a broadcasting component', () => {
  // `([1, -5, 3], [-4, 2, 1])` is the three points `(1, -4)`, `(-5, 2)` and
  // `(3, 1)`, so its L∞ norm is one maximum per point, `[4, 5, 3]`, as the
  // other orders give one norm per point. The interpreter left it
  // unevaluated, while the compiled JavaScript code answered `[4, 5, 3]`.
  const eng = new ComputeEngine();
  eng.assign('L', eng.box(['List', 1, -5, 3]));
  eng.assign('K', eng.box(['List', -4, 2, 1]));
  const ORDERS: Expression[] = ['PositiveInfinity', { str: 'Infinity' }];

  test('one maximum per point, for both spellings of the order', () => {
    for (const order of ORDERS) {
      const e = eng.box(['Norm', ['Tuple', 'L', 'K'], order]);
      expect(e.type.toString()).toBe('list<number>');
      expect(e.evaluate().json).toEqual(['List', 4, 5, 3]);
      expect(e.N().json).toEqual(['List', 4, 5, 3]);
      // A scalar component is a coordinate of every point.
      expect(
        eng.box(['Norm', ['Tuple', 'L', 4], order]).evaluate().json
      ).toEqual(['List', 4, 5, 4]);
      // A nested point is one coordinate of every point: its norm is 5.
      expect(
        eng.box(['Norm', ['Tuple', 'L', ['Tuple', 3, 4]], order]).evaluate()
          .json
      ).toEqual(['List', 5, 5, 5]);
      // The maximum stays exact.
      expect(
        eng
          .box([
            'Norm',
            ['Tuple', ['List', 1, 'Pi'], ['List', 'ExponentialE', -1]],
            order,
          ])
          .evaluate().json
      ).toEqual(['List', 'ExponentialE', 'Pi']);
      // An absent coordinate makes the norm of that point `Missing`.
      expect(
        eng
          .box(['Norm', ['Tuple', ['List', 1, 'Missing'], 2], order])
          .evaluate()
          .toString()
      ).toBe('[2,"Missing"]');
      // A coordinate with no value leaves the norm undecided.
      expect(
        eng.box(['Norm', ['Tuple', 'L', 'z'], order]).evaluate().operator
      ).toBe('Norm');
    }
  });
});

describe('Norm — the Frobenius norm at rank 3', () => {
  it('is the entry-wise L2 norm of every cell', () => {
    const eng = new ComputeEngine();
    const t: Expression = [
      'List',
      ['List', ['List', 1, 2], ['List', 3, 4]],
      ['List', ['List', 5, 6], ['List', 7, 8]],
    ];
    // 1 + 4 + 9 + 16 + 25 + 36 + 49 + 64 = 204, and √204 = 2√51.
    expect(eng.expr(['Norm', t]).evaluate().toString()).toBe('2sqrt(51)');
    expect(
      eng
        .expr(['Norm', t, { str: 'Frobenius' }])
        .evaluate()
        .toString()
    ).toBe('2sqrt(51)');
    expect(eng.expr(['Norm', t]).N().re).toBeCloseTo(Math.sqrt(204), 10);
    // An operator norm has no rank-3 reading here and stays inert.
    expect(eng.expr(['Norm', t, 1]).evaluate().operator).toBe('Norm');
  });
});

describe('Norm order 1 and order ∞ of exact entries outside the float64 range', () => {
  // The largest line is chosen from machine sums, but the result is the
  // EXACT sum of that line. Lines whose machine sums overflow, underflow to
  // 0, or tie must then be ordered by their exact sums.
  const eng = new ComputeEngine();
  const big = (k: number, c = 1): Expression =>
    c === 1 ? ['Power', 10, k] : ['Multiply', c, ['Power', 10, k]];
  const diag = (a: Expression, b: Expression): Expression => [
    'List',
    ['List', a, 0],
    ['List', 0, b],
  ];
  const cases: [string, Expression, Expression, string][] = [
    ['overflow', big(400), big(400, 2), '2\\cdot10^{400}'],
    ['a tie of the machine sums', big(20), ['Add', big(20), 1], '10^{20}+1'],
    ['underflow', big(-400), big(-400, 2), '2\\cdot10^{-400}'],
  ];
  for (const [label, a, b, expected] of cases) {
    const want = eng.box(eng.parse(expected).json).evaluate();
    for (const order of [1, 'PositiveInfinity'] as const) {
      it(`${label}, order ${order}, box route`, () => {
        const result = eng.box(['Norm', diag(a, b), order]).evaluate();
        expect(result.isSame(want)).toBe(true);
      });
    }
    it(`${label}, order 1 and ∞, parse route`, () => {
      const m = `\\begin{pmatrix}${eng.box(a).latex} & 0\\\\ 0 & ${eng.box(b).latex}\\end{pmatrix}`;
      for (const sub of ['1', '\\infty']) {
        const result = eng.parse(`\\Vert ${m}\\Vert_${sub}`).evaluate();
        expect(result.isSame(want)).toBe(true);
      }
    });
  }
  it('a machine matrix still uses the machine sums', () => {
    expect(eng.box(['Norm', diag(1.5, 2.5), 1]).evaluate().re).toBe(2.5);
    expect(
      eng
        .box([
          'Norm',
          ['List', ['List', 1.5, -3.25], ['List', 0.5, 1]],
          'PositiveInfinity',
        ])
        .evaluate().re
    ).toBe(4.75);
  });
});

describe('Float kernels decline an entry a float64 cannot hold', () => {
  // The exact `10^400` reads as +Infinity and a nonzero `10^-400` reads as 0
  // in a machine matrix: the LU, QR and eigenvalue kernels would return NaN
  // or a wrong answer. Under `.N()` the application stays unevaluated
  // instead. Under `evaluate()`, LU and QR use exact arithmetic, which holds
  // such an entry.
  const eng = new ComputeEngine();
  const m2 = (x: Expression): Expression => [
    'List',
    ['List', x, 1],
    ['List', 1, 1],
  ];
  for (const op of ['LUDecomposition', 'QRDecomposition']) {
    for (const x of [
      ['Power', 10, 400],
      ['Power', 10, -400],
    ] as Expression[]) {
      it(`${op} of ${JSON.stringify(x)}`, () => {
        expect(eng.box([op, m2(x)]).N().operator).toBe(op);
        expect(eng.box([op, m2(x)]).evaluate().operator).toBe('Tuple');
      });
    }
  }
  it('Eigenvalues of a 3×3 matrix with a 10^400 entry', () => {
    const m: Expression = [
      'List',
      ['List', ['Power', 10, 400], 1, 0],
      ['List', 1, 1, 0],
      ['List', 0, 0, 2],
    ];
    expect(eng.box(['Eigenvalues', m]).evaluate().operator).toBe('Eigenvalues');
  });
  it('a matrix in the float64 range still decomposes', () => {
    expect(eng.box(['LUDecomposition', m2(2)]).evaluate().operator).not.toBe(
      'LUDecomposition'
    );
  });
});

describe('a matrix with a zero extent', () => {
  test('a matrix with a zero extent takes the collection route', () => {
    // `[[], []]` is typed `matrix<never^(2x0)>`. It has no cell, so the
    // tensor kernels decline it, and each operator answers as for a
    // collection.
    const engine = new ComputeEngine();
    const E: Expression = ['List', ['List'], ['List']];
    const E1: Expression = ['List', ['List']];
    const ev = (json: Expression) => engine.box(json).evaluate().toString();
    expect(ev(['Flatten', E])).toBe('[]');
    expect(ev(['Flatten', E1])).toBe('[]');
    expect(ev(['Trace', E])).toBe('Error("expected-square-matrix", "[[],[]]")');
    expect(ev(['Trace', E1])).toBe('Error("expected-square-matrix", "[[]]")');
    expect(ev(['Norm', E])).toBe('0');
    expect(ev(['Norm', E1])).toBe('0');
    expect(ev(['Dimension', E])).toBe('0');
  });

  test('an integer power of a 2x0 matrix is the square-matrix error', () => {
    const E: Expression = ['List', ['List'], ['List']];
    const error = 'Error("expected-square-matrix", "[[],[]]")';
    expect(new ComputeEngine().box(['Power', E, 2]).evaluate().toString()).toBe(
      error
    );
    const before = new ComputeEngine();
    const e = before.parse('B^2');
    before.assign('B', before.box(E));
    expect(e.evaluate().toString()).toBe(error);
    const after = new ComputeEngine();
    after.assign('B', after.box(E));
    expect(after.parse('B^2').evaluate().toString()).toBe(error);
  });
});

describe('Norm of an empty collection of points of unknown rank', () => {
  // `tensor<tuple<number, number>>` is a collection of points whose rank
  // the type does not fix. The type handler types its norm `list<number>`,
  // one norm per point. An empty value has no points, so its norm is the
  // empty list, not the norm 0 of an empty vector, which the type does not
  // hold.
  test('the norm is the empty list and matches its type', () => {
    const engine = new ComputeEngine();
    engine.declare('T', 'tensor<tuple<number, number>>');
    engine.assign('T', engine.box(['List']));
    const expr = engine.box(['Norm', 'T']);
    expect(expr.type.toString()).toBe('list<number>');
    const value = expr.evaluate();
    expect(value.toString()).toBe('[]');
    expect(value.type.matches(expr.type)).toBe(true);
  });
});

describe('DOT OF TWO EMPTY VECTORS (CE-220)', () => {
  test('of two lists declared as lists of numbers is the empty sum, 0', () => {
    const e = new ComputeEngine();
    // Two written `[]` may be two vectors or two point lists: nothing
    // decides, so the product stays symbolic (see
    // `dot-point-list-broadcast.test.ts`).
    expect(e.box(['Dot', ['List'], ['List']]).evaluate().operator).toBe('Dot');
    e.declare('a', 'list<number>');
    e.declare('b', 'list<number>');
    e.assign('a', e.box(['List']));
    e.assign('b', e.box(['List']));
    expect(e.box(['Dot', 'a', 'b']).evaluate().toString()).toBe('0');
  });

  test('two empty lists of points give the empty list, as the compiled code does', () => {
    const e = new ComputeEngine();
    e.declare('P', 'list<tuple<real, real>>');
    e.declare('Q', 'list<tuple<real, real>>');
    e.assign('P', e.box(['List']));
    e.assign('Q', e.box(['List']));
    const dot = e.box(['Dot', 'P', 'Q']);
    expect(dot.type.toString()).toBe('list<real>');
    expect(dot.evaluate().toString()).toBe('[]');
    const compiled = compile(dot) as any;
    expect(compiled.run({ P: [], Q: [] })).toEqual([]);
  });
});

//
// CE-3080: the product of a matrix by a matrix or by a vector has the type
// of a matrix or of a vector, as `MatrixMultiply` has (`matrixProductType()`
// in `library/linear-algebra.ts`). With the type `value`,
// `inverse(dot(a, b))` was refused before the program ran.
//

function runEpsil(source: string): { value: unknown; diagnostics: string[] } {
  const engine = new ComputeEngine();
  const { value, diagnostics } = executeEpsil(engine, source);
  return {
    value: value.json,
    diagnostics: withoutUnreadLocals(diagnostics).map((d) =>
      d.message.map(String).join(' ')
    ),
  };
}

describe('CE-3080: THE TYPE OF A MATRIX PRODUCT WRITTEN `Dot`', () => {
  const M: Expression = ['List', ['List', 2, 1], ['List', 1, 3]];

  test('matrices of known extents', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['Dot', M, M]).type.toString()).toBe('matrix<integer^(2x2)>');
    expect(ce.box(['Dot', M, ['List', 1, 2]]).type.toString()).toBe(
      'vector<integer^2>'
    );
    expect(ce.box(['Dot', ['List', 1, 2], M]).type.toString()).toBe(
      'vector<integer^2>'
    );
  });

  test('inner extents that are not equal keep the wide type', () => {
    const ce = new ComputeEngine();
    const R: Expression = ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]];
    const e = ce.box(['Dot', R, R]);
    expect(e.type.toString()).toBe('value');
    expect(e.evaluate().toString()).toContain('incompatible-dimensions');
  });

  test('a list of lists of numbers is a matrix of unknown extents', () => {
    const ce = new ComputeEngine();
    ce.declare('a', 'list<list<number>>');
    ce.declare('b', 'list<list<real>>');
    ce.declare('v', 'list<number>');
    ce.declare('n', 'matrix');
    expect(ce.box(['Dot', 'a', 'a']).type.toString()).toBe('matrix');
    expect(ce.box(['Dot', 'b', 'b']).type.toString()).toBe('matrix<real>');
    expect(ce.box(['Dot', 'a', 'v']).type.toString()).toBe('vector');
    expect(ce.box(['Dot', 'v', 'b']).type.toString()).toBe('vector');
    expect(ce.box(['Dot', 'n', 'n']).type.toString()).toBe('matrix');
    // `MatrixMultiply` gives the same type.
    expect(ce.box(['MatrixMultiply', 'n', 'n']).type.toString()).toBe('matrix');
    expect(ce.box(['MatrixMultiply', 'b', 'b']).type.toString()).toBe(
      'matrix<real>'
    );
    expect(ce.box(['Inverse', ['Dot', 'a', 'a']]).isValid).toBe(true);
  });

  test('the product of a ragged list is an error', () => {
    const ce = new ComputeEngine();
    ce.declare('r', 'list<list<number>>');
    ce.assign('r', ce.box(['List', ['List', 1, 2], ['List', 3]]));
    const e = ce.box(['Dot', 'r', 'r']);
    expect(e.type.toString()).toBe('matrix');
    expect(e.evaluate().type.toString()).toBe('error');
  });

  test('a list of points keeps the type of its broadcast', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Dot',
      ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]],
      ['Tuple', 1, 1],
    ]);
    expect(e.type.toString()).toBe('list<integer>');
    expect(e.evaluate().toString()).toBe('[3,7]');
  });

  test('Epsil: the inverse of a product of two matrices', () => {
    expect(
      runEpsil('let m = [[2, 1], [1, 3]]\ninverse(dot(transpose(m), m))')
    ).toEqual({
      value: [
        'List',
        ['List', ['Rational', 2, 5], ['Rational', -1, 5]],
        ['List', ['Rational', -1, 5], ['Rational', 1, 5]],
      ],
      diagnostics: [],
    });
  });

  test('Epsil: a quadratic form', () => {
    expect(
      runEpsil('let m = [[2, 1], [1, 3]]\nlet w = [1, 2]\ndot(w, dot(m, w))')
    ).toEqual({ value: 18, diagnostics: [] });
    expect(
      runEpsil('let m = [[2, 1], [1, 3]]\nlet w = [1, 2]\ndot(dot(w, m), w)')
    ).toEqual({ value: 18, diagnostics: [] });
  });

  test('Epsil: the determinant of a product of a matrix and a literal', () => {
    expect(
      runEpsil('let m = [[1, 2], [3, 4]]\ndet(dot(m, [[0, 1], [1, 0]]))')
    ).toEqual({ value: 2, diagnostics: [] });
  });
});
