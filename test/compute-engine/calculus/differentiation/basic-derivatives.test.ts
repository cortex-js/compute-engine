import { engine } from '../../../utils';

function evaluate(expr: string): string {
  return engine.parse(expr).evaluate().toString();
}

describe('DERIVATION', () => {
  test('basic derivative', () =>
    expect(evaluate('\\frac{d}{dx} x^2')).toMatchInlineSnapshot(`2x`));

  test('partial derivative', () =>
    expect(evaluate('\\frac{d}{dx} tx^2')).toMatchInlineSnapshot(`2t * x`));

  test('to constant', () =>
    expect(evaluate('\\frac{d}{dx} 3x')).toMatchInlineSnapshot(`3`));

  test('no variable', () =>
    expect(evaluate('\\frac{d}{dx} 3t')).toMatchInlineSnapshot(`0`));

  // Issue #230: Root operator should be differentiated correctly
  test('cube root derivative', () =>
    expect(evaluate('\\frac{d}{dx} \\sqrt[3]{x}')).toMatchInlineSnapshot(
      `1 / (3x^(2/3))`
    ));

  test('fifth root derivative', () =>
    expect(evaluate('\\frac{d}{dx} \\sqrt[5]{x}')).toMatchInlineSnapshot(
      `1 / (5x^(4/5))`
    ));

  test('root with chain rule', () =>
    expect(evaluate('\\frac{d}{dx} \\sqrt[3]{x^2 + 1}')).toMatchInlineSnapshot(
      `(2x) / (3(x^2 + 1)^(2/3))`
    ));

  test('root of constant', () =>
    expect(evaluate('\\frac{d}{dx} \\sqrt[3]{5}')).toMatchInlineSnapshot(`0`));

  // Edge cases for Root derivatives
  test('root with product rule', () =>
    expect(evaluate('\\frac{d}{dx} x \\sqrt[3]{x}')).toMatchInlineSnapshot(
      `4/3 * root(3)(x)`
    ));

  test('root in denominator', () =>
    expect(
      evaluate('\\frac{d}{dx} \\frac{1}{\\sqrt[3]{x}}')
    ).toMatchInlineSnapshot(`-1 / (3x^(4/3))`));

  test('second derivative of root', () =>
    expect(
      evaluate('\\frac{d}{dx} \\frac{d}{dx} \\sqrt[3]{x}')
    ).toMatchInlineSnapshot(`-2 / (9x^(5/3))`));

  test('root with polynomial', () =>
    expect(
      evaluate('\\frac{d}{dx} \\sqrt[4]{x^3 - 2x + 1}')
    ).toMatchInlineSnapshot(`(3x^2 - 2) / (4(x^3 - 2x + 1)^(3/4))`));

  test('nested roots', () =>
    expect(
      evaluate('\\frac{d}{dx} \\sqrt{\\sqrt[3]{x}}')
    ).toMatchInlineSnapshot(`1 / (6x^(2/3) * sqrt(root(3)(x)))`));

  test('D(f(x), x) type is number when f returns number', () => {
    engine.assign('f', engine.expr(['Function', ['Multiply', 'x', 2], 'x']));
    const expr = engine.parse("f'(x)");
    expect(expr.type.matches('number')).toBe(true);
  });

  test("f''(x) nested derivative type is numeric", () => {
    engine.assign('f', engine.expr(['Function', ['Power', 'x', 3], 'x']));
    const expr = engine.parse("f''(x)");
    expect(expr.type.matches('number')).toBe(true);
  });
});

// Regression: a `D` node with no operand (produced e.g. when upstream LaTeX
// parsing drops an argument, as in Desmos `D\left[1\right]` list indexing)
// must not throw `Cannot read properties of undefined (reading 'canonical')`
// out of the canonical/evaluate handlers (which box.ts catches and logs to
// stderr, masking the failure).
describe('D with no operand does not crash', () => {
  let errorSpy: jest.SpyInstance;
  beforeAll(() => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterAll(() => errorSpy.mockRestore());

  test('canonicalizing D() does not log an internal error', () => {
    // The missing operand is marked, as for any operator that requires one.
    const canon = engine.box(['D']);
    expect(canon.json).toEqual(['D', ['Error', "'missing'"]]);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  test('evaluating D() does not log an internal error', () => {
    const result = engine.box(['D'], { canonical: false }).evaluate();
    expect(result.json).toEqual([
      'Error',
      "'missing'",
      ['ErrorTrace', ['ErrorFrame', "'D'", 1]],
    ]);
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
