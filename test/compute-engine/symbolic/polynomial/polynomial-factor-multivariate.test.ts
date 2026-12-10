import {
  factorSparseRationalPolynomial as factor,
  type SparseRationalPolynomial,
} from '../../../../src/compute-engine/polynomial/factor-multivariate';
import { rationalCoefficient as q } from '../../../../src/compute-engine/polynomial/exact-field';
import { MPoly } from '../../../../src/compute-engine/boxed-expression/multivariate-poly';

/** The product of polynomials given as [exponents, coefficient] terms. */
const product = (
  variables: string[],
  ...factors: [number[], bigint][][]
): SparseRationalPolynomial => {
  let p = MPoly.constant(variables, 1n);
  for (const f of factors)
    p = p.mul(
      new MPoly(variables, new Map(f.map(([e, c]) => [MPoly.key(e), c])))
    );
  return {
    variables,
    terms: [...p.terms].map(([key, c]) => ({
      exponents: MPoly.exp(key),
      coefficient: q(c),
    })),
  };
};

const poly = (terms: [number[], bigint][]): SparseRationalPolynomial => ({
  variables: ['x', 'y'],
  terms: terms.map(([exponents, c]) => ({ exponents, coefficient: q(c) })),
});
describe('Certified bounded multivariate rational factoring', () => {
  test('rejects spurious factors introduced by Kronecker substitution', () => {
    // x+y encodes as t+t^2, which factors, although x+y is irreducible.
    const r = factor(
      poly([
        [[1, 0], 1n],
        [[0, 1], 1n],
      ])
    );
    expect(r.status).toBe('complete');
    expect(r.factors).toHaveLength(1);
  });
  test('finds x+y and x-y from expanded coefficients', () => {
    const r = factor(
      poly([
        [[2, 0], 1n],
        [[0, 2], -1n],
      ])
    );
    expect(r.status).toBe('complete');
    expect(r.factors).toHaveLength(2);
    expect(r.factors.every((f) => f.polynomial.terms.length === 2)).toBe(true);
  });
  test('retains rational content and multiplicities', () => {
    const input = poly([
      [[2, 0], 1n],
      [[1, 1], 2n],
      [[0, 2], 1n],
    ]);
    const r = factor({
      ...input,
      terms: input.terms.map((t) => ({
        ...t,
        coefficient: q(-3n * t.coefficient.numerator, 7n),
      })),
    });
    expect(r.status).toBe('complete');
    expect(r.coefficient).toEqual(q(-3n, 7n));
    expect(r.factors).toHaveLength(1);
    expect(r.factors[0].multiplicity).toBe(2);
  });
  test('factors monomials and avoids dense allocation on huge degree boxes', () => {
    const r = factor(poly([[[2, 3], 2n]]));
    expect(r.status).toBe('complete');
    expect(r.factors.map((f) => f.multiplicity).sort()).toEqual([2, 3]);
    expect(factor(poly([[[1000, 1000], 1n]])).status).toBe('incomplete');
    expect(factor(poly([[[1, 1], 1n]]), { maxOperations: 0 }).status).toBe(
      'incomplete'
    );
  });
  test('handles zero, constants, cancellation and invalid exponents', () => {
    expect(factor(poly([])).status).toBe('zero');
    expect(factor(poly([[[0, 0], 5n]])).coefficient).toEqual(q(5n));
    expect(() => factor(poly([[[-1, 0], 1n]]))).toThrow('exponents');
  });
  test('factors an image with repeated factors t − 1 and t (degree 239)', () => {
    // (x⁷y⁶ − x + y − 1)(x⁷y⁷ − y³ + x − 1)(x − y): each factor vanishes at
    // (1, 1), and the image of the product has the factor (t − 1)³
    const r = factor(
      product(
        ['x', 'y'],
        [
          [[7, 6], 1n],
          [[1, 0], -1n],
          [[0, 1], 1n],
          [[0, 0], -1n],
        ],
        [
          [[7, 7], 1n],
          [[0, 3], -1n],
          [[1, 0], 1n],
          [[0, 0], -1n],
        ],
        [
          [[1, 0], 1n],
          [[0, 1], -1n],
        ]
      ),
      { maxDegree: 512, maxOperations: 40_000_000 }
    );
    expect(r.status).toBe('complete');
    expect(r.factors.map((f) => f.polynomial.terms.length).sort()).toEqual([
      2, 4, 4,
    ]);
  });
  test('gives up on an image of degree over 128 that is not certified square-free at a small prime', () => {
    const r = factor(
      product(
        ['x', 'y', 'z'],
        [
          [[3, 3, 2], 1n],
          [[2, 0, 0], -1n],
          [[0, 1, 0], 1n],
          [[0, 0, 1], -1n],
        ],
        [
          [[3, 4, 3], 1n],
          [[3, 0, 0], -1n],
          [[0, 2, 0], 1n],
          [[0, 0, 1], -1n],
          [[0, 0, 0], 3n],
        ],
        [
          [[1, 0, 0], 1n],
          [[0, 1, 0], -1n],
        ]
      ),
      { maxDegree: 512, maxOperations: 40_000_000 }
    );
    expect(r.status).toBe('incomplete');
    expect(r.reason).toBe('square-free-degree-limit');
  });
  test('gives up on an image that only a prime over 11 certifies square-free', () => {
    // 2310x²y⁴³ + x + 1 maps to 2310t^131 + t + 1: each of 2, 3, 5, 7 and 11
    // divides the leading coefficient
    const r = factor(
      poly([
        [[2, 43], 2310n],
        [[1, 0], 1n],
        [[0, 0], 1n],
      ]),
      { maxDegree: 512, maxOperations: 40_000_000 }
    );
    expect(r.status).toBe('incomplete');
    expect(r.reason).toBe('square-free-degree-limit');
  });
});
