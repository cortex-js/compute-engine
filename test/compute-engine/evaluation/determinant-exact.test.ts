import { ComputeEngine } from '../../../src/compute-engine';

// The symbolic tensor field adds and subtracts cells with the exact n-ary
// `add()` function. The `.add()` and `.sub()` methods fold two exact number
// literals to a machine float, so the determinant of `[[√2, 1], [1, 1]]` was
// `0.414…` instead of `√2 − 1`.
describe('DETERMINANT AND CHARACTERISTIC POLYNOMIAL OF EXACT ENTRIES', () => {
  const ce = new ComputeEngine();
  const m2 = ['List', ['List', ['Sqrt', 2], 1], ['List', 1, 1]];

  test('2×2 determinant with a radical entry stays exact', () => {
    expect(ce.box(['Determinant', m2]).evaluate().toString()).toBe(
      '-1 + sqrt(2)'
    );
  });

  test('3×3 determinant with radical entries stays exact', () => {
    const m3 = [
      'List',
      ['List', ['Sqrt', 2], 1, 0],
      ['List', 1, 1, ['Sqrt', 3]],
      ['List', 0, 2, 1],
    ];
    const det = ce.box(['Determinant', m3]).evaluate();
    expect(det.toString()).toBe('-1 - 2sqrt(6) + sqrt(2)');
    expect(det.N().re).toBeCloseTo(Math.sqrt(2) - 2 * Math.sqrt(6) - 1, 12);
  });

  test('N() of the determinant is a float', () => {
    const n = ce.box(['Determinant', m2]).N();
    expect(n.isNumberLiteral).toBe(true);
    expect(n.re).toBeCloseTo(Math.sqrt(2) - 1, 12);
  });

  // From 4×4, the determinant of a matrix with a symbol or an exact
  // irrational entry is a cofactor expansion. Bareiss elimination divided by
  // a sum of radicals at each step, and the quotients nested.
  const m4 = [
    'List',
    ['List', ['Sqrt', 2], 1, 0, 1],
    ['List', 1, 1, ['Sqrt', 3], 2],
    ['List', 0, 2, 1, 3],
    ['List', 1, 0, 1, 1],
  ];

  test('4×4 determinant with radical entries is an expanded exact sum', () => {
    const det = ce.box(['Determinant', m4]).evaluate();
    expect(det.toString()).toBe('1 - 2sqrt(6) - sqrt(3) + 2sqrt(2)');
    expect(det.N().re).toBeCloseTo(
      1 - 2 * Math.sqrt(6) - Math.sqrt(3) + 2 * Math.sqrt(2),
      12
    );
  });

  test('a singular 4×4 matrix with radical entries has determinant 0', () => {
    // The third row is the sum of the first two.
    const singular = [
      'List',
      ['List', ['Sqrt', 2], 1, 0, 1],
      ['List', 1, 1, ['Sqrt', 3], 2],
      ['List', ['Add', ['Sqrt', 2], 1], 2, ['Sqrt', 3], 3],
      ['List', 1, 0, 1, 1],
    ];
    expect(ce.box(['Determinant', singular]).evaluate().json).toBe(0);
  });

  test('4×4 determinant of symbols has the 24 terms of the expansion', () => {
    const rows = ['abcd', 'efgh', 'ijkl', 'mnop'].map((r) => [
      'List',
      ...r.split(''),
    ]);
    const det = ce.box(['Determinant', ['List', ...rows]]).evaluate();
    expect(det.operator).toBe('Add');
    expect(det.nops).toBe(24);
  });

  // A float pivot that is zero in exact arithmetic is about 1e-16 after
  // rounding. Bareiss elimination now takes the largest pivot of the column.
  test('N() of a 4×4 determinant chooses a large pivot', () => {
    const m = [
      'List',
      ['List', ['Add', 1, ['Sqrt', 2]], 1, 2, 3],
      ['List', 1, ['Subtract', ['Sqrt', 2], 1], 5, 7],
      ['List', 2, 3, 1, 1],
      ['List', 1, 4, 2, 9],
    ];
    const exact = 23 - 126 * Math.sqrt(2);
    expect(ce.box(['Determinant', m]).N().re).toBeCloseTo(exact, 9);
    const floats = [
      'List',
      ['List', 1 + Math.SQRT2, 1, 2, 3],
      ['List', 1, Math.SQRT2 - 1, 5, 7],
      ['List', 2, 3, 1, 1],
      ['List', 1, 4, 2, 9],
    ];
    expect(ce.box(['Determinant', floats]).evaluate().re).toBeCloseTo(exact, 9);
  });

  test('the characteristic polynomial keeps exact coefficients', () => {
    expect(
      ce.box(['CharacteristicPolynomial', m2, 'x']).evaluate().toString()
    ).toBe('x^2 + x * (-1 - sqrt(2)) - 1 + sqrt(2)');
  });

  // The variable of `CharacteristicPolynomial` is typed `any`, so the list
  // `x·I − A` of a symbolic matrix is not typed `matrix`. The polynomial is
  // computed from the packed cells, not through `Determinant(...)`, which
  // declined such a list.
  test('the characteristic polynomial of a symbolic matrix is evaluated', () => {
    const m = ['List', ['List', 'a', 'b'], ['List', 'c', 'd']];
    expect(
      ce.box(['CharacteristicPolynomial', m, 'x']).evaluate().toString()
    ).toBe('x^2 - b * c + a * d - a * x - d * x');
  });

  test('a NaN in a pivot column makes the determinant NaN', () => {
    const m = [
      'List',
      ['List', 0, 1.5, 2, 3],
      ['List', 'NaN', 1, 2, 4],
      ['List', 0, 5, 1, 2],
      ['List', 0, 2, 3, 1.5],
    ];
    expect(ce.box(['Determinant', m]).evaluate().isNaN).toBe(true);
  });

  test('a big decimal outside the machine range is not a zero pivot', () => {
    const m = [
      'List',
      ['List', { num: '1e-400' }, 0.0, 0.0, 0.0],
      ['List', 0.0, 1.0, 0.0, 0.0],
      ['List', 0.0, 0.0, 1.0, 0.0],
      ['List', 0.0, 0.0, 0.0, 1.0],
    ];
    expect(ce.box(['Determinant', m]).evaluate().toString()).toBe('1e-400');
  });

  test('the characteristic polynomial in a list variable is a type error', () => {
    const engine = new ComputeEngine();
    engine.declare('L', 'list<integer>');
    const m = ['List', ['List', 1, 2], ['List', 3, 4]];
    const result = engine.box(['CharacteristicPolynomial', m, 'L']).evaluate();
    expect(result.operator).toBe('Error');
  });
});

// The product of two radicals whose radicand is above 10⁶ was a float, even
// when the radicand has a square factor. The determinant of a matrix of
// radicals multiplies many of them.
describe('PRODUCT OF RADICALS WITH A LARGE RADICAND', () => {
  const ce = new ComputeEngine();

  test('√17 · √323323 = 17√19019', () => {
    expect(
      ce
        .box(['Multiply', ['Sqrt', 17], ['Sqrt', 323323]])
        .evaluate()
        .toString()
    ).toBe('17sqrt(19019)');
  });

  test('√17 / √323323 = √19019 / 19019', () => {
    expect(
      ce
        .box(['Divide', ['Sqrt', 17], ['Sqrt', 323323]])
        .evaluate()
        .toString()
    ).toBe('sqrt(19019)/19019');
  });

  test('8×8 determinant with eight prime radicands has no float term', () => {
    const primes = [2, 3, 5, 7, 11, 13, 17, 19];
    const m = [
      'List',
      ...primes.map((p, i) => [
        'List',
        ...primes.map((q, j) =>
          i === j
            ? ['Sqrt', p]
            : (i + 2 * j) % 3 === 0
              ? ['Sqrt', q]
              : (i * 5 + j) % 4
        ),
      ]),
    ];
    const det = ce.box(['Determinant', m]).evaluate();
    expect(JSON.stringify(det.json)).not.toMatch(/\d\.\d/);
    expect(det.N().re).toBeCloseTo(ce.box(['Determinant', m]).N().re, 6);
  });
});

// A float entry makes the field add keep exact and float constants of a sum
// apart (`2x - 1 + 3`); the handlers evaluate such a result to fold them.
describe('DETERMINANT WITH A FLOAT ENTRY FOLDS ITS CONSTANTS (CE-145.1)', () => {
  const ce = new ComputeEngine();

  test('symbolic determinant with a float entry', () => {
    const m = ['List', ['List', ['Add', 'x', 1.5], 1], ['List', 1, 2]];
    expect(ce.box(['Determinant', m]).evaluate().toString()).toBe('2x + 2');
  });

  test('characteristic polynomial with float entries', () => {
    const m = ['List', ['List', 1.5, 2], ['List', 3, 5]];
    expect(
      ce.box(['CharacteristicPolynomial', m, 'x']).evaluate().toString()
    ).toBe('x^2 - 6.5 * x + 1.5');
  });
});

// A product of two roots with no exact value (`√1009·√1013`) was rounded to
// the working precision, and the terms of the determinant cancelled every
// digit. The determinant is now an elimination in ball arithmetic, with more
// digits until its error bound is below the last digit. The reference values
// are from a Gaussian elimination with 600 digits (Python `decimal`).
describe('DETERMINANT OF A MATRIX OF MANY RADICALS (CE-3557)', () => {
  const ce = new ComputeEngine();
  const roots = (k: number) => [
    'List',
    ...Array.from({ length: k }, (_, i) => [
      'List',
      ...Array.from({ length: k }, (_, j) => ['Sqrt', 1009 + i * k + j]),
    ]),
  ];

  test('the witness of CE-3557, with evaluate() and with N()', () => {
    const k = 8;
    const M = [
      'List',
      ...Array.from({ length: k }, (_, i) => [
        'List',
        ...Array.from({ length: k }, (_, j) => ['Sqrt', 1009 + i * k + j]),
      ]),
    ];
    expect(ce.box(['Determinant', M]).evaluate().toString()).toBe(
      '-5.36594723493025794636e-119'
    );
    expect(ce.box(['Determinant', M]).N().toString()).toBe(
      '-5.36594723493025794636e-119'
    );
  });

  test('N(…, 50) has 50 digits', () => {
    expect(
      ce
        .box(['N', ['Determinant', roots(8)], 50])
        .evaluate()
        .toString()
    ).toBe('-5.3659472349302579463552516972163899805451499811002e-119');
  });

  test('larger matrices', () => {
    expect(
      ce
        .box(['Determinant', roots(10)])
        .evaluate()
        .toString()
    ).toBe('-5.45215491159179088922e-183');
    expect(
      ce
        .box(['Determinant', roots(16)])
        .N()
        .toString()
    ).toBe('-9.37089989108393092075e-437');
  });

  test('a 2×2 matrix of three radicands', () => {
    const m = [
      'List',
      ['List', ['Sqrt', 1009], ['Sqrt', 1010]],
      ['List', ['Sqrt', 1010], ['Sqrt', 1011]],
    ];
    expect(ce.box(['Determinant', m]).evaluate().toString()).toBe(
      '-0.000495049626274323007102'
    );
  });

  test('a matrix of a symbol', () => {
    const engine = new ComputeEngine();
    engine.assign('A', engine.box(roots(8)));
    expect(engine.box(['Determinant', 'A']).N().toString()).toBe(
      '-5.36594723493025794636e-119'
    );
  });

  test('N() of a computed operand reads its exact cells', () => {
    expect(
      ce
        .box(['Determinant', ['Matrix', roots(8)]])
        .N()
        .toString()
    ).toBe('-5.36594723493025794636e-119');
    expect(
      ce
        .box(['Determinant', ['Transpose', roots(8)]])
        .N()
        .toString()
    ).toBe('-5.36594723493025794636e-119');
  });

  test('N() of a matrix of roots whose products are exact', () => {
    // `evaluate()` keeps this determinant exact; the elimination of the
    // rounded cells gave 1.60016803758200289643e-26.
    const hankel = [
      'List',
      ...Array.from({ length: 7 }, (_, i) => [
        'List',
        ...Array.from({ length: 7 }, (_, j) => ['Sqrt', 2 + i + j]),
      ]),
    ];
    expect(ce.box(['Determinant', hankel]).N().toString()).toBe(
      '1.60016803758195381413e-26'
    );
  });

  test('an inexact product of roots in a product with a zero factor', () => {
    const m = [
      'List',
      ['List', ['Sqrt', 2], ['Sqrt', 1009], 0],
      ['List', 0, 1, ['Sqrt', 1013]],
      ['List', 0, 0, 1],
    ];
    expect(ce.box(['Determinant', m]).evaluate().toString()).toBe('sqrt(2)');
  });

  test('a product of three roots with no exact value', () => {
    // Each product of two of these roots is exact (`√101·√103 = √10403`).
    const m = [
      'List',
      ['List', ['Sqrt', 101], 1, 2],
      ['List', 3, ['Sqrt', 103], 1],
      ['List', 1, 2, ['Sqrt', 107]],
    ];
    expect(ce.box(['Determinant', m]).evaluate().toString()).toBe(
      '996.615720978523098116'
    );
  });

  test('rows that are rational multiples of each other, or a zero column', () => {
    const multiple = [
      'List',
      ['List', ['Sqrt', 1009], ['Sqrt', 1013], ['Sqrt', 1019]],
      [
        'List',
        ['Multiply', ['Rational', -2, 3], ['Sqrt', 1009]],
        ['Multiply', ['Rational', -2, 3], ['Sqrt', 1013]],
        ['Multiply', ['Rational', -2, 3], ['Sqrt', 1019]],
      ],
      ['List', 1, 2, 3],
    ];
    expect(ce.box(['Determinant', multiple]).evaluate().json).toBe(0);
    expect(ce.box(['Determinant', multiple]).N().json).toBe(0);
    const zeroColumn = [
      'List',
      ['List', ['Sqrt', 1009], 0, ['Sqrt', 1019]],
      ['List', ['Sqrt', 1021], 0, ['Sqrt', 1031]],
      ['List', 1, 0, 3],
    ];
    expect(ce.box(['Determinant', zeroColumn]).evaluate().json).toBe(0);
  });

  test('a row that is √2 times another, or no product without a 0', () => {
    const sqrt2 = [
      'List',
      ['List', ['Sqrt', 1009], ['Sqrt', 1013]],
      ['List', ['Sqrt', 2018], ['Sqrt', 2026]],
    ];
    expect(ce.box(['Determinant', sqrt2]).evaluate().json).toBe(0);
    expect(ce.box(['Determinant', sqrt2]).N().json).toBe(0);
    // Rows 0 to 2 have non-zero cells in columns 0 and 1 only.
    const structural = [
      'List',
      ...Array.from({ length: 8 }, (_, i) => [
        'List',
        ...Array.from({ length: 8 }, (_, j) =>
          i < 3 && j > 1 ? 0 : ['Sqrt', 1009 + 8 * i + j]
        ),
      ]),
    ];
    expect(ce.box(['Determinant', structural]).evaluate().json).toBe(0);
  });

  test('a determinant of 0 that the bound cannot prove declines', () => {
    // The third column is the sum of the first two.
    const m = [
      'List',
      ['List', ['Sqrt', 1009], 0, ['Sqrt', 1009]],
      ['List', 0, ['Sqrt', 1013], ['Sqrt', 1013]],
      ['List', ['Sqrt', 1019], ['Sqrt', 1019], ['Multiply', 2, ['Sqrt', 1019]]],
    ];
    expect(ce.box(['Determinant', m]).evaluate().operator).toBe('Determinant');
    expect(ce.box(['Determinant', m]).N().operator).toBe('Determinant');
  });

  test('few radicands: the exact elimination runs first', () => {
    const m = [
      'List',
      ['List', ['Sqrt', 1009], ['Sqrt', 2], 0],
      ['List', 0, ['Sqrt', 1009], 0],
      ['List', 0, 0, ['Sqrt', 1013]],
    ];
    expect(ce.box(['Determinant', m]).evaluate().toString()).toBe(
      '1009sqrt(1013)'
    );
  });

  test('N() of a value on a tie of the last digit', () => {
    // The determinant is 5/4; no error bound rounds it to 2 digits.
    const m = [
      'List',
      ['List', ['Sqrt', 2], 0],
      ['List', 0, ['Multiply', ['Rational', 5, 8], ['Sqrt', 2]]],
    ];
    expect(
      ce
        .box(['N', ['Determinant', m], 2])
        .evaluate()
        .toString()
    ).toBe('1.2');
  });
});

// Under `N()`, the cells of a matrix of fractions were rounded before the
// elimination: the determinant of a singular matrix was a small number, and
// the last digits of an ill-conditioned one were wrong. The exact determinant
// of the cells is rounded instead (CE-3565).
describe('N() OF THE DETERMINANT OF A MATRIX OF FRACTIONS', () => {
  const ce = new ComputeEngine();
  const R = [
    'List',
    ['List', ['Rational', 1, 3], ['Rational', 2, 7]],
    ['List', ['Rational', 2, 3], ['Rational', 4, 7]],
  ];
  const H = [
    'List',
    ...[0, 1, 2, 3].map((i) => [
      'List',
      ...[0, 1, 2, 3].map((j) => ['Rational', 1, i + j + 1]),
    ]),
  ];

  test('the witness: a singular matrix and the 4×4 Hilbert matrix', () => {
    expect(ce.box(['Determinant', R]).evaluate().toString()).toBe('0');
    expect(ce.box(['Determinant', R]).N().toString()).toBe('0');
    expect(ce.box(['Determinant', H]).N().toString()).toBe(
      '1.65343915343915343915e-7'
    );
  });

  test('the operand through Matrix and Transpose, and a precision', () => {
    expect(
      ce
        .box(['Determinant', ['Matrix', R]])
        .N()
        .toString()
    ).toBe('0');
    expect(
      ce
        .box(['Determinant', ['Transpose', H]])
        .N()
        .toString()
    ).toBe('1.65343915343915343915e-7');
    expect(
      ce
        .box(['N', ['Determinant', H], 5])
        .evaluate()
        .toString()
    ).toBe('1.6534e-7');
  });

  test('the last digit of a determinant with a row swap', () => {
    const m = [
      'List',
      ['List', 0, ['Rational', 1, 3]],
      ['List', ['Rational', 1, 2], 0],
    ];
    expect(ce.box(['Determinant', m]).N().toString()).toBe(
      '-0.166666666666666666667'
    );
  });

  test('the 12×12 Hilbert matrix', () => {
    const n = 12;
    const h = [
      'List',
      ...Array.from({ length: n }, (_, i) => [
        'List',
        ...Array.from({ length: n }, (_, j) => ['Rational', 1, i + j + 1]),
      ]),
    ];
    const exact = ce.box(['Determinant', h]).evaluate();
    expect(exact.isExact).toBe(true);
    expect(ce.box(['Determinant', h]).N().toString()).toBe(
      exact.N().toString()
    );
  });
});

// Under `N()`, a determinant that is small for the size of the rounded cells
// lost digits in the elimination. The exact determinant is then rounded, for
// an operand that is computed and for symbolic cells.
describe('N() OF A DETERMINANT THAT CANCELS (CE-4000)', () => {
  const ce = new ComputeEngine();
  const matrix = (n: number, cell: (i: number, j: number) => any): any => [
    'List',
    ...Array.from({ length: n }, (_, i) => [
      'List',
      ...Array.from({ length: n }, (_, j) => cell(i, j)),
    ]),
  ];
  const N = (m: any, engine = ce) => engine.box(['Determinant', m]).N();
  const F = matrix(2, (i, j) => ['Rational', (i + 1) * (j + 1), [3, 7][j]]);
  const I = ['List', ['List', 1, 2], ['List', 3, 5]];
  const H4 = matrix(4, (i, j) => ['Rational', 1, i + j + 1]);
  // A matrix of rank 2 or less, times `c`
  const singular = (n: number, c: any) =>
    matrix(n, (i, j) => [
      'Multiply',
      c,
      ['Rational', (i + 1) * (j + 2) + (i % 3) * (j * j + 1), j + 3],
    ]);

  test('the witnesses', () => {
    const product = ce.box([
      'Determinant',
      [
        'MatrixMultiply',
        [
          'List',
          ['List', ['Rational', 1, 3], ['Rational', 2, 7]],
          ['List', ['Rational', 2, 3], ['Rational', 4, 7]],
        ],
        ['List', ['List', 1, 2], ['List', 3, 5]],
      ],
    ]);
    expect(product.evaluate().json).toBe(0);
    expect(product.N().json).toBe(0);
    const pi = ce.box([
      'Determinant',
      [
        'List',
        ['List', ['Divide', 'Pi', 3], ['Divide', ['Multiply', 2, 'Pi'], 7]],
        [
          'List',
          ['Divide', ['Multiply', 2, 'Pi'], 3],
          ['Divide', ['Multiply', 4, 'Pi'], 7],
        ],
      ],
    ]);
    expect(pi.evaluate().json).toBe(0);
    expect(pi.N().json).toBe(0);
  });

  test('other computed operands', () => {
    for (const m of [
      ['Dot', F, I],
      ['Multiply', ['Rational', 1, 3], F],
      ['Add', F, F],
      ['MatrixMultiply', ['MatrixMultiply', I, F], I],
      ['MatrixPower', ['MatrixMultiply', F, I], 2],
    ])
      expect([m[0], N(m).toString()]).toEqual([m[0], '0']);
  });

  test('cells that are multiples of one expression, at any order', () => {
    expect(N(singular(5, 'Pi')).json).toBe(0);
    expect(N(singular(16, 'Pi')).json).toBe(0);
    expect(N(singular(5, 'x')).json).toBe(0);
    expect(N(singular(4, 'ImaginaryUnit')).json).toBe(0);
  });

  test('symbolic cells with no common factor', () => {
    const mixed = matrix(2, (i, j) => [
      'Multiply',
      ['Rational', (i + 1) * (j + 1), [3, 7][j]],
      ['Pi', 'ExponentialE'][j],
    ]);
    expect(N(mixed).json).toBe(0);
    // `(1 + √2)(√2 − 1) − 1`
    const roots = [
      'List',
      ['List', ['Add', 1, ['Sqrt', 2]], 1],
      ['List', 1, ['Subtract', ['Sqrt', 2], 1]],
    ];
    expect(N(roots).json).toBe(0);
  });

  test('the last digits of a small determinant', () => {
    // `det(H₄)²`, and `π⁶·det(H₆)`
    const square = ['MatrixMultiply', H4, H4];
    expect(N(square).toString()).toBe('2.73386103412558439013e-14');
    const piH6 = matrix(6, (i, j) => ['Divide', 'Pi', i + j + 1]);
    expect(N(piH6).toString()).toBe('5.16006411038459114103e-15');
    expect(
      ce
        .box(['N', ['Determinant', square], 50])
        .evaluate()
        .toString()
    ).toBe('2.7338610341255843901346546849192351837854483357129e-14');
  });

  test('machine precision', () => {
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    expect(N(['MatrixMultiply', F, I], machine).json).toBe(0);
    // The elimination of the rounded cells has about 7 right digits.
    const value = N(['MatrixMultiply', H4, H4], machine).re;
    expect(value / 2.73386103412558439013e-14).toBeCloseTo(1, 13);
  });

  test('a determinant that is 0 only by an identity (CE-4057)', () => {
    // `sin(x − 1) + sin(x + 1) = 2 cos(1) sin(x)`: the columns are dependent.
    const witness = ce.box([
      'Determinant',
      [
        'List',
        ['List', ['Sin', 1], ['Sin', 2], ['Sin', 3]],
        ['List', ['Sin', 4], ['Sin', 5], ['Sin', 6]],
        ['List', ['Sin', 7], ['Sin', 8], ['Sin', 9]],
      ],
    ]);
    expect(witness.N().json).toBe(0);
    expect(ce.box(['N', witness, 50]).evaluate().toString()).toBe('0');

    const machine = new ComputeEngine();
    machine.precision = 'machine';
    const sines = (n: number) => matrix(n, (i, j) => ['Sin', n * i + j + 1]);
    expect(N(sines(3), machine).json).toBe(0);
    expect(N(sines(5)).json).toBe(0);
    expect(N(['MatrixMultiply', sines(3), sines(3)]).json).toBe(0);

    // Large cells: a value is 0 relative to the size of the terms.
    const large = matrix(3, (i, j) => [
      'Multiply',
      ['Sin', 3 * i + j + 1],
      ['Power', 10, 20 + i],
    ]);
    const sinh = matrix(3, (i, j) => ['Sinh', 46 + 3 * i + j]);
    for (const m of [large, sinh])
      for (const digits of [21, 40, 50])
        expect(
          ce
            .box(['N', ['Determinant', m], digits])
            .evaluate()
            .toString()
        ).toBe('0');
  });

  test('the last digits of a small determinant of constants (CE-4057)', () => {
    // The reference value was computed with 90 digits (Python `decimal`).
    const logs = (scale: any) =>
      matrix(4, (i, j) => ['Multiply', scale, ['Ln', 4 * i + j + 2]]);
    expect(N(logs(1)).toString()).toBe('-0.00000478353030231296232803');
    expect(
      ce
        .box(['N', ['Determinant', logs(1)], 50])
        .evaluate()
        .toString()
    ).toBe('-0.0000047835303023129623280310453748596495340351656761082');
    // A value far below the absolute width of an enclosure that is taken to
    // be 0 stays a number.
    expect(N(logs(['Power', 10, -40])).toString()).toBe(
      '-4.78353030231296232803e-166'
    );
  });

  test('a singular matrix with complex cells, or a large one (CE-4187)', () => {
    // The witness: the rows are multiples of each other.
    const i = 'ImaginaryUnit';
    const witness = ce.box([
      'Determinant',
      [
        'List',
        [
          'List',
          ['Exp', i],
          ['Exp', ['Multiply', 2, i]],
          ['Exp', ['Multiply', 3, i]],
        ],
        [
          'List',
          ['Exp', ['Multiply', 2, i]],
          ['Exp', ['Multiply', 3, i]],
          ['Exp', ['Multiply', 4, i]],
        ],
        [
          'List',
          ['Exp', ['Multiply', 3, i]],
          ['Exp', ['Multiply', 4, i]],
          ['Exp', ['Multiply', 5, i]],
        ],
      ],
    ]);
    expect(witness.N().json).toBe(0);
    expect(ce.box(['N', witness, 50]).evaluate().toString()).toBe('0');

    const sines = (n: number) => matrix(n, (i, j) => ['Sin', n * i + j + 1]);
    for (const n of [6, 8, 20]) expect(N(sines(n)).json).toBe(0);
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    expect(N(sines(8), machine).json).toBe(0);
    expect(N(witness.op1.json, machine).json).toBe(0);

    // `2^(ki)` and `ln(−2^k) = k ln 2 + iπ`
    const powers = matrix(3, (j, k) => ['Power', 2, ['Multiply', j + k, i]]);
    expect(N(powers).json).toBe(0);
    for (const base of [[], [2], [['Rational', 1, 2]]])
      for (const op of ['Ln', 'Log'])
        expect(
          N(matrix(3, (j, k) => [op, -(3 ** (j + k)), ...base])).json
        ).toBe(0);
    const degrees = new ComputeEngine();
    degrees.angularUnit = 'deg';
    expect(N(powers, degrees).json).toBe(0);
  });

  test('a small determinant that is not 0 (CE-4187)', () => {
    // The reference values were computed with 700 digits (mpmath).
    const logs = (n: number, first: number) =>
      matrix(n, (i, j) => ['Ln', first + n * i + j]);
    expect(N(logs(6, 2)).toString()).toBe('-2.63351260754627266621e-17');
    expect(N(logs(8, 1009)).toString()).toBe('-6.28929223259169317321e-125');
    const e = (n: number) =>
      matrix(n, (j, k) => [
        'Exp',
        ['Multiply', ['Rational', (j + 1) * (k + 1), 50], 'ImaginaryUnit'],
      ]);
    expect(N(e(3)).toString()).toBe(
      '(0.00000380286171384449600421 - 0.000015539853519036942938i)'
    );
    expect(N(e(7)).toString()).toBe(
      '(-4.07951361803594685728e-29 - 3.22672734719757046864e-29i)'
    );
    // More than 121 digits show that these are not 0: the determinants are
    // `ln 2` and `10⁻¹²⁵·e^i`.
    const powers = [40, 40, 40, 40, -160];
    const ln2 = matrix(6, (i, j) =>
      i === j && i < 5
        ? ['Add', ['Ln', 2], ['Power', 10, powers[i]]]
        : ['Ln', 2]
    );
    expect(N(ln2).toString()).toBe('0.693147180559945309417');
    const ei = ['Exp', 'ImaginaryUnit'];
    const near = matrix(2, (i, j) =>
      i * j === 1 ? ['Add', ei, ['Power', 10, -125]] : ei
    );
    expect(N(near).toString()).toBe(
      '(5.40302305868139717401e-126 + 8.41470984807896506653e-126i)'
    );
    // One part is 0.
    const row = matrix(6, (j, k) => {
      const x = ['Ln', 6 * j + k + 2];
      return j === 2 ? ['Multiply', 'ImaginaryUnit', x] : x;
    });
    expect(N(row).toString()).toBe('-2.63351260754627266621e-17i');
  });

  test('an operand whose exact value is too large keeps its float', () => {
    // The exact inverse of this matrix of `√2 … √17` takes more than
    // 50 s, so the test ends in time only when it is not computed.
    const roots = matrix(4, (i, j) => ['Sqrt', 4 * i + j + 2]);
    expect(N(['Inverse', roots]).re).toBeCloseTo(-551734.99149, 4);
    // The exact 64th power of a matrix of fractions has long entries.
    const power = ['MatrixPower', ['Add', H4, H4], 64];
    expect(N(['MatrixMultiply', power, H4]).isNumberLiteral).toBe(true);
  });

  test('operands that hold symbols with a value', () => {
    const engine = new ComputeEngine();
    engine.assign('A', engine.box(F));
    engine.assign('c', engine.box(['Rational', 1, 3]));
    expect(N(['MatrixMultiply', 'A', I], engine).json).toBe(0);
    expect(N(['Multiply', 'c', 'A'], engine).json).toBe(0);
  });

  test('an operand with a side effect is evaluated once', () => {
    const engine = new ComputeEngine();
    let calls = 0;
    engine.declare('tick', {
      signature: '() -> rational',
      pure: false,
      evaluate: () => {
        calls += 1;
        return engine.number([1, 3]);
      },
    });
    const m = [
      'List',
      ['List', ['tick'], ['Rational', 2, 7]],
      ['List', ['Rational', 2, 3], ['Rational', 4, 7]],
    ];
    N(['MatrixMultiply', m, I], engine);
    expect(calls).toBe(1);
  });
});

// The cells of a power of a matrix of roots are sums of products of roots
// with no exact form, so `N()` rounds them before the handler runs, and their
// elimination lost every digit. Under `N()` the determinant of
// `MatrixPower(A, k)` is `det(A)ᵏ`. The reference values are the powers of
// the 53-digit determinant (Python `decimal`); the 50-digit determinant of
// CE-3557 is too short for 50 digits of its 4th power.
describe('DETERMINANT OF A POWER OF A MATRIX OF RADICALS (CE-3635)', () => {
  test('the witness of CE-3635', () => {
    const ce = new ComputeEngine();
    const R = [
      'List',
      ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => [
        'List',
        ...[0, 1, 2, 3, 4, 5, 6, 7].map((j) => ['Sqrt', 1009 + 8 * i + j]),
      ]),
    ];
    expect(ce.box(['Determinant', R]).N().toString()).toBe(
      '-5.36594723493025794636e-119'
    );
    expect(
      ce
        .box(['Determinant', ['MatrixPower', R, 4]])
        .N()
        .toString()
    ).toBe('8.29059292031702395686e-474');
  });

  test('a negative power, 50 digits, and machine precision', () => {
    const ce = new ComputeEngine();
    const R = [
      'List',
      ...Array.from({ length: 8 }, (_, i) => [
        'List',
        ...Array.from({ length: 8 }, (_, j) => ['Sqrt', 1009 + 8 * i + j]),
      ]),
    ];
    const T = [
      'List',
      ['List', ['Sqrt', 2], ['Sqrt', 3]],
      ['List', ['Sqrt', 5], 3],
    ];
    expect(
      ce
        .box(['Determinant', ['MatrixPower', T, -3]])
        .N()
        .toString()
    ).toBe('19.7971190435861751593');
    // A power that has no value gives no determinant: the second row is √2
    // times the first, and `det(V)` under `N()` is a rounding residue.
    const V = [
      'List',
      ['List', 'Pi', ['Sqrt', 3], ['Sqrt', 5]],
      ['List', ['Multiply', 'Pi', ['Sqrt', 2]], ['Sqrt', 6], ['Sqrt', 10]],
      ['List', 1, 2, 3],
    ];
    expect(ce.box(['Determinant', ['MatrixPower', V, -1]]).N().operator).toBe(
      'Determinant'
    );
    expect(
      ce
        .box(['N', ['Determinant', ['MatrixPower', R, 4]], 50])
        .evaluate()
        .toString()
    ).toBe('8.2905929203170239568637193098350411669253910791435e-474');
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    expect(
      machine
        .box(['Determinant', ['MatrixPower', R, 4]])
        .N()
        .toString()
    ).toBe('8.29059292031702e-474');
  });

  test('other powers keep their values', () => {
    const ce = new ComputeEngine();
    const m = ['List', ['List', 1, 2], ['List', 3, 4]];
    expect(ce.box(['Determinant', ['MatrixPower', m, 3]]).N().json).toBe(-8);
    expect(ce.box(['Determinant', ['MatrixPower', m, 0]]).N().json).toBe(1);
    const singular = ['List', ['List', 1, 2], ['List', 2, 4]];
    expect(
      ce
        .box(['Determinant', ['MatrixPower', singular, -1]])
        .N()
        .toString()
    ).toBe('Error("singular-matrix", "[[1,2],[2,4]]")');
    const symbolic = ['List', ['List', 'x', 2], ['List', 3, 4]];
    expect(
      ce
        .box(['Determinant', ['MatrixPower', symbolic, 2]])
        .N()
        .toString()
    ).toBe('16x^2 - 48x + 36');
  });
});

describe('A FUNCTION THAT SHADOWS MATRIXPOWER (CE-3635)', () => {
  test('its determinant is not det(A)ᵏ', () => {
    // The function returns its matrix: the determinant is det(m) = 1.5, not
    // det(m)³ = 3.375.
    const ce = new ComputeEngine();
    ce.declare('MatrixPower', 'function');
    ce.assign('MatrixPower', ce.box(['Function', 'm', 'm', 'k']));
    const m = ['List', ['List', 1.5, 2], ['List', 3, 5]];
    expect(
      ce
        .box(['Determinant', ['MatrixPower', m, 3]])
        .N()
        .toString()
    ).toBe('1.5');
  });

  test('a function that shadows MatrixMultiply does not change MatrixPower', () => {
    const ce = new ComputeEngine();
    ce.declare('MatrixMultiply', 'function');
    ce.assign('MatrixMultiply', ce.box(['Function', 'x', 'x', 'y']));
    const m = ['List', ['List', 1.5, 0], ['List', 0, 2]];
    expect(ce.box(['MatrixPower', m, 2]).evaluate().toString()).toBe(
      '[[2.25,0],[0,4]]'
    );
    expect(
      ce
        .box(['Determinant', ['MatrixPower', m, 2]])
        .N()
        .toString()
    ).toBe('9');
  });

  test('a function that shadows N does not give det(A)', () => {
    const ce = new ComputeEngine();
    ce.declare('N', 'function');
    ce.assign('N', ce.box(['Function', 2, 'x', 'p']));
    const m = ['List', ['List', 1.5, 0], ['List', 0, 2]];
    expect(
      ce
        .box(['Determinant', ['MatrixPower', m, 2]])
        .N()
        .toString()
    ).toBe('9');
  });
});
