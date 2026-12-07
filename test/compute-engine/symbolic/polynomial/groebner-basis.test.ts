import { ComputeEngine } from '../../../../src/compute-engine';
import type { MathJsonExpression as MJ } from '../../../../src/math-json/types';
import { MPoly } from '../../../../src/compute-engine/boxed-expression/multivariate-poly';
import {
  CharacteristicNotPrimeError,
  groebnerBasis,
  type GroebnerOptions,
} from '../../../../src/compute-engine/polynomial/groebner';
import {
  basisInIdealOfInputs,
  verifyGroebnerBasis,
} from '../../../../src/compute-engine/polynomial/groebner-verify';
import { CancellationError } from '../../../../src/common/interruptible';

const ce = new ComputeEngine();

/** Read a polynomial with integer coefficients written as `3*x^2*y - 1`. */
function poly(source: string, vars: string[]): MPoly {
  const result = new MPoly(vars);
  const terms = source
    .replace(/\s+/g, '')
    .replace(/-/g, '+-')
    .split('+')
    .filter((t) => t !== '');
  for (const term of terms) {
    let c = 1n;
    const exp = vars.map(() => 0);
    for (const factor of term.split('*')) {
      if (factor === '-') c = -c;
      else if (/^-?\d+$/.test(factor)) c *= BigInt(factor);
      else {
        const negative = factor.startsWith('-');
        if (negative) c = -c;
        const [name, power] = (negative ? factor.slice(1) : factor).split('^');
        const i = vars.indexOf(name);
        if (i < 0) throw new Error(`unknown variable ${name}`);
        exp[i] += power === undefined ? 1 : Number(power);
      }
    }
    const key = MPoly.key(exp);
    const sum = (result.terms.get(key) ?? 0n) + c;
    if (sum === 0n) result.terms.delete(key);
    else result.terms.set(key, sum);
  }
  return result;
}

/** The terms of a polynomial, sorted, for comparisons. */
function show(p: MPoly): string {
  return [...p.terms.entries()]
    .map(([k, c]) => `${c}*[${k}]`)
    .sort()
    .join(' + ');
}

function basisOf(
  sources: string[],
  vars: string[],
  options: GroebnerOptions = {}
): string[] {
  return groebnerBasis(
    sources.map((s) => poly(s, vars)),
    vars,
    options
  ).map(show);
}

function expected(sources: string[], vars: string[]): string[] {
  return sources.map((s) => show(poly(s, vars)));
}

/** Compute the basis and check it with the independent verifier. */
function verified(
  inputs: MPoly[],
  vars: string[],
  options: GroebnerOptions = {}
): MPoly[] {
  const basis = groebnerBasis(inputs, vars, options);
  expect(verifyGroebnerBasis(inputs, basis, vars, options)).toEqual({
    reduced: true,
    inputsReduceToZero: true,
    sPairsReduceToZero: true,
  });
  return basis;
}

/** The image of a basis over ℚ in GF(p), each element made monic. */
function modularImage(basis: MPoly[], p: bigint): string[] {
  const inverse = (a: bigint): bigint => {
    let [r, e, x] = [1n, p - 2n, ((a % p) + p) % p];
    while (e > 0n) {
      if (e & 1n) r = (r * x) % p;
      x = (x * x) % p;
      e >>= 1n;
    }
    return r;
  };
  return basis.map((b) => {
    let lead = 0n;
    for (const c of b.terms.values()) {
      lead = c;
      break;
    }
    const image = new MPoly(b.vars);
    const scale = inverse(lead);
    for (const [k, c] of b.terms) {
      const r = (((c % p) + p) % p) * scale % p;
      if (r !== 0n) image.terms.set(k, r);
    }
    return show(image);
  });
}

//
// Systems of the casbench bench G ("G_groebner"), generated from their
// definitions.
//

function variables(prefix: string, from: number, to: number): string[] {
  const result: string[] = [];
  for (let i = from; i <= to; i++) result.push(`${prefix}${i}`);
  return result;
}

/** cyclic-n: the elementary cyclic sums of z1, …, zn, and z1⋯zn − 1. */
function cyclic(n: number): { vars: string[]; polys: MPoly[] } {
  const vars = variables('z', 1, n);
  const polys: MPoly[] = [];
  for (let k = 1; k < n; k++) {
    const p = new MPoly(vars);
    for (let i = 0; i < n; i++) {
      const exp = vars.map(() => 0);
      for (let j = 0; j < k; j++) exp[(i + j) % n] += 1;
      p.terms.set(MPoly.key(exp), 1n);
    }
    polys.push(p);
  }
  const last = new MPoly(vars);
  last.terms.set(MPoly.key(vars.map(() => 1)), 1n);
  last.terms.set(MPoly.key(vars.map(() => 0)), -1n);
  polys.push(last);
  return { vars, polys };
}

/** katsura-n: Σ_{l=−n..n} x_|l|·x_|m−l| − x_m for m = 0, …, n−1, and
 * x0 + 2·(x1 + ⋯ + xn) − 1. */
function katsura(n: number): { vars: string[]; polys: MPoly[] } {
  const vars = variables('x', 0, n);
  const add = (p: MPoly, exp: number[], c: bigint) => {
    const key = MPoly.key(exp);
    const sum = (p.terms.get(key) ?? 0n) + c;
    if (sum === 0n) p.terms.delete(key);
    else p.terms.set(key, sum);
  };
  const polys: MPoly[] = [];
  for (let m = 0; m < n; m++) {
    const p = new MPoly(vars);
    for (let l = -n; l <= n; l++) {
      const a = Math.abs(l);
      const b = Math.abs(m - l);
      if (b > n) continue;
      const exp = vars.map(() => 0);
      exp[a] += 1;
      exp[b] += 1;
      add(p, exp, 1n);
    }
    const exp = vars.map(() => 0);
    exp[m] = 1;
    add(p, exp, -1n);
    polys.push(p);
  }
  const last = new MPoly(vars);
  vars.forEach((_, i) => {
    const exp = vars.map(() => 0);
    exp[i] = 1;
    add(last, exp, i === 0 ? 1n : 2n);
  });
  add(last, vars.map(() => 0), -1n);
  polys.push(last);
  return { vars, polys };
}

/** noon-n: 10·x_i·Σ_{j≠i} x_j² − 11·x_i + 10. */
function noon(n: number): { vars: string[]; polys: MPoly[] } {
  const vars = variables('x', 1, n);
  const polys = vars.map((_, i) => {
    const p = new MPoly(vars);
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const exp = vars.map(() => 0);
      exp[i] = 1;
      exp[j] = 2;
      p.terms.set(MPoly.key(exp), 10n);
    }
    const exp = vars.map(() => 0);
    exp[i] = 1;
    p.terms.set(MPoly.key(exp), -11n);
    p.terms.set(MPoly.key(vars.map(() => 0)), 10n);
    return p;
  });
  return { vars, polys };
}

const P = 1073741827n; // 2³⁰ + 3, the prime of bench G

describe('GROEBNER BASIS KERNEL', () => {
  test('Cox, Little, O’Shea: x³ − 2xy, x²y − 2y² + x in grevlex', () => {
    // Ideals, Varieties, and Algorithms, §2.7: the reduced basis is
    // x², xy, y² − x/2.
    expect(
      basisOf(['x^3 - 2*x*y', 'x^2*y - 2*y^2 + x'], ['x', 'y'])
    ).toEqual(expected(['x^2', 'x*y', '2*y^2 - x'], ['x', 'y']));
  });

  test('Cox, Little, O’Shea: three quadrics in lex', () => {
    // §2.8, Example 2: x + y + z² − 1, y² − y − z² + z, 2yz² + z⁴ − z²,
    // z⁶ − 4z⁴ + 4z³ − z².
    const vars = ['x', 'y', 'z'];
    expect(
      basisOf(
        ['x^2 + y + z - 1', 'x + y^2 + z - 1', 'x + y + z^2 - 1'],
        vars,
        { order: 'lex' }
      )
    ).toEqual(
      expected(
        [
          'x + y + z^2 - 1',
          'y^2 - y - z^2 + z',
          '2*y*z^2 + z^4 - z^2',
          'z^6 - 4*z^4 + 4*z^3 - z^2',
        ],
        vars
      )
    );
  });

  test('Cox, Little, O’Shea: sphere, paraboloid and plane in lex', () => {
    // §3.1: x − z, y − 2z², z⁴ + z²/2 − 1/4.
    const vars = ['x', 'y', 'z'];
    expect(
      basisOf(['x^2 + y^2 + z^2 - 1', 'x^2 + z^2 - y', 'x - z'], vars, {
        order: 'lex',
      })
    ).toEqual(expected(['x - z', 'y - 2*z^2', '4*z^4 + 2*z^2 - 1'], vars));
  });

  test('the order of the variables is the order of the monomials', () => {
    // With y > x, the eliminant is in x.
    expect(
      basisOf(['x^2 + y^2 - 1', 'x - y'], ['y', 'x'], { order: 'lex' })
    ).toEqual(expected(['y - x', '2*x^2 - 1'], ['y', 'x']));
    // The variables of a polynomial can be a subset of the list, in any
    // order.
    const p = poly('y^2 - x', ['y', 'x']);
    const q = poly('x^2 - 1', ['x']);
    expect(groebnerBasis([p, q], ['x', 'y']).map(show)).toEqual(
      expected(['x^2 - 1', 'y^2 - x'], ['x', 'y'])
    );
  });

  test('a principal ideal is generated by its primitive generator', () => {
    expect(basisOf(['-4*x^2*y + 8*y'], ['x', 'y'])).toEqual(
      expected(['x^2*y - 2*y'], ['x', 'y'])
    );
    expect(
      basisOf(['3*x^2*y + 6*y'], ['x', 'y'], { characteristic: 7 })
    ).toEqual(expected(['x^2*y + 2*y'], ['x', 'y']));
  });

  test('an inconsistent system has the basis [1]', () => {
    expect(basisOf(['x', 'x - 1'], ['x'])).toEqual(expected(['1'], ['x']));
    expect(basisOf(['x*y - 1', 'x'], ['x', 'y'])).toEqual(
      expected(['1'], ['x', 'y'])
    );
    expect(basisOf(['x^2 + 1', 'x'], ['x'], { characteristic: 5 })).toEqual(
      expected(['1'], ['x'])
    );
    expect(basisOf(['5'], ['x'])).toEqual(expected(['1'], ['x']));
  });

  test('the zero ideal has the empty basis', () => {
    expect(basisOf([], ['x'])).toEqual([]);
    expect(basisOf(['0', 'x - x'], ['x', 'y'])).toEqual([]);
    // 7x is 0 in GF(7).
    expect(basisOf(['7*x'], ['x'], { characteristic: 7 })).toEqual([]);
  });

  test('GF(p) coefficients are residues in [0, p) and the basis is monic', () => {
    // x² + 1 and xy − 1 over GF(5): y² = −1, and x = 1/y = −y.
    expect(
      basisOf(['x^2 + 1', 'x*y - 1'], ['x', 'y'], { characteristic: 5 })
    ).toEqual(expected(['y^2 + 1', 'x + y'], ['x', 'y']));
    // In characteristic 2, x² + 1 = (x + 1)².
    expect(basisOf(['x^2 + 1', 'x^3 + 1'], ['x'], { characteristic: 2 })).toEqual(
      expected(['x + 1'], ['x'])
    );
    // 2x − 1 over GF(7) is x − 4: the residue of −4 is 3.
    expect(basisOf(['2*x - 1'], ['x'], { characteristic: 7 })).toEqual(
      expected(['x + 3'], ['x'])
    );
    // A prime above 2³¹ uses big integers.
    const big = 2305843009213693951n; // 2⁶¹ − 1
    expect(basisOf(['2*x - 1'], ['x'], { characteristic: big })).toEqual(
      expected([`x + ${(big - 1n) / 2n}`], ['x'])
    );
  });

  test('a characteristic that is not a prime is refused', () => {
    expect(() => basisOf(['x'], ['x'], { characteristic: 6 })).toThrow(
      CharacteristicNotPrimeError
    );
    expect(() => basisOf(['x'], ['x'], { characteristic: 1 })).toThrow(
      CharacteristicNotPrimeError
    );
  });

  test('the budget and the deadline cancel the computation', () => {
    const { vars, polys } = cyclic(5);
    let error: unknown;
    try {
      groebnerBasis(polys, vars, { budget: 1000 });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(CancellationError);
    expect((error as CancellationError).cause).toBe('iteration-limit-exceeded');

    error = undefined;
    try {
      groebnerBasis(polys, vars, { deadline: Date.now() - 1 });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(CancellationError);
    expect((error as CancellationError).cause).toBe('timeout');
  });

  test('the budget counts the terms of a polynomial that is already reduced', () => {
    // The 496 terms xⁱyʲ with i + j ≤ 30: no term is reducible.
    const vars = ['x', 'y'];
    const terms: string[] = [];
    for (let i = 0; i <= 30; i++)
      for (let j = 0; i + j <= 30; j++) terms.push(`x^${i}*y^${j}`);
    const polys = [poly(terms.join(' + '), vars)];
    expect(groebnerBasis(polys, vars)[0].terms.size).toBe(496);
    for (const budget of [0, 100]) {
      let error: unknown;
      try {
        groebnerBasis(polys, vars, { budget });
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(CancellationError);
      expect((error as CancellationError).cause).toBe(
        'iteration-limit-exceeded'
      );
    }
  });

  test('cyclic-4 and cyclic-5', () => {
    for (const n of [4, 5]) {
      const { vars, polys } = cyclic(n);
      const overQ = verified(polys, vars);
      const overP = verified(polys, vars, { characteristic: P });
      expect(overQ.length).toBe(n === 4 ? 7 : 20);
      expect(modularImage(overQ, P)).toEqual(overP.map(show));
    }
    // cyclic-4 in lex
    const { vars, polys } = cyclic(4);
    expect(verified(polys, vars, { order: 'lex' }).length).toBe(6);
  });

  test('cyclic-6 over GF(p)', () => {
    const { vars, polys } = cyclic(6);
    const basis = groebnerBasis(polys, vars, { characteristic: P });
    expect(basis.length).toBe(45);
    expect(
      verifyGroebnerBasis(polys, basis, vars, { characteristic: P })
    ).toEqual({
      reduced: true,
      inputsReduceToZero: true,
      sPairsReduceToZero: true,
    });
  });

  test('katsura-3 to katsura-5', () => {
    for (const [n, size] of [
      [3, 7],
      [4, 13],
      [5, 22],
    ]) {
      const { vars, polys } = katsura(n);
      const overQ = verified(polys, vars);
      const overP = verified(polys, vars, { characteristic: P });
      expect(overQ.length).toBe(size);
      expect(modularImage(overQ, P)).toEqual(overP.map(show));
    }
  });

  test('katsura-3 in lex: a shape basis', () => {
    // A zero-dimensional ideal in general position: the last element is a
    // polynomial in the last variable, and the others are linear in their
    // leading variable.
    const { vars, polys } = katsura(3);
    const basis = verified(polys, vars, { order: 'lex' });
    expect(basis.length).toBe(4);
    const last = basis[basis.length - 1];
    expect([...last.terms.keys()].every((k) => /^0,0,0,\d+$/.test(k))).toBe(
      true
    );
    expect(last.totalDegree()).toBe(8);
  });

  test('each element of the basis is in the ideal of the inputs', () => {
    // The textbook examples above, cyclic-4 and katsura-3, checked by the
    // slow reference that writes each element as a combination of the
    // inputs.
    const systems: [string[], string[], GroebnerOptions][] = [
      [['x^3 - 2*x*y', 'x^2*y - 2*y^2 + x'], ['x', 'y'], {}],
      [
        ['x^2 + y + z - 1', 'x + y^2 + z - 1', 'x + y + z^2 - 1'],
        ['x', 'y', 'z'],
        { order: 'lex' },
      ],
      [
        ['x^2 + y^2 + z^2 - 1', 'x^2 + z^2 - y', 'x - z'],
        ['x', 'y', 'z'],
        { order: 'lex' },
      ],
      [['x^2 + 1', 'x*y - 1'], ['x', 'y'], { characteristic: 5 }],
    ];
    for (const [sources, vars, options] of systems) {
      const inputs = sources.map((s) => poly(s, vars));
      const basis = groebnerBasis(inputs, vars, options);
      expect(basisInIdealOfInputs(inputs, basis, vars, options)).toBe(true);
    }
    for (const { vars, polys } of [cyclic(4), katsura(3)])
      for (const options of [{}, { characteristic: P }] as GroebnerOptions[]) {
        const basis = groebnerBasis(polys, vars, options);
        expect(basisInIdealOfInputs(polys, basis, vars, options)).toBe(true);
      }
    // A basis of a larger ideal fails: x is not in ⟨x²⟩.
    const vars = ['x'];
    expect(
      basisInIdealOfInputs([poly('x^2', vars)], [poly('x', vars)], vars)
    ).toBe(false);
  });

  test('noon-4', () => {
    const { vars, polys } = noon(4);
    const overQ = verified(polys, vars);
    const overP = verified(polys, vars, { characteristic: P });
    expect(overQ.length).toBe(28);
    expect(modularImage(overQ, P)).toEqual(overP.map(show));
  });
});

describe('GROEBNER BASIS OPERATOR', () => {
  const evaluate = (expr: MJ) => ce.box(expr).evaluate().json;

  test('the default is grevlex over ℚ', () => {
    expect(
      evaluate([
        'GroebnerBasis',
        ['List', ['Add', ['Square', 'x'], ['Square', 'y'], -1], ['Subtract', 'x', 'y']],
        ['List', 'x', 'y'],
      ])
    ).toEqual([
      'List',
      ['Add', ['Multiply', 2, ['Power', 'y', 2]], -1],
      ['Add', 'x', ['Negate', 'y']],
    ]);
  });

  test('a round coefficient of 10^18 or more', () => {
    // `1e+20` is the string of the coefficient, not a `BigInt()` literal.
    expect(
      ce
        .parse('\\operatorname{GroebnerBasis}([x^2-x+10^{20}y, y^2], [x, y])')
        .evaluate()
        .toString()
    ).toBe('[x^2 - x + 1e+20 * y,y^2]');
  });

  test('parse route', () => {
    expect(
      ce
        .parse('\\operatorname{GroebnerBasis}([x^2+y^2-1, x-y], [x, y])')
        .evaluate().json
    ).toEqual([
      'List',
      ['Add', ['Multiply', 2, ['Power', 'y', 2]], -1],
      ['Add', 'x', ['Negate', 'y']],
    ]);
  });

  test('options: order and modulus', () => {
    const system: MJ = [
      'List',
      ['Add', ['Square', 'x'], 1],
      ['Subtract', ['Multiply', 'x', 'y'], 1],
    ];
    expect(
      evaluate([
        'GroebnerBasis',
        system,
        ['List', 'x', 'y'],
        { dict: { order: { str: 'lex' } } },
      ])
    ).toEqual(['List', ['Add', 'x', 'y'], ['Add', ['Power', 'y', 2], 1]]);
    expect(
      evaluate([
        'GroebnerBasis',
        system,
        ['List', 'x', 'y'],
        { dict: { modulus: 5 } },
      ])
    ).toEqual(['List', ['Add', ['Power', 'y', 2], 1], ['Add', 'x', 'y']]);
    expect(
      evaluate([
        'GroebnerBasis',
        ['List', ['Subtract', ['Multiply', 'x', 'y'], 1], ['Add', ['Square', 'x'], 'y']],
        ['List', 'x', 'y'],
        { dict: { order: { str: 'lex' }, modulus: 7 } },
      ])
    ).toEqual(['List', ['Add', ['Power', 'y', 2], 'x'], ['Add', ['Power', 'y', 3], 1]]);
  });

  test('rational coefficients are cleared', () => {
    expect(
      evaluate([
        'GroebnerBasis',
        ['List', ['Multiply', ['Rational', 1, 2], 'x'], ['Power', 'y', 2]],
        ['List', 'x', 'y'],
      ])
    ).toEqual(['List', ['Power', 'y', 2], 'x']);
  });

  test('the ideal ⟨1⟩ and the zero ideal', () => {
    expect(
      evaluate([
        'GroebnerBasis',
        ['List', 'x', ['Subtract', 'x', 1]],
        ['List', 'x'],
      ])
    ).toEqual(['List', 1]);
    expect(evaluate(['GroebnerBasis', ['List', 0], ['List', 'x']])).toEqual([
      'List',
    ]);
    expect(evaluate(['GroebnerBasis', ['List'], ['List', 'x']])).toEqual([
      'List',
    ]);
  });

  test('stays unevaluated when an input is not a polynomial over ℚ in the variables', () => {
    for (const p of [
      ['Sin', 'x'],
      ['Multiply', 'a', 'x'],
      ['Sqrt', 'x'],
      ['Multiply', 0.5, 'x'],
      ['Divide', 1, 'x'],
    ] as MJ[]) {
      const expr: MJ = ['GroebnerBasis', ['List', p, 'x'], ['List', 'x']];
      expect(evaluate(expr)).toEqual(ce.box(expr).json);
    }
    // A coefficient with no value in GF(5). The node stays, rebuilt from
    // the resolved operands (`x/5` is `(1/5)·x`).
    const expr: MJ = [
      'GroebnerBasis',
      ['List', ['Divide', 'x', 5], 1],
      ['List', 'x'],
      { dict: { modulus: 5 } },
    ];
    expect(ce.box(expr).evaluate().operator).toBe('GroebnerBasis');
    // The denominator is that of the expanded polynomial: 5^-2 has no
    // value in GF(5).
    const inverse: MJ = [
      'GroebnerBasis',
      ['List', ['Power', 5, -2]],
      ['List', 'x'],
      { dict: { modulus: 5 } },
    ];
    expect(evaluate(inverse)).toEqual(ce.box(inverse).json);
  });

  test('over GF(p), a denominator that cancels in the expansion is accepted', () => {
    // (1/5)·(5x + 5) is x + 1.
    expect(
      evaluate([
        'GroebnerBasis',
        [
          'List',
          ['Multiply', ['Rational', 1, 5], ['Add', ['Multiply', 5, 'x'], 5]],
        ],
        ['List', 'x'],
        { dict: { modulus: 5 } },
      ])
    ).toEqual(['List', ['Add', 'x', 1]]);
  });

  test('stays unevaluated with invalid variables or options', () => {
    for (const expr of [
      ['GroebnerBasis', ['List', 'x'], ['List', 'x', 'x']],
      ['GroebnerBasis', ['List', 'x'], ['List', 2]],
      ['GroebnerBasis', ['List', 'x'], 'x'],
      ['GroebnerBasis', 'x', ['List', 'x']],
      ['GroebnerBasis', ['List', 'x'], ['List', 'x'], { dict: { order: { str: 'plex' } } }],
      ['GroebnerBasis', ['List', 'x'], ['List', 'x'], { dict: { modulus: 6 } }],
      ['GroebnerBasis', ['List', 'x'], ['List', 'x'], { dict: { modulus: 1.5 } }],
      ['GroebnerBasis', ['List', 'x'], ['List', 'x'], { dict: { degree: 2 } }],
    ] as MJ[])
      expect(evaluate(expr)).toEqual(ce.box(expr).json);
  });

  test('the variables are not replaced by their values; a bound list is', () => {
    const engine = new ComputeEngine();
    engine.assign(
      'polys',
      engine.box(['List', ['Subtract', ['Square', 'x'], 1], ['Subtract', 'y', 'x']])
    );
    engine.assign('x', 5);
    expect(
      engine.box(['GroebnerBasis', 'polys', ['List', 'x', 'y']]).evaluate().json
    ).toEqual([
      'List',
      ['Add', ['Power', 'y', 2], -1],
      ['Add', 'x', ['Negate', 'y']],
    ]);
    // A producer in the operand is evaluated with the variables as names.
    expect(
      engine
        .box([
          'GroebnerBasis',
          ['List', ['Expand', ['Subtract', ['Power', 'x', 2], 1]]],
          ['List', 'x'],
        ])
        .evaluate().json
    ).toEqual(['List', ['Add', ['Power', 'x', 2], -1]]);
  });

  test('stays unevaluated when the work limit is exceeded', () => {
    // katsura-8 over ℚ needs more than ten times the default budget.
    const { vars, polys } = katsura(8);
    const expr: MJ = [
      'GroebnerBasis',
      ['List', ...polys.map((p) => mpolyJson(p))],
      ['List', ...vars],
    ];
    const result = ce.box(expr).evaluate();
    expect(result.operator).toBe('GroebnerBasis');
  });
});

function mpolyJson(p: MPoly): MJ {
  const terms: MJ[] = [];
  for (const [key, c] of p.terms) {
    const factors: MJ[] = [Number(c)];
    MPoly.exp(key).forEach((e, i) => {
      if (e > 0) factors.push(['Power', p.vars[i], e]);
    });
    terms.push(['Multiply', ...factors]);
  }
  return ['Add', ...terms];
}
