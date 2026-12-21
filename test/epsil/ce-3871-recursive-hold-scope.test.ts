import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil, executeEpsil } from '../../src/epsil';

//
// CE-3871: a `hold` function is installed as a clause, and the clause route
// tested its stated effects against the arrow of the boxed literal. In that
// arrow a call of the function to itself, which has no definition yet, has
// the effects `any`, so a recursive `hold` function with the `scope` effect
// was refused. The test now walks the body with the name of the function as
// its self-name, as the route of a function with no `hold` does.
//

function run(source: string): { lines: string[]; messages: string[] } {
  const ce = new ComputeEngine();
  const lines: string[] = [];
  ce.effects = {
    console: { log: (line) => void lines.push(line), readLine: () => '' },
  };
  const result = executeEpsil(ce, source);
  return {
    lines,
    messages: result.diagnostics.map((d) => String(d.message[1])),
  };
}

function check(source: string): (string | undefined)[] {
  const ce = new ComputeEngine();
  return checkEpsil(ce, source).diagnostics.map((d) => d.code);
}

const WITNESS = `let count = 0
hold function noted(u, v) scope {
  count = count + 1
  if count < 3 { noted(u, v) } else { u }
}
print(noted(x^2, x), count)`;

describe('CE-3871: A RECURSIVE HOLD FUNCTION WITH THE SCOPE EFFECT', () => {
  test('the witness', () => {
    expect(run(WITNESS)).toEqual({ lines: ['x^2 3'], messages: [] });
    expect(check(WITNESS)).toEqual([]);
  });

  test('the same function with a bind parameter and a global list', () => {
    const source = `let trace = []
hold function deriv(u, bind v) scope {
  trace = [...trace, u]
  if length(trace) < 3 { deriv(u, v) } else { u }
}
print(deriv(x^2, x), length(trace))`;
    expect(run(source)).toEqual({ lines: ['x^2 3'], messages: [] });
    expect(check(source)).toEqual([]);
  });

  test('two hold functions that call each other', () => {
    const source = `let count = 0
hold function f(u, v) scope {
  count = count + 1
  if count < 3 { g(u, v) } else { u }
}
hold function g(u, v) scope { f(u, v) }
print(f(x^2, x), count)`;
    expect(run(source)).toEqual({ lines: ['x^2 3'], messages: [] });
    expect(check(source)).toEqual([]);
  });

  test('a pure function calls a recursive hold function that states no effects', () => {
    // The row of the clause is the walk of its body: the call to itself
    // adds no effect, so the row is pure, as for the function with no `hold`.
    const source = `hold function r(u, n) { if n > 0 { r(u, n - 1) } else { u } }
function h(x) pure { r(x, 2) }
print(h(3))`;
    expect(run(source)).toEqual({ lines: ['3'], messages: [] });
    expect(check(source)).toEqual([]);
  });

  test('a recursive hold function that breaks its stated effects is refused', () => {
    const source = `let count = 0
hold function bad(u, v) pure {
  count = count + 1
  if count < 3 { bad(u, v) } else { u }
}
print(bad(x^2, x), count)`;
    expect(run(source)).toEqual({
      lines: ['bad(x^2, x) 0'],
      messages: [
        "incompatible clause effects — The clause's body has effects exceeding the established effects of `bad`",
      ],
    });
    expect(check(source)).toEqual(['incompatible-clause-effects']);
  });
});
