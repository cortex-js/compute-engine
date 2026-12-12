// Loader for the opt-in Rubi integration rule driver. `loadIntegrationRules`
// compiles the bundled corpus and registers a rule-driven
// integration provider on the engine; thereafter `ce.parse('\\int…').evaluate()`
// consults the Rubi rules before the built-in antiderivative (which still
// covers what the rules don't, e.g. Gaussian/Fresnel integrals).
//
// Usage:
// ```ts
// import { ComputeEngine } from '@cortex-js/compute-engine';
// import { loadIntegrationRules } from '@cortex-js/compute-engine/integration-rules';
//
// const ce = new ComputeEngine();
// loadIntegrationRules(ce);
// ce.parse('\\int x \\sqrt{1+x} \\, dx').evaluate();
// ```

import RUBI_RULES_DATA from './rubi-rules-data.json';

import type {
  Expression as BoxedExpression,
  IComputeEngine as ComputeEngine,
  RuleSteps,
} from '../global-types.js';
import type { Expr as Expression, RubiRuleDoc } from './types.js';
import { compileRuleDocs, type CompileResult } from './compile.js';
import {
  DEFAULT_TIME_LIMIT_MS,
  RubiDriver,
  invalidResultReason,
  type IntStepRecord,
} from './driver.js';

export interface IntegrationRulesLoadOptions {
  /** Optional final rewrite of a closed primitive. Supply
   * `simplifyAntiderivative` from the identities plugin for guarded Fungrim
   * rewrites. The callback must preserve the value on the original domain. */
  postprocess?: (primitive: BoxedExpression) => BoxedExpression;
  /** Per-integral step budget of the rule driver (default `RUBI_STEP_BUDGET`,
   * 300,000): a non-negative integer, or `Infinity` for no budget (the
   * wall-clock limit then decides). This budget decides when the driver gives up on an integrand,
   * so the answer is the same on every machine: an integral that needs more
   * steps stays unevaluated everywhere. A step is one deadline check of the
   * engine: an entry of the rule recursion, one rule tried, 1024 steps of the
   * rule matcher, a checkpoint of the engine code a rule runs. */
  stepBudget?: number;
  /** Per-integral wall-clock limit of the rule driver, in milliseconds
   * (default 120000). Only a guard against a hang in code that does not count
   * steps: the step budget, not this limit, normally decides when the driver
   * gives up. The two bounded sub-searches of the driver get one sixth of
   * this limit each (20 s for the default). On a very slow or loaded machine, raise
   * this limit so that it cannot stop a search that the step budget
   * allows: when it stops a search, the integral can stay unevaluated on that
   * machine and close on a faster one. */
  timeLimitMs?: number;
}

export interface IntegrationRulesLoadReport {
  /** Number of compiled (match-ready) rules registered. */
  ruleCount: number;
  /** Number of corpus rules skipped at compile time. */
  skipped: number;
  /** The skipped corpus rules, each with the reason it could not compile
   * (e.g. `slots folded away by canonicalization`). Reported honestly on
   * cached (idempotent re-load) calls too — the compile result is cached, so
   * the reasons are not lost after the first call. */
  skippedRules: { id: string; reason: string }[];
}

// Cache the full compile result
// (rules + skip reasons) per engine so repeated `loadIntegrationRules(ce)`
// calls (idempotent) don't recompile AND still report the honest skip count.
const compiledCache = new WeakMap<object, CompileResult>();

/**
 * Compile the bundled Rubi rules and register them as the engine's symbolic
 * integration provider. Idempotent per engine (re-registers the provider,
 * reusing the cached compiled rules).
 */
export function loadIntegrationRules(
  ce: ComputeEngine,
  options?: IntegrationRulesLoadOptions
): IntegrationRulesLoadReport {
  const stepBudget = options?.stepBudget;
  const postprocess = options?.postprocess;
  if (
    stepBudget !== undefined &&
    !(
      stepBudget === Infinity ||
      (Number.isInteger(stepBudget) && stepBudget >= 0)
    )
  )
    throw new RangeError(
      `loadIntegrationRules: stepBudget must be a non-negative integer or Infinity, not ${stepBudget}`
    );
  let result = compiledCache.get(ce);
  if (!result) {
    result = compileRuleDocs(ce, RUBI_RULES_DATA as unknown as RubiRuleDoc[]);
    compiledCache.set(ce, result);
  }
  const compiled = result.rules;
  const skipped = result.skipped;
  const driver = new RubiDriver(ce, compiled, {
    timeLimitMs: options?.timeLimitMs ?? DEFAULT_TIME_LIMIT_MS,
    stepBudget,
  });

  ce._integrationProvider = (
    integrand: Expression,
    variable: string,
    trace?: RuleSteps
  ) => {
    // The `Integrate` evaluator passes the integrand wrapped in
    // `Function`/`Block`/`Delimiter` scaffolding; the rule driver wants the
    // bare integrand (the built-in antiderivative unwraps these too).
    let f = integrand;
    while (
      f.operator === 'Function' ||
      f.operator === 'Block' ||
      f.operator === 'Delimiter'
    ) {
      // The value of a block of several statements is not its first operand.
      if (f.operator === 'Block' && f.nops !== 1) return null;
      f = f.op1!; // Function/Block/Delimiter always have a first operand
    }
    // Only accumulate a step trace when `explain('Integrate')` asked for one.
    const records: IntStepRecord[] | undefined = trace ? [] : undefined;
    const result = driver.int(f, variable, records);
    // Only a fully-closed antiderivative is usable; a residual inert
    // `Integrate` means the rules couldn't finish — defer to the built-in
    // antiderivative instead of returning a partial result. A result that
    // divides by 0 or carries an `Error` node is also deferred: the driver
    // rejects such a rule result, but a fallback of the driver (a
    // back-substitution, the native rational fallback) can still build one.
    if (
      result === null ||
      containsIntegrate(result) ||
      invalidResultReason(result) !== null
    )
      return null;
    if (trace && records) {
      // Replay before the optional rewrite. The caller accounts for any
      // further simplification by the Integrate evaluator.
      for (const s of driver.replayTrace(records)) trace.push(s);
    }
    if (!postprocess) return result;
    let candidate: BoxedExpression;
    try {
      candidate = postprocess(result);
    } catch (error) {
      // A failed optional rewrite must not discard a closed primitive.
      // Cancellation can cross the boundary between plugin bundles.
      if (error instanceof Error && error.name === 'CancellationError')
        throw error;
      return result;
    }
    if (
      !candidate ||
      candidate.engine !== ce ||
      candidate.isSame(result) ||
      !candidate.isValid ||
      containsIntegrate(candidate) ||
      invalidResultReason(candidate) !== null
    )
      return result;
    trace?.push({ value: candidate, because: 'integrate.simplify' });
    return candidate;
  };

  return {
    ruleCount: compiled.length,
    skipped: skipped.length,
    skippedRules: skipped,
  };
}

/** True if the expression tree contains an `Integrate` node. */
function containsIntegrate(e: Expression): boolean {
  if (e.operator === 'Integrate') return true;
  return e.ops?.some(containsIntegrate) ?? false;
}
