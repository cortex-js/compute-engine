import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { withoutUnreadLocals } from '../utils';

//
// CE-3064: a local function that the function only calls, and that writes a
// local of the function, may call itself or another such local function
// (`docs/EFFECTS-MODEL.md`, "A local function that the body only calls").
// The call runs only while the caller runs, so the write stays confined and
// the function needs no `scope` effect. A local function that the function
// keeps (returns, stores, passes, calls from a lambda) still makes every
// local function that it calls follow the general rule.
//

const SCOPE_ERROR =
  'changes a variable outside it or makes an assumption: declare the `scope` effect';

function run(source: string): {
  ce: ComputeEngine;
  value: unknown;
  diagnostics: string[];
} {
  const ce = new ComputeEngine();
  const { value, diagnostics } = executeEpsil(ce, source);
  return {
    ce,
    value: value.json,
    diagnostics: withoutUnreadLocals(diagnostics).map((d) =>
      d.message.map(String).join(' ')
    ),
  };
}

function expectScopeError(source: string): void {
  const { diagnostics } = run(source);
  expect(diagnostics.some((d) => d.includes(SCOPE_ERROR))).toBe(true);
}

describe('CE-3064: A RECURSIVE OR FORWARD-CALLING LOCAL FUNCTION', () => {
  test('a recursive local function that counts its calls (the witness)', () => {
    const { ce, value, diagnostics } = run(`function g(n: integer) -> integer {
  let calls = 0
  function visit(k) {
    calls += 1
    if k > 0 { visit(k - 1) }
  }
  visit(n)
  calls
}
[g(3), g(0)]`);
    expect(diagnostics).toEqual([]);
    expect(value).toEqual(['List', 4, 1]);
    expect(ce.box('g').type.toString()).not.toContain('scope');
  });

  test('a local function that calls another one that writes a local', () => {
    const { value, diagnostics } = run(`function g() -> integer {
  let sp = 0
  function push() { sp += 1 }
  function call2() { push(); push() }
  call2()
  sp
}
g()`);
    expect(diagnostics).toEqual([]);
    expect(value).toBe(2);
  });

  test('a call of a local function declared after the caller', () => {
    const { value, diagnostics } = run(`function g() -> integer {
  let sp = 0
  function call2() { push() }
  function push() { sp += 1 }
  call2()
  sp
}
g()`);
    expect(diagnostics).toEqual([]);
    expect(value).toBe(1);
  });

  test('two local functions that call each other', () => {
    const { value, diagnostics } = run(`function parity(n: integer) -> list {
  let evens = 0
  let odds = 0
  function even(k) { evens += 1; if k > 0 { odd(k - 1) } }
  function odd(k) { odds += 1; if k > 0 { even(k - 1) } }
  even(n)
  [evens, odds]
}
parity(5)`);
    expect(diagnostics).toEqual([]);
    expect(value).toEqual(['List', 3, 3]);
  });

  test('a depth-first search over an adjacency list', () => {
    const { value, diagnostics } =
      run(`function reach(adj: list, s: integer) -> list {
  let seen = arrayFrom(repeat(0, length(adj)), "integer<0..1>")
  let order = []
  function dfs(u) {
    seen[u] = 1
    order = [...order, u]
    for v in adj[u] { if seen[v] == 0 { dfs(v) } }
  }
  dfs(s)
  order
}
reach([[2, 3], [4], [4], []], 1)`);
    expect(diagnostics).toEqual([]);
    expect(value).toEqual(['List', 1, 2, 4, 3]);
  });

  test('a chain of 12 local functions keeps its precise effects', () => {
    // `h1` calls `h2`, …, `h12` draws: the walk reaches `h12` and gives
    // `random`, not `any`.
    const helpers = Array.from({ length: 12 }, (_, i) =>
      i < 11
        ? `  function h${i + 1}() { n += 1; h${i + 2}() }`
        : `  function h12() { n += random() }`
    ).join('\n');
    const source = (spec: string) =>
      `function g() ${spec}-> real {\n  let n = 0\n${helpers}\n  h1()\n  n\n}\n"ok"`;
    expect(run(source('random ')).diagnostics).toEqual([]);
    const pure = run(source('pure ')).diagnostics;
    expect(pure.some((d) => d.includes('got `random effects`'))).toBe(true);
  });

  test('20 local functions that each call the next one twice', () => {
    const helpers = Array.from({ length: 20 }, (_, i) =>
      i < 19
        ? `  function h${i + 1}() { n += 1; h${i + 2}(); h${i + 2}() }`
        : `  function h20() { n += 1 }`
    ).join('\n');
    const start = Date.now();
    const { diagnostics } = run(
      `function g() pure -> integer {\n  let n = 0\n${helpers}\n  h1()\n  n\n}\n"ok"`
    );
    expect(diagnostics).toEqual([]);
    expect(Date.now() - start).toBeLessThan(5000);
  });

  test('the effects of a recursive local function still reach the function', () => {
    const { diagnostics } = run(`function g(n: integer) pure -> real {
  let total = 0
  function r(k) { total += random(); if k > 0 { r(k - 1) } }
  r(n)
  total
}
g(2)`);
    expect(diagnostics.some((d) => d.includes('random'))).toBe(true);
  });
});

describe('CE-3064: CASES THAT KEEP THE GENERAL RULE', () => {
  test('a recursive local function that writes a variable outside the function', () => {
    expectScopeError(`let calls = 0
function g(n: integer) -> integer {
  function visit(k) { calls += 1; if k > 0 { visit(k - 1) } }
  visit(n)
  calls
}
g(3)`);
  });

  test('a recursive local function called from a lambda', () => {
    expectScopeError(`function g(n: integer) -> integer {
  let calls = 0
  function visit(k) { calls += 1; if k > 0 { visit(k - 1) } }
  map(x => visit(x), [n])
  calls
}
g(3)`);
  });

  test('a recursive local function that the function returns', () => {
    expectScopeError(`function g(n: integer) {
  let calls = 0
  function visit(k) { calls += 1; if k > 0 { visit(k - 1) } }
  visit(n)
  [calls, visit]
}
g(3)`);
  });

  test('a local function called by one that the function keeps', () => {
    // `call2` is stored in a list, so `push`, which it calls, can run
    // after the call of `g`.
    expectScopeError(`function g() {
  let sp = 0
  function push() { sp += 1 }
  function call2() { push() }
  call2()
  [sp, call2]
}
g()`);
  });

  test('a local function that a lambda in another local function calls', () => {
    expectScopeError(`function g() -> integer {
  let sp = 0
  function push() { sp += 1 }
  function each(xs) { map(x => push(), xs) }
  each([1, 2])
  sp
}
g()`);
  });
});
