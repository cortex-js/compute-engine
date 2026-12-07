import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';

//
// `Fourier` and `InverseFourier` (CE-2366): the discrete Fourier transform of
// a list, and the 2D transform of a matrix, with Mathematica's conventions.
// The kernel is an FFT (radix 2, Bluestein's method for other lengths),
// checked here against the O(n²) definition.
//

let ce: ComputeEngine;
beforeEach(() => {
  ce = new ComputeEngine();
});

type C = [re: number, im: number];

/** The cells of a list result, as [re, im] pairs. */
function cells(x: Expression): C[] {
  expect(x.operator).toBe('List');
  return x.ops!.map((c) => [c.re, c.im]);
}

/** The O(n²) definition, with the convention (a, b). */
function naive(u: C[], a: number, b: number, inverse = false): C[] {
  const n = u.length;
  const scale = n ** (inverse ? -(1 + a) / 2 : -(1 - a) / 2);
  const sign = inverse ? -b : b;
  return u.map((_, s) => {
    let re = 0;
    let im = 0;
    u.forEach(([ur, ui], r) => {
      const t = (sign * 2 * Math.PI * ((r * s) % n)) / n;
      re += ur * Math.cos(t) - ui * Math.sin(t);
      im += ur * Math.sin(t) + ui * Math.cos(t);
    });
    return [re * scale, im * scale];
  });
}

function expectClose(actual: C[], expected: C[], tolerance = 1e-12) {
  expect(actual.length).toBe(expected.length);
  actual.forEach(([re, im], k) => {
    expect(Math.abs(re - expected[k][0])).toBeLessThan(tolerance);
    expect(Math.abs(im - expected[k][1])).toBeLessThan(tolerance);
  });
}

const list = (u: C[]) =>
  ['List', ...u.map(([re, im]) => ['Complex', re, im])] as const;

const parameters = (a: number, b: number) => ({
  dict: { parameters: [a, b] },
});

describe('Fourier', () => {
  test('the witness [1, 2, 3, 4], default convention', () => {
    // (1/2)·[10, −2 − 2i, −2, −2 + 2i]
    const v = ce.expr(['Fourier', ['List', 1, 2, 3, 4]]).N();
    expectClose(cells(v), [
      [5, 0],
      [-1, -1],
      [-1, 0],
      [-1, 1],
    ]);
  });

  test('the witness in the signal-processing convention (1, -1)', () => {
    const v = ce
      .expr(['Fourier', ['List', 1, 2, 3, 4], parameters(1, -1)] as any)
      .N();
    expectClose(cells(v), [
      [10, 0],
      [-2, 2],
      [-2, 0],
      [-2, -2],
    ]);
  });

  test('lengths 5 and 7 (Bluestein) against the definition, three conventions', () => {
    for (const n of [5, 7]) {
      const u: C[] = Array.from({ length: n }, (_, k) => [
        Math.sin(k + 1) * 3,
        k % 2 === 0 ? 0.5 * k : -1.25,
      ]);
      for (const [a, b] of [
        [0, 1],
        [1, -1],
        [-1, 1],
      ]) {
        const v = ce.expr(['Fourier', list(u), parameters(a, b)] as any).N();
        expectClose(cells(v), naive(u, a, b));
      }
    }
  });

  test('a complex input of length 8 (radix 2) against the definition', () => {
    const u: C[] = Array.from({ length: 8 }, (_, k) => [k - 3.5, 1 / (k + 1)]);
    expectClose(
      cells(ce.expr(['Fourier', list(u)] as any).N()),
      naive(u, 0, 1)
    );
  });

  test('the round trip InverseFourier(Fourier(v)) is v', () => {
    for (const n of [6, 16]) {
      const u: C[] = Array.from({ length: n }, (_, k) => [k * k - 2, -k]);
      for (const [a, b] of [
        [0, 1],
        [1, -1],
      ]) {
        const f = ce.expr(['Fourier', list(u), parameters(a, b)] as any).N();
        const g = ce
          .expr(['InverseFourier', f, parameters(a, b)] as any)
          .evaluate();
        expectClose(cells(g), u, 1e-11);
      }
    }
  });

  test('a 2×3 matrix: the transform of the rows, then of the columns', () => {
    const v = ce
      .expr(['Fourier', ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]]])
      .N();
    expect(v.ops!.length).toBe(2);
    // The transform of each row, then of each column (length 2).
    const rows = [naive([[1, 0], [2, 0], [3, 0]], 0, 1), naive([[4, 0], [5, 0], [6, 0]], 0, 1)];
    const expected = [0, 1].map((i) =>
      [0, 1, 2].map((j): C => {
        const col = naive([rows[0][j], rows[1][j]], 0, 1);
        return col[i];
      })
    );
    expectClose(cells(v.ops![0]), expected[0]);
    expectClose(cells(v.ops![1]), expected[1]);
  });

  test('exact data stays unevaluated under evaluate(); a float element evaluates', () => {
    expect(
      ce.expr(['Fourier', ['List', 1, 2, 3, 4]]).evaluate().operator
    ).toBe('Fourier');
    const v = ce
      .expr(['Fourier', ['List', { num: '1.0' }, 2, 3, 4]])
      .evaluate();
    expectClose(cells(v), [
      [5, 0],
      [-1, -1],
      [-1, 0],
      [-1, 1],
    ]);
  });

  test('invalid input is an error', () => {
    expect(ce.expr(['Fourier', ['List']]).evaluate().operator).toBe('Error');
    expect(ce.expr(['Fourier', ['List', 1, "'a'"]]).isValid).toBe(false);
    expect(
      ce.expr(['Fourier', ['List', ['List', 1, 2], ['List', 3]]]).isValid
    ).toBe(false);
    for (const opts of [parameters(0, 2), { dict: { scale: [0, 1] } }])
      expect(
        ce
          .expr(['Fourier', ['List', 1.5, 2], opts] as any)
          .evaluate().operator
      ).toBe('Error');
  });

  test('a sum of large entries does not overflow before the scale', () => {
    // The unscaled sum 2e308 is not a double; the transform 2e308 / √2 is.
    const [first, second] = cells(
      ce.expr(['Fourier', ['List', 1e308, 1e308]]).evaluate()
    );
    expect(first[0] / 1e308).toBeCloseTo(Math.SQRT2, 12);
    expect(second).toEqual([0, 0]);
    // Three entries (Bluestein), and a matrix
    const [dc] = cells(
      ce.expr(['Fourier', ['List', 1e308, 1e308, 1e308]]).evaluate()
    );
    expect(dc[0] / 1e308).toBeCloseTo(Math.sqrt(3), 12);
    const row = ['List', 8e307, 8e307];
    const m = ce.expr(['Fourier', ['List', row, row]]).evaluate();
    expect(m.ops![0].ops![0].re / 8e307).toBeCloseTo(2, 12);
  });

  test('small entries next to large ones keep their value', () => {
    // The sums at the frequencies 0 and 2 are 2e-200: the large entries cancel.
    const v = cells(
      ce.expr(['Fourier', ['List', 1e200, 1e-200, -1e200, 1e-200]]).evaluate()
    );
    expect(v[0]).toEqual([1e-200, 0]);
    expect(v[2]).toEqual([-1e-200, 0]);
  });

  test('the result type has the shape of the data', () => {
    expect(ce.expr(['Fourier', ['List', 1, 2, 3]]).type.toString()).toBe(
      'vector<3>'
    );
    expect(
      ce
        .expr(['InverseFourier', ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]]])
        .type.toString()
    ).toBe('matrix<2x3>');
  });
});
