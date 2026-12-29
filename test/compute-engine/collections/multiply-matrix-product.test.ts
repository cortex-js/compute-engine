import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';
import type { MathJsonExpression } from '../../../src/math-json/types';

/**
 * `Multiply` of two matrices is the matrix product, however the factors are
 * written (user decision 2026-10-22, as in SymPy, MATLAB and Julia):
 *
 * 1. Two matrices (two axes) give the matrix product, as `MatrixMultiply`:
 *    for symbols, literals and computed factors alike. Before, a product
 *    whose matrix factors were all symbols typed `tensor<number>`,
 *    `list<list<number>>`, `list`, `any` or `broadcastable<number>` was the
 *    product of each entry, and `.N()` was the product of each entry even
 *    for symbols typed `matrix`. So `p^2` (the matrix square) and `p·p`
 *    disagreed.
 * 2. A vector or a list of numbers times a vector or a list of numbers
 *    stays the product of each entry.
 * 3. A number times a matrix scales each entry.
 * 4. Compiled code follows the same rule. A type that may hold points (a
 *    bare `list`, `any`) keeps the element-wise code: compiled code holds a
 *    list of points and a matrix as the same array.
 *
 * The product of each entry stays available as `HadamardProduct`.
 */

type Value = number | Value[];

function toMathJson(v: Value): MathJsonExpression {
  return Array.isArray(v) ? ['List', ...v.map(toMathJson)] : v;
}

function fromJson(x: unknown): unknown {
  if (Array.isArray(x)) {
    if (x[0] === 'List') return x.slice(1).map(fromJson);
    return x;
  }
  if (typeof x === 'object' && x !== null && 'num' in x)
    return Number((x as { num: string }).num);
  return x;
}

const M: Value = [
  [1, 2],
  [3, 4],
];
const Q: Value = [
  [0, 1],
  [1, 0],
];
// M·M, Q·M, M·Q, M·Q·M, M ⊙ Q
const MM = [
  [7, 10],
  [15, 22],
];
const QM = [
  [3, 4],
  [1, 2],
];
const MQ = [
  [2, 1],
  [4, 3],
];
const MQM = [
  [5, 8],
  [13, 20],
];
const HADAMARD = [
  [0, 2],
  [3, 0],
];

/** A new engine with `p := M`, `q := Q` (declared `type` when given) and
 * `v := [5, 6]` (declared `list<number>`). */
function engineWith(type: string | undefined): ComputeEngine {
  const ce = new ComputeEngine();
  if (type !== undefined) {
    ce.declare('p', type);
    ce.declare('q', type);
  }
  ce.declare('v', 'list<number>');
  ce.assign('p', ce.box(toMathJson(M)));
  ce.assign('q', ce.box(toMathJson(Q)));
  ce.assign('v', ce.box(['List', 5, 6]));
  return ce;
}

const TYPES = [
  'matrix<number>',
  'matrix<number^(2x2)>',
  'tensor<number>',
  'list<list<number>>',
  'list',
  'any',
  'broadcastable<number>',
  undefined,
];

describe('the interpreter', () => {
  for (const type of TYPES) {
    describe(`p and q ${type === undefined ? 'not declared' : `declared ${type}`}`, () => {
      const ce = engineWith(type);
      const evaluate = (expr: MathJsonExpression) =>
        fromJson(ce.box(expr).evaluate().json);
      const n = (expr: MathJsonExpression) => fromJson(ce.box(expr).N().json);

      it('p·p is the matrix square, the value of p^2', () => {
        expect(evaluate(['Multiply', 'p', 'p'])).toEqual(MM);
        expect(n(['Multiply', 'p', 'p'])).toEqual(MM);
        expect(evaluate(['Power', 'p', 2])).toEqual(MM);
      });
      it('q·p is the matrix product in the written order', () => {
        expect(evaluate(['Multiply', 'q', 'p'])).toEqual(QM);
        expect(n(['Multiply', 'q', 'p'])).toEqual(QM);
        expect(evaluate(['Multiply', 'p', 'q'])).toEqual(MQ);
      });
      it('three factors are multiplied left to right', () => {
        expect(evaluate(['Multiply', 'p', 'q', 'p'])).toEqual(MQM);
        expect(n(['Multiply', 'p', 'q', 'p'])).toEqual(MQM);
      });
      it('a literal or a computed factor gives the same product', () => {
        expect(evaluate(['Multiply', 'p', toMathJson(Q)])).toEqual(MQ);
        expect(evaluate(['Multiply', toMathJson(Q), 'p'])).toEqual(QM);
        expect(evaluate(['Multiply', 'p', ['Transpose', 'q']])).toEqual(MQ);
      });
      it('a number scales each entry', () => {
        expect(evaluate(['Multiply', 2, 'p'])).toEqual([
          [2, 4],
          [6, 8],
        ]);
        expect(evaluate(['Multiply', 2, 'p', 'q'])).toEqual([
          [4, 2],
          [8, 6],
        ]);
      });
      it('a matrix times a vector is the matrix-vector product', () => {
        expect(evaluate(['Multiply', 'p', 'v'])).toEqual([17, 39]);
        expect(evaluate(['Multiply', 'v', 'p'])).toEqual([23, 34]);
        expect(n(['Multiply', 'p', 'v'])).toEqual([17, 39]);
      });
      it('HadamardProduct is the product of each entry', () => {
        expect(evaluate(['HadamardProduct', 'p', 'q'])).toEqual(HADAMARD);
      });
    });
  }

  it('keeps the written order of the factors that may be matrices', () => {
    for (const type of TYPES.filter((t) => t !== undefined)) {
      const ce = new ComputeEngine();
      ce.declare('p', type!);
      ce.declare('q', type!);
      expect(ce.box(['Multiply', 'q', 'p']).json).toEqual([
        'Multiply',
        'q',
        'p',
      ]);
      expect(ce.box(['Multiply', 'q', 2, 'p']).json).toEqual([
        'Multiply',
        2,
        'q',
        'p',
      ]);
    }
    // Scalars still sort.
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.declare('y', 'real');
    expect(ce.box(['Multiply', 'y', 'x']).json).toEqual(['Multiply', 'x', 'y']);
  });

  it('multiplies matrices that are not square', () => {
    const ce = new ComputeEngine();
    const a = toMathJson([
      [1, 2, 3],
      [4, 5, 6],
    ]);
    const b = toMathJson([
      [1, 0],
      [0, 1],
      [1, 1],
    ]);
    expect(fromJson(ce.box(['Multiply', a, b]).evaluate().json)).toEqual([
      [4, 5],
      [10, 11],
    ]);
    expect(fromJson(ce.box(['Multiply', b, a]).evaluate().json)).toEqual([
      [1, 2, 3],
      [4, 5, 6],
      [5, 7, 9],
    ]);
    expect(ce.box(['Multiply', a, a]).evaluate().toString()).toBe(
      'Error("incompatible-dimensions", "3 vs 2")'
    );
  });

  it('keeps the product of each entry for two vectors', () => {
    const ce = new ComputeEngine();
    ce.declare('v', 'list<number>');
    ce.declare('w', 'vector<number^2>');
    ce.assign('v', ce.box(['List', 1, 2]));
    ce.assign('w', ce.box(['List', 3, 4]));
    expect(fromJson(ce.box(['Multiply', 'v', 'w']).evaluate().json)).toEqual([
      3, 8,
    ]);
    expect(fromJson(ce.box(['Multiply', 'v', 'w']).N().json)).toEqual([3, 8]);
    expect(
      fromJson(
        ce.box(['Multiply', ['List', 1, 2], ['List', 3, 4]]).evaluate().json
      )
    ).toEqual([3, 8]);
  });

  it('multiplies each pair of matrices of two tensors of rank 3, as Power', () => {
    const ce = new ComputeEngine();
    ce.declare('t', 'tensor<number>');
    const r3 = toMathJson([M, Q]);
    ce.assign('t', ce.box(r3));
    const square = fromJson(ce.box(['Power', 't', 2]).evaluate().json);
    expect(square).toEqual([
      MM,
      [
        [1, 0],
        [0, 1],
      ],
    ]);
    expect(fromJson(ce.box(['Multiply', 't', 't']).evaluate().json)).toEqual(
      square
    );
    expect(fromJson(ce.box(['Multiply', r3, r3]).evaluate().json)).toEqual(
      square
    );
  });

  it('parses a product of matrix symbols in the written order', () => {
    const ce = new ComputeEngine();
    ce.declare('A', 'matrix<number>');
    ce.declare('B', 'matrix<number>');
    ce.assign('A', ce.box(toMathJson(M)));
    ce.assign('B', ce.box(toMathJson(Q)));
    for (const latex of ['AB', 'A B', 'A\\cdot B', 'A\\times B']) {
      const expr = ce.parse(latex);
      expect(expr.json).toEqual(['Multiply', 'A', 'B']);
      expect(fromJson(expr.evaluate().json)).toEqual(MQ);
    }
    expect(fromJson(ce.parse('BA').evaluate().json)).toEqual(QM);
    expect(fromJson(ce.parse('A^2').evaluate().json)).toEqual(MM);
  });
});

describe('the type of a product of matrices', () => {
  const ce = new ComputeEngine();
  ce.declare('a', 'matrix<number^(2x3)>');
  ce.declare('b', 'matrix<number^(3x2)>');
  ce.declare('u', 'vector<number^3>');
  const typeOf = (expr: MathJsonExpression) => ce.box(expr).type.toString();
  it('has the dimensions of the matrix product', () => {
    expect(typeOf(['Multiply', 'a', 'b'])).toBe('matrix<2x2>');
    expect(typeOf(['Multiply', 'b', 'a'])).toBe('matrix<3x3>');
    expect(typeOf(['Multiply', 2, 'a', 'b'])).toBe('matrix<2x2>');
    expect(typeOf(['Multiply', 'a', 'u'])).toBe('vector<2>');
  });
});

describe('compiled code', () => {
  it('GLSL declines a matrix symbol: the GLSL fragment has no matrix type', () => {
    const ce = new ComputeEngine();
    ce.declare('p', 'matrix<number^(2x2)>');
    ce.declare('q', 'matrix<number^(2x2)>');
    const r = compile(ce.box(['Multiply', 'q', 'p']), {
      to: 'glsl',
      fallback: true,
    });
    expect(r.success).toBe(false);
    expect(r.diagnostic?.code).toBe('outside-profile');
  });
});

describe('simplification and expansion of products that may be matrices', () => {
  for (const type of [
    'tensor<number>',
    'any',
    'broadcastable<number>',
    'number | matrix',
    'value',
  ]) {
    describe(type, () => {
      const ce = new ComputeEngine();
      ce.declare('p', type);
      ce.declare('q', type);
      it('does not move a factor past another one', () => {
        expect(ce.box(['Multiply', 'p', 'q', 'p']).simplify().json).toEqual([
          'Multiply',
          'p',
          'q',
          'p',
        ]);
        expect(
          ce.box(['Multiply', 'q', 'p', ['Power', 'q', -1]]).simplify().json
        ).toEqual(['Multiply', 'q', 'p', ['Power', 'q', -1]]);
      });
      it('expands a power of a sum in order, if the terms are matrices', () => {
        const expanded = ce
          .box(['Expand', ['Power', ['Add', 'p', 'q'], 2]])
          .evaluate();
        const expected = ce.box([
          'Add',
          ['Power', 'p', 2],
          ['Multiply', 'p', 'q'],
          ['Multiply', 'q', 'p'],
          ['Power', 'q', 2],
        ]);
        // A type that may be a number too (`any`, `value`, ...): the sum of
        // a matrix and a number adds the number to every entry, so the
        // power is not expanded.
        if (type === 'tensor<number>')
          expect(expanded.isSame(expected)).toBe(true);
        else expect(expanded.toString()).toBe('(p + q)^2');
      });
    });
  }

  it('a scalar product still commutes', () => {
    const ce = new ComputeEngine();
    ce.declare('p', 'real');
    ce.declare('q', 'real');
    expect(ce.box(['Multiply', 'p', 'q', 'p']).simplify().toString()).toBe(
      'q * p^2'
    );
  });
});

describe('products with a tensor of rank 3', () => {
  const L = (...xs: MathJsonExpression[]): MathJsonExpression => [
    'List',
    ...xs,
  ];
  const T3 = L(toMathJson(M), toMathJson(Q));
  const ce = new ComputeEngine();
  const evaluate = (expr: MathJsonExpression) =>
    ce.box(expr).evaluate().toString();

  it('two tensors of rank 3: the product of each pair of matrices', () => {
    expect(evaluate(['Multiply', T3, T3])).toBe(evaluate(['Power', T3, 2]));
  });
  it('beside a matrix or a vector: no product', () => {
    for (const expr of [
      ['Multiply', T3, toMathJson(M)],
      ['Multiply', toMathJson(M), T3],
      ['Multiply', T3, L(1, 2)],
    ] as MathJsonExpression[]) {
      const value = ce.box(expr).evaluate();
      expect(value.operator).toBe('Multiply');
    }
  });
  it('a number scales every cell', () => {
    expect(fromJson(ce.box(['Multiply', 2, T3]).evaluate().json)).toEqual([
      [
        [2, 4],
        [6, 8],
      ],
      [
        [0, 2],
        [2, 0],
      ],
    ]);
  });
  it('symbols that hold these tensors follow the same rules', () => {
    const ce = new ComputeEngine();
    for (const s of ['t', 'm', 'v']) ce.declare(s, 'tensor<number>');
    ce.assign('t', ce.box(T3));
    ce.assign('m', ce.box(toMathJson(M)));
    ce.assign('v', ce.box(L(1, 2)));
    expect(ce.box(['Multiply', 't', 't']).evaluate().toString()).toBe(
      ce.box(['Power', 't', 2]).evaluate().toString()
    );
    expect(ce.box(['Multiply', 't', 'm']).evaluate().operator).toBe('Multiply');
    expect(ce.box(['Multiply', 't', 'v']).evaluate().operator).toBe('Multiply');
  });
  it('the type has the dimensions of the products of the pairs', () => {
    const ce = new ComputeEngine();
    ce.declare('s', 'tensor<real^(2x2x3)>');
    ce.declare('r', 'tensor<real^(2x3x4)>');
    expect(ce.box(['Multiply', 's', 'r']).type.toString()).toBe(
      'tensor<real^(2x2x4)>'
    );
  });
});

describe('matrices beside a list of points', () => {
  it('are multiplied together before the points are scaled', () => {
    const ce = new ComputeEngine();
    const m = toMathJson(M);
    const pts: MathJsonExpression = ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]];
    const square = ce.box(['Multiply', ['Power', m, 2], pts]).evaluate();
    expect(ce.box(['Multiply', m, m, pts]).evaluate().isSame(square)).toBe(
      true
    );
  });
});

describe('matrices whose dimensions do not agree', () => {
  it('are typed as the error that their product is', () => {
    const ce = new ComputeEngine();
    ce.declare('a', 'matrix<real^(2x3)>');
    expect(ce.box(['Multiply', 'a', 'a']).type.toString()).toBe('error');
  });
});

describe('second review round', () => {
  const MJ = toMathJson(M);
  const QJ = toMathJson(Q);

  describe('3. Expand of a power of a sum', () => {
    it('vectors commute: the multinomial expansion is short', () => {
      for (const type of ['list<number>', 'vector<number^3>']) {
        const ce = new ComputeEngine();
        ce.declare('v', type);
        ce.declare('w', type);
        const s = ce
          .box(['Expand', ['Power', ['Add', 'v', 'w'], 8]])
          .evaluate()
          .toString();
        expect(s.length).toBeLessThan(200);
        expect(s).toContain('8');
      }
    });
    it('every type that may be a matrix agrees', () => {
      const results = new Set<string>();
      for (const type of ['tensor<number>', 'any', 'broadcastable<number>']) {
        const ce = new ComputeEngine();
        ce.declare('A', type);
        ce.declare('B', type);
        ce.declare('x', 'real');
        // A matrix plus a number adds the number to every entry: not expanded.
        expect(
          ce
            .box(['Expand', ['Power', ['Add', 'A', 'B', 'x'], 2]])
            .evaluate()
            .toString()
        ).toBe('(A + B + x)^2');
        results.add(
          ce
            .box(['Expand', ['Power', ['Add', 'A', 'B'], 2]])
            .evaluate()
            .toString()
        );
      }
      // Only `tensor<number>` is provably not a number: the others stay
      // factored.
      expect([...results].sort()).toEqual([
        '(A + B)^2',
        'A^2 + B^2 + B * A + A * B',
      ]);
    });
    it('a large power is left unexpanded', () => {
      const ce = new ComputeEngine();
      ce.declare('A', 'tensor<number>');
      ce.declare('B', 'tensor<number>');
      ce.declare('C', 'tensor<number>');
      // 3^8 = 6561 terms is over the cap of 1024.
      expect(
        ce
          .box(['Expand', ['Power', ['Add', 'A', 'B', 'C'], 8]])
          .evaluate()
          .toString()
      ).toBe('(A + B + C)^8');
    });
  });

  describe('4. the product rule keeps the order of the factors', () => {
    for (const type of ['tensor<number>', 'any', 'matrix<number>']) {
      it(`f and g return ${type}`, () => {
        const ce = new ComputeEngine();
        ce.declare('f', `(real) -> ${type}`);
        ce.declare('g', `(real) -> ${type}`);
        const d = ce.box(['D', ['Multiply', ['f', 'x'], ['g', 'x']], 'x']);
        const expected = ce.box([
          'Add',
          ['Multiply', ['Apply', ['Derivative', 'f', 1], 'x'], ['g', 'x']],
          ['Multiply', ['f', 'x'], ['Apply', ['Derivative', 'g', 1], 'x']],
        ]);
        expect(d.evaluate().isSame(expected.evaluate())).toBe(true);
        // The square: f'f + ff', not 2ff'.
        const square = ce.box(['D', ['Power', ['f', 'x'], 2], 'x']).evaluate();
        const expectedSquare = ce.box([
          'Add',
          ['Multiply', ['Apply', ['Derivative', 'f', 1], 'x'], ['f', 'x']],
          ['Multiply', ['f', 'x'], ['Apply', ['Derivative', 'f', 1], 'x']],
        ]);
        expect(square.isSame(expectedSquare.evaluate())).toBe(true);
      });
    }
    it('agrees with a finite difference', () => {
      const ce = new ComputeEngine();
      // f(x) = [[x, 1], [0, x]], g(x) = [[1, x], [x, 2]]
      const f = (x: number) => [
        [x, 1],
        [0, x],
      ];
      const g = (x: number) => [
        [1, x],
        [x, 2],
      ];
      const mm = (a: number[][], b: number[][]) =>
        a.map((r, i) =>
          b[0].map((_, j) => r.reduce((s, _v, k) => s + a[i][k] * b[k][j], 0))
        );
      const h = 1e-6;
      const x0 = 0.7;
      const numeric = mm(f(x0 + h), g(x0 + h)).map((r, i) =>
        r.map((v, j) => (v - mm(f(x0 - h), g(x0 - h))[i][j]) / (2 * h))
      );
      ce.declare('f', '(real) -> tensor<number>');
      ce.declare('g', '(real) -> tensor<number>');
      ce.assign(
        'f',
        ce.box(['Function', ['List', ['List', 'x', 1], ['List', 0, 'x']], 'x'])
      );
      ce.assign(
        'g',
        ce.box(['Function', ['List', ['List', 1, 'x'], ['List', 'x', 2]], 'x'])
      );
      const d = ce.box(['D', ['Multiply', ['f', 'x'], ['g', 'x']], 'x']);
      const value = fromJson(
        d.evaluate().subs({ x: x0 }).N().json
      ) as number[][];
      expect(Array.isArray(value)).toBe(true);
      value.forEach((row, i) =>
        row.forEach((v, j) => expect(v).toBeCloseTo(numeric[i][j], 4))
      );
    });
  });

  describe('4b. powers of a matrix function agree with a finite difference', () => {
    // f(x) = [[1, x], [x, 2]] does not commute with f'(x) = [[0, 1], [1, 0]].
    type Mat = number[][];
    const f = (x: number): Mat => [
      [1, x],
      [x, 2],
    ];
    const mm = (a: Mat, b: Mat): Mat =>
      a.map((r, i) => b[0].map((_, j) => r[0] * b[0][j] + r[1] * b[1][j]));
    const inv = (a: Mat): Mat => {
      const det = a[0][0] * a[1][1] - a[0][1] * a[1][0];
      return [
        [a[1][1] / det, -a[0][1] / det],
        [-a[1][0] / det, a[0][0] / det],
      ];
    };
    const pow = (a: Mat, n: number): Mat => {
      let base = n < 0 ? inv(a) : a;
      let r: Mat = [
        [1, 0],
        [0, 1],
      ];
      for (let k = 0; k < Math.abs(n); k++) r = mm(r, base);
      return r;
    };
    const ce = new ComputeEngine();
    ce.declare('f', '(real) -> tensor<number>');
    ce.assign(
      'f',
      ce.box(['Function', ['List', ['List', 1, 'x'], ['List', 'x', 2]], 'x'])
    );
    for (const n of [-1, -2, -3, 2, 3]) {
      it(`n = ${n}`, () => {
        const x0 = 0.4;
        const h = 1e-6;
        const hi = pow(f(x0 + h), n);
        const lo = pow(f(x0 - h), n);
        const d = ce.box(['D', ['Power', ['f', 'x'], n], 'x']);
        const value = fromJson(
          d.evaluate().subs({ x: x0 }).N().json
        ) as number[][];
        value.forEach((row, i) =>
          row.forEach((v, j) =>
            expect(v).toBeCloseTo((hi[i][j] - lo[i][j]) / (2 * h), 4)
          )
        );
      });
    }
    // `f(x)^0.5` is the power of each entry.
    it('a non-integer exponent is the derivative of each entry', () => {
      const at = (x: number) =>
        fromJson(
          ce.box(['Power', ['f', x], 0.5]).N().json as any
        ) as number[][];
      const d = ce.box(['D', ['Power', ['f', 'x'], 0.5], 'x']).evaluate();
      const value = fromJson(d.subs({ x: 0.4 }).N().json) as number[][];
      const [hi, lo] = [at(0.4 + 1e-6), at(0.4 - 1e-6)];
      value.forEach((row, i) =>
        row.forEach((v, j) =>
          expect(v).toBeCloseTo((hi[i][j] - lo[i][j]) / 2e-6, 4)
        )
      );
    });
  });

  describe('5. simplify does not move matrix factors', () => {
    const ce = new ComputeEngine();
    ce.declare('A', 'tensor<number>');
    ce.declare('B', 'tensor<number>');
    ce.declare('r', 'real');
    it('(A B)^2 stays a power', () => {
      expect(
        ce
          .box(['Power', ['Multiply', 'A', 'B'], 2])
          .simplify()
          .toString()
      ).toBe('(A * B)^2');
    });
    it('(A B)^-1 stays a power: A and B are not provably square', () => {
      expect(
        ce
          .box(['Power', ['Multiply', 'A', 'B'], -1])
          .simplify()
          .toString()
      ).toBe('(A * B)^(-1)');
    });
    it('a scalar still distributes', () => {
      expect(
        ce
          .box(['Power', ['Multiply', 'r', 'A'], 2])
          .simplify()
          .toString()
      ).toBe('A^2 * r^2');
    });
  });

  describe('6. Expand and Factor evaluate a product of matrix literals', () => {
    it('literals and symbols that hold matrices', () => {
      const ce = new ComputeEngine();
      ce.assign('p', ce.box(MJ));
      ce.assign('q', ce.box(QJ));
      const value = (e: MathJsonExpression) =>
        fromJson(ce.box(e).evaluate().json);
      expect(value(['Expand', ['Multiply', QJ, MJ]])).toEqual(QM);
      expect(value(['Expand', ['Multiply', 'q', 'p']])).toEqual(QM);
      expect(value(['Factor', ['Multiply', 'p', 'q']])).toEqual(MQ);
      expect(value(['Expand', ['Power', ['Add', 'p', 'q'], 2]])).toEqual([
        [13, 15],
        [20, 28],
      ]);
    });
  });

  describe('7. the type of a product with a union of matrix types', () => {
    const ce = new ComputeEngine();
    ce.declare('u', 'matrix<number^(2x3)> | matrix<number^(3x4)>');
    ce.declare('b', 'matrix<number^(3x4)>');
    ce.declare('a1', 'matrix<number^(2x3)>');
    ce.declare('w', 'matrix<number^(3x4)> | matrix<number^(3x5)>');
    const arms = (e: MathJsonExpression) =>
      ce.box(e).type.toString().split(' | ').sort();
    it('keeps the error arm', () => {
      expect(arms(['Multiply', 'u', 'b'])).toEqual(
        ['error', 'matrix<2x4>'].sort()
      );
    });
    it('joins the products of the arms', () => {
      expect(arms(['Multiply', 'a1', 'w'])).toEqual(
        ['matrix<2x4>', 'matrix<2x5>'].sort()
      );
    });
  });

  describe('8. rank 3 tensors of different lengths', () => {
    const t = (n: number): MathJsonExpression => [
      'List',
      ...Array.from({ length: n }, () => toMathJson(M)),
    ];
    it('literals and symbols give the same error, typed error', () => {
      const ce = new ComputeEngine();
      ce.assign('p', ce.box(t(2)));
      ce.assign('q', ce.box(t(3)));
      const symbols = ce.box(['Multiply', 'p', 'q']);
      const literals = ce.box(['Multiply', t(2), t(3)]);
      expect(symbols.type.toString()).toBe('error');
      expect(literals.type.toString()).toBe('error');
      const expected = 'Error("incompatible-dimensions", "2 vs 3")';
      expect(symbols.evaluate().toString()).toBe(expected);
      expect(literals.evaluate().toString()).toBe(expected);
    });
  });

  describe('9. canonical order', () => {
    it('(a) symbols typed expression are sorted as before', () => {
      const ce = new ComputeEngine();
      ce.declare('e1', 'expression');
      ce.declare('e2', 'expression');
      expect(ce.box(['Multiply', 'e2', 'e1']).toString()).toBe(
        ce.box(['Multiply', 'e1', 'e2']).toString()
      );
    });
    it('(b) a point list beside one matrix-capable symbol is sorted', () => {
      const ce = new ComputeEngine();
      ce.declare('b', 'list<tuple<number, number>>');
      ce.declare('a', 'any');
      expect(ce.box(['Multiply', 'b', 'a']).toString()).toBe('a * b');
    });
    it('(b) a point list beside two matrices keeps the written order', () => {
      const ce = new ComputeEngine();
      ce.declare('b', 'list<tuple<number, number>>');
      ce.declare('m', 'tensor<number>');
      ce.declare('n', 'tensor<number>');
      expect(ce.box(['Multiply', 'm', 'b', 'n']).toString()).toBe('m * b * n');
    });
  });

  describe('10. compiled m n P fails closed', () => {
    it('two typed matrices beside a list of points do not compile', () => {
      const ce = new ComputeEngine();
      ce.declare('m', 'tensor<number>');
      ce.declare('n', 'tensor<number>');
      ce.declare('P', 'list<tuple<number, number>>');
      expect(() =>
        compile(ce.box(['Multiply', 'm', 'n', 'P']), {
          to: 'javascript',
          fallback: false,
        })
      ).toThrow();
    });
  });

  describe('11. a Range is a vector beside a matrix', () => {
    it('M Q Range is the same as M Q List', () => {
      const ce = new ComputeEngine();
      const range = ce.box(['Multiply', MJ, QJ, ['Range', 1, 2]]).evaluate();
      const list = ce.box(['Multiply', MJ, QJ, ['List', 1, 2]]).evaluate();
      expect(range.isSame(list)).toBe(true);
      expect(fromJson(range.json)).toEqual([4, 10]);
    });
    it('M Range is the matrix-vector product', () => {
      const ce = new ComputeEngine();
      expect(
        fromJson(ce.box(['Multiply', MJ, ['Range', 1, 2]]).evaluate().json)
      ).toEqual([5, 11]);
    });
    it('two Ranges stay element-wise', () => {
      const ce = new ComputeEngine();
      expect(
        fromJson(
          ce.box(['Multiply', ['Range', 1, 2], ['Range', 1, 2]]).evaluate().json
        )
      ).toEqual([1, 4]);
    });
  });
});

describe('third review round', () => {
  const MJ = toMathJson(M);
  const QJ = toMathJson(Q);
  const CJ: MathJsonExpression = ['List', ['List', 1, 1], ['List', 0, 1]];

  describe('1. a sum of a matrix and a number is not distributed or expanded', () => {
    for (const type of ['tensor<number>', 'any']) {
      it(`A: ${type}`, () => {
        const ce = new ComputeEngine();
        ce.declare('A', type);
        ce.declare('C', type);
        ce.declare('b', 'any');
        ce.declare('x', 'real');
        // Symbolic: the sums stay factored.
        expect(
          ce.box(['Expand', ['Multiply', 'A', ['Add', 'b', 'C']]]).evaluate()
            .operator
        ).toBe('Multiply');
        expect(
          ce
            .box(['Expand', ['Power', ['Add', 'A', 'x'], 2]])
            .evaluate()
            .toString()
        ).toBe('(A + x)^2');
        // With values: A(b + C) at b = 1, C = 0 is 1 added to every entry of
        // C, times A: [[3,3],[7,7]]. (A + x)^2 at x = 1 is [[16,21],[28,37]].
        ce.assign('A', ce.box(MJ));
        ce.assign('C', ce.box(['List', ['List', 0, 0], ['List', 0, 0]]));
        ce.assign('b', ce.box(1));
        ce.assign('x', ce.box(1));
        const value = (e: MathJsonExpression) =>
          fromJson(ce.box(e).evaluate().json);
        expect(value(['Expand', ['Multiply', 'A', ['Add', 'b', 'C']]])).toEqual(
          [
            [3, 3],
            [7, 7],
          ]
        );
        expect(value(['Expand', ['Power', ['Add', 'A', 'x'], 2]])).toEqual([
          [16, 21],
          [28, 37],
        ]);
      });
    }
  });

  describe('2. the inverse of a product with a factor that may be a matrix', () => {
    it('is not reversed when the factors are not provably square matrices', () => {
      const ce = new ComputeEngine();
      ce.declare('A', 'tensor<number>');
      ce.declare('B', 'tensor<number>');
      expect(
        ce
          .box(['Power', ['Multiply', 'A', ['h', 'x'], 'B'], -1])
          .simplify()
          .toString()
      ).toBe('(A * h(x) * B)^(-1)');
    });
  });

  describe('3. a long Range beside a matrix factor is not materialized early', () => {
    it('Range(1, 10^6) times a number is lazy and element-wise', () => {
      const ce = new ComputeEngine();
      ce.declare('p', 'tensor<number>');
      ce.declare('r', 'tensor<number>');
      ce.assign('p', ce.box(MJ));
      ce.assign('r', ce.box(['Range', 1, 1000000]));
      // A product that has no matrix does not read the Range: its value is a
      // lazy map over the Range, not the list of its elements.
      const scaled = ce.box(['Multiply', 2, ['Range', 1, 1000000]]).evaluate();
      expect(scaled.operator).toBe('Map');
      expect(scaled.ops![1].json).toEqual(['Range', 1, 1000000]);
      // Neither does the dispatch of a product with a matrix symbol: the
      // Range is longer than the limit, so it is not read as a vector, and
      // the product keeps it as an operand.
      const product = ce.box(['Multiply', 'p', 'r']).evaluate();
      expect(product.operator).toBe('Multiply');
      expect(product.ops!.map((op) => op.json)).toContainEqual([
        'Range',
        1,
        1000000,
      ]);
    });
    it('a Filter source beside a matrix is a vector', () => {
      const ce = new ComputeEngine();
      const f: MathJsonExpression = [
        'Filter',
        ['Range', 1, 4],
        ['Function', ['Less', 'x', 3], 'x'],
      ];
      expect(fromJson(ce.box(['Multiply', MJ, f]).evaluate().json)).toEqual([
        5, 11,
      ]);
    });
  });

  describe('4. symbols that hold matrices', () => {
    for (const type of ['tensor<number>', 'any']) {
      it(`${type}`, () => {
        const ce = new ComputeEngine();
        for (const n of ['A', 'B', 'C']) ce.declare(n, type);
        ce.assign('A', ce.box(MJ));
        ce.assign('B', ce.box(QJ));
        ce.assign('C', ce.box(CJ));
        const value = (e: MathJsonExpression) =>
          fromJson(ce.box(e).evaluate().json);
        expect(
          value([
            'Factor',
            ['Add', ['Multiply', 'A', 'B'], ['Multiply', 'A', 'C']],
          ])
        ).toEqual([
          [3, 4],
          [7, 10],
        ]);
        expect(
          value(['Expand', ['Multiply', 3, ['Add', 'A', 'B'], 'C']])
        ).toEqual([
          [3, 12],
          [12, 24],
        ]);
      });
    }
  });

  describe('5. a point list beside a typed vector or matrix keeps the written order', () => {
    for (const type of ['list<number>', 'vector<3>', 'matrix<number>']) {
      it(type, () => {
        const ce = new ComputeEngine();
        ce.declare('b', 'list<tuple<number, number>>');
        ce.declare('a', type);
        expect(ce.box(['Multiply', 'b', 'a']).toString()).toBe('b * a');
      });
    }
    it('beside a type that only may be a matrix it is sorted', () => {
      const ce = new ComputeEngine();
      ce.declare('b', 'list<tuple<number, number>>');
      ce.declare('a', 'any');
      expect(ce.box(['Multiply', 'b', 'a']).toString()).toBe('a * b');
    });
  });

  describe('6. p p^-1 and the derivative of f^0', () => {
    it('simplify does not cancel p p^-1 for p that may be a matrix', () => {
      const ce = new ComputeEngine();
      ce.declare('p', 'any');
      expect(
        ce
          .box(['Multiply', 'p', ['Power', 'p', -1]])
          .simplify()
          .toString()
      ).toBe('p * p^(-1)');
      ce.declare('r', 'real');
      expect(
        ce
          .box(['Multiply', 'r', ['Power', 'r', -1]])
          .simplify()
          .toString()
      ).toBe('1');
    });
    it("D(f^0) is 0 and D(f^1) is f'", () => {
      const ce = new ComputeEngine();
      ce.declare('f', '(real) -> tensor<number>');
      expect(
        ce
          .box(['D', ['Power', ['f', 'x'], 0], 'x'])
          .evaluate()
          .toString()
      ).toBe('0');
      expect(
        ce
          .box(['D', ['MatrixPower', ['f', 'x'], 0], 'x'])
          .evaluate()
          .toString()
      ).toBe('0');
      expect(
        ce
          .box(['D', ['Power', ['f', 'x'], 1], 'x'])
          .evaluate()
          .toString()
      ).toBe('Apply(Derivative(f, 1), x)');
    });
  });
});

describe('fourth review round', () => {
  it('1. a float exponent of a matrix function is not the matrix rule', () => {
    const ce = new ComputeEngine();
    ce.declare('f', '(real) -> tensor<number>');
    ce.assign(
      'f',
      ce.box(['Function', ['List', ['List', 'x', 1], ['List', 0, 'x']], 'x'])
    );
    // f^2.0 is the entry-wise square, not the matrix square.
    const d = ce.box(['D', ['Power', ['f', 'x'], { num: '2.0' }], 'x']);
    expect(d.evaluate().toString()).toBe('[[2x,0],[0,2x]]');
    // The exact exponent is the matrix power: [[2x, 2], [0, 2x]].
    expect(
      ce
        .box(['D', ['Power', ['f', 'x'], 2], 'x'])
        .evaluate()
        .toString()
    ).toBe('[[2x,2],[0,2x]]');
  });

  it('2. the inverse of a product with a vector or a tensor is not reversed', () => {
    const ce = new ComputeEngine();
    ce.declare('A', 'tensor<number>');
    ce.declare('v', 'tensor<number>');
    ce.assign('A', ce.box(MJ4()));
    ce.assign('v', ce.box(['List', 5, 6]));
    const e = ce.box(['Power', ['Multiply', 'A', 'v'], -1]);
    expect(e.simplify().toString()).toBe('(A * v)^(-1)');
    expect(e.evaluate().toString()).toBe('[1/17,1/39]');
  });

  it('3. a per-element error result is typed as a list of errors', () => {
    const ce = new ComputeEngine();
    ce.declare('Boom', {
      signature: '(x: broadcastable<number>) -> error',
    } as never);
    expect(ce.box(['Boom', ['List', 1, 2]]).type.toString()).toBe(
      'list<error^2>'
    );
    expect(ce.box(['Boom', 3]).type.toString()).toBe('error');
  });

  it('4. a collection over the limit keeps the product unevaluated', () => {
    const ce = new ComputeEngine();
    const n = 100001;
    const row = ce.box(['List', ['List', ...Array(n).fill(1)]]);
    const r = ce.box(['Multiply', row, ['Range', 1, n]]).evaluate();
    expect(r.operator).toBe('Multiply');
    expect(r.toString()).not.toContain('incompatible');
  });
});

function MJ4(): MathJsonExpression {
  return toMathJson(M);
}

/**
 * A list whose rows have different lengths, or that mixes numbers and lists
 * (`[[1], [2, 3]]`, `[[1, 2], 3]`), is not a matrix. The interpreter
 * multiplies it as a collection: the vectors and matrices beside it are first
 * multiplied together when one of them is a matrix, then the elements of the
 * arrays are paired and each pair is multiplied by the same rules. Compiled
 * code read the first row only, took such a list for a matrix, and gave
 * `null` or wrong values (ROADMAP CE-98.1). Compiled code has no error value:
 * where the interpreter gives an `incompatible-dimensions` error, it gives
 * `NaN`.
 */
describe('ragged lists', () => {
  const R: Value = [[1], [2, 3]];
  const S: Value = [[4], [5, 6]];
  // [label, factors, interpreter value, compiled value]
  const cases: Array<[string, Value[], string, unknown]> = [
    ['two ragged lists', [R, S], '[[4],[10,18]]', [[4], [10, 18]]],
    [
      'a ragged list and a matrix',
      [R, M],
      '[Error("incompatible-dimensions", "1 vs 2"),[6,12]]',
      [NaN, [6, 12]],
    ],
    [
      'a matrix and a ragged list',
      [M, R],
      '[Error("incompatible-dimensions", "2 vs 1"),[6,12]]',
      [NaN, [6, 12]],
    ],
    [
      'a ragged list and a vector',
      [R, [10, 20]],
      '[[10],[40,60]]',
      [[10], [40, 60]],
    ],
    [
      'a list that mixes numbers and lists, and a matrix',
      [[[1, 2], 3], M],
      '[[1,4],[9,12]]',
      [
        [1, 4],
        [9, 12],
      ],
    ],
    [
      'the matrices beside a ragged list are multiplied first',
      [R, M, Q],
      '[Error("incompatible-dimensions", "1 vs 2"),[8,9]]',
      [NaN, [8, 9]],
    ],
    [
      'a vector and a matrix beside a ragged list',
      [R, [1, 2], M],
      '[[7],[20,30]]',
      [[7], [20, 30]],
    ],
    [
      'a pair of matrices inside ragged lists',
      [
        [M, [5]],
        [Q, [2]],
      ],
      '[[[2,1],[4,3]],[10]]',
      [
        [
          [2, 1],
          [4, 3],
        ],
        [10],
      ],
    ],
    [
      'ragged lists of different lengths',
      [R, [[1], [2, 3], [4]]],
      'Error("incompatible-dimensions", "2 vs 3")',
      NaN,
    ],
    [
      'tensors of rank 3 inside ragged lists',
      [
        [[M, M], [1]],
        [[Q, Q], [2]],
      ],
      '[[[[2,1],[4,3]],[[2,1],[4,3]]],[2]]',
      [
        [
          [
            [2, 1],
            [4, 3],
          ],
          [
            [2, 1],
            [4, 3],
          ],
        ],
        [2],
      ],
    ],
    [
      'an empty list beside a matrix and a ragged list',
      [M, [[], []], []],
      'Error("incompatible-dimensions", "2 vs 0")',
      NaN,
    ],
    [
      'a matrix times a vector of the wrong length',
      [M, [1, 2, 3]],
      'Error("incompatible-dimensions", "2 vs 3")',
      NaN,
    ],
    [
      'a ragged list beside a product whose dimensions do not agree',
      [R, M, [1, 2, 3]],
      'Error("incompatible-dimensions", "2 vs 3")',
      NaN,
    ],
    // A list of empty rows is a matrix with no column (CE-3535).
    [
      'an empty level',
      [[[], []], M],
      'Error("incompatible-dimensions", "0 vs 2")',
      NaN,
    ],
  ];

  it.each(cases)('%s: the interpreter', (_, factors, value) => {
    const ce = new ComputeEngine();
    const names = factors.map((_, i) => `f${i}`);
    factors.forEach((f, i) => {
      ce.declare(names[i], 'list<unknown>');
      ce.assign(names[i], ce.box(toMathJson(f)));
    });
    expect(
      ce
        .box(['Multiply', ...names])
        .evaluate()
        .toString()
    ).toBe(value);
  });

  // The elements of this list are typed `list<matrix<integer^(2x2)> |
  // vector<integer^1>>`. The callback check of `Reduce` refused `Multiply`
  // for them, and `Product(L)` was an `incompatible-type` error
  // (ROADMAP CE-98.2).
  it('Product of a list of ragged lists that hold matrices', () => {
    const ce = new ComputeEngine();
    ce.declare('L', 'list<unknown>');
    ce.assign(
      'L',
      ce.box(
        toMathJson([
          [M, [5]],
          [Q, [2]],
        ])
      )
    );
    const product = ce.box(['Product', 'L']);
    expect(product.toString()).toBe('Reduce(L, "Multiply", 1)');
    expect(product.evaluate().toString()).toBe('[[[2,1],[4,3]],[10]]');
    const map = ce.box(['Map', 'Negate', 'L']);
    expect(map.evaluate().toString()).toBe(
      '[[[[-1,-2],[-3,-4]],[-5]],[[[0,-1],[-1,0]],[-2]]]'
    );
  });
});

/**
 * A compiled `Multiply` fold (`Product`, `Reduce(L, Multiply, 1)`, `Scan`)
 * over elements of several shapes: numbers beside lists, a matrix beside a
 * row, lists whose rows have different lengths. When the elements are all
 * lists (`list<list<number>>`), each step is the run-time product, which
 * multiplies two values as the interpreter does (ROADMAP CE-98.3). When an
 * element can be a number or a list (`list<unknown>`,
 * `list<number | tensor<number>>`, `list<broadcastable<number>>`), the
 * shape of the elements is not settled: the compilation declines with
 * `unsettled-shape`, and the interpreter gives the value (ROADMAP CE-805).
 */
describe('a compiled Multiply fold over elements of several shapes', () => {
  const R: Value = [[1], [2, 3]];
  const S: Value = [[4], [5, 6]];
  // [label, elements, interpreter value, compiled value]
  const cases: Array<[string, Value[], string, unknown]> = [
    ['a number and ragged lists', [2, R, S], '[[8],[20,36]]', [[8], [20, 36]]],
    ['a matrix and a row', [M, [1, 2]], '[5,11]', [5, 11]],
    ['a row and a matrix', [[1, 2], M], '[7,10]', [7, 10]],
    ['a number, a matrix and a row', [3, M, [1, 2]], '[15,33]', [15, 33]],
    [
      'a matrix and a row of the wrong length',
      [M, [1, 2, 3]],
      'Error("incompatible-dimensions", "2 vs 3")',
      NaN,
    ],
    [
      'tensors of rank 3 of different lengths',
      [
        [M, M],
        [Q, Q, Q],
      ],
      'Error("incompatible-dimensions", "2 vs 3")',
      NaN,
    ],
  ];

  function engineWith(elements: Value[]): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('L', 'list<unknown>');
    ce.assign('L', ce.box(toMathJson(elements)));
    return ce;
  }

  it.each(cases)('%s: the interpreter', (_, elements, value) => {
    const ce = engineWith(elements);
    expect(ce.box(['Product', 'L']).evaluate().toString()).toBe(value);
  });

  // The value assigned to `L` gives the type of the elements: a number
  // beside lists is not a settled shape, and the fold declines.
  it.each(cases.filter(([, elements]) => !elements.every(Array.isArray)))(
    '%s: compiled Product, Reduce and Scan',
    (_, elements) => {
      const ce = engineWith(elements);
      for (const expr of [
        ['Product', 'L'],
        ['Reduce', 'L', 'Multiply', 1],
        ['Last', ['Scan', 'L', 'Multiply', 1]],
      ] as MathJsonExpression[]) {
        const r = compile(ce.box(expr), { to: 'javascript' });
        expect(r.success).toBe(false);
      }
    }
  );

  it('a compiled Product of an input whose elements may be numbers or lists declines', () => {
    for (const type of [
      'list<unknown>',
      'list<number | tensor<number>>',
      'list<broadcastable<number>>',
    ]) {
      const ce = new ComputeEngine();
      ce.declare('L', type);
      const r = compile(ce.box(['Product', 'L']), { to: 'javascript' });
      expect(r.success).toBe(false);
      expect(r.diagnostic?.code).toBe('unsettled-shape');
    }
  });

  it('a sum over elements of unsettled shape declines', () => {
    const ce = new ComputeEngine();
    ce.declare('L', 'list<number | tensor<number>>');
    const r = compile(ce.box(['Sum', 'L']), { to: 'javascript' });
    expect(r.success).toBe(false);
    expect(r.diagnostic?.code).toBe('unsettled-shape');
  });
});

// A lazy collection of vectors or matrices (`Scan`, `Reverse`) is the tensor
// that its elements make, as the `List` of the same elements is (ROADMAP
// CE-390). The interpreter read it as a plain collection and paired its
// elements with the rows of a matrix beside it.
describe('a lazy collection of vectors or matrices', () => {
  const MATRICES = [
    ['List', ['List', 1, 2], ['List', 3, 4]],
    ['List', ['List', 1, 0], ['List', 0, 1]],
  ];
  const VECTORS = [
    ['List', 1, 2],
    ['List', 3, 4],
  ];
  /** The interpreter's value of `expr` with `L: type := ['List',
   * ...elements]` and `M := [[0, 1], [1, 0]]`. */
  function evaluate(type: string, elements: unknown[], expr: unknown): string {
    const ce = new ComputeEngine();
    ce.declare('L', type);
    ce.declare('M', 'matrix<number>');
    ce.assign('L', ce.box(['List', ...elements] as MathJsonExpression));
    ce.assign('M', ce.box(['List', ['List', 0, 1], ['List', 1, 0]]));
    return ce
      .box(expr as MathJsonExpression)
      .evaluate()
      .toString();
  }

  it('a Scan of vectors times a matrix is the matrix product', () => {
    // Scan(L, Add, 0) is [[1, 2], [4, 6]].
    expect(
      evaluate('list<vector<number>>', VECTORS, [
        'Multiply',
        ['Scan', 'L', 'Add', 0],
        'M',
      ])
    ).toBe('[[2,1],[6,4]]');
  });

  it('a Reverse of vectors times a matrix is the matrix product', () => {
    expect(
      evaluate('list<vector<number>>', VECTORS, [
        'Multiply',
        ['Reverse', 'L'],
        'M',
      ])
    ).toBe('[[4,3],[2,1]]');
  });

  it('a Scan of matrices beside a matrix stays unevaluated', () => {
    // A tensor of rank 3 beside a matrix, as for the list literal
    // [[[1, 2], [3, 4]], [[2, 2], [3, 5]]].
    const scan = evaluate('list<matrix<number>>', MATRICES, [
      'Multiply',
      ['Scan', 'L', 'Add', 0],
      'M',
    ]);
    const literal = evaluate('list<matrix<number>>', MATRICES, [
      'Multiply',
      [
        'List',
        ['List', ['List', 1, 2], ['List', 3, 4]],
        ['List', ['List', 2, 2], ['List', 3, 5]],
      ],
      'M',
    ]);
    expect(scan).toMatch(/\*/);
    expect(literal).toMatch(/\*/);
  });

  // `Map(Reverse, L)` is typed `list<vector>`: the generic signature of
  // `Reverse` is instantiated on the rows of `L`, as for the lambda
  // spelling `x ↦ Reverse(x)` (user decision 2026-10-25, ROADMAP CE-45.2).
  // Its rows are `Reverse` views. Beside a matrix whose shape is known, the
  // values decide, and a nested lazy row is read as a list. The product of
  // two such Maps is the matrix product, as `Multiply(L, L)` is. It was the
  // product of each entry while `Map(Reverse, L)` was typed
  // `list<unknown>`.
  it('a Map whose values are a matrix', () => {
    expect(
      evaluate('list<vector<number>>', VECTORS, [
        'Multiply',
        ['Map', 'Reverse', 'L'],
        'M',
      ])
    ).toBe('[[1,2],[3,4]]');
    expect(
      evaluate('list<vector<number>>', VECTORS, [
        'Multiply',
        ['Map', 'Reverse', 'L'],
        ['Map', 'Reverse', 'L'],
      ])
    ).toBe('[[8,5],[20,13]]');
  });

  it('two Maps whose values are vectors stay the product of each entry', () => {
    const double = ['Function', ['Multiply', 2, 'x'], 'x'];
    expect(
      evaluate(
        'list<number>',
        [1, 2],
        ['Multiply', ['Map', double, 'L'], ['Map', double, 'L']]
      )
    ).toBe('[4,16]');
  });

  // A point is a cell: a lazy list of points beside a matrix scales the
  // matrix by each point, as the list literal of the same points does.
  it('a Reverse of points beside a matrix keeps the points', () => {
    const ce = new ComputeEngine();
    ce.declare('L', 'list<any>');
    ce.declare('M', 'matrix<number>');
    ce.assign('L', ce.box(['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]));
    ce.assign('M', ce.box(['List', ['List', 0, 1], ['List', 1, 0]]));
    expect(
      ce
        .box(['Multiply', ['Reverse', 'L'], 'M'])
        .evaluate()
        .toString()
    ).toBe('[[(0, 0),(3, 4)],[(1, 2),(0, 0)]]');
    expect(
      ce
        .box(['Multiply', ['Reverse', 'L'], ['Reverse', 'L']])
        .evaluate()
        .toString()
    ).toMatch(/no-product-between-points/);
  });

  it('two Scans of matrices multiply each pair of matrices', () => {
    expect(
      evaluate('list<matrix<number>>', MATRICES, [
        'Multiply',
        ['Scan', 'L', 'Add', 0],
        ['Scan', 'L', 'Add', 0],
      ])
    ).toBe('[[[7,10],[15,22]],[[10,14],[21,31]]]');
  });

  // A list literal whose rows are lazy collections (`Reverse`, `Range`) is
  // the matrix of its rows, also when a symbol holds it (CE-3342). It was
  // the product of each entry.
  it('a list of Reverse or Range rows is a matrix', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'A',
      ce.box(['List', ['Reverse', ['List', 2, 1]], ['Reverse', ['List', 4, 3]]])
    );
    ce.assign('R', ce.box(['List', ['Range', 1, 2], ['Range', 3, 4]]));
    for (const x of ['A', 'R']) {
      const product = ce.box(['Multiply', x, x]);
      expect(product.evaluate().toString()).toBe('[[7,10],[15,22]]');
      expect(product.N().toString()).toBe('[[7,10],[15,22]]');
      expect(
        ce
          .box(['Multiply', x, ['List', 1, 10]])
          .evaluate()
          .toString()
      ).toBe('[21,43]');
    }
  });
});

// A list literal whose cells are numbers that may be absent has the
// dimensions of its shape (ROADMAP CE-389): `[[2, Missing], [3, 4]]` is a
// `matrix<(integer | missing)^(2x2)>`. It was a
// `list<list<integer | missing>>`, which no declared matrix type admits, and
// the product of two such matrices paired their rows.
describe('a matrix with an absent cell', () => {
  const A: MathJsonExpression = [
    'List',
    ['List', 2, 'Missing'],
    ['List', 3, 4],
  ];
  const I: MathJsonExpression = ['List', ['List', 1, 0], ['List', 0, 1]];

  it('has the dimensions of its shape', () => {
    const ce = new ComputeEngine();
    expect(ce.box(A).type.toString()).toBe('matrix<integer | missing^(2x2)>');
    expect(ce.box(['List', 2, 'Missing']).type.toString()).toBe(
      'list<integer | missing^2>'
    );
  });

  // A declared type cannot name `missing`, and a store accepts a value that
  // holds the marker where the declared type accepts a present value
  // (`docs/ERROR-MODEL.md`, "`Missing` is a result only").
  it('can be assigned to a symbol declared as a matrix of numbers', () => {
    const ce = new ComputeEngine();
    expect(() => ce.declare('W', 'matrix<(number | missing)^(2x2)>')).toThrow(
      /cannot be declared/
    );
    ce.declare('M', 'matrix<number^(2x2)>');
    expect(() => ce.assign('M', ce.box(A))).not.toThrow();
    ce.declare('V', 'vector<number^2>');
    expect(() => ce.assign('V', ce.box(['List', 2, 'Missing']))).not.toThrow();
  });

  it('the matrix product reads an absent cell as NaN; a scalar multiple keeps a Missing cell', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['Multiply', A, I]).evaluate().toString()).toBe(
      '[[NaN,NaN],[3,4]]'
    );
    expect(ce.box(['Multiply', I, A]).evaluate().toString()).toBe(
      '[[2,NaN],[3,NaN]]'
    );
    expect(ce.box(['Multiply', 2, A]).evaluate().toString()).toBe(
      '[[4,"Missing"],[6,8]]'
    );
  });

  it('Determinant, Trace and Inverse read an absent cell as NaN', () => {
    const ce = new ComputeEngine();
    // Before, the literal had no dimensions: Determinant and Inverse were
    // an `incompatible-type` error, and Trace stayed unevaluated.
    expect(ce.box(['Determinant', A]).evaluate().toString()).toBe('NaN');
    // The trace reads the diagonal only.
    expect(ce.box(['Trace', A]).evaluate().toString()).toBe('6');
    expect(ce.box(['Inverse', A]).evaluate().toString()).toContain('NaN');
    // A positional operator keeps the absent cell.
    expect(ce.box(['Transpose', A]).evaluate().toString()).toBe(
      '[[2,3],["Missing",4]]'
    );
    expect(ce.box(['Shape', A]).evaluate().toString()).toBe('(2, 2)');
  });

  // A lazy collection of such rows is read as the matrix of its rows.
  it('a Reverse of rows with an absent cell times a matrix', () => {
    const ce = new ComputeEngine();
    ce.declare('L', 'list<vector<number^2>>');
    ce.declare('M', 'matrix<number>');
    ce.assign('L', ce.box(['List', ['List', 1, 'Missing'], ['List', 3, 4]]));
    ce.assign('M', ce.box(['List', ['List', 0, 1], ['List', 1, 0]]));
    expect(
      ce
        .box(['Multiply', ['Reverse', 'L'], 'M'])
        .evaluate()
        .toString()
    ).toBe('[[4,3],[NaN,NaN]]');
  });

  // A list whose rows are lazy collections, one with an absent cell, is the
  // matrix of its rows, in either order of the rows (CE-3342).
  it('a list of Reverse rows with an absent cell is a matrix', () => {
    const ce = new ComputeEngine();
    const r1: MathJsonExpression = ['Reverse', ['List', 1, 'Missing']];
    const r2: MathJsonExpression = ['Reverse', ['List', 4, 3]];
    ce.assign('A', ce.box(['List', r1, r2]));
    ce.assign('B', ce.box(['List', r2, r1]));
    expect(ce.box(['Multiply', 'A', 'A']).evaluate().toString()).toBe(
      '[[NaN,NaN],[NaN,19]]'
    );
    expect(ce.box(['Multiply', 'B', 'B']).evaluate().toString()).toBe(
      '[[NaN,16],[NaN,NaN]]'
    );
  });

  it('a Range beside it is a vector', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box(['Multiply', A, ['Range', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('[NaN,11]');
  });

  // Points that may be absent are not numbers: such a matrix keeps the
  // tensor reading of the structural operators.
  it('a matrix of points with an absent point can be reshaped', () => {
    const ce = new ComputeEngine();
    const P: MathJsonExpression = [
      'List',
      ['List', ['Tuple', 1, 2], 'Missing'],
      ['List', ['Tuple', 3, 4], ['Tuple', 5, 6]],
    ];
    expect(
      ce
        .box(['Reshape', P, ['Tuple', 4]])
        .evaluate()
        .toString()
    ).toBe('[(1, 2),"Missing",(3, 4),(5, 6)]');
  });

  // A declared input cannot hold an absent cell (a declared type cannot name
  // `missing`), so the compiled code is not checked with one.
  it('the interpreter computes a Product of such matrices', () => {
    const ce = new ComputeEngine();
    ce.declare('P', 'list<matrix<number^(2x2)>>');
    ce.assign('P', ce.box(['List', A, I]));
    expect(ce.box(['Product', 'P']).evaluate().toString()).toBe(
      '[[NaN,NaN],[3,4]]'
    );
  });
});

/**
 * A list of empty rows is a matrix with no column. Its product with vectors
 * and matrices is the matrix product, and two extents that do not agree give
 * the `incompatible-dimensions` error of `MatrixMultiply` (CE-3535). Before,
 * the rows were paired with the elements of a vector.
 */
describe('a matrix with no column', () => {
  it('times a vector of length 2 is an error (the witness of CE-3535)', () => {
    const ce = new ComputeEngine();
    const expr = ce.box([
      'Multiply',
      ['List', ['List'], ['List']],
      ['List', 1, 2],
    ]);
    expect(expr.type.toString()).toBe('error');
    expect(expr.evaluate().toString()).toBe(
      'Error("incompatible-dimensions", "0 vs 2")'
    );
    expect(expr.N().toString()).toBe(
      'Error("incompatible-dimensions", "0 vs 2")'
    );
  });

  const Z: MathJsonExpression = ['List', ['List'], ['List']];
  it.each([
    [
      '[[], []]·[1]',
      [Z, ['List', 1]],
      'Error("incompatible-dimensions", "0 vs 1")',
    ],
    ['[[], []]·[[], []]', [Z, Z], 'Error("incompatible-dimensions", "0 vs 2")'],
    [
      '[[], []]·M',
      [Z, toMathJson(M)],
      'Error("incompatible-dimensions", "0 vs 2")',
    ],
    ['[1, 2]·[[], []]', [['List', 1, 2], Z], '[]'],
    [
      '[1, 2, 3]·[[], []]',
      [['List', 1, 2, 3], Z],
      'Error("incompatible-dimensions", "3 vs 2")',
    ],
    [
      '[[1, 2], [3, 4], [5, 6]]·[[], []]',
      [
        toMathJson([
          [1, 2],
          [3, 4],
          [5, 6],
        ]),
        Z,
      ],
      '[[],[],[]]',
    ],
    ['x·[1, 2]·[[], []]', ['x', ['List', 1, 2], Z], '[]'],
    ['M·M·[[], []]', [toMathJson(M), toMathJson(M), Z], '[[],[]]'],
    [
      '[1, 2]·[[], []]·[3, 4]',
      [['List', 1, 2], Z, ['List', 3, 4]],
      'Error("incompatible-dimensions", "0 vs 2")',
    ],
    [
      'M·[1, 2, 3]·[[], []]',
      [toMathJson(M), ['List', 1, 2, 3], Z],
      'Error("incompatible-dimensions", "2 vs 3")',
    ],
  ] as [string, MathJsonExpression[], string][])('%s', (_, factors, value) => {
    const ce = new ComputeEngine();
    const expr = ce.box(['Multiply', ...factors]);
    expect(expr.evaluate().toString()).toBe(value);
    expect(expr.N().toString()).toBe(value);
    // The static type holds the value.
    const v = expr.evaluate();
    if (value.startsWith('Error')) expect(expr.type.toString()).toBe('error');
    else expect(v.type.matches(expr.type)).toBe(true);
  });

  // A `Range` beside a matrix with no column is a vector, as beside any
  // matrix.
  it.each([
    [[Z, ['Range', 1, 2]], 'Error("incompatible-dimensions", "0 vs 2")'],
    [[['Range', 1, 2], Z], '[]'],
  ] as [MathJsonExpression[], string][])('a Range: %j', (factors, value) => {
    const ce = new ComputeEngine();
    const expr = ce.box(['Multiply', ...factors]);
    expect(expr.evaluate().toString()).toBe(value);
    expect(expr.N().toString()).toBe(value);
  });

  // A lazy collection whose elements have no known type is read as a list
  // beside a matrix with no column, as beside any matrix.
  it('a lazy collection of rows of unknown type', () => {
    const ce = new ComputeEngine();
    ce.declare('L', 'list<unknown>');
    ce.assign('L', ce.box(toMathJson(M)));
    const rows: MathJsonExpression = ['Map', 'Reverse', 'L'];
    expect(ce.box(['Multiply', Z, rows]).evaluate().toString()).toBe(
      'Error("incompatible-dimensions", "0 vs 2")'
    );
    expect(ce.box(['Multiply', rows, Z]).evaluate().toString()).toBe('[[],[]]');
  });

  // A list of points does not pack as a tensor: it is broadcast, and each
  // point is paired with an empty row, as before.
  it.each([
    [Z, ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]],
    [['List', ['Tuple', 1, 2], ['Tuple', 3, 4]], Z],
  ] as MathJsonExpression[][])('a list of points: %j', (a, b) => {
    const ce = new ComputeEngine();
    const expr = ce.box(['Multiply', a, b]);
    const v = expr.evaluate();
    expect(v.toString()).toBe('[[],[]]');
    expect(v.type.matches(expr.type)).toBe(true);
  });
});

// With a parameter `x` that has no declared type, `[[x, 1], [2, 3]]` is a
// matrix when the argument is a number, and a list of lists that is not a
// matrix when the argument is a list. Neither `simplify()` nor `evaluate()`
// may choose before the cell has a value.
describe('a matrix with a cell of unknown type (CE-4337)', () => {
  const X: MathJsonExpression = ['List', ['List', 'x', 1], ['List', 2, 3]];
  const F: MathJsonExpression = ['List', ['List', 5, 1], ['List', 2, 3]];

  it('the witness: simplify() of an applied function literal', () => {
    const ce = new ComputeEngine();
    const m = ['List', ['List', 'x', 1], ['List', 2, 3]] as const;
    const e = ce.box(['Apply', ['Function', ['Multiply', m, m], 'x'], 7]);
    expect(e.evaluate().toString()).toBe('[[51,10],[20,11]]');
    expect(e.simplify().evaluate().toString()).toBe('[[51,10],[20,11]]');
  });

  it.each([
    ['two matrices', ['Multiply', X, F], '[[37,10],[16,11]]'],
    ['the other order', ['Multiply', F, X], '[[37,8],[20,11]]'],
    ['three factors', ['Multiply', X, X, X], '[[377,81],[162,53]]'],
    ['a number factor', ['Multiply', 3, X, X], '[[153,30],[60,33]]'],
    ['a quotient', ['Divide', ['Multiply', X, X], 2], '[[51/2,5],[10,11/2]]'],
    ['a vector', ['Multiply', X, ['List', 5, 6]], '[41,28]'],
    ['a vector first', ['Multiply', ['List', 5, 6], X], '[47,23]'],
    ['a Range', ['Multiply', X, ['Range', 1, 2]], '[9,8]'],
    [
      'rank 3',
      ['Multiply', ['List', X, X], ['List', X, X]],
      '[[[51,10],[20,11]],[[51,10],[20,11]]]',
    ],
    [
      'a sum of products',
      ['Add', ['Multiply', X, X], ['Multiply', X, X]],
      '[[102,20],[40,22]]',
    ],
    ['a sum factor', ['Multiply', ['Add', X, X], X], '[[102,20],[40,22]]'],
    ['a square', ['Power', X, 2], '[[51,10],[20,11]]'],
    ['a cube', ['Power', X, 3], '[[377,81],[162,53]]'],
    ['the power 0', ['Power', X, 0], '[[1,0],[0,1]]'],
    ['an inverse', ['Power', X, -1], '[[3/19,-1/19],[-2/19,7/19]]'],
    ['two vectors', ['Multiply', ['List', 'x', 2], ['List', 5, 6]], '[35,12]'],
  ] as [string, MathJsonExpression, string][])(
    '%s: a number argument',
    (_name, body, value) => {
      const ce = new ComputeEngine();
      const e = ce.box(['Apply', ['Function', body, 'x'], 7]);
      expect(e.evaluate().toString()).toBe(value);
      expect(e.simplify().evaluate().toString()).toBe(value);
    }
  );

  it.each([
    ['a product', ['Multiply', X, X]],
    ['a square', ['Power', X, 2]],
  ] as [string, MathJsonExpression][])(
    '%s: a list argument applies to each entry',
    (_name, body) => {
      const ce = new ComputeEngine();
      const e = ce.box(['Apply', ['Function', body, 'x'], ['List', 1, 2]]);
      expect(e.evaluate().toString()).toBe('[[[1,4],1],[4,9]]');
      expect(e.simplify().evaluate().toString()).toBe('[[[1,4],1],[4,9]]');
    }
  );

  it.each([
    ['a product', ['Multiply', X, X]],
    ['a square', ['Power', X, 2]],
  ] as [string, MathJsonExpression][])(
    '%s of a symbol declared `any` waits for its value',
    (_name, body) => {
      const ce = new ComputeEngine();
      ce.declare('x', 'any');
      const e = ce.box(body);
      const early = [e.evaluate(), e.N(), e.simplify()];
      ce.assign('x', 7);
      for (const v of [e, ...early])
        expect(v.evaluate().toString()).toBe('[[51,10],[20,11]]');
    }
  );

  it.each(['real', 'any', 'integer'])(
    'a power with an exponent declared `%s` waits for both values',
    (type) => {
      const ce = new ComputeEngine();
      ce.declare('x', 'any');
      ce.declare('r', type);
      const e = ce.box(['Power', X, 'r']);
      const early = [e.evaluate(), e.N()];
      ce.assign('x', 7);
      ce.assign('r', 2);
      for (const v of [e, ...early])
        expect(v.evaluate().toString()).toBe('[[51,10],[20,11]]');
    }
  );

  it('a cell declared with a union that has a string arm waits', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'number | list<number> | string');
    const early = [['Power', X, 2] as const, ['Multiply', X, X] as const].map(
      (body) => ce.box(body).evaluate()
    );
    ce.assign('x', 7);
    for (const v of early)
      expect(v.evaluate().toString()).toBe('[[51,10],[20,11]]');
  });

  // These lists are not a matrix for any value of `x`, so the operation
  // applies to each entry at once.
  const RAGGED: MathJsonExpression = ['List', ['List', 'x', 1], ['List', 2]];
  const MIXED: MathJsonExpression = ['List', ['List', 'x', 1], 2];
  it.each([
    [['Power', RAGGED, 2], '[[x^2,1],[4]]'],
    [['Multiply', RAGGED, RAGGED], '[[x^2,1],[4]]'],
    [['Power', MIXED, 2], '[[x^2,1],4]'],
    [['Multiply', MIXED, F], '[[5x,1],[4,6]]'],
    [
      [
        'Multiply',
        ['List', ['List', 'x', 1], ['List', ['List', 2, 3], ['List', 4, 5]]],
        ['List', 5, 6],
      ],
      '[[5x,5],[[12,18],[24,30]]]',
    ],
    [
      ['Power', ['List', ['List', 'x', 'Missing'], ['List', 2, 3]], 2],
      '[[x^2,"Missing"],[4,9]]',
    ],
  ] as [MathJsonExpression, string][])(
    'a list that cannot be a matrix: %j',
    (body, value) => {
      const ce = new ComputeEngine();
      ce.declare('x', 'any');
      expect(ce.box(body).evaluate().toString()).toBe(value);
    }
  );

  // The parameter is a whole row.
  it.each([
    [['Multiply', ['List', 'x', 'v'], F], '[[9,7],[23,15]]'],
    [['Multiply', F, ['List', 'x', 'v']], '[[8,14],[11,16]]'],
    [['Power', ['List', 'x', ['List', 3, 4]], 2], '[[7,10],[15,22]]'],
    [['Power', ['List', 'x', 'v'], 2], '[[7,10],[15,22]]'],
  ] as [MathJsonExpression, string][])(
    'an untyped row: %j',
    (body, expected) => {
      const ce = new ComputeEngine();
      ce.declare('v', 'list<number>');
      ce.assign('v', ce.box(['List', 3, 4]));
      const param = ['Typed', 'x', "'any'"] as const;
      const e = ce.box(['Apply', ['Function', body, param], ['List', 1, 2]]);
      expect(e.evaluate().toString()).toBe(expected);
      expect(e.simplify().evaluate().toString()).toBe(expected);
    }
  );

  it('a power waits for each row that has no value', () => {
    const ce = new ComputeEngine();
    ce.declare('p', 'any');
    ce.declare('q', 'any');
    const early = ce.box(['Power', ['List', 'p', 'q'], 2]).evaluate();
    // An element that is a number excludes a matrix.
    expect(
      ce
        .box(['Power', ['List', 'p', 1], 2])
        .evaluate()
        .toString()
    ).toBe('[p^2,1]');
    ce.declare('n', 'number | string');
    expect(
      ce
        .box(['Power', ['List', 'n', 'n'], 2])
        .evaluate()
        .toString()
    ).toBe('[n^2,n^2]');
    ce.assign('p', ce.box(['List', 1, 2]));
    ce.assign('q', ce.box(['List', 3, 4]));
    expect(early.evaluate().toString()).toBe('[[7,10],[15,22]]');
  });

  it('a row declared with a union that has a list arm waits', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'any');
    ce.declare('r', 'list<number> | string');
    const m = ['List', ['List', 'x', 1], 'r'] as const;
    const early = [['Power', m, 2] as const, ['Multiply', m, F] as const].map(
      (body) => ce.box(body).evaluate()
    );
    ce.assign('x', 7);
    ce.assign('r', ce.box(['List', 2, 3]));
    expect(early.map((v) => v.evaluate().toString())).toEqual([
      '[[51,10],[20,11]]',
      '[[37,10],[16,11]]',
    ]);
  });

  it('the power of a list of symbols with no declaration is computed', () => {
    const ce = new ComputeEngine();
    const f = ['Function', ['Power', ['List', 'x', 'y'], 2], 'x', 'y'] as const;
    const e = ce.box(['Apply', f, 'a', 'b']);
    expect(e.evaluate().toString()).toBe('[a^2,b^2]');
  });

  it('a row of a ragged list that a list argument makes a matrix', () => {
    const ce = new ComputeEngine();
    const m = ['List', ['List', 'x', 'x'], ['List', 2, 3, 4]] as const;
    const e = ce.box([
      'Apply',
      ['Function', ['Multiply', m, m], 'x'],
      ['List', 1, 2],
    ]);
    expect(e.evaluate().toString()).toBe('[[[3,6],[3,6]],[4,9,16]]');
    expect(e.simplify().evaluate().toString()).toBe('[[[3,6],[3,6]],[4,9,16]]');
  });

  it('N() rounds the factors of a product that waits for a value', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'any');
    const v = ce.box(['Multiply', 'Pi', X, F]).N();
    expect(v.has('Pi')).toBe(false);
    expect(v.operator).toBe('Multiply');
  });

  it('a power of a matrix that is not square is an error', () => {
    const ce = new ComputeEngine();
    const m = ['List', ['List', 'x', 1, 2], ['List', 2, 3, 4]] as const;
    const e = ce.box(['Apply', ['Function', ['Power', m, 2], 'x'], 7]);
    expect(e.evaluate().toString()).toMatch(/expected-square-matrix/);
  });

  it('a row that a list argument makes a matrix has the matrix power', () => {
    const ce = new ComputeEngine();
    const m = ['List', ['List', 'x', 'x'], ['List', 2, 3]] as const;
    const e = ce.box([
      'Apply',
      ['Function', ['Power', m, 2], 'x'],
      ['List', 1, 2],
    ]);
    expect(e.evaluate().toString()).toBe('[[[3,6],[3,6]],[4,9]]');
  });

  it('evaluateAsync() of a power agrees with evaluate()', async () => {
    const ce = new ComputeEngine();
    const e = ce.box(['Apply', ['Function', ['Power', X, 2], 'x'], 7]);
    expect((await e.evaluateAsync()).toString()).toBe('[[51,10],[20,11]]');
  });
});

describe('a matrix whose rows are variables (CE-4683)', () => {
  const M: MathJsonExpression = ['List', ['List', 5, 1], ['List', 2, 3]];
  const VV: MathJsonExpression = ['List', 'v', 'v'];
  const V: MathJsonExpression = ['List', 3, 4];

  it('simplify() keeps the matrix product: the program of the issue', () => {
    const ce = new ComputeEngine();
    ce.assign('v', ce.box(['List', 3, 4]));
    const e = ce.box([
      'Multiply',
      ['List', 'v', 'v'],
      ['List', ['List', 5, 1], ['List', 2, 3]],
    ]);
    expect(e.evaluate().toString()).toBe('[[23,15],[23,15]]');
    expect(e.simplify().evaluate().toString()).toBe('[[23,15],[23,15]]');
    // The simplified product follows a later value of the variable.
    const s = e.simplify();
    ce.assign('v', ce.box(['List', 1, 2]));
    expect(s.evaluate().toString()).toBe('[[9,7],[9,7]]');
  });

  const CASES: [MathJsonExpression, string][] = [
    [['Multiply', VV, M], '[[23,15],[23,15]]'],
    [['Multiply', M, VV], '[[18,24],[15,20]]'],
    [['Multiply', VV, VV], '[[21,28],[21,28]]'],
    [['Multiply', VV, ['List', 5, 6]], '[39,39]'],
    [['Multiply', ['List', 5, 6], VV], '[33,44]'],
    [['Multiply', VV, ['Range', 1, 2]], '[11,11]'],
    [['Multiply', ['List', 'v', ['List', 1, 2]], M], '[[23,15],[9,7]]'],
    [['Multiply', ['List', ['List', 1, 2], 'v'], M], '[[9,7],[23,15]]'],
    [
      ['Multiply', ['List', ['Multiply', 2, 'v'], ['Add', 'v', 1]], M],
      '[[46,30],[30,19]]',
    ],
    [['Multiply', VV, M, M], '[[145,68],[145,68]]'],
    // Tensors of rank 3: the matrix product of each pair of matrices.
    [
      ['Multiply', ['List', VV, VV], ['List', VV, VV]],
      '[[[21,28],[21,28]],[[21,28],[21,28]]]',
    ],
    // An element that is not a row: the product of each entry.
    [['Multiply', ['List', 'v', 7], M], '[[15,4],[14,21]]'],
    [['Power', VV, 2], '[[21,28],[21,28]]'],
  ];

  describe.each([undefined, 'list<number>', 'vector<2>', 'list'])(
    'v declared %s',
    (type) => {
      it.each(CASES)('%j', (body, expected) => {
        const ce = new ComputeEngine();
        if (type !== undefined) ce.declare('v', type);
        ce.assign('v', ce.box(V));
        const e = ce.box(body);
        expect(e.evaluate().toString()).toBe(expected);
        expect(e.simplify().evaluate().toString()).toBe(expected);
      });
    }
  );

  it.each(CASES)('evaluated before v has a value: %j', (body, expected) => {
    const ce = new ComputeEngine();
    ce.declare('v', 'list<number>');
    const e = ce.box(body);
    const early = [e.evaluate(), e.simplify(), e.N()];
    ce.assign('v', ce.box(V));
    for (const x of early) expect(x.evaluate().toString()).toBe(expected);
  });

  it('rows written with different lengths: each entry is computed', () => {
    const ce = new ComputeEngine();
    ce.declare('v', 'list<number>');
    const ragged = ['List', ['List', 1, 2], ['List', 3], 'v'] as const;
    const product = ce.box(['Multiply', ragged, ['List', 2, 3, 4]]).evaluate();
    expect(product.toString()).toBe('[[2,4],[9],4v]');
    const power = ce.box(['Power', ragged, 2]).evaluate();
    expect(power.toString()).toBe('[[1,4],[9],v^2]');
  });

  it('endless rows are values: each entry is computed', () => {
    const ce = new ComputeEngine();
    ce.declare('v', 'list<number>');
    const N: MathJsonExpression = ['Range', 1, 'PositiveInfinity'];
    const at = (x: MathJsonExpression) =>
      ce.box(['At', x, 1, 2]).evaluate().toString();
    expect(at(['Multiply', ['List', N, N], ['List', 5, 6]])).toBe('10');
    expect(at(['Multiply', ['List', N, 'v'], ['List', 5, 6]])).toBe('10');
    expect(at(['Power', ['List', N, N], 2])).toBe('4');
  });

  it('rows read from a matrix', () => {
    const ce = new ComputeEngine();
    ce.assign('m', ce.box(M));
    const e = ce.box(['Multiply', ['List', ['At', 'm', 2], ['At', 'm', 1]], M]);
    expect(e.evaluate().toString()).toBe('[[16,11],[27,8]]');
    expect(e.simplify().evaluate().toString()).toBe('[[16,11],[27,8]]');
  });

  it('a row that is a parameter', () => {
    const ce = new ComputeEngine();
    const product = ['Multiply', ['List', 'r', 'r'], M] as const;
    const e = ce.box([
      'Apply',
      ['Function', product, ['Typed', 'r', "'list<number>'"]],
      V,
    ]);
    expect(e.simplify().evaluate().toString()).toBe('[[23,15],[23,15]]');
  });

  it('an untyped row beside a list, in each factor', () => {
    const ce = new ComputeEngine();
    const m = ['List', 'x', ['List', 3, 4]] as const;
    const e = ce.box([
      'Apply',
      ['Function', ['Multiply', m, m], ['Typed', 'x', "'any'"]],
      ['List', 1, 2],
    ]);
    expect(e.evaluate().toString()).toBe('[[7,10],[15,22]]');
    expect(e.simplify().evaluate().toString()).toBe('[[7,10],[15,22]]');
  });

  it('the product with a list of numbers held by variables is computed', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 3);
    ce.assign('b', 4);
    const e = ce.box(['Multiply', ['List', 'a', 'b'], ['List', 5, 6]]);
    expect(e.simplify().toString()).toBe('[5a,6b]');
  });

  it('a list of lists of points is multiplied entry by entry', () => {
    const ce = new ComputeEngine();
    ce.declare('p', 'list<tuple<number, number>>');
    const e = ce.box(['Multiply', ['List', 'p', 'p'], M]);
    expect(e.simplify().toString()).toBe('[p * [5,1],p * [2,3]]');
  });
});

describe('a factor whose elements cannot be read yet (CE-4841)', () => {
  const M: MathJsonExpression = ['List', ['List', 5, 1], ['List', 2, 3]];
  const V: MathJsonExpression = ['List', 5, 6];
  const V3: MathJsonExpression = ['List', 3, 4, 9];
  const W3: MathJsonExpression = [
    'List',
    ['List', 1, 2],
    ['List', 3, 4],
    ['List', 7, 8],
  ];
  const T: MathJsonExpression = ['Take', 'v', 2];
  const TT: MathJsonExpression = ['List', T, T];
  const UNTIL_N: MathJsonExpression = [
    'Function',
    ['LessEqual', 'x', 'n'],
    'x',
  ];

  it('the product evaluated before the list has a value', () => {
    const ce = new ComputeEngine();
    ce.declare('v', 'list<number>');
    const e = ce.box([
      'Multiply',
      ['List', ['List', 5, 1], ['List', 2, 3]],
      ['Take', 'v', 2],
    ]);
    const early = e.evaluate();
    ce.assign('v', ce.box(['List', 3, 4, 9]));
    expect(e.evaluate().toString()).toBe('[19,18]');
    expect(early.evaluate().toString()).toBe('[19,18]');
  });

  it('simplify() of the product of a matrix whose rows are such lists', () => {
    const ce = new ComputeEngine();
    ce.assign('v', ce.box(['List', 3, 4, 9]));
    const e = ce.box([
      'Multiply',
      ['List', ['Take', 'v', 2], ['Take', 'v', 2]],
      ['List', 5, 6],
    ]);
    expect(e.evaluate().toString()).toBe('[39,39]');
    expect(e.simplify().evaluate().toString()).toBe('[39,39]');
  });

  /** An engine where `v`, `w`, `u`, `n` are declared, and a function that
   * gives them, and the undeclared `q`, a value. */
  function engine(): [ComputeEngine, () => void] {
    const ce = new ComputeEngine();
    ce.declare('v', 'list<number>');
    ce.declare('w', 'list<list<number>>');
    ce.declare('u', 'list');
    ce.declare('n', 'integer');
    ce.declare('g', '(number) -> list<number>');
    return [
      ce,
      () => {
        ce.assign('v', ce.box(V3));
        for (const name of ['w', 'u', 'q']) ce.assign(name, ce.box(W3));
        ce.assign('n', 2);
        ce.assign('g', ce.box(['Function', V3, 'x']));
      },
    ];
  }

  const CASES: [MathJsonExpression, string][] = [
    [['Multiply', T, M], '[23,15]'],
    [['Multiply', M, ['Take', ['Cycle', 'v'], 2]], '[19,18]'],
    [['Multiply', M, ['Slice', 'v', 1, 2]], '[19,18]'],
    [['Multiply', M, ['Reverse', T]], '[23,17]'],
    [['Multiply', M, ['Take', ['Sort', 'v'], 2]], '[19,18]'],
    [['Multiply', 2, M, T], '[38,36]'],
    [['Multiply', M, M, T], '[113,92]'],
    [['Add', ['Multiply', M, T], V], '[24,24]'],
    [
      ['Multiply', M, ['Take', 'v', 3]],
      'Error("incompatible-dimensions", "2 vs 3")',
    ],
    // The length is not known either.
    [['Multiply', M, ['Take', 'v', 'n']], '[19,18]'],
    [['Multiply', M, ['Drop', 'v', 1]], '[29,35]'],
    [['Multiply', M, ['Range', 1, 'n']], '[7,8]'],
    [
      ['Multiply', M, ['Filter', 'v', ['Function', ['Less', 'x', 5], 'x']]],
      '[19,18]',
    ],
    // The list has a value, and the condition waits for a symbol.
    [['Multiply', M, ['Filter', ['List', 1, 2, 3], UNTIL_N]], '[7,8]'],
    [['Multiply', M, ['TakeWhile', ['List', 1, 2, 3], UNTIL_N]], '[7,8]'],
    [
      [
        'Power',
        ['List', ['Filter', ['List', 1, 2, 3], UNTIL_N], ['List', 1, 2]],
        2,
      ],
      '[[3,6],[3,6]]',
    ],
    // A function declared without a body.
    [['Multiply', M, ['Take', ['g', 1], 2]], '[19,18]'],
    // Rows.
    [['Multiply', TT, V], '[39,39]'],
    [['Multiply', V, TT], '[33,44]'],
    [['Multiply', TT, TT], '[[21,28],[21,28]]'],
    [['Multiply', ['List', T, ['List', 1, 2]], V], '[39,17]'],
    [['Multiply', ['List', ['List', 1, 2], T], V], '[17,39]'],
    [['Multiply', ['Reverse', TT], V], '[39,39]'],
    [['Power', TT, 2], '[[21,28],[21,28]]'],
    [['Power', ['List', ['List', 1, 2], T], 2], '[[7,10],[15,22]]'],
    [['Power', ['Reverse', TT], 2], '[[21,28],[21,28]]'],
    // The elements are rows, or can be rows.
    [['Multiply', ['Take', 'w', 2], V], '[17,39]'],
    [['Multiply', M, ['Take', 'w', 2]], '[[8,14],[11,16]]'],
    [['Multiply', ['Take', 'u', 2], V], '[17,39]'],
    [['Multiply', ['Take', 'u', 2], ['Take', 'u', 2]], '[[7,10],[15,22]]'],
    [['Multiply', ['Take', 'q', 2], V], '[17,39]'],
    [['Power', ['Take', 'w', 2], 2], '[[7,10],[15,22]]'],
    [['Power', ['Take', 'u', 2], 2], '[[7,10],[15,22]]'],
    // Not a matrix, whatever the values: the product of each entry.
    [['Multiply', ['List', T, 1], V], '[[15,20],6]'],
    [['Multiply', V, T], '[15,24]'],
    [['Power', TT, { num: '2.0' }], '[[9,16],[9,16]]'],
  ];

  it.each(CASES)('evaluated before the variables have values: %j', (x, y) => {
    const [ce, assign] = engine();
    const e = ce.box(x);
    const early = [e.evaluate(), e.simplify(), e.N()];
    assign();
    expect(e.evaluate().toString()).toBe(y);
    expect(e.simplify().evaluate().toString()).toBe(y);
    for (const r of early) expect(r.evaluate().toString()).toBe(y);
  });

  it('evaluateAsync() keeps the product too', async () => {
    const [ce, assign] = engine();
    const early = await ce.box(['Multiply', M, T]).evaluateAsync();
    const power = await ce.box(['Power', TT, 2]).evaluateAsync();
    assign();
    expect(early.evaluate().toString()).toBe('[19,18]');
    expect(power.evaluate().toString()).toBe('[[21,28],[21,28]]');
  });

  it.each([
    ['Take', 'v', 2],
    ['Take', ['g', 1], 2],
    ['Filter', V3, ['Function', ['Less', 'z', ['Add', 'n', 3]], 'z']],
    ['TakeWhile', V3, ['Function', ['Less', 'z', ['Add', 'n', 3]], 'z']],
  ])('the power kept as written has the values of its cells: %j', (...row) => {
    const [ce, assign] = engine();
    ce.assign('x', 5);
    const early = ce
      .box(['Power', ['List', row as MathJsonExpression, ['List', 'x', 1]], 2])
      .evaluate();
    ce.assign('x', 100);
    assign();
    expect(early.evaluate().toString()).toBe('[[29,16],[20,21]]');
  });

  it('evaluateAsync() of the power gives the value of an asynchronous cell', async () => {
    const [ce, assign] = engine();
    ce.declare('later', {
      signature: '(number) -> number',
      evaluateAsync: async ([x]) => x,
    });
    const row = [
      'TakeWhile',
      V3,
      ['Function', ['Less', 'z', ['Add', 'n', 3]], 'z'],
    ];
    const early = await ce
      .box([
        'Power',
        ['List', row as MathJsonExpression, ['List', ['later', 5], 1]],
        2,
      ])
      .evaluateAsync();
    assign();
    expect(early.evaluate().toString()).toBe('[[29,16],[20,21]]');
  });

  it('the power of a lazy collection of unknown elements reads no element', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('k', {
      signature: '(number) -> any',
      evaluate: ([x]) => {
        calls += 1;
        return x;
      },
    });
    const e = ce.box([
      'Power',
      ['Map', ['Function', ['k', 'x'], 'x'], ['Range', 1, 20000]],
      2,
    ]);
    expect(e.evaluate().operator).toBe('Map');
    expect(calls).toBeLessThan(10);
  });

  it('a list that is not a matrix is multiplied entry by entry at once', () => {
    const [ce] = engine();
    const early = (x: MathJsonExpression) => ce.box(x).evaluate().toString();
    expect(early(['Multiply', ['List', T, 1], V])).toBe(
      '[Map((_) => 5 * _, Take(v, 2)),6]'
    );
    expect(early(['Multiply', V, T])).toBe(
      'Map((_1, _2) => _1 * _2, [5,6], Take(v, 2))'
    );
  });
});

describe('a list of parameters that may be rows (CE-4681)', () => {
  const M: MathJsonExpression = ['List', ['List', 5, 1], ['List', 2, 3]];
  const XY: MathJsonExpression = ['List', 'x', 'y'];
  const XX: MathJsonExpression = ['List', 'x', 'x'];
  const V: MathJsonExpression = ['List', 5, 6];
  const ROWS: MathJsonExpression[] = [
    ['List', 7, 1],
    ['List', 2, 3],
  ];

  it('simplify() keeps the matrix product: the program of the issue', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Apply',
      ['Function', ['Multiply', ['List', 'x', 'y'], ['List', 5, 6]], 'x', 'y'],
      ['List', 7, 1],
      ['List', 2, 3],
    ]);
    expect(e.evaluate().toString()).toBe('[41,28]');
    expect(e.simplify().evaluate().toString()).toBe('[41,28]');
  });

  it('a power: the program of the issue', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Apply',
      ['Function', ['Power', ['List', 'x', 'x'], 2], 'x'],
      ['List', 1, 2],
    ]);
    expect(e.evaluate().toString()).toBe('[[3,6],[3,6]]');
    expect(e.simplify().evaluate().toString()).toBe('[[3,6],[3,6]]');
  });

  const CASES: [MathJsonExpression, MathJsonExpression[], string][] = [
    [['Multiply', XY, M], ROWS, '[[37,10],[16,11]]'],
    [['Multiply', M, XY], ROWS, '[[37,8],[20,11]]'],
    [
      ['Multiply', ['List', 'x', ['List', 2, 3]], M],
      [ROWS[0], 0],
      '[[37,10],[16,11]]',
    ],
    [['Multiply', V, XY], ROWS, '[47,23]'],
    [['Multiply', XX, XX], [['List', 1, 2], 0], '[[3,6],[3,6]]'],
    [['Multiply', XY, ['Range', 1, 2]], ROWS, '[9,8]'],
    [['Divide', ['Multiply', XY, V], 2], ROWS, '[41/2,14]'],
    // The cells are computed from the parameters.
    [
      ['Multiply', ['List', ['Multiply', 2, 'x'], ['Add', 'y', 1]], V],
      ROWS,
      '[82,39]',
    ],
    [['Power', XX, 'y'], [['List', 1, 2], 2], '[[3,6],[3,6]]'],
    // Another use of the parameter types it as a number.
    [
      [
        'Add',
        ['Multiply', ['List', ['List', 'x', 1], ['List', 2, 3]], M],
        ['Square', 'x'],
      ],
      [['List', 1, 2], 0],
      '[[[6,11],2],[8,13]]',
    ],
    // A row written as a list, in either position. The second use of `x` types
    // it as a number.
    [
      ['Tuple', ['Multiply', ['List', 'x', ROWS[1]], V], ['Multiply', 2, 'x']],
      [ROWS[0], 0],
      '([41,28], [14,2])',
    ],
    [
      ['Tuple', ['Multiply', ['List', ROWS[1], 'x'], V], ['Multiply', 2, 'x']],
      [ROWS[0], 0],
      '([28,41], [14,2])',
    ],
    // A cell that has the value of a parameter, or of a row of a parameter.
    [
      ['Multiply', ['List', ['If', ['Greater', 1, 0], 'x', 'y'], 'y'], V],
      ROWS,
      '[41,28]',
    ],
    [
      [
        'Multiply',
        ['List', ['Which', ['Greater', 1, 0], 'x', 'True', 'y'], 'y'],
        V,
      ],
      ROWS,
      '[41,28]',
    ],
    [
      ['Multiply', ['List', ['At', 'x', 2], ['At', 'x', 1]], V],
      [M, 0],
      '[28,31]',
    ],
    [
      ['Multiply', ['List', ['First', 'x'], ['Last', 'x']], V],
      [M, 0],
      '[31,28]',
    ],
    [
      ['Multiply', M, ['List', ['At', 'x', 1], ['At', 'x', 2]]],
      [ROWS[0], 0],
      '[36,17]',
    ],
    // Terms that cancel leave a list of zeros, not the number 0.
    ...(
      [
        [['Multiply', XY, V], '[0,0]', '[3,3]'],
        [['Multiply', M, XY], '[0,0]', '[3,3]'],
        [['Power', XY, 2], '[0,0]', '[3,3]'],
      ] as [MathJsonExpression, string, string][]
    ).flatMap(([p, zeros, threes]): typeof CASES => [
      [['Subtract', p, p], [7, 1], zeros],
      [['Add', p, 3, ['Negate', p]], [7, 1], threes],
      [['Multiply', 0, p], [7, 1], zeros],
      [['Divide', p, p], [7, 1], '[1,1]'],
      [['Subtract', ['Divide', p, 'z'], ['Divide', p, 'z']], [7, 1, 2], zeros],
      [['Power', p, 0], [7, 1], '[1,1]'],
    ]),
    // The power of a product is not the product of the powers, and the factors
    // do not commute.
    [['Power', ['Multiply', XY, V], 2], ROWS, '[1681,784]'],
    [['Power', ['Negate', ['Multiply', XY, V]], 2], ROWS, '[1681,784]'],
    [['Multiply', XY, ['List', 'y', 'x'], XY], ROWS, '[[191,87],[193,52]]'],
    [['Multiply', XY, V, XY], ROWS, '[343,125]'],
    // Numbers as arguments: a product of vectors, and a rotation of a point.
    [['Multiply', XY, V], [7, 1], '[35,6]'],
    [['Multiply', M, XY], [7, 1], '[36,17]'],
    [['Power', XY, 2], [7, 1], '[49,1]'],
    // An element that is a number excludes a matrix.
    [['Multiply', ['List', 'x', 1], V], [ROWS[0], 0], '[[35,5],6]'],
  ];
  describe.each([undefined, "'any'"])('parameters declared %s', (type) => {
    it.each(CASES)('%j of %j', (body, args, expected) => {
      const ce = new ComputeEngine();
      const params = ['x', 'y', 'z']
        .slice(0, args.length)
        .map((p) => (type === undefined ? p : (['Typed', p, type] as const)));
      const e = ce.box(['Apply', ['Function', body, ...params], ...args]);
      expect(e.evaluate().toString()).toBe(expected);
      expect(e.simplify().evaluate().toString()).toBe(expected);
    });
  });

  it('parameters declared as numbers: simplify() computes the product', () => {
    const ce = new ComputeEngine();
    const params = ['x', 'y'].map((p) => ['Typed', p, "'number'"] as const);
    const f = ce.box(['Function', ['Multiply', M, XY], ...params]);
    expect(f.simplify().toString()).toBe('(x, y) => [5x + y,2x + 3y]');
  });

  it('the coordinates of a list of numbers: simplify() computes the product', () => {
    const ce = new ComputeEngine();
    const p = ['List', ['At', 'p', 1], ['At', 'p', 2]] as const;
    const param = ['Typed', 'p', "'list<number>'"] as const;
    const f = ce.box(['Function', ['Multiply', p, V], param]);
    expect(f.simplify().toString()).toBe('(p) => [5At(p, 1),6At(p, 2)]');
  });

  it('a zero times the power of a product that is not square is an error', () => {
    const ce = new ComputeEngine();
    const product = ['Multiply', XY, ['List', 'z', 'w']] as const;
    const body = ['Multiply', 0, ['Power', product, 2]] as const;
    const row = ['List', 1, 2, 3] as const;
    const e = ce.box([
      'Apply',
      ['Function', body, 'x', 'y', 'z', 'w'],
      ...ROWS,
      row,
      row,
    ]);
    expect(e.evaluate().toString()).toMatch(/expected-square-matrix/);
    expect(e.simplify().evaluate().toString()).toMatch(
      /expected-square-matrix/
    );
  });

  it('symbols with no declaration, also as arguments, are numbers', () => {
    const ce = new ComputeEngine();
    const product = ['Multiply', M, XY] as const;
    expect(ce.box(product).simplify().toString()).toBe('[5x + y,2x + 3y]');
    const e = ce.box(['Apply', ['Function', product, 'x', 'y'], 'a', 'b']);
    expect(e.evaluate().toString()).toBe('[5a + b,2a + 3b]');
    expect(e.simplify().evaluate().toString()).toBe('[5a + b,2a + 3b]');
  });

  it('a matrix with a cell computed from a symbol declared `any` waits', () => {
    const m = ['List', ['List', ['Multiply', 2, 'p'], 1], ['List', 2, 3]];
    for (const [value, square, product] of [
      [['List', 1, 2], '[[[4,16],1],[4,9]]', '[[[10,20],1],[4,9]]'],
      [7, '[[198,17],[34,11]]', '[[72,17],[16,11]]'],
    ] as [MathJsonExpression, string, string][]) {
      const ce = new ComputeEngine();
      ce.declare('p', 'any');
      const power = ce.box(['Power', m, 2] as MathJsonExpression);
      const times = ce.box(['Multiply', m, M] as MathJsonExpression);
      const early = [power.evaluate(), power.simplify()];
      const earlyTimes = [times.evaluate(), times.simplify()];
      ce.assign('p', ce.box(value));
      for (const x of [power, ...early])
        expect(x.evaluate().toString()).toBe(square);
      for (const x of [times, ...earlyTimes])
        expect(x.evaluate().toString()).toBe(product);
    }
  });

  it('the product of a list of symbols declared `any` waits', () => {
    const ce = new ComputeEngine();
    ce.declare('p', 'any');
    ce.declare('q', 'any');
    const early = ce.box(['Multiply', ['List', 'p', 'q'], V]).evaluate();
    ce.assign('p', ce.box(ROWS[0]));
    ce.assign('q', ce.box(ROWS[1]));
    expect(early.evaluate().toString()).toBe('[41,28]');
  });
});

describe('a parameter that may be a list, times a list (CE-5069)', () => {
  const V: MathJsonExpression = ['List', 5, 6];
  const L: MathJsonExpression = ['List', 7, 1];
  const M: MathJsonExpression = ['List', ['List', 7, 1], ['List', 2, 3]];
  const P: MathJsonExpression = ['Multiply', 'x', V];

  it('simplify() keeps the product: the program of the issue', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Apply',
      ['Function', ['Multiply', 'x', ['List', 5, 6]], 'x'],
      ['List', 7, 1],
    ]);
    expect(e.evaluate().toString()).toBe('[35,6]');
    expect(e.simplify().evaluate().toString()).toBe('[35,6]');
  });

  const CASES: [MathJsonExpression, MathJsonExpression, string][] = [
    [['Multiply', 2, 'x', V], L, '[70,12]'],
    [P, M, '[41,28]'],
    [P, 7, '[35,42]'],
    [['Multiply', ['Power', 'x', 2], V], L, '[245,6]'],
    [['Multiply', ['If', ['Greater', 1, 0], 'x', 2], V], L, '[35,6]'],
    [['Multiply', 'x', V, V], L, '[175,36]'],
    [['Multiply', 'x', ['List', 'x', 1]], L, '[[49,7],1]'],
    [['Multiply', 'x', ['Range', 1, 2]], L, '[7,2]'],
    [['Multiply', 'x', ['Tuple', 5, 6]], L, '[(35, 42),(5, 6)]'],
    [['Multiply', 'x', ['Tuple', 5, 6]], 7, '(35, 42)'],
    [['Divide', P, 2], L, '[35/2,3]'],
    [['Add', P, V], L, '[40,12]'],
    [['Sum', P], L, '41'],
    [['At', P, 1], L, '35'],
    [['Apply', ['Function', ['Multiply', 'y', V], 'y'], 'x'], L, '[35,6]'],
    // The power of the product is not the product of the powers for a matrix.
    [['Power', P, 2], L, '[1225,36]'],
    [['Power', P, 2], M, '[1681,784]'],
    // Terms that cancel leave a list, not a number.
    [['Subtract', P, P], L, '[0,0]'],
    [['Multiply', 0, P], L, '[0,0]'],
    [['Power', P, 0], L, '[1,1]'],
    [['Power', P, 0], 7, '[1,1]'],
    [['Add', ['Subtract', P, P], 3], L, '[3,3]'],
    [['Subtract', ['Sin', P], ['Sin', P]], L, '[0,0]'],
    [['Divide', 0, P], 7, '[0,0]'],
    [['Divide', 0, ['Sin', P]], 7, '[0,0]'],
    [['Divide', ['Add', P, 1], ['Add', P, 1]], 7, '[1,1]'],
    [['Binomial', P, 0], 7, '[1,1]'],
    [['Subtract', ['Power', P, 2], ['Power', P, 2]], L, '[0,0]'],
    [['Multiply', 0, ['Add', P, 1]], 7, '[0,0]'],
    [['Power', ['Sin', P], 0], 7, '[sin(35)^0,sin(42)^0]'],
  ];
  describe.each([undefined, "'any'"])('parameter declared %s', (type) => {
    it.each(CASES)('%j of %j', (body, arg, expected) => {
      const ce = new ComputeEngine();
      const param = type === undefined ? 'x' : (['Typed', 'x', type] as const);
      const e = ce.box(['Apply', ['Function', body, param], arg]);
      expect(e.evaluate().toString()).toBe(expected);
      expect(e.simplify().evaluate().toString()).toBe(expected);
      expect(e.simplify().N().toString()).toBe(e.N().toString());
    });
  });

  it('a parameter declared as a number: simplify() computes the product', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Function', P, ['Typed', 'x', "'number'"]]);
    expect(f.simplify().toString()).toBe('(x) => [5x,6x]');
  });

  it('a symbol with no declaration is a number', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['Multiply', 'u', V]).evaluate().toString()).toBe('[5u,6u]');
    const e = ce.box(['Apply', ['Function', P, 'x'], 'u']);
    expect(e.evaluate().toString()).toBe('[5u,6u]');
  });

  it('an identity does not replace a list by a number', () => {
    const ce = new ComputeEngine();
    const square = (f: string): MathJsonExpression => ['Square', [f, P]];
    const body: MathJsonExpression = ['Add', square('Sin'), square('Cos')];
    const f = ce.box(['Function', body, ['Typed', 'x', "'any'"]]);
    expect(f.simplify().toString()).toBe(
      '(x) => sin(x * [5,6])^2 + cos(x * [5,6])^2'
    );
  });

  it('N() of a product with a residue class that waits for a value ends', () => {
    const ce = new ComputeEngine();
    ce.declare('a', 'any');
    const e = ce.box(['Multiply', 'a', ['List', ['ResidueClass', 2, 4], 1]]);
    expect(e.N().toString()).toBe('a * [ResidueClass(2, 4),1]');
  });

  it('terms that cancel wait for the value of a symbol declared `any`', () => {
    const ce = new ComputeEngine();
    ce.declare('a', 'any');
    const p: MathJsonExpression = ['Sin', ['Multiply', 'a', V]];
    const zeros = [
      ce.box(['Subtract', p, p]),
      ce.box(['Divide', 0, p]),
      ce.box(['Divide', 0, ['Multiply', 'a', V]]),
    ];
    const early = zeros.flatMap((e) => [e.evaluate(), e.simplify(), e.N()]);
    ce.assign('a', 7);
    for (const x of [...zeros, ...early])
      expect(x.evaluate().toString()).toBe('[0,0]');
  });

  it.each([
    [['Multiply', ['At', 'p', 1], 't'], '[[10,20],[30,40]]'],
    [['Multiply', ['Sort', 'p'], 't'], '[[10,20],[300,400]]'],
  ] as [MathJsonExpression, string][])(
    'a limit at a matrix computes the entries of a row: %j',
    (body, expected) => {
      const ce = new ComputeEngine();
      const limit: MathJsonExpression = ['Limit', ['Function', body, 't'], 'x'];
      ce.assign('F', ce.box(['Function', limit, 'x', 'p']));
      const rows: MathJsonExpression = ['List', ['List', 1, 2], ['List', 3, 4]];
      const call = ce.box(['F', rows, ['List', 10, 100]]);
      expect(call.evaluate().toString()).toBe(expected);
      expect(call.N().toString()).toBe(expected);
    }
  );

  it('a sum with an effect and a list with no value runs the effect once', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('Tick', {
      signature: '() -> number',
      pure: false,
      evaluate: () => ce.number(++calls),
    });
    ce.declare('M', 'list<number>');
    const value = ce.box(['Add', ['Tick'], 'NaN', 'M']).evaluate();
    value.evaluate();
    expect(calls).toBe(1);
  });

  it('a sum that is not finite waits for the length of a list', () => {
    const ce = new ComputeEngine();
    ce.declare('M', 'list<number>');
    const early = ce.box(['Add', 'PositiveInfinity', 'M']).evaluate();
    ce.assign('M', ce.box(['List', 3, 4]));
    expect(early.evaluate().toString()).toBe('[+oo,+oo]');
  });

  it('a string operand does not make a value a list', () => {
    const ce = new ComputeEngine();
    ce.assign('x1', 3);
    const name: MathJsonExpression = ['Symbol', ['String', "'x'", 1]];
    expect(ce.box(['Add', name, 1]).evaluate().toString()).toBe('4');
    expect(ce.box(['Multiply', name, 2]).evaluate().toString()).toBe('6');
    expect(ce.box(['Power', name, 2]).evaluate().toString()).toBe('9');
  });

  it('a function that is 1 for each number waits for the length of a list', () => {
    const ce = new ComputeEngine();
    ce.declare('a', 'any');
    ce.declare('M', 'list<number>');
    const ones = [
      ce.box(['Pochhammer', ['Multiply', 'a', V], 0]),
      ce.box(['Pochhammer', 'M', 0]),
      ce.box(['Binomial', 'M', 0]),
      ce.box(['ChebyshevT', 0, 'M']),
      ce.box(['Power', ['Multiply', 2, 'M'], 0]),
      ce.box(['Multiply', 1, ['Power', 'M', 0]]),
      ce.box([
        'Multiply',
        ['Power', ['Sin', ['Multiply', 'a', V]], 0],
        ['Power', 'M', 0],
      ]),
    ];
    const early = ones.flatMap((e) => [e.evaluate(), e.N()]);
    ce.assign('a', 7);
    ce.assign('M', ce.box(['List', 3, 4]));
    for (const x of [...ones, ...early]) expect(x.N().toString()).toBe('[1,1]');
  });

  it('the product of a symbol declared `any` waits for its value', () => {
    for (const [value, expected] of [
      [L, '[35,6]'],
      [7, '[35,42]'],
    ] as const) {
      const ce = new ComputeEngine();
      ce.declare('a', 'any');
      const e = ce.box(['Multiply', 'a', V]);
      const early = [e.evaluate(), e.simplify(), e.N()];
      ce.assign('a', ce.box(value));
      for (const x of [e, ...early])
        expect(x.evaluate().toString()).toBe(expected);
    }
  });

  // The product that waits is a list: it is paired with the other list, not used
  // whole in each element (CE-5373).
  const ONES: MathJsonExpression = ['List', 1, 1];
  const PAIR: MathJsonExpression = ['List', 1, 2];
  it.each([
    [['Add', P, ONES], '[36,7]', '[11,13]'],
    [['Subtract', P, ONES], '[34,5]', '[9,11]'],
    [['Add', ONES, ['Multiply', 2, P]], '[71,13]', '[21,25]'],
    [['Add', ['Negate', P], ONES], '[-34,-5]', '[-9,-11]'],
    [['Divide', P, PAIR], '[35,3]', '[10,6]'],
    [['Divide', PAIR, P], '[1/35,1/3]', '[1/10,1/6]'],
    [['Power', P, PAIR], '[35,36]', '[10,144]'],
    [['Mod', P, ['List', 4, 5]], '[3,1]', '[2,2]'],
    [['Add', ['Abs', P], ONES], '[36,7]', '[11,13]'],
    [['Add', P, ['Range', 1, 2]], '[36,8]', '[11,14]'],
    [['Less', P, ['List', 11, 11]], '[False,True]', '[True,False]'],
    // An operator that maps over its first operand only.
    [['Add', ['Round', P], ONES], '[36,7]', '[11,13]'],
    [['Multiply', ['Floor', P], PAIR], '[35,12]', '[10,24]'],
    [['Add', ['Mod', P, 3], ONES], '[3,1]', '[2,1]'],
    [['Less', ['Round', P], ['List', 3, 20]], '[False,True]', '[False,True]'],
    [['Multiply', ['Round', 'x'], V], '[35,6]', '[10,12]'],
    [['Multiply', ['Mod', 'x', 4], V], '[15,6]', '[10,12]'],
    // Not one element of the union.
    [['Length', ['Union', P, ['List', 1]]], '3', '3'],
  ] as [MathJsonExpression, string, string][])(
    'an operation of the product and a list waits for the value: %j',
    async (body, ofList, ofNumber) => {
      for (const [value, expected] of [
        [L, ofList],
        [2, ofNumber],
      ] as const) {
        const ce = new ComputeEngine();
        ce.declare('x', 'any');
        const e = ce.box(body);
        const early = [
          e.evaluate(),
          await e.evaluateAsync(),
          e.simplify(),
          e.N(),
        ];
        ce.assign('x', ce.box(value));
        for (const v of [e, ...early])
          expect(v.evaluate().toString()).toBe(expected);
      }
    }
  );

  it('the product with a range waits for the value: the program of CE-5375', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'any');
    const early = ce.box(['Multiply', 'x', ['Range', 1, 3]]).evaluate();
    ce.assign('x', ce.box(['List', 7, 1, 2]));
    expect(early.evaluate().toString()).toBe('[7,2,6]');
    ce.assign('x', 2);
    expect(early.evaluate().toString()).toBe('[2,4,6]');
  });

  // Each body has a list that is not written in a product, or another operator
  // than the product (CE-5375). `q` holds `[5, 6]`, `y` gets its value with `x`.
  const POINTS: MathJsonExpression = ['List', ['Tuple', 1, 1], ['Tuple', 2, 2]];
  const BRANCH: MathJsonExpression = ['If', ['Greater', 'y', 0], P, V];
  it.each([
    [['Multiply', 'x', ['Linspace', 0, 1, 2]], '[0,1]', '[0,2]'],
    [['Multiply', 'x', 'q'], '[35,6]', '[10,12]'],
    [
      ['Add', ['Multiply', 'x', ['Tuple', 5, 6]], POINTS],
      '[(36, 43),(7, 8)]',
      '[(11, 13),(12, 14)]',
    ],
    [['Add', BRANCH, ONES], '[36,7]', '[11,13]'],
    [['Add', 'x', V], '[12,7]', '[7,8]'],
    [['Add', 'x', ['Range', 1, 2]], '[8,3]', '[3,4]'],
    [['Subtract', 'x', 'q'], '[2,-5]', '[-3,-4]'],
    [['Divide', V, 'x'], '[5/7,6]', '[5/2,3]'],
    [['Power', 'x', PAIR], '[7,1]', '[2,4]'],
    [['Mod', V, 'x'], '[5,0]', '[1,0]'],
    [['Less', 'x', V], '[False,True]', '[True,True]'],
    [['Sum', ['Multiply', 'x', ['Range', 1, 2]]], '9', '6'],
  ] as [MathJsonExpression, string, string][])(
    'an element-wise operation on `x: any` and a list waits for the value: %j',
    async (body, ofList, ofNumber) => {
      for (const [value, expected] of [
        [L, ofList],
        [2, ofNumber],
      ] as const) {
        const ce = new ComputeEngine();
        ce.declare('x', 'any');
        ce.declare('q', 'list<number>');
        ce.assign('q', ce.box(V));
        const e = ce.box(body);
        const early = [
          e.evaluate(),
          await e.evaluateAsync(),
          e.simplify(),
          e.N(),
        ];
        ce.assign('x', ce.box(value));
        ce.assign('y', 1);
        for (const v of [e, ...early])
          expect(v.evaluate().toString()).toBe(expected);
      }
    }
  );

  it('two symbols whose values read each other do not stop the evaluation', () => {
    for (const read of [
      (x: string): MathJsonExpression => ['First', x],
      (x: string): MathJsonExpression => ['At', x, 1],
      (x: string): MathJsonExpression => ['Add', x, 1],
    ]) {
      const ce = new ComputeEngine();
      ce.declare('m', 'any');
      ce.declare('n', 'any');
      ce.assign('m', ce.box(read('n')));
      ce.assign('n', ce.box(read('m')));
      for (const operator of ['Add', 'Mod', 'Less'])
        expect(() => ce.box([operator, 'm', V]).evaluate()).not.toThrow();
    }
  });

  it('a name that is not declared, or holds a number, does not wait', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box(['Multiply', 'u', ['Range', 1, 3]])
        .evaluate()
        .toString()
    ).toBe('[u,2u,3u]');
    ce.declare('k', 'number');
    expect(ce.box(['Add', 'k', V]).evaluate().toString()).toBe('[k + 5,k + 6]');
    ce.declare('x', 'any');
    ce.assign('x', 3);
    expect(ce.box(['Add', 'x', V]).evaluate().toString()).toBe('[8,9]');
  });
});
