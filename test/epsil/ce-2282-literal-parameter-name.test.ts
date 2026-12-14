import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';

// CE-2282: a literal parameter (`function f(0)`) has a generated name
// (`literalParam_1`) that the author did not write. The message of
// `argument-name-unknown` does not list it. A named self-call in a later
// clause is one `argument-names-unavailable` diagnostic: the second read of
// the body, which matched the call against the first clause only, does not
// report it a second time as `argument-name-unknown`.

function check(source: string): [string | undefined, string][] {
  return checkEpsil(new ComputeEngine(), source).diagnostics.map((d) => [
    d.code,
    Array.isArray(d.message) ? String(d.message[1]) : String(d.message),
  ]);
}

describe('CE-2282: the generated name of a literal parameter', () => {
  test('a named self-call in a later clause is one diagnostic', () => {
    const diagnostics = check(`function f(0) { 1 }
function f(n) { n * f(n: n - 1) }
f(4)`);
    expect(diagnostics.map(([code]) => code)).toEqual([
      'argument-names-unavailable',
    ]);
    expect(JSON.stringify(diagnostics)).not.toContain('literalParam');
  });

  test('an unknown name lists only the written parameter names', () => {
    expect(
      check(`function f(0) { 1 }
function f(n) { n }
f(m: 4)`)
    ).toEqual([
      [
        'argument-name-unknown',
        'argument name unknown: m, declared parameter names: `n`',
      ],
    ]);
  });

  test('a function with only literal parameters declares no names', () => {
    expect(
      check(`function f(0) { 1 }
f(n: 0)`)
    ).toEqual([
      [
        'argument-name-unknown',
        'argument name unknown: n, this function declares no parameter names',
      ],
    ]);
  });

  test('a body with another error keeps both diagnostics', () => {
    const diagnostics = check(`function f(0) { 1 }
function f(n) { let y: string = 1; n * f(m: n - 1) }
f(4)`);
    // The unused `y`, the type of `y` (CE-3020) and the named self-call.
    expect(diagnostics).toHaveLength(3);
    expect(diagnostics[1][0]).toBe('incompatible-type');
    expect(diagnostics[2][0]).toBe('argument-names-unavailable');
  });

  test('a second read still reports an error about another name', () => {
    // The second read of the body types `f(n - 1)` with the first clause
    // only; `g(k: 1)` is a call of an earlier function, not a self-call.
    expect(
      check(`function g(x) { x }
function f(0) { 1 }
function f(n) { g(k: 1) + f(n: n - 1) }
f(4)`).map(([code]) => code)
    ).toEqual(['argument-name-unknown', 'argument-names-unavailable']);
  });

  test('a named call of a function defined later keeps its error', () => {
    // The first read gives `argument-names-unavailable` for the self-call;
    // the second read resolves `g` and reports the name of `g(n: 1)`. The
    // second read's error at the self-call, about the same name, is dropped.
    const diagnostics = check(`function f(0) { 1 }
function f(n) { n * f(n: n - 1) + g(n: 1) }
function g(x) { x }
f(4)`);
    expect(diagnostics).toEqual([
      [
        'argument-names-unavailable',
        'argument names unavailable: n, the callee has no declaration with parameter names to match; call it with positional arguments',
      ],
      [
        'argument-name-unknown',
        'argument name unknown: n, declared parameter names: `x`',
      ],
    ]);
  });
});
