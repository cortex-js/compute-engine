/**
 * Return a numerical approximation of the integral
 * of the function `f` from `a` to `b` using Monte Carlo integration.
 *
 * Thoughts for future improvements:
 * - use a MISER algorithm to improve the accuracy
 * - use a stratified sampling to improve the accuracy
 * - use a quasi-Monte Carlo method to improve the accuracy
 * - use a Markov Chain Monte Carlo method to improve the accuracy
 * - use a Metropolis-Hastings algorithm to improve the accuracy
 * - use a Hamiltonian Monte Carlo algorithm to improve the accuracy
 * - use a Gibbs sampling algorithm to improve the accuracy
 *
 *
 * See:
 * - https://64.github.io/monte-carlo/
 *
 */
import {
  checkDeadline,
  getAmbientDeadline,
  withAmbientDeadline,
  type DeadlineFrame,
} from '../../common/interruptible.js';

/**
 * Rounds the error to 2 significant digits, and rounds the estimate
 * to the same decimal place as the error.
 * Returns an object with the rounded estimate and error.
 */
function roundEstimateToError(
  estimate: number,
  error: number
): { estimate: number; error: number } {
  if (error === 0) return { estimate, error };
  // Get the order of magnitude of the error
  const absError = Math.abs(error);
  const order = Math.floor(Math.log10(absError));
  // We want two significant digits for error
  const errorSigDigits = 2;
  const factor = Math.pow(10, order - (errorSigDigits - 1));
  // Round error to 2 significant digits
  const roundedError = Math.round(error / factor) * factor;
  // Now, round estimate to the same decimal place as the error
  // Find how many decimal places are needed
  const decimals = Math.max(0, -(order - (errorSigDigits - 1)));
  const roundedEstimate = Number(estimate.toFixed(decimals));
  return { estimate: roundedEstimate, error: roundedError };
}

/**
 * @param draw the source of uniform `[0, 1)` reals. Defaults to `Math.random`,
 * which keeps every existing caller — including external ones, since this
 * function is published through `src/numerics.ts` — behaving exactly as before.
 *
 * The engine passes `ce._substream(tag)` instead: a private stream derived
 * from the ambient `WithRandomSeed` frame that consumes NO indices from it, so
 * a seeded integral replays without shifting a sibling `Random()` draw. It has
 * to be a sub-stream rather than `ce._random` because the sampling loop below
 * can stop at a deadline (an internal sub-budget can catch that timeout and
 * continue), so charging its samples to the frame would make replay depend
 * on wall-clock time. See
 * `docs/RANDOMNESS-MODEL.md`.
 *
 * The 32-sample all-non-finite probe draws from the same source, deliberately:
 * it is part of the estimator's deterministic behavior, and excluding it would
 * make replay depend on whether the probe bailed early.
 */
export function monteCarloEstimate(
  f: (x: number) => number,
  a: number,
  b: number,
  n = 1e5,
  deadline?: number | DeadlineFrame,
  draw: () => number = Math.random
): { estimate: number; error: number } {
  // Nested integration: a call reached through compiled code (e.g. the
  // inner integral of a double integral, via `_SYS.integrate`) has no
  // deadline of its own — inherit the ambient one so the whole nest stays
  // bounded.
  deadline ??= getAmbientDeadline();

  let sampler: () => number;
  if (a === -Infinity && b === Infinity) {
    // Transform: x = tan(π(u - 1/2)), u ∈ (0,1) → x ∈ (-∞, +∞)
    // |dx/du| = π(1 + x²)
    // Estimator: f(x) * |dx/du| = f(x) * π(1 + x²)
    sampler = () => {
      const u = draw();
      const x = Math.tan(Math.PI * (u - 0.5));
      return f(x) * Math.PI * (1 + x * x);
    };
  } else if (a === -Infinity) {
    // Transform: x = b + ln(u), u ∈ (0,1) → x ∈ (-∞, b]
    // |dx/du| = 1/u
    // Estimator: f(x) * |dx/du| = f(x) / u
    sampler = () => {
      const u = draw();
      return f(b + Math.log(u)) / u;
    };
  } else if (b === Infinity) {
    // Transform: x = a - ln(u), u ∈ (0,1) → x ∈ [a, +∞)
    // |dx/du| = 1/u
    // Estimator: f(x) * |dx/du| = f(x) / u
    sampler = () => {
      const u = draw();
      return f(a - Math.log(u)) / u;
    };
  } else {
    // Finite interval [a, b]: standard uniform sampling
    sampler = () => f(a + draw() * (b - a));
  }

  // Fail fast on an integrand that is non-finite EVERYWHERE. The usual cause
  // is an unbound variable reaching a compiled artifact as `undefined`, making
  // the integrand identically `NaN`: adaptive quadrature can never converge on
  // it, so it falls through to here and pays the full sample budget — 1e7
  // evaluations, ~250–450 ms per call — to produce a `NaN` that was decidable
  // in microseconds. Only an ALL-non-finite probe bails; an integrand with a
  // genuine endpoint singularity is non-finite at some samples and must still
  // be integrated.
  let anyFinite = false;
  withAmbientDeadline(deadline, () => {
    for (let i = 0; i < 32 && !anyFinite; i++)
      if (Number.isFinite(sampler())) anyFinite = true;
  });
  if (!anyFinite) return { estimate: NaN, error: NaN };

  let sum = 0;
  let sumSq = 0;
  let taken = 0;
  withAmbientDeadline(deadline, () => {
    for (let i = 0; i < n; i++) {
      // Check every 64 samples: cheap integrands pay ~Date.now()/64 per
      // sample; expensive integrands (e.g. nested integrals) overshoot the
      // deadline by at most 64 samples, and a nested deadline-aware call
      // throws at the next sample anyway through the ambient deadline. An
      // expired deadline throws the timeout: the deadline belongs to the
      // caller, and the mean of the samples taken so far is not the
      // requested estimate (`docs/TIMEOUT-MODEL.md` §2).
      //
      // A `NaN` sum stays `NaN`, so the estimate is `NaN` whatever the
      // remaining samples are: stop at the same check. An integrand that is
      // `NaN` on a part of the range (outside its real domain) would
      // otherwise draw the whole budget, 1e7 samples, to give the same `NaN`.
      if ((i & 0x3f) === 0) {
        if (Number.isNaN(sum)) break;
        checkDeadline(deadline);
      }
      const val = sampler();
      sum += val;
      sumSq += val * val;
      taken++;
    }
  });
  if (Number.isNaN(sum)) return { estimate: NaN, error: NaN };

  const mean = sum / taken;
  const variance = (sumSq - taken * mean * mean) / (taken - 1);
  const stdError = Math.sqrt(variance / taken);

  // Only the finite-interval case needs (b - a) scaling.
  // The transformed cases already incorporate the measure via Jacobian.
  const scale = isFinite(a) && isFinite(b) ? b - a : 1;

  const estimate = mean * scale;
  const error = stdError * scale;

  const rounded = roundEstimateToError(estimate, error);
  return rounded;
}
