/**
 * CE-3475: a parameter `dictionary<V>` refuses a dictionary that holds a value
 * that is not a `V`. The type `record{x: integer, y: real}` of
 * `{x: 1, y: 2.5}` overlaps `dictionary<integer>`, so the call was admitted
 * on the types alone and gave `2.5` where the type of the function promises
 * an integer. The entries are now read, as the fields of a record are.
 */
import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

const F = 'f(d: dictionary<integer>) = d["y"]\n';

describe('A DICTIONARY WITH A VALUE THAT IS NOT OF THE VALUE TYPE', () => {
  test('the witness', () => {
    expect(run('f(d: dictionary<integer>) = d["y"]\nf({x: 1, y: 2.5})')).toBe(
      'Error(ErrorCode("incompatible-type", "dictionary<integer>", "record{x: integer, y: real}"), {"x" -> 1, "y" -> 2.5})'
    );
  });

  test('a variable that holds the dictionary, and a copy of it', () => {
    expect(run(F + 'let a = {x: 1, y: 2.5}\nf(a)')).toMatch(
      /incompatible-type/
    );
    expect(run(F + 'let a = {x: 1, y: 2.5}\nf({...a, x: 2})')).toMatch(
      /incompatible-type/
    );
  });

  test('an argument whose value is known only when the call runs', () => {
    expect(run('g(n: real) = f({y: n})\n' + F + 'g(2.5)')).toMatch(
      /incompatible-type/
    );
    expect(run('g(n: real) = f({y: n})\n' + F + 'g(2)')).toBe('2');
  });

  test('a value type with a range, a list value and a nested field', () => {
    expect(run('f(d: dictionary<integer<0..9>>) = d["y"]\nf({y: 12})')).toMatch(
      /incompatible-type/
    );
    expect(run('f(d: dictionary<integer<0..9>>) = d["y"]\nf({y: 3})')).toBe(
      '3'
    );
    expect(
      run('f(d: dictionary<list<integer>>) = d["y"]\nf({y: [1.5]})')
    ).toMatch(/incompatible-type/);
    expect(
      run('g(p: record{k: dictionary<integer>}) = p.k["y"]\ng({k: {y: 1.5}})')
    ).toMatch(/incompatible-type/);
  });

  test('a union parameter refuses it only when each arm does', () => {
    expect(
      run('f(d: dictionary<integer> | string) = 1\nf({x: 1, y: 2.5})')
    ).toMatch(/incompatible-type/);
    expect(
      run('f(d: dictionary<integer> | dictionary<real>) = 1\nf({x: 1, y: 2.5})')
    ).toBe('1');
    expect(run('f(d: dictionary<integer | string>) = 1\nf({y: 2.5})')).toMatch(
      /incompatible-type/
    );
  });

  test('an alias, an optional parameter and a nested dictionary', () => {
    expect(
      run('type alias di = dictionary<integer>\nf(d: di) = d["y"]\nf({y: 2.5})')
    ).toMatch(/incompatible-type/);
    expect(run('f(d: dictionary<integer>?) = 1\nf({y: 2.5})')).toMatch(
      /incompatible-type/
    );
    expect(
      run('f(d: dictionary<dictionary<integer>>) = 1\nf({a: {b: 1.5}})')
    ).toMatch(/incompatible-type/);
  });

  test('an entry that is a variable is judged by its value', () => {
    expect(run(F + 'let v = 2.5\nf({y: v})')).toMatch(/incompatible-type/);
    expect(run(F + 'let w = 2\nh() = f({y: w})\nw = 2.5\nh()')).toMatch(
      /incompatible-type/
    );
    expect(run(F + 'let w = 2.5\nh() = f({y: w})\nw = 2\nh()')).toBe('2');
  });

  test('a dictionary whose values are of the value type is accepted', () => {
    expect(run(F + 'f({x: 1, y: 2})')).toBe('2');
    expect(run(F + 'f({x: 1, y: 5/1})')).toBe('5');
    expect(run(F + 'let a = {x: 1, y: 2}\nf({...a, x: 2})')).toBe('2');
    expect(run('f(d: dictionary<real>) = d["y"]\nf({x: 1, y: 2.5})')).toBe(
      '2.5'
    );
  });
});
