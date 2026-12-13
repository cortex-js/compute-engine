// Rubi test-suite baseline benchmark — runs the *current* Compute Engine
// integrator (`Integrate` → `antiderivative()`) over a slice of the Rubi
// test suite and verifies each result by differentiation + seeded numeric
// sampling (same strategy as scripts/fungrim/numeric-check.ts).
//
// Usage (from the repo root):
//   npx tsx scripts/rubi/benchmark.ts \
//       [--suite <path>]                 # default: $RUBI_TESTS or ~/dev/rubi/MathematicaSyntaxTestSuite-master
//       [--chapter "1 Algebraic functions/1.1 Binomial products"]
//       [--shipped | --compare-postprocess | --rubi <section-dir>]
//       [--limit <n>] [--sample <n>] [--seed <n>] [--report <path>]
//
// Per-problem outcomes:
//   solved-correct  — CE returned an antiderivative F and D(F) ≈ integrand
//                     at ≥ MIN_POINTS sample points, no failures
//   solved-wrong    — CE returned an antiderivative, but D(F) ≠ integrand
//   inconclusive    — mixed/insufficient numeric evidence
//   unsolved        — result still contains `Integrate`
//   not-evaluable   — D(F) − f could not be numerically evaluated
//   error           — box/evaluate threw
//
// The report is written incrementally
// (--report + .partial) so a hang is attributable to the last started
// problem. RUBI_SKIP env: comma-separated `<file>#<index>` to skip.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { ComputeEngine } from '../../src/compute-engine.js';
import type { Expression } from '../../src/compute-engine/global-types.js';
import type { Expr as BoxedExpression } from '../../src/compute-engine/rubi/types.js';
import { isNumber } from '../../src/compute-engine/boxed-expression/type-guards.js';

import { loadTests, Problem } from './load-tests.js';
import type { Json } from './wl-parser.js';
import { readCorpusDocs, compileRuleDocs, specialFunctionRules } from './compile.js';
import { RubiDriver } from '../../src/compute-engine/rubi/driver.js';
import { loadIntegrationRules } from '../../src/integration-rules.js';
import { simplifyAntiderivative } from '../../src/identities.js';

// pass tolerance for central-difference verification (h=1e-4: truncation
// ~1e-8 relative, roundoff ~1e-12)
const REL_TOL = 1e-5;
const MIN_POINTS = 3;
// mixed-sign sample points: special-function results (₂F₁ etc.) often
// evaluate only in part of the domain (|z|<1), and negative x reaches it
const X_POINTS = [
  0.31, 0.73, 1.27, 1.83, 2.41, 2.97, 0.52, 1.61, -0.23, -0.41, -0.87,
  -1.31, 0.05, -0.05, 0.11, -0.11, 0.17, -0.17, -2.17, -3.61,
];
// fallback for integrands with an empty real domain: generic complex
// points (off the real axis, away from small-radius branch points)
const COMPLEX_POINTS: { re: number; im: number }[] = [
  { re: 0.37, im: 0.59 },
  { re: -0.43, im: 0.91 },
  { re: 1.21, im: -0.33 },
  { re: 0.83, im: 1.47 },
  { re: -1.57, im: -0.71 },
  { re: 2.23, im: 0.41 },
];
const PARAM_ASSIGNMENTS = 2;
// wall-clock budget for the numeric verification phase of a single problem.
// Each sample point is a subs+N on the (possibly large) result; a degree-20
// ₂F₁/Appell antiderivative can cost seconds per N, and 8 assignments × 20
// points then runs for minutes. The leafCount>10k guard only catches the
// giant results; this caps the slow-but-not-huge tail too. On expiry the
// verdict is taken from the evidence gathered so far (see classifyTimeout).
const VERIFY_BUDGET_MS = 8000;
// Wall-clock budget for ONE numeric sample point (see `complexAt`).
const POINT_TIME_LIMIT_MS = 2000;

const KNOWN_CONSTANTS = new Set([
  'ExponentialE',
  'Pi',
  'ImaginaryUnit',
  'PositiveInfinity',
  'GoldenRatio',
  'EulerGamma',
  'CatalanConstant',
]);

type Outcome =
  | 'solved-correct'
  | 'solved-formal'
  | 'solved-wrong'
  | 'inconclusive'
  | 'unsolved'
  | 'not-evaluable'
  | 'error';

type ProblemResult = {
  comparison?: {
    enabled: ProblemResult;
    calls: Rewrite[];
    changed?: boolean;
  };
  file: string;
  index: number;
  source: string;
  outcome: Outcome;
  /** Finite, nonzero integrand but no resolvable change in the primitive. */
  cancellations?: number;
  decline?: string;
  residual?: string;
  family?: string;
  stoppedBy?: 'steps' | 'timeout';
  result?: string;
  detail?: string;
  ms: number;
  /** --rubi mode: the steps the driver spent (`DriverStats.steps`) and the
   * time the driver call took, before verification. */
  steps?: number;
  intMs?: number;
};

type Rewrite = {
  ms: number;
  nodes: number;
  heads: string[];
  error?: string;
  before?: string;
  after?: string;
  afterNodes?: number;
};

// Retain the expressions only until the end of the pair. Keep traversal
// and serialization out of the measured integration interval.
function comparisonHarness() {
  const off = new ComputeEngine();
  const on = new ComputeEngine();
  const samples: {
    input: Expression;
    output?: Expression;
    error?: string;
    ms: number;
  }[] = [];
  loadIntegrationRules(off);
  loadIntegrationRules(on, {
    postprocess(input) {
      const start = performance.now();
      try {
        const output = simplifyAntiderivative(input);
        samples.push({ input, output, ms: performance.now() - start });
        return output;
      } catch (error) {
        samples.push({ input, ms: performance.now() - start, error: String(error) });
        throw error;
      }
    },
  });
  // Check both paths before sampling. Use a separate variable so the
  // warmup cannot infer a type for a corpus variable.
  for (let i = 0; i < 3; i++) {
    for (const ce of [off, on]) {
      const integral = ce.expr(['Integrate', ['Gamma', ['Rational', 1, 2]], 'warm']);
      const value = integral.evaluate();
      const factor = ce === on ? ce.expr(['Sqrt', 'Pi']) : ce.expr(['Gamma', ['Rational', 1, 2]]);
      if (!value.isSame(ce.function('Multiply', [ce.symbol('warm'), factor])))
        throw Error('Gamma(1/2) postprocessing control failed');
    }
  }
  const coldMs = samples[0].ms;
  function pair(p: Problem, seed: number, i: number): ProblemResult {
    samples.length = 0;
    const outputs: Expression[] = [];
    function run(ce: ComputeEngine) {
      return runProblem(p, seed, { ce }, (result) => outputs.push(result));
    }
    const [first, second] = i % 2 ? [run(on), run(off)] : [run(off), run(on)];
    const [baseline, enabled] = i % 2 ? [second, first] : [first, second];
    const calls = samples.map(({ input, output, ms, error }) => {
      const heads = new Set<string>();
      function visit(e: BoxedExpression): number {
        if (!e.ops) return 1;
        heads.add(e.operator);
        return 1 + e.ops.reduce((sum, op) => sum + visit(op), 0);
      }
      return {
        ms, error, nodes: visit(input), heads: [...heads],
        ...(output && !output.isSame(input) ? {
          before: input.toString(), after: output.toString(), afterNodes: leafCount(output),
        } : {}),
      };
    });
    baseline.comparison = {
      enabled, calls,
      changed: outputs.length === 2
        ? JSON.stringify(outputs[0].json) !== JSON.stringify(outputs[1].json)
        : undefined,
    };
    return baseline;
  }
  return { pair, coldMs, precision: on.precision };
}

function histogram(values: (string | undefined)[]): Record<string, number> {
  const counts: Record<string, number> = Object.create(null);
  for (const key of values)
    if (key !== undefined) counts[key] = (counts[key] ?? 0) + 1;
  return counts;
}

function hasInertReference(x: Json): boolean {
  return Array.isArray(x) &&
    (x[0] === 'Unintegrable' || x[0] === 'CannotIntegrate' ||
      x.some(hasInertReference));
}

// Ignore coefficients and variable names when grouping failed subproblems.
function family(expr: BoxedExpression): string {
  const heads = new Set<string>();
  function visit(x: BoxedExpression): void {
    if (!x.ops) return;
    heads.add(x.operator);
    for (const arg of x.ops) visit(arg);
  }
  visit(expr);
  return [...heads].sort().join('+') || expr.operator;
}

// Deterministic PRNG (mulberry32), same role as scripts/fungrim/sample.ts.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function collectSymbols(expr: Json, out: Set<string>, orders: Set<string>): void {
  if (typeof expr === 'string') {
    if (!KNOWN_CONSTANTS.has(expr)) out.add(expr);
    return;
  }
  if (Array.isArray(expr)) {
    // The two-argument PolyGamma requires an integer order. Sampling a
    // generic real there makes every check of a symbolic order invalid.
    if (expr[0] === 'PolyGamma' && expr.length === 3 && typeof expr[1] === 'string')
      orders.add(expr[1]);
    // skip the operator position for known string heads
    for (let i = 1; i < expr.length; i++) collectSymbols(expr[i], out, orders);
  }
}

function leafCount(e: BoxedExpression): number {
  if (!e.ops) return 1;
  return 1 + e.ops.reduce((s, op) => s + leafCount(op), 0);
}

function containsOperator(expr: BoxedExpression, op: string): boolean {
  if (expr.operator === op) return true;
  if (expr.ops) return expr.ops.some((x) => containsOperator(x, op));
  return false;
}

type C = { re: number; im: number };

function complexAt(
  expr: BoxedExpression,
  x: string,
  value: number | C
): C | null {
  const xv =
    typeof value === 'number' ? value : expr.engine.number(value);
  // Each point runs inside a `withTimeLimit` span and throws
  // CancellationError when a single evaluation runs too long (a slow
  // ₂F₁/Appell point); treat that as an unusable point (null), not a harness
  // error. The span is required: the engine has no ambient time limit (the
  // `ce.timeLimit` property was retired), so an unwrapped N() is unbounded.
  let v: BoxedExpression;
  try {
    v = expr.engine.withTimeLimit(
      { ms: POINT_TIME_LIMIT_MS, label: 'rubi:benchmark:point' },
      () => expr.subs({ [x]: xv as any }).N()
    );
  } catch (e) {
    if (e instanceof Error && e.constructor.name === 'CancellationError')
      return null;
    throw e;
  }
  if (!isNumber(v)) return null;
  const re = v.re;
  const im = v.im;
  if (typeof re !== 'number' || typeof im !== 'number') return null;
  if (!Number.isFinite(re) || !Number.isFinite(im)) return null;
  return { re, im };
}

/** Richardson-extrapolated central difference F′(x) at a (possibly
 * complex) point, differencing along the real axis: combines steps h and
 * h/2 for O(h⁴) truncation — high-order poles like x⁻¹⁰⁰ and degree-20
 * polynomial antiderivatives are far outside plain central-difference
 * accuracy at REL_TOL. */
function dF(
  F: BoxedExpression,
  x: string,
  xv: number | C,
  h: number
): C | 'cancelled' | null {
  const at = (d: number): C | null =>
    complexAt(
      F,
      x,
      typeof xv === 'number' ? xv + d : { re: xv.re + d, im: xv.im }
    );
  const Fp = at(h);
  const Fm = at(-h);
  if (!Fp || !Fm) return null;
  // catastrophic-cancellation guard: when F(x±h) agree to ~9+ digits the
  // difference is double-precision noise (degree-20 expanded polynomial
  // antiderivatives evaluated near a root of the integrand) — no usable
  // derivative signal at this point
  const fMag = Math.max(
    Math.hypot(Fp.re, Fp.im),
    Math.hypot(Fm.re, Fm.im)
  );
  if (Math.hypot(Fp.re - Fm.re, Fp.im - Fm.im) < 1e-9 * fMag)
    return 'cancelled';
  const d1 = { re: (Fp.re - Fm.re) / (2 * h), im: (Fp.im - Fm.im) / (2 * h) };
  const Fp2 = at(h / 2);
  const Fm2 = at(-h / 2);
  if (!Fp2 || !Fm2) return d1;
  const d2 = { re: (Fp2.re - Fm2.re) / h, im: (Fp2.im - Fm2.im) / h };
  return { re: (4 * d2.re - d1.re) / 3, im: (4 * d2.im - d1.im) / 3 };
}

// For xᵐ Γ(n,ax) with a large m, the primitive contains Γ(n+m+1,ax).
// Near zero this term can swallow the entire change in the primitive.
// Probe around the transition ax ≈ m+1, keeping n independent of x.
function gammaMoment(f: BoxedExpression, x: string) {
  if (f.operator !== 'Multiply' || f.ops?.length !== 2) return undefined;
  const power = f.ops.find((op) => op.operator === 'Power');
  const gamma = f.ops.find((op) => op.operator === 'Gamma');
  if (
    power?.op1?.symbol !== x ||
    !isNumber(power.op2) ||
    !power.op2.isInteger ||
    power.op2.re <= 0 ||
    gamma?.ops?.length !== 2 ||
    gamma.ops[0].has(x)
  )
    return undefined;
  const arg = gamma.ops[1];
  if (
    arg.operator !== 'Multiply' ||
    arg.ops?.length !== 2 ||
    !arg.ops.some((op) => op.symbol === x)
  )
    return undefined;
  const a = arg.ops.find((op) => op.symbol !== x);
  if (!a || a.has(x)) return undefined;
  const base = power.op1;
  const order = gamma.ops[0];
  const q = power.op2.re + 1;
  if (!Number.isSafeInteger(q)) return undefined;
  return {
    a,
    q,
    // A lower-order error such as an extra x⁵⁰ can be invisible across
    // the entire scaled grid. Require the exact moment formula as well.
    matches(result: BoxedExpression) {
      const ce = f.engine;
      const shifted = ce.function('Gamma', [order.add(q), arg]);
      const tail = shifted.div(a.pow(q).mul(q));
      const primitive = (factor: BoxedExpression) =>
        factor.mul(base.pow(q)).div(q).sub(tail);
      if (result.isSame(primitive(gamma))) return true;
      // Fungrim also writes Γ(1/2,z) as √π erfc(√z).
      if (!order.isSame(ce.expr(['Rational', 1, 2]))) return false;
      const erfc = ce.function('Erfc', [arg.sqrt()]);
      return result.isSame(primitive(ce.symbol('Pi').sqrt().mul(erfc)));
    },
  };
}

export function runProblem(
  p: Problem,
  seed: number,
  rubi?: { ce: ComputeEngine; driver?: RubiDriver },
  capture?: (result: Expression) => void
): ProblemResult {
  const start = Date.now();
  let steps: number | undefined;
  let intMs: number | undefined;
  let cancellations = 0;
  const done = (
    outcome: Outcome,
    extra: Partial<ProblemResult> = {}
  ): ProblemResult => ({
    file: p.file,
    index: p.index,
    source: p.source,
    outcome,
    ms: Date.now() - start,
    ...(steps !== undefined || capture ? { steps, intMs } : {}),
    ...(cancellations ? { cancellations } : {}),
    ...extra,
  });

  // Fresh engine per problem (avoids cross-problem state) — except in
  // when compiled rules are tied to a shared engine.
  const ce = rubi?.ce ?? new ComputeEngine();

  try {
    const f = ce.expr(p.integrand as any);
    let result: BoxedExpression;
    if (rubi?.driver) {
      const tInt = Date.now();
      rubi.driver.stats.steps = undefined;
      rubi.driver.stats.residual = undefined;
      rubi.driver.stats.stoppedBy = undefined;
      result =
        rubi.driver.int(f, p.variable) ??
        ce.function('Integrate', [f, ce.symbol(p.variable)]);
      intMs = Date.now() - tInt;
      steps = rubi.driver.stats.steps;
    } else {
      const start = performance.now();
      result = ce.expr(['Integrate', p.integrand as any, p.variable]).evaluate();
      intMs = performance.now() - start;
      capture?.(result);
    }

    if (containsOperator(result, 'Integrate')) {
      const stats = rubi?.driver?.stats;
      const residual = stats?.residual;
      return done('unsolved', {
        result: result.toString(),
        decline: hasInertReference(p.antiderivative)
          ? 'inert-reference'
          : stats?.stoppedBy ?? (residual ? 'subproblem' : 'unresolved'),
        residual: residual?.toString(),
        family: family(residual ?? f),
        stoppedBy: stats?.stoppedBy,
      });
    }

    // verification on huge results can grind for minutes — call it
    // inconclusive rather than stalling the harness (numeric
    // central-difference is per-point subs+N, so the budget is generous)
    if (leafCount(result) > 10_000)
      return done('inconclusive', {
        result: result.toString().slice(0, 400),
        detail: 'result too large to verify',
      });

    // Verify: F′(x) ≈ f(x) at sample points via numeric central
    // difference — deliberately NOT symbolic D: the engine's
    // D→simplify pipeline has an unsound x/√(x²) → 1 rewrite (loses
    // sign(x)) that poisons derivative-based checks. (See RUBI.md.)
    const params = new Set<string>();
    const orders = new Set<string>();
    collectSymbols(p.integrand, params, orders);
    params.delete(p.variable);

    const rand = mulberry32(seed ^ hash(`${p.file}#${p.index}`));
    const sampleParameters = () => {
      const assignment: Record<string, number> = {};
      for (const name of params)
        assignment[name] = orders.has(name) ? Math.floor(7 * rand()) : 0.5 + 2.5 * rand();
      return assignment;
    };
    let passes = 0;
    let fails = 0;
    let worst = 0;
    let budgetHit = false;
    const tVerify = Date.now();
    const overBudget = (): boolean => Date.now() - tVerify > VERIFY_BUDGET_MS;
    const failPoints: string[] = [];
    // real-axis samples retained for the region-phase (formal) analysis
    type Sample = { k: number; x: number; lhs: C; rhs: C; err: number };
    const realSamples: Sample[] = [];
    const exprByAssignment = new Map<
      number,
      { Fk: BoxedExpression; fk: BoxedExpression; assignment: Record<string, number> }
    >();
    let assignmentIndex = -1;
    let comparisons = 0;
    const checkPoint = (
      Fk: BoxedExpression,
      fk: BoxedExpression,
      assignment: Record<string, number>,
      xv: number | C,
      scaled = false
    ): void => {
      const mag =
        typeof xv === 'number' ? Math.abs(xv) : Math.hypot(xv.re, xv.im);
      const h = 1e-4 * Math.max(0.01, mag);
      const lhs = dF(Fk, p.variable, xv, h);
      const rhs = complexAt(fk, p.variable, xv);
      if (!rhs || !lhs) return;
      const magnitude = Math.hypot(rhs.re, rhs.im);
      if (lhs === 'cancelled') {
        if (magnitude > 0) cancellations++;
        return;
      }
      // Scaled probes must have relative signal. Two tiny or overflowing
      // values must never count as agreement from the absolute tolerance.
      if (scaled && !(magnitude >= 1)) return;
      const scale = 1 + magnitude + Math.hypot(lhs.re, lhs.im);
      if (scaled && !Number.isFinite(scale)) return;
      comparisons++;
      const err = Math.hypot(lhs.re - rhs.re, lhs.im - rhs.im) / scale;
      worst = Math.max(worst, err);
      if (typeof xv === 'number')
        realSamples.push({ k: assignmentIndex, x: xv, lhs, rhs, err });
      if (err < REL_TOL) passes++;
      else if (err > 1e-3) {
        fails++;
        failPoints.push(
          `x=${JSON.stringify(xv)} ${JSON.stringify(assignment)} dF=${lhs.re.toPrecision(4)}${lhs.im ? '+' + lhs.im.toPrecision(3) + 'i' : ''} f=${rhs.re.toPrecision(4)}${rhs.im ? '+' + rhs.im.toPrecision(3) + 'i' : ''}`
        );
      }
    };

    // run PARAM_ASSIGNMENTS assignments always; keep drawing fresh ones
    // (up to 8) while the sample points haven't hit the domain enough
    // times (restricted-domain integrands like √(−2−bx)·√(2−bx))
    for (let k = 0; k < 8 && fails === 0; k++) {
      if (k >= PARAM_ASSIGNMENTS && passes >= MIN_POINTS) break;
      if (overBudget()) {
        budgetHit = true;
        break;
      }
      const assignment = sampleParameters();
      const Fk = result.subs(assignment);
      const fk = f.subs(assignment);
      assignmentIndex = k;
      exprByAssignment.set(k, { Fk, fk, assignment });
      for (const xv of X_POINTS) {
        checkPoint(Fk, fk, assignment, xv);
        if (passes >= MIN_POINTS && fails === 0 && k >= PARAM_ASSIGNMENTS - 1)
          break;
        // a single slow point (huge ₂F₁ result) can blow the budget mid
        // assignment — stop here and classify on what we have
        if (overBudget()) {
          budgetHit = true;
          break;
        }
      }
    }

    // empty real domain (e.g. √(2−3x)·√(−5+2x)): differentiate along the
    // real axis at generic complex points instead — D(F) = f is an
    // identity of analytic functions, valid off the branch cuts
    if (passes === 0 && fails === 0 && !overBudget()) {
      for (let k = 0; k < PARAM_ASSIGNMENTS && !overBudget(); k++) {
        const assignment = sampleParameters();
        const Fk = result.subs(assignment);
        const fk = f.subs(assignment);
        for (const xv of COMPLEX_POINTS) {
          checkPoint(Fk, fk, assignment, xv);
          if (overBudget()) {
            budgetHit = true;
            break;
          }
        }
      }
      // a lone borderline complex point is weak evidence either way
      if (passes > 0 || fails > 0) {
        if (fails === 0 && passes < MIN_POINTS)
          return done('inconclusive', {
            result: result.toString(),
            detail: `complex-point verification: passes=${passes} worst=${worst.toExponential(2)}`,
          });
      }
    }

    // Retry only if the regular real and complex grids gave no evidence.
    // Reuse both parameter draws and the same time budget. A phase match
    // or a single productive assignment cannot verify a scaled retry.
    const moment =
      comparisons === 0 && cancellations > 0 && !budgetHit && !overBudget()
        ? gammaMoment(f, p.variable)
        : undefined;
    if (moment) {
      let verified = 0;
      for (let k = 0; k < PARAM_ASSIGNMENTS; k++) {
        const pair = exprByAssignment.get(k);
        if (!pair) break;
        const a = moment.a.subs(pair.assignment);
        if (!isNumber(a) || a.im !== 0 || !(a.re > 0)) break;
        const scale = moment.q / a.re;
        if (!Number.isFinite(scale) || scale <= 0) break;
        const before = passes;
        assignmentIndex = k;
        for (const factor of [0.85, 1, 1.15, 1.3]) {
          if (overBudget()) {
            budgetHit = true;
            break;
          }
          const xv = factor * scale;
          if (Number.isFinite(xv) && xv > 0)
            checkPoint(pair.Fk, pair.fk, pair.assignment, xv, true);
        }
        if (passes - before >= MIN_POINTS) verified++;
      }
      if (passes || fails) {
        let outcome: Outcome = 'inconclusive';
        if (fails >= 2) outcome = 'solved-wrong';
        const checkFormula = !fails && verified === PARAM_ASSIGNMENTS;
        if (checkFormula && moment.matches(result))
          outcome = 'solved-correct';
        const reason =
          checkFormula && outcome === 'inconclusive'
            ? 'primitive differs from the moment formula'
            : failPoints.slice(0, 2).join('; ');
        return done(outcome, {
          result: result.toString(),
          detail: `scaled gamma verification: passes=${passes} fails=${fails} worst=${worst.toExponential(2)} ${reason}`.trim(),
        });
      }
    }

    if (fails === 0 && passes >= MIN_POINTS)
      return done('solved-correct', { result: result.toString() });

    // Region-phase formal acceptance. Rubi rule chains compose principal
    // branches; on integrands whose radicands change sign the composed
    // antiderivative can differ from f by a CONSTANT unimodular phase on
    // some regions of the real axis. This is inherent to Rubi itself
    // (verified by composing rules 1.1.1.4#30 → 1.1.2.3#41 literally in
    // mpmath: the principal-branch composition flips sign for x < −7/5
    // and x > 5/2 on 1.1.1.4#104, while the suite's hand-optimized
    // expected form does not — Rubi's own test verification is symbolic,
    // so it never sees this). Accept as 'solved-formal' when:
    //   (1) some region matches exactly (≥ MIN_POINTS passing points), and
    //   (2) every failing point has dF/f UNIMODULAR (pure phase, no
    //       magnitude error) and LOCALLY CONSTANT (same ratio at x ± δ —
    //       rejects smoothly-varying ratios from wrong coefficients).
    // A globally wrong phase (e.g. e^{iπ/4} everywhere — the old #1711
    // bug class) has no passing region and is still solved-wrong.
    if (fails >= 2 && passes >= MIN_POINTS) {
      const ratio = (n: C, d: C): C | null => {
        const m2 = d.re * d.re + d.im * d.im;
        if (m2 < 1e-30) return null;
        return {
          re: (n.re * d.re + n.im * d.im) / m2,
          im: (n.im * d.re - n.re * d.im) / m2,
        };
      };
      let formal = true;
      for (const s of realSamples) {
        if (s.err < REL_TOL) continue;
        const q = ratio(s.lhs, s.rhs);
        if (!q || Math.abs(Math.hypot(q.re, q.im) - 1) > 1e-3) {
          formal = false;
          break;
        }
        // local constancy of the phase at x ± δ (δ small enough to stay
        // within the same region for O(1)-spaced breakpoints; a crossing
        // yields a mismatched ratio → conservative rejection)
        const exprs = exprByAssignment.get(s.k);
        if (!exprs) {
          formal = false;
          break;
        }
        const delta = Math.max(0.02, 0.02 * Math.abs(s.x));
        let confirmed = 0;
        for (const xq of [s.x - delta, s.x + delta]) {
          const h = 1e-4 * Math.max(0.01, Math.abs(xq));
          const lhs = dF(exprs.Fk, p.variable, xq, h);
          const rhs = complexAt(exprs.fk, p.variable, xq);
          if (!lhs || lhs === 'cancelled' || !rhs) continue;
          const q2 = ratio(lhs, rhs);
          if (q2 && Math.hypot(q2.re - q.re, q2.im - q.im) < 2e-3)
            confirmed++;
        }
        if (confirmed === 0) {
          formal = false;
          break;
        }
      }
      if (formal)
        return done('solved-formal', {
          result: result.toString(),
          detail: `region-phase formal match: passes=${passes} phase-fails=${fails}; ${failPoints
            .slice(0, 2)
            .join('; ')}`,
        });
    }

    if (fails >= 2)
      return done('solved-wrong', {
        result: result.toString(),
        detail: `worst rel err ${worst.toExponential(2)}; ${failPoints
          .slice(0, 2)
          .join('; ')}`,
      });
    // Ran out of verification budget before reaching a verdict. With clear
    // evidence (solved-correct / solved-wrong / solved-formal) we returned
    // above; here the evidence is thin, so label it as a timeout rather
    // than 'not-evaluable' (which wrongly implies the integrand could not
    // be sampled at all).
    if (budgetHit && fails < 2)
      return done('inconclusive', {
        result: result.toString().slice(0, 400),
        detail: `verification budget exceeded (${Date.now() - tVerify}ms, passes=${passes} fails=${fails})`,
      });
    if (passes === 0 && fails === 0)
      return done('not-evaluable', {
        result: result.toString().slice(0, 300),
      });
    return done('inconclusive', {
      result: result.toString(),
      detail: `passes=${passes} fails=${fails} worst=${worst.toExponential(2)}`,
    });
  } catch (e) {
    return done('error', { detail: String(e) });
  }
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function main(): void {
  const argv = process.argv;
  let suite =
    process.env.RUBI_TESTS ??
    path.join(os.homedir(), 'dev/rubi/MathematicaSyntaxTestSuite-master');
  let chapter = '1 Algebraic functions';
  let limit = Infinity;
  let sample = 0;
  let seed = 42;
  let reportPath = 'scripts/rubi/baseline-report.json';
  let rubiRules: string | null = null;
  let shipped = false;
  let compare = false;
  let only = '';
  let keysFile = '';
  for (let i = 2; i < argv.length; i++) {
    switch (argv[i]) {
      case '--compare-postprocess':
        compare = true;
        break;
      case '--shipped':
        shipped = true;
        break;
      case '--rubi':
        rubiRules = argv[++i];
        break;
      case '--only':
        only = argv[++i];
        break;
      case '--keys':
        // file with one `<file>#<index>` key per line — re-validate an
        // explicit set of problems (e.g. a cluster from a prior report)
        keysFile = argv[++i];
        break;
      case '--suite':
        suite = argv[++i];
        break;
      case '--chapter':
        chapter = argv[++i];
        break;
      case '--limit':
        limit = parseInt(argv[++i]);
        break;
      case '--sample':
        sample = parseInt(argv[++i]);
        break;
      case '--seed':
        seed = parseInt(argv[++i]);
        break;
      case '--report':
        reportPath = argv[++i];
        break;
      default:
        console.error(`unknown option ${argv[i]}`);
        process.exit(2);
    }
  }

  if (Number(compare) + Number(shipped) + Number(rubiRules !== null) > 1)
    throw Error('Choose one of --shipped, --compare-postprocess or --rubi');
  const { problems, errors } = loadTests(suite, chapter);
  console.log(
    `loaded ${problems.length} problems from "${chapter}" (${errors.length} parse errors)`
  );
  if (errors.length > 0)
    console.log(
      `  first parse errors: ${errors
        .slice(0, 3)
        .map((e) => `${e.file}:${e.line} ${e.error}`)
        .join('; ')}`
    );

  let slice = problems;
  if (only) slice = slice.filter((p) => p.source.includes(only));
  if (keysFile) {
    const wanted = new Set(
      fs
        .readFileSync(keysFile, 'utf8')
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
    );
    slice = slice.filter((p) => wanted.has(`${p.file}#${p.index}`));
    console.log(`--keys: matched ${slice.length}/${wanted.size} keys`);
  }
  if (sample > 0) {
    // deterministic sample spread over the whole chapter
    const rand = mulberry32(seed);
    slice = [...problems]
      .map((p) => ({ p, k: rand() }))
      .sort((a, b) => a.k - b.k)
      .slice(0, sample)
      .map((x) => x.p)
      .sort((a, b) =>
        a.file === b.file ? a.index - b.index : a.file < b.file ? -1 : 1
      );
  }
  if (slice.length > limit) slice = slice.slice(0, limit);

  const skip = new Set(
    (process.env.RUBI_SKIP ?? '').split(',').filter(Boolean)
  );

  // --rubi <corpus-section-dir>: use the compiled Rubi rule driver on a
  // shared engine instead of the built-in integrator.
  let rubi: { ce: ComputeEngine; driver?: RubiDriver } | undefined;
  if (shipped) {
    // The public evaluator also tries native integration when Rubi
    // returns an incomplete primitive. A direct driver call omits that step.
    const ce = new ComputeEngine();
    const report = loadIntegrationRules(ce);
    console.log(`shipped: ${report.ruleCount} rules (${report.skipped} skips)`);
    rubi = { ce };
  } else if (rubiRules !== null) {
    const ce = new ComputeEngine();
    const t0 = Date.now();
    // The trig/exponential/hyperbolic chapters are NOT self-contained: their
    // reduction chains bottom out in algebraic base-case integrals that live
    // in Chapter 1 — e.g. ∫1/(a+b·sin) does a tangent-half-angle substitution
    // to ∫1/(a+2b·x+a·x²), an algebraic quadratic-rational integral closed by
    // Chapter-1 rules 1082/1083/217. Loading a higher chapter WITHOUT its
    // Chapter-1 foundation strands every such residual as an inert Integrate.
    // The shipped `loadIntegrationRules` bundles this foundation (Chapters 1,
    // 2, 3, 5, 6, 7, §4.1/§4.3/§4.5, §8.8 + the target section); mirror it here
    // so the benchmark measures the integrator with the shipped rule set — see
    // scripts/rubi/bundle-corpus.ts for the authoritative list. Chapter 3
    // (logarithms) is in the foundation because Chapter-2 §2.2 reduces
    // ∫(c+dx)^m·F^{gx}/(a+b·F^{gx}) into a Chapter-3 log/PolyLog integral, and
    // §8.8 (polylogarithm) terminates that telescope (∫x^m·PolyLog[n,·] →
    // PolyLog[n+1]). Selected §8.1–8.6 rules and §8.8 ship from
    // Chapter 8. The Chapter-4 §4.1 Sine / §4.3 Tangent / §4.5 Secant
    // sections are bundled (RUBI.md §5 Phases R4/R10/R12): the inverse-trig
    // `Subst` reductions (5.1.2#1 etc.) bottom out in `∫(a+b·x)^n·Cot[x]`-type
    // poly×trig sub-integrals that §4.3 Tangent closes to Log/PolyLog, so
    // omitting them here undercounts ch5/ch7 (RUBI.md §5 Phase R22). Foundation
    // dirs are prepended (higher rule priority, matching Rubi's global rule
    // order where the algebraic rules precede the trig rules) and de-duplicated
    // against the target so pointing `--rubi` at a foundation chapter is a
    // no-op. (These three ch4 entries only take effect when `corpusRoot` =
    // the corpus root, i.e. for a CHAPTER-dir `--rubi` target such as ch5/ch7.
    // A ch4-SUBSECTION target like `4 Trig functions/4.1 Sine` has
    // `corpusRoot` = the `4 Trig functions` dir, so every foundation path is
    // looked up under it, fails `existsSync`, and the section runs with no
    // foundation — a pre-existing quirk; the shipped `loadIntegrationRules`
    // score for 4.1 Sine is 107 regardless.)
    const corpusRoot = path.dirname(rubiRules);
    const foundationDirs = (
      process.env.RUBI_NO_FOUNDATION !== undefined
        ? []
        : [
            '1 Algebraic functions',
            '2 Exponentials',
            '3 Logarithms',
            '4 Trig functions/4.1 Sine',
            '4 Trig functions/4.3 Tangent',
            '4 Trig functions/4.5 Secant',
            '5 Inverse trig functions',
            '6 Hyperbolic functions',
            '7 Inverse hyperbolic functions',
            '8 Special functions/8.8 Polylogarithm function.json',
          ]
    )
      .map((d) => path.join(corpusRoot, d))
      .filter(
        (d) =>
          fs.existsSync(d) &&
          path.resolve(d) !== path.resolve(rubiRules) &&
          !path.resolve(rubiRules).startsWith(path.resolve(d) + path.sep)
      );
    const docs = [
      ...foundationDirs.flatMap((d) =>
        fs.statSync(d).isDirectory()
          ? readCorpusDocs(d)
          : [JSON.parse(fs.readFileSync(d, 'utf8'))]
      ),
      ...(foundationDirs.length > 0 &&
        path.basename(rubiRules) !== '8 Special functions' &&
        fs.existsSync(path.join(corpusRoot, '8 Special functions/8.1 Error functions.json'))
        ? specialFunctionRules(corpusRoot)
        : []),
      ...readCorpusDocs(rubiRules),
    ];
    const { rules, skipped } = compileRuleDocs(ce, docs);
    console.log(
      `rubi: compiled ${rules.length} rules (${skipped.length} skips) in ${Date.now() - t0}ms` +
        (foundationDirs.length
          ? ` [+foundation: ${foundationDirs.map((d) => path.basename(d)).join(', ')}]`
          : '')
    );
    if (skipped.length > 0)
      console.log(
        `  compile skips: ${skipped
          .slice(0, 5)
          .map((s) => `${s.id}: ${s.reason}`)
          .join('; ')}`
      );
    rubi = {
      ce,
      // Keep the historical 30 s guard for comparisons with older runs.
      driver: new RubiDriver(ce, rules, { timeLimitMs: 30_000, collectResidual: true }),
    };
  }

  const results: ProblemResult[] = [];
  const counts: Record<Outcome, number> = {
    'solved-correct': 0,
    'solved-formal': 0,
    'solved-wrong': 0,
    inconclusive: 0,
    unsolved: 0,
    'not-evaluable': 0,
    error: 0,
  };

  const partialPath = reportPath + '.partial';
  const comparison = compare ? comparisonHarness() : undefined;
  for (let i = 0; i < slice.length; i++) {
    const p = slice[i];
    const key = `${p.file}#${p.index}`;
    if (skip.has(key)) continue;
    // incremental progress marker — identifies the hanging problem if any
    fs.writeFileSync(partialPath, JSON.stringify({ at: key, i, results }));
    const r = comparison?.pair(p, seed, i) ?? runProblem(p, seed, rubi);
    results.push(r);
    counts[r.outcome]++;
    if ((i + 1) % 50 === 0)
      console.log(
        `  ${i + 1}/${slice.length}  correct=${counts['solved-correct']} wrong=${counts['solved-wrong']} unsolved=${counts.unsolved}`
      );
  }

  const summary = {
    suite,
    rules: shipped || compare ? 'shipped' : rubiRules ?? 'native',
    ...(comparison ? {
      node: process.version, precision: comparison.precision,
      coldMs: comparison.coldMs, parsed: problems.length, parseErrors: errors.length,
      enabled: histogram(results.map((r) => r.comparison?.enabled.outcome)),
      changed: results.filter((r) => r.comparison?.changed).length,
    } : {}),
    chapter,
    seed,
    total: slice.length,
    counts,
    declines: histogram(results.map((r) => r.decline)),
    families: histogram(results.map((r) => r.family)),
    solvedCorrectRate:
      slice.length > 0
        ? (counts['solved-correct'] / slice.length).toFixed(4)
        : 'n/a',
    // strict + region-phase formal (Rubi-parity rate: Rubi-in-Mathematica
    // itself produces the region-phase forms; see runProblem)
    solvedRate:
      slice.length > 0
        ? (
            (counts['solved-correct'] + counts['solved-formal']) /
            slice.length
          ).toFixed(4)
        : 'n/a',
  };
  fs.writeFileSync(
    reportPath,
    JSON.stringify({ summary, results }, null, 2)
  );
  if (fs.existsSync(partialPath)) fs.unlinkSync(partialPath);

  console.log('\n=== Baseline summary ===');
  for (const [k, v] of Object.entries(counts))
    console.log(`  ${k.padEnd(16)} ${v}`);
  console.log(`  total            ${slice.length}`);
  console.log(`report: ${reportPath}`);
}

if (/^benchmark\.(ts|js)$/.test(path.basename(process.argv[1] ?? ''))) main();
