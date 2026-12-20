import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

// CE-3563: the element memo of a `map` did not record the head of a held
// application that resolved to a library operator (`sin` in a held operand
// of `replaceAll`). The handler makes the held tree canonical at each call,
// so after a host declared an operator with that name, a new call read the
// host operator and a read of the memoized `map` gave the library values.

function engine(): { ce: ComputeEngine; run: (s: string) => string } {
  const ce = new ComputeEngine();
  return { ce, run: (s: string) => executeEpsil(ce, s).value.toString() };
}

describe('CE-3563: a host operator with the name of a library function', () => {
  test('a let that holds a map gives the values of the host operator', () => {
    const { ce, run } = engine();
    expect(
      run(`function f(n) { replaceAll(sin(x) + n, Rule(x, 0)) }
let r = map(n => f(n), 1..3)
listFrom(r)`)
    ).toBe('[1,2,3]');
    ce.declare('Sin', {
      signature: '(number) -> number',
      evaluate: () => ce.number(1000),
    });
    expect(run(`[listFrom(r), f(1)]`)).toBe('[[1001,1002,1003],1001]');
  });

  test('the count of a filter gives the values of the host operator', () => {
    const { ce, run } = engine();
    expect(
      run(`function f(n) { replaceAll(sin(x) + n, Rule(x, 0)) }
let r = filter(1..5, n => f(n) > 2)
count(r)`)
    ).toBe('3');
    ce.declare('Sin', {
      signature: '(number) -> number',
      evaluate: () => ce.number(-1000),
    });
    expect(run(`[count(r), listFrom(r), f(5)]`)).toBe('[0,[],-995]');
  });

  test('the elements are kept while no declaration changes the name', () => {
    const { ce, run } = engine();
    let calls = 0;
    ce.declare('tick', {
      signature: '(number) -> number',
      pure: true,
      evaluate: (ops) => {
        calls++;
        return ops[0].evaluate();
      },
    });
    expect(
      run(`function f(n) { replaceAll(sin(x) + tick(n), Rule(x, 0)) }
let r = map(n => f(n), 1..3)
[listFrom(r), listFrom(r)]`)
    ).toBe('[[1,2,3],[1,2,3]]');
    expect(calls).toBe(3);
  });

  // The witness of the issue. The function of the map calls `h`, which has
  // no definition when the `let` runs: its effects are not known, so the
  // `let` lists the map (CE-3190) and stores the values computed then, with
  // the library `sin`. The stored `1 + h(0)` reads the host `h` later.
  test('the witness of the issue', () => {
    const { ce, run } = engine();
    run(`function f(n) { replaceAll(sin(x) + h(x) + n, Rule(x, 0)) }
let r = map(n => f(n), 1..3)
listFrom(r)`);
    ce.declare('h', {
      signature: '(number) -> number',
      evaluate: () => ce.number(100),
    });
    expect(run(`listFrom(r)`)).toBe('[101,102,103]');
    ce.declare('Sin', {
      signature: '(number) -> number',
      evaluate: () => ce.number(1000),
    });
    expect(run(`listFrom(r)`)).toBe('[101,102,103]');
    expect(run(`[sin(0), f(1)]`)).toBe('[1000,1101]');
  });
});
