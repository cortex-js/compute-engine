import { ComputeEngine, compile } from '../../../src/compute-engine';

// `ApproxEqual` and `NotApproxEqual` of the compiled code against the
// interpreter, at the engine's tolerance when the code is compiled.

const NEAR = [
  0,
  1e-10,
  -1e-10,
  1.0000000001e-10,
  1e-11,
  0.3,
  0.1 + 0.2,
  1,
  1 + 1e-10,
  1 - 1e-10,
  1 + 1e-9,
  1e20,
  1e20 + 1e5,
  Infinity,
  -Infinity,
  NaN,
];

function engine(tolerance?: number) {
  const ce = new ComputeEngine({ precision: 'machine' });
  if (tolerance !== undefined) ce.tolerance = tolerance;
  for (const [name, type] of [
    ['x', 'real'],
    ['y', 'real'],
    ['z', 'complex'],
    ['i', 'integer'],
    ['j', 'integer'],
    ['u', 'list<real>'],
    ['v', 'list<real>'],
    ['m', 'matrix<real^2x2>'],
    ['p', 'tuple<real, real>'],
    ['b', 'boolean'],
  ])
    ce.declare(name, type);
  return ce;
}

function build(ce: ComputeEngine, expr: any, options: any = {}) {
  const result = compile(ce.box(expr), { fallback: false, ...options });
  if (!result.success) throw Error('declined');
  return result;
}

describe.each(['ApproxEqual', 'NotApproxEqual'])('%s', (op) => {
  test.each([undefined, 0.01, 0])(
    'real operands, tolerance %s',
    (tolerance) => {
      const ce = engine(tolerance);
      const { run } = build(ce, [op, 'x', 'y']);
      for (const x of NEAR)
        for (const y of NEAR) {
          const expected = ce.box([op, x, y]).evaluate().json === 'True';
          expect([x, y, run!({ x, y })]).toEqual([x, y, expected]);
        }
    }
  );

  test('complex operands', () => {
    const ce = engine();
    const { run } = build(ce, [op, 'z', ['Complex', 1, 2]]);
    for (const [re, im] of [
      [1, 2],
      [1 + 1e-11, 2],
      [1, 2 + 1e-11],
      [1, 2 + 1e-9],
      [1 + 1e-9, 2],
      [NaN, 2],
    ]) {
      const expected =
        ce.box([op, ['Complex', re, im], ['Complex', 1, 2]]).evaluate().json ===
        'True';
      expect([re, im, run!({ z: { re, im } })]).toEqual([re, im, expected]);
    }
  });

  test('two lists are compared as a whole, and a scalar threads', () => {
    const ce = engine();
    const whole = build(ce, [op, 'u', 'v']).run!;
    const mask = build(ce, [op, 'u', 1]).run!;
    const same = op === 'ApproxEqual';
    expect(whole({ u: [1, 2], v: [1, 2 + 1e-12] })).toBe(same);
    expect(whole({ u: [1, 2], v: [1, 3] })).toBe(!same);
    expect(whole({ u: [1, 2], v: [1] })).toBe(!same);
    expect(whole({ u: [], v: [] })).toBe(same);
    expect(whole({ u: [NaN], v: [NaN] })).toBe(!same);
    expect(mask({ u: [1, 1 + 1e-12, 2] })).toEqual([same, same, !same]);
  });

  test('matrices and tuples', () => {
    const ce = engine();
    const same = op === 'ApproxEqual';
    const matrix = build(ce, [
      op,
      'm',
      ['List', ['List', 1, 0], ['List', 0, 1]],
    ]).run!;
    expect(
      matrix({
        m: [
          [1, 1e-12],
          [0, 1],
        ],
      })
    ).toBe(same);
    expect(
      matrix({
        m: [
          [1, 1e-9],
          [0, 1],
        ],
      })
    ).toBe(!same);
    const tuple = build(ce, [op, 'p', ['Tuple', 1, 2]]).run!;
    expect(tuple({ p: [1, 2 + 1e-12] })).toBe(same);
    expect(tuple({ p: [1, 2.1] })).toBe(!same);
  });

  test('a user function compares two lists as a whole', () => {
    const ce = engine();
    ce.assign('near', ce.function('Function', [[op, 'a', 'c'], 'a', 'c']));
    const same = op === 'ApproxEqual';
    const pair = ['List', 1, 2];
    expect(ce.box(['near', pair, pair] as any).evaluate().json).toBe(same ? 'True' : 'False');
    const { run } = build(ce, ['near', 'u', 'v']);
    expect(run!({ u: [1, 2], v: [1, 2] })).toBe(same);
    expect(run!({ u: [1, 2], v: [1, 3] })).toBe(!same);
  });

  test('what has no value in the interpreter declines', () => {
    const ce = engine();
    for (const operands of [
      ['b', 'b'],
      ['x', { str: 'a' }],
      ['p', 'x'],
      ['m', 'u'],
    ])
      expect(() => build(ce, [op, ...operands])).toThrow();
  });
});

test('a chain evaluates each operand once and stops at a false pair', () => {
  const { code, run } = build(engine(), ['ApproxEqual', 'x', ['Random'], 'y']);
  expect(code.match(/drawNextRandomNumber/g)).toHaveLength(1);
  expect(run!({ x: 2, y: 2 })).toBe(false);
  const chain = build(engine(), ['NotApproxEqual', 'x', 'y', 'x']).run!;
  expect([chain({ x: 1, y: 2 }), chain({ x: 1, y: 1 })]).toEqual([true, false]);
});

test('integers compare exactly in the bigint mode', () => {
  const { code, run } = build(engine(), ['ApproxEqual', 'i', 'j'], {
    mode: 'bigint',
  });
  expect(code).not.toContain('abs');
  expect((run as any)({ i: 10n ** 30n, j: 10n ** 30n + 1n })).toBe(false);
  expect((run as any)({ i: 10n ** 30n, j: 10n ** 30n })).toBe(true);
});

test('GLSL and interval code', () => {
  const ce = engine();
  expect(
    build(ce, ['ApproxEqual', 'x', 'y'], { to: 'glsl' }).code
  ).toMatchInlineSnapshot(`"(abs((x - y)) <= 1e-10)"`);
  const { run } = build(ce, ['ApproxEqual', 'x', 'y'], { to: 'interval-js' });
  const near = (x: [number, number], y: [number, number]) =>
    (run as any)({ x: { lo: x[0], hi: x[1] }, y: { lo: y[0], hi: y[1] } });
  expect([
    near([1, 1], [1, 1]),
    near([0, 1], [2, 3]),
    near([0, 1], [0.5, 2]),
  ]).toEqual(['true', 'false', 'maybe']);
});

test('`Equal` stays exact', () => {
  const ce = engine(0.01);
  expect(build(ce, ['Equal', 'x', 'y']).run!({ x: 1, y: 1.001 })).toBe(false);
  expect(build(ce, ['NotEqual', 'x', 'y']).run!({ x: 1, y: 1.001 })).toBe(true);
});
