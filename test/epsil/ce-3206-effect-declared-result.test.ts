/**
 * CE-3206: a function that states an effect or a type parameter checks the
 * value of its body against its declared result type, as a function that
 * states neither does. The parser puts the full signature on the body of
 * such a function (`(k: unknown) scope -> integer`), and the value of the
 * body is judged against the result of that signature
 * (`ascribedValueType()`), at run time and in the static check.
 */
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { checkEpsil } from '../../src/epsil/check-epsil';

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

/** The text at the range of each `incompatible-type` diagnostic. */
function sites(source: string): string[] {
  return checkEpsil(new ComputeEngine(), source)
    .diagnostics.filter((d) => d.code === 'incompatible-type')
    .map((d) => source.slice(d.range[0], d.range[1]));
}

describe('CE-3206 THE DECLARED RESULT OF A FUNCTION WITH AN EFFECT', () => {
  test.each([
    'function m(k) scope -> integer { if k > 0 { "a" } else { 1 } }\nm(2)',
    'function m(k) any -> integer { "a" }\nm(2)',
    'function m(k) random -> integer { "a" }\nm(2)',
    'function m<T>(x: T) -> integer { "a" }\nm(2)',
    'function m(k) pure -> integer { "a" }\nm(2)',
  ])('the value is an error: %j', (source) => {
    expect(run(source)).toBe(
      'Error(ErrorCode("incompatible-type", "integer", "string"), "a")'
    );
    expect(sites(source)).toEqual(['"a"']);
  });

  test('a plain record for a nominal type', () => {
    expect(
      run(
        'type sp = record{n: integer}\n' +
          'function make(k: integer) scope -> sp { {n: k} }\nmake(2)'
      )
    ).toMatch(/incompatible-type/);
  });

  test('a body that ends in an assignment', () => {
    expect(
      run('let z = 0\nfunction g(x) scope -> integer { z = 2 }\ng(1)')
    ).toBe(
      'Error(ErrorCode("incompatible-type", "integer", "nothing"), Assign(z, 2))'
    );
  });

  test.each([
    ['function g(x) scope -> integer { 2 }\ng(1)', '2'],
    ['function g(x) scope { "a" }\ng(1)', '"a"'],
    ['function g<T>(x: T) -> T { x }\ng("a")', '"a"'],
    ['function g<T>(x: T) scope -> T { x }\ng("a")', '"a"'],
    [
      'function f(B: list<integer>) scope -> integer { 2 * B }\nf([1, 2])',
      '[2,4]',
    ],
    ['function g(x) scope -> ((real) -> real) { (y) => y }\ng(2)(3)', '3'],
    [
      'type alias F = (real) -> real\nfunction g() scope -> F { (x) => x }\ng()(2)',
      '2',
    ],
    ['let z = 0\nfunction g(x) scope -> integer? { z = 2 }\ng(1)', '"Nothing"'],
    // An ungrouped arrow written as the result, with no effect, is not
    // judged: the function returns a closure.
    [
      'function mk(n: integer) -> (number) -> number { (x) => x + n }\nmk(2)(3)',
      '5',
    ],
  ])('passes: %j', (source, value) => {
    expect(run(source)).toBe(value);
    expect(sites(source)).toEqual([]);
  });

  test('an ungrouped arrow with an effect is the signature of the function', () => {
    // `docs/EFFECTS-MODEL.md`, "Encoding rulings": a returned function with
    // an effect is written grouped.
    const ungrouped =
      'function mk(n: real) -> (real) random -> real { (x) => x + n }\nmk(1)';
    // The static check reports the closure. At run time a function value is
    // not judged (`ascriptionViolation` judges only a concrete value).
    expect(sites(ungrouped)).toEqual(['(x) => x + n']);
    const grouped =
      'function mk(n: real) -> ((real) random -> real) { (x) => x + n }\nmk(1)(2)';
    expect(run(grouped)).toBe('3');
    expect(sites(grouped)).toEqual([]);
  });

  test('a returned function of the wrong kind', () => {
    const source = 'function g(x) scope -> ((real) -> real) { 3 }\ng(2)';
    expect(run(source)).toMatch(/incompatible-type/);
    expect(sites(source)).toEqual(['3']);
  });
});
