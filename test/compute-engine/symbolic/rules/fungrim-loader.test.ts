/**
 * Acceptance suite for the Fungrim Phase-1 runtime loader
 * (docs/fungrim/FUNGRIM-PLAN-5-LOADER.md §3 M2, §2.7, §2.8).
 *
 * Covers: load report shape, idempotence, topic/class/purpose filtering,
 * shell declarations, guard positive/negative controls (fail-closed),
 * per-engine isolation, solve/harmonization routing, the onGuardUndecided
 * debug hook, and curated before/after examples from the artifact.
 *
 * NOTE: this suite intentionally does NOT use the shared engine from
 * `test/utils` — the loader mutates the engine's rule stores and scope, so
 * each scenario gets its own engine instance.
 */

import { ComputeEngine } from '../../../../src/compute-engine.js';
import {
  loadIdentities,
  FUNGRIM_CORE,
  simplifyAntiderivative,
} from '../../../../src/identities.js';
import type { FungrimRuleData } from '../../../../src/identities.js';

describe('Fungrim upper incomplete gamma antiderivatives', () => {
  it('reduces orders 1 and 1/2 while preserving the principal square root', () => {
    const ce = new ComputeEngine();
    const z = ce.expr(['Multiply', 'a', 'x']);
    const first = ce.function('Gamma', [ce.One, z]);
    expect(simplifyAntiderivative(first).isSame(ce.E.pow(z.neg()))).toBe(true);

    const square = ce.expr(['Power', 'x', 2]);
    const half = ce.function('Gamma', [ce.number([1, 2]), square]);
    const p = simplifyAntiderivative(half);
    expect(p.has('Gamma')).toBe(false);
    expect(p.has('Erfc')).toBe(true);
    for (const x of [-1, 0, 1])
      expect(p.subs({ x }).N().re).toBeCloseTo(half.subs({ x }).N().re, 12);
  });

  it('leaves other orders, intervals, collections and infinite limits alone', () => {
    const ce = new ComputeEngine();
    for (const g of [
      ce.expr(['Gamma', 1.000000000000001, 'x']),
      ce.expr(['Gamma', 2, 'x']),
      ce.expr(['Gamma', 1, 'x', 2]),
      ce.expr(['Gamma', 1, ['List', 1, 2]]),
      ce.expr(['Gamma', 1, 'NegativeInfinity']),
    ])
      expect(simplifyAntiderivative(g)).toBe(g);
  });

  it('respects local definitions of Gamma and Erfc', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('Erfc', { signature: '(number) -> number' });
    const half = ce.expr(['Gamma', ['Rational', 1, 2], 'x']);
    expect(simplifyAntiderivative(half)).toBe(half);
    ce.declare('Gamma', { signature: '(number, number) -> number' });
    const first = ce.expr(['Gamma', 1, 'x']);
    expect(simplifyAntiderivative(first)).toBe(first);
  });
});

// ---------------------------------------------------------------------------
// Import side effects
// ---------------------------------------------------------------------------

describe('importing the loader module', () => {
  it('has no side effects on a fresh engine', () => {
    // `loadIdentities` and `FUNGRIM_CORE` are imported above; merely
    // importing them must not register rules or declare shells anywhere.
    const ce = new ComputeEngine();
    expect(
      ce.simplificationRules.some(
        (r) =>
          typeof r === 'object' &&
          r !== null &&
          'id' in r &&
          typeof r.id === 'string' &&
          r.id.startsWith('fungrim:')
      )
    ).toBe(false);
    expect(
      ce.solveRules.some(
        (r) =>
          typeof r === 'object' &&
          r !== null &&
          'id' in r &&
          typeof r.id === 'string' &&
          r.id.startsWith('fungrim:')
      )
    ).toBe(false);
    // CarlsonRF is still a shell-only head (JacobiTheta, DedekindEta,
    // EllipticK/E, AGM and the hypergeometrics became engine built-ins
    // with the Tier-2 numeric kernels)
    expect(ce.lookupDefinition('CarlsonRF')).toBeUndefined();
    expect(ce.expr(['Gamma', ['Rational', 1, 2]]).simplify().toString()).toBe(
      'Gamma(1/2)'
    );
  });
});

describe('identities with indexed parameters', () => {
  it('combines arguments only within the principal range (−π, π]', () => {
    const ce = new ComputeEngine();
    loadIdentities(ce, { topics: ['atan'] });
    const rules = ce.rules(
      ce.simplificationRules.filter(
        (r) =>
          typeof r === 'object' &&
          r !== null &&
          'id' in r &&
          (r.id === 'fungrim:a020e9' || r.id === 'fungrim:1d730a')
      )
    );
    const combine = (
      op: 'Add' | 'Subtract',
      y: number,
      x: number,
      v: number,
      u: number | ReturnType<typeof ce.number>
    ) => ce.expr([op, ['Arctan2', y, x], ['Arctan2', v, u]]).replace(rules);
    expect(combine('Add', 3, 2, 7, 5)?.json).toEqual(['Arctan2', 29, -11]);
    expect(combine('Subtract', 3, 2, 7, 5)?.json).toEqual(['Arctan2', 1, 31]);
    expect(combine('Add', 1, 0, 1, 0)?.json).toEqual(['Arctan2', 0, -1]);
    expect(combine('Add', -1, 0, -1, 0)).toBeNull();
    expect(combine('Add', 0, -1, 0, -1)).toBeNull();
    expect(combine('Add', 1, -1, 1, -1)).toBeNull();
    expect(combine('Subtract', 0, 1, 0, -1)).toBeNull();
    expect(combine('Subtract', 1, -1, -1, -1)).toBeNull();
    expect(combine('Add', 0, 0, 1, 1)).toBeNull();
    // Inexact coordinates decline. Exact sums can round to π on either
    // side of the cut, so both signs must be decided algebraically.
    expect(combine('Add', 1, 0, 1, -1e-100)).toBeNull();
    const tiny = ce.number([1n, 10n ** 100n]);
    expect(combine('Add', 1, 0, 1, tiny.neg())).toBeNull();
    expect(combine('Add', 1, 0, 1, tiny)?.isSame(
      ce.expr(['Arctan2', tiny, -1])
    )).toBe(true);
    ce.angularUnit = 'deg';
    expect(combine('Add', 3, 2, 7, 5)).toBeNull();
  });

  it('keeps the coefficients of a differential equation constant', () => {
    const ce = new ComputeEngine();
    loadIdentities(ce, { topics: ['sine'] });
    for (const v of ['a', 'b', 't']) ce.declare(v, 'complex');
    const rules = ce.rules(ce.simplificationRules);
    const apply = (coefficient: string | ['Random']) => {
      const f = ce.expr([
        'Add',
        ['Multiply', coefficient, ['Sin', 't']],
        ['Multiply', 'b', ['Cos', 't']],
      ]);
      return ce.expr([
        'Add',
        ['Apply', ['Derivative', ['Function', f, 't'], 2], 't'],
        f,
      ]).replace(rules);
    };
    expect(apply('a')?.isSame(0)).toBe(true);
    expect(apply('t')?.isSame(0)).not.toBe(true);
    expect(apply(['Random'])?.isSame(0)).not.toBe(true);
    ce.assign('a', ce.expr(['Add', 't', 1]));
    expect(apply('a')?.isSame(0)).not.toBe(true);
  });
});

it('requires a primitive character for the exact Gauss sum modulus', () => {
  const ce = new ComputeEngine();
  loadIdentities(ce, { topics: ['dirichlet'] });
  ce.declare('chi', 'function');
  const magnitude = (q: number) => ce.expr(['Abs', ['GaussSum', q, 'chi']]);
  ce.assume(['Element', 'chi', ['DirichletGroup', 3]]);
  expect(magnitude(3).simplify().isSame(magnitude(3))).toBe(true);
  ce.assume(['Element', 'chi', ['PrimitiveDirichletCharacters', 3]]);
  expect(magnitude(3).simplify().isSame(ce.expr(['Sqrt', 3]))).toBe(true);
  expect(magnitude(4).simplify().isSame(magnitude(4))).toBe(true);
});

// ---------------------------------------------------------------------------
// Full load: report shape, idempotence, shells, before/after examples
// ---------------------------------------------------------------------------

describe('loadIdentities (full artifact)', () => {
  let ce: ComputeEngine;
  let report: ReturnType<typeof loadIdentities>;
  let rulesBefore: number;
  let loadTimeMs: number;

  beforeAll(() => {
    ce = new ComputeEngine();
    rulesBefore = ce.simplificationRules.length;
    const t0 = Date.now();
    report = loadIdentities(ce);
    loadTimeMs = Date.now() - t0;
  });

  it('loads every simplify rule of the artifact on a fresh engine', () => {
    // Default load (solve: false) loads the simplify-target rules and skips
    // the solve-target overlay (the §2.6 root templates).
    const simplifyCount = FUNGRIM_CORE.rules.filter(
      (r) => r.target === 'simplify'
    ).length;
    expect(report.loaded).toBe(simplifyCount);
    expect(report.loaded).toBe(1490);
    // The only default-load skips are the solve templates (solve-disabled).
    expect(report.skipped.every((s) => s.reason === 'solve-disabled')).toBe(
      true
    );
    expect(report.skipped.length).toBe(
      FUNGRIM_CORE.rules.length - simplifyCount
    );
    expect(ce.simplificationRules.length).toBe(rulesBefore + report.loaded);
  });

  it('loads in a reasonable time', () => {
    // ~150ms on a dev laptop; generous CI margin. The time depends on the
    // load of the machine, so the limit is asserted only in a `CE_PERF=1` run.
    // The test then still checks that the load (in `beforeAll`) did not throw.
    if (process.env.CE_PERF === '1') expect(loadTimeMs).toBeLessThan(10_000);
  });

  it('reports byTarget and byPurpose consistent with the artifact manifest', () => {
    expect(report.byTarget).toEqual({
      simplify: 1490,
      solve: 0,
      harmonization: 0,
    });
    expect(report.byPurpose).toEqual({
      simplify: 1400,
      transform: 8,
      expand: 82,
    });
    expect(
      report.byPurpose.simplify +
        report.byPurpose.transform +
        report.byPurpose.expand
    ).toBe(report.loaded);
  });

  it('carries the offline compile ledger from the artifact manifest', () => {
    expect(report.compileLedger).toEqual(FUNGRIM_CORE.manifest.ledger);
    // The corpus-vs-artifact accounting: slice entries = rules + ledgered skips
    const ledgerTotal = Object.values(report.compileLedger).reduce(
      (a, b) => a + b,
      0
    );
    // Solve-target rules are a derived overlay (apply-solve-templates.ts),
    // not slice dispositions — exclude them from the corpus accounting.
    const primaryCount = FUNGRIM_CORE.rules.filter(
      (r) => r.target === 'simplify'
    ).length;
    expect(primaryCount + ledgerTotal).toBe(
      FUNGRIM_CORE.manifest.slice.entries
    );
  });

  it('declares shell heads in the current scope', () => {
    expect(report.declared).toContain('CarlsonRF');
    // The artifact declarations table is pruned of CE built-ins at compile
    // time, against a live engine (Gamma, Digamma, LambertW, … and the
    // Tier-2 kernel heads: JacobiTheta, DedekindEta, EllipticK/E, AGM,
    // Hypergeometric2F1/1F1); a full load declares exactly the pruned table
    expect(report.declared).not.toContain('Gamma');
    expect(report.declared).not.toContain('JacobiTheta');
    expect(report.declared).not.toContain('EllipticK');
    expect(report.declared).toEqual(
      Object.keys(FUNGRIM_CORE.declarations).sort()
    );
    // The Tier-2 heads are usable as built-ins, not shells
    expect(ce.lookupDefinition('JacobiTheta')).toBeDefined();
    expect(ce.lookupDefinition('DedekindEta')).toBeDefined();
  });

  it('never overwrites an already-defined name (user symbols are not shadowed)', () => {
    const ce2 = new ComputeEngine();
    // The user declared their own `JacobiTheta` before loading
    ce2.declare('JacobiTheta', 'real');
    const r = loadIdentities(ce2);
    expect(r.declared).not.toContain('JacobiTheta');
    expect(r.declared).toContain('CarlsonRF');
    // The user definition is untouched (still a plain real-valued symbol)
    expect(ce2.expr('JacobiTheta').type.toString()).toBe('real');
  });

  it('makes shell heads usable (JacobiTheta boxes validly and its value rule fires)', () => {
    const theta = ce.expr(['JacobiTheta', 3, 0, 'ImaginaryUnit']);
    expect(theta.isValid).toBe(true);
    // fungrim:1403b5 — θ₃(0, i) = Γ(1/4) / (√2 π^(3/4)). The closed form is
    // structurally larger, so simplify()'s cost gate rejects it; it remains
    // reachable via replace() (purpose 'simplify', not 'expand').
    const rs = ce.getRuleSet('standard-simplification')!;
    const closed = theta.replace(rs);
    expect(closed).not.toBeNull();
    expect(
      closed!.isEqual(
        ce.expr([
          'Divide',
          ['Gamma', ['Divide', 1, 4]],
          ['Multiply', ['Sqrt', 2], ['Power', 'Pi', ['Divide', 3, 4]]],
        ])
      )
    ).toBe(true);
  });

  it('is idempotent: a second load adds nothing', () => {
    const countBefore = ce.simplificationRules.length;
    const second = loadIdentities(ce);
    expect(second.loaded).toBe(0);
    expect(second.declared).toEqual([]);
    expect(second.skipped.length).toBe(FUNGRIM_CORE.rules.length);
    // On a second default load the simplify rules are already-loaded; the
    // solve overlay stays solve-disabled.
    expect(
      second.skipped.every(
        (s) =>
          s.reason === 'already-loaded' || s.reason === 'solve-disabled'
      )
    ).toBe(true);
    expect(ce.simplificationRules.length).toBe(countBefore);
  });

  // -- Curated before/after examples (artifact rules, docs/fungrim/FUNGRIM-PLAN-5-LOADER.md §2.7) ----

  it('Gamma(1/2) → √π  [fungrim:f826a6]', () => {
    expect(
      ce.expr(['Gamma', ['Rational', 1, 2]]).simplify().isSame(
        ce.expr(['Sqrt', 'Pi'])
      )
    ).toBe(true);
  });

  it('Gamma(3/2) → √π/2  [fungrim:48ac55]', () => {
    expect(
      ce.expr(['Gamma', ['Rational', 3, 2]]).simplify().isSame(
        ce.expr(['Divide', ['Sqrt', 'Pi'], 2])
      )
    ).toBe(true);
  });

  it('Gamma(2) → 1  [fungrim:19d480]', () => {
    expect(ce.expr(['Gamma', 2]).simplify().isSame(1)).toBe(true);
  });

  it('Digamma(1) → -EulerGamma  [fungrim:ea2482]', () => {
    expect(
      ce.expr(['Digamma', 1]).simplify().isSame(ce.expr(['Negate', 'EulerGamma']))
    ).toBe(true);
  });

  it('Digamma(1/2) → -2 ln 2 - EulerGamma  [fungrim:89bed3]', () => {
    // This specific-value rule is tagged `purpose: 'transform'` so it is
    // exempt from simplify()'s cost gate (the closed form is larger than the
    // tiny Digamma(1/2) input). Assert the EXACT symbolic form via isSame —
    // no isEqual numeric fallback, which would pass whether or not the rule
    // actually fired (SYM P2-25).
    const input = ce.expr(['Digamma', ['Rational', 1, 2]]);
    const result = input.simplify();
    // The rule must have fired: the result is no longer the input.
    expect(result.isSame(input)).toBe(false);
    const expected = ce.box([
      'Add',
      ['Multiply', -2, ['Ln', 2]],
      ['Negate', 'EulerGamma'],
    ]);
    expect(result.isSame(expected)).toBe(true);
  });

  it('(1+i)/√(2y) · θ₃(0, 1 + i/y) → θ₂(0, 1 + iy) for a symbolic y > 0  [fungrim:e2288d]', () => {
    // The built-in `expand` rule rewrites this product to one quotient,
    // `((√2/2)(1+i)·θ₃(…))/√y`, which the identity's pattern does not match.
    // The identity fires only because the loader places the identities ahead
    // of the built-in rules. A fresh engine keeps the declaration of `y` out
    // of the shared one.
    const ce2 = new ComputeEngine();
    loadIdentities(ce2, { topics: ['jacobi_theta'] });
    ce2.declare('y', 'real');
    ce2.assume(ce2.expr(['Greater', 'y', 0]));
    const result = ce2
      .expr([
        'Multiply',
        ['Divide', ['Complex', 1, 1], ['Sqrt', ['Multiply', 2, 'y']]],
        ['JacobiTheta', 3, 0, ['Add', ['Divide', ['Complex', 0, 1], 'y'], 1]],
      ])
      .simplify();
    expect(
      result.isSame(
        ce2.expr([
          'JacobiTheta',
          2,
          0,
          ['Add', 1, ['Multiply', 'y', 'ImaginaryUnit']],
        ])
      )
    ).toBe(true);
  });

  // `simplify()` simplifies the operands first, which changes how the
  // argument is written (`-(1/2)·π`, `-(1/4)·z²`), so the canonical pattern
  // of the identity no longer matches. The identity applies because
  // `simplify()` also tries the pattern rules on the expression as it was
  // before its operands were simplified.
  it('LambertW(-π/2) → iπ/2 under simplify()  [fungrim:e1dd64]', () => {
    const ce2 = new ComputeEngine();
    loadIdentities(ce2, { topics: ['lambertw'] });
    const result = ce2
      .expr(['LambertW', ['Negate', ['Multiply', ['Rational', 1, 2], 'Pi']]])
      .simplify();
    expect(
      result.isSame(
        ce2.expr(['Multiply', ['Complex', 0, ['Rational', 1, 2]], 'Pi'])
      )
    ).toBe(true);
  });

  it('W(z, k) exp(W(z, k)) allows z = 0 only on the principal branch [fungrim:88168b]', () => {
    const engine = new ComputeEngine();
    loadIdentities(engine, { topics: ['lambertw'] });
    engine.declare('z', 'complex');
    const rules = engine.rules(
      engine.simplificationRules.filter(
        (r) => typeof r === 'object' && r !== null && 'id' in r && r.id === 'fungrim:88168b'
      )
    );
    const apply = (z: number | string, k: number) => {
      const w = engine.expr(['LambertW', z, k]);
      return engine.expr(['Multiply', w, ['Exp', w]]).replace(rules);
    };
    expect(apply(2, 1)?.isSame(2)).toBe(true);
    expect(apply(0, 0)?.isSame(0)).toBe(true);
    expect(apply(0, 1)).toBeNull();
    expect(apply('z', 1)).toBeNull();
  });

  it('0F1(3/2, -z²/4) → Sinc(z) under simplify()  [fungrim:e2878f]', () => {
    const ce2 = new ComputeEngine();
    loadIdentities(ce2, { topics: ['sinc'] });
    ce2.declare('z', 'complex');
    const result = ce2
      .expr([
        'Hypergeometric0F1',
        ['Rational', 3, 2],
        ['Negate', ['Multiply', ['Rational', 1, 4], ['Power', 'z', 2]]],
      ])
      .simplify();
    expect(result.isSame(ce2.expr(['Sinc', 'z']))).toBe(true);
  });

  it('(-1)^n sin((2n+1)x) → ChebyshevT(2n+1, sin x) under simplify()  [fungrim:9789ee]', () => {
    // The pattern has a `Multiply` head, so the loader registers the identity
    // as a pre-screened function marked as a pattern rule; the mark is what
    // lets `simplify()` try it before the operands are simplified.
    const ce2 = new ComputeEngine();
    loadIdentities(ce2, { topics: ['chebyshev'] });
    ce2.declare('n', 'integer');
    ce2.declare('x', 'complex');
    const result = ce2
      .expr([
        'Multiply',
        ['Sin', ['Multiply', 'x', ['Add', ['Multiply', 2, 'n'], 1]]],
        ['Power', -1, 'n'],
      ])
      .simplify();
    expect(
      result.isSame(
        ce2.expr(['ChebyshevT', ['Add', ['Multiply', 2, 'n'], 1], ['Sin', 'x']])
      )
    ).toBe(true);
  });

  // Errata round-trip: the upstream corpus published these three entries
  // wrong (Fungrim's own pygrim/formulas/chebyshev.py) — U_n(cos x)·sin x =
  // sin(n·x) instead of U_{n−1}, T_n² + (x²−1)·U_{n−1}² = 1 instead of a
  // difference, and U_{2n}(x) = T_n(2x²−1) + U_{n−1}(2x²−1) instead of U_n.
  // Each rewrote to a wrong value under `simplify()` (the 42eb01 sum form
  // rewrote `T_n² + (x²−1)·U_{n−1}²` to 1). The corpus now carries the
  // corrected forms; these cases pin the fix: the corrected shape fires with
  // the right result, and the ORIGINAL (buggy) shape from the issue no longer
  // fires at all.
  describe('chebyshev errata (upstream corpus was wrong)', () => {
    it('T_n(x)² − (x²−1)·U_{n-1}(x)² → 1 under simplify()  [fungrim:42eb01]', () => {
      const ce2 = new ComputeEngine();
      loadIdentities(ce2, { topics: ['chebyshev'] });
      ce2.declare('n', 'integer');
      ce2.declare('x', 'complex');
      const result = ce2
        .expr([
          'Subtract',
          ['Power', ['ChebyshevT', 'n', 'x'], 2],
          [
            'Multiply',
            ['Subtract', ['Power', 'x', 2], 1],
            ['Power', ['ChebyshevU', ['Subtract', 'n', 1], 'x'], 2],
          ],
        ])
        .simplify();
      expect(result.isSame(1)).toBe(true);
      // Parse route: the same identity typed as LaTeX.
      const parsed = ce2
        .parse(
          '\\operatorname{ChebyshevT}(n,x)^2-(x^2-1)\\operatorname{ChebyshevU}(n-1,x)^2'
        )
        .simplify();
      expect(parsed.isSame(1)).toBe(true);
    });

    it('the issue-reported shape (a sum, not a difference) does not fire', () => {
      // Before the fix this matched `T_n² + (x²−1)·U_{n−1}²` and rewrote it
      // to the wrong value 1.
      const ce2 = new ComputeEngine();
      loadIdentities(ce2, { topics: ['chebyshev'] });
      ce2.declare('n', 'integer');
      ce2.declare('x', 'complex');
      const expr = ce2.expr([
        'Add',
        ['Power', ['ChebyshevT', 'n', 'x'], 2],
        [
          'Multiply',
          ['Subtract', ['Power', 'x', 2], 1],
          ['Power', ['ChebyshevU', ['Subtract', 'n', 1], 'x'], 2],
        ],
      ]);
      expect(expr.simplify().isSame(expr)).toBe(true);
    });

    it('U_{n-1}(cos x)·sin x → sin(n·x) under simplify()  [fungrim:4c7aeb]', () => {
      const ce2 = new ComputeEngine();
      loadIdentities(ce2, { topics: ['chebyshev'] });
      ce2.declare('n', 'integer');
      ce2.declare('x', 'complex');
      const result = ce2
        .expr([
          'Multiply',
          ['Sin', 'x'],
          ['ChebyshevU', ['Subtract', 'n', 1], ['Cos', 'x']],
        ])
        .simplify();
      expect(result.isSame(ce2.expr(['Sin', ['Multiply', 'n', 'x']]))).toBe(
        true
      );
    });

    it('the issue-reported shape (bare U_n, not U_{n-1}) does not fire', () => {
      // Before the fix this matched ChebyshevU(_n, cos x) directly and
      // rewrote to the wrong value sin(n·x) (should be sin((n+1)·x)).
      const ce2 = new ComputeEngine();
      loadIdentities(ce2, { topics: ['chebyshev'] });
      ce2.declare('n', 'integer');
      ce2.declare('x', 'complex');
      const expr = ce2.expr([
        'Multiply',
        ['Sin', 'x'],
        ['ChebyshevU', 'n', ['Cos', 'x']],
      ]);
      expect(expr.simplify().isSame(expr)).toBe(true);
    });

    it('U_n(2x²−1) + U_{n-1}(2x²−1) → U_{2n}(x) under simplify()  [fungrim:5f09f4]', () => {
      const ce2 = new ComputeEngine();
      loadIdentities(ce2, { topics: ['chebyshev'] });
      ce2.declare('n', 'integer');
      ce2.declare('x', 'complex');
      const result = ce2
        .expr([
          'Add',
          ['ChebyshevU', 'n', ['Subtract', ['Multiply', 2, ['Power', 'x', 2]], 1]],
          [
            'ChebyshevU',
            ['Subtract', 'n', 1],
            ['Subtract', ['Multiply', 2, ['Power', 'x', 2]], 1],
          ],
        ])
        .simplify();
      expect(
        result.isSame(ce2.expr(['ChebyshevU', ['Multiply', 2, 'n'], 'x']))
      ).toBe(true);
    });

    it('the issue-reported shape (T_n, not U_n) does not fire', () => {
      // Before the fix this matched with ChebyshevT in the second summand
      // and rewrote to the wrong value ChebyshevU(2n, x).
      const ce2 = new ComputeEngine();
      loadIdentities(ce2, { topics: ['chebyshev'] });
      ce2.declare('n', 'integer');
      ce2.declare('x', 'complex');
      const expr = ce2.expr([
        'Add',
        ['ChebyshevU', ['Subtract', 'n', 1], ['Subtract', ['Multiply', 2, ['Power', 'x', 2]], 1]],
        ['ChebyshevT', 'n', ['Subtract', ['Multiply', 2, ['Power', 'x', 2]], 1]],
      ]);
      expect(expr.simplify().isSame(expr)).toBe(true);
    });

    // A literal index: the corrected 4c7aeb pattern (`U_{n-1}`) does not
    // match `U_0` — the special value `U_0 = 1` reduces the product to
    // `sin x` — but the OLD pattern (`U_n`) matched and rewrote it to
    // `sin(0·x) = 0`. This guards against that rewrite on a literal index.
    it('literal index n=0: U_0(cos x)·sin x stays sin x (old rule gave 0)', () => {
      const ce2 = new ComputeEngine();
      loadIdentities(ce2, { topics: ['chebyshev'] });
      const lhs = ce2
        .expr(['Multiply', ['Sin', 2.5], ['ChebyshevU', 0, ['Cos', 2.5]]])
        .simplify();
      expect(lhs.N().isEqual(ce2.expr(['Sin', 2.5]).N())).toBe(true);
    });
  });

  it('Arctan(1 + √2) → 3π/8  [fungrim:c6c92a]', () => {
    expect(
      ce.expr(['Arctan', ['Add', 1, ['Sqrt', 2]]]).simplify().isSame(
        ce.expr(['Divide', ['Multiply', 3, 'Pi'], 8])
      )
    ).toBe(true);
  });

  it('LambertW(e) → 1  [fungrim:c95c4f]', () => {
    expect(ce.expr(['LambertW', 'ExponentialE']).simplify().isSame(1)).toBe(
      true
    );
  });

  it('AGM(1, √2) → 2√2 π^(3/2)/Γ(1/4)² via replace() (cost-gated in simplify)  [fungrim:0d9352]', () => {
    const agm = ce.expr(['AGM', 1, ['Sqrt', 2]]);
    // The closed form is larger: simplify()'s 1.3× cost gate rejects it…
    expect(agm.simplify().isSame(agm)).toBe(true);
    // …but the loaded rule fires through replace()
    const closed = agm.replace(ce.getRuleSet('standard-simplification')!);
    expect(closed).not.toBeNull();
    expect(
      closed!.isEqual(
        ce.expr([
          'Divide',
          ['Multiply', 2, ['Sqrt', 2], ['Power', 'Pi', ['Divide', 3, 2]]],
          ['Power', ['Gamma', ['Divide', 1, 4]], 2],
        ])
      )
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Guard controls (fail-closed runtime semantics, §2.2/§2.7)
// ---------------------------------------------------------------------------

describe('guard controls', () => {
  let ce: ComputeEngine;

  beforeAll(() => {
    ce = new ComputeEngine();
    loadIdentities(ce);
  });

  it('positive: Sin(πk) → 0 for an integer-typed symbol  [fungrim:c62afa]', () => {
    ce.declare('k', 'integer');
    expect(
      ce.expr(['Sin', ['Multiply', 'Pi', 'k']]).simplify().isSame(0)
    ).toBe(true);
  });

  it('positive: Gamma(n+1) → n! with integer n ≥ 0 assumed  [fungrim:62c6c9]', () => {
    ce.declare('n', 'integer');
    ce.assume(ce.expr(['GreaterEqual', 'n', 0]));
    expect(
      ce.expr(['Gamma', ['Add', 'n', 1]]).simplify().isSame(
        ce.expr(['Factorial', 'n'])
      )
    ).toBe(true);
  });

  it('positive: ne guard provable on a literal — Conjugate(ζ₀(3)) → ζ₀(-3)  [fungrim:60c2ec]', () => {
    expect(
      ce.expr(['Conjugate', ['RiemannZetaZero', 3]]).simplify().isSame(
        ce.expr(['RiemannZetaZero', -3])
      )
    ).toBe(true);
  });

  it('positive: W₋₁(x·eˣ) → x for a real symbol ≤ −1  [fungrim:ed7dac]', () => {
    // The 2-arg branch form ["LambertW", x·eˣ, −1] simplifies to x only where
    // W₋₁ inverts x·eˣ, i.e. x ≤ −1 (guards: x real, x ≤ −1).
    ce.declare('w', 'real');
    ce.assume(ce.expr(['LessEqual', 'w', -1]));
    expect(
      ce
        .expr(['LambertW', ['Multiply', 'w', ['Exp', 'w']], -1])
        .simplify()
        .isSame(ce.expr('w'))
    ).toBe(true);
  });

  it('negative: W₋₁(x·eˣ) does NOT rewrite for a real symbol without the ≤ −1 guard', () => {
    ce.declare('u', 'real');
    const expr = ce.expr(['LambertW', ['Multiply', 'u', ['Exp', 'u']], -1]);
    expect(expr.simplify().operator).toBe('LambertW');
  });

  it('negative: Sin(πx) does NOT rewrite for a real (non-integer-typed) symbol', () => {
    ce.declare('x', 'real');
    const expr = ce.expr(['Sin', ['Multiply', 'Pi', 'x']]);
    expect(expr.simplify().isSame(expr)).toBe(true);
  });

  it('negative: Gamma(y+1) does NOT rewrite to a factorial for a real symbol', () => {
    ce.declare('y', 'real');
    const result = ce.expr(['Gamma', ['Add', 'y', 1]]).simplify();
    expect(result.operator).toBe('Gamma');
  });

  it('negative: ne guard undecidable for a symbolic integer — no rewrite', () => {
    // isEqual(m, 0) is undefined for a plain integer symbol, so the
    // fail-closed condition blocks the rule (fungrim:60c2ec).
    ce.declare('m', 'integer');
    const result = ce.expr(['Conjugate', ['RiemannZetaZero', 'm']]).simplify();
    expect(result.operator).toBe('Conjugate');
  });

  // SYM P3-7: every type guard (integer/rational/real/complex) requires
  // `isFinite !== false`. Fungrim's declared domains ZZ/QQ/RR/CC are FINITE,
  // so an identity guarded by them must not discharge at a ±∞ / ~∞ instance.
  // The subtlety: `(+∞).isExtendedReal === true`, so a `real` type guard would
  // fail-OPEN at infinity without the finiteness gate.
  it('negative P3-7: real-guarded rule does NOT fire at +∞  [fungrim:299209]', () => {
    // Im(e^{i·x}) → sin(x) is guarded `x : real`. A finite real fires (see
    // the positive control below); the infinite instance must be blocked.
    const inf = ce
      .box(
        [
          'Imaginary',
          ['Power', 'ExponentialE', ['Multiply', 'ImaginaryUnit', 'PositiveInfinity']],
        ],
        { canonical: false }
      )
      .simplify();
    // The finite-domain identity did NOT rewrite to sin(+∞): the head stays
    // Imaginary (fail-closed), it is not a Sin node.
    expect(inf.operator).not.toBe('Sin');
  });

  it('positive P3-7 control: the same real-guarded rule fires for a finite real  [fungrim:299209]', () => {
    ce.declare('r', 'real');
    const finite = ce
      .box([
        'Imaginary',
        ['Power', 'ExponentialE', ['Multiply', 'ImaginaryUnit', 'r']],
      ])
      .simplify();
    expect(finite.isSame(ce.expr(['Sin', 'r']))).toBe(true);
  });

  it('negative P3-7: Sin(πk) does NOT collapse to 0 when k is +∞  [fungrim:c62afa]', () => {
    // The integer type guard already excludes +∞ ((+∞).isInteger === false);
    // this locks that the finite-domain identity never yields 0 at infinity.
    const sinPiInf = ce
      .box(['Sin', ['Multiply', 'Pi', 'PositiveInfinity']], { canonical: false })
      .simplify();
    expect(sinPiInf.isSame(0)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// onGuardUndecided debug hook (§2.8)
// ---------------------------------------------------------------------------

describe('onGuardUndecided hook', () => {
  it('fires when a guard predicate returns undefined (and only then)', () => {
    const ce = new ComputeEngine();
    const undecided: { id: string; wildcards: string[] }[] = [];
    loadIdentities(ce, {
      onGuardUndecided: (ruleId, wildcards) =>
        undecided.push({ id: ruleId, wildcards: Object.keys(wildcards) }),
    });

    // Provable case: guard decides definitively, hook must not fire for
    // this rule
    ce.expr(['Conjugate', ['RiemannZetaZero', 3]]).simplify();
    expect(undecided.some((u) => u.id === 'fungrim:60c2ec')).toBe(false);

    // Undecidable case: `m ≠ 0` is unknown for a plain integer symbol —
    // the rule does not fire and the hook reports it, with the captured
    // wildcard substitution
    ce.declare('m', 'integer');
    ce.expr(['Conjugate', ['RiemannZetaZero', 'm']]).simplify();
    const hit = undecided.find((u) => u.id === 'fungrim:60c2ec');
    expect(hit).toBeDefined();
    expect(hit!.wildcards).toContain('_n');
  });
});

// ---------------------------------------------------------------------------
// Selection filters (§2.1)
// ---------------------------------------------------------------------------

describe('selection filters', () => {
  it('topics: loads only rules tagged with a requested topic', () => {
    const ce = new ComputeEngine();
    const report = loadIdentities(ce, { topics: ['gamma'] });
    const gammaCount = FUNGRIM_CORE.rules.filter((r) =>
      r.topics.includes('gamma')
    ).length;
    expect(report.loaded).toBe(gammaCount);
    expect(report.loaded).toBeGreaterThan(0);
    expect(
      report.skipped.filter((s) => s.reason === 'filtered-topic').length
    ).toBe(FUNGRIM_CORE.rules.length - gammaCount);
    // accounting: every rule is either loaded or skipped
    expect(report.loaded + report.skipped.length).toBe(
      FUNGRIM_CORE.rules.length
    );

    // a gamma rule fires…
    expect(
      ce.expr(['Gamma', ['Rational', 1, 2]]).simplify().isSame(
        ce.expr(['Sqrt', 'Pi'])
      )
    ).toBe(true);
    // …an atan rule was not loaded
    const atan = ce.expr(['Arctan', ['Add', 1, ['Sqrt', 2]]]);
    expect(atan.simplify().isSame(atan)).toBe(true);
  });

  it('classes: loads only the requested class', () => {
    const ce = new ComputeEngine();
    const report = loadIdentities(ce, { classes: ['identity'] });
    // Solve templates are class 'identity' too, but solve:false skips them
    // (solve-disabled) — so only the simplify-target identities load.
    const identityCount = FUNGRIM_CORE.rules.filter(
      (r) => r.class === 'identity' && r.target === 'simplify'
    ).length;
    expect(report.loaded).toBe(identityCount);
    expect(
      report.skipped.every(
        (s) =>
          s.reason === 'filtered-class' || s.reason === 'solve-disabled'
      )
    ).toBe(true);
    // a specific value is NOT loaded…
    const g = ce.expr(['Gamma', ['Rational', 1, 2]]);
    expect(g.simplify().isSame(g)).toBe(true);
    // …but an identity is
    ce.declare('k', 'integer');
    expect(
      ce.expr(['Sin', ['Multiply', 'Pi', 'k']]).simplify().isSame(0)
    ).toBe(true);
  });

  it('purposes: filters by rule purpose', () => {
    const ce = new ComputeEngine();
    const report = loadIdentities(ce, { purposes: ['expand'] });
    const expandCount = FUNGRIM_CORE.rules.filter(
      (r) => r.purpose === 'expand'
    ).length;
    expect(report.loaded).toBe(expandCount);
    expect(report.byPurpose).toEqual({
      simplify: 0,
      transform: 0,
      expand: expandCount,
    });
  });

  it('filters compose with idempotence (incremental loads)', () => {
    const ce = new ComputeEngine();
    const first = loadIdentities(ce, { topics: ['gamma'] });
    const second = loadIdentities(ce); // everything else
    // Both loads are solve:false, so only the simplify rules ever load.
    expect(first.loaded + second.loaded).toBe(
      FUNGRIM_CORE.rules.filter((r) => r.target === 'simplify').length
    );
    expect(
      second.skipped.filter((s) => s.reason === 'already-loaded').length
    ).toBe(first.loaded);
  });
});

// ---------------------------------------------------------------------------
// Per-engine isolation
// ---------------------------------------------------------------------------

describe('per-engine isolation', () => {
  it('loading into one engine does not affect another', () => {
    const ceA = new ComputeEngine();
    const ceB = new ComputeEngine();
    const reportA = loadIdentities(ceA);
    expect(reportA.loaded).toBe(
      FUNGRIM_CORE.rules.filter((r) => r.target === 'simplify').length
    );

    // ceB untouched: no fungrim rules, no shells, no simplification
    expect(
      ceB.simplificationRules.some(
        (r) =>
          typeof r === 'object' &&
          r !== null &&
          'id' in r &&
          typeof r.id === 'string' &&
          r.id.startsWith('fungrim:')
      )
    ).toBe(false);
    // (CarlsonRF is still shell-only; JacobiTheta is now an engine built-in)
    expect(ceB.lookupDefinition('CarlsonRF')).toBeUndefined();
    const g = ceB.expr(['Gamma', ['Rational', 1, 2]]);
    expect(g.simplify().isSame(g)).toBe(true);

    // …and ceB has its own idempotence tracking: a fresh load works fully
    const reportB = loadIdentities(ceB);
    expect(reportB.loaded).toBe(
      FUNGRIM_CORE.rules.filter((r) => r.target === 'simplify').length
    );
  });
});

// ---------------------------------------------------------------------------
// SYM P3-8: shell declarations are scope-local (`ce.declare`), but rule
// objects live in the engine-global rule store. A load inside a pushed scope
// therefore leaves its rules alive after `popScope` while its shell heads go
// out of scope. Because the per-engine idempotence WeakMap marks those rule
// ids as already-loaded, the reload must NOT gate the shell pass on the
// already-loaded set — it re-declares the (now out-of-scope) shell heads.
// ---------------------------------------------------------------------------
describe('shell declarations survive popScope via reload (P3-8)', () => {
  it('re-declares shell heads on reload after the load scope is popped', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    const first = loadIdentities(ce);
    expect(first.declared).toContain('CarlsonRF');
    expect(ce.lookupDefinition('CarlsonRF')).toBeDefined();
    expect(ce.expr(['CarlsonRF', 1, 2, 3]).isValid).toBe(true);

    // Pop the scope the shells were declared in: the shell head is gone.
    ce.popScope();
    expect(ce.lookupDefinition('CarlsonRF')).toBeUndefined();

    // Reload: the rule ids are already-loaded (loaded === 0), but the shell
    // pass runs unconditionally and re-declares the out-of-scope heads so the
    // still-registered rules remain usable.
    const second = loadIdentities(ce);
    expect(second.loaded).toBe(0);
    expect(second.declared).toContain('CarlsonRF');
    expect(ce.lookupDefinition('CarlsonRF')).toBeDefined();
    expect(ce.expr(['CarlsonRF', 1, 2, 3]).isValid).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Solve/harmonization routing (§2.6 mechanism). The artifact ships the curated
// solve seeds (Phase 2), but harmonization routing has no shipped rules, so
// the routing plumbing is exercised with a synthetic artifact through the
// `data` option.
// ---------------------------------------------------------------------------

describe('solve routing', () => {
  const syntheticData: FungrimRuleData = {
    manifest: {
      schemaVersion: 1,
      generator: 'test',
      upstream: { name: 'test', snapshotSha256: null, translator: null },
      slice: { classes: ['identity'], guardLevels: ['none'], entries: 3 },
      counts: {
        rules: 3,
        byPurpose: { simplify: 3 },
        byClass: { identity: 3 },
        byTarget: { simplify: 1, solve: 1, harmonization: 1 },
      },
      ledger: {},
    },
    declarations: {},
    rules: [
      {
        id: 'fungrim:test-simplify',
        match: ['Sech', '_x'],
        replace: ['Divide', 1, ['Cosh', '_x']],
        guards: [],
        purpose: 'simplify',
        target: 'simplify',
        class: 'identity',
        heads: ['Sech'],
        topics: ['test'],
      },
      {
        id: 'fungrim:test-solve',
        match: ['Tanh', '_x'],
        replace: ['Arctanh', '_x'],
        guards: [],
        purpose: 'simplify',
        target: 'solve',
        class: 'identity',
        heads: ['Tanh'],
        topics: ['test'],
      },
      {
        id: 'fungrim:test-harmonization',
        match: ['Coth', '_x'],
        replace: ['Divide', 1, ['Tanh', '_x']],
        guards: [],
        purpose: 'simplify',
        target: 'harmonization',
        class: 'identity',
        heads: ['Coth'],
        topics: ['test'],
      },
    ],
  };

  const hasFungrimId = (rules: ReadonlyArray<unknown>, id: string) =>
    rules.some(
      (r) =>
        typeof r === 'object' &&
        r !== null &&
        'id' in r &&
        (r as { id?: unknown }).id === id
    );

  it('default (solve: false): solve/harmonization rules are skipped', () => {
    const ce = new ComputeEngine();
    const solveBefore = ce.solveRules.length;
    const harmonizationBefore = ce.harmonizationRules.length;
    const report = loadIdentities(ce, { data: syntheticData });

    expect(report.loaded).toBe(1);
    expect(report.byTarget).toEqual({ simplify: 1, solve: 0, harmonization: 0 });
    expect(report.skipped).toEqual([
      { id: 'fungrim:test-solve', reason: 'solve-disabled' },
      { id: 'fungrim:test-harmonization', reason: 'solve-disabled' },
    ]);
    expect(ce.solveRules.length).toBe(solveBefore);
    expect(ce.harmonizationRules.length).toBe(harmonizationBefore);
    expect(hasFungrimId(ce.simplificationRules, 'fungrim:test-simplify')).toBe(
      true
    );
  });

  it('solve: true routes templates to solveRules/harmonizationRules', () => {
    const ce = new ComputeEngine();
    const solveBefore = ce.solveRules.length;
    const harmonizationBefore = ce.harmonizationRules.length;
    const report = loadIdentities(ce, { data: syntheticData, solve: true });

    expect(report.loaded).toBe(3);
    expect(report.byTarget).toEqual({ simplify: 1, solve: 1, harmonization: 1 });
    expect(report.skipped).toEqual([]);
    expect(ce.solveRules.length).toBe(solveBefore + 1);
    expect(ce.harmonizationRules.length).toBe(harmonizationBefore + 1);
    expect(hasFungrimId(ce.solveRules, 'fungrim:test-solve')).toBe(true);
    expect(
      hasFungrimId(ce.harmonizationRules, 'fungrim:test-harmonization')
    ).toBe(true);
    // solve rules are NOT added to the simplification store
    expect(hasFungrimId(ce.simplificationRules, 'fungrim:test-solve')).toBe(
      false
    );
  });

  it('the artifact ships the curated solve templates (Phase 2)', () => {
    // The §2.6 solve seeds are derived into `:solve` rules by
    // apply-solve-templates.ts. They carry no domain guards (validateRoots is
    // the safety net) and are skipped on a default load.
    const solveRules = FUNGRIM_CORE.rules.filter((r) => r.target === 'solve');
    // 6 derived seed templates (incl. the ed7dac W₋₁ branch seed) + 4 curated
    // LambertW templates (linear-exp and exp-bare, each with a W₋₁ branch
    // companion).
    expect(solveRules.length).toBeGreaterThanOrEqual(10);
    for (const r of solveRules) {
      // Derived seed templates carry a 6-hex id; curated LambertW templates
      // (curation-overrides.json `solveTemplates`) carry a kebab-case id.
      expect(r.id).toMatch(
        /^fungrim:([0-9a-f]{6}|[a-z][a-z0-9]*(-[a-z0-9]+)+):solve$/
      );
      expect(r.guards).toEqual([]);
      // Root-template shape: match is `Add(…, __b)`, an Add of the inner
      // function term(s) and the constant offset.
      expect(Array.isArray(r.match) && (r.match as unknown[])[0]).toBe('Add');
    }
    // Default load skips them; {solve:true} routes them to ce.solveRules.
    const ceDefault = new ComputeEngine();
    expect(loadIdentities(ceDefault).byTarget.solve).toBe(0);

    const ce = new ComputeEngine();
    const report = loadIdentities(ce, { solve: true });
    expect(report.byTarget.solve).toBe(solveRules.length);
    expect(report.byTarget.harmonization).toBe(0);
  });
});

// ===========================================================================
// Phase 2 — solve-template acceptance (docs/fungrim/FUNGRIM-PLAN-5-LOADER.md
// §2.6/§2.7). The curated seeds are derived into `:solve` rules by
// scripts/fungrim/apply-solve-templates.ts; here we verify the end-to-end
// solve() behavior with the real artifact loaded under { solve: true }.
//
// Each seed solves an equation `A(x) = c` to `x = f(c)` where the source
// identity `f(A(x)) = x` makes `f` the inverse of `A`. validateRoots checks
// every candidate against the original equation, so a root is returned only
// when it is genuinely correct.
// ===========================================================================

describe('Phase 2 — solve templates (loadIdentities { solve: true })', () => {
  // The equations are solved with one engine: a solve declares nothing and
  // assumes nothing, and no test reads an inferred type.
  let solveEngine: ComputeEngine;
  beforeAll(() => {
    solveEngine = new ComputeEngine();
    loadIdentities(solveEngine, { solve: true });
  });

  /** The real roots of `eq` in x; with `opts`, with a new engine loaded
   *  with them. */
  function solved(eq: string, opts?: { solve: boolean }): number[] {
    let ce = solveEngine;
    if (opts) {
      ce = new ComputeEngine();
      loadIdentities(ce, opts);
    }
    const roots = ce.parse(eq).solve('x') as ReturnType<
      ComputeEngine['box']
    >[];
    return (roots ?? []).map((r) => r.N().re ?? NaN);
  }

  it('LambertW: x·eˣ = 3 → W(3)  [fungrim:8654a3:solve]', () => {
    const r = solved('x e^x = 3');
    expect(r.length).toBe(1);
    expect(r[0]).toBeCloseTo(1.0499088949640398, 10); // W(3)
  });

  it('LambertW: x·eˣ = −0.1 → BOTH real roots via W₀ and W₋₁  [fungrim:ed7dac:solve]', () => {
    // For −1/e < c < 0 the equation x·eˣ = c has two real roots: the principal
    // branch W₀(c) (from fungrim:8654a3:solve) and the second branch W₋₁(c)
    // (from the ed7dac W₋₁ seed).
    const r = solved('x e^x = -0.1');
    expect(r.some((v) => Math.abs(v - -0.11183255915896297) < 1e-9)).toBe(true); // W₀(−0.1)
    expect(r.some((v) => Math.abs(v - -3.577152063957297) < 1e-9)).toBe(true); // W₋₁(−0.1)
    for (const v of r) expect(v * Math.exp(v)).toBeCloseTo(-0.1, 9);
  });

  it('LambertW: x·eˣ = −1/10 (EXACT rational RHS) → BOTH real roots via W₀ and W₋₁  [ROADMAP §F followup 2]', () => {
    // Regression for the exact-rational RHS of the product-inner LambertW shape.
    // `clearDenominators` now skips exact numeric-literal denominators, so
    // `x·eˣ + 1/10` is NOT rescaled to `10·x·eˣ + 1` and reaches the unscaled
    // product-inner template `Add(Multiply(_x, Exp(_x)), __b)` intact. Exact
    // input ⇒ exact (symbolic LambertW) roots per the exactness contract; assert
    // numerically via .N().
    const ce = solveEngine;
    const roots = (ce.parse('x e^x = -\\frac1{10}').solve('x') ??
      []) as ReturnType<ComputeEngine['box']>[];
    // Exact symbolic roots (not floats): the operator head is LambertW.
    expect(roots.every((r) => r.operator === 'LambertW')).toBe(true);
    const r = roots.map((x) => x.N().re ?? NaN);
    expect(r.some((v) => Math.abs(v - -0.11183255915896297) < 1e-9)).toBe(true); // W₀(−1/10)
    expect(r.some((v) => Math.abs(v - -3.577152063957297) < 1e-9)).toBe(true); // W₋₁(−1/10)
    for (const v of r) expect(v * Math.exp(v)).toBeCloseTo(-0.1, 9);
  });

  it('Arctan: arctan(x) = 0.5 → tan(0.5)  [fungrim:1f026d:solve]', () => {
    const r = solved('\\arctan(x) = 0.5');
    expect(r.length).toBe(1);
    expect(r[0]).toBeCloseTo(Math.tan(0.5), 10);
  });

  it('Tan: tan(x) = 2 → arctan(2)  [fungrim:f516e3:solve]', () => {
    const r = solved('\\tan(x) = 2');
    expect(r.some((v) => Math.abs(v - Math.atan(2)) < 1e-9)).toBe(true);
  });

  it('the LambertW form also solves without { solve: true }', () => {
    // Base CE solves the Lambert forms `p(x)·b^q(x) = c` itself, as it does
    // the arctan/tan/exp/ln templates, so the fungrim `:solve` rules give the
    // same root: W₀(3).
    const r = solved('x e^x = 3', { solve: false });
    expect(r.length).toBe(1);
    expect(r[0]).toBeCloseTo(1.0499088949640398, 10);
  });

  it('a returned root is never wrong (validateRoots is the safety net)', () => {
    // x·eˣ = 3 has a single real root; the template must not invent extras.
    const r = solved('x e^x = 3');
    for (const v of r) expect(v * Math.exp(v)).toBeCloseTo(3, 9);
  });

  // ---------------------------------------------------------------------------
  // Scaled-coefficient generalization (benchmark T1). findUnivariateRoots runs
  // clearDenominators before rule matching, so a rational RHS `arctan(x) = 1/2`
  // is presented as `2·arctan(x) − 1 = 0`. The derived template matches the
  // scaled shape `Add(Multiply(__a, A(_x)), __b)` and inverts `A(x) = −__b/__a`.
  // ---------------------------------------------------------------------------

  it('scaled arctan (rational RHS, clearDenominators): arctan(x) = 1/2 → tan(1/2)  [T1]', () => {
    const r = solved('\\arctan x = \\frac12');
    expect(r.length).toBe(1);
    expect(r[0]).toBeCloseTo(Math.tan(0.5), 10);
  });

  it('scaled Ln (rational RHS): ln(x) = 1/2 → √e', () => {
    const r = solved('\\ln x = \\frac12');
    expect(r.some((v) => Math.abs(v - Math.sqrt(Math.E)) < 1e-9)).toBe(true);
  });

  it('unscaled integer RHS still fires (__a = 1): tan(x) = 2 → arctan(2)', () => {
    const r = solved('\\tan x = 2');
    expect(r.some((v) => Math.abs(v - Math.atan(2)) < 1e-9)).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // Hand-curated LambertW solve templates (curation-overrides.json
  // `solveTemplates`; benchmark W2/W3/FR2). Not corpus-derivable — no
  // inverse-composition identity for `c·pᵐˣ + a·x + b` exists in the slice.
  // ---------------------------------------------------------------------------

  it('LambertW linear-exp: eˣ − x − 2 = 0 → both real roots via W₀ and W₋₁  [FR2, lambertw-linear-exp(-branch)]', () => {
    const r = solved('e^x - x - 2 = 0');
    // Principal branch: −2 − W₀(−e⁻²) ≈ −1.8414
    expect(r.some((v) => Math.abs(v - -1.8414056604369606) < 1e-9)).toBe(true);
    // Second real branch: −2 − W₋₁(−e⁻²) ≈ 1.1462
    expect(r.some((v) => Math.abs(v - 1.1461932206205825) < 1e-9)).toBe(true);
    for (const v of r) expect(Math.exp(v) - v - 2).toBeCloseTo(0, 8);
  });

  it('LambertW linear-exp-branch drops the NaN candidate for single-real-root shapes (W1: x·eˣ − 1 → one root)', () => {
    const r = solved('x e^x - 1 = 0');
    // Only the principal root: the argument of the W₋₁ companion (−1) is
    // outside its real domain, so that root is complex and the template does
    // not fire.
    expect(r.length).toBe(1);
    expect(r[0]).toBeCloseTo(0.5671432904097838, 9);
  });

  it('LambertW templates give no complex root (x·eˣ = b with b < −1/e)', () => {
    // W₀(b) and W₋₁(b) are complex for b < −1/e: two of the infinitely many
    // complex roots, and `solve` returns the real ones (none here).
    expect(solved('x e^x = -1')).toEqual([]);
    expect(solved('x e^x = -0.5')).toEqual([]);
    // Between −1/e and 0 both real roots are given.
    const r = solved('x e^x = -0.2');
    expect(r.some((v) => Math.abs(v - -0.2591711018190737) < 1e-9)).toBe(true);
    expect(r.some((v) => Math.abs(v - -2.542641357773527) < 1e-9)).toBe(true);
  });

  it('LambertW exp-bare-branch: 0.8ˣ + x = 0 → second real root −W₋₁(ln 0.8)/ln 0.8', () => {
    const r = solved('0.8^x + x = 0');
    expect(r.some((v) => Math.abs(v - -10.565272633818234) < 1e-6)).toBe(true);
    for (const v of r) expect(Math.pow(0.8, v) + v).toBeCloseTo(0, 6);
  });

  it('LambertW exp-bare: eˣ + x = 0 → −W(1)  [W2, lambertw-exp-bare]', () => {
    const r = solved('e^x + x = 0');
    expect(r.some((v) => Math.abs(v - -0.5671432904097838) < 1e-9)).toBe(true);
  });

  it('LambertW exp-bare: x + 2ˣ = 0 → −W(ln2)/ln2  [W3, lambertw-exp-bare]', () => {
    const r = solved('x + 2^x = 0');
    expect(r.some((v) => Math.abs(v - -0.641185744504986) < 1e-9)).toBe(true);
  });
});

// ===========================================================================
// M5 — Curated before/after acceptance suite (docs/fungrim/FUNGRIM-PLAN-5-LOADER.md §2.7,
// §3 M5).
//
// Each case asserts the channel the rule actually serves (M2-documented
// behavior):
//   - simplify(): shrinking rules (purpose 'simplify', RHS within the 1.3×
//     cost gate),
//   - replace(getRuleSet('standard-simplification')): correct closed forms
//     that are structurally LARGER (Digamma(1/4), √i, Carlson values, …) —
//     rejected by simplify()'s cost gate by design,
//   - replace(ce.rules(ce.simplificationRules)): purpose-'expand' rules —
//     getRuleSet('standard-simplification') filters them out, so they are
//     reachable only through an explicitly boxed full set.
//
// Every expected output below was verified mathematically before being
// asserted (classic values: tan(π/12)=2−√3, ψ(1/4)=−γ−π/2−3ln2,
// R_F(0,1,2)=Γ(1/4)²/(4√(2π)), W(−1/e)=−1, φ(p)=p−1 for prime p, …).
// ===========================================================================

// ---------------------------------------------------------------------------
// M5 before/after — specific values, no assumptions (simplify() channel)
// ---------------------------------------------------------------------------

describe('M5 before/after: unguarded specific values via simplify()', () => {
  let ce: ComputeEngine;

  beforeAll(() => {
    ce = new ComputeEngine();
    loadIdentities(ce);
  });

  const simplifiesTo = (input: unknown, expected: unknown) => {
    const result = ce.expr(input as Parameters<ComputeEngine['box']>[0]).simplify();
    const want = ce.expr(expected as Parameters<ComputeEngine['box']>[0]);
    expect(result.isSame(want) || result.isEqual(want) === true).toBe(true);
    // and specifically the *structural* target, not just numeric equality
    expect(result.isSame(want)).toBe(true);
  };

  // gamma
  it('Gamma(1) → 1  [fungrim:e68d11]', () =>
    simplifiesTo(['Gamma', 1], 1));

  // zeta / Hurwitz zeta / Stieltjes
  it('Zeta(2) → π²/6  [fungrim:a01b6e]', () =>
    simplifiesTo(['Zeta', 2], ['Divide', ['Power', 'Pi', 2], 6]));

  it('HurwitzZeta(3, 1) → ζ(3)  [fungrim:b4ed44]', () =>
    simplifiesTo(['HurwitzZeta', 3, 1], ['Zeta', 3]));

  it('HurwitzZeta(2, 1/2) → π²/2  [fungrim:868061]', () =>
    simplifiesTo(
      ['HurwitzZeta', 2, ['Rational', 1, 2]],
      ['Divide', ['Power', 'Pi', 2], 2]
    ));

  it('HurwitzZeta(0, 0) → 1/2  [fungrim:150b3e]', () =>
    simplifiesTo(['HurwitzZeta', 0, 0], ['Rational', 1, 2]));

  it('StieltjesGamma(0, 1) → EulerGamma  [fungrim:8ae153]', () =>
    simplifiesTo(['StieltjesGamma', 0, 1], 'EulerGamma'));

  // arctan specific values (none of these are simplified by the base engine)
  it('Arctan(√3) → π/3  [fungrim:706783]', () =>
    simplifiesTo(['Arctan', ['Sqrt', 3]], ['Divide', 'Pi', 3]));

  it('Arctan(√3/3) → π/6  [fungrim:3c1021]', () =>
    simplifiesTo(
      ['Arctan', ['Divide', ['Sqrt', 3], 3]],
      ['Divide', 'Pi', 6]
    ));

  it('Arctan(2 − √3) → π/12  [fungrim:7dd050]', () =>
    simplifiesTo(['Arctan', ['Subtract', 2, ['Sqrt', 3]]], ['Divide', 'Pi', 12]));

  it('Arctan(√2 − 1) → π/8  [fungrim:a9ecff]', () =>
    simplifiesTo(['Arctan', ['Add', -1, ['Sqrt', 2]]], ['Divide', 'Pi', 8]));

  it('Arctan(2 + √3) → 5π/12  [fungrim:b0049f]', () =>
    simplifiesTo(
      ['Arctan', ['Add', 2, ['Sqrt', 3]]],
      ['Divide', ['Multiply', 5, 'Pi'], 12]
    ));

  // sinc (the base engine leaves Sinc(π/2) untouched)
  it('Sinc(π/2) → 2/π  [fungrim:fdc94c]', () =>
    simplifiesTo(['Sinc', ['Divide', 'Pi', 2]], ['Divide', 2, 'Pi']));

  it('Sinc(π/6) → 3/π  [fungrim:45740a]', () =>
    simplifiesTo(['Sinc', ['Divide', 'Pi', 6]], ['Divide', 3, 'Pi']));

  // exp
  it('e^{iπ/2} → i  [fungrim:a90f35]', () =>
    simplifiesTo(
      ['Power', 'ExponentialE', ['Divide', ['Multiply', 'ImaginaryUnit', 'Pi'], 2]],
      'ImaginaryUnit'
    ));

  // lambertw
  it('LambertW(0) → 0  [fungrim:0be17d]', () =>
    simplifiesTo(['LambertW', 0], 0));

  // totient — `eval` guard (IsPrime) provable on a literal prime
  it('Totient(7) → 6 (eval guard: IsPrime(7) ⇒ True)  [fungrim:cb410e]', () =>
    simplifiesTo(['Totient', 7], 6));
});

// ---------------------------------------------------------------------------
// M5 before/after — guarded identities under assumptions (simplify() channel)
// ---------------------------------------------------------------------------

describe('M5 before/after: guarded identities via simplify()', () => {
  let ce: ComputeEngine;

  beforeAll(() => {
    ce = new ComputeEngine();
    loadIdentities(ce);
    // n: positive integer (⇒ n ≥ 0, n > 0 and integer guards all decidable)
    ce.declare('n', 'integer');
    ce.assume(ce.expr(['Greater', 'n', 0]));
    // k: plain integer (type guard only)
    ce.declare('k', 'integer');
    // p: positive real (⇒ p ≥ −1 decidable)
    ce.declare('p', 'real');
    ce.assume(ce.expr(['Greater', 'p', 0]));
    // q: real > 1 (⇒ q ≥ 1/e decidable — composite bound, exercises the
    // numeric-retry path of the cmp guard closure)
    ce.declare('q', 'real');
    ce.assume(ce.expr(['Greater', 'q', 1]));
    // u: real in (0, 1/4] (⇒ the banded guards 0 < u ≤ 1/e of a172c7 both
    // decidable — the composite 1/e bound discharges numerically against the
    // stored rational upper bound)
    ce.declare('u', 'real');
    ce.assume(ce.expr(['Greater', 'u', 0]));
    ce.assume(ce.expr(['LessEqual', 'u', ['Rational', 1, 4]]));
  });

  const simplifiesTo = (input: unknown, expected: unknown) => {
    const result = ce.expr(input as Parameters<ComputeEngine['box']>[0]).simplify();
    expect(
      result.isSame(ce.expr(expected as Parameters<ComputeEngine['box']>[0]))
    ).toBe(true);
  };

  // trig, type guard only
  it('Sin(πk + π/2) → (−1)^k for integer k  [fungrim:506d0c]', () =>
    simplifiesTo(
      ['Sin', ['Add', ['Multiply', 'Pi', 'k'], ['Multiply', ['Rational', 1, 2], 'Pi']]],
      ['Power', -1, 'k']
    ));

  // factorials, type + cmp(gt 0) guards
  it('n·(n−1)! → n! for integer n > 0  [fungrim:4f20ff]', () =>
    simplifiesTo(
      ['Multiply', 'n', ['Factorial', ['Add', 'n', -1]]],
      ['Factorial', 'n']
    ));

  // factorials, type + cmp(ge 0) guards
  it('(2n)!/(n!)² → Binomial(2n, n) for integer n ≥ 0  [fungrim:0d92f6]', () =>
    simplifiesTo(
      ['Divide', ['Factorial', ['Multiply', 2, 'n']], ['Square', ['Factorial', 'n']]],
      ['Binomial', ['Multiply', 2, 'n'], 'n']
    ));

  // Lambert W₋₁ (2-arg), banded cmp guards (gt 0, le 1/e). Compiles since the
  // upstream a172c7 assumption-interval fix (the band was empty as published:
  // OpenClosedInterval(0, −1/e)); fork commit 7ab84ea.
  it('W₋₁(u·ln u) → ln u for real 0 < u ≤ 1/4  [fungrim:a172c7]', () =>
    simplifiesTo(
      ['LambertW', ['Multiply', 'u', ['Ln', 'u']], -1],
      ['Ln', 'u']
    ));

  it('W₋₁(p·ln p) stays inert without an upper bound inside (0, 1/e]', () => {
    const r = ce
      .expr(['LambertW', ['Multiply', 'p', ['Ln', 'p']], -1])
      .simplify();
    expect(r.operator).toBe('LambertW');
  });

  // digamma, recognition direction (large match → small replace)
  it('HarmonicNumber(n−1) − γ → Digamma(n) for integer n > 0  [fungrim:00c02a]', () =>
    simplifiesTo(
      ['Subtract', ['HarmonicNumber', ['Add', 'n', -1]], 'EulerGamma'],
      ['Digamma', 'n']
    ));

  // polygamma (2-arg DigammaFunction upstream, translated to the native
  // PolyGamma head since fork ce338d5 — these entries were compat-signature
  // compile skips before)
  it('PolyGamma(1, 1) → π²/6', () =>
    simplifiesTo(
      ['PolyGamma', 1, 1],
      ['Multiply', ['Rational', 1, 6], ['Square', 'Pi']]
    ));

  it('PolyGamma(1, 1/4) → π² + 8·Catalan  [fungrim:2744d4]', () =>
    simplifiesTo(
      ['PolyGamma', 1, ['Rational', 1, 4]],
      ['Add', ['Square', 'Pi'], ['Multiply', 8, 'CatalanConstant']]
    ));

  it('Digamma(2) → 1 − γ  [fungrim:ada157]', () =>
    simplifiesTo(['Digamma', 2], ['Subtract', 1, 'EulerGamma']));

  it('Digamma(−n) → ComplexInfinity for integer n ≥ 0  [fungrim:42c1f5]', () =>
    simplifiesTo(['Digamma', ['Negate', 'n']], 'ComplexInfinity'));

  // chebyshev, type guard only
  it('ChebyshevT(n, 1) → 1 for integer n  [fungrim:fc5d42]', () =>
    simplifiesTo(['ChebyshevT', 'n', 1], 1));

  it('ChebyshevU(n, 1) → n + 1 for integer n  [fungrim:e03fa4]', () =>
    simplifiesTo(['ChebyshevU', 'n', 1], ['Add', 'n', 1]));

  // totient, type + cmp guards
  it('Totient(2^n) → 2^(n−1) for integer n > 0  [fungrim:081abd]', () =>
    simplifiesTo(
      ['Totient', ['Power', 2, 'n']],
      ['Power', 2, ['Subtract', 'n', 1]]
    ));

  // fibonacci, type guard only
  it('GCD(Fibonacci(n), Fibonacci(n+1)) → 1 for integer n  [fungrim:7b0abf]', () =>
    simplifiesTo(
      ['GCD', ['Fibonacci', 'n'], ['Fibonacci', ['Add', 'n', 1]]],
      1
    ));

  // lambertw inverse compositions, type + cmp guards (real-simple slice)
  it('W(p·e^p) → p for real p > 0 (≥ −1 guard)  [fungrim:8654a3]', () =>
    simplifiesTo(['LambertW', ['Multiply', 'p', ['Exp', 'p']]], 'p'));

  it('W(q·ln q) → ln q for real q > 1 (≥ 1/e composite bound)  [fungrim:30bd5b]', () =>
    simplifiesTo(['LambertW', ['Multiply', 'q', ['Ln', 'q']]], ['Ln', 'q']));
});

// ---------------------------------------------------------------------------
// M5 before/after — growth rules via replace() (cost-gated in simplify(),
// M2-documented behavior: large closed forms are reachable only through
// expr.replace())
// ---------------------------------------------------------------------------

describe('M5 before/after: cost-gated closed forms via replace()', () => {
  let ce: ComputeEngine;
  let rs: NonNullable<ReturnType<ComputeEngine['getRuleSet']>>;

  beforeAll(() => {
    ce = new ComputeEngine();
    loadIdentities(ce);
    rs = ce.getRuleSet('standard-simplification')!;
  });

  const replacesTo = (input: unknown, expected: unknown) => {
    const result = ce
      .expr(input as Parameters<ComputeEngine['box']>[0])
      .replace(rs);
    expect(result).not.toBeNull();
    expect(
      result!.isEqual(ce.expr(expected as Parameters<ComputeEngine['box']>[0]))
    ).toBe(true);
  };

  it('Digamma(1/4) → −π/2 − γ − 3 ln 2  [fungrim:7ec4f0]', () =>
    replacesTo(
      ['Digamma', ['Rational', 1, 4]],
      [
        'Subtract',
        ['Subtract', ['Negate', ['Divide', 'Pi', 2]], 'EulerGamma'],
        ['Multiply', 3, ['Ln', 2]],
      ]
    ));

  it('Digamma(1/6) → −(√3 π)/2 − 2 ln 2 − (3/2) ln 3 − γ  [fungrim:177de7]', () =>
    replacesTo(
      ['Digamma', ['Rational', 1, 6]],
      [
        'Subtract',
        [
          'Subtract',
          [
            'Subtract',
            ['Negate', ['Divide', ['Multiply', ['Sqrt', 3], 'Pi'], 2]],
            ['Multiply', 2, ['Ln', 2]],
          ],
          ['Multiply', ['Rational', 3, 2], ['Ln', 3]],
        ],
        'EulerGamma',
      ]
    ));

  it('√i → (1/√2)(1 + i)  [fungrim:0ad836]', () =>
    replacesTo(
      ['Sqrt', 'ImaginaryUnit'],
      ['Multiply', ['Divide', 1, ['Sqrt', 2]], ['Add', 1, 'ImaginaryUnit']]
    ));

  it('Ln(i) → iπ/2  [fungrim:c331da]', () =>
    replacesTo(
      ['Ln', 'ImaginaryUnit'],
      ['Divide', ['Multiply', 'ImaginaryUnit', 'Pi'], 2]
    ));

  it('CarlsonRF(0, 1, 2) → Γ(1/4)²/(4√(2π))  [fungrim:28237a]', () =>
    replacesTo(
      ['CarlsonRF', 0, 1, 2],
      [
        'Divide',
        ['Power', ['Gamma', ['Divide', 1, 4]], 2],
        ['Multiply', 4, ['Sqrt', ['Multiply', 2, 'Pi']]],
      ]
    ));

  // W(−1/e) = −1 since (−1)·e^{−1} = −1/e. The match form drifts from the
  // canonical operand produced inside simplify()'s traversal, so this value
  // currently fires only through top-level replace().
  it('W(−1/e) → −1  [fungrim:b93d09]', () =>
    replacesTo(['LambertW', ['Negate', ['Divide', 1, 'ExponentialE']]], -1));
});

// ---------------------------------------------------------------------------
// M5 before/after — purpose 'expand' channel: filtered out of both simplify()
// AND getRuleSet('standard-simplification'); reachable only via an explicitly
// boxed full rule set
// ---------------------------------------------------------------------------

describe("M5 before/after: purpose 'expand' rules", () => {
  let ce: ComputeEngine;
  let allRules: ReturnType<ComputeEngine['rules']>;

  beforeAll(() => {
    ce = new ComputeEngine();
    loadIdentities(ce);
    ce.declare('n', 'integer');
    ce.assume(ce.expr(['Greater', 'n', 0]));
    // Box the FULL simplification store — including the 17 'expand' rules
    // that getRuleSet('standard-simplification') filters out
    allRules = ce.rules(ce.simplificationRules);
  });

  const expandsTo = (input: unknown, expected: unknown) => {
    const boxed = ce.expr(input as Parameters<ComputeEngine['box']>[0]);
    // not via simplify() …
    expect(boxed.simplify().isSame(boxed)).toBe(true);
    // … and not via the standard (expand-filtered) rule set …
    expect(boxed.replace(ce.getRuleSet('standard-simplification')!)).toBeNull();
    // … but via the full set. `once` stops the pass after the identity: the
    // loader places the identities ahead of the built-in rules, so without
    // it a later built-in rule of the same pass (`expand`) may rewrite the
    // identity's result, e.g. distribute `(n + 1)(-1)^n`.
    const result = boxed.replace(allRules, { once: true });
    expect(result).not.toBeNull();
    expect(
      result!.isSame(ce.expr(expected as Parameters<ComputeEngine['box']>[0]))
    ).toBe(true);
  };

  it('ChebyshevU(n, −1) → (−1)^n (n + 1)  [fungrim:be9a45]', () =>
    expandsTo(
      ['ChebyshevU', 'n', -1],
      ['Multiply', ['Power', -1, 'n'], ['Add', 'n', 1]]
    ));
});

// ---------------------------------------------------------------------------
// Rules inside the 10% cost margin whose result is strictly cheaper are tagged
// 'simplify' (`tieBandPurpose()` in scripts/fungrim/compile-rules.ts), so
// simplify() applies them. They were tagged 'expand' before 2026-09-24.
// ---------------------------------------------------------------------------

describe('tie-band rules with a strictly cheaper result apply under simplify()', () => {
  let ce: ComputeEngine;

  beforeAll(() => {
    ce = new ComputeEngine();
    loadIdentities(ce);
    ce.declare('n', 'integer');
    ce.assume(ce.expr(['Greater', 'n', 0]));
  });

  const simplifiesTo = (input: unknown, expected: unknown) =>
    expect(
      ce
        .expr(input as Parameters<ComputeEngine['box']>[0])
        .simplify()
        .isSame(ce.expr(expected as Parameters<ComputeEngine['box']>[0]))
    ).toBe(true);

  it('RisingFactorial(1, n) → n!  [fungrim:0feb19]', () =>
    simplifiesTo(['RisingFactorial', 1, 'n'], ['Factorial', 'n']));

  it('BernoulliPolynomial(n, 0) → BernoulliB(n)  [fungrim:a1d2d7]', () =>
    simplifiesTo(['BernoulliPolynomial', 'n', 0], ['BernoulliB', 'n']));

  it('StieltjesGamma(n, 1) → StieltjesGamma(n)  [fungrim:51206a]', () =>
    simplifiesTo(['StieltjesGamma', 'n', 1], ['StieltjesGamma', 'n']));

  it('a chain of two identities ends at CarlsonRD  [fungrim:0aa9ac, 3dd30a]', () => {
    // Entry 0aa9ac gives CarlsonRJ(x, y, y, y) (cost 15); entry 3dd30a,
    // CarlsonRJ(x, y, z, z) → CarlsonRD(x, y, z) (cost 14), finishes the
    // rewrite. Before 2026-09-24 3dd30a was tagged 'expand' and simplify()
    // stopped at CarlsonRJ.
    const ce2 = new ComputeEngine();
    loadIdentities(ce2, { topics: ['carlson_elliptic'] });
    ce2.declare('x', 'complex');
    ce2.declare('y', 'complex');
    const result = ce2
      .expr([
        'Which',
        ['NotEqual', 'x', 'y'],
        [
          'Multiply',
          ['Divide', 3, ['Multiply', 2, ['Add', ['Negate', 'x'], 'y']]],
          [
            'Add',
            ['Divide', ['Negate', ['Sqrt', 'x']], 'y'],
            ['CarlsonRC', 'x', 'y'],
          ],
        ],
        ['Equal', 'x', 'y'],
        ['Power', 'x', ['Rational', -3, 2]],
      ])
      .simplify();
    expect(result.isSame(ce2.expr(['CarlsonRD', 'x', 'y', 'y']))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// A later rule of the same simplify() pass can rewrite an identity's result
// into a more expensive form. simplify() keeps the cheapest value that the
// pass reached (see `simplifyNonCommutativeFunction()` in
// src/compute-engine/boxed-expression/simplify.ts).
// ---------------------------------------------------------------------------

describe('simplify() keeps the cheapest value of a rule pass', () => {
  it('sin(a)·sin(b) is not turned back into the input  [fungrim:ad6c1c]', () => {
    // The identity gives sin(a)·sin(b); the built-in rule
    // sin(x)·sin(y) → (cos(x−y) − cos(x+y))/2, later in the same pass,
    // turns it back into the input.
    const ce = new ComputeEngine();
    loadIdentities(ce, { topics: ['sine'] });
    ce.declare('a', 'complex');
    ce.declare('b', 'complex');
    const result = ce
      .expr([
        'Multiply',
        ['Rational', 1, 2],
        [
          'Add',
          ['Negate', ['Cos', ['Add', 'a', 'b']]],
          ['Cos', ['Add', 'a', ['Negate', 'b']]],
        ],
      ])
      .simplify();
    expect(
      result.isSame(ce.expr(['Multiply', ['Sin', 'a'], ['Sin', 'b']]))
    ).toBe(true);
  });

  it('the product an identity gives is not distributed  [fungrim:55d23d]', () => {
    // The identity gives (1/3)·m·(1−m)·CarlsonRD(0, 1, 1−m) (cost 35, input
    // 41); `expand`, later in the same pass, distributes it (cost 62).
    const ce = new ComputeEngine();
    loadIdentities(ce, { topics: ['legendre_elliptic'] });
    ce.declare('m', 'complex');
    const result = ce
      .expr([
        'Add',
        [
          'Negate',
          ['Multiply', ['Add', ['Negate', 'm'], 1], ['EllipticK', 'm']],
        ],
        ['EllipticE', 'm'],
      ])
      .simplify();
    expect(
      result.isSame(
        ce.expr([
          'Multiply',
          ['Rational', 1, 3],
          'm',
          ['Add', ['Negate', 'm'], 1],
          ['CarlsonRD', 0, 1, ['Add', ['Negate', 'm'], 1]],
        ])
      )
    ).toBe(true);
  });

  it('without identities: a sum of two fractions over one denominator', () => {
    // No identity involved: simplify() used to leave this sum unchanged.
    const ce = new ComputeEngine();
    expect(
      ce
        .parse('\\frac{3x}{(x+1)^2}+\\frac{5}{(x+1)^2}')
        .simplify()
        .isSame(ce.parse('\\frac{3x+5}{(x+1)^2}'))
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Hot-head pre-screened dispatch (§2.4 fallback; M5 benchmark fix)
//
// Rules whose canonical match head is a high-traffic arithmetic operator
// (Multiply, Add, Divide, Power, …) are registered by the loader as
// pre-screened FUNCTIONAL rules with an `operators` dispatch hint, instead
// of plain pattern rules — see loader.ts. These tests pin the registration
// shape and, more importantly, that the wrapped rules behave identically to
// pattern rules through every engine channel.
// ---------------------------------------------------------------------------

describe('registration order of the loaded identities', () => {
  // The loader places the identities ahead of the built-in simplification
  // rules, so that a built-in rewrite (such as `expand`) cannot change the
  // shape of an input before an identity is tried on it.
  const idOf = (r: unknown): string | undefined =>
    typeof r === 'object' && r !== null && 'id' in r
      ? String((r as { id: unknown }).id)
      : undefined;

  it('puts the identities ahead of the built-in rules', () => {
    const ce = new ComputeEngine();
    const builtins = [...ce.simplificationRules];
    const report = loadIdentities(ce, { topics: ['gamma'] });
    expect(report.loaded).toBeGreaterThan(0);
    const rules = ce.simplificationRules;
    expect(
      rules
        .slice(0, report.loaded)
        .every((r) => idOf(r)?.startsWith('fungrim:'))
    ).toBe(true);
    expect(rules.slice(report.loaded)).toEqual(builtins);
  });

  it('keeps a host rule placed at the front ahead of a later batch', () => {
    const ce = new ComputeEngine();
    const first = loadIdentities(ce, { topics: ['gamma'] });
    const hostRule = {
      match: 'HostOnlyHead(_x)',
      replace: '_x',
      id: 'host-rule',
    };
    ce.simplificationRules.unshift(hostRule);
    const second = loadIdentities(ce, { topics: ['sine'] });
    expect(second.loaded).toBeGreaterThan(0);
    const rules = ce.simplificationRules;
    expect(rules[0]).toBe(hostRule);
    // The second batch follows the first one, and the built-in rules follow
    // both batches.
    const ids = rules.map(idOf);
    const lastLoader = ids
      .map((id) => id?.startsWith('fungrim:') ?? false)
      .lastIndexOf(true);
    expect(lastLoader).toBe(first.loaded + second.loaded);
    expect(
      ids.slice(1, lastLoader + 1).every((id) => id?.startsWith('fungrim:'))
    ).toBe(true);
  });
});

describe('hot-head pre-screened dispatch', () => {
  let ce: ComputeEngine;

  beforeAll(() => {
    ce = new ComputeEngine();
    loadIdentities(ce);
  });

  it('registers one entry per rule (hot-head rules are functional with an operators hint)', () => {
    const fungrim = ce.simplificationRules.filter(
      (r): r is Extract<typeof r, object> =>
        typeof r === 'object' &&
        r !== null &&
        'id' in r &&
        typeof r.id === 'string' &&
        r.id.startsWith('fungrim:')
    );
    // Default load: only simplify-target rules are registered.
    expect(fungrim.length).toBe(
      FUNGRIM_CORE.rules.filter((r) => r.target === 'simplify').length
    );

    // fungrim:4f20ff (n·(n−1)! → n!) has a Multiply match head: functional
    // wrapper with the dispatch hint, keeping its own id and purpose
    const hot = fungrim.find((r) => r.id === 'fungrim:4f20ff')!;
    expect(hot).toBeDefined();
    expect(typeof hot.replace).toBe('function');
    expect(hot.operators).toEqual(['Multiply']);

    // fungrim:f826a6 (Gamma(1/2) → √π) is in a low-traffic bucket: still a
    // plain pattern rule (the M2 index dispatches it by head)
    const cold = fungrim.find((r) => r.id === 'fungrim:f826a6')!;
    expect(cold).toBeDefined();
    expect(typeof cold.replace).not.toBe('function');
    expect(cold.operators).toBeUndefined();
  });

  it('wrapped rules fire through simplify() (Multiply head)  [fungrim:4f20ff]', () => {
    ce.declare('n', 'integer');
    ce.assume(ce.expr(['Greater', 'n', 0]));
    expect(
      ce.expr(['Multiply', 'n', ['Factorial', ['Add', 'n', -1]]])
        .simplify()
        .isSame(ce.expr(['Factorial', 'n']))
    ).toBe(true);
  });

  it('wrapped rules fire through an explicitly boxed full rule set  [fungrim:4f20ff]', () => {
    // The subtle channel: ce.rules(ce.simplificationRules) boxes the raw
    // rule list (no purpose filtering, no engine cache) — the functional
    // wrappers must fire there too.
    const allRules = ce.rules(ce.simplificationRules);
    const result = ce
      .expr(['Multiply', 'n', ['Factorial', ['Add', 'n', -1]]])
      .replace(allRules);
    expect(result).not.toBeNull();
    expect(result!.isSame(ce.expr(['Factorial', 'n']))).toBe(true);
  });

  it('wrapped rules honor guards fail-closed and the onGuardUndecided hook', () => {
    const ce2 = new ComputeEngine();
    const undecided: { id: string; wildcards: string[] }[] = [];
    loadIdentities(ce2, {
      onGuardUndecided: (ruleId, wildcards) =>
        undecided.push({ id: ruleId, wildcards: Object.keys(wildcards) }),
    });

    // m: integer of unknown sign — the `m > 0` cmp guard of fungrim:4f20ff
    // (a wrapped Multiply-head rule) is undecided: no rewrite, hook fires
    ce2.declare('m', 'integer');
    const expr = ce2.expr(['Multiply', 'm', ['Factorial', ['Add', 'm', -1]]]);
    expect(expr.simplify().isSame(expr)).toBe(true);
    const hit = undecided.find((u) => u.id === 'fungrim:4f20ff');
    expect(hit).toBeDefined();
    expect(hit!.wildcards).toContain('_n');
  });

  it('pre-screen is conservative: hot-head rules with symbol-only requirements still fire', () => {
    // fungrim:a90f35 (e^{iπ/2} → i) has a Power match head whose only
    // discriminating features are the symbols ExponentialE/ImaginaryUnit/Pi
    expect(
      ce
        .expr([
          'Power',
          'ExponentialE',
          ['Divide', ['Multiply', 'ImaginaryUnit', 'Pi'], 2],
        ])
        .simplify()
        .isSame(ce.expr('ImaginaryUnit'))
    ).toBe(true);
  });

  it('the Negate of a subtracted term is not a required feature  [CE-3427]', () => {
    // The canonical form of `sin(x) - 2cos(x)` has no `Negate`:
    // `Add(Sin(x), Multiply(-2, Cos(x)))`. The pattern has an `Add` head, so
    // the rule is pre-screened.
    const ce2 = new ComputeEngine();
    const data: FungrimRuleData = {
      manifest: {
        schemaVersion: 1,
        generator: 'test',
        upstream: { name: 'test', snapshotSha256: null, translator: null },
        slice: { classes: ['identity'], guardLevels: [], entries: 1 },
        counts: {
          rules: 1,
          byPurpose: { simplify: 1 },
          byClass: { identity: 1 },
          byTarget: { simplify: 1 },
        },
        ledger: {},
      },
      declarations: {},
      rules: [
        {
          id: 'fungrim:test-subtracted-term',
          match: [
            'Add',
            ['Sin', '_x'],
            ['Negate', ['Multiply', '_k', ['Cos', '_x']]],
          ],
          replace: 0,
          guards: [],
          purpose: 'simplify',
          target: 'simplify',
          class: 'identity',
          heads: ['Sin', 'Cos'],
          topics: ['test'],
        },
      ],
    };
    loadIdentities(ce2, { data });
    expect(ce2.parse('\\sin(x)-2\\cos(x)').simplify().isSame(0)).toBe(true);
    expect(ce2.parse('\\sin(x)-2\\cos(y)').simplify().isSame(0)).toBe(false);
  });

  it('a Negate pattern outside a sum matches a negative coefficient  [CE-3555]', () => {
    // The canonical form of `-2ln(y)` is `Multiply(-2, Ln(y))` and of
    // `ln(-2y)` is `Ln(Multiply(-2, y))`, with no `Negate`. The first rule
    // has a `Negate` head and the second an `Ln` head, so both are
    // pre-screened, and the first is found from a `Multiply` node.
    const ce2 = new ComputeEngine();
    const rule = (
      id: string,
      match: FungrimRuleData['rules'][number]['match']
    ) => ({
      id,
      match,
      replace: 0,
      guards: [],
      purpose: 'simplify' as const,
      target: 'simplify' as const,
      class: 'identity' as const,
      heads: ['Ln'],
      topics: ['test'],
    });
    const data: FungrimRuleData = {
      manifest: {
        schemaVersion: 1,
        generator: 'test',
        upstream: { name: 'test', snapshotSha256: null, translator: null },
        slice: { classes: ['identity'], guardLevels: [], entries: 2 },
        counts: {
          rules: 2,
          byPurpose: { simplify: 2 },
          byClass: { identity: 2 },
          byTarget: { simplify: 2 },
        },
        ledger: {},
      },
      declarations: {},
      rules: [
        rule('fungrim:test-negate-root', [
          'Negate',
          ['Multiply', '_k', ['Ln', '_x']],
        ]),
        rule('fungrim:test-negate-operand', ['Ln', ['Negate', '_x']]),
      ],
    };
    loadIdentities(ce2, { data });
    expect(ce2.parse('-2\\ln(y)').simplify().isSame(0)).toBe(true);
    expect(ce2.parse('\\ln(-2y)').simplify().isSame(0)).toBe(true);
    expect(ce2.parse('2\\ln(y)').simplify().isSame(0)).toBe(false);
    expect(ce2.parse('\\ln(2y)').simplify().isSame(0)).toBe(false);
  });

  it('plain arithmetic simplification is unchanged by the load', () => {
    // The M5 profiling exemplar: simplifying `2a < 4b` must produce the
    // same result with and without the artifact loaded.
    const ceBase = new ComputeEngine();
    const inputs = ['2a<4b', '\\frac{x^2-1}{x-1}', '\\sqrt{8}+\\sin(\\pi/6)'];
    for (const src of inputs) {
      expect(ce.parse(src).simplify().toString()).toBe(
        ceBase.parse(src).simplify().toString()
      );
    }
  });
});

// ===========================================================================
// Phase 3 — complex-domain guards (part-cmp / member / type:complex), per
// the Phase-3 compiler extension. Two layers:
//   1. synthetic-artifact closure-semantics tests (precise three-valued
//      behavior of each new guard kind, incl. the onGuardUndecided hook),
//   2. real-corpus theta/modular acceptance (HH membership via the Track-3
//      stored-membership fact path).
// ===========================================================================

describe('Phase 3: artifact carries complex-domain rules', () => {
  it('contains the new guard kinds and the theta/modular/hypergeometric topics', () => {
    const kinds = new Set(
      FUNGRIM_CORE.rules.flatMap((r) => r.guards.map((g) => g.k))
    );
    expect(kinds.has('part-cmp')).toBe(true);
    expect(kinds.has('member')).toBe(true);
    expect(
      FUNGRIM_CORE.rules.some((r) =>
        r.guards.some((g) => g.k === 'type' && g.t === 'complex')
      )
    ).toBe(true);

    const topics = new Set(FUNGRIM_CORE.rules.flatMap((r) => r.topics));
    for (const t of [
      'jacobi_theta',
      'dedekind_eta',
      'modular_j',
      'modular_lambda',
      'eisenstein',
      'gauss_hypergeometric',
      'confluent_hypergeometric',
    ])
      expect(topics.has(t)).toBe(true);

    // HH is declared as a shell so member guards box validly
    expect(FUNGRIM_CORE.declarations['HH']).toBeDefined();
  });
});

describe('Phase 3: guard-closure semantics (synthetic artifact)', () => {
  const syntheticData: FungrimRuleData = {
    manifest: {
      schemaVersion: 1,
      generator: 'test',
      upstream: { name: 'test', snapshotSha256: null, translator: null },
      slice: { classes: ['identity'], guardLevels: ['complex-domain'], entries: 3 },
      counts: {
        rules: 3,
        byPurpose: { simplify: 3 },
        byClass: { identity: 3 },
        byTarget: { simplify: 3 },
      },
      ledger: {},
    },
    declarations: {
      HH: { signature: 'set<complex>' },
      PartCmpF: { signature: '(complex) -> complex' },
      MemberF: { signature: '(complex) -> complex' },
      ComplexF: { signature: '(complex) -> complex' },
    },
    rules: [
      {
        id: 'fungrim:test-part-cmp',
        match: ['PartCmpF', '_z'],
        replace: 0,
        guards: [{ k: 'part-cmp', wc: '_z', part: 're', op: 'gt', bound: 0 }],
        purpose: 'simplify',
        target: 'simplify',
        class: 'identity',
        heads: ['PartCmpF'],
        topics: ['test'],
      },
      {
        id: 'fungrim:test-member',
        match: ['MemberF', '_tau'],
        replace: 0,
        guards: [{ k: 'member', wc: '_tau', set: 'HH' }],
        purpose: 'simplify',
        target: 'simplify',
        class: 'identity',
        heads: ['MemberF'],
        topics: ['test'],
      },
      {
        id: 'fungrim:test-complex',
        match: ['ComplexF', '_z'],
        replace: 0,
        guards: [{ k: 'type', wc: '_z', t: 'complex' }],
        purpose: 'simplify',
        target: 'simplify',
        class: 'identity',
        heads: ['ComplexF'],
        topics: ['test'],
      },
    ],
  };

  const load = (
    onGuardUndecided?: (id: string, wc: object) => void
  ): ComputeEngine => {
    const ce = new ComputeEngine();
    loadIdentities(ce, { data: syntheticData, onGuardUndecided });
    return ce;
  };

  it('distinguishes an unknown predicate from a false one inside Not and Or', () => {
    const ce = new ComputeEngine();
    const undecided: string[] = [];
    // Not(Re(z) > 0 and Re(z) < 1) or Im(z) > 0
    const data: FungrimRuleData = {
      ...syntheticData,
      rules: [
        {
          ...syntheticData.rules[0],
          guards: [
            {
              k: 'or',
              branches: [
                [
                  {
                    k: 'not',
                    guards: [
                      { k: 'part-cmp', wc: '_z', part: 're', op: 'gt', bound: 0 },
                      { k: 'part-cmp', wc: '_z', part: 're', op: 'lt', bound: 1 },
                    ],
                  },
                ],
                [{ k: 'part-cmp', wc: '_z', part: 'im', op: 'gt', bound: 0 }],
              ],
            },
          ],
        },
      ],
    };
    loadIdentities(ce, { data, onGuardUndecided: (id) => undecided.push(id) });
    expect(ce.expr(['PartCmpF', 0]).simplify().isSame(0)).toBe(true);
    const outside = ce.expr(['PartCmpF', 0.5]);
    expect(outside.simplify().isSame(outside)).toBe(true);
    ce.declare('z', 'complex');
    const expr = ce.expr(['PartCmpF', 'z']);
    expect(undecided).toEqual([]);
    expect(expr.simplify().isSame(expr)).toBe(true);
    expect(undecided).toContain('fungrim:test-part-cmp');
    undecided.length = 0;
    ce.assume(ce.expr(['Greater', ['Imaginary', 'z'], 0], { canonical: false }));
    expect(expr.simplify().isSame(0)).toBe(true);
    expect(undecided).toEqual([]);
  });

  it.each(['real', 'complex'] as const)(
    'Not(Element(z, %s)) stays undecided for a symbol of unknown type',
    (t) => {
      const ce = new ComputeEngine();
      const undecided: string[] = [];
      const data: FungrimRuleData = {
        ...syntheticData,
        // A complex argument slot would narrow z as soon as we box the call.
        declarations: { PartCmpF: { signature: '(any) -> complex' } },
        rules: [
          {
            ...syntheticData.rules[0],
            guards: [{ k: 'not', guards: [{ k: 'type', wc: '_z', t }] }],
          },
        ],
      };
      loadIdentities(ce, { data, onGuardUndecided: (id) => undecided.push(id) });
      ce.declare('z', 'unknown');
      const expr = ce.expr(['PartCmpF', 'z']);
      expect(expr.simplify().isSame(expr)).toBe(true);
      expect(undecided).toContain('fungrim:test-part-cmp');
      undecided.length = 0;
      const literal = ce.expr(['PartCmpF', 1]);
      expect(literal.simplify().isSame(literal)).toBe(true);
      expect(undecided).toEqual([]);
      expect(ce.expr(['PartCmpF', 'PositiveInfinity']).simplify().isSame(0)).toBe(true);
    }
  );

  it('part-cmp: literal substitutions fold numerically (three-valued)', () => {
    const ce = load();
    // Re(2 + 3i) = 2 > 0: fires
    expect(
      ce.expr(['PartCmpF', ['Complex', 2, 3]]).simplify().isSame(0)
    ).toBe(true);
    // Re(−1) = −1: definitively violated, no fire
    const neg = ce.expr(['PartCmpF', -1]);
    expect(neg.simplify().isSame(neg)).toBe(true);
  });

  it('part-cmp: symbol substitutions consult the Track-3 part-bound facts', () => {
    const ce = load();
    ce.declare('s', 'complex');
    ce.assume(ce.expr(['Greater', ['Real', 's'], 1], { canonical: false }));
    expect(ce.expr(['PartCmpF', 's']).simplify().isSame(0)).toBe(true);
    // unconstrained symbol: undecided, fail-closed
    ce.declare('v', 'complex');
    const expr = ce.expr(['PartCmpF', 'v']);
    expect(expr.simplify().isSame(expr)).toBe(true);
  });

  it('part-cmp: onGuardUndecided fires for undecided, not for refuted', () => {
    const undecided: string[] = [];
    const ce = load((id) => undecided.push(id));
    ce.declare('v', 'complex');
    ce.expr(['PartCmpF', 'v']).simplify(); // Re(v) > 0 unknown
    expect(undecided).toContain('fungrim:test-part-cmp');
    undecided.length = 0;
    ce.expr(['PartCmpF', -1]).simplify(); // Re(−1) > 0 definitively false
    expect(undecided).not.toContain('fungrim:test-part-cmp');
  });

  it('member: discharges via the stored-membership exact match, NOT via literals', () => {
    const ce = load();
    ce.declare('tau', 'complex');
    ce.assume(ce.expr(['Element', 'tau', 'HH'], { canonical: false }));
    expect(ce.expr(['MemberF', 'tau']).simplify().isSame(0)).toBe(true);
    // KEY ENCODING FACT: HH is an inert shell with NO contains handler —
    // a literal (even i, which IS in the upper half-plane) stays undecided
    const lit = ce.expr(['MemberF', 'ImaginaryUnit']);
    expect(lit.simplify().isSame(lit)).toBe(true);
  });

  it('member: onGuardUndecided fires for the inert-set literal', () => {
    const undecided: string[] = [];
    const ce = load((id) => undecided.push(id));
    ce.expr(['MemberF', 'ImaginaryUnit']).simplify();
    expect(undecided).toContain('fungrim:test-member');
  });

  it('type complex: literals and declared-complex symbols pass; unknown stays undecided', () => {
    const ce = load();
    // finite complex literal
    expect(
      ce.expr(['ComplexF', ['Complex', 1, 2]]).simplify().isSame(0)
    ).toBe(true);
    // declared complex symbol
    ce.declare('z', 'complex');
    expect(ce.expr(['ComplexF', 'z']).simplify().isSame(0)).toBe(true);
    // infinity is NOT a finite complex number
    const inf = ce.expr(['ComplexF', 'PositiveInfinity']);
    expect(inf.simplify().isSame(inf)).toBe(true);
  });

  it('type complex: real/rational/integer-declared symbols satisfy the guard (SYM P1-21)', () => {
    // The pack's RR/ZZ/QQ are finite-domain like CC, so a symbol declared
    // real/rational/integer (or a finite_ variant — all subtypes of `real`)
    // now discharges a `complex` (finite-complex) guard. Previously the
    // Element(z, ℂ) fallback stayed undecided (fail-closed), blocking the
    // 68% complex-domain slice under the most natural `declare(z,'real')`.
    for (const t of [
      'real',
      'integer',
      'rational',
      'real',
      'integer',
      'rational',
    ]) {
      const ce = load();
      ce.declare('z', t as Parameters<ComputeEngine['declare']>[1]);
      expect(ce.expr(['ComplexF', 'z']).simplify().isSame(0)).toBe(true);
    }
  });

  it('type complex: a PROVABLY-infinite literal (±∞, complex ∞) still stays undecided', () => {
    // The real/rational/integer acceptance must not leak to genuine
    // infinities: `signed_infinity` (±∞) is outside bare `real` in the lattice
    // (the bare names are finite-only since the finite-by-default flip)
    // and has isFinite === false, and ComplexInfinity is not finite
    // either.
    for (const inf of ['PositiveInfinity', 'NegativeInfinity', 'ComplexInfinity']) {
      const ce = load();
      const e = ce.expr(['ComplexF', inf]);
      expect(e.simplify().isSame(e)).toBe(true);
    }
  });
});

describe('Phase 3: complex-guard rules under a real declaration (SYM P1-21)', () => {
  // A complex-guarded corpus rule (fungrim:072166, Arctan(iz) → i·Artanh(z),
  // whose only guard is a `type:complex` on the single wildcard) must fire
  // for a real/integer/rational-declared subject, exactly as it does for a
  // complex one — the pack treats RR/ZZ/QQ as finite-domain like CC.
  // One engine, with one subject declared for each type.
  const fires = (ce: ComputeEngine, z: string): boolean => {
    const all = ce.rules(ce.simplificationRules);
    const out = ce.expr(['Arctan', ['Multiply', 'ImaginaryUnit', z]]).replace(all);
    return (
      out !== null &&
      out.isSame(ce.expr(['Multiply', 'ImaginaryUnit', ['Artanh', z]]))
    );
  };

  it('fires for complex, real, integer and rational subjects  [fungrim:072166]', () => {
    const ce = new ComputeEngine();
    loadIdentities(ce);
    const types = ['complex', 'real', 'integer', 'rational'] as const;
    types.forEach((t, i) => ce.declare(`z${i + 1}`, t));
    for (const [i, t] of types.entries())
      expect([t, fires(ce, `z${i + 1}`)]).toEqual([t, true]);
  });

  it('NO wrong result: a genuinely-non-real guard (Im(τ) > 0 / HH) still blocks a real τ', () => {
    // fungrim:42a909 (j(τ+1) → j(τ)) carries an HH member guard that
    // compiles to Im(τ) > 0. For a real τ, Im(τ) = 0, so the guard is
    // definitively violated and the rule must not fire — the complex-guard
    // relaxation above does not weaken the genuinely-complex requirement.
    const ce = new ComputeEngine();
    loadIdentities(ce);
    ce.declare('tau', 'real');
    const j = ce.expr(['ModularJ', ['Add', 'tau', 1]]);
    expect(j.simplify().isSame(j)).toBe(true);
    // …and it DOES fire once Im(τ) > 0 is known
    const ce2 = new ComputeEngine();
    loadIdentities(ce2);
    ce2.declare('tau', 'complex');
    ce2.assume(ce2.expr(['Greater', ['Imaginary', 'tau'], 0], { canonical: false }));
    expect(
      ce2.expr(['ModularJ', ['Add', 'tau', 1]]).simplify().isSame(
        ce2.expr(['ModularJ', 'tau'])
      )
    ).toBe(true);
  });
});

describe('Phase 3: theta/modular acceptance (real corpus, Im(τ) > 0 assumptions)', () => {
  let ce: ComputeEngine;

  beforeAll(() => {
    ce = new ComputeEngine();
    loadIdentities(ce);
    ce.declare('tau', 'complex');
    // HH (upper half-plane) guards compile to Im(τ) > 0; discharge goes
    // through the part-cmp machinery, so seed the part inequality directly.
    ce.assume(ce.expr(['Greater', ['Imaginary', 'tau'], 0], { canonical: false }));
    ce.declare('z', 'complex');
    ce.declare('m', 'integer');
  });

  it('Jacobi identity: θ₂(0,τ)⁴ + θ₄(0,τ)⁴ → θ₃(0,τ)⁴  [fungrim:1fbc09]', () => {
    expect(
      ce
        .expr([
          'Add',
          ['Power', ['JacobiTheta', 2, 0, 'tau'], 4],
          ['Power', ['JacobiTheta', 4, 0, 'tau'], 4],
        ])
        .simplify()
        .isSame(ce.expr(['Power', ['JacobiTheta', 3, 0, 'tau'], 4]))
    ).toBe(true);
  });

  it('theta periodicity: θ₄(z, 2m + τ) → θ₄(z, τ)  [fungrim:19acd8]', () => {
    expect(
      ce
        .expr(['JacobiTheta', 4, 'z', ['Add', ['Multiply', 2, 'm'], 'tau']])
        .simplify()
        .isSame(ce.expr(['JacobiTheta', 4, 'z', 'tau']))
    ).toBe(true);
  });

  it('modular j periodicity: j(τ + 1) → j(τ)  [fungrim:42a909]', () => {
    expect(
      ce.expr(['ModularJ', ['Add', 'tau', 1]]).simplify().isSame(
        ce.expr(['ModularJ', 'tau'])
      )
    ).toBe(true);
  });

  it('modular λ inversion: λ(−1/τ) → 1 − λ(τ) via replace()  [fungrim:07bf27]', () => {
    // Slightly larger RHS: cost-gated in simplify(), reachable via replace()
    const rs = ce.getRuleSet('standard-simplification')!;
    const result = ce
      .expr(['ModularLambda', ['Negate', ['Divide', 1, 'tau']]])
      .replace(rs);
    expect(result).not.toBeNull();
    expect(
      result!.isSame(ce.expr(['Subtract', 1, ['ModularLambda', 'tau']]))
    ).toBe(true);
  });

  it('ModularJ(τ) does not explode in simplify()', () => {
    // fungrim:664b4c historically expanded j(τ) into its Dedekind-eta
    // quotient and had to be exiled to purpose 'expand' to keep it out of
    // simplify()'s scan. The 2026-08-14 regen re-ORIENTED it: it now folds
    // the eta quotient INTO ModularJ (purpose 'simplify'), so the
    // definitional explosion is structurally impossible — the rule rewrites
    // toward j(τ), never away from it. The behavioral pin is unchanged.
    const j = ce.expr(['ModularJ', 'tau']);
    expect(j.simplify().isSame(j)).toBe(true);
    const rule = FUNGRIM_CORE.rules.find((r) => r.id === 'fungrim:664b4c')!;
    expect(rule.purpose).toBe('simplify');
    expect(JSON.stringify(rule.replace)).toBe('["ModularJ","_tau"]');
  });

  it('negative controls: no rewrite without the HH assumption', () => {
    const ce2 = new ComputeEngine();
    loadIdentities(ce2);
    ce2.declare('sigma', 'complex');
    const theta = ce2.expr([
      'Add',
      ['Power', ['JacobiTheta', 2, 0, 'sigma'], 4],
      ['Power', ['JacobiTheta', 4, 0, 'sigma'], 4],
    ]);
    expect(theta.simplify().isSame(theta)).toBe(true);
    const j = ce2.expr(['ModularJ', ['Add', 'sigma', 1]]);
    expect(j.simplify().isSame(j)).toBe(true);
  });

  it('part-cmp on a real corpus rule: Arg(e^z) → Im(z) for in-band literals  [fungrim:a0d93c]', () => {
    const ce2 = new ComputeEngine();
    loadIdentities(ce2);
    const allRules = ce2.rules(ce2.simplificationRules); // 'expand' purpose
    // Im(1 + i) = 1 ∈ (−π, π]: fires
    const inBand = ce2
      .expr(['Argument', ['Power', 'ExponentialE', ['Add', 1, 'ImaginaryUnit']]])
      .replace(allRules);
    expect(inBand).not.toBeNull();
    expect(inBand!.isEqual(ce2.expr(1))).toBe(true);
    // Im(4i) = 4 > π: guard definitively violated, no fire
    expect(
      ce2
        .expr([
          'Argument',
          ['Power', 'ExponentialE', ['Multiply', 4, 'ImaginaryUnit']],
        ])
        .replace(allRules)
    ).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// M5 negative controls (§2.7): the same inputs WITHOUT the required
// assumptions must NOT rewrite (fail-closed), across all guard kinds
// ---------------------------------------------------------------------------

describe('M5 negative controls: guards fail closed without assumptions', () => {
  let ce: ComputeEngine;

  beforeAll(() => {
    ce = new ComputeEngine();
    loadIdentities(ce);
  });

  const staysPut = (input: unknown) => {
    const boxed = ce.expr(input as Parameters<ComputeEngine['box']>[0]);
    expect(boxed.simplify().isSame(boxed)).toBe(true);
  };

  it('cmp(ge −1) undecided: W(r·e^r) does NOT rewrite for unbounded real r', () => {
    ce.declare('r', 'real'); // no lower bound: r ≥ −1 is unknown
    staysPut(['LambertW', ['Multiply', 'r', ['Exp', 'r']]]);
  });

  it('cmp(ge 1/e, composite bound) undecided: W(s·ln s) does NOT rewrite for unbounded real s', () => {
    ce.declare('s', 'real');
    staysPut(['LambertW', ['Multiply', 's', ['Ln', 's']]]);
  });

  it('type(integer) fails on a real symbol: ChebyshevT(x, 1) does NOT rewrite', () => {
    ce.declare('x', 'real'); // symbolic non-integer
    staysPut(['ChebyshevT', 'x', 1]);
  });

  it('type(integer) fails on a real symbol: Sin(πt + π/2) rewrites via the COMPLEX rule, not the integer rule', () => {
    // Phase 3: the integer-guarded rule fungrim:506d0c
    // (Sin(πk + π/2) → (−1)^k) must NOT fire for a real t — but the
    // complex-domain identity fungrim:bae475 (Sin(z + π/2) → Cos(z),
    // z ∈ ℂ) legitimately does, since πt is finite complex.
    ce.declare('t', 'real');
    const result = ce
      .expr([
        'Sin',
        ['Add', ['Multiply', 'Pi', 't'], ['Multiply', ['Rational', 1, 2], 'Pi']],
      ])
      .simplify();
    expect(result.isSame(ce.expr(['Cos', ['Multiply', 'Pi', 't']]))).toBe(true);
    // …and specifically NOT the integer rule's (−1)^t
    expect(JSON.stringify(result.json)).not.toContain('"Power"');
  });

  it('type guards undecided on an unknown-type symbol: Sin(u + π/2) rewrites via the built-in cofunction shift, not a guarded rule', () => {
    // u has no declared type and no assumptions. The fail-closed complex
    // guard still blocks the Fungrim rule fungrim:bae475, and the integer
    // guard blocks fungrim:506d0c (no (−1)^u — asserted below). But appearing
    // as Sin's argument forces u : number, and Sin(θ + π/2) = Cos(θ) is the
    // universal quarter-period cofunction shift (sound for every number), so
    // simplifyTrig's built-in shift legitimately fires — exactly as for the
    // real-symbol sibling above. (The type(…)-undecided fail-closed path
    // itself is covered by the ChebyshevT negative control above.)
    const result = ce
      .expr(['Sin', ['Add', 'u', ['Multiply', ['Rational', 1, 2], 'Pi']]])
      .simplify();
    expect(result.isSame(ce.expr(['Cos', 'u']))).toBe(true);
    // …and specifically NOT the integer rule's (−1)^u
    expect(JSON.stringify(result.json)).not.toContain('Power');
  });

  it('cmp(gt 0) undecided: m·(m−1)! does NOT rewrite for sign-unknown integer m', () => {
    ce.declare('m', 'integer'); // no positivity assumption
    staysPut(['Multiply', 'm', ['Factorial', ['Add', 'm', -1]]]);
  });

  it('eval guard definitively false: Totient(6) does NOT rewrite (IsPrime(6) ⇒ False)', () => {
    // The rule `Totient(p) → p − 1` for a prime `p` would give 5. The
    // constant application is folded by `simplify()` itself to the value
    // `evaluate()` gives, 2, whatever the rule list.
    expect(ce.expr(['Totient', 6]).simplify().toString()).toBe('2');
  });

  it('eval guard undecided: Totient(j) does NOT rewrite for a symbolic integer j', () => {
    ce.declare('j', 'integer'); // IsPrime(j) is symbolic ⇒ undecided
    staysPut(['Totient', 'j']);
  });
});

// ---------------------------------------------------------------------------
// Guard closures over a COMPOUND subject whose non-finiteness is held-value
// derived
// ---------------------------------------------------------------------------

describe('type guards over a compound subject with a held non-finite value', () => {
  // The ZZ/QQ/RR/CC guards read the derived TYPE of whatever subtree the
  // wildcard bound (`isFinite`, `isInteger`, `isExtendedReal`, `isRational`,
  // `type.matches('complex')`), so a subject whose result type is wrong is a
  // wrong-answer channel, not just a missed rewrite. The subjects below are
  // the case the 1435-identity corpus never produces: a CONVERTED head
  // (`Ceil`) applied over a symbol that holds a non-finite value behind a
  // wide declaration, so the non-finiteness exists only in the value channel
  // and the head's own result type is the optimistic generic-point claim.
  //
  // Before `describe()` (`boxed-expression/operand-descriptor.ts`) read an
  // APPLICATION's finiteness from the value channel, `Ceil(Abs(w))` with
  // `w := +∞` derived `integer` and every guard here accepted it —
  // `Ceil(Abs(w)).N()` is `+oo`. `Ceil(Abs(hnan))` with `hnan := NaN`
  // derived `integer` too, so the integer guard accepted NaN.
  //
  // The rules are driven with `replace()` rather than `simplify()`: simplify
  // substitutes an assigned symbol's DECLARED type for its held value before
  // the rules run, so the held `+∞` never reaches a guard on that route and
  // the exposure is invisible there.
  const syntheticData: FungrimRuleData = {
    manifest: {
      schemaVersion: 1,
      generator: 'test',
      upstream: { name: 'test', snapshotSha256: null, translator: null },
      slice: {
        classes: ['identity'],
        guardLevels: ['complex-domain'],
        entries: 3,
      },
      counts: {
        rules: 3,
        byPurpose: { simplify: 3 },
        byClass: { identity: 3 },
        byTarget: { simplify: 3 },
      },
      ledger: {},
    },
    declarations: {
      IntGuardF: { signature: '(complex) -> complex' },
      RealGuardF: { signature: '(complex) -> complex' },
      CxGuardF: { signature: '(complex) -> complex' },
    },
    rules: (
      [
        ['IntGuardF', 'integer'],
        ['RealGuardF', 'real'],
        ['CxGuardF', 'complex'],
      ] as const
    ).map(([head, t]) => ({
      id: `fungrim:test-${t}-guard`,
      match: [head, '_z'],
      replace: 0,
      guards: [{ k: 'type' as const, wc: '_z', t }],
      purpose: 'simplify' as const,
      target: 'simplify' as const,
      class: 'identity' as const,
      heads: [head],
      topics: ['test'],
    })),
  };

  /** Whether the guarded rule for `head` fires on `subject`. */
  function fires(head: string, subject: unknown): boolean {
    const ce = new ComputeEngine();
    loadIdentities(ce, { data: syntheticData });
    ce.declare('w', 'number');
    ce.assign('w', ce.number(Infinity));
    ce.declare('hnan', 'number');
    ce.assign('hnan', ce.NaN);
    const out = ce
      .expr([head, subject] as never)
      .replace(ce.rules(ce.simplificationRules));
    return out !== null && out.isSame(0);
  }

  it('a finite literal subject still discharges all three guards', () => {
    // The positive control: the guards are not simply blocked for everything.
    expect(fires('IntGuardF', 3)).toBe(true);
    expect(fires('RealGuardF', 3)).toBe(true);
    expect(fires('CxGuardF', 3)).toBe(true);
  });

  it('Ceil(Abs(w)) with w := +∞ discharges no guard', () => {
    expect(fires('IntGuardF', ['Ceil', ['Abs', 'w']])).toBe(false);
    expect(fires('RealGuardF', ['Ceil', ['Abs', 'w']])).toBe(false);
    expect(fires('CxGuardF', ['Ceil', ['Abs', 'w']])).toBe(false);
  });

  it('Ceil(Abs(hnan)) with hnan := NaN discharges no guard', () => {
    expect(fires('IntGuardF', ['Ceil', ['Abs', 'hnan']])).toBe(false);
    expect(fires('RealGuardF', ['Ceil', ['Abs', 'hnan']])).toBe(false);
    expect(fires('CxGuardF', ['Ceil', ['Abs', 'hnan']])).toBe(false);
  });

  it('the one-level subject Abs(w) was already blocked by the symbol-level read', () => {
    // `describe()` has always read a SYMBOL's held value, so `Abs(w)` typed
    // `real<0..>` with `isFinite === false` even before the application-level
    // read landed. These rows separate the two backstops: this one was never
    // exposed, the `Ceil(...)` ones above were.
    expect(fires('IntGuardF', ['Abs', 'w'])).toBe(false);
    expect(fires('RealGuardF', ['Abs', 'w'])).toBe(false);
    expect(fires('CxGuardF', ['Abs', 'w'])).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Angular unit: the identities with an angle operator are written for radians
// ---------------------------------------------------------------------------

describe('identities with an angle operator apply only in radians', () => {
  // `sin(π) = 0` and `arg(i) = π/2` are true only when angles are in radians.
  // In degrees, `sin(π)` is sin(π°) ≈ 0.0548 and `arg(i)` is 90. The loader
  // applies an identity that has a trigonometric, inverse trigonometric or
  // `Argument` operator only when `ce.angularUnit` is `'rad'`, and reads the
  // unit each time the rule is tried.
  let ce: ComputeEngine;
  const sample = () => ({ z: ce.parse('0.3+0.4i'), a: 0.6, b: 0.8 });

  beforeAll(() => {
    ce = new ComputeEngine();
    loadIdentities(ce);
    ce.declare('z', 'complex');
    ce.assume(['NotEqual', 'z', 0]);
    ce.assume(['Greater', ['Imaginary', 'z'], 0]);
    ce.assume(['Less', ['Imaginary', 'z'], 1]);
  });

  afterEach(() => {
    ce.angularUnit = 'rad';
  });

  const angleCases: [unknown, string][] = [
    [['Sin', 'Pi'], '0'],
    [['Argument', 'ImaginaryUnit'], '1/2 * pi'],
    [['Imaginary', ['Ln', 'z']], 'Argument(z)'],
    [['Argument', ['Exp', 'z']], 'Imaginary(z)'],
  ];

  test.each(angleCases)('%j applies in radians', (input, expected) => {
    expect(ce.box(input as never).simplify().toString()).toBe(expected);
  });

  test.each(angleCases)(
    '%j does not apply in degrees, and simplify keeps the value',
    (input, expected) => {
      ce.angularUnit = 'deg';
      const expr = ce.box(input as never);
      const simplified = expr.simplify();
      // The radian identity is not applied. A constant application may
      // still fold to its value in degrees (`Argument(i)` is `90`), which
      // the numeric comparison below accepts. The values are compared within
      // the tolerance (`.is()`): `Argument(i).N()` in degrees has a wrong
      // last digit (CE-1635).
      expect(simplified.toString()).not.toBe(expected);
      expect(simplified.subs(sample()).N().is(expr.subs(sample()).N())).toBe(
        true
      );
    }
  );

  it('reads the unit when the rule is tried, not when it is loaded', () => {
    ce.angularUnit = 'deg';
    expect(ce.box(['Sin', 'Pi']).simplify().toString()).toBe('sin(pi)');
    ce.angularUnit = 'rad';
    expect(ce.box(['Sin', 'Pi']).simplify().toString()).toBe('0');
  });

  it('a hyperbolic identity and an identity with no angle apply in degrees', () => {
    ce.angularUnit = 'deg';
    // sinh(z) + cosh(z) = e^z  [fungrim:1568e1]
    expect(
      ce.box(['Add', ['Sinh', 'z'], ['Cosh', 'z']]).simplify().toString()
    ).toBe('e^z');
    expect(ce.box(['Gamma', 1]).simplify().toString()).toBe('1');
  });

  it('a rule that does not apply in this unit does not call onGuardUndecided', () => {
    const ce2 = new ComputeEngine();
    const undecided: string[] = [];
    loadIdentities(ce2, { onGuardUndecided: (id) => undecided.push(id) });
    // `Im(ln w) = Arg(w)` has the guard `w ≠ 0`, which is undecided for an
    // unconstrained `w`. In radians the hook is called (the control).
    ce2.declare('w', 'complex');
    ce2.box(['Imaginary', ['Ln', 'w']]).simplify();
    expect(undecided).toContain('fungrim:fbfb81');
    undecided.length = 0;
    ce2.angularUnit = 'deg';
    ce2.box(['Imaginary', ['Ln', 'w']]).simplify();
    expect(undecided).not.toContain('fungrim:fbfb81');
  });
});

// CE-2245. The pattern variable `_z` of `Apply(Derivative(Function(…_z…,
// _z), 1), _z)` occurs as the parameter of the function literal and as the
// point. The guard `NotElement(_z, Lattice(1, _tau))` is about the point:
// the matcher keeps the free occurrence, which the assumptions are about.
describe('a derivative at a point assumed outside the lattice', () => {
  const engine = (assumeOutside: boolean): ComputeEngine => {
    const ce = new ComputeEngine();
    loadIdentities(ce, { topics: ['weierstrass_elliptic'] });
    ce.declare('z', 'complex');
    ce.declare('tau', 'complex');
    ce.assume(
      ce.expr(['Greater', ['Imaginary', 'tau'], 0], { canonical: false })
    );
    if (assumeOutside)
      ce.assume(
        ce.expr(['NotElement', 'z', ['Lattice', 1, 'tau']], {
          canonical: false,
        })
      );
    return ce;
  };
  const derivative = (ce: ComputeEngine, f: string) =>
    ce.expr([
      'Apply',
      ['Derivative', ['Function', ['Block', [f, 'z', 'tau']], 'z'], 1],
      'z',
    ]);

  it("ζ'(z) is -℘(z)", () => {
    const ce = engine(true);
    expect(derivative(ce, 'WeierstrassZeta').simplify().json).toEqual([
      'Negate',
      ['WeierstrassP', 'z', 'tau'],
    ]);
  });

  it("σ'(z) is ζ(z)σ(z)", () => {
    const ce = engine(true);
    expect(derivative(ce, 'WeierstrassSigma').simplify().json).toEqual([
      'Multiply',
      ['WeierstrassZeta', 'z', 'tau'],
      ['WeierstrassSigma', 'z', 'tau'],
    ]);
  });

  it('the rule does not apply when z is not assumed outside the lattice', () => {
    const ce = engine(false);
    const expr = derivative(ce, 'WeierstrassZeta');
    expect(expr.simplify().json).toEqual(expr.json);
  });

  it('the replacement holds the free z, not the parameter', () => {
    const ce = engine(true);
    const result = derivative(ce, 'WeierstrassZeta').simplify();
    const z = result.subexpressions.find((x) => x.symbol === 'z');
    expect(z?.isSame(ce.symbol('z'))).toBe(true);
  });
});
