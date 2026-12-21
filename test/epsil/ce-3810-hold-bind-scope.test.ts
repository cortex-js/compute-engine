import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

//
// CE-3810: a function with an effect (`scope`) carries a whole-signature
// marker, with one argument for each parameter. A literal that is rebuilt
// with fewer parameters — the literal that is left when the arguments of the
// `bind` parameters of a `hold` function are put in the body, or the residual
// of a partial application — kept the marker of the original literal, and
// its canonical form refused the marker ("A function-literal signature
// marker must be a plain signature with one argument per fixed literal
// parameter, …"). The rebuilt literal now takes a marker with the arguments
// of its own parameters only.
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

describe('CE-3810: A FUNCTION WITH AN EFFECT, REBUILT WITH FEWER PARAMETERS', () => {
  test('the witness: a hold function with a bind parameter and the scope effect', () => {
    expect(
      run(`let count = 0
hold function noted(u, bind v) scope {
  count = count + 1
  D(u, v)
}
print(noted(x^2, x), count)`)
    ).toEqual({ lines: ['2x 1'], messages: [] });
  });

  test('a bind parameter between two other parameters, and a default value', () => {
    expect(
      run(`let count = 0
hold function s(body, bind i, n) scope {
  count = count + 1
  Sum(body, (i, 1, n))
}
hold function d(u, bind v, k = 2) scope { count = count + 1; D(u, v) * k }
print(s(k^2, k, 3), d(x^3, x), d(x^3, x, 3), count)`)
    ).toEqual({ lines: ['14 6x^2 9x^2 3'], messages: [] });
  });

  test('the partial application of a function with the scope effect', () => {
    expect(
      run(`let c = 0
function f(a, b) scope { c = c + 1; a + b }
let g = f(1)
print(g(2), c)`)
    ).toEqual({ lines: ['3 1'], messages: [] });
  });

  test('a partial application keeps the types, the defaults and the result type', () => {
    expect(
      run(`let c = 0
function f(a: integer, b: integer, k: integer = 10) scope -> integer { c = c + 1; a + b + k }
let g = f(1)
print(g(2), g(2, 3), c)`)
    ).toEqual({ lines: ['13 6 2'], messages: [] });
    // The type of the remaining parameter is checked at the call, as for
    // the same function with no effect.
    const ce = new ComputeEngine();
    const bad = executeEpsil(
      ce,
      `function f(a: integer, b: integer) scope -> integer { a + b }
let g = f(1)
g("s")`
    ).value.json;
    expect(Array.isArray(bad) && bad.slice(0, 3)).toEqual([
      'Error',
      ['ErrorCode', "'incompatible-type'", "'integer'", "'string'"],
      "'s'",
    ]);
  });
});
