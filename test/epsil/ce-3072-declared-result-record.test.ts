/**
 * CE-3072: the declared result of a function is checked against a returned
 * dictionary. A plain dictionary is not a value of a nominal type, so a
 * function declared `-> sp` that returns `{n: k}` gives an
 * `incompatible-type` error at its return. Before, the check let every
 * dictionary pass, and the error appeared at the next function that took
 * an `sp` parameter.
 *
 * A dictionary is a value of a record type when it has the record's keys
 * and each entry conforms to its field; a symbolic entry passes, as a
 * symbolic value does.
 */
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

describe('A DECLARED RESULT CHECKED AGAINST A RETURNED DICTIONARY', () => {
  test('the witness: a plain record for a nominal type', () => {
    expect(
      run(
        'type sp = record{n: integer}\n' +
          'function make(k: integer) -> sp { {n: k} }\nmake(2)'
      )
    ).toMatch(/incompatible-type/);
  });

  test('a field out of its range', () => {
    expect(
      run('function m(k: integer) -> record{n: integer<0..5>} { {n: k} }\nm(9)')
    ).toMatch(/incompatible-type/);
  });

  test('a missing key', () => {
    expect(
      run(
        'function m(k: integer) -> record{n: integer, s: string} { {n: k} }\nm(9)'
      )
    ).toMatch(/incompatible-type/);
  });

  test.each([
    'type sp = record{n: integer}\nfunction sp(k: integer, z: integer) { {n: k + z} }\nfunction make(k: integer) -> sp { sp(k, 0) }\nmake(2).n',
    'function m(k: integer) -> record{n: integer} { {n: k} }\nm(3)',
    'function m(k) -> record{n: integer} { {n: k} }\nm(x)',
    'function m(k: integer) -> dictionary<integer> { {n: k, m: 2} }\nm(1)',
    'function m(k: integer) -> record{n: integer<0..5>} { {n: k} }\nm(3)',
    'function m(k: integer) -> record{n: integer, s: string?} { {n: k} }\nm(3)',
    'type sp = record{n: integer}\nfunction m(k: integer) -> sp | record{n: integer} { {n: k} }\nm(3)',
    'type alias pr = record{a: real}\nfunction g(x: real) -> pr { {a: x / 0 * 0} }\ng(1)',
  ])('passes: %j', (source) => {
    expect(run(source)).not.toMatch(/Error/);
  });
});
