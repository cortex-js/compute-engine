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

//
// CE-4003: a literal that calls a function of the enclosing function body.
// In a run, that body is evaluated in a call frame. The effects of the call
// are read from the text of the body that the frame applies, so the run
// accepts or refuses the literal as the check does.
//
describe('CE-4003: A FUNCTION LITERAL THAT CALLS A LOCAL FUNCTION', () => {
  const AP = 'function ap(f: (real) -> real, x: real) -> real { f(x) }\n';

  test('the witness', () => {
    const source = `protocol Ring { function mul(self: Self, other: Self) -> Self }
type d2 = tuple<a: real, b: real> is Ring {
  function mul(self, other: d2) -> d2 { d2(self.a * other.a, self.a * other.b + self.b * other.a) }
}
function apply(f: (d2) -> d2, x: real) -> real { f(d2(x, 1)).b }
function outer() -> real {
  function g(x: d2) -> d2 { mul(x, x) }
  apply(d => g(d), 3)
}
print(outer())`;
    expect(staticTexts(source)).toEqual([]);
    expect(run(source)).toEqual({ lines: ['6'], codes: [] });
  });

  test.each([
    [
      'a local variable that holds a literal',
      `function outer() -> real { let g = (x: real) => x * x; ap(d => g(d), 3) }
print(outer())`,
      ['9'],
    ],
    [
      'a local function that reads a parameter, in two calls',
      `function outer(k: real) -> real {
  function g(x: real) -> real { k * x }
  ap(d => g(d), 3)
}
print(outer(2))
print(outer(5))`,
      ['6', '15'],
    ],
    [
      'two local functions that call each other',
      `function outer() -> real {
  function g(x: real) -> real { if x <= 1 { 1 } else { x * h(x - 1) } }
  function h(x: real) -> real { if x <= 1 { 1 } else { x * g(x - 1) } }
  ap(d => g(d), 3)
}
print(outer())`,
      ['6'],
    ],
    [
      'a local function of a local function',
      `function outer() -> real {
  function mid(k: real) -> real {
    function g(x: real) -> real { k * x }
    ap(d => g(d), 3)
  }
  mid(2) + mid(5)
}
print(outer())`,
      ['21'],
    ],
    [
      'a literal that the function returns',
      `function outer(k: real) { function g(x: real) -> real { k * x }; d => g(d) }
print(ap(outer(2), 3))`,
      ['6'],
    ],
    [
      'a local function that hides a function with an effect',
      `function g(x: real) -> real { print("hi"); x }
function outer() -> real { function g(x: real) -> real { x * x }; ap(d => g(d), 3) }
print(outer())`,
      ['9'],
    ],
  ])('%s', (_name, source, lines) => {
    expect(staticTexts(AP + source)).toEqual([]);
    expect(run(AP + source)).toEqual({ lines, codes: [] });
  });

  test('a local function with an effect: the run refuses the literal, with that effect', () => {
    const ce = new ComputeEngine();
    const { diagnostics } = executeEpsil(
      ce,
      `${AP}function outer() -> real {
  function h(x: real) -> real { print("hi"); x }
  function g(x: real) -> real { h(x) }
  let r = ap(d => g(d), 3)
  r
}
outer()`
    );
    const text =
      'expected `(real) -> real`, got `(d: real) console -> real` at `Function(do {g(d)}, d)`';
    expect(diagnostics.map((d) => d.message.slice(0, 2))).toEqual([
      ['static-type-error', text],
      ['runtime-error', text],
    ]);
  });

  test('a local variable that is given a second function: its effects are not known', () => {
    expect(
      staticTexts(`${AP}function outer() -> real {
  let g = (x: real) => x * x
  g = (x: real) => { print("hi"); x }
  ap(d => g(d), 3)
}
print(outer())`)
    ).toEqual([
      'expected `(real) -> real`, got `(d: real) any -> unknown` at `Function(do {g(d)}, d)`',
    ]);
  });
});
