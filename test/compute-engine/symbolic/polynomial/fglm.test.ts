import { MPoly } from '../../../../src/compute-engine/boxed-expression/multivariate-poly';
import { groebnerBasis } from '../../../../src/compute-engine/polynomial/groebner';
import { verifyGroebnerBasis } from '../../../../src/compute-engine/polynomial/groebner-verify';
import {
  fglm,
  isZeroDimensional,
  minimalPolynomial,
  squarefreePart,
  ZeroDimensionalIdeal,
} from '../../../../src/compute-engine/polynomial/fglm';
import { CancellationError } from '../../../../src/common/interruptible';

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

function variables(prefix: string, from: number, to: number): string[] {
  const result: string[] = [];
  for (let i = from; i <= to; i++) result.push(`${prefix}${i}`);
  return result;
}

function addTerm(p: MPoly, exp: number[], c: bigint): void {
  const key = MPoly.key(exp);
  const sum = (p.terms.get(key) ?? 0n) + c;
  if (sum === 0n) p.terms.delete(key);
  else p.terms.set(key, sum);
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
      addTerm(p, exp, 1n);
    }
    polys.push(p);
  }
  const last = new MPoly(vars);
  addTerm(
    last,
    vars.map(() => 1),
    1n
  );
  addTerm(
    last,
    vars.map(() => 0),
    -1n
  );
  polys.push(last);
  return { vars, polys };
}

/** katsura-n: Σ_{l=−n..n} x_|l|·x_|m−l| − x_m for m = 0, …, n−1, and
 * x0 + 2·(x1 + ⋯ + xn) − 1. */
function katsura(n: number): { vars: string[]; polys: MPoly[] } {
  const vars = variables('x', 0, n);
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
      addTerm(p, exp, 1n);
    }
    const exp = vars.map(() => 0);
    exp[m] = 1;
    addTerm(p, exp, -1n);
    polys.push(p);
  }
  const last = new MPoly(vars);
  vars.forEach((_, i) => {
    const exp = vars.map(() => 0);
    exp[i] = 1;
    addTerm(last, exp, i === 0 ? 1n : 2n);
  });
  addTerm(
    last,
    vars.map(() => 0),
    -1n
  );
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
      addTerm(p, exp, 10n);
    }
    const exp = vars.map(() => 0);
    exp[i] = 1;
    addTerm(p, exp, -11n);
    addTerm(
      p,
      vars.map(() => 0),
      10n
    );
    return p;
  });
  return { vars, polys };
}

/** FGLM's lex basis of the ideal of `polys`, from their grevlex basis. */
function lexByFglm(polys: MPoly[], vars: string[]): MPoly[] {
  return fglm(groebnerBasis(polys, vars), vars);
}

describe('FGLM', () => {
  test('textbook systems: the same basis as the lex Buchberger', () => {
    const systems: [string[], string[]][] = [
      [
        ['x^2 + y^2 - 25', 'x - y - 1'],
        ['x', 'y'],
      ],
      [
        ['x^2 + y^2 - 5', 'x*y - 2'],
        ['x', 'y'],
      ],
      [
        ['x^2 + y + z - 1', 'x + y^2 + z - 1', 'x + y + z^2 - 1'],
        ['x', 'y', 'z'],
      ],
      [
        ['x^2 + y^2 + z^2 - 1', 'x^2 + z^2 - y', 'x - z'],
        ['x', 'y', 'z'],
      ],
      // A basis that is not in shape position: x takes two values for one y.
      [
        ['x^2 - 2', 'y^2 - 3'],
        ['x', 'y'],
      ],
      [
        ['x^2 - y^2', 'y^3 - y'],
        ['x', 'y'],
      ],
      // A double root: the ideal is not radical.
      [
        ['x^2 - 2*x*y + y^2', 'x + y - 2'],
        ['x', 'y'],
      ],
    ];
    for (const [sources, vars] of systems) {
      const polys = sources.map((s) => poly(s, vars));
      expect(lexByFglm(polys, vars).map(show)).toEqual(
        groebnerBasis(polys, vars, { order: 'lex' }).map(show)
      );
    }
  });

  test('katsura-3, cyclic-5 and noon-3: the same basis as the lex Buchberger', () => {
    for (const { vars, polys } of [katsura(3), cyclic(5), noon(3)])
      expect(lexByFglm(polys, vars).map(show)).toEqual(
        groebnerBasis(polys, vars, { order: 'lex' }).map(show)
      );
  });

  test('katsura-4 and noon-4, where the lex Buchberger spends its budget', () => {
    // The independent checker confirms a reduced lex basis of the ideal.
    for (const { vars, polys } of [katsura(4), noon(4)]) {
      const lex = lexByFglm(polys, vars);
      expect(verifyGroebnerBasis(polys, lex, vars, { order: 'lex' })).toEqual({
        reduced: true,
        inputsReduceToZero: true,
        sPairsReduceToZero: true,
      });
    }
  });

  test('the ideal ⟨1⟩', () => {
    const vars = ['x', 'y'];
    const basis = groebnerBasis(
      [poly('x + y - 1', vars), poly('x + y - 2', vars)],
      vars
    );
    expect(isZeroDimensional(basis, vars)).toBe(true);
    expect(fglm(basis, vars).map(show)).toEqual([show(poly('1', vars))]);
    expect(minimalPolynomial(basis, vars, 0)).toEqual([1n]);
  });

  test('an ideal that is not zero-dimensional', () => {
    const vars = ['x', 'y'];
    const basis = groebnerBasis(
      [poly('x*y', vars), poly('x*y - x', vars)],
      vars
    );
    expect(isZeroDimensional(basis, vars)).toBe(false);
    expect(() => fglm(basis, vars)).toThrow(RangeError);
    const { vars: cv, polys } = cyclic(4);
    expect(isZeroDimensional(groebnerBasis(polys, cv), cv)).toBe(false);
  });

  test('minimal polynomials', () => {
    // x² + y² = 5, xy = 2: the solutions (±1, ±2), (±2, ±1) with equal
    // signs; x takes the values ±1, ±2.
    const vars = ['x', 'y'];
    const ideal = new ZeroDimensionalIdeal(
      groebnerBasis([poly('x^2 + y^2 - 5', vars), poly('x*y - 2', vars)], vars),
      vars
    );
    expect(ideal.dimension).toBe(4);
    // (x² − 1)(x² − 4) = x⁴ − 5x² + 4
    expect(ideal.minimalPolynomial(0)).toEqual([4n, 0n, -5n, 0n, 1n]);
    expect(ideal.minimalPolynomial(1)).toEqual([4n, 0n, -5n, 0n, 1n]);
    // x² − 2, y² − 3: x has the minimal polynomial x² − 2, of degree 2,
    // although the quotient has dimension 4.
    const other = new ZeroDimensionalIdeal(
      groebnerBasis([poly('x^2 - 2', vars), poly('y^2 - 3', vars)], vars),
      vars
    );
    expect(other.dimension).toBe(4);
    expect(other.minimalPolynomial(0)).toEqual([-2n, 0n, 1n]);
    // The minimal polynomial of the last variable is the last element of the
    // lex basis.
    const { vars: kv, polys } = katsura(3);
    const lex = lexByFglm(polys, kv);
    const last = minimalPolynomial(groebnerBasis(polys, kv), kv, kv.length - 1);
    const asPoly = new MPoly(kv);
    last.forEach((c, k) => {
      if (c !== 0n) asPoly.terms.set(MPoly.key([0, 0, 0, k]), c);
    });
    expect(show(lex[lex.length - 1])).toEqual(show(asPoly));
  });

  test('square-free part', () => {
    // (x − 1)²(x + 2) = x³ − 3x + 2
    expect(squarefreePart([2n, -3n, 0n, 1n])).toEqual([-2n, 1n, 1n]);
    // (2x − 1)²
    expect(squarefreePart([1n, -4n, 4n])).toEqual([-1n, 2n]);
    // x³ − 2, square-free
    expect(squarefreePart([-2n, 0n, 0n, 1n])).toEqual([-2n, 0n, 0n, 1n]);
    expect(squarefreePart([-6n, 3n])).toEqual([-2n, 1n]);
  });

  test('the budget', () => {
    // katsura-6 needs about 3·10⁹ operations.
    const { vars, polys } = katsura(6);
    const basis = groebnerBasis(polys, vars);
    let error: unknown;
    try {
      fglm(basis, vars, { budget: 10_000_000 });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(CancellationError);
    expect((error as CancellationError).cause).toBe('iteration-limit-exceeded');
  });

  test('the budget of the square-free part', () => {
    // (x − 1)²(x + 2)
    let error: unknown;
    try {
      squarefreePart([2n, -3n, 0n, 1n], { budget: 1 });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(CancellationError);
    expect((error as CancellationError).cause).toBe('iteration-limit-exceeded');
  });

  test('the deadline', () => {
    const { vars, polys } = katsura(6);
    const basis = groebnerBasis(polys, vars);
    let error: unknown;
    try {
      fglm(basis, vars, { deadline: Date.now() + 20 });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(CancellationError);
    expect((error as CancellationError).cause).toBe('timeout');
  });
});
