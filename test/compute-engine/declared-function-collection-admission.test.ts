import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

// A declared function admits a collection symbol with no value only when the
// type of the symbol shares a value with the parameter. A declared scalar
// parameter is strict: it refuses every list. A symbol whose type shares no
// value with the parameter is refused when the call is boxed, as a string
// symbol is.

describe('a declared function refuses a valueless collection symbol that cannot fit', () => {
  const ce = new ComputeEngine();
  ce.declare('h', '(list<integer>) -> integer');
  ce.declare('f', '(matrix<2x2>) -> integer');
  ce.declare('g', '(integer) -> integer');
  ce.declare('S', 'list<string>');
  ce.declare('B', 'list<boolean>');
  ce.declare('N', 'list<integer>');
  ce.declare('M', 'matrix<integer^(2x2)>');
  ce.declare('X', 'list');

  const valid = (fn: string, arg: string) => ce.box([fn, arg]).isValid;

  test('a scalar parameter refuses a list whose elements cannot fit', () => {
    expect(valid('g', 'S')).toBe(false);
    expect(valid('g', 'B')).toBe(false);
  });

  test('a scalar parameter refuses a list whose elements can fit', () => {
    // A declared scalar parameter is strict: it does not map over a list.
    expect(valid('g', 'N')).toBe(false);
    expect(valid('g', 'M')).toBe(false);
    expect(valid('g', 'X')).toBe(false);
  });

  test('a matrix parameter refuses a list that cannot be a 2×2 matrix', () => {
    expect(valid('f', 'S')).toBe(false);
    expect(valid('f', 'N')).toBe(false);
    expect(valid('f', 'M')).toBe(true);
    expect(valid('f', 'X')).toBe(true);
  });

  test('a list parameter admits a list that shares the empty list with it', () => {
    // The empty list is a value of both `list<string>` and `list<integer>`.
    expect(valid('h', 'S')).toBe(true);
    expect(valid('h', 'N')).toBe(true);
  });

  test('a literal list is refused, for a function with a body', () => {
    const ce = new ComputeEngine();
    ce.declare('g', '(integer) -> integer');
    ce.assign('g', ce.box(['Function', 'n', 'n']));
    expect(ce.box(['g', ['List', { str: 'a' }]]).isValid).toBe(false);
  });
});

// CE-1839: a function that is declared with a signature and has no body is
// never applied, so no application reports the elements of a list that it
// holds. Such a list is refused when the call is boxed, when none of its
// elements can fit the parameter.
describe('a declared function with no body refuses a held list that cannot fit', () => {
  const ce = new ComputeEngine();
  ce.declare('g', '(integer) -> integer');
  ce.declare('k', '(real, string) -> real');
  ce.declare('h', '(tuple<real, real>, string) -> real');
  ce.declare('r', 'real');
  ce.assign('held', ['List', 1, 2]);

  const str = (s: string) => ({ str: s });

  test('a list of numbers at a `string` parameter is `incompatible-type`', () => {
    expect(ce.box(['k', 1, ['List', 1, 2]]).toString()).toBe(
      'k(1, Error(ErrorCode("incompatible-type", "string", "vector<integer^2>"), [1,2]))'
    );
    expect(ce.box(['k', 1, ['List', 1, 2]]).type.toString()).toBe('error');
    // A point parameter beside the scalar parameter (the witness of CE-1745
    // for a function).
    expect(ce.box(['h', ['Tuple', 1, 0], ['List', 1, 2]]).toString()).toBe(
      'h((1, 0), Error(ErrorCode("incompatible-type", "string", "vector<integer^2>"), [1,2]))'
    );
    expect(ce.box(['g', ['List', str('a')]]).isValid).toBe(false);
    expect(ce.box(['k', ['List', str('a')], str('b')]).isValid).toBe(false);
  });

  test('a nested list and a list of typed symbols are refused', () => {
    expect(ce.box(['k', 1, ['List', ['List', 1], ['List', 2]]]).isValid).toBe(
      false
    );
    expect(ce.box(['k', 1, ['List', 'r']]).isValid).toBe(false);
  });

  test('a symbol that holds a list is refused', () => {
    expect(ce.box(['k', 1, 'held']).isValid).toBe(false);
    expect(ce.box(['k', 1, ['List', 'held']]).isValid).toBe(false);
  });

  test('`NaN` and `Missing` elements fit a numeric parameter', () => {
    expect(ce.box(['k', 'NaN', str('a')]).isValid).toBe(true);
    expect(ce.box(['k', ['List', 'NaN'], str('a')]).isValid).toBe(false);
    expect(ce.box(['k', ['List', 'Missing'], str('a')]).isValid).toBe(false);
    expect(ce.box(['k', 1, ['List', 'NaN']]).isValid).toBe(false);
  });

  test('a list whose elements can fit is refused', () => {
    expect(ce.box(['k', 1, ['List', str('a'), str('b')]]).type.toString()).toBe(
      'error'
    );
    expect(ce.box(['k', ['List', 1, 2], str('a')]).isValid).toBe(false);
  });

  test('a list with one element that can fit is refused', () => {
    expect(ce.box(['k', 1, ['List', str('a'), 2]]).isValid).toBe(false);
    expect(ce.box(['k', 1, ['List', ['List', 1], ['List', str('a')]]]).isValid)
      .toBe(false);
  });

  test('a list of elements with no declared type is refused', () => {
    expect(ce.box(['k', 1, ['List', 'v']]).isValid).toBe(false);
    expect(ce.box(['k', 1, ['List', ['List', 'w']]]).isValid).toBe(false);
  });

  test('the empty list and a lazy view are refused', () => {
    expect(ce.box(['k', 1, ['List']]).isValid).toBe(false);
    expect(ce.box(['k', 1, ['Range', 1, 3]]).isValid).toBe(false);
  });

  test('the call is refused also after the function receives a body', () => {
    const ce = new ComputeEngine();
    ce.declare('k', '(real, string) -> real');
    const call = ce.box(['k', 1, ['List', 1, 2]]);
    ce.assign('k', ce.box(['Function', 'a', 'a', 's']));
    expect(call.isValid).toBe(false);
    // A call that is boxed after the assignment is refused too.
    expect(ce.box(['k', 1, ['List', 1, 2]]).isValid).toBe(false);
  });
});

describe('the same on the Epsil route', () => {
  const staticErrors = (source: string) => {
    const ce = new ComputeEngine();
    ce.declare('k', '(real, string) -> real');
    return executeEpsil(ce, source).diagnostics.filter(
      (d) => d.message[0] === 'static-type-error'
    );
  };

  test('a call of a function that the host declares with no body reports the list', () => {
    expect(staticErrors('k(1, [1, 2])')).toHaveLength(1);
    expect(staticErrors('k(1, ["a", "b"])')).toHaveLength(1);
  });

  test('a variable or a parameter that receives its function when the program runs reports the list', () => {
    const wholeList =
      'Error(ErrorCode("incompatible-type", "string", "vector<integer^2>"), [1,2])';
    expect(
      executeEpsil(
        new ComputeEngine(),
        `let k: (real, string) -> real
if (1 > 0) { k = (a, s) => 7 }
k(1, [1, 2])`
      ).value!.toString()
    ).toBe(wholeList);
    // The body of `ap` has a static type error, so the call is not applied.
    expect(
      executeEpsil(
        new ComputeEngine(),
        `function ap(k: (real, string) -> real) { k(1, [1, 2]) }
ap((a, s) => 7)`
      ).value!.toString()
    ).toBe('ap((a, s) => 7)');
  });

  test('a function with a body reports the list', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      `function k(a: real, s: string) { s }
k(1, [1, 2])`
    );
    expect(r.value!.toString()).toBe(
      'Error(ErrorCode("incompatible-type", "string", "vector<integer^2>"), [1,2])'
    );
  });
});
