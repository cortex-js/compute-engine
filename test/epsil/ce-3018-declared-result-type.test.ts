import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';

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

  // CE-3339: `NaN` is accepted as a result where a parameter of the declared
  // type accepts it, as the run time accepts it.
  test.each([
    ['g(x) -> real = NaN\ng(1)', 'NaN'],
    [
      'function g(x) -> real { if x > 0 { x } else { NaN } }\n(g(1), g(-1))',
      '(1, NaN)',
    ],
    ['g(x) -> integer = NaN\ng(1)', 'NaN'],
    ['g(x) -> complex = NaN\ng(1)', 'NaN'],
    ['g(x) -> real<0..5> = NaN\ng(1)', 'NaN'],
    ['g(x) -> real | string = NaN\ng(1)', 'NaN'],
    ['g(x) -> real = [1, 2][5]\ng(1)', 'NaN'],
    ['g(x) -> record{a: real} = {a: NaN}\ng(1)', '{"a" -> NaN}'],
    // The other component is a subtype of the declared type, or overlaps it.
    ['g(x: real) -> tuple<real, real> = (NaN, x)\ng(1)', '(NaN, 1)'],
    ['g(x: real) -> tuple<real, real> = (NaN, sqrt(x))\ng(4)', '(NaN, 2)'],
    // A union, a list or a nested record in a component.
    ['g(x) -> record{a: real | string} = {a: NaN}\ng(1)', '{"a" -> NaN}'],
    ['g(x) -> record{a: list<real>} = {a: [1, NaN]}\ng(1)', '{"a" -> [1,NaN]}'],
    ['g(x) -> dictionary<real> = {a: NaN}\ng(1)', '{"a" -> NaN}'],
    ['g(x) -> set<real> = set(1, NaN)\ng(1)', 'Set(1, NaN)'],
    // A parameter that cannot hold a list, so the result is no broadcast.
    ['g(x: real) -> list<real> = [1, NaN]\ng(1)', '[1,NaN]'],
    ['g(x: real) -> vector<real^2> = [1, NaN]\ng(1)', '[1,NaN]'],
    [
      'g(x: real) -> matrix<real> = [[1, NaN], [2, 3]]\ng(1)',
      '[[1,NaN],[2,3]]',
    ],
    ['g(x: real) -> collection<real> = [1, NaN]\ng(1)', '[1,NaN]'],
    // A member of the union is an alias of a union.
    [
      'type alias num = real | string\ng(x) -> num | boolean = NaN\ng(1)',
      'NaN',
    ],
    [
      'type alias opt = list<real> | string\ng(x: real) -> opt | boolean = [1, NaN]\ng(1)',
      '[1,NaN]',
    ],
    ['g(x: real) -> tuple<imaginary, real> = (NaN, 1)\ng(1)', '(NaN, 1)'],
    // Two aliases that name each other, with no collection between them.
    [
      'type alias a = list<real> | type b\ntype alias b = string | a\ng(x: real) -> a = [1, NaN]\ng(1)',
      '[1,NaN]',
    ],
    // The union names the string literal itself.
    [
      'g(x: real) -> tuple<real, character | "none"> = (NaN, "none")\ng(1)',
      '(NaN, "none")',
    ],
  ])('a NaN result: %s', (source, expected) => {
    expect(checkEpsil(new ComputeEngine(), source).diagnostics).toEqual([]);
    const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
    expect(diagnostics).toEqual([]);
    expect(value.toString()).toBe(expected);
  });

  test.each([
    // No number is a value of the declared type.
    ['g(x) -> string = NaN', ['NaN']],
    ['g(x) -> list<real> = NaN', ['NaN']],
    // A component other than the `NaN` does not fit.
    ['g(x) -> record{a: real, b: string} = {a: NaN, b: 5}', ['{a: NaN, b: 5}']],
    ['g(x: real) -> list<real> = [1, "a", NaN]', ['[1, "a", NaN]']],
    // The length of the list is not the declared length.
    ['g(x: real) -> vector<real^3> = [1, NaN]', ['[1, NaN]']],
    // A string literal in a result is not read as a character.
    ['g(x: real) -> tuple<real, character> = (NaN, "a")', ['(NaN, "a")']],
    ['g(x: real) -> list<real | character> = [NaN, "a"]', ['[NaN, "a"]']],
    // Two aliases that name each other, with no collection between them.
    [
      'type alias a = real | type b\ntype alias b = string | a\nlet y: a = [1, 2]',
      ['let y: a = [1, 2]'],
    ],
    // Only the constructor makes a value of a nominal type.
    ['type meters = real\ng(x) -> meters = NaN', ['NaN']],
    // An infinity is not a `NaN`.
    ['g(x) -> real = Infinity', ['Infinity']],
    // The run time refuses a `NaN` at a declared variable.
    ['let y: real = NaN', ['let y: real = NaN']],
  ])('a mismatch next to the NaN rule: %s', (source, expected) => {
    expect(sites(source)).toEqual(expected);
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
