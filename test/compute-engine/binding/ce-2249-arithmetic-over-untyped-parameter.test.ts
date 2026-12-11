import { ComputeEngine, compile } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import type { MathJsonExpression } from '../../../src/math-json/types';

//
// CE-2249 (GitHub #665): a parameter with no declared type takes its
// argument whole, so an arithmetic expression over such a parameter is a
// list when the parameter is bound to one. The arithmetic is typed `number`
// while the function literal is boxed (the scalar reading), and an operator
// that requires a collection (`First`, `At`, `Sort`, `Reduce`) refused it:
// the literal was an `incompatible-type` error for every call. The operand
// is now admitted provisionally, and its value decides when the call is
// evaluated.
//

type Json = MathJsonExpression;

const L: Json = ['List', 1, 2];
const M: Json = ['List', 3, 4];

const fn = (body: Json, ...params: Json[]): Json => [
  'Function',
  body,
  ...params,
];

function evaluate(expr: Json): unknown {
  return new ComputeEngine().expr(expr).evaluate().json;
}

describe('CE-2249: an operator that requires a collection, over arithmetic on untyped parameters', () => {
  test('the witness of GitHub #665', () => {
    const ce = new ComputeEngine();
    const literal = ce.expr(fn(['First', ['Add', 'u', 'v']], 'u', 'v'));
    expect(literal.isValid).toBe(true);
    const call = ce.expr(['Apply', literal.json, L, M]);
    expect(call.type.toString()).toBe('integer');
    expect(call.evaluate().json).toEqual(4);
  });

  test.each<[string, Json, unknown]>([
    [
      'a list and a number',
      ['Apply', fn(['First', ['Add', 'u', 'v']], 'u', 'v'), L, 10],
      11,
    ],
    ['Negate', ['Apply', fn(['First', ['Negate', 'u']], 'u'), L], -1],
    ['Multiply', ['Apply', fn(['First', ['Multiply', 2, 'u']], 'u'), L], 2],
    ['Sin', ['Apply', fn(['First', ['Sin', 'u']], 'u'), L], ['Sin', 1]],
    [
      'nested arithmetic',
      ['Apply', fn(['First', ['Power', ['Add', 'u', 1], 2]], 'u'), L],
      4,
    ],
    [
      'Last',
      ['Apply', fn(['Last', ['Multiply', 'u', 'v']], 'u', 'v'), L, M],
      8,
    ],
    ['At', ['Apply', fn(['At', ['Add', 'u', 'v'], 2], 'u', 'v'), L, M], 6],
    [
      'Sort (an operator with several signatures)',
      ['Apply', fn(['Sort', ['Negate', 'u']], 'u'), L],
      ['List', -2, -1],
    ],
    [
      'Reduce (a lazy operator)',
      ['Apply', fn(['Reduce', ['Add', 'u', 'v'], 'Add'], 'u', 'v'), L, M],
      10,
    ],
    [
      'Zip (a variadic slot)',
      [
        'Apply',
        fn(['First', ['Zip', ['Add', 'u', 'v'], ['Negate', 'u']]], 'u', 'v'),
        L,
        M,
      ],
      ['Tuple', 4, -1],
    ],
    ['Rest', ['Apply', fn(['First', ['Rest', ['Add', 'u', 1]]], 'u'), L], 3],
    [
      'Reverse',
      ['Apply', fn(['First', ['Reverse', ['Negate', 'u']]], 'u'), L],
      -2,
    ],
    [
      'Take',
      ['Apply', fn(['First', ['Take', ['Add', 'u', 'v'], 1]], 'u', 'v'), L, M],
      4,
    ],
    [
      'Map (the collection is the second operand)',
      [
        'Apply',
        fn(
          ['First', ['Map', fn(['Multiply', 2, 'x'], 'x'), ['Add', 'u', 'v']]],
          'u',
          'v'
        ),
        L,
        M,
      ],
      8,
    ],
    [
      'Filter',
      [
        'Apply',
        fn(
          [
            'Length',
            ['Filter', ['Add', 'u', 'v'], fn(['Greater', 'x', 4], 'x')],
          ],
          'u',
          'v'
        ),
        L,
        M,
      ],
      1,
    ],
    [
      'the element is used again',
      ['Apply', fn(['Add', ['First', ['Add', 'u', 'v']], 'u'], 'u', 'v'), L, M],
      ['List', 5, 6],
    ],
  ])('%s', (_label, expr, expected) => {
    expect(evaluate(expr)).toEqual(expected);
  });

  test('a function defined by name', () => {
    const ce = new ComputeEngine();
    ce.declare('h', {
      value: ce.expr(fn(['First', ['Add', 'u', 'v']], 'u', 'v')),
    });
    expect(ce.expr(['h', L, M]).evaluate().json).toEqual(4);
  });

  test('number arguments give the error when the call is evaluated', () => {
    const ce = new ComputeEngine();
    const call = ce.expr([
      'Apply',
      fn(['First', ['Add', 'u', 'v']], 'u', 'v'),
      1,
      2,
    ]);
    expect(call.type.toString()).toBe('error');
    expect(call.evaluate().toString()).toBe(
      'Error(ErrorCode("incompatible-type", "indexed_collection | tuple", "3"), 3)'
    );
  });
});

describe('CE-2249: Join and a spread do not wrap the arithmetic in a list', () => {
  // `Join` and a list literal keep an operand that is surely one value as
  // one element. An arithmetic expression over a parameter with no declared
  // type is not surely one value.
  test.each<[string, Json, unknown]>([
    [
      'Join of one operand',
      ['Apply', fn(['Join', ['Add', 'u', 'v']], 'u', 'v'), L, M],
      ['List', 4, 6],
    ],
    [
      'Join with a number',
      ['Apply', fn(['Join', ['Add', 'u', 'v'], 'w'], 'u', 'v', 'w'), L, M, 7],
      ['List', 4, 6, 7],
    ],
    [
      'Join, number arguments',
      ['Apply', fn(['Join', ['Add', 'u', 'v'], ['List', 9]], 'u', 'v'), 1, 2],
      ['List', 3, 9],
    ],
    [
      'a spread in a list',
      ['Apply', fn(['List', ['Spread', ['Add', 'u', 'v']], 9], 'u', 'v'), L, M],
      ['List', 4, 6, 9],
    ],
    [
      'a spread in a set',
      ['Apply', fn(['Set', ['Spread', ['Add', 'u', 'v']], 9], 'u', 'v'), L, M],
      ['Set', 4, 6, 9],
    ],
    [
      'a spread in a list, number arguments',
      ['Apply', fn(['List', ['Spread', ['Add', 'u', 'v']], 9], 'u', 'v'), 1, 2],
      ['List', 3, 9],
    ],
  ])('%s', (_label, expr, expected) => {
    expect(evaluate(expr)).toEqual(expected);
  });
});

describe('CE-2249: the cases that are still refused when the literal is boxed', () => {
  test.each<[string, Json]>([
    [
      'a parameter declared `number`',
      fn(['First', ['Add', 'u', 1]], ['Typed', 'u', "'number'"]),
    ],
    [
      // In its body, a parameter declared `broadcastable<T>` is a `T`.
      'a parameter declared `broadcastable<number>`',
      fn(['First', ['Add', 'u', 1]], ['Typed', 'u', "'broadcastable<number>'"]),
    ],
    [
      // The bound of `Range` requires a number and does not map.
      'a parameter with a use that requires a number',
      fn(['Add', ['Range', 'n'], ['First', ['Add', 'n', 1]]], 'n'),
    ],
    ['numbers', ['First', ['Add', 1, 2]]],
  ])('%s', (_label, expr) => {
    expect(new ComputeEngine().expr(expr).isValid).toBe(false);
  });
});

describe('CE-2249: a symbol with no type that is not a parameter', () => {
  // The same admission holds for a symbol with no type (CE-2195): the value
  // of the symbol decides when the expression is evaluated.
  test('the value of the symbol decides', () => {
    const ce = new ComputeEngine();
    const e = ce.expr(['First', ['Add', 'q', 1]]);
    expect(e.isValid).toBe(true);
    expect(e.evaluate().toString()).toBe(
      'Error(ErrorCode("incompatible-type", "indexed_collection | tuple", "number"), q + 1)'
    );
    ce.assign('q', ['List', 1, 2]);
    expect(e.evaluate().json).toEqual(2);
  });
});

describe('CE-2249: compiled code and Epsil', () => {
  test('the compiled call gives the value of the interpreter', () => {
    const ce = new ComputeEngine();
    ce.declare('a', 'list<number>');
    ce.declare('b', 'list<number>');
    const call = ce.expr([
      'Apply',
      fn(['First', ['Add', 'u', 'v']], 'u', 'v'),
      'a',
      'b',
    ]);
    const compiled = compile(call, { fallback: false });
    expect(compiled.success).toBe(true);
    expect(compiled.run!({ a: [1, 2], b: [3, 4] })).toBe(4);
  });

  test('a call with number arguments does not compile', () => {
    const ce = new ComputeEngine();
    const call = ce.expr([
      'Apply',
      fn(['First', ['Add', 'u', 'v']], 'u', 'v'),
      1,
      2,
    ]);
    expect(() => compile(call, { fallback: false })).toThrow(
      'a sub-expression of the static type error'
    );
  });

  test.each<[string, string]>([
    ['f(u, v) = first(u + v)\nf([1, 2], [3, 4])', '4'],
    ['function f(u, v) { first(u + v) }\nf([1, 2], [3, 4])', '4'],
    ['f(u) = sort(-u)\nf([1, 2, 3])', '[-3,-2,-1]'],
  ])('Epsil: %s', (source, expected) => {
    const r = executeEpsil(new ComputeEngine(), source);
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.value.toString()).toBe(expected);
  });
});
