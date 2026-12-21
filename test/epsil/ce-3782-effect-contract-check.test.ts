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
