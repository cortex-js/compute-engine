/**
 * A zero factor beside a variable with an assigned value is not folded to
 * `0` by any spelling of the product: the product keeps the value the
 * variable holds when it is evaluated. Before 2026-09-30 `w.mul(0)` and a
 * canonical `Multiply(0, w)` kept `0w`, but `w.mul(ce.Zero)`,
 * `ce.Zero.mul(w)` and the `mul()` function folded it to `0`, which hid a
 * `NaN` held by `w`.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { mul } from '../../../src/compute-engine/boxed-expression/arithmetic-mul-div';
import { withZeroProductsKept } from '../../../src/compute-engine/boxed-expression/hidden-values';
import { withValueShield } from '../../../src/compute-engine/boxed-expression/utils';

describe('ZERO TIMES A VARIABLE WITH AN ASSIGNED VALUE', () => {
  const ce = new ComputeEngine();
  ce.assign('w', ce.NaN);
  const w = ce.symbol('w');

  test.each([
    ['w.mul(0)', () => w.mul(0)],
    ['w.mul(ce.Zero)', () => w.mul(ce.Zero)],
    ['ce.Zero.mul(w)', () => ce.Zero.mul(w)],
    ['mul(0, w)', () => mul(ce.Zero, w)],
    ['box', () => ce.box(['Multiply', 0, 'w'])],
  ])('%s keeps the product and evaluates to NaN', (_, make) => {
    const e = make();
    expect(e.toString()).toBe('0w');
    expect(e.evaluate().isNaN).toBe(true);
  });

  test('the product follows a later assignment', () => {
    const local = new ComputeEngine();
    local.assign('u', local.NaN);
    const e = local.symbol('u').mul(local.Zero);
    expect(e.evaluate().isNaN).toBe(true);
    local.assign('u', 4);
    expect(e.evaluate().toString()).toBe('0');
  });

  test('a free symbol still folds', () => {
    expect(ce.symbol('x').mul(ce.Zero).toString()).toBe('0');
    expect(mul(ce.Zero, ce.symbol('x'), w).toString()).toBe('0w');
  });

  test('an expression that reads the variable keeps the product', () => {
    expect(mul(ce.Zero, ce.box(['Sin', 'w'])).toString()).toBe('0sin(w)');
  });

  test('an infinite factor is still the indeterminate form', () => {
    expect(mul(ce.Zero, ce.PositiveInfinity, w).isNaN).toBe(true);
  });

  test('a product that contains the variable keeps the product', () => {
    // The nested product is flattened, then `0·2` is folded: the fold must
    // still keep `w`, as it does for `Multiply(0, w)`.
    const local = new ComputeEngine();
    local.assign('u', 4);
    const twoU = local.box(['Multiply', 2, 'u']);
    const products = [
      local.Zero.mul(twoU),
      mul(local.Zero, twoU),
      local.box(['Multiply', 0, 2, 'u']),
      local.box(['Multiply', 0, ['Multiply', 2, 'u']]),
    ];
    for (const e of products) expect(e.toString()).toBe('0u');
    local.assign('u', local.NaN);
    for (const e of products) expect(e.evaluate().isNaN).toBe(true);
    // The canonical fold does not read the value held when it is boxed.
    expect(local.box(['Multiply', 0, 2, 'u']).toString()).toBe('0u');
  });

  test('mul(0) is mul(ce.Zero) for each kind of factor', () => {
    const local = new ComputeEngine();
    local.declare('L', 'list<real>');
    local.declare('T', 'tuple<real, real>');
    local.assign('w', 4);
    const infinite = ['Multiply', 'x', 'PositiveInfinity'];
    for (const [factor, expected] of [
      [['Sin', 'x'], 0],
      [
        ['Cos', 'w'],
        ['Multiply', 0, ['Cos', 'w']],
      ],
      [['Ln', infinite], 'NaN'],
      [
        ['List', 2, 1],
        ['List', 0, 0],
      ],
      [
        ['Tuple', 1, 2],
        ['Tuple', 0, 0],
      ],
      ['L', ['Multiply', 0, 'L']],
      ['T', ['Multiply', 0, 'T']],
      [
        ['Error', "'bad'"],
        ['Error', "'bad'"],
      ],
    ] as any[]) {
      const x = local.box(factor);
      expect(x.mul(0).json).toEqual(expected);
      expect(x.mul(local.Zero).json).toEqual(expected);
      expect(x.mul(local._numericValue(0)).json).toEqual(expected);
    }
  });

  test('a symbol that is infinite by its type or its constant value', () => {
    const local = new ComputeEngine();
    local.declare('i', 'infinity');
    local.declare('n', 'nan');
    local.declare('c', { isConstant: true, value: Infinity, type: 'number' });
    for (const name of ['i', 'n', 'c'])
      for (const x of [local.symbol(name), local.box(['Ln', name])]) {
        expect(x.mul(0).isNaN).toBe(true);
        expect(x.mul(local.Zero).isNaN).toBe(true);
      }
  });

  test('simplify() does not make a point of zeros the number 0', () => {
    const local = new ComputeEngine();
    local.declare('T', 'tuple<real, real>');
    local.assign('P', local.box(['Tuple', 1, 2]));
    for (const [latex, value] of [
      ['0\\cdot\\frac{(1,2)+(3,4)}{2}', '(0, 0)'],
      ['0\\cdot\\frac{P+(3,4)}{x}', '(0, 0)'],
      ['\\frac{0P}{x}', '(0, 0)'],
    ])
      expect(local.parse(latex).simplify().evaluate().toString()).toBe(value);
    for (const latex of ['\\frac{0T}{x}', '0\\cdot\\frac{T(x+1)}{x}']) {
      expect(local.parse(latex).simplify().isSame(0)).toBe(false);
      expect(local.parse(latex).evaluate().isSame(0)).toBe(false);
    }
    // A common factor beside a point is still cancelled
    expect(local.parse('\\frac{(x^2-1)T}{x-1}').simplify().toString()).toBe(
      'T * x + T'
    );
  });

  test('a point times 0 is a point of zeros, not an incompatible type', () => {
    const local = new ComputeEngine();
    const p = ['Multiply', 0, 'x', ['Tuple', 1, 2]] as any;
    expect(local.box(p).simplify().json).toEqual(['Tuple', 0, 0]);
    expect(local.box(['Expand', p]).evaluate().evaluate().json).toEqual([
      'Tuple',
      0,
      0,
    ]);
  });

  test('a float factor is kept beside the held variable', () => {
    // With `u := ∞`, `0 · 2.5 · u` is `NaN` (a float meets the
    // indeterminate form), not `NaN`.
    const local = new ComputeEngine();
    local.assign('u', local.PositiveInfinity);
    const u = local.symbol('u');
    const e = mul(local.Zero, local.number(2.5), u);
    expect(e.evaluate().isNaN).toBe(true);
    local.assign('u', 4);
    expect(e.evaluate().isSame(0)).toBe(true);
  });

  test('a float zero is kept once', () => {
    // The float zero is the zero factor, and not also a float factor kept
    // beside the held variable: `0.0 · u` was `0 · 0 · u`.
    const local = new ComputeEngine();
    local.assign('u', local.NaN);
    const zero = local.box({ num: '0.0' });
    const u = local.symbol('u');
    for (const e of [zero.mul(u), u.mul(zero), mul(zero, u)])
      expect(e.json).toEqual(['Multiply', { num: '0.0' }, 'u']);
  });

  test('CE-4621: a variable whose value is hidden folds as a free symbol', () => {
    const local = new ComputeEngine();
    local.assign('u', 4);
    const u = local.symbol('u');
    const products = () =>
      [
        u.mul(0),
        u.mul(local.Zero),
        local.Zero.mul(u),
        mul(local.Zero, u),
        mul(local.Zero, local.box(['Multiply', 2, 'u'])),
      ].map((e) => e.toString());
    const kept = Array(5).fill('0u');
    expect(products()).toEqual(kept);
    withValueShield(local, ['u'], () => {
      expect(products()).toEqual(Array(5).fill('0'));
      // The code that takes a limit reads the product.
      withZeroProductsKept(() => expect(products()).toEqual(kept));
    });
    expect(products()).toEqual(kept);
    // The canonical form keeps the product of a free symbol too.
    expect(local.box(['Multiply', 0, 2, 'free']).json).toEqual([
      'Multiply',
      0,
      'free',
    ]);
  });

  test.each([
    ['a tuple', ['Tuple', 2, 3], '(0, 0)'],
    ['an infinity', { num: '+Infinity' }, 'NaN'],
    ['a quantity', ['Quantity', 3, 'm'], undefined],
  ])(
    'CE-4621: %s whose value is hidden keeps the product',
    (_, value, expected) => {
      const local = new ComputeEngine();
      local.assign('u', local.box(value as any).evaluate());
      const u = local.symbol('u');
      const products = withValueShield(local, ['u'], () => [
        u.mul(0),
        u.mul(local.Zero),
        local.Zero.mul(u),
      ]);
      for (const e of products) {
        expect(e.toString()).toBe('0u');
        if (expected) expect(e.evaluate().toString()).toBe(expected);
      }
    }
  );

  test.each(['tuple<real, real>', 'quantity'])(
    'CE-4621: a symbol of type %s with no value keeps the product',
    (type) => {
      const local = new ComputeEngine();
      local.declare('u', type);
      const u = local.symbol('u');
      for (const e of [u.mul(0), u.mul(local.Zero), local.Zero.mul(u)])
        expect(e.toString()).toBe('0u');
    }
  );

  test('CE-4621: `simplify()` does not divide a list by itself when an element is a variable with a value', () => {
    const local = new ComputeEngine();
    local.assign('u', 0);
    const quotient = local.box(['Divide', ['List', 'u', 1], ['List', 'u', 1]]);
    expect(quotient.simplify().evaluate().toString()).toBe('[NaN,1]');
  });

  test('a factor that cannot be a number is not absorbed', () => {
    const err = mul(ce.Zero, ce.error('foo'), w);
    expect(err.toString()).toBe(mul(ce.Zero, ce.error('foo')).toString());
    expect(mul(ce.Zero, ce.string('abc'), w).toString()).not.toBe('0w');
  });
});
