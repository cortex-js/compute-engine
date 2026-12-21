import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3210: the type handler of `ListFrom` reads the finiteness of its
// operand. The finiteness of a lazy view (`Map`, `Partition`) evaluates an
// eager source, and when that source holds a call of a user function, a
// function literal, a scoped operator or the name of a user function that a
// library operator applies (`sort(xs, desc)`), the evaluation opens and closes a
// scope, which changes the state of the engine. In a test build the check of
// type handlers reported it, and the expression stayed unevaluated. Inside a
// type computation such a source is no longer evaluated: the type is `list`,
// with no element type, and the value is the same.
//

function value(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

describe('CE-3210: THE TYPE OF A LIST OF A VIEW OVER A CALL', () => {
  test('the witness', () => {
    expect(
      value(`function partial(f, v) {
  let renamed = replaceAll(evaluate(f), Rule(evaluate(v), dvar))
  let derivative = D(evaluate(renamed), dvar)
  replaceAll(Evaluate(derivative), Rule(dvar, v))
}
gradient(f, vars) = listFrom(map(v => partial(f, v), vars))
hessian(f, vars) = listFrom(map(g => gradient(g, vars), gradient(f, vars)))
hessian(x^3 + x * y^2 - y, [x, y])`)
    ).toBe('[[6x,2y],[2y,2x]]');
  });

  test('a map over the call of a user function, in a function', () => {
    expect(
      value(`twice(xs) = map(v => 2v, xs)
f(xs) = listFrom(map(g => g + 1, twice(xs)))
f([1, 2])`)
    ).toBe('[3,5]');
  });

  test('a sort by a named comparator', () => {
    expect(
      value(`desc(a, b) = b - a
f(xs) = listFrom(map(v => v + 1, sort(xs, desc)))
f([1, 3, 2])`)
    ).toBe('[4,3,2]');
  });

  test('a partition by a named predicate', () => {
    expect(
      value(`pos(v) = v > 1
f(n) = listFrom(partition([1, 3, n], pos))
f(2)`)
    ).toBe('[[3,2],[1]]');
  });
});

describe('CE-3210: OTHER VIEWS THAT EVALUATE A SOURCE', () => {
  const ce = new ComputeEngine();
  ce.declare('h', { signature: '(integer) -> list<integer>' });
  ce.assign('h', ce.box(['Function', ['List', 'n', 'n'], 'n']));

  test('a map over a sort of a call', () => {
    const expr = ce.box([
      'ListFrom',
      ['Map', ['Function', ['Multiply', 'x', 2], 'x'], ['Sort', ['h', 3]]],
    ]);
    expect(expr.type.toString()).toBe('list');
    expect(expr.evaluate().toString()).toBe('[6,6]');
  });

  test('a partition by a predicate', () => {
    const expr = ce.box([
      'ListFrom',
      ['Partition', ['List', 1, 2, 3], ['Function', ['Greater', 'x', 1], 'x']],
    ]);
    expect(expr.type.toString()).toBe('list');
    expect(expr.evaluate().toString()).toBe('[[2,3],[1]]');
  });

  test('a map over a range keeps its element type', () => {
    const expr = ce.box([
      'ListFrom',
      ['Map', ['Function', ['Multiply', 'x', 2], 'x'], ['Range', 1, 5]],
    ]);
    expect(expr.type.toString()).toBe('list<integer>');
    expect(expr.evaluate().toString()).toBe('[2,4,6,8,10]');
  });
});
