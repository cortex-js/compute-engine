import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

// CE-3462: a `let`, a `const` or a parameter that holds a finite `map` keeps
// the elements that a read computes. When the function of the `map` gave an
// unknown as an operand that an operator holds as written
// (`polynomialDegree(x^n, x)`), the dependency walk of the element memo
// declared the instance ineligible on that raw `x`, and each read called the
// function again.

/** Run `source` and count the calls of the user function `f`, as the
 * instrument of the issue does: the definition of a function can be replaced
 * while the program is loaded, so each one is wrapped when a statement runs. */
function callsOfF(source: string): { calls: number; value: string } {
  const ce: any = new ComputeEngine();
  let calls = 0;
  const wrapped = new Set<object>();
  const state = ce._boxingState;
  const asProgramStatement = state.asProgramStatement;
  state.asProgramStatement = function (fn: unknown) {
    const op = ce.lookupDefinition('f')?.operator;
    if (op && !wrapped.has(op) && typeof op.evaluate === 'function') {
      wrapped.add(op);
      const evaluate = op.evaluate;
      op.evaluate = function (ops: unknown, options: unknown) {
        calls++;
        return evaluate.call(this, ops, options);
      };
    }
    return asProgramStatement.call(this, fn);
  };
  const value = executeEpsil(ce, source).value.toString();
  return { calls, value };
}

/** The value of `listFrom(r)` in the programs below after
 * `ce.assign('g', 7)`: each element is the error of a call of a value. */
const CALL_OF_SEVEN =
  'Error(ErrorCode("incompatible-type", "function", "integer"), "7")';
const REBOUND_TO_SEVEN = `[${CALL_OF_SEVEN},${CALL_OF_SEVEN},${CALL_OF_SEVEN}]`;

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

describe('CE-3462: a map whose function holds an unknown as written', () => {
  test('the witness calls f once for each element', () => {
    const r = callsOfF(`function f(n) { polynomialDegree(x^n, x) }
let r = map(n => f(n), 1..3)
[listFrom(r), listFrom(r)]`);
    expect(r.value).toBe('[[1,2,3],[1,2,3]]');
    expect(r.calls).toBe(3);
  });

  test.each([
    ['polynomialQuotient(x^n, x, x)', '[[1,x,x^2],[1,x,x^2]]'],
    ['replaceAll(x^n, Rule(x, 2))', '[[2,4,8],[2,4,8]]'],
  ])('the body %s calls f once for each element', (body, value) => {
    const r = callsOfF(`function f(n) { ${body} }
let r = map(n => f(n), 1..3)
[listFrom(r), listFrom(r)]`);
    expect(r.value).toBe(value);
    expect(r.calls).toBe(3);
  });

  test('a const and a parameter keep the elements too', () => {
    expect(
      callsOfF(`function f(n) { polynomialDegree(x^n, x) }
const r = map(n => f(n), 1..3)
[listFrom(r), listFrom(r)]`).calls
    ).toBe(3);
    expect(
      callsOfF(`function f(n) { polynomialDegree(x^n, x) }
function twice(xs) { [listFrom(xs), listFrom(xs)] }
twice(map(n => f(n), 1..3))`).calls
    ).toBe(3);
  });

  test('a function literal written in the map keeps the elements too', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('tick', {
      signature: '(number) -> number',
      // A host operator is cached only when it states `pure: true`.
      pure: true,
      evaluate: (ops) => {
        calls++;
        return ops[0].evaluate();
      },
    });
    const value = executeEpsil(
      ce,
      `let r = map(n => polynomialDegree(x^n, x) + tick(n), 1..3)
[listFrom(r), listFrom(r)]`
    ).value.toString();
    expect(value).toBe('[[2,4,6],[2,4,6]]');
    expect(calls).toBe(3);
  });

  // The names of the held operand are dependencies: a change of what they
  // resolve to between two reads gives the new value at the second read.
  test('a write of a variable that a held operand reads gives the new value', () => {
    expect(
      run(`let y = 4
function f(n) { replaceAll(x^n, Rule(x, y)) }
let r = map(n => f(n), 1..3)
let a = listFrom(r)
y = 5
[a, listFrom(r)]`)
    ).toBe('[[4,16,64],[5,25,125]]');
  });

  // An assignment of a program to `g` lists `r` before the write (CE-4555), so
  // `r` keeps its elements. `ce.assign()` lists nothing: `r` stays lazy, and
  // only the dependencies of the memo give the new value.
  describe.each([
    ['a function', 'function g(n) { n + 1 }\n', false],
    // A host operator can become a value with no move of the world axis, so
    // the memo records it, in a held operand and in a canonical call.
    ['a host operator', '', true],
  ])('%s that is replaced between two reads', (_name, definition, isHost) => {
    const bodies = ['replaceAll(g(n) * x, Rule(x, 2))', 'g(n) * 2'];

    /** An engine that read `r`, whose memo then holds `[4,6,8]`. */
    function engineAfterRead(body: string): ComputeEngine {
      const ce = new ComputeEngine();
      if (isHost)
        ce.declare('g', {
          signature: '(number) -> number',
          pure: true,
          evaluate: (ops) => ops[0].add(1),
        });
      const { value } = executeEpsil(
        ce,
        `${definition}function f(n) { ${body} }
let r = map(n => f(n), 1..3)
listFrom(r)`
      );
      expect(value.toString()).toBe('[4,6,8]');
      return ce;
    }

    test.each(bodies)('%s keeps its elements after an assignment', (body) => {
      for (const replacement of ['7', '(n) => n + 10']) {
        const { value } = executeEpsil(
          engineAfterRead(body),
          `g = ${replacement}\nlistFrom(r)`
        );
        expect(value.toString()).toBe('[4,6,8]');
      }
    });

    test.each(bodies)('%s is read again after `ce.assign()`', (body) => {
      const ce = engineAfterRead(body);
      ce.assign('g', 7);
      expect(executeEpsil(ce, 'listFrom(r)').value.toString()).toBe(
        REBOUND_TO_SEVEN
      );

      const other = engineAfterRead(body);
      other.assign('g', other.expr(['Function', ['Add', 'n', 10], 'n']));
      expect(executeEpsil(other, 'listFrom(r)').value.toString()).toBe(
        '[22,24,26]'
      );
    });
  });

  test('a local of the function in a held operand is not a dependency', () => {
    const r =
      callsOfF(`function f(n) { let x = 2; replaceAll(x^n + z, Rule(z, x)) }
let r = map(n => f(n), 1..3)
[listFrom(r), listFrom(r)]`);
    expect(r.value).toBe('[[4,6,10],[4,6,10]]');
    expect(r.calls).toBe(3);
  });
});
