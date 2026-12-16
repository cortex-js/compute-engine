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
