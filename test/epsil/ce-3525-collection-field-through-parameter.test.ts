/**
 * CE-3525: the constructor of an object type, and a function of the host,
 * refuse a value that is not a collection at a parameter of collection kinds,
 * and a tuple or a list of another length than the type states, also when the
 * value comes through a parameter with no declared type. Such a parameter was
 * exempt from the check of the call, so `g(b) = t(c: b)` built an object with
 * the number `5` in a field declared `list<number>`. The elements are not
 * read: `[1.5]` is accepted at `list<integer>`, as it is when written in the
 * call.
 */
import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

function run(source: string, ce = new ComputeEngine()): string {
  return executeEpsil(ce, source).value.toString();
}

let calls = 0;
function withHost(signature: string): ComputeEngine {
  const ce = new ComputeEngine();
  calls = 0;
  ce.declare('h', {
    signature,
    evaluate: (_ops, { engine }) => {
      calls += 1;
      return engine.string('called');
    },
  });
  return ce;
}

const T = 'type t = object{c: list<number>}\ng(b) = t(c: b)\n';
const TT = 'type t = object{c: tuple<number, number>}\ng(b) = t(c: b)\n';

describe('A COLLECTION FIELD THAT GETS ITS VALUE THROUGH A PARAMETER', () => {
  test('the witness', () => {
    expect(
      run('type t = object{c: list<number>}\ng(b) = t(c: b)\ng(5).c')
    ).toBe('Error(ErrorCode("incompatible-type", "list<number>", "5"), 5)');
  });

  test('a tuple of another length', () => {
    expect(run(TT + 'g((1, 2, 3)).c')).toBe(
      'Error(ErrorCode("incompatible-type", "tuple<number, number>", "tuple<integer, integer, integer>"), (1, 2, 3))'
    );
    expect(run(TT + 'g((1, 2)).c')).toBe('(1, 2)');
  });

  test('a list of another length than the type states', () => {
    expect(
      run('type t = object{c: list<number^3>}\ng(b) = t(c: b)\ng([1, 2]).c')
    ).toMatch(/incompatible-type/);
    expect(
      run('type t = object{c: matrix<2x2>}\ng(b) = t(c: b)\ng([[1, 2]]).c')
    ).toMatch(/incompatible-type/);
    expect(
      run('type t = object{c: list<number^3>}\ng(b) = t(c: b)\ng([1, 2, 3]).c')
    ).toBe('[1,2,3]');
  });

  test('a string, a dictionary and a set field', () => {
    expect(run(T + 'g("ab").c')).toMatch(/incompatible-type/);
    expect(run(T + 'g(true).c')).toMatch(/incompatible-type/);
    expect(run(T + 'g({x: 1}).c')).toMatch(/incompatible-type/);
    expect(run(T + 'g((1, 2)).c')).toMatch(/incompatible-type/);
    expect(
      run('type t = object{c: set<number>}\ng(b) = t(c: b)\ng(5).c')
    ).toMatch(/incompatible-type/);
  });

  test('a list is accepted, and its elements are not read', () => {
    expect(run(T + 'g([1, 2]).c')).toBe('[1,2]');
    expect(run(T + 'g([]).c')).toBe('[]');
    expect(run(T + 'g(1..3).c')).toBe('[1,2,3]');
    expect(
      run('type t = object{c: list<integer>}\ng(b) = t(c: b)\ng([1.5]).c')
    ).toBe('[1.5]');
  });

  test('a function of the host does not run with the wrong value', () => {
    let ce = withHost('(list<number>) -> string');
    expect(run('g(b) = h(b)\ng(5)', ce)).toMatch(/incompatible-type/);
    expect(calls).toBe(0);
    expect(run('g(b) = h(b)\ng([1])', ce)).toBe('"called"');
    expect(calls).toBe(1);

    ce = withHost('(tuple<number, number>) -> string');
    expect(run('g(b) = h(b)\ng((1, 2, 3))', ce)).toMatch(/incompatible-type/);
    expect(calls).toBe(0);
    expect(run('g(b) = h(b)\ng((1, 2))', ce)).toBe('"called"');
  });

  test('a union accepts a value that one arm accepts', () => {
    let ce = withHost('(list<number> | number) -> string');
    expect(run('g(b) = h(b)\ng(5)', ce)).toBe('"called"');
    ce = withHost('(list<number^3> | list<number^2>) -> string');
    expect(run('g(b) = h(b)\ng([1, 2, 3])', ce)).toBe('"called"');
    expect(run('g(b) = h(b)\ng([1])', ce)).toMatch(/incompatible-type/);
  });

  test('each arm of a union is judged by its kind and its length', () => {
    const U =
      'type t = object{c: list<number^3> | tuple<number, number>}\n' +
      'g(b) = t(c: b)\n';
    expect(run(U + 'g([1, 2]).c')).toMatch(/incompatible-type/);
    expect(run(U + 'g([1]).c')).toMatch(/incompatible-type/);
    expect(run(U + 'g([1, 2, 3]).c')).toBe('[1,2,3]');
    expect(run(U + 'g((1, 2)).c')).toBe('(1, 2)');
  });

  test('the rows of a matrix have the length that the type states', () => {
    const M = 'type t = object{c: matrix<2x2>}\ng(b) = t(c: b)\n';
    expect(run(M + 'g([[1, 2, 3], [4, 5, 6]]).c')).toMatch(/incompatible-type/);
    expect(run(M + 'g([[1, 2], [3]]).c')).toMatch(/incompatible-type/);
    expect(run(M + 'g([1, 2]).c')).toMatch(/incompatible-type/);
    expect(run(M + 'g([[1, 2], 3]).c')).toMatch(/incompatible-type/);
    expect(run(M + 'g([[1, 2], [3, 4]]).c')).toBe('[[1,2],[3,4]]');
  });

  test('CE-3687 checks the rank even when the outer length matches', () => {
    const V = 'type t = object{c: vector<2>}\ng(b) = t(c: b)\n';
    const M = 'type t = object{c: matrix<2x2>}\ng(b) = t(c: b)\n';
    expect(run(V + 'g([[1,2],[3,4]]).c')).toMatch(/incompatible-type/);
    expect(run(M + 'g([Pi,Pi]).c')).toMatch(/incompatible-type/);
    expect(run(M + 'g([true,false]).c')).toMatch(/incompatible-type/);
    expect(run(M + 'g([[[1],2],[3,4]]).c')).toMatch(/incompatible-type/);
    expect(run(V + 'g([Pi,Pi]).c')).toBe('[pi,pi]');
    const ce = withHost('(vector<2>) -> string');
    expect(run('g(b) = h(b)\ng([[1,2],[3,4]])', ce)).toMatch(/incompatible-type/);
    expect(calls).toBe(0);
  });

  test('Nothing is not a collection', () => {
    const ce = withHost('(list<number>) -> string');
    expect(run('let z = Nothing\nh(z)', ce)).toMatch(/incompatible-type/);
    expect(calls).toBe(0);
  });

  test('a symbol with no value is not refused', () => {
    const ce = withHost('(list<number>) -> string');
    expect(run('g(b) = h(b)\ng(x)', ce)).toBe('"called"');
  });
});
