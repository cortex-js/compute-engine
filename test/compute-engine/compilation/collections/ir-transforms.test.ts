import { compile, ComputeEngine } from '../../../../src/compute-engine';

const ce = new ComputeEngine();
ce.declare('v', 'vector<real>');
ce.declare('A', 'matrix<real>');
ce.declare('x', 'real');

function kernel(expr: unknown) {
  return compile(ce.box(expr as never), {
    fallback: false,
    constantFold: false,
  });
}

test('the forward sign and normalization follow the selected convention', () => {
  const v = [1, 2, 3, 4];
  expect(kernel(['Fourier', 'v']).run!({ v })).toEqual([
    5,
    { re: -1, im: -1 },
    -1,
    { re: -1, im: 1 },
  ]);
  const options = { dict: { parameters: [1, -1] } };
  expect(kernel(['Fourier', 'v', options]).run!({ v })).toEqual([
    10,
    { re: -2, im: 2 },
    -2,
    { re: -2, im: -2 },
  ]);
  expect(
    kernel(['InverseFourier', ['Fourier', 'v', options], options]).run!({ v })
  ).toEqual(v);
});

test('rectangular matrices transform along both axes', () => {
  const A = [
    [1, 2, 3],
    [4, 5, 6],
  ];
  const expected = ce
    .box(['Fourier', ['List', ...A.map((row) => ['List', ...row])]])
    .N();
  const forward = kernel(['Fourier', 'A']).run!({ A }) as (
    number | { re: number; im: number }
  )[][];
  for (const [i, row] of forward.entries()) {
    row.forEach((z, j) => {
      const want = expected.ops![i].ops![j];
      expect(typeof z === 'number' ? z : z.re).toBeCloseTo(want.re, 12);
      expect(typeof z === 'number' ? 0 : z.im).toBeCloseTo(want.im, 12);
    });
  }
  const out = kernel(['InverseFourier', ['Fourier', 'A']]).run!({ A });
  expect(out).toHaveLength(2);
  for (const [i, row] of (
    out as (number | { re: number; im: number })[][]
  ).entries()) {
    expect(row).toHaveLength(3);
    row.forEach((z, j) => {
      expect(typeof z === 'number' ? z : z.re).toBeCloseTo(A[i][j], 12);
      expect(typeof z === 'number' ? 0 : z.im).toBeCloseTo(0, 12);
    });
  }
});

test('matrix exponential for a real matrix and a computed complex matrix', () => {
  const exp = kernel(['MatrixExp', 'A']);
  expect(
    exp.run!({
      A: [
        [0, 3],
        [0, 0],
      ],
    })
  ).toEqual([
    [1, 3],
    [0, 1],
  ]);
  expect(() => exp.run!({ A: [[1, 2]] })).toThrow(RangeError);
  const m = ['List', ['List', ['Multiply', 'ImaginaryUnit', 'x']]];
  const out = kernel(['MatrixExp', m]).run!({ x: 1 }) as {
    re: number;
    im: number;
  }[][];
  expect(out[0][0].re).toBeCloseTo(Math.cos(1), 12);
  expect(out[0][0].im).toBeCloseTo(Math.sin(1), 12);
});

test('invalid Fourier options and empty input are refused', () => {
  expect(() =>
    kernel(['Fourier', 'v', { dict: { parameters: [0, 2] } }])
  ).toThrow();
  expect(() => kernel(['Fourier', 'v']).run!({ v: [] })).toThrow();
});

test('a magnitude spectrum reads complex cells from the compiled transform', () => {
  const spectrum = kernel(['Abs', ['Fourier', 'v']]).run!({ v: [1, 2, 3, 4] });
  expect(spectrum).toEqual([5, Math.SQRT2, 1, Math.SQRT2]);
});

test('unsupported targets and modes decline the transforms', () => {
  const m = ['List', ['List', 'x', 1], ['List', 0, 1]];
  for (const head of ['Fourier', 'InverseFourier', 'MatrixExp']) {
    const expr = ce.box([head, m] as never);
    for (const target of ['glsl', 'interval-js'] as const)
      expect(() => compile(expr, { to: target, fallback: false })).toThrow();
    expect(() => compile(expr, { mode: 'bigint', fallback: false })).toThrow();
  }
});

test('dimension errors survive a read of the result length', () => {
  const size = kernel(['Length', ['MatrixExp', 'A']]);
  expect(size.run!({ A: [[1]] })).toBe(1);
  expect(() => size.run!({ A: [[1, 2]] })).toThrow(RangeError);
  expect(() => kernel(['Length', ['Fourier', 'v']]).run!({ v: [] })).toThrow(
    RangeError
  );
});
