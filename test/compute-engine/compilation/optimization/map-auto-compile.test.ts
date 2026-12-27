import { ComputeEngine } from '../../../../src/compute-engine';
import { BigDecimal } from '../../../../src/big-decimal';
import {
  _mapAutoCompileStats as stats,
  _resetMapAutoCompileStats,
} from '../../../../src/compute-engine/library/map-auto-compile';
import { withRandomSeedFrame } from '../../../../src/compute-engine/boxed-expression/utils';
import { _clearElementMemoForTest } from '../../../../src/compute-engine/boxed-expression/collection-element-memo';

/**
 * Auto-compilation of lazy-`Map` element lambdas on numeric drains
 * (design: docs/COMPILATION-MODEL.md, ratified
 * 2026-07-19).
 *
 * Every test asserts **counter deltas** on `_mapAutoCompileStats` (reset
 * before each test), so an all-interpreter implementation cannot pass.
 *
 * `precision = 'machine'` mutates the GLOBAL `BigDecimal.precision` static,
 * so it is snapshotted and restored (see `arithmetic.test.ts` precedent).
 */

let savedPrecision: number;
let ce: ComputeEngine;

beforeAll(() => {
  savedPrecision = BigDecimal.precision;
  ce = new ComputeEngine();
  ce.precision = 'machine';
});

afterAll(() => {
  BigDecimal.precision = savedPrecision;
});

beforeEach(() => {
  _resetMapAutoCompileStats();
  ce.jit = 'auto';
});

/** Map a user function over `Range(1, n)` (n > 100 → lazy `Map`),
 * evaluate, and return the evaluated lazy Map. A call `f(Range(1, n))` of a
 * function with an untyped parameter binds the range whole, so the map is
 * explicit. */
function broadcast(fnName: string, n: number) {
  return ce.box(['Map', fnName, ['Range', 1, n]]).evaluate();
}

/** Drain a collection's elements as machine floats. */
function drainRe(expr: any): number[] {
  return [...expr.each()].map((x: any) => x.re);
}

describe('Map auto-compile', () => {
  // ── 1. Repro-shaped drain: digit parity + counters ─────────────────────
  test('repro-shaped drain: compiled, digit parity vs interpreter', () => {
    ce.assign(
      'f1',
      ce.box(['Function', ['Add', ['Sin', 'x'], ['Power', 'x', 2]], 'x'])
    );
    const m = broadcast('f1', 500);
    expect(m.operator).toBe('Map');

    const compiled = drainRe(m.N());
    expect(stats.attempts).toBe(1);
    expect(stats.compiledHits).toBe(500);
    expect(compiled).toHaveLength(500);

    // Digit parity vs the machine-precision interpreter (jit off).
    ce.jit = 'off';
    const interpreted = drainRe(m.N());
    ce.jit = 'auto';
    expect(compiled).toEqual(interpreted);
  });

  // ── 2. Cache identity ──────────────────────────────────────────────────
  test('memoized rewrap: second drain reuses the compiled function', () => {
    ce.assign('f2', ce.box(['Function', ['Sin', 'x'], 'x']));
    const m = broadcast('f2', 150);

    // The item-39 rewrap is memoized: one logical Map → one rewrapped
    // instance, so per-instance state survives repeated `.N()`.
    expect(m.N()).toBe(m.N());

    drainRe(m.N());
    expect(stats.attempts).toBe(1);

    _resetMapAutoCompileStats();
    // Defeat the element memo (the layer ABOVE this one — item 126), which
    // would otherwise serve the second drain without consulting the compiled
    // function at all.
    _clearElementMemoForTest(m.N());
    drainRe(m.N());
    expect(stats.attempts).toBe(0); // cache hit — no fresh compile
    expect(stats.compiledHits).toBe(150);
  });

  test('re-boxed copy is a new original and runs cold (item-40 contract)', () => {
    ce.assign('f2b', ce.box(['Function', ['Sin', 'x'], 'x']));
    const m = broadcast('f2b', 120);
    drainRe(m.N());
    expect(stats.attempts).toBe(1);

    const copy = ce.box(m.json).evaluate();
    _resetMapAutoCompileStats();
    drainRe(copy.N());
    expect(stats.attempts).toBe(1); // fresh instance → fresh attempt
  });

  // ── 3. Exactness contract ──────────────────────────────────────────────
  test('plain evaluate() drain stays exact/symbolic, no attempt', () => {
    ce.assign('f3', ce.box(['Function', ['Sin', 'x'], 'x']));
    const m = broadcast('f3', 150);
    const first = [...m.each()][0];
    expect(first.toString()).toBe('sin(1)'); // exact, not 0.841…
    expect(stats.attempts).toBe(0);
  });

  // ── 4. Precision gate ──────────────────────────────────────────────────
  test('bignum precision (including the default 21) never attempts', () => {
    ce.precision = 21; // the DEFAULT engine precision — bignum-preferred
    ce.assign('f4', ce.box(['Function', ['Sin', 'x'], 'x']));
    const m = broadcast('f4', 150);
    const els = [...m.N().each()];
    expect(stats.attempts).toBe(0);
    // Bignum digits intact: sin(1) to 21 digits, beyond float64.
    expect(els[0].toString()).toMatch(/^0\.841470984807896506/);

    ce.precision = 50;
    const m2 = broadcast('f4', 150);
    drainRe(m2.N());
    expect(stats.attempts).toBe(0);

    ce.precision = 'machine';
    const m3 = broadcast('f4', 150);
    drainRe(m3.N());
    expect(stats.attempts).toBe(1); // machine → fires
  });

  // ── 5. Invalidation ────────────────────────────────────────────────────
  test('reassigning a captured symbol between drains recompiles', () => {
    ce.assign('k5', 3);
    ce.assign('f5', ce.box(['Function', ['Multiply', 'k5', 'x'], 'x']));
    const m = broadcast('f5', 120);
    const v1 = drainRe(m.N());
    expect(stats.attempts).toBe(1);
    expect(v1[1]).toBe(6); // 3·2

    ce.assign('k5', 4);
    _resetMapAutoCompileStats();
    const v2 = drainRe(m.N());
    expect(stats.recompiles).toBe(1); // dep changed → fresh compile
    expect(v2[1]).toBe(8); // 4·2
  });

  test('reassigning an unrelated symbol revalidates without recompiling', () => {
    ce.assign('k5b', 3);
    ce.assign('unrelated5', 1); // pre-declare: only a REASSIGNMENT of an
    //                             existing def bumps the mutation axis
    ce.assign('f5b', ce.box(['Function', ['Multiply', 'k5b', 'x'], 'x']));
    const m = broadcast('f5b', 120);
    drainRe(m.N());

    ce.assign('unrelated5', 42); // bumps the global mutation axis
    _resetMapAutoCompileStats();
    // Defeat the element memo (the layer above, item 126): since it became
    // dependency-precise it too survives an unrelated assign and would serve
    // this drain without consulting the compiled function. This test pins that
    // the COMPILE cache keeps its record when no dependency changed.
    _clearElementMemoForTest(m.N());
    drainRe(m.N());
    expect(stats.revalidations).toBeGreaterThan(0); // the deps were checked…
    expect(stats.recompiles).toBe(0); // …and they are unchanged: kept
    expect(stats.compiledHits).toBe(120);
  });

  test('mid-drain reassignment is honored on the next element', () => {
    ce.assign('k5c', 10);
    ce.assign('f5c', ce.box(['Function', ['Multiply', 'k5c', 'x'], 'x']));
    const m = broadcast('f5c', 120);
    const it = m.N().each();
    expect(it.next().value!.re).toBe(10); // 10·1
    ce.assign('k5c', 100);
    expect(it.next().value!.re).toBe(200); // 100·2 — the interpreter's
    expect(stats.recompiles).toBe(1); //     per-element re-read semantics
  });

  // ── 6. Transitive captures ─────────────────────────────────────────────
  test('captures through a called user function invalidate correctly', () => {
    ce.assign('k6', 2);
    ce.assign('h6', ce.box(['Function', ['Multiply', 'k6', 'x'], 'x']));
    ce.assign('g6', ce.box(['Function', ['Add', ['h6', 'x'], 1], 'x']));
    const m = broadcast('g6', 120);
    const v1 = drainRe(m.N());
    expect(stats.attempts).toBe(1);
    expect(v1[0]).toBe(3); // 2·1+1

    ce.assign('k6', 5);
    _resetMapAutoCompileStats();
    const v2 = drainRe(m.N());
    expect(stats.recompiles).toBe(1);
    expect(v2[0]).toBe(6); // 5·1+1
  });

  test('an interleaved Sum (ephemeral index writes) does not invalidate', () => {
    ce.assign('f6b', ce.box(['Function', ['Sin', 'x'], 'x']));
    const m = broadcast('f6b', 120);
    drainRe(m.N());

    // Ephemeral loop-index writes must not bump the mutation axis
    // (item-38 semantics).
    expect(ce.box(['Sum', 'i6', ['Limits', 'i6', 1, 5]]).evaluate().re).toBe(
      15
    );

    _resetMapAutoCompileStats();
    // Defeat the element memo (item 126), which also survives the
    // interleaved Sum and would serve the drain without touching the
    // compiled function; this test pins the COMPILE cache's behavior.
    _clearElementMemoForTest(m.N());
    drainRe(m.N());
    expect(stats.attempts).toBe(0);
    expect(stats.recompiles).toBe(0);
    expect(stats.compiledHits).toBe(120);
  });

  test('an assume() between drains forces a recompile (semantic epoch)', () => {
    ce.assign('f6c', ce.box(['Function', ['Sin', 'x'], 'x']));
    const m = broadcast('f6c', 120);
    const v1 = drainRe(m.N());
    expect(stats.attempts).toBe(1);

    // A global-semantics event on a symbol NO dep of the compiled function
    // mentions. The dep walk therefore sees nothing changed and would keep
    // the record — but compile-time
    // canonicalization may have consulted assumptions, so the compiled code
    // is potentially stale. `ce._worldVersion` is what forces the recompile
    // (2026-08-02 dependency-precise invalidation design, §4).
    // UPPERCASE per the boolean-retyping convention: this file's engine is
    // shared across tests.
    ce.assume(ce.parse('A_{6c} > 0'));

    _resetMapAutoCompileStats();
    // Defeat the element memo (the layer above), which would otherwise serve
    // the drain without consulting the compiled function.
    _clearElementMemoForTest(m.N());
    const v2 = drainRe(m.N());
    expect(stats.recompiles).toBe(1);
    expect(stats.compiledHits).toBe(120);
    expect(v2).toEqual(v1);
  });

  // ── 7. Randomness is ELIGIBLE (the purity gate is gone) ────────────────
  // The 2026-07-25 Random family redesign deletes the `pure: false` gate (§6):
  // per-sample-point draws must stay in the hot path. Compiled draws go
  // through `_SYS.drawNextRandomNumber()` → `ce._random()`, the same primitive
  // the interpreter uses, so parity is by construction. Bit-parity itself is
  // pinned by `random-compile.test.ts`; here only ELIGIBILITY is asserted.
  test('a Random-containing body IS auto-compiled', () => {
    ce.assign('f7', ce.box(['Function', ['Add', 'x', ['Random']], 'x']));
    const m = broadcast('f7', 120);
    const els = drainRe(m.N());
    expect(stats.attempts).toBe(1);
    expect(stats.compiledHits).toBe(120);
    // Each element drew its own value (unframed here, so live).
    expect(els[0]).toBeGreaterThanOrEqual(1);
    expect(els[0]).toBeLessThanOrEqual(2);
    expect(new Set(els.map((v, i) => v - (i + 1))).size).toBeGreaterThan(1);
  });

  // The fail-closed path that REPLACES the purity gate: eligibility is now the
  // compiler's own D6 question — does a handler exist? `Assume` has none.
  test('an Assume-containing body still falls back to the interpreter', () => {
    // `Assume` is an escaping write, so the definition must state the
    // `scope` contract to install (the default-`!scope` ceiling); the
    // `effects:` flag states it without pinning a signature.
    ce.declare('f7b', {
      effects: ['scope'],
      evaluate: ce.box([
        'Function',
        ['Block', ['Assume', ['Greater', 'q7', 0]], 'x'],
        'x',
      ]),
    });
    const m = broadcast('f7b', 120);
    const els = drainRe(m.N());
    expect(stats.attempts).toBe(1); // one attempt…
    expect(stats.compiledHits).toBe(0); // …no compiled elements
    expect(els.slice(0, 3)).toEqual([1, 2, 3]);

    // Structural ineligibility is permanent: zero attempts on later drains.
    _resetMapAutoCompileStats();
    drainRe(m.N());
    expect(stats.attempts).toBe(0);
  });

  // ── 8. Free symbols ────────────────────────────────────────────────────
  test('an unbound free symbol blocks compile; assigning re-enables', () => {
    ce.assign('f8', ce.box(['Function', ['Add', 'x', 'q8'], 'x']));
    const m = broadcast('f8', 120);
    const els = [...m.N().each()];
    expect(stats.attempts).toBe(1);
    expect(stats.compiledHits).toBe(0);
    // The interpreter returns symbolic elements (q8 has no value).
    expect(els[0].toString()).toContain('q8');

    ce.assign('q8', 2);
    _resetMapAutoCompileStats();
    const els2 = drainRe(m.N());
    expect(stats.attempts).toBe(1); // the {symbol} mark cleared
    expect(stats.compiledHits).toBe(120);
    expect(els2[0]).toBe(3);
  });

  // ── 9. Runner ABI ──────────────────────────────────────────────────────
  test('a non-numeric source row falls back per-row', () => {
    // A 120-element list with one valueless symbol at position 3.
    const items: unknown[] = Array.from({ length: 120 }, (_, i) => i + 1);
    items[2] = 'w9'; // undeclared symbol
    const m = ce.box(['Sin', ['List', ...(items as number[])]]).evaluate();
    expect(m.operator).toBe('Map');
    const els = [...m.N().each()];
    expect(stats.compiledHits).toBe(119);
    expect(stats.elementFallbacks).toBe(1);
    expect(els[2].toString()).toContain('w9'); // symbolic element preserved
    expect(els[0].re).toBeCloseTo(Math.sin(1), 12);
  });

  test('a boolean-returning body is a permanent ABI failure', () => {
    ce.assign('f9', ce.box(['Function', ['Greater', 'x', 5], 'x']));
    const m = broadcast('f9', 120);
    const els = [...m.N().each()];
    expect(stats.attempts).toBe(1);
    expect(stats.compiledHits).toBe(0);
    expect(stats.elementFallbacks).toBeGreaterThanOrEqual(1);
    expect(els[0].toString()).toMatch(/False/); // interpreter result

    _resetMapAutoCompileStats();
    drainRe(m.N());
    expect(stats.attempts).toBe(0); // 'abi' is permanent
  });

  describe('a complex element', () => {
    // A list of `n` complex floats. Past 100 elements, a broadcast over it
    // is a lazy `Map`.
    const complexList = (n: number) =>
      Array.from({ length: n }, (_, k) => ['Complex', 0.5 + k, 1.25]);

    /** The first two elements of a drain of `expr`, compiled and with the
     * interpreter (`ce.jit = 'off'`). */
    function bothRoutes(expr: () => any): [string[], string[]] {
      const first2 = (m: any) => [...m.each()].slice(0, 2).map(String);
      const compiled = first2(expr());
      ce.jit = 'off';
      try {
        return [compiled, first2(expr())];
      } finally {
        ce.jit = 'auto';
      }
    }

    test('the conjugate of a long list of complex numbers under N()', () => {
      ce.assign('cz1', ce.box(['List', ...complexList(101)]));
      const [compiled, interpreted] = bothRoutes(() =>
        ce.box(['Conjugate', 'cz1']).N()
      );
      expect(compiled).toEqual(['(0.5 - 1.25i)', '(1.5 - 1.25i)']);
      expect(compiled).toEqual(interpreted);
    });

    test('a parameter with no annotation: the interpreter computes the element', () => {
      ce.assign('cz2', ce.box(['List', ...complexList(120)]));
      // The compiled code reads `z` as a real number: `Real(z)` is `z`, and
      // `Imaginary(z)` is `0`.
      for (const body of [
        ['Real', 'z'],
        ['Add', ['Imaginary', 'z'], 0.5],
      ]) {
        _resetMapAutoCompileStats();
        const [compiled, interpreted] = bothRoutes(() =>
          ce.box(['Map', ['Function', ['N', body], 'z'], 'cz2']).evaluate()
        );
        expect(compiled).toEqual(interpreted);
        expect(stats.compiledHits).toBe(0);
        expect(stats.elementFallbacks).toBe(120);
      }
      expect(
        ce
          .box(['Map', ['Function', ['N', ['Real', 'z']], 'z'], 'cz2'])
          .evaluate()
          .at(2)!
          .toString()
      ).toBe('1.5');
    });

    test('a parameter annotated complex: the compiled code computes the element', () => {
      ce.assign('cz3', ce.box(['List', ...complexList(120)]));
      const [compiled, interpreted] = bothRoutes(() =>
        ce
          .box([
            'Map',
            ['Function', ['N', ['Conjugate', 'z']], ['Typed', 'z', "'complex'"]],
            'cz3',
          ])
          .evaluate()
      );
      expect(compiled).toEqual(['(0.5 - 1.25i)', '(1.5 - 1.25i)']);
      expect(compiled).toEqual(interpreted);
      expect(stats.compiledHits).toBe(120);
      expect(stats.elementFallbacks).toBe(0);
    });

    test('two sources: the annotation of each parameter decides for its own source', () => {
      ce.assign('cz4', ce.box(['List', ...complexList(120)]));
      ce.assign(
        'cr4',
        ce.box(['List', ...Array.from({ length: 120 }, (_, k) => k + 0.25)])
      );
      const body = ['N', ['Add', ['Conjugate', 'z'], 'w']];
      // The complex source is the second one, and its parameter is annotated.
      let [compiled, interpreted] = bothRoutes(() =>
        ce
          .box([
            'Map',
            ['Function', body, 'w', ['Typed', 'z', "'complex'"]],
            'cr4',
            'cz4',
          ])
          .evaluate()
      );
      expect(compiled).toEqual(['(0.75 - 1.25i)', '(2.75 - 1.25i)']);
      expect(compiled).toEqual(interpreted);
      expect(stats.compiledHits).toBe(120);
      expect(stats.elementFallbacks).toBe(0);

      // The annotation is on the parameter of the real source: each complex
      // element is computed by the interpreter.
      _resetMapAutoCompileStats();
      [compiled, interpreted] = bothRoutes(() =>
        ce
          .box([
            'Map',
            ['Function', body, ['Typed', 'w', "'complex'"], 'z'],
            'cr4',
            'cz4',
          ])
          .evaluate()
      );
      expect(compiled).toEqual(['(0.75 - 1.25i)', '(2.75 - 1.25i)']);
      expect(compiled).toEqual(interpreted);
      expect(stats.compiledHits).toBe(0);
      expect(stats.elementFallbacks).toBe(120);
    });
  });

  // ── 10. NaN double-check ───────────────────────────────────────────────
  test('√x over [4, −4]: domain-crossing element gets the interpreter value', () => {
    // User-authored marked Map (shape-identical to the rewrap marker —
    // deliberately covered, D2 route table).
    const m = ce.box([
      'Map',
      ['Function', ['N', ['Sqrt', 'x10']], 'x10'],
      ['List', 4, -4],
    ]);
    const els = [...m.each()];
    expect(els[0].re).toBe(2);
    expect(els[1].re).toBe(0); // 2i: pure imaginary
    expect(els[1].im).toBe(2);
    // The drain compiles in the default mode, `'strict'`: the unknown-sign
    // radical stays on the real lane, so `√(−4)` is `NaN` in the compiled
    // lambda, and the interpreter double-check computes that element. The
    // value is the interpreter's `2i`, as it was when the removed `'auto'`
    // mode promoted the radical and the compiled lambda served both
    // elements.
    expect(stats.compiledHits).toBe(1);
    expect(stats.nanDoubleChecks).toBe(1);
  });

  // ── 11. Failure semantics: deadline ────────────────────────────────────
  test('a deadline during a drain propagates; a later drain succeeds', () => {
    ce.assign('f11', ce.box(['Function', ['Sin', 'x'], 'x']));
    const m = ce.box(['f11', ['Range', 1, 2_000_000]]).evaluate();
    expect(() =>
      ce.withTimeLimit(1, () => {
        for (const _ of m.N().each()) {
          /* drain until the every-K deadline check trips */
        }
      })
    ).toThrow();

    // No mark was left: a drain with a fresh budget compiles and runs.
    _resetMapAutoCompileStats();
    const it = m.N().each();
    for (let i = 0; i < 300; i++) it.next();
    expect(stats.compiledHits).toBeGreaterThan(0);
  });

  // ── 12. Tolerance stamp ────────────────────────────────────────────────
  test('changing ce.tolerance between drains recompiles', () => {
    const savedTolerance = ce.tolerance;
    try {
      ce.assign(
        'f12',
        ce.box([
          'Function',
          ['If', ['Equal', 'x', 2], ['Add', 'x', 100], 'x'],
          'x',
        ])
      );
      const m = broadcast('f12', 120);
      drainRe(m.N());
      expect(stats.attempts).toBe(1);

      ce.tolerance = 1e-5; // baked by the equality codegen → stamp mismatch
      _resetMapAutoCompileStats();
      drainRe(m.N());
      expect(stats.recompiles).toBe(1);
    } finally {
      ce.tolerance = savedTolerance;
    }
  });

  // ── 13. Runtime throw ──────────────────────────────────────────────────
  test('runaway compiled recursion surfaces RangeError, not fallback', () => {
    ce.assign('r13', ce.box(['Function', ['Add', ['r13', 'x'], 1], 'x']));
    const m = broadcast('r13', 120);
    expect(() => [...m.N().each()]).toThrow(RangeError);
  });

  // ── 14. Routes ─────────────────────────────────────────────────────────
  test('at()-only access after .N() compiles', () => {
    ce.assign('f14', ce.box(['Function', ['Sin', 'x'], 'x']));
    const m = broadcast('f14', 150);
    const n = m.N();
    expect(n.at(3)!.re).toBeCloseTo(Math.sin(3), 12);
    expect(stats.attempts).toBe(1);
    expect(stats.compiledHits).toBe(1);
  });

  test('addN broadcast drain compiles', () => {
    const m = ce.box(['Add', ['Range', 1, 200], 0.5]).N();
    expect(m.operator).toBe('Map');
    const els = drainRe(m);
    expect(els[0]).toBe(1.5);
    expect(stats.compiledHits).toBe(200);
  });

  test('explicit materialization stays interpreted (documented v1 gap)', () => {
    ce.assign('f14b', ce.box(['Function', ['Sin', 'x'], 'x']));
    const m = broadcast('f14b', 150);
    // The materialization drain walks the UNMARKED original (it runs before
    // the item-39 rewrap in `_computeValue`), so it does not attempt.
    const materialized = m.evaluate({ materialization: true });
    expect(materialized.operator).toBe('List');
    expect(stats.attempts).toBe(0);
  });

  // ── 15. Silence ────────────────────────────────────────────────────────
  test('no console output on any auto-compile path', () => {
    const spy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      ce.assign('f15', ce.box(['Function', ['Sin', 'x'], 'x']));
      drainRe(broadcast('f15', 120).N()); // compiled path
      ce.assign('f15b', ce.box(['Function', ['Add', 'x', ['Random']], 'x']));
      drainRe(broadcast('f15b', 120).N()); // structural no-compile path
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  // ── D7: the ce.jit flag ────────────────────────────────────────────────
  test("ce.jit = 'off' disables the Map path (interpreter parity)", () => {
    ce.assign('f16', ce.box(['Function', ['Sin', 'x'], 'x']));
    const m = broadcast('f16', 120);
    ce.jit = 'off';
    const els = drainRe(m.N());
    expect(stats.attempts).toBe(0);
    expect(els[0]).toBeCloseTo(Math.sin(1), 12);
  });

  // ── Review-round regressions (2026-07-19 staged review) ────────────────
  test('redefining a called user FUNCTION recompiles (operator-def identity)', () => {
    // The binding wrapper survives `ce.assign('h', newLambda)` — only the
    // inner operator def is swapped, and operator defs have no
    // `_writeVersion` — so the dep snapshot must compare operator-def
    // identity or the outdated compiled body is kept.
    ce.assign('hr1', ce.box(['Function', ['Multiply', 2, 'x'], 'x']));
    ce.assign('gr1', ce.box(['Function', ['Add', ['hr1', 'x'], 1], 'x']));
    const m = broadcast('gr1', 120);
    expect(drainRe(m.N())[0]).toBe(3); // 2·1+1

    ce.assign('hr1', ce.box(['Function', ['Multiply', 10, 'x'], 'x']));
    _resetMapAutoCompileStats();
    expect(drainRe(m.N())[0]).toBe(11); // 10·1+1 — not the stale 3
    expect(stats.recompiles).toBe(1);
  });

  test('redefining a SUBSTITUTED collection-valued callee recompiles', () => {
    // A definition body has its nested collection-valued calls substituted
    // before it is emitted (`inlineCollectionValuedCallsInDefinitionBody`,
    // `compilation/base-compiler.ts`), so the emitted source of `wr1` holds a
    // copy of `vr1`'s body and never names `vr1` at all. The capture set must
    // record it all the same, or the stale copy is served after `vr1` changes.
    ce.assign(
      'vr1',
      ce.box([
        'Function',
        [
          'List',
          ['Add', 'x', 1],
          ['Add', 'x', 2],
          ['Add', 'x', 3],
          ['Add', 'x', 4],
          ['Add', 'x', 5],
        ],
        'x',
      ])
    );
    ce.assign('wr1', ce.box(['Function', ['Min', ['vr1', 'x']], 'x']));
    ce.assign('qr1', ce.box(['Function', ['Add', ['wr1', 'x'], 100], 'x']));
    const m = broadcast('qr1', 120);
    expect(drainRe(m.N())[0]).toBe(102); // min(2,3,4,5,6) + 100

    ce.assign(
      'vr1',
      ce.box([
        'Function',
        [
          'List',
          ['Add', 'x', 10],
          ['Add', 'x', 20],
          ['Add', 'x', 30],
          ['Add', 'x', 40],
          ['Add', 'x', 50],
        ],
        'x',
      ])
    );
    _resetMapAutoCompileStats();
    expect(drainRe(m.N())[0]).toBe(111); // min(11,21,31,41,51) + 100
    expect(stats.recompiles).toBe(1);
  });

  test('changing angularUnit recompiles (compiler-baked input)', () => {
    ce.assign('fr2', ce.box(['Function', ['Sin', 'x'], 'x']));
    const m = broadcast('fr2', 120);
    try {
      expect(drainRe(m.N())[0]).toBeCloseTo(Math.sin(1), 12); // radians

      ce.angularUnit = 'deg';
      _resetMapAutoCompileStats();
      const deg = drainRe(m.N());
      expect(stats.recompiles).toBe(1);
      expect(deg[0]).toBeCloseTo(Math.sin(Math.PI / 180), 12); // sin(1°)

      // Parity with the interpreter under the new unit. The unit-scaled
      // argument goes through different rounding orders on the two routes
      // (compiled `sin(k·x)` vs the interpreter's degree conversion), so
      // agreement is ~1 ulp, not digit-exact — same as the documented
      // complex-power parity contract.
      ce.jit = 'off';
      const interp = drainRe(m.N());
      for (let i = 0; i < deg.length; i++)
        expect(deg[i]).toBeCloseTo(interp[i], 12);
    } finally {
      ce.angularUnit = 'rad';
    }
  });

  test('Block Assign to an ambient symbol is ineligible (upward write)', () => {
    // The interpreter assigns UPWARD to the visible ambient binding (an
    // engine write); the compiled code would emit a bare JS assignment
    // against a constant-folded read — wrong values AND global pollution.
    ce.assign('kr3', 100);
    // The upward write requires the `scope` contract to install (the
    // default-`!scope` ceiling).
    ce.declare('fr3', {
      effects: ['scope'],
      evaluate: ce.box([
        'Function',
        ['Block', ['Assign', 'kr3', 'x'], ['Multiply', 'kr3', 2]],
        'x',
      ]),
    });
    const m = broadcast('fr3', 120);
    const els = drainRe(m.N());
    expect(stats.compiledHits).toBe(0); // ineligible — interpreter serves
    expect(els.slice(0, 3)).toEqual([2, 4, 6]); // interpreter semantics
  });

  test('literal loop bounds above the trip cap are ineligible', () => {
    // An over-cap Sum would compile into an unguarded loop that no deadline
    // check can interrupt; it must fall back to the (interruptible)
    // interpreter. In-cap big-ops still compile. The 150k-term interpreted sum
    // runs unbounded (no enclosing span); this test is about compile
    // eligibility, not evaluation speed.
    const over = ce.box([
      'Map',
      ['Function', ['N', ['Sum', 'j4', ['Limits', 'j4', 1, 150_000]]], 'x4'],
      ['List', 1, 2],
    ]);
    expect(over.at(1)!.re).toBe((150_000 * 150_001) / 2);
    expect(stats.attempts).toBe(1);
    expect(stats.compiledHits).toBe(0);

    _resetMapAutoCompileStats();
    const inCap = ce.box([
      'Map',
      ['Function', ['N', ['Sum', 'j5', ['Limits', 'j5', 1, 50]]], 'x5'],
      ['List', 1, 2],
    ]);
    expect(inCap.at(1)!.re).toBe(1275);
    expect(stats.compiledHits).toBe(1);
  });

  test('IsPrime of an integer beyond the safe range: the interpreter computes it', () => {
    // The compiled `IsPrime` reads a double and throws a `RangeError` when
    // the double is beyond the safe integers. At x = 61, `2^x − 1` is the
    // Mersenne prime 2305843009213693951, but its double is 2^61. The
    // interpreter computes the predicate on the exact integer.
    ce.assign(
      'fip',
      ce.box([
        'Function',
        ['If', ['IsPrime', ['Subtract', ['Power', 2, 'x'], 1]], 0.5, 0.25],
        'x',
      ])
    );
    const m = broadcast('fip', 150);
    const values = drainRe(m.N());
    expect(stats.attempts).toBe(1);
    expect(values[60]).toBe(0.5); // x = 61: prime
    expect(values[61]).toBe(0.25); // x = 62: not prime
    expect(values[30]).toBe(0.5); // x = 31: prime
  });

  test('at()-only access recovers after a free symbol is assigned', () => {
    ce.assign('fr5', ce.box(['Function', ['Add', 'x', 'qr5'], 'x']));
    const m = broadcast('fr5', 120);
    const n = m.N();
    expect(n.at(1)!.toString()).toContain('qr5'); // symbolic — no compile
    expect(stats.attempts).toBe(1);

    ce.assign('qr5', 7);
    _resetMapAutoCompileStats();
    // Each at() is its own micro-drain: the cleared {symbol} mark
    // re-attempts without an intervening iterator drain.
    expect(n.at(1)!.re).toBe(8);
    expect(stats.attempts).toBe(1);
    expect(stats.compiledHits).toBe(1);
  });

  // The randomness gate used to be a hardcoded `EXCLUDED_HEADS` name set,
  // deleted 2026-07-25 in favour of the `pure: false` property it duplicated.
  // A name list drifts silently: `'RandomVariate'` sat in it guarding an
  // operator that never existed, and a rename would have made the remaining
  // entries match nothing with no error to say so.
  //
  // These tests guard the property itself rather than a mirror of it.
  describe('randomness eligibility gate', () => {
    test('the impure heads declare `pure: false`', () => {
      // This is now the ONLY thing standing between a random draw and the
      // compiled bake path, so it is asserted directly.
      const engine = new ComputeEngine();
      for (const head of [
        'Random',
        'RandomChoice',
        'RandomSample',
        'RandomShuffle',
      ]) {
        const def = engine.lookupDefinition(head) as
          | { operator?: { pure?: boolean } }
          | undefined;
        expect([head, def?.operator?.pure]).toEqual([head, false]);
      }
    });

    test('a shuffle or sample of a literal collection is not constant', () => {
      // `pure: false` also feeds `isPure` → `isConstant`. Without it the
      // engine believes a random permutation of a literal list is a constant
      // expression, which would license folding it.
      const engine = new ComputeEngine();
      const list = ['List', 1, 2, 3, 4, 5];
      expect(engine.box(['RandomShuffle', list]).isPure).toBe(false);
      expect(engine.box(['RandomShuffle', list]).isConstant).toBe(false);
      expect(engine.box(['RandomSample', list, 2]).isPure).toBe(false);
      expect(engine.box(['RandomSample', list, 2]).isConstant).toBe(false);
    });

    test('a Map over a random draw advances the frame per element', () => {
      // The behaviour the gate exists for, asserted end-to-end: inside a
      // `WithRandomSeed` frame each element's draw advances the frame's
      // counter, so the six values differ. (A compiled Map that baked one
      // constant, or left the counter alone, would repeat a single value.)
      const engine = new ComputeEngine();
      engine.precision = 'machine';
      const drawn = engine
        .box([
          'WithRandomSeed',
          42,
          ['Map', ['Function', ['N', ['Random']], 'i'], ['Range', 1, 6]],
        ])
        .evaluate();
      const values = [...drawn.each()].map((x) => x.re);
      expect(values).toHaveLength(6);
      // Per-element draws, not one baked constant repeated six times.
      expect(new Set(values).size).toBeGreaterThan(1);
    });

    // ── Fallback paths must not DOUBLE-consume draws ─────────────────────
    //
    // The runner calls the compiled function (draws advance), then some paths
    // DISCARD the result and return `undefined` so the interpreter re-evaluates
    // the element — drawing a second time. Without a rollback the frame counter
    // runs ahead of the interpreter's, so every later draw in the frame shifts:
    // invisible to result-only assertions, which is why these compare the
    // TRAILING COUNTER against a jit-off drain, not just the values.
    // (`docs/RANDOMNESS-MODEL.md` §5: a fixed number of indices per operation,
    // whichever implementation serves it.)

    /** Mark the callback itself for numeric compilation. On an unmarked
     * impure Map, .N() now rounds the elements of the shared exact sample
     * (CE-5205), so it would exercise only the rounding wrapper here. */
    function framedDrain(body: any, n: number, jit: 'auto' | 'off') {
      const engine = new ComputeEngine();
      engine.precision = 'machine';
      engine.jit = jit;
      const m = engine
        .box(['Map', ['Function', ['N', body], 'x'], ['Range', 1, n]])
        .evaluate();
      return withRandomSeedFrame(engine, 7, () => {
        const values = [...m.N().each()].map((x) => x.toString());
        return { next: engine._randomFrame!.next, values };
      });
    }

    test('the NaN double-check does not double-consume draws', () => {
      // `(−1)^Random()` is NaN on the compiled path at every element: a
      // VARIABLE exponent keeps the real `Math.pow`, which is NaN for a
      // negative base and a non-integer exponent, so each element is
      // discarded and re-run on the interpreter (which answers the complex
      // principal value). The former witness `√(Random() − 0.5)` no longer
      // reaches this path — the default mode `auto` promotes the radical to
      // the complex kernel and it never returns NaN (compile-mode step 4,
      // 2026-08-16).
      const body = ['Power', -1, ['Random']];
      _resetMapAutoCompileStats();
      const compiled = framedDrain(body, 200, 'auto');
      // The path under test was actually taken, for every element (so no
      // element is served by the compiled value: `compiledHits` is 0).
      expect(stats.nanDoubleChecks).toBe(200);
      expect(stats.compiledHits).toBe(0);

      const interpreted = framedDrain(body, 200, 'off');
      // One draw per element, exactly as the interpreter consumes.
      expect(compiled.next).toBe(200);
      expect(compiled.next).toBe(interpreted.next);
      expect(compiled.values).toEqual(interpreted.values);
    });

    test('an ABI failure does not double-consume draws', () => {
      // A list-returning body is an ABI failure (permanent `no-compile`), so
      // the FIRST element pays a compiled call whose result is discarded.
      const body = ['List', ['Random'], ['Random']];
      _resetMapAutoCompileStats();
      const compiled = framedDrain(body, 5, 'auto');
      expect(stats.elementFallbacks).toBe(1);
      expect(stats.compiledHits).toBe(0);

      const interpreted = framedDrain(body, 5, 'off');
      expect(compiled.next).toBe(10); // 5 elements × 2 draws
      expect(compiled.next).toBe(interpreted.next);
      expect(compiled.values).toEqual(interpreted.values);
    });

    // CE-5205: on the original unmarked bodies the exact and numeric
    // readers must share the same sample, even at machine precision.
    test.each([true, false])('unmarked maps, numeric first = %s', (first) => {
      for (const [body, n, draws] of [
        [['Power', -1, ['Random']], 200, 200],
        [['List', ['Random'], ['Random']], 5, 10],
      ] as const) {
        const read = (jit: 'auto' | 'off') => {
          const engine = new ComputeEngine();
          engine.precision = 'machine';
          engine.jit = jit;
          const map = engine
            .box(['Map', ['Function', body, 'x'], ['Range', 1, n]])
            .evaluate();
          return withRandomSeedFrame(engine, 7, () => {
            const values = (numeric: boolean) =>
              [...(numeric ? map.N() : map).each()].map((x) => x.toString());
            const sample = values(first);
            expect(sample).toHaveLength(n);
            expect(engine._randomFrame!.next).toBe(draws);
            expect(values(!first)).toEqual(sample);
            expect(engine._randomFrame!.next).toBe(draws);
            return sample;
          });
        };
        expect(read('auto')).toEqual(read('off'));
      }
    });
  });

  test("ce.jit = 'off' keeps the numeric quadrature path working", () => {
    ce.jit = 'off';
    const v = ce
      .box(['NIntegrate', ['Function', ['Power', 'x', 2], 'x'], 0, 1])
      .evaluate();
    // With jit off the interpreter-backed integrand goes through the
    // adaptive Gauss–Kronrod quadrature with the smaller panel budget of an
    // interpreted integrand, which integrates x² to machine precision.
    expect(v.re).toBeCloseTo(1 / 3, 14);
  });

  // ── Consumer reachability ──────────────────────────────────────────────
  // The counters are also exposed as the engine member `ce._mapAutoCompileStats`,
  // because a module-level export of `library/map-auto-compile.ts` is not
  // reachable from a published install (no subpath export, and the symbol does
  // not survive minification), while an engine member does survive bundling and
  // works from a browser.
  test('counters are reachable as ce._mapAutoCompileStats and move on a drain', () => {
    // Same object as the module-level export: the counters are process-global,
    // not per-engine.
    expect(ce._mapAutoCompileStats).toBe(stats);
    expect(new ComputeEngine()._mapAutoCompileStats).toBe(stats);

    // A consumer measures one drain by diffing the counters around it.
    ce.assign('fReach', ce.box(['Function', ['Sin', 'x'], 'x']));
    const m = broadcast('fReach', 200);
    const before = { ...ce._mapAutoCompileStats };
    drainRe(m.N());
    const after = ce._mapAutoCompileStats;

    expect(after.attempts - before.attempts).toBe(1);
    expect(after.compiledHits - before.compiledHits).toBe(200);
  });
});
