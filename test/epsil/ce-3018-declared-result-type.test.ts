import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';

//
// CE-3018: the value of a function body is compared with the declared result
// type before the program runs (`declaredResultMismatches` in
// `src/epsil/static-diagnostics.ts`).
//

/** The text at the range of each `incompatible-type` diagnostic. */
function sites(source: string): string[] {
  return checkEpsil(new ComputeEngine(), source)
    .diagnostics.filter((d) => d.code === 'incompatible-type')
    .map((d) => source.slice(d.range[0], d.range[1]));
}

describe('CE-3018 DECLARED RESULT TYPE', () => {
  test.each([
    ['function g() -> integer { "a" }', '"a"'],
    ['g(x: real) -> integer = "a"', '"a"'],
    ['function n() -> list<integer> { (1, 2) }', '(1, 2)'],
    ['function s(x: real) -> string {\n  let y = 2 * x\n  y + 1\n}', 'y + 1'],
    // A function defined in a function body.
    [
      'function out() {\n  function inner() -> integer { "b" }\n  inner\n}',
      '"b"',
    ],
  ])('%s', (source, site) => {
    expect(sites(source)).toEqual([site]);
  });

  test.each([
    // Each branch that cannot fit, at its own site.
    ['function k(x: real) -> integer { if x > 0 { 1 } else { "a" } }', ['"a"']],
    [
      'function k(x: real) -> integer { if x > 0 { 1 } else if x < -1 { 2 } else { "c" } }',
      ['"c"'],
    ],
    [
      'function k(x: real) -> integer { if x > 0 { "a" } else { "b" } }',
      ['"a"', '"b"'],
    ],
    [
      'function k(x: real) -> integer {\n  match x {\n    0 => 1\n    _ => "a"\n  }\n}',
      ['"a"'],
    ],
    [
      'function k(x: real) -> integer {\n  if x > 0 {\n    let y = 2\n    y\n  } else {\n    "a"\n  }\n}',
      ['"a"'],
    ],
  ])('a branch: %s', (source, expected) => {
    expect(sites(source)).toEqual(expected);
  });

  test('the message names the declared result type', () => {
    const [d] = checkEpsil(
      new ComputeEngine(),
      'function g() -> integer { "a" }'
    ).diagnostics;
    expect(d.message[1]).toBe(
      'The value `"a"` of type `string` is not compatible with the declared result type `integer`'
    );
    expect(d.args).toEqual(['integer', 'string']);
  });

  test.each([
    'function ok(x: real) -> real { 2 * x }',
    // An `if` without `else`: its one branch fits.
    'function k(x: real) -> integer { if x > 0 { 1 } }',
    // A branch that is an error is reported where the error is.
    'function k(x: real) -> integer { if x > 0 { 1 } else { error("bad") } }',
    // A type variable is known only at a call.
    'function id<T>(x: T) -> T { x }',
    'function first<T>(xs: list<T>) -> T { xs[1] }',
    // A call with a list argument accepts a broadcast of the result.
    'function f(B: list<integer>) -> integer { 2 * B }',
    // The result of a constructor function is its payload.
    'type point = tuple<x: real, y: real>\nfunction point(a: real) -> point { (a, a) }',
    // A function type in parentheses is the type of the result.
    'function hof() -> ((real) -> real) { (x) => x }',
    // A one-cluster string is a character.
    'function c() -> character { "a" }',
    // A parameter without a type.
    'function u(x) -> integer { x }',
  ])('no diagnostic: %s', (source) => {
    expect(sites(source)).toEqual([]);
  });

  test('the list-for-tuple fixit applies to the result', () => {
    const source =
      'function m(x: real) -> tuple<real, real> {\n  let y = 2 * x\n  [x, y]\n}';
    const [d] = checkEpsil(new ComputeEngine(), source).diagnostics.filter(
      (d) => d.code === 'incompatible-type'
    );
    let fixed = source;
    for (const [start, end, value] of [...(d.fixits ?? [])].sort(
      (a, b) => b[0] - a[0]
    ))
      fixed = fixed.slice(0, start) + value + fixed.slice(end);
    expect(fixed).toBe(
      'function m(x: real) -> tuple<real, real> {\n  let y = 2 * x\n  (x, y)\n}'
    );
  });
});
