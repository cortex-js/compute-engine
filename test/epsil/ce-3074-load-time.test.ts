import { ComputeEngine } from '../../src/compute-engine';
import { calledParametersWalkCount } from '../../src/compute-engine/boxed-expression/effects-inference';
import { cycleMembersLiteralReadCount } from '../../src/compute-engine/boxed-expression/declared-parameter-result';
import { effectsDerivationCount } from '../../src/compute-engine/boxed-expression/effects-derivations';
import { checkSource } from '../../src/cli/check';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3074: the time to load or check a program grew with the square of the
// number of its functions. Each definition walked again the bodies of the
// functions it calls, transitively, to find the parameters they call
// (`scanCalledParameters()`, `effects-inference.ts`), and the search of the
// other functions of a cycle of calls read the functions that each callee
// reaches once for each callee (`cycleMembers()`,
// `declared-parameter-result.ts`). The tests count that work, not time.
//

/** A program of `n` functions in which function `k` calls functions
 * `k - 1` and `k / 2` in a loop, with its list parameter as an operand. */
function chain(n: number): string {
  const lines = [
    'function f0(xs: list, n: integer) -> integer { n + length(xs) }',
  ];
  for (let k = 1; k < n; k++)
    lines.push(`function f${k}(xs: list, n: integer) -> integer {
  let t = 0
  for x in xs { if x > n { t = t + f${k - 1}(xs, n - 1) } else { t = t + f${Math.floor(k / 2)}(xs, n) } }
  t
}`);
  lines.push(`f${n - 1}([1, 2], 3)`);
  return lines.join('\n');
}

/** The work of `action` on a fresh engine: the walks of a body by the scan
 * of called parameters, and the literals that the search of cycle members
 * reads. */
function work(action: (ce: ComputeEngine) => void): {
  walks: number;
  reads: number;
} {
  const ce = new ComputeEngine();
  const walks = calledParametersWalkCount();
  const reads = cycleMembersLiteralReadCount();
  action(ce);
  return {
    walks: calledParametersWalkCount() - walks,
    reads: cycleMembersLiteralReadCount() - reads,
  };
}

describe('CE-3074: the work to load a program is linear in its functions', () => {
  for (const [label, action] of [
    ['check', (ce: ComputeEngine, src: string) => checkEpsil(ce, src)],
    ['run', (ce: ComputeEngine, src: string) => executeEpsil(ce, src)],
  ] as const) {
    test(`${label}: each body is walked a bounded number of times`, () => {
      for (const n of [20, 40, 80]) {
        const { walks } = work((ce) => action(ce, chain(n)));
        expect(walks).toBeLessThanOrEqual(4 * n);
      }
    });

    test(`${label}: the search of cycle members reads each callee once`, () => {
      const small = work((ce) => action(ce, chain(20))).reads;
      const large = work((ce) => action(ce, chain(80))).reads;
      // Quadratic in the number of functions, not cubic: each definition
      // reads the functions it reaches once.
      expect(large).toBeLessThanOrEqual(20 * small);
    });
  }

  test('the program still gives its value', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(ce, chain(40));
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.value.toString()).toBe('320');
  });
});

describe('CE-3192: the check keeps the derived effects of a function', () => {
  /** A program of `n` functions in which function `k` calls functions
   * `k - 1` and `k / 2`, and function 0 calls a function held by a
   * variable: each one re-derives its effects when it is read
   * (`_makeLiteralEffectsDeriver()`). With `cycle`, function 0 also calls
   * function `n - 1`, so that every function is in one cycle of calls. */
  function derivedChain(n: number, cycle = false): string {
    const lines = [
      'let h = (x) => x + 1',
      cycle
        ? `function f0(n: integer) -> integer { if n > 0 { h(n) + f${n - 1}(n - 1) } else { 0 } }`
        : 'function f0(n: integer) -> integer { h(n) }',
    ];
    for (let k = 1; k < n; k++)
      lines.push(
        `function f${k}(n: integer) -> integer { if n > 0 { f${k - 1}(n - 1) + f${Math.floor(k / 2)}(n - 2) } else { 0 } }`
      );
    lines.push(`f${n - 1}(3)`);
    return lines.join('\n');
  }

  /** The derivations of `action` on a fresh engine. */
  function derivations(action: (ce: ComputeEngine) => void): number {
    const before = effectsDerivationCount();
    action(new ComputeEngine());
    return effectsDerivationCount() - before;
  }

  test('the derivations grow with the square of the functions, not with the paths', () => {
    for (const n of [10, 20, 40]) {
      // Each definition reads the functions it reaches again. A check that
      // kept no derived set made 384,704 derivations for n = 10.
      const count = derivations((ce) =>
        expect(checkEpsil(ce, derivedChain(n)).diagnostics).toEqual([])
      );
      expect(count).toBeLessThanOrEqual(2 * n * n);
    }
  });

  test('in a cycle of calls, the derivations of a check grow with the square of the functions', () => {
    // A set that read the partial set of a derivation in progress is kept
    // while that derivation runs: without it, the check of a cycle of 12
    // functions took more than 2 minutes.
    for (const n of [10, 20, 40]) {
      const check = derivations((ce) =>
        expect(checkEpsil(ce, derivedChain(n, true)).diagnostics).toEqual([])
      );
      expect(check).toBeLessThanOrEqual(2 * n * n);
    }
  });

  test('in a cycle of calls, the derivations of a run stay polynomial', () => {
    // Exponential before CE-3192 (the run of 8 functions took 4.3 s). The
    // count still grows faster than the square in a run (CE-3315): 581 and
    // 3,548 derivations for 10 and 20 functions.
    for (const n of [10, 20]) {
      const run = derivations((ce) =>
        expect(executeEpsil(ce, derivedChain(n, true)).diagnostics).toEqual([])
      );
      expect(run).toBeLessThanOrEqual(10 * n * n);
    }
  });

  test('a set derived in a check is not served after it', () => {
    const ce = new ComputeEngine();
    // `area` declares no effects: its effects are the union of those of its
    // implementations, and `g` derives its own set from that union.
    expect(
      executeEpsil(
        ce,
        `protocol Shape {
  function area(self: Self) -> integer
}
type string is Shape {
  function area(self: Self) -> integer { 1 }
}
function g(s: string) -> integer { area(s) }`
      ).diagnostics
    ).toEqual([]);
    const g = () => ce.lookupDefinition('g')?.operator?.signature.toString();
    expect(g()).toBe('(s: string) -> integer');
    // In the check, an implementation that draws a random number joins the
    // union, and `p`, which calls `g`, draws one too.
    const r = checkSource(
      `type integer is Shape {
  function area(self: Self) -> integer { Random(); 2 }
}
function p(s: string) -> integer { g(s) }`,
      undefined,
      { effects: true, engine: ce }
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.effects?.map((e) => [e.name, e.effects])).toEqual([
      ['p', ['random']],
    ]);
    // The check puts the conformance back: `g` is pure again. The rollback
    // also moves the conformance version, so this case does not need the
    // static-check epoch: no write of a check is known that is put back
    // with no event, the case that the epoch guards.
    expect(g()).toBe('(s: string) -> integer');
  });

  test('mutually recursive functions with derived effects check and run', () => {
    const source = `let h = (x) => x + 1
function even(n: integer) -> integer { if n == 0 { h(0) } else { odd(n - 1) } }
function odd(n: integer) -> integer { if n == 0 { 0 } else { even(n - 1) } }
even(4)`;
    expect(checkEpsil(new ComputeEngine(), source).diagnostics).toEqual([]);
    const r = executeEpsil(new ComputeEngine(), source);
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('1');
  });
});

describe('CE-3074: a parameter call found again when a definition changes', () => {
  const REFUSED =
    'changes a variable outside it or makes an assumption: declare the `scope` effect';

  /** The first error of a run of `source`, or its value. */
  function run(source: string): { error?: string; value?: string } {
    const ce = new ComputeEngine();
    const r = executeEpsil(ce, source);
    const err = r.diagnostics.find((d) => d.severity === 'error');
    return err !== undefined
      ? { error: String(err.message) }
      : { value: r.value.toString() };
  }

  test('a callee defined after its caller calls the callback: a proven write', () => {
    // `outer` is read first when `inner` has no definition, and its
    // parameter is then not a call; it is when `scene` reads it again.
    const r = run(`let r = 1
function outer(h) { inner(h) }
function inner(g) { g(1) }
function scene() { outer(e => do { r = r + 1 }) }
[scene(), r]`);
    expect(r.error).toContain(REFUSED);
  });

  test('the same program with `scope` declared runs', () => {
    expect(
      run(`let r = 1
function outer(h) { inner(h) }
function inner(g) { g(1) }
function scene() scope { outer(e => do { r = r + 1 }) }
[scene(), r]`)
    ).toEqual({ value: '["Nothing",2]' });
  });

  test('a callee that keeps the callback: no proven write', () => {
    expect(
      run(`let r = 1
function outer(h) { inner(h) }
function inner(g) { [g] }
function scene() { outer(e => do { r = r + 1 }) }
[length(scene()), r]`)
    ).toEqual({ value: '[1,1]' });
  });

  test('a chain of callees, each defined after its caller', () => {
    const r = run(`let r = 1
function a(h) { b(h) }
function b(h) { c(h) }
function c(h) { h(1) }
function scene() { a(e => do { r = r + 1 }) }
[scene(), r]`);
    expect(r.error).toContain(REFUSED);
  });
});
