import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil, executeEpsil } from '../../src/epsil';

//
// CE-3782: `epsil check` did not report a `function` statement whose body
// breaks the effects that the definition allows: a declared contract that
// the body exceeds, a write outside the function with no `scope` effect, or
// a clause whose effects exceed the effects of the function. The canonical
// route refused the clause and said nothing; only the run reported it. The
// canonical route now records the error value of the refusal on the
// statement, and the static pass reports it.
//

type Found = { code: string | undefined; text: string; line: number };

function check(source: string): Found[] {
  const ce = new ComputeEngine();
  return checkEpsil(ce, source).diagnostics.map((d) => ({
    code: d.code,
    text: String(d.message[1]),
    line: source.slice(0, d.range[0]).split('\n').length,
  }));
}

function run(source: string): Found[] {
  const ce = new ComputeEngine();
  return executeEpsil(ce, source).diagnostics.map((d) => ({
    code: d.code,
    text: String(d.message[1]),
    line: source.slice(0, d.range[0]).split('\n').length,
  }));
}

const WITNESS = `type Stream = object{state: integer}
function uniform(g: Stream) state -> real {
  g.state = 16807 * g.state % (2^31 - 1)
  g.state / 2147483647.0
}
function bad(g: Stream) pure -> real { uniform(g) }`;

describe('CE-3782: AN EFFECT CONTRACT THAT THE BODY BREAKS', () => {
  test('the witness: the check reports the error of the run', () => {
    const expected = {
      code: 'incompatible-type',
      text: 'expected `pure effects`, got `state effects`',
      line: 6,
    };
    expect(check(WITNESS)).toEqual([expected]);
    expect(run(WITNESS)).toEqual([expected]);
  });

  test.each([
    ['a draw', 'function bad() pure -> real { random() }', 'random'],
    [
      'a field store',
      'type Stream = object{state: integer}\nfunction bad(g: Stream) pure -> real { g.state = 3; 1.0 }',
      'state',
    ],
    [
      'a call of a function with a random contract',
      'function u() random -> real { random() }\nfunction bad() pure -> real { u() }',
      'random',
    ],
    [
      'a write of an outer variable',
      'let c = 0\nfunction bad() pure -> real { c = c + 1; 1.0 }',
      'scope',
    ],
  ])('%s', (_, source, label) => {
    const lines = source.split('\n').length;
    expect(check(source)).toEqual([
      {
        code: 'incompatible-type',
        text: `expected \`pure effects\`, got \`${label} effects\``,
        line: lines,
      },
    ]);
  });

  test('a write outside the function with no `scope` effect', () => {
    const source = 'let c = 0\nfunction f() { c = c + 1 }';
    const expected = {
      code: 'scope-not-declared',
      text: '`f` changes a variable outside it or makes an assumption: declare the `scope` effect, `function f(…) scope { … }`',
      line: 2,
    };
    expect(check(source)).toEqual([expected]);
    expect(run(source)).toEqual([expected]);
  });

  test('a clause whose effects exceed the effects of the function', () => {
    const found = check(
      'function f(0) pure { 1 }\nfunction f(n: integer) pure { random() }'
    );
    expect(found).toEqual([
      {
        code: 'incompatible-clause-effects',
        text: "incompatible clause effects — The clause's body has effects exceeding the established effects of `f`",
        line: 2,
      },
    ]);
  });

  test.each([
    [
      'a declared `scope` effect',
      'let c = 0\nfunction f() scope { c = c + 1 }\nf()\nc',
    ],
    [
      'a local function that writes a local of its enclosing function',
      'function outer() {\n  let c = 0\n  function inc() { c = c + 1 }\n  inc()\n  c\n}\nouter()',
    ],
    [
      'a local function that writes a local of its block',
      'do {\n  let c = 0\n  function inc() { c = c + 1 }\n  inc()\n  c\n}',
    ],
    [
      'a contract that covers the body',
      'function u() random -> real { random() }\nfunction ok() random -> real { u() }',
    ],
  ])('no error: %s', (_, source) => {
    expect(check(source)).toEqual([]);
    expect(run(source)).toEqual([]);
  });
});

// The canonical route installs no clause of a generic function, and no clause
// of a name after a refused one, so it finds no refusal of them. The static
// pass tries these clauses, as the run installs them.
describe('CE-4102: THE EFFECTS OF A CLAUSE THAT THE CANONICAL ROUTE SKIPS', () => {
  const SCOPE = (name: string, line: number): Found => ({
    code: 'scope-not-declared',
    text: `\`${name}\` changes a variable outside it or makes an assumption: declare the \`scope\` effect, \`function ${name}(…) scope { … }\``,
    line,
  });
  const EFFECTS = (expected: string, got: string, line: number): Found => ({
    code: 'incompatible-type',
    text: `expected \`${expected} effects\`, got \`${got} effects\``,
    line,
  });

  test.each<[string, string, Found[]]>([
    [
      'the witness: a write outside a generic function',
      'let d = 1\nfunction w<T>(x: T) -> T { d = 5; x }\n2',
      [SCOPE('w', 2)],
    ],
    [
      'the witness: a pure generic function that prints',
      'function w<T>(x: T) pure -> T { print(1); x }\n2',
      [EFFECTS('pure', 'console', 1)],
    ],
    [
      'the witness: a second clause under a declared signature',
      'let w: (number) random -> number\nfunction w(n: number) { n }\nfunction w(0) { print(1); random() }\n2',
      [EFFECTS('random', 'console random', 3)],
    ],
    [
      'two clauses that break a declared signature',
      'let w: (number) random -> number\nfunction w(n: number) { print(1); n }\nfunction w(0) { print(1); random() }\n2',
      [EFFECTS('random', 'console', 2), EFFECTS('random', 'console random', 3)],
    ],
    [
      'two clauses that write outside the function',
      'let d = 1\nfunction w(n: number) { n }\nfunction w(0) { d = 3; 1 }\nfunction w(1) { d = 3; 1 }\n2',
      [SCOPE('w', 3), SCOPE('w', 4)],
    ],
    [
      'a name declared with a generic signature',
      'let w: (T) pure -> T where T\nfunction w(x) { print(1); x }\n2',
      [EFFECTS('pure', 'console', 2)],
    ],
    [
      'a call of a generic function that a later statement defines',
      'let d = 1\nfunction b<T>(x: T) pure -> T { a(x) }\nfunction a<T>(x: T) scope -> T { d = 5; x }\n2',
      [EFFECTS('pure', 'scope', 2)],
    ],
    [
      'the name of a library function',
      'let d = 1\nfunction sin<T>(x: T) -> T { d = 5; x }\n2',
      [SCOPE('sin', 2)],
    ],
    [
      // The first definition is refused, so the second one is not a second
      // clause of a generic function.
      'two generic definitions',
      'let d = 1\nfunction w<T>(x: T) -> T { d = 5; x }\nfunction w<T>(x: T) -> T { d = 6; x }\n2',
      [SCOPE('w', 2), SCOPE('w', 3)],
    ],
  ])('%s: the check and the run give one error', (_, source, expected) => {
    expect(check(source)).toEqual(expected);
    expect(run(source)).toEqual(expected);
  });

  test('a refused second generic definition has no error for its effects', () => {
    const source =
      'let d = 1\nfunction w<T>(x: T) -> T { x }\nfunction w<U>(x: U) -> U { d = 5; x }\n2';
    const expected = [expect.objectContaining({ line: 3 })];
    expect(check(source)).toEqual(expected);
    expect(check(source)[0].code).toBe('generic-clause-unsupported');
    expect(run(source)).toEqual(expected);
  });

  test.each([
    [
      'before a generic definition',
      'function f(n) { n }\nfunction f(m) { m + 1 }\nfunction f<T>(x: T) -> T { x }\n2',
      2,
    ],
    [
      'after a refused clause',
      'function f(n) pure { n }\nfunction f(0) pure { print(1); 1 }\nfunction f(m) pure { m + 1 }\n2',
      3,
    ],
  ])('a clause defined again %s is reported', (_, source, line) => {
    for (const diagnostics of [
      checkEpsil(new ComputeEngine(), source).diagnostics,
      executeEpsil(new ComputeEngine(), source).diagnostics,
    ])
      expect(
        diagnostics
          .filter((d) => d.message[0] === 'function-redefinition')
          .map((d) => source.slice(0, d.range[0]).split('\n').length)
      ).toEqual([line]);
  });

  test.each([
    [
      'a declared `scope` effect',
      'let d = 1\nfunction w<T>(x: T) scope -> T { d = 5; x }\nw(3)\nd',
    ],
    [
      'a pure function that calls itself',
      'function w<T>(x: T, n: integer) pure -> T { if n == 0 { x } else { w(x, n - 1) } }\nw(3, 2)',
    ],
    [
      'a write of a local',
      'function w<T>(x: T) -> T { let ys = [x]; ys[1] = x; x }\nw(3)',
    ],
    [
      'a call of a function that nothing defines',
      'function w<T>(x: T) pure -> T { laterFn(x); x }\n2',
    ],
  ])('no error: %s', (_, source) => {
    expect(check(source)).toEqual([]);
    expect(run(source)).toEqual([]);
  });

  test('the check leaves the definitions of the engine', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let d = 1\nfunction w<T>(x: T) -> T { x }');
    const source = 'function v<T>(x: T) -> T { d = 5; x }\n2';
    for (const _ of [1, 2])
      expect(checkEpsil(ce, source).diagnostics.map((d) => d.code)).toEqual([
        'scope-not-declared',
      ]);
    expect(executeEpsil(ce, 'w(3)').value.toString()).toBe('3');
    expect(executeEpsil(ce, 'd').value.toString()).toBe('1');
    expect(executeEpsil(ce, 'v(3)').value.toString()).toBe('v(3)');
  });
});
