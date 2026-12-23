import { ComputeEngine } from '../../../../src/compute-engine';
import { simplifyTrigQuotient } from '../../../../src/compute-engine/symbolic/simplify-trig-sum';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

//
// `simplify()` cancels a common factor of a quotient that shows only after the
// functions of the multiples of an angle are written in one angle.
//

const ce = new ComputeEngine();
const simplify = (latex: string) => ce.parse(latex).simplify().toString();

/** The value of an Epsil program, as text. */
function run(source: string): string {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics).toEqual([]);
  return value!.toString();
}

describe('CE-4150: the common factors of a quotient of trigonometric functions', () => {
  test('the witness: the Gaussian curvature of a torus', () => {
    expect(
      run(`let K = (sin(u) * sin(2u) / 2 + cos(u)^3 - cos(u) * sin(u)^2 + 2c * cos(u)^2 + c^2 * cos(u)) / (c + cos(u))^3
[simplify(K), simplify(trigExpand(K))]`)
    ).toEqual('[cos(u) / (c + cos(u)),cos(u) / (c + cos(u))]');
  });

  test('the sine and the cosine have the same role', () => {
    expect(
      run(
        `simplify((cos(u) * sin(2u) / 2 + sin(u)^3 - sin(u) * cos(u)^2 + 2c * sin(u)^2 + c^2 * sin(u)) / (c + sin(u))^3)`
      )
    ).toEqual('sin(u) / (c + sin(u))');
  });

  test.each([
    [String.raw`\frac{\sin(2u)}{\sin(u)}`, '2cos(u)'],
    [String.raw`\frac{\sin(u)}{\sin(2u)}`, '1 / (2cos(u))'],
    [String.raw`\frac{1-\cos(2u)}{\sin(u)}`, '2sin(u)'],
    [String.raw`\frac{\sin(u)\sin(2u)}{1-\cos(2u)}`, 'cos(u)'],
    [String.raw`\frac{\sinh(2u)}{\cosh(u)}`, '2sinh(u)'],
    [String.raw`\frac{\cosh(2u)-1}{\sinh(u)}`, '2sinh(u)'],
    // The functions are written in the largest common submultiple of the
    // angles, `2u`.
    [String.raw`\frac{\sin(4u)}{\sin(2u)}`, '2cos(2u)'],
    [String.raw`\frac{\sin(u)}{\sin(\frac{u}{2})}`, '2cos(1/2 * u)'],
    [String.raw`\frac{\sqrt{2}\sin(2u)}{2\sin(u)}`, 'sqrt(2) * cos(u)'],
  ])('%s is %s', (latex, expected) => {
    expect(simplify(latex)).toEqual(expected);
  });

  test('the other factors stay as written', () => {
    expect(
      simplify(String.raw`\frac{(y+1)^9\sin(2u)}{(c+\cos(u))\sin(u)}`)
    ).toEqual('(2cos(u) * (y + 1)^9) / (c + cos(u))');
    expect(
      simplify(String.raw`\frac{\sin(2u)}{2\sin(u)(c+\cos(u))^2}`)
    ).toEqual('cos(u) / (c + cos(u))^2');
  });

  test('a quotient with no common factor, or whose result costs more, is kept', () => {
    for (const latex of [
      String.raw`\frac{\sin(2u)}{\cos(3u)+c}`,
      String.raw`\frac{\sin(2u)}{\sin(v)}`,
      String.raw`\frac{\sin(12u)}{\sin(u)}`,
      String.raw`\frac{\sin(2u)}{\sinh(u)}`,
    ])
      expect(simplifyTrigQuotient(ce.parse(latex))).toBeUndefined();
  });

  test('a decimal coefficient does not become exact', () => {
    expect(
      simplifyTrigQuotient(ce.parse(String.raw`\frac{0.5\sin(2u)}{\sin(u)}`))
    ).toBeUndefined();
  });

  test('two random draws are independent values', () => {
    const e = ce.box([
      'Divide',
      ['Sin', ['Multiply', 2, ['Random']]],
      ['Sin', ['Random']],
    ]);
    expect(simplifyTrigQuotient(e)).toBeUndefined();
  });

  test('a list angle keeps the list', () => {
    const engine = new ComputeEngine();
    engine.declare('L', 'list<real>');
    const e = engine.parse(String.raw`\frac{\sin(2L)}{\sin(L)}`);
    expect(simplifyTrigQuotient(e)).toBeUndefined();
  });

  test('a denominator with a constant of value 0 keeps the quotient', () => {
    const engine = new ComputeEngine();
    engine.declare('z', { type: 'real', isConstant: true, value: 0 });
    const e = engine.box([
      'Divide',
      ['Sin', ['Multiply', 2, 'u']],
      ['Multiply', 'z', ['Sin', 'u']],
    ]);
    expect(simplifyTrigQuotient(e)).toBeUndefined();
  });

  test('a common factor that is 0 for every angle does not cancel', () => {
    const engine = new ComputeEngine();
    engine.declare('z', { type: 'real', isConstant: true, value: 0 });
    for (const latex of [
      // `cos(u + π/2) + cos(u − π/2)` is `2cos(u)·cos(π/2)`
      String.raw`\frac{\sin(2u)(\cos(u+\frac{\pi}{2})+\cos(u-\frac{\pi}{2}))}{\sin(u)(\cos(u+\frac{\pi}{2})+\cos(u-\frac{\pi}{2}))}`,
      String.raw`\frac{z\sin(2u)+2z\sin(u)}{z\sin(u)+z\sin(u)\cos(u)}`,
      String.raw`\frac{\sin(2u)\sin(z)}{\sin(u+z)-\sin(u-z)}`,
    ])
      expect(simplifyTrigQuotient(engine.parse(latex))).toBeUndefined();
  });

  test('a constant that is not 0 can be in the common factor', () => {
    expect(
      simplify(String.raw`\frac{\sin(2u)(\pi+\cos(u))}{\sin(u)(\pi+\cos(u))^2}`)
    ).toEqual('(2cos(u)) / (cos(u) + pi)');
    expect(simplify(String.raw`\frac{\sin(2u)}{(\pi+1)\sin(u)}`)).toEqual(
      '(2cos(u)) / (1 + pi)'
    );
    // `ln(6) − ln(2) − ln(3)` is 0
    expect(
      simplifyTrigQuotient(
        ce.parse(String.raw`\frac{\sin(2u)}{(\ln(6)-\ln(2)-\ln(3))\sin(u)}`)
      )
    ).toBeUndefined();
  });

  test('the number of pairs of factors is limited', () => {
    const factors = (x: string, n: number) =>
      Array.from({ length: n }, (_, i) => ['Add', x, i + 1]);
    const quotient = (n: number) =>
      ce.box([
        'Divide',
        ['Multiply', ['Sin', ['Multiply', 2, 'u']], ...factors('x', n)],
        ['Multiply', ['Sin', 'u'], ...factors('y', n)],
      ] as any);
    expect(simplifyTrigQuotient(quotient(4))).toBeDefined();
    expect(simplifyTrigQuotient(quotient(60))).toBeUndefined();
  });

  test('the size of the polynomials is limited', () => {
    // The product of 40 sines has 2^40 monomials when its square is reduced.
    const sines = Array.from({ length: 40 }, (_, i) => ['Sin', `q_${i}`]);
    const e = ce.box([
      'Divide',
      ['Power', ['Multiply', ...sines], 2],
      ['Add', 'y', ['Multiply', ...sines]],
    ] as any);
    expect(simplifyTrigQuotient(e)).toBeUndefined();
  });

  test('a function that a user definition shadows has no identity', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      `function sin(x) { x + 1 }
simplify(hold(sin(2u) / sin(u)))`
    );
    expect(value?.has('Cos')).toBe(false);
  });

  test('the value is the same at a sample point', () => {
    for (const latex of [
      String.raw`\frac{\sin(3u)+\sin(u)}{\sin(2u)\cos(v)}`,
      String.raw`\frac{\tan(u)\cos(2u)}{\sin(2u)}`,
      String.raw`\frac{\sin(u+v)\sin(2u)}{\sin(u)(c+\cos(v))^2}`,
      String.raw`\frac{\sinh(4u)}{3\sinh(2u)\cosh(u)}`,
    ]) {
      const e = ce.parse(latex);
      const step = simplifyTrigQuotient(e);
      expect(step).toBeDefined();
      const at = { u: 0.7, v: 1.3, c: 0.4 };
      expect(step!.value.subs(at).N().re).toBeCloseTo(e.subs(at).N().re, 10);
    }
  });
});
