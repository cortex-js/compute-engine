/**
 * CE-3641: a parameter `dictionary<V>` with a numeric `V` accepts a dictionary
 * with a `NaN` or an absent value, as a parameter `record{y: real}` accepts a
 * record with a `NaN` or an absent field. The type `record{y: nan}` of
 * `{y: NaN}` was refused at `dictionary<real>` before the values were read.
 */
import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

describe('A DICTIONARY WITH A NAN OR AN ABSENT VALUE', () => {
  test('the witness', () => {
    expect(run('f(d: dictionary<real>) = 1\nlet L = [1]\nf({y: L[5]})')).toBe(
      '1'
    );
  });

  test('NaN and missing, as at a record parameter', () => {
    expect(run('f(d: dictionary<real>) = 1\nf({y: NaN})')).toBe('1');
    expect(run('f(d: dictionary<real>) = 1\nf({y: missing})')).toBe('1');
    expect(run('g(d: record{y: real}) = 1\ng({y: NaN})')).toBe('1');
    expect(run('f(d: dictionary<real>) = d\nf({y: NaN})')).toBe('{"y" -> NaN}');
    expect(run('f(d: dictionary<real>) = d["y"] + 1\nf({y: missing})')).toBe(
      '"Missing"'
    );
  });

  test('the other values are still checked', () => {
    expect(run('f(d: dictionary<real>) = d["y"]\nf({y: NaN, z: 2})')).toBe(
      'NaN'
    );
    expect(run('f(d: dictionary<real>) = 1\nf({y: NaN, z: "a"})')).toMatch(
      /incompatible-type/
    );
    expect(run('f(d: dictionary<integer>) = 1\nf({y: NaN, z: 2.5})')).toMatch(
      /incompatible-type/
    );
    expect(run('f(d: dictionary<integer<0..9>>) = 1\nf({y: NaN, z: 3})')).toBe(
      '1'
    );
    expect(
      run('f(d: dictionary<integer<0..9>>) = 1\nf({y: NaN, z: 12})')
    ).toMatch(/incompatible-type/);
  });

  test('a value type that is not numeric refuses NaN', () => {
    expect(run('f(d: dictionary<string>) = 1\nf({y: NaN})')).toMatch(
      /incompatible-type/
    );
  });

  test('a variable, an alias, a union, an optional and a nested parameter', () => {
    expect(run('f(d: dictionary<real>) = 1\nlet a = {y: NaN}\nf(a)')).toBe('1');
    expect(
      run('f(d: dictionary<real>) = 1\nlet L = [1]\nlet a = {y: L[5]}\nf(a)')
    ).toBe('1');
    expect(
      run('f(d: dictionary<real>) = 1\nlet a = {y: NaN, z: "s"}\nf(a)')
    ).toMatch(/incompatible-type/);
    expect(
      run('type alias dr = dictionary<real>\nf(d: dr) = 1\nf({y: NaN})')
    ).toBe('1');
    expect(run('f(d: dictionary<real> | string) = 1\nf({y: NaN})')).toBe('1');
    expect(run('f(d: dictionary<real>?) = 1\nf({y: NaN})')).toBe('1');
    expect(run('g(p: record{k: dictionary<real>}) = 1\ng({k: {y: NaN}})')).toBe(
      '1'
    );
  });

  test('a function literal and a value known only when the call runs', () => {
    expect(run('let f = (d: dictionary<real>) => 1\nf({y: NaN})')).toBe('1');
    expect(
      run('h(n: real) = f({y: n})\nf(d: dictionary<real>) = 1\nh(NaN)')
    ).toBe('1');
  });
});
