import { ComputeEngine } from '../../../src/compute-engine';

// CE-2316: the series engine selected its Laurent data at a pole of `Gamma`,
// `Digamma`, `Trigamma`, `PolyGamma` or `Zeta`, and its named expansions
// (`Beta`, `Root`, `Ln`, ...), by the operator name, so a user definition of
// one of these names got the series of the library function.

function withUserFunction(
  name: string,
  signature: string,
  body: unknown[]
): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare(name, signature);
  ce.expr(['Assign', name, body] as never).evaluate();
  return ce;
}

function series(
  ce: ComputeEngine,
  f: unknown,
  at: number,
  order: number
): string {
  return ce
    .expr(['Series', f, 'x', at, order] as never)
    .evaluate()
    .toString();
}

describe('CE-2316: a series at a pole reads the binding of the call', () => {
  test.each([
    ['Gamma', 0],
    ['Digamma', 0],
    ['Trigamma', 0],
    ['Zeta', 1],
  ] as const)('a user function %s at %d', (name, at) => {
    const ce = withUserFunction(name, '(number) -> number', [
      'Function',
      42,
      't',
    ]);
    // It was the Laurent series of the library function, `1/x - EulerGamma
    // + ...` for `Gamma`.
    expect(series(ce, [name, 'x'], at, 2)).toBe('42');
  });

  test('an extension of Gamma that replaces evaluate', () => {
    const ce = new ComputeEngine();
    ce.declare(
      'Gamma',
      { evaluate: () => ce.number(42) },
      { extend: true }
    );
    expect(series(ce, ['Gamma', 'x'], 0, 2)).toBe('42 + BigO(x^5)');
  });

  test('a user Beta gets no Gamma-quotient expansion', () => {
    const ce = withUserFunction('Beta', '(number, number) -> number', [
      'Function',
      42,
      'a',
      'b',
    ]);
    // It was the Laurent series of `Gamma(x) Gamma(2) / Gamma(x + 2)`.
    expect(
      ce
        .expr(['Series', ['Beta', 'x', 2], 'x', 0, 2])
        .evaluate()
        .operator
    ).toBe('Series');
  });

  test('a user Root gets no root expansion', () => {
    const ce = withUserFunction('Root', '(number, number) -> number', [
      'Function',
      42,
      'a',
      'b',
    ]);
    // It was `1 + 1/3 * x - 1/9 * x^2 + BigO(x^3)`, the series of the cube root.
    expect(series(ce, ['Root', ['Add', 1, 'x'], 3], 0, 2)).toBe(
      '42 + BigO(x^3)'
    );
  });

  test('the library functions keep their Laurent series', () => {
    const ce = new ComputeEngine();
    expect(series(ce, ['Gamma', 'x'], 0, 1)).toBe(
      `1 / x - "EulerGamma" + 1/2 * x * (1/6 * pi^2 + "EulerGamma"^2) + BigO(x^2)`
    );
    expect(series(ce, ['Zeta', 'x'], 1, 1)).toBe(
      `1 / (x - 1) + "EulerGamma" - (x - 1) * StieltjesGamma(1) + BigO((x - 1)^2)`
    );
  });
});
