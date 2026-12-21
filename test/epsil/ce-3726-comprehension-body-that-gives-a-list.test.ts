import { ComputeEngine } from '../../src/compute-engine';
import type { Expression } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3726: a comprehension whose body gives a list printed as written.
//
// The display preview of a lazy view prints the view as written when an
// operand is typed as a collection and is not a collection value yet (a
// call, an element read): printing must not evaluate a source. The body of a
// comprehension was tested as such an operand, so `[g(i) for i in 1..2]`,
// with `g` a function that gives a list, printed
// `Comprehension(g(i), Element(i, 1..2))`. The body is not a source: the walk
// of the preview evaluates it once for each element. A body with an effect
// still prints as written (`previewRunsEffect()`).
//

function run(source: string): string[] {
  const lines: string[] = [];
  const ce = new ComputeEngine();
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  executeEpsil(ce, source);
  return lines;
}

describe('CE-3726: A COMPREHENSION WHOSE BODY GIVES A LIST', () => {
  test('the witness', () => {
    expect(
      run(`protocol Plus { function plus(self: Self, other: Self) -> Self }
type integer is Plus { function plus(self, other: integer) -> integer { self + other } }
type list<T> is Plus where T is Plus {
  function plus(self, other: Self) -> Self { [plus(self[i], other[i]) for i in 1..length(self)] }
}
print(plus([1, 2], [10, 20]))
print(plus([[1], [2]], [[10], [20]]))`)
    ).toEqual(['[11,22]', '[[11],[22]]']);
  });

  test('a call of a function that gives a list', () => {
    expect(
      run(`function g(x: list<integer>) -> list<integer> { x }
print([g([i]) for i in 1..3])
let L = [g([1]) for i in 1..2]
print(L)
print([g([x]) for x in g([1, 2])])`)
    ).toEqual(['[[1],[2],[3]]', '[[1],[1]]', '[[1],[2]]']);
  });

  test('an element read of a list of lists', () => {
    expect(
      run(`let t = [[1], [2]]
print([t[i] for i in 1..2])`)
    ).toEqual(['[[1],[2]]']);
  });

  test('toString() lists the elements; a body with an effect is not run', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    const evaluate = ([x]: ReadonlyArray<Expression>) => {
      calls += 1;
      return ce.function('List', [x]);
    };
    const signature = '(integer) -> list<integer>';
    ce.declare('P', { signature, pure: true, evaluate });
    ce.declare('H', { signature, pure: false, evaluate });
    const over = (f: string) =>
      ce.box(['Comprehension', [f, 'k'], ['Element', 'k', ['Range', 1, 2]]]);

    expect(over('P').toString()).toBe('[[1],[2]]');
    expect(calls).toBe(2);

    calls = 0;
    expect(over('H').toString()).toBe(
      'Comprehension(H(k), Element(k, Range(1, 2)))'
    );
    expect(calls).toBe(0);
  });
});
