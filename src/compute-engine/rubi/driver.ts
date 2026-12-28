// Minimal Rubi `Int` driver (Phase R1, docs/rubi/RUBI.md §4B): a
// fixed-point rewriter over the compiled rule set, completely separate
// from CE's simplify() pipeline (Rubi rules recurse by construction —
// see the ARCHITECTURE.md recursion constraints).
//
// Dispatch is priority-ordered (= Rubi's rule order). A small structural
// prelude handles the linearity scaffolding Rubi keeps in its
// miscellaneous chapters: constants, constant multiples, and term-wise
// sums. Recursion is bounded by depth and by the engine deadline; failed
// subproblems stay as inert `Integrate` expressions.

import type {
  IComputeEngine as ComputeEngine,
  RuleSteps,
} from '../global-types.js';
import type { Expr as Expression } from './types.js';
import { replayIntRecords } from './explain-trace.js';

import { foldZeroProducts } from '../boxed-expression/maybe-zero.js';
import { matchAll } from './match.js';
import {
  checkDeadline,
  throwIfCallerCancellation,
} from '../../common/interruptible.js';
import type { CompiledRule } from './compile.js';
import {
  build,
  evalCondition,
  findFailingConjunct,
  installCaches,
  getActiveCaches,
  polyCoeffsX,
  polyLogProduct,
  polygammaIntegral,
  affineErrorSquare,
  exponentialIntegralProduct,
  lambertIntegral,
  logSineSquare,
  rationalFnQ,
  zeroQ,
  hasActiveTrig,
  deactivateTrig,
  unifyInertTrig,
  standaloneCosineShift,
  activateTrig,
  cofunctionShift,
  reciprocalToPower,
  containsHyperbolic,
  expandHyperbolicToExp,
  containsInertSinCos,
  containsInertTrig,
  inverseSquareTrigFactor,
  expandTrigToExp,
  expandRationalOverLinears,
  expandRationalOverComplexLinears,
  polyDegreeX,
  sinCosArgNonlinearExpandableQ,
  numericallyEvaluable,
  foldLnExponentialE,
  functionOfExponentialSubstitution,
  rationalNormalFormX,
  sinhCoshArgsPolynomialQ,
  hasSingleAngleTrigRationalCandidate,
  singleAngleExponentialPieces,
  hasSingleAngleHyperbolicRationalCandidate,
  singleAngleHyperbolicExponentialPieces,
  polyTrigProductPieces,
  mixedParityRadicalPieces,
  hasMixedParityRadicalCandidate,
  algebraicHyperbolicSubstitutions,
  hasAlgebraicHyperbolicCandidate,
  hyperbolicRationalFactoredForm,
  hasHyperbolicRationalCandidate,
  hasNestedRadicalCandidate,
  fractionalPowerOfLinearSubstitution,
  eulerQuadraticSubstitution,
  conjugateRadicalRationalization,
  factoredRationalPresentation,
  RuleFail,
  Ctx,
  Hooks,
} from './rubi-utils.js';
import { isNumber } from '../boxed-expression/type-guards.js';
import { simplifyTrig } from '../symbolic/simplify-trig.js';
import { toTimesPower, recanonicalize } from './normal-form.js';
import { principalBranchPowers } from './principal-powers.js';
import {
  logarithmicSubstitution,
  polynomialExponentialTrig,
} from './substitution-integrals.js';

const MAX_DEPTH = 40;

/**
 * The step budget of one top-level `int()` call, and of the two bounded
 * sub-searches inside it (the native rational fallback and the clean-up
 * simplification of an expansion result). A step is one `checkDeadline`
 * call on the engine frame: one `intRec` entry, one rule tried, 1024 steps
 * of the rule matcher, and the checkpoints of the engine code a rule calls.
 *
 * A step budget, not a wall-clock budget, decides when the search gives up,
 * so the same integrand gives the same answer on a fast machine, a slow one
 * and a loaded one. The wall-clock limit (`timeLimitMs`) stays only as a
 * guard against a hang in code that does not count steps.
 */
//
// Calibrated with the Rubi benchmark (`scripts/rubi/benchmark.ts`, which
// reports the steps of each problem) on seeded samples of chapters 1 to 7:
// the most steps a solved integral took was about 130,000 (p99 66,000). The
// two sub-budgets are about what their former 5 s slices allowed.
export const RUBI_STEP_BUDGET = 300_000;
const NATIVE_FALLBACK_STEP_BUDGET = 100_000;
const CLEAN_EXPANSION_STEP_BUDGET = 100_000;
/**
 * The default wall-clock guard of one top-level `int()` call, in ms. The step
 * budget allows about 10 to 15 s of work on an idle machine (about 20 to 30
 * steps per millisecond), so the guard is about 8 times above that: the step
 * budget, not the clock, decides the result on a machine up to about 8 times
 * slower or more loaded. A real hang in code that does not count steps blocks
 * for up to this time before the integral is given up.
 */
export const DEFAULT_TIME_LIMIT_MS = 120_000;
/**
 * The wall-clock guard of each sub-search is the per-call guard
 * (`timeLimitMs`) divided by this number: 20 s for the default 120 s. Only code
 * that counts few steps (a polynomial GCD on big coefficients) reaches it.
 *
 * The guard is a fraction of `timeLimitMs`, not a fixed time, so a caller
 * that raises the per-call guard for a slow or loaded machine raises the
 * guards of the sub-searches too. With a fixed sub-search guard, a loaded
 * machine can stop a sub-search that its step budget allows, and the answer
 * then depends on the load.
 */
const SUB_SEARCH_HANG_DIVISOR = 6;

// RUBI_DEBUG_FLOAT: report the first rule whose result contains an inexact
// machine-float literal while its integrand was float-free (i.e. the rule
// that INTRODUCES the float, not one that propagates it).
const DEBUG_FLOAT = process.env.RUBI_DEBUG_FLOAT !== undefined;
// RUBI_DEBUG_FIRE=<id-substring>: print integrand/bindings/result of every
// firing of rules whose id contains the substring.
const DEBUG_FIRE = process.env.RUBI_DEBUG_FIRE;
// RUBI_NO_NATIVE_RATIONAL: disable the engine-native rational-function
// fallback (see int()) — for measuring the Rubi rules in isolation.
const NO_NATIVE_RATIONAL = process.env.RUBI_NO_NATIVE_RATIONAL !== undefined;
// RUBI_NO_SKELETON: disable the second-level integrand-skeleton dispatch
// screen (the root-operator candidate buckets + `requiredHeads` feature
// filter), falling back to a linear scan of every rule with only the
// root-operator prescreen. The two paths MUST produce identical results
// (the screen only drops rules that provably cannot match); this switch
// exists to A/B that equivalence and to measure the screen's speedup.
const NO_SKELETON = process.env.RUBI_NO_SKELETON !== undefined;
// RUBI_NO_RECIP: disable the csc/sec → sin^-1/cos^-1 reciprocal normalization
// (for A/B measuring its effect on the benchmark).
const NO_RECIP = process.env.RUBI_NO_RECIP !== undefined;
// RUBI_NO_COFN: disable the sec→csc[+π/2] / cot→-tan[+π/2] cofunction
// deactivation shift (A/B measuring its effect on the 4.5/4.3 benchmarks).
const NO_COFN = process.env.RUBI_NO_COFN !== undefined;
// RUBI_NO_SICI: disable the R15 rational×sin/cos(linear) → Si/Ci
// partial-fraction fallback (A/B measuring its effect on the 4.1 benchmark).
const NO_SICI = process.env.RUBI_NO_SICI !== undefined;
// RUBI_NO_SICI_COMPLEX: disable only the R18 quadratic extension of the Si/Ci
// fallback (irreducible-quadratic denominators split over complex-conjugate
// linear roots), keeping the R15 all-linear path. A/B measures the quadratic
// extension's effect on the 4.1.11 benchmark.
const NO_SICI_COMPLEX = process.env.RUBI_NO_SICI_COMPLEX !== undefined;
// RUBI_NO_TRIGSQ: disable the R16 poly×csc(u)²/sec(u)² integration-by-parts
// fallback (A/B measuring its effect on the 4.1.10 benchmark).
const NO_TRIGSQ = process.env.RUBI_NO_TRIGSQ !== undefined;
// RUBI_NO_TRIGEXP: disable the R17 single-angle trig-rational → single-
// exponential normalization fallback (A/B measuring its effect on 4.1.10).
const NO_TRIGEXP = process.env.RUBI_NO_TRIGEXP !== undefined;
// RUBI_NO_TRIGSUB: disable the R22 subproblem trig-bridge (engage the inert-trig
// bridge for a subproblem that introduces ACTIVE trig into a non-trig top-level
// integrand — the inverse-trig `Subst[∫f(x)·Cot[x],…]` reductions). A/B measures
// its effect on the ch5/ch7 (d+e·x²)^p·(a+b·arcsin/arccos)^n families.
const NO_TRIGSUB = process.env.RUBI_NO_TRIGSUB !== undefined;
// RUBI_NO_R26: disable the R26B rational-normal-form step inside the hyperbolic
// function-of-exponential fallback (the `t = e^v` substitution's nested
// `1/(x·(a+b/2·(x−1/x)))` shape → flat `N/D` of expanded x-polynomials, so the
// additive-denominator reciprocals `1/(a+b·sinh/cosh/tanh/…)` with SYMBOLIC
// coefficients close via the 1.2.1.1 rational rules). A/B measures its ch6 effect.
const NO_R26 = process.env.RUBI_NO_R26 !== undefined;
// RUBI_NO_R27: disable the R27 poly×same-angle-trig-product reduction fallback
// (`∫P(x)·Sin[u]^m·Cos[u]^k` with u linear → circularTrigReduce to a multiple-
// angle sum, distribute P, route each `∫P·sin/cos(j·u)` piece through R15/by-
// parts). Closes the inverse-sine reciprocal family (5.1.2 #11 / 5.1.4 #45
// Subst inner integral `∫xⁿ·sinᵐ·cosᵏ`, n=−1) that R15's single-sin/cos and
// R16's csc²/sec² gates both decline. A/B measures its ch5/ch7 effect.
const NO_R27 = process.env.RUBI_NO_R27 !== undefined;
// RUBI_NO_R28: disable the R28a mixed-parity polynomial-numerator linearity
// split (`∫P(x)·x^m·(a+b·xⁿ)^p` with a mixed-parity numerator → distribute into
// monomials, integrate each `xʲ·(a+b·xⁿ)^p` piece via the bundled binomial
// rules, sum). Supplies Rubi rule 2424 (bundled 1.1.3.7 #37 / 1.1.3.8 #17),
// whose residue-class regrouping RHS uses non-functional Sum/Coeff/Expon
// operators and never fires in CE. A/B measures its 1.1.3 effect.
const NO_R28 = process.env.RUBI_NO_R28 !== undefined;
// RUBI_NO_R29: disable the R29 algebraic-in-hyperbolic substitution fallback
// (an integrand algebraic in one hyperbolic family with a common linear
// argument `v` → substitute `u = Sinh/Cosh/Tanh[v]`, integrate the resulting
// `∫R(u,√(a+b·u²)) du` algebraic subproblem via the bundled 1.1.2 quadratic-
// radical rules, back-substitute). Reaches shapes the exp-substitution
// fallback strands because they are not rational functions of `e^v`. A/B
// measures its ch6 effect.
const NO_R29 = process.env.RUBI_NO_R29 !== undefined;
// RUBI_NO_R30: disable the R30 rational-in-hyperbolic factored-denominator
// fallback (a RATIONAL hyperbolic of a common linear argument → `t = e^v`
// substitution → keep the `x^m·(x²+1)^p·(x²−1)^q·S(x)` denominator FACTORED so
// the bundled partial-fraction rules close it, rather than let the normal-form
// retry expand it into a single high-degree polynomial no rule factors). A/B
// measures its ch6 effect; inert off ch6 (the `containsHyperbolic` pre-filter).
const NO_R30 = process.env.RUBI_NO_R30 !== undefined;
// RUBI_NO_R8: disable the R8 poly×single-angle-hyperbolic → single-exponential
// PolyLog fallback (the real-exponential analog of R17: `∫P(x)·R(hyp(w))` with P
// a nontrivial polynomial in x and an additive `(a+b·hyp)`-type denominator →
// rewrite each hyperbolic via y = E^{w}, linear-factor partial fraction, route
// each `∫P(x)·E^{k·w}/(a+b·E^{w})^s` piece through the §2.2/§8.8 PolyLog telescope).
// Placed LAST among the hyperbolic fallbacks (after R30/exp-sub/R29 decline). A/B
// measures its ch6 effect; inert off ch6 (the `containsHyperbolic` pre-filter).
const NO_R8 = process.env.RUBI_NO_R8 !== undefined;
// RUBI_NO_R31: disable the R31 nested-radical substitution fallback (a nested
// radical — a fractional power whose argument contains another fractional power
// of a LINEAR base, `√(x+√(x+1))/x²` — or the two-radical conjugate shape
// `(√(x+1)+√(1−x))⁻²`). Lever A iteratively substitutes `u = (a+b·x)^(1/k)` at
// the innermost linear radical (keeping the produced rational's denominator
// FACTORED for the bundled partial-fraction rules, the R26B lesson); Lever B
// conjugate-rationalizes the sum-of-two-radicals power. Fail-closed with a
// domain-aware D-check. A/B measures its Bondarenko effect; structurally inert
// off-family (the tight `hasNestedRadicalCandidate` pre-filter).
const NO_R31 = process.env.RUBI_NO_R31 !== undefined;
// RUBI_NO_R32: disable the R32 Euler-substitution lever ("Lever C") for
// √(quadratic)-nested radicals (a `√B` whose base contains a `√(a·x²+b·x+c)`,
// `√(x+√(x²+1))`, Bondarenko #9). Lever C substitutes `t = √a·x + √Q` (Euler I,
// a>0), rationalizing `√Q` and collapsing the outer radical to a √-of-linear the
// existing Lever A then removes; it runs SECOND (after Lever A) in each iteration
// of the nested-radical fallback loop. Under `RUBI_NO_R32=1` the pre-filter also
// stops admitting the Euler-nested shape (clean A/B); structurally inert
// off-family. A/B measures its Bondarenko effect.
const NO_R32 = process.env.RUBI_NO_R32 !== undefined;
// RUBI_NO_PRINCIPAL_POWERS: keep the powers next to an incomplete gamma or a
// hypergeometric function as the rules write them (see `principalBranchPowers`),
// to measure the effect of the rewrite on the benchmark.
const NO_PRINCIPAL_POWERS = process.env.RUBI_NO_PRINCIPAL_POWERS !== undefined;
function hasInexactFloat(e: Expression): boolean {
  if (e.isNumberLiteral) return (e as any).isExact === false;
  return e.ops?.some(hasInexactFloat) ?? false;
}

function containsIntegrate(e: Expression): boolean {
  if (e.operator === 'Integrate') return true;
  return e.ops?.some(containsIntegrate) ?? false;
}

/** Why the expression tree is not a valid antiderivative, or null when no
 * such reason is found. Two kinds of node make a result invalid:
 * - an `Error` node: a rule RHS failed to build a well-formed call (for
 *   example a Chapter-1 `Apart` whose variable argument was lost on a trig
 *   subexpression);
 * - a division by an exact 0 or by a product `0·a`: `Divide(u, 0)` (u not a
 *   number), `0^n` with a symbolic n < 0, or the non-finite number (`ComplexInfinity`, `NaN`,
 *   `±∞`) that canonical boxing folds a numeric division by 0 to. A rule
 *   whose condition admits a parameter value that makes one of its divisors
 *   0 builds such a term: rule 1.2.1.3 #48 requires m + 2p + 3 = 0 and
 *   divides by 2(p + 1), so for ∫(−b − c·x)/(x·(a + b·x + c·x²)) dx
 *   (m = p = −1) it builds `b/0`. No rule RHS of the corpus contains an
 *   infinity, so a non-finite number is always such a fold.
 * The driver rejects a rule result for which this returns a reason (see the
 * reject site in intUncached), and the loader's integration provider
 * rejects a final result. */
export function invalidResultReason(e: Expression): string | null {
  if (e.isNumberLiteral)
    return e.isNaN === true || e.isFinite === false
      ? 'result divides by 0'
      : null;
  if (e.operator === 'Error') return 'result contains Error';
  const ops = e.ops;
  if (!ops) return null;
  const isZero = (x: Expression) => foldZeroProducts(x).isSame(0);
  if (e.operator === 'Divide' && isZero(ops[1])) return 'result divides by 0';
  if (e.operator === 'Power' && ops[1].isNegative === true && isZero(ops[0]))
    return 'result divides by 0';
  for (const op of ops) {
    const reason = invalidResultReason(op);
    if (reason !== null) return reason;
  }
  return null;
}

/** All operator heads appearing in the (function nodes of the) expression
 * tree — the integrand's "skeleton" feature set. Backs the second-level
 * dispatch screen: a rule whose compiled `requiredHeads` are not all present
 * here provably cannot match, so it is skipped without pattern-matching (see
 * `compile.ts` `requiredHeads` for the soundness argument). Cheap: one walk
 * per top-level integrand shape, reused across the whole rule scan. */
function collectHeads(e: Expression, out: Set<string>): void {
  if (!e.ops) return;
  out.add(e.operator);
  for (const op of e.ops) collectHeads(op, out);
}

/** Bottom-up application of the engine's trig simplifier — folds the
 * `sin(θ+π/2) → cos(θ)` cofunction shifts the cosine→sine normalization
 * introduces (and other sound trig identities) so results read cleanly. */
function cleanTrig(ce: ComputeEngine, e: Expression): Expression {
  if (!e.ops || e.ops.length === 0) return e;
  const newOps = e.ops.map((o) => cleanTrig(ce, o));
  const node = newOps.every((o, i) => o === e.ops![i])
    ? e
    : ce.function(e.operator, newOps);
  const step = simplifyTrig(node as any);
  return (step?.value as Expression) ?? node;
}

/**
 * One recorded integration step, captured by the driver only when a `records`
 * accumulator is threaded through `int()` (i.e. under `explain('Integrate')`).
 *
 * - `node` is an inert `Integrate(g, x)` in the driver's INTERNAL
 *   (deactivated / Times-Power normal-form) representation — the placeholder
 *   that this step replaces in the evolving replay state. It is built from the
 *   integrand as it ENTERS `intRec`, so it matches the placeholder the parent
 *   step wrote into its own `replacement`.
 * - `replacement` is what takes its place: a template that itself contains
 *   inert sub-`Integrate` placeholders (structural / rule steps), or a final
 *   sub-result for opaque steps. `null` means "patch me later" (the template
 *   build failed and the real result is filled in on success).
 * - `because` is the step id (a `rubi:<rule-id>` or an `integrate.*` phase id).
 */
export type IntStepRecord = {
  node: Expression;
  replacement: Expression | null;
  because: string;
};

export type DriverStats = {
  calls: number;
  ruleFirings: Record<string, number>;
  preludeFirings: number;
  failures: number;
  /** match attempts that passed the matcher but failed later, with stage */
  trace: { id: string; stage: string; depth: number }[];
  /** The steps the last top-level `int()` call spent (see
   * `RUBI_STEP_BUDGET`). */
  steps?: number;
  /** The labels of the spans whose wall-clock guard stopped work in the last
   * top-level `int()` call: `rubi:integrate` (the whole call),
   * `rubi:native-fallback` or `rubi:clean-expansion` (a sub-search). Empty
   * when only step budgets decided. A wall-clock stop makes the answer
   * depend on the speed and the load of the machine, so a non-empty list
   * marks an answer that another machine can give differently. */
  hangs?: string[];
  /** The last proper subproblem that returned no result, for corpus triage. */
  residual?: Expression;
  stoppedBy?: 'steps' | 'timeout';
};

/** Decide whether a caught error at a Rubi span (labelled `localLabel`) is a
 * cancellation Rubi may swallow and degrade gracefully — because the deadline
 * that fired belongs to Rubi's own bounded work window — versus an enclosing
 * caller's deadline (e.g. a user `withTimeLimit({label:'caller'})`), which
 * Rubi must NOT eat and must rethrow past.
 *
 * `e` is name-checked, not `instanceof CancellationError` (cross-bundle-safe),
 * so `attribution` is read via a safe cast. Swallow iff:
 * - the attribution is the local span label — Rubi's own sub-budget fired; or
 * - the attribution is undefined — unattributed numeric-deadline sites inside
 *   Rubi's work (and pre-attribution error paths) are Rubi's own.
 * Any other defined attribution means a caller's span owns it → rethrow.
 *
 * Exported for unit testing (the decision table is tested deterministically
 * in rubi-utils.test.ts rather than via timer races). */
export function isRubiOwnedCancellation(
  e: unknown,
  localLabel: string
): boolean {
  if (!(e instanceof Error && e.name === 'CancellationError')) return false;
  const attribution = (e as { attribution?: string }).attribution;
  if (attribution === undefined) return true;
  if (attribution === localLabel) return true;
  return false;
}

export class RubiDriver {
  private readonly memo = new Map<string, Expression | null>();
  // Re-entry guard for the native rational fallback: it integrates via
  // `ce.Integrate.evaluate()`, which (when the integration provider is the
  // loader's driver) calls back into this driver — without this flag a rational
  // the rules can't close would re-enter the fallback until the deadline.
  private inNativeFallback = false;
  // In-flight `int()` depth. Any `int()` entered while this is > 0 is a
  // re-entrant call (via an `.evaluate()` seam — the native fallback, a
  // With-binding, a `Subst` — reaching the provider) and must inherit the
  // outer call's deadline and memo instead of resetting them (see `int()`).
  private activeCalls = 0;
  // Set once per top-level int() call: true iff the integrand contains an
  // active trig head. When false, the trig bridge in intRec is never entered,
  // so trig-free (algebraic) integrands behave exactly as before — the
  // zero-regression gate. Sound because no algebraic rule emits trig, so a
  // trig-free integrand stays trig-free through the whole recursion.
  private trigActive = false;
  // Step-trace accumulator for `explain('Integrate')`. `undefined` on every
  // ordinary (untraced) call — every recording site is guarded by it, so a
  // non-tracing integration has ZERO overhead and behaves exactly as before.
  private records: IntStepRecord[] | undefined = undefined;
  // Nesting counter: while > 0, recording is suppressed. The opaque fallbacks
  // (native-rational, hyperbolic→exp, by-parts, Si/Ci, …) bump it around their
  // internal `intRec` recursion so each surfaces as a SINGLE step rather than
  // exposing its (unmodeled) internals.
  private suppressRecording = 0;
  // Set while building a display-only rule template (via `build` with an
  // `int: () => null` hook). A `Subst` template can `.evaluate()` an inert
  // `Integrate`, which re-enters the provider → this driver; the flag makes
  // that re-entrant `int()` bail immediately so it cannot clobber the outer
  // call's deadline/memo.
  private templateBuilding = false;
  // The result of the last top-level `int()` call when `principalBranchPowers`
  // changed it, or null. `replayTrace` shows it as the last step.
  private principalPowersResult: Expression | null = null;
  readonly stats: DriverStats = {
    calls: 0,
    ruleFirings: {},
    preludeFirings: 0,
    failures: 0,
    trace: [],
  };

  constructor(
    private readonly ce: ComputeEngine,
    private readonly rules: CompiledRule[],
    private readonly options: {
      timeLimitMs?: number;
      /** The step budget of one top-level call (default
       * `RUBI_STEP_BUDGET`). */
      stepBudget?: number;
      trace?: boolean;
      collectResidual?: boolean;
      /** @internal Force the legacy full-scan dispatch (root-operator
       * prescreen only), bypassing the skeleton screen. Overrides the
       * `RUBI_NO_SKELETON` env default. For the A/B equivalence harness. */
      noSkeleton?: boolean;
    } = {}
  ) {}

  // Per-root-operator candidate lists: the rules whose root-operator prescreen
  // admits an integrand with that operator (rootOp === op, plus the wildcard
  // rootOp === null rules that can match any root). Built lazily and cached —
  // the operator alphabet is tiny (Multiply/Power/a few heads), so this is
  // effectively "once per bundle". Each list is a stable subsequence of the
  // ordered `this.rules`, preserving the original priority order exactly.
  private readonly candidateCache = new Map<string, CompiledRule[]>();
  private candidatesFor(operator: string): CompiledRule[] {
    let list = this.candidateCache.get(operator);
    if (list === undefined) {
      list = this.rules.filter(
        (r) => r.rootOp === null || r.rootOp === operator
      );
      this.candidateCache.set(operator, list);
    }
    return list;
  }

  // ── step recording (active only when `this.records` is set) ────────────
  /** The current `records` length, or 0 when not tracing. Capture before an
   * attempt so it can be rolled back with `truncate` if the attempt fails. */
  private mark(): number {
    return this.records?.length ?? 0;
  }
  /** Drop every record pushed since `mark` (attempt-scoped rollback). */
  private truncate(mark: number): void {
    if (this.records) this.records.length = mark;
  }
  /** Push a step record, returning its index (or -1 when not recording).
   * `node`/`replacement` are thunks so their (sometimes non-trivial)
   * construction is skipped entirely on the hot, non-tracing path. */
  private record(
    node: () => Expression,
    replacement: () => Expression | null,
    because: string
  ): number {
    if (this.records === undefined || this.suppressRecording > 0) return -1;
    const idx = this.records.length;
    this.records.push({ node: node(), replacement: replacement(), because });
    return idx;
  }

  /** Replay a completed `records` list into a curated whole-state step chain
   * (for `explain('Integrate')`). Uses the driver's current `trigActive`
   * snapshot — valid immediately after the top-level `int()` returns — to
   * re-activate inert trig heads so displayed states read cleanly. */
  replayTrace(records: IntStepRecord[]): RuleSteps {
    const ce = this.ce;
    const trigActive = this.trigActive;
    const activate = (e: Expression): Expression => {
      const a = trigActive ? cleanTrig(ce, activateTrig(ce, e)) : e;
      return foldLnExponentialE(ce, a);
    };
    const steps = replayIntRecords(ce, records, activate);
    // The records end at the result as the rules write it.
    if (this.principalPowersResult !== null)
      steps.push({
        value: this.principalPowersResult,
        because: 'integrate.principal-powers',
      });
    return steps;
  }

  /** Integrate `integrand` with respect to `variable`. Returns null when
   * no rule chain applies (caller decides on inert/fallback).
   * NOTE: the integrand must be canonical but NOT evaluated — evaluate()
   * expands products like (a+bx)(c+dx), destroying the structure the
   * rules match on. */
  int(
    integrand: Expression,
    variable: string,
    records?: IntStepRecord[]
  ): Expression | null {
    // Bail if this is a re-entrant call triggered while building a display-only
    // rule template (a `Subst` template can `.evaluate()` an inert `Integrate`,
    // which re-enters the provider): pretend we can't integrate rather than
    // clobber the outer call's deadline/memo.
    if (this.templateBuilding) return null;
    // This method can be re-entered while a call is in flight: the
    // native-rational fallback goes through `ce.Integrate.evaluate()` (see
    // nativeRationalFallback), and `build()` can `.evaluate()` an expression
    // containing an inert `Integrate` (a With-binding whose `Int[…]` didn't
    // close, the general `Subst` path) — both land back here via the
    // provider. A re-entrant call must NOT clobber the outer call's
    // per-call state: resetting the deadline would grant the outer
    // integration a fresh time budget (violating the interruptible-
    // evaluation contract), clearing the memo would wipe the outer call's
    // in-flight cycle-guard entries (re-opening infinite recursion on
    // cyclic subproblems), and resetting `trigActive` (and the caches)
    // would leak the subproblem's state back into the outer recursion — a
    // trig integrand whose subproblem hits the fallback could otherwise
    // emit inert lowercase trig heads. So: a re-entrant call — detected by
    // the in-flight counter, NOT just the native-fallback flag — inherits
    // the outer deadline and memo, and its clobber of `trigActive`/caches
    // is snapshotted and restored on the way out.
    const reentrant = this.activeCalls > 0;
    const savedTrig = this.trigActive;
    const savedCaches = getActiveCaches();
    // Step-tracing accumulator (only when `explain('Integrate')` threads one
    // in). A re-entrant call passes no `records`, so the outer's accumulator is
    // left in place; recording is suppressed for its duration — a re-entrant
    // subproblem is internal to whatever expression the outer step records.
    const savedRecords = this.records;
    if (records !== undefined) this.records = records;
    if (reentrant) this.suppressRecording++;
    this.activeCalls++;
    if (!reentrant) {
      // Bound the memo to a single top-level call: it is a per-call cache +
      // cycle guard, not a cross-call one (rules don't consult assumptions
      // today, but if they did, a stale pre-assumption result could be
      // served verbatim). Clearing here caps its growth and sidesteps that
      // staleness. Not cleared on re-entry — that would wipe the outer
      // call's in-flight cycle-guard entries.
      this.memo.clear();
    }
    // fresh predicate caches per call (zeroQ/simplify results recur heavily
    // across the rule scan); the outer call's caches are restored below when
    // this is a re-entrant call.
    installCaches({ zeroQ: new Map(), simplify: new Map() });
    // Chapter-4 rules match against inert trig (`cos`/`sin`); detect active
    // trig once so intRec can deactivate the integrand (and its recursive
    // subproblems). Results are re-activated on the way out.
    this.trigActive = hasActiveTrig(integrand);
    // Re-activate inert heads on the way out, then normalize the trig form:
    // the cosine→sine cofunction shift (unifyInertTrig) leaves `sin(θ+π/2)`
    // etc. in the result; `simplifyTrig` folds those back to `cos(θ)` so the
    // answer reads cleanly (Rubi relies on Mathematica's auto-simplification
    // for the same step). Sound identities only — never changes the value.
    const activate = (e: Expression | null): Expression | null =>
      e !== null && this.trigActive
        ? cleanTrig(this.ce, activateTrig(this.ce, e))
        : e;
    const body = (): Expression | null => {
      const result = this.intRec(integrand, variable, 0);
      // Fold the stray `ln(e)` (= `Log[ExponentialE]`, from Chapter-2 rules
      // that emit `Log[F]` with base F = e) and any `e^(0·…)` the rule RHSs
      // leave, so rule-driven results read cleanly even before a user
      // simplify(). foldLnExponentialE rebuilds each node with ce.function,
      // which also drops the non-canonical `·1` a folded `ln(e)` leaves
      // behind. Value-preserving, structural, cheap.
      if (result !== null)
        return foldLnExponentialE(this.ce, activate(result)!);
      // No Rubi rule chain closed it. For a rational function of x, fall
      // back to the engine's native antiderivative: it does complete
      // partial-fraction integration (factor Q over ℚ, then linear and
      // irreducible-quadratic decomposition) that the ported Rubi rational
      // rules don't yet cover. Bounded by a step budget of its own. This
      // rules+native coexistence is exactly how `loadIntegrationRules` is
      // meant to ship.
      this.suppressRecording++;
      let nf: Expression | null;
      try {
        nf = this.nativeRationalFallback(integrand, variable);
      } finally {
        this.suppressRecording--;
      }
      if (nf !== null)
        this.record(
          () => this.ce._fn('Integrate', [integrand, this.ce.symbol(variable)]),
          () => nf,
          'integrate.partial-fractions'
        );
      return nf;
    };
    try {
      // A re-entrant call runs in the budget of the outer call. A top-level
      // call opens the `rubi:integrate` span: its step budget decides when
      // the search gives up, and its wall-clock limit only guards against a
      // hang. The `catch` below runs outside that span, so it can tell
      // Rubi's own spent budget from a caller's.
      if (reentrant) return body();
      this.stats.hangs = [];
      this.stats.residual = undefined;
      this.stats.stoppedBy = undefined;
      this.principalPowersResult = null;
      const result = this.ce._withBudget(
        {
          ms: this.options.timeLimitMs ?? DEFAULT_TIME_LIMIT_MS,
          steps: this.options.stepBudget ?? RUBI_STEP_BUDGET,
          label: 'rubi:integrate',
        },
        () => {
          const budget = this.ce._deadlineFrame?.budgets?.at(-1);
          const start = budget?.left ?? 0;
          try {
            return body();
          } finally {
            this.stats.steps = start - (budget?.left ?? 0);
          }
        }
      );
      // The rules write `z^s` for the principal value. Next to an incomplete
      // gamma or a hypergeometric function the engine's real root of a
      // negative `z` gives another function, so these powers become
      // `e^(s·ln z)`. Only the result of a top-level call is rewritten: a
      // re-entrant result goes back into rules that match on powers. The
      // rewrite runs outside the `rubi:integrate` span, so a spent step
      // budget does not discard an antiderivative that was found.
      //
      // A cut of such a function of the integrand is left alone: a power of
      // its base can come from the integrand, with the convention of the
      // integrand. The cuts of the other functions are rewritten.
      if (result === null || NO_PRINCIPAL_POWERS) return result;
      const rewritten = principalBranchPowers(this.ce, result, integrand);
      if (rewritten !== result) this.principalPowersResult = rewritten;
      return rewritten;
    } catch (e) {
      // An engine deadline firing inside evaluate()/simplify(), or the
      // matcher's own deadline (see match.ts), surfaces as a
      // CancellationError — deadline exhaustion, not a crash: report "no
      // rule chain applied" like any other timeout. Detect it via the
      // `name` instance property (set as a string literal in the
      // constructor): `instanceof CancellationError` fails across the
      // host/plugin bundle split, and `constructor.name` is mangled by
      // minification.
      //
      // Only a spent budget of Rubi's own `rubi:integrate` span becomes "no
      // result". When the span that encloses this call has expired, the
      // timeout belongs to that span: `throwIfCallerCancellation` throws its
      // cancellation. This also covers an unlabelled caller span, whose
      // error has no attribution. In a re-entrant call from the native
      // fallback, this `catch` runs inside the `rubi:native-fallback` span,
      // so a spent budget of that span is thrown again, to its own catch;
      // what that call keeps as "no result" is only an error with no
      // attribution whose span has not expired.
      if (e instanceof Error && e.name === 'CancellationError') {
        // A cancellation that is not a timeout (an abort, an iteration or
        // recursion limit) is also thrown again.
        throwIfCallerCancellation(e, this.ce._deadlineFrame);
        if (
          !isRubiOwnedCancellation(
            e,
            reentrant ? 'rubi:native-fallback' : 'rubi:integrate'
          )
        )
          throw e;
        if (!reentrant) {
          this.noteHang(e, 'rubi:integrate');
          if (e.cause === 'step-budget') this.stats.stoppedBy = 'steps';
          if (e.cause === 'timeout') this.stats.stoppedBy = 'timeout';
        }
        return null;
      }
      throw e;
    } finally {
      // Restore the outer call's state clobbered by this re-entry (see the
      // header comment); a genuine top-level call leaves its state in place.
      this.activeCalls--;
      if (reentrant) {
        this.suppressRecording--;
        this.trigActive = savedTrig;
        installCaches(savedCaches);
      }
      this.records = savedRecords;
    }
  }

  /** The wall-clock guard of a sub-search (see `SUB_SEARCH_HANG_DIVISOR`). */
  private subSearchHangMs(): number {
    return (
      (this.options.timeLimitMs ?? DEFAULT_TIME_LIMIT_MS) /
      SUB_SEARCH_HANG_DIVISOR
    );
  }

  /** Record in `stats.hangs` that the wall-clock guard of the span `label`
   * stopped work. A spent step budget (cause `step-budget`) is not a hang,
   * and is not recorded. */
  private noteHang(e: unknown, label: string): void {
    if ((e as { cause?: unknown }).cause === 'timeout')
      this.stats.hangs?.push(label);
  }

  /** Engine-native antiderivative fallback for a rational integrand the Rubi
   * rule set didn't close (see int()). Returns null when the integrand is
   * not a rational function of `variable`, its budget is spent, or the
   * native integrator can't close it either (result still inert). */
  private nativeRationalFallback(
    integrand: Expression,
    variable: string
  ): Expression | null {
    if (NO_NATIVE_RATIONAL) return null;
    if (this.inNativeFallback) return null; // re-entry guard (see field)
    if (!rationalFnQ(integrand, variable)) return null;
    // Numeric-coefficient integrands only. Symbolic-parameter rationals
    // (e.g. 1/((a+b·x)(c+d·x)(e+f·x))) need symbolic polynomial factoring
    // the native integrator can't do — it can't close them, and its
    // factoring path doesn't poll the deadline, so it overruns the budget
    // badly (observed 80 s+). Restricting to free-of-parameters integrands
    // keeps the wins and bounds the cost.
    if (integrand.unknowns.some((u) => u !== variable)) return null;
    const ce = this.ce;
    const x = ce.symbol(variable);
    // Bound the native evaluation with a step budget of its own: a native
    // success on a rational is quick; the long runs are failures
    // (high-degree numeric denominators it cannot factor), so the budget is
    // well under the driver budget, to avoid spending all of it on a dead
    // end. The steps also count against the `rubi:integrate` budget. The
    // wall-clock limit is a guard against the factoring code, which counts
    // few steps (see `SUB_SEARCH_HANG_DIVISOR`).
    this.inNativeFallback = true;
    try {
      return ce._withBudget(
        {
          ms: this.subSearchHangMs(),
          steps: NATIVE_FALLBACK_STEP_BUDGET,
          label: 'rubi:native-fallback',
        },
        () => {
          const F = ce.function('Integrate', [integrand, x]).evaluate();
          if (containsIntegrate(F)) return null;
          // An antiderivative of a nonzero rational function always contains
          // the variable; a constant result is a native miscomputation (e.g.
          // the repeated-irreducible-quadratic partial-fraction bug that
          // returns 0). Reject it rather than emit a wrong answer.
          if (!F.has(variable)) return null;
          return F;
        }
      );
    } catch (e) {
      // A cancellation that is not a timeout (an abort, an iteration or
      // recursion limit) is thrown again. An expired enclosing span owns the
      // timeout, even when that span has no label (its error then has no
      // attribution, as Rubi's own errors).
      throwIfCallerCancellation(e, ce._deadlineFrame);
      if (isRubiOwnedCancellation(e, 'rubi:native-fallback')) {
        // The fallback declines and the search goes on. When the wall clock
        // stopped it, the decline depends on the machine: record it.
        this.noteHang(e, 'rubi:native-fallback');
        return null;
      }
      throw e;
    } finally {
      this.inNativeFallback = false;
    }
  }

  private intRec(
    integrand: Expression,
    variable: string,
    depth: number
  ): Expression | null {
    const ce = this.ce;
    this.stats.calls++;
    if (depth > MAX_DEPTH) return null;
    // One step of the `rubi:integrate` budget, and a check of every
    // enclosing span. A spent budget throws; `int()` changes Rubi's own
    // into "no result".
    checkDeadline(ce._deadlineFrame);

    // The integrand as it ENTERS this call — before the trig deactivation /
    // normal-form pipeline below rewrites it. Step records use `Integrate(entry)`
    // as their placeholder `node`, so it matches the inert placeholder the
    // PARENT step wrote into its `replacement` (the parent hands this exact
    // expression to `intRec`). Only built when tracing.
    const entry = integrand;
    const entryNode = (): Expression =>
      ce._fn('Integrate', [entry, ce.symbol(variable)]);

    // A reduction / Subst RHS can introduce ACTIVE trig into a subproblem of a
    // NON-trig top-level integrand: the inverse-trig `Subst` rules (5.1.2#1
    // `∫(a+b·ArcSin[c·x])^n/x = Subst[∫(a+b·x)^n·Cot[x],x,ArcSin[c·x]]`, the
    // 5.1.3/5.1.4 `(d+e·x²)^p` reductions, and their arctan/arcosh analogs)
    // hand a `∫(a+b·x)^n·Cot[x]`-type sub-integral to the Chapter-4 rules. The
    // top-level `trigActive` snapshot is FALSE for an arcsin/arctan integrand,
    // so the inert-trig bridge below (and the Chapter-4 rules it feeds) would
    // never engage and the cot/tan sub-integral strands as an inert Integrate.
    // Engage the bridge for this subtree — flip `trigActive`, integrate, then
    // re-activate the (possibly trig-carrying) result, since the top-level
    // `int()` activation is gated on the top-level flag and would skip it.
    // Restored on the way out. The re-entry sees `trigActive` true and falls
    // through to the normal body (no recursion: the guard is now false).
    if (!NO_TRIGSUB && !this.trigActive && hasActiveTrig(integrand)) {
      this.trigActive = true;
      try {
        const r = this.intRec(integrand, variable, depth);
        return r === null ? null : cleanTrig(ce, activateTrig(ce, r));
      } finally {
        this.trigActive = false;
      }
    }

    // Chapter-4 rules match against inert trig; deactivate active heads
    // (Cos→cos) before normalizing. Reduction-rule RHSs re-introduce active
    // trig in their recursive Int subproblems, so this must run per-intRec,
    // not just at the top-level entry. Gated by trigActive so it is a strict
    // no-op for algebraic integrands.
    if (this.trigActive) integrand = deactivateTrig(ce, integrand, variable);

    // Rubi-faithful cofunction routing: reflect the UNAUTHORED head of each
    // reciprocal-trig pair onto the AUTHORED one — `sec→csc[+π/2]`,
    // `cot→-tan[+π/2]` (see cofunctionShift). Runs BEFORE reciprocalToPower:
    // fractional-power sec (√sec, sec^(5/2)) reflects to csc[+π/2] and — because
    // reciprocalToPower freezes fractional reciprocals — survives to hit the 4.5
    // csc rule family; integer-power bare sec still folds through
    // reciprocalToPower to the sine/cosine power rules as before. Value-exact
    // for all powers; gated to a no-op when no sec/cot is present.
    if (this.trigActive && !NO_COFN)
      integrand = cofunctionShift(ce, integrand, variable);

    // Route reciprocal-head integrands (csc/sec) through the sine/cosine POWER
    // rules by rewriting `csc→sin^-1`, `sec→cos^-1` (see reciprocalToPower).
    // Before normalization/unification so reciprocal powers fold into the
    // adjacent sine/cosine powers (`sin·csc^5 → sin^-4`) and the cofunction
    // shift sees a plain sin/cos product rather than an opaque reciprocal head.
    if (this.trigActive && !NO_RECIP)
      integrand = reciprocalToPower(ce, integrand);

    // Rubi rules match against the Times/Power normal form
    integrand = toTimesPower(ce, integrand);

    // After normalization (which folds `sin^0 → 1`, exposing a bare cosine),
    // apply Rubi's standalone-cosine cofunction shift (cos→sin[arg+π/2]) so a
    // bare ∫cos^n — for which Rubi has no Cosine-chapter rule — routes to the
    // sine rules. Re-normalize when it rewrites. (Order matters: running this
    // before the `sin^0→1` fold would see a spurious mixed `sin^0·cos^n` and
    // decline to convert.)
    if (this.trigActive) {
      const unified = unifyInertTrig(ce, integrand, variable);
      if (unified !== integrand) integrand = toTimesPower(ce, unified);
    }

    // Standalone-cosine leaf reflection for poly·cos products (∫(c+d·x)^m·cos,
    // ∫cos/(c+d·x)^k): the sine-chapter by-parts reduction bottoms out in such a
    // cos sub-integral whose closing rule lives in the unbundled Cosine chapter.
    // `standaloneCosineShift` maps cos→sin[+π/2] as a full-tree leaf identity
    // when cosine is the sole trig head — generalizing unifyInertTrig's
    // base-only cos→sin — so the sub-integral re-enters the sine rules. No-op
    // for mixed cross-pair forms (other trig heads present).
    if (this.trigActive) {
      const cosShifted = standaloneCosineShift(ce, integrand, variable);
      if (cosShifted !== integrand) integrand = toTimesPower(ce, cosShifted);
    }

    // Collect uncollected polynomial factors (Σ Coeff·x^k with x-free
    // coefficients). Rule RHSs emit these as huge distributed sums — CE's
    // canonical mul re-distributes (Σ)·x during RHS construction, undoing
    // ExpandToSum — and the structural matcher cannot bind (g_.+h_.*x_)
    // against them (neither could Mathematica's: Rubi relies on Simp's
    // coefficient collection, which safeSimplify's leaf cap skips).
    const collected = collectPolyFactors(ce, integrand, variable);
    if (collected !== null) integrand = toTimesPower(ce, collected);

    const key = variable + '§' + integrand.toString();
    if (this.memo.has(key)) {
      // Cache hit: replay it as a single "use the integral computed earlier"
      // step. A `null` entry is the cycle guard (an in-flight identical
      // subproblem), not a real result — never recorded.
      const v = this.memo.get(key)!;
      if (v !== null)
        this.record(entryNode, () => v, 'integrate.previous-result');
      return v;
    }
    this.memo.set(key, null); // cycle guard: a recursive identical subproblem fails

    let result = this.intUncached(integrand, variable, depth, entry);
    // Recursive subproblems get the native rational fallback too (the
    // top-level call in int() only covers depth 0). The trig-substitution
    // rules (4.7.5 #15–#34) substitute a trig variable away and leave an
    // ALGEBRAIC sub-integral (e.g. ∫cos·g(sin) → ∫g(t) dt) that no Chapter-4
    // rule can close; this lets that sub-integral resolve. Bounded by its
    // step budget and the re-entry guard; can only turn null → solved.
    if (result === null && depth > 0) {
      this.suppressRecording++;
      try {
        result = this.nativeRationalFallback(integrand, variable);
      } finally {
        this.suppressRecording--;
      }
      if (result !== null)
        this.record(entryNode, () => result, 'integrate.partial-fractions');
    }
    this.memo.set(key, result);
    if (result === null) {
      this.stats.failures++;
      if (this.options.collectResidual && depth > 0)
        this.stats.residual = entry;
    }
    return result;
  }

  private intUncached(
    integrand: Expression,
    variable: string,
    depth: number,
    entry: Expression
  ): Expression | null {
    const ce = this.ce;
    const x = ce.symbol(variable);
    const recurse = (e: Expression): Expression | null =>
      this.intRec(e, variable, depth + 1);
    // inert unsolved subproblem — _fn to avoid the canonical Integrate
    // handler wrapping the integrand in a multi-variable Function literal
    const inert = (e: Expression): Expression => ce._fn('Integrate', [e, x]);
    // The placeholder this call's steps replace (see intRec `entry`).
    const entryNode = (): Expression => ce._fn('Integrate', [entry, x]);

    // ---- structural prelude -------------------------------------------
    // The integrand here is in (synthetic) Times/Power normal form;
    // anything flowing into results must be re-canonicalized first.
    // ∫ c dx = c·x
    if (!integrand.has(variable)) {
      this.stats.preludeFirings++;
      const r = recanonicalize(ce, integrand).mul(x);
      this.record(entryNode, () => r, 'integrate.constant');
      return r;
    }
    // ∫ x dx = x²/2
    if (integrand.isSame(x)) {
      this.stats.preludeFirings++;
      const r = x.pow(2).div(2);
      this.record(entryNode, () => r, 'integrate.variable');
      return r;
    }
    const polygamma = polygammaIntegral(integrand, variable);
    if (polygamma !== null) {
      this.record(entryNode, () => polygamma, 'integrate.by-parts');
      return polygamma;
    }
    // ∫ (u + v) dx term-wise; unsolved terms stay inert
    if (integrand.operator === 'Add' && integrand.ops) {
      this.stats.preludeFirings++;
      const mark = this.mark();
      const product = polyLogProduct(integrand.ops, variable, recurse);
      this.truncate(mark);
      if (product !== null) {
        this.record(entryNode, () => product, 'integrate.by-parts');
        return product;
      }
      const tcs = integrand.ops.map((t) => recanonicalize(ce, t));
      // Record the split BEFORE recursing (preorder): the replacement is a sum
      // of inert `Integrate(term)` placeholders, each patched by its term's own
      // recorded steps as the recursion below fills them in.
      this.record(
        entryNode,
        () =>
          ce.function(
            'Add',
            tcs.map((tc) => inert(tc))
          ),
        'integrate.sum'
      );
      return ce.function(
        'Add',
        tcs.map((tc) => recurse(tc) ?? inert(tc))
      );
    }
    if (
      integrand.operator === 'ExpIntegralEi' ||
      integrand.operator === 'Gamma'
    ) {
      const special = exponentialIntegralProduct(integrand, variable, recurse);
      if (special !== null) {
        this.record(entryNode, () => special, 'integrate.by-parts');
        return special;
      }
    }
    // ∫ c·u dx = c·∫u dx
    if (integrand.operator === 'Multiply' && integrand.ops) {
      const free = integrand.ops.filter((o) => !o.has(variable));
      if (free.length > 0) {
        const rest = integrand.ops.filter((o) => o.has(variable));
        const c = recanonicalize(
          ce,
          free.length === 1 ? free[0] : ce._fn('Multiply', free)
        );
        const u = recanonicalize(
          ce,
          rest.length === 1 ? rest[0] : ce._fn('Multiply', rest)
        );
        this.stats.preludeFirings++;
        // Record the constant pull BEFORE recursing (preorder); roll it back if
        // the residual integral fails so an aborted attempt leaves no records.
        const mark = this.mark();
        this.record(
          entryNode,
          () => ce.function('Multiply', [c, inert(u)]),
          'integrate.constant-factor'
        );
        const F = this.intRec(u, variable, depth + 1);
        if (F === null) {
          this.truncate(mark);
          return null;
        }
        return c.mul(F);
      }
      const specialMark = this.mark();
      const special = exponentialIntegralProduct(integrand, variable, recurse);
      this.truncate(specialMark);
      if (special !== null) {
        this.record(entryNode, () => special, 'integrate.by-parts');
        return special;
      }
      // The general logarithm rule leaves a mixed-angle product containing
      // sin(2w) cot(w). Reduce this family before that rule splits it.
      if (this.trigActive && ce.angularUnit === 'rad') {
        const mark = this.mark();
        const result = logSineSquare(integrand, variable, recurse);
        this.truncate(mark);
        if (result !== null) {
          this.record(entryNode, () => result, 'integrate.by-parts');
          return result;
        }
      }
    }

    if (integrand.operator === 'Power') {
      const mark = this.mark();
      const result = affineErrorSquare(integrand, variable, recurse);
      this.truncate(mark);
      if (result !== null) {
        this.record(entryNode, () => result, 'integrate.by-parts');
        return result;
      }
    }

    const lambert = lambertIntegral(integrand, variable);
    if (lambert !== null) {
      this.record(entryNode, () => lambert, 'integrate.lambert-substitution');
      return lambert;
    }

    // ---- rule dispatch (priority order) -------------------------------
    const hooks: Hooks = { int: recurse };
    const trace = (id: string, stage: string): void => {
      if (this.options.trace) this.stats.trace.push({ id, stage, depth });
    };
    // Second-level dispatch screen: the candidate list for this integrand's
    // root operator (root-operator prescreen, cached once per operator over
    // the bundle) narrowed by the integrand-skeleton feature set. Both
    // filters are NECESSARY conditions on a match (see compile.ts
    // `requiredHeads`), so no rule that could fire is dropped; rule order
    // within the candidate list is the original priority order (stable
    // filtering — the buckets are built by a single ordered pass).
    const integrandHeads = new Set<string>();
    collectHeads(integrand, integrandHeads);
    const noSkeleton = this.options.noSkeleton ?? NO_SKELETON;
    const candidates = noSkeleton
      ? this.rules
      : this.candidatesFor(integrand.operator);
    const dispatch = (envCap: number): Expression | null => {
      for (const rule of candidates) {
        if (noSkeleton) {
          // legacy path: root-operator prescreen only (A/B baseline)
          if (rule.rootOp !== null && rule.rootOp !== integrand.operator)
            continue;
        } else {
          // integrand-skeleton screen: skip when a head the pattern provably
          // requires is absent from the integrand (conservative — fail-open
          // on inclusion). The candidate bucket already enforced the
          // root-operator match.
          const req = rule.requiredHeads;
          let skip = false;
          for (let i = 0; i < req.length; i++)
            if (!integrandHeads.has(req[i])) {
              skip = true;
              break;
            }
          if (skip) continue;
        }
        // One step for each rule that reaches the matcher. A rule that the
        // prescreen above rejects costs nothing, so the count does not
        // depend on the dispatch mode or on rules that cannot apply.
        checkDeadline(ce._deadlineFrame);
        // conditions participate in matching: enumerate alternative
        // assignments (factor-role swaps etc.) and try conditions per env.
        // Pass the engine frame so a single rule's combinatorial match
        // (multi-factor products) counts its steps against the budget —
        // matchAll throws CancellationError, which int() catches → bounded
        // unsolved.
        const envs = matchAll(
          rule.pat,
          integrand,
          x,
          envCap,
          ce._deadlineFrame
        );
        for (const env of envs) {
          // bindings may hold synthetic normal-form subtrees —
          // re-canonicalize before conditions and RHS construction
          for (const [k, v] of env) env.set(k, recanonicalize(ce, v));
          // RHS tokens named `x` must resolve to the actual integration
          // variable; the match env does not bind the variable pattern (it is
          // matched positionally), so bind it here. When the variable IS `x`,
          // this reproduces the `build()` fallthrough (`ce.symbol('x')`)
          // exactly, so the x-variable corpus is behavior-identical.
          env.set('x', x);
          const ctx: Ctx = { ce, env, x: variable, hooks };
          try {
            if (rule.condition && !evalCondition(rule.condition, ctx)) {
              trace(
                rule.id,
                this.options.trace
                  ? `condition: ${findFailingConjunct(rule.condition, ctx)}`
                  : 'condition'
              );
              continue;
            }
            // With-bindings (evaluated after the outer condition, like Rubi)
            for (const b of rule.bindings) {
              if (b.value === null) throw new RuleFail('bare Module local');
              env.set(b.name, build(b.value, ctx).evaluate());
            }
            if (
              rule.innerCondition &&
              !evalCondition(rule.innerCondition, ctx)
            ) {
              trace(rule.id, 'inner-condition');
              continue;
            }
            // Trace: capture a display-only template of this rule's RHS with
            // nested `Int[…]` left as inert placeholders (an `int: () => null`
            // hook), and record it BEFORE the real build recurses. The real
            // build's recursive steps append after this one (preorder). The
            // whole attempt is rolled back to `stepMark` if the rule then
            // fails. Guarded by `templateBuilding` so a `Subst` template that
            // `.evaluate()`s an inert integral can't re-enter and clobber
            // state; a throwing template records `null` and is patched with
            // the real result on success.
            const stepMark = this.mark();
            let templateIdx = -1;
            if (this.records !== undefined && this.suppressRecording === 0) {
              let template: Expression | null = null;
              this.templateBuilding = true;
              try {
                template = build(rule.rhs, {
                  ce,
                  env,
                  x: variable,
                  hooks: { int: () => null },
                });
              } catch {
                template = null;
              } finally {
                this.templateBuilding = false;
              }
              const tpl = template;
              templateIdx = this.record(
                entryNode,
                () => tpl,
                'rubi:' + rule.id
              );
            }
            const result = build(rule.rhs, ctx);
            // A result that is exactly an inert integral made no progress
            // (e.g. a normalization rule like Int[u^m] := Int[ExpandToSum…]
            // whose rewritten subproblem immediately failed): fail the rule
            // so lower-priority rules and the collected-coefficient
            // fallback below get their chance.
            if (result.operator === 'Integrate') {
              trace(rule.id, 'rule-fail: no progress (inert result)');
              this.truncate(stepMark);
              continue;
            }
            // A result that carries an `Error` node or divides by 0 is not a
            // valid antiderivative (see invalidResultReason). Reject the rule
            // so lower-priority rules get their chance and the integrand
            // stays cleanly inert rather than surfacing a broken,
            // non-evaluable result to the caller.
            const invalid = invalidResultReason(result);
            if (invalid !== null) {
              trace(rule.id, `rule-fail: ${invalid}`);
              this.truncate(stepMark);
              continue;
            }
            // The rule fired: if its display template could not be built
            // (a throwing `Subst`), patch the record with the real result so
            // the step is at least whole-state accurate (opaque, not detailed).
            if (
              templateIdx >= 0 &&
              this.records![templateIdx].replacement === null
            )
              this.records![templateIdx].replacement = result;
            this.stats.ruleFirings[rule.id] =
              (this.stats.ruleFirings[rule.id] ?? 0) + 1;
            if (DEBUG_FIRE && rule.id.includes(DEBUG_FIRE)) {
              console.error(
                `[fire] ${rule.id}\n  integrand: ${integrand}\n` +
                  [...env.entries()]
                    .map(([k, v]) => `  ${k} = ${v}`)
                    .join('\n') +
                  `\n  result: ${result}`
              );
            }
            if (
              DEBUG_FLOAT &&
              hasInexactFloat(result) &&
              !hasInexactFloat(integrand)
            ) {
              const fb = [...env.entries()].find(([, v]) => hasInexactFloat(v));
              console.error(
                `[float] rule ${rule.id}\n  integrand: ${integrand}\n` +
                  (fb ? `  binding ${fb[0]}: ${fb[1]}\n` : '') +
                  `  result: ${result}`
              );
            }
            return result;
          } catch (e) {
            if (e instanceof RuleFail) {
              trace(rule.id, `rule-fail: ${e.message}`);
              continue; // try next assignment / rule
            }
            throw e;
          }
        }
      }
      return null;
    };
    // First pass with the default assignment cap; if nothing fires at all,
    // retry with a wider cap — multi-factor integrands (e.g. P(x)·(a+bx)^m
    // ·(c+dx)^n with m in the coefficients) can need more than 8 candidate
    // assignments before conditions accept one. The widened pass runs only
    // on otherwise-unsolved problems, so solved paths are unaffected.
    {
      const result = dispatch(8) ?? dispatch(32);
      if (result !== null) return result;
    }

    // ---- collected-coefficient fallback -------------------------------
    // ∫ (α+βx)^n dx with literal rational n and a base that is linear in
    // x only after collecting coefficients (rule RHSs emit Divide-wrapped
    // linear forms, e.g. (b·d·a²·x + d·a³)/b − a·b·c·x − c·a², that the
    // structural matcher cannot see as a_+b_.x_). Same semantics as rules
    // 1.1.1.1 #14–#18; runs only when no structural rule matched.
    if (integrand.operator === 'Power' && integrand.ops) {
      const [base, expo] = integrand.ops;
      if (
        isNumber(expo) &&
        expo.isRational === true &&
        base.operator === 'Add'
      ) {
        const coeffs = polyCoeffsX(recanonicalize(ce, base), variable);
        if (coeffs !== null && coeffs.length === 2 && !zeroQ(coeffs[1])) {
          const [alpha, beta] = coeffs;
          const u = alpha.add(beta.mul(x));
          this.stats.preludeFirings++;
          const r = expo.isSame(-1)
            ? u.ln().div(beta)
            : u.pow(expo.add(1)).div(beta.mul(expo.add(1)));
          this.record(entryNode, () => r, 'integrate.collected-power');
          return r;
        }
      }
    }

    const exponentialTrig = polynomialExponentialTrig(integrand, variable);
    if (exponentialTrig !== null) {
      this.record(
        entryNode,
        () => exponentialTrig,
        'integrate.exponential-trig'
      );
      return exponentialTrig;
    }
    const logSubstitution = logarithmicSubstitution(integrand, variable);
    if (logSubstitution !== null) {
      const mark = this.mark();
      const F = recurse(logSubstitution.integrand);
      if (F !== null && !F.has('Integrate')) {
        const result = F.subs({ [variable]: logSubstitution.back });
        this.truncate(mark);
        this.record(entryNode, () => result, 'integrate.log-substitution');
        return result;
      }
      this.truncate(mark);
    }

    // ---- hyperbolic → exponential fallback (self-contained) ------------
    // Chapter 6's bare `(a+b·Sinh[linear])^n` / `(c+d·x)^m·Sinh^n` reductions
    // are not standalone corpus rules (Rubi reduces them through shared
    // machinery; only the nonlinear-argument families call ExpandTrigReduce
    // directly). When no rule closes a hyperbolic integrand, rewrite it to
    // exponential form and re-integrate: every term is then `poly·E^(k·arg)`,
    // which the bundled Chapter-2 rules (incl. the incomplete-Γ / Erf kernels)
    // close. Reached only after all rules + the other fallbacks decline; the
    // expanded form has no hyperbolic heads, so it cannot re-enter here.
    if (
      containsHyperbolic(integrand) &&
      sinhCoshArgsPolynomialQ(integrand, variable)
    ) {
      const expanded = expandHyperbolicToExp(ce, integrand);
      if (!containsHyperbolic(expanded)) {
        this.suppressRecording++;
        let F: Expression | null;
        try {
          F = this.intRec(recanonicalize(ce, expanded), variable, depth + 1);
        } finally {
          this.suppressRecording--;
        }
        if (F !== null && !F.has('Integrate')) {
          const r = this.cleanExpansionResult(F);
          this.record(entryNode, () => r, 'integrate.hyperbolic-to-exp');
          return r;
        }
      }
    }

    // ---- trig → exponential fallback (nonlinear arguments) -------------
    // The direct analog of the hyperbolic→exp fallback for the 4.1.11/4.1.12
    // nonlinear-argument sine families: `∫xᵐ·sin(a+b·xⁿ)`, `∫x·sin(a+b/x)`.
    // Rubi routes these through TrigToExp (rules 4.1.12 #5/#15/#29) to
    // `∫xᵐ·E^(k·xⁿ)`, closed by the Chapter-2 incomplete-Γ kernel; CE's matcher
    // does not bind those Subst/linear-inner rules, so rewrite sin/cos → E^(±i·w)
    // here and re-integrate. Gated to a sin/cos of a NONLINEAR monomial argument
    // (linear-argument sin/cos never reaches this — the rules close it first;
    // non-monomial/quadratic arguments are declined). The expanded form has no
    // trig heads, so it cannot re-enter here.
    // Nonlinear-argument trig is now left ACTIVE by the linear-only
    // deactivation (so the substitution rules can match it); fully deactivate
    // here so the inert-keyed gate/rewrite below sees `sin`/`cos`. This runs
    // only after all rules (incl. the active-Sin substitution rules) declined,
    // so it is the exp-route safety net for the monomial family the rules leave.
    const inertIntegrand = deactivateTrig(ce, integrand);
    if (
      containsInertSinCos(inertIntegrand) &&
      sinCosArgNonlinearExpandableQ(inertIntegrand, variable)
    ) {
      const expanded = expandTrigToExp(ce, inertIntegrand);
      if (!containsInertSinCos(expanded)) {
        this.suppressRecording++;
        let F: Expression | null;
        try {
          F = this.intRec(recanonicalize(ce, expanded), variable, depth + 1);
        } finally {
          this.suppressRecording--;
        }
        // Take the exp-route antiderivative only if it is numerically
        // EVALUABLE: `∫x·sin(a+b/x)` → complex `ExpIntegralEi`, `∫sin(a+b·xⁿ)/
        // x^(2n+1)` → negative-order incomplete Γ, etc. produce a result that is
        // symbolically an antiderivative but which CE cannot numerically
        // evaluate, so it would verify as an unhelpful not-evaluable. Declining
        // it leaves the problem cleanly unsolved (a future Si/Ci/Ei-kernel rung).
        if (
          F !== null &&
          !F.has('Integrate') &&
          numericallyEvaluable(F, variable)
        ) {
          const r = this.cleanExpansionResult(F);
          this.record(entryNode, () => r, 'integrate.trig-to-exp');
          return r;
        }
      }
    }

    // ---- poly × csc(u)²/sec(u)² → by-parts fallback (R16) -------------
    // `∫P(x)·csc(e+f·x)² dx` (and sec²), P a polynomial in x. The elementary
    // reduction `∫P·csc² = −P·cot/f + (1/f)∫P′·cot` (and `∫P·sec² = P·tan/f −
    // (1/f)∫P′·tan`) closes when the residual `∫P′·cot` / `∫P′·tan` closes —
    // for P linear (P′ constant) that residual is `∫cot`/`∫tan`, which the
    // bundled rules integrate to `ln(sin)` / `−ln(cos)`. Rubi routes these
    // through a by-parts rule on the reciprocal-square trig; CE has the poly×sin
    // by-parts but not the reciprocal-square analog, so `(c+d·x)·csc²` distributes
    // and strands its `x·csc²` piece. Fail-closed with a numeric self-check;
    // higher-degree P whose `∫P′·cot` needs PolyLog stays cleanly unsolved.
    if (this.trigActive && !NO_TRIGSQ) {
      this.suppressRecording++;
      let F: Expression | null;
      try {
        F = this.polyTrigSquaredByParts(integrand, variable, depth);
      } finally {
        this.suppressRecording--;
      }
      if (F !== null) {
        this.record(entryNode, () => F, 'integrate.by-parts');
        return F;
      }
    }

    // ---- rational × sin/cos(linear) → Si/Ci fallback (R15) ------------
    // `∫ R(x)·sin(c+d·x) dx` (and cos) where R is a rational function of x
    // whose x-dependent denominator factors are all LINEAR. Rubi closes these
    // with ExpandIntegrand + E^(i·x) rules on ACTIVE linear-arg Sin, but CE
    // MUST inert linear-arg sin (the working inert Si rule and the bulk of
    // chapter 4 depend on it), so those rules can't fire without regression.
    // Instead: expand R into partial-fraction / poly-over-linear pieces and
    // route each `piece·sin` back through the driver — the single-piece forms
    // close via the Si/Ci rules (∫sin/(a+bx), ∫sin/x) and by-parts
    // (∫xᵏ·sin). Every emitted piece is single-piece by construction, so the
    // ≥2-piece gate in expandRationalOverLinears prevents re-entry. Reached
    // only after every rule and the trig→exp fallback declined; gated
    // fail-closed with a numeric self-check so the complex-root families
    // (irreducible-quadratic denominators → complex Si/Ci) stay unsolved.
    if (this.trigActive && !NO_SICI) {
      this.suppressRecording++;
      let F: Expression | null;
      try {
        F = this.rationalTrigSiCiFallback(integrand, variable, depth);
      } finally {
        this.suppressRecording--;
      }
      if (F !== null) {
        this.record(entryNode, () => F, 'integrate.si-ci');
        return F;
      }
    }

    // ---- single-angle trig-rational → single-exponential fallback (R17) --
    // `∫P(x)·R(trig(w)) dx`, P a polynomial in x, w = e+f·x linear, R a rational
    // function with an additive denominator or a same-angle trig ratio
    // with simple poles. Rewrite every trig factor via the
    // single exponential y = E^{i·w}, partial-fraction the resulting Q(y) over
    // its linear y-factors, and route each `∫P(x)·E^{k·i·w}/(a+b·E^{i·w})^s`
    // piece back through the driver — the §2.2 / Chapter-3 / §8.8 PolyLog
    // telescope closes it. Rubi reaches these through ExpandIntegrand's E^{ix}
    // expansion of ACTIVE linear-arg Sin, which CE must inert (load-bearing for
    // the whole chapter), so this driver-level fallback supplies the capability.
    //
    // Placed AFTER R16/R15: the pure reciprocal-square (`poly·csc²`, R16) and
    // rational×sin/cos (R15) shapes are handled — and closed — by those cheaper
    // fallbacks first. Placed
    // BEFORE the hyperbolic function-of-exponential fallback, which is mutually
    // exclusive (that one gates on `containsHyperbolic`). Fail-closed with the
    // same numeric D-check as R15/R16; the emitted pieces are trig-free after the
    // exponential substitution, so they cannot re-enter this fallback.
    if (this.trigActive && !NO_TRIGEXP) {
      this.suppressRecording++;
      let F: Expression | null;
      try {
        F = this.singleAngleTrigExpFallback(integrand, variable, depth);
      } finally {
        this.suppressRecording--;
      }
      if (F !== null) {
        this.record(entryNode, () => F, 'integrate.trig-to-single-exp');
        return F;
      }
    }

    // ---- poly × same-angle trig product → multiple-angle reduction (R27) --
    // `∫P(x)·Sin[u]^m·Cos[u]^k dx`, u = e+f·x linear, P a trig-free factor
    // (typically `x⁻¹`). The inverse-sine reciprocal family (5.1.2 #11 /
    // 5.1.4 #45) reduces `∫xᵐ·(a+b·ArcSin[c·x])ⁿ` (and its `(1−c²x²)^p` variant)
    // via `Subst` to exactly this `∫xⁿ·sinᵐ·cos^{2p+1}` shape (n = the arcsin
    // power, −1 after the reciprocal by-parts) — a product of trig POWERS that
    // R15's single-sin/cos gate and R16's csc²/sec² gate both decline, so the
    // inner integral strands and the whole reciprocal-arcsin problem is left
    // unsolved. Reduce the trig product to a real multiple-angle sum
    // (`circularTrigReduce`), distribute P, and route each `∫P·sin/cos(j·u)`
    // piece back through the driver — R15 closes the `/x` pieces to Si/Ci and
    // by-parts closes the `xᵏ` pieces. Placed AFTER R15/R16/R17 (they handle —
    // and decline — the single-trig / csc²-sec² / additive-denominator shapes
    // first) and before the mutually-exclusive hyperbolic fallback. Cheap
    // O(nodes) pre-filter gates it to a near-zero-cost no-op off its shape;
    // fail-closed with the same numeric D-check as R15/R16/R17, so any piece
    // that does not close (a higher-degree `/xᵏ` needing complex Si/Ci, a
    // non-verifying assembly) stays cleanly unsolved. The emitted pieces are
    // single-trig (degree 1), so they cannot re-enter this fallback.
    if (this.trigActive && !NO_R27 && hasTrigProductCandidate(integrand)) {
      this.suppressRecording++;
      let F: Expression | null;
      try {
        F = this.polyTrigProductReduce(integrand, variable, depth);
      } finally {
        this.suppressRecording--;
      }
      if (F !== null) {
        this.record(entryNode, () => F, 'integrate.trig-product-reduce');
        return F;
      }
    }

    // ---- rational-in-hyperbolic cyclotomic-factored substitution (R30) ------
    // `∫R(hyp(v)) dx`, R a RATIONAL (integer-power) function of hyperbolics of a
    // common linear argument `v`. Under `t = e^v` it is a rational function of t
    // whose flattened denominator (via `rationalNormalFormX`) is a high-degree
    // polynomial the bundled 1.2.x rules cannot factor over the free parameters —
    // BUT it always factors as `x^m·(x²+1)^p·(x²−1)^q·S(x)` (the cyclotomics come
    // from the substitution and are numeric; S is the low-degree `(a+b·hyp)`
    // residual). The bundled partial-fraction rules close the FACTORED form the
    // R26B retry declines when it expands the denominator, so keep it factored.
    // Placed BEFORE the function-of-exponential fallback: for R30's own family
    // that fallback's raw-nested and expanded-retry routes are documented to
    // decline — but only after consuming most of the driver budget grinding a
    // hopeless form, which starved this rung nondeterministically (whether the
    // family closed depended on wall-clock noise). Running the cheap, shape-
    // gated, fail-closed factored route first is deterministic; when it
    // declines (form-guard null, stranded subproblem, or failed D-check) the
    // exp fallback below proceeds exactly as before, so nothing it closes is
    // lost. Cheap O(nodes) pre-filter; fail-closed with a BRANCH-SAFE
    // (mixed-sign points, several parameter seeds) D-check, since the residual
    // quadratic's `√(β²−4αγ)` arctan/artanh form is branch-hazardous. The
    // factored form is hyperbolic-free (it is in the exp variable), so it
    // cannot re-enter here.
    if (!NO_R30 && hasHyperbolicRationalCandidate(integrand)) {
      this.suppressRecording++;
      let F: Expression | null;
      try {
        F = this.hyperbolicRationalFactored(integrand, variable, depth);
      } finally {
        this.suppressRecording--;
      }
      if (F !== null) {
        this.record(
          entryNode,
          () => F,
          'integrate.hyperbolic-rational-factored'
        );
        return F;
      }
    }

    // ---- nested-radical substitution fallback (R31 / R32) -------------------
    // A nested radical (`√(x+√(x+1))/x²`, `√(1/x+√(1/x+1))`, the double-radical
    // `√(x+1)/(x+√(√(x+1)+1))`, or the √(quadratic)-nested `√(x+√(x²+1))`) or the
    // two-radical conjugate shape `(√(x+1)+√(1−x))⁻²` is not a rational function
    // of x nor of any single radical, so no bundled algebraic rule closes it.
    // Lever A iteratively substitutes `u = (a+b·x)^(1/k)` (or the Laurent
    // `(a+b/x)^(1/k)`) at the INNERMOST linear radical — the two-radical cases
    // need two substitutions — and Lever C (R32) performs an Euler I substitution
    // `t = √a·x + √Q` at a √(quadratic)-nested radical (leaving a residual
    // √-of-linear the next Lever A step removes), until the integrand is a
    // rational function of the new variable, whose
    // denominator is kept FACTORED (the R26B lesson: the bundled partial-fraction
    // rules close `poly/(x^m·factored)`, never the expanded high-degree
    // polynomial); single-quadratic-radical residuals are routed as-is (the 1.1.2
    // rules close those). Lever B conjugate-rationalizes the sum-of-two-radicals
    // power. Placed after R30 / before the mutually-exclusive hyperbolic
    // fallbacks; the tight pre-filter keeps it inert off its family. Fail-closed
    // with a DOMAIN-AWARE D-check (several point-sets probing |x|<1, x>1, and
    // x<0, since the family's substitutions restrict the domain), so #13/#14
    // (radical over quartic / two independent radicals) and #15/#16 (denesting)
    // decline cleanly. The routed/substituted pieces are radical-free or single-
    // radical, so they cannot re-enter this fallback.
    if (!NO_R31 && hasNestedRadicalCandidate(integrand, variable, !NO_R32)) {
      this.suppressRecording++;
      let F: Expression | null;
      try {
        F = this.nestedRadicalFallback(integrand, variable, depth);
      } finally {
        this.suppressRecording--;
      }
      if (F !== null) {
        this.record(
          entryNode,
          () => F,
          'integrate.nested-radical-substitution'
        );
        return F;
      }
    }

    // ---- function-of-a-single-exponential fallback --------------------
    // A pure hyperbolic of a LINEAR argument is a rational function of
    // e^(linear) — including the reciprocals Tanh/Coth/Sech/Csch that the
    // expansion fallback above deliberately leaves alone. This mirrors Rubi's
    // master substitution rule 2.3#97 WITHOUT its explicit-exponential gate
    // (FunctionOfExponentialQ requires an exponential to literally occur; the
    // bare-hyperbolic reductions Rubi applies instead are not standalone corpus
    // rules): substitute t = F^v, integrate the resulting rational function of t
    // (the bundled rational rules / native fallback close it fast), then undo
    // the substitution. Reached only after all rules + the expansion fallback
    // (and after the R30 factored route above declines).
    if (containsHyperbolic(integrand)) {
      this.suppressRecording++;
      let F: Expression | null;
      try {
        F = this.functionOfExponentialFallback(integrand, variable, depth);
      } finally {
        this.suppressRecording--;
      }
      if (F !== null) {
        this.record(entryNode, () => F, 'integrate.exponential-substitution');
        return F;
      }
    }

    // ---- mixed-parity poly-numerator × binomial-radical linearity split (R28a) --
    // `∫ P(x)·x^m·(a+b·xⁿ)^p dx`, p a non-integer half-integer, n ≥ 2, and the
    // numerator `P(x)·x^m` a Laurent polynomial with a MIXED-PARITY set of
    // monomials (≥ 2 distinct degrees). Rubi rule 2424 (bundled 1.1.3.7 #37 and
    // its `(c·x)^m` twin 1.1.3.8 #17) regroups such a numerator by residue
    // classes mod n/2 with `Sum`/`Coeff`/`Expon`, which the compiled-rule
    // `build()` layer cannot evaluate — so the combined integrand fires NO rule.
    // But integration is linear and each individual `cⱼ·xʲ·(a+b·xⁿ)^p` monomial
    // piece DOES close via the bundled binomial rules: distribute, integrate
    // each piece, sum. Reached only after every rule and the trig/hyperbolic
    // fallbacks decline (so it never preempts a cleaner route). Cheap O(nodes)
    // pre-filter gates it to a near-zero-cost no-op off its shape; fail-closed
    // with the same numeric D-check as R15/R27, so a piece that does not close
    // (or a non-verifying assembly) stays cleanly unsolved. Every emitted piece
    // has a single-monomial numerator, so it cannot re-match the ≥2-monomial
    // gate — no recursion.
    if (!NO_R28 && hasMixedParityRadicalCandidate(integrand)) {
      this.suppressRecording++;
      let F: Expression | null;
      try {
        F = this.mixedParityRadicalSplit(integrand, variable, depth);
      } finally {
        this.suppressRecording--;
      }
      if (F !== null) {
        this.record(entryNode, () => F, 'integrate.mixed-parity-split');
        return F;
      }
    }

    // ---- algebraic-in-hyperbolic substitution (R29) -------------------------
    // `∫R(hyp(v)) dx`, the integrand ALGEBRAIC (half-integer power) in a single
    // hyperbolic family with a common linear argument `v = c+d·x`:
    // `(a+b·Sinh[v]²)^(p/2)`, `√(a+b·Tanh[v])`, `Csch[v]/(a+b·Sinh[v]²)^(3/2)`,
    // half-integer hyperbolic powers. These are NOT rational functions of `e^v`,
    // so the exp-substitution fallback above strands them as inert. Substituting
    // `u = Sinh[v]` / `Cosh[v]` / `Tanh[v]` turns them into `∫R(u,√(a+b·u²)) du`,
    // which the bundled 1.1.2 quadratic-radical rules close in elementary
    // artanh-of-radical form (R28's diagnosis: NOT elliptic, bar #463/#500).
    // Reached LAST (after every rule and the exp/mixed-parity fallbacks decline),
    // so it never preempts a cleaner route and currently-solved integrands are
    // untouched. Cheap O(nodes) pre-filter; fail-closed with a BRANCH-SAFE
    // (mixed-sign) D-check, so a branch-wrong `u=Cosh` (Sinh=±√(u²−1)) or a
    // double-radical (elliptic) subproblem stays cleanly unsolved. The
    // substituted pieces are hyperbolic-free, so they cannot re-enter here.
    if (!NO_R29 && hasAlgebraicHyperbolicCandidate(integrand)) {
      this.suppressRecording++;
      let F: Expression | null;
      try {
        F = this.algebraicHyperbolicSub(integrand, variable, depth);
      } finally {
        this.suppressRecording--;
      }
      if (F !== null) {
        this.record(entryNode, () => F, 'integrate.hyperbolic-substitution');
        return F;
      }
    }

    // ---- poly × single-angle-hyperbolic → single-exponential (R8) -----------
    // `∫P(x)·R(hyp(w)) dx`, P a NONTRIVIAL polynomial in x, w = c+d·x linear, and
    // R a rational function of same-angle hyperbolics with a reciprocal
    // head or additive denominator — the real-exponential analog of the R17 trig
    // fallback. Rewrite each hyperbolic via y = E^{w} (`sinh=(y²−1)/2y`, …; no
    // factor of i), linear-factor partial fraction (denominator roots
    // `(−a±√(a²+b²))/b`), then substitute back so each piece is
    // `∫P(x)·E^{k·w}/(a+b·E^{w})^s` — the Chapter-2 §2.2 / Chapter-3 / §8.8 PolyLog
    // telescope the bundle already closes (Log + PolyLog[2]/PolyLog[3]). Rubi
    // reaches these via ExpandIntegrand's E^v expansion of active linear-arg
    // hyperbolics; the bundled reductions don't, hence this driver-level route.
    // Placed LAST among the hyperbolic fallbacks (after R30 factored, the exp
    // substitution, and R29 have all declined), so it never preempts a cleaner
    // route and only takes the nontrivial-polynomial shape that R30 (P=1) leaves.
    // Cheap O(nodes) pre-filter; fail-closed with a BRANCH-SAFE (mixed-sign
    // points, several parameter seeds) D-check on the emitted PolyLog/complex-log
    // form, so a wrong-branch `√(a²+b²)` residue is rejected and the row stays
    // cleanly unsolved. The emitted pieces are hyperbolic-free (in the exp
    // variable), so they cannot re-enter here.
    if (
      !NO_R8 &&
      containsHyperbolic(integrand) &&
      hasSingleAngleHyperbolicRationalCandidate(integrand)
    ) {
      this.suppressRecording++;
      let F: Expression | null;
      try {
        F = this.singleAngleHyperbolicExpFallback(integrand, variable, depth);
      } finally {
        this.suppressRecording--;
      }
      if (F !== null) {
        this.record(entryNode, () => F, 'integrate.hyperbolic-to-single-exp');
        return F;
      }
    }

    return null;
  }

  /** ∫u dx where u is purely a function of a single exponential F^v (v linear in
   * x) — Rubi rule 2.3#97's substitution, applied (ungated by `$exponFlag$`) as
   * a Chapter-6 fallback for pure hyperbolics. Returns null when u is not such a
   * function, the substituted rational integral does not close, or any step
   * throws (a complex-coefficient rational sub-integrand can crash the native
   * integrator — better to leave the problem unsolved than to error). */
  private functionOfExponentialFallback(
    integrand: Expression,
    variable: string,
    depth: number
  ): Expression | null {
    const ce = this.ce;
    const x = ce.symbol(variable);
    try {
      const sub = functionOfExponentialSubstitution(integrand, variable);
      if (sub === null) return null; // not purely a function of one exponential
      const { v, g } = sub;
      const dv = ce.function('D', [v, x]).evaluate();
      // v = F^(linear) ⇒ v′ = (const)·v, so v/v′ is x-free; bail otherwise.
      const ratio = v.div(dv);
      if (dv.isSame(0) || ratio.has(variable)) return null;
      // Integrate the substituted rational function `g/x` of the new variable.
      let inner = this.intRec(
        recanonicalize(ce, g.div(x)),
        variable,
        depth + 1
      );
      // R26B: when that un-normalized shape does NOT close, retry once on its
      // rational normal form. The additive-denominator reciprocals
      // (`1/(a+b·sinh)`, cosh/tanh/coth/sech/csch) land here as a NESTED shape
      // like `1/(x·(a+b/2·(x−1/x)))` that no bundled rule matches; flattening it
      // into a single `N/D` of expanded x-polynomials lets the 1.2.1.1 rational
      // rules close it — for SYMBOLIC coefficients, where the native rational
      // fallback (numeric-only) can't rescue the nested form. Guarded on the raw
      // path failing so anything that already closed (e.g. `∫csch⁴x`) is
      // untouched; fail-closed on a null / non-rational normal form or the
      // toggle.
      if (!NO_R26 && (inner === null || inner.has('Integrate'))) {
        const nf = rationalNormalFormX(g.div(x), variable);
        if (nf !== null) {
          const retry = this.intRec(
            recanonicalize(ce, nf),
            variable,
            depth + 1
          );
          if (retry !== null && !retry.has('Integrate')) inner = retry;
        }
      }
      if (inner === null || inner.has('Integrate')) return null;
      // ∫u dx = (v / v′) · (∫ g/x dx)[x → v]
      return this.cleanExpansionResult(
        ratio.mul(inner.subs({ [variable]: v }))
      );
    } catch {
      return null;
    }
  }

  /** R16: `∫ P(x)·csc(e+f·x)² dx` (and sec²) with P a trig-free polynomial in x,
   * closed by the elementary integration-by-parts reduction
   *   ∫P·csc(u)² = −P·cot(u)/f + (1/f)∫P′·cot(u) dx
   *   ∫P·sec(u)² =  P·tan(u)/f − (1/f)∫P′·tan(u) dx
   * (u = e+f·x, f = du/dx), routing the residual `∫P′·cot`/`∫P′·tan` back through
   * the driver — for P linear it bottoms out in `∫cot`/`∫tan` (bundled). Reached
   * only after every rule declined (CE has the poly×sin by-parts but not the
   * reciprocal-square analog, so `(c+d·x)·csc²` distributes and strands its
   * `x·csc²` piece). Fail-closed: returns null unless the residual closes AND
   * D(F) matches the integrand numerically, so a higher-degree P whose residual
   * needs PolyLog stays cleanly unsolved. Body wrapped in try/catch → null. */
  private polyTrigSquaredByParts(
    integrand: Expression,
    variable: string,
    depth: number
  ): Expression | null {
    const ce = this.ce;
    const x = ce.symbol(variable);
    // Cheap syntactic pre-filter: bail before the (allocating) deactivate +
    // normal-form pass unless a reciprocal-square trig candidate literally
    // occurs — a `Csc/Sec[…]²` or a `Sin/Cos[…]^-2` node. Keeps the fallback a
    // near-zero-cost no-op on the vast majority of trig subproblems (otherwise
    // the per-subproblem normalization overhead tips borderline slow-verifiers
    // over their deadline). Both active and inert heads are matched.
    if (!hasReciprocalSquareTrigCandidate(integrand)) return null;
    try {
      const inert = toTimesPower(ce, deactivateTrig(ce, integrand));
      if (inert.operator !== 'Multiply' || !inert.ops) return null;
      // Exactly one reciprocal-square trig factor of a LINEAR argument.
      let matched: { kind: 'sin' | 'cos'; arg: Expression } | null = null;
      const rest: Expression[] = [];
      for (const f of inert.ops) {
        const m: { kind: 'sin' | 'cos'; arg: Expression } | null =
          matched === null ? inverseSquareTrigFactor(f, variable) : null;
        if (m !== null) matched = m;
        else rest.push(f);
      }
      if (matched === null) return null;
      // Every other factor must be trig-free.
      if (rest.some((f) => containsInertTrig(f))) return null;
      const P = recanonicalize(
        ce,
        rest.length === 0 ? ce.One : ce._fn('Multiply', rest)
      );
      // P must be a polynomial in x (so the P′ recursion terminates).
      if (polyCoeffsX(P, variable) === null) return null;
      const u = matched.arg;
      const f = ce.function('D', [u, x]).evaluate();
      if (f.isSame(0) || f.has(variable)) return null;
      // V = ∫T² dx : sin^-2 → −cot(u)/f ; cos^-2 → tan(u)/f.
      const V =
        matched.kind === 'sin'
          ? ce.function('Cot', [u]).neg().div(f)
          : ce.function('Tan', [u]).div(f);
      const PV = ce.function('Multiply', [P, V]);
      const Pp = ce.function('D', [P, x]).evaluate();
      let F: Expression;
      if (Pp.isSame(0)) {
        F = PV;
      } else {
        const inner = this.intRec(
          recanonicalize(ce, ce.function('Multiply', [Pp, V])),
          variable,
          depth + 1
        );
        if (inner === null || inner.has('Integrate')) return null;
        F = ce.function('Subtract', [PV, inner]);
      }
      F = this.cleanExpansionResult(F);
      if (F.has('Integrate')) return null;
      if (!antiderivativeVerifies(ce, activateTrig(ce, F), integrand, variable))
        return null;
      return F;
    } catch {
      return null;
    }
  }

  /** R15: `∫ R(x)·sin(c+d·x) dx` (and cos) where R is a rational function of x
   * with all-LINEAR x-dependent denominator factors — closed by expanding R
   * into partial-fraction / poly-over-linear pieces (ExpandIntegrand) and
   * routing each `piece·sin` back through the driver, which closes the
   * single-piece forms via the Si/Ci rules and by-parts. Reached only after
   * every rule and the trig→exp fallback declined.
   *
   * R18 extension: when the plain linear expansion declines because an
   * x-dependent denominator factor is an irreducible/reducible QUADRATIC,
   * `expandRationalOverComplexLinears` splits it over its complex-conjugate
   * linear roots `(x−r)(x−r̄)`; each piece then closes to a COMPLEX Si/Ci
   * (evaluable since the 2026-07-09 complex-argument kernels) and the conjugate
   * pair recombines to a real antiderivative on the real axis. Gated by
   * `RUBI_NO_SICI_COMPLEX` (disables just the quadratic extension).
   *
   * Fail-closed with a numeric self-check: returns null unless every piece
   * closes AND D(ΣF) matches the integrand numerically at the deterministic
   * real-axis sample points — cubic-and-higher denominators, repeated quadratic
   * roots, and any non-verifying assembly stay cleanly unsolved. The whole body
   * is wrapped in try/catch (the native expansion machinery can throw on odd
   * inputs); any throw → null. */
  private rationalTrigSiCiFallback(
    integrand: Expression,
    variable: string,
    depth: number
  ): Expression | null {
    const ce = this.ce;
    try {
      // Fully deactivate so linear-arg trig is the inert `sin`/`cos` head, then
      // put in Times/Power normal form to inspect the product factors.
      const inert = toTimesPower(ce, deactivateTrig(ce, integrand));
      if (inert.operator !== 'Multiply' || !inert.ops) return null;
      // Exactly one bare inert sin/cos factor (power 1) of a LINEAR argument.
      const trigFactors = inert.ops.filter(
        (f) =>
          (f.operator === 'sin' || f.operator === 'cos') &&
          f.ops?.length === 1 &&
          polyDegreeX(f.ops[0], variable) === 1
      );
      if (trigFactors.length !== 1) return null;
      const trig = trigFactors[0];
      const rest = inert.ops.filter((f) => f !== trig);
      // Every other factor must be free of trig heads (the rational part).
      if (rest.some((f) => containsInertSinCos(f))) return null;
      const rational = recanonicalize(
        ce,
        rest.length === 1 ? rest[0] : ce._fn('Multiply', rest)
      );
      // Expand R into single-piece terms over LINEAR denominators (declines a
      // non-rational R, a non-linear/irreducible-quadratic denominator, or a
      // non-splitting single-piece rational — the last prevents re-entry).
      // R18: when the plain linear expansion declines because an x-dependent
      // denominator factor is an irreducible/reducible QUADRATIC, split it over
      // its complex-conjugate linear roots (x−r)(x−r̄) and expand THAT — the
      // pieces close to complex Si/Ci that recombine to a real antiderivative on
      // the real axis (the numeric D-check below is the acceptance bar).
      let pieces = expandRationalOverLinears(ce, rational, variable);
      if (pieces === null && !NO_SICI_COMPLEX)
        pieces = expandRationalOverComplexLinears(ce, rational, variable);
      if (pieces === null) return null;
      // Integrate each `piece·sin`; every piece must close.
      const parts: Expression[] = [];
      for (const p of pieces) {
        const term = recanonicalize(ce, ce._fn('Multiply', [p, trig]));
        const F = this.intRec(term, variable, depth + 1);
        if (F === null || F.has('Integrate')) return null;
        parts.push(F);
      }
      const F = this.cleanExpansionResult(
        parts.length === 1 ? parts[0] : ce.function('Add', parts)
      );
      if (F.has('Integrate')) return null;
      // Numeric self-check: D(F) must match the integrand at sample points
      // (via central differences on the ACTIVATED antiderivative — SinIntegral/
      // CosIntegral evaluate; a complex-Si result evaluates non-finite and is
      // declined). Decline unless it verifies.
      if (!antiderivativeVerifies(ce, activateTrig(ce, F), integrand, variable))
        return null;
      return F;
    } catch {
      return null;
    }
  }

  /** R17: `∫P(x)·R(trig(w)) dx` for P a polynomial in x, w = e+f·x linear, and R
   * a rational function of same-angle trig heads, closed by the single
   * exponential substitution y = E^{i·w}
   * (see `singleAngleExponentialPieces`) plus a linear-factor partial fraction,
   * routing each `∫P(x)·E^{k·i·w}/(a+b·E^{i·w})^s` piece back through the driver
   * (§2.2 / Chapter-3 / §8.8 telescope). Cheap syntactic pre-filter gates it to a
   * near-zero-cost no-op off its shape. Fail-closed: returns null unless every
   * piece closes AND D(ΣF) matches the integrand numerically (the central-
   * difference check on the ACTIVATED antiderivative — PolyLog/complex-log forms
   * evaluate but do not admit a symbolic derivative). Body wrapped try/catch. */
  private singleAngleTrigExpFallback(
    integrand: Expression,
    variable: string,
    depth: number
  ): Expression | null {
    if (!hasSingleAngleTrigRationalCandidate(integrand)) return null;
    const ce = this.ce;
    try {
      const pieces = singleAngleExponentialPieces(ce, integrand, variable);
      if (pieces === null) return null;
      const parts: Expression[] = [];
      for (const pc of pieces) {
        const term = recanonicalize(ce, pc);
        const F = this.intRec(term, variable, depth + 1);
        if (F === null || F.has('Integrate')) return null;
        parts.push(F);
      }
      const F = this.cleanExpansionResult(
        parts.length === 1 ? parts[0] : ce.function('Add', parts)
      );
      if (F.has('Integrate')) return null;
      if (!antiderivativeVerifies(ce, activateTrig(ce, F), integrand, variable))
        return null;
      return F;
    } catch {
      return null;
    }
  }

  /** R8: `∫P(x)·R(hyp(w)) dx` for P a nontrivial polynomial in x, w = c+d·x
   * linear, and R a rational function of same-angle hyperbolic heads,
   * closed by the single-exponential normalization y = E^{w} (see
   * `singleAngleHyperbolicExponentialPieces`) plus a linear-factor partial
   * fraction, routing each `∫P(x)·E^{k·w}/(a+b·E^{w})^s` piece back through the
   * driver (§2.2 / Chapter-3 / §8.8 PolyLog telescope). Cheap syntactic pre-filter
   * gates it to a near-zero-cost no-op off its shape. Fail-closed: returns null
   * unless every piece closes AND D(ΣF) matches the integrand — the BRANCH-SAFE
   * D-check (mixed-sign x points AND several parameter seeds) rejects a wrong-
   * branch `√(a²+b²)` residue. Unlike R17, F is already active (hyperbolics are
   * not inerted), so it is NOT wrapped in `activateTrig`. Body wrapped try/catch. */
  private singleAngleHyperbolicExpFallback(
    integrand: Expression,
    variable: string,
    depth: number
  ): Expression | null {
    const ce = this.ce;
    try {
      const pieces = singleAngleHyperbolicExponentialPieces(
        ce,
        integrand,
        variable
      );
      if (pieces === null) return null;
      const parts: Expression[] = [];
      for (const pc of pieces) {
        const term = recanonicalize(ce, pc);
        const F = this.intRec(term, variable, depth + 1);
        if (F === null || F.has('Integrate')) return null;
        parts.push(F);
      }
      const F = this.cleanExpansionResult(
        parts.length === 1 ? parts[0] : ce.function('Add', parts)
      );
      if (F.has('Integrate')) return null;
      // Branch-safe D-check: mixed-sign x, and three distinct parameter seeds so a
      // form correct on only one branch of the residual quadratic's `√(a²+b²)` is
      // rejected (fail-closed — the row stays cleanly unsolved).
      const xs = [0.37, -0.53, 0.83, -1.11, 1.29, -0.71];
      for (const seed of [0.41, 1.31, 0.73]) {
        // The other assignments of the parameters are checked once, with
        // the first seed: they cost two more evaluations of `F` per point.
        if (
          !antiderivativeVerifies(ce, F, integrand, variable, xs, seed, {
            otherAssignments: seed === 0.41,
          })
        )
          return null;
      }
      return F;
    } catch {
      return null;
    }
  }

  /** R27: `∫P(x)·Sin[u]^m·Cos[u]^k dx` for u = e+f·x linear and P a trig-free
   * factor (typically `x⁻¹`) — closed by reducing the SAME-ANGLE trig product to
   * a real multiple-angle sum (`circularTrigReduce`, see `polyTrigProductPieces`)
   * and distributing P, routing each `∫P·sin/cos(j·u)` piece back through the
   * driver (R15 Si/Ci closes the `/x` pieces, poly×sin by-parts the `xᵏ` ones).
   * Supplies the `Subst` inner integral of the inverse-sine reciprocal family
   * (5.1.2 #11 / 5.1.4 #45 `∫xⁿ·sinᵐ·cos^{2p+1}`, n=−1) that R15's single-sin/cos
   * and R16's csc²/sec² gates decline. Fail-closed: returns null unless every
   * piece closes AND D(ΣF) matches the integrand numerically, so a higher-degree
   * `/xᵏ` piece needing complex Si/Ci stays cleanly unsolved. Body try/catch →
   * null. */
  private polyTrigProductReduce(
    integrand: Expression,
    variable: string,
    depth: number
  ): Expression | null {
    const ce = this.ce;
    try {
      const pieces = polyTrigProductPieces(ce, integrand, variable);
      if (pieces === null) return null;
      const parts: Expression[] = [];
      for (const pc of pieces) {
        const term = recanonicalize(ce, pc);
        const F = this.intRec(term, variable, depth + 1);
        if (F === null || F.has('Integrate')) return null;
        parts.push(F);
      }
      const F = this.cleanExpansionResult(
        parts.length === 1 ? parts[0] : ce.function('Add', parts)
      );
      if (F.has('Integrate')) return null;
      if (!antiderivativeVerifies(ce, activateTrig(ce, F), integrand, variable))
        return null;
      return F;
    } catch {
      return null;
    }
  }

  /** R28a: `∫ P(x)·x^m·(a+b·xⁿ)^p dx` for p a non-integer half-integer, n ≥ 2,
   * and the numerator `P(x)·x^m` a Laurent polynomial with ≥ 2 distinct
   * monomials — closed by the linearity split (`mixedParityRadicalPieces`
   * distributes the numerator into `cⱼ·xʲ·(a+b·xⁿ)^p` pieces, each of which the
   * bundled binomial rules integrate) and summing. Supplies Rubi rule 2424,
   * whose residue-class regrouping RHS uses non-functional Sum/Coeff/Expon
   * operators and never fires in CE. Fail-closed: returns null unless every
   * piece closes AND D(ΣF) matches the integrand numerically (the central-
   * difference check — the same acceptance bar as R15/R27). Body try/catch →
   * null. */
  private mixedParityRadicalSplit(
    integrand: Expression,
    variable: string,
    depth: number
  ): Expression | null {
    const ce = this.ce;
    try {
      const pieces = mixedParityRadicalPieces(ce, integrand, variable);
      if (pieces === null) return null;
      const parts: Expression[] = [];
      for (const pc of pieces) {
        const term = recanonicalize(ce, pc);
        const F = this.intRec(term, variable, depth + 1);
        if (F === null || F.has('Integrate')) return null;
        parts.push(F);
      }
      const F = this.cleanExpansionResult(
        parts.length === 1 ? parts[0] : ce.function('Add', parts)
      );
      if (F.has('Integrate')) return null;
      if (!antiderivativeVerifies(ce, F, integrand, variable)) return null;
      return F;
    } catch {
      return null;
    }
  }

  /** R29: `∫R(hyp(v)) dx`, algebraic in one hyperbolic family with a common
   * linear argument `v` — closed by the substitution `u = Sinh[v]` / `Cosh[v]` /
   * `Tanh[v]` (see `algebraicHyperbolicSubstitutions`): each candidate rewrites
   * the integrand to a pure algebraic `∫R(u,√(a+b·u²)) du` (reusing `x` as `u`),
   * routes it through the driver — the bundled 1.1.2 quadratic-radical rules
   * close it in elementary artanh form — and back-substitutes `u → hyp(v)`. Try
   * each candidate; accept the first that closes AND passes the BRANCH-SAFE
   * (mixed-sign, so a wrong `u=Cosh` branch is caught) numeric D-check against
   * the ORIGINAL hyperbolic integrand. Fail-closed: a double-radical (elliptic)
   * or non-verifying subproblem → null. Body try/catch → null. */
  private algebraicHyperbolicSub(
    integrand: Expression,
    variable: string,
    depth: number
  ): Expression | null {
    const ce = this.ce;
    try {
      const cands = algebraicHyperbolicSubstitutions(ce, integrand, variable);
      for (const { g, back, signArg } of cands) {
        const G0 = this.intRec(recanonicalize(ce, g), variable, depth + 1);
        if (G0 === null || G0.has('Integrate')) continue;
        // On the `u = Cosh[v] ≥ 1` candidate, when `G0` has no value at
        // `u = 1`, split `√(u²−1)` so that a quotient such as
        // `√(u−1)/√(u²−1)` cancels and `G` has a value there. A `G0` with a
        // value at `u = 1` keeps its form.
        const G =
          signArg === undefined || exactValueAtOne(G0, variable) !== null
            ? G0
            : splitSqrtOfSquareMinusOne(ce, G0, variable);
        // An integrand even in `v` under `u = Cosh[v]`: `G(Cosh[v])` is even
        // too, so take `Sign[v]·(G(Cosh[v]) − G(1))`, an antiderivative on
        // both sides of `v = 0` (see `algebraicHyperbolicSubstitutions`).
        let back1 = G.subs({ [variable]: back });
        if (signArg !== undefined) {
          const G1 = valueAtOne(ce, G, variable);
          if (G1 === null) continue;
          // `Multiply` and `Add`, not `.mul()`, which would distribute the
          // sign over the terms of `G`.
          back1 = ce.function('Multiply', [
            ce.function('Sign', [signArg]),
            G1.is(0) ? back1 : ce.function('Add', [back1, G1.neg()]),
          ]);
        }
        const F = this.cleanExpansionResult(back1);
        if (F.has('Integrate')) continue;
        // Mixed-sign sample points: a `u=Cosh` substitution loses the sign of
        // Sinh = √(u²−1) for v<0, so the D-check MUST probe v<0 (negative x with
        // the seeded c,d) to reject a branch-wrong antiderivative.
        if (
          !antiderivativeVerifies(
            ce,
            F,
            integrand,
            variable,
            [0.37, -0.53, 0.83, -1.11, 1.29, -0.71, 1.71]
          )
        )
          continue;
        return F;
      }
      return null;
    } catch {
      return null;
    }
  }

  /** R30: `∫R(hyp(v)) dx`, R a rational (integer-power) function of hyperbolics
   * of a common linear argument `v` — closed by the `t = e^v` substitution with
   * the denominator kept FACTORED as `x^m·(x²+1)^p·(x²−1)^q·S(x)` (see
   * `hyperbolicRationalFactoredForm`): the bundled partial-fraction rules close
   * the factored form that the R26B normal-form retry, which expands the
   * denominator, cannot. Integrate the factored rational (reusing `x` as the exp
   * variable), back-substitute `x → e^v`, and accept only if the result passes a
   * BRANCH-SAFE D-check — mixed-sign x points AND several parameter seeds, since
   * the residual quadratic's `√(β²−4αγ)` arctan/artanh form is branch-hazardous
   * (a form that verifies on one parameter branch but not another is rejected).
   * Fail-closed: a non-closing subproblem or a failing D-check → null. Body
   * try/catch → null. */
  private hyperbolicRationalFactored(
    integrand: Expression,
    variable: string,
    depth: number
  ): Expression | null {
    const ce = this.ce;
    try {
      const r = hyperbolicRationalFactoredForm(ce, integrand, variable);
      if (r === null) return null;
      const inner = this.intRec(
        recanonicalize(ce, r.form),
        variable,
        depth + 1
      );
      if (inner === null || inner.has('Integrate')) return null;
      const F = this.cleanExpansionResult(
        r.ratio.mul(inner.subs({ [variable]: r.v }))
      );
      if (F.has('Integrate')) return null;
      // Branch-safe D-check: mixed-sign x, and three distinct parameter seeds so
      // a form correct on only one branch of the residual quadratic's radical is
      // rejected (fail-closed — the row stays cleanly unsolved).
      const xs = [0.37, -0.53, 0.83, -1.11, 1.29, -0.71];
      for (const seed of [0.41, 1.31, 0.73]) {
        // The other assignments of the parameters are checked once, with
        // the first seed: they cost two more evaluations of `F` per point.
        if (
          !antiderivativeVerifies(ce, F, integrand, variable, xs, seed, {
            otherAssignments: seed === 0.41,
          })
        )
          return null;
      }
      return F;
    } catch {
      return null;
    }
  }

  /** R31/R32: `∫f(x) dx` for a nested-radical / conjugate-radical integrand.
   * Lever B conjugate-rationalizes a `(c₁√L₁+c₂√L₂)^(−n)` factor; Lever A
   * iteratively substitutes `u = (a+b·x)^(1/k)` at the innermost linear radical
   * (see `fractionalPowerOfLinearSubstitution`), and Lever C (R32) performs an
   * Euler I substitution `t = √a·x + √Q` at a √(quadratic)-nested radical
   * (`√(x+√(x²+1))`, `eulerQuadraticSubstitution`), leaving a residual √-of-
   * linear the next Lever A iteration removes. The produced rational's
   * denominator is kept FACTORED (`factoredRationalPresentation`) and single-
   * quadratic-radical residuals are routed as-is, then back-substitutes and
   * unwinds the substitution stack. Accept only if the composed antiderivative
   * passes a
   * DOMAIN-AWARE numeric D-check against the ORIGINAL integrand (several point-
   * sets probing |x|<1, x>1, and x<0 — the substitutions restrict the domain).
   * Fail-closed: a non-closing subproblem or a failing D-check → null. Body
   * try/catch → null. */
  private nestedRadicalFallback(
    integrand: Expression,
    variable: string,
    depth: number
  ): Expression | null {
    const ce = this.ce;
    try {
      // Lever B — conjugate rationalization (same variable, no back-substitution).
      const conj = conjugateRadicalRationalization(ce, integrand, variable);
      if (conj !== null) {
        const G = this.intRec(recanonicalize(ce, conj), variable, depth + 1);
        if (G !== null && !G.has('Integrate')) {
          const F = this.cleanExpansionResult(G);
          if (
            !F.has('Integrate') &&
            verifyNestedAntiderivative(ce, F, integrand, variable)
          )
            return F;
        }
      }

      // Lever A / Lever C — iterated substitution loop. Two passes: the FIRST
      // uses Lever A alone (the pure R31 path — this keeps R31 byte-identical:
      // cases that close via linear-radical substitution + routing never see the
      // Euler lever). Only if that fails to close is a SECOND pass run with Lever
      // C (R32 Euler I) enabled, so a √(quadratic)-nested radical (#9) that Lever
      // A cannot touch is rescued without diverting any case R31 already closed.
      // The second pass is NOT short-circuited on "pass 1 already ran Lever A":
      // Lever C fires precisely where Lever A returns null (that is how #9 opens,
      // with zero Lever-A steps), and an intermediate produced by a Lever-A step
      // can itself become Euler-nested — so a cheap gate on the ORIGINAL
      // integrand could skip a legitimate close. The redundant re-run only costs
      // a repeated Lever-A grind on the small set of candidates that pass the
      // pre-filter, apply Lever A, yet fail to verify; correctness is unaffected.
      const F1 = this.leverSubstitutionLoop(integrand, variable, depth, false);
      if (F1 !== null) return F1;
      if (!NO_R32)
        return this.leverSubstitutionLoop(integrand, variable, depth, true);
      return null;
    } catch {
      return null;
    }
  }

  /** One pass of the R31/R32 substitution loop: iterated Lever A (and, when
   * `useEuler`, Lever C after Lever A declines within an iteration), then route
   * the residual (FACTORED if rational, single-quadratic-radical as-is), take its
   * integral, unwind the substitution stack, and fail-closed on a domain-aware
   * D-check. Returns the verified antiderivative or null. */
  private leverSubstitutionLoop(
    integrand: Expression,
    variable: string,
    depth: number,
    useEuler: boolean
  ): Expression | null {
    const ce = this.ce;
    // Order per iteration: Lever A (fractional-power-of-linear) first, then
    // Lever C (Euler I for a √(quadratic)-nested radical) — the Euler step leaves
    // a residual √-of-linear the NEXT iteration's Lever A removes.
    const backs: Expression[] = [];
    let current = integrand;
    for (let iter = 0; iter < 5; iter++) {
      if (rationalFnQ(current, variable)) break;
      let sub = fractionalPowerOfLinearSubstitution(ce, current, variable);
      if (sub === null && useEuler)
        sub = eulerQuadraticSubstitution(ce, current, variable);
      if (sub === null) break;
      backs.push(sub.back);
      current = sub.g;
    }
    if (backs.length === 0) return null; // no lever applied

    // A fully rationalized integrand: hand its FACTORED presentation to the
    // driver (the bundled partial-fraction rules close the factored form).
    // A single-quadratic-radical residual (`2u·√(u²+u−1)/(u²−1)²`) is routed
    // as-is — the bundled 1.1.2 quadratic-radical rules close it.
    let routed = current;
    if (rationalFnQ(current, variable)) {
      const fac = factoredRationalPresentation(ce, current, variable);
      if (fac !== null) routed = fac;
    }
    const G = this.intRec(recanonicalize(ce, routed), variable, depth + 1);
    if (G === null || G.has('Integrate')) return null;
    // Unwind the substitution stack: replace the reused variable with the
    // deepest back-expression first, then outward, reintroducing the original x.
    let F = G;
    for (let i = backs.length - 1; i >= 0; i--)
      F = F.subs({ [variable]: backs[i] });
    F = this.cleanExpansionResult(F);
    if (F.has('Integrate')) return null;
    if (!verifyNestedAntiderivative(ce, F, integrand, variable)) return null;
    return F;
  }

  /** Clean the exponential-fallback antiderivative: collect like terms via a
   * bounded simplify (the raw expansion repeats `c·x` once per exponential
   * term, which otherwise bloats high-degree results past the verifier's leaf
   * cap), then fold the stray `ln(e)` the Chapter-2 rules leave. The value is
   * unchanged; this only tidies and shrinks the form. Order matters: simplify
   * FIRST (it collapses the huge expansion to a handful of terms in ~ms),
   * THEN fold `ln(e)` on the now-small result — the fold rebuilds (and so
   * re-canonicalizes, dropping the `·1`) cheaply once the form is small.
   * Bounded by a step budget of its own so a pathological simplify can't
   * overrun. */
  private cleanExpansionResult(F: Expression): Expression {
    const ce = this.ce;
    let simplified = F;
    try {
      simplified = ce._withBudget(
        {
          ms: this.subSearchHangMs(),
          steps: CLEAN_EXPANSION_STEP_BUDGET,
          label: 'rubi:clean-expansion',
        },
        () => F.simplify()
      );
    } catch (e) {
      // A cancellation that is not a timeout (an abort, an iteration or
      // recursion limit) is thrown again. An expired enclosing span owns the
      // timeout, even when that span has no label (its error then has no
      // attribution, as Rubi's own errors).
      throwIfCallerCancellation(e, ce._deadlineFrame);
      if (!isRubiOwnedCancellation(e, 'rubi:clean-expansion')) throw e;
      // budget spent — keep the unsimplified form
      this.noteHang(e, 'rubi:clean-expansion');
    }
    return foldLnExponentialE(ce, simplified);
  }
}

/** Fast syntactic pre-filter for the R16 poly×csc²/sec² by-parts fallback: does
 * a reciprocal-square trig node (`Csc/csc[…]²`, `Sec/sec[…]²`, or `Sin/sin[…]^-2`,
 * `Cos/cos[…]^-2`) literally occur? Purely structural (no allocation / no
 * deactivation) so the fallback stays a near-zero-cost no-op off its shape. */
function hasReciprocalSquareTrigCandidate(e: Expression): boolean {
  if (e.operator === 'Power' && e.ops && e.ops.length === 2) {
    const base = e.ops[0].operator;
    const exp = e.ops[1];
    if (
      (base === 'Csc' || base === 'csc' || base === 'Sec' || base === 'sec') &&
      exp.isSame(2)
    )
      return true;
    if (
      (base === 'Sin' || base === 'sin' || base === 'Cos' || base === 'cos') &&
      exp.isSame(-2)
    )
      return true;
  }
  return (e.ops ?? []).some(hasReciprocalSquareTrigCandidate);
}

/** Fast syntactic pre-filter for the R27 poly×trig-product reduction fallback:
 * does a GENUINE same-angle trig product/power literally occur — a `Sin/Cos[…]`
 * raised to an integer power ≥ 2, or a `Multiply` with total sin/cos degree ≥ 2?
 * Purely structural (no allocation / no deactivation), matching both active
 * (`Sin`/`Cos`) and inert (`sin`/`cos`) heads, so the fallback stays a
 * near-zero-cost no-op off its shape (the single-sin/cos degree-1 shape is
 * R15's domain and is deliberately NOT matched here). */
function trigFactorDegree(f: Expression): number {
  const op = f.operator;
  if (op === 'Sin' || op === 'sin' || op === 'Cos' || op === 'cos') return 1;
  if (op === 'Power' && f.ops && f.ops.length === 2) {
    const b = f.ops[0].operator;
    const e = f.ops[1];
    if (
      (b === 'Sin' || b === 'sin' || b === 'Cos' || b === 'cos') &&
      isNumber(e) &&
      e.isInteger === true &&
      typeof e.re === 'number' &&
      e.re >= 1
    )
      return e.re;
  }
  return 0;
}
function hasTrigProductCandidate(e: Expression): boolean {
  if (trigFactorDegree(e) >= 2) return true;
  if (e.operator === 'Multiply' && e.ops) {
    let deg = 0;
    for (const f of e.ops) deg += trigFactorDegree(f);
    if (deg >= 2) return true;
  }
  return (e.ops ?? []).some(hasTrigProductCandidate);
}

/** The symbols that the numeric checks do not treat as free parameters. */
const KNOWN_SYMBOLS = new Set([
  'Pi',
  'ExponentialE',
  'ImaginaryUnit',
  'GoldenRatio',
  'EulerGamma',
  'CatalanConstant',
  'True',
  'False',
  'Nothing',
]);

/** The symbols of `exprs` other than `variable` and `KNOWN_SYMBOLS`, in the
 * order they first occur. */
function freeParameters(exprs: Expression[], variable: string): string[] {
  const names: string[] = [];
  const collect = (e: Expression): void => {
    if (
      e.symbol &&
      e.symbol !== variable &&
      !KNOWN_SYMBOLS.has(e.symbol) &&
      !names.includes(e.symbol)
    )
      names.push(e.symbol);
    (e.ops ?? []).forEach(collect);
  };
  exprs.forEach(collect);
  return names;
}

/** `G` with each `√(u²−1)` replaced by `√(u−1)·√(u+1)`, where `u` is
 * `variable`, and each quotient rebuilt with `.div()`, which cancels a factor
 * common to its numerator and denominator. The two forms are equal for
 * `u ≥ 1`, which holds on the R29 `u = Cosh[v]` substitution. The answer of
 * the bundled rules for `∫√(a + a/u)/√(u²−1) du` has the factor
 * `√(u−1)/√(u²−1)`, which is `0/0` at `u = 1`; the rewrite reduces it to
 * `1/√(u+1)`. */
function splitSqrtOfSquareMinusOne(
  ce: ComputeEngine,
  G: Expression,
  variable: string
): Expression {
  const isSquareMinusOne = (e: Expression): boolean => {
    const c = polyCoeffsX(e, variable);
    return (
      c !== null &&
      c.length === 3 &&
      c[0].isSame(-1) &&
      c[1].isSame(0) &&
      c[2].isSame(1)
    );
  };
  const u = ce.symbol(variable);
  const walk = (e: Expression): Expression => {
    if (!e.ops || !e.has(variable)) return e;
    if (e.operator === 'Sqrt' && isSquareMinusOne(e.ops[0]))
      return ce.function('Multiply', [
        ce.function('Sqrt', [u.sub(ce.One)]),
        ce.function('Sqrt', [u.add(ce.One)]),
      ]);
    const ops = e.ops.map(walk);
    if (e.operator === 'Divide' && ops.length === 2) return ops[0].div(ops[1]);
    return ce.function(e.operator, ops);
  };
  return walk(G);
}

/** The value at `variable = 1` of the antiderivative `G` of the R29 `u =
 * Cosh[v]` substitution, which `algebraicHyperbolicSub` subtracts to make
 * `Sign[v]·(G(Cosh[v]) − G(1))` continuous at `v = 0`. It is `G` with 1 for
 * `variable` when that has a finite value for each sample assignment of the
 * parameters. A form such as `√(u−1)·√(u+1)/√(u²−1)` gives `0/0` at `u = 1`;
 * the value is then 0 when `G(1 + 10⁻¹²)` is near 0 for each assignment,
 * as for `arsinh(√(u−1))`. Otherwise null: the caller declines. */
function valueAtOne(
  ce: ComputeEngine,
  G: Expression,
  variable: string
): Expression | null {
  const exact = exactValueAtOne(G, variable);
  if (exact !== null) return exact;
  const near = G.subs({ [variable]: 1 + 1e-12 });
  if (
    sampleAssignments(G, variable).every((sub) => {
      const m = finiteMagnitude(near, sub);
      return m !== null && m < 1e-4;
    })
  )
    return ce.Zero;
  return null;
}

/** `G` with 1 for `variable` when that has a finite value for each sample
 * assignment of the parameters, otherwise null. */
function exactValueAtOne(G: Expression, variable: string): Expression | null {
  const exact = G.subs({ [variable]: 1 });
  return sampleAssignments(G, variable).every(
    (sub) => finiteMagnitude(exact, sub) !== null
  )
    ? exact
    : null;
}

/** Three sample assignments of the free parameters of `G` (every symbol
 * other than `variable`), each parameter a distinct value. */
function sampleAssignments(
  G: Expression,
  variable: string
): Record<string, number>[] {
  const names = freeParameters([G], variable);
  return [0.41, 1.31, 0.73].map((seed) => {
    const sub: Record<string, number> = {};
    names.forEach((name, i) => (sub[name] = seed + 0.53 * i));
    return sub;
  });
}

/** The magnitude of the numeric value of `e` under `sub`, or null when that
 * value is not a finite number. */
function finiteMagnitude(
  e: Expression,
  sub: Record<string, number>
): number | null {
  const v = e.subs(sub).N();
  if (!isNumber(v)) return null;
  const re = v.re;
  const im = v.im ?? 0;
  if (typeof re !== 'number' || !Number.isFinite(re) || !Number.isFinite(im))
    return null;
  return Math.hypot(re, im);
}

/** Numeric self-check of the fallbacks: verify D(F) ≈ integrand by CENTRAL
 * DIFFERENCES at several sample points, with every free parameter fixed to a
 * distinct sample value. Central differences avoid needing a symbolic
 * derivative of SinIntegral/CosIntegral, and cancel the integration constant.
 * `F` is passed activated by the caller; the integrand is activated here so
 * its trig heads evaluate.
 *
 * The first assignment gives the parameters, in the order they occur,
 * `paramSeed`, `paramSeed + 0.53`, and so on. On it the check returns false
 * on any non-finite evaluation (a complex-Si antiderivative evaluates
 * non-finite over the real samples → declined) or any mismatch, and requires
 * at least `MIN_OK` agreements.
 *
 * An answer whose branch depends on the order or the sign of two parameters
 * can be right on that assignment alone: an antiderivative of
 * `√(a + b·sinh x)` was right for `a < b` and the negative of the correct one
 * for `a > b` (CE-2390). So the check also runs on the same values in the
 * reverse order, and on the values with the sign of every second parameter
 * changed, starting with the first. On these two assignments only the points
 * where the integrand is a finite real number and `F` has a finite value are
 * compared, and an assignment with fewer than `MIN_OK` such points decides
 * nothing: the parameters may be outside the real domain of the integrand
 * there. A mismatch at a compared point rejects the answer. A caller that
 * checks several seeds turns these two assignments off for all but one
 * (`otherAssignments: false`). */
export function antiderivativeVerifies(
  ce: ComputeEngine,
  F: Expression,
  integrand: Expression,
  variable: string,
  xs: number[] = [0.37, 0.83, 1.29, 1.71, 2.13],
  paramSeed = 0.41,
  options: { otherAssignments?: boolean } = {}
): boolean {
  const target = activateTrig(ce, integrand);
  const names = freeParameters([F, target], variable);
  const values = names.map((_, i) => paramSeed + 0.53 * i);
  const h = 1e-4;
  const MIN_OK = 3;
  const finite = (v: unknown): v is number =>
    typeof v === 'number' && Number.isFinite(v);

  // The number of points of an assignment where the derivative of `F` was
  // compared with the integrand, and whether one of them disagreed. A point
  // has no comparison when a value is not finite, and, unless `everyPoint`,
  // when the integrand is not real; with `everyPoint` such a point is a
  // failure (`null`).
  const compare = (
    assignment: number[],
    everyPoint: boolean
  ): { compared: number; mismatch: boolean } | null => {
    const sub: Record<string, number> = {};
    names.forEach((name, i) => (sub[name] = assignment[i]));
    let compared = 0;
    let mismatch = false;
    for (const xv of xs) {
      let values: [number, number, number, number] | null = null;
      try {
        const tv = target.subs({ ...sub, [variable]: xv }).N();
        if (isNumber(tv) && (everyPoint || (tv.im ?? 0) === 0)) {
          const fp = F.subs({ ...sub, [variable]: xv + h }).N();
          const fm = F.subs({ ...sub, [variable]: xv - h }).N();
          if (isNumber(fp) && isNumber(fm))
            values = [
              ((fp.re as number) - (fm.re as number)) / (2 * h),
              ((fp.im ?? 0) - (fm.im ?? 0)) / (2 * h),
              tv.re,
              tv.im ?? 0,
            ];
        }
      } catch {
        values = null;
      }
      if (values === null || !values.every(finite)) {
        if (everyPoint) return null;
        continue;
      }
      const [dr, di, tr, ti] = values;
      compared++;
      if (
        Math.abs(dr - tr) > 1e-4 * (1 + Math.abs(tr)) ||
        Math.abs(di - ti) > 1e-4 * (1 + Math.abs(ti))
      ) {
        mismatch = true;
        if (everyPoint) break;
      }
    }
    return { compared, mismatch };
  };

  const first = compare(values, true);
  if (first === null || first.mismatch || first.compared < MIN_OK) return false;
  if (names.length === 0 || options.otherAssignments === false) return true;
  const others: number[][] = [];
  if (names.length > 1) others.push([...values].reverse());
  others.push(values.map((v, i) => (i % 2 === 0 ? -v : v)));
  for (const assignment of others) {
    const r = compare(assignment, false);
    if (r !== null && r.mismatch && r.compared >= MIN_OK) return false;
  }
  return true;
}

/** Domain-aware D-check for the R31 nested-radical fallback. The family's
 * substitutions restrict the real domain — `|x|<1` (#2, conjugate), `x>1` (the
 * `(x²−1)` residuals of #17/#18), `x<0` (#12) — and `antiderivativeVerifies`
 * rejects a point-set the moment ANY sampled point evaluates non-finite (outside
 * the domain). So try several point-sets, each entirely inside one branch of the
 * family's domain (and clear of the antiderivative's log/arctan poles), and
 * accept if ANY set verifies. Purely an acceptance bar — fail-closed, so an
 * out-of-scope integrand that produces a wrong-branch or non-verifying result on
 * every set stays cleanly unsolved. */
function verifyNestedAntiderivative(
  ce: ComputeEngine,
  F: Expression,
  integrand: Expression,
  variable: string
): boolean {
  const pointSets: number[][] = [
    [0.3, 0.5, 0.7], // |x|<1, x>0 (conjugate #2, small-x radicals)
    [2.1, 2.6, 3.1], // x>1, clear of the x=1 residual pole (#10/#11/#17/#18)
    [-0.3, -0.5, -0.7], // -1<x<0 (#12)
    [-0.4, -0.6, -0.8], // -1<x<0 alt seeds
    [1.3, 1.6, 1.9], // 1<x<2
  ];
  for (const xs of pointSets)
    if (antiderivativeVerifies(ce, F, integrand, variable, xs)) return true;
  return false;
}

/** Rewrite uncollected polynomial Add factors of a (normal-form) integrand
 * as Σ Coeff·x^k with x-free coefficients; null when nothing changes. */
function collectPolyFactors(
  ce: ComputeEngine,
  integrand: Expression,
  variable: string
): Expression | null {
  const X = ce.symbol(variable);
  const collect = (u: Expression): Expression | null => {
    if (u.operator !== 'Add' || !u.ops || u.ops.length < 2) return null;
    const coeffs = polyCoeffsX(recanonicalize(ce, u), variable);
    if (coeffs === null) return null;
    const terms: Expression[] = [];
    coeffs.forEach((c, k) => {
      if (c.isSame(0)) return;
      terms.push(
        k === 0
          ? c
          : ce._fn('Multiply', [
              c,
              k === 1 ? X : ce._fn('Power', [X, ce.number(k)]),
            ])
      );
    });
    if (terms.length === 0) return ce.Zero;
    const out = terms.length === 1 ? terms[0] : ce._fn('Add', terms);
    // adopt only when structurally different (loop safety; the memo in
    // intRec is the backstop)
    return out.toString() === u.toString() ? null : out;
  };

  const factors =
    integrand.operator === 'Multiply' && integrand.ops
      ? [...integrand.ops]
      : [integrand];
  let changed = false;
  const out = factors.map((f) => {
    const direct = collect(f);
    if (direct !== null) {
      changed = true;
      return direct;
    }
    if (f.operator === 'Power' && f.ops) {
      const base = collect(f.ops[0]);
      if (base !== null) {
        changed = true;
        return ce._fn('Power', [base, f.ops[1]]);
      }
    }
    return f;
  });
  if (!changed) return null;
  return out.length === 1 ? out[0] : ce._fn('Multiply', out);
}
