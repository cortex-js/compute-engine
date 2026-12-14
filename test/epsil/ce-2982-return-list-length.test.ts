import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-2982: the value of a call is checked against the declared result type,
// and a list is checked against the length of a list type of that result.
// A one-element list returned under `-> integer | list<integer^2>` is an
// `incompatible-type` error. Before, the elements were checked against the
// element type only, and `[1]` passed.
//

function value(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

describe('CE-2982: a returned list is checked against the declared length', () => {
  test('a list of another length under a union result is an error', () => {
    expect(
      value(`function bad(x: real) -> integer | list<integer^2> {
  if x > 0 { [1] } else { 0 }
}
bad(2)`)
    ).toBe(
      `Error(ErrorCode("incompatible-type", "integer | vector<integer^2>", "vector<integer^1>"), [1])`
    );
  });

  test('both members of the union stay valid', () => {
    expect(
      value(`function ok(x: real) -> integer | list<integer^2> {
  if x > 0 { [1, 2] } else { 0 }
}
[ok(2), ok(-1)]`)
    ).toBe(`[[1,2],0]`);
  });

  test('a longer list is an error', () => {
    expect(
      value(`function f(x: real) -> list<integer^2> { [1, 2, 3] }
f(2)`)
    ).toBe(
      `Error(ErrorCode("incompatible-type", "vector<integer^2>", "vector<integer^3>"), [1,2,3])`
    );
  });

  test('a list of scalars is checked when the call receives a list', () => {
    expect(
      value(`function f(x: list<real>) -> list<integer^2> { [1] }
f([1, 2])`)
    ).toBe(
      `Error(ErrorCode("incompatible-type", "vector<integer^2>", "vector<integer^1>"), [1])`
    );
  });

  test('a matrix is checked by its rows', () => {
    expect(
      value(`function f(x: real) -> matrix<integer^(2x2)> { [[1, 2], [3, 4]] }
f(2)`)
    ).toBe(`[[1,2],[3,4]]`);
    expect(
      value(`function f(x: real) -> matrix<integer^(2x2)> {
  [[1, 2], [3, 4], [5, 6]]
}
f(2)`)
    ).toBe(
      `Error(ErrorCode("incompatible-type", "matrix<integer^(2x2)>", "matrix<integer^(3x2)>"), [[1,2],[3,4],[5,6]])`
    );
  });

  test('the rows of a matrix of open lengths have one length', () => {
    expect(
      value(`function f(x: real) -> matrix<integer> { [[1, 4], [2, 3], [5, 6]] }
f(2)`)
    ).toBe(`[[1,4],[2,3],[5,6]]`);
    expect(
      value(`function f(x: real) -> matrix<integer> { [[1], [2, 3]] }
f(2)`)
    ).toBe(
      `Error(ErrorCode("incompatible-type", "matrix<integer>", "list<vector<integer^1> | vector<integer^2>>"), [[1],[2,3]])`
    );
    expect(
      value(`function f(x: real) -> tensor<integer> { [[1], [2, 3]] }
f(2)`)
    ).toBe(
      `Error(ErrorCode("incompatible-type", "tensor<integer>", "list<vector<integer^1> | vector<integer^2>>"), [[1],[2,3]])`
    );
  });

  test('a numeric approximation of a tensor of unknown rank passes', () => {
    expect(
      value(`function f(x: real) -> tensor<rational> { [[x / 3, x], [x, x]] }
N(f(2))`)
    ).toBe(`[[0.666666666666666666667,2],[2,2]]`);
  });

  test('the elements of a list are checked against one member of the union', () => {
    expect(
      value(`function f(x: real) -> list<integer> | list<string> { [1, "a"] }
f(2)`)
    ).toBe(
      `Error(ErrorCode("incompatible-type", "list<integer> | list<string>", "list<integer | string>"), [1,"a"])`
    );
  });

  test('an empty list is not a value of a scalar result', () => {
    expect(
      value(`function f(x: real) -> integer { [] }
f(2)`)
    ).toBe(
      `Error(ErrorCode("incompatible-type", "integer", "list<never>"), [])`
    );
  });

  test('a numeric approximation of a list of the declared length passes', () => {
    expect(
      value(`function f(x: real) -> list<rational^2> { [x / 3, x] }
N(f(2))`)
    ).toBe(`[0.666666666666666666667,2]`);
  });
});
