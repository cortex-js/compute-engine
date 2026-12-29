import {
  loadIdentities,
  simplifyAntiderivative,
} from '../../../../../src/identities.js';
import { ComputeEngine } from '../../../../../src/compute-engine.js';
import type {
  Expression,
  RuleSteps,
} from '../../../../../src/compute-engine/global-types.js';
import { loadIntegrationRules } from '../../../../../src/integration-rules.js';
import { compileRuleDocs } from '../../../../../src/compute-engine/rubi/compile.js';
import { RubiDriver } from '../../../../../src/compute-engine/rubi/driver.js';
import { CancellationError } from '../../../../../src/common/interruptible.js';

// Loading the rule pack takes about one second for each engine, because it
// boxes every rule pattern in canonical form. So the tests that only
// integrate share one engine for each driver time limit, instead of one
// engine each. This is safe because no such test assigns or declares a
// symbol, changes the precision, or uses a symbol as a Boolean. The symbol
// types that the engine infers in one test stay for the later tests; that is
// the only state the tests share. The tests that examine the load itself
// (the report, the cache, the state before the load) share another engine,
// which `loadedTwice()` loads. A block must get a shared engine from this function and must not call
// `loadIntegrationRules` on it: describe bodies run before the tests, so a
// second load would replace the driver (and its time limit) for all the
// blocks that share the engine.
//
// The step budget of the driver decides when it gives up on an integral, so
// the result does not depend on the speed or the load of the machine. The
// wall-clock limit (`timeLimitMs`) is only a guard against a hang, but when it
// fires first, the integral stays inert. The slowest integral of this file
// takes about 4.5 s on an idle machine, and 3 to 5 times as long on an
// 8-core machine with a load average of 100. With a load average of 300, a
// limit of 30 s stopped the trig-rational integrals. A clock made to run 30
// times too fast gives the same result: the `rubi:integrate` guard fired
// after 5,000 to 28,000 of the 40,000 to 64,000 steps these integrals need.
// So the shared engine gets a limit of 10 minutes: more than 100 times what
// any integral here needs on an idle machine, and still finite, so a real
// hang fails the test instead of running forever. The sub-searches of the
// driver get one sixth of it.
const HANG_GUARD_MS = 600_000;
const engines = new Map<number, ComputeEngine>();
function rubiEngine(timeLimitMs = HANG_GUARD_MS): ComputeEngine {
  let ce = engines.get(timeLimitMs);
  if (!ce) {
    ce = new ComputeEngine();
    loadIntegrationRules(ce, { timeLimitMs });
    engines.set(timeLimitMs, ce);
  }
  return ce;
}

// The tests of the load itself share one engine, loaded twice: the state
// before the first load is recorded, and the second load is served from the
// cache. No test integrates with that engine or changes it.
let loaded:
  | {
      ce: ComputeEngine;
      ruleIdsBefore: unknown[];
      providerBefore: unknown;
      first: ReturnType<typeof loadIntegrationRules>;
      second: ReturnType<typeof loadIntegrationRules>;
    }
  | undefined;
function loadedTwice(): NonNullable<typeof loaded> {
  if (!loaded) {
    const ce = new ComputeEngine();
    const ruleIdsBefore = ce.simplificationRules.map((r) => r.id);
    const providerBefore = (ce as any)._integrationProvider;
    const first = loadIntegrationRules(ce);
    const second = loadIntegrationRules(ce);
    loaded = { ce, ruleIdsBefore, providerBefore, first, second };
  }
  return loaded;
}

describe('loadIntegrationRules (Rubi integration rule driver)', () => {
  test('loads the bundled Chapter-1 corpus', () => {
    const report = loadedTwice().first;
    expect(report.ruleCount).toBeGreaterThan(2000);
    expect(report.skipped).toBe(0);
  });

  test('is idempotent per engine', () => {
    const { first: a, second: b } = loadedTwice();
    expect(b.ruleCount).toBe(a.ruleCount);
  });

  // ── SYM P2-28: the Rubi pack is reachable ONLY through the integration
  // provider; it must never leak into the simplify() rule set. ──
  describe('Rubi/simplify separation (structural, not just by convention)', () => {
    test('loading the pack does not change the simplify rule set', () => {
      const { ce, ruleIdsBefore: beforeIds } = loadedTwice();
      const before = beforeIds.length;
      expect(ce.simplificationRules.length).toBe(before);
      // and the same rules, in the same order — no Rubi rule appended
      expect(ce.simplificationRules.map((r) => r.id)).toEqual(beforeIds);
    });

    test('the driver is reachable only via the integration provider', () => {
      const { ce, providerBefore } = loadedTwice();
      expect(providerBefore).toBeUndefined();
      expect(typeof (ce as any)._integrationProvider).toBe('function');
      // No compiled Rubi rule id (`<file>#<index>`) shows up as a simplify
      // rule — the two rule populations are disjoint.
      const rubiPack = compileRuleDocs(
        ce,
        // reuse the bundled corpus indirectly: any real rule id has this shape
        []
      );
      expect(rubiPack.rules).toEqual([]); // sanity: empty in => empty out
      const simplifyIds = new Set(
        ce.simplificationRules.map((r) => r.id).filter(Boolean)
      );
      // a Rubi id looks like "1.1.1.1#3"; none should be a simplify rule
      for (const id of simplifyIds)
        expect(/#\d+$/.test(String(id))).toBe(false);
    });
  });

  // ── SYM P3-9: the load report must carry skip reasons, and cached
  // (idempotent) re-loads must report honest numbers, not `skipped: 0`. ──
  describe('load report skip accounting', () => {
    test('compileRuleDocs surfaces the skip reason for each dropped rule', () => {
      const ce = new ComputeEngine();
      // Power(a_, 0) canonicalizes to 1, folding away slot `a` — an
      // uncompilable rule the compiler must record with a reason.
      const doc = {
        file: 'synthetic',
        rules: [
          {
            index: 1,
            variable: 'x',
            lhs: ['Power', ['Blank', 'a'], 0],
            bindings: [],
            condition: null,
            innerCondition: null,
            rhs: 0,
            source: '',
          },
        ],
      };
      const res = compileRuleDocs(ce, [doc as any]);
      expect(res.rules).toEqual([]);
      expect(res.skipped).toHaveLength(1);
      expect(res.skipped[0]).toMatchObject({
        id: 'synthetic#1',
        reason: expect.stringContaining('slots folded away'),
      });
    });

    test('report carries skippedRules and cached re-load stays honest', () => {
      // The second load is served from the WeakMap cache.
      const { first, second: cached } = loadedTwice();
      // The field exists and is internally consistent (pre-fix the report
      // had no skippedRules and the cached call hardcoded skipped: 0).
      expect(Array.isArray(first.skippedRules)).toBe(true);
      expect(first.skipped).toBe(first.skippedRules.length);
      // Cached call reports the SAME numbers, derived from the cached compile
      // result rather than a stale `skipped = 0`.
      expect(cached.skipped).toBe(first.skipped);
      expect(cached.skippedRules).toEqual(first.skippedRules);
      // NOTE: the shipped corpus currently skips 0 rules, so the honest
      // *non-zero* count is exercised by the compileRuleDocs test above; this
      // test locks the report shape and the cache-consistency contract.
    });
  });

  // ── SYM P2-26 / P3-11: a re-entrant driver call (any `.evaluate()` seam —
  // the native-rational fallback, a With-binding, a `Subst` — re-enters
  // int() via ce.Integrate.evaluate()) must not clobber the outer call's
  // per-call state — deadline, trigActive — and the memo is bounded to a
  // single top-level call. Re-entrancy is detected by the in-flight
  // `activeCalls` counter, NOT the native-fallback flag: an unflagged
  // evaluate()-seam re-entry used to reset the deadline (granting a fresh
  // time budget) and wipe the outer call's in-flight memo cycle-guards. ──
  describe('re-entrant state isolation and memo bounding', () => {
    test('a native-fallback re-entrant int() call does not extend the deadline or leak trig/caches', () => {
      const ce = new ComputeEngine();
      const driver = new RubiDriver(ce, [], { timeLimitMs: 10_000 });
      const d = driver as any;
      // Simulate an in-flight OUTER call: fixed deadline, warm memo, trig on,
      // and mark that we are inside the native fallback re-entry.
      const OUTER_DEADLINE = Date.now() + 999_999;
      d.deadline = OUTER_DEADLINE;
      d.trigActive = true;
      d.memo.set('x§sentinel', ce.symbol('bar'));
      d.activeCalls = 1; // an outer int() is in flight
      d.inNativeFallback = true; // …inside its native fallback
      driver.int(ce.symbol('x'), 'x'); // trivial ∫x dx subproblem
      // deadline NOT reset/extended (interruptible-evaluation contract)
      expect(d.deadline).toBe(OUTER_DEADLINE);
      // trigActive restored to the outer value on the way out
      expect(d.trigActive).toBe(true);
      // memo NOT cleared on re-entry (outer cycle-guard entries survive)
      expect(d.memo.has('x§sentinel')).toBe(true);
      // the in-flight count is back to the outer call's
      expect(d.activeCalls).toBe(1);
    });

    test('an evaluate()-seam re-entry (no native-fallback flag) also inherits deadline and memo', () => {
      const ce = new ComputeEngine();
      const driver = new RubiDriver(ce, [], { timeLimitMs: 10_000 });
      const d = driver as any;
      const OUTER_DEADLINE = Date.now() + 999_999;
      d.deadline = OUTER_DEADLINE;
      d.trigActive = true;
      d.memo.set('x§sentinel', null); // an in-flight cycle guard
      d.activeCalls = 1; // an outer int() is in flight (e.g. a With-binding
      // `.evaluate()` on an inert Integrate re-entered the provider)
      driver.int(ce.symbol('x'), 'x');
      expect(d.deadline).toBe(OUTER_DEADLINE); // no fresh time budget
      expect(d.memo.has('x§sentinel')).toBe(true); // cycle guard survives
      expect(d.trigActive).toBe(true);
      expect(d.activeCalls).toBe(1);
    });

    test('a top-level int() call clears the memo (bounds unbounded growth)', () => {
      const ce = new ComputeEngine();
      const driver = new RubiDriver(ce, [], { timeLimitMs: 10_000 });
      const d = driver as any;
      d.memo.set('x§stale', ce.One); // residue from a prior top-level call
      expect(d.activeCalls).toBe(0); // genuine top-level entry
      driver.int(ce.symbol('x'), 'x');
      expect(d.memo.has('x§stale')).toBe(false);
      expect(d.activeCalls).toBe(0); // balanced on the way out
    });
  });

  // ── Finding 3: the native-rational fallback's catch must swallow ONLY a
  // cancellation that belongs to Rubi's own bounded work window (its own
  // `rubi:native-fallback` sub-budget, or an unattributed numeric deadline). A
  // CancellationError attributed to an ENCLOSING caller span (e.g. a user
  // `withTimeLimit({label:'caller'})`) must propagate — Rubi must not eat the
  // caller's deadline and continue past it. Simulated deterministically by
  // stubbing the fallback's `Integrate.evaluate()` seam to throw an error with a
  // chosen `attribution`, so no real timer race is needed. ──
  describe('native-fallback swallows only Rubi-owned cancellations (Finding 3)', () => {
    // Run the private native-rational fallback with the inner Integrate.evaluate()
    // stubbed to throw a CancellationError carrying `attribution`. Returns the
    // fallback's result on a swallow, or the propagated error on a rethrow.
    const runFallback = (
      attribution: string | undefined
    ): { result: unknown } | { thrown: unknown } => {
      const ce = new ComputeEngine();
      const driver = new RubiDriver(ce, [], { timeLimitMs: 10_000 });
      const d = driver as any;
      d.deadline = Date.now() + 10_000; // a live Rubi work window
      const integrand = ce.parse('\\frac{1}{1+x^2}').canonical; // numeric rational
      const err = new CancellationError({ cause: 'timeout', attribution });
      const original = ce.function.bind(ce);
      const spy = jest
        .spyOn(ce, 'function')
        .mockImplementation((op: any, ...rest: any[]) => {
          if (op === 'Integrate')
            return {
              evaluate: () => {
                throw err;
              },
            } as any;
          return original(op, ...rest);
        });
      try {
        return { result: d.nativeRationalFallback(integrand, 'x') };
      } catch (e) {
        return { thrown: e };
      } finally {
        spy.mockRestore();
      }
    };

    test('RETHROWS a caller-owned cancellation (does not eat the caller deadline)', () => {
      const outcome = runFallback('caller');
      expect('thrown' in outcome).toBe(true);
      const thrown = (outcome as { thrown: unknown }).thrown;
      expect(thrown).toBeInstanceOf(CancellationError);
      expect((thrown as CancellationError).attribution).toBe('caller');
    });

    test("swallows Rubi's own sub-budget → null degrade", () => {
      expect(runFallback('rubi:native-fallback')).toEqual({ result: null });
    });

    test('swallows an unattributed deadline → null', () => {
      expect(runFallback(undefined)).toEqual({ result: null });
    });
  });

  // The step budget decides when the driver gives up; the wall-clock limits
  // only guard against a hang. The driver reports in `stats.hangs` each span
  // whose wall-clock limit stopped work, because such a result can differ on
  // another machine. The limit of a sub-search is one sixth of `timeLimitMs`,
  // so a caller that raises `timeLimitMs` for a loaded machine raises it too.
  describe('wall-clock guards of the driver', () => {
    test('a spent wall-clock limit is reported as a hang', () => {
      const ce = new ComputeEngine();
      const driver = new RubiDriver(ce, [], { timeLimitMs: 0 });
      expect(driver.int(ce.symbol('x'), 'x')).toBeNull();
      expect(driver.stats.hangs).toEqual(['rubi:integrate']);
    });

    test('a spent step budget is not reported as a hang', () => {
      const ce = new ComputeEngine();
      const driver = new RubiDriver(ce, [], {
        timeLimitMs: 10_000,
        stepBudget: 0,
      });
      expect(driver.int(ce.symbol('x'), 'x')).toBeNull();
      expect(driver.stats.hangs).toEqual([]);
    });

    test('the limit of a sub-search is one sixth of timeLimitMs', () => {
      const ce = new ComputeEngine();
      const driver = new RubiDriver(ce, [], { timeLimitMs: 600_000 });
      const limits: { ms?: number; label?: string }[] = [];
      const original = ce._withBudget.bind(ce);
      const spy = jest
        .spyOn(ce, '_withBudget')
        .mockImplementation((limit: any, fn: any) => {
          limits.push(limit);
          return original(limit, fn);
        });
      try {
        const integrand = ce.parse('\\frac{1}{1+x^2}').canonical;
        (driver as any).nativeRationalFallback(integrand, 'x');
      } finally {
        spy.mockRestore();
      }
      const fallback = limits.find((l) => l.label === 'rubi:native-fallback');
      expect(fallback?.ms).toBe(100_000);
    });
  });

  // ── SYM P2-27: rule-driven outputs are folded clean (no stray ln(e)) even
  // before a user simplify(). ──
  test('Chapter-2 exponential output has no stray ln(e)/·1 clutter', () => {
    const ce = rubiEngine();
    const F = ce.parse('\\int \\frac{e^{2x}}{x^3} \\, dx').evaluate();
    const s = F.toString();
    expect(s).not.toContain('ln(e)');
    // the folded ln(e) previously left a non-canonical `2x * 1` in the
    // ExpIntegralEi argument — assert that artifact is gone too
    expect(s).not.toContain('* 1');
    expect(F.has('Integrate')).toBe(false);
  });

  describe('integrates algebraic integrands via Integrate.evaluate()', () => {
    const ce = rubiEngine();
    const verify = (latex: string) => {
      const integrand = ce.parse(latex);
      const F = ce.parse(`\\int ${latex} \\, dx`).evaluate();
      expect(F.has('Integrate')).toBe(false); // a closed form, not inert
      const dF = ce.expr(['D', F, 'x']).evaluate();
      for (const x of [0.31, 0.73, 1.42]) {
        const a = dF.subs({ x }).N().re;
        const b = integrand.subs({ x }).N().re;
        if (a === undefined || b === undefined) continue;
        expect(a).toBeCloseTo(b, 6);
      }
    };
    test('∫(2+3x)² dx', () => verify('(2+3x)^2'));
    test('∫x(1+x)³ dx', () => verify('x(1+x)^3'));
    test('∫1/((1+x)(2+x)) dx', () => verify('\\frac{1}{(1+x)(2+x)}'));
    // Rubi closes this; the built-in integrator does not (see below).
    test('∫x/√(1+x) dx', () => verify('\\frac{x}{\\sqrt{1+x}}'));

    // The integrand is simplified before the rules run, and that must not
    // rewrite `x·√(4x³)` as `2x^(5/2)`, which has the opposite sign for
    // x < 0. The derivative is a central difference at negative and positive
    // points, where the integrand is imaginary and real.
    test('∫1/(x√(4x³)) dx is right for x < 0', () => {
      const f = ce.parse('\\frac{1}{x\\sqrt{4x^3}}');
      const F = ce.parse('\\int \\frac{1}{x\\sqrt{4x^3}} \\, dx').evaluate();
      expect(F.has('Integrate')).toBe(false);
      const h = 1e-5;
      for (const x of [-2, -0.7, 1.3]) {
        const up = F.subs({ x: x + h }).N();
        const down = F.subs({ x: x - h }).N();
        const value = f.subs({ x }).N();
        expect((up.re - down.re) / (2 * h)).toBeCloseTo(value.re, 5);
        expect((up.im - down.im) / (2 * h)).toBeCloseTo(value.im, 5);
      }
    });
  });

  // Symbolic-coefficient quartic-denominator rationals (RUBI.md §5 Phase R25).
  // ∫(d+e·x²)/(a+b·x⁴) and relatives close to ArcTan/Log for SYMBOLIC a,b:
  // the `(d+e·x^(n/2))/(a+b·x^n)` numerator no longer ping-pongs between
  // ExpandIntegrand and the 1.1.3.2 split (see rubi-utils ExpandIntegrand
  // guard). D-verify by differentiating and sampling at fixed parameter values.
  describe('symbolic quartic-denominator rationals (R25)', () => {
    // The two-quartic product case is one of the slowest integrals of this
    // file. The shared engine's large wall-clock guard (see `HANG_GUARD_MS`)
    // keeps the result independent of the machine load.
    const ce = rubiEngine();
    const verify = (latex: string, params: Record<string, number>) => {
      const integrand = ce.parse(latex);
      let F = ce.parse(`\\int ${latex} \\, dx`).evaluate();
      expect(F.has('Integrate')).toBe(false); // closed form, not inert
      let g = integrand;
      for (const [k, v] of Object.entries(params)) {
        F = F.subs({ [k]: v });
        g = g.subs({ [k]: v });
      }
      const dF = ce.expr(['D', F, 'x']).evaluate();
      let sampled = 0;
      for (const x of [0.31, 0.73, 1.27, -0.41, -1.31]) {
        const a = dF.subs({ x }).N().re;
        const b = g.subs({ x }).N().re;
        if (a === undefined || b === undefined) continue;
        expect(a).toBeCloseTo(b, 6);
        sampled++;
      }
      expect(sampled).toBeGreaterThan(0);
    };
    test('∫1/(a+b·x⁴) dx', () => verify('\\frac{1}{a+b x^4}', { a: 2, b: 3 }));
    test('∫x²/(a+b·x⁴) dx', () =>
      verify('\\frac{x^2}{a+b x^4}', { a: 2, b: 3 }));
    test('∫(c+d·x²)/(a+b·x⁴) dx', () =>
      verify('\\frac{c+d x^2}{a+b x^4}', { a: 2, b: 3, c: 1.7, d: 0.9 }));
    test('∫(a+b·x+d·x³)/(2+3·x⁴) dx', () =>
      verify('\\frac{a+b x+d x^3}{2+3x^4}', { a: 1.3, b: 0.7, d: 2.1 }));
    test('∫x⁶/(a+c·x⁴)³ dx', () =>
      verify('\\frac{x^6}{(a+c x^4)^3}', { a: 2, c: 3 }));
    test('∫1/((a+b·x⁴)(c+d·x⁴)) dx', () =>
      verify('\\frac{1}{(a+b x^4)(c+d x^4)}', { a: 2, b: 3, c: 5, d: 0.7 }));
    // Rule 1.2.1.3 #48 requires m + 2p + 3 = 0 and divides by 2(p + 1),
    // which is 0 for m = p = −1. The driver rejects a rule result that
    // divides by 0, and a later rule closes the integral.
    test('∫(−b−c·x)/(x(a+b·x+c·x²)) dx', () =>
      verify('\\frac{-b-c x}{x(a+b x+c x^2)}', { a: 2, b: 3, c: 0.5 }));
    // Rubi test problem 1.2.2.6 #53: its reduction by 1.2.2.6 #7 (which
    // needs the degree in x² of the numerator) reaches the integral above.
    test('∫(d+g·x²+h·x⁴)/(x⁵(a+b·x²+c·x⁴)) dx', () =>
      verify('\\frac{d+g x^2+h x^4}{x^5(a+b x^2+c x^4)}', {
        a: 2,
        b: 3,
        c: 0.5,
        d: 1.3,
        g: 0.7,
        h: 1.1,
      }));
  });

  // Rubi test problem 1.2.2.4 #214. Rubi needs 6 steps and gives two AppellF1
  // terms. When `Expon[Px, x²]` gave the degree in x, rule 1.2.2.6 #7 fired
  // on d + g·x² and each recursive call doubled the degree of the
  // polynomial, so the integral stayed inert after about 70,000 steps. It
  // now closes in about 6,400 steps; the budget of 20,000 steps fails the
  // test if the loop comes back.
  test('∫(d+g·x²)/(√(f·x)·√(a+b·x²+c·x⁴)) dx closes in a small step budget', () => {
    const ce = new ComputeEngine();
    loadIntegrationRules(ce, {
      timeLimitMs: HANG_GUARD_MS,
      stepBudget: 20_000,
    });
    const F = ce
      .parse('\\int \\frac{d+g x^2}{\\sqrt{f x}\\sqrt{a+b x^2+c x^4}} \\, dx')
      .evaluate();
    expect(F.has('Integrate')).toBe(false);
    expect(F.has('AppellF1')).toBe(true);
  });

  describe('integrates the (a+b cos+c sin) trig family (Chapter-4 pilot)', () => {
    const ce = rubiEngine();
    const verify = (latex: string) => {
      const integrand = ce.parse(latex);
      const F = ce.parse(`\\int ${latex} \\, dx`).evaluate();
      expect(F.has('Integrate')).toBe(false); // a closed form, not inert
      const dF = ce.expr(['D', F, 'x']).evaluate();
      for (const x of [0.31, 0.73, 1.42]) {
        const a = dF.subs({ x }).N().re;
        const b = integrand.subs({ x }).N().re;
        if (a === undefined || b === undefined) continue;
        expect(a).toBeCloseTo(b, 6);
      }
    };
    // The three Wester CAS-review cases: a² − b² − c² < 0 (general
    // Weierstrass) for k=3,4 and the degenerate a² = b² + c² for k=5.
    test('∫1/(3cos x + 4sin x + 3) dx', () =>
      verify('\\frac{1}{3\\cos x + 4\\sin x + 3}'));
    test('∫1/(3cos x + 4sin x + 4) dx', () =>
      verify('\\frac{1}{3\\cos x + 4\\sin x + 4}'));
    test('∫1/(3cos x + 4sin x + 5) dx', () =>
      verify('\\frac{1}{3\\cos x + 4\\sin x + 5}'));
  });

  describe('bare trig-power reduction (cosine has no Rubi chapter)', () => {
    const ce = rubiEngine();
    const verify = (latex: string) => {
      const integrand = ce.parse(latex);
      const F = ce.parse(`\\int ${latex} \\, dx`).evaluate();
      expect(F.has('Integrate')).toBe(false); // closed form, not inert
      const dF = ce.expr(['D', F, 'x']).evaluate();
      for (const x of [0.31, 0.73, 1.42]) {
        const a = dF.subs({ x }).N().re;
        const b = integrand.subs({ x }).N().re;
        if (a === undefined || b === undefined) continue;
        expect(a).toBeCloseTo(b, 6);
      }
    };
    test('∫cos²x dx', () => verify('\\cos^2 x'));
    test('∫cos⁴x dx (even)', () => verify('\\cos^4 x'));
    test('∫cos⁵x dx (odd)', () => verify('\\cos^5 x'));
    test('∫cos⁶x dx', () => verify('\\cos^6 x'));
  });

  // Chapter-4 §4.3 Tangent (RUBI.md §5, Phase R12). The tan-authored reduction
  // rules are bundled, and the runtime `cot → −tan[θ+π/2]` cofunction shift
  // (default-on since R12) routes pure-cot integrands onto them — the tan/cot
  // mirror of the 4.5 sec→csc routing. All D-verified against the integrand.
  describe('integrates the tangent family (Chapter-4 §4.3)', () => {
    const ce = rubiEngine();
    const verify = (latex: string) => {
      const integrand = ce.parse(latex);
      const F = ce.parse(`\\int ${latex} \\, dx`).evaluate();
      expect(F.has('Integrate')).toBe(false); // a closed form, not inert
      const dF = ce.expr(['D', F, 'x']).evaluate();
      // stay clear of the tan/cot poles at 0 and π/2
      for (const x of [0.31, 0.73, 1.18]) {
        const a = dF.subs({ x }).N().re;
        const b = integrand.subs({ x }).N().re;
        if (a === undefined || b === undefined) continue;
        expect(a).toBeCloseTo(b, 6);
      }
    };
    test('∫tan²x dx', () => verify('\\tan^2 x'));
    test('∫tan⁴x dx (power reduction)', () => verify('\\tan^4 x'));
    test('∫(1+tan x)² dx (binomial)', () => verify('(1+\\tan x)^2'));
    test('∫tan²x·sec²x dx (product)', () => verify('\\tan^2 x \\sec^2 x'));
    test('∫cot²x dx (cot power reduction)', () => verify('\\cot^2 x'));
    // this pure-cot binomial is INERT without the shift; it closes only by
    // reflecting cot→tan onto the bundled 4.3 (a+b·tan)^n rules (R12 default-on)
    test('∫(2+3cot x)² dx (cot→tan shift → 4.3 binomial rule)', () =>
      verify('(2+3\\cot x)^2'));
  });

  // §4.5 Secant — integer-power SYMBOLIC binomials of sec. These are INERT
  // without the R13 carve-out: the R11 sec→csc[·+π/2] reflection makes them a
  // csc binomial, but `reciprocalToPower` then rewrites the reflected csc to
  // `1/sin` before a csc-binomial rule can match. R13 keeps the reflected csc
  // raw so the 4.5.1 csc-binomial rule family closes them. D-verified.
  describe('integrates the secant binomial family (Chapter-4 §4.5, R13)', () => {
    const ce = rubiEngine();
    const verify = (latex: string, subs: Record<string, number> = {}) => {
      const integrand = ce.parse(latex);
      const F = ce.parse(`\\int ${latex} \\, dx`).evaluate();
      expect(F.has('Integrate')).toBe(false); // a closed form, not inert
      const dF = ce.expr(['D', F, 'x']).evaluate();
      for (const x of [0.31, 0.73, 1.18]) {
        const a = dF.subs({ ...subs, x }).N().re;
        const b = integrand.subs({ ...subs, x }).N().re;
        if (a === undefined || b === undefined) continue;
        expect(a).toBeCloseTo(b, 6);
      }
    };
    test('∫1/(2+3sec x) dx (binomial denominator)', () =>
      verify('\\frac{1}{2+3\\sec x}'));
    test('∫(2+3sec x)² dx (binomial power)', () => verify('(2+3\\sec x)^2'));
    test('∫1/(a+b·sec x) dx (symbolic params)', () =>
      verify('\\frac{1}{a+b\\sec x}', { a: 1.7, b: 0.6 }));
  });

  describe('integrates exponential integrands (Chapter 2)', () => {
    const ce = rubiEngine();
    const verify = (latex: string) => {
      const integrand = ce.parse(latex);
      const F = ce.parse(`\\int ${latex} \\, dx`).evaluate();
      expect(F.has('Integrate')).toBe(false); // a closed form, not inert
      const dF = ce.expr(['D', F, 'x']).evaluate();
      for (const x of [0.31, 0.73, 1.42]) {
        const a = dF.subs({ x }).N().re;
        const b = integrand.subs({ x }).N().re;
        if (a === undefined || b === undefined) continue;
        expect(a).toBeCloseTo(b, 6);
      }
    };
    // None of these are handled by the built-in antiderivative alone; they
    // close through the Chapter-2 (c+d x)^m·(a+b·Fⁿ)^p / miscellaneous
    // exponential rules.
    test('∫x²/E^(4x) dx (polynomial × exponential)', () =>
      verify('\\frac{x^2}{e^{4x}}'));
    test('∫e^(2x)(1+e^(2x))³ dx (binomial in eˣ)', () =>
      verify('e^{2x}(1+e^{2x})^3'));
    test('∫1/(1+eˣ) dx (rational in eˣ)', () => verify('\\frac{1}{1+e^{x}}'));
  });

  describe('integrates hyperbolic integrands (Chapter 6)', () => {
    const ce = rubiEngine();
    const verify = (latex: string) => {
      const integrand = ce.parse(latex);
      const F = ce.parse(`\\int ${latex} \\, dx`).evaluate();
      expect(F.has('Integrate')).toBe(false); // a closed form, not inert
      const dF = ce.expr(['D', F, 'x']).evaluate();
      for (const x of [0.31, 0.73, 1.18]) {
        const a = dF.subs({ x }).N().re;
        const b = integrand.subs({ x }).N().re;
        if (a === undefined || b === undefined) continue;
        expect(a).toBeCloseTo(b, 6);
      }
    };
    // Sinh/Cosh powers/products close via the hyperbolic→exponential expansion;
    // the reciprocals (Tanh/Csch/…) via the FunctionOfExponential substitution.
    test('∫cosh⁴x dx (power reduction)', () => verify('\\cosh^4 x'));
    test('∫sinh³x·cosh x dx (product)', () => verify('\\sinh^3 x \\cosh x'));
    test('∫tanh²x dx (reciprocal → eˣ substitution)', () =>
      verify('\\tanh^2 x'));
    test('∫csch⁴x dx (reciprocal)', () => verify('\\csch^4 x'));
  });

  // Chapter-3 Logarithms (RUBI.md §5, Phase R17). The log families are bundled
  // (bundle-corpus.ts ch3Dir): by-parts log rules (∫(a+bx)^m·Log[u], 3.5 #34)
  // and the PolyLog telescope (∫(f+gx)^m·Log[1+e·F^{gx}] → PolyLog[2,…], 3.5
  // #14). All D-verified against the integrand. These all go inert without the
  // Chapter-3 bundle walk (verified by reverting ch3Dir), so they exercise it.
  describe('integrates the logarithm family (Chapter-3)', () => {
    const ce = rubiEngine();
    // Verify by finite-differencing F.N() (not symbolic D[F]): F.N() is
    // numerically evaluable in every case, so the numeric derivative of F
    // checks F without relying on the derivative rules for PolyLog and the
    // other result functions. `\ln(x)` is always parenthesized:
    // `\ln x` before `dx` would absorb the differential `d` (parser quirk).
    const verify = (latex: string) => {
      const integrand = ce.parse(latex);
      const F = ce.parse(`\\int ${latex} \\, dx`).evaluate();
      expect(F.has('Integrate')).toBe(false); // a closed form, not inert
      const h = 1e-5;
      const fp = (v: number) => F.subs({ x: v }).N().re as number;
      for (const x of [0.31, 0.73, 1.42]) {
        const d = (fp(x + h) - fp(x - h)) / (2 * h);
        const f = integrand.subs({ x }).N().re as number;
        if (typeof d !== 'number' || typeof f !== 'number') continue;
        expect(d).toBeCloseTo(f, 6);
      }
    };
    // Plain logarithm base cases (by-parts, 3.5 #31/#34, 3.1.2 #4).
    test('∫log(x) dx', () => verify('\\ln(x)'));
    test('∫x·log(x)² dx', () => verify('x\\ln(x)^2'));
    test('∫log(2+3x) dx', () => verify('\\ln(2+3x)'));
    test('∫x²·log(x) dx', () => verify('x^2\\ln(x)'));
    // PolyLog telescope on a logarithm of an exponential (3.5 #14): the
    // ∫Log[1+e·F^{gx}] base case closes to PolyLog[2, −e·F^{gx}]. This is the
    // Chapter-3 PolyLog producer that Chapter-2 §2.2 reduces into.
    test('∫log(1+eˣ) dx → PolyLog(2, −eˣ)', () => {
      const F = ce.parse('\\int \\ln(1+e^x) \\, dx').evaluate();
      expect(F.has('Integrate')).toBe(false);
      expect(F.toString()).toContain('PolyLog');
      verify('\\ln(1+e^x)');
    });
    test('∫log(2+eˣ) dx (PolyLog)', () => verify('\\ln(2+e^x)'));

    // FunctionOfLog (RUBI.md §5, R19): the 3.5 catch-all
    // ∫F(Log[a·xⁿ])/x → 1/n·Subst[∫F dx, x, Log[a·xⁿ]]. Detecting u=F(Log[3x])
    // requires the FunctionOfLog recognizer (was a fail-closed stub), whose
    // input Cancel[x·u] also needs a common-x-monomial cancel CE lacks.
    // ∫(Log[3x]²−1)/(x·(1+Log[3x]+Log[3x]²)) → arctan/log of Log[3x].
    test('∫(log(3x)²−1)/(x(1+log(3x)+log(3x)²)) dx (FunctionOfLog)', () => {
      const latex = '\\frac{\\ln(3x)^2-1}{x(1+\\ln(3x)+\\ln(3x)^2)}';
      const F = ce.parse(`\\int ${latex} \\, dx`).evaluate();
      expect(F.has('Integrate')).toBe(false);
      expect(F.toString()).toContain('arctan');
      verify(latex);
    });

    // Regression (RUBI.md §5, R17): the "power-in-log" back-substitution rule
    // 3.3 #60 rewrites Log[c·(d·(e+f·x)^m)^n] via Rubi's general
    // Subst[u, expr, repl] := u /. expr -> repl — a subexpression replacement,
    // NOT a substitution of the integration variable. The build() Subst
    // handler used to ignore its middle argument and substitute `x`, which
    // corrupted the antiderivative (the log argument gained spurious powers,
    // e.g. ∫Log[c·(b·x^n)^p]²/x⁴ → a form with Log[c·b^p·(c·(b·x^n)^p)^(n·p)]).
    // Symbolic b,c,n,p are required so the nested-power log stays opaque
    // (concrete positive numerics collapse (b·x^n)^p and bypass rule 3.3 #60).
    test('∫Log[c·(b·xⁿ)ᵖ]²/x⁴ dx (power-in-log, rule 3.3 #60 back-subst)', () => {
      // `c\cdot(…)`: an undeclared `c` before a parenthesized group is an
      // application, and `c` is a coefficient here.
      const latex = '\\frac{\\ln(c \\cdot (b x^n)^p)^2}{x^4}';
      const integrand = ce.parse(latex);
      const F = ce.parse(`\\int ${latex} \\, dx`).evaluate();
      expect(F.has('Integrate')).toBe(false); // a closed form, not inert
      // The log argument must survive intact — no spurious powers.
      expect(F.toString()).toContain('ln(c * (b * x^n)^p)');
      // D-verify with substituted params + finite-difference in x.
      const params = { b: 1.7, c: 2.3, n: 1.4, p: 0.6 };
      const Fp = F.subs(params);
      const fp = integrand.subs(params);
      const h = 1e-5;
      const fval = (v: number) => Fp.subs({ x: v }).N().re as number;
      for (const x of [0.31, 0.73, 1.42]) {
        const d = (fval(x + h) - fval(x - h)) / (2 * h);
        const f = fp.subs({ x }).N().re as number;
        if (typeof d !== 'number' || typeof f !== 'number') continue;
        expect(d).toBeCloseTo(f, 5);
      }
    });
  });

  // R16/R17 Chapter-2 §2.2 → Chapter-3 → Chapter-8 chain (RUBI.md §5, Phase
  // R17 part b). ∫x^m·F^{gx}/(a+b·F^{gx}) reduces (2.2 #1) to
  // ∫x^{m-1}·Log[1+e·F^{gx}], which the Chapter-3 rule 3.5 #14 telescopes to
  // ∫x^{m-1}·PolyLog[2, −e·F^{gx}]. That LAST sub-integral now closes via the
  // PolyLog-of-exponential rules ∫x^m·PolyLog[n, d·F^{gx}] (Rubi Chapter 8
  // §8.8 #185/#191, bundle-corpus.ts ch8PolyLogFile), so the full
  // antiderivative closes end to end, carrying Log and PolyLog[2..4] terms.
  // D-verified by finite-differencing F.N() (not symbolic D[F]): the PolyLog
  // terms have an inert symbolic derivative but F.N() is numerically
  // evaluable, so the numeric derivative of F is the robust check.
  describe('closes the Chapter-2 → Chapter-3 → Chapter-8 PolyLog chain', () => {
    const ce = rubiEngine();
    const verify = (latex: string) => {
      const integrand = ce.parse(latex);
      const F = ce.parse(`\\int ${latex} \\, dx`).evaluate();
      expect(F.has('Integrate')).toBe(false); // a closed form, not inert
      const h = 1e-5;
      const fp = (v: number) => F.subs({ x: v }).N().re as number;
      for (const x of [0.31, 0.73, 1.42]) {
        const d = (fp(x + h) - fp(x - h)) / (2 * h);
        const f = integrand.subs({ x }).N().re as number;
        if (typeof d !== 'number' || typeof f !== 'number') continue;
        expect(d).toBeCloseTo(f, 6);
      }
    };
    test('∫x³·eˣ/(2+eˣ) dx (Log + PolyLog[2..4])', () => {
      const F = ce.parse('\\int \\frac{x^3 e^x}{2+e^x} \\, dx').evaluate();
      expect(F.has('Integrate')).toBe(false);
      expect(F.toString()).toContain('PolyLog');
      verify('\\frac{x^3 e^x}{2+e^x}');
    });
    test('∫x·log(1+eˣ) dx (PolyLog[2,3])', () => {
      const F = ce.parse('\\int x\\ln(1+e^x) \\, dx').evaluate();
      expect(F.has('Integrate')).toBe(false);
      expect(F.toString()).toContain('PolyLog');
      verify('x\\ln(1+e^x)');
    });
  });

  // R17 part (b): single-angle trig-rational → single-exponential normalization
  // fallback (driver `singleAngleTrigExpFallback`). `∫P(x)·R(trig(w))` with an
  // additive `(a+b·trig)`-type denominator is rewritten via y = E^{i·w} into a
  // linear-factor partial fraction, each piece `∫P(x)·E^{k·i·w}/(a+b·E^{i·w})^s`
  // closing through the §2.2 → Chapter-3 → §8.8 PolyLog telescope. These are the
  // 4.1.10 #197 (csc/(a+a·sin)) and #294 (cos/(a+b·sin)) shapes. Rubi reaches
  // them via ExpandIntegrand's E^{ix} expansion of ACTIVE linear-arg Sin, which
  // CE deliberately inerts — hence the driver fallback. Every one of these goes
  // INERT under `RUBI_NO_TRIGEXP=1` (verified manually), so they exercise the
  // R17 rung, not a bundled rule. D-verified by finite-differencing F.N() (the
  // antiderivative carries PolyLog/complex-Log terms whose symbolic derivative
  // does not numericize). Concrete integer params avoid the reserved `e`/`i`.
  describe('closes the single-angle trig-rational family (Chapter-4, R17)', () => {
    // The poly³×trig-rational by-parts chains are the slowest integrals of
    // this file: 1 to 4.5 s each on an idle machine, and 40,000 to 64,000
    // steps of the 300,000-step budget of the driver. When the wall-clock
    // guard of the driver fires before the step budget is spent, the driver
    // declines with no error and the integral stays inert. Under heavy load
    // a 30 s guard did that to all three. The shared engine's large guard
    // (see `HANG_GUARD_MS`) prevents it.
    const ce = rubiEngine();
    const verify = (latex: string) => {
      const integrand = ce.parse(latex);
      const F = ce.parse(`\\int ${latex} \\, dx`).evaluate();
      expect(F.has('Integrate')).toBe(false); // a closed form, not inert
      const h = 1e-5;
      const fp = (v: number) => F.subs({ x: v }).N().re as number;
      let ok = 0;
      for (const x of [0.4, 0.9, 1.3, 1.7, 2.1]) {
        const d = (fp(x + h) - fp(x - h)) / (2 * h);
        const f = integrand.subs({ x }).N().re as number;
        if (typeof d !== 'number' || typeof f !== 'number') continue;
        expect(d).toBeCloseTo(f, 4);
        ok++;
      }
      expect(ok).toBeGreaterThanOrEqual(3);
    };
    // #197-shape: csc(w)/(a+a·sin(w)) — the antiderivative carries ArcTanh, Log,
    // and PolyLog[2..4] of ±E^{i·w} / i·E^{i·w}.
    test('∫(3+2x)³·csc(1+2x)/(1+sin(1+2x)) dx (#197-shape)', () =>
      verify('(3+2 x)^3 \\csc(1+2 x) / (1 + \\sin(1+2 x))'));
    // #294-shape: cos(w)/(a+b·sin(w)), general a,b — Log[1 − i·b·E^{i·w}/(a±√(a²−b²))]
    // + PolyLog[2..4]. The denominator roots carry a real surd √(a²−b²).
    test('∫(3+2x)³·cos(1+2x)/(3+2sin(1+2x)) dx (#294-shape, real surd)', () =>
      verify('(3+2 x)^3 \\cos(1+2 x) / (3 + 2\\sin(1+2 x))'));
    test('∫(3+2x)³·cos(1+2x)/(2+sin(1+2x)) dx (#294-shape, √3 surd)', () =>
      verify('(3+2 x)^3 \\cos(1+2 x) / (2 + \\sin(1+2 x))'));
  });

  // R18 (RUBI.md §5): two complex-special-function families the earlier rungs
  // declined once the 2026-07-09 complex kernels landed (commit 2980a5a8):
  //  (a) irreducible-quadratic denominators `∫R(x)·sin(c+d·x)/(a+b·x²)` — the
  //      Si/Ci fallback splits the quadratic over its complex-conjugate linear
  //      roots (driver `rationalTrigSiCiFallback` +
  //      `expandRationalOverComplexLinears`) and closes each piece to a COMPLEX
  //      SinIntegral/CosIntegral; the conjugate pair recombines to a real
  //      antiderivative (4.1.11 #61/#71/#72). Gated by RUBI_NO_SICI_COMPLEX.
  //  (b) reciprocal-argument `∫xᵐ·sin(a+b/x)` — the R9 exp route rewrites the
  //      now-admitted negative-exponent monomial argument to a complex
  //      ExpIntegralEi (4.1.12 #103–#110).
  // D-verified by finite-differencing F.N() over the real axis (the complex-Ei
  // / complex-Si terms numericize but do not admit a symbolic derivative).
  // Concrete integer params avoid the reserved `e`/`i`.
  describe('closes complex-Si / reciprocal-arg families (Chapter-4, R18)', () => {
    const ce = rubiEngine();
    const verify = (latex: string) => {
      const integrand = ce.parse(latex);
      const F = ce.parse(`\\int ${latex} \\, dx`).evaluate();
      expect(F.has('Integrate')).toBe(false); // a closed form, not inert
      const h = 1e-5;
      const fp = (v: number) => F.subs({ x: v }).N().re as number;
      let ok = 0;
      for (const x of [0.6, 1.1, 1.7, 2.3, 2.9]) {
        const d = (fp(x + h) - fp(x - h)) / (2 * h);
        const f = integrand.subs({ x }).N().re as number;
        if (typeof d !== 'number' || typeof f !== 'number') continue;
        expect(d).toBeCloseTo(f, 3);
        ok++;
      }
      expect(ok).toBeGreaterThanOrEqual(3);
    };
    // (a) irreducible-quadratic denominator — complex-conjugate Si/Ci.
    test('∫sin(1+2x)/(2+3x²) dx (#61-shape, complex-Si)', () =>
      verify('\\frac{\\sin(1+2 x)}{2+3 x^2}'));
    test('∫x³·sin(1+2x)/(2+3x²)³ dx (#72-shape, quadratic cube)', () =>
      verify('\\frac{x^3 \\sin(1+2 x)}{(2+3 x^2)^3}'));
    // (b) reciprocal argument — complex ExpIntegralEi via the R9 exp route.
    test('∫x·sin(1+2/x) dx (#104-shape, reciprocal argument)', () =>
      verify('x \\sin(1+2/x)'));
    test('∫sin(1+2/x)/x dx (#106-shape, reciprocal Si/Ci)', () =>
      verify('\\frac{\\sin(1+2/x)}{x}'));
  });

  test('the built-in antiderivative still handles non-Rubi integrands', () => {
    // The provider returns null for a Gaussian (outside Chapter 1), so the
    // built-in antiderivative runs and produces Erf.
    const ce = rubiEngine();
    const F = ce.parse('\\int e^{-x^2} \\, dx').evaluate();
    expect(F.has('Integrate')).toBe(false);
    expect(F.toString()).toContain('Erf');
  });

  // A recursion-depth limit is a cancellation that is not a timeout, so Rubi
  // must not change it into "no closed form": it reaches the caller of the
  // integration provider and of `Integrate`. `r` has no base case. The rule
  // driver evaluates the coefficient `r(3)` when it collects the polynomial
  // factors of the integrand. The test uses its own engine, because it
  // declares a function and changes the recursion limit.
  test('a recursion-depth limit inside a Rubi rewrite reaches the caller', () => {
    const ce = new ComputeEngine();
    loadIntegrationRules(ce);
    ce.recursionLimit = 64;
    ce.declare('r', 'function');
    ce.parse('r(x) := r(x-1) + 1').evaluate();
    const expectRecursionLimit = (fn: () => unknown) => {
      let thrown: unknown;
      try {
        fn();
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBeInstanceOf(CancellationError);
      expect((thrown as CancellationError).cause).toBe(
        'recursion-depth-exceeded'
      );
    };
    // The provider runs only the rule driver (and its native rational
    // fallback), so this shows that the error leaves Rubi.
    expectRecursionLimit(() =>
      (ce as any)._integrationProvider(ce.parse('\\frac{1}{r(3) + x^2}'), 'x')
    );
    expectRecursionLimit(() =>
      ce.parse('\\int \\frac{1}{r(3) + x^2} \\, dx').evaluate()
    );
  });

  test('default engine (no rules loaded) is unchanged', () => {
    const ce = new ComputeEngine();
    expect(ce.parse('\\int x \\, dx').evaluate().toString()).toContain('x');
    // x/√(1+x) is not handled by the built-in integrator alone
    expect(
      ce
        .parse('\\int \\frac{x}{\\sqrt{1+x}} \\, dx')
        .evaluate()
        .has('Integrate')
    ).toBe(true);
  });

  // Chapter-5 inverse-trig family (RUBI.md §5, Phase R20). The arcsin/arctan/
  // arcsec families (5.1/5.3/5.5), including the (a+b·arcsin)^n by-parts /
  // IntHide chain and the arctan/x → PolyLog telescope. Verified by
  // finite-differencing F.N() (not symbolic D[F]): the arctan/x result carries
  // PolyLog[2,±i·x] whose symbolic derivative is inert but whose F.N() is
  // numerically evaluable.
  describe('integrates the inverse-trig family (Chapter-5, R20)', () => {
    const ce = rubiEngine();
    const verify = (latex: string) => {
      const integrand = ce.parse(latex);
      const F = ce.parse(`\\int ${latex} \\, dx`).evaluate();
      expect(F.has('Integrate')).toBe(false); // a closed form, not inert
      const h = 1e-5;
      const fp = (v: number) => F.subs({ x: v }).N().re as number;
      let checked = 0;
      // sample both the |x|<1 (arcsin/√(1−x²)) and |x|>1 (arcsec) real
      // domains; skip points where either side goes complex/non-finite
      for (const x of [0.31, 0.52, 0.73, 1.42, 2.3]) {
        const d = (fp(x + h) - fp(x - h)) / (2 * h);
        const f = integrand.subs({ x }).N().re as number;
        if (!Number.isFinite(d) || !Number.isFinite(f)) continue;
        expect(d).toBeCloseTo(f, 5);
        checked++;
      }
      expect(checked).toBeGreaterThan(0);
    };
    // Base cases: ∫arcsin(x) = x·arcsin(x)+√(1−x²); ∫arctan(x) = x·arctan(x)
    // − ½·log(1+x²) (5.1.1 / 5.3.1).
    test('∫arcsin(x) dx', () => verify('\\arcsin(x)'));
    test('∫arctan(x) dx', () => verify('\\arctan(x)'));
    test('∫arcsec(x) dx', () => verify('\\operatorname{arcsec}(x)'));
    // xᵐ·arctan by-parts (5.3.2 #1).
    test('∫x·arctan(x) dx', () => verify('x\\arctan(x)'));
    // (a+b·arcsin)ⁿ via IntHide-driven by-parts (5.1.1 #2 / 5.1.5).
    test('∫arcsin(2x)² dx', () => verify('\\arcsin(2x)^2'));
    // ch3 family-C connection: ∫arctan(x)/x closes to the inverse-tangent
    // integral Ti₂(x) in PolyLog form (½i·(PolyLog[2,−ix] − PolyLog[2,ix])).
    test('∫arctan(x)/x dx → PolyLog(2, ±i·x)', () => {
      const F = ce.parse('\\int \\frac{\\arctan(x)}{x} \\, dx').evaluate();
      expect(F.has('Integrate')).toBe(false);
      expect(F.toString()).toContain('PolyLog');
      verify('\\frac{\\arctan(x)}{x}');
    });
  });

  // Chapter-7 inverse-hyperbolic family (RUBI.md §5, Phase R21). The
  // arsinh/arcosh/artanh/arsech families (7.1/7.2/7.3/7.5), including the
  // (a+b·arsinh)ⁿ by-parts / IntHide chain and the 7.2.6 arccosh reciprocal
  // that closes to the hyperbolic cosine/sine integral Chi/Shi (exercising the
  // new Shi/Chi kernels end-to-end). Verified by finite-differencing F.N().
  describe('integrates the inverse-hyperbolic family (Chapter-7, R21)', () => {
    const ce = rubiEngine();
    const verify = (latex: string, xs = [0.31, 0.52, 0.73, 1.42, 2.3]) => {
      const integrand = ce.parse(latex);
      const F = ce.parse(`\\int ${latex} \\, dx`).evaluate();
      expect(F.has('Integrate')).toBe(false); // a closed form, not inert
      const h = 1e-5;
      const fp = (v: number) => F.subs({ x: v }).N().re as number;
      let checked = 0;
      for (const x of xs) {
        const d = (fp(x + h) - fp(x - h)) / (2 * h);
        const f = integrand.subs({ x }).N().re as number;
        if (!Number.isFinite(d) || !Number.isFinite(f)) continue;
        expect(d).toBeCloseTo(f, 4);
        checked++;
      }
      expect(checked).toBeGreaterThan(0);
    };
    // Base cases: ∫arsinh(x) = x·arsinh(x)−√(1+x²); ∫artanh(x) =
    // x·artanh(x)+½·ln(1−x²) (7.1.1 / 7.3.1). arsinh domain is all reals;
    // artanh needs |x|<1, so sample the unit interval there.
    test('∫arcsinh(x) dx', () => verify('\\operatorname{arcsinh}(x)'));
    test('∫arctanh(x) dx', () =>
      verify('\\operatorname{arctanh}(x)', [0.11, 0.33, 0.55, 0.72, 0.88]));
    test('∫arccosh(x) dx', () =>
      verify('\\operatorname{arccosh}(x)', [1.2, 1.6, 2.1, 2.7, 3.3]));
    // xᵐ·artanh by-parts (7.3.2 #1).
    test('∫x·arctanh(x) dx', () =>
      verify('x\\operatorname{arctanh}(x)', [0.11, 0.33, 0.55, 0.72, 0.88]));
    // (a+b·arsinh)ⁿ via IntHide-driven by-parts (7.1.1 #2 / 7.1.5).
    test('∫arcsinh(2x)² dx', () => verify('\\operatorname{arcsinh}(2x)^2'));
    // 7.2.6 reciprocal-arccosh closes to the hyperbolic cosine/sine integral
    // Chi/Shi — exercises the new Shi/Chi numeric kernels end-to-end.
    test('∫1/arccosh(1+2x²) dx → CoshIntegral/SinhIntegral', () => {
      const F = ce
        .parse('\\int \\frac{1}{\\operatorname{arccosh}(1+2x^2)} \\, dx')
        .evaluate();
      expect(F.has('Integrate')).toBe(false);
      expect(F.toString()).toMatch(/CoshIntegral|SinhIntegral/);
      verify(
        '\\frac{1}{\\operatorname{arccosh}(1+2x^2)}',
        [0.4, 0.7, 1.1, 1.6, 2.2]
      );
    });
  });
});

describe('∫ 1/(2+3x⁴)² dx with the Rubi rules (1.1.3.2 #703)', () => {
  function hasInexactNumber(e: Expression): boolean {
    if (e.isNumberLiteral) return e.isExact === false;
    return e.ops?.some(hasInexactNumber) ?? false;
  }

  const rubi = new ComputeEngine();
  beforeAll(() => loadIntegrationRules(rubi));

  test('evaluates to a correct antiderivative in well under the guard', () => {
    const F = rubi.parse('\\int \\frac{1}{(2+3x^4)^2} dx').evaluate();
    expect(F.has('Integrate')).toBe(false);
    expect(hasInexactNumber(F)).toBe(false);

    const dF = rubi.box(['D', F, 'x']).evaluate();
    for (const t of [-1.7, -0.6, 0.35, 0.9, 1.45]) {
      const expected = 1 / (2 + 3 * t ** 4) ** 2;
      const actual = dF.subs({ x: t }).N().re;
      expect(Math.abs(actual - expected)).toBeLessThan(1e-12 * expected);
    }
  }, 30_000);
});

describe('Rubi error functions and Fungrim special values', () => {
  test.each(['Erf', 'Erfi', 'Erfc'])(
    'affine %s and its quotient by x',
    (head) => {
      const ce = rubiEngine();
      const affine = ce.expr([head, ['Add', 1, ['Multiply', 2, 'x']]]);
      const quotient = ce.expr(['Divide', [head, ['Multiply', 2, 'x']], 'x']);
      for (const f of [affine, quotient]) {
        const result = ce.function('Integrate', [f, ce.symbol('x')]).evaluate();
        expect(result.has('Integrate')).toBe(false);
        if (f === quotient) expect(result.has('HypergeometricPFQ')).toBe(true);
        const at = (x: number) => result.subs({ x }).N().re;
        for (const x of [-0.4, 0.3])
          expect((at(x + 1e-5) - at(x - 1e-5)) / 2e-5).toBeCloseTo(
            f.subs({ x }).N().re,
            7
          );
      }
    }
  );

  test.each([
    'Erf',
    'Erfc',
    'Erfi',
    'FresnelS',
    'FresnelC',
    'ExpIntegralEi',
    'LogIntegral',
    'SinIntegral',
    'CosIntegral',
    'SinhIntegral',
    'CoshIntegral',
  ])('Chapter 8 moments, affine arguments and quotients of %s', (head) => {
    const ce = rubiEngine();
    const x = ce.symbol('x');
    const f = ce.function(head, [x.mul(2)]);
    const cases = [x.mul(f)];
    if (head.startsWith('Erf')) cases.push(x.pow(2).mul(f));
    else {
      const shifted = ce.function(head, [x.mul(2).add(1)]);
      cases.push(shifted, f.div(x));
      if (head === 'LogIntegral')
        cases.push(x.mul(shifted), x.pow(2).mul(shifted));
    }
    for (const integrand of cases) {
      const p = ce.function('Integrate', [integrand, x]).evaluate();
      expect(p.has('Integrate')).toBe(false);
      for (const t of head === 'ExpIntegralEi' ? [-0.31, 0.63] : [0.63, 0.86]) {
        const h = 1e-5;
        const left = p.subs({ x: t - h }).N();
        const right = p.subs({ x: t + h }).N();
        const expected = integrand.subs({ x: t }).N();
        expect((right.re - left.re) / (2 * h)).toBeCloseTo(expected.re, 6);
        expect((right.im - left.im) / (2 * h)).toBeCloseTo(expected.im, 6);
      }
    }
  });

  test.each(['Erf', 'Erfc', 'Erfi'])(
    '%s squares and Gaussian products',
    (head) => {
      const ce = rubiEngine();
      const x = ce.symbol('x');
      const f = ce.function(head, [x.mul(2)]);
      const g = ce.function('Exp', [x.pow(2).mul(head === 'Erfi' ? 4 : -4)]);
      for (const integrand of [
        ce.function(head, [x.mul(2).add(1)]).pow(2),
        x.mul(f.pow(2)),
        x.pow(2).mul(f.pow(2)),
        g.div(f.pow(2)),
        f.div(g),
        f.div(x.mul(g)),
      ]) {
        const p = ce.function('Integrate', [integrand, x]).evaluate();
        expect(p.has('Integrate')).toBe(false);
        for (const t of [-0.45, 0.23]) {
          const at = (y: number) => p.subs({ x: y }).N().re;
          const expected = integrand.subs({ x: t }).N().re;
          const error = (at(t + 1e-5) - at(t - 1e-5)) / 2e-5 - expected;
          expect(Math.abs(error)).toBeLessThan(
            1e-6 * Math.max(1, Math.abs(expected))
          );
        }
      }
    },
    30_000
  );

  test('Lambert W powers, polynomial weights and Jacobian factors', () => {
    const ce = rubiEngine();
    const x = ce.symbol('x');
    const w = ce.function('LambertW', [x.mul(2)]);
    const shifted = ce.function('LambertW', [x.mul(2).add(1)]);
    const reciprocal = ce.function('LambertW', [ce.number(2).div(x)]);
    const lower = ce.function('LambertW', [x.div(-4), ce.NegativeOne]);
    for (const f of [
      w,
      lower,
      shifted.pow(-5),
      x.pow(3).mul(shifted.mul(3).sqrt()),
      x.pow(4).div(w.pow(3)),
      x.pow(3).mul(reciprocal),
      ce.One.div(x.pow(4).mul(w.add(1))),
      ce.One.div(x.mul(w)),
      ce.One.div(ce.function('LambertW', [x.pow(2)]).add(1)),
      x.mul(shifted.pow(2)),
      x.mul(shifted).div(shifted.add(1)),
    ])
      checkPrimitive(ce, f);
    for (const f of [
      w,
      ce.One.div(w.add(1)),
      x.mul(w.pow(2)),
      ce.One.div(ce.function('LambertW', [x.pow(2)]).add(1)),
    ]) {
      const p = ce.function('Integrate', [f, x]).evaluate();
      expect(p.has('Integrate')).toBe(false);
      expect(Number.isFinite(p.subs({ x: 0 }).N().re)).toBe(true);
    }
    for (const f of [
      w.div(shifted.add(1)),
      ce.function('LambertW', [x, x]),
      ce.function('LambertW', [x.pow(2).add(x)]),
    ])
      expect(ce._integrationProvider!(f, 'x')?.has('Integrate') ?? true).toBe(
        true
      );
  }, 30_000);

  test('Lambert W moments with fractional and symbolic exponents', () => {
    const ce = rubiEngine();
    const x = ce.symbol('x');
    const n = ce.symbol('n');
    const w = ce.function('LambertW', [x.pow(n).mul(2)]);
    const f = x.pow(n.mul(4).sub(ce.One)).div(w.pow(3));
    const p = ce.function('Integrate', [f, x]).evaluate();
    expect(p.has('Integrate')).toBe(false);
    const derivative = ce.function('D', [p, x]).evaluate();
    for (const t of [0.43, 0.89]) {
      const point = { x: t, n: 1.2 };
      expect(derivative.subs(point).N().re).toBeCloseTo(
        f.subs(point).N().re,
        9
      );
    }
    checkPrimitive(
      ce,
      ce.function('LambertW', [x.pow(ce.number([1, 4])).mul(2)]).pow(-3)
    );
  });

  test('Lambert W moments keep independent powers and scales symbolic', () => {
    const ce = rubiEngine();
    const x = ce.symbol('x');
    const m = ce.symbol('m');
    const p = ce.symbol('p');
    const d = ce.symbol('d');
    const w = ce.function('LambertW', [x.mul(2)]);
    const shifted = ce.function('LambertW', [x.mul(2).add(1)]);
    const power = w.mul(3).pow(p);
    for (const f of [
      x.pow(m).mul(power),
      power.div(x),
      shifted.mul(3).pow(p),
      x.pow(m).div(d.add(d.mul(w))),
      x.pow(3).div(d.add(d.mul(shifted))),
      x.pow(p.neg().sub(ce.One)).mul(power),
    ]) {
      const primitive = ce.function('Integrate', [f, x]).evaluate();
      expect(primitive.has('Integrate')).toBe(false);
      for (const params of [
        { m: 0.25, p: 0.6, d: 2 },
        { m: -2.5, p: 0.3, d: -3 },
      ]) {
        const at = (t: number) => primitive.subs({ ...params, x: t }).N().re;
        for (const t of [0.43, 0.89]) {
          const y = f.subs({ ...params, x: t }).N().re;
          const error = (at(t + 1e-5) - at(t - 1e-5)) / 2e-5 - y;
          expect(Math.abs(error)).toBeLessThan(1e-6 * Math.max(1, Math.abs(y)));
        }
      }
    }
    for (const f of [w.pow(x), w.pow(p.add(x)), ce.One.div(d.add(w.mul(2)))])
      expect(ce._integrationProvider!(f, 'x')?.has('Integrate') ?? true).toBe(
        true
      );
  }, 30_000);

  test('the regular Lambert W primitive differentiates through Kummer M', () => {
    const ce = rubiEngine();
    const x = ce.symbol('x');
    const w = ce.function('LambertW', [x.pow(2)]);
    const f = ce.One.div(w.add(1));
    const p = ce.function('Integrate', [f, x]).evaluate();
    expect(p.has('Hypergeometric1F1')).toBe(true);
    const derivative = ce.function('D', [p, x]).evaluate();
    expect(derivative.has('Derivative')).toBe(false);
    for (const t of [0.43, 0.89])
      expect(derivative.subs({ x: t }).N().re).toBeCloseTo(
        f.subs({ x: t }).N().re,
        9
      );
  });

  test('half-integer powers over x keep rational coefficients', () => {
    const ce = rubiEngine();
    const x = ce.symbol('x');
    const w = ce.function('LambertW', [x]);
    const p = ce.function('Integrate', [w.sqrt().div(x), x]).evaluate();
    const expected = w
      .sqrt()
      .mul(2)
      .add(w.pow(ce.number([3, 2])).mul(ce.number([2, 3])));
    expect(p.isSame(expected)).toBe(true);
    const f = w.sqrt().div(x.mul(w.add(1)));
    expect(
      ce.function('Integrate', [f, x]).evaluate().isSame(w.sqrt().mul(2))
    ).toBe(true);
  });

  test('generalized exponential integral moments, including m + n = 0', () => {
    const ce = rubiEngine();
    const x = ce.symbol('x');
    const e = (n: number, z: Expression = x.mul(2)) =>
      ce.function('ExpIntegralE', [ce.number(n), z]);
    for (const f of [
      e(2, x.mul(2).add(1)),
      e(2).mul(x),
      e(2).div(x),
      e(1).div(x),
      e(2).div(x.pow(2)),
      e(-2).mul(x.pow(2)),
      e(2, x.mul(2).add(1)).mul(x.pow(2)),
      e(0, x.mul(2).add(1)).div(x.mul(4).add(2).pow(2)),
      e(3, x.mul(2).add(1)).div(x.mul(4).add(3).pow(4)),
      e(-3, x.mul(2).add(1)).div(x.mul(4).add(3).pow(2)),
      ce
        .function('ExpIntegralE', [ce.number([5, 2]), x.mul(2)])
        .div(x.mul(3).pow(ce.number([5, 2]))),
      ce.function('ExpIntegralE', [ce.number([1, 2]), x.mul(2)]).div(x.sqrt()),
    ])
      checkPrimitive(ce, f);
  }, 30_000);

  test('Ei squares, shifted quotients and exponential products', () => {
    const ce = rubiEngine();
    const x = ce.symbol('x');
    const z = x.mul(2);
    const ei = ce.function('ExpIntegralEi', [z]);
    const shifted = ce.function('ExpIntegralEi', [z.add(1)]);
    for (const f of [
      ei.pow(2),
      x.mul(ei.pow(2)),
      x.pow(2).mul(shifted.pow(2)),
      shifted.div(x.pow(2)),
      shifted.div(x.pow(3)),
      x
        .pow(2)
        .mul(ce.E.pow(x.add(1)))
        .mul(shifted),
      ce.E.pow(z).mul(ei).div(x.pow(3)),
      ce.E.pow(z.add(1)).mul(ei).div(x),
    ])
      checkPrimitive(ce, f);

    // Cancel opposite symbolic slopes before the residual reaches Ei(0).
    const bx = ce.symbol('b').mul(x);
    const f = ce.E.pow(bx.neg()).mul(ce.function('ExpIntegralEi', [bx]));
    checkPrimitive(ce, f, { b: 2 });
  });

  test('Ei of a logarithm with power weights and vanishing exponents', () => {
    const ce = rubiEngine();
    const x = ce.symbol('x');
    const z = x.pow(2).mul(3).ln().add(3);
    const ei = ce.function('ExpIntegralEi', [z]);
    for (const f of [ei, x.mul(ei), ei.div(x), ei.div(x.pow(3))])
      checkPrimitive(ce, f);
    const f = x
      .mul(2)
      .pow(ce.symbol('m'))
      .mul(ce.function('ExpIntegralEi', [z.mul(2)]));
    checkPrimitive(ce, f, { m: 0.5 });

    // A tiny exact q = m+1 still needs the second Ei term.
    const q = ce.number([1, 10000000000000]);
    for (const m of [q.sub(ce.One), q.sub(ce.number(3))]) {
      const near = x.pow(m).mul(ei);
      const p = ce.function('Integrate', [near, x]).evaluate();
      expect(p.has('Integrate')).toBe(false);
      expect(p.toString().match(/ExpIntegralEi/g)).toHaveLength(2);
    }
  });

  test('decline Ei reductions outside the substitution hypotheses', () => {
    const ce = rubiEngine();
    const x = ce.symbol('x');
    for (const f of [
      ce.function('ExpIntegralEi', [x.pow(2).add(x).ln().add(1)]).div(x),
      ce
        .function('ExpIntegralEi', [x.mul(3)])
        .mul(ce.E.pow(x.mul(2)))
        .div(x.pow(2)),
      ce
        .function('ExpIntegralEi', [x.mul(2).add(1)])
        .mul(ce.E.pow(x.mul(2)))
        .div(x),
    ])
      expect(ce.function('Integrate', [f, x]).evaluate().has('Integrate')).toBe(
        true
      );
  });

  function checkPrimitive(
    ce: ComputeEngine,
    f: Expression,
    params?: Record<string, number>
  ): void {
    let p = ce.function('Integrate', [f, ce.symbol('x')]).evaluate();
    if (params) {
      p = p.subs(params);
      f = f.subs(params);
    }
    expect(p.has('Integrate')).toBe(false);
    for (const x of [0.43, 0.89]) {
      const h = 1e-5;
      const a = p.subs({ x: x - h }).N();
      const b = p.subs({ x: x + h }).N();
      const y = f.subs({ x }).N();
      const error = Math.hypot(
        (b.re - a.re) / (2 * h) - y.re,
        (b.im - a.im) / (2 * h) - y.im
      );
      expect(error).toBeLessThan(1e-6 * Math.max(1, Math.hypot(y.re, y.im)));
    }
  }

  test('upper incomplete gamma with an affine argument or a power weight', () => {
    const ce = rubiEngine();
    for (const f of [
      ce.expr(['Gamma', 3, ['Add', 2, ['Multiply', 2, 'x']]]),
      ce.expr(['Multiply', 'x', ['Gamma', 3, ['Multiply', 2, 'x']]]),
    ]) {
      const p = ce.function('Integrate', [f, ce.symbol('x')]).evaluate();
      expect(p.has('Integrate')).toBe(false);
      const at = (x: number) => p.subs({ x }).N().re;
      expect((at(0.70001) - at(0.69999)) / 2e-5).toBeCloseTo(
        f.subs({ x: 0.7 }).N().re,
        7
      );
    }
  });

  test('upper gamma quotients and independent affine factors', () => {
    const ce = rubiEngine();
    const x = ce.symbol('x');
    const z = x.mul(2).add(1);
    const y = x.mul(3).add(4);
    const g = (n: number, arg = z) => ce.function('Gamma', [ce.number(n), arg]);
    for (const n of [-3, 0, 1, 3, 0.5]) {
      checkPrimitive(ce, g(n, x.mul(2)).div(x));
      checkPrimitive(ce, g(n).mul(y.pow(3)));
      checkPrimitive(ce, g(n).div(z.mul(2)));
    }
    for (const n of [-3, 0, 2, 3]) checkPrimitive(ce, g(n).div(y.pow(4)));
    checkPrimitive(ce, g(2).mul(x.pow(ce.number([1, 3]))));
    checkPrimitive(ce, g(2).mul(y.pow(ce.symbol('m'))), { m: -0.5 });
    checkPrimitive(ce, g(0.5).mul(z.mul(2).pow(2)));
    for (const f of [g(0).div(y), g(-2).mul(y.pow(0.5))])
      expect(ce.function('Integrate', [f, x]).evaluate().has('Integrate')).toBe(
        true
      );
  });

  test('logarithmic upper gamma, including q=0 and q=h', () => {
    const ce = rubiEngine();
    const x = ce.symbol('x');
    const z = x.pow(2).mul(3).ln().add(2);
    for (const n of [0, 0.5, 2]) {
      const g = ce.function('Gamma', [ce.number(n), z]);
      for (const f of [g, g.div(x), g.mul(x), g.div(x.pow(2))])
        checkPrimitive(ce, f);
    }
  });

  test('affine log gamma and polynomial polygamma moments', () => {
    const ce = rubiEngine();
    const x = ce.symbol('x');
    const z = x.mul(2).add(1);
    const y = x.mul(3).add(1);
    const log = ce.function('LogGamma', [z]);
    const principal = ce.function('Gamma', [z]).ln();
    for (const f of [
      log,
      principal,
      ce.function('Digamma', [z]).mul(y),
      ce.function('Trigamma', [z]).mul(y.pow(2)),
      ce.function('PolyGamma', [ce.One, z]).mul(x.pow(2)),
    ])
      checkPrimitive(ce, f);
    checkPrimitive(
      ce,
      ce.function('PolyGamma', [ce.symbol('n'), z]).mul(y.pow(3)),
      { n: 4 }
    );

    // Check the lowered orders both numerically and by cancellation
    // through the symbolic derivative ladder.
    for (const f of [
      log.mul(y),
      log.mul(y.pow(2)),
      log.mul(y.pow(3)),
      principal.mul(y),
      principal.mul(y.pow(2)),
    ]) {
      checkPrimitive(ce, f);
      const p = ce.function('Integrate', [f, x]).evaluate();
      expect(p.has('Integrate')).toBe(false);
      expect(
        ce.expr(['D', p, 'x']).evaluate().sub(f).simplify().isSame(0)
      ).toBe(true);
    }
  });

  test('gamma powers and the derivative of a polygamma quotient', () => {
    const ce = rubiEngine();
    const x = ce.symbol('x');
    const z = x.mul(2).add(1);
    const psi = (n: number) => ce.function('PolyGamma', [ce.number(n), z]);
    const gamma = ce.function('Gamma', [z]);
    const factorial = ce.function('Factorial', [x.mul(2)]);
    for (const base of [gamma, factorial])
      checkPrimitive(ce, base.pow(ce.symbol('n')).mul(psi(0)), { n: 1.5 });
    const first = psi(1).div(x.pow(2));
    checkPrimitive(ce, first.sub(psi(2).mul(2).div(x)));
    for (const f of [
      first.sub(psi(2).mul(3).div(x)),
      psi(0).mul(ce.function('Gamma', [x])),
      ce.function('PolyGamma', [x, z]),
      ce.function('LogGamma', [z]).div(x),
    ])
      expect(ce.function('Integrate', [f, x]).evaluate().has('Integrate')).toBe(
        true
      );
  });

  test('Fungrim expands the Rubi primitive at i on request', () => {
    const ce = new ComputeEngine();
    loadIntegrationRules(ce);
    const f = ['Divide', ['Ln', ['Subtract', 1, 'x']], 'x'];
    const primitive = ce.expr(['Integrate', f, 'x']).evaluate();
    const value = primitive.subs({ x: ce.I });
    expect(value.has('PolyLog')).toBe(true);
    loadIdentities(ce, { topics: ['imaginary_unit'] });
    const rules = ce.simplificationRules.filter(
      (r) =>
        typeof r === 'object' &&
        r !== null &&
        'id' in r &&
        r.id === 'fungrim:208da7'
    );
    const expanded = value.replace(rules, { recursive: true })?.simplify();
    expect(
      expanded?.isSame(
        ce.expr([
          'Subtract',
          ['Divide', ['Power', 'Pi', 2], 48],
          ['Multiply', 'ImaginaryUnit', 'CatalanConstant'],
        ])
      )
    ).toBe(true);
  });
});

describe('guarded Fungrim postprocessing', () => {
  test('4.2.10 #167 collects exact shifts inside Ci without assuming periodicity', () => {
    const ce = new ComputeEngine();
    loadIntegrationRules(ce, { postprocess: simplifyAntiderivative });
    const x = ce.symbol('x');
    const a = ce.symbol('a');
    const base = a.add(a.mul(ce.function('Cos', [x])));
    const f = base.pow(ce.number([3, 2])).div(x);
    const p = ce.function('Integrate', [f, x]).evaluate();
    expect(p.has('Integrate')).toBe(false);
    expect(p.has('CosIntegral')).toBe(true);
    expect(p.has('Pi')).toBe(false);
    for (const t of [0.3, 1.2]) {
      const at = (y: number) => p.subs({ a: 2, x: y }).N().re;
      expect((at(t + 1e-5) - at(t - 1e-5)) / 2e-5).toBeCloseTo(
        (2 + 2 * Math.cos(t)) ** 1.5 / t,
        6
      );
    }
    const shifted = ce.expr([
      'CosIntegral',
      [
        'Add',
        'x',
        ['Multiply', ['Rational', 1, 2], 'Pi'],
        ['Multiply', ['Rational', 3, 2], 'Pi'],
      ],
    ]);
    const expected = ce.expr([
      'CosIntegral',
      ['Add', 'x', ['Multiply', 2, 'Pi']],
    ]);
    expect(simplifyAntiderivative(shifted).isSame(expected)).toBe(true);
  });

  test('Kummer products simplify only with a matching factor', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.declare('a', 'real');
    const x = ce.symbol('x');
    const kummer = ce.function('Hypergeometric1F1', [ce.One, ce.number(2), x]);
    expect(
      simplifyAntiderivative(x.mul(kummer)).isSame(ce.E.pow(x).sub(ce.One))
    ).toBe(true);
    const transformed = ce.expr([
      'Multiply',
      ['Exp', 'x'],
      ['Hypergeometric1F1', ['Subtract', 3, 'a'], 3, ['Negate', 'x']],
    ]);
    expect(
      simplifyAntiderivative(transformed).isSame(
        ce.expr(['Hypergeometric1F1', 'a', 3, 'x'])
      )
    ).toBe(true);
    const erf = ce.function('Erf', [x]);
    for (const [a, z, scale] of [
      [ce.Half, x.pow(2).neg(), ce.One],
      [ce.One, x.pow(2), ce.E.pow(x.pow(2).neg())],
    ]) {
      const product = ce.function('Multiply', [
        x.mul(2).mul(scale).div(ce.Pi.sqrt()),
        ce.function('Hypergeometric1F1', [a, ce.number([3, 2]), z]),
      ]);
      expect(simplifyAntiderivative(product).isSame(erf)).toBe(true);
    }
    for (const f of [
      kummer,
      kummer.mul(ce.symbol('a')),
      kummer.mul(x.sqrt()),
      ce.expr([
        'Multiply',
        'x',
        ['Hypergeometric1F1', 1, 2.000000000000001, 'x'],
      ]),
      ce.expr([
        'Multiply',
        ['Exp', 'x'],
        ['Hypergeometric1F1', ['Subtract', -1, 'a'], -1, ['Negate', 'x']],
      ]),
    ])
      expect(simplifyAntiderivative(f)).toBe(f);
  });

  test('the optional Kummer reduction preserves the value at W(0)', () => {
    const ce = new ComputeEngine();
    loadIntegrationRules(ce, { postprocess: simplifyAntiderivative });
    const x = ce.symbol('x');
    const w = ce.function('LambertW', [x]);
    const m = ce.function('Hypergeometric1F1', [
      ce.One,
      ce.number(2),
      w.mul(2),
    ]);
    const reduced = simplifyAntiderivative(w.pow(3).mul(m));
    expect(reduced.has('Hypergeometric1F1')).toBe(false);
    expect(reduced.subs({ x: 0 }).N().isSame(0)).toBe(true);
    const factored = ce.function('Multiply', [w.pow(3), ce.One.sub(m.mul(3))]);
    const compact = simplifyAntiderivative(factored);
    expect(compact.has('Hypergeometric1F1')).toBe(false);
    for (const t of [0, -0.2, 0.5])
      expect(compact.subs({ x: t }).N().re).toBeCloseTo(
        factored.subs({ x: t }).N().re,
        12
      );
    const f = w.pow(2).div(x.pow(2));
    const p = ce.function('Integrate', [f, x]).evaluate();
    expect(p.has('Hypergeometric1F1')).toBe(false);
    expect(p.has('Integrate')).toBe(false);
    const at = (t: number) => p.subs({ x: t }).N().re;
    expect((at(0.50001) - at(0.49999)) / 2e-5).toBeCloseTo(
      f.subs({ x: 0.5 }).N().re,
      7
    );
  });

  test('automatically reduces a closed primitive without installing identities', () => {
    const ce = new ComputeEngine();
    const before = ce.simplificationRules.slice();
    const integral = ce.expr(['Integrate', ['Gamma', ['Rational', 1, 2]], 'x']);
    loadIntegrationRules(ce, { postprocess: simplifyAntiderivative });
    const expected = ce.expr(['Multiply', 'x', ['Sqrt', 'Pi']]);
    expect(integral.evaluate().isSame(expected)).toBe(true);
    const trace: RuleSteps = [];
    const f = ce.expr(['Gamma', ['Rational', 1, 2]]);
    expect(ce._integrationProvider!(f, 'x', trace)?.isSame(expected)).toBe(
      true
    );
    expect(trace.at(-1)?.because).toBe('integrate.simplify');
    expect(ce.simplificationRules).toEqual(before);
    loadIntegrationRules(ce);
    expect(ce._integrationProvider!(f, 'x')?.has('Gamma')).toBe(true);
    loadIntegrationRules(ce, { postprocess: () => ce.NaN });
    expect(ce._integrationProvider!(f, 'x')?.has('Gamma')).toBe(true);
    loadIntegrationRules(ce, {
      postprocess: () => {
        throw new Error('rewrite failed');
      },
    });
    expect(ce._integrationProvider!(f, 'x')?.has('Gamma')).toBe(true);
    const cancel = new CancellationError({ cause: 'timeout' });
    loadIntegrationRules(ce, {
      postprocess: () => {
        throw cancel;
      },
    });
    expect(() => ce._integrationProvider!(f, 'x')).toThrow(cancel);
  });

  test('reduces the substituted dilogarithm with no rule selection by the user', () => {
    const ce = new ComputeEngine();
    const p = ce.expr(['Negate', ['PolyLog', 2, 'x']]);
    expect(simplifyAntiderivative(p)).toBe(p);
    const value = simplifyAntiderivative(p.subs({ x: ce.I }));
    expect(value.has('PolyLog')).toBe(false);
    expect(value.has('CatalanConstant')).toBe(true);
    expect(value.N().re).toBeCloseTo(Math.PI ** 2 / 48, 12);
    expect(value.N().im).toBeCloseTo(-0.915965594177219, 12);
    expect(simplifyAntiderivative(value)).toBe(value);
  });

  test('requires branch evidence and respects the current angular unit', () => {
    const ce = new ComputeEngine();
    ce.declare('z', 'complex');
    ce.declare('t', 'real');
    const log = (x: string) => ce.expr(['Ln', ['Exp', x]]);
    const root = (x: string) => ce.expr(['Sqrt', ['Power', x, 2]]);
    expect(simplifyAntiderivative(log('t')).isSame(ce.symbol('t'))).toBe(true);
    expect(
      simplifyAntiderivative(root('t')).isSame(ce.expr(['Abs', 't']))
    ).toBe(true);
    for (const e of [
      log('z'),
      root('z'),
      ce.expr(['Arctan', ['Tan', 2]]),
      ce.expr(['Arctan', ['Tan', 't']]),
      ce.expr(['Arctan', ['Tan', ['Divide', 'Pi', 2]]]),
      ce.expr(['Gamma', 1.000000000000001]),
    ])
      expect(simplifyAntiderivative(e)).toBe(e);
    const a = ce.expr(['Arctan', ['Tan', 1]]);
    expect(simplifyAntiderivative(a).isSame(1)).toBe(true);
    const shifted = ce.expr(['Sin', ['Add', 't', 'Pi']]);
    expect(
      simplifyAntiderivative(shifted).isSame(ce.expr(['Negate', ['Sin', 't']]))
    ).toBe(true);
    ce.angularUnit = 'deg';
    expect(simplifyAntiderivative(a)).toBe(a);
    expect(simplifyAntiderivative(shifted)).toBe(shifted);
  });

  test('leaves binders, unrelated expressions and oversized inputs alone', () => {
    const ce = new ComputeEngine();
    const g = ce.expr(['Gamma', 1]);
    const large = ce.function(
      'Add',
      Array.from({ length: 65 }, (_, i) =>
        ce.function('Multiply', [g, ce.symbol('v' + i)])
      )
    );
    for (const e of [
      large,
      ce.expr(['Function', ['Gamma', 1], 'x']),
      ce.expr(['Cos', 'x']),
    ])
      expect(simplifyAntiderivative(e)).toBe(e);
  });
});

describe('An integrand whose value holds another function', () => {
  // The value of `Gamma(1/2, z)` is `sqrt(pi)*Erfc(sqrt(z))`: the rules are tried on
  // the value, then on the integrand as it is written.
  test('integrates as it is written when its value has no integral', () => {
    const ce = rubiEngine();
    const f = ce.expr([
      'Multiply',
      ['Gamma', ['Rational', 1, 2], 'x'],
      ['Power', 'x', 2],
    ]);
    const F = ce.expr(['Integrate', f, 'x']).evaluate();
    expect(F.has('Integrate')).toBe(false);
    const at = (e: Expression, x: number) => e.subs({ x }).N().re;
    for (const x of [0.7, 2])
      expect((at(F, x + 1e-4) - at(F, x - 1e-4)) / 2e-4).toBeCloseTo(
        at(f, x),
        6
      );
  });
});
