import { ComputeEngine } from '../../../../src/compute-engine';
import { together } from '../../../../src/compute-engine/boxed-expression/factor';
import { cancelCommonFactors } from '../../../../src/compute-engine/boxed-expression/polynomials';
import { simplifyTrigSum } from '../../../../src/compute-engine/symbolic/simplify-trig-sum';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

//
// CE-3116: `simplify()` reduces a sum that is always zero when its terms are
// an odd function of two arguments that are each other's negation, a sum of
// quotients over one denominator whose numerator is the zero polynomial, or
// a sum of compound quotients (a quotient in a numerator or a denominator).
//

const ce = new ComputeEngine();
const simplify = (latex: string) => ce.parse(latex).simplify().json;

describe('CE-3116: an odd or even function of an argument written negative', () => {
  test('the witness: the parity of the prices of a call and a put', () => {
    expect(
      simplify(
        String.raw`\operatorname{erf}(\frac{a+c}{d})+\operatorname{erf}(\frac{-a-c}{d})`
      )
    ).toEqual(0);
  });

  test('a sum, a product and a quotient written with a minus sign in front', () => {
    expect(
      simplify(String.raw`\operatorname{erf}(a+c)+\operatorname{erf}(-a-c)`)
    ).toEqual(0);
    expect(simplify(String.raw`\sin(-2x)+\sin(2x)`)).toEqual(0);
    expect(simplify(String.raw`\cos(-2x)-\cos(2x)`)).toEqual(0);
    expect(
      simplify(String.raw`\tanh(\frac{-a}{b})+\tanh(\frac{a}{b})`)
    ).toEqual(0);
    expect(simplify(String.raw`\sin(-\frac{x}{2})`)).toEqual([
      'Negate',
      ['Sin', ['Multiply', ['Rational', 1, 2], 'x']],
    ]);
    expect(simplify(String.raw`\cos(-x-1)`)).toEqual(['Cos', ['Add', 'x', 1]]);
  });

  test('an inverse function reflects an argument written negative', () => {
    expect(simplify(String.raw`\arccos(-2x)`)).toEqual([
      'Add',
      ['Negate', ['Arccos', ['Multiply', 2, 'x']]],
      'Pi',
    ]);
  });

  test('an argument with a term that is not written negative keeps its sign', () => {
    // `1 − x` is not the negation of a sum written with a plus sign: the sign
    // stays in the argument.
    expect(simplify(String.raw`\sin(1-x)`)).toEqual([
      'Sin',
      ['Add', ['Negate', 'x'], 1],
    ]);
  });
});

describe('CE-3116: a sum of quotients whose numerator over one denominator is zero', () => {
  test('the transfer function of a filter, in several unknowns', () => {
    expect(
      simplify(String.raw`-\frac{1}{CLs^2+CRs+1}-\frac{1}{-CLs^2-CRs-1}`)
    ).toEqual(0);
    expect(simplify(String.raw`-\frac{1}{x^2+x+1}-\frac{1}{-x^2-x-1}`)).toEqual(
      0
    );
  });

  test('cancelCommonFactors() reads a zero numerator as 0 for every variable', () => {
    const t = together(
      ce.parse(String.raw`-\frac{1}{CLs^2+CRs+1}-\frac{1}{-CLs^2-CRs-1}`)
    );
    for (const v of ['C', 'L', 'R', 's'])
      expect(cancelCommonFactors(t, v).json).toEqual(0);
  });

  test('a zero numerator over a zero denominator is kept', () => {
    const zero = ce.parse('xy-xy');
    expect(zero.operator).toEqual('Add');
    const q = ce._fn('Divide', [zero, zero]);
    expect(cancelCommonFactors(q, 'x').json).not.toEqual(0);
  });
});

describe('CE-3116: a sum of compound quotients', () => {
  test('the witness: a rational function in two unknowns', () => {
    expect(
      simplify(
        String.raw`\frac{bp}{b(\frac{p-1}{b}+p)+1}+\frac{p-1}{\frac{1-p}{b}-p+1}`
      )
    ).toEqual(0);
    expect(
      simplify(String.raw`\frac{x}{\frac{x}{y}+1}-\frac{y}{\frac{y}{x}+1}`)
    ).toEqual(0);
  });

  test('together() puts a compound quotient over one denominator', () => {
    const t = together(ce.parse(String.raw`\frac{x}{\frac{x}{y}+1}`));
    expect(t.operator).toEqual('Divide');
    expect(t.op1.has('Divide') || t.op2.has('Divide')).toBe(false);
    for (const [x, y] of [
      [0.3, 1.7],
      [2.5, -0.4],
    ])
      expect(t.subs({ x, y }).N().re).toBeCloseTo(x / (x / y + 1), 12);
  });

  test('the operator Together puts a compound quotient over one denominator', () => {
    expect(
      ce
        .box([
          'Together',
          ['Divide', 1, ['Add', ['Divide', 1, 'x'], ['Divide', 1, 'y']]],
        ])
        .evaluate().json
    ).toEqual(['Divide', ['Multiply', 'x', 'y'], ['Add', 'x', 'y']]);
  });

  test('a compound quotient of matrices is kept', () => {
    const me = new ComputeEngine();
    me.declare('A', 'matrix<2x2>');
    me.declare('B', 'matrix<2x2>');
    const q = me.box(['Divide', 'A', ['Add', ['Divide', 1, 'B'], 1]]);
    expect(together(q).isSame(q)).toBe(true);
  });

  test('an inner quotient by zero is kept', () => {
    // `2/(x/0)` holds `0/0` at `x = 0`: it is not `(2·0)/x`.
    const q = ce._fn('Divide', [
      ce.number(2),
      ce._fn('Divide', [ce.symbol('x'), ce.Zero]),
    ]);
    expect(together(q).json).toEqual(['Divide', 2, ['Divide', 'x', 0]]);
  });

  test('a sum of compound quotients that is not zero keeps its value', () => {
    const e = ce.parse(
      String.raw`\frac{bp}{b(\frac{p-1}{b}+p)+1}+\frac{p}{\frac{1-p}{b}-p+1}`
    );
    const s = e.simplify();
    for (const pt of [
      { b: 2.1, p: 0.25 },
      { b: 0.7, p: 1.75 },
    ])
      expect(s.subs(pt).N().re).toBeCloseTo(e.subs(pt).N().re, 10);
  });
});

describe('CE-3816: a sum of trigonometric functions that does not depend on the angles', () => {
  test('the witness', () => {
    const { value, diagnostics } = executeEpsil(
      new ComputeEngine(),
      `[simplify(cos(2x) - (1 - 2 * sin(x)^2)),
simplify(tan(x) * cos(x) - sin(x)),
simplify(sin(x)^4 - cos(x)^4 - (sin(x)^2 - cos(x)^2)),
simplify(sin(3x) - (3 * sin(x) - 4 * sin(x)^3))]`
    );
    expect(diagnostics).toEqual([]);
    expect(value?.toString()).toEqual('[0,0,0,0]');
  });

  test.each([
    // Several angles, a half angle and a common divisor of the angles
    [String.raw`\sin(x+y)-\sin(x)\cos(y)-\cos(x)\sin(y)`, 0],
    [String.raw`\cos(2x-y)-\cos(2x)\cos(y)-\sin(2x)\sin(y)`, 0],
    [String.raw`\cos(x)-1+2\sin(\frac{x}{2})^2`, 0],
    [
      String.raw`\cos(\frac{x}{2})-\cos(\frac{x}{6})(4\cos(\frac{x}{6})^2-3)`,
      0,
    ],
    // Quotients
    [String.raw`\tan(2x)-\frac{2\tan(x)}{1-\tan(x)^2}`, 0],
    [String.raw`\frac{\sin(2t)}{2\sin(t)^2}-\cot(t)`, 0],
    [String.raw`-\cos(2t)-\sin(t)^2+\frac{\sin(2t)^2}{4\sin(t)^2}`, 0],
    [String.raw`\tan(x)+\cot(x)-2\csc(2x)`, 0],
    // A symbolic or an irrational coefficient
    [String.raw`a\cos(2x)+2a\sin(x)^2-a`, 0],
    [String.raw`\sqrt{3}\cos(2x)+2\sqrt{3}\sin(x)^2-\sqrt{3}`, 0],
    // An irrational coefficient of an angle, and a power of a sum in an angle
    [String.raw`\cos(2\sqrt{2}x)-1+2\sin(\sqrt{2}x)^2`, 0],
    [String.raw`\cos(2(x+y)^2)-1+2\sin((x+y)^2)^2`, 0],
    // Hyperbolic functions
    [String.raw`\sinh(2x)-2\sinh(x)\cosh(x)`, 0],
    [String.raw`\cosh(2x)-1-2\sinh(x)^2`, 0],
    [String.raw`\frac{\cos(x)}{a+\cos(x)}+\frac{a}{a+\cos(x)}-1`, 0],
    // A value that is not 0
    [String.raw`r^2\sinh(x)^2-r^2\cosh(x)^2`, ['Negate', ['Power', 'r', 2]]],
    [String.raw`a\sec(x)^2-a\tan(x)^2`, 'a'],
    [String.raw`\frac{\cos(2x)}{r}+\frac{2\sin(x)^2}{r}`, ['Divide', 1, 'r']],
    [String.raw`\sec(x)^2-\tan(x)^2`, 1],
    [String.raw`z+\cos(2x)+2\sin(x)^2`, ['Add', 'z', 1]],
  ])('%s', (latex, expected) => {
    expect(simplify(latex)).toEqual(expected);
  });

  test('a sum that is not constant keeps its form', () => {
    for (const latex of [
      String.raw`\cos(2x)-(1-3\sin(x)^2)`,
      String.raw`\sin(3x)-(3\sin(x)+4\sin(x)^3)`,
      String.raw`\cosh(2x)-1+2\sinh(x)^2`,
      String.raw`\cos(2x)+2\sin(y)^2`,
      String.raw`\cos(2x)+2\sinh(x)^2`,
      String.raw`\cos(x)+\sin(x)`,
    ]) {
      const { operator } = ce.parse(latex).simplify();
      expect([latex, operator]).toEqual([latex, 'Add']);
    }
  });

  test('two random draws are independent values', () => {
    const e = ce.box([
      'Add',
      ['Cos', ['Multiply', 2, ['Random']]],
      ['Multiply', 2, ['Power', ['Sin', ['Random']], 2]],
    ]);
    expect(e.simplify().operator).toEqual('Add');
  });

  test('a list angle keeps the list', () => {
    const engine = new ComputeEngine();
    engine.declare('L', 'list<real>');
    const e = engine.parse(String.raw`\cos(2L)+2\sin(L)^2`).simplify();
    expect(e.isSame(1)).toBe(false);
  });

  test('a sum with a decimal coefficient or exponent does not become exact', () => {
    expect(simplify(String.raw`0.5\cos(2x)+\sin(x)^2-0.5`)).not.toEqual(0);
    expect(simplify(String.raw`\sin(3x)-3\sin(x)+4\sin(x)^{3.0}`)).not.toEqual(
      0
    );
  });

  test('the reductions of a product of many sines are bounded', () => {
    // The denominators have the sines of 40 angles in common, so the product
    // of the two has 2^40 monomials when it is reduced.
    const sines = Array.from({ length: 40 }, (_, i) => ['Sin', `q_${i}`]);
    const e = ce.box([
      'Add',
      ['Divide', 1, ['Multiply', ...sines]],
      ['Divide', 1, ['Multiply', ...sines, ['Cos', 'y']]],
    ] as any);
    expect(simplifyTrigSum(e)).toBeUndefined();
  });

  test('a function that a user definition shadows has no identity', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      `function cos(x) { x + 1 }
simplify(hold(cos(2x) + 2sin(x)^2))`
    );
    expect(value?.isSame(1)).not.toBe(true);
  });
});
