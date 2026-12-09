import type { Expression } from '../global-types.js';
import { CancellationError } from '../../common/interruptible.js';
import { mixTags } from '../numerics/random.js';
import { isFunction, isNumber, isSymbol } from './type-guards.js';

// Lazy reference to break circular dependency:
// compare → stochastic-equal → compile-expression → … → utils → ...
// Inline the subset of `compile`'s return type we actually need, so we don't
// import from compile-expression.ts at all (madge follows import type too).
type ComplexResult = { re: number; im: number };
type CompileFn = (expr: Expression) => {
  run?: ((vars: Record<string, number>) => number | ComplexResult) | undefined;
};
let _compile: CompileFn;
/** @internal */
export function _setCompile(fn: CompileFn) {
  _compile = fn;
}

const WELL_KNOWN_POINTS = [
  0,
  -1,
  1,
  Math.PI,
  Math.E,
  -Math.PI,
  -Math.E,
  0.5,
  -0.5,
];
const NUM_RANDOM = 41;
const RANDOM_RANGE = 1000;
// The maximum number of sample points, per call, at which a disagreement of
// the compiled (machine-float) values is checked again at engine precision.
// See `testPoint` in `stochasticEqual`.
const MAX_PRECISE_RECHECKS = 3;
// The minimum number of informative points for a `true` in a domain (see
// `stochasticEqualInDomain`). The points of a domain are the points of the
// whole line that the domain accepts, with random values in [0, 1000]: a
// domain that holds few of them (`real<0..2>`, `0 < x < 1`, `x > 2000`)
// accepts few points, and agreement at two or three points is not an
// identity. A domain `x > 0` or `x ≥ 0` accepts each random point.
const MIN_DOMAIN_POINTS = 20;

type ComplexValue = { re: number; im: number };

/**
 * A domain of the free variables in which `stochasticEqual()` samples: each
 * variable is non-negative, a variable in `integers` gets integer values, and
 * a point is used only when `accept` is `true` for it.
 */
type SampleDomain = {
  integers: ReadonlySet<string>;
  accept: (vars: Record<string, number>) => boolean;
};

/**
 * Stochastic equality check: evaluate both expressions at random sample points
 * and compare results (both real and imaginary parts). Returns `true` if they
 * agree at all informative points, `false` if they disagree, or `undefined`
 * if no informative points were found or a disagreement could not be
 * confirmed at engine precision.
 *
 * With a `domain`, the sample points are the absolute values of the usual
 * points, a point that `domain` does not accept is skipped, and `true` needs
 * at least `MIN_DOMAIN_POINTS` informative points.
 */
export function stochasticEqual(
  a: Expression,
  b: Expression,
  domain?: SampleDomain
): boolean | undefined {
  const tolerance = a.engine.tolerance;
  const { evalA, evalB, doEvalA, doEvalB, subsEval } = sampleEvaluators(a, b);

  let informativeCount = 0;
  let preciseRechecks = 0;

  // `'unconfirmed'`: the compiled values disagree at this point, and no
  // check at engine precision is left (see below). The caller then returns
  // `undefined` for the whole call.
  const testPoint = (
    vars: Record<string, number>
  ): false | 'unconfirmed' | undefined => {
    let va: ComplexValue;
    let vb: ComplexValue;
    try {
      va = doEvalA(vars);
      vb = doEvalB(vars);
    } catch (e) {
      // A deadline expiry must unwind, as for the compile step in
      // `sampleEvaluators`. Any other error skips the point.
      if (e instanceof CancellationError) throw e;
      return undefined;
    }

    // Machine floats can disagree where the exact values agree. Example:
    // `(x+y)^2` and `x^2+2xy+y^2` at x = 765.99, y = -767.09. The second form
    // adds terms near 1e6 to get a result near 1, so its rounding error
    // (about 1e-10) is larger than the tolerance, which is scaled by the
    // result, not by the terms. When a compiled evaluator was used, evaluate
    // that side again at this point at engine precision, and use that
    // comparison instead. A real disagreement needs one such check, because
    // the loop stops at the first confirmed disagreement. The number of
    // checks is limited, because each one is much slower than a compiled
    // evaluation. When no check is left, the disagreement is not confirmed,
    // and the caller answers `undefined` instead of `false`, so that
    // `compare.ts` can try its symbolic proof.
    if (
      (evalA || evalB) &&
      !hasNaN(va) &&
      !hasNaN(vb) &&
      !componentsAgree(va, vb, tolerance)
    ) {
      if (preciseRechecks >= MAX_PRECISE_RECHECKS) return 'unconfirmed';
      preciseRechecks += 1;
      try {
        if (evalA) va = subsEval(a, vars);
        if (evalB) vb = subsEval(b, vars);
      } catch (e) {
        if (e instanceof CancellationError) throw e;
        return undefined;
      }
    }

    // If either value has a NaN component, skip — likely a singularity/pole
    if (hasNaN(va) || hasNaN(vb)) return undefined;

    // Check real parts
    const reResult = compareComponent(va.re, vb.re, tolerance);
    if (reResult === false) return false;

    // Check imaginary parts
    const imResult = compareComponent(va.im, vb.im, tolerance);
    if (imResult === false) return false;

    // Both components agreed — count as informative if at least one was finite
    if (reResult === true || imResult === true) informativeCount++;

    return undefined;
  };

  for (const vars of samplePoints(
    a,
    b,
    domain?.integers,
    domain !== undefined
  )) {
    if (domain !== undefined && !domain.accept(vars)) continue;
    const result = testPoint(vars);
    if (result === false) return false;
    if (result === 'unconfirmed') return undefined;
  }

  if (informativeCount === 0) return undefined;
  if (domain !== undefined && informativeCount < MIN_DOMAIN_POINTS)
    return undefined;
  return true;
}

/**
 * `stochasticEqual()` in the domain of the free variables of `a` and `b`
 * that their types and the assumptions `facts` give, when each variable is
 * known to be non-negative (`x > 0`, `real<0..>`). Otherwise, and when a
 * free variable is not a symbol of the trees, `undefined`.
 *
 * A point is used only when its value of each variable is in the type of
 * each symbol of that name (see `sampledDifference()`), and when each fact
 * that names a free variable evaluates to `True` at the point. A fact that
 * names another variable (`x > y`, with `y` not free in `a` or `b`) is
 * never `True` at a point, so it leaves no point.
 *
 * The domain is used only when it is non-negative, because the sample
 * points are then the absolute values of the usual points: a domain with a
 * small negative part (`x > -0.4`) would get no point there. The random
 * points are in [0, 1000]: a domain that holds few of them (`real<0..2>`,
 * `0 < x < 1`, `x > 2000`) accepts too few points for a `true`
 * (`MIN_DOMAIN_POINTS`), and its pairs stay `undefined`.
 */
export function stochasticEqualInDomain(
  a: Expression,
  b: Expression,
  facts: Iterable<Expression>
): boolean | undefined {
  const ce = a.engine;
  const symbols = symbolsOfTrees(a, b);
  const unknowns = [...new Set([...a.unknowns, ...b.unknowns])];
  if (unknowns.length === 0) return undefined;
  if (unknowns.some((u) => !symbols.has(u))) return undefined;
  if (
    !unknowns.every((u) =>
      symbols.get(u)!.every((node) => node.isNonNegative === true)
    )
  )
    return undefined;

  const free = new Set(unknowns);
  const domainFacts = [...facts].filter((fact) =>
    fact.unknowns.some((u) => free.has(u))
  );
  const integers = new Set(
    unknowns.filter((u) =>
      symbols.get(u)!.some((node) => node.type.matches('integer'))
    )
  );
  const accept = (vars: Record<string, number>) =>
    inTypes(ce, unknowns, symbols, vars) &&
    domainFacts.every((fact) => {
      try {
        const value = fact.subs(vars).evaluate();
        return isSymbol(value) && value.symbol === 'True';
      } catch (e) {
        // A deadline expiry must unwind. Any other error skips the point.
        if (e instanceof CancellationError) throw e;
        return false;
      }
    });

  return stochasticEqual(a, b, { integers, accept });
}

/**
 * The symbols of each name in the trees of `a` and `b`. A bound variable
 * (the index of a `Sum`) can have the name of a free variable and another
 * type, and the walk does not tell the two apart: a reader asks each symbol
 * of a name. This can skip a point that is in the domain, never accept one
 * that is not.
 */
function symbolsOfTrees(
  a: Expression,
  b: Expression
): Map<string, Expression[]> {
  const symbols = new Map<string, Expression[]>();
  const visit = (node: Expression) => {
    if (isSymbol(node)) {
      const list = symbols.get(node.symbol);
      if (list === undefined) symbols.set(node.symbol, [node]);
      else list.push(node);
    } else if (isFunction(node)) node.ops.forEach(visit);
  };
  visit(a);
  visit(b);
  return symbols;
}

/** Whether the value of each variable is in the type of each of its symbols. */
function inTypes(
  ce: Expression['engine'],
  unknowns: readonly string[],
  symbols: Map<string, Expression[]>,
  vars: Record<string, number>
): boolean {
  return unknowns.every((u) => {
    const value = ce.number(vars[u]).type;
    return symbols.get(u)!.every((node) => value.matches(node.type));
  });
}

/**
 * A point of the free variables of `a` and `b` at which the two expressions
 * have finite values that differ, or `undefined` when no sample point shows
 * one. The values at the point are computed with the interpreter at engine
 * precision, and differ by more than the square root of the engine
 * tolerance.
 *
 * A point is used only when the value of each variable is in the type of
 * that variable: a variable declared `integer` gets integer values, and a
 * variable declared `real<0..>` gets no negative value. A point outside the
 * types is skipped, since the two expressions can be equal on the domain
 * and differ outside of it: with `n: integer`, `(-1)^(2n)` is `1`.
 */
export function sampledDifference(
  a: Expression,
  b: Expression
): Record<string, number> | undefined {
  const ce = a.engine;
  const tolerance = ce.tolerance;
  const { evalA, evalB, doEvalA, doEvalB, subsEval } = sampleEvaluators(a, b);

  // The value of a variable must be in the type of each symbol of its name
  // (`symbolsOfTrees()`).
  const symbols = symbolsOfTrees(a, b);
  const unknowns = [...new Set([...a.unknowns, ...b.unknowns])];
  // A variable that is not a symbol of the trees (a variable of a function
  // literal or of a definition that the expression calls) has no type to
  // check, and its domain is not known: no point is a witness.
  if (unknowns.some((u) => !symbols.has(u))) return undefined;
  const integers = new Set(
    unknowns.filter((u) =>
      symbols.get(u)!.some((node) => node.type.matches('integer'))
    )
  );
  const inDomain = (vars: Record<string, number>) =>
    inTypes(ce, unknowns, symbols, vars);

  // Values that are finite in both components and differ in one of them by
  // much more than the tolerance (its square root), so that a rounding error
  // near the tolerance (the cancellation in `x^2+2xy+y^2` at `x ≈ -y`, also
  // at machine precision) is not a difference.
  const margin = Math.sqrt(tolerance);
  const differ = (va: ComplexValue, vb: ComplexValue) =>
    [va.re, va.im, vb.re, vb.im].every(Number.isFinite) &&
    !componentsAgree(va, vb, margin);

  let preciseRechecks = 0;
  for (const vars of samplePoints(a, b, integers)) {
    if (!inDomain(vars)) continue;
    try {
      let va = doEvalA(vars);
      let vb = doEvalB(vars);
      if (!differ(va, vb)) continue;
      // Confirm the difference with the interpreter, as `stochasticEqual`
      // does, since machine floats can disagree where the values agree.
      if (evalA || evalB) {
        if (preciseRechecks >= MAX_PRECISE_RECHECKS) return undefined;
        preciseRechecks += 1;
        if (evalA) va = subsEval(a, vars);
        if (evalB) vb = subsEval(b, vars);
        if (!differ(va, vb)) continue;
      }
      return vars;
    } catch (e) {
      // A deadline expiry must unwind. Any other error skips the point.
      if (e instanceof CancellationError) throw e;
    }
  }
  return undefined;
}

/**
 * The sample points of the free variables of `a` and `b`: the well-known
 * points (one value for all the variables), then random points (one value
 * for each variable). A variable in `integers` gets the nearest integer of
 * each random value. With `nonNegative`, each value is the absolute value of
 * the usual one, and a well-known point is not repeated.
 */
function* samplePoints(
  a: Expression,
  b: Expression,
  integers?: ReadonlySet<string>,
  nonNegative = false
): Generator<Record<string, number>> {
  const unknowns = [...new Set([...a.unknowns, ...b.unknowns])];

  // Test well-known points (same value for all unknowns)
  const wellKnown = nonNegative
    ? [...new Set(WELL_KNOWN_POINTS.map(Math.abs))]
    : WELL_KNOWN_POINTS;
  for (const v of wellKnown) {
    const vars: Record<string, number> = {};
    for (const u of unknowns) vars[u] = v;
    yield vars;
  }

  // Test random points (independent value per unknown).
  //
  // Sampled from a sub-stream derived from the ambient `WithRandomSeed` frame
  // (live outside one), so a seeded `isEqual` VERDICT replays — this probe
  // decides true/false/undefined, and which points it happened to draw is what
  // determines whether a near-miss is caught. The tag is symmetric in `a` and
  // `b` because `stochasticEqual(a, b)` and `stochasticEqual(b, a)` are the
  // same question and must not sample differently. It consumes no frame
  // indices, so an `isEqual` in a seeded block does not shift a sibling
  // `Random()` draw. See `docs/RANDOMNESS-MODEL.md`.
  const draw = a.engine._substream(mixTags(a.hash ^ b.hash));
  for (let i = 0; i < NUM_RANDOM; i++) {
    const vars: Record<string, number> = {};
    for (const u of unknowns) {
      let v = (draw() - 0.5) * 2 * RANDOM_RANGE;
      if (nonNegative) v = Math.abs(v);
      vars[u] = integers?.has(u) ? Math.round(v) : v;
    }
    yield vars;
  }
}

/**
 * The evaluators of `a` and `b` at a sample point: the compiled code when
 * the expression compiles (`evalA`, `evalB`, `null` otherwise), and the
 * evaluator to use (`doEvalA`, `doEvalB`), which is the compiled code or the
 * interpreter (`subsEval`).
 */
function sampleEvaluators(a: Expression, b: Expression) {
  // Try to compile both expressions for fast evaluation (with complex support)
  let evalA: ((vars: Record<string, number>) => ComplexValue) | null = null;
  let evalB: ((vars: Record<string, number>) => ComplexValue) | null = null;

  // Fallback evaluator using subs + N (returns both re and im)
  const subsEval = (
    expr: Expression,
    vars: Record<string, number>
  ): ComplexValue => {
    const result = expr.subs(vars).N();
    return { re: result.re, im: result.im };
  };

  // The compiled code is in the default `'strict'` mode, where an operation
  // whose value is complex (`Sqrt(x)` at a negative `x`) gives `NaN`. Such a
  // point is evaluated again with the interpreter (`subsEval`), so the real
  // and the imaginary parts of the interpreter's value are compared. The
  // `'complex'` mode is not used: its kernels lose precision where the real
  // ones do not (`tan(arctan(a))` at `a = 10^5` is off by `0.008`), and an
  // identity such as `tan(arctan(a)) = a` was then not confirmed.
  const withInterpreterAtNaN =
    (
      expr: Expression,
      run: (vars: Record<string, number>) => number | ComplexResult
    ) =>
    (vars: Record<string, number>): ComplexValue => {
      const v = toComplex(run(vars));
      return hasNaN(v) ? subsEval(expr, vars) : v;
    };

  // A `CancellationError` (deadline expiry mid-compile) must unwind per the
  // `withTimeLimit` contract — only ordinary compile failures fall back.
  // Only an expression made of heads that propagate `NaN` is compiled (see
  // `propagatesNaN`); every other expression is evaluated with the
  // interpreter.
  if (propagatesNaN(a)) {
    try {
      const compiledA = _compile(a);
      if (compiledA.run) evalA = withInterpreterAtNaN(a, compiledA.run);
    } catch (e) {
      if (e instanceof CancellationError) throw e;
      /* fall back to subs */
    }
  }

  if (propagatesNaN(b)) {
    try {
      const compiledB = _compile(b);
      if (compiledB.run) evalB = withInterpreterAtNaN(b, compiledB.run);
    } catch (e) {
      if (e instanceof CancellationError) throw e;
      /* fall back to subs */
    }
  }

  const doEvalA =
    evalA ?? ((vars: Record<string, number>) => subsEval(a, vars));
  const doEvalB =
    evalB ?? ((vars: Record<string, number>) => subsEval(b, vars));

  return { evalA, evalB, doEvalA, doEvalB, subsEval };
}

// The heads whose strict JavaScript lowering gives `NaN` when an operand is
// `NaN`. The compiled code is in the `'strict'` mode, where a real-typed
// operand is computed in the real lane and an operation whose value is
// complex (`Sqrt(x)` at `x = -1`) gives `NaN`. Through a head on this list,
// that `NaN` reaches the result, and `withInterpreterAtNaN` evaluates the
// sample point again with the interpreter. A head that is not on the list
// can remove the `NaN` before it reaches the result: with `x: real`, strict
// code for `Imaginary(Sqrt(x))` is the literal `0`, and the compiled
// `Coalesce(Sqrt(x), 0)` reads `NaN` as absent and gives `0`; the
// interpreter gives `1` and `i` at `x = -1`. The compiled code of a call of a
// user function is also not examined here.
//
// Each head was checked with a probe that compiles the head over `x`, over
// `Sqrt(x)` and over `Ln(x)` (with `x: real`, and a number literal as the
// other operand of a binary head), runs it at `x = NaN` and at real points,
// and compares each finite value with the interpreter. `Arcsec` and `Arccsc`
// are not on the list: for a real operand they use the complex helpers
// `_SYS.casec` and `_SYS.cacsc`, which give a finite value at `NaN`. `Hypot`
// is not on the list: `Math.hypot(NaN, Infinity)` is `Infinity`.
const NAN_PROPAGATING_HEADS = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'Divide',
  'Power',
  'Sqrt',
  'Root',
  'Square',
  'Exp',
  'Ln',
  'Log',
  'Lb',
  'Lg',
  'Abs',
  'Sign',
  'Floor',
  'Ceil',
  'Round',
  'Max',
  'Min',
  'Sin',
  'Cos',
  'Tan',
  'Cot',
  'Sec',
  'Csc',
  'Arcsin',
  'Arccos',
  'Arctan',
  'Arctan2',
  'Arccot',
  'Sinh',
  'Cosh',
  'Tanh',
  'Coth',
  'Sech',
  'Csch',
  'Arsinh',
  'Arcosh',
  'Artanh',
  'Arcoth',
  'Arsech',
  'Arcsch',
]);

/**
 * Return `true` if every node of `expr` is a number literal, a symbol, or an
 * application of a head in `NAN_PROPAGATING_HEADS`. Only such an expression
 * is evaluated with its compiled code; every other expression is evaluated
 * with the interpreter at each sample point.
 */
function propagatesNaN(expr: Expression): boolean {
  if (isNumber(expr) || isSymbol(expr)) return true;
  if (!isFunction(expr) || !NAN_PROPAGATING_HEADS.has(expr.operator))
    return false;
  return expr.ops.every((op) => propagatesNaN(op));
}

function hasNaN(v: ComplexValue): boolean {
  return Number.isNaN(v.re) || Number.isNaN(v.im);
}

/** Return `false` if the two values disagree in either component. */
function componentsAgree(
  a: ComplexValue,
  b: ComplexValue,
  tolerance: number
): boolean {
  return (
    compareComponent(a.re, b.re, tolerance) !== false &&
    compareComponent(a.im, b.im, tolerance) !== false
  );
}

/** Normalize a compiled result (number or ComplexResult) to { re, im }. */
function toComplex(v: number | ComplexResult): ComplexValue {
  if (typeof v === 'number') return { re: v, im: 0 };
  return { re: v.re, im: v.im };
}

/**
 * Compare a single component (re or im) of two complex values.
 * Returns `true` if both finite and within tolerance, `false` if they
 * disagree, or `undefined` if the comparison is uninformative (both infinite).
 */
function compareComponent(
  a: number,
  b: number,
  tolerance: number
): boolean | undefined {
  const aFinite = Number.isFinite(a);
  const bFinite = Number.isFinite(b);

  // Both infinite → uninformative
  if (!aFinite && !bFinite) return undefined;

  // One finite, one infinite → not equal
  if (aFinite !== bFinite) return false;

  // Both finite — check with relative+absolute tolerance
  const diff = Math.abs(a - b);
  const scale = Math.max(1, Math.abs(a), Math.abs(b));
  if (diff > tolerance * scale) return false;

  return true;
}
