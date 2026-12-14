import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-2997: in a call that received a list, a list conforms to the declared
// result when it is the broadcast of that result: one result for each
// element of a list of an argument. A list of another length is not a
// broadcast, so it is checked against the declared result as in any other
// call.
//

function value(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

describe('CE-2997: a broadcast has the length of a list of an argument', () => {
  test('a list of pairs of another length is an error', () => {
    expect(
      value(`function f(x: list<real>) -> list<integer^2> { [[1, 2]] }
f([1, 2])`)
    ).toBe(
      `Error(ErrorCode("incompatible-type", "vector<integer^2>", "matrix<integer^(1x2)>"), [[1,2]])`
    );
  });

  test('an empty list is an error when the argument is not empty', () => {
    expect(
      value(`function g(x: list<real>) -> list<integer^2> { [] }
g([1, 2])`)
    ).toBe(
      `Error(ErrorCode("incompatible-type", "vector<integer^2>", "list<never>"), [])`
    );
    expect(
      value(`function g(x: list<real>) -> list<integer^2> { [] }
g([])`)
    ).toBe(`[]`);
  });

  test('a list of the length of the argument is a broadcast', () => {
    expect(
      value(`function f(x: list<real>) -> list<integer^2> { [[1, 2], [3, 4]] }
f([1, 2])`)
    ).toBe(`[[1,2],[3,4]]`);
  });

  test('a broadcast over a list argument, its rows, and an empty list', () => {
    const ce = new ComputeEngine();
    ce.declare('h', '(list) -> number');
    ce.assign('h', ce.parse('t \\mapsto 2t'));
    expect(
      ce
        .box(['h', ['List', 1, 2, 3]])
        .evaluate()
        .toString()
    ).toBe('[2,4,6]');
    expect(
      ce
        .box(['h', ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]]])
        .evaluate()
        .toString()
    ).toBe('[[2,4,6],[8,10,12]]');
    expect(
      ce
        .box(['h', ['List']])
        .evaluate()
        .toString()
    ).toBe('[]');
    // The elements of a range are not read: every length passes.
    expect(
      ce
        .box(['h', ['Range', 1, 4]])
        .evaluate()
        .toString()
    ).toBe('[2,4,6,8]');
  });

  test('a list built from a list argument of another length is an error', () => {
    const ce = new ComputeEngine();
    ce.declare('h', '(list) -> number');
    ce.assign('h', ce.box(['Function', ['List', 1, 2], 't']));
    expect(
      ce
        .box(['h', ['List', 1, 2, 3]])
        .evaluate()
        .toString()
    ).toBe(
      'Error(ErrorCode("incompatible-type", "number", "vector<integer^2>"), [1,2])'
    );
  });
});
