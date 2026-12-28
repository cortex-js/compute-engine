/** The numeric quadrature of one integrand on one interval, shared by
 *  `Integrate`, `NIntegrate`, the contour integrals and compiled code. Used by
 *  `calculus.ts` and `integrate.ts`; imports neither. */
import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import {
  isAbsentArithmeticOperand,
  isExpression,
  isFunction,
  isNumber,
  isSymbol,
  sym,
} from '../boxed-expression/type-guards.js';
import { functionLiteralParameterName } from '../boxed-expression/function-literal.js';
import {
  boundVariableNames,
  withCallableBinding,
} from '../boxed-expression/binders.js';
import { isTransitivelyPure } from '../boxed-expression/transitive-purity.js';
import { applicable } from '../function-utils.js';
import { monteCarloEstimate } from '../numerics/monte-carlo.js';
import {
  divergentTailSign,
  tailIsFinite,
  tailReachesInfinity,
} from '../numerics/divergent-tail.js';
import { logSpaceProduct } from '../symbolic/log-space-product.js';
import {
  adaptiveQuadrature,
  insideQuadrature,
  insideReplay,
  quadratureBeatsMonteCarlo,
} from '../numerics/gauss-kronrod.js';
import {
  integrateOneSignOscillatory,
  quadratureWithTailPeaks,
  integrateSemiInfiniteOscillatory,
  integrateTrigProduct,
  trigSumOfPlan,
  type TrigPlan,
  type TrigSum,
} from '../numerics/oscillatory-quadrature.js';
import { UnsafeIntegerError } from '../numerics/numeric.js';
import {
  getPolynomialCoefficients,
  polynomialDegree,
} from '../boxed-expression/polynomials.js';
import { implicitCompile } from '../implicit-compile.js';
import { isLibraryOperator } from '../library-shadowing.js';

/** A numeric integrand split into its real and imaginary parts.
 *
 * The compiled runner and the interpreted `applicable` both answer a complex
 * value as an object with numeric `re`/`im` fields (a real value as a plain
 * number, or an object with `im` = 0). The quadrature kernels integrate REAL
 * functions, so the caller integrates `re` first and, when `sawImaginary()`
 * reports that some sample carried a non-zero imaginary part, integrates
 * `im` as well and combines the two into one complex result. Reading only
 * `.re` — the previous behavior — silently dropped the imaginary part:
 * `∫₀^π e^{ix} dx` numericized to `0` instead of `2i`. */
type IntegrandParts = {
  re: (...args: number[]) => number;
  im: (...args: number[]) => number;
  sawImaginary: () => boolean;
  /** True once any sample produced a number at all. An integrand that never
   * does — one holding a free symbol the caller could not detect, such as an
   * operator name (`D`) used as a variable — has no numeric value, and the
   * integral must stay symbolic rather than answer `NaN`. */
  sawNumeric: () => boolean;
  /** True when no sample produced a number, and every sample was a value
   * with no number: the number `NaN` (compiled code, or a `NaN` literal), the
   * absent marker (`Missing`, a compiled `undefined`), or
   * arithmetic built around it (`0.5·Missing`, which is `Missing`). The
   * integrand then HAS a value at every sample, the undefined one, and so
   * does the integral: `NaN` (user decision 2026-10-23), as `NIntegrate` and
   * the compiled routes give for `∫₀¹ Which(t > 5, 1) dt`. A sample that is a
   * symbolic expression (`0.5·D`) is not such a value: it means the integrand
   * still holds a free symbol, and the integral stays symbolic. */
  sawOnlyUndefinedValues: () => boolean;
  /** The same part (`re` or `im`) without the sample cache. Monte Carlo must
   * use it: its points are random and do not repeat, so each lookup misses,
   * and with 10⁷ samples the string keys and lookups cost much more than a
   * cheap compiled integrand. */
  uncached: (
    part: (...args: number[]) => number
  ) => (...args: number[]) => number;
  /** The same part (`re` or `im`) for a caller that computes a value a second
   * time at a point, only to measure how the value changes with the result of
   * an inner integral (`replayIntegrand` of `adaptiveQuadrature`). The value
   * is computed without the sample cache, so the inner integrals are called
   * again, and it does not change what `sawImaginary`, `sawNumeric` and
   * `sawOnlyUndefinedValues` report: it is not a sample of the integrand.
   * An effect of the integrand (`Random()`, an assignment) runs again, so
   * the caller uses it only for an integrand that is transitively pure. */
  replayed: (
    part: (...args: number[]) => number
  ) => (...args: number[]) => number;
};

/** The panel budget of the adaptive Gauss–Kronrod quadrature of a ONE-limit
 * integral whose integrand did not compile. One interpreted evaluation costs
 * microseconds, not nanoseconds, so the default budget (1500 panels, up to
 * about 45 000 evaluations) is too large. The 16 starting panels cost 240
 * evaluations, the 15 common endpoints of the starting panels 15 more (see
 * `hiddenEdgeError`, `numerics/gauss-kronrod.ts`), and each bisection costs
 * 30 more, so 330 panels cost at most 240 + 15 + 314 × 30 = 9 675
 * evaluations: no more than the 1e4 samples of the
 * Monte-Carlo fallback for an interpreted integrand. A smooth integrand
 * converges far inside this budget. When the quadrature neither converges nor
 * beats Monte Carlo, the 1e4 samples are drawn AFTER it, so the worst case is
 * about 2 × 1e4 evaluations for each part (real, imaginary) of the
 * integrand, against 1e4 when the quadrature was skipped. The budget still leaves room for the
 * endpoint-divergence test, which needs two blocks of 20 bisections toward
 * one endpoint. Next to a singular endpoint, the tanh-sinh rule of
 * `resolveSingularEndpoints` (`numerics/endpoint-quadrature.ts`) can add up to
 * 2 × 330 = 660 evaluations. */
const INTERPRETED_QUADRATURE_PANELS = 330;

export function numericIntegrandParts(
  raw: (...args: number[]) => unknown
): IntegrandParts {
  let imaginary = false;
  let numeric = false;
  let undefinedValue = false;
  let symbolic = false;
  const parts = (v: unknown): [re: number, im: number] => {
    if (typeof v === 'number') {
      if (!Number.isNaN(v)) numeric = true;
      else undefinedValue = true;
      return [v, 0];
    }
    if (v === undefined || v === null) {
      undefinedValue = true;
      return [NaN, NaN];
    }
    if (typeof v === 'object') {
      const re = (v as { re?: unknown }).re;
      const im = (v as { im?: unknown }).im;
      if (typeof re !== 'number') {
        symbolic = true;
        return [NaN, NaN];
      }
      const imN = typeof im === 'number' ? im : 0;
      if (!Number.isNaN(re)) numeric = true;
      // `Nothing` (an integrand that is a `Nothing` branch at this point)
      // has no value, as `Missing` has none: it is not a symbolic sample.
      else if (
        isExpression(v) &&
        !(isNumber(v) && v.isNaN === true) &&
        !isAbsentArithmeticOperand(v) &&
        sym(v) !== 'Nothing'
      )
        symbolic = true;
      else undefinedValue = true;
      // Any non-zero imaginary component — a non-finite one included, so
      // that `re: 1, im: Infinity` is not mistaken for a real sample and the
      // non-finite part reaches the estimate — makes the integrand complex.
      if (imN !== 0) imaginary = true;
      return [re, imN];
    }
    return [NaN, NaN];
  };
  // One evaluation of `raw` yields BOTH parts, but the real part is integrated
  // first and the imaginary part in a second pass over (mostly) the same
  // sample points. Keep the computed pairs so the second pass does not
  // re-evaluate an expensive integrand (a nested integral, a special
  // function) at a point the first pass already visited. A Monte-Carlo pass
  // of a single integral reads the integrand through `uncached` instead. The
  // cache is bounded: an iterated integral can evaluate the integrand at very
  // many points, which must not all be retained — past the cap, points are
  // evaluated without caching.
  const MAX_CACHED_SAMPLES = 1 << 16;
  const cache = new Map<string, [re: number, im: number]>();
  const at = (args: number[]): [re: number, im: number] => {
    const key = args.length === 1 ? String(args[0]) : args.join(',');
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const pair = parts(raw(...args));
    if (cache.size < MAX_CACHED_SAMPLES) cache.set(key, pair);
    return pair;
  };
  // The real part is read in the first pass, which does not revisit a point,
  // so once the cache is full a lookup there can only miss: skip the key and
  // the lookup. The imaginary pass still looks up, because the first
  // `MAX_CACHED_SAMPLES` points of the first pass are in the cache.
  const re = (...args: number[]) =>
    cache.size >= MAX_CACHED_SAMPLES ? parts(raw(...args))[0] : at(args)[0];
  const im = (...args: number[]) => at(args)[1];
  const reUncached = (...args: number[]) => parts(raw(...args))[0];
  const imUncached = (...args: number[]) => parts(raw(...args))[1];
  const replayedPart =
    (index: 0 | 1) =>
    (...args: number[]) => {
      const flags = [imaginary, numeric, undefinedValue, symbolic];
      try {
        return parts(raw(...args))[index];
      } finally {
        [imaginary, numeric, undefinedValue, symbolic] = flags;
      }
    };
  const reReplayed = replayedPart(0);
  const imReplayed = replayedPart(1);
  return {
    re,
    im,
    sawImaginary: () => imaginary,
    sawNumeric: () => numeric,
    sawOnlyUndefinedValues: () => undefinedValue && !numeric && !symbolic,
    uncached: (part) =>
      part === re ? reUncached : part === im ? imUncached : part,
    replayed: (part) =>
      part === re ? reReplayed : part === im ? imReplayed : part,
  };
}

/** The integrals for which `exactDivergenceValue` is running the exact
 * route, by engine: a key made of the hashes of the integrand and of the
 * limits. The exact route cannot ask it again for the same integral (through
 * a `.N()` of the integral inside the symbolic route), and another integral,
 * evaluated meanwhile by an integration provider, is not blocked. */
const exactDivergenceChecks = new WeakMap<object, Set<string>>();

/**
 * The value that the exact route gives to a definite integral that the
 * numeric route found divergent, or whose quadrature overflowed, with no
 * sign: `+∞` or `−∞`, or `NaN` for an integral with no value.
 * `undefined` when the exact route gives
 * anything else (an unevaluated integral, a finite value): the numeric
 * answer then stands.
 *
 * Compiled code already takes the closed form of such an integral, so `.N()`
 * and `NIntegrate` agree with it: `∫₀^∞ (x − 1) dx` is `+∞` everywhere, where
 * the numeric route alone cannot tell whether the negative part next to `0`
 * cancels the divergence of the tail.
 *
 * `fn` is the integrand as a function literal of one parameter, and `lower`
 * and `upper` are the values of the bounds. The exact route runs only on
 * these divergent or overflowing integrals, and costs one symbolic
 * integration.
 */
export function exactDivergenceValue(
  ce: ComputeEngine,
  fn: Expression,
  lower: Expression,
  upper: Expression
): Expression | undefined {
  if (!isFunction(fn, 'Function') || fn.nops !== 2) return undefined;
  const parameter = fn.ops[1];
  if (!isSymbol(parameter)) return undefined;
  return exactDivergenceOverLimits(ce, fn, [
    ce.function('Limits', [parameter, lower, upper]),
  ]);
}

/** `exactDivergenceValue` for the integral of `integrand` over one or more
 * `limits` (`Limits` expressions, the outer one first). */
export function exactDivergenceOverLimits(
  ce: ComputeEngine,
  integrand: Expression,
  limits: ReadonlyArray<Expression>
): Expression | undefined {
  let active = exactDivergenceChecks.get(ce);
  if (active === undefined) {
    active = new Set();
    exactDivergenceChecks.set(ce, active);
  }
  const key = [integrand, ...limits].map((x) => x.hash).join(' ');
  if (active.has(key)) return undefined;
  active.add(key);
  let value: Expression;
  try {
    value = ce.function('Integrate', [integrand, ...limits]).evaluate();
  } finally {
    active.delete(key);
  }
  if (
    value.isInfinity === true &&
    (value.sgn === 'positive' || value.sgn === 'negative')
  )
    return value.sgn === 'positive' ? ce.PositiveInfinity : ce.NegativeInfinity;
  if (value.isNaN === true) return ce.NaN;
  return undefined;
}

/**
 * The compiled integrand `run` of the pure function literal `fn`, with each
 * sample where it is `NaN` computed again by `fn` compiled in
 * `mode: 'complex'`. The integrand compiles in the default `'strict'` mode,
 * where an operation whose value is complex gives `NaN`, while the value of
 * the integrand is complex there: `∫_{-0.2}^{∞} y^{-1/2} e^{-y/2} dy` has an
 * imaginary part, from the samples at `y < 0`. The complex form is compiled
 * at the first `NaN` sample, so an integrand with none keeps the real
 * kernel only; when it does not compile, the `NaN` stands. The `NaN` also
 * stands when the complex value has a `NaN` part (`x¹⁰⁰·e⁻ˣ` is `∞·0` on
 * both lanes past `x ≈ 1200`): the log-space fallback of
 * `withLogSpaceFallback()` then computes that sample, and it reads only a
 * number.
 */
function withComplexAtNaN<A extends number[]>(
  ce: ComputeEngine,
  fn: Expression,
  run: (...args: A) => unknown
): (...args: A) => unknown {
  let complexRun: ((...args: A) => unknown) | null | undefined;
  return (...args: A) => {
    const v = run(...args);
    if (typeof v !== 'number' || !Number.isNaN(v)) return v;
    if (complexRun === undefined) {
      const compiled = implicitCompile(ce, fn, 'integrand-complex', {
        mode: 'complex',
      });
      complexRun = compiled?.success
        ? (compiled.run as (...args: A) => unknown)
        : null;
    }
    if (complexRun === null) return v;
    const w = complexRun(...args);
    if (typeof w === 'number') return w;
    const z = w as { re?: unknown; im?: unknown } | null | undefined;
    if (
      typeof z?.re === 'number' &&
      typeof z.im === 'number' &&
      !Number.isNaN(z.re) &&
      !Number.isNaN(z.im)
    )
      return w;
    return v;
  };
}

/**
 * The compiled integrand `run` of the function literal `fn`, with each sample
 * where it is `NaN` or an infinity computed again in log space
 * (`logSpaceProduct`, `symbolic/log-space-product.ts`), when `fn` is a
 * product that has such a form. `x¹⁰⁰·e⁻ˣ` is `∞·0 = NaN` past `x ≈ 1200`,
 * where `exp(100·ln x − x)` is a number, and the quadrature of the `NaN`
 * tail did not converge: `∫₀^∞ x¹⁰⁰·e⁻ˣ dx` gave a Monte-Carlo value about
 * `10¹¹²` (`100! ≈ 9.3·10¹⁵⁷`). A finite sample is not changed. The log-space
 * value replaces a sample that is not finite when it is finite, or when the
 * sample is `NaN` and it is an infinity. `run` itself is returned when there
 * is no such form, or when the integrand is not transitively pure (it is
 * evaluated again at such a sample). The form is compiled at the first
 * sample that is not finite; when it does not compile, `run`'s value
 * stands. The compiled
 * `_SYS.integrate` does the same (`_SYS.finiteOr`, `compileIntegrate` in
 * `compilation/javascript-runtime.ts`).
 */
export function withLogSpaceFallback<A extends number[]>(
  ce: ComputeEngine,
  fn: Expression,
  run: (...args: A) => unknown
): (...args: A) => unknown {
  if (!isFunction(fn, 'Function')) return run;
  // The integrand is evaluated a second time at such a sample: an effect
  // (`Random()`) would run again, and the log-space form reads a factor
  // twice (for its sign and its magnitude).
  if (!isTransitivelyPure(fn)) return run;
  run = withComplexAtNaN(ce, fn, run);
  const parameters = fn.ops.slice(1);
  // A typed parameter (`Typed(x, 'real')`) is read by its name; a
  // destructuring pattern has none.
  const names = parameters.map(
    (p) => functionLiteralParameterName(p) || undefined
  );
  if (names.some((n) => n === undefined)) return run;
  const body = logSpaceProduct(fn.op1, names as string[]);
  if (body === undefined) return run;
  // Compiled at the first sample that is not finite: most integrands have
  // none.
  let alternative: ((...args: A) => unknown) | null | undefined;
  return (...args: A) => {
    const v = run(...args);
    if (typeof v !== 'number' || Number.isFinite(v)) return v;
    if (alternative === undefined) {
      const compiled = implicitCompile(
        ce,
        ce.function('Function', [body, ...parameters]),
        'integrand-log'
      );
      alternative = compiled?.success
        ? (compiled.run as (...args: A) => unknown)
        : null;
    }
    if (alternative === null) return v;
    const w = alternative(...args);
    if (typeof w !== 'number') return v;
    return Number.isFinite(w) || (Number.isNaN(v) && !Number.isNaN(w)) ? w : v;
  };
}

/** The value of a definite integral with a proven pole strictly inside its
 * bounds: `+∞`/`−∞` when the integrand keeps one sign across every pole,
 * `NaN` when it changes sign (no value, not even an infinite one). */
export function poleVerdictValue(
  ce: ComputeEngine,
  pole: { sign: string }
): Expression {
  return pole.sign === 'positive'
    ? ce.PositiveInfinity
    : pole.sign === 'negative'
      ? ce.NegativeInfinity
      : ce.NaN;
}

/**
 * The samples of an integrand that the interpreter evaluates (`app`, from
 * `applicable()`). A sample is evaluated exactly, as the integrand is
 * written. When that gives a compound expression that is not an error (an
 * integral in the body of a function that the integrand calls has no closed
 * form, and stays an `Integrate` expression), its numeric value is taken
 * (`.N()`), which computes such an integral by quadrature. The integrand is
 * not applied again, so an effect in it runs once for the sample. From then
 * on each sample is applied once with a numeric request: its exact
 * evaluation would try the same closed forms again. A sample that is a
 * number, a symbol (`Nothing`, `Missing`) or an error is returned as it is.
 *
 * Only a transitively pure integrand (`pure`) takes the numeric value: the
 * `.N()` of a sample can call a function of the integrand again (a handler
 * that answers only a numeric request leaves its call in the exact
 * sample), and an effect would then run twice at that point. The samples
 * of an impure integrand are its exact values.
 */
export function interpretedSampler(
  ce: ComputeEngine,
  app: ReturnType<typeof applicable>,
  pure: boolean
): (xs: ReadonlyArray<number>) => Expression | undefined {
  let numericFirst = false;
  return (xs) => {
    const args = xs.map((x) => ce.number(x));
    if (numericFirst) return app(args, { numericApproximation: true });
    const exact = app(args);
    if (
      !pure ||
      exact === undefined ||
      !isFunction(exact) ||
      exact.operator === 'Error'
    )
      return exact;
    numericFirst = true;
    return exact.N();
  };
}

/**
 * The integrand `fn` as the two parts (real, imaginary) that the quadrature
 * integrates (`numericIntegrandParts`), and whether it compiled. An integrand
 * that does not compile is evaluated by the interpreter. `shield` runs the
 * compilation and the construction of the log-space fallback
 * (`withLogSpaceFallback`): the `Integrate` route hides there the values of
 * the symbols that have the name of an integration variable
 * (`withValueShield`).
 */
export function integrandPartsOf(
  ce: ComputeEngine,
  fn: Expression,
  shield: <T>(run: () => T) => T
): { integrand: IntegrandParts; compiled: boolean } {
  const compiled = shield(() => implicitCompile(ce, fn, 'integrand'));
  const raw: (x: number) => unknown = compiled?.success
    ? shield(() =>
        withLogSpaceFallback(ce, fn, compiled.run as (x: number) => unknown)
      )
    : (
        (sample) => (x: number) =>
          sample([x])
      )(interpretedSampler(ce, applicable(fn), isTransitivelyPure(fn)));
  return {
    integrand: numericIntegrandParts((x) => integerSafeSample(raw, x)),
    compiled: compiled?.success === true,
  };
}

/** One part (real or imaginary) of the integrand on the two halves of the
 * interval (see `endpointHalves`). */
type EndpointHalvesPart = {
  /** Half the length of the interval, `|U − L|/2`. */
  width: number;
  /** The sign of `U − L`. */
  sign: 1 | -1;
  /** `u ↦ f(L + sign·u)` and `u ↦ f(U − sign·u)`, for `u` in `[0, width]`. */
  lower: (u: number) => number;
  upper: (u: number) => number;
  /** Whether both halves compiled. */
  compiled: boolean;
};

/**
 * Rewrite the sums of `expr` so that the constant terms of a sum are added
 * together: a sum that is an operand of a sum, the negation of a sum and the
 * product of a number literal and a sum are expanded into the terms of the
 * sum that holds them. After the substitution `t = 1 − u`, the factor
 * `1 − t` of an integrand is `1 − (1 − u)`, which the canonical form keeps
 * (it does not distribute a `Negate` over a sum), and which is computed in
 * doubles as `1 − fl(1 − u)`: `0` for `u < 2⁻⁵⁴`. Rewritten, it is `u`.
 * Only sums are changed: the power `(1 − u)²` stays a power, so that no
 * polynomial is expanded. The caller passes an expression without a binder
 * (see `endpointHalves`), so that every operator can be built again with
 * its new operands.
 */
function distributeSums(ce: ComputeEngine, expr: Expression): Expression {
  if (!isFunction(expr)) return expr;
  const ops = expr.ops.map((x) => distributeSums(ce, x));
  const changed = ops.some((x, i) => x !== expr.ops[i]);
  const op = expr.operator;
  if (op === 'Negate' && ops.length === 1 && isFunction(ops[0], 'Add'))
    return ce.function(
      'Add',
      ops[0].ops.map((x) => x.neg())
    );
  if (op === 'Add') {
    let expanded = false;
    const terms = ops.flatMap((x): ReadonlyArray<Expression> => {
      if (isFunction(x, 'Add')) {
        expanded = true;
        return x.ops;
      }
      if (
        isFunction(x, 'Multiply') &&
        x.nops === 2 &&
        isNumber(x.op1) &&
        isFunction(x.op2, 'Add')
      ) {
        expanded = true;
        // `ce.function('Multiply', …)`, not `.mul()`, which can expand a
        // term that is itself a product of sums.
        const c = x.op1;
        return x.op2.ops.map((y) => ce.function('Multiply', [c, y]));
      }
      return [x];
    });
    if (expanded) return ce.function('Add', terms);
  }
  if (!changed) return expr;
  // A call keeps the binding of its callee: in a scope that declares
  // another `g`, the call `g(1 − t)` of the integrand still calls its own `g`
  // (`withCallableBinding`).
  return withCallableBinding(expr, () => ce.function(op, ops));
}

/** True when `expr` or one of its subexpressions binds a variable (a sum, an
 * integral, a function literal, a block). */
function holdsBinder(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  return boundVariableNames(expr).length > 0 || expr.ops.some(holdsBinder);
}

/**
 * The integrand on the two halves of a finite interval `[L, U]`, each
 * written in the distance `u` to its bound: `f(L + s·u)` and `f(U − s·u)`
 * for `u` in `[0, |U − L|/2]`, with `s` the sign of `U − L`, so that
 * `∫_L^U f = s·(∫_0^w f(L + s·u) du + ∫_0^w f(U − s·u) du)`.
 *
 * A bound that is not `0` is a double, and the doubles next to it are about
 * `2⁻⁵²·|bound|` apart, so the adaptive quadrature can bisect the panel at
 * that bound only about 50 times. For a slowly integrable singularity at the
 * bound, a large part of the integral is closer to the bound than that, and
 * the model of the part that is not sampled (`shellTail`,
 * `numerics/endpoint-quadrature.ts`) needs more shells: the result has an
 * error wider than its value (`∫_{1/2}^1 dt/((1 − t)(−ln(1 − t))^1.1)` gave
 * `3 ± 36`, for 10.3733). Next to `u = 0` the doubles go down to `2⁻¹⁰⁷⁴`.
 * A change of variable inside the quadrature does not help: the integrand
 * computes `1 − t` from a double `t`. The substitution is made in the
 * expression, before it is compiled, and the sums are rewritten
 * (`distributeSums`) so that `1 − t` is computed as `u`.
 *
 * The integrand is built and compiled only when `halves` is called, which
 * `integrateRealPart` does only for a singular corner that it could not
 * resolve. It is `undefined` when the interval is not finite, when `fn` is
 * not a function literal of one parameter, when it is not transitively pure
 * (an effect would run again for each new sample) or when its body binds a
 * variable (the substitution would have to follow the scopes), and when a
 * half does not compile while `fn` did (an interpreted half would be slower
 * than the integrand it replaces).
 *
 * The bounds `lowerBound` and `upperBound` are used as they are when they
 * are number literals, so that `1 − (1 − u)` is `u` exactly; otherwise the
 * double values `lower` and `upper` are used.
 */
export function endpointHalves(
  ce: ComputeEngine,
  fn: Expression,
  bounds: {
    lowerBound: Expression;
    upperBound: Expression;
    lower: number;
    upper: number;
  },
  original: { compiled: boolean },
  shield: <T>(run: () => T) => T
): (part: 're' | 'im') => EndpointHalvesPart | undefined {
  let built:
    | { lower: IntegrandParts; upper: IntegrandParts; compiled: boolean }
    | null
    | undefined;
  const build = () => {
    const { lower, upper } = bounds;
    if (!isFinite(lower) || !isFinite(upper) || lower === upper) return null;
    if (!isFunction(fn, 'Function') || fn.nops !== 2) return null;
    const variable = functionLiteralParameterName(fn.ops[1]);
    if (variable === undefined || variable === 'Nothing') return null;
    // The canonical body of a function literal is a `Block`, the scope of
    // the parameter, which binds its name: the binder test reads the
    // statement of a block of one statement.
    const body =
      isFunction(fn.op1, 'Block') && fn.op1.nops === 1 ? fn.op1.op1 : fn.op1;
    if (!isTransitivelyPure(fn) || holdsBinder(body)) return null;
    // The quadrature integrates over the real parts of the bounds, so a
    // complex literal is replaced by its real part, as any other bound.
    const exact = (b: Expression, x: number) =>
      isNumber(b) && b.im === 0 ? b : ce.number(x);
    const lo = exact(bounds.lowerBound, lower);
    const hi = exact(bounds.upperBound, upper);
    // The new variable is the parameter of the literal, with its binding.
    // `ce.symbol(variable)` would declare the name in the scope of the
    // caller (`NIntegrate` evaluates in that scope), or give another
    // expression (`i` is the imaginary unit).
    const u = fn.ops[1];
    if (!isSymbol(u) || u.symbol !== variable) return null;
    const s = upper > lower ? u : u.neg();
    const half = (at: Expression) => {
      const shifted = distributeSums(ce, body.subs({ [variable]: at }));
      return integrandPartsOf(
        ce,
        ce.expr(['Function', shifted, { sym: variable }]),
        shield
      );
    };
    const near = half(ce.function('Add', [lo, s]));
    const far = half(ce.function('Add', [hi, s.neg()]));
    const compiled = near.compiled && far.compiled;
    if (original.compiled && !compiled) return null;
    return { lower: near.integrand, upper: far.integrand, compiled };
  };
  return (part) => {
    if (built === undefined) built = build();
    if (built === null) return undefined;
    return {
      width: Math.abs(bounds.upper - bounds.lower) / 2,
      sign: bounds.upper > bounds.lower ? 1 : -1,
      lower: built.lower[part],
      upper: built.upper[part],
      compiled: built.compiled,
    };
  };
}

/**
 * The integral of one part of the integrand over the two halves of the
 * interval (`endpointHalves`), when it is better than a result with a
 * singular corner that was not resolved: `divergent` when a half diverges
 * (with shells of one sign), or the sum of the halves when each half
 * converged or was extrapolated. Otherwise `undefined`, and the caller keeps
 * its result. Each half has the panel budget of the first quadrature, so
 * that the half with the singular bound can bisect its corner deep enough
 * for the model of the part that is not sampled (`shellTail`,
 * `numerics/endpoint-quadrature.ts`): with half the budget, the error of
 * `∫_0^{1/4} du/(u·(−ln u)^1.1)` is two times larger. The half without a
 * singularity converges on few panels.
 */
function integrateEndpointHalves(
  ce: ComputeEngine,
  halves: EndpointHalvesPart
):
  | { estimate: number; error: number; divergent?: true; undecided?: true }
  | undefined {
  const options = {
    deadline: ce._deadlineFrame,
    singularEndpoints: true,
    ...(halves.compiled ? {} : { maxIntervals: INTERPRETED_QUADRATURE_PANELS }),
  };
  const parts = [halves.lower, halves.upper].map((g) =>
    adaptiveQuadrature(g, 0, halves.width, options)
  );
  if (parts.some((p) => p.nanRegion === true || p.oscillates === true))
    return undefined;
  // The halves are `undecided` when every divergent half is (see
  // `undecided` in `QuadratureResult`, `numerics/endpoint-quadrature.ts`).
  if (parts.some((p) => p.divergent))
    return parts.every((p) => !p.divergent || p.undecided === true)
      ? { estimate: NaN, error: NaN, divergent: true, undecided: true }
      : { estimate: NaN, error: NaN, divergent: true };
  if (
    parts.every(
      (p) =>
        (p.converged || p.extrapolated === true) &&
        Number.isFinite(p.estimate) &&
        Number.isFinite(p.error)
    )
  )
    return {
      estimate: halves.sign * (parts[0].estimate + parts[1].estimate),
      error: parts[0].error + parts[1].error,
    };
  return undefined;
}

/** One part (real or imaginary) of an integrand `P(t)·g(t)`, with `P` a sum
 * of cosines of linear arguments and `g` the envelope (see
 * `trigProductParts`). */
type TrigProductPart = {
  trig: TrigSum;
  envelope: (t: number) => number;
};

/**
 * The integrand as `P(t)·g(t)`, where `P` is a product of sums of sines and
 * cosines of linear arguments with real coefficients (`sin t·cos(√2·t)`,
 * `sin t·(2 + cos t)`, `sin²(t)`), written as a sum of cosines
 * (`multiplyTrigSums`), and `g` is the product of the other factors, the
 * envelope. `integrateRealPart` integrates each frequency of `P` on its own
 * (`integrateTrigProduct`) when the lobes of the integrand do not give its
 * integral: the lobes of an integrand with two frequencies whose ratio is not
 * rational have no period.
 *
 * The envelope is built and compiled only when the function is called. It is
 * `undefined` when `fn` is not a function literal of one parameter, when it
 * is not transitively pure or its body binds a variable, when its body has
 * no such factor, when a coefficient or a frequency is not a real number,
 * when `P` has more than 64 terms, and when the envelope does not compile
 * (each frequency evaluates it at each of its own points).
 */
export function trigProductParts(
  ce: ComputeEngine,
  fn: Expression,
  shield: <T>(run: () => T) => T
): (part: 're' | 'im') => TrigProductPart | undefined {
  let built: { trig: TrigSum; envelope: IntegrandParts } | null | undefined;
  const build = () => {
    if (!isFunction(fn, 'Function') || fn.nops !== 2) return null;
    const variable = functionLiteralParameterName(fn.ops[1]);
    if (variable === undefined || variable === 'Nothing') return null;
    if (!isTransitivelyPure(fn)) return null;
    // The frequencies are read in radians; the compiled integrand follows
    // the angular unit.
    if (fn.engine.angularUnit !== 'rad') return null;
    const real = (x: Expression) => {
      const v = shield(() => x.N());
      return isNumber(v) && v.im === 0 && Number.isFinite(v.re)
        ? v.re
        : undefined;
    };
    const product = trigProductOf(
      ce,
      fn.op1,
      variable,
      real,
      real,
      (plan, values) => trigSumOfPlan(plan, values) !== null
    );
    if (product === null) return null;
    const trig = trigSumOfPlan(product.plan, product.parts);
    if (trig === null) return null;
    const parts = integrandPartsOf(
      ce,
      ce.expr(['Function', product.envelope, { sym: variable }]),
      shield
    );
    if (!parts.compiled) return null;
    return { trig, envelope: parts.integrand };
  };
  return (part) => {
    if (built === undefined) built = build();
    if (built === null) return undefined;
    return { trig: built.trig, envelope: built.envelope[part] };
  };
}

/**
 * The body of an integrand of the variable `variable` as `P(t)·g(t)` (see
 * `trigProductParts`): `P`, a product of sums of sines and cosines of linear
 * arguments, as a sum of cosines, and the envelope `g`, the product of the
 * other factors. A `Block` of one expression is read as that expression.
 * The frequencies are in radians.
 *
 * `P` is a plan (`TrigPlan`) whose coefficients, frequencies and phases are
 * the elements of `parts`, so that the compiled `Integrate` of JavaScript
 * (`compilation/ir/lower.ts`) can compute them when its code runs, and its
 * quadrature takes the same path as the interpreter's. `slot` reads a part
 * of the body that does not read `variable` (a coefficient, a frequency, a
 * phase or a divisor) as an element of `parts`, or gives `undefined`. `real`
 * reads an exponent as a real number, or gives `undefined`. `fits` tells
 * whether a product of the plan, of the `parts` read so far, has at most 64
 * terms: the interpreter, which knows the values, builds it
 * (`trigSumOfPlan`); the compiled code, which does not, counts the terms of
 * the plan (`trigPlanFits`). A factor whose product does not fit is a factor
 * of the envelope.
 *
 * `null` when the body binds a variable, when it has no such factor, when
 * `slot` gives `undefined` for a part of a factor, or when the product of
 * the factors does not fit.
 */
export function trigProductOf<T>(
  ce: ComputeEngine,
  block: Expression,
  variable: string,
  real: (x: Expression) => number | undefined,
  slot: (x: Expression) => T | undefined,
  fits: (plan: TrigPlan, parts: readonly T[]) => boolean
): { plan: TrigPlan; parts: T[]; envelope: Expression } | null {
  const body =
    isFunction(block, 'Block') && block.nops === 1 ? block.op1 : block;
  if (holdsBinder(body)) return null;
  const parts: T[] = [];
  const part = (x: Expression): number | undefined => {
    const v = slot(x);
    return v === undefined ? undefined : parts.push(v) - 1;
  };
  // `x` as the plan of a sum of cosines, or `null` when it is not a sum of
  // products of sines and cosines of linear arguments and real constants.
  const trigSum = (x: Expression): TrigPlan | null => {
    if (!x.has(variable)) {
      const k = part(x);
      return k === undefined ? null : { k };
    }
    // A user function that shadows a library name is not rewritten.
    if (!isFunction(x) || !isLibraryOperator(x)) return null;
    const op = x.operator;
    if ((op === 'Sin' || op === 'Cos') && x.nops === 1) {
      if (polynomialDegree(x.op1, variable) !== 1) return null;
      const coefficients = getPolynomialCoefficients(x.op1, variable);
      if (coefficients === null || coefficients.length !== 2) return null;
      const omega = part(coefficients[1]);
      const phi = part(coefficients[0]);
      if (omega === undefined || phi === undefined) return null;
      // `sin θ = cos(θ − π/2)`: three quarter turns
      return { cos: [omega, phi], q: op === 'Sin' ? 3 : 0 };
    }
    if (op === 'Negate') {
      const y = trigSum(x.op1);
      return y === null ? null : { neg: y };
    }
    if (op === 'Subtract' && x.nops === 2) {
      const [y, z] = [trigSum(x.op1), trigSum(x.op2)];
      return y === null || z === null ? null : { add: [y, { neg: z }] };
    }
    if (op === 'Divide' && !x.op2.has(variable)) {
      const d = part(x.op2);
      const y = d === undefined ? null : trigSum(x.op1);
      return y === null ? null : { div: [y, d!] };
    }
    if (op === 'Add' || op === 'Multiply' || op === 'Power') {
      const n = op === 'Power' ? real(x.op2) : undefined;
      if (op === 'Power' && (n === undefined || !(n >= 1 && n <= 6)))
        return null;
      if (op === 'Power' && !Number.isInteger(n)) return null;
      const operands =
        op === 'Power' ? Array<Expression>(n!).fill(x.op1) : x.ops;
      const terms: TrigPlan[] = [];
      for (const y of operands) {
        const term = trigSum(y);
        if (term === null) return null;
        terms.push(term);
      }
      const plan = op === 'Add' ? { add: terms } : { mul: terms };
      return op === 'Add' || fits(plan, parts) ? plan : null;
    }
    return null;
  };
  // The factors of the body: a factor that is a sum of cosines is
  // multiplied into `trig`, and the other factors are the envelope.
  const trig: TrigPlan[] = [];
  const envelope: Expression[] = [];
  const factor = (x: Expression): boolean => {
    // A user function with the name of an operator is an envelope factor.
    if (isFunction(x) && !isLibraryOperator(x)) {
      envelope.push(x);
      return true;
    }
    if (isFunction(x, 'Multiply')) return x.ops.every(factor);
    if (isFunction(x, 'Negate')) {
      envelope.push(ce.NegativeOne);
      return factor(x.op1);
    }
    if (isFunction(x, 'Divide')) {
      envelope.push(ce.function('Divide', [ce.One, x.op2]));
      return factor(x.op1);
    }
    const s = x.has(variable) ? trigSum(x) : null;
    if (s === null) {
      envelope.push(x);
      return true;
    }
    trig.push(s);
    return fits({ mul: trig }, parts);
  };
  // Each factor of `trig` reads the variable, so it holds a sine or a
  // cosine.
  if (!factor(body) || trig.length === 0) return null;
  return {
    plan: trig.length === 1 ? trig[0] : { mul: trig },
    parts,
    envelope:
      envelope.length === 0
        ? ce.One
        : envelope.length === 1
          ? envelope[0]
          : ce.function('Multiply', envelope),
  };
}

/**
 * Integrate ONE real-valued part (`re` or `im`) of a one-limit integrand over
 * `[lower, upper]`. `Integrate(…).N()` and `NIntegrate` both call this
 * function, so the two operators use the same methods in the same order:
 *
 * 1. on a semi-infinite interval, the oscillatory quadrature;
 * 2. the adaptive Gauss–Kronrod quadrature, corrected next to a singular
 *    endpoint by the extrapolation of the shells of the corner panel and
 *    checked against the tanh-sinh rule (`singularEndpoints`,
 *    `numerics/endpoint-quadrature.ts`); on a finite interval, a singular
 *    corner that it could not resolve is computed again on the two halves
 *    of the interval, each written in the distance to its bound
 *    (`options.halves`, see `endpointHalves`);
 * 3. `NaN` when the quadrature finds that the integral diverges, or cannot
 *    tell a divergence from a convergence (`undecided`); when such a
 *    result has a singular corner (`singularCorner`), the halves of a
 *    finite interval are computed first, as in step 2, and their result is
 *    used when they decide;
 * 4. Monte Carlo, only when the quadrature does not converge, did not find
 *    a singular corner it could not resolve (`singularCorner`), and sampling
 *    could give a better result. A quadrature result that did not converge
 *    and is kept reports an error of at least `|estimate|/√mcSamples`.
 *
 * `options.compiled` tells whether the integrand compiled: it selects the
 * quadrature panel budget and the Monte-Carlo sample count. `options.uncached`
 * maps `jsf` to the same function without the sample cache of
 * `numericIntegrandParts()`. `options.replayed` maps `jsf` to the function
 * that the quadrature calls to measure how a value changes with the result
 * of an inner integral (`IntegrandParts.replayed`). The caller leaves it out
 * when the integrand must not be evaluated a second time at a point (it is
 * not transitively pure).
 * `options.draw` is the random stream of the Monte-Carlo fallback.
 *
 * `divergent` is `true` when the estimate is `NaN` because the quadrature
 * found that the integral diverges (step 3). The caller can then look for a
 * pole at a bound to give the sign of the divergence (see
 * `endpointPoleVerdict`), except when `undecided` is also set: the
 * quadrature could not tell a divergence from a convergence.
 */
export function integrateRealPart(
  ce: ComputeEngine,
  jsf: (x: number) => number,
  lower: number,
  upper: number,
  options: {
    compiled: boolean;
    uncached: (part: (x: number) => number) => (x: number) => number;
    replayed?: (part: (x: number) => number) => (x: number) => number;
    draw: () => number;
    /** Whether the integrand computes an integral. The caller sets it when the
     * expression of the integrand holds one. An integral in the body of a
     * function that the integrand calls is not in this expression: this
     * function sets it when the quadrature finds an inner one
     * (`innerQuadrature`). The passes over the real and imaginary parts share
     * this object, because the second pass can read every sample of the first
     * from the cache of `numericIntegrandParts`, and then runs no inner
     * quadrature. */
    nested: { holdsIntegral: boolean };
    /** The same part of the integrand on the two halves of the interval,
     * each written in the distance to its bound (see `endpointHalves`). The
     * quadrature integrates them when it finds a singular corner that it
     * could not resolve (`singularCorner`). It returns `undefined` when the
     * integrand cannot be written in this form. */
    halves?: () => EndpointHalvesPart | undefined;
    /** The same part of the integrand as a sum of cosines times an envelope
     * (see `trigProductParts`). On a semi-infinite interval, the quadrature
     * integrates each frequency on its own when the lobes of the integrand
     * give no value. It returns `undefined` when the integrand does not have
     * this form. */
    trigProduct?: () => TrigProductPart | undefined;
  }
): {
  estimate: number;
  error: number;
  divergent?: true;
  /** Set with `divergent` when the quadrature could not tell a divergence
   * from a convergence (see `undecided` in `QuadratureResult`,
   * `numerics/endpoint-quadrature.ts`): the caller must not give the result
   * the sign of a pole at a bound. */
  undecided?: true;
  infinite?: 1 | -1;
  overflow?: true;
  /** Set with `divergent` when only the halves of the interval found the
   * divergence (`options.halves`): the result without them, which the
   * caller keeps when nothing confirms the divergence. */
  unconfirmed?: { estimate: number; error: number };
} {
  // Semi-infinite interval: a conditionally-convergent oscillatory
  // integrand (∫₀^∞ sin x/x, ∫₀^∞ sin(x²)) defeats Monte-Carlo
  // importance sampling. Try the dedicated lobe-integration +
  // ε-acceleration quadrature first; it returns null (→ Monte Carlo)
  // for non-oscillatory or divergent integrands.
  const aInf = !isFinite(lower);
  const bInf = !isFinite(upper);
  // An integrand that did not compile is slower to evaluate, so the
  // adaptive quadrature that the routine tries last over the whole
  // interval gets the smaller panel budget `INTERPRETED_QUADRATURE_PANELS`.
  const oscOptions = options.compiled
    ? undefined
    : { maxIntervals: INTERPRETED_QUADRATURE_PANELS };
  // The integral of an oscillatory integrand over `[lo, hi]`, a
  // semi-infinite interval with `lo < hi`, by its lobes, and by its
  // frequencies when the lobes give no value: `null` when the integrand
  // does not oscillate, `NaN` when its lobes have a value that was not
  // found.
  const oscillatory = (
    lo: number,
    hi: number
  ): { estimate: number; error: number } | null => {
    const osc = !isFinite(hi)
      ? integrateSemiInfiniteOscillatory(jsf, lo, ce._deadlineFrame, oscOptions)
      : integrateSemiInfiniteOscillatory(
          (t) => jsf(-t),
          -hi,
          ce._deadlineFrame,
          oscOptions
        );
    // The routine found no value: the lobes have one that it did not find
    // (`NaN`), or it did not find the lobes (`null`). When the integrand is
    // a product of sines and cosines of linear arguments and an envelope,
    // each of its frequencies is integrated on its own:
    // `∫₀^∞ sin t·cos(√2·t)/t dt = 0` was `NaN`, because its lobes have no
    // period, and `∫₁^∞ sin²t·cos(√2·t)/t dt` was a Monte-Carlo value. On
    // `(−∞, hi]`, `t ↦ f(−t)` negates each frequency.
    if (osc === null || Number.isNaN(osc.estimate)) {
      const product = options.trigProduct?.();
      const r =
        product === undefined
          ? null
          : !isFinite(hi)
            ? integrateTrigProduct(
                jsf,
                product.trig,
                product.envelope,
                lo,
                ce._deadlineFrame,
                oscOptions
              )
            : integrateTrigProduct(
                (t) => jsf(-t),
                product.trig.map((x) => ({ ...x, omega: -x.omega })),
                (t) => product.envelope(-t),
                -hi,
                ce._deadlineFrame,
                oscOptions
              );
      if (r !== null) return r;
    }
    return osc;
  };
  if (aInf !== bInf) {
    // Reversed bounds (`∫_{+∞}^0`) integrate over the ordered interval and
    // negate. Without this, `∫_{+∞}^0 sin x/x dx` gave `+π/2`: the infinite
    // LOWER bound was read as `−∞`.
    const sign = lower > upper ? -1 : 1;
    const osc = oscillatory(Math.min(lower, upper), Math.max(lower, upper));
    if (osc) return { estimate: sign * osc.estimate, error: osc.error };
  }

  // (2) Deterministic adaptive Gauss–Kronrod (GK15) for finite or
  // transformable (semi-infinite / doubly-infinite) bounds — near
  // machine precision on smooth integrands, and matches the compiled
  // integration path. Falls through to Monte Carlo only when it fails
  // to converge (endpoint singularities, oscillatory tails) AND the
  // sampler could actually do better — a stalled panel budget still
  // routinely carries a tighter bound than 1e7 samples can reach, and
  // for an expensive integrand (an inner quadrature, a compiled model)
  // those samples cost minutes.
  //
  // An integrand that did not compile (an operator with only a
  // JavaScript `evaluate` handler, for example) runs the quadrature
  // too, with a smaller panel budget (`INTERPRETED_QUADRATURE_PANELS`)
  // because each evaluation is slower. Its Monte-Carlo fallback
  // draws only 1e4 samples, about 1e-2 relative error, so skipping
  // the quadrature gave `∫₀¹ x² dx` as `0.33 ± 0.003`.
  const mcSamples = options.compiled ? 1e7 : 1e4;
  // `deadline`: bounds the adaptive loop (a per-panel check that
  // throws the timeout) AND is re-published as the ambient deadline so an
  // integrand that is itself an integral — interpreted, or compiled
  // to `_SYS.integrate`, which has no engine access — inherits it
  // (Tycho item 183).
  const gk = quadratureWithTailPeaks(jsf, lower, upper, {
    deadline: ce._deadlineFrame,
    singularEndpoints: true,
    // The reported error includes the errors of the integrals that the
    // integrand computes (see `withNestedErrors`,
    // `numerics/gauss-kronrod.ts`). This quadrature asks for them for each
    // integrand, because a test of the expression does not see an integral in
    // the body of a function that the integrand calls.
    nestedErrors: true,
    // `jsf` reads a value that it computed before from the sample cache, and
    // then calls no inner integral.
    replayIntegrand: options.replayed?.(jsf),
    ...(options.compiled
      ? {}
      : { maxIntervals: INTERPRETED_QUADRATURE_PANELS }),
  });
  if (gk.innerQuadrature === true) options.nested.holdsIntegral = true;
  // `(−∞, ∞)`, when the quadrature did not converge: an integrand that
  // oscillates on both tails is integrated on `(−∞, 0]` and `[0, ∞)` by its
  // lobes, as on a semi-infinite interval. The value of the quadrature
  // (`∫ cos x/(x² + 1) dx = π/e` was `1.1557239`, 3.4e-6 from the integral)
  // or of Monte Carlo (`∫ sin x/x dx = π` was `21`) was used. Not before the
  // quadrature: a scan for the lobes of an integrand that does not oscillate
  // costs up to 200 000 evaluations for each half, as does a scan after a
  // divergence that the quadrature diagnosed. A half whose lobes have no
  // value (`NaN`) makes the integral have no value: the integrand must not
  // be sampled.
  if (
    aInf &&
    bInf &&
    !(gk.converged || gk.extrapolated === true) &&
    !(gk.divergent && gk.undecided !== true)
  ) {
    const right = oscillatory(0, Number.POSITIVE_INFINITY);
    if (right !== null && Number.isNaN(right.estimate))
      return { estimate: NaN, error: NaN };
    const left =
      right !== null && Number.isFinite(right.estimate)
        ? oscillatory(Number.NEGATIVE_INFINITY, 0)
        : null;
    if (left !== null && Number.isNaN(left.estimate))
      return { estimate: NaN, error: NaN };
    if (
      right !== null &&
      left !== null &&
      Number.isFinite(left.estimate) &&
      Number.isFinite(right.error) &&
      Number.isFinite(left.error)
    ) {
      const sign = lower > upper ? -1 : 1;
      return {
        estimate: sign * (left.estimate + right.estimate),
        error: left.error + right.error,
      };
    }
  }
  // The result of the halves of the interval (`integrateEndpointHalves`) for
  // a singular corner that the quadrature could not resolve
  // (`singularCorner`), on a finite interval, or `undefined`. An integrand
  // that holds an integral is not computed again: each sample runs an inner
  // quadrature.
  const tryHalves = () => {
    if (
      gk.singularCorner !== true ||
      options.halves === undefined ||
      options.nested.holdsIntegral ||
      !isFinite(lower) ||
      !isFinite(upper)
    )
      return undefined;
    const halves = options.halves();
    return halves === undefined
      ? undefined
      : integrateEndpointHalves(ce, halves);
  };
  // A diagnosed divergence has no finite value. Monte Carlo would
  // still return one — a mean of samples that never saw the
  // singularity — so the fallback is skipped, not just the report. An
  // integrand that oscillates without a value at a bound
  // (`∫₀¹ sin(ln(1 − x))/(1 − x) dx`) is `NaN` with no sign: it is not
  // reported as `divergent`, so the caller does not look for the sign of a
  // pole at the bound (which gave `−∞` for that integral).
  if (gk.divergent) {
    if (gk.oscillates === true) return { estimate: NaN, error: NaN };
    // The quadrature could not tell a divergence from a convergence
    // (`undecided`): the tail gives no sign. `∫₂^∞ dx/(x·(ln x)^1.001)`
    // converges, and its integrand is positive on the whole tail.
    // When the shells of a corner decrease as a power of the depth whose
    // series diverges (`singularCorner` with `undecided`), the halves of a
    // finite interval put that corner at 0, where the shells are deep
    // enough to tell a divergence from a convergence
    // (`integrateEndpointHalves`): `∫₀¹ dx/((1 − x)·(−ln(1 − x))^0.05)` is
    // `+∞`, and was `16.0 ± 1.3` from Monte Carlo.
    if (gk.undecided === true)
      return (
        tryHalves() ?? {
          estimate: NaN,
          error: NaN,
          divergent: true,
          undecided: true,
        }
      );
    // Over an infinite bound, a divergence of the tail gives its sign
    // (`divergentTailSign`): `∫₀^∞ x dx` is `+∞`.
    const infinite = divergentTailSign(jsf, lower, upper);
    return infinite === 0
      ? { estimate: NaN, error: NaN, divergent: true }
      : { estimate: NaN, error: NaN, divergent: true, infinite };
  }
  // The integrand is `NaN` on a set that is not some isolated points (for
  // example, an integrand that has no real value on a part of the interval):
  // the integral has no value. The samples of Monte Carlo would also be
  // `NaN` there, and they cost up to `1e7` evaluations.
  if (gk.nanRegion === true) return { estimate: NaN, error: NaN };
  // An integrand that overflows on the tail of an infinite interval
  // (`∫₀^∞ eˣ dx`) gives a quadrature that is not a number and is not
  // reported as divergent. The tail gives the sign of the divergence
  // (`divergentTailSign`). When it does not (the sign changes,
  // `∫₀^∞ (eˣ − 5) dx`) but the integrand reaches an infinite value on the
  // tail (`tailReachesInfinity`), the result is reported as an `overflow`,
  // with no value: Monte Carlo would give a finite mean of samples that
  // changes at each run. The caller can still ask the exact route
  // (`exactDivergenceValue`). An integrand that is only `NaN` on the tail
  // (`sinh x / cosh² x`, an `∞/∞`) keeps the methods below.
  if (!Number.isFinite(gk.estimate) && (aInf || bInf)) {
    const infinite = divergentTailSign(jsf, lower, upper);
    if (infinite !== 0) return { estimate: NaN, error: NaN, infinite };
    if (tailReachesInfinity(jsf, lower, upper))
      return { estimate: NaN, error: NaN, overflow: true };
    // Every sample of the tail is finite: the quadrature overflowed in the
    // size of the integral (`tailIsFinite`), and the integral has no value
    // in double precision. Monte Carlo would give a random finite value.
    if (tailIsFinite(jsf, lower, upper)) return { estimate: NaN, error: NaN };
  }
  if (
    (gk.converged || gk.extrapolated === true) &&
    Number.isFinite(gk.estimate)
  )
    return { estimate: gk.estimate, error: gk.error };
  // An infinite interval and an integrand that oscillates but does not change
  // sign, so that `integrateSemiInfiniteOscillatory` found no lobes: they are
  // taken between its local minima. `∫₀^∞ 2·J₁(t)²/t dt = 1` was `1.00000063`.
  // Fewer lobes are used for an integrand that did not compile, and for an
  // integral inside the integrand of another one. The result of the quadrature
  // is kept for an integrand that computes an integral: its error includes the
  // errors of the inner integrals, and the error of the lobes does not.
  if ((aInf || bInf) && !options.nested.holdsIntegral) {
    const expensive = !options.compiled || insideQuadrature();
    const r = integrateOneSignOscillatory(
      jsf,
      lower,
      upper,
      gk,
      ce._deadlineFrame,
      expensive ? { maxIntervals: INTERPRETED_QUADRATURE_PANELS } : undefined
    );
    if (r !== null) return r;
  }
  // A singular corner that the quadrature could not resolve, on a finite
  // interval: the integral is computed again on the two halves of the
  // interval, each written in the distance `u` to its bound
  // (`endpointHalves`), and the result of the halves replaces this one when
  // it is better (`tryHalves`).
  if (gk.singularCorner === true) {
    const split = tryHalves();
    // The divergence test of the adaptive quadrature can find a divergence
    // where a slow singularity converges, or not decide (`undecided`):
    // `∫_{1/2}^1 dt/((1 − t)(−ln(1 − t))^1.001) = 1000.37` gives an
    // undecided half. A divergence of the halves carries the result that
    // this function gives without them (`unconfirmed`, the `singularCorner`
    // result below, whose error is widened to cover the corners: `3.96 ±
    // 4415` for that integral), and the caller keeps that result when
    // nothing confirms the divergence (the sign of a pole at a bound, which
    // is not looked for when the halves are `undecided`, or the exact route).
    if (split?.divergent === true && Number.isFinite(gk.estimate))
      return {
        ...split,
        unconfirmed: {
          estimate: gk.estimate,
          error: Math.max(
            gk.error,
            Math.abs(gk.estimate) / Math.sqrt(mcSamples)
          ),
        },
      };
    if (split !== undefined && split.divergent !== true) return split;
  }
  // A result that did not converge: its error estimate can be far too small
  // (the adaptive quadrature gave `508.24896298688 ± 0.00000000053` for
  // `∫₀¹ x^(−0.999) dx = 1000` before the extrapolation of the endpoint
  // shells). The error that is reported is at least the standard error of
  // the Monte-Carlo estimate it replaces, `|estimate|/√mcSamples`. The
  // result is kept when its own error is not larger than that.
  //
  // A result next to a singular corner that the quadrature could not resolve
  // (`singularCorner`) is kept too, whatever its error: Monte Carlo
  // under-weights the neighborhood of the singularity and gave
  // `0.3220 ± 0.0063` for `∫₀^0.01 dx/(x·(−ln x)·ln²(−ln x)) = 0.6548…`,
  // where the quadrature gave `0.5028 ± 0.0176`.
  if (
    (gk.singularCorner === true || quadratureBeatsMonteCarlo(gk, mcSamples)) &&
    Number.isFinite(gk.estimate)
  )
    return {
      estimate: gk.estimate,
      error: Math.max(gk.error, Math.abs(gk.estimate) / Math.sqrt(mcSamples)),
    };

  // An integrand that holds an integral has no Monte-Carlo fallback: each
  // of the `mcSamples` samples would run an inner quadrature, and the inner
  // integral can itself have no value at some points (`∫₀^10 ∫₃^4 (y − x)⁻²
  // dx dy`, for `y` in `[3, 4]`). A result with a finite error is kept, with
  // the same floor as above; otherwise the integral has no value.
  if (options.nested.holdsIntegral)
    return Number.isFinite(gk.estimate) && Number.isFinite(gk.error)
      ? {
          estimate: gk.estimate,
          error: Math.max(
            gk.error,
            Math.abs(gk.estimate) / Math.sqrt(mcSamples)
          ),
        }
      : { estimate: NaN, error: NaN };

  // This integral is an inner integral of an integrand that is evaluated
  // again only to measure how its value changes with an inner result
  // (`insideReplay`, `numerics/gauss-kronrod.ts`). The samples would cost
  // `mcSamples` evaluations, and their mean does not follow the changed
  // result of the quadrature above.
  if (insideReplay()) return { estimate: NaN, error: NaN };

  const mce = monteCarloEstimate(
    options.uncached(jsf),
    lower,
    upper,
    mcSamples,
    ce._deadlineFrame,
    options.draw
  );
  // KNOWN LIMITATION (CORRECTNESS_FINDINGS #29 / C15): the reported
  // error bar is the Monte-Carlo standard error, which is *optimistic*
  // (~1.3–1.6× too small) for endpoint-singular integrands such as
  // ∫₋₁¹ √(1−x²)/(1+x²) dx or ∫₀¹ x^(−1/2) dx. Uniform sampling
  // under-weights the neighborhood of the singularity, so the sample
  // variance underestimates the true quadrature error and the ± bound
  // can be tighter than the actual deviation from the exact value. A
  // faithful bound needs singularity-aware quadrature (e.g. tanh-sinh
  // with endpoint clustering); until then the estimate is sound but the
  // uncertainty on singular integrands should be treated as a lower
  // bound, not a guarantee.
  return { estimate: mce.estimate, error: mce.error };
}

export function integerSafeSample<T>(
  run: (x: number) => T,
  x: number
): T | number {
  try {
    return run(x);
  } catch (error) {
    if (error instanceof UnsafeIntegerError) return NaN;
    throw error;
  }
}
