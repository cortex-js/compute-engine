/**
 * CE-3060: a variant of a sum type shadows a library function of the same
 * spelling in the whole program, as a nominal type's constructor does
 * (`types.md`, "A type belongs to the scope of its program"). Before,
 * `program([1])` after `type node2 = program(…) | …` ran the library
 * `Program` and gave `[1]`.
 */
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

const TYPE = 'type node2 = program(stmts: list<integer>) | lit2(v: integer)\n';

function run(source: string, ce = new ComputeEngine()): string {
  return executeEpsil(ce, source).value.toString();
}

describe('A SUM-TYPE VARIANT NAMED LIKE A LIBRARY FUNCTION', () => {
  test('the witness', () => {
    expect(run(TYPE + 'program([1])')).toMatchInlineSnapshot(`"program([1])"`);
  });

  test('a match on the variant', () => {
    expect(
      run(
        TYPE +
          'let p = program([1, 2])\nmatch p { program(ss) => ss; lit2(v) => [v] }'
      )
    ).toMatchInlineSnapshot(`"[1,2]"`);
  });

  test('in a function body declared before the type', () => {
    expect(
      run('function f() { program([2]) }\n' + TYPE + 'f()')
    ).toMatchInlineSnapshot(`"program([2])"`);
  });

  test('a later program on the same engine', () => {
    const ce = new ComputeEngine();
    run(TYPE + '1', ce);
    expect(run('program([3])', ce)).toMatchInlineSnapshot(`"program([3])"`);
  });

  test('the capitalized name still calls the library', () => {
    expect(run(TYPE + 'Program([3])')).toMatchInlineSnapshot(`"[3]"`);
  });

  test('without the type, the spelling calls the library', () => {
    expect(run('program([4])')).toMatchInlineSnapshot(`"[4]"`);
  });
});
