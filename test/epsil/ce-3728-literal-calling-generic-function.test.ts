import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil, executeEpsil } from '../../src/epsil';

//
// CE-3728: a function literal that calls a generic function, passed where a
// function type is expected. The canonical route does not install the clause
// of a generic function before its `function` statement runs, so the name
// had no definition when the static pass typed the literal: the call read
// as one of an unknown function, with the effects `any`, and the literal
// was refused where a pure function is expected. The effects of the call
// are now read from the clause that the run installs.
//

const RING = `protocol Ring { function mul(self: Self, other: Self) -> Self }
type integer is Ring { function mul(self, other: integer) -> integer { self * other } }
type d2 = tuple<a: real, b: real> is Ring {
  function mul(self, other: d2) -> d2 { d2(self.a * other.a, self.a * other.b + self.b * other.a) }
}
function sq(x: T) -> T where T is Ring { mul(x, x) }
`;

function run(source: string): { lines: string[]; codes: string[] } {
  const lines: string[] = [];
  const ce = new ComputeEngine();
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  const result = executeEpsil(ce, source);
  return { lines, codes: result.diagnostics.map((d) => d.message[0]) };
}

function staticTexts(source: string): string[] {
  const ce = new ComputeEngine();
  return checkEpsil(ce, source).diagnostics.map((d) => String(d.message[1]));
}

describe('CE-3728: A FUNCTION LITERAL THAT CALLS A GENERIC FUNCTION', () => {
  test('the witness', () => {
    expect(
      run(`${RING}function apply(f: (d2) -> d2, x: real) -> real { f(d2(x, 1)).b }
print(apply(sq, 3))
print(apply(d => sq(d), 3))
print(apply(d => mul(d, d), 3))`)
    ).toEqual({ lines: ['6', '6', '6'], codes: [] });
  });

  test('an annotated parameter, a nested call and a field of the result', () => {
    expect(
      run(`${RING}function apply(f: (d2) -> d2, x: real) -> real { f(d2(x, 1)).b }
function applyr(f: (d2) -> real, x: real) -> real { f(d2(x, 1)) }
print(apply((d: d2) => sq(d), 3))
print(applyr(d => sq(d).b, 3))
print(applyr(d => sq(sq(d)).b, 3))`)
    ).toEqual({ lines: ['6', '6', '108'], codes: [] });
  });

  test('a recursive generic function, and two that call each other', () => {
    expect(
      run(`${RING}function apply(f: (d2) -> d2, x: real) -> real { f(d2(x, 1)).b }
function pw(x: T, n: integer) -> T where T is Ring { if n <= 1 { x } else { mul(x, pw(x, n - 1)) } }
function pa(x: T, n: integer) -> T where T is Ring { if n <= 1 { x } else { mul(x, pb(x, n - 1)) } }
function pb(x: T, n: integer) -> T where T is Ring { if n <= 1 { x } else { mul(x, pa(x, n - 1)) } }
print(apply(d => pw(d, 2), 3))
print(apply(d => pa(d, 3), 3))`)
    ).toEqual({ lines: ['6', '27'], codes: [] });
  });

  test('the effects that the signature of the generic function states', () => {
    expect(
      staticTexts(`${RING}function idc(x: T) console -> T where T is Ring { x }
function apply(f: (d2) -> d2, x: real) -> real { f(d2(x, 1)).b }
apply(d => idc(d), 3)`)
    ).toEqual([
      'expected `(d2) -> d2`, got `(d: d2) console -> unknown` at `Function(do {idc(d)}, d)`',
    ]);
  });

  test('a second generic clause of a name: the effects of the first one', () => {
    // The run keeps the first clause (`g` prints) and refuses the second.
    const texts =
      staticTexts(`${RING}function g(x: T) -> T where T is Ring { print("hi"); x }
function g(x: T) -> T where T is Ring { x }
function apply(f: (d2) -> d2, x: real) -> real { f(d2(x, 1)).b }
apply(d => g(d), 3)`);
    expect(texts).toContain(
      'expected `(d2) -> d2`, got `(d: d2) console -> unknown` at `Function(do {g(d)}, d)`'
    );
  });

  test('the effects of the generic function are those of its body', () => {
    // `sqp` writes to the console: a literal that calls it is not pure, and
    // is refused where a pure function is expected, with the effect it has.
    expect(
      staticTexts(`${RING}function sqp(x: T) -> T where T is Ring { print("hi"); mul(x, x) }
function apply(f: (d2) -> d2, x: real) -> real { f(d2(x, 1)).b }
apply(d => sqp(d), 3)`)
    ).toEqual([
      'expected `(d2) -> d2`, got `(d: d2) console -> unknown` at `Function(do {sqp(d)}, d)`',
    ]);
  });
});
