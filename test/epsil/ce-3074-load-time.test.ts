import { ComputeEngine } from '../../src/compute-engine';
import { calledParametersWalkCount } from '../../src/compute-engine/boxed-expression/effects-inference';
import { cycleMembersLiteralReadCount } from '../../src/compute-engine/boxed-expression/declared-parameter-result';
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
