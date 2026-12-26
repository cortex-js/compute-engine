import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';

// A positive whole-number power of a matrix is the matrix power, and the
// powers of one matrix commute with each other. So the product of two such
// powers of one matrix is one matrix power: `A^2·A^3` is `A^5`. The product
// of matrices is not commutative, so two powers of `A` that another matrix
// separates are not merged: `A^2·B·A^3` stays as it is.

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('A', 'matrix<2x2>');
  ce.declare('B', 'matrix<2x2>');
  ce.declare('C', 'matrix<2x2>');
  return ce;
}

const ce = engine();

const str = (x: Expression) => x.toString();

describe('PRODUCT OF POWERS OF ONE MATRIX', () => {
  test.each([
    ['A^2 A^3', 'MatrixPower(A, 5)'],
    ['A^2\\cdot A^3', 'MatrixPower(A, 5)'],
    ['A A^2', 'MatrixPower(A, 3)'],
    ['A^2 A', 'MatrixPower(A, 3)'],
    ['A^2 A^2', 'MatrixPower(A, 4)'],
    ['A^2 A^3 A^4', 'MatrixPower(A, 9)'],
    ['2A^2 A^3', '2MatrixPower(A, 5)'],
    ['A^2 A^3 B', 'MatrixPower(A, 5) * B'],
    ['B A A^2', 'B * MatrixPower(A, 3)'],
  ])('evaluate %s', (latex, expected) => {
    expect(str(ce.parse(latex).evaluate())).toBe(expected);
  });

  test.each([
    ['A^2 A^3', 'MatrixPower(A, 5)'],
    ['A A^2', 'MatrixPower(A, 3)'],
  ])('simplify %s', (latex, expected) => {
    expect(str(ce.parse(latex).simplify())).toBe(expected);
  });

  test('the box route and the ce.function route merge too', () => {
    expect(
      str(ce.box(['Multiply', ['Power', 'A', 2], ['Power', 'A', 3]]).evaluate())
    ).toBe('MatrixPower(A, 5)');
    expect(
      str(
        ce
          .box(['Multiply', ['MatrixPower', 'A', 2], ['MatrixPower', 'A', 3]])
          .evaluate()
      )
    ).toBe('MatrixPower(A, 5)');
    expect(
      str(
        ce
          .function('Multiply', [
            ce.box(['MatrixPower', 'A', 2]),
            ce.box(['MatrixPower', 'A', 3]),
          ])
          .evaluate()
      )
    ).toBe('MatrixPower(A, 5)');
    expect(
      str(
        ce
          .function('Multiply', [ce.symbol('A'), ce.box(['Power', 'A', 2])])
          .evaluate()
      )
    ).toBe('MatrixPower(A, 3)');
  });
});

describe('PRODUCTS OF MATRIX POWERS THAT DO NOT MERGE', () => {
  test.each([
    // Another matrix is between the two powers of `A`
    ['A^2 B A^3', 'MatrixPower(A, 2) * B * MatrixPower(A, 3)'],
    ['A B A^2', 'A * B * MatrixPower(A, 2)'],
    // The merge of a positive and a negative power needs an invertible `A`
    ['A^2 A^{-1}', 'MatrixPower(A, 2) * Inverse(A)'],
    ['A^{-2} A^2', 'MatrixPower(A, -2) * MatrixPower(A, 2)'],
    // `MatrixPower(A, 0)` is the identity matrix, not the number 1
    ['A A^0', 'A * MatrixPower(A, 0)'],
    // A non-integer power of a matrix is element-wise
    ['A^2 A^{1/2}', 'MatrixPower(A, 2) * sqrt(A)'],
    // Two different matrices with the same exponent are not grouped:
    // `A^2·B^2` is not `(A·B)^2`
    ['A^2 B^2', 'MatrixPower(A, 2) * MatrixPower(B, 2)'],
    ['A A B B', 'MatrixPower(A, 2) * MatrixPower(B, 2)'],
    ['A B^2 C^2', 'A * MatrixPower(B, 2) * MatrixPower(C, 2)'],
    ['A^2 x B^2', 'x * MatrixPower(A, 2) * MatrixPower(B, 2)'],
    // Two powers of `A` with the same exponent that `B` separates are not
    // grouped either: `A^2·B·A^2` is not `(A·A)^2·B`
    ['A^2 B A^2', 'MatrixPower(A, 2) * B * MatrixPower(A, 2)'],
    [
      'A^2 B^2 A^2',
      'MatrixPower(A, 2) * MatrixPower(B, 2) * MatrixPower(A, 2)',
    ],
    // A positive and a negative power of `A` are not merged. The quotient of
    // two matrices is element-wise, so it is not a matrix power at all.
    ['\\frac{A^2}{A}', 'MatrixPower(A, 2) / A'],
    ['\\frac{AA}{A}', 'MatrixPower(A, 2) / A'],
  ])('evaluate %s', (latex, expected) => {
    expect(str(ce.parse(latex).evaluate())).toBe(expected);
  });

  test('the power of a product of matrices is one factor', () => {
    // `(A·B)^2·B` is `A·B·A·B·B`, not `A^2·B^3`
    expect(
      str(
        ce
          .box(['Multiply', ['MatrixPower', ['Multiply', 'A', 'B'], 2], 'B'])
          .evaluate()
      )
    ).toBe('MatrixPower(A * B, 2) * B');
    expect(
      str(
        ce
          .box(['Multiply', 'B', ['MatrixPower', ['Multiply', 'A', 'B'], 2]])
          .evaluate()
      )
    ).toBe('B * MatrixPower(A * B, 2)');
  });
});

describe('POWER OF A POWER OF ONE MATRIX', () => {
  test.each([
    ['(A^2)^3', 'MatrixPower(A, 6)'],
    ['((A^2)^3)^2', 'MatrixPower(A, 12)'],
    // A zero or negative exponent is left as it is
    ['(A^2)^0', 'MatrixPower(MatrixPower(A, 2), 0)'],
    ['(A^2)^{-1}', 'Inverse(MatrixPower(A, 2))'],
  ])('canonical %s', (latex, expected) => {
    expect(str(ce.parse(latex))).toBe(expected);
  });

  test('a MatrixPower of a MatrixPower evaluates to one MatrixPower', () => {
    expect(
      str(ce.box(['MatrixPower', ['MatrixPower', 'A', 2], 3]).evaluate())
    ).toBe('MatrixPower(A, 6)');
  });
});

describe('THE MERGED POWER HAS THE VALUE OF THE PRODUCT', () => {
  // The forms are built while `A` has no value, so that they are merged,
  // then evaluated after `A` is assigned a matrix.
  test.each([
    ['A^2 A^3', 'A^5'],
    ['A A^2', 'A^3'],
    ['A^2 A^2', 'A^4'],
    ['(A^2)^3', 'A^6'],
  ])('%s = %s', (product, power) => {
    const ce = engine();
    const p = ce.parse(product);
    const q = ce.parse(power);
    // The product written with the matrix literal in place of `A`
    const direct = ce.parse(
      product.replace(/A/g, '\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}')
    );
    expect(str(p.evaluate())).toBe(str(q.evaluate()));
    ce.assign('A', ce.box(['List', ['List', 1, 2], ['List', 3, 4]]));
    const value = str(p.evaluate());
    expect(value).toBe(str(q.evaluate()));
    expect(value).toBe(str(direct.evaluate()));
  });

  test('A^5 of [[1, 2], [3, 4]]', () => {
    const ce = engine();
    const p = ce.parse('A^2 A^3');
    ce.assign('A', ce.box(['List', ['List', 1, 2], ['List', 3, 4]]));
    expect(str(p.evaluate())).toBe('[[1069,1558],[2337,3406]]');
  });
});

describe('THE EVALUATED PRODUCT HAS THE VALUE OF THE WRITTEN PRODUCT', () => {
  // The product is evaluated while `A` and `B` have no value. That result is
  // then evaluated after `A` and `B` are assigned matrices, and compared with
  // the product of the matrix literals in the written order.
  const a = ['List', ['List', 1, 2], ['List', 3, 4]];
  const b = ['List', ['List', 0, 1], ['List', 1, 1]];
  const literals = (x: unknown): unknown =>
    x === 'A'
      ? ['Matrix', a]
      : x === 'B'
        ? ['Matrix', b]
        : Array.isArray(x)
          ? x.map(literals)
          : x;
  test.each([
    [['Multiply', ['Power', 'A', 2], ['Power', 'B', 2]]],
    [['Multiply', ['Power', 'A', 2], 'B', ['Power', 'A', 2]]],
    [['Multiply', 'A', 'A', 'B', 'B']],
    [['Multiply', ['MatrixPower', ['Multiply', 'A', 'B'], 2], 'B']],
    [['Multiply', 'B', 'A', ['Power', 'A', 2]]],
    [['Multiply', ['Power', 'A', 2], ['Power', 'A', 3], 'B']],
    [['Divide', ['Power', 'A', 2], 'A']],
    [['MatrixPower', ['MatrixPower', 'A', 2], 1]],
  ])('%j', (product) => {
    const ce = engine();
    const symbolic = ce.box(product as any).evaluate();
    const direct = ce.box(literals(product) as any).evaluate();
    ce.assign('A', ce.box(a as any));
    ce.assign('B', ce.box(b as any));
    expect(str(symbolic.evaluate())).toBe(str(direct));
  });
});

describe('POWER OF A PRODUCT OR A QUOTIENT THAT CAN BE A MATRIX (CE-4076)', () => {
  const y = ['List', ['List', 1, 2], ['List', 3, 4]];
  const z = ['List', ['List', 0, 1], ['List', 1, 1]];
  const z2 = ['List', ['List', 2, 1], ['List', 1, 1]];

  test('3(Y·Z)^2 evaluated before Y and Z are matrices', () => {
    const ce = new ComputeEngine();
    ce.declare('Y', 'any');
    ce.declare('Z', 'any');
    const e = ce.box(['Multiply', 3, ['Power', ['Multiply', 'Y', 'Z'], 2]]);
    const s = { Y: ce.box(y as any), Z: ce.box(z as any) };
    expect(str(e.subs(s).evaluate())).toBe('[[48,81],[108,183]]');
    expect(str(e.evaluate())).toBe('3(Y * Z)^2');
    expect(str(e.evaluate().subs(s).evaluate())).toBe('[[48,81],[108,183]]');
  });

  test('expand((2 / Z)^2 + 1) does not read the inverse of Z', () => {
    const ce = new ComputeEngine();
    ce.declare('Z', 'any');
    const e = ce.box(['Expand', ['Add', ['Power', ['Divide', 2, 'Z'], 2], 1]]);
    const value = e.evaluate().subs({ Z: ce.box(z2 as any) });
    expect(str(value.evaluate())).toBe('[[6,7],[7,9]]');
  });

  // Each result is computed while the symbols have no value, then with the
  // matrices, and compared with the value of the expression as written.
  const YZ = ['Multiply', 'Y', 'Z'];
  const square = (x: unknown) => ['Power', x, 2];
  const quotient = ['Divide', 'Y', 'Z'];
  const inputs = [
    ['Multiply', 'x', square(['Multiply', 2, 'x', 'Y', 'Z'])],
    ['Multiply', 'Y', square(YZ)],
    ['Multiply', 3, square(['Negate', YZ])],
    ['Divide', 3, square(YZ)],
    ['Divide', square(YZ), YZ],
    square(quotient),
    ['Multiply', 3, square(quotient)],
    ['Multiply', 3, ['Power', quotient, -1]],
    ['Multiply', ['Divide', 2, 'Z'], ['Divide', 2, 'Z']],
    ['Power', ['Divide', 2, 'Z'], -2],
    ['Divide', 3, square('Y')],
    ['Divide', 3, ['Power', 'Y', -1]],
    ['Divide', 3, ['Power', YZ, -2]],
    ['Expand', ['Power', YZ, -1]],
  ];
  test.each(
    ['any', 'number | matrix', 'tensor<number>'].flatMap((type) =>
      inputs.map((input) => [type, input] as const)
    )
  )('with factors declared %s: %j', (type, input) => {
    const ce = new ComputeEngine();
    ce.declare('Y', type);
    ce.declare('Z', type);
    const literals = (x: unknown): unknown =>
      x === 'Y' ? y : x === 'Z' ? z2 : Array.isArray(x) ? x.map(literals) : x;
    ce.declare('x', 'number');
    const e = ce.box(input as any);
    const direct = ce.box(literals(input) as any).subs({ x: 5 });
    // `Expand` returns its result unevaluated: evaluate it too
    const expected = str(direct.evaluate().evaluate());
    expect(expected).toMatch(/^\[\[.*\]\]$/);
    const s = { Y: ce.box(y as any), Z: ce.box(z2 as any), x: ce.box(5) };
    for (const form of [e.evaluate(), e.simplify()])
      expect(str(form.subs(s).evaluate().evaluate())).toBe(expected);
  });

  test('calls of functions that are not declared', () => {
    const gh = ['Multiply', ['g', 'x'], ['h', 'x']];
    const f = (x: unknown) => str(new ComputeEngine().box(x as any).evaluate());
    expect(f(['Multiply', 3, square(gh)])).toBe('3(h(x) * g(x))^2');
    expect(f(square(gh))).toBe('(h(x) * g(x))^2');
    expect(f(['Multiply', square(['g', 'x']), square(['h', 'x'])])).toBe(
      'h(x)^2 * g(x)^2'
    );
    // In a product with no matrix, the powers of one term are combined
    expect(f(['Divide', square(gh), gh])).toBe('h(x) * g(x)');
    // A quotient by such a call is read as a quotient of numbers
    const quotient = square(['Divide', 2, ['g', 'x']]);
    const g2 = ['Divide', 4, square(['g', 'x'])];
    expect(f(['Subtract', quotient, g2])).toBe('0');
  });

  test('simplify() does not invert a quotient that can be a matrix', () => {
    const ce = new ComputeEngine();
    ce.declare('Y', 'any');
    ce.declare('d', 'real');
    const s = { Y: ce.box(y as any), d: ce.box(2), n: ce.box(2) };
    const power = ['Power', ['Divide', 'Y', 'd'], 'n'];
    const e = ce.box(['Divide', 1, power] as any);
    // The reciprocal of each entry of `(Y/2)^2`, which is
    // `[[7/4,5/2],[15/4,11/2]]`: a quotient by a matrix is element-wise
    expect(str(e.simplify().subs(s).evaluate())).toBe(
      '[[4/7,2/5],[4/15,2/11]]'
    );
  });

  test('the power of a product or a quotient of numbers is distributed', () => {
    const f = (x: unknown) => str(new ComputeEngine().box(x as any).evaluate());
    expect(f(['Multiply', 3, square(['Multiply', 'a', 'b'])])).toBe(
      '3a^2 * b^2'
    );
    expect(f(['Multiply', 3, square(['Divide', 'a', 'b'])])).toBe(
      '(3a^2) / b^2'
    );
  });
});

describe('QUOTIENT BY AN OPERAND THAT CAN BE A MATRIX (CE-4317)', () => {
  test('simplify() of Y^2 / Y keeps the value for a matrix', () => {
    const ce = new ComputeEngine();
    ce.declare('Y', 'any');
    const e = ce.box(['Divide', ['Power', 'Y', 2], 'Y']);
    const s = { Y: ce.box(['List', ['List', 1, 2], ['List', 3, 4]]) };
    expect(str(e.subs(s).evaluate())).toBe('[[7,5],[5,11/2]]');
    expect(str(e.simplify().subs(s).evaluate())).toBe('[[7,5],[5,11/2]]');
  });

  const square = (x: unknown) => ['Power', x, 2];
  const xY = ['Multiply', 'x', 'Y'];
  const next = ['Add', 'Y', 1];
  const inputs = [
    ['Divide', xY, 'Y'],
    ['Divide', ['Power', 'Y', 3], square('Y')],
    ['Divide', 'Y', square('Y')],
    ['Divide', square('Y'), xY],
    ['Divide', ['Multiply', 'Y', 'Z'], ['Multiply', 'Y', 'Z']],
    ['Divide', ['Add', square('Y'), -1], next],
    ['Add', ['Divide', 'Y', next], ['Divide', 1, next]],
  ];
  test.each(
    ['any', 'number | matrix', 'tensor<number>'].flatMap((type) =>
      inputs.map((input) => [type, input] as const)
    )
  )('with factors declared %s: %j', (type, input) => {
    const ce = new ComputeEngine();
    ce.declare('Y', type);
    ce.declare('Z', type);
    ce.declare('x', 'number');
    const s = {
      Y: ce.box(['List', ['List', 1, 2], ['List', 3, 4]]),
      Z: ce.box(['List', ['List', 2, 1], ['List', 1, 1]]),
      x: ce.box(5),
    };
    const value = (x: Expression) => str(x.subs(s).evaluate());
    const e = ce.box(input as any);
    const expected = value(e);
    expect(expected).toMatch(/^\[\[.*\]\]$/);
    expect(value(e.simplify())).toBe(expected);
    for (const operator of ['Cancel', 'PartialFraction'])
      expect(value(ce.box([operator, input, 'Y'] as any).evaluate())).toBe(
        expected
      );
  });

  test('a common factor of a scalar denominator is cancelled', () => {
    const ce = new ComputeEngine();
    ce.declare('Y', 'any');
    const f = (x: unknown) => str(ce.box(x as any).simplify());
    const denominator = ['Add', square('x'), -1];
    expect(f(['Divide', ['Multiply', 'Y', ['Add', 'x', 1]], denominator])).toBe(
      'Y / (x - 1)'
    );
    expect(f(['Divide', square('q'), 'q'])).toBe('q');
  });

  test('a factor with a call that can give a matrix is not cancelled', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'number');
    ce.declare('f', '(number) -> any');
    const f1 = ['f', 1];
    const input = [
      'Divide',
      ['Add', ['Multiply', 2, 'x'], ['Multiply', 2, f1]],
      ['Add', 'x', f1],
    ];
    const kept = '(2(x + f(1))) / (x + f(1))';
    expect(str(ce.box(['Cancel', input, 'x'] as any).evaluate())).toBe(kept);
    expect(str(ce.box(input as any).simplify())).toBe(kept);
  });

  test('a factor with a call of a host function is not cancelled (CE-4709)', () => {
    const ce = matrixFunctions('(broadcastable<real>) -> any');
    ce.declare('x', 'number');
    const f1 = ['f', 1];
    const q = [
      'Divide',
      ['Add', ['Multiply', 2, 'x'], ['Multiply', 2, f1]],
      ['Add', 'x', f1],
    ];
    const simplified = ce.box(q as any).simplify();
    expect(str(simplified)).toBe('(2(x + f(1))) / (x + f(1))');
    ce.assign('x', 5);
    expect(str(simplified.evaluate())).toBe('[[2,2],[2,2]]');
    expect(str(ce.box(q as any).evaluate())).toBe('[[2,2],[2,2]]');
  });

  test('a scalar factor of a denominator that can be a matrix is cancelled', () => {
    const ce = new ComputeEngine();
    ce.declare('Y', 'any');
    ce.declare('Z', 'any');
    ce.declare('x', 'number');
    const simplify = (x: unknown) => str(ce.box(x as any).simplify());
    const cancel = (x: unknown) =>
      str(ce.box(['Cancel', x, 'x'] as any).evaluate());
    const x1 = ['Add', 'x', 1];
    const x2 = ['Add', square('x'), -1];
    // Coefficients that are not integers
    const float = ['Divide', ['Multiply', 1.5, x1], ['Multiply', 'Y', x2]];
    expect(simplify(float)).toBe('1.5 / (Y * x - Y)');
    expect(cancel(float)).toBe('1.5 / (Y * x - Y)');
    // A coefficient that is not a polynomial
    expect(
      cancel([
        'Divide',
        'x',
        ['Add', square('x'), ['Multiply', 'x', ['Sin', 'Y']]],
      ])
    ).toBe('1 / (x + sin(Y))');
    // Two factors that can be matrices
    expect(cancel(['Divide', x1, ['Multiply', 'Y', 'Z', x2]])).toBe(
      '1 / (x * Y * Z - Y * Z)'
    );
  });
});

/** An engine with a host function `f` whose value for one number is a matrix. */
function matrixFunctions(signature: string): ComputeEngine {
  const ce = new ComputeEngine();
  const M = ['List', ['List', 1, 2], ['List', 3, 4]];
  const N = ['List', ['List', 0, 1], ['List', 1, 1]];
  ce.declare('f', {
    signature,
    evaluate: ([n], { engine }) => engine.box((n.isSame(1) ? M : N) as any),
  });
  return ce;
}

describe('PRODUCT OF CALLS OF A HOST FUNCTION WITH A BROADCASTABLE PARAMETER (CE-4709)', () => {
  test.each([
    'any',
    'value',
    'list',
    'matrix',
    'list<list<number>>',
    'number | matrix',
    'broadcastable<real>',
    'broadcastable<list<integer>>',
  ])('a declared result %s keeps the written order', (result) => {
    const ce = matrixFunctions(`(broadcastable<real>) -> ${result}`);
    const product = (a: number, b: number) =>
      str(ce.box(['Multiply', ['f', a], ['f', b]]).evaluate());
    expect(product(2, 1)).toBe('[[3,4],[4,6]]');
    expect(product(1, 2)).toBe('[[2,3],[4,7]]');
  });

  test('a result with a type variable keeps the written order', () => {
    const ce = matrixFunctions(
      '(broadcastable<T>) -> list<list<T>> where T: number'
    );
    expect(str(ce.box(['Multiply', ['f', 2], ['f', 1]]).evaluate())).toBe(
      '[[3,4],[4,6]]'
    );
  });

  test('a list result mapped over a list keeps the written order', () => {
    const ce = new ComputeEngine();
    ce.declare('f', {
      signature: '(broadcastable<real>) -> list<number>',
      evaluate: ([n], { engine }) =>
        engine.box(['List', n, ['Add', n, 1]]).evaluate(),
    });
    const [a, b] = [
      ['f', ['List', 3, 5]],
      ['f', ['List', 1, 2]],
    ];
    // [[3,4],[5,6]] · [[1,2],[2,3]]
    expect(str(ce.box(['Multiply', a, b] as any).evaluate())).toBe(
      '[[11,18],[17,28]]'
    );
  });

  test.each([
    '(broadcastable<real>) -> real',
    '(broadcastable<T>) -> T where T: number',
  ])('calls with a scalar result are sorted: %s', (signature) => {
    const ce = new ComputeEngine();
    ce.declare('f', { signature, evaluate: () => undefined });
    const product = (a: unknown, b: unknown) =>
      str(ce.box(['Multiply', ['f', a], ['f', b]] as any));
    expect(product(2, 1)).toBe('f(1) * f(2)');
    expect(product(['g', 2], ['g', 1])).toBe('f(g(1)) * f(g(2))');
  });
});

describe('A MATRIX POWER WITH THE EXPONENT 1', () => {
  test('MatrixPower(MatrixPower(A, 2), 1) evaluates to MatrixPower(A, 2)', () => {
    expect(
      str(ce.box(['MatrixPower', ['MatrixPower', 'A', 2], 1]).evaluate())
    ).toBe('MatrixPower(A, 2)');
  });
});

describe('A FACTOR OF UNKNOWN TYPE BETWEEN TWO POWERS OF ONE MATRIX', () => {
  // `g(A)` could be a matrix, so `A^2·g(A)·A^3` is not `A^5·g(A)` in
  // general. The canonical form of the product moves `g(A)` before the
  // matrices, because the canonical order treats a factor that is not
  // known to be a matrix as a scalar. So the merge cannot see that `g(A)`
  // was between the two powers.
  test.todo('A^2 g(A) A^3 does not merge the two powers of A');
});
