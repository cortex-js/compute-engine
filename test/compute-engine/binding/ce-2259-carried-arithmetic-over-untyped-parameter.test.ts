import { ComputeEngine, compile } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import type { MathJsonExpression } from '../../../src/math-json/types';

//
// CE-2259: CE-2249 admits an arithmetic expression over a parameter with no
// declared type (`u + v`, typed `number` by the scalar reading) at an
// operator that requires a collection. A local, a conditional, a `Block` or
// a `Filter` that carries the value of such an expression is admitted the
// same way: the value of the argument decides when the call is evaluated.
// The oracle of each value is the same body with the parameters declared
// `any`.
//

type Json = MathJsonExpression;

const L: Json = ['List', 1, 2];
const M: Json = ['List', 3, 4];

const fn = (body: Json, ...params: Json[]): Json => [
  'Function',
  body,
  ...params,
];

const any = (name: string): Json => ['Typed', name, "'any'"];

const local = (init: Json, use: Json): Json => [
  'Block',
  ['Declare', 's', ['Dictionary', ['KeyValuePair', 'value', init]]],
  use,
];

const UV: Json = ['Add', 'u', 'v'];

const BODIES: [string, Json, unknown][] = [
  ['a local', local(UV, ['First', 's']), 4],
  ['an expression over a local', local(UV, ['First', ['Negate', 's']]), -4],
  ['If', ['First', ['If', ['Greater', 'w', 0], UV, ['Subtract', 'u', 'v']]], 4],
  [
    'Which',
    [
      'First',
      ['Which', ['Greater', 'w', 0], UV, 'True', ['Subtract', 'u', 'v']],
    ],
    4,
  ],
  ['Block', ['First', ['Block', UV]], 4],
  ['Filter', ['First', ['Filter', UV, fn(['Greater', 'x', 4], 'x')]], 6],
  ['Join of a local', local(UV, ['Join', 's', ['List', 9]]), ['List', 4, 6, 9]],
  [
    'a spread of a local',
    local(UV, ['List', ['Spread', 's'], 9]),
    ['List', 4, 6, 9],
  ],
];

function call(body: Json, ...args: Json[]): Json {
  return ['Apply', fn(body, 'u', 'v', 'w'), ...args];
}

describe('CE-2259: the value of arithmetic on untyped parameters, carried', () => {
  test.each(BODIES)('%s', (_label, body, expected) => {
    const ce = new ComputeEngine();
    expect(ce.expr(fn(body, 'u', 'v', 'w')).isValid).toBe(true);
    // The oracle: the parameters declared `any`.
    const oracle = ce
      .expr(['Apply', fn(body, any('u'), any('v'), any('w')), L, M, 1])
      .evaluate().json;
    expect(oracle).toEqual(expected);
    expect(ce.expr(call(body, L, M, 1)).evaluate().json).toEqual(expected);
  });

  test('the other branch of If', () => {
    const ce = new ComputeEngine();
    const body: Json = [
      'First',
      ['If', ['Greater', 'w', 0], UV, ['Subtract', 'u', 'v']],
    ];
    expect(ce.expr(call(body, L, M, -1)).evaluate().json).toEqual(-2);
  });

  test('the types that a host reads do not change', () => {
    const ce = new ComputeEngine();
    const e = ce.expr(fn(local(UV, 's'), 'u', 'v'));
    expect(e.type.toString()).toBe('(u: unknown, v: unknown) -> number');
  });

  test.each<[string, Json, string]>([
    [
      'a local',
      local(UV, ['First', 's']),
      'Error(ErrorCode("incompatible-type", "indexed_collection | tuple", "3"), 3)',
    ],
    [
      'If',
      ['First', ['If', ['Greater', 'w', 0], UV, ['Subtract', 'u', 'v']]],
      'Error(ErrorCode("incompatible-type", "indexed_collection | tuple", "3"), 3)',
    ],
    [
      'Filter',
      ['First', ['Filter', UV, fn(['Greater', 'x', 4], 'x')]],
      'Error(ErrorCode("incompatible-type", "collection", "3"), 3)',
    ],
  ])('%s: number arguments give the error when evaluated', (_l, body, err) => {
    const ce = new ComputeEngine();
    expect(
      ce
        .expr(call(body, 1, 2, 1))
        .evaluate()
        .toString()
    ).toBe(err);
  });

  test('Join of a local, number arguments', () => {
    const ce = new ComputeEngine();
    const body = local(UV, ['Join', 's', ['List', 9]]);
    expect(ce.expr(call(body, 1, 2, 1)).evaluate().json).toEqual([
      'List',
      3,
      9,
    ]);
  });
});

describe('CE-2259: the cases that are still refused when the literal is boxed', () => {
  test.each<[string, Json]>([
    [
      'a local over a parameter declared `number`',
      fn(local(['Add', 'u', 1], ['First', 's']), ['Typed', 'u', "'number'"]),
    ],
    [
      'If over a parameter declared `number`',
      fn(
        ['First', ['If', ['Greater', 'u', 0], ['Add', 'u', 1], 0]],
        ['Typed', 'u', "'number'"]
      ),
    ],
    [
      'a local over a parameter with a use that requires a number',
      fn(local(['Add', 'n', 1], ['Add', ['Range', 'n'], ['First', 's']]), 'n'),
    ],
    ['a local over numbers', local(['Add', 1, 2], ['First', 's'])],
    ['Block over numbers', ['First', ['Block', ['Add', 1, 2]]]],
  ])('%s', (_label, expr) => {
    expect(new ComputeEngine().expr(expr).isValid).toBe(false);
  });
});

describe('CE-2259: compiled code', () => {
  // A compiled call gives the value of the interpreter, or declines. Each
  // form compiles, except `Join` over a local: the compiler declines a
  // `Join` of an operand that is not typed as a list.
  test.each(BODIES)('%s', (label, body, expected) => {
    const ce = new ComputeEngine();
    ce.declare('a', 'list<number>');
    ce.declare('b', 'list<number>');
    const expr = ce.expr(call(body, 'a', 'b', 1));
    let compiled: ReturnType<typeof compile> | undefined;
    try {
      compiled = compile(expr, { fallback: false });
    } catch {
      compiled = undefined;
    }
    expect(compiled?.success === true).toBe(label !== 'Join of a local');
    if (compiled?.success) {
      const value = compiled.run!({ a: [1, 2], b: [3, 4] });
      const json = Array.isArray(expected)
        ? (expected as unknown[]).slice(1)
        : expected;
      expect(value).toEqual(json);
    }
  });
});

describe('CE-2259: Epsil', () => {
  test.each<[string, string]>([
    ['function f(u, v) { let s = u + v\n first(s) }\nf([1, 2], [3, 4])', '4'],
    ['function f(u, v) { const s = u + v\n first(s) }\nf([1, 2], [3, 4])', '4'],
    [
      'function f(u, v) { let s = u + v\n let t = 2 * s\n first(t) }\nf([1, 2], [3, 4])',
      '8',
    ],
    [
      'function f(u, v, w) { first(if (w > 0) { u + v } else { u - v }) }\nf([1, 2], [3, 4], 1)',
      '4',
    ],
  ])('%s', (source, expected) => {
    const r = executeEpsil(new ComputeEngine(), source);
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.value.toString()).toBe(expected);
  });

  test('number arguments give the error value, as `first(u + v)` does', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'function f(u, v) { let s = u + v\n first(s) }\nf(1, 2)'
    );
    expect(r.value.toString()).toBe(
      'Error(ErrorCode("incompatible-type", "indexed_collection | tuple", "3"), 3)'
    );
  });
});

describe('CE-2259: an initializer that names its own local', () => {
  test('the function literal is boxed, and the test ends', () => {
    const ce = new ComputeEngine();
    const declare = (init: MathJsonExpression): MathJsonExpression => [
      'Declare',
      's',
      ['Dictionary', ['KeyValuePair', 'value', init]],
    ];
    // `s` in the initializer is the local itself, which a block declares
    // before its statements are boxed.
    for (const init of [
      ['Add', 's', 'u'],
      ['Add', 'u', 's'],
      ['Multiply', 2, ['Add', 's', 'u']],
    ] as MathJsonExpression[]) {
      const literal = ce.expr([
        'Function',
        ['Block', declare(init), ['First', 's']],
        'u',
      ]);
      expect(typeof literal.isValid).toBe('boolean');
      expect(() =>
        ce.expr(['Apply', literal.json, ['List', 1, 2]]).evaluate()
      ).not.toThrow();
    }
  });
});
