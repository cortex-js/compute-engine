/**
 * CE-3062: the constructor function of a nominal record type whose definition
 * has a function-typed field tags its payload. A function value in the
 * payload is judged as an argument of that type is: admitted unless its
 * arity or its result type refutes the field. Before, `x => 2 * x` (of type
 * `(x: unknown) -> number`) was neither a subtype of `(integer) -> real` nor
 * disjoint from it, so the constructor stayed inert and every field read of
 * the value stayed unevaluated.
 */
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

const TYPE =
  'type ch = record{f: (integer) -> real, k: integer}\n' +
  'function ch(f, k: integer) { {f: f, k: k} }\n';

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

describe('A NOMINAL RECORD WITH A FUNCTION-TYPED FIELD', () => {
  test('the witness', () => {
    expect(
      run(TYPE + 'let c = ch(x => 2 * x, 3)\n(type(c), c.k, c.f)')
    ).toMatchInlineSnapshot(`"(TypeFrom("ch"), 3, (x) => 2x)"`);
  });

  test('the function field can be called', () => {
    expect(
      run(TYPE + 'let c = ch(x => 2 * x, 3)\nc.f(4) + c.k')
    ).toMatchInlineSnapshot(`"11"`);
  });

  test('a function literal with a parameter named as one of the constructor', () => {
    expect(run(TYPE + 'ch(k => 2 * k, 3).f(5)')).toBe('10');
  });

  test('a library function as the field', () => {
    expect(run(TYPE + 'ch(sin, 3).k')).toMatchInlineSnapshot(`"3"`);
  });

  test('a function of the wrong arity is refused', () => {
    expect(run(TYPE + 'ch((x, y) => x, 3)')).toMatch(/incompatible-type/);
  });

  test('a function with a result of the wrong type is refused', () => {
    expect(run(TYPE + 'ch(x => "a", 3)')).toMatch(/incompatible-type/);
  });

  test('a function with an effect that the field does not state is refused', () => {
    expect(run(TYPE + 'ch(k => k + random(), 3)')).toMatch(/incompatible-type/);
    expect(
      run(
        'type rt = record{f: (integer) random -> real, k: integer}\n' +
          'function rt(f, k: integer) { {f: f, k: k} }\n' +
          'rt(k => k + random(), 3).k'
      )
    ).toBe('3');
  });

  test('a record with no function field, unchanged', () => {
    expect(
      run(
        'type cg = record{g: real, k: integer}\n' +
          'function cg(g, k: integer) { {g: g, k: k} }\n' +
          'cg(1.5, 3).k'
      )
    ).toMatchInlineSnapshot(`"3"`);
  });
});
