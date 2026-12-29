import { ComputeEngine, compile } from '../../../src/compute-engine';
import {
  executeEpsil,
  executeEpsilAsync,
} from '../../../src/epsil/execute-epsil';

// An operator accepts a function alone: the function supplies the variable. A
// literal and a name that holds it give the same result.

type Json = Parameters<ComputeEngine['box']>[0];

const SQUARE: Json = ['Function', ['Power', 't', 2], 't'];
const ROOTS: Json = ['Function', ['Subtract', ['Power', 't', 2], 4], 't'];
const EQUATION: Json = ['Function', ['Equal', ['Power', 't', 2], 4], 't'];
const PRODUCT: Json = [
  'Function',
  ['Multiply', ['Power', 'a', 2], 'b'],
  'a',
  'b',
];

// The parameter `t` is also a global with a value, which no form reads.
function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.assign('t', 5);
  ce.assign('f', ce.box(SQUARE));
  ce.assign('h', ce.box(ROOTS));
  ce.assign('q', ce.box(EQUATION));
  ce.assign('g', ce.box(PRODUCT));
  ce.assign('p', ce.box(['Multiply', 3, ['Power', 'x', 2]]));
  return ce;
}

async function expectValue(expr: Json, expected: string) {
  expect(engine().box(expr).evaluate().toString()).toBe(expected);
  expect((await engine().box(expr).evaluateAsync()).toString()).toBe(expected);
}

const run = (source: string): string =>
  String(executeEpsil(new ComputeEngine(), source).value);

test('the parameter of a shorthand function is a variable too', () => {
  expect(run('integrate(2 * _)')).toBe('(_) => _^2');
  expect(run('integrate(2 * _)(3)')).toBe('9');
});

describe('a function alone supplies the variable', () => {
  const forms: [string, (f: Json) => Json, Json, string, string][] = [
    ['D(f)', (f) => ['D', f], SQUARE, 'f', '(t) => 2t'],
    ['D(f)(3)', (f) => ['Apply', ['D', f], 3], SQUARE, 'f', '6'],
    // The operand `D(f)` is a function too.
    ['D(D(f))', (f) => ['D', ['D', f]], SQUARE, 'f', '(t) => 2'],
    ['Integrate(f)', (f) => ['Integrate', f], SQUARE, 'f', '(t) => 1/3 * t^3'],
    ['Integrate(f, 0, 1)', (f) => ['Integrate', f, 0, 1], SQUARE, 'f', '1/3'],
    [
      'Integrate(f, Limits(Nothing, 0, 1))',
      (f) => ['Integrate', f, ['Limits', 'Nothing', 0, 1]],
      SQUARE,
      'f',
      '1/3',
    ],
    // A bound is a value, also when it is a name.
    [
      'Integrate(f, 0, b)',
      (f) => ['Integrate', f, 0, 'b'],
      SQUARE,
      'f',
      '1/3 * b^3',
    ],
    [
      'Integrate(f, a, b)',
      (f) => ['Integrate', f, 'a', 'b'],
      SQUARE,
      'f',
      '-1/3 * a^3 + 1/3 * b^3',
    ],
    ['Limit(f, 2)', (f) => ['Limit', f, 2], SQUARE, 'f', '4'],
    // The function supplies the variable, so `a` is the point.
    ['Limit(f, a, 1)', (f) => ['Limit', f, 'a', 1], SQUARE, 'f', 'a^2'],
    ['Solve(h)', (f) => ['Solve', f], ROOTS, 'h', '[2,-2]'],
    ['NSolve(h)', (f) => ['NSolve', f], ROOTS, 'h', '[2,-2]'],
    ['Solve(equation)', (f) => ['Solve', f], EQUATION, 'q', '[2,-2]'],
    // The operand is a function that is not canonical yet.
    [
      'Integrate(D(f), 0, 1)',
      (f) => ['Integrate', ['D', f], 0, 1],
      SQUARE,
      'f',
      '1',
    ],
    ['Solve(D(f))', (f) => ['Solve', ['D', f]], SQUARE, 'f', '[0]'],
  ];

  test.each(forms)('%s', async (_name, form, literal, name, expected) => {
    await expectValue(form(literal), expected);
    await expectValue(form(name), expected);
  });

  test.each<[Json, string]>([
    [['D', 'Sin'], '(x) => cos(x)'],
    // The base of `Ln` is optional.
    [['D', 'Ln'], '(x) => 1 / x'],
    [['Integrate', 'Sin', 0, 'Pi'], '2'],
    [['Limit', 'Cos', 0], '1'],
  ])('a library function: %j', expectValue);

  test('a derivative or an antiderivative is a function', () => {
    const ce = engine();
    for (const op of ['D', 'Integrate'])
      for (const f of [SQUARE, 'f'])
        expect(ce.box([op, f]).type.matches('function')).toBe(true);
    expect(ce.box(['Integrate', 'f', 0, 1]).type.toString()).toBe('number');
  });

  // A function of several parameters does not say which one is the variable.
  test.each<[Json]>([
    [['D', 'g']],
    [['Integrate', 'g']],
    [['Limit', 'g', 1]],
    [['Solve', 'g']],
    [['D', PRODUCT]],
    [['Solve', PRODUCT]],
  ])('several parameters are an error: %j', (expr) => {
    expect(engine().box(expr).evaluate().toString()).toContain(
      'unexpected-argument'
    );
  });
});

describe('a formula keeps its reading', () => {
  test.each<[Json, string]>([
    [['D', ['f', 'x'], 'x'], '2x'],
    // With no variable, the expression is read as a function of its names.
    [['D', ['Power', 'x', 3]], '(x) => 3x^2'],
    [['D', 'f', 'x'], '2x'],
    [['D', 'p', 'x'], '6x'],
    [['Integrate', ['Power', 'x', 2], 'x'], '1/3 * x^3'],
    // The antiderivative is taken at the value of `t`, which is 5.
    [['Integrate', SQUARE, 't'], '125/3'],
    [
      ['Integrate', ['Function', ['Multiply', 'x', 'y'], 'x', 'y'], 'x', 'y'],
      '1/4 * x^2 * y^2',
    ],
    [['Limit', ['Power', 'x', 2], 'x', 3], '9'],
    [['Solve', ['Subtract', ['Power', 'x', 2], 4], 'x'], '[2,-2]'],
  ])('%j', async (expr, expected) => {
    const ce = engine();
    expect(ce.box(expr).evaluate().toString()).toBe(expected);
  });
});

describe('the names of the function', () => {
  test.each([
    // The function is an argument, a local or a value assigned later.
    ['function k(f, a, b) { integrate(f, a, b) }\nk(t => t^2, 0, 1)', '1/3'],
    ['function k(f) { [D(f)(1), limit(f, 2)] }\nk(t => t^3)', '[3,8]'],
    [
      'function k(a) { let f = t => a*t; [D(f)(1), integrate(f, 0, 1)] }\nk(10)',
      '[10,5]',
    ],
    // `a` in the function is the global, not the parameter of the caller.
    [
      'let a = 2\nlet f = t => a*t\nfunction k(a) { [D(f)(1), integrate(f, 0, 1)] }\nk(10)',
      '[2,1]',
    ],
    // `t` in `k` is the global, not the parameter of `f`.
    [
      'let t = 7\nlet k = x => t*x\nlet f = t => k(t)\n[D(f), integrate(f), integrate(f, 0, 1), limit(f, 1)]',
      '[(t) => 7,(t) => 7/2 * t^2,7/2,7]',
    ],
    // The bound `t` is the name of the caller.
    ['function k(t) { integrate(t => t^2, 0, t) }\nk(3)', '9'],
    // A parameter can have the name of a constant.
    ['D(i => i^3)', '(i) => 3i^2'],
    // The type of the parameter is the type of the unknown.
    ['solve((t: real<0..>) => t^2 - 4)', '[2]'],
    ['let s = sin\nD(s)', '(x) => cos(x)'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('asynchronously', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      'function k(f, a) { [D(f)(a), integrate(f, 0, a), solve(f)] }\nk(t => t^2 - 1, 3)'
    );
    expect(String(value)).toBe('[6,6,[1,-1]]');
  });
});

describe('compiled code gives the value or declines', () => {
  const CUBE: Json = ['Function', ['Power', 't', 3], 't'];
  // `a` is an input, also where a sum has an index of that name.
  const LINE: Json = ['Function', ['Multiply', 'a', 't'], 't'];
  const inputs = { x: 1.5, a: 4 };
  const setup = () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.declare('a', 'real');
    ce.assign('c', ce.box(CUBE));
    ce.assign('l', ce.box(LINE));
    return ce;
  };

  test.each<[string, (f: Json) => Json, number]>([
    ['D(f)(x)', (f) => ['Apply', ['D', f], 'x'], 6.75],
    ['D(D(f))(x)', (f) => ['Apply', ['D', ['D', f]], 'x'], 9],
    ['integrate(f)(x)', (f) => ['Apply', ['Integrate', f], 'x'], 1.265625],
    ['integrate(f, 0, x)', (f) => ['Integrate', f, 0, 'x'], 1.265625],
    ['integrate(D(f), 0, x)', (f) => ['Integrate', ['D', f], 0, 'x'], 3.375],
    ['limit(f, 2)', (f) => ['Multiply', 'x', ['Limit', f, 2]], 12],
    ['nIntegrate(f, 0, x)', (f) => ['NIntegrate', f, 0, 'x'], 1.265625],
    ['ND(f, x)', (f) => ['ND', f, 'x'], 6.75],
  ])('%s, of a literal and of a name', (_name, form, expected) => {
    for (const f of [CUBE, 'c']) {
      const node = setup().box(form(f));
      const result = compile(node, { fallback: false });
      expect(result.run!(inputs)).toBeCloseTo(expected, 5);
      expect(result.run!(inputs)).toBeCloseTo(node.subs({ x: 1.5 }).N().re, 10);
    }
  });

  test.each(['glsl', 'interval-js'] as const)('on %s', (to) => {
    for (const expr of [
      ['Apply', ['D', 'c'], 'x'],
      ['Apply', ['Integrate', 'c'], 'x'],
      ['Integrate', 'c', 0, 'x'],
    ] as Json[])
      expect(compile(setup().box(expr), { to, fallback: false }).success).toBe(
        true
      );
  });

  // The free name `a` of the function is the input, not the index.
  test('a free name of the function', () => {
    const value = (expr: Json) =>
      compile(setup().box(expr), { fallback: false }).run!(inputs);
    expect(value(['Apply', ['D', 'l'], 'x'])).toBeCloseTo(4, 10);
    expect(value(['Integrate', 'l', 0, 'x'])).toBeCloseTo(4.5, 10);
    const sum = (term: Json) => value(['Sum', term, ['Limits', 'a', 1, 3]]);
    expect(sum(['Integrate', 'l', 0, 'x'])).toBeCloseTo(13.5, 10);
    expect(() => sum(['Apply', ['D', 'l'], 'x'])).toThrow();
  });

  test.each<[string, Json]>([
    ['a random function', ['Function', ['Multiply', 't', ['Random']], 't']],
    ['no closed form', ['Function', ['Sin', ['Sin', 't']], 't']],
  ])('an antiderivative declines: %s', (_name, f) => {
    const node = setup().box(['Apply', ['Integrate', f], 'x']);
    expect(() => compile(node, { fallback: false })).toThrow();
  });
});
