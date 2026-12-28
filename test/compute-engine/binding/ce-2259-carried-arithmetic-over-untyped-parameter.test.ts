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
  // Each form compiles, and gives the value of the interpreter.
  test.each(BODIES)('%s', (_label, body, expected) => {
    const ce = new ComputeEngine();
    ce.declare('a', 'list<number>');
    ce.declare('b', 'list<number>');
    const expr = ce.expr(call(body, 'a', 'b', 1));
    const compiled = compile(expr, { fallback: false });
    expect(compiled.success).toBe(true);
    const value = compiled.run!({ a: [1, 2], b: [3, 4] });
    const json = Array.isArray(expected)
      ? (expected as unknown[]).slice(1)
      : expected;
    expect(value).toEqual(json);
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

// The type of `w` after `let w = v * 2` is `number`, the scalar reading of
// `v`. The value that `w` holds decides when the body runs. Arithmetic on more
// than 100 rows is a view over the operand, not a list.
describe('CE-5323: a local that holds a list and is typed as a number', () => {
  function run(source: string) {
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.jit = 'off';
    const printed: string[] = [];
    ce.effects = {
      console: {
        log: (line) => void printed.push(line),
        readLine: () => undefined,
      },
    };
    const { value, diagnostics } = executeEpsil(ce, source, {
      mode: 'interpret',
    });
    const errors = diagnostics
      .filter((d) => d.severity === 'error')
      .map((d) => d.message);
    return { printed, value: value.toString(), errors };
  }

  const rows = (n: number, cell: (k: number) => string) =>
    Array.from({ length: n }, (_, i) => cell(i + 1)).join(',');

  test.each([100, 110])('the witness, with %i rows', (n) => {
    const { printed, value, errors } = run(`function c(v) { let w = v * 2
w + 1 }
print(c(listFrom([[k, 1] for k in 1..${n}])))
42`);
    expect(errors).toEqual([]);
    expect(value).toBe('42');
    const shown = rows(100, (k) => `[${2 * k + 1},3]`);
    expect(printed).toEqual([n > 100 ? `[${shown},...]` : `[${shown}]`]);
  });

  const TABLE = 'listFrom([[k, 1] for k in 1..110])';
  test.each([
    ['a call', 'let w = abs(v)', 'w * 2', TABLE, '[4,2]'],
    ['a sum', 'let w = v + 1', 'w + 1', TABLE, '[4,3]'],
    ['a comparison', 'let w = v * 2', 'w > 3', TABLE, '[True,False]'],
    [
      'a list of points',
      'let w = v * 2',
      'w * 2',
      'listFrom([(k, 1) for k in 1..110])',
      '(8, 4)',
    ],
    [
      'a list of fractions',
      'let w = v * 2',
      'w + 1',
      'listFrom([k / 3 for k in 1..110])',
      '7/3',
    ],
    ['a parameter', 'let z = abs(v)\nlet w = v', 'w + z', TABLE, '[4,2]'],
    ['a second local', 'let u = v * 2\nlet w = u', 'w + 1', TABLE, '[5,3]'],
    ['a pattern', 'let (w, z) = (v * 2, 1)', 'w + z', TABLE, '[5,3]'],
    ['a user function', 'let w = double(v)', 'w + 1', TABLE, '[5,3]'],
    ['`map`', 'let w = v * 2', 'map(x => x + 1, w)', TABLE, '[5,3]'],
    ['`filter`', 'let w = v * 2', 'filter(w, x => true)', TABLE, '[4,2]'],
    ['a comprehension', 'let w = v * 2', '[x + 1 for x in w]', TABLE, '[5,3]'],
  ])('%s', (_label, declaration, body, argument, expected) => {
    const { value, errors } = run(`function double(v) { v * 2 }
function c(v) { ${declaration}
${body} }
c(${argument})[2]`);
    expect(errors).toEqual([]);
    expect(value).toBe(expected);
  });

  // The view is read after the call has ended, where `w` has no value.
  test.each([
    ['let w = v * 2', 'w + 1', '[11,7]', '[sin(5),sin(3)]'],
    ['let w = v', 'w + 1', '[4,3]', '[sin(3),sin(2)]'],
    ['let w = v * 2', 'map(x => x + 1, w)', '[11,7]', '[sin(5),sin(3)]'],
  ])('a call on the result of a call: %s, %s', (local, body, twice, sine) => {
    const { printed, errors } = run(`function c(v) { ${local}
${body} }
let rows = ${TABLE}
print(c(c(rows))[2])
print(sin(c(rows))[2])`);
    expect(errors).toEqual([]);
    expect(printed).toEqual([twice, sine]);
  });

  // The body of the outer function is boxed again when it runs, where `w` has
  // no value.
  const PAIRS = '[[1, 1], [2, 1], [3, 1]]';
  test.each([
    ['map(x => map(y => y + x[1], w), w)', PAIRS, '[2][3]', '[10,6]'],
    ['map(x => filter(w, y => y[1] > x[1]), w)', PAIRS, '[2][1]', '[6,2]'],
    ['[[y + x[1] for y in w] for x in w]', PAIRS, '[2][3]', '[10,6]'],
    ['[[y + x for y in w] for x in 1..3]', '[1, 2, 3]', '[2][3]', '8'],
    ['x => [y + x for y in w + 1]', '[1, 2]', '(1)[2]', '6'],
  ])('a function in the body reads the local: %s', (body, arg, read, cell) => {
    const { printed, errors } = run(`function c(v) { let w = v * 2
${body} }
let q = c(${arg})
print(q${read})`);
    expect(errors).toEqual([]);
    expect(printed).toEqual([cell]);
  });

  test('a later assignment to the local does not change the view', () => {
    const { value, errors } = run(`function c(v) { let w = v * 2
let r = w + 1
w = 5
r }
c(${TABLE})[2]`);
    expect(errors).toEqual([]);
    expect(value).toBe('[5,3]');
  });

  test.each(['map(x => x, w)', '[x for x in w]'])(
    'a number argument is an error when the body runs: %s',
    (body) => {
      expect(
        run(`function c(v) { let w = v * 2
${body} }
c(3)`).value
      ).toBe('Error(ErrorCode("incompatible-type", "collection", "6"), 6)');
    }
  );

  // `1..v` requires that `v` is a number, so `w` is one.
  test.each(['map(x => x, w)', '[x for x in w]'])(
    'a local over a number is still refused before the body runs: %s',
    (body) => {
      expect(
        run(`function c(v) { let w = v * 2
let r = 1..v
${body} }
42`).errors
      ).toHaveLength(1);
    }
  );
});
