/**
 * CE-3756: a local with no type annotation that holds a record is accepted
 * at a parameter with a record type when another parameter of the function
 * has no annotation and is read as a collection (`c[k]`). The type of such a
 * local is widened (`record{perm: list<number>, sign: number}`), so the call
 * is admitted because the function checks the fields when it runs. The
 * answer to "does the function check them" is that of the parameter which
 * receives the argument, not of all the parameters together.
 */
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

function errors(source: string): string[] {
  return executeEpsil(new ComputeEngine(), source)
    .diagnostics.filter((d) => d.severity === 'error')
    .map((d) => d.message.map(String).join(' '));
}

const P = 'type alias P = record{perm: list<integer>, sign: integer}\n';
const USE = P + 'function use(f: P, c) { c[f.perm] }\n';

describe('CE-3756: A RECORD LOCAL NEXT TO A PARAMETER WITH NO TYPE', () => {
  test('the witness: the local holds the result of a function', () => {
    const src =
      USE +
      `function fac(A) -> P { {perm: [2, 1], sign: 1} }
function outer(A) {
  let f = fac(A)
  use(f, [1, 0])
}
outer([[4, 3], [6, 3]])`;
    expect(errors(src)).toEqual([]);
    expect(run(src)).toBe('[0,1]');
  });

  test('a record type written in the signatures', () => {
    expect(
      run(`function fac(A) -> record{perm: list<integer>, sign: integer} { {perm: [2, 1], sign: 1} }
function use(f: record{perm: list<integer>, sign: integer}, c) { c[f.perm] }
function outer(A) {
  let f = fac(A)
  use(f, [1, 0])
}
outer(1)`)
    ).toBe('[0,1]');
  });

  test('the local holds a record literal', () => {
    expect(
      run(
        USE +
          `function outer(A) {
  let f = {perm: [2, 1], sign: 1}
  use(f, [1, 0])
}
outer(1)`
      )
    ).toBe('[0,1]');
  });

  test('a variable of the program', () => {
    expect(
      run(
        USE +
          `function fac(A) -> P { {perm: [2, 1], sign: 1} }
let f = fac(1)
use(f, [1, 0])`
      )
    ).toBe('[0,1]');
  });

  test('the parameter with no type comes first', () => {
    expect(
      run(
        P +
          `function get(c, f: P) { c[f.perm] }
function outer(A) {
  let f = {perm: [2, 1], sign: 1}
  get([1, 0], f)
}
outer(1)`
      )
    ).toBe('[0,1]');
  });

  test('a copy of the local with one field changed', () => {
    expect(
      run(
        USE +
          `function outer(A) {
  let f = {perm: [1, 2], sign: -1}
  use({...f, perm: [2, 1]}, [1, 0])
}
outer(1)`
      )
    ).toBe('[0,1]');
  });

  // The annotation of the parameter checks the fields when the call runs.
  test('a field of another type is refused', () => {
    expect(
      run(
        USE +
          `function outer(A) {
  let f = {perm: [2.5, 1], sign: 1}
  use(f, [1, 0])
}
outer(1)`
      )
    ).toMatch(/incompatible-type/);
    expect(
      run(USE + 'let g = {perm: [2, 1], sign: 1.5}\nuse(g, [1, 0])')
    ).toMatch(/incompatible-type/);
  });

  test('a missing field and a field the type does not have are refused', () => {
    for (const init of [
      '{perm: [2, 1], sgn: 1}',
      '{perm: [2, 1], sign: 1, more: 2}',
    ])
      expect(
        errors(
          USE +
            `function outer(A) {
  let f = ${init}
  use(f, [1, 0])
}`
        ).join('\n')
      ).toMatch(/static-type-error expected `P`/);
  });

  // The record parameter has no annotation: the application of the literal
  // does not check its fields, so the local is still refused there.
  test('a record parameter of a host signature with no annotation', () => {
    const ce = new ComputeEngine();
    ce.declare('H', {
      signature: '(integer, record{face: integer, c: integer}) -> integer',
      evaluate: ce.box([
        'Function',
        ['Field', 'x', "'face'"],
        ['Typed', 'k', "'integer'"],
        'x',
      ]),
    });
    const { value } = executeEpsil(ce, 'let a = {face: 1, z: 3}\nH(1, a)');
    expect(value.toString()).toMatch(/incompatible-type/);
  });

  // The record parameter has an annotation and the other has none.
  test('a record parameter of a host signature with an annotation', () => {
    const ce = new ComputeEngine();
    ce.declare('H', {
      signature:
        '(dictionary<integer>, record{face: integer, c: integer}) -> integer',
      evaluate: ce.box([
        'Function',
        ['Field', 'x', "'face'"],
        'k',
        ['Typed', 'x', "'record{face: integer, c: integer}'"],
      ]),
    });
    const ok = executeEpsil(
      ce,
      'let a = {face: 1, c: 3}\nlet k: dictionary<integer> = {z: 1}\nH(k, a)'
    );
    expect(ok.value.toString()).toBe('1');
    const bad = executeEpsil(
      ce,
      'let b = {face: 1, z: 3}\nlet k: dictionary<integer> = {z: 1}\nH(k, b)'
    );
    expect(bad.value.toString()).toMatch(/incompatible-type/);
  });
});
