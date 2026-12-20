/**
 * CE-3194: a record or a tuple with a `NaN` (or absent) component at a
 * numeric component of a parameter is accepted, as a `NaN` argument is at a
 * `real` parameter and a `NaN` element is at a `list<real>` parameter. The
 * other components, the keys and the length are still checked.
 */
import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

function run(source: string): { value: string; diagnostics: string[] } {
  const r = executeEpsil(new ComputeEngine(), source);
  return {
    value: r.value.toString(),
    diagnostics: r.diagnostics.map((d) => d.message),
  };
}

describe('A NaN COMPONENT OF A RECORD OR TUPLE ARGUMENT', () => {
  test('the witness', () => {
    const r = run(
      'type alias pr = record{a: real}\n' +
        'function g(x: real) -> pr { {a: x / 0 * 0} }\n' +
        'function h(p: pr) { 1 }\n' +
        'function h1(x: real) { 1 }\n' +
        '(h1(0 / 0), h(g(1)))'
    );
    expect(r.value).toBe('(1, 1)');
    expect(r.diagnostics).toEqual([]);
  });

  test.each([
    [
      'type alias pr = record{a: real}\nfunction h(p: pr) { p.a + 1 }\nh({a: 0 / 0})',
      'NaN',
    ],
    ['function h(p: record{a: integer}) { 1 }\nh({a: NaN})', '1'],
    ['let f = (p: record{a: real}) => 1\nf({a: NaN})', '1'],
    ['function h(p: record{a: real} | string) { 1 }\nh({a: NaN})', '1'],
    ['function h(p: record{q: record{a: real}}) { 1 }\nh({q: {a: NaN}})', '1'],
    ['function h(p: record{a: real, b: real?}) { p.b }\nh({a: NaN})', 'NaN'],
    ['function h(p: tuple<real, real>) { 1 }\nh((1, NaN))', '1'],
    ['function h(p: tuple<real, string>) { 1 }\nh((NaN, "x"))', '1'],
    // All the elements NaN, at a tuple that is not a point.
    ['function h(p: tuple<real, number | string>) { 1 }\nh((NaN, NaN))', '1'],
    [
      'function h(p: list<record{a: real}>) { length(p) }\nh([{a: 1}, {a: NaN}])',
      '2',
    ],
    // A variable whose type `let` widens to `tuple<number, number>`: its
    // value is read.
    ['function h(p: tuple<real, real>) { 1 }\nlet t = (1, NaN)\nh(t)', '1'],
    ['function h(p: tuple<real, real>) { 1 }\nlet t = (NaN, NaN)\nh(t)', '1'],
    ['function h(p: record{a: real}) { 1 }\nlet r = {a: 0 / 0}\nh(r)', '1'],
  ])('accepted: %j', (source, value) => {
    const r = run(source);
    expect(r.value).toBe(value);
    expect(r.diagnostics).toEqual([]);
  });

  test.each([
    // A NaN at a field that is not numeric.
    'function h(p: record{a: string}) { 1 }\nh({a: NaN})',
    // Another field of the wrong type.
    'function h(p: record{a: real, b: string}) { 1 }\nh({a: NaN, b: 2})',
    // A key that the record type does not list.
    'function h(p: record{a: real}) { 1 }\nh({a: NaN, c: 2})',
    // A tuple of another length.
    'function h(p: tuple<real, real>) { 1 }\nh((1, NaN, 2))',
    // A key that the record type does not list, named `__proto__`.
    'function h(p: record{a: real}) { 1 }\nh({a: NaN, "__proto__": 2})',
    // A variable whose value has an element of the wrong type.
    'function h(p: tuple<real, real>) { 1 }\nlet t = (1, "a")\nh(t)',
  ])('refused: %j', (source) => {
    expect(run(source).value).toMatch(/incompatible-type/);
  });

  test('the Apply route: the call is not typed error', () => {
    const ce = new ComputeEngine();
    const call = ce.box([
      'Apply',
      ['Function', ['Block', 1], ['Typed', 'p', "'record{a: real}'"]],
      ['Dictionary', ['Tuple', "'a'", 'NaN']],
    ]);
    expect(call.type.toString()).not.toBe('error');
    expect(call.evaluate().toString()).toBe('1');
  });
});

/**
 * CE-3299: a record argument whose type does not fit the record parameter of
 * a user function, because a field is typed `number` (`L[1]` is `NaN` past the
 * end of `L`), is accepted when each field can fit, as the same value is at a
 * scalar parameter. The call checks the fields when it runs.
 */
describe('A RECORD FIELD THAT THE CALL CHECKS WHEN IT RUNS', () => {
  test('the witness', () => {
    const r = run(
      'function h(p: record{a: real}) { p.a }\n' +
        'function h1(x: real) { x }\n' +
        'let L = [1, 2]\n' +
        '(h1(L[1]), h({a: L[1]}))'
    );
    expect(r.value).toBe('(1, 1)');
    expect(r.diagnostics).toEqual([]);
  });

  test.each([
    [
      'function h(p: record{a: real}) { p.a }\nlet L = [1, 2]\nh({a: L[1]?!})',
      '1',
    ],
    // Past the end, the field is `NaN`, which a numeric field accepts.
    [
      'function h(p: record{a: real}) { p.a }\nlet L = [1, 2]\nh({a: L[9]})',
      'NaN',
    ],
    [
      'function h(p: record{a: integer}) { p.a }\nlet L = [1.5, 2]\nh({a: L[2]})',
      '2',
    ],
    [
      'function h(p: record{a: integer}) { p.a }\nfunction k(x: number) { h({a: x}) }\nk(2)',
      '2',
    ],
    [
      'function h(p: record{a: integer}) { p.a }\nfunction g(x: number) -> record{a: number} { {a: x} }\nh(g(2))',
      '2',
    ],
    [
      'function h(p: record{q: record{a: integer}}) { p.q.a }\nlet L = [1, 2.5]\nh({q: {a: L[1]}})',
      '1',
    ],
    [
      'function h(p: record{a: list<integer>}) { p.a[1] }\nlet L = [1, 2.5]\nh({a: [L[1]]})',
      '1',
    ],
    [
      'function h(p: record{a: integer<0..9>}) { p.a }\nlet L = [1, 20]\nh({a: L[1]})',
      '1',
    ],
    [
      'function h(p: record{a: real} | string) { 5 }\nlet L = [1, 2]\nh({a: L[1]})',
      '5',
    ],
    [
      'function h(p: record{a: integer}) { "int" }\nfunction h(p: string) { "str" }\nlet L = [1, 2.5]\nh({a: L[1]})',
      '"int"',
    ],
    [
      'function h(p: record{a: real}) { p.a }\nlet L = [1, 2]\n{a: L[1]} |> h',
      '1',
    ],
  ])('accepted: %j', (source, value) => {
    const r = run(source);
    expect(r.value).toBe(value);
    expect(r.diagnostics).toEqual([]);
  });

  test.each([
    // The value of the field is refused when the call runs.
    'function h(p: record{a: integer}) { p.a }\nlet L = [1.5, 2]\nh({a: L[1]})',
    'function h(p: record{a: integer}) { p.a }\nfunction k(x: number) { h({a: x}) }\nk(1.5)',
    'function h(p: record{a: integer}) { p.a }\nfunction g(x: number) -> record{a: number} { {a: x} }\nh(g(1.5))',
    'function h(p: record{q: record{a: integer}}) { p.q.a }\nlet L = [1, 2.5]\nh({q: {a: L[2]}})',
    'function h(p: record{a: list<integer>}) { p.a[1] }\nlet L = [1, 2.5]\nh({a: [L[2]]})',
    'function h(p: record{a: integer<0..9>}) { p.a }\nlet L = [1, 20]\nh({a: L[2]})',
    'function h(p: record{a: real}) { p.a }\nlet S = [1, "b"]\nh({a: S[2]})',
  ])('refused when the call runs: %j', (source) => {
    expect(run(source).value).toMatch(/incompatible-type/);
  });

  test.each([
    // Another field, a key or a missing key refuses the call when it is boxed.
    'function h(p: record{a: integer, b: string}) { p.a }\nlet L = [1, 2.5]\nh({a: L[1], b: 2})',
    'function h(p: record{a: integer}) { p.a }\nlet L = [1, 2.5]\nh({a: L[1], c: 2})',
    'function h(p: record{a: integer}) { p.a }\nlet L = [1, 2.5]\nh({c: L[1]})',
    // A literal field of the wrong type.
    'function h(p: record{a: integer}) { p.a }\nh({a: 1.5})',
  ])('refused when the call is boxed: %j', (source) => {
    const r = run(source);
    expect(r.value).toMatch(/incompatible-type/);
    expect(r.diagnostics.join('\n')).toMatch(/expected `record/);
  });

  test('a field with no value waits, and a later value decides', () => {
    const ce = new ComputeEngine();
    ce.declare('y', 'number');
    ce.assign(
      'h',
      ce.box([
        'Function',
        ['Field', 'p', "'a'"],
        ['Typed', 'p', "'record{a: integer}'"],
      ])
    );
    const call = ce.box(['h', ['Dictionary', ['Tuple', "'a'", 'y']]]);
    expect(call.isValid).toBe(true);
    const early = call.evaluate();
    expect(early.operator).toBe('h');
    ce.assign('y', 2);
    expect(early.evaluate().json).toBe(2);
    ce.assign('y', 1.5);
    expect(early.evaluate().toString()).toMatch(/incompatible-type/);
  });

  test.each([
    // A field that holds a value of another kind does not make the call wait.
    ['function h(p: record{a: real}) { 1 }\nh({a: Missing})', '1'],
    [
      'function sq(x: real) { x^2 }\nfunction h(p: record{a: real, f: (real) -> real}) { p.a }\nlet L = [1, 2]\nh({a: L[9], f: sq})',
      'NaN',
    ],
    [
      'function h(p: record{a: real, c: set<real>}) { p.a }\nlet L = [1, 2]\nh({a: L[9], c: set(1, 2)})',
      'NaN',
    ],
    // A dictionary parameter does not wait for a field with no value.
    ['function hd(p: dictionary<integer>) { p }\nhd({a: x})', '{"a" -> x}'],
  ])('the call gives its value: %j', (source, value) => {
    expect(run(source).value).toBe(value);
  });

  test('only a field with no value whose type does not fit makes the call wait', () => {
    const ce = new ComputeEngine();
    ce.declare('y', 'real');
    ce.declare('z', 'number');
    ce.assign(
      'h',
      ce.box(['Function', 7, ['Typed', 'p', "'record{a: integer, b: real}'"]])
    );
    const call = (a: unknown, b: string) =>
      ce
        .box([
          'h',
          ['Dictionary', ['Tuple', "'a'", a], ['Tuple', "'b'", b]],
        ] as never)
        .evaluate();
    expect(call('NaN', 'y').json).toBe(7);
    expect(call('NaN', 'z').operator).toBe('h');
    // The same in a nested record.
    ce.assign(
      'g',
      ce.box([
        'Function',
        7,
        ['Typed', 'p', "'record{q: record{a: integer, b: real}}'"],
      ])
    );
    const nested = (b: string) =>
      ce
        .box([
          'g',
          [
            'Dictionary',
            [
              'Tuple',
              "'q'",
              ['Dictionary', ['Tuple', "'a'", 'NaN'], ['Tuple', "'b'", b]],
            ],
          ],
        ] as never)
        .evaluate();
    expect(nested('y').json).toBe(7);
    expect(nested('z').operator).toBe('g');
  });

  test('a free name in a field stands for a real number', () => {
    expect(
      run('function h(p: record{a: real}) { p.a^2 }\nh({a: x})').value
    ).toBe('x^2');
    expect(
      run('function h(p: record{a: integer}) { p.a^2 }\nh({a: x})').value
    ).toBe('h({"a" -> x})');
  });

  // A host operator checks the fields before its handler runs (CE-3477), so
  // the record is admitted as at a user function (CE-3523).
  test('a host operator checks the fields when the call runs', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('L', 'list<number>');
    ce.declare('host', {
      signature: '(record{a: integer}) -> integer',
      evaluate: (ops) => {
        calls += 1;
        return ops[0];
      },
    });
    const call = ce.box([
      'host',
      ['Dictionary', ['Tuple', "'a'", ['At', 'L', 1]]],
    ]);
    expect(call.isValid).toBe(true);
    ce.assign('L', ce.box(['List', 1.5]));
    expect(call.evaluate().toString()).toMatch(/incompatible-type/);
    expect(calls).toBe(0);
    ce.assign('L', ce.box(['List', 2]));
    expect(call.evaluate().toString()).toBe('{"a" -> 2}');
    expect(calls).toBe(1);
  });
});
