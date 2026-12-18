import { ComputeEngine } from '../../../../src/compute-engine';
import { negatedArgument } from '../../../../src/compute-engine/boxed-expression/negated-argument';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

//
// CE-3354: an odd or even function moves the sign out of an argument that is
// a product with a factor written negative (`2(−a − b)`).
//

const evaluate = (source: string) => {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics).toEqual([]);
  return value?.toString();
};

describe('CE-3354: an argument that is a product with a negative factor', () => {
  test('the witness', () => {
    expect(
      evaluate(`(simplify(erf(-a - b) + erf(a + b)),
 simplify(erf(2 * (-a - b)) + erf(2 * (a + b))),
 simplify(sin(c * (a + b)) + sin(c * (-a - b))))`)
    ).toEqual('(0, 0, 0)');
  });

  test('the normal distribution of two opposite values', () => {
    expect(
      evaluate(`Phi(x) = (1 + erf(x / sqrt(2))) / 2
simplify(Phi(a + b) + Phi(-a - b))`)
    ).toEqual('1');
  });

  test.each([
    'cos(c * (-a - b) / d) - cos(c * (a + b) / d)',
    'tanh(c * (-a - b)) + tanh(c * (a + b))',
    'sin(2 * (-a - b) + 3 * (-c - d)) + sin(2 * (a + b) + 3 * (c + d))',
    // Two factors written negative: the two changes of sign cancel.
    'sin(c * (-a - b) * (-d - k)) - sin(c * (a + b) * (d + k))',
    // A denominator written negative.
    'sin(-x / (c * (-d - k))) + sin(x / (c * (-d - k)))',
    'erf(-x / (2 * (-d - k))) + erf(x / (2 * (-d - k)))',
    'sin((-a - b) / (c * (-d - k))) + sin((a + b) / (c * (-d - k)))',
    'sin(a / (-d - k)) + sin(a / (d + k))',
    'sin((-a - b) / (-d - k)) - sin((a + b) / (d + k))',
  ])('%s is 0', (source) => {
    expect(evaluate(`simplify(${source})`)).toEqual('0');
  });

  test('the value is kept', () => {
    const ce = new ComputeEngine();
    const at = { a: 0.3, b: 0.4, c: 1.2, d: 0.7 };
    for (const argument of [
      ['Multiply', 'c', ['Add', ['Negate', 'a'], ['Negate', 'b']]],
      [
        'Multiply',
        ['Add', ['Negate', 'a'], ['Negate', 'b']],
        ['Add', ['Negate', 'c'], ['Negate', 'd']],
      ],
      ['Multiply', -2, ['Add', ['Negate', 'a'], ['Negate', 'b']]],
      ['Divide', 'a', ['Add', ['Negate', 'c'], ['Negate', 'd']]],
      [
        'Divide',
        ['Add', 'a', ['Negate', 'b']],
        ['Multiply', 'c', ['Add', ['Negate', 'd'], -1]],
      ],
    ])
      for (const f of ['Sin', 'Cos', 'Erf', 'Arctan', 'Sinh', 'Arccos']) {
        const e = ce.box([f, argument] as any);
        expect(e.simplify().subs(at).N().re).toBeCloseTo(e.subs(at).N().re, 12);
      }
  });

  test('a product of matrices keeps the order of its factors', () => {
    const ce = new ComputeEngine();
    ce.declare('A', 'matrix<2x2>');
    ce.declare('B', 'matrix<2x2>');
    const negative = ['Add', ['Negate', 'A'], ['Negate', 'B']];
    expect(
      ce.box(['Sin', ['Multiply', 'B', negative, 'A']] as any).simplify().json
    ).toEqual(['Negate', ['Sin', ['Multiply', 'B', ['Add', 'A', 'B'], 'A']]]);
  });

  test('a product declared not commutative keeps the order of its factors', () => {
    const ce = new ComputeEngine();
    ce.declare('Multiply', { commutative: false }, { extend: true });
    const negative = ['Add', ['Negate', 'a'], ['Negate', 'b']];
    // `simplify()` does not apply the sign rule to such a product, so the
    // function that the rule calls is tested.
    const argument = ce.box(['Multiply', 'z', negative, 'y'] as any);
    expect(negatedArgument(argument)?.inner.json).toEqual([
      'Multiply',
      'z',
      ['Add', 'a', 'b'],
      'y',
    ]);
  });

  test('a product with an ellipsis moves only the sign of its first literal', () => {
    const ce = new ComputeEngine();
    const simplify = (s: string) => ce.parse(s).simplify().json;
    expect(simplify(String.raw`\sin(-2\cdot 4\cdots n)`)).toEqual([
      'Negate',
      ['Sin', ['Multiply', 2, 4, 'ContinuationPlaceholder', 'n']],
    ]);
    expect(simplify(String.raw`\sin((-a-b)\cdot 4\cdots n)`)).toEqual(
      ce.parse(String.raw`\sin((-a-b)\cdot 4\cdots n)`).json
    );
  });
});
