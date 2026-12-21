import { ComputeEngine } from '../../../../src/compute-engine';
import { isNegationOf } from '../../../../src/compute-engine/symbolic/simplify-odd-even-sum';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

//
// CE-3463: in a sum, `f(u)` and `f(v)` combine for an odd or even `f` when
// `v` is the negation of `u`, also when neither argument is written with a
// minus sign in front (`a − b` and `b − a`).
//

const evaluate = (source: string) => {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics).toEqual([]);
  return value?.toString();
};

describe('CE-3463: two calls of an odd or even function with opposite arguments', () => {
  test('the witness', () => {
    expect(
      evaluate(`(simplify(erf(a - b) + erf(b - a)),
 simplify(cos(a - b) - cos(b - a)),
 simplify(abs(a - b) - abs(b - a)),
 simplify(sin(c * (a - b)) + sin(c * (b - a))))`)
    ).toEqual('(0, 0, 0, 0)');
  });

  test('the put-call parity of the Black-Scholes model', () => {
    expect(
      evaluate(`Phi(x) = (1 + erf(x / sqrt(2))) / 2
d1(S, K, T, r, sigma) = (ln(S / K) + (r + sigma^2 / 2) * T) / (sigma * sqrt(T))
d2(S, K, T, r, sigma) = d1(S, K, T, r, sigma) - sigma * sqrt(T)
bsCall(S, K, T, r, sigma) =
  S * Phi(d1(S, K, T, r, sigma)) - K * exp(-r * T) * Phi(d2(S, K, T, r, sigma))
bsPut(S, K, T, r, sigma) = K * exp(-r * T) * Phi(-d2(S, K, T, r, sigma))
  - S * Phi(-d1(S, K, T, r, sigma))
simplify(bsCall(S, K, T, r, sigma) - bsPut(S, K, T, r, sigma) - (S - K * exp(-r * T)))`)
    ).toEqual('0');
  });

  test.each([
    ['sin(a - b) + sin(b - a)', '0'],
    ['tan((a - b) / c) + tan((b - a) / c)', '0'],
    ['sinh(2a - 3b) + sinh(3b - 2a)', '0'],
    ['arctan(a - b) + arctan(b - a)', '0'],
    ['cosh(a - b) - cosh(b - a)', '0'],
    ['x * sin(a - b) + x * sin(b - a)', '0'],
    // A factored coefficient stays factored when the term is rebuilt.
    ['2(x + 1)(y + 1) * erf(a - b) + 2(x + 1)(y + 1) * erf(b - a)', '0'],
    ['abs(a - b) - abs(b - a) + 1', '1'],
    ['erf(a - b) + 2erf(b - a)', 'erf(-a + b)'],
    ['cos(a - b) + 3cos(b - a)', '4cos(-a + b)'],
  ])('%s', (source, expected) => {
    expect(evaluate(`simplify(${source})`)).toEqual(
      evaluate(`simplify(${expected})`)
    );
  });

  test('the value is kept', () => {
    const ce = new ComputeEngine();
    const at = { a: 0.3, b: 1.1, c: 1.7 };
    for (const latex of [
      String.raw`\operatorname{erf}(a-b)+2\operatorname{erf}(b-a)`,
      String.raw`\cos(a-b)+3\cos(b-a)`,
      String.raw`c\sin(a-b)-\sin(b-a)`,
      String.raw`|a-b|+|b-a|`,
    ]) {
      const e = ce.parse(latex);
      expect(e.simplify().subs(at).N().re).toBeCloseTo(e.subs(at).N().re, 12);
    }
  });

  test('two calls whose terms do not combine are not rewritten', () => {
    expect(evaluate('simplify(sin(1 - x) + sin(x - 2))')).toEqual(
      evaluate('sin(1 - x) + sin(x - 2)')
    );
    expect(evaluate('simplify(sin(a - b) * y + sin(b - a) * z)')).toEqual(
      evaluate('sin(a - b) * y + sin(b - a) * z')
    );
  });

  test('a function that shadows the library function has no sign rule', () => {
    expect(
      evaluate(`function erf(x) { x^2 }
simplify(erf(a - b) + erf(b - a))`)
    ).not.toEqual('0');
  });

  test('isNegationOf() compares the factors of a product by position', () => {
    const ce = new ComputeEngine();
    const negation = (u: unknown, v: unknown) =>
      isNegationOf(ce.box(u as any), ce.box(v as any));
    const d = ['Add', 'a', ['Negate', 'b']];
    const e = ['Add', ['Negate', 'a'], 'b'];
    expect(negation(d, e)).toBe(true);
    expect(negation(['Multiply', 'c', d], ['Multiply', 'c', e])).toBe(true);
    expect(negation(['Divide', d, 'c'], ['Divide', e, 'c'])).toBe(true);
    expect(negation(['Divide', 'c', d], ['Divide', 'c', e])).toBe(true);
    // Two factors negated: the product is the same.
    expect(
      negation(
        ['Multiply', 'c', d, ['Add', 'x', -1]],
        ['Multiply', 'c', e, ['Add', ['Negate', 'x'], 1]]
      )
    ).toBe(false);
    expect(negation(d, ['Add', 'a', 'b'])).toBe(false);
    ce.declare('A', 'matrix<2x2>');
    ce.declare('B', 'matrix<2x2>');
    expect(
      negation(['Multiply', 'A', 'B'], ['Multiply', 'B', ['Negate', 'A']])
    ).toBe(false);
  });
});
